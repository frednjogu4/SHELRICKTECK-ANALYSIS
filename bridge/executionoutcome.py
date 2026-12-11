"""Broker outcome verification — explicit, non-interchangeable states.

Addendum section D. A broker API response is never, by itself, proof of a
completed fill. The outcome is classified only against exact echoed intent and
request evidence returned by a trusted backend adapter.

The internal journal keeps one of the legacy statues (ACKNOWLEDGED / REJECTED /
OUTCOME_UNKNOWN) for compatibility, while the richer ``outcome_state`` below is
surfaced as evidence of what was actually verified.
"""

# Explicit DRAFT/AWAITING_CONFIRMATION/REJECTED/SUBMISSION_PENDING/FILLED/
# PARTIALLY_FILLED/OUTCOME_UNKNOWN/RECONCILIATION_REQUIRED vocabulary.
OUTCOME_STATES = (
    "DRAFT",
    "AWAITING_CONFIRMATION",
    "REJECTED",
    "SUBMISSION_PENDING",
    "FILLED",
    "PARTIALLY_FILLED",
    "OUTCOME_UNKNOWN",
    "RECONCILIATION_REQUIRED",
)

# States that must never be reported as a complete fill.
INCOMPLETE_STATES = ("PARTIALLY_FILLED", "OUTCOME_UNKNOWN", "RECONCILIATION_REQUIRED",
                     "SUBMISSION_PENDING", "AWAITING_CONFIRMATION", "DRAFT", "REJECTED")


def _finite(n):
    try:
        return type(n) in (int, float) and math_is_finite(n)
    except (OverflowError, ValueError):
        return False


def _positive(n):
    return _finite(n) and n > 0


# Local import kept at module load to avoid a hard dependency surprise.
import math  # noqa: E402
math_is_finite = math.isfinite


def classify_outcome(ack, intent_id, request_hash, expected_lots):
    """Classify a broker adapter response into an explicit outcome state.

    Returns one of :data:`OUTCOME_STATES`. Any missing/non-matching echoed
    evidence, timeout, or partial execution yields a non-FILLED state; partial
    fills are reported as ``PARTIALLY_FILLED`` and never as ``FILLED``.
    """
    if not (isinstance(ack, dict) and ack.get("intent_id") == intent_id
            and ack.get("request_hash") == request_hash
            and isinstance(ack.get("broker_ref"), str) and ack["broker_ref"]):
        return "OUTCOME_UNKNOWN"
    outcome = ack.get("outcome")
    if outcome == "REJECTED":
        return "REJECTED"
    if outcome in ("SUBMISSION_PENDING", "PENDING", "ACCEPTED"):
        return "SUBMISSION_PENDING"
    if outcome == "TIMEOUT":
        return "OUTCOME_UNKNOWN"
    lots = ack.get("lots")
    price = ack.get("price")
    if outcome == "FILLED" and _positive(lots) and lots == expected_lots and _positive(price):
        return "FILLED"
    # A partial fill (or a "FILLED" with mismatched volume) is incomplete.
    if outcome in ("PARTIAL", "FILLED") and _positive(lots) and lots < (expected_lots or 0) and _positive(price):
        return "PARTIALLY_FILLED"
    return "OUTCOME_UNKNOWN"


def is_complete_fill(state):
    """True only for a fully verified FILLED outcome."""
    return state == "FILLED"
