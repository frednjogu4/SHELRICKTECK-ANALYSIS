"""Safe, simulation-only Sniper Entry execution lifecycle specification.

Implements the controlled lifecycle and automatic-management state machine from the
Execution Architecture Review (sections 3 & 4). It performs **no** broker I/O,
network access, credential handling or order submission. Every "broker" response is
a *simulated* fixture supplied by the caller (a code-owned simulator), so the full
lifecycle is reproducible and auditable.

Execution-status transparency (section 2) is computed from independently-verified
facts and NEVER claims availability unless verified. A simulated fill is never
represented as a real broker execution.

This module does not change release policy, remove security controls, open a live
adapter, or deploy. It documents and tests the lifecycle that the existing guarded
handlers (`manualexecution.py`, `demoautoentry.py`, `server/lib/localexecution/*`)
already implement for the SIMULATED / offline path.
"""

import hashlib
import json
import math
import time
from dataclasses import dataclass, field
from typing import Callable, Optional

from executionoutcome import classify_outcome


# --- Section 2: transparent execution-status labels -------------------------
EXEC_STATUS = (
    "ANALYSIS_ONLY",
    "SIMULATED",
    "BROKER_CONNECTED",
    "EXECUTION_UNAVAILABLE",
    "EXECUTION_AUTHORIZATION_REQUIRED",
)


# --- Sections 3 & 4: lifecycle / management states --------------------------
LIFECYCLE_STATES = (
    "IDLE",
    "SIGNAL_RECEIVED",
    "SIGNAL_VALIDATED",
    "ENTRY_PROPOSED",
    "ORDER_PREVIEW",
    "AUTHORIZATION_RECORDED",
    "AUDIT_RECORDED",
    "SUBMITTED",                # simulated request handed to the code-owned simulator
    "ACKNOWLEDGED",             # simulated broker accepted
    "REJECTED",                 # simulated broker rejected (terminal, no retry)
    "FILLED",                   # simulated fill — NEVER a real broker execution
    "TP1_REACHED",
    "STOP_LOSS_REACHED",
    "CLOSURE_REQUESTED",
    "POSITION_CLOSED",
    "DUPLICATE_SIGNAL",
    "STALE_QUOTE",
    "BROKER_DISCONNECTED",
    "EMERGENCY_HALT",
    "RECONCILIATION_REQUIRED",
)

HALT_STATES = frozenset({"EMERGENCY_HALT"})
UNCERTAIN_STATES = frozenset({"REJECTED", "BROKER_DISCONNECTED", "RECONCILIATION_REQUIRED"})
# No automatic resubmission is ever performed from these states.
NO_AUTO_RESUBMIT = HALT_STATES | UNCERTAIN_STATES | frozenset({"FILLED", "POSITION_CLOSED"})


def _finite(n):
    return type(n) in (int, float) and math.isfinite(n)


def _digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def compute_execution_status(*, release, verified, halted=False):
    """Return an accurate, transparent execution-status label (section 2).

    Precedence (most restrictive wins):
      1. EXECUTION_UNAVAILABLE — release policy disables execution.
      2. BROKER_CONNECTED — only when *independently verified*: authenticated,
         connected, fresh, financial transactions enabled, DEMO mode verified and a
         real adapter present. Never derived from a UI toggle, query string, or
         storage flag.
      3. EXECUTION_AUTHORIZATION_REQUIRED — broker verified but no explicit
         per-request authorization yet.
      4. SIMULATED — only the code-owned offline simulator is the execution path.
      5. ANALYSIS_ONLY — release permits some execution but no broker is connected.

    The function never reports a simulated fill as a real broker execution; that is
    enforced by the caller labelling simulated outcomes separately.
    """
    if not isinstance(release, dict) or release.get("executionAvailable") is not True:
        return {"status": "EXECUTION_UNAVAILABLE",
                "code": release.get("code", "RELEASE_EXECUTION_UNAVAILABLE") if isinstance(release, dict) else "RELEASE_EXECUTION_UNAVAILABLE",
                "reason": (release.get("reason") if isinstance(release, dict) else None),
                "halted": halted,
                "broker_connected": False, "simulated_only": False}
    v = verified if isinstance(verified, dict) else {}
    if (v.get("broker_connected") is True and v.get("financial_transactions") is True
            and v.get("mode") == "demo" and v.get("adapter_present") is True and v.get("fresh") is True
            and v.get("authenticated") is True):
        return {"status": "EXECUTION_AUTHORIZATION_REQUIRED" if not v.get("authorized") else "BROKER_CONNECTED",
                "code": "BROKER_VERIFIED" + ("" if v.get("authorized") else "_AUTHORIZATION_REQUIRED"),
                "halted": halted, "broker_connected": True, "simulated_only": False}
    if v.get("simulator_only") is True:
        return {"status": "SIMULATED", "code": "OFFLINE_SIMULATOR_ONLY",
                "halted": halted, "broker_connected": False, "simulated_only": True}
    return {"status": "ANALYSIS_ONLY", "code": "ANALYSIS_ONLY_NO_BROKER",
            "halted": halted, "broker_connected": False, "simulated_only": False}


@dataclass
class LifecycleEvent:
    seq: int
    state: str
    kind: str
    payload: dict
    at: float


class ExecutionLifecycle:
    """Pure, simulation-only lifecycle + automatic-management state machine.

    The caller supplies a ``simulate_broker`` callable that returns a *simulated*
    broker response dict (never a real network call). All transitions append
    immutable events to an in-memory journal so the run is auditable and idempotent.
    """

    def __init__(self, *, policy, clock=time.time,
                 simulate_broker: Optional[Callable] = None,
                 max_quote_age=60, max_signal_age=300):
        if not isinstance(policy, dict):
            raise ValueError("policy must be a mapping")
        self.policy = policy
        self._clock = clock
        self._broker = simulate_broker
        self.max_quote_age = max_quote_age
        self.max_signal_age = max_signal_age
        self.state = "IDLE"
        self.events: list = []
        self._seq = 0
        self._seen_signals = set()
        self.halted = False
        self.intent_id: Optional[str] = None

    # -- journal ----------------------------------------------------------
    def _emit(self, state, kind, payload):
        self._seq += 1
        ev = LifecycleEvent(seq=self._seq, state=state, kind=kind,
                            payload=payload, at=self._clock())
        self.events.append(ev)
        self.state = state
        return ev

    def journal_snapshot(self):
        """Append-only, immutable audit view (no UPDATE/DELETE)."""
        return tuple({"seq": e.seq, "state": e.state, "kind": e.kind,
                      "payload": dict(e.payload), "at": e.at} for e in self.events)

    # -- section 3: receive / validate / propose / preview / authorize -------
    def receive_signal(self, signal):
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if not isinstance(signal, dict) or not signal.get("id"):
            raise ValueError("signal requires an id")
        sid = signal["id"]
        # Idempotency / duplicate detection (section 4).
        if sid in self._seen_signals:
            self._emit("DUPLICATE_SIGNAL", "duplicate", {"signal_id": sid})
            return self.state
        self._seen_signals.add(sid)
        self._emit("SIGNAL_RECEIVED", "signal", {"signal_id": sid,
                  "direction": signal.get("direction"), "symbol": signal.get("symbol")})
        return self.state

    def validate_signal(self, signal, *, now=None):
        now = now if _finite(now) else self._clock()
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if self.state not in ("SIGNAL_RECEIVED", "IDLE"):
            # Re-validation is only meaningful right after receipt.
            pass
        # Quote freshness (section 4: stale quote detection).
        quote_at = signal.get("quote_timestamp") if isinstance(signal, dict) else None
        if not _finite(quote_at) or not (0 <= now - quote_at <= self.max_quote_age):
            self._emit("STALE_QUOTE", "stale_quote",
                       {"signal_id": signal.get("id"), "quote_at": quote_at, "now": now})
            return self.state
        # Signal validity / expiry.
        expires = signal.get("expiry") if isinstance(signal, dict) else None
        if not _finite(expires) or expires <= now:
            self._emit("SIGNAL_RECEIVED", "signal_expired", {"signal_id": signal.get("id")})
            return self.state
        self._emit("SIGNAL_VALIDATED", "validation", {"signal_id": signal.get("id")})
        return self.state

    def propose_entry(self, signal):
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if self.state != "SIGNAL_VALIDATED":
            raise ValueError("propose_entry requires SIGNAL_VALIDATED")
        entry = signal.get("proposed_entry")
        tp = signal.get("proposed_take_profit")
        sl = signal.get("proposed_stop_loss")
        if not (_finite(entry) and _finite(sl) and isinstance(tp, (list, tuple)) and tp):
            raise ValueError("invalid proposed levels")
        self._emit("ENTRY_PROPOSED", "proposed_entry",
                   {"entry": entry, "tp": list(tp), "sl": sl,
                    "symbol": signal.get("symbol"), "side": signal.get("direction")})
        return self.state

    def preview_order(self, *, symbol, side, lots, sl, tp, price, quote_at, now=None):
        now = now if _finite(now) else self._clock()
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if self.state != "ENTRY_PROPOSED":
            raise ValueError("preview_order requires ENTRY_PROPOSED")
        if not (_finite(lots) and lots > 0 and _finite(price) and _finite(sl)
                and isinstance(tp, (list, tuple)) and tp):
            raise ValueError("invalid order preview")
        if not (0 <= now - quote_at <= self.max_quote_age):
            self._emit("STALE_QUOTE", "stale_quote", {"symbol": symbol})
            return self.state
        self._emit("ORDER_PREVIEW", "preview",
                   {"symbol": symbol, "side": side, "lots": lots, "sl": sl,
                    "tp": list(tp), "price": price, "quote_at": quote_at})
        return self.state

    def record_authorization(self, *, authorized_by, policy_hash, now=None):
        now = now if _finite(now) else self._clock()
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if self.state != "ORDER_PREVIEW":
            raise ValueError("record_authorization requires ORDER_PREVIEW")
        # Explicit authorization event (section 3.7). Never auto-derived.
        self._emit("AUTHORIZATION_RECORDED", "authorization",
                   {"authorized_by": authorized_by, "policy_hash": policy_hash,
                    "confirmed": True, "at": now})
        return self.state

    def record_audit(self, request):
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if self.state != "AUTHORIZATION_RECORDED":
            raise ValueError("record_audit requires AUTHORIZATION_RECORDED")
        # Durable audit-journal record of the proposed request (section 3.8).
        request_hash = _digest(request)
        self.intent_id = request_hash
        self._emit("AUDIT_RECORDED", "audit", {"intent_id": request_hash,
                   "request_hash": request_hash, "request": dict(request)})
        return self.state

    # -- section 4: submission + automatic-management events ----------------
    def submit_simulated(self, request):
        """Submit a *simulated* request to the code-owned simulator only.

        No real broker is contacted. The simulated outcome is classified into the
        explicit vocabulary; a partial or unknown outcome is never reported as a
        complete fill and triggers no automatic resubmission.
        """
        if self.halted:
            self._emit("EMERGENCY_HALT", "halt", {"detail": "halted"})
            return self.state
        if self.state != "AUDIT_RECORDED":
            raise ValueError("submit_simulated requires AUDIT_RECORDED")
        intent_id = self.intent_id or _digest(request)
        request_hash = _digest(request)
        self._emit("SUBMITTED", "submitted", {"intent_id": intent_id,
                   "request_hash": request_hash, "simulation_only": True,
                   "broker_submitted": False})
        ack = None
        if self._broker is not None:
            ack = self._broker(request, intent_id, request_hash)
        expected = request.get("lots")
        outcome = classify_outcome(ack, intent_id, request_hash, expected)
        detail = {"intent_id": intent_id, "outcome_state": outcome,
                  "simulation_only": True, "broker_submitted": False}
        if outcome == "FILLED":
            self._emit("FILLED", "fill", detail)
        elif outcome == "REJECTED":
            self._emit("REJECTED", "reject", detail)
        elif outcome == "PARTIALLY_FILLED":
            # Partial fills are not complete; latch into reconciliation, no retry.
            self._emit("RECONCILIATION_REQUIRED", "partial", detail)
        else:
            self._emit("RECONCILIATION_REQUIRED", "unknown", detail)
        return self.state

    def tp1_reached(self, *, price=None):
        if self.halted:
            return self.state
        self._emit("TP1_REACHED", "tp1", {"price": price})
        return self.state

    def stop_loss_reached(self, *, price=None):
        if self.halted:
            return self.state
        self._emit("STOP_LOSS_REACHED", "stop_loss", {"price": price})
        return self.state

    def request_closure(self, *, ticket=None):
        if self.halted:
            return self.state
        self._emit("CLOSURE_REQUESTED", "closure_request", {"ticket": ticket})
        return self.state

    def position_closed(self, *, ticket=None, realized=None):
        if self.halted:
            return self.state
        self._emit("POSITION_CLOSED", "closed", {"ticket": ticket, "realized": realized})
        return self.state

    def broker_disconnected(self):
        # No automatic resubmission; remains in the disconnected/uncertain state.
        self._emit("BROKER_DISCONNECTED", "disconnect", {})
        return self.state

    def emergency_halt(self):
        self.halted = True
        self._emit("EMERGENCY_HALT", "halt", {"detail": "operator stop"})
        return self.state

    def reconciliation_required(self, *, reason):
        self._emit("RECONCILIATION_REQUIRED", "reconcile", {"reason": reason})
        return self.state

    # -- helpers ----------------------------------------------------------
    def can_auto_resubmit(self):
        """Always False. The architecture never automatically resubmits."""
        return False

    def is_terminal_or_uncertain(self):
        return self.state in (HALT_STATES | UNCERTAIN_STATES)
