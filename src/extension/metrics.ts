import * as vscode from 'vscode';

import { registerCommand } from './commands';
import type { Model, Models } from './models';

interface Metric {
  name: string;
  status: 'pending' | 'running' | 'done' | 'stopped';
  value?: unknown;
}

class Item extends vscode.TreeItem {
  constructor(label: string, readonly children: unknown[] = []) {
    super(label, children.length > 0 ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
  }
}

const UNFINISHED = { pending: 'waiting…', running: 'computing…', stopped: 'stopped' };

/** The metrics of the active model, computed one by one when the user asks for them. */
export class Metrics implements vscode.TreeDataProvider<Item>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subscriptions: vscode.Disposable[];
  private metrics: Metric[] = [];
  private model: Model | undefined;
  private run: AbortController | undefined;

  constructor(private readonly models: Models) {
    this.subscriptions = [
      this.changed,
      vscode.window.registerTreeDataProvider('flamapy.metrics', this),
      registerCommand('computeMetrics', () => this.compute()),
      // The metrics are of the text that they were computed for.
      models.onDidValidate((model) => model === this.model && this.clear()),
      models.onDidChangeActive(() => this.clear()),
    ];
  }

  getTreeItem(item: Item): vscode.TreeItem {
    return item;
  }

  getChildren(item?: Item): Item[] {
    if (item) {
      return item.children.map((value, index) =>
        Array.isArray(value) ? new Item(`Set ${index + 1} (${value.length})`, value) : new Item(String(value)));
    }
    return this.metrics.map(({ name, status, value }) => {
      const list = Array.isArray(value) ? value : [];
      const result = new Item(name, list);
      result.description = status !== 'done' ? UNFINISHED[status] : Array.isArray(value) ? String(list.length) : String(value);
      result.tooltip = `${name}: ${result.description}`;
      return result;
    });
  }

  private clear(): void {
    this.run?.abort();
    this.model = undefined;
    this.metrics = [];
    this.changed.fire();
  }

  private async compute(): Promise<void> {
    const model = this.models.require();
    await vscode.commands.executeCommand('flamapy.metrics.focus');
    await model.requireValid();
    this.clear();
    this.model = model;
    const run = (this.run = new AbortController());
    const { signal } = run;
    const names = (await model.worker.call('getMetricNames', undefined, { signal })) as string[];
    if (signal.aborted) return;
    this.metrics = names.map((name) => ({ name, status: 'pending' }));
    for (const metric of this.metrics) {
      metric.status = 'running';
      this.changed.fire();
      try {
        metric.value = await model.worker.call('getMetric', metric.name, { signal });
      } catch (error) {
        if (signal.aborted) return;
        const { name, message } = error as Error;
        if (name === 'EngineRestartError' || message.includes('KeyboardInterrupt')) {
          for (const other of this.metrics) if (other.status !== 'done') other.status = 'stopped';
          break;
        }
        metric.value = model.analysis.describeError(error);
      }
      if (signal.aborted) return;
      metric.status = 'done';
    }
    this.changed.fire();
  }

  dispose(): void {
    this.run?.abort();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
