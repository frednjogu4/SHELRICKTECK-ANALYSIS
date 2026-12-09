/** Public release metadata only. No environment, account, token, or arbitrary manifest fields. */
export function projectBuildIdentity(value){
 const v=value||{};
 const valid=typeof v.id==='string'&&/^(?:b[0-9a-f]{12}|v2-[0-9a-f]{16})$/.test(v.id)
  &&typeof v.version==='string'&&/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(v.version)
  &&typeof v.git==='string'&&/^[0-9a-f]{7,40}$/i.test(v.git)
  &&typeof v.builtAt==='string'&&v.builtAt.length<=40&&/^\d{4}-\d{2}-\d{2}T/.test(v.builtAt)&&Number.isFinite(Date.parse(v.builtAt));
 return valid?{status:'AVAILABLE',id:v.id,version:v.version,git:v.git.toLowerCase(),builtAt:v.builtAt,timestampBasis:'SOURCE_COMMIT_TIME'}
  :{status:'UNAVAILABLE',id:null,version:null,git:null,builtAt:null,timestampBasis:'UNKNOWN'};
}
