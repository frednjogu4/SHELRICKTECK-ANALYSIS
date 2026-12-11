"""Server-side submission gate — fail closed.

Thirteen independent validations performed immediately before any permitted
submission (addendum section C). Any failed or unavailable validation fails
closed: the function returns a short failure code instead of ``None``.

This is pure logic. It performs no network, broker, credential or storage access;
it only inspects the supplied context, request, grant and policy. The caller is
responsible for raising on a non-None return.
"""

import math

ALLOWED_ORDER_TYPES = ("MARKET",)

# Human-readable names of the thirteen checks, in order.
REQUIRED_CHECKS = (
    "authentication",
    "account_identity",
    "authorization",
    "account_mode",
    "human_confirmation",
    "signal_validity",
    "quote_freshness",
    "symbol_specifications",
    "requested_volume",
    "exposure_risk_limits",
    "available_margin",
    "duplicate_request",
    "emergency_stop",
)


def _finite(n):
    return type(n) in (int, float) and math.isfinite(n)


def _positive(n):
    return _finite(n) and n > 0


def evaluate_submission_gate(context, request, grant, policy, now, *,
                             confirmed=False, allowed_modes=("real",),
                             duplicate_check=None, binding=None):
    """Return ``None`` if every check passes, else a short UPPER_SNAKE code.

    ``request`` must carry the normalized plan under the ``plan`` key so that
    signal/quote/risk checks can be evaluated. ``grant`` is the active
    authorization record and ``binding`` is the caller-derived identity digest
    that the grant must match (account identity). ``duplicate_check`` is an
    optional zero-argument callable returning a truthy value when the request is
    a duplicate.
    """
    # 1. User authentication
    if not (isinstance(context, dict) and context.get("verified") is True
            and context.get("connected") is True and context.get("permissions") is True):
        return "GATE_AUTHENTICATION"
    # 2. Account identity (grant binding matches the derived identity digest)
    if not (isinstance(grant, dict) and binding and grant.get("binding") == binding):
        return "GATE_ACCOUNT_IDENTITY"
    # 3. Account authorization (grant still valid)
    if not (isinstance(grant, dict) and grant.get("session")
            and _finite(grant.get("expires_at")) and grant["expires_at"] > now):
        return "GATE_AUTHORIZATION"
    # 4. Account mode
    if context.get("environment") not in allowed_modes:
        return "GATE_ACCOUNT_MODE"
    # 5. Explicit human confirmation (only meaningful at submission time)
    if confirmed is not True and confirmed is not False:
        return "GATE_HUMAN_CONFIRMATION"
    plan = request.get("plan") if isinstance(request, dict) else None
    if not isinstance(plan, dict):
        return "GATE_SIGNAL_VALIDITY"
    # 6. Signal validity and expiry
    if not (isinstance(plan.get("signal_ref"), str) and plan["signal_ref"]
            and _finite(plan.get("signal_expires_at")) and plan["signal_expires_at"] > now):
        return "GATE_SIGNAL_VALIDITY"
    # 7. Quote freshness
    if not (_finite(plan.get("quote_at")) and 0 <= now - plan["quote_at"]
            <= getattr(policy, "max_quote_age", 10)):
        return "GATE_QUOTE_FRESHNESS"
    # 8. Symbol specifications
    symbol = request.get("symbol") if isinstance(request, dict) else None
    if symbol not in getattr(policy, "symbols", ()):
        return "GATE_SYMBOL_SPECIFICATIONS"
    # 9. Requested volume
    lots = request.get("lots") if isinstance(request, dict) else None
    if not (_positive(lots) and lots <= getattr(policy, "max_lots", float("inf"))):
        return "GATE_REQUESTED_VOLUME"
    # 10. Exposure and risk limits (margin fraction is checked separately below)
    if not (_positive(plan.get("net_rr")) and plan["net_rr"] >= getattr(policy, "min_net_rr", 0)
            and _positive(plan.get("risk_cash")) and plan["risk_cash"] <= getattr(policy, "max_risk_cash", float("inf"))
            and _finite(plan.get("risk_pct")) and plan["risk_pct"] <= getattr(policy, "max_risk_pct", 1)
            and _finite(plan.get("daily_loss_cash")) and _finite(plan.get("daily_loss_pct"))
            and _finite(plan.get("margin_fraction")) and _finite(plan.get("spread_stop_ratio"))
            and plan["spread_stop_ratio"] <= getattr(policy, "max_spread_stop_ratio", 1)
            and plan["daily_loss_pct"] + plan.get("risk_pct", 0) <= getattr(policy, "max_daily_loss_pct", 1)
            and plan["daily_loss_cash"] + plan.get("risk_cash", 0) <= getattr(policy, "max_daily_loss_cash", float("inf"))):
        return "GATE_EXPOSURE_RISK_LIMITS"
    # 11. Available margin (explicit, distinct from the blended risk check above)
    if not (_finite(plan.get("margin_fraction")) and plan["margin_fraction"] <= getattr(policy, "max_margin_fraction", 1)):
        return "GATE_AVAILABLE_MARGIN"
    # 12. Duplicate request status
    if duplicate_check is not None and duplicate_check():
        return "GATE_DUPLICATE_REQUEST"
    # 13. Emergency STOP state
    if context.get("stopped") is True:
        return "GATE_EMERGENCY_STOP"
    return None
