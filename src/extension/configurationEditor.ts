import path from 'node:path';
import * as vscode from 'vscode';

import type { EngineWorkerService, OperationAction } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { checkConfiguration } from '../product/check';
import { addInstance, groupText, removeInstance, setValue, valuesAt, type Path } from '../product/edit';
import {
  childrenOf,
  configurationText,
  isSelected,
  parseConfiguration,
  type Feature,
  type ModelDescription,
  type Value,
  type Values,
} from '../product/model';
import { registerCommand } from './commands';
import type { Model, Models } from './models';
import { numberProblem } from './operations';
import { check, CONFIGURATION, describeModel, textOf, type CheckedConfiguration, type Projects } from './projects';
import type { Results } from './results';
import { withStop } from './run';
import { askQuestions } from './wizard';

const OPERATIONS: OperationAction[] = [
  { label: 'Valid configuration', method: 'satisfiable_configuration' },
  { label: 'Filter', method: 'filter' },
  { label: 'Commonality', method: 'commonality' },
  { label: 'Diagnosis', method: 'diagnosis' },
  { label: 'Conflict', method: 'conflict' },
];

/** The configuration that is edited: of a file, or of the active model and not saved yet. */
interface Draft {
  modelUri: vscode.Uri;
  modelText: string;
  worker: EngineWorkerService;
  description?: ModelDescription;
  config: Values;
  /** The name of the model in the file. */
  file: string;
  document?: vscode.TextDocument;
  check?: CheckedConfiguration;
  /** Why it cannot be shown. */
  problem?: string;
}

type Item =
  | { kind: 'status' }
  | { kind: 'reason'; message: string }
  | { kind: 'feature'; feature: Feature; parent?: Feature; path: Path }
  | { kind: 'instance'; feature: Feature; path: Path; index: number };

export class ConfigurationEditor implements vscode.TreeDataProvider<Item>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Item>;
  private readonly subscriptions: vscode.Disposable[];
  private draft: Draft | undefined;
  /** The configurations that are not in a file yet, by model. */
  private readonly unsaved = new Map<string, Values>();
  private updates = 0;

  constructor(
    private readonly models: Models,
    private readonly projects: Projects,
    private readonly results: Results,
  ) {
    this.view = vscode.window.createTreeView('flamapy.configuration', { treeDataProvider: this, showCollapseAll: true });
    this.subscriptions = [
      this.view, this.changed,
      registerCommand('toggleFeature', (item: Item) => this.toggle(item)),
      registerCommand('setFeatureValue', (item: Item) => this.askValue(item)),
      registerCommand('addInstance', (item: Item) => this.add(item)),
      registerCommand('removeInstance', (item: Item) => this.remove(item)),
      registerCommand('clearConfiguration', () => this.apply({})),
      registerCommand('newConfiguration', (item?: { project?: { model: vscode.Uri } }) => this.create(item?.project?.model)),
      registerCommand('editConfiguration', (uri?: vscode.Uri | { uri: vscode.Uri }) => this.edit(uri)),
      registerCommand('saveConfiguration', () => this.save()),
      registerCommand('runConfigurationOperation', () => this.runOperation()),
      registerCommand('configureStepByStep', () => this.stepByStep()),
      models.onDidChangeActive((model) => model && this.showModel(model)),
      models.onDidValidate((model) => {
        const { draft } = this;
        if (!draft ? model === models.active : model.uri.toString() === draft.modelUri.toString()) void this.reload(model);
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor?.document.fileName.endsWith(CONFIGURATION)) void this.showFile(editor.document);
      }),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        if (contentChanges.length > 0 && document === this.draft?.document) this.readDocument();
        else this.showTitle();
      }),
      vscode.workspace.onDidSaveTextDocument(() => this.showTitle()),
      vscode.workspace.onDidCloseTextDocument((document) => {
        // VS Code closes the documents that no editor shows after a while.
        if (document === this.draft?.document) void vscode.workspace.openTextDocument(document.uri).then(
          (opened) => this.draft && this.draft.document === document && (this.draft.document = opened),
          () => { this.draft = undefined; this.update(); });
      }),
    ];
    if (models.active) this.showModel(models.active);
  }

  // --- What is edited -----------------------------------------------------------------

  private showModel(model: Model): void {
    if (this.draft?.modelUri.toString() === model.uri.toString()) return;
    this.draft = {
      modelUri: model.uri, modelText: model.store.getText(), worker: model.worker,
      config: this.unsaved.get(model.uri.toString()) ?? {}, file: path.posix.basename(model.uri.path),
    };
    void this.reload(model);
  }

  /** The model changed. */
  private async reload(model: Model): Promise<void> {
    if (!this.draft) return this.showModel(model);
    if (!model.analysis.validation?.valid) return; // the last one that was valid stays
    this.draft.modelText = model.store.getText();
    await this.describe(this.draft);
  }

  private async describe(draft: Draft): Promise<void> {
    try {
      draft.description = await describeModel(draft.worker);
      draft.problem = undefined;
    } catch (error) {
      draft.problem = (error as Error).message;
    }
    if (draft === this.draft) this.update();
  }

  private async showFile(document: vscode.TextDocument): Promise<void> {
    if (this.draft?.document === document) return;
    const modelUri = await this.modelOf(document.uri);
    if (!modelUri) return;
    const draft: Draft = { modelUri, modelText: await textOf(modelUri), worker: undefined!, config: {}, file: '', document };
    draft.worker = this.models.workerFor(() => draft.modelText);
    this.draft = draft;
    this.readDocument();
    await this.describe(draft);
  }

  private async modelOf(configuration: vscode.Uri): Promise<vscode.Uri | undefined> {
    if (this.projects.all.length === 0) await this.projects.refresh();
    const project = this.projects.of(configuration);
    if (project) return project.model;
    // Outside of a product line: the model that the file names, next to it.
    try {
      const { file } = parseConfiguration(await textOf(configuration));
      const uri = vscode.Uri.joinPath(configuration, '..', file);
      await vscode.workspace.fs.stat(uri);
      return uri;
    } catch {
      return this.models.active?.uri;
    }
  }

  private readDocument(): void {
    const { draft } = this;
    if (!draft?.document) return;
    try {
      const { config, file } = parseConfiguration(draft.document.getText());
      Object.assign(draft, { config, file, problem: undefined });
    } catch (error) {
      draft.problem = (error as Error).message;
    }
    this.update();
  }

  private require(): Draft & { description: ModelDescription } {
    const { draft } = this;
    if (!draft) throw new Error('Open a feature model (a .uvl file) or a configuration first.');
    if (draft.problem) throw new Error(draft.problem);
    if (!draft.description) throw new Error('The model is not valid. Fix the problems and try again.');
    return draft as Draft & { description: ModelDescription };
  }

  // --- Changes ------------------------------------------------------------------------

  private async apply(config: Values): Promise<void> {
    const draft = this.require();
    // With the parents and what is mandatory: a template may ask for them.
    draft.config = isEmpty(config) ? {} : checkConfiguration(draft.description, config).config;
    if (draft.document) {
      const { document } = draft;
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), configurationText({ file: draft.file, config: draft.config }));
      await vscode.workspace.applyEdit(edit); // readDocument follows
    } else {
      this.unsaved.set(draft.modelUri.toString(), draft.config);
      this.update();
    }
  }

  private async toggle(item: Item): Promise<void> {
    if (item?.kind !== 'feature') return;
    const { feature } = item;
    if (feature.instances) return this.add(item);
    const { config, description } = this.require();
    const value = valuesAt(config, item.path)[feature.name];
    if (value === false) return this.apply(setValue(description, config, item.path, feature, undefined));
    if (isSelected(value)) return this.apply(setValue(description, config, item.path, feature, false));
    if (feature.type !== 'Boolean') return this.askValue(item);
    return this.apply(setValue(description, config, item.path, feature, true));
  }

  private async askValue(item: Item): Promise<void> {
    if (item?.kind !== 'feature') return;
    const { feature } = item;
    const value = valuesAt(this.require().config, item.path)[feature.name];
    const text = await vscode.window.showInputBox({
      title: feature.name,
      prompt: { Integer: 'A whole number', Real: 'A number', String: 'A text', Boolean: '' }[feature.type],
      value: isSelected(value) && value !== true ? String(value) : '',
      ignoreFocusOut: true,
      validateInput: (typed) => feature.type === 'String' ? undefined
        : numberProblem(typed, { kind: feature.type === 'Integer' ? 'integer' : 'number', required: true }),
    });
    if (text === undefined) return;
    const { config, description } = this.require();
    await this.apply(setValue(description, config, item.path, feature, feature.type === 'String' ? text : Number(text) as Value));
  }

  private async add(item: Item): Promise<void> {
    if (item?.kind !== 'feature') return;
    const { config, description } = this.require();
    await this.apply(addInstance(description, config, item.path, item.feature));
  }

  private async remove(item: Item): Promise<void> {
    if (item?.kind !== 'instance') return;
    await this.apply(removeInstance(this.require().config, item.path, item.feature, item.index));
  }

  // --- Files --------------------------------------------------------------------------

  private async edit(target?: vscode.Uri | { uri: vscode.Uri }): Promise<void> {
    const uri = target instanceof vscode.Uri ? target : target?.uri
      ?? (await vscode.window.showOpenDialog({ title: 'Configuration', filters: { Configurations: ['json'] } }))?.[0];
    if (!uri) return;
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document, { preserveFocus: true, preview: true });
    await this.showFile(document);
    await vscode.commands.executeCommand('flamapy.configuration.focus');
  }

  private async create(modelUri = this.models.active?.uri): Promise<void> {
    if (!modelUri) throw new Error('Open a feature model (a .uvl file) first.');
    const uri = await this.write(modelUri, {});
    if (uri) await this.edit(uri);
  }

  private async save(): Promise<void> {
    const draft = this.require();
    if (draft.document) {
      await draft.document.save();
      return;
    }
    const uri = await this.write(draft.modelUri, draft.config);
    if (!uri) return;
    this.unsaved.delete(draft.modelUri.toString());
    await this.edit(uri);
  }

  /** Writes a new file, in `configs` next to the model when it is in a product line. */
  private async write(modelUri: vscode.Uri, config: Values): Promise<vscode.Uri | undefined> {
    const content = configurationText({ file: path.posix.basename(modelUri.path), config });
    const project = this.projects.of(modelUri);
    let uri: vscode.Uri | undefined;
    if (project) {
      const known = new Set(project.configurations.map(({ name }) => name.toLowerCase()));
      const name = await vscode.window.showInputBox({
        title: 'New configuration',
        prompt: `Its name, which is also that of its product. It is saved in configs/<name>${CONFIGURATION}`,
        ignoreFocusOut: true,
        validateInput: (typed) => !/^[\p{L}\p{N}_-][\p{L}\p{N} ._-]*$/u.test(typed) ? 'Letters, numbers, spaces, ".", "_" and "-"'
          : known.has(typed.toLowerCase()) ? 'There is already a configuration with that name.' : undefined,
      });
      if (!name) return undefined;
      uri = vscode.Uri.joinPath(project.folder, 'configs', `${name.trim()}${CONFIGURATION}`);
    } else {
      const folder = modelUri.scheme === 'file' ? vscode.Uri.joinPath(modelUri, '..') : vscode.workspace.workspaceFolders?.[0]?.uri;
      uri = await vscode.window.showSaveDialog({
        title: 'Configuration', filters: { Configuration: ['uvl.json'] },
        defaultUri: folder && vscode.Uri.joinPath(folder, `configuration${CONFIGURATION}`),
      });
    }
    if (uri) await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(content));
    return uri;
  }

  // --- Analysis -----------------------------------------------------------------------

  private async runOperation(): Promise<void> {
    const { config, modelUri } = this.require();
    const operation = await vscode.window.showQuickPick(OPERATIONS, { placeHolder: 'Operation with this configuration' });
    if (!operation) return;
    const model = await this.models.load(modelUri);
    await model.requireValid();
    // Only what was decided: the operations are also for configurations that are not complete.
    const decided = Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined && value !== null));
    if (Object.values(decided).some(Array.isArray)) {
      throw new Error('flamapy has no operations for configurations with several instances of a feature yet.');
    }
    await this.results.show(operation.label, 'Running…');
    try {
      const result = await withStop(operation.label, () => model.worker.stop(), () => model.analysis.runOperationWithConfig(operation, decided));
      await this.results.show(operation.label, operationText(result));
    } catch (error) {
      await this.results.show(operation.label, model.analysis.describeError(error));
    }
  }

  private async stepByStep(): Promise<void> {
    const { modelUri } = this.require();
    const model = await this.models.load(modelUri);
    await model.requireValid();
    const config = await askQuestions(model.worker);
    if (!config) return;
    await this.apply(config);
    await vscode.commands.executeCommand('flamapy.configuration.focus');
  }

  // --- View ---------------------------------------------------------------------------

  private update(): void {
    const { draft } = this;
    this.showTitle();
    void vscode.commands.executeCommand('setContext', 'flamapy.hasConfiguration', Boolean(draft?.description));
    if (draft?.description && !draft.problem) {
      const plain = checkConfiguration(draft.description, draft.config);
      draft.check = { ...plain, state: plain.reasons.length ? 'invalid' : plain.unchecked.length ? 'unchecked' : 'valid' };
      const turn = ++this.updates;
      if (draft.check.state === 'unchecked') {
        void check(draft.worker, draft.description, draft.config).then((result) => {
          if (turn !== this.updates) return;
          draft.check = result;
          this.changed.fire();
        }, () => {});
      }
    }
    this.changed.fire();
  }

  private showTitle(): void {
    const { draft } = this;
    this.view.description = !draft ? '' : draft.document
      ? `${path.basename(draft.document.fileName, CONFIGURATION)}${draft.document.isDirty ? ' ●' : ''}`
      : `${draft.file} (not saved)`;
  }

  getChildren(item?: Item): Item[] {
    const { draft } = this;
    if (!draft) return [];
    if (!item) {
      if (draft.problem) return [{ kind: 'reason', message: draft.problem }];
      if (!draft.description) return [];
      return [{ kind: 'status' }, { kind: 'feature', feature: draft.description.root, path: [] }];
    }
    if (item.kind === 'status') {
      const { reasons = [], unchecked = [] } = draft.check ?? {};
      return [
        ...reasons.map(({ message }): Item => ({ kind: 'reason', message })),
        ...(reasons.length ? [] : unchecked).map(({ text }): Item => ({ kind: 'reason', message: `Not checked: ${text}` })),
      ];
    }
    if (item.kind === 'reason') return [];
    const { feature } = item;
    if (item.kind === 'feature' && feature.instances) {
      const list = valuesAt(draft.config, item.path)[feature.name];
      return Array.isArray(list) ? list.map((_, index): Item => ({ kind: 'instance', feature, path: item.path, index })) : [];
    }
    const below: Path = item.kind === 'instance' ? [...item.path, feature.name, item.index] : item.path;
    return childrenOf(feature).map((child): Item => ({ kind: 'feature', feature: child, parent: feature, path: below }));
  }

  getTreeItem(item: Item): vscode.TreeItem {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    const icon = (name: string, color?: string) => new vscode.ThemeIcon(name, color ? new vscode.ThemeColor(color) : undefined);
    if (item.kind === 'reason') {
      const result = new vscode.TreeItem(item.message);
      result.tooltip = item.message;
      result.iconPath = icon('info');
      return result;
    }
    const { check: checked, config } = this.draft!;
    if (item.kind === 'status') {
      const { state = 'valid', reasons = [] } = checked ?? {};
      const text = {
        valid: 'Valid configuration',
        unchecked: 'Valid, but some constraints could not be checked',
        invalid: `Not valid yet: ${reasons.length} reason${reasons.length === 1 ? '' : 's'}`,
      }[state];
      const result = new vscode.TreeItem(text, state === 'valid' ? None : Expanded);
      result.id = `status ${state}`;
      result.iconPath = {
        valid: icon('pass', 'testing.iconPassed'), unchecked: icon('question', 'list.warningForeground'), invalid: icon('error', 'list.errorForeground'),
      }[state];
      return result;
    }
    const { feature } = item;
    const id = `${JSON.stringify(item.path)} ${feature.name}`;
    if (item.kind === 'instance') {
      const values = valuesAt(config, [...item.path, feature.name, item.index]);
      const result = new vscode.TreeItem(`${feature.name} ${item.index + 1}`, childrenOf(feature).length ? Expanded : None);
      result.id = `${id} ${item.index}`;
      result.description = Object.entries(values).filter(([name, value]) => isSelected(value) && name !== feature.name)
        .map(([name, value]) => (value === true ? name : Array.isArray(value) ? `${name} ×${value.length}` : value)).join(', ');
      result.iconPath = icon('symbol-namespace');
      result.contextValue = 'instance';
      return result;
    }
    const value = valuesAt(config, item.path)[feature.name];
    const implied = value === undefined && isSelected(valuesAt(checked?.config ?? {}, item.path)[feature.name]);
    const count = Array.isArray(value) ? value.length : 0;
    const hasBelow = feature.instances ? count > 0 : childrenOf(feature).length > 0;
    const result = new vscode.TreeItem(feature.name, !hasBelow ? None : value === false ? Collapsed : Expanded);
    result.id = `${id}${value === false ? ' off' : ''}${feature.instances && count === 0 ? ' none' : ''}`;
    const facts = [
      groupText(item.parent, feature),
      feature.instances ? `${count} of ${feature.instances[0]}..${feature.instances[1] ?? '*'} instances` : '',
      feature.type === 'Boolean' ? '' : feature.type,
    ].filter(Boolean).join(' · ');
    const typed = isSelected(value) && value !== true && !Array.isArray(value);
    result.description = typed ? `= ${String(value)}` : facts;
    const wrong = checked?.reasons.find((reason) => reason.feature === feature.name);
    result.iconPath = wrong && (isSelected(value) || implied) ? icon('error', 'list.errorForeground')
      : isSelected(value) ? icon('check', 'testing.iconPassed')
        : implied ? icon('check', 'disabledForeground')
          : value === false ? icon('close', 'list.errorForeground')
            : icon('circle-large-outline', 'disabledForeground');
    const state = isSelected(value) ? 'selected' : implied ? 'needed by the others' : value === false ? 'not selected' : 'not decided';
    result.tooltip = [`${feature.name}: ${state}`, facts, wrong?.message].filter(Boolean).join('\n');
    result.accessibilityInformation = { label: `${feature.name}, ${typed ? String(value) : state}, ${facts}` };
    result.contextValue = feature.instances ? 'repeated' : feature.type === 'Boolean' ? 'boolean' : 'typed';
    result.command = { command: 'flamapy.toggleFeature', title: 'Change', arguments: [item] };
    return result;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

function isEmpty(config: Values): boolean {
  return Object.keys(config).length === 0;
}

/** What the operations with a configuration return: a text, or a list of them. */
function operationText(result: unknown): string {
  if (Array.isArray(result)) return result.map(operationText).join('\n') || 'No results.';
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2);
}
