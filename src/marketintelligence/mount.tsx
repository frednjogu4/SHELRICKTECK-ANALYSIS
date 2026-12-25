import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Workspace } from './Workspace.tsx';
import { sharedWorkspaceStore } from './store.ts';
import { installWorkspaceStyles } from './styles.ts';

export function mountWorkspace(root: HTMLElement, prefix: string, active = true): { dispose(): void; setActive(value: boolean): void } {
  installWorkspaceStyles(root.ownerDocument);
  const react: Root = createRoot(root), store = sharedWorkspaceStore();
  const render = (value: boolean) => flushSync(() => react.render(React.createElement(Workspace, { store, prefix, active: value })));
  render(active);
  return { dispose: () => react.unmount(), setActive: render };
}
