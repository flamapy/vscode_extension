import * as pluginApi from '@flamapy/ide-plugin-api';
import type { SidebarPanelDescriptor, ViewDescriptor } from '@flamapy/ide-plugin-api';
import * as React from 'react';
import { Component, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import * as ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import * as jsxRuntime from 'react/jsx-runtime';

import type { FromPlugins, ToPlugins } from '../shared/plugins';
import { useDarkClass } from './dark';
import { startPluginHost, type PluginHost } from './pluginHost';

// The tab with the plugins of the web IDE: their views, side panels and the rest.

// What the plugins import: the import map of the page leads to files that read it here.
(globalThis as Record<string, unknown>).__flamapyShared = { react: React, reactDom: ReactDOM, jsxRuntime, pluginApi };

declare function acquireVsCodeApi(): { postMessage(message: FromPlugins): void };
const vscode = acquireVsCodeApi();
const post = (message: FromPlugins) => vscode.postMessage(message);

/** A plugin that fails does not take the others with it. */
class Safe extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? <Message text={`The plugin failed: ${this.state.error.message}`} /> : this.props.children;
  }
}

const Message = ({ text }: { text: string }) => <p role="status" className="m-auto p-8 text-center opacity-80">{text}</p>;

/** The view, when it can be open: most ask for a valid model. */
function View({ view, host }: { view: ViewDescriptor; host: PluginHost }) {
  const [problem, setProblem] = useState<string | null>('Opening…');
  useEffect(() => {
    let current = true;
    let isOpen = false;
    const check = async () => {
      if (isOpen) return; // it knows what to do while the text has errors
      const gate: { ok: boolean; message?: string } = await Promise.resolve(view.onBeforeOpen?.() ?? { ok: true }).catch((error: Error) => ({ ok: false, message: error.message }));
      if (!current || isOpen) return;
      isOpen = gate.ok;
      setProblem(gate.ok ? null : gate.message ?? 'This view cannot be open now.');
    };
    void check();
    const subscription = host.analysis.onValidationChange(() => void check());
    return () => {
      current = false;
      subscription.dispose();
    };
  }, [view, host]);
  return problem === null ? <Contribution component={view.component} /> : <Message text={problem} />;
}

const Contribution = ({ component: Content }: { component: ComponentType }) => <Safe><Content /></Safe>;

function Plugins({ host, first }: { host: PluginHost; first?: string }) {
  const { stores, delegates } = host.workbench;
  const views = useSyncExternalStore(stores.views.subscribe, stores.views.getSnapshot);
  const panels = useSyncExternalStore(stores.sidebarPanels.subscribe, stores.sidebarPanels.getSnapshot);
  const statusItems = useSyncExternalStore(stores.statusBarItems.subscribe, stores.statusBarItems.getSnapshot);
  useSyncExternalStore(stores.operations.subscribe, stores.operations.getSnapshot);
  useSyncExternalStore(stores.menuItems.subscribe, stores.menuItems.getSnapshot);
  useSyncExternalStore(stores.toolbarMenus.subscribe, stores.toolbarMenus.getSnapshot);
  const [chosen, setChosen] = useState<string | undefined>(first);
  const [openPanel, setOpenPanel] = useState<string | null>(null);
  const [modal, setModal] = useState<{ render(close: () => void): ReactNode } | null>(null);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [isLoading, setLoading] = useState(true);

  const active = views.find(({ id }) => id === chosen) ?? views.find(({ dynamic }) => !dynamic);
  const activeId = active?.id ?? null;
  useEffect(() => {
    delegates.setActiveView = setChosen;
    delegates.getActiveView = () => activeId;
    delegates.showSidebarPanel = setOpenPanel;
    delegates.openModal = (render) => setModal({ render });
  }, [delegates, activeId]);
  useEffect(() => {
    host.workbench.notifyActiveViewChanged(activeId);
    if (active?.keepMounted) setKept((before) => new Set([...before, active.id]));
  }, [host, active, activeId]);
  useEffect(() => {
    const receive = ({ data }: MessageEvent<ToPlugins>) => {
      if (data.type === 'openView') setChosen(data.view);
    };
    window.addEventListener('message', receive);
    const timer = setTimeout(() => setLoading(false), 3000);
    return () => {
      window.removeEventListener('message', receive);
      clearTimeout(timer);
    };
  }, []);

  const tabs = views.filter((view) => !view.dynamic || view === active);
  const panel: SidebarPanelDescriptor | undefined = panels.find(({ id }) => id === openPanel);
  const hasActions = host.actions().length > 0;
  const button = (isOn: boolean) => `px-3 py-1 text-[13px] hover:underline ${isOn ? 'font-semibold' : 'opacity-70'}`;
  return (
    <div className="flex h-screen flex-col overflow-hidden">
      {(tabs.length > 1 || panels.length > 0 || hasActions) && (
        <div role="toolbar" aria-label="Plugins" className="plugin-bar flex shrink-0 items-center px-1">
          {tabs.length > 1 && tabs.map(({ id, title }) => (
            <button key={id} type="button" aria-pressed={id === activeId} className={button(id === activeId)} onClick={() => setChosen(id)}>{title}</button>
          ))}
          <span className="flex-1" />
          {panels.map(({ id, title }) => (
            <button key={id} type="button" aria-pressed={id === openPanel} className={button(id === openPanel)} onClick={() => setOpenPanel(id === openPanel ? null : id)}>{title}</button>
          ))}
          {hasActions && <button type="button" className={button(false)} onClick={() => post({ type: 'pickAction' })}>Actions…</button>}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <main className="relative flex min-w-0 flex-1 flex-col">
          {active ? null : <Message text={isLoading ? 'Loading the plugins…' : 'No plugin has a view. Flamapy: Manage Plugins… adds them.'} />}
          {views.filter((view) => view === active || (view.keepMounted && kept.has(view.id))).map((view) => (
            <div key={view.id} className={view === active ? 'relative flex min-h-0 flex-1 flex-col' : 'hidden'}><View view={view} host={host} /></div>
          ))}
        </main>
        {panel && (
          <aside aria-label={panel.title} className="plugin-panel w-80 shrink-0 overflow-auto p-3"><Contribution key={panel.id} component={panel.component} /></aside>
        )}
      </div>
      {statusItems.length > 0 && (
        <footer className="plugin-bar flex shrink-0 items-center gap-3 px-3 py-1 text-xs">
          {statusItems.map(({ id, component }) => <Contribution key={id} component={component} />)}
        </footer>
      )}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onKeyDown={({ key }) => key === 'Escape' && setModal(null)}>
          <div role="dialog" className="plugin-panel max-h-[90vh] max-w-[90vw] overflow-auto rounded-md p-4"><Safe>{modal.render(() => setModal(null))}</Safe></div>
        </div>
      )}
    </div>
  );
}

function App() {
  const [host, setHost] = useState<PluginHost | null>(null);
  const [first, setFirst] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | null>(null);
  useDarkClass();
  useEffect(() => {
    let started: Promise<PluginHost> | undefined;
    const receive = ({ data }: MessageEvent<ToPlugins>) => {
      if (data.type === 'start') {
        setFirst(data.view);
        started ??= startPluginHost(data, post);
        started.then(setHost, (error: Error) => setProblem(error.message));
      } else if (data.type === 'inputUndo') {
        // VS Code gives the key to the plugins, also while someone writes in a field.
        if (/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) document.execCommand(data.redo ? 'redo' : 'undo');
      } else void started?.then(({ receive: take }) => take(data));
    };
    window.addEventListener('message', receive);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', receive);
  }, []);
  if (host) return <Plugins host={host} first={first} />;
  return <div className="flex h-screen"><Message text={problem ?? 'Loading flamapy…'} /></div>;
}

createRoot(document.getElementById('root')!).render(<App />);
