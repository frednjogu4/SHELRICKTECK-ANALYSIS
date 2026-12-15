/* G. Notification centre: channels, categories, scope, rate limit, delivery log, demo mode. */
import { useState } from 'react';
import type { AssetClass, NotifyCategory } from '../types.ts';
import { ASSET_LABEL, CATEGORY_LABEL, NOTIFY_CATEGORIES, QUICK_MARKETS, TIMEFRAMES } from '../types.ts';
import type { AlertStore, AlertSnapshot } from '../store.ts';
import { Pills, timeText } from './bits.tsx';
import { Empty } from '../../command/components/ui.tsx';

export function NotificationCentre({ store, snap, now }: { store: AlertStore; snap: AlertSnapshot; now: number }) {
  const p = snap.prefs;
  const [perm, setPerm] = useState<string>('');
  const permission = perm || snap.permission;
  const ch = (k: keyof typeof p.channels, v: boolean) => store.setPrefs({ channels: { ...p.channels, [k]: v } });
  const cat = (c: NotifyCategory, v: boolean) => store.setPrefs({ categories: { ...p.categories, [c]: v } });
  const log = snap.deliveries.slice(0, 60);
  const sent24 = snap.deliveries.filter(d => now - d.at < 86_400_000);
  return (
    <div className="nix-form" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(320px,1fr))' }}>
      <section className="nix-box">
        <h3>Channels</h3>
        <label className="nix-check"><input type="checkbox" checked={p.channels.inApp} onChange={e => ch('inApp', e.target.checked)} /> In-app (pop-up and the Signal Notification Centre)</label>
        <label className="nix-check"><input type="checkbox" checked={p.channels.browser} disabled={permission === 'unsupported'} onChange={e => { if (e.target.checked && permission !== 'granted') { void store.enableBrowser().then(setPerm); } else ch('browser', e.target.checked); }} /> Browser notifications</label>
        <p className="sub">Browser permission: <b>{permission === 'granted' ? 'allowed' : permission === 'denied' ? 'blocked — change it in your browser site settings' : permission === 'unsupported' ? 'not supported by this browser' : 'not asked yet'}</b>.{permission === 'default' ? <> <button type="button" className="mcc-link" onClick={() => { void store.enableBrowser().then(setPerm); }}>Ask for permission</button></> : null}</p>
        <label className="nix-check"><input type="checkbox" checked={p.channels.sound} onChange={e => ch('sound', e.target.checked)} /> Sound (short chime)</label>
        <p className="sub">Email and Telegram are not offered: no authorised integration exists for them in this application. Notifications carry the market, the event and its source only — no account or personal details.</p>
        <div className="nix-frow"><button type="button" className="mcc-btn" disabled={snap.demo} onClick={() => store.testNotification()}>Send a test notification</button></div>
      </section>
      <section className="nix-box">
        <h3>Categories</h3>
        {NOTIFY_CATEGORIES.map(c => <label key={c} className="nix-check"><input type="checkbox" data-sac-cat={c} checked={p.categories[c]} onChange={e => cat(c, e.target.checked)} /> {CATEGORY_LABEL[c]}</label>)}
        <p className="sub">Entry, target, stop and withdrawal alerts of the Sniper monitor are sent by its existing notifier and follow these switches too.</p>
      </section>
      <section className="nix-box">
        <h3>Scope &amp; limits</h3>
        <Pills<AssetClass> label="Markets" all={QUICK_MARKETS} value={p.markets} onChange={v => store.setPrefs({ markets: v })} text={v => ASSET_LABEL[v]} />
        <Pills label="Timeframes" all={TIMEFRAMES} value={p.timeframes} onChange={v => store.setPrefs({ timeframes: v })} text={v => v} />
        <label className="nix-field"><span>At most per minute</span>
          <select className="mcc-input" aria-label="Notification rate limit" value={p.maxPerMinute} onChange={e => store.setPrefs({ maxPerMinute: Number(e.target.value) })}>{[1, 3, 6, 10, 20].map(n => <option key={n} value={n}>{n}</option>)}</select>
        </label>
        <p className="sub">An unchanged alert is never notified twice: each lifecycle event is delivered at most once, repeat scans of the same setup are refused as duplicates, and notifications beyond the rate limit are recorded as suppressed.</p>
        <label className="nix-field"><span>Rows per page</span>
          <select className="mcc-input" aria-label="Rows per page" value={p.pageSize} onChange={e => store.setPrefs({ pageSize: Number(e.target.value) })}>{[25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select>
        </label>
      </section>
      <section className="nix-box">
        <h3>Demonstration mode</h3>
        <label className="nix-check"><input type="checkbox" checked={p.demo} onChange={e => store.setPrefs({ demo: e.target.checked })} /> Show SAMPLE alerts from the demonstration engine</label>
        <p className="sub">Eight labelled scenarios (new, developing, confirmed, invalidated, expired, duplicate, stale data, disconnected engine) for checking the interface. Sample alerts are never stored with live alerts, never notified and never sent to Sniper Entry. Live alerts keep arriving in the background and reappear when you switch back.</p>
      </section>
      <section className="nix-box" style={{ gridColumn: '1 / -1' }}>
        <h3>Delivery log</h3>
        <p className="sub">{sent24.filter(d => d.status === 'delivered' || d.status === 'shown').length} delivered · {sent24.filter(d => d.status === 'pending').length} handed to the browser (display not confirmed) · {sent24.filter(d => d.status === 'failed').length} failed · {sent24.filter(d => d.status === 'suppressed').length} suppressed in the last 24 h. “Delivered” means this app showed or played it; browser notifications count as shown only when the browser confirms it.</p>
        {snap.demo ? <p className="sub">Hidden in demo mode.</p> : !log.length ? <Empty title="No notifications yet">Notifications are recorded here as they are sent.</Empty> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="nix-mini">
              <thead><tr><th scope="col">Time</th><th scope="col">Notification</th><th scope="col">Channel</th><th scope="col">Status</th></tr></thead>
              <tbody>{log.map(d => <tr key={d.id}><td>{timeText(d.at, true).slice(5)}</td><td>{d.title}</td><td>{d.channel === 'inApp' ? 'In-app' : d.channel === 'browser' ? 'Browser' : d.channel === 'sound' ? 'Sound' : d.channel}</td><td>{d.status}{d.failureReason ? ' — ' + d.failureReason : ''}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
