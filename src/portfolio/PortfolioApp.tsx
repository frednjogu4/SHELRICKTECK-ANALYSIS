/* Trading & Portfolio — one page of the centre, bound to the shared store and the single execution store. */
import { Component, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import type { ManualSnapshot, ManualStore } from '../manual/store.ts';
import { Review } from '../manual/components/Review.tsx';
import type { PortfolioStore } from './store.ts';
import { ContextBar, type Hooks } from './components/common.tsx';
import { makeExec } from './components/exec.ts';
import { Overview } from './components/Overview.tsx';
import { Positions } from './components/Positions.tsx';
import { Orders } from './components/Orders.tsx';
import { History } from './components/History.tsx';
import { Risk } from './components/Risk.tsx';
import { Analytics } from './components/Analytics.tsx';
import { Accounts } from './components/Accounts.tsx';

export type PageId = 'overview' | 'positions' | 'orders' | 'history' | 'risk' | 'analytics' | 'accounts';
export const PAGES: readonly PageId[] = ['overview', 'positions', 'orders', 'history', 'risk', 'analytics', 'accounts'];

const noSub = () => () => undefined;
const noSnap = (): ManualSnapshot | null => null;

class Boundary extends Component<{ children: ReactNode }, { error: string }> {
  override state = { error: '' };
  static getDerivedStateFromError(e: unknown) { return { error: String((e as Error)?.message ?? e).slice(0, 200) }; }
  override componentDidCatch(_e: unknown, _i: ErrorInfo) { /* shown below; the rest of the app keeps running */ }
  override render() { return this.state.error ? <div className="pf-empty" role="alert"><b>This page failed to render.</b> {this.state.error}</div> : this.props.children; }
}

export interface Owner { readonly get: () => PageId | null; readonly set: (p: PageId) => void }

export function PortfolioPage({ page, store, exec, hooks, owner }: { page: PageId; store: PortfolioStore; exec: ManualStore | null; hooks: Hooks; owner: Owner }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const execSnap = useSyncExternalStore(exec ? exec.subscribe : noSub, exec ? exec.getSnapshot : noSnap, exec ? exec.getSnapshot : noSnap);
  const ex = makeExec(exec, execSnap, () => owner.set(page));
  return (
    <div className="pf" data-pf-page={page}>
      <ContextBar snap={snap} store={store} />
      <Boundary>
        {page === 'overview' ? <Overview snap={snap} hooks={hooks} />
          : page === 'positions' ? <Positions snap={snap} exec={ex} hooks={hooks} />
            : page === 'orders' ? <Orders snap={snap} exec={ex} />
              : page === 'history' ? <History snap={snap} store={store} />
                : page === 'risk' ? <Risk snap={snap} />
                  : page === 'analytics' ? <Analytics snap={snap} />
                    : <Accounts snap={snap} store={store} hooks={hooks} />}
      </Boundary>
      {exec && execSnap?.flow && owner.get() === page ? <Review store={exec} snap={execSnap} /> : null}
    </div>
  );
}
