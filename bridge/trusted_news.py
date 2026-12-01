"""Independent validator for the exact provider packet attested by local Node.
No client clearance booleans. Separate signing key, never exposed to browser.
"""
import datetime
import hashlib
import hmac
import json
import math
from pathlib import Path
POLICY = json.loads(Path(__file__).with_name('news_policy.json').read_text())

class NewsBlocked(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code

def currencies(symbol):
    clean = str(symbol).replace('/', '')
    if clean in POLICY['instruments']:
        return POLICY['instruments'][clean]
    known = set(POLICY['countries'].values())
    if len(clean) == 6 and clean[:3] in known and clean[3:] in known:
        return list(dict.fromkeys([clean[:3], clean[3:]]))
    raise NewsBlocked('NEWS_INSTRUMENT_UNSUPPORTED')

def stamp(value):
    try:
        if not isinstance(value, str) or 'T' not in value:
            return float('nan')
        d = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
        return d.replace(tzinfo=datetime.timezone.utc).timestamp() if d.tzinfo is None else d.timestamp()
    except (ValueError, TypeError):
        return float('nan')

def validate_packet(p, *, symbol, binding, nonce, now):
    def block(code):
        raise NewsBlocked(code)
    ccy = currencies(symbol)
    if not isinstance(p, dict) or any(p.get(k) != v for k, v in [('version', POLICY['version']), ('origin', POLICY['origin']), ('symbol', symbol), ('binding', binding), ('nonce', nonce)]):
        block('NEWS_BINDING_INVALID')
    if any(type(p.get(k)) not in (int, float) or not math.isfinite(p[k]) for k in ['fetchedAt', 'httpDate', 'from', 'to']):
        block('NEWS_STALE_OR_INCOMPLETE')
    if now < p['fetchedAt']-2 or now-p['fetchedAt'] > POLICY['ttlSeconds'] or abs(p['fetchedAt']-p['httpDate']) > POLICY['httpDateMaxAgeSeconds'] or p['from'] > now-POLICY['afterSeconds'] or p['to'] < now+POLICY['beforeSeconds']:
        block('NEWS_STALE_OR_INCOMPLETE')
    events = p.get('events')
    if not isinstance(events, list) or not events or len(events) > POLICY['maxRows']:
        block('NEWS_EMPTY_OR_TRUNCATED')
    covered, ids = set(), set()
    for e in events:
        if not isinstance(e, dict):
            block('NEWS_EVENT_INVALID')
        currency = POLICY['countries'].get(e.get('Country'))
        if not currency:
            if e.get('Currency') in ccy:
                block('NEWS_COUNTRY_UNKNOWN')
            continue
        if currency not in ccy:
            continue
        at, updated = stamp(e.get('Date')), stamp(e.get('LastUpdate'))
        ident = str(e.get('CalendarId') or '')
        if not ident or ident in ids or not isinstance(e.get('Event'), str) or not e['Event'].strip() or type(e.get('Importance')) is not int or e['Importance'] not in (1, 2, 3) or not math.isfinite(at) or not math.isfinite(updated) or updated > now+5 or not p['from'] <= at <= p['to'] or e.get('Currency') and e['Currency'] != currency:
            block('NEWS_EVENT_INVALID')
        ids.add(ident)
        covered.add(currency)
        if e['Importance'] == 3 and (str(e.get('DateSpan')) != '0' or now-POLICY['afterSeconds'] <= at <= now+POLICY['beforeSeconds']):
            block('HIGH_IMPACT_NEWS')
    if any(c not in covered for c in ccy):
        block('NEWS_CURRENCY_COVERAGE_MISSING')
    return {'ok': True, 'code': 'NEWS_CLEAR', 'expiresAt': p['fetchedAt']+POLICY['ttlSeconds'], 'currencies': ccy}

def verify_attestation(reply, *, key, symbol, binding, nonce, now):
    if not key or len(key) < 32:
        raise NewsBlocked('NEWS_SIGNING_KEY_REQUIRED')
    if not isinstance(reply, dict) or reply.get('ok') is not True:
        raise NewsBlocked(reply.get('code', 'NEWS_SERVICE_UNAVAILABLE') if isinstance(reply, dict) else 'NEWS_SERVICE_UNAVAILABLE')
    payload, signature = reply.get('payload'), reply.get('signature')
    if not isinstance(payload, str) or len(payload) > 500000 or not isinstance(signature, str):
        raise NewsBlocked('NEWS_ATTESTATION_INVALID')
    expected = hmac.new(key.encode(), payload.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise NewsBlocked('NEWS_SIGNATURE_INVALID')
    try:
        packet = json.loads(payload)
    except ValueError:
        raise NewsBlocked('NEWS_ATTESTATION_INVALID')
    return validate_packet(packet, symbol=symbol, binding=binding, nonce=nonce, now=now)
