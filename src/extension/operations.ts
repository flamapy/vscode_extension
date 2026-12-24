import type { InputSpec, OperationRun } from '@flamapy/ide-plugin-api';
import {
  analysisOperationsForSolver,
  AUTO_SOLVER,
  solverOptionsFromCatalog,
  structuralOperationsFromCatalog,
} from '@flamapy/web-core';
import * as vscode from 'vscode';

import { registerCommand } from './commands';
import type { OperationAction } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { CHARTS } from './charts';
import type { Engine } from './engine';
import type { Model, Models } from './models';
import type { Results } from './results';
import { withStop } from './run';
import type { EngineSettings } from './settings';

export interface Operation extends OperationAction {
  inputs?: InputSpec[];
  title?: string;
}

class Item extends vscode.TreeItem {
  children?: Item[];
}

/** The operations that the installed solvers have, in a view and in a command. */
export class Operations implements vscode.TreeDataProvider<Item>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly ran = new vscode.EventEmitter<{ model: Model; run: OperationRun }>();
  /** An operation gave a result, and the model has not changed since it started. */
  readonly onDidRun = this.ran.event;
  private readonly subscriptions: vscode.Disposable[];

  /** Set by what has the plugins. */
  pluginViews: () => Array<{ id: string; title: string; plugin: string }> = () => [];

  constructor(
    private readonly engine: Engine,
    private readonly models: Models,
    private readonly results: Results,
    private readonly settings: EngineSettings,
  ) {
    this.subscriptions = [
      this.changed,
      this.ran,
      engine.catalog.onDidChange(() => {
        if (!this.solvers().some(({ value }) => value === settings.solver)) this.useSolver(AUTO_SOLVER);
        this.changed.fire();
      }),
      vscode.window.registerTreeDataProvider('flamapy.operations', this),
      registerCommand('runOperation', (operation?: Operation) => this.pickAndRun(operation)),
      registerCommand('selectSolver', () => this.selectSolver()),
    ];
  }

  private solvers(): Array<{ value: string; label: string }> {
    return solverOptionsFromCatalog(this.engine.catalog.catalog);
  }

  private structural(): Operation[] {
    return structuralOperationsFromCatalog(this.engine.catalog.catalog) as Operation[];
  }
  private analysis(): Operation[] {
    return analysisOperationsForSolver(this.engine.catalog.catalog, this.settings.solver) as Operation[];
  }

  getTreeItem(item: Item): vscode.TreeItem {
    return item;
  }

  getChildren(item?: Item): Item[] {
    if (item) return item.children ?? [];
    if (!this.engine.catalog.catalog) return []; // the view says that it is loading
    const solver = new Item(`Solver: ${this.solverLabel()}`);
    solver.iconPath = new vscode.ThemeIcon('server-process');
    solver.command = { command: 'flamapy.selectSolver', title: 'Select the Solver' };
    solver.tooltip = 'The solver of the analysis operations. Auto: flamapy chooses one for each operation and model.';
    const group = (label: string, children: Item[]) => {
      const result = new Item(label, vscode.TreeItemCollapsibleState.Expanded);
      result.children = children;
      return result;
    };
    const operationItem = (operation: Operation) => {
      const result = new Item(operation.label);
      result.iconPath = new vscode.ThemeIcon('play');
      result.tooltip = operation.title;
      result.command = { command: 'flamapy.runOperation', title: 'Run', arguments: [operation] };
      return result;
    };
    const installed = this.engine.catalog.installedBackends();
    const charts = CHARTS.filter(({ solvers }) => !solvers || solvers.some((name) => installed.includes(name)));
    return [
      solver,
      group('Views', [
        ...charts.map(({ command, label, icon }) => {
          const result = new Item(label);
          result.iconPath = new vscode.ThemeIcon(icon);
          result.command = { command: `flamapy.${command}`, title: label };
          return result;
        }),
        ...this.pluginViews().map(({ id, title, plugin }) => {
          const result = new Item(title);
          result.description = plugin;
          result.iconPath = new vscode.ThemeIcon('extensions');
          result.command = { command: 'flamapy.openPlugins', title, arguments: [id] };
          return result;
        }),
      ]),
      group('Analysis', this.analysis().map(operationItem)),
      group('Structure', this.structural().map(operationItem)),
    ];
  }

  /** Reads the views and the operations again. */
  refresh(): void {
    this.changed.fire();
  }

  solverLabel(): string {
    return this.solvers().find(({ value }) => value === this.settings.solver)?.label ?? this.settings.solver;
  }

  private useSolver(solver: string): void {
    this.settings.solver = solver;
    for (const model of this.models.all()) model.analysis.setSelectedSolver(solver);
    this.changed.fire();
  }

  private async selectSolver(): Promise<void> {
    const picked = await vscode.window.showQuickPick(
      [
        ...this.solvers().map(({ value, label }) => ({
          value,
          label,
          description: value === this.settings.solver ? 'selected' : '',
          detail: value === AUTO_SOLVER ? 'flamapy chooses one for each operation and model' : undefined,
        })),
        { value: null, label: '$(gear) Install or remove solvers…', description: '', detail: undefined },
      ],
      { placeHolder: 'Solver of the analysis operations' },
    );
    if (!picked) return;
    if (picked.value === null) await vscode.commands.executeCommand('flamapy.manageSolvers');
    else this.useSolver(picked.value);
  }

  private async pickAndRun(operation?: Operation): Promise<void> {
    const model = this.models.require();
    const chosen = operation ?? (await vscode.window.showQuickPick(
      [...this.analysis(), ...this.structural()], { placeHolder: 'Operation to run on the model' }));
    if (chosen) await this.run(model, chosen);
  }

  private async run(model: Model, operation: Operation): Promise<void> {
    await model.requireValid();
    const args = await askInputs(model, operation.label, operation.inputs ?? []);
    if (!args) return;
    await this.results.show(operation.label, 'Running…');
    const { version } = model.store;
    try {
      const result = await withStop(operation.label, () => model.worker.stop(), () =>
        model.analysis.runOperation({ ...operation, args: { ...operation.args, ...args } }));
      await this.results.show(operation.label, result);
      if (model.store.version === version) {
        this.notifyRun(model, { id: operation.method ?? operation.label, label: operation.label, args: { ...operation.args, ...args }, result });
      }
    } catch (error) {
      await this.results.show(operation.label, model.analysis.describeError(error));
    }
  }

  /** Tells who shows something about the last result. */
  notifyRun(model: Model, run: OperationRun): void {
    this.ran.fire({ model, run });
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

/** Asks for the inputs one by one. Null when the user cancels. */
export async function askInputs(
  model: Model,
  title: string,
  inputs: readonly InputSpec[],
): Promise<Record<string, unknown> | null> {
  const args: Record<string, unknown> = {};
  for (const input of inputs) {
    const value = await askInput(model, title, input);
    if (value === undefined) return null;
    if (value !== '' && !(Array.isArray(value) && value.length === 0)) args[input.name] = value;
  }
  return args;
}

async function askInput(model: Model, title: string, input: InputSpec): Promise<unknown> {
  const options = { title, placeHolder: input.label, ignoreFocusOut: true };
  switch (input.kind) {
    case 'boolean': {
      const answer = await vscode.window.showQuickPick(input.default ? ['Yes', 'No'] : ['No', 'Yes'], options);
      return answer && answer === 'Yes';
    }
    case 'enum':
      return (await vscode.window.showQuickPick(input.options, options))?.value;
    case 'feature':
    case 'attribute':
    case 'features':
    case 'attributes': {
      const ofFeatures = input.kind.startsWith('feature');
      const names = (ofFeatures ? await model.analysis.getFeatures() : await model.analysis.getNumericalAttributes()) as string[];
      if (names.length === 0) throw new Error('This model has no numerical attributes.');
      return input.kind.endsWith('s')
        ? vscode.window.showQuickPick(names, { ...options, canPickMany: true })
        : vscode.window.showQuickPick(names, options);
    }
    case 'integer':
    case 'number': {
      const text = await vscode.window.showInputBox({
        title,
        prompt: input.label,
        ignoreFocusOut: true,
        value: input.default === undefined ? '' : String(input.default),
        validateInput: (value) => numberProblem(value, input),
      });
      return text === undefined || text.trim() === '' ? text?.trim() : Number(text);
    }
    case 'string':
      return vscode.window.showInputBox({
        title,
        prompt: input.label,
        ignoreFocusOut: true,
        value: input.default,
        validateInput: (value) => (input.required && !value ? `${input.label} is required.` : undefined),
      });
  }
}

export function numberProblem(
  text: string,
  { kind, min, max, required }: { kind: string; min?: number; max?: number; required?: boolean },
): string | undefined {
  if (text.trim() === '') return required ? 'A number is required.' : undefined;
  const value = Number(text);
  if (!Number.isFinite(value)) return 'It must be a number.';
  if (kind === 'integer' && !Number.isInteger(value)) return 'It must be a whole number.';
  if (min !== undefined && value < min) return `It must be at least ${min}.`;
  if (max !== undefined && value > max) return `It must be at most ${max}.`;
  return undefined;
}
