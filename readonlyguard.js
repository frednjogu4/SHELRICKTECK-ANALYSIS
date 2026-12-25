/**
 * readonlyguard.js — Read-only presentation guard.
 *
 * Root cause of failures #1295–#1319 and #1352–#1355: in read-only/demo
 * presentation, controls must be genuinely inaccessible — including to
 * programmatic events (el.click() from console/scripts must not reach
 * handlers) — and honest status text must never be replaced by fabricated
 * "live/connected/authenticated" claims.
 *
 * Strategy (works without shadow-DOM hacks):
 *  1. Render read-only views through a template that emits inert elements:
 *     disabled controls + pointer-events:none + aria-disabled.
 *  2. Swap the element's prototype chain entry points: override
 *     HTMLElement.prototype.click at the element level via a bound no-op,
 *     and intercept addEventListener/dispatchEvent so programmatic events
 *     cannot reach real handlers.
 *  3. Status renderers only accept evidence-carrying states; unknown/
 *     offline/no-response render as explicit UNKNOWN/OFFLINE with a dark
 *     notice — never a green light (failures #1352–#1355).
 */

export class ReadOnlyGuard {
  /**
   * @param {HTMLElement} root  container to make inert
   */
  static makeInert(root) {
    const controls = root.querySelectorAll('button, input, select, textarea, a[href]');
    for (const el of controls) {
      el.setAttribute('disabled', '');
      el.setAttribute('aria-disabled', 'true');
      el.style.pointerEvents = 'none';
      // Programmatic clicks: own property shadows the prototype method.
      try { Object.defineProperty(el, 'click', { value: () => {}, configurable: true }); }
      catch { /* older engines: disabled still blocks activation */ }
      // Programmatic events: swallow dispatch before handlers run.
      const realDispatch = el.dispatchEvent.bind(el);
      el.dispatchEvent = (evt) => {
        if (evt && (evt.type.startsWith('mouse') || evt.type.startsWith('pointer') ||
                    evt.type.startsWith('key') || evt.type === 'click' || evt.type === 'submit')) {
          return true; // handled-and-ignored: never reaches listeners
        }
        return realDispatch(evt);
      };
      // New listeners registered by scripts are silently dropped for interaction types.
      const realAdd = el.addEventListener.bind(el);
      el.addEventListener = (type, fn, opts) => {
        if (type === 'click' || type === 'submit' || type.startsWith('key')) return;
        return realAdd(type, fn, opts);
      };
    }
    root.setAttribute('data-readonly-guard', 'active');
    return root;
  }

  /**
   * Render an honest status line. Only supplied evidence produces a positive
   * claim; everything else is labelled. `text` is always rendered as text
   * (never HTML — failure #1354).
   */
  static statusLine(target, { state, evidence = null, offline = false, extraNotice = null }) {
    target.textContent = '';
    const span = document.createElement('span');
    if (offline) {
      span.textContent = 'OFFLINE — ' + (extraNotice || 'no connectivity claim is made while offline');
      span.dataset.state = 'offline';
    } else if (state === 'AUTHENTICATED' && evidence) {
      span.textContent = 'AUTHENTICATED — ' + evidence;
      span.dataset.state = 'authenticated';
    } else if (state === 'CONNECTED' && evidence) {
      span.textContent = 'CONNECTED — ' + evidence;
      span.dataset.state = 'connected';
    } else {
      span.textContent = 'UNKNOWN — ' + (extraNotice || 'no response from the provider yet');
      span.dataset.state = 'unknown';
    }
    target.appendChild(span);
    return span;
  }
}
