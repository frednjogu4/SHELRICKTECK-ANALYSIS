import { createSignalLease, signalLeaseState, entryTimeText } from './signallease.js';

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
  const select=id=>{
    if(!cards.some(c=>c.dataset.settingsPanel===id))return false;
    for(const card of cards)card.hidden=card.dataset.settingsPanel!==id;
    for(const b of nav.querySelectorAll('[data-set-jump]')) {
      const active=b.dataset.setJump===id;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
    }
    return true;
  };
  root.classList.add('settings-panel-mode');
  select(nav.querySelector('.active')?.dataset.setJump||'settingsConnections');
  return {select};
}
