/** One binding policy for local and Render runtimes. Never accepts a URL as PORT. */
export function listenAddress(env=process.env,{cloud=false}={}){
 const raw=env.PORT===undefined?(cloud?'10000':'4100'):String(env.PORT);
 if(!/^\d{1,5}$/.test(raw)||Number(raw)<1||Number(raw)>65535)throw Error('INVALID_SERVER_PORT');
 return {host:cloud?'0.0.0.0':String(env.HOST||'127.0.0.1'),port:Number(raw)};
}
