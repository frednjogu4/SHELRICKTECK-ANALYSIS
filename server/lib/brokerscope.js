/** Code-owned account-verification release. No storage/env/query flag can open it. */
export const BROKER_SCOPE = Object.freeze({broker:'EXNESS',derivConnectivity:true,financialTransactions:false,
  accountModes:Object.freeze(['real','demo']),sessionContract:'exness-readonly-session-v1',sessionConsent:'EXNESS_READ_ONLY_SESSION'});
export function assertDerivConnectivity(){
  if(!BROKER_SCOPE.derivConnectivity)throw Object.assign(new Error('Deriv connectivity is DISABLED. This release is Exness account verification only.'),{code:'DERIV_CONNECTIVITY_DISABLED'});
}
