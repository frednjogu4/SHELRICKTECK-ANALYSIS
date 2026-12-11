"""Sniper alert (signal) data model — informational only.

This module defines the complete alert data model required by the Sniper Entry
addendum. A signal is analytical information: it never becomes an order, a trade
authorization, or an execution request. No broker connection, credentials,
network, storage or execution logic is present here.

Three concepts must never be interchangeable:
  * an alert  -> information
  * a confirmation -> an authorization request
  * a verified broker response -> evidence of execution
"""

import hashlib
import json
import math

# Permanent, user-visible disclaimer shown wherever a signal is rendered.
INFORMATIONAL_LABEL = "INFORMATIONAL SIGNAL — NOT AN ORDER OR TRADE AUTHORIZATION."

SIGNAL_STRATEGY = "closed-breakout-atr-v1"
SIGNAL_MODE = "SIGNALS_ONLY"
ORDER_TYPE = "MARKET"

# Lifecycle statuses an alert may carry.
SIGNAL_STATUSES = ("ACTIVE", "EXPIRED", "INVALIDATED", "CONFLICTED")
DIRECTION = ("BUY", "SELL")

# Required fields from addendum section A.
REQUIRED_FIELDS = (
    "id", "instrument", "broker_symbol", "generated_at", "direction",
    "current_quote", "proposed_entry", "proposed_take_profit", "proposed_stop_loss",
    "expiry", "timeframe", "confidence", "rationale", "indicators",
    "market_data_source", "quote_timestamp", "status", "informational_label",
)


def _finite(n):
    return isinstance(n, (int, float)) and math.isfinite(n)


def signal_id(signal):
    """Stable identity independent of volatile timestamps/quotes."""
    return hashlib.sha256(json.dumps(
        [signal.get("strategy"), signal.get("source"), signal.get("symbol"),
         signal.get("timeframe"), signal.get("candleCloseAt"), signal.get("side")],
        sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def build_signal(*, symbol, timeframe, side, entry, stop_loss, tp1, tp2, rr,
                candle_close_at, source, strategy=SIGNAL_STRATEGY,
                current_quote=None, quote_timestamp=None, confidence=None,
                rationale=None, indicators=None, news="UNVERIFIED",
                spread="UNVERIFIED", account_risk="NOT_EVALUATED",
                status="ACTIVE", last_evaluated_at=None, generated_at=None):
    """Construct a fully-specified informational alert.

    Proposed prices (entry / stop / targets) are model-projected reference
    levels, never confirmed execution prices.
    """
    if symbol is None or timeframe is None or side not in DIRECTION:
        raise ValueError("signal requires symbol, timeframe and BUY/SELL side")
    if not (_finite(entry) and _finite(stop_loss) and _finite(tp1) and _finite(tp2)):
        raise ValueError("signal levels must be finite numbers")
    if not _finite(rr) or rr <= 0:
        raise ValueError("signal rr must be positive")
    if not _finite(candle_close_at):
        raise ValueError("signal candleCloseAt must be finite")
    instrument = symbol
    broker_symbol = str(symbol).replace("/", "")
    base = {
        "id": signal_id({"strategy": strategy, "source": source, "symbol": symbol,
                         "timeframe": timeframe, "candleCloseAt": candle_close_at, "side": side}),
        "strategy": strategy,
        "instrument": instrument,
        "broker_symbol": broker_symbol,
        "symbol": symbol,
        "timeframe": timeframe,
        "direction": side,
        "side": side,
        "generated_at": generated_at if _finite(generated_at) else candle_close_at,
        "createdAt": generated_at if _finite(generated_at) else candle_close_at,
        "current_quote": current_quote,
        "quote_timestamp": quote_timestamp if _finite(quote_timestamp) else candle_close_at,
        "proposed_entry": entry,
        "entry": entry,
        "proposed_take_profit": [tp1, tp2],
        "tp1": tp1,
        "tp2": tp2,
        "proposed_stop_loss": stop_loss,
        "stop_loss": stop_loss,
        "rr": rr,
        "expiry": candle_close_at + 3 * 60_000 if not _finite(candle_close_at + 0) else candle_close_at + 180_000,
        "expiresAt": candle_close_at + 180_000,
        "confidence": confidence,
        "rationale": rationale,
        "indicators": indicators if isinstance(indicators, dict) else {},
        "market_data_source": source,
        "source": source,
        "mode": SIGNAL_MODE,
        "execution_eligible": False,
        "status": status if status in SIGNAL_STATUSES else "ACTIVE",
        "last_evaluated_at": last_evaluated_at if _finite(last_evaluated_at) else candle_close_at,
        "candleCloseAt": candle_close_at,
        "informational_label": INFORMATIONAL_LABEL,
        "evidence": {
            "news": news,
            "spread": spread,
            "account_risk": account_risk,
            "notice": "Analytical reference only. Not a fill, execution approval, win probability or profit guarantee.",
        },
    }
    return base


def validate_signal(signal):
    """Raise ValueError if an alert is missing required fields or has wrong types.

    A valid alert is still only information; this only proves the data model is
    complete and internally consistent.
    """
    if not isinstance(signal, dict):
        raise ValueError("signal must be a mapping")
    for field in REQUIRED_FIELDS:
        if field not in signal:
            raise ValueError(f"signal missing required field: {field}")
    if signal.get("informational_label") != INFORMATIONAL_LABEL:
        raise ValueError("signal must carry the informational label")
    if signal.get("execution_eligible") is not False:
        raise ValueError("signal must not be execution-eligible")
    if signal.get("direction") not in DIRECTION:
        raise ValueError("signal direction must be BUY or SELL")
    if signal.get("status") not in SIGNAL_STATUSES:
        raise ValueError("signal status must be one of ACTIVE/EXPIRED/INVALIDATED/CONFLICTED")
    # Proposed prices must be present and finite; they are references, not fills.
    for field in ("proposed_entry", "proposed_stop_loss"):
        if not _finite(signal.get(field)):
            raise ValueError(f"signal {field} must be finite")
    tp = signal.get("proposed_take_profit")
    if not isinstance(tp, (list, tuple)) or len(tp) < 1 or not all(_finite(v) for v in tp):
        raise ValueError("signal proposed_take_profit must be a list of finite levels")
    return True
