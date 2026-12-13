const lifetimes = new WeakMap();
/** Captured DOM ownership for an async read task, not a connection/permission.
 * Hidden tabs/views retain ownership; replaced/detached/closed documents do not.
 * pagehide revokes outstanding work even when the document enters BFCache;
 * pageshow permits new tasks, never revives old leases. One listener pair/doc. */
export function captureViewLease(id, doc = globalThis.document) {
  const host = doc?.getElementById(id), win = doc?.defaultView;
  let lifetime = doc && lifetimes.get(doc);
  if (win && !lifetime) {
    lifetime = { generation: 0, active: true };
    lifetimes.set(doc, lifetime);
    win.addEventListener('pagehide', () => { lifetime.generation++; lifetime.active = false; });
    win.addEventListener('pageshow', () => { lifetime.active = true; });
  }
  const generation = lifetime?.generation;
  return () => {
    try {
      return !!host && !!win && lifetime.active && lifetime.generation === generation
        && win.document === doc && host.isConnected && doc.getElementById(id) === host;
    } catch { return false; }
  };
}
