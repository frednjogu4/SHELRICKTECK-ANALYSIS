/** Execution-status transparency (Execution Architecture Review, section 2).
 *
 * Computes an accurate, transparent status label from independently-verified facts.
 * It NEVER claims availability unless verified, and never represents a simulated
 * fill as a real broker execution. Pure function: no network, credentials or I/O.
 *
 * This is a read-only presentation layer that sits beside the code-owned
 * RELEASE_POLICY / BROKER_SCOPE guards; it cannot authorize anything.
 */

export const EXEC_STATUS = Object.freeze([
  'ANALYSIS_ONLY',
  'SIMULATED',
  'BROKER_CONNECTED',
  'EXECUTION_UNAVAILABLE',
  'EXECUTION_AUTHORIZATION_REQUIRED',
]);

/**
 * @param {object} args
 * @param {object} args.release  Canonical RELEASE_POLICY (executionAvailable, code, reason).
 * @param {object} [args.verified] Independently-verified broker facts.
 * @param {boolean} [args.halted]  Whether an emergency stop is latched.
 * @returns {{status:string,code:string,halted:boolean,broker_connected:boolean,simulated_only:boolean,reason?:string}}
 */
export function computeExecutionStatus({ release, verified = {}, halted = false } = {}) {
  if (!release || release.executionAvailable !== true) {
    return {
      status: 'EXECUTION_UNAVAILABLE',
      code: (release && release.code) || 'RELEASE_EXECUTION_UNAVAILABLE',
      reason: release && release.reason,
      halted,
      broker_connected: false,
      simulated_only: false,
    };
  }
  const v = verified || {};
  const brokerVerified =
    v.broker_connected === true &&
    v.financial_transactions === true &&
    v.mode === 'demo' &&
    v.adapter_present === true &&
    v.fresh === true &&
    v.authenticated === true;
  if (brokerVerified) {
    return {
      status: v.authorized ? 'BROKER_CONNECTED' : 'EXECUTION_AUTHORIZATION_REQUIRED',
      code: v.authorized ? 'BROKER_VERIFIED' : 'BROKER_VERIFIED_AUTHORIZATION_REQUIRED',
      halted,
      broker_connected: true,
      simulated_only: false,
    };
  }
  if (v.simulator_only === true) {
    return { status: 'SIMULATED', code: 'OFFLINE_SIMULATOR_ONLY', halted, broker_connected: false, simulated_only: true };
  }
  return { status: 'ANALYSIS_ONLY', code: 'ANALYSIS_ONLY_NO_BROKER', halted, broker_connected: false, simulated_only: false };
}

/** Frontend guard: never paint a "connected / execution available" state from a
 *  UI toggle, storage flag, query string or account permission. */
export function isExecutionAvailableClaimVerified(status) {
  return status === 'BROKER_CONNECTED' && status.broker_connected === true;
}
