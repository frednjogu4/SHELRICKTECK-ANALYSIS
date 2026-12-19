"""Guarded DEMO amendments and exits. No release unlock or autonomous authority.
Each mutation needs an account/session-bound preview, explicit confirmation,
fsynced intent and a fresh broker check. Ambiguous outcomes are never retried.
"""
from mt5support import retcode_outcome
from contextlib import contextmanager
import copy
import json
import math
import os
from pathlib import Path
import secrets
import threading
import time


class ManagementRejected(Exception):
    pass


def finite(v):
    return type(v) in (int, float) and math.isfinite(v)


def positive(v):
    return finite(v) and v > 0


class DemoOrderManagement:
    ACTIONS = ('modify_position', 'modify_pending', 'partial_close', 'close_position', 'cancel_pending')

    def __init__(self, bridge, journal, clock=time.time):
        self.b, self.path, self.now = bridge, Path(journal), clock
        self.previews = {}
        self.records = {}
        self.error = None
        self.lock = threading.RLock()
        self.load()

    def load(self):
        try:
            if not self.path.exists():
                return
            if self.path.stat().st_size > 5_000_000:
                raise ValueError('JOURNAL_FULL')
            text = self.path.read_text(encoding='utf-8')
            if text and not text.endswith('\n'):
                raise ValueError('JOURNAL_TORN_WRITE')
            records = {}
            for line in text.splitlines():
                row = json.loads(line)
                if row.get('schema') != 'demo-management-v1' or row.get('status') not in ('SENDING', 'ACKNOWLEDGED', 'REJECTED', 'OUTCOME_UNKNOWN'):
                    raise ValueError('JOURNAL_INVALID')
                if not isinstance(row.get('intent_id'), str) or not isinstance(row.get('binding'), str):
                    raise ValueError('JOURNAL_INVALID')
                old = records.get(row['intent_id'])
                if old and (any(old.get(k) != row.get(k) for k in ('binding', 'action', 'ticket', 'symbol', 'request'))
                            or old['status'] != 'SENDING' and row['status'] != old['status']):
                    raise ValueError('JOURNAL_INCONSISTENT_TRANSITION')
                records[row['intent_id']] = row
            if any(key not in records for key in self.records):
                raise ValueError('JOURNAL_TRUNCATED')
            self.records = records
        except Exception:
            self.error = 'MANAGEMENT_JOURNAL_UNVERIFIABLE'
            self.b['_MT5_ORDER_UNCERTAIN'] = True
        finally:
            # Survive restart: legacy/manual/Sniper paths also honor this latch.
            if self.unresolved():
                self.b['_MT5_ORDER_UNCERTAIN'] = True

    @contextmanager
    def lease(self):
        """Cross-process write/send serialization, including dedup refresh under lock."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        stream = open(str(self.path)+'.lock', 'a+b')
        locked = False
        try:
            try:
                if os.name == 'nt':
                    import msvcrt
                    if stream.seek(0, os.SEEK_END) == 0:
                        stream.write(b'0'); stream.flush()
                    stream.seek(0); msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                locked = True
            except Exception:
                raise ManagementRejected('MANAGEMENT_JOURNAL_BUSY')
            self.load()
            if self.error:
                raise ManagementRejected(self.error)
            yield
        finally:
            if locked:
                if os.name == 'nt':
                    stream.seek(0); msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
            stream.close()

    def save(self, row):
        try:
            if self.path.exists() and self.path.stat().st_size > 5_000_000:
                raise OSError('full')
            fd = os.open(self.path, os.O_CREAT | os.O_WRONLY | os.O_APPEND, 0o600)
            with os.fdopen(fd, 'a', encoding='utf-8') as stream:
                stream.write(json.dumps(row, allow_nan=False)+'\n'); stream.flush(); os.fsync(stream.fileno())
            self.records[row['intent_id']] = copy.deepcopy(row)
        except Exception:
            self.error = 'MANAGEMENT_JOURNAL_WRITE_FAILED'
            self.b['_MT5_ORDER_UNCERTAIN'] = True
            raise ManagementRejected(self.error)

    def unresolved(self, except_intent=None):
        return bool(self.error) or any(r['status'] in ('SENDING', 'OUTCOME_UNKNOWN') for key,r in self.records.items() if key!=except_intent)

    def local(self, msg):
        """True only when the bridge release guard admitted this request on the owner-authorized
        local-manual path (PC-local app marker, explicit confirmation, MT5-matched mode)."""
        try:
            return self.b['_local_manual'](msg) is True
        except Exception:
            return False

    def gate(self, msg, binding=None, sending_intent=None):
        b = self.b
        local = self.local(msg)
        if local:
            # Owner extension (local-manual-v2): DEMO or REAL, mode must equal what MT5 reports.
            environment = msg.get('environment')
            if environment not in b['LOCAL_MANUAL_POLICY']['environments']:
                raise ManagementRejected('ACCOUNT_MODE_NOT_ENABLED')
        else:
            if b['RELEASE_POLICY'].get('executionAvailable') is not True:
                raise ManagementRejected('RELEASE_EXECUTION_UNAVAILABLE')
            if msg.get('environment') != 'demo':
                raise ManagementRejected('DEMO_MANAGEMENT_ONLY')
            environment = 'demo'
        if b['MT5_AUTH_TEST_MODE']:
            raise ManagementRejected('AUTH_TEST_EXECUTION_DISABLED')
        if b['_EMERGENCY_STOP']:
            raise ManagementRejected('EMERGENCY_STOP')
        sniper = b['_DEMO_SNIPER']
        if b['_MT5_ORDER_UNCERTAIN'] or self.unresolved(sending_intent) or sniper.journal_error or any(r.get('status') in ('SENDING', 'OUTCOME_UNKNOWN') for r in sniper.records.values()):
            raise ManagementRejected('OUTCOME_RECONCILIATION_REQUIRED')
        if not local and b['MT5_MANUAL_CLOSE_ENABLED'] is not True:
            raise ManagementRejected('MT5_MANAGEMENT_ENGINE_DISABLED')
        if b['_locked_identity_error']():
            raise ManagementRejected('ACCOUNT_IDENTITY_UNVERIFIED')
        account,terminal=b['mt5'].account_info(),b['mt5'].terminal_info()
        mode_name = 'ACCOUNT_TRADE_MODE_DEMO' if environment == 'demo' else 'ACCOUNT_TRADE_MODE_REAL'
        expected_mode = getattr(b['mt5'], mode_name, None)
        if (account is None or terminal is None or expected_mode is None or getattr(account,'trade_mode',None)!=expected_mode
                or getattr(account,'login',None)!=b['_LOCKED_LOGIN'] or str(getattr(account,'server','')).casefold()!=str(b['_LOCKED_SERVER']).casefold()):
            raise ManagementRejected('ACCOUNT_IDENTITY_OR_MODE_MISMATCH' if local else 'DEMO_ACCOUNT_IDENTITY_MISMATCH')
        if local:
            # Same permission facts as local-manual market orders; an explicit API disable still blocks.
            if (any(getattr(obj,name,None) is not True for obj,name in ((account,'trade_allowed'),(terminal,'connected'),(terminal,'trade_allowed')))
                    or getattr(terminal,'tradeapi_disabled',False) is True or getattr(account,'trade_expert',True) is False):
                raise ManagementRejected('MT5_API_PERMISSION_UNVERIFIED')
        elif any(getattr(obj,name,None) is not True for obj,name in ((account,'trade_expert'),(account,'trade_allowed'),(terminal,'connected'),(terminal,'trade_allowed'))) or getattr(terminal,'tradeapi_disabled',None) is not False:
            raise ManagementRejected('MT5_API_PERMISSION_UNVERIFIED')
        # Reducing exposure must not be blocked merely because free margin/equity fell.
        key = b['_journal_account_key']()
        if not isinstance(msg.get('binding'), str) or msg['binding'] != key or binding is not None and key != binding:
            raise ManagementRejected('ACCOUNT_BINDING_MISMATCH')
        if local:
            # The account-session guard already verified this socket/HTTP session's consent.
            if not isinstance(msg.get('_session'), str) or not msg['_session']:
                raise ManagementRejected('AUTHENTICATED_SESSION_REQUIRED')
        elif msg.get('_session') not in b['_DEMO_SNIPER'].sessions:
            raise ManagementRejected('PERSISTENT_AUTHENTICATED_SOCKET_REQUIRED')
        return account, key

    def build(self, msg, local=False):
        action, ticket = msg.get('action'), msg.get('ticket')
        if action not in self.ACTIONS or type(ticket) is not int or ticket <= 0:
            raise ManagementRejected('VALID_ACTION_AND_EXACT_TICKET_REQUIRED')
        m = self.b['mt5']
        positions, orders = m.positions_get(), m.orders_get()
        if positions is None or orders is None:
            raise ManagementRejected('EXPOSURE_SNAPSHOT_UNVERIFIED')
        pending = action in ('modify_pending', 'cancel_pending')
        rows = orders if pending else positions
        matches = [p for p in rows if getattr(p, 'ticket', None) == ticket]
        if len(matches) != 1:
            raise ManagementRejected('EXACT_OPEN_TICKET_REQUIRED')
        p = matches[0]
        # Never amend another strategy's ticket. Manual MT5 positions can be managed in MT5.
        if getattr(p, 'magic', None) != self.b['MAGIC']:
            raise ManagementRejected('POSITION_OWNERSHIP_UNVERIFIED')
        symbol = getattr(p, 'symbol', None)
        if not isinstance(symbol, str) or not symbol:
            raise ManagementRejected('BROKER_SYMBOL_UNVERIFIED')
        info, tick = m.symbol_info(symbol), m.symbol_info_tick(symbol)
        if info is None or getattr(info, 'name', None) != symbol or tick is None:
            raise ManagementRejected('BROKER_METADATA_UNVERIFIED')
        bid, ask, stamp = (getattr(tick, k, None) for k in ('bid', 'ask', 'time'))
        if any(not positive(v) for v in (bid, ask, stamp)) or ask < bid or not 0 <= self.now()-stamp <= 30:
            raise ManagementRejected('QUOTE_STALE_OR_INVALID')
        point = getattr(info, 'point', None)
        stop_points, freeze_points = getattr(info, 'trade_stops_level', None), getattr(info, 'trade_freeze_level', None)
        if not positive(point) or any(not finite(v) or v < 0 for v in (stop_points, freeze_points)):
            raise ManagementRejected('BROKER_STOPS_OR_FREEZE_UNVERIFIED')
        vmin, vmax, step, volume = (getattr(info, 'volume_min', None), getattr(info, 'volume_max', None), getattr(info, 'volume_step', None), getattr(p, 'volume_current' if pending else 'volume', None))
        if any(not positive(v) for v in (vmin, vmax, step, volume)):
            raise ManagementRejected('BROKER_VOLUME_UNVERIFIED')
        kind = getattr(p, 'type', None)
        buy_pending = [getattr(m, k, None) for k in ('ORDER_TYPE_BUY_LIMIT', 'ORDER_TYPE_BUY_STOP')]
        sell_pending = [getattr(m, k, None) for k in ('ORDER_TYPE_SELL_LIMIT', 'ORDER_TYPE_SELL_STOP')]
        if kind is None or kind not in (buy_pending+sell_pending if pending else [m.POSITION_TYPE_BUY,m.POSITION_TYPE_SELL]):
            raise ManagementRejected('BROKER_ORDER_TYPE_UNSUPPORTED')
        is_buy = kind in buy_pending if pending else kind == m.POSITION_TYPE_BUY
        side = 'BUY' if is_buy else 'SELL'
        price = ask if is_buy else bid
        # All original order facts are bound into the preview. A partial fill/change forces a new review.
        fingerprint = {'ticket':ticket,'symbol':symbol,'type':kind,'volume':volume,'sl':getattr(p,'sl',None),'tp':getattr(p,'tp',None),
                       'entry':getattr(p,'price_open',None),'expiration':getattr(p,'time_expiration',None),'magic':p.magic}
        if action == 'cancel_pending':
            if not positive(fingerprint['entry']) or abs(fingerprint['entry']-price) <= freeze_points*point:
                raise ManagementRejected('PENDING_ORDER_FROZEN')
            return {'action':m.TRADE_ACTION_REMOVE,'order':ticket,'symbol':symbol,'magic':self.b['MAGIC']}, fingerprint, side
        if action in ('partial_close','close_position'):
            requested = msg.get('lots') if action == 'partial_close' else volume
            if not positive(requested) or requested > volume or requested > vmax or requested < vmin or abs(requested/step-round(requested/step))>1e-7:
                raise ManagementRejected('CLOSE_VOLUME_INVALID')
            remainder = round(volume-requested,8)
            if action == 'partial_close' and (remainder < vmin or abs(remainder/step-round(remainder/step))>1e-7):
                raise ManagementRejected('PARTIAL_CLOSE_REMAINDER_INVALID')
            close_price = bid if is_buy else ask
            # Opposite deal type is REQUIRED to close the exact position, not a signal-side flip.
            return {'action':m.TRADE_ACTION_DEAL,'position':ticket,'symbol':symbol,'volume':requested,
                    'type':m.ORDER_TYPE_SELL if is_buy else m.ORDER_TYPE_BUY,'price':close_price,
                    'deviation':10,'magic':self.b['MAGIC'],'type_time':m.ORDER_TIME_GTC,'type_filling':self.b['fillings_for'](info)[0]}, fingerprint, side
        sl, tp = msg.get('sl'), msg.get('tp')
        if not positive(sl) or not positive(tp):
            raise ManagementRejected('PROTECTION_REMOVAL_FORBIDDEN')
        direction = 1 if is_buy else -1
        old_sl = getattr(p, 'sl', None)
        if not positive(old_sl):
            raise ManagementRejected('EXISTING_STOP_UNVERIFIED')
        distance = max(stop_points,freeze_points)*point
        if action == 'modify_position':
            # Trailing into profit is allowed, widening/removing the old stop is not.
            reference = bid if is_buy else ask
            if (sl-old_sl)*direction < -point*1e-6:
                raise ManagementRejected('STOP_RISK_INCREASE_FORBIDDEN')
            if (reference-sl)*direction <= distance or (tp-reference)*direction <= distance:
                raise ManagementRejected('STOPS_OR_FREEZE_DISTANCE')
            if abs(reference-old_sl) <= freeze_points*point or positive(getattr(p,'tp',None)) and abs(reference-p.tp) <= freeze_points*point:
                raise ManagementRejected('POSITION_PROTECTION_FROZEN')
            return {'action':m.TRADE_ACTION_SLTP,'position':ticket,'symbol':symbol,'sl':sl,'tp':tp,'magic':self.b['MAGIC']}, fingerprint, side
        entry, expires = msg.get('entry_price'), msg.get('expiration')
        old_expiry = getattr(p, 'time_expiration', None)
        if local:
            # Local manual pending orders may be good-till-cancelled (expiry 0). An amendment
            # can keep or shorten the expiry, never extend it, and never adds lots or stop risk.
            if not positive(entry) or type(expires) is not int or not finite(old_expiry) or old_expiry < 0:
                raise ManagementRejected('PENDING_PRICE_OR_EXPIRY_INVALID')
            if expires != 0 and not (self.now()+60 < expires and (old_expiry == 0 or expires <= old_expiry)):
                raise ManagementRejected('PENDING_PRICE_OR_EXPIRY_INVALID')
            if expires == 0 and old_expiry != 0:
                raise ManagementRejected('PENDING_EXPIRY_EXTENSION_FORBIDDEN')
        elif not positive(entry) or type(expires) is not int or not finite(old_expiry) or not self.now()+5 < expires <= min(old_expiry,self.now()+300):
            raise ManagementRejected('PENDING_PRICE_OR_EXPIRY_INVALID')
        if abs(p.price_open-price) <= freeze_points*point:
            raise ManagementRejected('PENDING_ORDER_FROZEN')
        below = kind in (getattr(m,'ORDER_TYPE_BUY_LIMIT',None),getattr(m,'ORDER_TYPE_SELL_STOP',None))
        if (price-entry if below else entry-price) <= distance or (entry-sl)*direction <= distance or (tp-entry)*direction <= distance:
            raise ManagementRejected('PENDING_PRICE_OR_PROTECTION_INVALID')
        # No added lots and no larger monetary stop risk on a pending amendment.
        action_type = m.ORDER_TYPE_BUY if is_buy else m.ORDER_TYPE_SELL
        old_loss = m.order_calc_profit(action_type,symbol,volume,p.price_open,old_sl)
        loss = m.order_calc_profit(action_type,symbol,volume,entry,sl)
        reward = m.order_calc_profit(action_type,symbol,volume,entry,tp)
        account = m.account_info()
        if not account or not positive(getattr(account,'equity',None)) or any(not finite(v) for v in (old_loss,loss,reward)) or old_loss>=0 or loss>=0 or reward<=0 or abs(loss)>abs(old_loss)+1e-8:
            raise ManagementRejected('PENDING_STOP_RISK_INCREASE_OR_UNKNOWN')
        fee = self.b['QUALITY_FEE_PER_LOT']; slip_points=self.b['QUALITY_SLIPPAGE_POINTS']
        if not finite(fee) or fee<0 or not finite(slip_points) or slip_points<0:
            raise ManagementRejected('COSTS_UNVERIFIED')
        from execution_quality import evaluate_quality
        spread=m.order_calc_profit(action_type,symbol,volume,entry,entry-direction*(ask-bid))
        slip=m.order_calc_profit(action_type,symbol,volume,entry,entry-direction*point*slip_points)
        quality=evaluate_quality(side=side,bid=bid,ask=ask,entry=entry,sl=sl,tp=tp,equity=account.equity,loss=loss,reward=reward,
                                 spread_cost=abs(spread) if finite(spread) else None,slippage_cost=abs(slip) if finite(slip) else None,fees=fee*volume,
                                 max_risk_pct=self.b['_manual_risk_pct']() if local else None)  # owner-set or manual default
        daily=self.b['_mt5_daily_net']()
        daily_fraction = self.b['_manual_daily_loss_pct']()/100 if local else .01
        if not quality['ok'] or not finite(daily) or daily<=-account.equity*daily_fraction:
            raise ManagementRejected('PENDING_RISK_COST_OR_DAILY_LIMIT')
        if local and expires == 0:
            return {'action':m.TRADE_ACTION_MODIFY,'order':ticket,'symbol':symbol,'price':entry,'sl':sl,'tp':tp,
                    'type_time':m.ORDER_TIME_GTC,'expiration':0,'magic':self.b['MAGIC']}, fingerprint, side
        return {'action':m.TRADE_ACTION_MODIFY,'order':ticket,'symbol':symbol,'price':entry,'sl':sl,'tp':tp,
                'type_time':m.ORDER_TIME_SPECIFIED,'expiration':expires,'magic':self.b['MAGIC']}, fingerprint, side

    def check(self, request):
        result=self.b['mt5'].order_check(copy.deepcopy(request))
        if type(getattr(result,'retcode',None)) is not int or result.retcode!=0:
            raise ManagementRejected('ORDER_CHECK_REJECTED')

    def run(self, msg):
        stage=msg.get('type','').removeprefix('management_')
        request_id=secrets.token_hex(16)
        try:
            with self.lock, self.b['_ORDER_LOCK'], self.lease():
                if stage=='history':
                    local_reader = (msg.get('_local_app') is self.b.get('_LOCAL_APP_PEER') and self.b['LOCAL_MANUAL_POLICY']['enabled'] is True
                                    and isinstance(msg.get('_session'), str) and bool(msg.get('_session')))
                    if self.b['_locked_identity_error']() or (msg.get('_session') not in self.b['_DEMO_SNIPER'].sessions and not local_reader) or msg.get('binding')!=self.b['_journal_account_key']():
                        raise ManagementRejected('ACCOUNT_BINDING_OR_SESSION_UNVERIFIED')
                    rows=[r for r in self.records.values() if r['binding']==msg['binding']]
                    return {'type':'management_result','ok':True,'request_id':request_id,'data':{'records':copy.deepcopy(rows)}}
                local=self.local(msg)
                account,binding=self.gate(msg)
                if stage=='preview':
                    generation = self.b['_STOP_GENERATION']
                    request,fingerprint,side=self.build(msg, local=local); self.check(request); self.gate(msg,binding)
                    if generation != self.b['_STOP_GENERATION']:
                        raise ManagementRejected('MANAGEMENT_STOP_CHANGED_DURING_CHECK')
                    intent=secrets.token_urlsafe(32)
                    self.previews={k:v for k,v in self.previews.items() if self.now()-v['at']<=30}
                    if len(self.previews)>=32:
                        raise ManagementRejected('PREVIEW_LIMIT_REACHED')
                    original={k:copy.deepcopy(msg[k]) for k in ('environment','binding','action','ticket','lots','sl','tp','entry_price','expiration') if k in msg}
                    self.previews[intent]={'at':self.now(),'session':msg['_session'],'binding':binding,'generation':self.b['_STOP_GENERATION'],
                                           'input':original,'request':request,'fingerprint':fingerprint,'side':side,'local':local}
                    data={'intent_id':intent,'expires_at':self.now()+30,'action':msg['action'],'request':request,'position_side':side,'order_sent':False,
                          'environment':msg.get('environment'),'local_manual':local,'fingerprint':copy.deepcopy(fingerprint)}
                elif stage=='submit':
                    intent=msg.get('intent_id')
                    if not isinstance(intent, str) or not 16 <= len(intent) <= 128:
                        raise ManagementRejected('VALID_INTENT_REQUIRED')
                    # Durable duplicate IDs never send again, including explicit rejections.
                    if intent in self.records:
                        row=self.records[intent]
                        if row['binding']!=binding:
                            raise ManagementRejected('ACCOUNT_BINDING_MISMATCH')
                        return {'type':'management_result','ok':True,'request_id':request_id,'data':copy.deepcopy(row)}
                    p=self.previews.pop(intent,None)
                    if msg.get('confirmed') is not True or not p or p['session']!=msg['_session'] or p['binding']!=binding or not 0<=self.now()-p['at']<=30 or p['generation']!=self.b['_STOP_GENERATION']:
                        raise ManagementRejected('FRESH_CONFIRMED_MANAGEMENT_PREVIEW_REQUIRED')
                    # A preview made on one path can never be submitted on the other, nor for another action/mode.
                    if p.get('local', False) is not local or (local and (msg.get('action')!=p['input'].get('action') or msg.get('environment')!=p['input'].get('environment'))):
                        raise ManagementRejected('PREVIEW_PATH_OR_ACTION_CHANGED')
                    plan={**p['input'],'_session':msg['_session']}
                    request,fingerprint,side=self.build(plan, local=local)
                    if fingerprint!=p['fingerprint']:
                        raise ManagementRejected('POSITION_OR_PENDING_ORDER_CHANGED')
                    old=p['request']
                    if any(request.get(k)!=old.get(k) for k in request if k!='price'):
                        raise ManagementRejected('MANAGEMENT_PLAN_CHANGED')
                    if 'price' in request and request['action']==self.b['mt5'].TRADE_ACTION_DEAL:
                        info=self.b['mt5'].symbol_info(request['symbol'])
                        if abs(request['price']-old['price'])>info.point*request['deviation']:
                            raise ManagementRejected('CLOSE_QUOTE_MOVED')
                    elif request.get('price')!=old.get('price'):
                        raise ManagementRejected('MANAGEMENT_PLAN_CHANGED')
                    self.check(request); self.gate(msg,binding)
                    current,current_fingerprint,_=self.build(plan, local=local)
                    if current!=request or current_fingerprint!=fingerprint:
                        raise ManagementRejected('MANAGEMENT_EVIDENCE_CHANGED_DURING_CHECK')
                    if self.now()-p['at']>30 or p['generation']!=self.b['_STOP_GENERATION']:
                        raise ManagementRejected('MANAGEMENT_PREVIEW_EXPIRED_OR_STOP_CHANGED')
                    row={'schema':'demo-management-v1','intent_id':intent,'binding':binding,'status':'SENDING','action':p['input']['action'],
                         'position_side':side,'at':self.now(),'symbol':request['symbol'],'ticket':p['input']['ticket'],'request':request,
                         'environment':p['input'].get('environment'),'path':'local-manual' if local else 'demo-management'}
                    self.save(row)  # SENDING is durable BEFORE the only broker send.
                    try:
                        current,current_fingerprint,_=self.build(plan, local=local)
                        if current!=request or current_fingerprint!=fingerprint:
                            raise ManagementRejected('MANAGEMENT_EVIDENCE_CHANGED_DURING_RESERVATION')
                        self.gate(msg,binding,sending_intent=intent)
                        if not 0<=self.now()-p['at']<=30 or p['generation']!=self.b['_STOP_GENERATION']:
                            raise ManagementRejected('MANAGEMENT_PREVIEW_EXPIRED_OR_STOP_CHANGED')
                    except ManagementRejected:
                        row.update(status='REJECTED',code='AUTHORIZATION_CHANGED_BEFORE_SEND');self.save(row);raise
                    try:
                        result=self.b['mt5'].order_send(copy.deepcopy(request))
                        retcode=getattr(result,'retcode',None)
                        echo=getattr(result,'request',None)
                        matches=echo is not None and all(getattr(echo,k,None)==v for k,v in request.items())
                        request_id_broker=getattr(result,'request_id',None)
                        row.update(at=self.now(),retcode=retcode if type(retcode) is int else None)
                        if not matches or type(request_id_broker) is not int or request_id_broker<=0:
                            row.update(status='OUTCOME_UNKNOWN',code='BROKER_ACK_MISMATCH')
                        elif retcode==self.b['mt5'].TRADE_RETCODE_DONE:
                            # Never infer final profit or a flat account from DONE alone.
                            if request['action']==self.b['mt5'].TRADE_ACTION_DEAL and (not positive(getattr(result,'price',None)) or not positive(getattr(result,'deal',None)) or not finite(getattr(result,'volume',None)) or abs(result.volume-request['volume'])>1e-8):
                                row.update(status='OUTCOME_UNKNOWN',code='FILL_EVIDENCE_UNVERIFIED')
                            else:
                                row.update(status='ACKNOWLEDGED',code='BROKER_DONE',broker_request_id=request_id_broker,
                                           price=getattr(result,'price',None) if finite(getattr(result,'price',None)) else None,
                                           volume=request.get('volume'),deal=getattr(result,'deal',None) if type(getattr(result,'deal',None)) is int else None)
                        elif retcode_outcome(result) == 'REJECTED':
                            row.update(status='REJECTED',code='BROKER_REJECTED_NO_RETRY')
                        else:
                            row.update(status='OUTCOME_UNKNOWN',code='PARTIAL_PENDING_OR_UNKNOWN_OUTCOME')
                    except Exception:
                        row.update(status='OUTCOME_UNKNOWN',code='SEND_OUTCOME_UNKNOWN',at=self.now())
                    if row['status']=='OUTCOME_UNKNOWN':
                        self.b['_MT5_ORDER_UNCERTAIN']=True
                    self.save(row);data=copy.deepcopy(row)
                else:
                    raise ManagementRejected('UNKNOWN_MANAGEMENT_STAGE')
            return {'type':'management_result','ok':True,'request_id':request_id,'data':data}
        except ManagementRejected as e:
            return {'type':'management_result','ok':False,'request_id':request_id,'code':str(e)}
        except Exception:
            return {'type':'management_result','ok':False,'request_id':request_id,'code':'MANAGEMENT_EVIDENCE_OR_JOURNAL_UNAVAILABLE'}
