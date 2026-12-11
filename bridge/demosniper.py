"""Authoritative DEMO execution coordinator. Browser supplies IDs, never signals/news clearance.
The MT5 adapter owns candles, account, plan, send, acknowledgement and positions.
"""
import copy
import hashlib
from contextlib import contextmanager
import json
import math
import os
import secrets
import threading
import time
from pathlib import Path
from trusted_news import NewsBlocked
from mt5support import closed_deal_components

class Rejected(Exception):
    def __init__(self, code, detail=None):
        super().__init__(detail or code)
        self.code = code

class DemoSniper:
    def __init__(self, bridge, news, journal=None, clock=time.time, watcher=False):
        self.b, self.news, self.now = bridge, news, clock
        self.lock, self.active = threading.RLock(), threading.local()
        self.arm = None
        self.sessions = set()
        self.watcher, self.worker_started = watcher, False
        self.candidates, self.previews, self.records, self.targets = {}, {}, {}, {}
        self.used_signals = set()
        self.journal = Path(journal or os.environ.get('AURUM_SNIPER_JOURNAL', Path(__file__).with_name('sniper_execution_journal.jsonl')))
        self.journal_error = None
        self._journal_bytes = b''
        try:
            self.load()
        except Exception:
            self.journal_error = 'JOURNAL_UNVERIFIABLE'
            self.b['_MT5_ORDER_UNCERTAIN'] = True

    @staticmethod
    def validate_row(row, previous=None):
        statuses = {'SENDING', 'EXECUTED', 'REJECTED', 'OUTCOME_UNKNOWN', 'CLOSED', 'CLOSE_REJECTED_NO_RETRY'}
        if (not isinstance(row, dict) or row.get('status') not in statuses
                or any(not isinstance(row.get(k), str) or not row[k] or len(row[k]) > 256
                       for k in ('intent_id', 'candidate_id', 'binding', 'symbol'))
                or type(row.get('at')) not in (int, float) or not math.isfinite(row['at']) or row['at'] <= 0):
            raise ValueError('JOURNAL_INVALID')
        if previous:
            if any(row[k] != previous[k] for k in ('intent_id', 'candidate_id', 'binding', 'symbol')):
                raise ValueError('JOURNAL_IDENTITY_CHANGED')
            if row['at'] < previous['at']:
                raise ValueError('JOURNAL_TIME_REVERSED')
            if row['status'] != previous['status'] and previous['status'] != 'SENDING':
                raise ValueError('JOURNAL_TERMINAL_STATE_CHANGED')

    def load(self):
        """Atomic replay of this existing journal; never discard or repair owner bytes."""
        if self.journal_error:
            raise ValueError(self.journal_error)
        data = b''
        if self.journal.exists():
            with self.journal.open('rb') as stream:
                data = stream.read(5_000_001)
        if len(data) > 5_000_000 or data and not data.endswith(b'\n') or not data.startswith(self._journal_bytes):
            raise ValueError('JOURNAL_TORN_TRUNCATED_OR_REPLACED')
        records, used = {}, set()
        for line in data.decode('utf-8').splitlines():
            row = json.loads(line, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('nonfinite')))
            self.validate_row(row, records.get(row.get('intent_id')) if isinstance(row, dict) else None)
            records[row['intent_id']] = row
            used.add(row['candidate_id'])
        self.records, self.used_signals, self._journal_bytes = records, used, data
        if any(r['status'] in ('SENDING', 'OUTCOME_UNKNOWN') for r in records.values()):
            self.b['_MT5_ORDER_UNCERTAIN'] = True

    @contextmanager
    def journal_lease(self):
        """Fail closed on competing processes; refresh durable dedup state under OS lock."""
        stream = None
        locked = False
        try:
            self.journal.parent.mkdir(parents=True, exist_ok=True)
            stream = open(str(self.journal)+'.lock', 'a+b')
            if os.name == 'nt':
                import msvcrt
                if stream.seek(0, os.SEEK_END) == 0:
                    stream.write(b'0');stream.flush()
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            locked = True
            self.load()
        except Exception:
            if stream is not None:
                stream.close()
            if locked:
                self.journal_error = 'JOURNAL_UNVERIFIABLE'
                self.b['_MT5_ORDER_UNCERTAIN'] = True
            raise Rejected('JOURNAL_BUSY_OR_UNVERIFIABLE')
        try:
            yield
        finally:
            if locked:
                if os.name == 'nt':
                    stream.seek(0)
                    msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
            stream.close()

    def open_session(self, session):
        self.sessions.add(session)

    def close_session(self, session):
        self.sessions.discard(session)
        self.revoke(session)

    def revoke(self, session=None):
        # Deliberately lock-free: disconnect/STOP must invalidate in-flight provider I/O.
        if session is None or self.arm and self.arm.get('session') == session:
            self.arm = None
            self.targets.clear()

    def watch(self):
        while True:
            time.sleep(2)
            arm=self.arm
            if arm and self.targets:
                self.run({'type':'sniper_monitor','binding':arm['binding'],'arm_id':arm['id'],'_session':arm.get('session')})

    def save(self, row):
        try:
            if self.journal_error:
                raise ValueError(self.journal_error)
            self.validate_row(row, self.records.get(row.get('intent_id')))
            payload = json.dumps(row, allow_nan=False)+'\n'
            if len(self._journal_bytes) + len(payload.encode('utf-8')) > 5_000_000:
                raise OSError('full')
            fd = os.open(self.journal, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            with os.fdopen(fd, 'a', encoding='utf-8', newline='\n') as f:
                f.write(payload)
                f.flush()
                os.fsync(f.fileno())
            self._journal_bytes += payload.encode('utf-8')
            self.records[row['intent_id']] = copy.deepcopy(row)
            self.used_signals.add(row['candidate_id'])
        except Exception:
            self.journal_error = 'JOURNAL_WRITE_FAILED'
            self.b['_MT5_ORDER_UNCERTAIN'] = True
            raise Rejected(self.journal_error)

    def gate(self, binding=None, armed=False, arm_id=None):
        b = self.b
        if b['_EMERGENCY_STOP']:
            self.arm = None
            raise Rejected('EMERGENCY_STOP')
        if b['MT5_AUTH_TEST_MODE']:
            raise Rejected('AUTH_TEST_EXECUTION_DISABLED')
        account, problem = b['_mt5_manual_account_gate']('demo')
        if problem:
            self.arm=None
            self.targets.clear()
            raise Rejected('DEMO_ACCOUNT_REJECTED', problem)
        terminal = b['mt5'].terminal_info()
        if getattr(terminal, 'tradeapi_disabled', None) is not False or getattr(account, 'trade_expert', None) is not True:
            self.arm=None
            self.targets.clear()
            raise Rejected('MT5_API_PERMISSION_UNVERIFIED')
        key = b['_journal_account_key']()
        if binding is not None and binding != key:
            self.arm = None
            raise Rejected('ACCOUNT_BINDING_MISMATCH')
        if armed and (not self.arm or self.arm.get('session') is not None and self.arm['session'] not in self.sessions or self.arm['binding'] != key or self.arm['id'] != arm_id or self.now() > self.arm['expires']):
            self.arm = None
            raise Rejected('DEMO_AUTHORIZATION_REQUIRED')
        return account, key

    def context_allowed(self, msg, close=False):
        ctx = getattr(self.active, 'context', None)
        if not ctx or ctx['intent_id'] != msg.get('intent_id') or close != ctx.get('close', False):
            return False
        try:
            self.gate(ctx['binding'], not ctx.get('preview',False), ctx['arm_id'])
        except Rejected:
            return False
        return self.now() <= ctx['news']['expiresAt']

    def signal(self, symbol):
        histories = {}
        for frame, seconds in [('M1', 60), ('M5', 300), ('H1', 3600)]:
            reply = self.b['handle_history']({'symbol': symbol, 'timeframe': frame, 'count': 100})
            if reply.get('type') != 'history':
                raise Rejected('MARKET_HISTORY_UNAVAILABLE', reply.get('message'))
            rows = reply['candles']
            if any(rows[i]['time'] >= rows[i+1]['time'] for i in range(len(rows)-1)):
                raise Rejected('CANDLE_SEQUENCE_INVALID')
            closed = [r for r in rows if r['time']+seconds <= self.now()]
            if len(closed) < 50 or not 0 <= self.now()-(closed[-1]['time']+seconds) <= seconds+5:
                raise Rejected('CLOSED_CANDLE_STALE')
            for r in closed:
                if any(type(r.get(k)) not in (int, float) or not math.isfinite(r[k]) or r[k] <= 0 for k in ['open','high','low','close']) or not r['low'] <= min(r['open'],r['close']) <= max(r['open'],r['close']) <= r['high']:
                    raise Rejected('CANDLE_INVALID')
            if any(closed[i+1]['time']-closed[i]['time'] != seconds for i in range(len(closed)-50,len(closed)-1)):
                raise Rejected('CANDLE_GAP')
            histories[frame] = closed
        directions = []
        for rows in histories.values():
            fast = sum(r['close'] for r in rows[-20:])/20
            slow = sum(r['close'] for r in rows[-50:])/50
            last = rows[-1]
            directions.append('BUY' if last['close'] > fast > slow and last['close'] > last['open'] else 'SELL' if last['close'] < fast < slow and last['close'] < last['open'] else 'WAIT')
        if len(set(directions)) != 1 or directions[0] == 'WAIT':
            raise Rejected('NO_CONFIRMED_SETUP')
        side, rows = directions[0], histories['M5']
        entry = rows[-1]['close']
        sl = min(r['low'] for r in rows[-5:]) if side == 'BUY' else max(r['high'] for r in rows[-5:])
        measured_range = max(r['high'] for r in rows[-20:])-min(r['low'] for r in rows[-20:])
        tp = entry + (measured_range if side == 'BUY' else -measured_range)
        if min(entry, sl, tp, measured_range) <= 0:
            raise Rejected('INVALID_SIGNAL')
        return {'strategy':'mt5-demo-trend-v1','symbol':symbol,'side':side,'entry':entry,'stop_loss':sl,'tp':tp,
                'issued_at':self.now(),'expires_at':self.now()+min(60,300-(self.now()-(rows[-1]['time']+300))),
                'candle_close':rows[-1]['time']+300,'closed_candles_verified':True}

    def candidate(self, symbol, binding):
        signal = self.signal(symbol)
        identity = [binding,symbol,signal['side'],signal['candle_close']]
        cid = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
        row = {'id':cid,'binding':binding,'signal':signal}
        self.candidates[cid] = row
        if len(self.candidates) > 100:
            self.candidates.pop(next(iter(self.candidates)))
        return row

    @staticmethod
    def reason_code(problem):
        text = str(problem).lower()
        for token, code in [('news','NEWS_REJECTED'),('margin','INSUFFICIENT_MARGIN'),('spread','EXCESSIVE_SPREAD'),('daily','DAILY_LOSS_LIMIT'),('risk','RISK_LIMIT_REJECTED'),('signal','INVALID_SIGNAL'),('tick','STALE_MARKET_DATA'),('quote','STALE_MARKET_DATA'),('fee','COSTS_UNVERIFIED'),('exposure','EXPOSURE_LIMIT'),('position','EXPOSURE_LIMIT')]:
            if token in text:
                return code
        return 'BROKER_VALIDATION_REJECTED'

    def run(self, msg):
        request_id = secrets.token_hex(16)
        stage = str(msg.get('type','')).removeprefix('sniper_')
        try:
            if stage == 'disarm':
                self.revoke()
                data, status = {}, 'DISARMED'
            else:
                with self.lock:
                    if stage in ('execute','monitor','target','history'):
                        with self.journal_lease():
                            data, status = self.dispatch(stage, msg)
                    else:
                        data, status = self.dispatch(stage, msg)
            return {'type':'sniper_result','ok':True,'stage':stage,'request_id':request_id,'intent_id':data.get('intent_id'), 'status':status,'code':status,'data':data}
        except (Rejected, NewsBlocked) as e:
            uncertain = any(r['status']=='SENDING' for r in self.records.values())
            if uncertain:
                self.b['_MT5_ORDER_UNCERTAIN']=True
            return {'type':'sniper_result','ok':False,'stage':stage,'request_id':request_id,'intent_id':msg.get('intent_id'), 'status':'OUTCOME_UNKNOWN' if uncertain else 'REJECTED','code':e.code,'detail':str(e)}
        except Exception:
            uncertain = any(r['status']=='SENDING' for r in self.records.values())
            if uncertain:
                self.b['_MT5_ORDER_UNCERTAIN']=True
            return {'type':'sniper_result','ok':False,'stage':stage,'request_id':request_id,'intent_id':msg.get('intent_id'),'status':'OUTCOME_UNKNOWN' if uncertain else 'REJECTED','code':'BACKEND_EVIDENCE_UNAVAILABLE','detail':'Broker/backend evidence unavailable; no retry authorized.'}

    def reconcile_closed(self, binding):
        """Linked deal components only: never certify complete account costs/P&L."""
        for saved in list(self.records.values()):
            if saved['binding'] != binding or saved['status'] != 'CLOSED':
                continue
            record = copy.deepcopy(saved)
            # Older VERIFIED rows were not volume-balanced. Revoke that optimistic label.
            if record.get('realized_net_status') == 'VERIFIED':
                record.update(realized_net=None, realized_net_status='PENDING_DEALS', costs_verified=False)
                self.save(record)
            try:
                positions = self.b['mt5'].positions_get()
                if positions is None or any(getattr(p, 'ticket', None) == record['position_id']
                                            or getattr(p, 'identifier', None) == record['position_id'] for p in positions):
                    continue
                deals = self.b['mt5'].history_deals_get(position=record['position_id'])
                net, tickets = closed_deal_components(deals, position_id=record['position_id'],
                    symbol=record['symbol'], magic=self.b['MAGIC'], exit_ticket=record['ack']['deal'])
                if self.b['_locked_identity_error']() or self.b['_journal_account_key']() != binding:
                    continue
                record.update(realized_net=net, realized_net_status='LINKED_DEAL_COMPONENTS_OBSERVED',
                              realized_deal_ids=tickets, costs_verified=False,
                              settlement_notice='Linked deal components only; account-level charges/history completeness unverified.')
                if record != saved:
                    self.save(record)
            except (AttributeError, TypeError, ValueError, KeyError):
                continue

    def dispatch(self, stage, msg):
        if msg.get('_session') is not None and msg['_session'] not in self.sessions:
            raise Rejected('AUTHENTICATED_SOCKET_CLOSED')
        if stage == 'disarm':
            self.revoke()
            return {}, 'DISARMED'
        if stage == 'history':
            # STOP must not prevent inspecting uncertain outcomes. This is read-only broker access.
            problem = self.b['_locked_identity_error']()
            if problem:
                raise Rejected('ACCOUNT_IDENTITY_UNVERIFIED', problem)
            binding = self.b['_journal_account_key']()
            if msg.get('binding') != binding:
                raise Rejected('ACCOUNT_BINDING_MISMATCH')
            self.reconcile_closed(binding)
            return {'records':[r for r in self.records.values() if r['binding'] == binding]}, 'HISTORY'
        if stage == 'analysis':
            # Read-only candidate inspection is independent of trading permissions,
            # release availability and STOP. Identity must still be verified freshly.
            problem = self.b['_locked_identity_error']()
            if problem:
                raise Rejected('ACCOUNT_IDENTITY_UNVERIFIED', problem)
            binding = self.b['_journal_account_key']()
            if msg.get('binding') != binding:
                raise Rejected('ACCOUNT_BINDING_MISMATCH')
            symbols = msg.get('symbols')
            if not isinstance(symbols, list) or not 1 <= len(symbols) <= 10 or any(not isinstance(s, str) or not 1 <= len(s) <= 30 for s in symbols):
                raise Rejected('SYMBOLS_REQUIRED')
            rows = []
            for symbol in symbols:
                try:
                    rows.append({'ok':True, 'signal':self.signal(symbol), 'analysis_only':True})
                except Rejected as e:
                    rows.append({'ok':False, 'symbol':symbol, 'code':e.code, 'detail':str(e)})
            return {'candidates':rows, 'binding':binding, 'analysis_only':True}, 'ANALYSIS_ONLY'
        account, binding = self.gate(msg.get('binding'))
        if stage == 'target_clear':
            ticket=msg.get('ticket')
            if type(ticket) is not int or ticket<=0:
                raise Rejected('VALID_TICKET_REQUIRED')
            self.targets.pop(ticket,None)
            return {'ticket':ticket}, 'TARGET_DISABLED'
        if stage == 'arm':
            if msg.get('confirmed_demo') is not True or msg.get('binding') != binding:
                raise Rejected('EXPLICIT_DEMO_AUTHORIZATION_REQUIRED')
            self.targets.clear()
            self.arm = {'id':secrets.token_urlsafe(32),'binding':binding,'expires':self.now()+1800,'session':msg.get('_session')}
            return {'arm_id':self.arm['id'],'binding':binding,'expires_at':self.arm['expires']}, 'ARMED_DEMO'
        if stage == 'scan':
            symbols = msg.get('symbols')
            if not isinstance(symbols,list) or not 1 <= len(symbols) <= 10 or any(not isinstance(s,str) or not 1 <= len(s) <= 30 for s in symbols):
                raise Rejected('SYMBOLS_REQUIRED')
            rows=[]
            for symbol in symbols:
                try:
                    c=self.candidate(symbol,binding)
                    rows.append({'ok':True,'candidate_id':c['id'],'signal':c['signal']})
                except Rejected as e:
                    rows.append({'ok':False,'symbol':symbol,'code':e.code,'detail':str(e)})
            return {'candidates':rows,'binding':binding}, 'SCANNED'
        if stage == 'preview':
            row = self.candidates.get(msg.get('candidate_id'))
            if not row or row['binding'] != binding or self.now() > row['signal']['expires_at']:
                raise Rejected('CANDIDATE_EXPIRED_OR_MISMATCHED')
            refreshed = self.candidate(row['signal']['symbol'],binding)
            if refreshed['id'] != row['id']:
                raise Rejected('SIGNAL_CHANGED_RESCAN')
            if row['id'] in self.used_signals:
                raise Rejected('DUPLICATE_SIGNAL')
            signal = row['signal']
            news = self.news(signal['symbol'],binding)
            intent = 'snp_'+secrets.token_hex(16)
            # Preview has its own scoped internal authorization, never a client flag.
            self.active.context={'intent_id':intent,'binding':binding,'news':news,'arm_id':None,'preview':True}
            req={'environment':'demo','symbol':signal['symbol'],'side':signal['side'],'volume':msg.get('volume'), 'lots':msg.get('lots'), 'sl':signal['stop_loss'],'tp':signal['tp'],'signal_context':signal,'intent_id':intent,'strict_min_volume':True}
            try:
                preview=self.b['handle_order_preview'](req)
            finally:
                self.active.context=None
            if preview.get('type') != 'order_preview':
                raise Rejected(self.reason_code(preview.get('message')), preview.get('message'))
            self.previews[intent]={'created':self.now(),'request':req,'preview':preview,'candidate_id':row['id'],'binding':binding,'news':news}
            if len(self.previews)>100:
                self.previews.pop(next(iter(self.previews)))
            return {'intent_id':intent,'preview':preview,'news':news,'candidate_id':row['id']}, 'AWAITING_DEMO_CONFIRMATION'
        if stage in ('execute','target'):
            if not self.arm or self.arm.get('session') != msg.get('_session'):
                raise Rejected('DEMO_AUTHORIZATION_SESSION_MISMATCH')
            self.gate(binding,True,msg.get('arm_id'))
        if stage == 'execute':
            intent=msg.get('intent_id')
            if intent in self.records:
                if self.records[intent]['binding']!=binding:
                    raise Rejected('ACCOUNT_BINDING_MISMATCH')
                return self.records[intent], self.records[intent]['status']
            if self.journal_error:
                raise Rejected(self.journal_error)
            if any(r['status'] in ('SENDING','OUTCOME_UNKNOWN') for r in self.records.values()):
                raise Rejected('PREVIOUS_OUTCOME_UNKNOWN')
            p=self.previews.pop(intent,None)
            if not p or p['binding']!=binding or self.now()-p['created']>30 or msg.get('confirmed_demo') is not True:
                raise Rejected('PREVIEW_EXPIRED_OR_NOT_CONFIRMED')
            if p['candidate_id'] in self.used_signals:
                raise Rejected('DUPLICATE_SIGNAL')
            refreshed=self.candidate(p['request']['symbol'],binding)
            if refreshed['id']!=p['candidate_id']:
                raise Rejected('SIGNAL_CHANGED_RESCAN')
            news=self.news(p['request']['symbol'],binding)
            self.gate(binding,True,msg.get('arm_id'))
            record={'intent_id':intent,'candidate_id':p['candidate_id'],'binding':binding,'symbol':p['request']['symbol'],'status':'SENDING','at':self.now(),
                    'broker':'exness-mt5','environment':'demo','side':p['request']['side'],
                    'request':{k:p['request'][k] for k in ('symbol','side','volume','lots','sl','tp') if k in p['request']},
                    'validated_preview':{k:copy.deepcopy(p['preview'][k]) for k in ('symbol','side','lots','price','sl','tp','quote_time','quality','risk_pct','margin') if k in p['preview']},
                    'authorization':{'confirmed_demo':True,'account_binding_verified':True,'risk_preview_passed':True},
                    'signal':copy.deepcopy(p['request']['signal_context'])}
            self.save(record)  # durable before broker I/O; never ambiguous replay after restart
            self.active.context={'intent_id':intent,'binding':binding,'arm_id':msg['arm_id'],'news':news}
            try:
                result=self.b['handle_order']({**p['request'],'preview_id':p['preview']['preview_id'],'confirmed':True})
            finally:
                self.active.context=None
            valid=result.get('type')=='filled' and result.get('environment')=='demo' and result.get('journal_account_key')==binding and type(result.get('ticket')) is int and result['ticket']>0 and type(result.get('deal')) is int and result['deal']>0
            record.update(status='EXECUTED' if valid else 'OUTCOME_UNKNOWN' if result.get('type')=='filled' or self.b['_MT5_ORDER_UNCERTAIN'] else 'REJECTED',ack=result,at=self.now())
            if valid:
                record['deal']=result['deal']
                record['order']=result['ticket']
            self.save(record)
            if record['status']=='OUTCOME_UNKNOWN':
                self.b['_MT5_ORDER_UNCERTAIN']=True
            return record, record['status']
        if stage in ('monitor','target'):
            self.reconcile_closed(binding)
            positions=self.b['handle_positions']({})
            if positions.get('type')!='positions':
                raise Rejected('POSITIONS_UNAVAILABLE')
            owned=[]
            for record in self.records.values():
                if record['binding']!=binding or record['status']!='EXECUTED':
                    continue
                # Resolve position identity from the acknowledged deal, not a guessed order ID.
                deals=self.b['mt5'].history_deals_get(ticket=record['deal'])
                matches=[d for d in deals or [] if getattr(d,'ticket',None)==record['deal'] and getattr(d,'magic',None)==self.b['MAGIC'] and getattr(d,'symbol',None)==record['ack']['symbol']]
                if len(matches)!=1:
                    continue
                ticket=getattr(matches[0],'position_id',None)
                pos=next((p for p in positions['list'] if p['ticket']==ticket and p['journal_account_key']==binding and p['magic']==self.b['MAGIC'] and p['symbol']==record['ack']['symbol']),None)
                if pos:
                    pos['news_symbol']=record['symbol']
                    configured=self.targets.get(ticket)
                    pos['target_usd']=configured['target'] if configured and configured['binding']==binding else None
                    owned.append(pos)
            if stage=='target':
                ticket=msg.get('ticket');target=msg.get('target_usd')
                if msg.get('confirmed_demo') is not True or not any(p['ticket']==ticket for p in owned) or type(target) not in (float,int) or not math.isfinite(target) or not 0 < target <= 100000:
                    raise Rejected('OWNED_POSITION_AND_EXPLICIT_TARGET_REQUIRED')
                self.targets[ticket]={'target':target,'binding':binding,'arm_id':msg['arm_id']}
                if self.watcher and not self.worker_started:
                    self.worker_started=True
                    threading.Thread(target=self.watch,daemon=True,name='demo-sniper-targets').start()
                return {'ticket':ticket,'target_usd':target}, 'TARGET_AUTHORIZED'
            closures=[]
            if self.journal_error or any(r['status'] in ('SENDING','OUTCOME_UNKNOWN') for r in self.records.values()):
                return {'positions':owned,'closures':[],'code':'PREVIOUS_OUTCOME_UNKNOWN'}, 'MONITORING_BLOCKED'
            for pos in owned:
                target=self.targets.get(pos['ticket'])
                fee=self.b['QUALITY_FEE_PER_LOT']
                if not target or target['binding']!=binding or pos['costs_verified'] is not True or fee is None:
                    continue
                remaining=max(0,fee*pos['volume']-abs(pos['commission'])-abs(pos['fee']))
                pos['remaining_exit_fee_reserve']=remaining
                pos['target_comparable_net']=pos['net_profit_unrounded']-remaining
                if pos['target_comparable_net'] < target['target']:
                    continue
                self.gate(binding,True,target['arm_id'])
                news=self.news(pos['news_symbol'],binding)
                self.gate(binding,True,target['arm_id'])
                intent='snc_'+secrets.token_hex(16)
                # Persist a close attempt too; no automatic retry after ambiguous results.
                row={'intent_id':intent,'candidate_id':'close:'+str(pos['ticket']),'binding':binding,'symbol':pos['symbol'],'status':'SENDING','position_id':pos['ticket'],'target_usd':target['target'],'trigger_comparable_net':pos['target_comparable_net'],'realized_net':None,'realized_net_status':'PENDING_DEALS','at':self.now()}
                self.save(row)
                self.targets.pop(pos['ticket'],None)
                self.active.context={'intent_id':intent,'binding':binding,'arm_id':target['arm_id'],'news':news,'close':True}
                try:
                    result=self.b['handle_close']({'environment':'demo','ticket':pos['ticket'],'intent_id':intent,'confirmed':True,'net_target_usd':target['target']})
                finally:
                    self.active.context=None
                row.update(status='CLOSED' if result.get('type')=='closed' and result.get('environment')=='demo' and result.get('journal_account_key')==binding and result.get('ticket')==pos['ticket'] and type(result.get('deal')) is int and result['deal']>0 else 'OUTCOME_UNKNOWN',ack=result,at=self.now())
                if row['status']=='OUTCOME_UNKNOWN' and result.get('type') in ('close_skipped','error') and not self.b['_MT5_ORDER_UNCERTAIN']:
                    row['status']='CLOSE_REJECTED_NO_RETRY'
                self.save(row);closures.append(row)
                if row['status']=='OUTCOME_UNKNOWN':
                    self.b['_MT5_ORDER_UNCERTAIN']=True
                    break
            return {'positions':owned,'closures':closures}, 'MONITORING'
        raise Rejected('UNKNOWN_SNIPER_STAGE')
