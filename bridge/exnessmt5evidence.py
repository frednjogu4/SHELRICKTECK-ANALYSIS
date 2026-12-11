"""Owner-local MT5 broker evidence; NOT an execution adapter or authorization.

No MetaTrader5 import, initialize/login, symbol selection, order_check/order_send,
release override, journal mutation or automatic retry. Inject the existing native
SDK after independent authentication. Read results must be rechecked by a future
final-send gate; an account/permission snapshot alone never authorizes an order.
All timestamps are UTC seconds. Broker identifiers stay inside this component.
"""
from contextlib import contextmanager
from dataclasses import dataclass, field
import hashlib
import json
import math
import re
import threading
import time


def finite(v):
    try:
        return type(v) in (int, float) and math.isfinite(v)
    except (OverflowError, ValueError):
        return False


def positive(v):
    return finite(v) and v > 0


def integer(v):
    return type(v) is int and 0 < v < 2**63


def digest(value):
    return hashlib.sha256(json.dumps(value, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def value(row, name):
    return row.get(name) if isinstance(row, dict) else getattr(row, name, None)


class EvidenceRejected(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def require(condition, code):
    if not condition:
        raise EvidenceRejected(code)


def close(a, b):
    return finite(a) and finite(b) and math.isclose(a, b, rel_tol=1e-10, abs_tol=1e-10)


@dataclass(frozen=True, repr=False)
class ExnessBinding:
    """Backend-owned exact identity; never populated from an unverified HTTP body."""
    login: int
    server: str
    environment: str
    symbols: tuple
    currency: str = 'USD'

    def __post_init__(self):
        require(integer(self.login) and isinstance(self.server, str)
                and re.fullmatch(r'Exness-[A-Za-z0-9_.-]{1,64}', self.server) is not None,
                'EXNESS_BINDING_INVALID')
        require(self.environment in ('demo', 'real') and self.currency == 'USD', 'EXNESS_BINDING_INVALID')
        require(type(self.symbols) is tuple and 0 < len(self.symbols) <= 100, 'EXNESS_SYMBOL_MAP_INVALID')
        for pair in self.symbols:
            require(type(pair) is tuple and len(pair) == 2 and isinstance(pair[0], str)
                    and re.fullmatch(r'[A-Z0-9/._ -]{1,24}', pair[0]) is not None
                    and isinstance(pair[1], str) and re.fullmatch(r'[A-Za-z0-9_.-]{1,40}', pair[1]) is not None,
                    'EXNESS_SYMBOL_MAP_INVALID')
        require(len({p[0] for p in self.symbols}) == len(self.symbols)
                and len({p[1] for p in self.symbols}) == len(self.symbols), 'EXNESS_SYMBOL_MAP_INVALID')

    @property
    def key(self):
        return digest(['EXNESS', self.login, self.server, self.environment, self.currency])


@dataclass(frozen=True, repr=False)
class EntryIntent:
    """Expected facts from a separately authorized, durable entry intent, not a send request."""
    intent_id: str
    request_hash: str
    account_key: str
    symbol: str
    side: str
    lots: float
    sl: float
    tp: float
    minimum_price: float
    maximum_price: float
    sent_at: float
    magic: int
    comment: str = field(init=False)

    def __post_init__(self):
        require(all(isinstance(s, str) and re.fullmatch(r'[a-f0-9]{64}', s)
                    for s in (self.intent_id, self.request_hash, self.account_key)), 'EXNESS_INTENT_INVALID')
        require(isinstance(self.symbol, str) and self.side in ('BUY', 'SELL') and integer(self.magic)
                and all(positive(n) for n in (self.lots, self.sl, self.tp, self.minimum_price,
                                             self.maximum_price, self.sent_at))
                and self.minimum_price <= self.maximum_price, 'EXNESS_INTENT_INVALID')
        require(self.sl < self.minimum_price <= self.maximum_price < self.tp if self.side == 'BUY'
                else self.tp < self.minimum_price <= self.maximum_price < self.sl, 'EXNESS_INTENT_INVALID')
        object.__setattr__(self, 'comment', 'sht:' + self.intent_id[:24])


class ExnessMT5Evidence:
    """Read-only evidence boundary. Unknown/partial/mismatched fills remain UNKNOWN.

    This cannot replace a broker adapter's context/catalogue/scan/prepare/enter/
    position/close/settlement execution contract. There is deliberately no enter
    or close method, and no production instance is registered by importing it.
    """
    def __init__(self, sdk, binding, *, clock=time.time, max_quote_age=5, max_read_seconds=5):
        require(type(binding) is ExnessBinding, 'EXNESS_BINDING_REQUIRED')
        require(positive(max_quote_age) and max_quote_age <= 5
                and positive(max_read_seconds) and max_read_seconds <= 5, 'EXNESS_FRESHNESS_POLICY_INVALID')
        self.sdk, self.binding, self.now = sdk, binding, clock
        self.max_quote_age, self.max_read_seconds = max_quote_age, max_read_seconds
        self.symbols = dict(binding.symbols)
        self.lock = threading.RLock()
        self.previous_clock = None
        self.clock_unsafe = False

    def _time(self):
        with self.lock:
            try:
                stamp = self.now()
            except Exception:
                self.clock_unsafe = True
                raise EvidenceRejected('EXNESS_CLOCK_UNSAFE') from None
            if not positive(stamp) or self.previous_clock is not None and stamp < self.previous_clock:
                self.clock_unsafe = True
            require(not self.clock_unsafe, 'EXNESS_CLOCK_UNSAFE')
            self.previous_clock = stamp
            return stamp

    def _call(self, method, **kwargs):
        try:
            return getattr(self.sdk, method)(**kwargs)
        except Exception:
            raise EvidenceRejected('EXNESS_NATIVE_READ_UNAVAILABLE') from None

    def _rows(self, method, **kwargs):
        rows = self._call(method, **kwargs)
        require(type(rows) in (tuple, list) and len(rows) <= 10000, 'EXNESS_SNAPSHOT_INCOMPLETE')
        return rows

    def _identity(self):
        account, terminal = self._call('account_info'), self._call('terminal_info')
        expected = 0 if self.binding.environment == 'demo' else 2
        require(value(account, 'login') == self.binding.login and integer(value(account, 'login'))
                and value(account, 'server') == self.binding.server
                and type(value(account, 'trade_mode')) is int and value(account, 'trade_mode') == expected
                and value(account, 'currency') == self.binding.currency
                and isinstance(value(account, 'company'), str)
                and re.search(r'\bExness\b', value(account, 'company'), re.I), 'EXNESS_IDENTITY_OR_MODE_UNVERIFIED')
        require(value(terminal, 'connected') is True, 'EXNESS_TERMINAL_DISCONNECTED')
        return account, terminal

    @contextmanager
    def _read(self):
        with self.lock:
            try:
                at = self._time()
                account, terminal = self._identity()
                yield at, account, terminal
                self._identity()
                require(self._time() - at <= self.max_read_seconds, 'EXNESS_READ_EXPIRED')
            except EvidenceRejected:
                raise
            except Exception:
                raise EvidenceRejected('EXNESS_NATIVE_READ_UNAVAILABLE') from None

    def _native(self, symbol):
        require(isinstance(symbol, str) and symbol in self.symbols, 'EXNESS_SYMBOL_NOT_CONFIGURED')
        return self.symbols[symbol]

    def _info(self, symbol):
        native = self._native(symbol)
        info = self._call('symbol_info', symbol=native)
        require(value(info, 'name') == native and value(info, 'visible') is True
                and positive(value(info, 'point')), 'EXNESS_SYMBOL_UNAVAILABLE')
        return native, info

    def context(self):
        with self._read() as (at, account, terminal):
            positions, orders = self._rows('positions_get'), self._rows('orders_get')
            flags = {'terminal_trade_allowed': value(terminal, 'trade_allowed') is True,
                     'terminal_tradeapi_enabled': value(terminal, 'tradeapi_disabled') is False,
                     'account_trade_allowed': value(account, 'trade_allowed') is True,
                     'account_trade_expert': value(account, 'trade_expert') is True}
            result = {'source': 'EXNESS_MT5_TERMINAL', 'account_key': self.binding.key,
                      'environment': self.binding.environment, 'currency': self.binding.currency,
                      'observed_at': at, 'connection': 'CONNECTED', 'snapshot_complete': True,
                      'positions': len(positions), 'pending_orders': len(orders), 'permission_flags': flags,
                      'execution_authorized': False, 'operator_authentication': 'NOT_VERIFIED_BY_THIS_COMPONENT'}
        return result

    def catalogue(self):
        with self._read() as (at, _account, _terminal):
            rows = self._rows('symbols_get')
            names = [value(r, 'name') for r in rows]
            require(all(isinstance(n, str) and n for n in names) and len(set(names)) == len(names),
                    'EXNESS_CATALOGUE_INVALID')
            found = {value(r, 'name'): r for r in rows}
            result = {'observed_at': at, 'scope': 'EXACT_CONFIGURED_NATIVE_SYMBOLS', 'symbols': [
                {'symbol': display, 'native_symbol': native, 'available': native in found,
                 'visible': value(found.get(native), 'visible') is True}
                for display, native in self.binding.symbols], 'execution_authorized': False}
        return result

    def quote(self, symbol):
        with self._read() as (at, _account, _terminal):
            native, _info = self._info(symbol)
            tick = self._call('symbol_info_tick', symbol=native)
            bid, ask = value(tick, 'bid'), value(tick, 'ask')
            millis = value(tick, 'time_msc')
            require(millis is None or type(millis) is int and 0 <= millis < 2**63, 'EXNESS_QUOTE_STALE_OR_INVALID')
            stamp = millis / 1000 if integer(millis) else value(tick, 'time')
            require(positive(bid) and positive(ask) and ask >= bid and positive(stamp)
                    and 0 <= self._time() - stamp <= self.max_quote_age, 'EXNESS_QUOTE_STALE_OR_INVALID')
            result = {'source': 'EXNESS_MT5_TERMINAL', 'symbol': symbol, 'native_symbol': native,
                      'bid': bid, 'ask': ask, 'quote_at': stamp, 'observed_at': at,
                      'account_key': self.binding.key, 'execution_authorized': False}
        require(0 <= self._time() - stamp <= self.max_quote_age, 'EXNESS_QUOTE_STALE_OR_INVALID')
        return result

    def _position(self, intent, position_id, entry_price):
        require(integer(position_id), 'EXNESS_POSITION_INVALID')
        rows, orders = self._rows('positions_get'), self._rows('orders_get')
        require(len(rows) == 1 and not orders, 'EXNESS_EXPOSURE_UNVERIFIED')
        row = rows[0]
        require(integer(value(row, 'identifier')) and integer(value(row, 'ticket'))
                and value(row, 'identifier') == position_id and value(row, 'ticket') == position_id
                and value(row, 'symbol') == self._native(intent.symbol)
                and integer(value(row, 'magic')) and value(row, 'magic') == intent.magic and value(row, 'comment') == intent.comment
                and type(value(row, 'type')) is int and value(row, 'type') == (0 if intent.side == 'BUY' else 1)
                and close(value(row, 'volume'), intent.lots) and close(value(row, 'price_open'), entry_price)
                and close(value(row, 'sl'), intent.sl) and close(value(row, 'tp'), intent.tp),
                'EXNESS_POSITION_MISMATCH')
        return row

    def verify_entry(self, intent, raw_result):
        require(type(intent) is EntryIntent, 'EXNESS_INTENT_INVALID')
        unknown = {'outcome': 'OUTCOME_UNKNOWN', 'intent_id': intent.intent_id,
                   'request_hash': intent.request_hash, 'code': 'EXNESS_FILL_UNVERIFIED'}
        try:
            require(intent.account_key == self.binding.key, 'EXNESS_INTENT_ACCOUNT_MISMATCH')
            with self._read() as (at, _account, _terminal):
                native, _info = self._info(intent.symbol)
                require(0 <= at - intent.sent_at <= self.max_read_seconds, 'EXNESS_ACK_EXPIRED')
                require(type(value(raw_result, 'retcode')) is int and value(raw_result, 'retcode') == 10009,
                        'EXNESS_NOT_FULL_DONE')
                deal_id, order_id = value(raw_result, 'deal'), value(raw_result, 'order')
                require(integer(deal_id) and integer(order_id), 'EXNESS_BROKER_IDS_INVALID')
                request = value(raw_result, 'request')
                expected = {'action': 1, 'type': 0 if intent.side == 'BUY' else 1, 'symbol': native,
                            'volume': intent.lots, 'sl': intent.sl, 'tp': intent.tp,
                            'magic': intent.magic, 'comment': intent.comment}
                require(all(type(value(request, k)) is type(v) and value(request, k) == v
                            if k in ('action', 'type', 'magic') else value(request, k) == v
                            for k, v in expected.items()), 'EXNESS_REQUEST_ECHO_MISMATCH')
                rows = self._rows('history_deals_get', ticket=deal_id)
                require(len(rows) == 1, 'EXNESS_DEAL_MISSING')
                deal = rows[0]
                price, volume, position_id = value(deal, 'price'), value(deal, 'volume'), value(deal, 'position_id')
                stamp = value(deal, 'time_msc')
                require(integer(stamp) and intent.sent_at <= stamp / 1000 <= self._time()
                        and integer(value(deal, 'ticket')) and integer(value(deal, 'order'))
                        and value(deal, 'ticket') == deal_id and value(deal, 'order') == order_id
                        and value(deal, 'symbol') == native and integer(value(deal, 'magic')) and value(deal, 'magic') == intent.magic
                        and value(deal, 'comment') == intent.comment
                        and type(value(deal, 'entry')) is int and value(deal, 'entry') == 0
                        and type(value(deal, 'type')) is int and value(deal, 'type') == expected['type']
                        and close(volume, intent.lots) and close(value(raw_result, 'volume'), volume)
                        and positive(price) and intent.minimum_price <= price <= intent.maximum_price
                        and close(value(raw_result, 'price'), price), 'EXNESS_DEAL_MISMATCH')
                self._position(intent, position_id, price)
                result = {'outcome': 'FILLED', 'intent_id': intent.intent_id, 'request_hash': intent.request_hash,
                          'broker_ref': digest([self.binding.key, deal_id, order_id, position_id]),
                          'lots': volume, 'price': price, 'observed_at': at, 'execution_authorized': False}
            require(0 <= self._time() - intent.sent_at <= self.max_read_seconds, 'EXNESS_ACK_EXPIRED')
            return result
        except Exception:
            # After a possible send, a read/validation failure is NOT proof of rejection.
            # No raw provider exception, echoed credentials or optimistic retry escapes.
            return unknown

    def settlement(self, intent, *, entry_ticket, position_id):
        """Attributed deal components only; never claims complete account net P&L."""
        require(type(intent) is EntryIntent and integer(entry_ticket) and integer(position_id), 'EXNESS_INTENT_INVALID')
        require(intent.account_key == self.binding.key, 'EXNESS_INTENT_ACCOUNT_MISMATCH')
        with self._read() as (at, _account, _terminal):
            positions, orders = self._rows('positions_get'), self._rows('orders_get')
            require(not positions and not orders, 'EXNESS_ACCOUNT_NOT_FLAT')
            rows = self._rows('history_deals_get', position=position_id)
            require(rows, 'EXNESS_HISTORY_UNAVAILABLE')
            tickets, entries, exits, net = set(), [], [], 0.0
            for row in rows:
                ticket, entry, side, stamp = (value(row, k) for k in ('ticket', 'entry', 'type', 'time_msc'))
                require(integer(ticket) and ticket not in tickets and integer(value(row, 'order'))
                        and integer(value(row, 'position_id')) and value(row, 'position_id') == position_id and value(row, 'symbol') == self._native(intent.symbol)
                        and integer(value(row, 'magic')) and value(row, 'magic') == intent.magic and integer(stamp)
                        and intent.sent_at <= stamp / 1000 <= self._time()
                        and positive(value(row, 'volume')) and type(entry) is int and entry in (0, 1)
                        and type(side) is int and side == ((0 if intent.side == 'BUY' else 1) if entry == 0 else (1 if intent.side == 'BUY' else 0)),
                        'EXNESS_HISTORY_MISMATCH')
                tickets.add(ticket)
                components = [value(row, k) for k in ('profit', 'commission', 'swap', 'fee')]
                require(all(finite(n) for n in components), 'EXNESS_COST_COMPONENTS_UNVERIFIED')
                net += sum(components)
                (entries if entry == 0 else exits).append(row)
            require(len(entries) == 1 and value(entries[0], 'ticket') == entry_ticket
                    and value(entries[0], 'comment') == intent.comment and exits
                    and close(value(entries[0], 'volume'), intent.lots)
                    and close(sum(value(r, 'volume') for r in exits), intent.lots)
                    and finite(net), 'EXNESS_HISTORY_INCOMPLETE')
            entry_price = value(entries[0], 'price')
            require(positive(entry_price) and intent.minimum_price <= entry_price <= intent.maximum_price
                    and all(positive(value(r, 'price')) and value(r, 'time_msc') >= value(entries[0], 'time_msc') for r in exits),
                    'EXNESS_HISTORY_MISMATCH')
            result = {'status': 'POSITION_CLOSED_HISTORY_OBSERVED', 'observed_at': at,
                      'broker_ref': digest([self.binding.key, entry_ticket, position_id]),
                      'attributed_net_usd': net, 'deal_count': len(rows), 'flat_observed': True,
                      'costs_verified': False, 'execution_authorized': False,
                      'notice': 'Sum of linked deal profit, commission, swap and fee only. Unlinked account charges and history completeness require independent reconciliation. Not execution authority.'}
        return result
