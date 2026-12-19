import { createSignalLease, signalLeaseState, entryTimeText } from './signallease.js';

const SCANNER_SETTINGS_KEY = 'shelricktech-market-scanner-settings-v1';
const SCANNER_SETTINGS_EVENT = 'shelricktech:scanner-settings-change';
const DEFAULT_SCANNER_SETTINGS = Object.freeze({
  automation: Object.freeze({ autoScan: true, autoDetect: true, notifications: false, history: true, marketAlerts: false }),
  intervalSec: 90
});
const VALID_SCAN_INTERVALS = [90, 120, 300, 600];

function readScannerSettings(win) {
  try {
    const raw = JSON.parse(win.localStorage.getItem(SCANNER_SETTINGS_KEY) || '{}');
    const saved = raw && typeof raw === 'object' ? raw : {};
    const automation = saved.automation && typeof saved.automation === 'object' ? saved.automation : {};
    return {
      ...saved,
      automation: Object.fromEntries(Object.keys(DEFAULT_SCANNER_SETTINGS.automation).map(key => [
        key, typeof automation[key] === 'boolean' ? automation[key] : DEFAULT_SCANNER_SETTINGS.automation[key]
      ])),
      intervalSec: VALID_SCAN_INTERVALS.includes(saved.intervalSec) ? saved.intervalSec : DEFAULT_SCANNER_SETTINGS.intervalSec
    };
  } catch {
    return { automation: { ...DEFAULT_SCANNER_SETTINGS.automation }, intervalSec: DEFAULT_SCANNER_SETTINGS.intervalSec };
  }
}

function saveScannerSettings(win, settings) {
  try {
    const current = JSON.parse(win.localStorage.getItem(SCANNER_SETTINGS_KEY) || '{}');
    const safeCurrent = current && typeof current === 'object' ? current : {};
    const next = {
      ...safeCurrent,
      automation: { ...settings.automation },
      intervalSec: VALID_SCAN_INTERVALS.includes(settings.intervalSec) ? settings.intervalSec : 90
    };
    win.localStorage.setItem(SCANNER_SETTINGS_KEY, JSON.stringify(next));
    win.dispatchEvent(new win.CustomEvent(SCANNER_SETTINGS_EVENT, { detail: {
      automation: next.automation, intervalSec: next.intervalSec
    } }));
    return true;
  } catch {
    return false;
  }
}

// DOM-only views. No provider credentials, generated quotes or order endpoints.
export function renderCommandSignals(container, readings=[], nowMs=Date.now()) {
  if(!container)return;
  container.replaceChildren();
  for(const reading of readings.slice(0,6)) {
    const lease=createSignalLease(reading),status=signalLeaseState(lease,{nowMs});
    const card=container.ownerDocument.createElement('article');card.className='command-signal';
    const title=container.ownerDocument.createElement('b');
    title.textContent=`${lease.symbol} · ${lease.direction||'WAIT'} — ${lease.strength==null?'—':lease.strength+'%'} — ${lease.timeframe}`;
    const time=container.ownerDocument.createElement('div');time.className='tiny muted';
    time.textContent=`Entry Time: ${entryTimeText(lease.generatedAtMs)}`;
    const remaining=container.ownerDocument.createElement('div');remaining.className='tiny mono';
    remaining.textContent=`${status.status} · ${status.countdown} · ${lease.source||'Source unknown'}`;
    const note=container.ownerDocument.createElement('div');note.className='tiny faint';note.textContent=status.reason;
    card.append(title,time,remaining,note);container.append(card);
  }
  if(!container.childElementCount)container.textContent='No current signal scan. Open Signal Analyzer to refresh; no direction is inferred from the chart.';
}

export function initSettingsPanels(doc=document) {
  const root=doc.getElementById('view-settings'),nav=doc.getElementById('settingsSubnav');
  if(!root||!nav)return null;
  const win=doc.defaultView;
  const grid=root.querySelector('.split.rev > .grid');
  if(!grid)return null;

  let automationCard=doc.getElementById('settingsAutomationCard');
  if(!automationCard) {
    automationCard=doc.createElement('section');
    automationCard.className='card';
    automationCard.id='settingsAutomationCard';
    automationCard.setAttribute('aria-labelledby','settingsAutomationTitle');
    automationCard.innerHTML=`
      <div class="card-head"><div><h3 id="settingsAutomationTitle">Market scanning &amp; automation</h3><div class="sub">Central controls for the existing read-only Market Scanner.</div></div><span class="badge neutral">ANALYSIS ONLY</span></div>
      <div class="grid c2" style="gap:12px">
        <label class="field"><span>Automatic scan interval</span><select class="input" data-scanner-setting="intervalSec"><option value="90">90 seconds</option><option value="120">2 minutes</option><option value="300">5 minutes</option><option value="600">10 minutes</option></select></label>
        <div class="field"><span>Scanner runtime</span><p class="hint">Automatic scanning runs only while the Market Scanner view is active. Leaving the view pauses its timer.</p></div>
      </div>
      <div class="grid c2" style="gap:8px" data-scanner-automation>
        <label class="set-row"><span><b>Automatic market scanning</b><small class="d">Refresh the existing market scan on its supported interval.</small></span><input type="checkbox" data-scanner-setting="autoScan"></label>
        <label class="set-row"><span><b>Automatic signal detection</b><small class="d">Evaluate current scanner readings using the existing analysis engine.</small></span><input type="checkbox" data-scanner-setting="autoDetect"></label>
        <label class="set-row"><span><b>Signal notifications</b><small class="d">Notify about newly recorded STRONG or VALID analysis results.</small></span><input type="checkbox" data-scanner-setting="notifications"></label>
        <label class="set-row"><span><b>Signal history</b><small class="d">Keep the scanner's local analysis history.</small></span><input type="checkbox" data-scanner-setting="history"></label>
        <label class="set-row"><span><b>Market condition alerts</b><small class="d">Notify about volatility, news stand-aside windows and feed loss.</small></span><input type="checkbox" data-scanner-setting="marketAlerts"></label>
      </div>
      <div class="section-gap">
        <h4 style="font-size:13px;margin-bottom:8px">Timeframe coverage</h4>
        <div class="row wrap" style="gap:7px">
          <span class="badge neutral">1D · supported</span><span class="badge neutral">4H · supported</span><span class="badge neutral">1H · supported</span><span class="badge neutral">15M · supported</span><span class="badge neutral">5M · supported</span><span class="badge neutral">1M · engine input</span><span class="badge gray">2H · not implemented</span>
        </div>
        <p class="hint">The current scanner does not calculate an independent 2H signal. It is shown as unavailable rather than inferred or fabricated. Timeframe signals may disagree; the existing engine's WAIT and data-quality checks remain authoritative.</p>
      </div>
      <div class="notice warn section-gap">
        <div><b>Paper simulation only.</b> Automatic simulated BUY/SELL entry and automatic simulated SL/TP closure are not enabled by these settings. The existing Replay Lab is a fixed synthetic scenario and requires its own explicit review and confirmation for each run. Dollar target presets in that lab do not represent live-market profit.</div>
      </div>
      <p class="hint" data-scanner-save-status role="status" aria-live="polite">Settings are stored on this device and applied to the Market Scanner.</p>
      <p class="hint">Technical BUY / SELL / WAIT readings, setup scores and confidence are analysis outputs—not a probability of profit. SL/TP values are analytical references only; this panel never places, modifies or closes financial orders.</p>
    `;
    grid.append(automationCard);
  }

  if(!nav.querySelector('[data-set-jump="settingsAutomationCard"]')) {
    const b=doc.createElement('button');b.type='button';b.className='chip';b.dataset.setJump='settingsAutomationCard';b.textContent='Market automation';nav.append(b);
  }

  const cards=Array.from(root.querySelectorAll('.split > .grid > .card'));
  const map={Appearance:'settingsBrandCard','AI engines':'settingsAiCard',Data:'settingsDataCard',About:'buildDiagnostics'};
  for(const card of cards) {
    const title=card.querySelector('h3')?.textContent.trim();
    card.dataset.settingsPanel=map[title]||card.id||'buildDiagnostics';
  }
  for(const [id,label] of [['settingsAiCard','AI engines'],['settingsDataCard','Data & journal']]) {
    if(!nav.querySelector(`[data-set-jump="${id}"]`)) {
      const b=doc.createElement('button');b.type='button';b.className='chip';b.dataset.setJump=id;b.textContent=label;nav.append(b);
    }
  }

  let settings=readScannerSettings(win);
  const interval=automationCard.querySelector('[data-scanner-setting="intervalSec"]');
  interval.value=String(settings.intervalSec);
  for(const [key,value] of Object.entries(settings.automation)) {
    const input=automationCard.querySelector(`[data-scanner-setting="${key}"]`);
    if(input)input.checked=value;
  }
  const update=()=>{
    settings={
      ...settings,
      intervalSec:Number(interval.value),
      automation:Object.fromEntries(Object.keys(DEFAULT_SCANNER_SETTINGS.automation).map(key=>[
        key,!!automationCard.querySelector(`[data-scanner-setting="${key}"]`)?.checked
      ]))
    };
    const ok=saveScannerSettings(win,settings);
    const status=automationCard.querySelector('[data-scanner-save-status]');
    if(status)status.textContent=ok?'Saved on this device · Market Scanner settings updated.':'Could not save settings in this browser; changes may not persist.';
  };
  automationCard.querySelectorAll('[data-scanner-setting]').forEach(input=>input.addEventListener('change',update));

  const select=id=>{
    if(!cards.some(c=>c.dataset.settingsPanel===id))return false;
    for(const card of cards)card.hidden=card.dataset.settingsPanel!==id;
    for(const b of nav.querySelectorAll('[data-set-jump]')) {
      const active=b.dataset.setJump===id;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
    }
    return true;
  };
  nav.addEventListener('click',event=>{
    const button=event.target.closest('[data-set-jump]');
    if(button)select(button.dataset.setJump);
  });
  root.classList.add('settings-panel-mode');
  select(nav.querySelector('.active')?.dataset.setJump||'settingsConnections');
  return {select};
}
