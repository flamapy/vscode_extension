import { randomBytes } from 'node:crypto';
import type { OperationRun } from '@flamapy/ide-plugin-api';
import * as vscode from 'vscode';

import { registerCommand } from './commands';
import { constraintsFrom } from './constraints';
import type { ChartKind, FromChart, ToChart } from '../shared/charts';
import type { Engine } from './engine';
import { saveAs } from './files';
import { openFeature } from './imports';
import type { Model, Models } from './models';
import type { Results } from './results';
import { withStop } from './run';
import type { EngineSettings } from './settings';

/** What the user can open. `solvers`: with one of these installed. */
export const CHARTS: Array<{ kind: ChartKind; command: string; label: string; icon: string; solvers?: string[] }> = [
  { kind: 'graph', command: 'showGraph', label: 'Feature model graph', icon: 'type-hierarchy' },
  { kind: 'distribution', command: 'showDistribution', label: 'Configuration distribution', icon: 'graph', solvers: ['bdd'] },
  { kind: 'probabilities', command: 'showProbabilities', label: 'Feature inclusion probabilities', icon: 'graph-line', solvers: ['bdd'] },
  { kind: 'flowMap', command: 'showFlowMap', label: 'Feature flow map', icon: 'git-merge', solvers: ['bdd'] },
  { kind: 'paretoFront', command: 'optimizeAttributes', label: 'Attribute optimization', icon: 'graph-scatter', solvers: ['z3', 'sat'] },
];

/** What the graph shows, as the user chose it: for all the models. */
const GRAPH_OPTIONS = 'graph.options';

interface Panel {
  webview: vscode.WebviewPanel;
  last: ToChart;
}

/** The graph and the charts, each in its tab next to the model. They are those of the IDE. */
export class Charts implements vscode.Disposable {
  private readonly panels = new Map<string, Panel>();
  /** By model: the last operation, while the text is the same. */
  private readonly runs = new Map<string, OperationRun>();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly extension: vscode.Uri,
    private readonly engine: Engine,
    private readonly models: Models,
    private readonly results: Results,
    private readonly settings: EngineSettings,
    private readonly memory: vscode.Memento,
  ) {
    for (const { kind, command, label } of CHARTS) {
      this.subscriptions.push(registerCommand(command, () => this.open(kind, label)));
    }
    // The graph follows the text while it is valid. The charts may take long: only on demand.
    this.subscriptions.push(vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      const model = contentChanges.length > 0 && models.get(document.uri);
      if (model) this.showRun(model, null);
    }));
    this.subscriptions.push(models.onDidValidate((model) => {
      if (this.panels.has(this.key('graph', model)) && model.analysis.validation?.valid) {
        void this.data('graph', model).then((data) => this.post('graph', model, { type: 'show', kind: 'graph', data }), () => {});
      }
    }));
  }

  /** The graph marks the features in the result: also when it opens later. */
  showRun(model: Model, run: OperationRun | null): void {
    const uri = model.uri.toString();
    if (run) this.runs.set(uri, run);
    else if (!this.runs.delete(uri)) return;
    void this.panels.get(this.key('graph', model))?.webview.webview.postMessage({ type: 'run', run } satisfies ToChart);
  }

  private key(kind: ChartKind, model: Model): string {
    return `${kind} ${model.uri.toString()}`;
  }

  private async open(kind: ChartKind, label: string): Promise<void> {
    const model = this.models.require();
    await model.requireValid();
    let argument: unknown;
    if (kind === 'flowMap') {
      argument = await this.pickAttribute(model, label);
      if (argument === undefined) return;
    } else if (kind === 'paretoFront') {
      argument = await this.pickGoals(model, label);
      if (argument === undefined) return;
    }
    this.show(kind, model, label);
    try {
      const data = await withStop(label, () => model.worker.stop(), () => this.data(kind, model, argument));
      if (kind === 'paretoFront') await this.showOptimum(label, data as { label: string; result: { results_str: string[] } });
      this.post(kind, model, { type: 'show', kind, data: kind === 'paretoFront' ? (data as { result: unknown }).result : data });
    } catch (error) {
      this.post(kind, model, { type: 'message', text: model.analysis.describeError(error) });
    }
  }

  private async data(kind: ChartKind, model: Model, argument?: unknown): Promise<unknown> {
    switch (kind) {
      case 'graph':
        return {
          model: model.uri.toString(),
          tree: await model.analysis.getFeatureTree(),
          constraints: constraintsFrom(model.store.getText()),
          options: this.memory.get(GRAPH_OPTIONS),
        };
      case 'distribution':
        return model.worker.call('getConfigurationDistribution');
      case 'probabilities':
        return model.worker.call('getFeatureInclusionProbabilities');
      case 'flowMap':
        return model.worker.call('getFeatureFlowMap', argument);
      case 'paretoFront':
        return model.worker.call('executeAttributeOptimization', argument);
    }
  }

  private async attributes(model: Model): Promise<string[]> {
    const names = (await model.analysis.getNumericalAttributes()) as string[];
    if (names.length === 0) throw new Error('This model has no numerical attributes.');
    return names.sort();
  }

  private async pickAttribute(model: Model, title: string): Promise<string | undefined> {
    return vscode.window.showQuickPick(await this.attributes(model), { title, placeHolder: 'Attribute to show' });
  }

  private async pickGoals(model: Model, title: string): Promise<unknown> {
    const installed = this.engine.catalog.installedBackends();
    // Auto leaves it to Z3 when there is one: it optimises several attributes, and accepts
    // models with numbers.
    const { solver } = this.settings;
    const backend = ['sat', 'z3'].includes(solver) ? solver : ['z3', 'sat'].find((name) => installed.includes(name));
    const names = await this.attributes(model);
    const picked = await vscode.window.showQuickPick(
      names.flatMap((attribute) => ['Minimize', 'Maximize'].map((goal) => ({ label: `${goal} ${attribute}`, attribute, goal }))),
      { title, placeHolder: 'Goals', canPickMany: true, ignoreFocusOut: true },
    );
    if (!picked?.length) return undefined;
    if (new Set(picked.map(({ attribute }) => attribute)).size < picked.length) {
      throw new Error('An attribute can only be minimized or maximized, not both.');
    }
    return { goals: picked.map(({ attribute, goal }) => ({ attribute, goal })), backend };
  }

  private async showOptimum(label: string, optimum: { label: string; result: { results_str: string[] } }): Promise<void> {
    await this.results.show(optimum.label || label, {
      kind: 'table', columns: ['Configuration'], rows: optimum.result.results_str.map((line) => [line]),
    });
  }

  private show(kind: ChartKind, model: Model, label: string): void {
    const key = this.key(kind, model);
    const known = this.panels.get(key);
    if (known) {
      this.post(kind, model, { type: 'message', text: 'Computing…' });
      known.webview.reveal(undefined, true);
      return;
    }
    const root = vscode.Uri.joinPath(this.extension, 'dist/webview');
    const file = model.uri.path.split('/').pop();
    const webview = vscode.window.createWebviewPanel(`flamapy.${kind}`, `${label}: ${file}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [root], retainContextWhenHidden: true });
    const panel: Panel = { webview, last: { type: 'message', text: 'Computing…' } };
    this.panels.set(key, panel);
    webview.onDidDispose(() => this.panels.delete(key));
    webview.webview.onDidReceiveMessage(async (message: FromChart) => {
      if (message.type === 'ready') {
        void webview.webview.postMessage(panel.last);
        const run = this.runs.get(model.uri.toString());
        if (run) void webview.webview.postMessage({ type: 'run', run } satisfies ToChart);
      } else if (message.type === 'clearMarks') this.showRun(model, null);
      else if (message.type === 'open') await openFeature(model.uri, message.feature);
      else if (message.type === 'options') await this.memory.update(GRAPH_OPTIONS, message.options);
      else await saveAs(model, message.name, message.data);
    });
    webview.webview.html = chartHtml(webview.webview, root);
  }

  private post(kind: ChartKind, model: Model, message: ToChart): void {
    const panel = this.panels.get(this.key(kind, model));
    if (!panel) return; // closed while it was computing
    panel.last = message;
    void panel.webview.webview.postMessage(message);
  }

  dispose(): void {
    for (const { webview } of [...this.panels.values()]) webview.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

function chartHtml(webview: vscode.Webview, root: vscode.Uri): string {
  const nonce = randomBytes(16).toString('base64');
  const url = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, file));
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data: blob:; font-src ${webview.cspSource}" />
    <link rel="stylesheet" href="${url('main.css')}" />
  </head>
  <body>
    <div id="root"></div>
    <script nonce="${nonce}" src="${url('main.js')}"></script>
  </body>
</html>`;
}
