import path from 'node:path';
import * as vscode from 'vscode';

import type { EngineWorkerService, OperationAction } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { checkConfiguration } from '../product/check';
import {
  addInstance, automaticIn, decisionsIn, groupText, isAutomatic, removeInstance, setValue, valuesAt, withForced, type Path,
} from '../product/edit';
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
import { conflictText, whyText, type Left, type Scope } from '../product/reasoning';
import { registerCommand } from './commands';
import type { Model, Models } from './models';
import { numberProblem } from './operations';
import { check, CONFIGURATION, describeModel, textOf, type CheckedConfiguration, type Projects } from './projects';
import type { Reasoner } from './reasoner';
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

/** The engine may be busy with a long operation. Then the editor goes on without what it implies. */
const PATIENCE_MS = 1500;

/** The configuration that is edited: of a file, or of the active model and not saved yet. */
interface Draft {
  modelUri: vscode.Uri;
  modelText: string;
  worker: EngineWorkerService;
  description?: ModelDescription;
  config: Values;
  /** The features of `config` that the editor selected because of the others. */
  automatic: Set<string>;
  /** What the decisions imply. */
  implied?: Scope[];
  left?: Left | null;
  /** The last feature that the user decided about. */
  latest?: string;
  /** The text that the editor wrote in the document. */
  written?: string;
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

/** Always the same one, to draw only its row again. */
const STATUS: Item = { kind: 'status' };

export class ConfigurationEditor implements vscode.TreeDataProvider<Item>, vscode.Disposable {
  /** Without an item, for all the rows: VS Code ignores the clicks until it has them again. */
  private readonly changed = new vscode.EventEmitter<Item | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Item>;
  private readonly subscriptions: vscode.Disposable[];
  private draft: Draft | undefined;
  /** The configurations that are not in a file yet, by model. */
  private readonly unsaved = new Map<string, Values>();
  private updates = 0;
  /** The changes go one after another: each one needs the answer of the engine. */
  private changes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly models: Models,
    private readonly projects: Projects,
    private readonly results: Results,
    private readonly reasoner: Reasoner,
  ) {
    this.view = vscode.window.createTreeView('flamapy.configuration', { treeDataProvider: this, showCollapseAll: true });
    this.subscriptions = [
      this.view, this.changed,
      registerCommand('toggleFeature', (item: Item) => this.toggle(item)),
      registerCommand('setFeatureValue', (item: Item) => this.askValue(item)),
      registerCommand('addInstance', (item: Item) => this.add(item)),
      registerCommand('removeInstance', (item: Item) => this.remove(item)),
      registerCommand('clearConfiguration', () => this.change(() => ({}))),
      registerCommand('fixConfiguration', () => this.complete(true)),
      registerCommand('completeConfiguration', () => this.complete(false)),
      registerCommand('explainFeature', (item: Item) => this.explain(item)),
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
      config: this.unsaved.get(model.uri.toString()) ?? {}, automatic: new Set(), file: path.posix.basename(model.uri.path),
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
    const draft: Draft = { modelUri, modelText: await textOf(modelUri), worker: undefined!, config: {}, automatic: new Set(), file: '', document };
    draft.worker = this.models.workerFor(() => draft.modelText, draft.modelUri);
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
      const text = draft.document.getText();
      const { config, file } = parseConfiguration(text);
      // What someone else wrote is theirs.
      if (text !== draft.written) draft.automatic = new Set();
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

  /** Changes the decisions of the user, and selects what they need. */
  private change(
    edit: (decided: Values, description: ModelDescription) => Values | Promise<Values>, latest?: string,
  ): Promise<void> {
    const next = this.changes.then(async () => {
      const draft = this.require();
      const { description } = draft;
      const decided = await edit(decisionsIn(draft.config, draft.automatic), description);
      const complete = (config: Values) => checkConfiguration(description, config).config;
      let config = decided;
      let implied: Scope[] | undefined;
      if (!isEmpty(decided)) {
        implied = await this.propagate(draft, decided);
        // With the parents and what is mandatory, too: a template may ask for them.
        config = complete(implied && !implied.some(({ conflict }) => conflict) ? withForced(description, decided, implied) : decided);
      }
      if (draft !== this.draft) return;
      Object.assign(draft, { config, latest: latest ?? draft.latest });
      if (implied) draft.implied = implied;
      draft.automatic = automaticIn(decided, config);
      if (!draft.document) {
        this.unsaved.set(draft.modelUri.toString(), config);
        this.update();
        return;
      }
      const { document } = draft;
      const text = configurationText({ file: draft.file, config });
      if (document.getText().replaceAll('\r\n', '\n') === text) return this.update();
      draft.written = document.eol === vscode.EndOfLine.CRLF ? text.replaceAll('\n', '\r\n') : text;
      const change = new vscode.WorkspaceEdit();
      change.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
      await vscode.workspace.applyEdit(change); // readDocument follows
    });
    this.changes = next.catch(() => {});
    return next;
  }

  /** For a change, which does not wait long. Undefined when there is no answer yet. */
  private async propagate(draft: Draft, decided: Values): Promise<Scope[] | undefined> {
    const answer = this.reasoner.ask.propagate(draft.description!, decided).catch(() => undefined);
    return Promise.race([answer, new Promise<undefined>((resolve) => setTimeout(resolve, PATIENCE_MS))]);
  }

  private async toggle(item: Item): Promise<void> {
    if (item?.kind !== 'feature') return;
    const { feature, path: where } = item;
    if (feature.instances) return this.add(item);
    const now = () => valuesAt(this.require().config, where)[feature.name] ?? undefined;
    if (feature.type !== 'Boolean') {
      await this.changes;
      if (now() === undefined) return this.askValue(item);
    }
    // The value that there is when the changes before this one end, also those of other clicks.
    return this.change((decided, description) => {
      const value = now();
      return setValue(description, decided, where, feature, value === undefined ? true : value === false ? undefined : false);
    }, feature.name);
  }

  private set({ feature, path: where }: Item & { kind: 'feature' }, value: Value | undefined): Promise<void> {
    return this.change((decided, description) => setValue(description, decided, where, feature, value), feature.name);
  }

  /** Takes away the decisions that are in conflict, and maybe decides about everything else. */
  private async complete(onlyFix: boolean): Promise<void> {
    let dropped: string[] = [];
    let needs: string[] = [];
    await this.change(async (decided, description) => {
      const { draft } = this;
      const answer = await this.reasoner.ask.complete(description, decided, { latest: draft!.latest, onlyFix });
      ({ dropped, needs } = answer);
      return answer.config;
    });
    const quoted = (names: string[]) => names.map((name) => `'${name}'`).join(', ');
    const messages = [
      dropped.length ? `Without a decision now, because of a conflict: ${quoted(dropped)}.` : '',
      needs.length ? `Give a value to ${quoted(needs)}.` : '',
    ].filter(Boolean);
    if (messages.length) void vscode.window.showInformationMessage(messages.join(' '));
    else if (onlyFix) void vscode.window.showInformationMessage('The decisions are not in conflict.');
  }

  // --- Why ----------------------------------------------------------------------------

  /** What the decisions of the user make of a feature: undefined when it is free. */
  private forced(item: Item & { kind: 'feature' }): boolean | undefined {
    const { draft } = this;
    const scope = this.scopeOf(item.path);
    if (!draft || !scope) return undefined;
    const { name } = item.feature;
    const value = valuesAt(draft.config, item.path)[name];
    if (value !== undefined && value !== null && !isAutomatic(draft.automatic, item.path, name)) return undefined;
    return scope.selected.includes(name) ? true : scope.deselected.includes(name) ? false : undefined;
  }

  private scopeOf(where: Path): Scope | undefined {
    const key = JSON.stringify(where);
    return this.draft?.implied?.find((scope) => JSON.stringify(scope.path) === key);
  }

  private async why(item: Item & { kind: 'feature' }): Promise<string | undefined> {
    const { draft } = this;
    const selected = this.forced(item);
    if (!draft?.description || selected === undefined) return undefined;
    const decided = decisionsIn(draft.config, draft.automatic);
    const why = await this.reasoner.ask.explain(draft.description, decided, item.path, item.feature.name, selected);
    return why ? `'${item.feature.name}' ${selected ? 'has to be selected' : 'cannot be selected'} because of ${whyText(why)}` : undefined;
  }

  private async explain(item: Item): Promise<void> {
    if (item?.kind !== 'feature') return;
    const text = await this.why(item);
    void vscode.window.showInformationMessage(text ?? `'${item.feature.name}' is free: your decisions allow both options.`);
  }

  /** The reasons take a moment, so they are only looked for when someone asks. */
  async resolveTreeItem(result: vscode.TreeItem, item: Item): Promise<vscode.TreeItem> {
    if (item.kind === 'feature') result.tooltip = (await this.why(item).catch(() => undefined)) ?? item.feature.name;
    return result;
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
    await this.set(item, feature.type === 'String' ? text : Number(text));
  }

  private async add(item: Item): Promise<void> {
    if (item?.kind !== 'feature') return;
    await this.change((decided, description) => addInstance(description, decided, item.path, item.feature), item.feature.name);
  }

  private async remove(item: Item): Promise<void> {
    if (item?.kind !== 'instance') return;
    await this.change((decided) => removeInstance(decided, item.path, item.feature, item.index));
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
    await this.change(() => config);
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
      const { description } = draft;
      const decided = decisionsIn(draft.config, draft.automatic);
      // However long it takes: the first answer has to start Python.
      void this.reasoner.ask.propagate(description, decided).catch(() => undefined).then(async (implied) => {
        if (turn !== this.updates) return;
        const isNew = JSON.stringify(implied) !== JSON.stringify(draft.implied);
        draft.implied = implied;
        if (isNew) this.changed.fire(undefined);
        const left = implied && (await this.reasoner.ask.count(description, decided).catch(() => null));
        if (turn !== this.updates) return;
        draft.left = left;
        this.changed.fire(STATUS);
      });
      if (draft.check.state === 'unchecked') {
        void check(draft.worker, draft.description, draft.config).then((result) => {
          if (turn !== this.updates) return;
          draft.check = result;
          this.changed.fire(result.reasons.length > 0 ? undefined : STATUS); // the features show theirs
        }, () => {});
      }
    }
    this.changed.fire(undefined);
  }

  private showTitle(): void {
    const { draft } = this;
    this.view.description = !draft ? '' : draft.document
      ? `${path.basename(draft.document.fileName, CONFIGURATION)}${draft.document.isDirty ? ' ●' : ''}`
      : `${draft.file} (not saved)`;
  }

  private conflicts(): string[] {
    return this.draft?.implied?.flatMap(({ conflict, path: where }) =>
      conflict ? [`${conflictText(conflict)}${where.length ? ` (in ${where.map((key) => typeof key === 'number' ? key + 1 : `'${key}'`).join(' ')})` : ''}`] : []) ?? [];
  }

  getChildren(item?: Item): Item[] {
    const { draft } = this;
    if (!draft) return [];
    if (!item) {
      if (draft.problem) return [{ kind: 'reason', message: draft.problem }];
      if (!draft.description) return [];
      return [STATUS, { kind: 'feature', feature: draft.description.root, path: [] }];
    }
    if (item.kind === 'status') {
      const { reasons = [], unchecked = [] } = draft.check ?? {};
      return [
        ...this.conflicts().map((message): Item => ({ kind: 'reason', message })),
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
      const conflict = this.conflicts().length > 0;
      const text = conflict ? 'Your decisions are in conflict' : {
        valid: 'Valid configuration',
        unchecked: 'Valid, but some constraints could not be checked',
        invalid: `Not valid yet: ${reasons.length} reason${reasons.length === 1 ? '' : 's'}`,
      }[state];
      const result = new vscode.TreeItem(text, state === 'valid' ? None : Expanded);
      result.id = `status ${state}`;
      const left = this.draft!.left;
      if (left) result.description = `${left.exact ? '' : 'more than '}${left.number} possible`;
      if (left) result.tooltip = `Configurations that the model allows with these decisions: ${left.exact ? '' : 'more than '}${left.number}`;
      result.contextValue = conflict ? 'conflict' : state === 'invalid' ? 'incomplete' : 'complete';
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
    const forced = this.forced(item);
    const automatic = isSelected(value) && isAutomatic(this.draft!.automatic, item.path, feature.name);
    const needed = (value === undefined || value === null) && (forced === true || isSelected(valuesAt(checked?.config ?? {}, item.path)[feature.name]));
    const implied = automatic || needed;
    const impossible = forced === false;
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
    const inConflict = this.scopeOf(item.path)?.conflict?.features.includes(feature.name);
    result.iconPath = inConflict || (wrong && (isSelected(value) || implied)) ? icon('error', 'list.errorForeground')
      : implied ? icon('check', 'disabledForeground')
        : isSelected(value) ? icon('check', 'testing.iconPassed')
          : impossible ? icon('circle-slash', 'disabledForeground') : value === false ? icon('close', 'list.errorForeground')
            : icon('circle-large-outline', 'disabledForeground');
    const state = implied ? 'selected because of the others' : isSelected(value) ? 'selected' : impossible ? 'not possible with the others' : value === false ? 'not selected' : 'not decided';
    // Without one, resolveTreeItem looks for the reasons.
    if (forced === undefined) result.tooltip = [`${feature.name}: ${state}`, facts, wrong?.message].filter(Boolean).join('\n');
    result.accessibilityInformation = { label: `${feature.name}, ${typed ? String(value) : state}, ${facts}` };
    result.contextValue = feature.instances ? 'repeated' : feature.type === 'Boolean' ? 'boolean' : 'typed';
    if (forced !== undefined) result.contextValue += ' forced';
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
