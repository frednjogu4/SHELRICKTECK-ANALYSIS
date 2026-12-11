"""Native MT5 validation/evidence helpers, not an order engine or authorization gate.
No SDK imports, network, storage or broker mutations. Unknown evidence fails closed.
"""
import math
from decimal import Decimal, InvalidOperation


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def retcode_outcome(result):
    """Only explicit non-execution replies are rejections; never retry uncertainty."""
    code = getattr(result, 'retcode', None)
    if type(code) is not int:
        return 'OUTCOME_UNKNOWN'
    if code == 10009:
        return 'ACKNOWLEDGED'  # DONE is NOT independent position/history evidence.
    if code in (10004, 10006, 10013, 10014, 10015, 10016, 10017, 10018,
                10019, 10020, 10021, 10022, 10024, 10026, 10027, 10029, 10030):
        return 'REJECTED'
    # Includes PLACED, PARTIAL, TIMEOUT, CONNECTION, generic ERROR and unknown codes.
    return 'OUTCOME_UNKNOWN'


def filling_modes(info):
    """SYMBOL_FILLING_* bit mask != ORDER_FILLING_* enum. No trial-send fallback.

    RETURN is forbidden for Market Execution (2), even when no flags are set.
    Pending-order-specific RETURN selection remains the pending planner's concern.
    """
    flags = getattr(info, 'filling_mode', None)
    execution = getattr(info, 'trade_exemode', None)
    if type(flags) is not int or flags < 0 or type(execution) is not int or execution not in (0, 1, 2, 3):
        raise ValueError('SYMBOL_FILLING_EVIDENCE_UNVERIFIED')
    modes = []
    if flags & 1:
        modes.append(0)  # ORDER_FILLING_FOK
    if flags & 2:
        modes.append(1)  # ORDER_FILLING_IOC
    if execution != 2:
        modes.append(2)  # ORDER_FILLING_RETURN
    if not modes:
        raise ValueError('SYMBOL_FILLING_UNSUPPORTED')
    return modes


def on_grid(value, step):
    if not finite(value) or not finite(step) or value <= 0 or step <= 0:
        return False
    try:
        ratio = Decimal(str(value)) / Decimal(str(step))
        return abs(ratio - ratio.to_integral_value()) <= Decimal('0.00000001')
    except (InvalidOperation, ZeroDivisionError):
        return False


def request_problem(request, info, tick, *, now, max_quote_age=60):
    """Validate the already risk-approved market request; never silently resize it."""
    if not finite(now) or not finite(max_quote_age) or max_quote_age <= 0:
        return 'QUOTE_TIME_UNVERIFIED'
    bid, ask = getattr(tick, 'bid', None), getattr(tick, 'ask', None)
    millis = getattr(tick, 'time_msc', None)
    stamp = millis / 1000 if finite(millis) and millis > 0 else getattr(tick, 'time', None)
    if not finite(stamp) or not 0 <= now - stamp <= max_quote_age:
        return 'QUOTE_STALE_OR_UNVERIFIED'
    if not finite(bid) or not finite(ask) or not 0 < bid <= ask:
        return 'QUOTE_INVALID'
    if request.get('symbol') != getattr(info, 'name', None) or request.get('type') not in (0, 1) or type(request.get('type')) is not int:
        return 'REQUEST_SYMBOL_OR_SIDE_INVALID'
    volume = request.get('volume')
    vmin, vmax, step = (getattr(info, k, None) for k in ('volume_min', 'volume_max', 'volume_step'))
    if not all(finite(v) and v > 0 for v in (volume, vmin, vmax, step)) or not vmin <= volume <= vmax or not on_grid(volume, step):
        return 'VOLUME_PRECISION_INVALID'
    digits, point = getattr(info, 'digits', None), getattr(info, 'point', None)
    size = getattr(info, 'trade_tick_size', None)
    if type(digits) is not int or not 0 <= digits <= 12 or not finite(point) or point <= 0 or not finite(size) or size <= 0:
        return 'PRICE_METADATA_UNVERIFIED'
    for key in ('price', 'sl', 'tp'):
        if key not in request:
            if key == 'price':
                return 'PRICE_PRECISION_INVALID'
            continue  # Market close has no new protection instructions.
        price = request[key]
        if not on_grid(price, size) or not on_grid(price, 10 ** -digits):
            return 'PRICE_PRECISION_INVALID'
    if request['price'] != (ask if request['type'] == 0 else bid):
        return 'REQUEST_QUOTE_MISMATCH'
    return None


def closed_deal_components(deals, *, position_id, symbol, magic, exit_ticket):
    """Balanced, uniquely linked deal components; NOT complete account P&L.

    Caller must independently verify account identity and absence of the position.
    Reversals/OUT_BY, duplicate tickets and missing fees/volume are not inferred.
    """
    if type(position_id) is not int or position_id <= 0 or not deals:
        raise ValueError('HISTORY_INCOMPLETE')
    tickets, entries, exits, total = set(), [], [], 0.0
    for d in deals:
        ticket, entry, side = (getattr(d, k, None) for k in ('ticket', 'entry', 'type'))
        if (type(ticket) is not int or ticket <= 0 or ticket in tickets
                or type(entry) is not int or entry not in (0, 1) or type(side) is not int or side not in (0, 1)
                or getattr(d, 'position_id', None) != position_id or getattr(d, 'symbol', None) != symbol
                or getattr(d, 'magic', None) != magic or not finite(getattr(d, 'volume', None)) or d.volume <= 0):
            raise ValueError('HISTORY_MISMATCH')
        tickets.add(ticket)
        values = [getattr(d, k, None) for k in ('profit', 'commission', 'swap', 'fee')]
        if not all(finite(v) for v in values):
            raise ValueError('HISTORY_COSTS_UNVERIFIED')
        total += sum(values)
        (entries if entry == 0 else exits).append(d)
    if (len(entries) != 1 or not exits or exit_ticket not in {d.ticket for d in exits}
            or any(d.type == entries[0].type for d in exits)
            or abs(entries[0].volume - sum(d.volume for d in exits)) > 1e-8 or not finite(total)):
        raise ValueError('HISTORY_UNBALANCED')
    return total, sorted(tickets)
