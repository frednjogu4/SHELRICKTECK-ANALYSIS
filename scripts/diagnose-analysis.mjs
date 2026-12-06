// Read-only, unauthenticated local diagnostics. No session minting, credentials,
// broker calls, STOP actions, provider probes or configuration changes.
import { performance } from 'node:perf_hooks';
import { platform, release } from 'node:os';
const report = {
  scope: 'Linux sandbox observations only; not owner Windows or deployed Cloudflare acceptance.',
  runtime: { platform: platform(), kernel: release(), node: process.version },
  optionalMissingInDiagnosticShell: {}, observations: [],
  providerLastSuccessfulMarketDataTimestamp: null,
  providerStatus: 'UNKNOWN: health catalogue counts and HTTP success are not provider connectivity evidence.',
  brokerIdentity: 'UNKNOWN: private diagnostics are not bypassed.',
  emergencyStop: 'UNKNOWN: protected state is not read without authorization.',
  staging: { status: 'NOT_PROBED', reason: 'This diagnostic intentionally probes loopback only. Sandbox network policy does not permit the staging/provider hosts.' }
};
for (const [purpose,names] of Object.entries({
  optionalAI: ['ANTHROPIC_API_KEY','OPENAI_API_KEY','PERPLEXITY_API_KEY'],
  optionalBrokerSession: ['DERIV_APP_ID','DERIV_API_TOKEN'],
  localInstallation: ['AURUM_LOCAL_API_TOKEN','AURUM_BRIDGE_TOKEN','MT5_PATH'],
  optionalCloudStorage: ['VITE_SUPABASE_URL','VITE_SUPABASE_ANON_KEY']
})) report.optionalMissingInDiagnosticShell[purpose] = names.filter(name => !process.env[name]);
for (const [port,paths] of [[4180,['/build.json','/api/health','/api/sniper/loop']],
  [4100,['/build.json','/api/health','/api/sniper/loop','/api/deriv/health','/api/ctl/killswitch']],
  [8788,['/build.json','/app']],[8787,['/health']]]) {
  for (const path of paths) {
    const start=performance.now();
    const row={port,path,method:'GET',status:null,latencyMs:null};
    try {
      const response=await fetch(`http://127.0.0.1:${port}${path}`,{redirect:'error',signal:AbortSignal.timeout(3000)});
      row.status=response.status;
      const type=response.headers.get('content-type')||'';
      if(type.includes('application/json')){
        const data=await response.json();
        if(path==='/build.json') row.artifact={id:data.id??null,git:data.git??null,version:data.version??null};
        else if(path==='/api/health') row.health={ok:data.ok,bootId:data.build,runtime:data.runtime??'node-express',releasePolicy:data.release_policy,engines:data.engines,liveFeedLabel:data.live_feed,listedSymbols:data.symbols};
        else if(typeof data.error==='string' && /^[a-z_]{1,64}$/.test(data.error))row.errorCode=data.error;
      } else await response.body?.cancel();
    }catch{row.errorCode='UNREACHABLE_OR_TIMEOUT';}
    row.latencyMs=Number((performance.now()-start).toFixed(3));report.observations.push(row);
  }
}
console.log(JSON.stringify(report,null,2));
