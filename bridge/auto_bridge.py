#!/usr/bin/env python3
"""
AURUM automated MT5 bridge (owner-authorized 25 Dec 2026).

Standalone Flask service that runs NEXT TO MetaTrader 5 on the PC, alongside the
existing hardened WebSocket bridge/mt5_bridge.py. It exposes the two automation
endpoints requested in the owner's Qwen automation bundle:

  POST /api/bridge/auto_execute   -> mt5.order_send(TRADE_ACTION_DEAL) entry
  POST /api/bridge/close_position -> mt5.order_send(TRADE_ACTION_DEAL) close

Default bind is loopback 127.0.0.1:8787 (AURUM_BRIDGE_HOST / AURUM_AUTO_BRIDGE_PORT).
IMPORTANT: this service has NO per-order confirmation, NO environment gate and
NO confirmation phrase; it will place DEMO or REAL orders on whichever MT5
account is connected to the terminal. Run it only on the owner's PC.

Requirements: pip install -r auto_bridge_requirements.txt
Run:          python auto_bridge.py
"""

import logging
import os

from flask import Flask, jsonify, request

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("aurum.auto_bridge")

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
    body = {"status": "error", "message": str(message)}
    if code is not None:
        body["code"] = code
    return jsonify(body), status


@app.route("/api/bridge/auto_execute", methods=["POST"])
def auto_execute():
    """Automated entry endpoint. Bypasses manual confirmation."""
    try:
        data = request.get_json(silent=True) or {}
        symbol = data.get("symbol")
        action = str(data.get("action") or "").upper()  # 'BUY' or 'SELL'
        volume = float(data.get("volume"))
        sl = float(data.get("sl"))
        tp = float(data.get("tp"))

        if not symbol or action not in ("BUY", "SELL") or volume <= 0:
            return _error("symbol, action BUY/SELL and volume > 0 are required", 400, "INVALID_ORDER")

        m = mt5()
        if not m.terminal_info():
            return _error("MT5 Terminal not connected", 503, "TERMINAL_NOT_CONNECTED")

        tick = m.symbol_info_tick(symbol)
        if tick is None:
            return _error("No tick for " + str(symbol), 404, "SYMBOL_UNAVAILABLE")
        order_type = m.ORDER_TYPE_BUY if action == "BUY" else m.ORDER_TYPE_SELL
        price = tick.ask if action == "BUY" else tick.bid

        # Handle Exness symbol filling modes dynamically
        symbol_info = m.symbol_info(symbol)
        filling = (
            m.ORDER_FILLING_FOK if (symbol_info.filling_mode & 1)
            else (m.ORDER_FILLING_IOC if (symbol_info.filling_mode & 2)
                  else m.ORDER_FILLING_RETURN)
        )

        request_dict = {
            "action": m.TRADE_ACTION_DEAL,
            "symbol": symbol,
            "volume": volume,
            "type": order_type,
            "price": price,
            "sl": sl,
            "tp": tp,
            "deviation": DEVIATION_POINTS,
            "magic": MAGIC_NUMBER,  # Unique ID for app-generated trades
            "comment": "AURUM_AUTO",
            "type_time": m.ORDER_TIME_GTC,
            "type_filling": filling,
        }

        result = m.order_send(request_dict)
        if result.retcode != m.TRADE_RETCODE_DONE:
            return _error(result.comment, 400, getattr(result, "retcode", None))
        logger.info("AURUM_AUTO entry %s %s volume=%s ticket=%s", action, symbol, volume, result.order)
        return jsonify({"status": "success", "ticket": result.order, "price": result.price})

    except (TypeError, ValueError) as e:
        return _error("Invalid order payload: " + str(e), 400, "INVALID_ORDER")
    except Exception as e:  # noqa: BLE001 - bridge must never leak a traceback
        logger.exception("auto_execute failed")
        return _error(str(e), 500, "AUTO_EXECUTE_FAILED")


@app.route("/api/bridge/close_position", methods=["POST"])
def close_position():
    """App-side close endpoint. Closes a specific ticket at market price."""
    try:
        data = request.get_json(silent=True) or {}
        ticket = int(data.get("ticket"))
        m = mt5()
        if not m.terminal_info():
            return _error("MT5 Terminal not connected", 503, "TERMINAL_NOT_CONNECTED")

        positions = m.positions_get(ticket=ticket)
        if not positions:
            return _error("Position not found", 404, "POSITION_NOT_FOUND")

        pos = positions[0]
        tick = m.symbol_info_tick(pos.symbol)
        if tick is None:
            return _error("No tick for " + str(pos.symbol), 404, "SYMBOL_UNAVAILABLE")
        close_price = tick.bid if pos.type == m.POSITION_TYPE_BUY else tick.ask
        close_type = m.ORDER_TYPE_SELL if pos.type == m.POSITION_TYPE_BUY else m.ORDER_TYPE_BUY

        close_request = {
            "action": m.TRADE_ACTION_DEAL,
            "symbol": pos.symbol,
            "volume": pos.volume,
            "type": close_type,
            "position": ticket,
            "price": close_price,
            "deviation": DEVIATION_POINTS,
            "magic": MAGIC_NUMBER,
            "comment": "AURUM_AUTO_CLOSE",
            "type_time": m.ORDER_TIME_GTC,
            "type_filling": m.ORDER_FILLING_FOK,
        }

        result = m.order_send(close_request)
        if result.retcode != m.TRADE_RETCODE_DONE:
            return _error(result.comment, 400, getattr(result, "retcode", None))
        logger.info("AURUM_AUTO_CLOSE ticket=%s", ticket)
        return jsonify({"status": "success", "ticket": ticket})

    except (TypeError, ValueError) as e:
        return _error("Invalid ticket: " + str(e), 400, "INVALID_TICKET")
    except Exception as e:  # noqa: BLE001
        logger.exception("close_position failed")
        return _error(str(e), 500, "CLOSE_POSITION_FAILED")


if __name__ == "__main__":
    host = os.environ.get("AURUM_BRIDGE_HOST", "127.0.0.1")
    port = int(os.environ.get("AURUM_AUTO_BRIDGE_PORT", "8787"))
    logger.warning("AURUM automated bridge starting on %s:%s (no manual confirmation, DEMO + REAL)", host, port)
    app.run(host=host, port=port)
