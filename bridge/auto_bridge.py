#!/usr/bin/env python3
"""
AURUM automated MT5 bridge (owner-authorized 25 Dec 2026).

Standalone Flask service that runs NEXT TO MetaTrader 5 on the PC, alongside the
existing hardened WebSocket bridge/mt5_bridge.py. It exposes the two automation
endpoints requested in the owner's Qwen automation bundle:

  POST /api/bridge/auto_execute   -> mt5.order_send(TRADE_ACTION_DEAL) entry
  POST /api/bridge/close_position -> mt5.order_send(TRADE_ACTION_DEAL) close

Default bind is loopback 127.0.0.1:8789 (AURUM_AUTO_BRIDGE_PORT); 8787/8788 belong
to the hardened bridge. Every entry and close independently verifies the installation
token, exact Exness account key, terminal/account permissions, fresh quote and STOP.
DEMO is the default; REAL needs the separate owner-authorized policy and typed phrase.

Requirements: pip install -r auto_bridge_requirements.txt
Run:          python auto_bridge.py
"""

import datetime
import hashlib
import ipaddress
import json
import logging
import math
import os
import re
import secrets
import time
from pathlib import Path

from flask import Flask, jsonify, request
from ownerfees import OwnerFees, account_key as owner_fee_key
from stopstate import read_stop
from securediagnostics import canonical_code, configure_logger, correlation, diagnostic, environment_secrets, safe_text

logger = configure_logger('aurum.auto_bridge', file=(os.path.join(os.environ.get('AURUM_DIAGNOSTIC_LOG_DIR') or os.path.join(os.path.dirname(__file__), 'logs'), 'auto-bridge-' + str(os.getpid()) + '.jsonl') if __name__ == '__main__' and os.environ.get('AURUM_DIAGNOSTIC_LOG_DISABLED') != '1' else None))

app = Flask(__name__)
MAGIC_NUMBER = 234000
DEVIATION_POINTS = 20

# Imported lazily so the module is testable on machines without MetaTrader5.
_mt5 = None


def mt5():
    global _mt5
    if _mt5 is None:
        import MetaTrader5 as module
        _mt5 = module
    return _mt5


def set_mt5(module):
    """Dependency injection for local tests (never called by the HTTP service)."""
    global _mt5
    _mt5 = module


def _error(message, status, code=None):
    canonical = canonical_code(code or 'UNKNOWN_BRIDGE_ERROR')
    diag = diagnostic(canonical, 'auto-bridge')
    body = {"status": "error", "message": safe_text(message, environment_secrets()), "diagnostic": diag,
            "diagnostic_code": canonical, "diagnostic_id": diag['diagnostic_id']}
    if code is not None:
        body["code"] = code
    logger.warning('automation diagnostic %s', canonical, extra={'diagnostic': diag, 'correlation_id': diag['diagnostic_id']})
    return jsonify(body), status


def _token():
    value = os.environ.get("AURUM_BRIDGE_TOKEN", "").strip()
    if not value:
        try:
            value = Path(os.environ.get("AURUM_BRIDGE_TOKEN_FILE") or Path(__file__).with_name("bridge_token.txt")).read_text(encoding="utf-8-sig").splitlines()[0].strip()
        except (OSError, IndexError, UnicodeError):
            value = ""
    return value if 16 <= len(value) <= 256 and not any(c.isspace() for c in value) else ""


def _loopback(value):
    if str(value or '').lower() == 'localhost':
        return True
    try:
        ip = ipaddress.ip_address(str(value or "").split("%")[0])
        return ip.is_loopback or bool(getattr(ip, "ipv4_mapped", None) and ip.ipv4_mapped.is_loopback)
    except ValueError:
        return False


def _stopped():
    bridge = Path(os.environ.get("AURUM_BRIDGE_STOP_FILE") or Path(__file__).with_name("emergency_stop.json"))
    node = Path(os.environ.get("AURUM_NODE_STOP_FILE") or Path(__file__).resolve().parents[1] / "server" / "data" / "emergency-stop.json")
    return os.environ.get("AURUM_KILL_SWITCH") == "1" or read_stop(bridge) or read_stop(node)


def _policy_real():
    try:
        raw = json.loads(Path(__file__).with_name("autotrade_policy.json").read_text(encoding="utf-8"))
        if raw.get("version") == "exness-autotrade-v1" and raw.get("enabled") is True and "real" in raw.get("environments", []):
            phrase = raw.get("confirmPhrases", {}).get("real")
            return phrase if isinstance(phrase, str) and len(phrase) >= 12 else None
    except (OSError, ValueError, TypeError):
        pass
    return None


def _positive(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


def _fresh_tick(tick):
    if tick is None:
        return False
    raw = getattr(tick, "time_msc", None) or getattr(tick, "time", None)
    if not _positive(raw):
        return False
    at = raw / 1000 if raw >= 1e11 else raw
    return abs(time.time() - at) <= 45 and _positive(getattr(tick, "bid", None)) and _positive(getattr(tick, "ask", None)) and tick.ask >= tick.bid


def _account(data, entry=False):
    if not _loopback(getattr(request, "remote_addr", None)):
        return None, _error("PC loopback required", 403, "PC_LOCAL_ONLY")
    token = _token()
    headers = getattr(request, "headers", {})
    supplied = headers.get("x-aurum-local-api-token") if hasattr(headers, "get") else None
    if not token or not isinstance(supplied, str) or not secrets.compare_digest(supplied, token):
        return None, _error("Installation token required", 403, "BRIDGE_AUTH_REQUIRED")
    if _stopped():
        return None, _error("Emergency STOP is active", 503, "EMERGENCY_STOP")
    key = data.get("accountKey")
    if not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{32}", key):
        return None, _error("Fresh verified account key required", 409, "MT5_ACCOUNT_UNVERIFIED")
    m = mt5()
    try:
        terminal, account = m.terminal_info(), m.account_info()
    except Exception:
        terminal, account = None, None
    if terminal is None or getattr(terminal, "connected", None) is not True or account is None:
        return None, _error("MT5 terminal/account not connected", 503, "TERMINAL_NOT_CONNECTED")
    login, server = getattr(account, "login", None), getattr(account, "server", None)
    if type(login) is not int or login <= 0 or not isinstance(server, str) or not server.strip() or not re.match(r"^exness\b", str(getattr(account, "company", "") or "").strip(), re.I):
        return None, _error("Exness account identity unverified", 409, "MT5_ACCOUNT_UNVERIFIED")
    actual = hashlib.sha256((str(login) + "|" + str(server) + "|" + token).encode()).hexdigest()[:32]
    if not secrets.compare_digest(key, actual):
        return None, _error("The MT5 account changed; reconnect and re-verify", 409, "MT5_ACCOUNT_CHANGED")
    mode = getattr(account, "trade_mode", None)
    demo, real = getattr(m, "ACCOUNT_TRADE_MODE_DEMO", None), getattr(m, "ACCOUNT_TRADE_MODE_REAL", None)
    if type(mode) is not int or type(demo) is not int or type(real) is not int or demo == real or mode not in (demo, real):
        return None, _error("MT5 account mode unverified", 409, "MT5_MODE_UNVERIFIED")
    environment = "demo" if mode == demo else "real"
    requested = str(data.get("environment") or "demo").strip().lower()
    if requested not in ("demo", "real") or requested != environment:
        return None, _error("Account environment changed or was not verified", 409, "MT5_MODE_MISMATCH")
    if environment == "real":
        phrase = _policy_real()
        if not phrase or data.get("confirmationPhrase") != phrase:
            return None, _error("Separate REAL authorization and exact phrase required", 403, "LIVE_EXECUTION_LOCKED")
    if str(getattr(account, "currency", "") or "") != "USD" or getattr(account, "trade_allowed", None) is not True or getattr(terminal, "trade_allowed", None) is not True or not _positive(getattr(account, "equity", None)) or not _positive(getattr(account, "margin_free", None)):
        return None, _error("MT5 trading permissions, USD currency or margin unverified", 409, "MT5_EXECUTION_UNAVAILABLE")
    if entry and (getattr(account, "trade_expert", None) is not True or getattr(terminal, "tradeapi_disabled", None) is not False):
        return None, _error("Automated trading permissions unverified", 409, "MT5_API_PERMISSION_UNVERIFIED")
    return (m, account, environment), None


def _risk(m, account, info, tick, symbol, order_type, volume, price, sl):
    try:
        text = os.environ.get("AURUM_MT5_ROUND_TRIP_FEE_PER_LOT", "").strip()
        fee = float(text) if text else OwnerFees().fee_for(owner_fee_key(account.login, account.server))
        if not isinstance(fee, (int, float)) or not math.isfinite(fee) or not 0 <= fee <= 100:
            return "FEE_UNCONFIGURED"
        point = getattr(info, "point", None)
        if not _positive(point):
            return "BROKER_POINT_UNVERIFIED"
        direction = 1 if order_type == m.ORDER_TYPE_BUY else -1
        loss = m.order_calc_profit(order_type, symbol, volume, price, sl)
        spread = m.order_calc_profit(order_type, symbol, volume, price, price - direction * (tick.ask - tick.bid))
        slip = m.order_calc_profit(order_type, symbol, volume, price, price - direction * point * 20)
        margin = m.order_calc_margin(order_type, symbol, volume, price)
        if not all(isinstance(x, (int, float)) and math.isfinite(x) for x in (loss, spread, slip, margin)) or loss >= 0 or spread > 0 or slip > 0 or margin < 0:
            return "BROKER_RISK_UNVERIFIED"
        if not _positive(getattr(account, "balance", None)):
            return "DAILY_RISK_UNVERIFIED"
        start = datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        deals = m.history_deals_get(start, datetime.datetime.now(datetime.timezone.utc))
        if deals is None:
            return "DAILY_RISK_UNVERIFIED"
        net = 0.0
        for deal in deals:
            for field in ("profit", "commission", "swap", "fee"):
                value = getattr(deal, field, None)
                if not isinstance(value, (int, float)) or not math.isfinite(value):
                    return "DAILY_RISK_UNVERIFIED"
                net += value
        day_start = account.balance - net
        if not _positive(day_start):
            return "DAILY_RISK_UNVERIFIED"
        risk = abs(loss) + abs(spread) + abs(slip) + fee * volume
        if risk > account.equity * .0025 + 1e-9:
            return "RISK_LIMIT"
        if max(0.0, -net) + risk > day_start * .01 + 1e-9:
            return "DAILY_LOSS_LIMIT"
        if margin > account.margin_free * .8:
            return "MARGIN_LIMIT"
        positions, pending = m.positions_get(), m.orders_get()
        if positions is None or pending is None or len(positions) or len(pending):
            return "EXPOSURE_UNVERIFIED" if positions is None or pending is None else "EXPOSURE_LIMIT"
        return None
    except Exception:
        return "BROKER_RISK_UNVERIFIED"


@app.route("/api/bridge/auto_execute", methods=["POST"])
def auto_execute():
    """Automated entry; independently guarded, not a browser-authorized order path."""
    try:
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return _error("Order must be an object", 400, "INVALID_ORDER")
        verified, failure = _account(data, entry=True)
        if failure:
            return failure
        m, account, _mode = verified
        symbol = data.get("symbol")
        action = str(data.get("action") or "").upper()
        volume, sl, tp = float(data.get("volume")), float(data.get("sl")), float(data.get("tp"))
        if not isinstance(symbol, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9/._-]{0,31}", symbol) or action not in ("BUY", "SELL") or not all(_positive(x) for x in (volume, sl, tp)):
            return _error("symbol, action BUY/SELL, positive volume, SL and TP are required", 400, "INVALID_ORDER")
        symbol_info = m.symbol_info(symbol)
        if symbol_info is None:
            return _error("Symbol unavailable", 404, "SYMBOL_UNAVAILABLE")
        if getattr(symbol_info, "trade_mode", None) == getattr(m, "SYMBOL_TRADE_MODE_DISABLED", -1):
            return _error("Symbol is not tradable", 409, "SYMBOL_NOT_TRADABLE")
        minimum, maximum, step = getattr(symbol_info, "volume_min", None), getattr(symbol_info, "volume_max", None), getattr(symbol_info, "volume_step", None)
        if not all(_positive(x) for x in (minimum, maximum, step)) or volume < minimum or volume > maximum or abs(volume / step - round(volume / step)) > 1e-7:
            return _error("Volume is outside the broker grid", 409, "BROKER_VOLUME_UNVERIFIED")
        tick = m.symbol_info_tick(symbol)
        if not _fresh_tick(tick):
            return _error("Fresh broker tick unavailable", 409, "QUOTE_UNVERIFIED")
        order_type = m.ORDER_TYPE_BUY if action == "BUY" else m.ORDER_TYPE_SELL
        price = tick.ask if action == "BUY" else tick.bid
        if (action == "BUY" and not sl < price < tp) or (action == "SELL" and not tp < price < sl):
            return _error("SL/TP are inconsistent with the current broker price", 409, "INVALID_PROTECTION")
        problem = _risk(m, account, symbol_info, tick, symbol, order_type, volume, price, sl)
        if problem:
            return _error("Protected entry risk could not be verified or exceeds the limit", 409, problem)
        modes = getattr(symbol_info, "filling_mode", None)
        if type(modes) is not int or modes <= 0:
            return _error("Broker filling mode unverified", 409, "BROKER_FILLING_UNVERIFIED")
        filling = m.ORDER_FILLING_FOK if modes & 1 else m.ORDER_FILLING_IOC if modes & 2 else m.ORDER_FILLING_RETURN
        request_dict = {"action": m.TRADE_ACTION_DEAL, "symbol": symbol, "volume": volume, "type": order_type,
                        "price": price, "sl": sl, "tp": tp, "deviation": DEVIATION_POINTS, "magic": MAGIC_NUMBER,
                        "comment": "AURUM_AUTO", "type_time": m.ORDER_TIME_GTC, "type_filling": filling}
        if _stopped():
            return _error("Emergency STOP is active", 503, "EMERGENCY_STOP")
        result = m.order_send(request_dict)
        if result is None or getattr(result, "retcode", None) != m.TRADE_RETCODE_DONE or not isinstance(getattr(result, "order", None), int) or result.order <= 0 or not _positive(getattr(result, "price", None)):
            return _error("Broker did not confirm a filled order", 409, "BROKER_ACK_UNVERIFIED")
        logger.info("AURUM_AUTO entry %s %s volume=%s ticket=%s", action, symbol, volume, result.order)
        return jsonify({"status": "success", "ticket": result.order, "price": result.price})
    except (TypeError, ValueError):
        return _error("Invalid order payload", 400, "INVALID_ORDER")
    except Exception:
        logger.error('auto_execute failed', extra={'diagnostic': diagnostic('UNKNOWN_BRIDGE_ERROR', 'auto-bridge')})
        return _error("Broker request failed; details suppressed", 500, "AUTO_EXECUTE_FAILED")


@app.route("/api/bridge/close_position", methods=["POST"])
def close_position():
    """Close only an app-owned position on the same freshly verified account."""
    try:
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return _error("Close must be an object", 400, "INVALID_TICKET")
        verified, failure = _account(data)
        if failure:
            return failure
        m, _account_info, _mode = verified
        ticket = int(data.get("ticket"))
        if isinstance(data.get("ticket"), bool) or ticket <= 0 or ticket > 9223372036854775807:
            return _error("A positive broker ticket is required", 400, "INVALID_TICKET")
        positions = m.positions_get(ticket=ticket)
        if not positions:
            return _error("Position not found", 404, "POSITION_NOT_FOUND")
        pos = positions[0]
        if getattr(pos, "magic", None) != MAGIC_NUMBER or not _positive(getattr(pos, "volume", None)) or getattr(pos, "type", None) not in (m.POSITION_TYPE_BUY, m.POSITION_TYPE_SELL):
            return _error("Position is not owned by this automation", 409, "POSITION_NOT_OWNED")
        if data.get("symbol") and data["symbol"] != getattr(pos, "symbol", None):
            return _error("Position symbol changed", 409, "POSITION_CHANGED")
        tick = m.symbol_info_tick(pos.symbol)
        if not _fresh_tick(tick):
            return _error("Fresh broker tick unavailable", 409, "QUOTE_UNVERIFIED")
        info = m.symbol_info(pos.symbol)
        if info is None:
            return _error("Symbol unavailable", 404, "SYMBOL_UNAVAILABLE")
        modes = getattr(info, "filling_mode", None)
        if type(modes) is not int or modes <= 0:
            return _error("Broker filling mode unverified", 409, "BROKER_FILLING_UNVERIFIED")
        filling = m.ORDER_FILLING_FOK if modes & 1 else m.ORDER_FILLING_IOC if modes & 2 else m.ORDER_FILLING_RETURN
        close_price = tick.bid if pos.type == m.POSITION_TYPE_BUY else tick.ask
        close_type = m.ORDER_TYPE_SELL if pos.type == m.POSITION_TYPE_BUY else m.ORDER_TYPE_BUY
        close_request = {"action": m.TRADE_ACTION_DEAL, "symbol": pos.symbol, "volume": pos.volume, "type": close_type,
                         "position": ticket, "price": close_price, "deviation": DEVIATION_POINTS, "magic": MAGIC_NUMBER,
                         "comment": "AURUM_AUTO_CLOSE", "type_time": m.ORDER_TIME_GTC, "type_filling": filling}
        if _stopped():
            return _error("Emergency STOP is active", 503, "EMERGENCY_STOP")
        result = m.order_send(close_request)
        if result is None or getattr(result, "retcode", None) != m.TRADE_RETCODE_DONE:
            return _error("Broker did not confirm the close", 409, "BROKER_ACK_UNVERIFIED")
        logger.info("AURUM_AUTO_CLOSE ticket=%s", ticket)
        return jsonify({"status": "success", "ticket": ticket})
    except (TypeError, ValueError):
        return _error("Invalid ticket", 400, "INVALID_TICKET")
    except Exception:
        logger.error('close_position failed', extra={'diagnostic': diagnostic('UNKNOWN_BRIDGE_ERROR', 'auto-bridge')})
        return _error("Broker close failed; details suppressed", 500, "CLOSE_POSITION_FAILED")


if __name__ == "__main__":
    host = os.environ.get("AURUM_AUTO_BRIDGE_HOST", "127.0.0.1")
    if not _loopback(host):
        raise RuntimeError("The automation relay must bind to loopback")
    port = int(os.environ.get("AURUM_AUTO_BRIDGE_PORT", "8789"))
    logger.warning("AURUM guarded automation relay starting on %s:%s (DEMO default; REAL requires separate owner authorization)", host, port)
    app.run(host=host, port=port)
