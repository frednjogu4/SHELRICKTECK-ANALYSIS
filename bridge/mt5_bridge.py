#!/usr/bin/env python3
"""
AURUM <-> MetaTrader 5 local bridge (reference implementation).

Runs on the user's Windows machine NEXT TO MetaTrader 5, listens on
this PC + LAN (remote devices need the bridge token), and speaks the JSON protocol defined in src/bridge.js:

  -> {id, type:'login',    login, password, server}
  <- {id, type:'logged',   balance, equity, currency, account}
  -> {id, type:'order', environment:'demo'|'real', symbol, side, volume, sl, tp, preview_id, intent_id, confirmed:true}
  <- {id, type:'filled',   ticket, price}
  -> {id, type:'close',    ticket}
  <- {id, type:'closed',   ticket, profit}
  -> {id, type:'positions'}
  <- {id, type:'positions', list:[...]}
  -> {id, type:'account'} (authenticated read-only refresh)
  <- {id, type:'account', balance, equity, margin_free, currency, leverage}
  -> {id, type:'symbols'} (authenticated local terminal catalogue)
  <- {id, type:'symbols', symbols:[{symbol,name,path,category,digits,visible,trade_mode}]}
  -> {id, type:'history', symbol, timeframe:'M1'|'M5'|'M15'|'H1', count}
  <- {id, type:'history', candles:[{time,open,high,low,close,volume}]}
  <- {id, type:'error',    message}

`volume` from AURUM is a USD amount; this bridge converts it to lots
using the symbol's contract size and current price, clamped to the
broker's min/max/step (logged so nothing is silent). Exness symbol suffixes
(.pro, pro, …) are resolved automatically.

Requirements:  pip install -r requirements.txt   (Windows: MetaTrader5)
Run:           python mt5_bridge.py
Security:      binds the LAN (AURUM_BRIDGE_HOST, default 127.0.0.1). Origin gate
"""

import asyncio
import datetime
import json
import logging
import math
import os
import re
import secrets
import sys
import threading
import time

from accountsession import (AccountSessions, SessionRejected, identity as session_identity,
                            CONSENT as SESSION_CONSENT, ACCOUNT_MODE_ONLY)
from mt5support import filling_modes, request_problem, retcode_outcome
from demosniper import DemoSniper
from autotrader import AutoTrader, SNIPER_MAX_POSITIONS_RANGE, load_policy as load_autotrade_policy
from trusted_news import verify_attestation, NewsBlocked

from permissionstatus import permission_snapshot, permission_report
from diagnosticstate import readonly_diagnostic_state
from securediagnostics import (CODES, DiagnosticHistory, canonical_code, configure_logger, correlation, diagnostic,
                               environment_secrets, mask_account, provider_message, redact, register_secrets, safe_server, safe_text)
from stopstate import read_stop, persist_stop, release_stop
from supervisorgate import SupervisorGate, ReviewRejected, append_audit, number
from ordermanagement import DemoOrderManagement
from manualexecution import CONTRACT as MANUAL_CONTRACT, ManualRejected
from risklimits import validate_open_positions
from ownerlimits import OwnerRiskLimits, confirm_phrase as owner_limit_phrase
from ownerfees import OwnerFees, account_key as owner_fee_key, confirm_phrase as owner_fee_phrase, fmt_fee as owner_fee_fmt, observed_round_trip_per_lot
from marketmeta import market_category
from localapiauth import api_proxy_authorized, local_request_allowed
from signalstream import relay_signal_events
from sniperws import PATH as _SNIPER_WS_PATH, relay_sniper_socket

from execution_quality import evaluate_quality, POLICY_VERSION, MAX_DAILY_LOSS_PCT, MAX_RISK_PCT, POLICY

# Must be configured explicitly for the broker account, including explicit zero
# for a verified commission-free account. An absent estimate never means zero.
_QUALITY_FEE_TEXT = os.environ.get("AURUM_MT5_ROUND_TRIP_FEE_PER_LOT", "").strip()
try:
    QUALITY_FEE_PER_LOT = float(_QUALITY_FEE_TEXT) if _QUALITY_FEE_TEXT else None
    QUALITY_SLIPPAGE_POINTS = float(os.environ.get("AURUM_MT5_QUALITY_SLIPPAGE_POINTS", "2"))
except ValueError:
    QUALITY_FEE_PER_LOT = None
    QUALITY_SLIPPAGE_POINTS = float("nan")
# Owner request (20 Dec 2026): the cost can also be saved once per account from the PC-local app
# (bridge/ownerfees.py). The environment setting, when present, still wins.
_OWNER_FEES = OwnerFees()
_FEE_LAST_SYNCED = QUALITY_FEE_PER_LOT


def _fee_source():
    if _QUALITY_FEE_TEXT:
        return "environment"
    return "saved" if _OWNER_FEES.fee_for(owner_fee_key(_LOCKED_LOGIN, _LOCKED_SERVER)) is not None else "not set"


def _sync_fee():
    """Point QUALITY_FEE_PER_LOT at the cost saved for the bound account (unknown -> None, never 0).
    Only a value this function set itself is replaced, so an explicit environment value is never overridden."""
    global QUALITY_FEE_PER_LOT, _FEE_LAST_SYNCED
    if _QUALITY_FEE_TEXT:
        return QUALITY_FEE_PER_LOT
    current = QUALITY_FEE_PER_LOT
    if current is not _FEE_LAST_SYNCED and current != _FEE_LAST_SYNCED:
        return current
    QUALITY_FEE_PER_LOT = _OWNER_FEES.fee_for(owner_fee_key(_LOCKED_LOGIN, _LOCKED_SERVER))
    _FEE_LAST_SYNCED = QUALITY_FEE_PER_LOT
    return QUALITY_FEE_PER_LOT

with open(os.path.join(os.path.dirname(__file__), "release_policy.json"), encoding="utf-8") as _policy_file:
    RELEASE_POLICY = json.load(_policy_file)


_LOCAL_MANUAL_V2_ACTIONS = ("order", "close", "pending", "modify", "partial_close", "cancel_pending")
_LOCAL_MANUAL_V2_ORDER_TYPES = ["MARKET", "BUY_LIMIT", "SELL_LIMIT", "BUY_STOP", "SELL_STOP"]


def _load_local_manual_policy(path=None):
    """Owner-authorized, local-only MANUAL execution scope. Anything malformed fails closed.

    This is separate from RELEASE_POLICY on purpose: the hosted/server release stays
    ANALYSIS_ONLY. local-manual-v1 opens market orders and full closes; local-manual-v2
    (owner extension, 15 Dec 2026) adds pending orders, SL/TP modification, partial
    close and pending cancellation. Automatic entries/closures, one-click and the
    manual_* coordinator are never opened by this file, and the caps cannot be raised."""
    closed = {"enabled": False, "version": None, "environments": (), "actions": (), "orderTypes": (),
              "maxLotsPerOrder": 0.0, "maxRiskPct": 0.0, "maxDailyLossPct": 0.0, "localAppOrigins": ()}
    try:
        with open(path or os.path.join(os.path.dirname(__file__), "manual_execution_policy.json"), encoding="utf-8") as handle:
            raw = json.load(handle)
        if not isinstance(raw, dict):
            return closed
        def positive(name, ceiling):
            value = raw.get(name)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 < value <= ceiling:
                raise ValueError(name)
            return float(value)
        def strings(name):
            value = raw.get(name)
            if not isinstance(value, list) or not value or any(not isinstance(item, str) for item in value) or len(set(value)) != len(value):
                raise ValueError(name)
            return tuple(value)
        environments = strings("environments")
        actions = strings("actions")
        origins = strings("localAppOrigins")
        version = raw.get("version")
        common_ok = (raw.get("enabled") is True and raw.get("localAppOnly") is True
                     and raw.get("perOrderConfirmation") is True
                     and all(raw.get(flag) is False for flag in ("automaticEntries", "automaticClosures", "oneClick"))
                     and all(env in ("demo", "real") for env in environments)
                     and all(origin in ("http://127.0.0.1:8788", "http://localhost:8788") for origin in origins))
        if not common_ok:
            return closed
        if raw.get("schema") == "aurum-local-manual-execution-v1" and version == "local-manual-v1":
            if (any(raw.get(flag) is not False for flag in ("pendingOrders", "modifications"))
                    or raw.get("orderTypes") != ["MARKET"]
                    or any(action not in ("order", "close") for action in actions)):
                return closed
            order_types = ("MARKET",)
        elif raw.get("schema") == "aurum-local-manual-execution-v2" and version == "local-manual-v2":
            # The v2 scope is fixed: exactly these flags, actions and order types, nothing wider.
            if (any(raw.get(flag) is not True for flag in ("pendingOrders", "modifications", "partialClose", "cancelPending"))
                    or raw.get("orderTypes") != _LOCAL_MANUAL_V2_ORDER_TYPES
                    or any(action not in _LOCAL_MANUAL_V2_ACTIONS for action in actions)):
                return closed
            order_types = tuple(_LOCAL_MANUAL_V2_ORDER_TYPES)
        else:
            return closed
        return {"enabled": True, "version": version, "environments": environments, "actions": actions,
                "orderTypes": order_types, "localAppOrigins": origins,
                # Hard ceilings: even an edited file cannot exceed the owner-approved caps.
                "maxLotsPerOrder": positive("maxLotsPerOrder", 0.10),
                "maxRiskPct": positive("maxRiskPct", 1.0),
                "maxDailyLossPct": positive("maxDailyLossPct", 3.0)}
    except (OSError, ValueError, TypeError, AttributeError):
        return closed


LOCAL_MANUAL_POLICY = _load_local_manual_policy()
# Owner-set risk per trade (0.1-5%) and daily loss stop (1-80%), owner decision 18 Dec 2026. One setting for
# manual / Market-execution orders, REAL automation and Sniper AUTO. Raising needs a typed phrase in the
# PC-local app; a damaged journal gives the safe defaults (0.25% / 1%). The 0.10-lot cap stays fixed.
_OWNER_LIMITS = OwnerRiskLimits()


def _owner_limits():
    return _OWNER_LIMITS.current()


def _manual_risk_pct():
    """Owner-set risk per trade, or the reviewed manual default (manual_execution_policy.json) while not set."""
    value = _owner_limits()["risk_pct"]
    return LOCAL_MANUAL_POLICY["maxRiskPct"] if value is None else value


def _manual_daily_loss_pct():
    value = _owner_limits()["daily_loss_pct"]
    return LOCAL_MANUAL_POLICY["maxDailyLossPct"] if value is None else value
# Unforgeable markers: JSON from any client can never produce these objects.
_LOCAL_APP_PEER = object()   # set only by the three local transports after peer/origin checks
_LOCAL_MANUAL_GRANT = object()  # set only by the release guard after every local-manual check
_LOCAL_MANUAL_COMMANDS = {"preview_order": "order", "order": "order", "close": "close",
                          "preview_pending": "pending", "place_pending": "pending",
                          "management_preview": None, "management_submit": None}
# Commands that only local-manual-v2 opens. A caller without the local-app marker falls
# through to the ordinary (closed) release guard, exactly as before v2.
_LOCAL_MANUAL_V2_COMMANDS = frozenset(("preview_pending", "place_pending", "management_preview", "management_submit"))
# Guarded management actions (bridge/ordermanagement.py) and the policy action each needs.
_LOCAL_MANUAL_MANAGEMENT_ACTIONS = {"modify_position": "modify", "modify_pending": "modify",
                                    "partial_close": "partial_close", "close_position": "close",
                                    "cancel_pending": "cancel_pending"}


def _local_manual_action(command, msg):
    """Policy action a local-manual command needs (management commands carry it in `action`)."""
    if command not in _LOCAL_MANUAL_COMMANDS:
        return None
    action = _LOCAL_MANUAL_COMMANDS[command]
    if action is None:
        action = _LOCAL_MANUAL_MANAGEMENT_ACTIONS.get(msg.get("action")) if isinstance(msg, dict) else None
    return action


def _local_manual(msg, action=None):
    """True only for a request the release guard admitted on the local-manual path."""
    return (isinstance(msg, dict) and msg.get("_local_manual") is _LOCAL_MANUAL_GRANT
            and LOCAL_MANUAL_POLICY["enabled"] is True
            and (action is None or action in LOCAL_MANUAL_POLICY["actions"]))


def _strict_loopback(ip):
    import ipaddress
    try:
        address = ipaddress.ip_address(str(ip or "").split("%")[0])
    except ValueError:
        return False
    return address.is_loopback or bool(getattr(address, "ipv4_mapped", None) and address.ipv4_mapped.is_loopback)


def _local_app_context(peer, origin):
    """Mark a request as coming from the PC-local app: loopback peer AND the 8788 app origin."""
    ip = peer[0] if isinstance(peer, (tuple, list)) and peer else peer
    clean_origin = str(origin or "").strip().rstrip("/").lower()
    if _strict_loopback(ip) and clean_origin in LOCAL_MANUAL_POLICY["localAppOrigins"]:
        return _LOCAL_APP_PEER
    return None


def _transport_manual_capability(msg):
    """Report local manual execution only to the PC-local app transport; others stay read-only."""
    if isinstance(msg, dict) and msg.get("_local_app") is _LOCAL_APP_PEER:
        return local_manual_capability()
    return {"version": None, "enabled": False, "environments": [], "actions": []}


def local_manual_capability():
    """Public, non-secret description of what the local app may request."""
    policy = LOCAL_MANUAL_POLICY
    if policy["enabled"] is not True:
        return {"version": None, "enabled": False, "environments": [], "actions": []}
    actions = list(policy["actions"])
    return {"version": policy["version"], "enabled": True, "local_app_only": True,
            "environments": list(policy["environments"]), "actions": actions,
            "order_types": list(policy.get("orderTypes") or ("MARKET",)),
            "pending_orders": "pending" in actions, "modifications": "modify" in actions,
            "partial_close": "partial_close" in actions, "cancel_pending": "cancel_pending" in actions,
            "automatic_entries": False, "automatic_closures": False, "one_click": False,
            "per_order_confirmation": True,
            "max_lots_per_order": policy["maxLotsPerOrder"], "max_risk_pct": _manual_risk_pct(),
            "max_daily_loss_pct": _manual_daily_loss_pct(), "risk_limits_owner_set": _owner_limits()["risk_pct"] is not None,
            "max_open_positions": POLICY["maxAccountExposure"],
            "demo_max_open_positions": _demo_position_setting()}

HOST = os.environ.get("AURUM_BRIDGE_HOST", "127.0.0.1")
PORT = 8787
MAGIC = 234000  # our orders' magic number
# Exness real/demo manual-only execution (1-click direct or preview-confirmed)
# and manual position closing. Automated Sniper/bot entries remain blocked.
# The local bridge independently verifies the selected account mode, quote,
# volume, equity, margin, daily loss and open positions before each send.
MT5_AUTH_TEST_MODE = os.environ.get("AURUM_MT5_AUTH_TEST_MODE", "").strip() == "1"
AUTOMATION_REPAIR_LOCK = True
MT5_MANUAL_ORDER_EXECUTION_ENABLED = False  # Analysis-only release; engine tests override in isolated fakes.
MT5_MANUAL_CLOSE_ENABLED = False
MT5_MAX_OPEN_POSITIONS = POLICY["maxAccountExposure"]
MT5_DIRECT_MAX_OPEN_POSITIONS = int(os.environ.get("AURUM_MT5_DIRECT_MAX_OPEN_POSITIONS", "10"))
MT5_MAX_RISK_PCT = MAX_RISK_PCT
# Owner-approved hard cap on every local manual order; refused, never rounded down silently.
MT5_MAX_LOTS_PER_ORDER = 0.10
MT5_MAX_DAILY_LOSS_PCT = MAX_DAILY_LOSS_PCT
MT5_DIRECT_MAX_DAILY_LOSS_PCT = float(os.environ.get("AURUM_MT5_DIRECT_MAX_DAILY_LOSS_PCT", "20.0"))
MT5_MIN_REWARD_RISK = 1.2
MT5_MAX_TICK_AGE_SECONDS = POLICY["maxQuoteAgeSeconds"]
_ORDER_LOCK = threading.Lock()  # serialize fresh position-check + order_send across WS/HTTP clients
_MT5_PREVIEW_LOCK = threading.Lock()
_MT5_PREVIEWS = {}  # short-lived server-side order preview, keyed by an unguessable id
_MT5_ORDER_REPLIES = {}  # same intent id never sends twice during this bridge process
_MT5_CLOSE_REPLIES = {}  # same close intent id never sends twice during this bridge process
_MT5_ORDER_UNCERTAIN = False  # ambiguous/partial MT5 outcome halts further app orders until bridge restart
_LOGIN_LOCK = threading.RLock()  # one account/server identity shared by PC + phone clients
_LOCKED_LOGIN = None  # in-memory numeric login; never logged or returned
_LOCKED_SERVER = None
_AUTH_REQUEST_LOCK = threading.Lock()
_AUTH_LAST = {"status": "not_authenticated", "step": None, "last_error_code": None, "last_success": None}
_MT5_LOGIN_TIMEOUT_MS = 10000
_AUTH_SNAPSHOT = {"terminal": None, "account": None}
_PERMISSION_SNAPSHOT = {}
_PERMISSION_REFRESH_STATE = "UNKNOWN"

try:
    import MetaTrader5 as mt5
except ImportError:
    sys.exit("MetaTrader5 package missing — Windows only. Run: pip install MetaTrader5 websockets")

try:
    import websockets
except ImportError:
    sys.exit("websockets package missing. Run: pip install websockets")

log = configure_logger("aurum-bridge", file=(os.path.join(os.environ.get('AURUM_DIAGNOSTIC_LOG_DIR') or os.path.join(os.path.dirname(__file__), 'logs'), 'bridge-' + str(os.getpid()) + '.jsonl')
    if os.environ.get('AURUM_DIAGNOSTIC_LOG_DISABLED') != '1' and (os.environ.get('AURUM_DIAGNOSTIC_LOG_DIR') or __name__ == '__main__') else None))
_DIAGNOSTIC_HISTORY = DiagnosticHistory()


# ----------------------------------------------------------------- helpers
def err(message):
    return {"type": "error", "message": safe_text(message, environment_secrets())}


def _mask_account(value):
    return mask_account(value)


def _diagnostic_reply(reply, code=None, reference=None, *, component='mt5-bridge', external=False):
    """Attach safe metadata; external connection replies use the canonical vocabulary, with a legacy alias."""
    if not isinstance(reply, dict) or reply.get('type') != 'error':
        return reply
    raw = code or reply.get('code')
    if not isinstance(raw, str):
        raw = 'UNKNOWN_BRIDGE_ERROR'
    canonical = canonical_code(raw)
    existing = reply.get('diagnostic') if isinstance(reply.get('diagnostic'), dict) else {}
    ref = existing.get('diagnostic_id') or reference
    diag = diagnostic(canonical, component, ref)
    if existing.get('description'):
        diag['description'] = safe_text(existing['description'])
    if existing.get('evidence'):
        diag['evidence'] = redact(existing['evidence'])
    reply = dict(reply)
    reply['diagnostic'] = _DIAGNOSTIC_HISTORY.add(diag)
    reply['diagnostic_code'] = canonical
    reply['diagnostic_id'] = diag['diagnostic_id']
    if not existing:
        log.warning('bridge diagnostic %s', canonical, extra={'diagnostic': diag, 'correlation_id': diag['diagnostic_id']})
    if raw != canonical:
        reply['legacy_code'] = raw
    if external and raw not in ('SESSION_CONSENT_REQUIRED', 'SESSION_AUTHENTICATION_REQUIRED', 'SESSION_IDENTITY_CHANGED', 'SESSION_EXPIRED'):
        reply['code'] = canonical
    elif raw != 'UNKNOWN_BRIDGE_ERROR' or 'code' in reply:
        reply['code'] = raw
    if 'message' in reply:
        reply['message'] = safe_text(reply['message'], environment_secrets())
    return reply


def _frame_id(value):
    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 1000000:
        return value
    if isinstance(value, str) and 1 <= len(value) <= 80 and re.fullmatch(r'[A-Za-z0-9_.:-]+', value) and not (value.isdigit() and len(value) >= 6) and not re.search(r'(?i)(password|token|secret|authorization|cookie|credential)', value):
        return value
    return None


def _ping_timestamp(value):
    return value if type(value) in (int, float) and math.isfinite(value) and 0 <= value <= 9999999999999 else None


def _wire_reply(reply, kind=None, reference=None):
    if not isinstance(reply, dict):
        return _diagnostic_reply({**err('Invalid bridge response; details suppressed.'), 'code': 'INVALID_CONFIGURATION'}, reference=reference, external=True)
    if isinstance(reply.get('diagnostics'), dict):
        reply = {**reply, 'diagnostics': redact(reply['diagnostics'], environment_secrets(), omit_secrets=True)}
    if reply.get('type') == 'error' and kind in ('login', 'diagnostics', 'auth', 'ping', None):
        return _diagnostic_reply(reply, reference=reference, external=True)
    if reply.get('type') == 'error' or reply.get('ok') is False:
        if reply.get('type') == 'error':
            reply = _diagnostic_reply(reply, reference=reference)
        for key in ('message', 'detail'):
            if key in reply:
                reply = {**reply, key: safe_text(reply[key], environment_secrets())}
    return reply


def _account_environment(trade_mode):
    """Return only an MT5-verified account mode; unknown modes stay unknown."""
    if type(trade_mode) is not int:
        return None
    demo_mode = getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", None)
    real_mode = getattr(mt5, "ACCOUNT_TRADE_MODE_REAL", None)
    if type(demo_mode) is not int or type(real_mode) is not int or demo_mode == real_mode:
        return None
    if trade_mode == demo_mode:
        return "demo"
    if real_mode is not None and trade_mode == real_mode:
        return "real"
    return None


_NEED_AUTH = ("manual_status", "manual_grant", "manual_preview", "manual_submit", "manual_revoke", "management_preview", "management_submit", "management_history", "supervisor_status", "supervisor_review", "supervisor_signoff", "supervisor_stop_review", "supervisor_stop_release", "sniper_analysis", "sniper_arm", "sniper_disarm", "sniper_scan", "sniper_preview", "sniper_execute", "sniper_monitor", "sniper_target", "sniper_history", "sniper_target_clear", "emergency_stop", "autotrade_status", "autotrade_log", "autotrade_enable", "autotrade_disable", "autotrade_settings", "risk_limits", "order", "preview_order", "close", "positions", "pending_orders", "preview_pending", "place_pending", "cancel_pending", "deals_history", "orders_history", "account", "quote", "search", "symbols", "history", "fee_config")
_BRIDGE_TOKEN_FILE = os.environ.get("AURUM_BRIDGE_TOKEN_FILE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "bridge_token.txt")


def _read_bridge_token_file(path=None):
    """The installation token SETUP_AND_RUN.bat keeps in bridge_token.txt (first line), or '' if absent/unusable."""
    try:
        with open(path or _BRIDGE_TOKEN_FILE, "r", encoding="utf-8-sig") as fh:
            token = fh.readline().strip()
    except (OSError, UnicodeDecodeError):
        return ""
    return token if 16 <= len(token) <= 256 and not any(c.isspace() for c in token) else ""


def _ensure_bridge_token(path=None):
    """Owner request (20 Dec 2026): the token lives inside the system, never typed. When the launcher did not
    export AURUM_BRIDGE_TOKEN (bridge started another way), use bridge_token.txt; create it once if missing.
    The value is never logged; the same-origin loopback page reads it from /local-config."""
    global _BRIDGE_TOKEN, _LOCAL_API_TOKEN
    if _BRIDGE_TOKEN:
        return _BRIDGE_TOKEN
    target = path or _BRIDGE_TOKEN_FILE
    token = _read_bridge_token_file(target)
    if not token:
        candidate = secrets.token_urlsafe(18)
        try:
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(candidate + "\n")
            token = candidate
        except FileExistsError:
            token = _read_bridge_token_file(target)
        except OSError:
            token = ""
    if token:
        _BRIDGE_TOKEN = token
        if not os.environ.get("AURUM_LOCAL_API_TOKEN", "").strip():
            _LOCAL_API_TOKEN = token
        register_secrets(_BRIDGE_TOKEN, _LOCAL_API_TOKEN)
    return _BRIDGE_TOKEN


_BRIDGE_TOKEN = os.environ.get("AURUM_BRIDGE_TOKEN", "").strip() or _read_bridge_token_file()
_LOCAL_API_AUTH = os.environ.get("AURUM_LOCAL_API_AUTH", "").strip() == "1"
_LOCAL_API_TOKEN = (os.environ.get("AURUM_LOCAL_API_TOKEN", "") or _BRIDGE_TOKEN).strip()
register_secrets(_BRIDGE_TOKEN, _LOCAL_API_TOKEN)
if _LOCAL_API_AUTH and not _LOCAL_API_TOKEN:
    sys.exit("Local API auth is required but its local token is missing. Re-run SETUP_AND_RUN_LOCAL.bat.")
BRIDGE_BUNDLE = "23-manual-foundation-readonly"  # Exness MT5-local adapter build


def _ip_is_local(ip):
    if not ip:
        return False
    ip = str(ip).lower()
    if ip == 'localhost':
        return True
    import ipaddress
    try:
        address=ipaddress.ip_address(ip)
        return address.is_loopback or bool(getattr(address,'ipv4_mapped',None) and address.ipv4_mapped.is_loopback)
    except ValueError:
        return False


def _token_ok(msg, remote=False):
    """Shared-secret gate. AURUM_BRIDGE_TOKEN when set is required from EVERYONE.
    With no token configured, loopback (this PC) stays one-click easy while
    REMOTE devices (phone/tablet over the LAN) are refused until a token exists
    - SETUP_AND_RUN.bat writes bridge_token.txt and exports it automatically."""
    if _BRIDGE_TOKEN:
        return secrets.compare_digest(str(msg.get("token") or ""), _BRIDGE_TOKEN)
    if remote:
        return False  # remote access is NEVER allowed without a shared secret
    return False  # execution requires an installation token even on loopback


def _origin_allowed(origin):
    """Browsers always send Origin on WebSocket connects; non-browser clients
    do not. A cross-origin Origin means some WEBPAGE (any tab, any site) is
    trying to reach the local bridge - WebSocket has no CORS, so reject it."""
    if not origin:
        return True
    from urllib.parse import urlparse
    try:
        parsed = urlparse(origin)
        if parsed.scheme not in ('http', 'https') or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
            return False
    except ValueError:
        return False
    defaults = {"http://127.0.0.1:8788", "http://localhost:8788", "http://127.0.0.1:8787", "http://localhost:8787", "http://127.0.0.1:5173", "http://localhost:5173"}
    allowed = defaults | {x.strip() for x in os.environ.get("AURUM_BRIDGE_ALLOWED_ORIGINS", "").split(',') if x.strip()}
    return origin in allowed


def _symbol_norm(name):
    return re.sub(r"[^a-z0-9]", "", str(name or "").lower())


def _symbol_match_candidates(requested):
    """Return exact-normalized matches first, else short broker prefix/suffix variants."""
    norm = _symbol_norm(requested)
    if not norm:
        return []
    try:
        rows = mt5.symbols_get() or []
    except Exception:
        return []
    names = list(dict.fromkeys(str(getattr(row, "name", "") or "") for row in rows))
    names = [name for name in names if name]
    exact = [name for name in names if _symbol_norm(name) == norm]
    if exact:
        return exact
    # Common MT5 decorations include suffixes (XAUUSDm, EURUSD.pro, US30_x10m)
    # and prefixes. Bound decoration length so a short code cannot match an unrelated symbol.
    decorated = []
    for name in names:
        sn = _symbol_norm(name)
        extra = len(sn) - len(norm)
        if 0 < extra <= 4 and (sn.startswith(norm) or sn.endswith(norm)):
            decorated.append(name)
    return decorated


def _symbol_match_error(requested, candidates=None):
    candidates = _symbol_match_candidates(requested) if candidates is None else candidates
    if len(candidates) > 1:
        return "MT5 symbol '" + str(requested) + "' matches multiple broker symbols: " + ", ".join(candidates[:8]) + ". Show only the intended match in Market Watch or use its exact name; no order was sent."
    if len(candidates) == 1:
        return "MT5 found '" + candidates[0] + "' for '" + str(requested) + "' but could not select it in the connected terminal. Check that this exact symbol is enabled in Market Watch; no order was sent."
    return "MT5 symbol '" + str(requested or "") + "' is not available in the connected terminal's symbol catalogue. Check the exact broker symbol and connected MT5 terminal; no order was sent."


def resolve_symbol(name):
    """Resolve a canonical or exact MT5 name without guessing between broker variants.

    Exact names win. A unique decorated match is accepted. If several variants exist,
    select the sole visible Market Watch candidate; if still ambiguous, fail closed.
    """
    requested = str(name or "").strip()
    if not requested:
        return None
    info = mt5.symbol_info(requested)
    if info is not None:
        resolved = str(getattr(info, "name", "") or requested)
    else:
        matches = _symbol_match_candidates(requested)
        if len(matches) == 1:
            resolved = matches[0]
        elif len(matches) > 1:
            visible = []
            for candidate in matches:
                candidate_info = mt5.symbol_info(candidate)
                if candidate_info is not None and bool(getattr(candidate_info, "visible", False)):
                    visible.append(candidate)
            if len(visible) != 1:
                return None
            resolved = visible[0]
        else:
            return None
        info = mt5.symbol_info(resolved)
    if info is None:
        return None
    if not bool(getattr(info, "visible", False)):
        try:
            if not mt5.symbol_select(resolved, True):
                return None
        except Exception:
            return None
    return resolved


def usd_to_lots(info, price, usd):
    """USD notional -> lots (contract-size heuristic), clamped to broker rules."""
    if not price or price <= 0 or usd <= 0:
        return 0.0
    lots = usd / (info.trade_contract_size * price)
    vmin, vmax, vstep = info.volume_min, info.volume_max, info.volume_step or 0.01
    lots = max(vmin, min(vmax, lots))
    if vstep > 0:
        lots = int(lots / vstep) * vstep  # round DOWN to step: never oversize
        lots = max(vmin, lots)
    return round(lots, 8)


def fillings_for(info):
    """Use verified native symbol flags; never probe by sending fallback orders."""
    return filling_modes(info)


def norm_price(info, price):
    digits = info.digits
    return round(float(price), digits)


# ---------------------------------------------------------------- handlers
def _last_error():
    try:
        code, desc = mt5.last_error()
    except Exception:
        return None, "unknown"
    return code, desc


# ---- terminal attach: the reason is kept when it happens -------------------
# mt5.last_error() is overwritten by every later MetaTrader5 call, and
# attach_terminal() calls mt5.shutdown() after a failed initialize(). Reading
# last_error() after attach_terminal() therefore reported "code 1: Success"
# for every failed attach. The reason is now stored at the moment of the
# failure (_ATTACH_FAILURE) and handle_login() reports that.
#
# The account. initialize() without an account attaches to the account
# MetaTrader 5 is logged in to. An attach can answer "Authorization failed"
# (-6), for example when a saved terminal session cannot authorize. initialize() also takes an account
# (login, password, server) and MetaTrader 5 then logs in to it as part of the
# attach (MetaQuotes' documentation of initialize()). A login brings exactly
# those three, so when the attach without an account is answered with -6,
# handle_login() has it made once more with the account entered in the app.
# At bridge start there is no account to give: that attach stays as it was.
_ATTACH_LOCK = threading.Lock()  # one initialize() at a time: bridge start, websocket and HTTP logins alike
_ATTACH_FAILURE = None  # why the last attach failed (dict); None after a successful attach
_INITIALIZATION_EVIDENCE = {"result": None, "at": None, "code": None}  # Recorded API result, never inferred from socket/account availability.
# Login replies have a 20 s browser budget, longer than a bounded attach
# (5 s) plus login (10 s). A broker rejection or uncertain result is NEVER
# automatically replayed over HTTP. A later owner-initiated login may resume
# an account-aware attach that could not fit into the first attach budget.
_LOGIN_ATTACH_WAIT_MS = 5000
_START_ATTACH_WAIT_MS = 60000  # MetaTrader5.initialize() default; a terminal that was only just started needs it
_ACCOUNT_ATTACH_END_MS = 4000  # the attach with the account ends this long after the login began to attach
_ACCOUNT_ATTACH_MIN_MS = 2000  # with less than this left it is made by the next login
# False once initialize() has refused the 'timeout' keyword. Such a connector waits its own 60 s, so the attach
# with the account, which has to end in time for the app, is not made with it: everything stays as it was before.
_CONNECTOR_TAKES_TIMEOUT = True
_ATTACH_REPEAT_QUIET_S = 3.0
_ATTACH_STATE = {"wait_ms": _LOGIN_ATTACH_WAIT_MS, "since": 0.0, "limit_s": 0.0}


_BOUND_ELSEWHERE = ("Identity verification failed: this bridge is already bound to a different Exness account/server. PC and phone must use the same "
                    "account and exact server; restart the bridge only when safely disconnected to change identity. No automatic rebind or restart is performed.")


def _bound_to_another_account(login, server):
    """True when this bridge has verified one account and a login names another account or server."""
    return _identity_check(login, server, "check")["rejected"]


# IDENTITY_BOUND same-request evidence (owner report 25 Dec 2026: LIVE refused while the inspection looked
# identical). The decision and every field below come from ONE read of the binding, under the lock, in the
# request that is refused; nothing is recomputed afterwards. Masked identities and character counts only.
_IDENTITY_REJECTION_LAST = {}
_REQUEST_ID_RE = re.compile(r"[A-Za-z0-9_-]{6,64}")


def _request_id(msg):
    """The app's id for this Connect, echoed back so a later inspection can name the same request."""
    value = msg.get("request_id") if isinstance(msg, dict) else None
    if isinstance(value, str) and _REQUEST_ID_RE.fullmatch(value) and not value.isdigit() and not re.search(r'(?i)(password|token|secret|authorization|cookie|credential)', value):
        return value
    return "bridge-" + secrets.token_hex(6)


def _server_text_profile(text):
    """Character facts only: hidden or non-ASCII characters make equal-looking servers differ."""
    import unicodedata
    value = str(text or "")
    return {"length": len(value),
            "non_ascii": sum(1 for c in value if ord(c) > 126),
            "hidden": sum(1 for c in value if c != " " and unicodedata.category(c) in ("Cc", "Cf", "Zs", "Zl", "Zp")),
            "spaces": value.count(" ")}


def _server_visible(text):
    """Printable form of a server name: every non-printable-ASCII character is shown as an escape."""
    return "".join(c if 32 <= ord(c) <= 126 else "\\u%04x" % ord(c) for c in str(text or "")[:128])


def _identity_check(login, server, site, request_id=None):
    """One locked read of the process binding against one requested identity; never changes the binding."""
    with _LOGIN_LOCK:  # re-entrant: handle_login() asks again while it holds the lock
        bound = _LOCKED_LOGIN is not None
        bound_server = _LOCKED_SERVER or ""
        account_matches = bound and _LOCKED_LOGIN == login
        server_matches = bound and bound_server.casefold() == server.casefold()
        bound_mask = _mask_account(_LOCKED_LOGIN) if bound else None
        return {
            "site": site,
            "bound": bound,
            "rejected": bool(bound and not (account_matches and server_matches)),
            "account_masked": bound_mask,
            "server": safe_server(bound_server) if bound else None,
            "requested_account_masked": _mask_account(login),
            "requested_server_visible": safe_server(_server_visible(server), visible=True),
            "requested_account_matches": account_matches if bound else None,
            "requested_server_matches": server_matches if bound else None,
            "server_exact_match": (bound_server == server) if bound else None,
            "same_last4_different_account": bool(bound and not account_matches and bound_mask == _mask_account(login)),
            "requested_server_profile": _server_text_profile(server),
            "bound_server_profile": _server_text_profile(bound_server) if bound else None,
            "request_id": request_id,
            "pid": os.getpid(),
            "checked_at": int(time.time()),
            "scope": "Bridge process lifetime; browser disconnect does not release identity",
        }


def _identity_bound_reply(check):
    """Refuse with the evidence of this exact check. Never retries, rebinds, restarts or logs in."""
    reasons = []
    if check["requested_account_matches"] is False:
        reasons.append("the account number differs" + (" (same last four digits)" if check["same_last4_different_account"] else ""))
    if check["requested_server_matches"] is False:
        profile = check["requested_server_profile"]
        reasons.append("the server differs" + (" (the entered server contains hidden or non-standard characters)"
                                              if profile["hidden"] or profile["non_ascii"] else ""))
    _IDENTITY_REJECTION_LAST.clear()
    _IDENTITY_REJECTION_LAST.update(check)
    message = _BOUND_ELSEWHERE + " This check: " + ("; ".join(reasons) or "identity differs") + "."
    evidence = {key: check.get(key) for key in ('account_masked', 'requested_account_masked', 'requested_account_matches', 'requested_server_matches', 'same_last4_different_account')}
    diag = diagnostic('IDENTITY_BOUND', description=message, evidence=evidence)
    _DIAGNOSTIC_HISTORY.add(diag)
    log.warning("IDENTITY_BOUND refused at %s: account match %s, server match %s (exact %s), entered server hidden %d "
                "non-ASCII %d, pid %d, request %s; binding unchanged",
                check["site"], check["requested_account_matches"], check["requested_server_matches"],
                check["server_exact_match"], check["requested_server_profile"]["hidden"],
                check["requested_server_profile"]["non_ascii"], check["pid"], check["request_id"],
                extra={'diagnostic': diag, 'correlation_id': diag['diagnostic_id']})
    return {**err(message), "code": "IDENTITY_BOUND", "step": "verification", "identity_check": dict(check),
            "diagnostic": diag, "diagnostic_code": diag['code'], "diagnostic_id": diag['diagnostic_id']}


def _file_fingerprint(path):
    try:
        import hashlib
        with open(path, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()[:16]
    except OSError:
        return None


_BRIDGE_SOURCE_AT_START = _file_fingerprint(os.path.abspath(__file__))
_INSTANCE_ID = secrets.token_hex(8)  # unique per bridge process: tells two bridges on one PC apart in diagnostics/logs (master audit §8)


def _path_label(path):
    """Stable short label for a local path: tells two installations apart without revealing the path."""
    if not path:
        return None
    import hashlib
    return hashlib.sha256(("aurum-path|" + os.path.normcase(os.path.normpath(str(path)))).encode("utf-8")).hexdigest()[:12]


def _process_identity():
    """Which bridge process answered: PID, start time, running build and source, masked install/terminal labels."""
    running = globals().get("_RUNNING") or {}
    reader = globals().get("_read_build_manifest")
    disk_build = (reader() or {}).get("id") if reader else None
    disk_source = _file_fingerprint(os.path.abspath(__file__))
    reasons = []
    if running.get("runningId") and disk_build and running.get("runningId") != disk_build:
        reasons.append("APP_BUILD_REPLACED_ON_DISK")
    if _BRIDGE_SOURCE_AT_START and disk_source and disk_source != _BRIDGE_SOURCE_AT_START:
        reasons.append("BRIDGE_SOURCE_REPLACED_ON_DISK")
    configured = globals().get("_CONFIGURED_MT5_PATH", "")
    import ntpath  # terminal_path.txt always names a Windows path
    return {
        "pid": os.getpid(),
        "instance_id": _INSTANCE_ID,
        "started_at": running.get("startedAt"),
        "bridge_bundle": BRIDGE_BUNDLE,
        "running_build_id": running.get("runningId"),
        "disk_build_id": disk_build,
        "source_fingerprint": _BRIDGE_SOURCE_AT_START,
        "disk_source_fingerprint": disk_source,
        "stale": bool(reasons),
        "stale_reasons": reasons,
        "install_label": _path_label(os.path.dirname(os.path.abspath(__file__))),
        "terminal_label": _terminal_label(configured),
        "terminal_path_label": _path_label(ntpath.dirname(configured)) if configured else None,  # folder, as INSPECT_BRIDGES
        "ports": [PORT, 8788],
    }


def _terminal_identity():
    """Masked snapshot of the attached terminal and the account it last authenticated (no new MT5 call)."""
    term, ai = _AUTH_SNAPSHOT.get("terminal"), _AUTH_SNAPSHOT.get("account")
    configured = globals().get("_CONFIGURED_MT5_PATH", "")
    actual = getattr(term, "path", "") if term is not None else ""
    matches = None
    if configured and actual:
        import ntpath
        matches = (ntpath.normcase(ntpath.normpath(ntpath.dirname(configured)))
                   == ntpath.normcase(ntpath.normpath(str(actual))))
    login = getattr(ai, "login", None) if ai is not None else None
    return {
        "terminal_snapshot": term is not None,
        "terminal_connected": bool(getattr(term, "connected", False)) if term is not None else None,
        "attached_terminal_path_label": _path_label(actual) if actual else None,
        "attached_matches_configured": matches,
        "account_snapshot_masked": _mask_account(login) if type(login) is int and login > 0 else None,
        "account_snapshot_server": safe_server(str(getattr(ai, "server", "") or "").strip()) if ai is not None else None,
        "account_snapshot_environment": _account_environment(getattr(ai, "trade_mode", None)) if ai is not None else None,
        "account_snapshot_matches_binding": _account_matches_binding(ai) if ai is not None else None,
    }


def _binding_diagnostics(requested_login=None, requested_server=None):
    """Authenticated local diagnostic only; never returns a full account id."""
    if not _LOGIN_LOCK.acquire(blocking=False):
        return {"bound": None, "busy": True}
    try:
        bound = _LOCKED_LOGIN is not None
        return {
            "bound": bound,
            "account_masked": _mask_account(_LOCKED_LOGIN) if bound else None,
            "server": safe_server(_LOCKED_SERVER) if bound else None,
            "requested_account_matches": (_LOCKED_LOGIN == requested_login)
                if bound and requested_login is not None else None,
            "requested_server_matches": (str(_LOCKED_SERVER or "").casefold() == requested_server.casefold())
                if bound and requested_server is not None else None,
            "scope": "Bridge process lifetime; browser disconnect does not release identity",
        }
    finally:
        _LOGIN_LOCK.release()


def _auth_diagnostics(refresh_state=None):
    """Allowlisted primitives only; no credentials, full paths or raw connector exceptions."""
    ai = _AUTH_SNAPSHOT.get("account")
    path = globals().get("_CONFIGURED_MT5_PATH", "")
    permissions = _permission_diagnostics(refresh_state)
    current = permissions["freshness"] == "CURRENT"
    environment = _account_environment(getattr(ai, "trade_mode", None)) if ai else None
    auth = _AUTH_LAST if isinstance(_AUTH_LAST, dict) else {}
    state = readonly_diagnostic_state(auth=auth, permissions=permissions, environment=environment,
                                      stopped=_emergency_stopped(), release=RELEASE_POLICY)
    return {
        **{key: auth.get(key) for key in ("status", "step", "last_error_code", "last_success", "selected_server")},
        "package_available": True,
        "package_version": str(getattr(mt5, "__version__", "unknown")),
        "terminal_path_configured": bool(path),
        "configured_terminal_exists": os.path.isfile(path) if path else None,
        "terminal_initialized": permissions["terminal_available"] if current else None,
        "terminal_connected": permissions["terminal_connected"] if current else None,
        "account_available": permissions["account_available"] if current else None,
        "environment": state["environment"],
        "runtime_state": state,
        "initialization_evidence": dict(_INITIALIZATION_EVIDENCE),
        "server": safe_server(_LOCKED_SERVER),
        "auth_test_mode": MT5_AUTH_TEST_MODE,
        "execution_enabled": False,
        "release_policy": RELEASE_POLICY,
        "execution_enabled_meaning": "Bridge capability only, not permission or authorization",
        "permissions": permissions,
        "binding": _binding_diagnostics(),
        "process": _process_identity(),
        "terminal_identity": _terminal_identity(),
        "last_identity_rejection": dict(_IDENTITY_REJECTION_LAST) or None,
        "diagnostic_history": _DIAGNOSTIC_HISTORY.snapshot(),
        "last_diagnostic": next(iter(_DIAGNOSTIC_HISTORY.snapshot()), None),
        "execution_support": {
            "native_submission": "DISABLED_RELEASE_POLICY",
            "sniper_journal": "UNVERIFIABLE" if getattr(globals().get("_DEMO_SNIPER"), "journal_error", None) else "NO_READ_ERROR_OBSERVED",
            "management_journal": "UNVERIFIABLE" if getattr(globals().get("_ORDER_MANAGEMENT"), "error", None) else "NOT_EVALUATED_BY_DIAGNOSTICS",
            "outcome_uncertain": bool(globals().get("_MT5_ORDER_UNCERTAIN", False)),
            "symbol": "NOT_EVALUATED_BY_DIAGNOSTICS", "quote": "NOT_EVALUATED_BY_DIAGNOSTICS",
            "risk": "NOT_EVALUATED_BY_DIAGNOSTICS", "authorization": "NOT_GRANTED_BY_DIAGNOSTICS",
            "broker_transaction": "NOT_PROVEN_BY_CONNECTION",
        },
    }


def _permission_diagnostics(refresh_state=None):
    report = permission_report(_PERMISSION_SNAPSHOT, now=time.time(),
                             refresh_state=refresh_state or _PERMISSION_REFRESH_STATE,
                             automation_locked=AUTOMATION_REPAIR_LOCK)
    report["app_automated_entries"] = "UNAVAILABLE_RELEASE_POLICY"
    report["app_automatic_position_management"] = "UNAVAILABLE_RELEASE_POLICY"
    return report


def _record_permission_snapshot(terminal, account):
    global _PERMISSION_SNAPSHOT, _PERMISSION_REFRESH_STATE
    # Compare identity without returning or storing raw identifiers in this report.
    verified = _account_matches_binding(account)
    _PERMISSION_SNAPSHOT = permission_snapshot(terminal, account, observed_at=time.time(),
                                               identity_verified=verified)
    _PERMISSION_REFRESH_STATE = "CURRENT"


def handle_diagnostics(_msg):
    global _PERMISSION_REFRESH_STATE
    # Nonblocking acquisition prevents check-then-read races with login/attach.
    # Never initialize, login, change settings, or replay an execution request here.
    if not _AUTH_REQUEST_LOCK.acquire(blocking=False):
        return {"type": "diagnostics", "diagnostics": _auth_diagnostics(refresh_state="BUSY")}
    try:
        if not _ATTACH_LOCK.acquire(blocking=False):
            _PERMISSION_REFRESH_STATE = "BUSY"
        else:
            try:
                terminal = mt5.terminal_info()
                account = mt5.account_info() if terminal is not None else None
                _AUTH_SNAPSHOT.update(terminal=terminal, account=account)
                _record_permission_snapshot(terminal, account)
            except Exception:
                # Raw connector exceptions can include credentials or paths.
                _PERMISSION_REFRESH_STATE = "REFRESH_FAILED"
            finally:
                _ATTACH_LOCK.release()
        return {"type": "diagnostics", "diagnostics": _auth_diagnostics()}
    finally:
        _AUTH_REQUEST_LOCK.release()


def handle_login(msg):
    global _PERMISSION_SNAPSHOT, _PERMISSION_REFRESH_STATE
    # HTTP threads and both WS listeners must never race a terminal account switch.
    if not _AUTH_REQUEST_LOCK.acquire(blocking=False):
        return _diagnostic_reply({**err(_attach_busy_message() or "An MT5 authentication request is already in progress; wait before reconnecting."),
                "code": "AUTH_BUSY", "step": "login"})
    if not _ORDER_LOCK.acquire(blocking=False):
        _AUTH_REQUEST_LOCK.release()
        return _diagnostic_reply({**err("A broker execution is in progress; authentication cannot race an order."), "code":"AUTH_BUSY", "step":"login"})
    request_id = _request_id(msg)
    if "_DEMO_SNIPER" in globals():
        _DEMO_SNIPER.revoke()
    if "_ORDER_MANAGEMENT" in globals():
        _ORDER_MANAGEMENT.previews.clear()  # _ORDER_LOCK excludes management; reconnect requires new review.
    if "_SUPERVISOR" in globals():
        _SUPERVISOR.revoke()
        _STOP_RECOVERY.clear()
    try:
        try:
            _AUTH_SNAPSHOT.update(terminal=None, account=None)
            _PERMISSION_SNAPSHOT = {}
            _PERMISSION_REFRESH_STATE = "UNKNOWN"
            reply = _handle_login({**msg, "request_id": request_id})
            if reply.get("type") == "error" and "step" not in reply:
                failure = _ATTACH_FAILURE or {}
                reply.update(step="initialize", mt5_code=failure.get("code"),
                             code="TERMINAL_NOT_FOUND" if failure.get("kind") == "missing" else "INITIALIZATION_FAILED")
        except Exception:
            # Connector exceptions may contain arguments, including the password.
            reply = {**err("MT5 connector failed during authentication. Check the local terminal and retry explicitly."),
                     "code": "CONNECTOR_ERROR", "step": _AUTH_LAST.get("step") or "terminal"}
        if reply.get("type") == "error":
            reply["message"] = _without_account(reply.get("message", ""),
                                                  (msg.get("login", ""), msg.get("password", ""), ""))
            # Tokens sent with the login (installation/bridge tokens) must never be echoed
            # back even if a native error repeats them.
            for _secret in (msg.get("token"), msg.get("bridgeToken"), msg.get("bridge_token"), _BRIDGE_TOKEN):
                if isinstance(_secret, str) and len(_secret) >= 4:
                    reply["message"] = reply["message"].replace(_secret, "[token]")
        _AUTH_LAST.update(status="authenticated" if reply.get("type") == "logged" else "failed",
                          step=reply.get("step", "verified" if reply.get("type") == "logged" else "terminal"),
                          last_error_code=reply.get("mt5_code", reply.get("code")))
        if reply.get("type") == "logged":
            _AUTH_LAST["last_success"] = int(time.time())
            _record_permission_snapshot(_AUTH_SNAPSHOT.get("terminal"), _AUTH_SNAPSHOT.get("account"))
            reply["account_trade_allowed"] = _permission_diagnostics()["account_trade_allowed"]
            flags_on = _permission_diagnostics()["status"] == "FLAGS_ON_NOT_AUTHORIZATION"
            reply["read_only"] = True  # Release scope; terminal flags never authorize the app.
            reply["permission_flags_on"] = flags_on
            reply["trade_allowed"] = flags_on  # Legacy aggregate, NOT application authorization.
            reply["trade_allowed_meaning"] = "MT5_PERMISSION_FLAGS_ONLY_NOT_APP_AUTHORIZATION"
            reply["execution_enabled"] = False
        check = reply.pop("identity_check", None)
        if reply.get("type") == "error":
            reply = _diagnostic_reply(reply)
        reply["diagnostics"] = _auth_diagnostics()
        reply["request_id"] = request_id
        if reply.get("code") == "IDENTITY_BOUND" and isinstance(check, dict):
            # The evidence of the check that refused THIS request, not a second read made afterwards.
            reply["diagnostics"]["binding"] = check
        return reply
    finally:
        _ORDER_LOCK.release()
        _AUTH_REQUEST_LOCK.release()


def _handle_login(msg):
    """Login with STEP-DIAGNOSTICS: every failure says exactly which step broke
    (terminal attach vs credentials) plus MT5's own error code, so the app can
    show a real fix instead of a generic 'bridge unreachable'."""
    global _LOCKED_LOGIN, _LOCKED_SERVER
    _AUTH_LAST["step"] = "validation"
    raw_login = msg.get("login")
    # Never round a float, accept signs/exponents or coerce booleans to an account.
    text_login = str(raw_login).strip() if isinstance(raw_login, (str, int)) and not isinstance(raw_login, bool) else ""
    if not re.fullmatch(r"[0-9]{1,20}", text_login) or not 0 < int(text_login) <= 9223372036854775807:
        return {**err("Verify the MT5 account number: enter digits only, without spaces or formatting."), "code": "INVALID_LOGIN", "step": "validation"}
    login = int(text_login)
    password = msg.get("password")
    server_value = msg.get("server")
    server = server_value.strip() if isinstance(server_value, str) else ""
    if not isinstance(password, str) or not password:
        return {**err("MT5 password required; an investor/read-only password permits viewing only, while manual order sending requires MT5 trade permission."), "code": "PASSWORD_REQUIRED", "step": "validation"}
    if not server or len(server) > 128 or any(ord(c) < 32 for c in server):
        return {**err("Exact Exness MT5 server is required; get it from the Exness Personal Area and enter it locally."), "code": "SERVER_REQUIRED", "step": "validation"}
    if any(not 32 <= ord(c) <= 126 for c in server):
        # A copied server can carry invisible or look-alike characters (zero-width space, non-breaking hyphen)
        # that look identical but never equal MetaTrader 5's server name. Say so instead of IDENTITY_BOUND.
        return {**err("The server name contains hidden or non-standard characters (often from copy-paste): "
                      + _server_visible(server) + ". Retype it by hand exactly as MetaTrader 5 shows it."),
                "code": "SERVER_INVALID_CHARACTERS", "step": "validation", "server_profile": _server_text_profile(server)}
    expected = msg.get("environment")
    if expected is not None and expected not in ("real", "demo"):
        return {**err("Select REAL or DEMO explicitly."), "code": "INVALID_MODE", "step": "validation"}
    _AUTH_LAST["selected_server"] = _without_account(server, (text_login, password, server))
    _AUTH_LAST["step"] = "terminal"
    # attach_terminal() initializes MT5 once at bridge startup. Re-initializing
    # the same terminal here can return RES_E_AUTH_FAILED (-6) even though the
    # bridge already has a valid IPC connection. Reuse it; only initialize if
    # the connection has actually gone away.
    busy = _attach_busy_message()
    if busy:
        return {**err(busy)}
    term = mt5.terminal_info()
    _AUTH_SNAPSHOT["terminal"] = term
    if term is None:
        # The attach may give MetaTrader 5 the account of this login. A bridge that is bound to
        # another account says so first, before MetaTrader 5 is asked to log in to this one.
        check = _identity_check(login, server, "pre_attach", msg.get("request_id"))
        if check["rejected"]:
            return _identity_bound_reply(check)
        if not attach_terminal((login, password, server)):
            busy = _attach_busy_message()
            if busy or _ATTACH_FAILURE is not None:
                return {**err(busy or _attach_failure_message())}
            # no attach is running and none has failed: another request attached the terminal meanwhile
        term = mt5.terminal_info()
        if term is None:
            code, desc = _last_error()
            return {**err(_app_safe(f"MT5 terminal not responding (step terminal, code {code}: {desc}). Start MetaTrader 5 and keep it open.")), "code": "TERMINAL_UNAVAILABLE", "step": "terminal", "mt5_code": code}
    else:
        configured = globals().get("_CONFIGURED_MT5_PATH", "")
        actual_path = getattr(term, "path", "")
        if configured and actual_path:
            import ntpath
            expected_dir = ntpath.normcase(ntpath.normpath(ntpath.dirname(configured)))
            if expected_dir != ntpath.normcase(ntpath.normpath(str(actual_path))):
                return {**err("The attached terminal is not the configured MT5 installation. Close duplicate terminals and restart this bridge with the correct terminal_path.txt."), "code": "TERMINAL_MISMATCH", "step": "terminal"}
        log.info("reusing the MT5 terminal already attached at bridge startup")
    if not term.trade_allowed:
        log.info("terminal reports read-only trade permissions; compatible with this verification build")
    with _LOGIN_LOCK:
        check = _identity_check(login, server, "pre_login", msg.get("request_id"))
        if check["rejected"]:
            return _identity_bound_reply(check)
        _AUTH_LAST["step"] = "login"
        ok = mt5.login(login, password=password, server=server, timeout=_MT5_LOGIN_TIMEOUT_MS)
        if not ok:
            code, desc = _last_error()
            return {**err(_app_safe(f"MT5 authorization failed (step login, code {code}: {desc}). Verify the MT5 account number, trading password, exact broker server and selected terminal. Code -6 alone does not identify which input or terminal condition failed.")),
                    "code": "AUTHORIZATION_FAILED", "step": "login", "mt5_code": code}
        _AUTH_LAST["step"] = "verification"
        ai = mt5.account_info()
        _AUTH_SNAPSHOT["account"] = ai
        if ai is None:
            code, desc = _last_error()
            return {**err(_app_safe(f"Logged in but account info unavailable (step account, code {code}: {desc})")), "code": "ACCOUNT_UNAVAILABLE", "step": "account", "mt5_code": code}
        if int(getattr(ai, "login", 0) or 0) != login:
            return {**err("MT5 returned a different account. Connection rejected; no account data authorized."), "code": "ACCOUNT_MISMATCH", "step": "verification"}
        actual_environment = _account_environment(getattr(ai, "trade_mode", None))
        if expected is not None and actual_environment != expected:
            return {**err("Selected REAL/DEMO mode does not match the authenticated MT5 account. No account data authorized."), "code": "MODE_MISMATCH", "step": "verification"}
        # terminal_info from before login may refer to another session; refresh it.
        term = mt5.terminal_info()
        _AUTH_SNAPSHOT.update(terminal=term, account=ai)
        if term is None or not bool(getattr(term, "connected", False)):
            return {**err("MT5 terminal is not connected to the broker after login. Check connectivity and reconnect explicitly."), "code": "NETWORK_DISCONNECTED", "step": "verification"}
        actual_server = str(getattr(ai, "server", "")).strip()
        company = str(getattr(ai, "company", "")).strip()
        if actual_server.casefold() != server.casefold():
            log.error("MT5 login server mismatch; refusing to authorize this connection")
            return {**err("The selected MT5 server does not match the authenticated account. Verify the exact server in Exness Personal Area."), "code": "SERVER_MISMATCH", "step": "verification"}
        if "exness" not in company.casefold():
            log.error("MT5 company identity is missing or not Exness; refusing to authorize this connection")
            return {**err("MT5 did not verify an Exness company identity for this account. Connection refused; confirm you selected the Exness terminal and account."), "code": "BROKER_MISMATCH", "step": "verification"}
        if _LOCKED_LOGIN is None:
            _LOCKED_LOGIN, _LOCKED_SERVER = int(ai.login), actual_server
    log.info("logged in: account ending %s (%s)", _mask_account(ai.login)[-4:], ai.currency)
    return {
        "type": "logged",
        "authentication_result": "MT5 account authenticated successfully.",
        "sniper_arming_supported": False,
        "release_policy": RELEASE_POLICY,
        "sniper_entry_contract": "guarded-sniper-v1",
        "sniper_news_verification_supported": True,
        "sniper_backend_contract": "demo-sniper-v1",
        "demo_auto_entry_contract": None, "financial_transactions": "DISABLED", "deriv_status": "DISABLED",
        "entry_quality_policy": POLICY_VERSION,
        "local_manual_execution": _transport_manual_capability(msg),
        "entry_fee_configured": QUALITY_FEE_PER_LOT is not None and math.isfinite(QUALITY_FEE_PER_LOT) and QUALITY_FEE_PER_LOT >= 0,
        "journal_account_key": _journal_account_key(),
        "read_only": True,  # Release scope, independent of observed terminal permissions.
        "trade_allowed": bool(getattr(ai, "trade_allowed", False)),
        "balance": ai.balance,
        "equity": ai.equity,
        "margin_free": ai.margin_free,
        "currency": ai.currency,
        "account": _mask_account(ai.login),
        "server": safe_server(ai.server),
        "leverage": ai.leverage,
        "demo": _account_environment(getattr(ai, "trade_mode", None)) == "demo",
        "environment": _account_environment(getattr(ai, "trade_mode", None)),
        "trade_mode": getattr(ai, "trade_mode", None),
        "terminal": term.name,
    }


# Legacy installed Exness clients replace messages containing these words with
# generic "Bridge not reachable" text. Retain compatible wording for them.
# The current UI preserves specific bridge replies via formatMt5ConnectionError
# and no longer infers transport failure from these generic message keywords.
_APP_REPLACES_WORDS = (
    ("unreachable", "not reachable"),
    ("timeout", "time-out"),
    ("refused", "rejected"),
    ("closed", "shut"),
    ("blocked", "stopped"),
)


def _app_safe(text):
    out = str(text)
    for word, other in _APP_REPLACES_WORDS:
        out = re.sub(word, other, out, flags=re.IGNORECASE)
    return out


def _terminal_label(path):
    """Name the terminal that was tried: its folder and file, not the whole path."""
    if not path:
        return "the default MetaTrader 5 of this PC (no location is saved)"
    parts = [part for part in re.split(r"[\\/]+", str(path)) if part]
    leaf = parts[-2] if len(parts) >= 2 else ''
    if re.fullmatch(r'(?i)(?:Exness|MetaTrader[ _-]?[45]|MetaTrader[ _-]?[45][ _-]Exness|Exness[ _-]MT[45]|Exness[ _-]MetaTrader[ _-]?[45]|MetaTrader[ _-]?[45][ _-]EXNESS|Exness[A-Za-z]{0,6}[ _-]+MT[45][ _-]+Terminal|Old Folder)', leaf):
        return '"' + leaf + '\\' + (parts[-1] if re.fullmatch(r'(?i)terminal(?:64)?\.exe', parts[-1]) else '[terminal executable]') + '"'
    import ntpath
    return 'installation [' + (_path_label(ntpath.dirname(str(path))) or 'unknown') + ']'


def _attach_busy_message():
    """A login that arrives while MetaTrader 5 is being contacted is answered at once."""
    if not _ATTACH_LOCK.locked():
        return None
    since, limit_s = _ATTACH_STATE.get("since") or 0.0, _ATTACH_STATE.get("limit_s") or 0.0
    left = int(round(limit_s - (time.time() - since))) if since and limit_s else 0
    when = f"in about {left} seconds" if left > 1 else "in a moment"
    return _app_safe("The bridge is still contacting MetaTrader 5 and has no answer yet (step terminal). "
                     f"Press Connect again {when}.")


_SAVED_LOCATION_HINT = ("Check AURUM_MT5_PATH (the location saved in bridge\\terminal_path.txt) "
                        "and start the Exness MT5 terminal normally.")
_LOG_IN_STEP = ("in MetaTrader 5 use File > Login to Trade Account (account number, password and the exact server) "
                "and wait until the bottom-right corner shows a connection speed and not 'No connection'")
_NORMAL_START_STEP = "start MetaTrader 5 with a normal double-click, not 'Run as administrator'"
_ONLY_ONE_STEP = "keep only that one MetaTrader 5 open"
# The attach at bridge start waits 60 s, an attach asked for by Connect 5 s (the app waits 8 s for its answer).
_FULL_MINUTE_STEP = ("run START_ALL_LOCAL.bat again with MetaTrader 5 open and logged in: "
                     "the bridge then waits a full minute for it")
_PYTHON_BOX_STEP = "if Tools > Options > Community has a 'Python integration' box, tick it and restart MetaTrader 5"
_START_AGAIN = "run START_ALL_LOCAL.bat again"
# MetaTrader 5 was given the account entered in the app and answered "Authorization failed" all the same. Its own
# status in the bottom-right corner tells the three reasons apart; the bridge cannot.
_ACCOUNT_NOT_ACCEPTED = (
    "Look at the bottom-right corner of MetaTrader 5. If it shows a connection speed, MetaTrader 5 has logged in by "
    "now: press Connect again. If it says 'Invalid account', Exness did not accept the three: compare them with your "
    "Exness Personal Area (the account must be an MT5 account, the password is the one of that trading account and "
    "not the one of the Exness website, the server is written exactly as shown there) and press Connect again. If it "
    "says 'No connection', MetaTrader 5 cannot get through to Exness: check the internet connection of this PC.")


def _steps(*steps):
    """'1) ...; 2) ...; 3) ....' The app shows a message as one paragraph, so the steps are numbered."""
    return "; ".join(f"{number}) {step}" for number, step in enumerate(steps, 1)) + "."


def _attach_failure_message():
    """Why the terminal could not be attached and what to do, for the person at the PC."""
    failure = _ATTACH_FAILURE or {}
    path = failure.get("path")
    code, text = failure.get("code"), str(failure.get("text") or "").strip()
    low = text.lower()
    kind = failure.get("kind")
    limit = failure.get("limit_s") or 0
    seconds = f"{limit:g} seconds" if limit else "the waiting time"
    file_name = re.split(r"[\\/]+", str(path))[-1].lower() if path else ""
    if code is not None:
        detail = f", code {code}: {text or 'no text'}"
    elif kind == "missing":
        detail = ""  # MetaTrader 5 was not called: there is no code
    else:
        detail = f", {text or 'no reason given'}"

    if kind == "missing":
        what = "the saved location of MetaTrader 5 does not exist any more"
        do = (f"Open the Exness MetaTrader 5 yourself and log in, then {_START_AGAIN}: it finds the open "
              f"MetaTrader 5 and saves its location. {_SAVED_LOCATION_HINT}")
    elif file_name == "terminal.exe":
        what = "the program that was found is MetaTrader 4, and this app needs MetaTrader 5"
        do = ("Install the MetaTrader 5 desktop program from your Exness Personal Area, open it and log in, "
              f"quit MetaTrader 4, then {_START_AGAIN}.")
    elif (code == -6 or "authorization" in low) and failure.get("with_account"):
        what = ("MetaTrader 5 did not log in with the account number, password and server entered in the app, "
                "or it has no connection to Exness")
        do = (f"{_ACCOUNT_NOT_ACCEPTED} If Connect fails although the corner shows a speed: {_NORMAL_START_STEP}, "
              f"{_ONLY_ONE_STEP}, then {_START_AGAIN}.")
    elif code == -6 or "authorization" in low:
        # The attach at bridge start ends here: it has no account to give. So does a login whose attach
        # without the account left no time for the one with it; the app's repeat then makes that one.
        what = "MetaTrader 5 is open, but it is not logged in to a trading account or has no connection to Exness"
        if _CONNECTOR_TAKES_TIMEOUT:
            do = ("Press Connect in the app with the account number, the password and the exact server: the bridge "
                  "passes them to MetaTrader 5, which then logs in. To log in yourself instead: "
                  + _steps(_LOG_IN_STEP, "press Connect"))
        else:  # the bridge does not log MetaTrader 5 in with this connector: the way there was before
            do = "Do this: " + _steps(_LOG_IN_STEP, "press Connect again")
        do += f" If MetaTrader 5 shows your account already: {_NORMAL_START_STEP}, {_ONLY_ONE_STEP}, then {_START_AGAIN}."
    elif "not found" in low:
        what = "no MetaTrader 5 desktop program was found on this PC"
        do = (f"If MetaTrader 5 is installed, open it and log in, then {_START_AGAIN}: the launcher saves where it is. "
              "If it is not installed, get the MetaTrader 5 desktop program from your Exness Personal Area first "
              "(the Exness web terminal does not count).")
        if sys.maxsize <= 2 ** 32:
            do += " This Python is 32-bit and MetaTrader 5 needs the 64-bit one: install 64-bit Python 3.13 first."
    elif "process create" in low:
        what = "MetaTrader 5 could not be started from its saved location"
        do = (f"Open the Exness MetaTrader 5 yourself and log in, then {_START_AGAIN} so that its location is "
              f"found afresh. {_SAVED_LOCATION_HINT}")
    elif "pipe server" in low:
        what = "MetaTrader 5 did not open its connection for Python"
        do = "Do this: " + _steps(_PYTHON_BOX_STEP, _NORMAL_START_STEP, _LOG_IN_STEP, "press Connect again")
    elif code == -10005 or "timeout" in low or "time-out" in low:
        what = f"MetaTrader 5 did not answer within {seconds}"
        do = ("If it has only just started, wait until it shows your account and press Connect again. "
              "If it is already open: " + _steps(_LOG_IN_STEP, _NORMAL_START_STEP, _PYTHON_BOX_STEP, _FULL_MINUTE_STEP))
    elif code == -5 or "version" in low:
        what = "MetaTrader 5 and its Python connector have different versions"
        do = "Restart MetaTrader 5 so that it updates itself, log in, then press Connect again."
    else:
        what = "MetaTrader 5 could not be contacted"
        do = "Do this: " + _steps(_LOG_IN_STEP, _NORMAL_START_STEP, "press Connect again") + " " + _SAVED_LOCATION_HINT
    return _app_safe(f"Cannot attach to MetaTrader 5: {what} (step terminal{detail}). {do} "
                     f"Terminal tried: {_terminal_label(path)}.")


def _account_matches_binding(account):
    """Check the exact returned snapshot; no coercion of malformed login identities."""
    return (account is not None and type(_LOCKED_LOGIN) is int and _LOCKED_LOGIN > 0
            and isinstance(_LOCKED_SERVER, str) and bool(_LOCKED_SERVER.strip())
            and type(getattr(account, "login", None)) is int and account.login == _LOCKED_LOGIN
            and isinstance(getattr(account, "server", None), str)
            and account.server.strip().casefold() == _LOCKED_SERVER.strip().casefold()
            and "exness" in str(getattr(account, "company", "")).casefold())


def _locked_identity_error():
    """Ensure shared PC/phone clients still see the one verified Exness account/server."""
    if _AUTH_REQUEST_LOCK.locked():
        return "MT5 authentication is in progress; account access and execution are paused."
    with _LOGIN_LOCK:
        if _LOCKED_LOGIN is None or not _LOCKED_SERVER:
            return "No verified Exness account is bound to this bridge yet; authenticate locally first."
        try:
            terminal = mt5.terminal_info()
        except Exception:
            terminal = None
        if terminal is None or getattr(terminal, "connected", None) is not True:
            return "MT5_TERMINAL_DISCONNECTED: terminal connection is not currently verified; cached account data is not authentication."
        ai = mt5.account_info()
        if ai is None:
            return "MT5_ACCOUNT_UNAVAILABLE: account identity is unavailable; read-only access is blocked."
        if int(getattr(ai, "login", 0) or 0) != _LOCKED_LOGIN:
            return "The MT5 terminal account changed; restart the bridge and re-authenticate the same account on PC and phone."
        server = str(getattr(ai, "server", "")).strip()
        company = str(getattr(ai, "company", "")).strip()
        if server.casefold() != _LOCKED_SERVER.casefold() or "exness" not in company.casefold():
            return "The MT5 terminal server/company changed; read-only access is blocked until Exness identity is re-verified."
    return None


def _operating_account(expected_key=None):
    """Backend-only, authenticated broker evidence. Never changes identity or accepts browser assertions."""
    data = _operating_account_evidence(expected_key)
    running = globals().get("_RUNNING") or {}
    return {**data, "heartbeat": time.time(), "process": {"pid": os.getpid(), "instance_id": _INSTANCE_ID, "started_at": running.get("startedAt")}}


def _operating_account_evidence(expected_key=None):
    if _emergency_stopped():
        return {"connected": False, "verified": False, "code": "EMERGENCY_STOP"}
    if _AUTH_REQUEST_LOCK.locked():
        return {"connected": False, "verified": False, "code": "MT5_AUTHENTICATION_IN_PROGRESS"}
    if _LOCKED_LOGIN is None:
        return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_NOT_AUTHENTICATED"}
    identity_error = _locked_identity_error()
    if identity_error:
        try:
            terminal, observed = mt5.terminal_info(), mt5.account_info()
        except Exception:
            terminal, observed = None, None
        if terminal is not None and getattr(terminal, "connected", None) is not True:
            return {"connected": False, "verified": False, "terminalConnected": False, "code": "MT5_TERMINAL_DISCONNECTED"}
        if observed is not None and type(getattr(observed, "login", None)) is int and observed.login != _LOCKED_LOGIN:
            return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_CHANGED"}
        if observed is not None and str(getattr(observed, "server", "") or "").strip() != str(_LOCKED_SERVER or "").strip():
            return {"connected": False, "verified": False, "code": "MT5_SERVER_MISMATCH"}
        if observed is not None and not re.match(r"^exness\b", str(getattr(observed, "company", "") or "").strip(), re.I):
            return {"connected": False, "verified": False, "code": "BROKER_MISMATCH"}
        return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_UNVERIFIED"}
    if isinstance(expected_key, str) and re.fullmatch(r"[a-f0-9]{32}", expected_key) and not secrets.compare_digest(expected_key, _journal_account_key()):
        return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_CHANGED"}
    try:
        terminal, account = mt5.terminal_info(), mt5.account_info()
        mode = _account_environment(getattr(account, "trade_mode", None))
        if (not _account_matches_binding(account) or getattr(terminal, "connected", None) is not True or mode not in ("demo", "real")
                or not re.match(r"^exness\b", str(getattr(account, "company", "") or "").strip(), re.I)):
            return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_UNVERIFIED"}
        currency = str(getattr(account, "currency", "") or "")
        if not re.fullmatch(r"[A-Z]{3}", currency):
            return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_CURRENCY_UNVERIFIED"}
        daily = _mt5_daily_net()
        fee = _sync_fee()
        fee_configured = _finite_or_none(fee) is not None and fee >= 0
        try:
            pos = mt5.positions_get()
        except Exception:
            pos = None
        try:
            pending = mt5.orders_get() if hasattr(mt5, "orders_get") else None
        except Exception:
            pending = None
        balance = _finite_or_none(getattr(account, "balance", None))
        equity = _finite_or_none(getattr(account, "equity", None))
        free = _finite_or_none(getattr(account, "margin_free", None))
        now = time.time()
        rows = [] if pos is None else [{"symbol": str(getattr(p, "symbol", "") or ""), "ticket": getattr(p, "ticket", None), "volume": _finite_or_none(getattr(p, "volume", None)), "side": "BUY" if getattr(p, "type", None) == getattr(mt5, "POSITION_TYPE_BUY", -1) else "SELL", "sl": _finite_or_none(getattr(p, "sl", None)), "tp": _finite_or_none(getattr(p, "tp", None))} for p in pos]
        orders = [] if pending is None else [{"symbol": str(getattr(p, "symbol", "") or ""), "ticket": getattr(p, "ticket", None)} for p in pending]
        return {"connected": True, "verified": True, "broker": "EXNESS", "terminalConnected": True, "account": {
            "identityVerified": True, "accountKey": _journal_account_key(), "accountMasked": _mask_account(account.login), "server": safe_server(str(account.server)), "currency": currency, "environment": mode,
            "timestamp": now, "equity": equity, "balance": balance, "freeMargin": free,
            "dayStartEquity": balance - daily if balance is not None and daily is not None else None, "dailyLoss": max(0.0, -daily) if daily is not None else None,
            "positions": len(rows) if pos is not None else None, "pendingOrders": len(orders) if pending is not None else None, "openPositions": rows if pos is not None else None, "pending": orders if pending is not None else None,
            "executionAvailable": mode == "demo" and currency == "USD" and getattr(account, "trade_allowed", None) is True and getattr(account, "trade_expert", None) is True and getattr(terminal, "trade_allowed", None) is True and getattr(terminal, "tradeapi_disabled", None) is False and not _emergency_stopped(),
            "feeConfigured": fee_configured, "emergencyStopped": bool(_emergency_stopped()), "liveExecution": "LOCKED"}}
    except Exception:
        return {"connected": False, "verified": False, "code": "MT5_ACCOUNT_EVIDENCE_UNAVAILABLE"}


def _operating_market(symbol, expected_key=None):
    evidence = _operating_account(expected_key)
    if evidence.get("verified") is not True:
        return evidence
    symbol = re.sub(r"[^A-Za-z0-9]", "", str(symbol or "").upper())[:24]
    if not symbol:
        return {"connected": False, "verified": False, "code": "INVALID_SYMBOL"}
    result = handle_quote({"symbols": [symbol]})
    q = (result.get("quotes") or [None])[0]
    if not q:
        return {"connected": False, "verified": False, "code": "MT5_SYMBOL_UNAVAILABLE"}
    bid, ask = _finite_or_none(q.get("bid")), _finite_or_none(q.get("ask"))
    at = _finite_or_none(q.get("time_msc") or q.get("time"))
    at_ms = at if at is not None and at > 1e11 else at * 1000 if at is not None else None
    now_ms = time.time() * 1000
    if at_ms is None or at_ms <= 0 or at_ms > now_ms + 1000 or now_ms - at_ms > 45000:
        return {"connected": False, "verified": False, "code": "MT5_QUOTE_STALE"}
    if bid is None or ask is None or bid <= 0 or ask <= 0 or ask < bid:
        return {"connected": False, "verified": False, "code": "MT5_QUOTE_UNVERIFIED"}
    account = evidence["account"]
    contract = _finite_or_none(q.get("contract_size"))
    tick_size = _finite_or_none(q.get("tick_size"))
    tick_value = _finite_or_none(q.get("tick_value"))
    ratio = tick_value / tick_size if tick_size and tick_size > 0 and tick_value is not None and tick_value > 0 else None
    conversion = ratio / contract if ratio is not None and contract and contract > 0 else (1.0 if q.get("currency_profit") == account["currency"] else None)
    fee = _finite_or_none(QUALITY_FEE_PER_LOT)
    slip = _finite_or_none(QUALITY_SLIPPAGE_POINTS)
    point = _finite_or_none(q.get("point"))
    return {"connected": True, "verified": True, "broker": "EXNESS", "terminalConnected": True, "accountKey": account["accountKey"],
            "quote": {"bid": bid, "ask": ask, "timestamp": at_ms, "verified": True, "roundTripCostPerUnit": fee if fee is not None and fee >= 0 else None,
                      "slippagePerUnit": point * slip * ratio if point is not None and point > 0 and slip is not None and slip >= 0 and ratio is not None else None},
            "instrument": {"brokerSymbol": q.get("symbol"), "contractSize": contract, "lotStep": _finite_or_none(q.get("volume_step")), "minUnits": _finite_or_none(q.get("volume_min")), "maxUnits": _finite_or_none(q.get("volume_max")), "conversionRate": conversion, "currency": account["currency"], "tickSize": point, "stopsLevel": _finite_or_none(q.get("trade_stops_level"))}}


def handle_account(_msg):
    """Refresh broker-sourced account metrics without logging or returning the login id."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    ai = _msg.get("_verified_account") or mt5.account_info()
    if ai is None:
        code, desc = _last_error()
        return {**err(f"MT5 account info unavailable (code {code}: {desc})")}
    # Identity may have changed between the guard's read and this returned snapshot.
    if not _account_matches_binding(ai):
        return {**err("ACCOUNT_IDENTITY_UNVERIFIED: returned account snapshot does not match the bound Exness identity."),
                "code": "ACCOUNT_IDENTITY_UNVERIFIED"}
    daily_pl = _mt5_daily_net()
    try:
        pos_list = mt5.positions_get()
        open_count = len(pos_list) if pos_list is not None else None
    except Exception:
        open_count = None
    try:
        ord_list = mt5.orders_get() if hasattr(mt5, "orders_get") else None
        pending_count = len(ord_list) if ord_list is not None else None
    except Exception:
        pending_count = None
    return {
        "type": "account",
        "authentication": "verified",
        "emergency_stopped": _emergency_stopped(),
        "terminal_connected": True,
        "identity_verified": True,
        "account_masked": _mask_account(ai.login),
        "server": safe_server(str(ai.server)),
        "verified_at": int(time.time()),
        "sniper_arming_supported": False,
        "release_policy": RELEASE_POLICY,
        "sniper_entry_contract": "guarded-sniper-v1",
        "sniper_news_verification_supported": True,
        "sniper_backend_contract": "demo-sniper-v1",
        "demo_auto_entry_contract": None, "financial_transactions": "DISABLED", "deriv_status": "DISABLED",
        "entry_quality_policy": POLICY_VERSION,
        "local_manual_execution": _transport_manual_capability(_msg),
        "entry_fee_configured": QUALITY_FEE_PER_LOT is not None and math.isfinite(QUALITY_FEE_PER_LOT) and QUALITY_FEE_PER_LOT >= 0,
        "journal_account_key": _journal_account_key(),
        "net_target_close_supported": False,
        "demo_daily_loss_override_supported": True,
        "balance": ai.balance,
        "equity": ai.equity,
        "margin": getattr(ai, "margin", 0.0),
        "margin_free": ai.margin_free,
        "margin_level": getattr(ai, "margin_level", 0.0),
        "profit": getattr(ai, "profit", 0.0),
        # Broker margin-call / stop-out levels (read-only facts for the risk view; None when not reported).
        "margin_so_call": _finite_or_none(getattr(ai, "margin_so_call", None)),
        "margin_so_so": _finite_or_none(getattr(ai, "margin_so_so", None)),
        "margin_so_mode": _int_or_none_safe(getattr(ai, "margin_so_mode", None)),
        "daily_realized_pl": round(daily_pl, 2) if daily_pl is not None else None,
        "open_positions_count": open_count,
        "pending_orders_count": pending_count,
        "currency": ai.currency,
        "leverage": ai.leverage,
        "demo": _account_environment(getattr(ai, "trade_mode", None)) == "demo",
        "environment": _account_environment(getattr(ai, "trade_mode", None)),
        "trade_mode": getattr(ai, "trade_mode", None),
        "ts": int(time.time()),
    }


REAL_EXECUTION_DISABLED = True  # Code policy: read-only REAL accounts during investigation.
# Owner-authorised Exness automation (16 Dec 2026): its own code-owned policy. The ON/OFF
# switch lives in bridge/autotrader.py; this file only states which modes may ever be enabled.
AUTOTRADE_POLICY = load_autotrade_policy()


_STOP_FILE = os.environ.get("AURUM_BRIDGE_STOP_FILE") or os.path.join(os.path.dirname(__file__), "emergency_stop.json")
_NODE_STOP_FILE = os.environ.get("AURUM_NODE_STOP_FILE") or os.path.join(os.path.dirname(os.path.dirname(__file__)), "server", "data", "emergency-stop.json")
_EMERGENCY_STOP = read_stop(_STOP_FILE)
_STOP_GENERATION = 0
_STOP_STATE_LOCK = threading.RLock()
_STOP_RECOVERY = {}


def _emergency_stopped():
    return bool(_EMERGENCY_STOP or os.environ.get("AURUM_KILL_SWITCH") == "1" or read_stop(_STOP_FILE) or read_stop(_NODE_STOP_FILE))


def _persist_emergency_stop():
    return persist_stop(_STOP_FILE)


def handle_emergency_stop(_msg):
    global _EMERGENCY_STOP, _STOP_GENERATION
    with _STOP_STATE_LOCK:
        _EMERGENCY_STOP = True
        _STOP_GENERATION += 1
        _STOP_RECOVERY.clear()
        persisted = _persist_emergency_stop()
    _DEMO_SNIPER.revoke()
    _SUPERVISOR.revoke()
    _revoke_manual()
    _AUTOTRADER.halt("EMERGENCY_STOP")
    return {"type": "emergency_stopped", "execution_enabled": False, "persisted": persisted,
            "reset": "independent_owner_recovery_required", "code": "EMERGENCY_STOP" if persisted else "STOP_PERSISTENCE_FAILED"}


def _demo_auto_scope(msg=None):
    # The legacy Sniper DEMO auto-entry stays closed. Automatic trading lives only in
    # bridge/autotrader.py (its own policy, ON/OFF switch and journal), never through this lock.
    return False


def _mt5_manual_account_gate(expected_environment=None, local_manual=False, automation=False):
    """Verify account mode, exact identity, currency, terminal and permissions.

    ``local_manual`` is True only for requests the release guard admitted on the
    owner-authorized, PC-local, per-order-confirmed path. ``automation`` is True only
    for the owner-enabled Exness automation (bridge/autotrader.py), and only for the
    account modes bridge/autotrade_policy.json enables."""
    local_manual = local_manual is True and LOCAL_MANUAL_POLICY["enabled"] is True
    automation = (automation is True and AUTOTRADE_POLICY.get("enabled") is True
                  and expected_environment in AUTOTRADE_POLICY["environments"])
    if _emergency_stopped():
        return None, "EMERGENCY_STOP: bridge execution is latched OFF; no frontend request can clear it."
    if not MT5_MANUAL_ORDER_EXECUTION_ENABLED and not local_manual and not automation and not (expected_environment == "demo" and _demo_auto_scope()):
        return None, "Exness manual order execution is turned off in this bridge."
    if local_manual and expected_environment not in LOCAL_MANUAL_POLICY["environments"]:
        return None, "This account mode is not enabled for local manual execution; no order was sent."
    if expected_environment not in ("demo", "real"):
        return None, "Select DEMO or REAL explicitly before requesting an order preview; no order was sent."
    identity_error = _locked_identity_error()
    if identity_error:
        return None, identity_error
    try:
        account = mt5.account_info()
        terminal = mt5.terminal_info()
    except Exception:
        return None, "MT5 account/terminal state could not be verified; no order was sent."
    if account is None or terminal is None:
        return None, "MT5 account/terminal state is unavailable; no order was sent."
    demo_mode = getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", None)
    real_mode = getattr(mt5, "ACCOUNT_TRADE_MODE_REAL", None)
    mode = getattr(account, "trade_mode", None)
    if demo_mode is None or real_mode is None:
        return None, "MT5 did not expose verified REAL and DEMO account modes; no order was sent."
    actual_environment = "demo" if mode == demo_mode else "real" if mode == real_mode else None
    if actual_environment is None or actual_environment != expected_environment:
        return None, "Selected account mode does not match the currently verified MT5 account; no order was sent. Reconnect and review the account label."
    if actual_environment == "real" and REAL_EXECUTION_DISABLED and not (local_manual and "real" in LOCAL_MANUAL_POLICY["environments"]) and not automation:
        return None, "REAL_EXECUTION_DISABLED: real-account execution is disabled during investigation; read-only verification remains available."
    if str(getattr(account, "currency", "")).upper() != "USD":
        return None, "Manual MT5 order sizing currently requires a USD-denominated account; no order was sent."
    if not bool(getattr(account, "trade_allowed", False)):
        return None, "MT5 account is read-only or broker trading permission is disabled; no order was sent."
    if not bool(getattr(terminal, "connected", False)):
        return None, "MT5 is not connected to Exness; no order was sent."
    if not bool(getattr(terminal, "trade_allowed", False)):
        return None, "MT5 terminal trading permission is off or unavailable. This terminal Algo Trading/programmatic flag is separate from the app's own automation switch; app automation remains disabled unless the owner switches it ON in the PC-local app, and it also needs this flag. Refresh permission diagnostics and review MT5 locally; no setting was changed and no manually confirmed order was sent."
    try:
        equity = float(account.equity)
        free_margin = float(account.margin_free)
        if not math.isfinite(equity) or equity <= 0 or not math.isfinite(free_margin) or free_margin <= 0:
            raise ValueError
    except (AttributeError, TypeError, ValueError, OverflowError):
        return None, "MT5 equity/free margin could not be verified; no order was sent."
    return account, None


def _mt5_daily_net():
    """Broker-reported realized P/L since UTC midnight; None means unverifiable."""
    now = datetime.datetime.now(datetime.timezone.utc)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    try:
        deals = mt5.history_deals_get(start, now)
    except Exception:
        return None
    if deals is None:
        return None
    try:
        return sum(float(getattr(deal, "profit", 0) or 0)
                   + float(getattr(deal, "commission", 0) or 0)
                   + float(getattr(deal, "swap", 0) or 0)
                   + float(getattr(deal, "fee", 0) or 0) for deal in deals)
    except (TypeError, ValueError, OverflowError):
        return None


def _manual_position_cap(msg, account=None):
    """Concurrent positions a protected manual entry may join. REAL and every non-local path: 1 (one account-wide
    position). A verified DEMO account in the PC-local app: the owner's Sniper control "Max open positions" (1-10,
    raised only with the typed phrase SET POSITIONS <n>), shared with Sniper AUTO DEMO."""
    try:
        if str((msg or {}).get("environment") or "").strip().lower() != "demo" or not _local_manual(msg):
            return 1
        account = account if account is not None else mt5.account_info()
        demo_mode = getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", None)
        if account is None or demo_mode is None or getattr(account, "trade_mode", None) != demo_mode:
            return 1
        return _demo_position_setting()
    except Exception:
        return 1


def _demo_position_setting():
    """The owner's Sniper control "Max open positions" (1-10); 1 when unset, invalid or unreadable."""
    try:
        value = _AUTOTRADER.sniper.get("max_positions", 1)
        lo, hi = SNIPER_MAX_POSITIONS_RANGE
        return int(value) if isinstance(value, int) and not isinstance(value, bool) and lo <= value <= hi else 1
    except Exception:
        return 1


def _protected_entry(msg, account, info, tick, side, lots, entry, sl, tp):
    """Apply identically to preview, direct, final-send and pending entries."""
    try:
        if str(msg.get("intent_id") or "").startswith("snp_"):
            if not _DEMO_SNIPER.context_allowed(msg):
                return None, "Trusted server-side news verification and backend DEMO intent authorization are required. No order sent."
        if not (sl > 0 and tp > 0):
            return None, "Protected entry requires broker-side stop-loss AND take-profit. No order sent."
        if QUALITY_FEE_PER_LOT is None or not math.isfinite(QUALITY_FEE_PER_LOT) or QUALITY_FEE_PER_LOT < 0:
            return None, "Set this account's round-trip trading cost once in the app (Sniper Entry → Execution → Trading cost; explicit 0 only if verified commission-free). Unknown fees block entries. No order sent."
        if not math.isfinite(QUALITY_SLIPPAGE_POINTS) or QUALITY_SLIPPAGE_POINTS < 0:
            return None, "The configured slippage reserve is invalid. No order sent."
        now = time.time()
        if not -5 <= now-float(tick.time) <= MT5_MAX_TICK_AGE_SECONDS:
            return None, "No fresh broker tick for protected entry. No order sent."
        bid, ask, point = float(tick.bid), float(tick.ask), float(info.point)
        if point <= 0 or not math.isfinite(point):
            return None, "Broker point unavailable. No order sent."
        min_distance = max(point, int(getattr(info, "trade_stops_level", 0) or 0)*point)+(ask-bid)
        if min(abs(entry-sl), abs(tp-entry))+max(point*1e-6, abs(entry)*1e-12) < min_distance:
            return None, "Protection is too close for broker stop distance plus spread. No order sent."
        action = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        margin = mt5.order_calc_margin(action, info.name, lots, entry)
        if margin is None or not math.isfinite(float(margin)) or float(margin)<0 or float(margin)>float(account.margin_free)*POLICY["maxFreeMarginFraction"]:
            return None, "Protected entry margin exceeds 80% of free margin or is unknown. No order sent."
        direction = 1 if side == "BUY" else -1
        action = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        loss = mt5.order_calc_profit(action, info.name, lots, entry, sl)
        reward = mt5.order_calc_profit(action, info.name, lots, entry, tp)
        spread = mt5.order_calc_profit(action, info.name, lots, entry, entry-direction*(ask-bid))
        slip = mt5.order_calc_profit(action, info.name, lots, entry, entry-direction*point*QUALITY_SLIPPAGE_POINTS)
        quality = evaluate_quality(side=side, bid=bid, ask=ask, entry=entry, sl=sl, tp=tp,
            equity=float(account.equity), loss=loss, reward=reward,
            spread_cost=abs(spread) if spread is not None else None,
            slippage_cost=abs(slip) if slip is not None else None,
            fees=QUALITY_FEE_PER_LOT*lots, signal=msg.get("signal_context"), now=now,
            max_risk_pct=_manual_risk_pct() if _local_manual(msg) else None)
        if not quality['ok']:
            return None, quality['reason']
        pending = mt5.orders_get() if hasattr(mt5, "orders_get") else None
        positions = mt5.positions_get()
        if pending is None or positions is None:
            return None, "Open/pending exposure is unverifiable. No order sent."
        cap = _manual_position_cap(msg, account)
        if len(pending) or (cap <= 1 and len(positions)):
            return None, "Protected entry permits one account-wide position or pending entry at a time. No order sent."
        if len(positions) >= cap:
            return None, f"DEMO position limit reached: {len(positions)} open, your limit is {cap} (Sniper Entry → DEMO controls → Max open positions). No order sent."
        daily = _mt5_daily_net()
        if daily is None or not math.isfinite(daily):
            return None, "Today's net broker P/L is unverifiable. No order sent."
        daily_cap = _manual_daily_loss_pct() if _local_manual(msg) else MAX_DAILY_LOSS_PCT
        if daily <= -float(account.equity)*daily_cap/100:
            return None, f"Protected daily-loss limit reached ({daily_cap:.1f}% of current equity); DEMO bypass cannot override this policy. No order sent."
        if positions:
            # Several DEMO positions (owner control, 21 Dec 2026): one per market, and the day must stay inside the daily
            # loss stop even if every open stop AND this new stop are hit: realised today + floating now - further loss
            # from the current prices to every open stop - this trade's loss at its stop.
            if any(getattr(p, "symbol", None) == info.name for p in positions):
                return None, f"{info.name} already has an open position; DEMO multi-position entries allow one position per market. No order sent."
            open_risk = _AUTOTRADER._open_risk(positions)
            if open_risk is None:
                return None, "An open position has no stop-loss (or its risk cannot be computed), so the combined risk is unknown. No order sent."
            floating = sum(float(getattr(p, "profit", 0) or 0) for p in positions)
            if loss is None or not math.isfinite(float(loss)) or not math.isfinite(floating):
                return None, "Combined open-position risk could not be verified. No order sent."
            worst = daily + floating - open_risk - abs(float(loss))
            limit = float(account.equity) * daily_cap / 100
            if worst < -limit:
                return None, (f"Combined risk too high: if every open stop and this new stop were hit, today's loss would be "
                              f"{-worst:.2f}, above the {daily_cap:.1f}% daily loss stop ({limit:.2f}). Reduce the size or wait. No order sent.")
        return quality, None
    except (ValueError, TypeError, AttributeError, OverflowError, ZeroDivisionError):
        return None, "Protected entry quote, cost or risk calculation unavailable. No order sent."


def _mt5_order_plan(msg):
    """Recompute all order facts from the verified MT5 account, in either manual mode."""
    environment = str(msg.get("environment") or "").strip().lower()
    if environment not in ("demo", "real"):
        return None, "Select DEMO or REAL explicitly; no order was sent."
    env_label = environment.upper()
    local_manual = _local_manual(msg, "order")
    account, problem = _mt5_manual_account_gate(environment, local_manual=local_manual)
    if problem:
        return None, problem
    demo_daily_loss_override = msg.get("demo_daily_loss_override") is True
    if demo_daily_loss_override and environment != "demo":
        return None, "Daily-loss override is DEMO-only; REAL account loss protection remains enforced. No order was sent."
    if demo_daily_loss_override and local_manual:
        return None, "Daily-loss overrides are not available for local manual execution. No order was sent."
    max_risk_pct = _manual_risk_pct() if local_manual else MT5_MAX_RISK_PCT
    max_daily_loss_pct = _manual_daily_loss_pct() if local_manual else MT5_MAX_DAILY_LOSS_PCT
    requested_symbol = str(msg.get("symbol") or "").strip()
    symbol = resolve_symbol(requested_symbol)
    if not symbol:
        return None, _symbol_match_error(requested_symbol)
    info = mt5.symbol_info(symbol)
    if info is None:
        return None, "Symbol specifications are unavailable; no order was sent."
    side = str(msg.get("side") or "").upper()
    if side not in ("BUY", "SELL"):
        return None, "Side must be BUY or SELL."
    try:
        trade_mode = int(getattr(info, "trade_mode", 0))
    except (TypeError, ValueError, OverflowError):
        trade_mode = 0
    if not (trade_mode == 4 or (trade_mode == 1 and side == "BUY") or (trade_mode == 2 and side == "SELL")):
        return None, "This symbol/side is not verified as tradable by the broker."
    try:
        requested_usd = float(msg.get("volume"))
        sl = float(msg.get("sl"))
        tp = float(msg.get("tp"))
        if not all(math.isfinite(x) for x in (requested_usd, sl, tp)) or requested_usd <= 0 or sl <= 0 or tp <= 0:
            raise ValueError
        equity = float(account.equity)
        free_margin = float(account.margin_free)
        contract_size = float(info.trade_contract_size)
        price_point = float(info.point)
        tick = mt5.symbol_info_tick(symbol)
        if tick is None:
            raise ValueError
        bid, ask = float(tick.bid), float(tick.ask)
        tick_time = int(tick.time)
        price = ask if side == "BUY" else bid
        if not all(math.isfinite(x) and x > 0 for x in (equity, free_margin, contract_size, price_point, bid, ask, price)):
            raise ValueError
        age = time.time() - tick_time
        if age < -5 or age > MT5_MAX_TICK_AGE_SECONDS:
            return None, "No fresh Exness MT5 tick (maximum age 60 seconds); no order was sent."
        if side == "BUY" and not (sl < price < tp):
            return None, "For a BUY, stop-loss must be below the live ask and take-profit above it."
        if side == "SELL" and not (tp < price < sl):
            return None, "For a SELL, take-profit must be below the live bid and stop-loss above it."
        stops_level = int(getattr(info, "trade_stops_level", 0) or 0) * price_point
        if stops_level and (abs(price - sl) < stops_level or abs(tp - price) < stops_level):
            return None, "Stop-loss/take-profit is closer than the broker's minimum stop distance."
        raw_lots = requested_usd / (contract_size * price)
        floor_exposure = float(info.volume_min) * contract_size * price
        raw_lots_input = msg.get("lots")
        if raw_lots_input not in (None, "", 0, "0"):
            explicit_lots = float(raw_lots_input)
            vmin, vmax = float(info.volume_min), float(info.volume_max)
            vstep = float(info.volume_step or 0.01)
            if not math.isfinite(explicit_lots) or explicit_lots <= 0:
                raise ValueError
            if explicit_lots + 1e-12 < vmin:
                return None, f"Requested volume ({explicit_lots:g} lots) is below the broker minimum ({vmin:g} lots ≈ ${floor_exposure:,.2f} notional); no order was sent."
            if explicit_lots - 1e-12 > vmax:
                return None, f"Requested volume ({explicit_lots:g} lots) exceeds the broker maximum ({vmax:g} lots); no order was sent."
            lots = round(int((explicit_lots + 1e-12) / vstep) * vstep, 8)
            if lots + 1e-12 < vmin:
                return None, "Requested volume rounds below the broker minimum; no order was sent."
            raw_lots = explicit_lots
        else:
            if bool(msg.get("strict_min_volume")) and requested_usd + 1e-6 < floor_exposure:
                return None, (
                    f"Requested exposure (${requested_usd:,.2f}) is below the broker minimum lot ({float(info.volume_min):g} lots ≈ ${floor_exposure:,.2f} notional). "
                    "No order was sent. Review the broker minimum lots explicitly; notional is not margin or maximum loss."
                )
            lots = usd_to_lots(info, price, requested_usd)
        if lots <= 0:
            raise ValueError
        if local_manual and lots > MT5_MAX_LOTS_PER_ORDER + 1e-9:
            return None, f"Order size {lots:g} lots exceeds the {MT5_MAX_LOTS_PER_ORDER:g}-lot per-order cap. Reduce lots explicitly; no order was sent."
        exposure = lots * contract_size * price
        # Refuse broker-minimum rounding that silently enlarges the requested notional.
        # The broker's own minimum lot is exempt: the floor cannot be reduced below, the
        # preview and confirmation show the real size, and the risk/reward/margin guards
        # below still bound the loss on any accepted size.
        notional_cap = max(requested_usd * 1.5, equity * 10)
        floor_exposure = float(info.volume_min) * contract_size * price
        if exposure > notional_cap and exposure > floor_exposure * (1.0 + 1e-9):
            return None, (
                f"Broker minimum size is about ${exposure:,.2f} notional, above this request's cap of ${notional_cap:,.2f}. "
                "No order was sent. Reducing the requested size cannot get below the broker minimum; choose a symbol with a smaller minimum exposure or stop here."
            )
        order_type = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        loss_result = mt5.order_calc_profit(order_type, symbol, lots, price, sl)
        reward_result = mt5.order_calc_profit(order_type, symbol, lots, price, tp)
        margin_result = mt5.order_calc_margin(order_type, symbol, lots, price)
        if loss_result is None or reward_result is None or margin_result is None:
            raise ValueError
        loss = float(loss_result)
        reward = float(reward_result)
        margin = float(margin_result)
        if not all(math.isfinite(x) for x in (loss, reward, margin)) or loss >= 0 or reward <= 0 or margin < 0:
            raise ValueError
        # Add a fixed 25% buffer for spread/slippage/fees; use conservative hard limits.
        buffered_risk = abs(loss) * 1.25
        risk_pct = buffered_risk / equity * 100
        rr = reward / abs(loss)
        if risk_pct > max_risk_pct + 1e-9:
            return None, f"Estimated buffered stop risk is {risk_pct:.3f}% of {env_label} equity; this {env_label} path caps it at {max_risk_pct:.2f}%. No order was sent."
        if rr < MT5_MIN_REWARD_RISK:
            return None, f"Reward-to-risk is {rr:.2f}; the {env_label} path requires at least {MT5_MIN_REWARD_RISK:.1f}. No order was sent."
        if margin > free_margin * 0.8:
            return None, "Required margin would use more than 80% of free margin; no order was sent."
    except (TypeError, ValueError, OverflowError, AttributeError, ZeroDivisionError):
        return None, "Live quote, account equity, broker sizing, or stop-risk estimate could not be verified; no order was sent."

    quality, problem = _protected_entry(msg, account, info, tick, side, lots, price, sl, tp)
    if problem:
        return None, problem
    positions = mt5.positions_get()
    open_gate = validate_open_positions(positions, _manual_position_cap(msg, account))
    if not open_gate["ok"]:
        return None, open_gate["reason"]
    daily_net = _mt5_daily_net()
    if daily_net is None:
        return None, "Today's broker-reported account P/L could not be verified; no order was sent."
    daily_limit = equity * max_daily_loss_pct / 100
    if daily_net <= -daily_limit and not demo_daily_loss_override:
        return None, f"{env_label} daily-loss limit reached ({max_daily_loss_pct:.1f}% of equity); no order was sent."
    return {
        "quality": quality, "quote_time": getattr(tick, "time_msc", 0) / 1000 or tick.time,
        "demo_daily_loss_override": demo_daily_loss_override,
        "symbol": symbol, "side": side, "requested_usd": requested_usd,
        "lots": lots, "raw_lots": raw_lots, "exposure": exposure,
        "price": price, "sl": norm_price(info, sl), "tp": norm_price(info, tp),
        "risk_amount": quality["initial_risk"], "risk_pct": quality["risk_pct"], "reward_amount": quality["net_reward"],
        "rr": quality["net_rr"], "margin": margin, "currency": str(account.currency),
        "equity": equity, "daily_net": daily_net, "daily_limit": daily_limit,
        "point": price_point, "trade_mode": trade_mode,
        "environment": environment, "demo": environment == "demo",
        "local_manual": local_manual, "max_risk_pct": max_risk_pct, "max_daily_loss_pct": max_daily_loss_pct,
        "max_lots_per_order": MT5_MAX_LOTS_PER_ORDER,
    }, None


def _manual_preview_binding(environment):
    """Server-owned preview scope; never accept an account binding from the client."""
    if (environment not in ("demo", "real") or type(_LOCKED_LOGIN) is not int
            or _LOCKED_LOGIN <= 0 or not _LOCKED_SERVER
            or type(_STOP_GENERATION) is not int or _STOP_GENERATION < 0):
        return None
    return {"account": _journal_account_key(), "environment": environment,
            "stop_generation": _STOP_GENERATION}


def handle_order_preview(msg):
    """Create a 30-second, no-send preview for one explicitly selected account mode."""
    binding = _manual_preview_binding(msg.get("environment"))
    plan, problem = _mt5_order_plan(msg)
    if problem:
        return {**err(problem)}
    if binding is None or binding != _manual_preview_binding(plan["environment"]):
        return {**err("Account identity or STOP generation changed during preview; no order sent."),
                "code": "PREVIEW_BINDING_CHANGED"}
    preview_id = secrets.token_urlsafe(18)
    now = time.time()
    with _MT5_PREVIEW_LOCK:
        for key in list(_MT5_PREVIEWS):
            if now - _MT5_PREVIEWS[key]["created"] > 30:
                _MT5_PREVIEWS.pop(key, None)
        _MT5_PREVIEWS[preview_id] = {"created": now, "plan": plan, "signal_context": msg.get("signal_context"), "account_binding": binding}
    return {"type": "order_preview", "preview_id": preview_id,
            **{key: plan[key] for key in ("symbol", "side", "requested_usd", "lots", "exposure", "price", "sl", "tp", "risk_amount", "risk_pct", "reward_amount", "rr", "margin", "currency", "equity", "environment", "demo", "demo_daily_loss_override")},
            "max_open_positions": MT5_MAX_OPEN_POSITIONS,
            "max_risk_pct": plan["max_risk_pct"],
            "max_daily_loss_pct": plan["max_daily_loss_pct"],
            "max_lots_per_order": plan["max_lots_per_order"],
            "local_manual": plan["local_manual"],
            "min_reward_risk": MT5_MIN_REWARD_RISK,
            "quality": plan["quality"], "quote_time": plan.get("quote_time"), "manual_only": True}


def _mt5_direct_order_plan(msg):
    """Verify live 1-click manual Exness order facts (optional SL/TP, verified mode, margin & daily loss guard)."""
    environment = str(msg.get("environment") or "").strip().lower()
    if environment not in ("demo", "real"):
        return None, "Select DEMO or REAL explicitly; no order was sent."
    env_label = environment.upper()
    account, problem = _mt5_manual_account_gate(environment)
    if problem:
        return None, problem
    demo_daily_loss_override = msg.get("demo_daily_loss_override") is True
    if demo_daily_loss_override and environment != "demo":
        return None, "Daily-loss override is DEMO-only; REAL account loss protection remains enforced. No order was sent."
    requested_symbol = str(msg.get("symbol") or "").strip()
    symbol = resolve_symbol(requested_symbol)
    if not symbol:
        return None, _symbol_match_error(requested_symbol)
    info = mt5.symbol_info(symbol)
    if info is None:
        return None, "Symbol specifications are unavailable; no order was sent."
    side = str(msg.get("side") or "").upper()
    if side not in ("BUY", "SELL"):
        return None, "Side must be BUY or SELL."
    try:
        trade_mode = int(getattr(info, "trade_mode", 0))
    except (TypeError, ValueError, OverflowError):
        trade_mode = 0
    if not (trade_mode == 4 or (trade_mode == 1 and side == "BUY") or (trade_mode == 2 and side == "SELL")):
        return None, "This symbol/side is not verified as tradable by the broker."
    try:
        requested_usd = float(msg.get("volume"))
        if not math.isfinite(requested_usd) or requested_usd <= 0:
            raise ValueError
        raw_sl = msg.get("sl")
        raw_tp = msg.get("tp")
        sl = float(raw_sl) if raw_sl not in (None, "", 0, "0") else 0.0
        tp = float(raw_tp) if raw_tp not in (None, "", 0, "0") else 0.0
        if not math.isfinite(sl) or sl < 0 or not math.isfinite(tp) or tp < 0:
            raise ValueError
        equity = float(account.equity)
        free_margin = float(account.margin_free)
        contract_size = float(info.trade_contract_size)
        price_point = float(info.point)
        tick = mt5.symbol_info_tick(symbol)
        if tick is None:
            raise ValueError
        bid, ask = float(tick.bid), float(tick.ask)
        tick_time = int(tick.time)
        price = ask if side == "BUY" else bid
        if not all(math.isfinite(x) and x > 0 for x in (equity, free_margin, contract_size, price_point, bid, ask, price)):
            raise ValueError
        age = time.time() - tick_time
        if age < -5 or age > MT5_MAX_TICK_AGE_SECONDS:
            return None, "No fresh Exness MT5 tick (maximum age 60 seconds); no order was sent."
        stops_level = int(getattr(info, "trade_stops_level", 0) or 0) * price_point
        if sl > 0:
            if side == "BUY" and sl >= price:
                return None, "For a BUY, stop-loss must be below the live ask."
            if side == "SELL" and sl <= price:
                return None, "For a SELL, stop-loss must be above the live bid."
            if stops_level and abs(price - sl) < stops_level:
                return None, "Stop-loss is closer than the broker's minimum stop distance."
        if tp > 0:
            if side == "BUY" and tp <= price:
                return None, "For a BUY, take-profit must be above the live ask."
            if side == "SELL" and tp >= price:
                return None, "For a SELL, take-profit must be below the live bid."
            if stops_level and abs(tp - price) < stops_level:
                return None, "Take-profit is closer than the broker's minimum stop distance."
        raw_lots_input = msg.get("lots")
        strict_min_vol = bool(msg.get("strict_min_volume"))
        vmin = float(info.volume_min)
        vmax = float(info.volume_max)
        vstep = float(info.volume_step or 0.01)
        floor_exposure = vmin * contract_size * price
        if raw_lots_input not in (None, "", 0, "0"):
            explicit_lots = float(raw_lots_input)
            if not math.isfinite(explicit_lots) or explicit_lots <= 0:
                raise ValueError
            if explicit_lots + 1e-12 < vmin:
                return None, f"Requested volume ({explicit_lots:g} lots) is below the broker minimum ({vmin:g} lots ≈ ${floor_exposure:,.2f} notional); order was NOT increased automatically."
            if explicit_lots - 1e-12 > vmax:
                return None, f"Requested volume ({explicit_lots:g} lots) exceeds the broker maximum ({vmax:g} lots); no order was sent."
            lots = round((int((explicit_lots + 1e-12) / vstep) * vstep) if vstep > 0 else explicit_lots, 8)
            if lots + 1e-12 < vmin:
                return None, f"Requested volume ({explicit_lots:g} lots) rounds below the broker minimum ({vmin:g} lots); no order was sent."
        else:
            if strict_min_vol and requested_usd + 1e-6 < floor_exposure:
                return None, (
                    f"Requested exposure (${requested_usd:,.2f}) is below the broker minimum lot ({vmin:g} lots ≈ ${floor_exposure:,.2f} notional). "
                    "Order size is never secretly increased; enter at least the broker minimum or select an instrument with smaller contract size."
                )
            lots = usd_to_lots(info, price, requested_usd)
        if lots <= 0:
            raise ValueError
        exposure = lots * contract_size * price
        notional_cap = max(requested_usd * 2.0, equity * 200)
        if exposure > notional_cap and exposure > floor_exposure * (1.0 + 1e-9):
            return None, (
                f"Requested exposure (${exposure:,.2f} notional) exceeds this account's safety cap (${notional_cap:,.2f}). No order was sent."
            )
        order_type = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        margin_result = mt5.order_calc_margin(order_type, symbol, lots, price)
        if margin_result is None:
            raise ValueError
        margin = float(margin_result)
        if not math.isfinite(margin) or margin < 0:
            raise ValueError
        if margin > free_margin * 0.95:
            return None, "Required margin would use more than 95% of free margin; no order was sent."
        buffered_risk = None
        risk_pct = None
        rr = None
        if sl > 0:
            loss_result = mt5.order_calc_profit(order_type, symbol, lots, price, sl)
            if loss_result is not None and math.isfinite(float(loss_result)) and float(loss_result) < 0:
                buffered_risk = abs(float(loss_result)) * 1.25
                risk_pct = buffered_risk / equity * 100
                if tp > 0:
                    reward_result = mt5.order_calc_profit(order_type, symbol, lots, price, tp)
                    if reward_result is not None and math.isfinite(float(reward_result)) and float(reward_result) > 0:
                        rr = float(reward_result) / abs(float(loss_result))
    except (TypeError, ValueError, OverflowError, AttributeError, ZeroDivisionError):
        return None, "Live quote, account equity, or broker margin/sizing could not be verified; no order was sent."

    quality, problem = _protected_entry(msg, account, info, tick, side, lots, price, sl, tp)
    if problem:
        return None, problem
    positions = mt5.positions_get()
    open_gate = validate_open_positions(positions, MT5_DIRECT_MAX_OPEN_POSITIONS)
    if not open_gate["ok"]:
        return None, open_gate["reason"]
    daily_net = _mt5_daily_net()
    if daily_net is None:
        return None, "Today's broker-reported account P/L could not be verified; no order was sent."
    daily_limit = equity * MT5_DIRECT_MAX_DAILY_LOSS_PCT / 100
    if daily_net <= -daily_limit and not demo_daily_loss_override:
        return None, f"{env_label} daily-loss limit reached ({MT5_DIRECT_MAX_DAILY_LOSS_PCT:.1f}% of equity); no order was sent."
    return {
        "quality": quality,
        "demo_daily_loss_override": demo_daily_loss_override,
        "symbol": symbol, "side": side, "requested_usd": requested_usd,
        "lots": lots, "exposure": exposure, "price": price,
        "sl": norm_price(info, sl) if sl > 0 else 0.0,
        "tp": norm_price(info, tp) if tp > 0 else 0.0,
        "risk_amount": quality["initial_risk"], "risk_pct": quality["risk_pct"], "rr": quality["net_rr"],
        "margin": margin, "currency": str(account.currency),
        "equity": equity, "point": price_point, "trade_mode": trade_mode,
        "environment": environment, "demo": environment == "demo",
    }, None


def handle_order(msg):
    """One explicitly confirmed manual Exness order (1-click direct or preview-confirmed); no app automation."""
    global _MT5_ORDER_UNCERTAIN
    environment = str(msg.get("environment") or "").strip().lower()
    env_label = environment.upper() if environment in ("demo", "real") else "MT5"
    local_manual = _local_manual(msg, "order")
    if not MT5_MANUAL_ORDER_EXECUTION_ENABLED and not local_manual and not _demo_auto_scope(msg):
        return {**err("Exness manual order execution is disabled; no order was sent.")}
    if msg.get("confirmed") is not True:
        return {**err("Explicit per-order confirmation is required; no order was sent.")}
    is_direct = msg.get("direct") is True
    if local_manual and (is_direct or msg.get("demo_daily_loss_override") is True):
        return {**err("Local manual execution requires a fresh preview and explicit confirmation; one-click and daily-loss overrides are unavailable. No order was sent."),
                "code": "MANUAL_PREVIEW_REQUIRED"}
    preview_id = str(msg.get("preview_id") or "")
    intent_id = str(msg.get("intent_id") or "")
    if environment not in ("demo", "real") or (not is_direct and not preview_id) or not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", intent_id):
        return {**err("A current mode-matched preview, explicit account mode, and unique intent id are required; no order was sent.")}
    with _ORDER_LOCK:
        if intent_id in _MT5_ORDER_REPLIES:
            return _MT5_ORDER_REPLIES[intent_id]
        if _MT5_ORDER_UNCERTAIN:
            return {**err("A previous MT5 order outcome is uncertain. Inspect MT5 positions/history; no further app order will be sent until the bridge is restarted after the outcome is understood.")}
        if is_direct:
            plan, problem = _mt5_direct_order_plan(msg)
            if problem:
                return {**err(problem)}
            pos_cap = MT5_DIRECT_MAX_OPEN_POSITIONS
        else:
            with _MT5_PREVIEW_LOCK:
                preview = _MT5_PREVIEWS.pop(preview_id, None)
            if not preview or time.time() - preview["created"] > 30:
                return {**err("Order preview expired; review a fresh quote and confirm again. No order was sent.")}
            if (preview.get("account_binding") is None
                    or preview["account_binding"] != _manual_preview_binding(environment)):
                return {**err("Preview account identity, mode or STOP generation changed; request a new preview. No order sent."),
                        "code": "PREVIEW_BINDING_CHANGED"}
            if msg.get("signal_context") != preview["signal_context"]:
                return {**err("Signal context changed since preview; review again. No order sent.")}
            if preview["plan"].get("local_manual") is not local_manual:
                return {**err("Preview was not created on this execution path; request a new preview. No order sent."),
                        "code": "PREVIEW_PATH_CHANGED"}
            request_msg = {key: msg.get(key) for key in ("symbol", "side", "volume", "sl", "tp", "environment", "lots", "strict_min_volume", "demo_daily_loss_override", "signal_context", "intent_id", "_local_manual")}
            plan, problem = _mt5_order_plan(request_msg)
            if problem:
                return {**err(problem)}
            old = preview["plan"]
            if (plan["environment"] != old["environment"] or plan["symbol"] != old["symbol"] or plan["side"] != old["side"]
                    or plan["lots"] != old["lots"] or plan["sl"] != old["sl"] or plan["tp"] != old["tp"]
                    or plan["requested_usd"] != old["requested_usd"]
                    or plan["demo_daily_loss_override"] != old["demo_daily_loss_override"]
                    or abs(plan["price"] - old["price"]) > max(plan["point"] * 20, old["point"] * 20)
                    or abs(plan["risk_amount"] - old["risk_amount"]) > max(old["risk_amount"] * 0.05, 0.01)):
                return {**err("Order mode, size, stop/target, quote, or risk changed since preview; review a fresh quote and confirm again. No order was sent.")}
            pos_cap = _manual_position_cap(msg)
        try:
            account, account_problem = _mt5_manual_account_gate(plan["environment"], local_manual=local_manual)
            if account_problem:
                return {**err(account_problem)}
            if local_manual and float(plan["lots"]) > MT5_MAX_LOTS_PER_ORDER + 1e-9:
                return {**err(f"Order size exceeds the {MT5_MAX_LOTS_PER_ORDER:g}-lot per-order cap; no order was sent."), "code": "LOT_CAP"}
            info = mt5.symbol_info(plan["symbol"])
            tick = mt5.symbol_info_tick(plan["symbol"])
            positions = mt5.positions_get()
            if info is None or tick is None or positions is None:
                raise RuntimeError("fresh broker state unavailable")
            open_gate = validate_open_positions(positions, pos_cap)
            if not open_gate["ok"]:
                return {**err(open_gate["reason"])}
            send_price = float(tick.ask if plan["side"] == "BUY" else tick.bid)
            if not math.isfinite(send_price) or send_price <= 0 or abs(send_price - plan["price"]) > float(info.point) * 20:
                return {**err(f"{env_label} quote moved beyond the confirmation tolerance; preview and confirm again. No order was sent.")}
            quality, quality_problem = _protected_entry(msg, account, info, tick, plan["side"], plan["lots"], send_price, plan["sl"], plan["tp"])
            if quality_problem:
                return {**err(quality_problem)}
            order_type = mt5.ORDER_TYPE_BUY if plan["side"] == "BUY" else mt5.ORDER_TYPE_SELL
            actual_margin = mt5.order_calc_margin(order_type, plan["symbol"], plan["lots"], send_price)
            if actual_margin is None or not math.isfinite(float(actual_margin)):
                raise RuntimeError("fresh MT5 margin calculation unavailable")
            if is_direct:
                if float(actual_margin) > float(account.margin_free) * 0.95:
                    return {**err(f"Fresh {env_label} margin exceeds the 95% free-margin limit; no order was sent.")}
            else:
                actual_loss = mt5.order_calc_profit(order_type, plan["symbol"], plan["lots"], send_price, plan["sl"])
                if actual_loss is None:
                    raise RuntimeError("fresh MT5 risk calculation unavailable")
                actual_risk = abs(float(actual_loss)) * 1.25
                if (not math.isfinite(actual_risk) or actual_loss >= 0
                        or actual_risk > float(account.equity) * (_manual_risk_pct() if local_manual else MT5_MAX_RISK_PCT) / 100
                        or float(actual_margin) > float(account.margin_free) * 0.8):
                    return {**err(f"Fresh {env_label} stop risk or margin exceeds the confirmed limit; no order was sent.")}
            try:
                dev_pts = int(msg.get("max_slippage_points") or 20)
                dev_pts = max(1, min(100, dev_pts))
            except (TypeError, ValueError):
                dev_pts = 20
            comment_prefix = "AURUM-1C-" if is_direct else "AURUM-"
            request = {
                "action": mt5.TRADE_ACTION_DEAL,
                "symbol": plan["symbol"],
                "volume": plan["lots"],
                "type": order_type,
                "price": send_price,
                "sl": plan["sl"], "tp": plan["tp"],
                "deviation": dev_pts, "magic": MAGIC,
                "comment": comment_prefix + env_label + "-" + intent_id[:8 if is_direct else 10],
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": fillings_for(info)[0],
            }
            # A single send only. Ambiguous transport outcomes are not retried by this bridge.
            if _emergency_stopped():
                return {**err("EMERGENCY_STOP: no broker request sent."), "code": "EMERGENCY_STOP"}
            if str(msg.get("intent_id") or "").startswith(("snp_", "snc_")) and not _DEMO_SNIPER.context_allowed(msg, close=str(msg.get("intent_id")).startswith("snc_")):
                return {**err("Backend DEMO authorization or news expired before send."), "code": "NEWS_OR_AUTHORIZATION_EXPIRED"}
            if (not is_direct and (preview.get("account_binding") is None
                    or preview["account_binding"] != _manual_preview_binding(environment))):
                return {**err("Preview account identity, mode or STOP generation changed before send; no order sent."),
                        "code": "PREVIEW_BINDING_CHANGED"}
            request_issue = request_problem(request, info, tick, now=time.time(),
                                            max_quote_age=POLICY["maxQuoteAgeSeconds"])
            if request_issue:
                return {**err("Native request validation failed; no order sent."), "code": request_issue}
            result = mt5.order_send(request)
        except Exception:
            log.warning("MT5 order send outcome unknown; provider exception suppressed")
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"{env_label} order outcome is uncertain. Inspect MT5 positions/history; no further app order will be sent until the outcome is understood. No automatic retry was made.")}
            _MT5_ORDER_REPLIES[intent_id] = reply
            return reply
        if intent_id.startswith("snp_") and result is not None and not _sniper_ack_matches(result, request):
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err("MT5 acknowledgement does not match submitted Sniper request; outcome unknown. Inspect history; never retry."), "code":"BROKER_ACK_MISMATCH"}
        elif result is None:
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"{env_label} order outcome is uncertain (MT5 returned no result). Inspect positions/history; no further app order will be sent until the outcome is understood. No automatic retry was made.")}
        elif getattr(result, "retcode", None) in tuple(code for code in (
                getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", None),
                getattr(mt5, "TRADE_RETCODE_PLACED", None)) if code is not None):
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"MT5 reports a partial or pending {env_label} order. Inspect positions/history; no further app order will be sent until the outcome is understood. Do not retry.")}
        elif getattr(result, "retcode", None) == getattr(mt5, "TRADE_RETCODE_DONE", -1):
            exec_px = float(getattr(result, "price", send_price) or send_price)
            log.info("%s fill: %s %s %.2f lots @ %s ticket=%s", env_label, plan["side"], plan["symbol"], plan["lots"], exec_px, result.order)
            reply = {"type": "filled", "evidence_status": "ACKNOWLEDGED_NOT_POSITION_VERIFIED", "broker_request_id": getattr(result,"request_id",None), "quality": quality, "journal_account_key": _journal_account_key(), "sl": plan["sl"], "tp": plan["tp"], "ticket": result.order, "deal": getattr(result, "deal", None), "entry_deal_id": str(getattr(result, "deal", "") or ""), "price": exec_px,
                     "requested_price": send_price, "slippage": round(exec_px - send_price, 6),
                     "execution_ts": int(time.time()), "margin": round(float(actual_margin), 2),
                     "broker_comment": "BROKER_DONE",
                     "lots": plan["lots"], "symbol": plan["symbol"], "side": plan["side"],
                     "demo": plan["demo"], "environment": plan["environment"],
                     "currency": plan["currency"], "requested_usd": plan["requested_usd"],
                     "effective_notional": round(plan["exposure"], 2),
                     "estimated_buffered_risk": round(plan["risk_amount"], 2) if plan["risk_amount"] is not None else None,
                     "risk_pct": round(plan["risk_pct"], 4) if plan["risk_pct"] is not None else None,
                     "rr": round(plan["rr"], 3) if plan["rr"] is not None else None,
                     "direct": is_direct,
                     "open_positions_before": open_gate["count"], "max_open_positions": pos_cap}
        elif retcode_outcome(result) == "REJECTED":
            reply = {**err("MT5 explicitly rejected the order; no retry authorized."),
                     "code": "BROKER_REJECTED", "retcode": result.retcode}
        else:
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err("MT5 order outcome is unknown; inspect positions/history. Never retry."),
                     "code": "BROKER_OUTCOME_UNKNOWN"}
        _MT5_ORDER_REPLIES[intent_id] = reply
        if len(_MT5_ORDER_REPLIES) > 256:
            _MT5_ORDER_REPLIES.pop(next(iter(_MT5_ORDER_REPLIES)))
        return reply

def _mt5_position_net(pos):
    """Accrued broker net P/L; unavailable deal costs must never look like zero fees."""
    try:
        gross = float(pos.profit)
        swap = float(pos.swap)
        raw_comm, raw_fee = getattr(pos, "commission", None), getattr(pos, "fee", None)
        if raw_comm is None or raw_fee is None:
            deals = mt5.history_deals_get(position=int(pos.ticket))
            if not deals:
                return None
            if raw_comm is None:
                raw_comm = sum(float(d.commission) for d in deals)
            if raw_fee is None:
                raw_fee = sum(float(d.fee) for d in deals)
        commission, fee = float(raw_comm), float(raw_fee)
        if not all(math.isfinite(x) for x in (gross, swap, commission, fee)):
            return None
        return {"profit": gross, "swap": swap, "commission": commission, "fee": fee,
                "net_profit": round(gross + swap + commission + fee, 2),
                "net_profit_unrounded": gross + swap + commission + fee, "costs_verified": True}
    except Exception:
        return None


def _sniper_ack_matches(result, request):
    """MT5 must echo the exact submitted request and a broker request identifier."""
    echoed = getattr(result, "request", None)
    request_id = getattr(result, "request_id", None)
    matches = (type(request_id) is int and request_id > 0 and echoed is not None
               and all(type(getattr(echoed, key, None)) is type(value)
                       and getattr(echoed, key, None) == value for key, value in request.items()))
    if not matches or retcode_outcome(result) != "ACKNOWLEDGED":
        return matches
    # DONE alone cannot substantiate even a complete acknowledgement. No price fallback.
    return (all(type(getattr(result, k, None)) is int and getattr(result, k) > 0 for k in ("order", "deal"))
            and type(getattr(result, "volume", None)) in (int, float)
            and math.isfinite(result.volume) and abs(result.volume - request["volume"]) <= 1e-8
            and type(getattr(result, "price", None)) in (int, float)
            and math.isfinite(result.price) and result.price > 0)


def handle_close(msg):
    """Close one open Exness REAL or DEMO position by ticket with explicit manual confirmation."""
    global _MT5_ORDER_UNCERTAIN
    local_manual = _local_manual(msg, "close")
    if not MT5_MANUAL_CLOSE_ENABLED and not local_manual:
        return {**err("App-side Exness position closing is disabled. Manage or close REAL/DEMO positions directly in MetaTrader 5.")}
    if not isinstance(msg, dict) or msg.get("confirmed") is not True:
        return {**err("Explicit per-close confirmation is required; no close order was sent.")}
    if local_manual and msg.get("net_target_usd") is not None:
        return {**err("Automatic net-target closures are not part of local manual execution; use a deliberate manual close."),
                "code": "AUTOMATIC_CLOSURE_DISABLED"}
    environment = str(msg.get("environment") or "").strip().lower()
    env_label = environment.upper() if environment in ("demo", "real") else "MT5"
    intent_id = str(msg.get("intent_id") or "")
    try:
        ticket = int(msg.get("ticket"))
    except (TypeError, ValueError, OverflowError):
        ticket = 0
    if environment not in ("demo", "real") or ticket <= 0 or not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", intent_id):
        return {**err("Explicit account mode (REAL or DEMO), valid MT5 ticket, and unique intent id are required; no close order was sent.")}
    with _ORDER_LOCK:
        if intent_id in _MT5_CLOSE_REPLIES:
            return _MT5_CLOSE_REPLIES[intent_id]
        account, account_problem = _mt5_manual_account_gate(environment, local_manual=local_manual)
        if account_problem:
            return {**err(account_problem)}
        try:
            positions = mt5.positions_get()
        except Exception:
            positions = None
        if positions is None:
            return {**err("MT5 open positions could not be verified; no close order was sent.")}
        pos = next((p for p in positions if int(getattr(p, "ticket", -1)) == ticket), None)
        if pos is None:
            return {**err(f"MT5 position #{ticket} is not open (already closed or settled).")}
        if msg.get("net_target_usd") is not None and AUTOMATION_REPAIR_LOCK and not _DEMO_SNIPER.context_allowed(msg, close=True):
            return {**err("Automatic net-target closures are disabled during platform repair; use a deliberate manual exit.")}
        if msg.get("net_target_usd") is not None:
            try:
                target = float(msg["net_target_usd"])
                if not math.isfinite(target) or target <= 0:
                    raise ValueError
            except (TypeError, ValueError, OverflowError):
                return {**err("Invalid net-profit target; no close order was sent.")}
            if _MT5_ORDER_UNCERTAIN:
                return {**err("Previous execution outcome uncertain. Automatic target close paused; inspect MT5 positions/history. No close order was sent.")}
            net = _mt5_position_net(pos)
            if net is None:
                return {"type": "close_skipped", "reason": "NET_PROFIT_UNAVAILABLE", "ticket": ticket}
            if QUALITY_FEE_PER_LOT is None or not math.isfinite(QUALITY_FEE_PER_LOT) or QUALITY_FEE_PER_LOT < 0:
                return {"type": "close_skipped", "reason": "EXIT_FEES_UNVERIFIED", "ticket": ticket}
            remaining_fee = max(0, QUALITY_FEE_PER_LOT * float(pos.volume) - abs(net["commission"]) - abs(net["fee"]))
            if net["net_profit_unrounded"] - remaining_fee < target:
                return {"type": "close_skipped", "reason": "NET_TARGET_NOT_REACHED", "ticket": ticket,
                        "net_profit": net["net_profit"], "target_usd": target}
        try:
            info = mt5.symbol_info(pos.symbol)
            tick = mt5.symbol_info_tick(pos.symbol)
            if info is None or tick is None:
                raise RuntimeError("symbol/tick unavailable")
            age = time.time() - int(tick.time)
            if age < -5 or age > MT5_MAX_TICK_AGE_SECONDS:
                return {**err(f"No fresh Exness MT5 tick for {pos.symbol} (maximum age 60 seconds); no close order was sent.")}
            is_buy = getattr(pos, "type", None) == getattr(mt5, "POSITION_TYPE_BUY", 0)
            close_type = mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY
            close_price = float(tick.bid if is_buy else tick.ask)
            if not math.isfinite(close_price) or close_price <= 0:
                raise RuntimeError("invalid close price")
            request = {
                "action": mt5.TRADE_ACTION_DEAL,
                "symbol": pos.symbol,
                "volume": float(pos.volume),
                "type": close_type,
                "position": int(pos.ticket),
                "price": close_price,
                "deviation": 20,
                "magic": MAGIC,
                "comment": "AURUM-CLOSE-" + env_label + "-" + intent_id[:6],
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": fillings_for(info)[0],
            }
            if _emergency_stopped():
                return {**err("EMERGENCY_STOP: no broker request sent."), "code": "EMERGENCY_STOP"}
            if str(msg.get("intent_id") or "").startswith(("snp_", "snc_")) and not _DEMO_SNIPER.context_allowed(msg, close=str(msg.get("intent_id")).startswith("snc_")):
                return {**err("Backend DEMO authorization or news expired before send."), "code": "NEWS_OR_AUTHORIZATION_EXPIRED"}
            request_issue = request_problem(request, info, tick, now=time.time(),
                                            max_quote_age=POLICY["maxQuoteAgeSeconds"])
            if request_issue:
                return {**err("Native request validation failed; no order sent."), "code": request_issue}
            result = mt5.order_send(request)
        except Exception:
            log.warning("MT5 close send outcome unknown; provider exception suppressed")
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"{env_label} close outcome for #{ticket} is uncertain. Inspect MT5 positions/history; no automatic retry was made.")}
            _MT5_CLOSE_REPLIES[intent_id] = reply
            return reply
        if intent_id.startswith("snc_") and result is not None and not _sniper_ack_matches(result, request):
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err("MT5 acknowledgement does not match submitted Sniper close; outcome unknown. Inspect history; never retry."), "code":"BROKER_ACK_MISMATCH"}
        elif result is None:
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"{env_label} close outcome for #{ticket} is uncertain (MT5 returned no result). Inspect MT5 positions/history; no automatic retry was made.")}
        elif getattr(result, "retcode", None) == getattr(mt5, "TRADE_RETCODE_DONE", -1):
            log.info("%s close: #%s %s %.2f lots @ %s", env_label, pos.ticket, pos.symbol, float(pos.volume), getattr(result, "price", close_price))
            reply = {
                "type": "closed",
                "evidence_status": "ACKNOWLEDGED_NOT_SETTLEMENT_VERIFIED",
                "journal_account_key": _journal_account_key(),
                "broker_request_id": getattr(result,"request_id",None),
                "ticket": int(pos.ticket),
                "deal": getattr(result, "deal", None),
                "order": getattr(result, "order", None),
                "symbol": pos.symbol,
                "side": "BUY" if is_buy else "SELL",
                "volume": float(pos.volume),
                "entry": float(getattr(pos, "price_open", 0.0) or 0.0),
                "price": float(getattr(result, "price", close_price) or close_price),
                "profit": float(getattr(pos, "profit", 0.0) or 0.0),
                "currency": str(account.currency),
                "environment": environment,
                "demo": environment == "demo",
            }
        elif getattr(result, "retcode", None) in (getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", -2), getattr(mt5, "TRADE_RETCODE_PLACED", -3)):
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"{env_label} close outcome for #{ticket} is partial or pending and uncertain. Inspect MT5; no automatic retry was made.")}
        elif retcode_outcome(result) == "REJECTED":
            reply = {**err("MT5 explicitly rejected the close; no retry authorized."),
                     "code": "BROKER_REJECTED", "retcode": result.retcode}
        else:
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err("MT5 close outcome is unknown; inspect positions/history. Never retry."),
                     "code": "BROKER_OUTCOME_UNKNOWN"}
        _MT5_CLOSE_REPLIES[intent_id] = reply
        if len(_MT5_CLOSE_REPLIES) > 256:
            _MT5_CLOSE_REPLIES.pop(next(iter(_MT5_CLOSE_REPLIES)))
        return reply


def handle_positions(_msg):
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    out = []
    positions = mt5.positions_get()
    if positions is None:
        return {**err("MT5 open positions could not be verified.")}
    for p in positions:
        net = _mt5_position_net(p)
        gross = float(getattr(p, "profit", 0.0) or 0.0)
        swap = float(getattr(p, "swap", 0.0) or 0.0)
        commission = net["commission"] if net else None
        fee = net["fee"] if net else None
        out.append(
            {
                "ticket": p.ticket, "position_key": str(p.ticket),
                "currency": str(mt5.account_info().currency),
                "journal_account_key": _journal_account_key(),
                "symbol": p.symbol,
                "side": "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL",
                "volume": p.volume,
                "price": p.price_open,
                "current_price": getattr(p, "price_current", p.price_open),
                "profit": gross,
                "swap": swap,
                "commission": commission,
                "fee": fee,
                "net_profit": net["net_profit"] if net else None,
                "net_profit_unrounded": net["net_profit_unrounded"] if net else None,
                "costs_verified": net is not None,
                "sl": p.sl,
                "tp": p.tp,
                "time": getattr(p, "time", None),
                "magic": getattr(p, "magic", None),
                "comment": str(getattr(p, "comment", "") or ""),
            }
        )
    return {"type": "positions", "list": out, "ts": int(time.time())}


def handle_pending_orders(_msg):
    """Return active MT5 pending limit/stop orders for the verified Exness account."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    if not hasattr(mt5, "orders_get"):
        return {**err("MT5 pending order enumeration is unavailable.")}
    try:
        rows = mt5.orders_get()
    except Exception:
        rows = None
    if rows is None:
        return {**err("MT5 pending orders could not be verified.")}
    type_names = {
        getattr(mt5, "ORDER_TYPE_BUY_LIMIT", 2): "BUY_LIMIT",
        getattr(mt5, "ORDER_TYPE_SELL_LIMIT", 3): "SELL_LIMIT",
        getattr(mt5, "ORDER_TYPE_BUY_STOP", 4): "BUY_STOP",
        getattr(mt5, "ORDER_TYPE_SELL_STOP", 5): "SELL_STOP",
    }
    out = []
    for o in rows:
        ot = getattr(o, "type", None)
        label = type_names.get(ot, str(ot))
        out.append({
            "ticket": int(getattr(o, "ticket", 0) or 0),
            "symbol": str(getattr(o, "symbol", "") or ""),
            "order_type": label,
            "side": "BUY" if "BUY" in label else "SELL",
            "volume": float(getattr(o, "volume_current", getattr(o, "volume_initial", 0.0)) or 0.0),
            "price_open": float(getattr(o, "price_open", 0.0) or 0.0),
            "sl": float(getattr(o, "sl", 0.0) or 0.0),
            "tp": float(getattr(o, "tp", 0.0) or 0.0),
            "time_setup": int(getattr(o, "time_setup", 0) or 0),
            "time_expiration": int(getattr(o, "time_expiration", 0) or 0),
            "magic": getattr(o, "magic", None),
            "comment": str(getattr(o, "comment", "") or ""),
            # Broker lifecycle facts (read-only): MT5 ORDER_STATE_* name and the originally requested volume.
            "state": _order_state_name(getattr(o, "state", None)),
            "volume_initial": _finite_or_none(getattr(o, "volume_initial", None)),
        })
    return {"type": "pending_orders", "list": out, "journal_account_key": _journal_account_key(), "ts": int(time.time())}


# MT5 ORDER_STATE_* codes (MetaTrader 5 documentation). Unknown codes are reported as None, never guessed.
_ORDER_STATE_NAMES = {0: "STARTED", 1: "PLACED", 2: "CANCELED", 3: "PARTIAL", 4: "FILLED", 5: "REJECTED", 6: "EXPIRED",
                      7: "REQUEST_ADD", 8: "REQUEST_MODIFY", 9: "REQUEST_CANCEL"}
_PENDING_TYPE_NAMES = {2: "BUY_LIMIT", 3: "SELL_LIMIT", 4: "BUY_STOP", 5: "SELL_STOP"}


def _int_or_none_safe(value):
    if isinstance(value, bool):
        return None
    try:
        num = int(value)
    except (TypeError, ValueError):
        return None
    return num


def _order_state_name(value):
    if isinstance(value, bool):
        return None
    try:
        code = int(value)
    except (TypeError, ValueError):
        return None
    return _ORDER_STATE_NAMES.get(code)


def _finite_or_none(value):
    if isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def handle_orders_history(msg):
    """Read-only: ended MT5 pending (limit/stop) orders with their broker state (cancelled, expired, rejected,
    filled, partially filled). Market orders are excluded: an order that became a position is listed only with
    the position id it created, never as an open order."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    if not hasattr(mt5, "history_orders_get"):
        return {**err("MT5 order history is unavailable.")}
    try:
        days = max(1, min(90, int((msg or {}).get("days") or 30)))
    except (TypeError, ValueError):
        days = 30
    now = datetime.datetime.now(datetime.timezone.utc)
    start = now - datetime.timedelta(days=days)
    try:
        rows = mt5.history_orders_get(start, now)
    except Exception:
        rows = None
    if rows is None:
        return {**err("MT5 order history could not be verified.")}
    try:
        all_rows = list(rows)
    except TypeError:
        return {**err("MT5 order history could not be verified.")}
    out = []
    for o in all_rows[-300:]:
        try:
            otype = int(getattr(o, "type", -1))
        except (TypeError, ValueError):
            continue
        label = _PENDING_TYPE_NAMES.get(otype)
        if not label:
            continue  # market / close-by / stop-limit orders are not pending limit/stop orders
        out.append({
            "ticket": int(getattr(o, "ticket", 0) or 0),
            "symbol": str(getattr(o, "symbol", "") or ""),
            "order_type": label,
            "side": "BUY" if "BUY" in label else "SELL",
            "state": _order_state_name(getattr(o, "state", None)),
            "volume_initial": _finite_or_none(getattr(o, "volume_initial", None)),
            "volume_current": _finite_or_none(getattr(o, "volume_current", None)),
            "price_open": _finite_or_none(getattr(o, "price_open", None)),
            "sl": _finite_or_none(getattr(o, "sl", None)),
            "tp": _finite_or_none(getattr(o, "tp", None)),
            "time_setup": int(getattr(o, "time_setup", 0) or 0),
            "time_done": int(getattr(o, "time_done", 0) or 0),
            "time_expiration": int(getattr(o, "time_expiration", 0) or 0),
            "position_id": int(getattr(o, "position_id", 0) or 0),
            "magic": getattr(o, "magic", None),
            "comment": str(getattr(o, "comment", "") or ""),
        })
    out.reverse()
    return {"type": "orders_history", "list": out, "journal_account_key": _journal_account_key(), "truncated": len(all_rows) > 300,
            "days": days, "ts": int(time.time())}


_PENDING_KINDS = ("BUY_LIMIT", "SELL_LIMIT", "BUY_STOP", "SELL_STOP")
LOCAL_MANUAL_MAX_PENDING_EXPIRY_SECONDS = 30 * 86400


def _pending_kind_map():
    return {
        "BUY_LIMIT": getattr(mt5, "ORDER_TYPE_BUY_LIMIT", 2),
        "SELL_LIMIT": getattr(mt5, "ORDER_TYPE_SELL_LIMIT", 3),
        "BUY_STOP": getattr(mt5, "ORDER_TYPE_BUY_STOP", 4),
        "SELL_STOP": getattr(mt5, "ORDER_TYPE_SELL_STOP", 5),
    }


def _mt5_pending_plan(msg, local_manual):
    """Verify one pending entry (no send). Returns (plan, None) or (None, error_reply)."""
    environment = str(msg.get("environment") or "").strip().lower()
    order_kind = str(msg.get("order_type") or "").strip().upper()
    if order_kind not in _PENDING_KINDS:
        return None, {**err("Pending order_type must be BUY_LIMIT, SELL_LIMIT, BUY_STOP, or SELL_STOP.")}
    account, problem = _mt5_manual_account_gate(environment, local_manual=local_manual)
    if problem:
        return None, {**err(problem)}
    requested_symbol = str(msg.get("symbol") or "").strip()
    symbol = resolve_symbol(requested_symbol)
    if not symbol:
        return None, {**err(_symbol_match_error(requested_symbol))}
    info = mt5.symbol_info(symbol)
    tick = mt5.symbol_info_tick(symbol)
    if info is None or tick is None:
        return None, {**err("Symbol specifications or live tick unavailable; no pending order was sent.")}
    try:
        entry_price = float(msg.get("entry_price"))
        raw_sl = msg.get("sl")
        raw_tp = msg.get("tp")
        sl = float(raw_sl) if raw_sl not in (None, "", 0, "0") else 0.0
        tp = float(raw_tp) if raw_tp not in (None, "", 0, "0") else 0.0
        if not math.isfinite(entry_price) or entry_price <= 0 or not math.isfinite(sl) or sl < 0 or not math.isfinite(tp) or tp < 0:
            raise ValueError
        bid, ask = float(tick.bid), float(tick.ask)
        point = float(info.point)
        stops_dist = int(getattr(info, "trade_stops_level", 0) or 0) * point
        if order_kind == "BUY_LIMIT" and entry_price >= ask - stops_dist:
            return None, {**err("BUY_LIMIT entry price must be below the current ask (respecting broker stop distance).")}
        if order_kind == "BUY_STOP" and entry_price <= ask + stops_dist:
            return None, {**err("BUY_STOP entry price must be above the current ask (respecting broker stop distance).")}
        if order_kind == "SELL_LIMIT" and entry_price <= bid + stops_dist:
            return None, {**err("SELL_LIMIT entry price must be above the current bid (respecting broker stop distance).")}
        if order_kind == "SELL_STOP" and entry_price >= bid - stops_dist:
            return None, {**err("SELL_STOP entry price must be below the current bid (respecting broker stop distance).")}
        is_buy = order_kind.startswith("BUY")
        if sl > 0:
            if is_buy and sl >= entry_price:
                return None, {**err("For a BUY pending order, stop-loss must be below entry_price.")}
            if not is_buy and sl <= entry_price:
                return None, {**err("For a SELL pending order, stop-loss must be above entry_price.")}
        if tp > 0:
            if is_buy and tp <= entry_price:
                return None, {**err("For a BUY pending order, take-profit must be above entry_price.")}
            if not is_buy and tp >= entry_price:
                return None, {**err("For a SELL pending order, take-profit must be below entry_price.")}
        vmin = float(info.volume_min)
        vmax = float(info.volume_max)
        vstep = float(info.volume_step or 0.01)
        csize = float(info.trade_contract_size)
        floor_exp = vmin * csize * entry_price
        if msg.get("lots") not in (None, "", 0, "0"):
            explicit_lots = float(msg.get("lots"))
            if not math.isfinite(explicit_lots) or explicit_lots <= 0:
                raise ValueError
            if explicit_lots + 1e-12 < vmin:
                return None, {**err(f"Requested volume ({explicit_lots:g} lots) is below broker minimum ({vmin:g} lots ≈ ${floor_exp:,.2f} notional); order was NOT increased.")}
            if explicit_lots - 1e-12 > vmax:
                return None, {**err(f"Requested volume ({explicit_lots:g} lots) exceeds broker maximum ({vmax:g} lots).")}
            lots = round((int((explicit_lots + 1e-12) / vstep) * vstep) if vstep > 0 else explicit_lots, 8)
            if lots + 1e-12 < vmin:
                return None, {**err(f"Requested volume ({explicit_lots:g} lots) rounds below the broker minimum ({vmin:g} lots); no pending order was sent.")}
        else:
            req_usd = float(msg.get("volume"))
            if bool(msg.get("strict_min_volume")) and req_usd + 1e-6 < floor_exp:
                return None, {**err(f"Requested exposure (${req_usd:,.2f}) is below broker minimum ({vmin:g} lots ≈ ${floor_exp:,.2f} notional); order was NOT increased.")}
            lots = usd_to_lots(info, entry_price, req_usd)
        if lots <= 0:
            raise ValueError
        if local_manual and lots > MT5_MAX_LOTS_PER_ORDER + 1e-9:
            return None, {**err(f"Order size {lots:g} lots exceeds the {MT5_MAX_LOTS_PER_ORDER:g}-lot per-order cap. Reduce lots explicitly; no pending order was sent."),
                          "code": "LOT_CAP"}
        quality, problem = _protected_entry(msg, account, info, tick, "BUY" if is_buy else "SELL", lots, entry_price, norm_price(info, sl), norm_price(info, tp))
        if problem:
            return None, {**err(problem)}
        expiration_mode = int(getattr(info, "expiration_mode", 0) or 0)
        now = time.time()
        if local_manual:
            # Trader-chosen expiry: good-till-cancelled (0/None) or a specified time ≤ 30 days ahead.
            raw_expiry = msg.get("expires_at")
            if raw_expiry in (None, "", 0, "0"):
                if not expiration_mode & 1:
                    return None, {**err("Broker does not verify good-till-cancelled pending orders for this symbol; choose an expiry time. No order sent.")}
                expiration = 0
            else:
                expiration = int(float(raw_expiry))
                if not expiration_mode & 4:
                    return None, {**err("Broker does not verify specified-time expiry for this symbol; protected pending entry is blocked.")}
                if not now + 60 < expiration <= now + LOCAL_MANUAL_MAX_PENDING_EXPIRY_SECONDS:
                    return None, {**err("Pending expiry must be at least one minute and at most 30 days ahead. No order sent.")}
        else:
            if not expiration_mode & 4:
                return None, {**err("Broker does not verify specified-time expiry for this symbol; protected pending entry is blocked.")}
            expiration = int(min(now+300, float(msg["signal_context"]["expires_at"]) if msg.get("signal_context") else now+300))
            if expiration <= now+5:
                return None, {**err("Signal expires too soon for a pending order. No order sent.")}
        action_type = mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL
        margin_result = mt5.order_calc_margin(action_type, symbol, lots, entry_price)
        margin = float(margin_result) if margin_result is not None else None
    except (TypeError, ValueError, OverflowError, AttributeError, ZeroDivisionError, KeyError):
        return None, {**err("Pending order validation failed; no order sent.")}
    return {
        "environment": environment, "demo": environment == "demo", "symbol": symbol, "order_type": order_kind,
        "side": "BUY" if is_buy else "SELL", "lots": lots, "entry_price": norm_price(info, entry_price),
        "sl": norm_price(info, sl) if sl > 0 else 0.0, "tp": norm_price(info, tp) if tp > 0 else 0.0,
        "expiration": expiration, "quality": quality, "point": point, "currency": str(account.currency),
        "equity": float(account.equity), "margin": margin, "bid": bid, "ask": ask,
        "risk_amount": quality.get("initial_risk"), "risk_pct": quality.get("risk_pct"),
        "reward_amount": quality.get("net_reward"), "rr": quality.get("net_rr"),
        "local_manual": local_manual, "info": info,
    }, None


def handle_pending_preview(msg):
    """30-second, no-send preview of one local-manual pending order (local-manual-v2 only)."""
    if not _local_manual(msg, "pending"):
        return {**err("Pending order previews are available only on the local manual path; no order was sent.")}
    environment = str(msg.get("environment") or "").strip().lower()
    binding = _manual_preview_binding(environment)
    with _ORDER_LOCK:
        if _MT5_ORDER_UNCERTAIN:
            return {**err("A previous MT5 order outcome is uncertain. Inspect MT5 before sending new orders.")}
        plan, problem = _mt5_pending_plan(msg, True)
    if problem:
        return problem
    if binding is None or binding != _manual_preview_binding(plan["environment"]):
        return {**err("Account identity or STOP generation changed during preview; no order sent."), "code": "PREVIEW_BINDING_CHANGED"}
    preview_id = secrets.token_urlsafe(18)
    now = time.time()
    stored = {key: value for key, value in plan.items() if key != "info"}
    with _MT5_PREVIEW_LOCK:
        for key in list(_MT5_PREVIEWS):
            if now - _MT5_PREVIEWS[key]["created"] > 30:
                _MT5_PREVIEWS.pop(key, None)
        _MT5_PREVIEWS[preview_id] = {"created": now, "kind": "pending", "plan": stored, "signal_context": None, "account_binding": binding}
    return {"type": "pending_preview", "preview_id": preview_id, "expires_in": 30,
            **{key: plan[key] for key in ("environment", "demo", "symbol", "order_type", "side", "lots", "entry_price", "sl", "tp",
                                          "expiration", "currency", "equity", "margin", "risk_amount", "risk_pct", "reward_amount", "rr", "bid", "ask")},
            "max_lots_per_order": MT5_MAX_LOTS_PER_ORDER, "max_risk_pct": _manual_risk_pct(),
            "max_daily_loss_pct": _manual_daily_loss_pct(), "local_manual": True, "manual_only": True}


def handle_place_pending(msg):
    """Submit a verified BUY_LIMIT, SELL_LIMIT, BUY_STOP or SELL_STOP pending order."""
    global _MT5_ORDER_UNCERTAIN
    local_manual = _local_manual(msg, "pending")
    if not MT5_MANUAL_ORDER_EXECUTION_ENABLED and not local_manual:
        return {**err("Exness manual order execution is disabled; no pending order was sent.")}
    if not isinstance(msg, dict) or msg.get("confirmed") is not True:
        return {**err("Explicit per-order confirmation is required; no pending order was sent.")}
    environment = str(msg.get("environment") or "").strip().lower()
    env_label = environment.upper() if environment in ("demo", "real") else "MT5"
    intent_id = str(msg.get("intent_id") or "")
    if environment not in ("demo", "real") or not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", intent_id):
        return {**err("Explicit account mode (demo or real) and unique intent_id are required; no pending order was sent.")}
    order_kind = str(msg.get("order_type") or "").strip().upper()
    kind_map = _pending_kind_map()
    if order_kind not in kind_map:
        return {**err("Pending order_type must be BUY_LIMIT, SELL_LIMIT, BUY_STOP, or SELL_STOP.")}
    preview_id = str(msg.get("preview_id") or "")
    if local_manual and not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", preview_id):
        return {**err("A fresh account-bound pending preview is required; no pending order was sent."), "code": "MANUAL_PREVIEW_REQUIRED"}
    with _ORDER_LOCK:
        if intent_id in _MT5_ORDER_REPLIES:
            return _MT5_ORDER_REPLIES[intent_id]
        if _MT5_ORDER_UNCERTAIN:
            return {**err("A previous MT5 order outcome is uncertain. Inspect MT5 before sending new orders.")}
        preview = None
        if local_manual:
            with _MT5_PREVIEW_LOCK:
                preview = _MT5_PREVIEWS.pop(preview_id, None)
            if not preview or preview.get("kind") != "pending" or time.time() - preview["created"] > 30:
                return {**err("Pending order preview expired; review a fresh quote and confirm again. No order was sent.")}
            if preview.get("account_binding") is None or preview["account_binding"] != _manual_preview_binding(environment):
                return {**err("Preview account identity, mode or STOP generation changed; request a new preview. No order sent."),
                        "code": "PREVIEW_BINDING_CHANGED"}
        plan, problem = _mt5_pending_plan(msg, local_manual)
        if problem:
            return problem
        if local_manual:
            old = preview["plan"]
            if any(plan[key] != old[key] for key in ("environment", "symbol", "order_type", "side", "lots", "entry_price", "sl", "tp", "expiration")):
                return {**err("Pending order type, size, entry, stop/target or expiry changed since preview; review again. No order was sent.")}
            if old.get("risk_amount") is not None and plan.get("risk_amount") is not None and abs(plan["risk_amount"] - old["risk_amount"]) > max(abs(old["risk_amount"]) * 0.05, 0.01):
                return {**err("Pending order risk changed since preview; review again. No order was sent.")}
        info = plan["info"]
        pending_sent = False
        try:
            expiration = plan["expiration"]
            req = {
                "action": getattr(mt5, "TRADE_ACTION_PENDING", 5),
                "symbol": plan["symbol"],
                "volume": plan["lots"],
                "type": kind_map[order_kind],
                "price": plan["entry_price"],
                "sl": plan["sl"],
                "tp": plan["tp"],
                "magic": MAGIC,
                "comment": "AURUM-PEND-" + env_label + "-" + intent_id[:6],
                "type_filling": mt5.ORDER_FILLING_RETURN,  # Pending requests use RETURN, not market masks.
            }
            if expiration:
                req.update(type_time=getattr(mt5, "ORDER_TIME_SPECIFIED", 2), expiration=expiration)
            else:
                req.update(type_time=getattr(mt5, "ORDER_TIME_GTC", 0))
            if _emergency_stopped():
                return {**err("EMERGENCY_STOP: no broker request sent."), "code": "EMERGENCY_STOP"}
            if local_manual and (preview.get("account_binding") is None or preview["account_binding"] != _manual_preview_binding(environment)):
                return {**err("Preview account identity, mode or STOP generation changed before send; no order sent."), "code": "PREVIEW_BINDING_CHANGED"}
            pending_sent = True
            result = mt5.order_send(req)
        except Exception:
            if pending_sent:
                _MT5_ORDER_UNCERTAIN = True
                reply = {**err("Pending order outcome is uncertain. Inspect MT5 orders/positions/history; no retry was made. New entries are halted until bridge restart after reconciliation.")}
                _MT5_ORDER_REPLIES[intent_id] = reply
                return reply
            return {**err("Pending order validation failed; no order sent.")}
        if result is None or getattr(result, "retcode", None) == getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010):
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err("Pending order outcome is uncertain or partial. Inspect MT5; no retry was made.")}
            _MT5_ORDER_REPLIES[intent_id] = reply
            return reply
        placed_codes = tuple(c for c in (getattr(mt5, "TRADE_RETCODE_DONE", 10009), getattr(mt5, "TRADE_RETCODE_PLACED", 10008)) if c is not None)
        if result is not None and getattr(result, "retcode", None) in placed_codes:
            reply = {
                "type": "pending_placed", "expires_at": expiration,
                "evidence_status": "ACKNOWLEDGED_NOT_ORDER_VERIFIED",
                "broker_request_id": getattr(result, "request_id", None),
                "ticket": int(getattr(result, "order", 0) or 0),
                "symbol": plan["symbol"],
                "order_type": order_kind,
                "side": plan["side"],
                "lots": plan["lots"],
                "entry_price": plan["entry_price"],
                "sl": plan["sl"],
                "tp": plan["tp"],
                "environment": environment,
                "demo": environment == "demo",
                "local_manual": local_manual,
                "ts": int(time.time()),
            }
        elif retcode_outcome(result) == "REJECTED":
            reply = {**err(f"{env_label} pending order rejected by MT5 (retcode={getattr(result, 'retcode', None)}): {getattr(result, 'comment', '')}."),
                     "code": "BROKER_REJECTED", "retcode": getattr(result, "retcode", None)}
        elif local_manual:
            _MT5_ORDER_UNCERTAIN = True
            reply = {**err(f"{env_label} pending order outcome is unknown (retcode={getattr(result, 'retcode', None)}). Inspect MT5 orders; no retry was made."),
                     "code": "BROKER_OUTCOME_UNKNOWN"}
        else:
            reply = {**err(f"{env_label} pending order rejected by MT5 (retcode={getattr(result, 'retcode', None)}): {getattr(result, 'comment', '')}.")}
        _MT5_ORDER_REPLIES[intent_id] = reply
        if len(_MT5_ORDER_REPLIES) > 256:
            _MT5_ORDER_REPLIES.pop(next(iter(_MT5_ORDER_REPLIES)))
        return reply


def handle_cancel_pending(msg):
    """Cancel an active MT5 pending order by ticket."""
    if not MT5_MANUAL_CLOSE_ENABLED:
        return {**err("Pending order cancellation is disabled.")}
    if not isinstance(msg, dict) or msg.get("confirmed") is not True:
        return {**err("Explicit confirmation is required to cancel a pending order.")}
    environment = str(msg.get("environment") or "").strip().lower()
    if environment not in ("demo", "real"):
        return {**err("Select DEMO or REAL explicitly before cancelling a pending order.")}
    try:
        ticket = int(msg.get("ticket"))
        if ticket <= 0:
            raise ValueError
    except (TypeError, ValueError):
        return {**err("Valid positive MT5 pending order ticket is required.")}
    with _ORDER_LOCK:
        _account, problem = _mt5_manual_account_gate(environment)
        if problem:
            return {**err(problem)}
        req = {
            "action": getattr(mt5, "TRADE_ACTION_REMOVE", 8),
            "order": ticket,
        }
        if _emergency_stopped():
            return {**err("EMERGENCY_STOP: no broker request sent."), "code": "EMERGENCY_STOP"}
        result = mt5.order_send(req)
        ok_codes = tuple(c for c in (getattr(mt5, "TRADE_RETCODE_DONE", 10009), getattr(mt5, "TRADE_RETCODE_PLACED", 10008)) if c is not None)
        if result is not None and getattr(result, "retcode", None) in ok_codes:
            return {"type": "pending_cancelled", "ticket": ticket, "environment": environment, "ts": int(time.time())}
        return {**err(f"Pending order #{ticket} cancel failed (retcode={getattr(result, 'retcode', None)}): {getattr(result, 'comment', '')}.")}


def _journal_account_key():
    import hashlib
    return hashlib.sha256((str(_LOCKED_LOGIN)+"|"+str(_LOCKED_SERVER)+"|"+_BRIDGE_TOKEN).encode()).hexdigest()[:32]


def handle_deals_history(msg):
    """Return broker-confirmed MT5 execution deals (including commission, swap, fee, net profit)."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    try:
        days = max(1, min(90, int((msg or {}).get("days") or 30)))
    except (TypeError, ValueError):
        days = 30
    now = datetime.datetime.now(datetime.timezone.utc)
    start = now - datetime.timedelta(days=days)
    try:
        deals = mt5.history_deals_get(start, now)
    except Exception:
        deals = None
    if deals is None:
        return {**err("MT5 deal execution history is unavailable.")}
    all_deals = list(deals)
    entry_costs_by_pos = {}
    for d in all_deals:
        pos_id = int(getattr(d, "position_id", 0) or 0)
        if pos_id > 0 and getattr(d, "entry", 1) == 0:
            acc = entry_costs_by_pos.setdefault(pos_id, {"commission": 0.0, "swap": 0.0, "fee": 0.0, "volume": 0.0})
            acc["volume"] += float(getattr(d, "volume", 0.0) or 0.0)
            acc["commission"] += float(getattr(d, "commission", 0.0) or 0.0)
            acc["swap"] += float(getattr(d, "swap", 0.0) or 0.0)
            acc["fee"] += float(getattr(d, "fee", 0.0) or 0.0)
    out = []
    for d in all_deals[-300:]:
        sym = str(getattr(d, "symbol", "") or "")
        if not sym:
            continue  # balance/credit operation without instrument
        dtype = getattr(d, "type", 0)
        entry_flag = getattr(d, "entry", 1)
        pos_id = int(getattr(d, "position_id", 0) or 0)
        gross = float(getattr(d, "profit", 0.0) or 0.0)
        comm = float(getattr(d, "commission", 0.0) or 0.0)
        swap = float(getattr(d, "swap", 0.0) or 0.0)
        fee = float(getattr(d, "fee", 0.0) or 0.0)
        entry_acc = entry_costs_by_pos.get(pos_id) if (pos_id > 0 and entry_flag != 0) else None
        share = min(1.0, float(getattr(d, "volume", 0.0) or 0.0)/entry_acc["volume"]) if entry_acc and entry_acc["volume"] > 0 else 0.0
        total_comm = comm + (entry_acc["commission"]*share if entry_acc else 0.0)
        total_swap = swap + (entry_acc["swap"]*share if entry_acc else 0.0)
        total_fee = fee + (entry_acc["fee"]*share if entry_acc else 0.0)
        out.append({
            "deal": int(getattr(d, "ticket", 0) or 0),
            "deal_id": str(getattr(d, "ticket", "") or ""), "position_key": str(pos_id),
            "order": int(getattr(d, "order", 0) or 0),
            "position_id": pos_id,
            "symbol": sym,
            "side": "BUY" if dtype == 0 else "SELL" if dtype == 1 else str(dtype),
            "entry_kind": "IN" if entry_flag == 0 else "OUT" if entry_flag == 1 else "INOUT",
            "volume": float(getattr(d, "volume", 0.0) or 0.0),
            "price": float(getattr(d, "price", 0.0) or 0.0),
            "profit": gross,
            "raw_commission": comm, "raw_swap": swap, "raw_fee": fee,
            "commission": total_comm,
            "swap": total_swap,
            "fee": total_fee,
            "net_profit": round(gross + total_comm + total_swap + total_fee, 2),
            "entry_costs_included": bool(entry_acc),
            "time": int(getattr(d, "time", 0) or 0),
            "comment": str(getattr(d, "comment", "") or ""),
            # MT5 DEAL_REASON_* code; 0 (client/desktop) is a real value, so only a missing attribute is "".
            "reason": "" if getattr(d, "reason", None) is None else str(getattr(d, "reason")),
        })
    out.reverse()
    return {"type": "deals_history", "deals": out, "journal_account_key": _journal_account_key(), "truncated": len(all_deals) > 300, "days": days, "ts": int(time.time())}


def _first_attr(obj, *names):
    """First finite numeric attribute among names (booleans and non-numbers are ignored)."""
    for name in names:
        value = getattr(obj, name, None)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        if math.isfinite(float(value)):
            return value
    return None


def handle_quote(msg):
    """Live ticks for the app's charts/ticket/P&L: {type:'quote', symbols:['US30',…]}
    -> {type:'quotes', quotes:[{symbol(resolved), bid, ask, time}]}"""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    syms = msg.get("symbols") or []
    if not isinstance(syms, list) or not syms:
        return {**err("symbols must be a non-empty list")}
    out = []
    unresolved = []
    for raw in syms[:20]:
        requested = str(raw or "").strip()
        sym = resolve_symbol(requested)
        if not sym:
            unresolved.append({"requested": requested, "message": _symbol_match_error(requested)})
            continue
        t = mt5.symbol_info_tick(sym)
        if t is None:
            unresolved.append({"requested": requested, "resolved": sym, "message": "No current tick for MT5 symbol '" + sym + "'."})
            continue
        _inf = mt5.symbol_info(sym)
        _path = str(getattr(_inf, "path", "") or "")
        _desc = str(getattr(_inf, "description", "") or "")
        out.append({"symbol": sym, "requested_symbol": requested, "bid": float(t.bid or 0), "ask": float(t.ask or 0), "time": int(t.time or 0),
                    "time_msc": int(getattr(t, "time_msc", 0) or 0),
                    "volume_min": getattr(_inf, "volume_min", None),
                    "volume_max": getattr(_inf, "volume_max", None),
                    "volume_step": getattr(_inf, "volume_step", None),
                    "volume_limit": getattr(_inf, "volume_limit", None),
                    "contract_size": getattr(_inf, "trade_contract_size", None),
                    "currency_base": getattr(_inf, "currency_base", None),
                    "currency_profit": getattr(_inf, "currency_profit", None),
                    "currency_margin": getattr(_inf, "currency_margin", None),
                    "trade_mode": getattr(_inf, "trade_mode", None), "digits": getattr(_inf, "digits", None),
                    "point": getattr(_inf, "point", None),
                    # MetaTrader5 exposes trade_tick_size / trade_tick_value (deposit currency per tick per lot).
                    "tick_size": _first_attr(_inf, "trade_tick_size", "tick_size"),
                    "tick_value": _first_attr(_inf, "trade_tick_value", "tick_value"),
                    "tick_value_loss": getattr(_inf, "trade_tick_value_loss", None),
                    "tick_value_profit": getattr(_inf, "trade_tick_value_profit", None),
                    "trade_stops_level": getattr(_inf, "trade_stops_level", None),
                    "trade_freeze_level": getattr(_inf, "trade_freeze_level", None),
                    "expiration_mode": getattr(_inf, "expiration_mode", None),
                    "filling_mode": getattr(_inf, "filling_mode", None),
                    # Broker session statistics (read-only; None when the terminal does not supply them).
                    "day_high": _first_attr(_inf, "bidhigh"),
                    "day_low": _first_attr(_inf, "bidlow"),
                    "session_open": _first_attr(_inf, "session_open"),
                    "price_change_pct": _first_attr(_inf, "price_change"),
                    "path": _path, "description": _desc,
                    "category": market_category(_path, _desc, sym),
                    "spec_source": "local MT5 terminal",
                    "spec_at": int(time.time())})
    return {"type": "quotes", "quotes": out, "unresolved": unresolved, "server_time_ms": int(time.time() * 1000)}


def handle_search(msg):
    """Symbol discovery for the picker: {type:'search', query:'US30'} -> matching broker names."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    q = re.sub(r"[^a-z0-9]", "", str(msg.get("query") or "").lower())
    if not q:
        return {**err("query required")}
    names = []
    for s in mt5.symbols_get() or []:
        sn = re.sub(r"[^a-z0-9]", "", s.name.lower())
        if q in sn and len(names) < 25:
            names.append(s.name)
    return {"type": "search", "names": names}


def handle_symbols(_msg):
    """Read-only list of the symbols available in this connected local MT5 terminal."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error)}
    try:
        rows = mt5.symbols_get()
    except Exception:
        rows = None
    if rows is None:
        return {**err("MT5 symbol catalogue is unavailable.")}
    rows = list(rows)
    out = []
    for row in rows[:5000]:
        info = mt5.symbol_info(row.name)
        if info is None:
            continue
        path = str(getattr(info, "path", "") or "")
        description = str(getattr(info, "description", "") or "")
        out.append({
            "symbol": str(info.name),
            "name": description or str(info.name),
            "path": path,
            "category": market_category(path, description, info.name),
            "digits": int(getattr(info, "digits", 5) or 0),
            "visible": bool(getattr(info, "visible", False)),
            "trade_mode": int(getattr(info, "trade_mode", 0) or 0),
        })
    return {"type": "symbols", "symbols": out, "count": len(out), "truncated": len(rows) > 5000, "source": "local MT5 terminal"}


def handle_history(msg):
    """Read-only OHLC history from the connected local MT5 terminal."""
    identity_error = _locked_identity_error()
    if identity_error:
        return {**err(identity_error), "code": "CANDLE_IDENTITY_UNVERIFIED"}
    requested_symbol = str(msg.get("symbol") or "").strip()
    sym = resolve_symbol(requested_symbol)
    if not sym:
        return {**err(_symbol_match_error(requested_symbol)), "code": "CANDLE_SYMBOL_UNRESOLVED"}
    frame = str(msg.get("timeframe") or "").upper()
    frames = {
        "M1": getattr(mt5, "TIMEFRAME_M1", None),
        "M5": getattr(mt5, "TIMEFRAME_M5", None),
        "M15": getattr(mt5, "TIMEFRAME_M15", None),
        "M30": getattr(mt5, "TIMEFRAME_M30", None),
        "H1": getattr(mt5, "TIMEFRAME_H1", None),
        "H2": getattr(mt5, "TIMEFRAME_H2", None),
        "H4": getattr(mt5, "TIMEFRAME_H4", None),
        "D1": getattr(mt5, "TIMEFRAME_D1", None),
        "W1": getattr(mt5, "TIMEFRAME_W1", None),
    }
    if frame not in frames or frames[frame] is None:
        return {**err("Timeframe must be M1, M5, M15, M30, H1, H2, H4, D1, or W1."), "code": "CANDLE_TIMEFRAME_UNSUPPORTED"}
    try:
        count = max(50, min(300, int(msg.get("count") or 120)))
    except (TypeError, ValueError, OverflowError):
        count = 120
    try:
        rates = mt5.copy_rates_from_pos(sym, frames[frame], 0, count)
    except Exception:
        rates = None
    if rates is None:
        return {**err("MT5 historical candle request is unavailable."), "code": "CANDLE_HISTORY_UNAVAILABLE"}
    if len(rates) < 50:
        return {**err("MT5 did not return enough candle history for " + sym + "."), "code": "CANDLE_HISTORY_INSUFFICIENT"}
    # Validate every source row. Never drop corrupt evidence or sort away a feed error.
    candles = []
    previous = -1
    for r in rates:
        try:
            raw_time = r["time"]
            fields = [r[k] for k in ("open", "high", "low", "close", "tick_volume")]
            if isinstance(raw_time, bool) or any(isinstance(v, bool) for v in fields):
                raise ValueError("boolean evidence")
            epoch = float(raw_time)
            o, h, l, c, volume = [float(v) for v in fields]
            if (not all(math.isfinite(v) for v in (epoch, o, h, l, c, volume))
                    or epoch <= 0 or epoch != int(epoch) or epoch <= previous
                    or min(o, h, l, c) <= 0 or h < max(o, l, c) or l > min(o, h, c)
                    or volume < 0 or volume != int(volume)):
                raise ValueError("invalid OHLC history")
            candle = {"time": int(epoch), "open": o, "high": h, "low": l, "close": c,
                      "volume": int(volume)}
        except (TypeError, ValueError, OverflowError, KeyError, IndexError):
            return {**err("MT5 returned invalid, duplicate or unordered candle evidence."), "code": "CANDLE_HISTORY_INVALID"}
        previous = candle["time"]
        candles.append(candle)

    return {"type": "history", "symbol": sym, "timeframe": frame, "candles": candles,
            "source": "local MT5 terminal", "ts": int(time.time())}


def _sniper_news(symbol, binding):
    nonce = secrets.token_urlsafe(24)
    status, _ct, data = _proxy_api("POST", "/api/sniper/news", json.dumps({"symbol": symbol, "binding": binding, "nonce": nonce}).encode(), "application/json")
    try:
        reply = json.loads(data)
    except (ValueError, TypeError):
        raise NewsBlocked("NEWS_SERVICE_UNAVAILABLE")
    return verify_attestation(reply, key=os.environ.get("AURUM_NEWS_SIGNING_KEY", ""), symbol=symbol, binding=binding, nonce=nonce, now=time.time())



def _supervisor_context():
    """No cached identity/default REAL and no release/STOP mutation during diagnostics."""
    identity_ok = _locked_identity_error() is None
    account, terminal = mt5.account_info(), mt5.terminal_info()
    positions, pending = mt5.positions_get(), mt5.orders_get()
    # Verify the very account object used for the report, not only an earlier read.
    identity_ok = identity_ok and account is not None and getattr(account, 'login', None) == _LOCKED_LOGIN and str(getattr(account, 'server', '')).casefold() == str(_LOCKED_SERVER).casefold() and 'exness' in str(getattr(account, 'company', '')).casefold()
    flag = lambda obj, name: getattr(obj, name, None) if isinstance(getattr(obj, name, None), bool) else None
    complete = positions is not None and pending is not None
    return {'identity_verified': identity_ok, 'connected': flag(terminal, 'connected'),
            'environment': _account_environment(getattr(account, 'trade_mode', None)),
            'binding': _journal_account_key() if identity_ok else None,
            'terminal_trade_allowed': flag(terminal, 'trade_allowed'), 'terminal_tradeapi_disabled': flag(terminal, 'tradeapi_disabled'),
            'account_trade_allowed': flag(account, 'trade_allowed'), 'account_trade_expert': flag(account, 'trade_expert'),
            'currency': getattr(account, 'currency', None), 'snapshot_complete': complete,
            'flat': complete and len(positions) == 0 and len(pending) == 0,
            'outcome_known': not _MT5_ORDER_UNCERTAIN and not _DEMO_SNIPER.journal_error and not any(row.get('status') in ('SENDING', 'OUTCOME_UNKNOWN') for row in _DEMO_SNIPER.records.values()) and not _ORDER_MANAGEMENT.unresolved(),
            'costs_verified': number(QUALITY_FEE_PER_LOT) and QUALITY_FEE_PER_LOT >= 0,
            'release_enabled': RELEASE_POLICY.get('executionAvailable') is True,
            'manual_entries_enabled': MT5_MANUAL_ORDER_EXECUTION_ENABLED, 'manual_closes_enabled': MT5_MANUAL_CLOSE_ENABLED,
            'local_manual_execution': local_manual_capability(),
            # Not implemented end-to-end: pending modifications/SLTP/partial-close + live loop adapter.
            # Neither an operator click nor a successful order_check can enable missing capabilities.
            'capabilities_verified': False, 'stopped': _emergency_stopped(), 'stop_generation': _STOP_GENERATION}


def _supervisor_validate(msg):
    """Bounded DEMO order_check only. Absolutely no order_send/fill or fake symbols."""
    if MT5_AUTH_TEST_MODE:
        raise ReviewRejected('AUTH_TEST_ORDER_CHECK_DISABLED')
    symbol, side = msg.get('symbol'), msg.get('side')
    lots, sl, tp = msg.get('lots'), msg.get('sl'), msg.get('tp')
    if not isinstance(symbol, str) or not 1 <= len(symbol) <= 30 or side not in ('BUY', 'SELL') or any(not number(v, True) for v in (lots, sl, tp)):
        raise ReviewRejected('VALIDATION_PLAN_REQUIRED')
    # Exact terminal symbol required: diagnostics never guess suffixes or select a market.
    info, tick, account = mt5.symbol_info(symbol), mt5.symbol_info_tick(symbol), mt5.account_info()
    if info is None or tick is None or account is None:
        raise ReviewRejected('SYMBOL_OR_QUOTE_UNAVAILABLE')
    if getattr(info, 'name', None) != symbol:
        raise ReviewRejected('BROKER_SYMBOL_MISMATCH')
    if getattr(info, 'visible', None) is not True:
        raise ReviewRejected('SYMBOL_NOT_SELECTED_IN_MT5')
    bid, ask, stamp = getattr(tick, 'bid', None), getattr(tick, 'ask', None), getattr(tick, 'time', None)
    if any(not number(v, True) for v in (bid, ask, stamp)) or ask < bid or not 0 <= time.time()-stamp <= 30:
        raise ReviewRejected('BROKER_QUOTE_STALE_OR_INVALID')
    vmin, vmax, step = (getattr(info, k, None) for k in ('volume_min', 'volume_max', 'volume_step'))
    if any(not number(v, True) for v in (vmin, vmax, step)) or not vmin <= lots <= min(vmax, 1.0) or abs(lots/step-round(lots/step)) > 1e-7:
        raise ReviewRejected('VOLUME_LIMIT_OR_STEP')
    price = ask if side == 'BUY' else bid
    if not (sl < price < tp if side == 'BUY' else tp < price < sl):
        raise ReviewRejected('SIDE_PROTECTION_INVALID')
    # Reuse independent cost/RR/stop-risk policy; this is not authenticated news clearance.
    quality, problem = _protected_entry({}, account, info, tick, side, lots, price, sl, tp)
    if problem:
        raise ReviewRejected(_DEMO_SNIPER.reason_code(problem))
    equity, free = getattr(account, 'equity', None), getattr(account, 'margin_free', None)
    daily = _mt5_daily_net()
    if not number(equity, True) or not number(free, True) or not number(daily) or daily <= -equity * MAX_DAILY_LOSS_PCT / 100:
        raise ReviewRejected('DAILY_LOSS_OR_ACCOUNT_RISK_UNVERIFIED')
    kind = getattr(mt5, 'ORDER_TYPE_BUY' if side == 'BUY' else 'ORDER_TYPE_SELL', None)
    margin = mt5.order_calc_margin(kind, symbol, lots, price)
    if not number(margin) or margin < 0 or margin > free * .8:
        raise ReviewRejected('MARGIN_LIMIT')
    request = {'action': mt5.TRADE_ACTION_DEAL, 'symbol': symbol, 'type': kind, 'volume': lots, 'price': price,
               'sl': sl, 'tp': tp, 'deviation': 10, 'magic': MAGIC, 'comment': 'supervisor-check-only',
               'type_time': mt5.ORDER_TIME_GTC, 'type_filling': mt5.ORDER_FILLING_IOC}
    result = mt5.order_check(request)
    retcode = getattr(result, 'retcode', None)
    # MqlTradeCheckResult success is 0; TRADE_RETCODE_DONE(10009) belongs to a send/fill.
    if type(retcode) is not int or retcode != 0:
        return {'ok': False, 'code': 'ORDER_CHECK_REJECTED', 'retcode': retcode if type(retcode) is int else None}
    result_margin = getattr(result, 'margin', None)
    if not number(result_margin) or result_margin < 0 or result_margin > free * .8:
        raise ReviewRejected('ORDER_CHECK_MARGIN_UNVERIFIED')
    return {'ok': True, 'symbol': symbol, 'side': side, 'volume': lots, 'price': price,
            'sl': sl, 'tp': tp, 'retcode': 0, 'order_sent': False}


_SUPERVISOR_AUDIT = os.path.join(os.path.dirname(__file__), 'supervisor_audit.jsonl')
def _supervisor_audit(record):
    append_audit(_SUPERVISOR_AUDIT, record)

_SUPERVISOR = SupervisorGate(context=_supervisor_context, validate=_supervisor_validate, audit=_supervisor_audit)


def handle_supervisor(msg):
    global _EMERGENCY_STOP
    stage = msg.get('type', '').removeprefix('supervisor_')
    try:
        session = msg.get('_session')
        if session not in _DEMO_SNIPER.sessions:
            raise ReviewRejected('PERSISTENT_AUTHENTICATED_SOCKET_REQUIRED')
        if stage == 'status':
            return {'type': 'supervisor_result', 'ok': True, 'data': {**_SUPERVISOR.report(), 'bridge_latched': bool(_EMERGENCY_STOP or read_stop(_STOP_FILE)), 'node_stop_active': read_stop(_NODE_STOP_FILE)}}
        if stage == 'review':
            return {'type': 'supervisor_result', 'ok': True, 'data': _SUPERVISOR.review(msg, session)}
        if stage == 'signoff':
            return {'type': 'supervisor_result', 'ok': True, 'data': _SUPERVISOR.signoff(msg, session)}
        if stage not in ('stop_review', 'stop_release'):
            raise ReviewRejected('UNKNOWN_SUPERVISOR_STAGE')
        c = _supervisor_context()
        if c['environment'] not in ('demo', 'real') or c['identity_verified'] is not True or c['connected'] is not True or c['snapshot_complete'] is not True or c['flat'] is not True or c['outcome_known'] is not True:
            raise ReviewRejected('STOP_RECOVERY_REQUIRES_VERIFIED_FLAT_ACCOUNT')
        with _STOP_STATE_LOCK:
            if stage == 'stop_review':
                _STOP_RECOVERY.clear()  # Only the latest deliberate operator review is valid.
                token = secrets.token_urlsafe(32)
                _STOP_RECOVERY[token] = {'session': session, 'context': c, 'at': time.time()}
                return {'type': 'supervisor_result', 'ok': True, 'data': {'review_id': token, 'expires_at': time.time()+30, 'stop_latched': _emergency_stopped()}}
            proof = _STOP_RECOVERY.pop(str(msg.get('review_id', '')), None)
            if msg.get('confirmed') is not True or not proof or proof['session'] != session or not 0 <= time.time()-proof['at'] <= 30:
                raise ReviewRejected('FRESH_STOP_RELEASE_CONFIRMATION_REQUIRED')
            # A second STOP/account switch during confirmation invalidates the old proof.
            if c != proof['context'] or c['stop_generation'] != _STOP_GENERATION or _supervisor_context() != c:
                raise ReviewRejected('STOP_RECOVERY_CONTEXT_CHANGED')
            if not _ORDER_LOCK.acquire(blocking=False):
                raise ReviewRejected('ORDER_OPERATION_IN_PROGRESS')
            try:
                if os.environ.get('AURUM_KILL_SWITCH') == '1':
                    raise ReviewRejected('ENVIRONMENT_STOP_ACTIVE')
                # The independently persisted Node STOP remains effective. Release only
                # this bridge latch here; the supervisor UI then explicitly releases Node.
                # Rejecting this order would deadlock when the global button persisted both.
                if _supervisor_context() != c:
                    raise ReviewRejected('STOP_RECOVERY_CONTEXT_CHANGED')
                _DEMO_SNIPER.revoke()
                _SUPERVISOR.revoke()
                _supervisor_audit({'event': 'OPERATOR_STOP_RELEASE_REQUEST', 'at': time.time(), 'generation': _STOP_GENERATION})
                if not release_stop(_STOP_FILE):
                    raise ReviewRejected('STOP_RELEASE_PERSISTENCE_FAILED')
                _EMERGENCY_STOP = False
            finally:
                _ORDER_LOCK.release()
        node_stopped = read_stop(_NODE_STOP_FILE)
        return {'type': 'supervisor_result', 'ok': True, 'data': {'stop_latched': _emergency_stopped(), 'bridge_released': True, 'node_stop_active': node_stopped, 'execution_authorized': False, 'code': 'STOP_RELEASED_NOT_ARMED' if not node_stopped else 'BRIDGE_STOP_RELEASED_NODE_STOP_ACTIVE'}}
    except ReviewRejected as error:
        return {'type': 'supervisor_result', 'ok': False, 'code': str(error)}
    except Exception:
        return {'type': 'supervisor_result', 'ok': False, 'code': 'SUPERVISOR_EVIDENCE_OR_AUDIT_UNAVAILABLE'}


# No native adapter or activation-factor verifier is installed for this new
# workflow. This is deliberately code-owned, not an env/request configuration.
_MANUAL_EXECUTION = None


def _revoke_manual(session=None):
    if _MANUAL_EXECUTION is not None:
        _MANUAL_EXECUTION.revoke(session)


def handle_manual(msg):
    stage = str(msg.get('type') or '').removeprefix('manual_')
    if stage == 'status':
        return {'type':'manual_result', 'contract':MANUAL_CONTRACT,
                'state':'DISABLED', 'execution_enabled':False,
                'implemented_contract_actions':['MARKET_ENTRY'], 'operational_actions':[],
                'code':'MANUAL_ACTIVATION_PREREQUISITES_UNVERIFIED',
                'detail':'Manual confirmation and durable-intent infrastructure only. No production native adapter or verified step-up provider is installed. No trading is authorized.'}
    if stage == 'revoke':
        if _MANUAL_EXECUTION is not None:
            _MANUAL_EXECUTION.revoke(msg.get('_session'))
        return {'type':'manual_result', 'state':'DISABLED', 'execution_enabled':False}
    # Independent barriers; even a future release-policy edit cannot configure
    # an adapter, factor provider, or risk policy through a browser payload.
    if (ACCOUNT_MODE_ONLY or RELEASE_POLICY.get('executionAvailable') is not True
            or RELEASE_POLICY.get('realExecution') is not True or REAL_EXECUTION_DISABLED
            or MT5_MANUAL_ORDER_EXECUTION_ENABLED is not True or MT5_AUTH_TEST_MODE):
        return {'type':'error', 'code':'FINANCIAL_TRANSACTIONS_DISABLED',
                'message':'Manual REAL execution is disabled; no order sent.'}
    if _MANUAL_EXECUTION is None:
        return {'type':'error', 'code':'MANUAL_ACTIVATION_PREREQUISITES_UNVERIFIED',
                'message':'A reviewed native adapter, risk policy and activation factor are not installed.'}
    try:
        session = msg.get('_session')
        if stage == 'grant':
            result = _MANUAL_EXECUTION.grant(session, consent=msg.get('consent'), proof=msg.get('proof'))
        elif stage == 'preview':
            result = _MANUAL_EXECUTION.preview(session, msg.get('grant'), msg.get('request'))
        elif stage == 'submit':
            result = _MANUAL_EXECUTION.submit(session, msg.get('grant'), msg.get('preview_id'), confirmed=msg.get('confirmed'))
        else:
            raise ManualRejected('MANUAL_STAGE_UNSUPPORTED')
        return {'type':'manual_result', 'data':result}
    except ManualRejected as error:
        return {'type':'error', 'code':error.code, 'message':'Manual action was not confirmed as executed. Review its safe status; never blindly retry.'}
    except Exception:
        return {'type':'error', 'code':'MANUAL_EVIDENCE_UNAVAILABLE', 'message':'Manual evidence unavailable; details suppressed. No retry authorized.'}


def handle_risk_limits(msg):
    """Owner-set risk per trade / daily loss stop (bridge/ownerlimits.py). Reading needs the bridge token;
    a change needs the PC-local app, and raising needs the exact typed phrase. Every change is journalled."""
    msg = msg if isinstance(msg, dict) else {}
    change = msg.get("set")
    if change is None:
        return _risk_limits_reply(True, "STATUS", "")
    if not isinstance(change, dict):
        return _risk_limits_reply(False, "RISK_LIMIT_INVALID", "Malformed change.")
    ok, code, message = _OWNER_LIMITS.set(change.get("field"), change.get("value"), change.get("confirm_phrase"),
                                          local_app=msg.get("_local_app") is _LOCAL_APP_PEER)
    if ok and code in ("RAISE", "LOWER"):
        log.info("owner risk limits changed (%s): %s", code, _OWNER_LIMITS.current())
    return _risk_limits_reply(ok, code, message)


def _fee_evidence():
    """Read-only: commission + fee MT5 actually charged per lot on this account's closed positions (90 days)."""
    try:
        import datetime as _dt
        to = _dt.datetime.now() + _dt.timedelta(days=1)
        deals = mt5.history_deals_get(to - _dt.timedelta(days=91), to)
        return observed_round_trip_per_lot(deals if deals is not None else ())
    except Exception:
        return {"positions": 0, "median": None, "max": None, "unavailable": True}


def handle_fee_config(msg):
    """Owner-set round-trip cost per lot for the bound account (bridge/ownerfees.py). Read with {};
    save with {set:{value, confirm_phrase}} from the PC-local app only, phrase 'SET FEE <value>'."""
    msg = msg if isinstance(msg, dict) else {}
    key = owner_fee_key(_LOCKED_LOGIN, _LOCKED_SERVER)
    ok, code, message = True, "STATUS", ""
    change = msg.get("set")
    if change is not None:
        if _QUALITY_FEE_TEXT:
            ok, code, message = False, "FEE_SET_BY_ENVIRONMENT", ("This bridge was started with AURUM_MT5_ROUND_TRIP_FEE_PER_LOT (START_PROTECTED_LOCAL.bat); "
                                                                  "that value is used. Start with START_ALL_LOCAL.bat to manage the cost here.")
        elif not isinstance(change, dict):
            ok, code, message = False, "FEE_INVALID", "Malformed change."
        else:
            ok, code, message = _OWNER_FEES.set(key, change.get("value"), change.get("confirm_phrase"), local_app=msg.get("_local_app") is _LOCAL_APP_PEER)
            if ok:
                log.info("owner round-trip cost changed for the bound account")
    fee = _sync_fee()
    snap = _OWNER_FEES.snapshot(key)
    return {"type": "fee_config", "ok": ok, "code": code, "message": message,
            "fee_per_lot": fee if (fee is not None and math.isfinite(fee) and fee >= 0) else None,
            "configured": fee is not None and math.isfinite(fee) and fee >= 0,
            "source": _fee_source(), "currency": getattr(mt5.account_info(), "currency", None) if mt5 else None,
            "phrase_format": "SET FEE <value>", "observed": _fee_evidence(), **snap}


def _risk_limits_reply(ok, code, message):
    snap = _OWNER_LIMITS.snapshot()
    snap["not_set_means"]["manual"] = {"risk_pct": LOCAL_MANUAL_POLICY["maxRiskPct"], "daily_loss_pct": LOCAL_MANUAL_POLICY["maxDailyLossPct"]}
    snap["effective"] = {"manual": {"risk_pct": _manual_risk_pct(), "daily_loss_pct": _manual_daily_loss_pct()},
                         "automation": {k: _AUTOTRADER.owner_limits()[k] for k in ("risk_pct", "daily_loss_pct")}}
    snap["max_lots_per_order"] = MT5_MAX_LOTS_PER_ORDER
    snap["local_manual_execution"] = local_manual_capability()
    return {"type": "risk_limits", "ok": ok, "code": code, "message": message, **snap}


_DEMO_SNIPER = DemoSniper(globals(), _sniper_news, watcher=True)
# Starts OFF on every bridge start; switched ON only from the PC-local app.
_AUTOTRADER = AutoTrader(globals(), policy=AUTOTRADE_POLICY)
_ORDER_MANAGEMENT = DemoOrderManagement(globals(), os.path.join(os.path.dirname(__file__), 'order_management_journal.jsonl'))

HANDLERS = {**{("manual_"+stage): handle_manual for stage in ("status", "grant", "preview", "submit", "revoke")}, **{("management_"+stage): _ORDER_MANAGEMENT.run for stage in ("preview", "submit", "history")}, **{("supervisor_"+stage): handle_supervisor for stage in ("status", "review", "signoff", "stop_review", "stop_release")}, **{("sniper_"+stage): _DEMO_SNIPER.run for stage in ("arm", "disarm", "scan", "preview", "execute", "monitor", "target", "target_clear", "history", "analysis")},
    "emergency_stop": handle_emergency_stop,
    "risk_limits": handle_risk_limits,
    "fee_config": handle_fee_config,
    **{("autotrade_"+stage): _AUTOTRADER.run for stage in ("status", "log", "enable", "disable", "settings")},
    "login": handle_login,
    "diagnostics": handle_diagnostics,
    "preview_order": handle_order_preview,
    "order": handle_order,
    "close": handle_close,
    "positions": handle_positions,
    "pending_orders": handle_pending_orders,
    "preview_pending": handle_pending_preview,
    "place_pending": handle_place_pending,
    "cancel_pending": handle_cancel_pending,
    "deals_history": handle_deals_history,
    "orders_history": handle_orders_history,
    "account": handle_account,
    "quote": handle_quote,
    "search": handle_search,
    "symbols": handle_symbols,
    "history": handle_history,
}


_MUTATING_COMMANDS = frozenset(("management_preview", "management_submit", "order", "close", "preview_pending", "place_pending", "cancel_pending", "preview_order",
                               "sniper_arm", "sniper_execute", "sniper_preview", "sniper_target", "sniper_monitor"))
def _local_manual_guarded(command, fn, msg):
    """Owner-authorized local manual path (PC-local app, explicit per-action confirmation).

    v1: market open (preview + confirm) and full close. v2 adds pending orders (preview +
    confirm), SL/TP modification, partial close and pending cancellation through the guarded
    management preview/submit. Automation, one-click and overrides stay refused."""
    def refuse(code, message):
        return {"type": "error", "code": code, "message": message}
    action = _local_manual_action(command, msg)
    if not isinstance(msg, dict) or action is None or action not in LOCAL_MANUAL_POLICY["actions"]:
        return refuse("LOCAL_MANUAL_ACTION_DISABLED", "This action is not enabled for local manual execution; no broker request was sent.")
    if msg.get("_local_app") is not _LOCAL_APP_PEER:
        return refuse("LOCAL_APP_REQUIRED", "Orders and closes are accepted only from the PC-local app at http://127.0.0.1:8788/app on this computer. Hosted and remote surfaces are read-only; no broker request was sent.")
    if str(msg.get("intent_id") or "").startswith(("snp_", "snc_")) or msg.get("net_target_usd") is not None:
        return refuse("AUTOMATIC_EXECUTION_DISABLED", "Automatic entries and closures are not authorized; no broker request was sent.")
    if msg.get("demo_daily_loss_override", False) is not False or msg.get("direct", False) is not False:
        return refuse("MANUAL_PREVIEW_REQUIRED", "One-click and daily-loss overrides are unavailable. No order sent.")
    if command in ("order", "place_pending") and (msg.get("confirmed") is not True
            or not isinstance(msg.get("preview_id"), str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", msg.get("preview_id", ""))):
        return refuse("MANUAL_PREVIEW_REQUIRED", "A fresh account-bound preview and explicit per-order confirmation are mandatory. No order sent.")
    if command == "close" and msg.get("confirmed") is not True:
        return refuse("MANUAL_CONFIRMATION_REQUIRED", "Explicit per-close confirmation is required; no close order was sent.")
    if command == "management_submit" and (msg.get("confirmed") is not True
            or not isinstance(msg.get("intent_id"), str) or not 16 <= len(msg.get("intent_id", "")) <= 128):
        return refuse("MANUAL_CONFIRMATION_REQUIRED", "A fresh management preview and explicit confirmation are required; no broker request was sent.")
    if command in ("preview_pending", "place_pending"):
        order_type = str(msg.get("order_type") or "").strip().upper()
        if order_type not in LOCAL_MANUAL_POLICY.get("orderTypes", ()) or order_type == "MARKET":
            return refuse("LOCAL_MANUAL_ACTION_DISABLED", "This pending order type is not enabled for local manual execution; no order was sent.")
    environment = str(msg.get("environment") or "").strip().lower()
    if environment not in LOCAL_MANUAL_POLICY["environments"]:
        return refuse("ACCOUNT_MODE_REQUIRED", "Select the verified REAL or DEMO account explicitly; no broker request was sent.")
    # The client-selected mode must equal the mode MT5 itself reports; never relabelled.
    account, problem = _mt5_manual_account_gate(environment, local_manual=True)
    if problem or account is None:
        return refuse("ACCOUNT_MODE_MISMATCH", problem or "A fresh authenticated account is required; no broker request was sent.")
    return fn({**msg, "_local_manual": _LOCAL_MANUAL_GRANT})


def _release_guard(command, fn):
    def guarded(msg):
        if (command in _LOCAL_MANUAL_COMMANDS and LOCAL_MANUAL_POLICY["enabled"] is True
                and not (command in _LOCAL_MANUAL_V2_COMMANDS
                         and (not isinstance(msg, dict) or msg.get("_local_app") is not _LOCAL_APP_PEER))):
            return _local_manual_guarded(command, fn, msg)
        if RELEASE_POLICY.get("executionAvailable") is not True:
            if command.startswith("sniper_"):
                return {"type":"sniper_result", "ok":False, "stage":command.removeprefix("sniper_"),
                        "status":"UNAVAILABLE", "code":RELEASE_POLICY["code"],
                        "request_id":secrets.token_hex(16), "detail":RELEASE_POLICY["reason"]}
            return {"type":"error", "code":RELEASE_POLICY["code"], "message":RELEASE_POLICY["reason"]}
        # Independent DEMO boundary, even if a future code-owned release is opened.
        # Client environment/REAL flags never choose the authenticated account mode.
        account, problem = _mt5_manual_account_gate("demo")
        if problem or account is None:
            return {"type": "error", "code": "DEMO_ACCOUNT_REQUIRED",
                    "message": "A fresh authenticated DEMO account is required; no broker mutation was sent."}
        if command == "order" and (not isinstance(msg, dict)
                or msg.get("confirmed") is not True
                or not isinstance(msg.get("preview_id"), str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{16,80}", msg.get("preview_id", ""))
                or msg.get("direct", False) is not False
                or msg.get("demo_daily_loss_override", False) is not False):
            return {"type": "error", "code": "MANUAL_PREVIEW_REQUIRED",
                    "message": "A fresh account-bound preview and explicit per-order confirmation are mandatory. One-click and daily-loss overrides are unavailable. No order sent."}
        return fn(msg)
    return guarded

# All three external transports use this same registry. Lower-level engines
# remain testable with fakes; no caller-supplied flag enables the release.
for _command in _MUTATING_COMMANDS:
    HANDLERS[_command] = _release_guard(_command, HANDLERS[_command])

# Every externally reachable account read is scoped to explicit socket/HTTP
# consent. Transport authed booleans alone are not a valid session.
_ACCOUNT_SESSIONS = AccountSessions()
# New coordinator has its own closed release/adapter/factor gates. Never
# relax or repurpose the legacy DEMO-only wrapper for the new protocol.
_MANUAL_COMMANDS = frozenset(("manual_grant", "manual_preview", "manual_submit"))
_FINANCIAL_COMMANDS = _MUTATING_COMMANDS | _MANUAL_COMMANDS  # DEMO auto-entry is not shipped in this release

# Owner report 20 Dec 2026 ("Broker: Disconnected"): when the MT5 terminal briefly loses its Exness server
# (network blip, broker maintenance, terminal reconnect) a PC-local session is kept instead of revoked.
# Every command is refused while the terminal is offline (no data, no orders); the first read after it is
# back must match the bound identity exactly (login, server, company, currency, mode) or the session ends.
# The session still lapses after its 15-minute idle window; hosted / remote sessions are revoked as before.
_TERMINAL_BLIP_PREFIXES = ("MT5_TERMINAL_DISCONNECTED", "MT5_ACCOUNT_UNAVAILABLE", "MT5 authentication is in progress")


def _terminal_blip(identity_error):
    return isinstance(identity_error, str) and identity_error.startswith(_TERMINAL_BLIP_PREFIXES)


def _terminal_reconnecting_reply():
    return {"type": "error", "code": "MT5_TERMINAL_RECONNECTING",
            "message": "The MT5 terminal is reconnecting to Exness. Nothing is read or sent until it is back and "
                       "the same account is confirmed; your session is kept (no password needed)."}


def _account_session_guard(command, fn):
    def guarded(msg):
        session = msg.get('_session')
        if (command in _FINANCIAL_COMMANDS and ACCOUNT_MODE_ONLY
                and not (command in _LOCAL_MANUAL_COMMANDS and LOCAL_MANUAL_POLICY["enabled"] is True
                         and (command not in _LOCAL_MANUAL_V2_COMMANDS or msg.get("_local_app") is _LOCAL_APP_PEER))):
            return {"type":"error", "code":"FINANCIAL_TRANSACTIONS_DISABLED",
                    "message":"Exness account verification only. All financial transactions are disabled."}
        if command == 'login':
            _ACCOUNT_SESSIONS.revoke(session)
            _revoke_manual(session)
            if msg.get('session_consent') != SESSION_CONSENT or not session:
                return {"type":"error", "code":"SESSION_CONSENT_REQUIRED", "message":"Explicit read-only consent is required for this connected session."}
            if msg.get('environment') not in ('real', 'demo'):
                return {"type":"error", "code":"SESSION_MODE_REQUIRED", "message":"Select REAL or DEMO explicitly before authentication."}
        try:
            if command == 'login':
                reply = fn(msg)
                if reply.get('type') != 'logged':
                    return reply
                account, terminal = mt5.account_info(), mt5.terminal_info()
                mode = _account_environment(getattr(account, 'trade_mode', None))
                fingerprint = session_identity(account, terminal, mode)
                if (mode != msg['environment'] or not _account_matches_binding(account)
                        or reply.get('environment') != mode or reply.get('currency') != fingerprint[3]):
                    raise SessionRejected('SESSION_IDENTITY_CHANGED')
                # PC-local app: connected until logout / disconnect / identity change (owner, 18 Dec).
                state = _ACCOUNT_SESSIONS.grant(session, fingerprint, msg['session_consent'],
                                                persistent=msg.get('_local_app') is _LOCAL_APP_PEER)
                _sync_fee()
            else:
                identity_error = _locked_identity_error()
                if identity_error:
                    if _terminal_blip(identity_error) and _ACCOUNT_SESSIONS.persistent_alive(session):
                        return _terminal_reconnecting_reply()
                    raise SessionRejected('SESSION_IDENTITY_OR_CONNECTION_CHANGED')
                account, terminal = mt5.account_info(), mt5.terminal_info()
                fingerprint = session_identity(account, terminal, _account_environment(getattr(account, 'trade_mode', None)))
                state = _ACCOUNT_SESSIONS.check(session, fingerprint)
                _sync_fee()
                reply = fn({**msg, '_verified_account': account})
                # Do not return a snapshot if the account changed during this read.
                after = mt5.account_info()
                _ACCOUNT_SESSIONS.check(session, session_identity(after, mt5.terminal_info(), _account_environment(getattr(after, 'trade_mode', None))))
                if reply.get('type') == 'error':
                    return reply
                if command == 'account' and (reply.get('environment') != fingerprint[4] or reply.get('currency') != fingerprint[3]):
                    raise SessionRejected('SESSION_IDENTITY_CHANGED')
            automation = command.startswith('autotrade_')
            return {**reply, 'session': state, 'broker': 'EXNESS', 'deriv_status':'DISABLED',
                    # Automation replies describe the separate owner-enabled automation module.
                    'financial_transactions': ('AUTOMATION_' + str((reply.get('automation') or {}).get('state') or 'UNKNOWN')) if automation else 'DISABLED',
                    'read_only': not automation,
                    'authentication':'verified', 'identity_verified':True, 'terminal_connected':True,
                    'account':_mask_account(account.login), 'bridge_bundle':BRIDGE_BUNDLE}
        except SessionRejected as error:
            if command != 'login' and error.code == 'SESSION_DISCONNECTED' and _ACCOUNT_SESSIONS.persistent_alive(session):
                return _terminal_reconnecting_reply()
            _ACCOUNT_SESSIONS.revoke(session)
            _revoke_manual(session)
            _DEMO_SNIPER.revoke(session)
            return {"type":"error", "code":error.code,
                    "message":"Exness read-only session is not valid. Authenticate again with fresh explicit consent; cached account data is not a connection."}
        except Exception:
            _ACCOUNT_SESSIONS.revoke(session)
            _revoke_manual(session)
            return {"type":"error", "code":"SESSION_VERIFICATION_FAILED", "message":"Account verification unavailable. Fresh authentication and consent are required."}
    return guarded

for _command in set(_NEED_AUTH) | {'login'}:
    # risk_limits: token-authenticated, no broker session needed; changes are PC-local only (ownerlimits.py).
    if _command not in ('emergency_stop', 'autotrade_disable', 'sniper_disarm', 'sniper_target_clear', 'manual_revoke', 'risk_limits'):
        HANDLERS[_command] = _account_session_guard(_command, HANDLERS[_command])


# ---------------------------------------------------------------- server
async def handler(ws, path=None):
    remote = getattr(ws, "remote_address", None)
    is_remote = bool(remote) and not _ip_is_local(remote[0])
    if is_remote:
        log.info("remote client connected (address suppressed) - bridge token required")
    log.info("client connected (address suppressed)")
    _req = getattr(ws, "request", None)
    _hdrs = getattr(_req, "headers", None) or getattr(ws, "request_headers", None)
    _origin = _hdrs.get("Origin") if _hdrs else None
    if _origin and not _origin_allowed(_origin):
        log.warning("rejecting cross-origin ws upgrade (origin suppressed)")
        try:
            await ws.close(code=1008, reason="cross-origin websocket not allowed")
        except TypeError:
            await ws.close()
        return
    sniper_session = secrets.token_hex(24)
    _DEMO_SNIPER.open_session(sniper_session)
    authed = False  # per-connection: trading commands need a login FIRST
    login_fails = 0
    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except (ValueError, TypeError):
                await ws.send(json.dumps(_wire_reply({**err("invalid JSON"), 'code': 'INVALID_CONFIGURATION'}, 'diagnostics')))
                continue
            if not isinstance(msg, dict):
                await ws.send(json.dumps(_wire_reply({**err('A bridge command must be an object.'), 'code': 'INVALID_CONFIGURATION'}, 'diagnostics')))
                continue
            msg["_session"] = sniper_session
            msg["_local_app"] = _local_app_context(remote, _origin)
            mid = _frame_id(msg.get("id"))
            kind = msg.get("type")
            if not isinstance(kind, str) or len(kind) > 64 or not re.fullmatch(r'[A-Za-z0-9_]+', kind):
                await ws.send(json.dumps(_wire_reply({**err('Invalid bridge command type.'), 'code': 'INVALID_CONFIGURATION', 'id': mid}, 'diagnostics')))
                continue
            if kind == "ping":  # health check from the web app
                await ws.send(json.dumps({"id": mid, "type": "pong", "t": _ping_timestamp(msg.get("t")), "bridge": BRIDGE_BUNDLE, "instance": _INSTANCE_ID}))
                continue
            if kind == "auth":  # 20g: the web app pre-checks the bridge token before login
                if _token_ok(msg, is_remote):
                    await ws.send(json.dumps({"id": mid, "type": "auth_ok"}))
                else:
                    await ws.send(json.dumps(_wire_reply({**err("bridge token rejected - copy the local secret from bridge_token.txt into the Bridge token field on your device"), "code": "BRIDGE_TOKEN_REJECTED", "id": mid}, kind)))
                continue
            if kind == "login":
                _DEMO_SNIPER.revoke()
                authed = False
            if kind in ("login", "diagnostics") and not _token_ok(msg, is_remote):
                reply = {**err("bridge token rejected - use the same local secret from bridge_token.txt (or the AURUM_BRIDGE_TOKEN environment setting) in the Bridge token field"), "code": "BRIDGE_TOKEN_REJECTED"}
            elif kind in _NEED_AUTH and not authed:
                reply = {"type": "error", "code": "auth_required",
                         "message": "login required on this connection first - send type=login with the account number and TRADER password before " + str(kind)}
                log.warning("unauthenticated %s rejected (drive-by protection)", kind)
            else:
                fn = HANDLERS.get(kind)
                if fn is None:
                    reply = {**err("Unknown bridge command; details suppressed."), "code": "INVALID_CONFIGURATION"}
                else:
                    if kind.startswith(("sniper_", "management_", "autotrade_")):
                        async def run_sniper_async(command=dict(msg), handler_fn=fn, command_id=mid):
                            answer=await asyncio.to_thread(handler_fn, command)
                            await ws.send(json.dumps(_wire_reply({**answer,"id":command_id}, command.get('type'))))
                        asyncio.create_task(run_sniper_async())
                        continue
                    try:
                        reply = fn(msg)
                        if kind == "login":
                            authed = reply.get("type") == "logged"
                            if not authed:
                                login_fails += 1
                                if login_fails >= 5:
                                    reply = {**err("too many failed logins on this connection - closing"), "code": "AUTHENTICATION_FAILED"}
                                    try:
                                        await ws.send(json.dumps(_wire_reply({**reply, "id": mid}, kind)))
                                    except Exception:
                                        pass
                                    await ws.close(code=1008, reason="too many failed logins")
                                    return
                        if reply.get("type") == "error":
                            log.warning("%s -> error: %s", kind, reply.get("message"))
                    except Exception as e:  # never crash the socket on one bad frame
                        log.error("bridge handler failed; connector exception details suppressed")
                        reply = {**err("Internal bridge error; inspect terminal configuration locally.")}
            reply["id"] = mid
            await ws.send(json.dumps(_wire_reply(reply, kind)))
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        _DEMO_SNIPER.close_session(sniper_session)
        _ACCOUNT_SESSIONS.revoke(sniper_session)
        _revoke_manual(sniper_session)
        log.info("client disconnected")


_CONFIGURED_MT5_PATH = os.environ.get("AURUM_MT5_PATH", "").strip()
CANDIDATE_PATHS = [_CONFIGURED_MT5_PATH] if _CONFIGURED_MT5_PATH else [None]

def _wants_account(failure):
    """An attach authorization failure permits one account-aware initialize attempt.

    It does not establish the cause of -6 or prove the password is wrong.
    """
    if not failure or failure.get("kind") != "mt5":
        return False
    return failure.get("code") == -6 or "authorization" in str(failure.get("text") or "").lower()


def _now():
    """Seconds on a clock that only runs forward: for how long an attach has taken."""
    return time.monotonic()


def attach_terminal(account=None):
    """Attach to the MetaTrader 5 terminal; False when that fails or another attach is running.

    How long MetaTrader 5 may take is in _ATTACH_STATE["wait_ms"]: 5 s for an
    attach asked for by a login, 60 s at bridge start (main() sets that).
    The reason for a failure is left in _ATTACH_FAILURE.

    `account` is (login, password, server) as entered in the app; the attach
    at bridge start has none. The attach is first made without it, as it
    always was. Only when MetaTrader 5 answers that it is not logged in (-6)
    is the attach made with the account, and MetaTrader 5 logs in to it:
    in the same call when there is time left for it, by the next login
    otherwise. When the attach before this one ended with that answer, the
    one without the account is not repeated: MetaTrader 5 gets the account
    at once. A connector that takes no waiting time gets no attach with the
    account (_CONNECTOR_TAKES_TIMEOUT).
    """
    wait_ms = _ATTACH_STATE["wait_ms"]
    recent = _ATTACH_FAILURE
    account_at_once = account is not None and _CONNECTOR_TAKES_TIMEOUT and _wants_account(recent)
    if recent is not None and time.time() - (recent.get("at") or 0.0) < _ATTACH_REPEAT_QUIET_S:
        # The app repeats a failed login at once over HTTP: same answer, no second attempt. One case is
        # no repeat: MetaTrader 5 has just said "not logged in" to an attach without an account, and this
        # login brings the account for the attach that has not been made yet.
        if not account_at_once or recent.get("with_account"):
            return False
    if not _ATTACH_LOCK.acquire(blocking=False):
        return False  # an attach is in progress; handle_login() says so
    try:
        began = _now()
        if not account_at_once:
            _ATTACH_STATE["since"], _ATTACH_STATE["limit_s"] = time.time(), wait_ms / 1000.0
            if _attach_terminal_once(wait_ms, account_follows=account is not None and _CONNECTOR_TAKES_TIMEOUT):
                return True
            if account is None or not _CONNECTOR_TAKES_TIMEOUT or not _wants_account(_ATTACH_FAILURE):
                return False
        left_ms = min(wait_ms, _ACCOUNT_ATTACH_END_MS) - (_now() - began) * 1000.0
        if left_ms < _ACCOUNT_ATTACH_MIN_MS:
            return False  # the answer "not logged in" stands; the next login starts with the account
        account_wait_ms = int(round(left_ms / 100.0)) * 100  # in tenths of a second: the message names the time
        _ATTACH_STATE["since"], _ATTACH_STATE["limit_s"] = time.time(), account_wait_ms / 1000.0
        return _attach_terminal_once(account_wait_ms, account)
    finally:
        _ATTACH_STATE["since"] = 0.0
        _ATTACH_LOCK.release()


def _initialize(path, wait_ms, account=None):
    """mt5.initialize() with a waiting time. Returns (ok, the waiting time in seconds).

    'timeout' is a documented keyword of MetaTrader5.initialize(). Should a
    connector not take it, the call is made the way it was made before, and
    then the connector's own 60 seconds apply. `account` is (login, password,
    server): MetaTrader 5 then logs in to that account as part of the attach.
    That attach is never made without a waiting time: with an account, the
    error is the caller's to report.
    """
    global _CONNECTOR_TAKES_TIMEOUT
    where = (path,) if path else ()
    named = {}
    if account is not None:
        login, password, server = account
        named = {"login": int(login), "password": str(password), "server": str(server)}
    try:
        return mt5.initialize(*where, timeout=int(wait_ms), **named), wait_ms / 1000.0
    except TypeError:
        if account is not None:
            raise
        ok = mt5.initialize(*where)  # a TypeError here as well was about something else: it goes to the caller
        _CONNECTOR_TAKES_TIMEOUT = False
        return ok, 60.0


def _without_account(text, account):
    """What MetaTrader 5 or its connector said, without the password and the account number,
    should either ever repeat them: the text goes to the app and into the bridge window."""
    said = str(text)
    if account:
        login, password = str(account[0]), str(account[1])
        if password:
            said = said.replace(password, "[password]")
        if login:
            said = said.replace(login, "[account number]")
        if len(account) > 2 and account[2] and said == account[2]:
            return safe_server(said) or "[REDACTED]"
    return safe_text(said, environment_secrets())


def _attach_terminal_once(wait_ms, account=None, account_follows=False):
    """One round of initialize(). With `account`, MetaTrader 5 is given the account to log in to.

    `account_follows`: the caller makes the attach with the account next when MetaTrader 5 answers
    "not logged in" to this one, so that answer is noted in the bridge window and not reported as a failure.
    """
    global _ATTACH_FAILURE
    last = None
    failure = None
    limit_s = wait_ms / 1000.0
    with_account = account is not None
    if not _CONFIGURED_MT5_PATH:
        log.warning("AURUM_MT5_PATH is not set; using the MetaTrader5 default terminal. Verify the connected server is Exness before login.")
    for p in CANDIDATE_PATHS:
        if p and not os.path.isfile(p):
            last = "Configured AURUM_MT5_PATH does not exist: " + _terminal_label(p)
            log.error(last)
            failure = {"kind": "missing", "path": p, "code": None, "text": "", "limit_s": limit_s}
            continue
        try:
            ok, limit_s = _initialize(p, wait_ms, account)
        except Exception as e:
            text = _without_account(e, account)
            ok, last = False, text
            failure = {"kind": "exception", "path": p, "code": None, "text": text, "limit_s": limit_s, "with_account": with_account}
            continue
        if ok:
            if p:
                log.info("attached to terminal: %s", _terminal_label(p))
            if with_account:
                log.info("attached with the account entered in the app: MetaTrader 5 has logged in to it")
            _INITIALIZATION_EVIDENCE.update(result=True, at=time.time(), code=None)
            _ATTACH_FAILURE = None
            return True
        code, text = _last_error()  # read it now: mt5.shutdown() below sets it back to (1, 'Success')
        text = _without_account(text, account)
        last = str((code, text))
        failure = {"kind": "mt5", "path": p, "code": code, "text": text, "limit_s": limit_s, "with_account": with_account}
        log.warning("initialize(%s%s) failed: %s", _terminal_label(p),
                    ", with the account entered in the app" if with_account else "", last)
        try:
            mt5.shutdown()
        except Exception:
            pass
    if failure is not None:
        failure["at"] = time.time()
    _ATTACH_FAILURE = failure
    _INITIALIZATION_EVIDENCE.update(result=False if failure and failure.get("kind") != "missing" else None,
                                    at=time.time(), code=failure.get("code") if failure else None)
    if account_follows and _wants_account(failure):
        log.info("MetaTrader 5 is not logged in: the account entered in the app is tried next")
        return False
    if last:
        log.error("MetaTrader5.initialize() failed: %s", last)
    if last and ("Authorization failed" in last or "(-6" in last):
        log.error("  The terminal was seen but NOT fully logged in / attachable. Checklist:")
        log.error("   1. In MT5: File > Login to Trade Account -- use the account number,")
        log.error("      matching DEMO/REAL Exness server, and MT5 trading password.")
        log.error("   2. Connected = GREEN bars bottom-right of MT5 + ticking prices in Market Watch.")
        log.error("   3. Just re-run this bridge -- if MT5 was mid-reconnect, the retry attaches.")
        log.error("   4. If MT5 was started with 'Run as administrator': close it and start it")
        log.error("      NORMALLY (plain double-click) -- Python cannot attach to an elevated MT5.")
        log.error("   5. Close any OTHER MetaTrader 5 windows -- only the logged-in one should run.")
    elif last:
        log.error("  -- is the MT5 terminal running? Open it, log in once, then run this again.")
    return False

try:
    from websockets.datastructures import Headers
    from websockets.http11 import Response
except Exception:
    Headers = Response = None

def _lan_ip():
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "?"


def _up_txt():
    ip = _lan_ip()
    lines = [
        "AURUM bridge is UP (bundle %s, instance %s, pid %d) -- websocket endpoint: ws://%s:8787" % (BRIDGE_BUNDLE, _INSTANCE_ID, os.getpid(), ip),
        "On THIS PC open:   http://127.0.0.1:8788/app",
        "On a PHONE/tablet (same wifi):  http://%s:8788/app" % ip,
        "   - or the https app with Bridge URL ws://%s:8787" % ip,
    ]
    if _BRIDGE_TOKEN:
        lines.append("Bridge token is configured; its value is intentionally not printed. If created by SETUP_AND_RUN.bat, read it locally from bridge_token.txt.")
    else:
        lines.append("No bridge token configured; remote devices are blocked. Run SETUP_AND_RUN.bat to create a local token.")
    lines.append("Windows firewall: if asked, ALLOW python on Private networks.")
    lines.append("If the app says 'no answer in 4s' and this window shows NO 'client connected' line,")
    lines.append("the browser never reached the bridge: use http://127.0.0.1:8788/app in Chrome/Edge")
    lines.append("(not the app.html file, not the installed https app), click any 'Allow local network'")
    lines.append("bubble, and pause VPN/proxy/antivirus web-shield while testing.")
    return "\n".join(lines)
UPSTREAM = os.environ.get("AURUM_UPSTREAM", "http://127.0.0.1:4100")
_BRIDGE_DIR = os.path.dirname(os.path.abspath(__file__))
_APP_FILE = os.path.join(_BRIDGE_DIR, "app.html")
_WATCH_FILE = os.path.join(_BRIDGE_DIR, "watch.html")
_PWA_FILES = {
    "/manifest.webmanifest": (os.path.join(_BRIDGE_DIR, "pwa", "manifest.webmanifest"), "application/manifest+json; charset=utf-8"),
    "/sw.js": (os.path.join(_BRIDGE_DIR, "pwa", "sw.js"), "application/javascript; charset=utf-8"),
    "/icons/icon-192.png": (os.path.join(_BRIDGE_DIR, "pwa", "icons", "icon-192.png"), "image/png"),
    "/icons/icon-512.png": (os.path.join(_BRIDGE_DIR, "pwa", "icons", "icon-512.png"), "image/png"),
    "/icons/icon-maskable-512.png": (os.path.join(_BRIDGE_DIR, "pwa", "icons", "icon-maskable-512.png"), "image/png"),
    "/icons/apple-touch-icon.png": (os.path.join(_BRIDGE_DIR, "pwa", "icons", "apple-touch-icon.png"), "image/png"),
    "/icons/favicon-32.png": (os.path.join(_BRIDGE_DIR, "pwa", "icons", "favicon-32.png"), "image/png"),
}

_OPENER = None
def _opener():
    """urllib opener that IGNORES system/browser proxy settings (Windows picks
    up registry proxies, which often cannot reach the app server)."""
    global _OPENER
    if _OPENER is None:
        import urllib.request as u
        _OPENER = u.build_opener(u.ProxyHandler({}))
    return _OPENER

_PROXY_FORWARD_HEADERS = (
    "X-Deriv-Pat",
    "X-Deriv-Appid",
    "X-Ai-Claude",
    "X-Ai-Openai",
    "X-Ai-Perplexity",
    "X-Aurum-Diag-Key",
    "X-Aurum-Session",
    "If-Match",
)

def _proxy_api(method, path, body, ctype, fwd_headers=None, response_headers=None):
    """Forward /api/* to the AURUM server (fixed upstream, direct, sync)."""
    import time
    import urllib.error as ue
    t = time.time()
    try:
        import urllib.request as u
        from urllib.parse import urlparse
        upstream = urlparse(UPSTREAM)
        if upstream.scheme != 'http' or not _ip_is_local(upstream.hostname) or upstream.username or upstream.password:
            raise ValueError('Local API upstream must be loopback HTTP')
        class NoRedirect(u.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None
        proxy_opener = u.build_opener(u.ProxyHandler({}), NoRedirect())
        req = u.Request(UPSTREAM.rstrip("/") + path, data=body if body else None, method=method)
        req.add_header("Content-Type", ctype or "application/json")
        req.add_header("Accept", "application/json")
        if _LOCAL_API_TOKEN:
            req.add_header("X-Aurum-Local-Api-Token", _LOCAL_API_TOKEN)
        if fwd_headers:
            for hk in _PROXY_FORWARD_HEADERS:
                hv = fwd_headers.get(hk) or fwd_headers.get(hk.lower())
                if hv:
                    req.add_header(hk, str(hv))
        try:
            # ChartGPT may wait for a bounded OpenAI/tool round; leave headroom for the upstream timeout.
            clean = str(path).split("?", 1)[0]
            timeout = 35 if clean in ("/api/chartgpt/chat", "/api/chartgpt/health") else 15
            with proxy_opener.open(req, timeout=timeout) as r:
                st, ct, data = r.status, r.headers.get("Content-Type", "application/json"), r.read()
                upstream_headers = r.headers
        except ue.HTTPError as e:
            st, ct, upstream_headers = e.code, e.headers.get("Content-Type", "application/json"), e.headers
            try:
                data = e.read()
            except Exception:
                data = b'{"error":"upstream error"}'
        if clean.startswith("/api/chartgpt/") and st in (429, 503) and isinstance(response_headers, list):
            retry = str(upstream_headers.get("Retry-After") or "").strip()
            if re.fullmatch(r"[0-9]{1,4}", retry) and int(retry) <= 3600:
                response_headers.append(("Retry-After", str(int(retry))))
        log.info("local API response status=%s elapsed=%.2fs", st, time.time() - t)
        return st, ct, data
    except Exception as e:
        log.error("local API proxy failed; exception details suppressed")
        return 502, "application/json", b'{"error":"local API unavailable"}'

def _load_app():
    try:
        with open(_APP_FILE, "rb") as f:
            return f.read()
    except Exception:
        return None

def _app_etag(app):
    """Strong ETag of the served page so a replaced app.html revalidates on
    every reload (root fix for browsers keeping the previous layout)."""
    import hashlib
    return '"' + hashlib.sha256(app).hexdigest()[:16] + '"'

def _git_commit():
    """Short commit of the checkout this package sits in, or None (ZIP package).
    Never runs a subprocess and never returns anything secret — just a sha."""
    try:
        base = _BRIDGE_DIR
        for _ in range(2):
            head = os.path.join(base, ".git", "HEAD")
            if os.path.isfile(head):
                with open(head, "r", encoding="utf-8", errors="replace") as f:
                    ref = f.read().strip()
                if not ref.startswith("ref: "):
                    return ref[:12].lower() or None
                name = ref[5:].strip()
                direct = os.path.join(base, ".git", *name.split("/"))
                if os.path.isfile(direct):
                    with open(direct, "r", encoding="utf-8", errors="replace") as f:
                        sha = f.read().strip()
                    return sha[:12].lower() or None
                packed = os.path.join(base, ".git", "packed-refs")
                if os.path.isfile(packed):
                    with open(packed, "r", encoding="utf-8", errors="replace") as f:
                        for line in f:
                            parts = line.strip().split()
                            if len(parts) == 2 and parts[1] == name:
                                return parts[0][:12].lower()
                return None
            base = os.path.dirname(base)
        return None
    except Exception:
        return None

def _page_build_id(app_bytes):
    """Extract <meta name="aurum-build" content="..."> from served HTML, or None."""
    if not app_bytes:
        return None
    try:
        import re as _re
        head_slice = app_bytes[:8192].decode("utf-8", errors="replace")
        m = _re.search(r'<meta\s+name="aurum-build"\s+content="([^"]+)"', head_slice)
        return m.group(1) if m else None
    except Exception:
        return None

def _read_build_manifest():
    try:
        with open(os.path.join(_BRIDGE_DIR, "pwa", "build.json"), "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None

def _read_restart_nonce():
    """Random marker the updater writes just before it starts this program (updates/restart-check.json)."""
    try:
        with open(os.path.join(os.path.dirname(_BRIDGE_DIR), "updates", "restart-check.json"), "r", encoding="utf-8-sig") as f:
            nonce = json.load(f).get("nonce")
        return nonce if isinstance(nonce, str) and nonce.isalnum() and len(nonce) <= 64 else None
    except Exception:
        return None

# What THIS process was started from. The files on disk can be replaced later; these values cannot change,
# so the updater can tell a restarted bridge from an old one that merely reads the new files.
_RUNNING = {
    "runningId": (_read_build_manifest() or {}).get("id"),
    "restartNonce": _read_restart_nonce(),
    "pid": os.getpid(),
    "instanceId": _INSTANCE_ID,
    "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
}
_NO_CACHE = [("Cache-Control", "no-cache, no-store, must-revalidate"), ("Pragma", "no-cache"), ("Expires", "0")]

def _build_json():
    """The release facts of the page this bridge serves: the content id + source
    git sha/timestamp from pwa/build.json (written by npm run build) plus local
    runtime metadata (installedAt mtime of app.html, git sha fallback, and a DEV
    marker while scripts/dev-local.mjs is watching). Fails with 503 if app.html
    carries a stamped meta id that disagrees with pwa/build.json."""
    base = _read_build_manifest()
    if not isinstance(base, dict) or not base.get("id"):
        return b'{"error":"build.json missing - run npm run build and re-sync the local package"}', 503
    manifest_id = str(base.get("id"))
    app_bytes = _load_app()
    page_id = _page_build_id(app_bytes)
    if page_id and page_id != manifest_id:
        mismatch = {
            "error": "mismatched_local_build",
            "consistent": False,
            "detail": "bridge/app.html (%s) does not match bridge/pwa/build.json (%s). Run UPDATE_LOCAL_APP.bat or npm run build." % (page_id, manifest_id),
            "pageId": page_id,
            "manifestId": manifest_id,
        }
        return json.dumps(mismatch).encode("utf-8"), 503
    mode = "LOCAL"
    try:
        marker = os.path.join(os.path.dirname(_BRIDGE_DIR), ".dev-watch.json")
        if os.path.isfile(marker) and (time.time() - os.path.getmtime(marker)) < 150:
            mode = "LOCAL DEV (watch)"
    except OSError:
        pass
    installed_at = None
    try:
        installed_at = time.strftime("%Y-%m-%dT%H:%M:%S%z", time.localtime(os.path.getmtime(_APP_FILE)))
    except OSError:
        pass
    out = {
        "id": manifest_id,
        "version": base.get("version"),
        "git": base.get("git") or _git_commit(),
        "builtAt": base.get("builtAt") or installed_at,
        "installedAt": installed_at,
        "mode": mode,
        "environment": "local_dev" if mode.startswith("LOCAL DEV") else "local",
        "consistent": True,
        "service": "mt5-bridge",
        **_RUNNING,
        "restartRequired": bool(_RUNNING["runningId"]) and _RUNNING["runningId"] != manifest_id,
    }
    return json.dumps(out).encode("utf-8"), 200

_UPSTREAM_BUILD_URL = "https://raw.githubusercontent.com/frednjogu4/SHELRICKTECK-ANALYSIS/main/bridge/pwa/build.json"
_UPSTREAM_MANIFEST_FETCHER = None
_UPSTREAM_CACHE = {"ts": 0.0, "data": None}

def _fetch_upstream_manifest_default(url=_UPSTREAM_BUILD_URL, timeout=3):
    import urllib.request as u
    req = u.Request(url, headers={"Accept": "application/json", "Cache-Control": "no-cache"})
    with _opener().open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))

def _built_at_newer(remote_built_at, local_built_at):
    """True / False when both build manifests carry a readable build time, else None.
    The build time is a recency hint only; the content id decides whether they differ."""
    from datetime import datetime
    def parse(v):
        if not isinstance(v, str) or not v.strip():
            return None
        try:
            d = datetime.fromisoformat(v.strip().replace("Z", "+00:00"))
            return d if d.tzinfo else None
        except ValueError:
            return None
    r, l = parse(remote_built_at), parse(local_built_at)
    if r is None or l is None:
        return None
    return r > l

def _update_check(force=False):
    """Read-only check whether GitHub main carries a newer approved release than
    this local package folder. Never downloads or executes anything."""
    base = _read_build_manifest() or {}
    local_id = base.get("id")
    local_git = base.get("git") or _git_commit()
    now_ts = time.time()
    remote = None
    if not force and _UPSTREAM_CACHE["data"] is not None and (now_ts - _UPSTREAM_CACHE["ts"]) < 300:
        remote = _UPSTREAM_CACHE["data"]
    else:
        fetcher = _UPSTREAM_MANIFEST_FETCHER or _fetch_upstream_manifest_default
        try:
            fetched = fetcher(_UPSTREAM_BUILD_URL, 3)
            if isinstance(fetched, dict) and fetched.get("id"):
                remote = fetched
                _UPSTREAM_CACHE["ts"] = now_ts
                _UPSTREAM_CACHE["data"] = remote
        except Exception:
            return json.dumps({
                "ok": False,
                "offline": True,
                "localId": local_id,
                "installedId": local_id,
                "localGit": local_git,
                "updateAvailable": False,
            }).encode("utf-8"), 200
    if not remote:
        return json.dumps({
            "ok": False,
            "offline": True,
            "localId": local_id,
            "installedId": local_id,
            "localGit": local_git,
            "updateAvailable": False,
        }).encode("utf-8"), 200
    remote_id = str(remote.get("id") or "") or None
    remote_git = remote.get("git")
    remote_built_at = remote.get("builtAt")
    local_built_at = base.get("builtAt")
    remote_newer = _built_at_newer(remote_built_at, local_built_at)
    return json.dumps({
        "ok": True,
        "localId": local_id,
        "installedId": local_id,
        "localGit": local_git,
        "remoteId": remote_id,
        "upstreamId": remote_id,
        "remoteGit": remote_git,
        "upstreamGit": remote_git,
        "remoteBuiltAt": remote_built_at,
        "upstreamBuiltAt": remote_built_at,
        "remoteVersion": remote.get("version"),
        "localBuiltAt": local_built_at,
        "installedBuiltAt": local_built_at,
        "remoteNewer": remote_newer,
        "updateAvailable": bool(local_id and remote_id and local_id != remote_id),
    }).encode("utf-8"), 200

def _http_answer(path, hdrs):
    """Non-websocket HTTP: local app, /api proxy, or the UP text."""
    origin = hdrs.get("Origin") or hdrs.get("origin")
    common = [("Vary", "Origin"), ("Access-Control-Allow-Headers", "content-type,x-aurum-local-api-token,x-aurum-account-binding,x-aurum-session"), ("Access-Control-Allow-Methods", "GET, POST, OPTIONS")]
    if origin and not _origin_allowed(origin):
        return 403, [("Content-Type", "application/json")], b'{"error":"untrusted_origin"}'
    if origin:
        common.append(("Access-Control-Allow-Origin", origin))
    clean_path = (path or "/").split("?", 1)[0]
    if clean_path in ("/operating/account", "/operating/market"):
        peer = hdrs.get("__peer") or ("",)
        peer = peer[0] if isinstance(peer, (tuple, list)) and peer else peer
        if not _strict_loopback(peer) or not _token_ok({"token": hdrs.get("x-aurum-local-api-token")}, remote=False):
            return 403, common + [("Content-Type", "application/json; charset=utf-8"), ("Cache-Control", "no-store")], b'{"error":"operating_gateway_auth_required"}'
        if (hdrs.get("method") or "GET").upper() != "GET":
            return 405, common + [("Content-Type", "application/json")], b'{"error":"method_not_allowed"}'
        supplied_key = hdrs.get("x-aurum-account-binding")
        if supplied_key and (not isinstance(supplied_key, str) or not re.fullmatch(r"[a-f0-9]{32}", supplied_key)):
            return 400, common + [("Content-Type", "application/json")], b'{"error":"MT5_ACCOUNT_KEY_INVALID"}'
        if clean_path == "/operating/account":
            data = _operating_account(hdrs.get("x-aurum-account-binding"))
        else:
            from urllib.parse import parse_qs, urlsplit
            symbol = parse_qs(urlsplit(path).query).get("symbol", [""])[0]
            expected_key = hdrs.get("x-aurum-account-binding")
            data = _operating_market(symbol, expected_key)
            if expected_key and data.get("accountKey") and not secrets.compare_digest(str(expected_key), str(data["accountKey"])):
                data = {"connected": False, "verified": False, "code": "MT5_ACCOUNT_CHANGED"}
        status = 409 if data.get("code") in ("MT5_ACCOUNT_CHANGED", "MT5_SERVER_MISMATCH", "BROKER_MISMATCH") else 503 if data.get("code") in ("EMERGENCY_STOP", "MT5_QUOTE_STALE") else 200
        return status, common + [("Content-Type", "application/json; charset=utf-8"), ("Cache-Control", "no-store")], json.dumps({"schema": "aurum-operating-broker-v1", **data}).encode()
    if clean_path.rstrip("/") == "/bridge" and (hdrs.get("method") or "GET").upper() == "POST":
        reply = _http_bridge_command(hdrs.get("__body"), hdrs.get("__peer"), hdrs.get("__sid") or "", hdrs.get("Origin"))
        return 200, common + [("Content-Type", "application/json; charset=utf-8")], json.dumps(reply).encode()
    if clean_path.startswith("/api/"):
        if not api_proxy_authorized(_LOCAL_API_TOKEN, hdrs.get("x-aurum-local-api-token"), (hdrs.get("__peer") or ("",))[0]):
            return 403, common + [("Content-Type", "application/json; charset=utf-8")], b'{"error":"local API access requires the bridge token"}'
        if clean_path == "/api/sniper/signals/events":
            return 501, common + [("Content-Type", "application/json")], b'{"error":"signal stream requires the authenticated 8788 HTTP server"}'
        method = hdrs.get("method") or "GET"
        body = hdrs.get("__body")
        extra = []
        st, ct, data = _proxy_api(method, path, body, hdrs.get("content-type"), hdrs, extra)
        return st, common + [("Content-Type", ct)] + extra, data
    if clean_path in ("/app", "/app/", "/index.html"):
        # 8787 cannot proxy POSTs (websockets drops non-GET HTTP) -> the app
        # must be used from the threaded HTTP server on 8788. Send them there.
        return 301, common + [("Content-Type", "text/plain; charset=utf-8"),
                              ("Location", "http://127.0.0.1:8788/app")], b"opening http://127.0.0.1:8788/app"
    return 200, common + [("Content-Type", "text/plain; charset=utf-8")], _up_txt().encode()

_HTTP_SESSIONS = {}  # 20j: sid -> {"authed": bool, "fails": int, "t": float}

def _http_bridge_command(body, peer, sid="", origin=None):
    """20j: run one bridge command over plain HTTP (POST /bridge) so the app
    keeps working when a VPN/proxy/antivirus intercepts the websocket upgrade.
    Same protocol, same gates (token, login-first) — just a different pipe."""
    import time as _t
    try:
        msg = json.loads(body or b"{}")
    except Exception:
        return _wire_reply({**err("invalid JSON"), "code": "INVALID_CONFIGURATION"}, 'diagnostics')
    if not isinstance(msg, dict):
        return _wire_reply({**err("A bridge command must be an object."), "code": "INVALID_CONFIGURATION"}, 'diagnostics')
    mid = _frame_id(msg.get("id"))
    kind = msg.get("type")
    if not isinstance(kind, str) or len(kind) > 64 or not re.fullmatch(r'[A-Za-z0-9_]+', kind):
        return _wire_reply({**err('Invalid bridge command type.'), 'code': 'INVALID_CONFIGURATION', 'id': mid}, 'diagnostics')
    remote = not _ip_is_local((peer or ("",))[0])
    sid = str(sid or msg.get("_sid") or "")[:64] or "anon"
    if sid not in _HTTP_SESSIONS and len(_HTTP_SESSIONS) >= 512:
        for key, value in list(_HTTP_SESSIONS.items()):
            if _t.time()-value.get("t",0)>3600:
                _HTTP_SESSIONS.pop(key,None)
        if len(_HTTP_SESSIONS)>=512:
            return {**err("Local session limit reached; close unused sessions and retry later."),"id":mid}
    msg["_session"] = "http:" + sid
    msg["_local_app"] = _local_app_context(peer, origin)
    st = _HTTP_SESSIONS.setdefault(sid, {"authed": False, "fails": 0, "t": _t.time()})
    if len(_HTTP_SESSIONS) > 512:
        for k in [k for k, v in _HTTP_SESSIONS.items() if _t.time() - v.get("t", 0) > 43200]:
            _HTTP_SESSIONS.pop(k, None)
    st["t"] = _t.time()
    if kind == "ping":
        return {"id": mid, "type": "pong", "t": _ping_timestamp(msg.get("t")), "bridge": BRIDGE_BUNDLE, "instance": _INSTANCE_ID}
    if kind == "auth":
        return ({"id": mid, "type": "auth_ok"} if _token_ok(msg, remote)
                else _wire_reply({**err("bridge token rejected - copy the local secret from bridge_token.txt into the Bridge token field on your device"), "code": "BRIDGE_TOKEN_REJECTED", "id": mid}, kind))
    if kind == "disconnect":
        if not _token_ok(msg, remote):
            return _wire_reply({"id":mid,"type":"error","code":"BRIDGE_TOKEN_REJECTED","message":"Bridge authentication required."}, kind)
        _ACCOUNT_SESSIONS.revoke(msg["_session"])
        _revoke_manual(msg["_session"])
        _HTTP_SESSIONS.pop(sid, None)
        return {"id":mid,"type":"disconnected"}
    if kind == "login":
        st["authed"] = False
        if st.get("fails", 0) >= 5:
            return {**err("Too many failed logins in this HTTP session; reconnect explicitly."), "id": mid}
    if (kind in ("login", "diagnostics") or kind in _NEED_AUTH) and not _token_ok(msg, remote):
        return _wire_reply({**err("bridge token rejected - copy the local secret from bridge_token.txt into the Bridge token field on your device"), "code": "BRIDGE_TOKEN_REJECTED", "id": mid}, kind)
    if kind in _NEED_AUTH and not st.get("authed"):
        return _wire_reply({"id": mid, "type": "error", "code": "auth_required",
                            "message": "login required first - send type=login before " + str(kind)}, kind)
    if isinstance(kind, str) and kind.startswith(("sniper_", "supervisor_", "management_")):
        return {"type":"sniper_result", "ok":False, "id":mid, "request_id":secrets.token_hex(16),
                "stage":kind.removeprefix("sniper_"), "status":"REJECTED", "code":"PERSISTENT_AUTHENTICATED_SOCKET_REQUIRED",
                "detail":"DEMO Sniper requires the persistent local WebSocket so disconnect revokes authorization. HTTP fallback is read-only for Sniper."}
    fn = HANDLERS.get(kind)
    if fn is None:
        reply = {**err("Unknown bridge command; details suppressed."), "code": "INVALID_CONFIGURATION"}
    else:
        try:
            reply = fn(msg)
            if kind == "login":
                st["authed"] = reply.get("type") == "logged"
                if not st["authed"]:
                    st["fails"] = st.get("fails", 0) + 1
        except Exception:
            reply = {**err("Internal bridge error; inspect terminal configuration locally."), "code": "UNKNOWN_BRIDGE_ERROR"}
    reply["id"] = mid
    return _wire_reply(reply, kind)

async def _bridge_http(*args):
    """Answer plain HTTP (browser tab test / PNA preflights / local app / api proxy).

    websockets >= 13: process_request(connection, request) -- request body IS read.
    websockets 10-12: process_request(path, request_headers) -- GET-only proxy
    (that API cannot access the body; the installed 17.x uses the new API).
    """
    if len(args) == 2 and hasattr(args[1], "headers"):  # new API
        conn, req = args
        up = (req.headers.get("Upgrade") or "").lower()
        if up != "websocket":
            path = getattr(req, "path", "/") or "/"
            body = None
            if (getattr(req, "method", "GET") or "GET").upper() in ("POST", "PUT", "PATCH"):
                try:
                    body = await req.body
                except Exception:
                    body = None
            st, hdrs, data = _http_answer(path, {"method": getattr(req, "method", "GET"),
                                                 "Origin": req.headers.get("Origin"),
                                                 "content-type": req.headers.get("Content-Type"),
                                                 "x-aurum-local-api-token": req.headers.get("X-Aurum-Local-Api-Token") or "",
                                                 "x-aurum-account-binding": req.headers.get("X-Aurum-Account-Binding") or "",
                                                 "x-deriv-pat": req.headers.get("X-Deriv-Pat") or "",
                                                 "x-aurum-user": req.headers.get("X-Aurum-User") or "",
                                                 "x-aurum-diag-key": req.headers.get("X-Aurum-Diag-Key") or "",
                                                 "authorization": req.headers.get("Authorization") or "",
                                                 "__body": body,
                                                 "__peer": getattr(conn, "remote_address", None),
                                                 "__sid": req.headers.get("X-Aurum-Session") or ""})
            if Response is not None:
                return Response(st, "OK" if st < 400 else "ERR", Headers(hdrs), data)
            return conn.respond(st, data.decode("utf-8", "replace"), Headers(hdrs))
        try:  # 20g handshake audit: every WS attempt shows in the window, even half-finished ones
            log.info("incoming ws upgrade (address and origin suppressed)")
        except Exception:
            pass
        return None  # websocket handshake -> proceed
    path, request_headers = args  # legacy API
    up = (request_headers.get("Upgrade") or "").lower()
    if up != "websocket":
        st, hdrs, data = _http_answer(path, {"method": "GET", "content-type": request_headers.get("Content-Type"), "__body": None})
        return st, hdrs, data
    try:
        log.info("incoming ws upgrade (legacy api; origin suppressed)")
    except Exception:
        pass
    return None

def _start_http_app(port=8788):
    """Real threaded HTTP server for the local app (GET+POST /api proxy, /app).

    Runs on its own threads, so slow upstream calls never stall the websocket
    loop, and POST works (websockets' handshake port only serves GETs).
    """
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        def _send(self, st, ctype, data, extra=None):
            try:
                self.send_response(st)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                _ao = self.headers.get("Origin") or ""
                if _ao and _origin_allowed(_ao):
                    self.send_header("Access-Control-Allow-Origin", _ao)
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "content-type,x-aurum-local-api-token,x-aurum-session")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
                for k, v in (extra or []):
                    self.send_header(k, v)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)
            except Exception:
                pass
        def _ws(self):
            """RFC6455 server on 8788: one port for app + api + trading socket."""
            import base64, hashlib, struct
            key = self.headers.get("Sec-WebSocket-Key")
            if not key:
                self._send(400, "text/plain; charset=utf-8", b"websocket handshake missing key")
                return
            _origin = self.headers.get("Origin") or ""
            if _origin and not _origin_allowed(_origin):
                self._send(403, "text/plain; charset=utf-8", b"cross-origin websocket not allowed")
                return
            accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
            self.send_response(101, "Switching Protocols")
            self.send_header("Upgrade", "websocket")
            self.send_header("Connection", "Upgrade")
            self.send_header("Sec-WebSocket-Accept", accept)
            self.end_headers()
            self._sniper_session = secrets.token_hex(24)
            _DEMO_SNIPER.open_session(self._sniper_session)
            self._ws_write_lock = threading.Lock()
            self._authed = False  # per-connection: trading commands need a login FIRST
            log.info("trading socket connected (8788, same port as the app)")
            try:
                self._ws_loop(struct)
            except (ConnectionError, OSError):
                pass
            except Exception as e:
                log.warning("ws 8788 ended; exception details suppressed")
            finally:
                _DEMO_SNIPER.close_session(self._sniper_session)
                _ACCOUNT_SESSIONS.revoke(self._sniper_session)
                _revoke_manual(self._sniper_session)
                log.info("trading socket closed")
        def _recv_exact(self, n):
            buf = b""
            while len(buf) < n:
                chunk = self.rfile.read(n - len(buf))
                if not chunk:
                    raise ConnectionError("socket closed")
                buf += chunk
            return buf
        def _ws_send(self, obj):
            with self._ws_write_lock:
                self.wfile.write(self._ws_frame(json.dumps(obj).encode("utf-8")))
                self.wfile.flush()
        def _ws_frame(self, data):
            import struct
            h = b"\x81"
            n = len(data)
            if n < 126:
                h += bytes([n])
            elif n < 65536:
                h += bytes([126]) + struct.pack(">H", n)
            else:
                h += bytes([127]) + struct.pack(">Q", n)
            return h + data
        def _ws_loop(self, struct):
            while True:
                hdr = self._recv_exact(2)
                op = hdr[0] & 0x0F
                ln = hdr[1] & 0x7F
                masked = bool(hdr[1] & 0x80)
                if ln == 126:
                    ln = struct.unpack(">H", self._recv_exact(2))[0]
                elif ln == 127:
                    ln = struct.unpack(">Q", self._recv_exact(8))[0]
                if ln > 524288:
                    raise ConnectionError("websocket frame too large")
                mask = self._recv_exact(4) if masked else b""
                payload = self._recv_exact(ln) if ln else b""
                if mask and payload:
                    payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
                if op == 0x8:  # close
                    try:
                        with self._ws_write_lock:
                            self.wfile.write(b"\x88\x00")
                            self.wfile.flush()
                    except Exception:
                        pass
                    return
                if op == 0x9:  # ping -> pong
                    with self._ws_write_lock:
                        self.wfile.write(b"\x8A" + bytes([len(payload)]) + payload)
                        self.wfile.flush()
                    continue
                if op != 0x1:
                    continue
                try:
                    msg = json.loads(payload.decode("utf-8"))
                except Exception:
                    self._ws_send(_wire_reply({"type": "error", "message": "invalid JSON", "code": "INVALID_CONFIGURATION"}, 'diagnostics'))
                    continue
                if not isinstance(msg, dict):
                    self._ws_send(_wire_reply({"type": "error", "message": "A bridge command must be an object.", "code": "INVALID_CONFIGURATION"}, 'diagnostics'))
                    continue
                mid = _frame_id(msg.get("id"))
                kind = msg.get("type")
                if not isinstance(kind, str) or len(kind) > 64 or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*', kind):
                    self._ws_send(_wire_reply({"type": "error", "message": "Invalid bridge command type.", "code": "INVALID_CONFIGURATION", "id": mid}, 'diagnostics'))
                    continue
                if kind == "ping":  # health check
                    self._ws_send({"id": mid, "type": "pong", "t": _ping_timestamp(msg.get("t")), "bridge": BRIDGE_BUNDLE, "instance": _INSTANCE_ID})
                    continue
                if kind == "auth":  # 20g: token pre-check (same contract as the 8787 socket)
                    if _token_ok(msg, not _ip_is_local((getattr(self, "client_address", ("",)) or ("",))[0])):
                        self._ws_send({"id": mid, "type": "auth_ok"})
                    else:
                        self._ws_send(_wire_reply({**err("bridge token rejected - copy the local secret from bridge_token.txt into the Bridge token field on your device"), "code": "BRIDGE_TOKEN_REJECTED", "id": mid}, kind))
                    continue
                msg["_session"] = self._sniper_session
                msg["_local_app"] = _local_app_context(getattr(self, "client_address", None), self.headers.get("Origin"))
                if kind == "login":
                    _DEMO_SNIPER.revoke()
                    self._authed = False
                if kind in ("login", "diagnostics") and not _token_ok(msg, not _ip_is_local((getattr(self, "client_address", ("",)) or ("",))[0])):
                    self._login_fails = getattr(self, "_login_fails", 0) + 1
                    if self._login_fails >= 5:
                        self._ws_send(_wire_reply({**err("too many failed logins on this connection - closing"), "code": "AUTHENTICATION_FAILED"}, kind))
                        return
                    self._ws_send(_wire_reply({**err("bridge token rejected - use the same local secret from bridge_token.txt (or the AURUM_BRIDGE_TOKEN environment setting) in the Bridge token field"), "code":"BRIDGE_TOKEN_REJECTED", "id":mid}, kind))
                    continue
                if kind in _NEED_AUTH and not getattr(self, "_authed", False):
                    self._ws_send(_wire_reply({"type": "error", "code": "auth_required",
                                   "message": "login required on this connection first - send type=login with the account number and TRADER password before " + str(kind), "id":mid}, kind))
                    log.warning("unauthenticated %s rejected on 8788 (drive-by protection)", kind)
                    continue
                fn = HANDLERS.get(kind)
                if fn and kind.startswith(("sniper_", "management_")):
                    def run_sniper(command=dict(msg), handler_fn=fn, command_id=mid):
                        answer=handler_fn(command)
                        answer["id"]=command_id
                        self._ws_send(_wire_reply(answer, command.get('type')))
                    threading.Thread(target=run_sniper, daemon=True).start()
                    continue
                if fn is None:
                    reply = {**err("Unknown bridge command; details suppressed."), "code": "INVALID_CONFIGURATION"}
                else:
                    try:
                        reply = fn(msg)
                        if kind == "login":
                            self._authed = reply.get("type") == "logged"
                            if not self._authed:
                                self._login_fails = getattr(self, "_login_fails", 0) + 1
                                if self._login_fails >= 5:
                                    self._ws_send(_wire_reply({**err("too many failed logins on this connection - closing"), "code": "AUTHENTICATION_FAILED"}, kind))
                                    return
                        if reply.get("type") == "error":
                            log.warning("%s -> error: %s", kind, reply.get("message"))
                    except Exception as e:
                        log.error("bridge handler failed; connector exception details suppressed")
                        reply = {**err("Internal bridge error; inspect terminal configuration locally.")}
                reply["id"] = mid
                self._ws_send(_wire_reply(reply, kind))
        def _do(self):
            try:
                origin = self.headers.get("Origin")
                from urllib.parse import urlparse
                try:
                    host = urlparse("http://" + str(self.headers.get("Host") or "")).hostname
                except ValueError:
                    host = ""
                path = (self.path or "/").split("?", 1)[0]
                # A link clicked in another site is a cross-site *navigation*, not
                # an API permission grant. Only public shell/build GETs from this
                # PC may use this exception. Keep all commands, config, recovery,
                # framed/subresource requests and explicit Origins behind the gate.
                local_document_navigation = (
                    self.command == "GET" and not origin
                    and _ip_is_local(host) and _ip_is_local(self.client_address[0])
                    and self.headers.get("Sec-Fetch-Mode") == "navigate"
                    and self.headers.get("Sec-Fetch-Dest") == "document"
                    and path in ("/app", "/app/", "/index.html", "/build.json")
                    and not self.headers.get("Upgrade")
                )
                if len(self.headers.get_all("Host", [])) != 1 or len(self.headers.get_all("Origin", [])) > 1 or (not _ip_is_local(host) and os.environ.get("AURUM_BRIDGE_ALLOW_LAN") != "1") or (origin and not _origin_allowed(origin)) or (self.headers.get("Sec-Fetch-Site") == "cross-site" and not local_document_navigation):
                    self._send(403, "application/json", b'{"error":"untrusted_host_or_origin"}')
                    return
                if self.command == "OPTIONS":
                    self._send(204, "text/plain", b"")
                    return
                if (self.headers.get("Upgrade") or "").lower() == "websocket" and path == _SNIPER_WS_PATH:
                    if not local_request_allowed(self.client_address[0]):
                        self._send(429, 'application/json', b'{"error":"local_rate_limited"}', [('Retry-After','60')])
                        return
                    relay_sniper_socket(self, UPSTREAM, _LOCAL_API_TOKEN)
                    return
                if (self.headers.get("Upgrade") or "").lower() == "websocket":
                    self._ws()
                    return
                path = (self.path or "/").split("?", 1)[0]
                if (path.startswith('/api/') or path in ('/bridge','/local-config','/operating/account','/operating/market')) and not local_request_allowed(self.client_address[0]):
                    self._send(429, 'application/json', b'{"error":"local_rate_limited"}', [('Retry-After','60')])
                    return
                if path in ('/operating/account', '/operating/market'):
                    headers = {"method": self.command, "Origin": origin, "__peer": self.client_address,
                               "x-aurum-local-api-token": self.headers.get("X-Aurum-Local-Api-Token") or "",
                               "x-aurum-account-binding": self.headers.get("X-Aurum-Account-Binding") or ""}
                    status, extra, data = _http_answer(self.path, headers)
                    self._send(status, "application/json; charset=utf-8", data, extra)
                    return
                if path == "/ready" and (self.command or "GET").upper() == "GET":
                    self._send(200, "text/plain; charset=utf-8", b"AURUM local app bridge ready", [("Cache-Control", "no-store")])
                    return
                if path == "/local-config" and (self.command or "GET").upper() == "GET":
                    # Auto-fill the local bridge token only in a same-origin
                    # loopback browser tab. Never disclose it to LAN clients.
                    import ipaddress
                    try:
                        peer_ip = ipaddress.ip_address(str(self.client_address[0]))
                        peer_loopback = peer_ip.is_loopback or bool(getattr(peer_ip, "ipv4_mapped", None) and peer_ip.ipv4_mapped.is_loopback)
                    except ValueError:
                        peer_loopback = False
                    host = str(self.headers.get("Host") or "").lower()
                    origin = str(self.headers.get("Origin") or "").rstrip("/").lower()
                    fetch_site = str(self.headers.get("Sec-Fetch-Site") or "").lower()
                    allowed_hosts = {"127.0.0.1:8788", "localhost:8788", "[::1]:8788"}
                    expected_origin = "http://" + host
                    allowed = peer_loopback and host in allowed_hosts and (not origin or origin == expected_origin) and fetch_site in ("", "same-origin")
                    if not allowed:
                        self._send(403, "application/json; charset=utf-8", b'{"error":"local token is available only to this PC browser tab"}', [("Cache-Control", "no-store")])
                        return
                    exness_server = ""
                    try:
                        # No MetaTrader5 call while an attach is running: the page then fills in the token only.
                        account = None if _ATTACH_LOCK.locked() else mt5.account_info()
                        if account is not None:
                            exness_server = str(getattr(account, "server", "") or "")
                    except Exception:
                        pass
                    payload = json.dumps({"bridgeToken": _BRIDGE_TOKEN, "exnessServer": exness_server}).encode("utf-8")
                    self._send(200, "application/json; charset=utf-8", payload, [("Cache-Control", "no-store"), ("Vary", "Origin")])
                    return
                if path.rstrip("/") == "/bridge" and (self.command or "GET").upper() == "POST":
                    n = int(self.headers.get("Content-Length") or 0)
                    if n < 0 or n > 524288:
                        self._send(413, "text/plain", b"request too large")
                        return
                    body = self.rfile.read(n) if n else b""
                    reply = _http_bridge_command(body, self.client_address, self.headers.get("X-Aurum-Session") or "", self.headers.get("Origin"))
                    self._send(200, "application/json; charset=utf-8", json.dumps(reply).encode())
                    return
                if path.startswith("/api/"):
                    supplied = self.headers.get("X-Aurum-Local-Api-Token") or ""
                    if not api_proxy_authorized(_LOCAL_API_TOKEN, supplied, self.client_address[0]):
                        self._send(403, "application/json; charset=utf-8", b'{"error":"local API access requires the bridge token"}')
                        return
                    if self.command == "GET" and path == "/api/sniper/signals/events":
                        relay_signal_events(self, UPSTREAM, _LOCAL_API_TOKEN)
                        return
                    n = int(self.headers.get("Content-Length") or 0)
                    if path.startswith("/api/chartgpt/") and n > 65536:
                        self._send(413, "application/json", b'{"error":"request_too_large","detail":"The ChartGPT request exceeds 64 KiB."}')
                        return
                    if n < 0 or n > 524288:
                        self._send(413, "text/plain", b"request too large")
                        return
                    body = self.rfile.read(n) if n else None
                    extra = []
                    st, ct, data = _proxy_api(self.command, self.path or path, body, self.headers.get("Content-Type"), self.headers, extra)
                    self._send(st, ct, data, extra)
                    return
                if self.command == "GET" and path in _PWA_FILES:
                    asset_path, asset_type = _PWA_FILES[path]
                    try:
                        with open(asset_path, "rb") as asset_file:
                            asset = asset_file.read()
                        cache = "no-cache, no-store, must-revalidate" if path in ("/sw.js", "/manifest.webmanifest") else "public, max-age=86400"
                        self._send(200, asset_type, asset, [("Cache-Control", cache), ("X-Content-Type-Options", "nosniff")])
                    except OSError:
                        self._send(404, "text/plain; charset=utf-8", b"PWA asset missing - re-extract the latest local app package")
                    return
                if path in ("/app", "/app/", "/index.html"):
                    app = _load_app()
                    if app:
                        page_id = _page_build_id(app)
                        manifest = _read_build_manifest()
                        if page_id and isinstance(manifest, dict) and manifest.get("id") and page_id != str(manifest.get("id")):
                            msg = ("Local dashboard files are out of sync: bridge/app.html (%s) does not match bridge/pwa/build.json (%s). "
                                   "Refusing to serve a mixed build. Run UPDATE_LOCAL_APP.bat (or npm run build) to restore consistency."
                                   % (page_id, manifest.get("id"))).encode("utf-8")
                            self._send(503, "text/plain; charset=utf-8", msg, [("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")])
                            return
                        etag = _app_etag(app)
                        inm = (self.headers.get("If-None-Match") or "").strip()
                        if inm and inm == etag:
                            # Unchanged page: revalidated copy of what the tab
                            # already has (the browser then uses its cached body).
                            self.send_response(304)
                            self.send_header("ETag", etag)
                            self.send_header("Cache-Control", "no-cache, must-revalidate")
                            self.end_headers()
                            return
                        last_mod = None
                        try:
                            import email.utils
                            last_mod = email.utils.formatdate(os.path.getmtime(_APP_FILE), usegmt=True)
                        except OSError:
                            pass
                        extra = [("Cache-Control", "no-cache, must-revalidate"), ("ETag", etag)]
                        if last_mod:
                            extra.append(("Last-Modified", last_mod))
                        self._send(200, "text/html; charset=utf-8", app, extra)
                    else:
                        self._send(404, "text/plain; charset=utf-8", b"app.html missing - re-extract the latest local app package", [("Cache-Control", "no-store")])
                    return
                if path in ("/fresh", "/fresh/") and (self.command or "GET").upper() == "GET":
                    manifest = _read_build_manifest()
                    target_id = str(manifest.get("id") or "") if isinstance(manifest, dict) else ""
                    fresh_html = (
                        "<!doctype html><meta charset='utf-8'><title>Refreshing local workspace...</title>"
                        "<body style='background:#080c14;color:#e6edf7;font:14px system-ui,sans-serif;padding:24px'>"
                        "<p id='msg'>Clearing stale browser/Service Worker cache and loading Build "
                        + (target_id or "latest")
                        + "...</p><script>(async()=>{"
                        "try{if('serviceWorker' in navigator){const regs=await navigator.serviceWorker.getRegistrations();"
                        "await Promise.all(regs.map(r=>r.unregister()));}}catch(e){}"
                        "try{if('caches' in window){const ks=await caches.keys();"
                        "await Promise.all(ks.map(k=>caches.delete(k)));}}catch(e){}"
                        "try{await fetch('/app',{cache:'reload'});}catch(e){}"
                        "location.replace('/app');"
                        "})();</script></body>"
                    ).encode("utf-8")
                    self._send(200, "text/html; charset=utf-8", fresh_html, [
                        ("Cache-Control", "no-store, no-cache, must-revalidate"),
                        ("Clear-Site-Data", '"cache"'),
                        ("X-Content-Type-Options", "nosniff"),
                    ])
                    return
                if path == "/watch.html" and self.command == "GET":
                    try:
                        with open(_WATCH_FILE, "rb") as f:
                            page = f.read()
                    except OSError:
                        self._send(404, "text/plain; charset=utf-8", b"watch.html missing - re-extract the latest local app package", [("Cache-Control", "no-store")])
                        return
                    self._send(200, "text/html; charset=utf-8", page, [("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "SAMEORIGIN")])
                    return
                if path == "/build.json":
                    payload, st = _build_json()
                    self._send(st, "application/json; charset=utf-8", payload,
                               _NO_CACHE + [("X-Content-Type-Options", "nosniff")])
                    return
                if path == "/update-check" and (self.command or "GET").upper() == "GET":
                    force_q = "force=1" in ((self.path or "").split("?", 1)[1] if "?" in (self.path or "") else "")
                    payload, st = _update_check(force=force_q)
                    self._send(st, "application/json; charset=utf-8", payload,
                               [("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff")])
                    return
                self._send(200, "text/plain; charset=utf-8", _up_txt().encode())
            except Exception as e:
                try:
                    self._send(500, "text/plain; charset=utf-8", b"local request failed; details suppressed")
                except Exception:
                    pass
        def do_GET(self): self._do()
        def do_HEAD(self):
            if (self.path or "").split("?", 1)[0].startswith("/api/chartgpt/"):
                self._do()
            else:
                self.send_error(501, "Unsupported method ('HEAD')")
        def do_POST(self): self._do()
        def do_PUT(self): self._do()
        def do_DELETE(self): self._do()
        def do_OPTIONS(self): self._do()
        def log_message(self, fmt, *args):
            log.info("local HTTP response completed")
    try:
        srv = ThreadingHTTPServer((HOST, port), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        log.info("local app server: http://127.0.0.1:%d/app (this PC)  |  http://%s:%d/app (phone, same wifi)", port, _lan_ip(), port)
        _rev, _st = _build_json()
        try:
            _rid = json.loads(_rev.decode()).get("id") if _st == 200 else None
        except Exception:
            _rid = None
        log.info("app release: %s (app.html in the local package)", _rid or "unknown")
        return srv
    except OSError as e:
        if "10048" in str(e) or getattr(e, "errno", None) == 98:
            log.error("Port %d busy -- an older bridge is still running. Close other black bridge windows and re-run.", port)
        else:
            log.error("local app server failed; process details suppressed")
        return None

async def _self_test():
    """Prove from THIS machine that the bridge answers its own websocket.
    If this passes but the browser still gets 'no answer in 4s', the blockage
    is browser-side (proxy/VPN/antivirus/mixed content), not the bridge."""
    await asyncio.sleep(0.3)
    try:
        from websockets.asyncio.client import connect as _conn
    except Exception:
        from websockets import connect as _conn
    for host in ("127.0.0.1", "localhost"):
        try:
            async with _conn("ws://%s:%d" % (host, PORT), open_timeout=4, close_timeout=1) as ws:
                await ws.send(json.dumps({"id": "self", "type": "ping"}))
                r = json.loads(await asyncio.wait_for(ws.recv(), 3))
                if r.get("type") == "pong":
                    log.info("SELF-TEST PASSED: this PC reaches the bridge on ws://%s:%d -- if the app still says 'no answer in 4s', the BROWSER is blocking it (see the lines at the bottom of this window)", host, PORT)
                    return
        except Exception as e:
            log.warning("self-test on ws://%s:%d failed: %s", host, PORT, e)
    log.error("SELF-TEST FAILED: even this PC cannot reach the bridge -- check antivirus/firewall rules for python on port %d", PORT)


async def main():
    if not _ip_is_local(HOST) and (os.environ.get("AURUM_BRIDGE_ALLOW_LAN") != "1" or not _BRIDGE_TOKEN):
        raise RuntimeError("LAN binding requires explicit AURUM_BRIDGE_ALLOW_LAN=1 and a configured bridge token")
    # Keep the local workspace available even if MT5 is closed or the IPC
    # attachment fails. MT5 read-only requests return an explicit terminal error;
    # the static app and other analysis do not depend on a broker login.
    if not _ensure_bridge_token():
        log.warning("No bridge token: bridge_token.txt could not be read or created; execution stays refused until it exists.")
    _start_http_app()
    _ATTACH_STATE["wait_ms"] = _START_ATTACH_WAIT_MS  # a terminal the launcher has only just started needs the time
    attached = attach_terminal()
    _ATTACH_STATE["wait_ms"] = _LOGIN_ATTACH_WAIT_MS
    if attached:
        log.info("MT5 terminal attached (build %s)", mt5.version())
        try:
            acc = mt5.account_info()
            if acc is not None:
                log.info("MT5 account ending %s @ %s (currency %s)", _mask_account(acc.login)[-4:], safe_server(acc.server), acc.currency)
                if not acc.trade_allowed:
                    log.info("MT5 reports read-only account permissions; this verification build is read-only either way.")
        except Exception:
            pass
        try:
            term = mt5.terminal_info()
            if term is not None and not term.trade_allowed:
                log.info("MetaTrader Algo Trading is disabled; that is acceptable for Phase 1 read-only verification.")
        except Exception:
            pass
    else:
        log.error("MT5 unavailable: local app remains available at http://127.0.0.1:8788/app; Exness read-only data is unavailable until MT5 attaches.")
        log.error("%s", _attach_failure_message())  # the same plain words the app shows when Connect is pressed
    try:
        async with websockets.serve(handler, HOST, PORT, ping_interval=20, ping_timeout=20, process_request=_bridge_http):
            log.info("AURUM bridge listening on ws://%s:%d (this PC + LAN)", HOST, PORT)
            log.info("LEAVE THIS WINDOW OPEN.\n%s", _up_txt())
            asyncio.ensure_future(_self_test())
            await asyncio.Future()  # run forever
    except OSError as e:
        if getattr(e, "errno", None) == 10048 or "10048" in str(e):
            log.error("Port %d is ALREADY IN USE -- another bridge window/process is still running.", PORT)
            log.error("  Fix: close every OTHER black 'Exness MT5 Bridge' window (check the taskbar),")
            log.error("  then run this file again. If you cannot find it, in a cmd window:")
            log.error("    netstat -ano | findstr :%d      (the last number is the PID)", PORT)
            log.error("    taskkill /PID <that number> /F")
            sys.exit(1)
        raise


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("bridge stopped")
        mt5.shutdown()
