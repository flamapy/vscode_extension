import { randomBytes } from 'node:crypto';
import { SHARED_MODULES } from '@flamapy/ide-plugin-api';
import * as vscode from 'vscode';

import type { NetworkRequest } from '../shared/network';
import type { EngineState, FromPlugins, LoadedPlugin, PluginAction, ToPlugins } from '../shared/plugins';
import { registerCommand } from './commands';
import type { EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import type { Engine } from './engine';
import { saveAs } from './files';
import { renameEverywhere } from './graphEditing';
import type { Model, Models } from './models';
import { Connections } from './network';
import { askInputs, type Operations } from './operations';
import { editOf } from './outline';
import type { Results } from './results';
import { withStop } from './run';
import type { EngineSettings } from './settings';

/** The kind of editor, in package.json. */
const EDITOR = 'flamapy.plugins';
const ADDRESSES = 'plugins.addresses';
/** What the installed ones said of themselves the last time, by address. */
const KNOWN = 'plugins.known';
const SETTINGS = 'plugins.settings';
/** The addresses of the plugins that may install Python packages. */
const PYTHON = 'plugins.python';
/** The sites that each plugin may connect to, by its address. */
const SITES = 'plugins.sites';
const EXAMPLE = 'https://www.flamapy.org/flamapyide-plugin-featuredraw/featuredraw.js';

/**
 * What a plugin may ask of the engine without permission. Its thread has all that Node can do, so what
 * brings code from outside (`installPlugin`), and the actions of the extension, are not here.
 */
const ENGINE_ACTIONS = new Set([
  'validateModel', 'getModelInformation', 'getMetricNames', 'getMetric', 'getPluginCatalog',
  'executeFacadeOperation', 'executeFacadeOperationWithConfig', 'executeAttributeOptimization',
  'downloadFile', 'importModel', 'getFeatureTree', 'getFeatures', 'getNumericalAttributes',
  'getConfigurationDistribution', 'getFeatureInclusionProbabilities', 'getFeatureFlowMap',
  'startConfigurator', 'answerQuestion', 'undoAnswer',
]);

const SEVERITY = {
  error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning, info: vscode.DiagnosticSeverity.Information,
};

interface Tab {
  model: Model;
  panel: vscode.WebviewPanel;
  actions: PluginAction[];
  post(message: ToPlugins): void;
  act(action: PluginAction): Promise<void>;
  load(view?: string): void;
}

/** Why a text is not the address of a plugin. */
export function addressProblem(text: string): string | undefined {
  try {
    const { protocol, hostname } = new URL(text);
    if (protocol === 'https:' || (protocol === 'http:' && ['localhost', '127.0.0.1'].includes(hostname))) return undefined;
  } catch { /* it is not an address */ }
  return 'An https address, such as the one in the page of the plugin.';
}

/** The installed plugin that has all those files in its folder: the nearest one. */
export function ownerOf(files: unknown[], addresses: string[]): string | undefined {
  const isIn = (folder: string) => files.every((file) => typeof file === 'string' && URL.canParse(file) && new URL(file).href.startsWith(folder));
  return addresses.filter((address) => isIn(new URL('.', address).href)).sort((a, b) => b.length - a.length)[0];
}

/** The plugins of the web IDE: the same files, in a tab next to the model. */
export class Plugins implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly tabs = new Set<Tab>();
  private readonly problems = vscode.languages.createDiagnosticCollection('flamapy-plugins');
  private readonly changed = new vscode.EventEmitter<void>();
  /** The list of plugins changed, or what is known of them. */
  readonly onDidChange = this.changed.event;
  private readonly subscriptions: vscode.Disposable[];
  /** The answers about installing Python, by the address of the plugin, until they are loaded again. */
  private readonly pythonAnswers = new Map<string, Promise<boolean>>();
  /** The same about the sites, by the address of the plugin and the one of the site. */
  private readonly siteAnswers = new Map<string, Promise<boolean>>();
  /** One question at a time. */
  private lastQuestion: Promise<unknown> = Promise.resolve();
  /** The view to show first in the tab that is being opened. */
  private nextView: string | undefined;

  constructor(
    private readonly extension: vscode.Uri,
    private readonly engine: Engine,
    private readonly models: Models,
    private readonly operations: Operations,
    private readonly results: Results,
    private readonly settings: EngineSettings,
    private readonly memory: vscode.Memento,
  ) {
    const tellEngine = () => {
      const state = this.engineState();
      for (const tab of this.tabs) tab.post({ type: 'engine', engine: state });
    };
    const undo = (redo: boolean) => () => [...this.tabs].find(({ panel }) => panel.active)?.post({ type: 'inputUndo', redo });
    this.subscriptions = [
      this.problems,
      this.changed,
      vscode.window.registerCustomEditorProvider(EDITOR, this, { webviewOptions: { retainContextWhenHidden: true } }),
      registerCommand('managePlugins', () => this.manage()),
      registerCommand('openPlugins', (view?: unknown) => this.open(typeof view === 'string' ? view : undefined)),
      // Without these, VS Code would also undo what the plugin undoes.
      registerCommand('leaveUndoToPlugin', undo(false)),
      registerCommand('leaveRedoToPlugin', undo(true)),
      engine.worker.onStateChange(tellEngine),
      engine.catalog.onDidChange(tellEngine),
      operations.onDidChangeTreeData(tellEngine),
      operations.onDidRun(({ model, run }) => {
        for (const tab of this.tabs) if (tab.model === model) tab.post({ type: 'run', run });
      }),
    ];
  }

  private get addresses(): string[] {
    return this.memory.get<string[]>(ADDRESSES, []);
  }

  private get known(): Record<string, LoadedPlugin> {
    return this.memory.get<Record<string, LoadedPlugin>>(KNOWN, {});
  }

  /** The views of the installed plugins, once they were loaded. */
  views(): Array<{ id: string; title: string; plugin: string }> {
    return this.addresses.flatMap((address) => {
      const { views = [], name = address } = this.known[address] ?? {};
      return views.map((view) => ({ ...view, plugin: name }));
    });
  }

  private engineState(): EngineState {
    const { worker, catalog } = this.engine;
    return {
      isLoaded: worker.isLoaded,
      loadError: worker.loadError,
      catalog: catalog.catalog,
      backends: catalog.installedBackends(),
      solver: this.settings.solver,
      computeBackend: this.settings.computeBackend,
      restApiUrl: this.settings.restApiUrl,
      flamapyPlugins: worker.flamapyPlugins(),
      urlPythonPlugins: worker.urlPythonPlugins(),
    };
  }

  private async open(view?: string): Promise<void> {
    const model = this.models.require();
    if (this.addresses.length === 0) {
      await this.manage();
      return;
    }
    const known = [...this.tabs].find((tab) => tab.model === model);
    if (known) {
      known.panel.reveal();
      if (view) known.post({ type: 'openView', view });
      return;
    }
    this.nextView = view;
    await vscode.commands.executeCommand('vscode.openWith', model.uri, EDITOR, vscode.ViewColumn.Beside);
  }

  // --- The list ----------------------------------------------------------------------------

  private async manage(): Promise<void> {
    const { known, addresses } = this;
    const picked = await vscode.window.showQuickPick([
      { label: '$(add) Install a Plugin from its Address…', detail: 'The plugins of the web IDE (ide.flamapy.org) work here too', address: undefined },
      ...(addresses.length > 0 ? [{ label: 'Installed', kind: vscode.QuickPickItemKind.Separator, address: undefined }] : []),
      ...addresses.map((address) => {
        const { name, version, problem } = known[address] ?? {};
        return { label: `$(${problem ? 'error' : 'check'}) ${name ?? address}`, description: version, detail: problem ?? address, address };
      }),
    ], { title: 'Plugins', placeHolder: 'Install a plugin, or choose one of the installed' });
    if (!picked) return;
    if (picked.address === undefined) return this.install();
    const { address } = picked;
    const name = known[address]?.name ?? address;
    const action = await vscode.window.showQuickPick([
      { label: '$(refresh) Load It Again', detail: 'To get its last version', run: () => this.reload() },
      ...(this.sites[address]?.length ? [{ label: '$(debug-disconnect) Forget Where It May Connect To', detail: this.sites[address].map((site) => new URL(site).host).join(', '), run: () => this.forgetSites(address) }] : []),
      { label: '$(trash) Uninstall It', detail: address, run: () => this.save(addresses.filter((other) => other !== address)) },
    ], { title: name });
    await action?.run();
  }

  private async install(): Promise<void> {
    const typed = await vscode.window.showInputBox({
      title: 'Install a Plugin', prompt: 'The address of the plugin, a .js file', placeHolder: EXAMPLE, ignoreFocusOut: true,
      validateInput: (text) => (text.trim() ? addressProblem(text.trim()) : undefined),
    });
    const address = typed?.trim() && new URL(typed.trim()).href;
    if (!address) return;
    if (!this.addresses.includes(address)) {
      const answer = await vscode.window.showWarningMessage(`Install the plugin of ${new URL(address).host}?`, {
        modal: true,
        detail: `${address}\n\nIt is a program that is downloaded each time that it opens. It can read and change the models that you open with the plugins. It cannot read other files, unless you also allow it to install Python packages, nor connect to other sites without asking you. Only install plugins that you trust.`,
      }, 'Install');
      if (answer !== 'Install') return;
      await this.save([...this.addresses, address]);
    }
    if (this.models.active) await this.open();
    else void vscode.window.showInformationMessage('The plugin is installed. Open a model (.uvl), and then run "Flamapy: Open the Plugins".');
  }

  private async save(addresses: string[]): Promise<void> {
    await this.memory.update(ADDRESSES, addresses);
    await this.memory.update(KNOWN, Object.fromEntries(Object.entries(this.known).filter(([address]) => addresses.includes(address))));
    await this.memory.update(PYTHON, this.withPython.filter((address) => addresses.includes(address)));
    await this.memory.update(SITES, Object.fromEntries(Object.entries(this.sites).filter(([address]) => addresses.includes(address))));
    this.reload();
    this.changed.fire();
  }

  private get withPython(): string[] {
    return this.memory.get<string[]>(PYTHON, []);
  }

  /** The plugins share a page, so who asks is not known: it is the one that has the files. */
  private async installPython(worker: EngineWorkerService, data: unknown): Promise<unknown> {
    const { wheelRefs = [], pyodidePackages = [] } = (data ?? {}) as { wheelRefs?: string[]; pyodidePackages?: string[] };
    const owner = ownerOf([...wheelRefs, ...pyodidePackages], this.addresses);
    if (!owner) throw new Error('In VS Code a plugin can only install the Python packages that are in its own folder.');
    if (!this.withPython.includes(owner)) {
      if (!this.pythonAnswers.has(owner)) this.pythonAnswers.set(owner, this.askForPython(owner));
      if (!(await this.pythonAnswers.get(owner))) {
        throw new Error('This plugin was not allowed to install Python packages. To be asked again, load it again from "Flamapy: Manage Plugins".');
      }
    }
    return worker.call('installPlugin', { wheelRefs, pyodidePackages });
  }

  private async askForPython(address: string): Promise<boolean> {
    const answer = await vscode.window.showWarningMessage(`Allow ${this.known[address]?.name ?? 'this plugin'} to install Python packages?`, {
      modal: true,
      detail: `${address}\n\nThis Python code is not isolated: it can read, change and delete your files, and send them, as any program that you run. Only allow it if you trust who made the plugin.\n\nIt is allowed until you uninstall the plugin.`,
    }, 'Allow');
    if (answer !== 'Allow' || !this.addresses.includes(address)) return false;
    await this.memory.update(PYTHON, [...this.withPython, address]);
    return true;
  }

  private get sites(): Record<string, string[]> {
    return this.memory.get<Record<string, string[]>>(SITES, {});
  }

  private async forgetSites(address: string): Promise<void> {
    await this.memory.update(SITES, { ...this.sites, [address]: [] });
    this.reload();
  }

  /** The plugin says who it is. They share a page, so another one could say the same: as with the site of each. */
  private allowSite(plugin: string, { origin, host, protocol }: URL): Promise<boolean> {
    const owner = ownerOf([plugin], this.addresses);
    if (!owner) throw new Error('Only the plugins that are installed can connect.');
    if (this.sites[owner]?.includes(origin)) return Promise.resolve(true);
    const key = `${owner} ${origin}`;
    if (!this.siteAnswers.has(key)) {
      const answer = this.lastQuestion.then(() => this.askForSite(owner, origin, host, protocol === 'http:'));
      this.lastQuestion = answer.catch(() => undefined);
      this.siteAnswers.set(key, answer);
    }
    return this.siteAnswers.get(key)!;
  }

  private async askForSite(address: string, origin: string, host: string, isPlain: boolean): Promise<boolean> {
    const isHere = isPlain && /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host);
    const answer = await vscode.window.showWarningMessage(`Allow ${this.known[address]?.name ?? 'this plugin'} to connect to ${host}?`, {
      modal: true,
      detail: `${address}\n\nIt can send the model, and what you write in the plugin, to ${origin}, and read its answers.${isHere ? ' That is a program in your computer.' : isPlain ? ' The connection is not encrypted.' : ''}\n\nIt is allowed until you uninstall the plugin, or choose "Forget Where It May Connect To" in "Flamapy: Manage Plugins".`,
    }, 'Allow');
    if (answer !== 'Allow' || !this.addresses.includes(address)) return false;
    await this.memory.update(SITES, { ...this.sites, [address]: [...(this.sites[address] ?? []), origin] });
    return true;
  }

  private reload(): void {
    this.pythonAnswers.clear();
    this.siteAnswers.clear();
    for (const tab of this.tabs) tab.load();
  }

  private async remember(loaded: LoadedPlugin[]): Promise<void> {
    const before = this.known;
    await this.memory.update(KNOWN, Object.fromEntries(loaded.map((plugin) => [plugin.key, plugin])));
    this.changed.fire();
    for (const { key, name, problem } of loaded) {
      if (problem && before[key]?.problem !== problem) void vscode.window.showErrorMessage(`${name ?? key} could not be loaded. ${problem}`);
    }
  }

  // --- A tab -------------------------------------------------------------------------------

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const model = await this.models.load(document.uri);
    const { webview } = panel;
    const dist = vscode.Uri.joinPath(this.extension, 'dist');
    let view = this.nextView;
    this.nextView = undefined;
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(dist, 'webview'), vscode.Uri.joinPath(dist, 'shared')] };

    const runs = new Map<number, { resolve(result: Extract<FromPlugins, { type: 'acted' }>): void; label: string }>();
    let lastRun = 0;
    const post = (message: ToPlugins) => void webview.postMessage(message);
    const connections = new Connections(async (plugin, site) => this.allowSite(plugin, site));
    const tab: Tab = {
      model, panel, post, actions: [],
      load: (next) => {
        view = next ?? view;
        tab.actions = [];
        for (const { resolve } of runs.values()) resolve({ type: 'acted', id: 0, error: 'The plugins were loaded again.' });
        runs.clear();
        connections.closeAll();
        webview.html = pluginsHtml(webview, dist, this.addresses);
      },
      act: async (action) => {
        const { operation, label } = action;
        if (operation?.requiresValidModel) await model.requireValid();
        const args = operation ? await askInputs(model, label, operation.inputs) : {};
        if (!args) return;
        const id = ++lastRun;
        const { version } = model.store;
        const running = new Promise<Extract<FromPlugins, { type: 'acted' }>>((resolve) => runs.set(id, { resolve, label }));
        post({ type: 'act', id, key: action.key, args });
        if (operation) await this.results.show(label, 'Running…');
        const { result, error } = await withStop(label, () => post({ type: 'stop', id }), () => running);
        runs.delete(id);
        if (error) await this.results.show(label, error);
        else if (result) {
          await this.results.show(label, result);
          if (model.store.version === version) this.operations.notifyRun(model, { id: operation!.id, label, args, result });
        } else if (operation) await this.results.show(label, 'Done.');
      },
    };
    this.tabs.add(tab);

    // The changes that the plugins make are already in the tab.
    let writing = false;
    // As in the web IDE, a plugin may validate another text, and ask about that one until it
    // validates the one of the document again.
    let other: string | undefined;
    // One after the other: a call is about the text that the messages before it left.
    let queue: Promise<unknown> = Promise.resolve();
    const inOrder = (task: () => unknown) => {
      queue = queue.then(task).catch((error: Error) => void vscode.window.showErrorMessage(error.message));
    };
    const subscriptions = [
      vscode.workspace.onDidChangeTextDocument(({ document: other, contentChanges }) => {
        if (other === document && contentChanges.length > 0 && !writing) post({ type: 'text', text: document.getText() });
      }),
      panel.onDidChangeViewState(() => panel.active && this.models.activate(document)),
      webview.onDidReceiveMessage(async (message: FromPlugins) => {
        switch (message.type) {
          case 'ready':
            post({
              type: 'start', text: document.getText(), engine: this.engineState(), settings: this.memory.get(SETTINGS, {}),
              addresses: this.addresses, view,
            });
            break;
          case 'edits':
            inOrder(async () => {
              const text = document.getText();
              if (text === message.text) return;
              if (text === message.before) {
                writing = true;
                try {
                  await vscode.workspace.applyEdit(editOf(document, message.edits ? [...message.edits] : [{ start: 0, end: text.length, newText: message.text }]));
                } finally {
                  writing = false;
                }
              }
              // Someone else wrote at the same time.
              if (document.getText() !== message.text) post({ type: 'text', text: document.getText() });
            });
            break;
          case 'undo':
          case 'redo':
            inOrder(() => vscode.commands.executeCommand(message.type));
            break;
          case 'call':
            // It has nothing to do with the text.
            if (message.method === 'network') {
              this.connect(connections, message).then((value) => post({ type: 'answer', id: message.id, value }),
                ({ name, message: text }: Error) => post({ type: 'answer', id: message.id, error: { name, message: text } }));
              break;
            }
            inOrder(() => {
              if (message.name === 'validateModel') other = message.args[0] === document.getText() ? undefined : String(message.args[0]);
              // Not waited for: another call may have to stop this one.
              this.answer(model, message, other).then((value) => post({ type: 'answer', id: message.id, value }),
                ({ name, message: text }: Error) => post({ type: 'answer', id: message.id, error: { name, message: text } }));
            });
            break;
          case 'setting':
            await this.memory.update(SETTINGS, { ...this.memory.get<object>(SETTINGS, {}), [message.key]: message.value });
            break;
          case 'save':
            await saveAs(model, message.name, message.data);
            break;
          case 'output':
            await this.results.show(message.label, message.result);
            break;
          case 'openSettings':
            await vscode.commands.executeCommand('workbench.action.openSettings', 'flamapy.computeBackend');
            break;
          case 'actions':
            tab.actions = message.actions;
            break;
          case 'pickAction':
            await this.pickAction(tab);
            break;
          case 'loaded':
            await this.remember(message.plugins);
            break;
          case 'progress':
            if (runs.has(message.id)) await this.results.show(runs.get(message.id)!.label, message.text);
            break;
          case 'acted':
            runs.get(message.id)?.resolve(message);
            break;
          case 'problems':
            markers.set(message.source, message.markers.map((marker) => {
              const line = document.lineAt(Math.min(Math.max(marker.line ?? 1, 1), document.lineCount) - 1);
              const diagnostic = new vscode.Diagnostic(
                new vscode.Range(line.lineNumber, line.firstNonWhitespaceCharacterIndex, line.lineNumber, line.text.trimEnd().length), marker.message, SEVERITY[marker.severity]);
              diagnostic.source = message.source;
              return diagnostic;
            }));
            this.problems.set(document.uri, [...markers.values()].flat());
            break;
        }
      }),
    ];
    const markers = new Map<string, vscode.Diagnostic[]>();
    panel.onDidDispose(() => {
      this.tabs.delete(tab);
      this.problems.delete(document.uri);
      connections.closeAll();
      for (const { resolve } of runs.values()) resolve({ type: 'acted', id: 0, error: 'The tab of the plugin was closed.' });
      for (const subscription of subscriptions) subscription.dispose();
    });
    this.models.activate(document);
    tab.load();
  }

  private async connect(connections: Connections, { name, args }: Extract<FromPlugins, { type: 'call' }>): Promise<unknown> {
    switch (name) {
      case 'open': return connections.open(args[0] as NetworkRequest, args[1] as number);
      case 'read': return connections.read(args[0] as number);
      case 'close': return connections.close(args[0] as number);
    }
    throw new Error(`Plugins cannot do that in VS Code (${name}).`);
  }

  private async answer(model: Model, { method, name, args }: Extract<FromPlugins, { type: 'call' }>, other?: string): Promise<unknown> {
    const { analysis, worker } = model;
    switch (method) {
      case 'engine': {
        if (name === 'installPlugin') return this.installPython(worker, args[0]);
        if (!ENGINE_ACTIONS.has(name)) throw new Error('Plugins cannot do that in VS Code.');
        if (other !== undefined) return this.models.workerFor(() => other, model.uri).call(name, args[0]);
        // The validation of VS Code serves for the tab.
        const known = name === 'validateModel' && args[0] === model.document.getText() && (await analysis.ensureValidated());
        return known || worker.call(name, args[0]);
      }
      case 'analysis':
        switch (name) {
          case 'runOperation': return analysis.runOperation(...(args as Parameters<typeof analysis.runOperation>));
          case 'runOperationData': return analysis.runOperationData(...(args as Parameters<typeof analysis.runOperationData>));
          case 'runOperationWithConfig': return analysis.runOperationWithConfig(...(args as Parameters<typeof analysis.runOperationWithConfig>));
          case 'exportModel': return analysis.exportModel(...(args as Parameters<typeof analysis.exportModel>));
        }
        break;
      case 'worker':
        switch (name) {
          case 'stop': return worker.stop();
          case 'restart': return worker.restart();
          case 'installFlamapyPlugin': return worker.installFlamapyPlugin(args[0] as string);
        }
        break;
      case 'rename':
        return renameEverywhere(model.uri, name, args[0] as string);
    }
    throw new Error(`Plugins cannot do that in VS Code (${name}).`);
  }

  private async pickAction(tab: Tab): Promise<void> {
    const picked = await vscode.window.showQuickPick(
      tab.actions.map((action) => ({ label: action.label, description: action.plugin, action })), { placeHolder: 'What the plugins can do' });
    if (picked) await tab.act(picked.action).catch((error: Error) => void vscode.window.showErrorMessage(error.message));
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

function pluginsHtml(webview: vscode.Webview, dist: vscode.Uri, addresses: string[]): string {
  const nonce = randomBytes(16).toString('base64');
  const url = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(dist, file)).toString();
  // The files that the web IDE has for the same: react/jsx-runtime is react-jsx-runtime.js.
  const imports = Object.fromEntries(Object.keys(SHARED_MODULES).map((name) => [name, url(`shared/${name.replace(/^@/, '').replaceAll('/', '-')}.js`)]));
  // Only the sites of the plugins that the user installed.
  const sites = [webview.cspSource, ...new Set(addresses.map((address) => new URL(address).origin))].join(' ');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval' ${sites}; style-src ${sites} 'unsafe-inline'; img-src ${sites} data: blob:; font-src ${sites} data:; connect-src ${sites}" />
    <link rel="stylesheet" href="${url('webview/main.css')}" />
    <script nonce="${nonce}" type="importmap">${JSON.stringify({ imports })}</script>
  </head>
  <body>
    <div id="root"></div>
    <script nonce="${nonce}" src="${url('webview/plugins.js')}"></script>
  </body>
</html>`;
}
