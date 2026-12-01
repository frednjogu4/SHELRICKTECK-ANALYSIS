/* Read-only workflow projection. No state authorizes execution. Emergency is dominant. */
export const SNIPER_STATES=Object.freeze(['DISCONNECTED','AUTHENTICATING','CONNECTED_DEMO','SCANNING','SETUP_DETECTED','AWAITING_CONFIRMATION','VALIDATING','READY_FOR_MANUAL_REVIEW','EXECUTION_DISABLED','REJECTED','EXPIRED','EMERGENCY_STOP']);
export function sniperWorkflow({emergency=false,evidence={},scanning=false,setup=false,reviewRequested=false,validating=false,validation=null}={}){
 let state;
 if(emergency)state='EMERGENCY_STOP';
 else if(evidence.code==='AUTHENTICATING')state='AUTHENTICATING';
 else if(/EXPIRED/.test(evidence.code||''))state='EXPIRED';
 else if(!evidence.authenticated)state='DISCONNECTED';
 else if(evidence.environment!=='demo')state='EXECUTION_DISABLED';
 else if(validating)state='VALIDATING';
 else if(validation?.rejected)state='REJECTED';
 else if(reviewRequested&&validation?.complete)state='READY_FOR_MANUAL_REVIEW';
 else if(reviewRequested)state='AWAITING_CONFIRMATION';
 else if(setup)state='SETUP_DETECTED';
 else if(scanning)state='SCANNING';
 else state='CONNECTED_DEMO';
 return {state,executionState:'EXECUTION_DISABLED',entryAuthorized:false,autoCloseAuthorized:false,reason:evidence.code||'No broker verification'};
}
