import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CommandApp } from './ui.tsx';
import { CommandStore, type CommandStoreDeps } from './store.ts';
import { COMMAND_CSS } from './styles.ts';

export interface SniperCommandController {start():void;refresh():void;dispose():void;store:CommandStore}
export function mountSniperCommand(root:HTMLElement,deps:CommandStoreDeps):SniperCommandController {
  const doc=root.ownerDocument;
  if(!doc.getElementById('sniper-command-style')){const style=doc.createElement('style');style.id='sniper-command-style';style.textContent=COMMAND_CSS;doc.head.appendChild(style);}
  const store=new CommandStore(deps);const react:Root=createRoot(root);let disposed=false;
  flushSync(()=>react.render(<CommandApp store={store}/>));
  const host=root.closest('#view-automation');if(host)host.setAttribute('data-sniper-command','1');
  return {store,start:()=>{if(!disposed)store.start();},refresh:()=>{if(!disposed){store.scanner.refresh();void store.health();}},dispose:()=>{if(disposed)return;disposed=true;store.dispose();react.unmount();host?.removeAttribute('data-sniper-command');}};
}
