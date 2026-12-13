// Public full commit identity, supplied only by the reviewed deployment workflow.
// This does not replace the content-addressed asset build's source identity.
export function deploymentSha(env){
 const value=env?.AURUM_DEPLOY_SHA;
 return typeof value==='string'&&/^[a-f0-9]{40}$/.test(value)?value:null;
}
