import {
  createPluginSettings, createWorkbench, loadRemotePlugin, type OperationResult, type Workbench,
} from '@flamapy/ide-plugin-api';
import { createAnalysisService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/analysisService';
import { createModelEditor } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/modelEditor';
import {
  Analysis, Catalog, Configurator, EngineWorker, ModelEditor, OPEN_BACKEND_SETTINGS,
  type AnalysisService, type CatalogService, type EngineWorkerService, type ModelEditorService,
} from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { Network } from '../shared/network';
import type { EngineState, FromPlugins, LoadedPlugin, PluginAction, ToPlugins } from '../shared/plugins';

import { createNetwork } from './network';

// The workbench of the web IDE without its interface, for the plugins that are made for it. Its
// document is the one of VS Code, and its engine the one of the extension.

/** From the plugin that changed the text, or from here: anything but VS Code. */
const VSCODE = 'vscode';

export interface PluginHost {
  workbench: Workbench;
  analysis: AnalysisService;
  actions(): PluginAction[];
  receive(message: ToPlugins): void;
}

function listeners(): { add(listener: () => void): { dispose(): void }; fire(): void } {
  const all = new Set<() => void>();
  return {
    add: (listener) => (all.add(listener), { dispose: () => void all.delete(listener) }),
    fire: () => { for (const listener of [...all]) listener(); },
  };
}

/** `target` with some of its members changed. The others, getters included, are its own. */
const withChanges = <T extends object>(target: T, changes: Partial<T>): T =>
  new Proxy(target, { get: (_, name) => Reflect.get(name in changes ? changes : target, name) });

export async function startPluginHost(
  start: Extract<ToPlugins, { type: 'start' }>,
  post: (message: FromPlugins) => void,
): Promise<PluginHost> {
  let engine: EngineState = start.engine;
  const stateChanged = listeners();
  const catalogChanged = listeners();

  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let lastCall = 0;
  const ask = (method: Extract<FromPlugins, { type: 'call' }>['method'], name: string, ...args: unknown[]) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++lastCall;
      waiting.set(id, { resolve, reject });
      post({ type: 'call', id, method, name, args });
    });

  const storage = {
    getItem: (key: string) => start.settings[key] ?? null,
    setItem(key: string, value: string) {
      if (start.settings[key] === value) return;
      start.settings[key] = value;
      post({ type: 'setting', key, value });
    },
  };
  const workbench = createWorkbench(start.text, {
    host: { storage },
    saveFile: async (name, data) => post({ type: 'save', name, data: new Uint8Array(await data.arrayBuffer()) }),
  });
  const { documents, delegates, stores } = workbench;
  let text = start.text;
  documents.onDidChange(({ text: after, edits, origin }) => {
    const before = text;
    text = after;
    if (origin !== VSCODE && before !== after) post({ type: 'edits', before, text: after, edits });
  });
  delegates.undoText = () => post({ type: 'undo' });
  delegates.redoText = () => post({ type: 'redo' });
  delegates.showOutput = (label, result) => post({ type: 'output', label, result: asResult(result) });

  const unsupported = async () => { throw new Error('Plugins cannot do that in VS Code.'); };
  const worker: EngineWorkerService = {
    get isLoaded() { return engine.isLoaded; },
    get loadError() { return engine.loadError; },
    onStateChange: stateChanged.add,
    async call(action, data, options) {
      options?.signal?.throwIfAborted();
      const stop = () => void ask('worker', 'stop');
      options?.signal?.addEventListener('abort', stop, { once: true });
      try {
        return await ask('engine', action, data);
      } finally {
        options?.signal?.removeEventListener('abort', stop);
      }
    },
    runningAction: null,
    onRunningChange: () => ({ dispose() {} }),
    interrupt: () => (void ask('worker', 'stop'), true),
    stop: () => void ask('worker', 'stop'),
    restart: () => void ask('worker', 'restart'),
    flamapyPlugins: () => engine.flamapyPlugins as ReturnType<EngineWorkerService['flamapyPlugins']>,
    urlPythonPlugins: () => engine.urlPythonPlugins as ReturnType<EngineWorkerService['urlPythonPlugins']>,
    installFlamapyPlugin: async (key) => void (await ask('worker', 'installFlamapyPlugin', key)),
    // Python from any address, and what removes the solvers of the user: only the extension.
    removeFlamapyPlugin: unsupported,
    installPythonPlugin: unsupported,
    removePythonPlugin: unsupported,
  };
  const catalog: CatalogService = {
    get catalog() { return engine.catalog; },
    installedBackends: () => engine.backends,
    onDidChange: catalogChanged.add,
  };

  // The operations run where the extension says: a page like this one cannot call a REST server.
  const remote = (name: string) => (...args: unknown[]) => ask('analysis', name, ...args) as Promise<never>;
  const analysis = withChanges<AnalysisService>(
    createAnalysisService({ worker, documents, settings: createPluginSettings('flamapy.engine') }),
    {
      runOperation: remote('runOperation'),
      runOperationData: remote('runOperationData'),
      runOperationWithConfig: remote('runOperationWithConfig'),
      exportModel: remote('exportModel'),
      get computeBackend() { return engine.computeBackend; },
      get restApiUrl() { return engine.restApiUrl; },
      setComputeBackend: () => post({ type: 'openSettings' }),
      setRestApiUrl: () => post({ type: 'openSettings' }),
    },
  );
  analysis.setSelectedSolver(engine.solver);
  const own = createModelEditor(documents, analysis);
  const editor = withChanges<ModelEditorService>(own, {
    // In the whole product line, as when it is renamed anywhere else in VS Code.
    async renameFeature(feature, newName) {
      if (newName === feature) return;
      if (!(await analysis.ensureValidated())?.valid) throw new Error('The model is not valid: fix its text first.');
      const problem = own.nameProblem(newName, feature);
      if (problem) throw new Error(problem);
      await ask('rename', feature, newName);
    },
  });

  await workbench.host.activateOne({
    manifest: { id: 'flamapy.engine', name: 'Flamapy Analysis Engine', version: '1.0.0' },
    activate({ services, subscriptions, shell }) {
      subscriptions.push(
        services.provide(EngineWorker, worker),
        services.provide(Catalog, catalog),
        services.provide(Network, createNetwork((name, ...args) => ask('network', name, ...args))),
        services.provide(Analysis, analysis),
        services.provide(ModelEditor, editor),
        services.provide(Configurator, {
          start: () => worker.call('startConfigurator'),
          answerQuestion: (answer) => worker.call('answerQuestion', answer),
          undoAnswer: () => worker.call('undoAnswer'),
        }),
        shell.commands.register(OPEN_BACKEND_SETTINGS, () => post({ type: 'openSettings' })),
      );
    },
  });

  // --- What the plugins add to the menus -------------------------------------------------
  const running = new Map<number, AbortController>();
  const nameOf = (pluginId?: string) => (pluginId && workbench.host.get(pluginId)?.plugin.manifest.name) || 'Plugin';
  const isForSolver = (backends?: string[]) =>
    !backends || (engine.solver === 'auto' ? backends.some((name) => engine.backends.includes(name)) : backends.includes(engine.solver));
  const actions = (): PluginAction[] => [
    ...stores.operations.getSnapshot().filter(({ backends }) => isForSolver(backends)).map((operation) => ({
      key: `operation:${operation.id}`, label: operation.label, plugin: nameOf(operation.pluginId),
      operation: { id: operation.id, inputs: operation.inputs ?? [], requiresValidModel: operation.requiresValidModel !== false },
    })),
    ...stores.menuItems.getSnapshot().filter(({ backends, disabled }) => !disabled && isForSolver(backends))
      .map((item) => ({ key: `item:${item.id}`, label: item.label, plugin: nameOf(item.pluginId) })),
    ...stores.toolbarMenus.getSnapshot().flatMap((menu) => menu.actions.filter(({ disabled }) => !disabled)
      .map((action) => ({ key: `menu:${menu.id}:${action.id}`, label: `${menu.label}: ${action.label}`, plugin: nameOf(menu.pluginId) }))),
  ];
  const tellActions = () => post({ type: 'actions', actions: actions() });

  async function act(id: number, key: string, args: Record<string, unknown>): Promise<void> {
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const operation = stores.operations.getSnapshot().find((other) => key === `operation:${other.id}`);
      const item = stores.menuItems.getSnapshot().find((other) => key === `item:${other.id}`)
        ?? stores.toolbarMenus.getSnapshot().flatMap((menu) => menu.actions.map((action) => ({ menu, action })))
          .find(({ menu, action }) => key === `menu:${menu.id}:${action.id}`)?.action;
      if (!operation && !item) throw new Error('The plugin does not have it any more.');
      if (item) await item.run();
      const result = await operation?.run(args, {
        signal: controller.signal,
        progress: ({ message = 'Running…', fraction }) =>
          post({ type: 'progress', id, text: message + (fraction === undefined ? '' : ` (${Math.round(fraction * 100)}%)`) }),
      });
      post({ type: 'acted', id, result: result ?? undefined });
    } catch (error) {
      post({ type: 'acted', id, error: controller.signal.aborted ? 'Operation stopped.' : messageOf(error) });
    } finally {
      running.delete(id);
    }
  }

  workbench.problems.subscribe(() => {
    for (const [source, markers] of workbench.problems.get()) post({ type: 'problems', source, markers: [...markers] });
  });

  const host: PluginHost = {
    workbench,
    analysis,
    actions,
    receive(message) {
      switch (message.type) {
        case 'text':
          if (message.text === documents.getText()) break;
          documents.setText(message.text, VSCODE);
          void analysis.ensureValidated();
          break;
        case 'engine': {
          const { isLoaded, solver, catalog: before } = engine;
          engine = message.engine;
          if (engine.solver !== solver) analysis.setSelectedSolver(engine.solver);
          if (JSON.stringify(engine.catalog) !== JSON.stringify(before)) catalogChanged.fire();
          stateChanged.fire();
          if (engine.isLoaded && !isLoaded) void analysis.ensureValidated();
          tellActions();
          break;
        }
        case 'run':
          workbench.notifyOperationRun(message.run);
          break;
        case 'act':
          void act(message.id, message.key, message.args);
          break;
        case 'stop':
          running.get(message.id)?.abort();
          break;
        case 'answer': {
          const call = waiting.get(message.id);
          waiting.delete(message.id);
          if (message.error) call?.reject(Object.assign(new Error(message.error.message), { name: message.error.name }));
          else call?.resolve(message.value);
          break;
        }
      }
    },
  };

  // Not awaited: the services answer through `receive`, which the caller connects now.
  void (async () => {
    const loaded: LoadedPlugin[] = [];
    for (const url of start.addresses) {
      const before = new Set(stores.views.getSnapshot());
      try {
        const plugin = await loadRemotePlugin(url, { enabled: true });
        const { id, name, version } = plugin.manifest;
        const taken = workbench.host.get(id);
        if (taken) {
          loaded.push({ key: url, name, version, problem: `'${taken.plugin.manifest.name}' is already loaded from another place.` });
          continue;
        }
        const record = await workbench.host.activateOne(plugin, { source: { kind: 'remote', url } });
        const views = stores.views.getSnapshot().filter((view) => !before.has(view) && !view.dynamic).map(({ id: view, title }) => ({ id: view, title }));
        loaded.push({ key: url, name, version, views, problem: record.state === 'active' ? undefined : messageOf(record.error ?? record.state) });
      } catch (error) {
        loaded.push({ key: url, problem: messageOf(error) });
      }
    }
    post({ type: 'loaded', plugins: loaded });
    tellActions();
    for (const store of [stores.operations, stores.menuItems, stores.toolbarMenus]) store.subscribe(tellActions);
  })();
  return host;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `output.show` takes anything: a result of an operation, a text, or some data. */
function asResult(value: unknown): OperationResult | string {
  if (typeof value === 'string') return value;
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (typeof kind === 'string' && ['text', 'json', 'table', 'configuration', 'configurations'].includes(kind)) return value as OperationResult;
  return JSON.stringify(value, null, 2) ?? String(value);
}
