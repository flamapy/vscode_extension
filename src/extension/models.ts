import type { Disposable as IdeDisposable, DocumentStore } from '@flamapy/ide-plugin-api';
import * as vscode from 'vscode';

import { createDocumentStore } from '../../flamapy-ide/packages/ide-plugin-api/src/workbench/documentStore';
import { createAnalysisService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/analysisService';
import { markersFrom } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/markers';
import type { AnalysisService, EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import type { Engine } from './engine';
import { uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import { readImports } from './imports';
import { sharedModelWorker } from './modelWorker';
import type { EngineSettings } from './settings';

const VALIDATE_AFTER_MS = 400;

const SEVERITY = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
};

export const INVALID_MODEL = 'The model is not valid. Fix the problems and try again.';

/** An open .uvl document, with its analysis. */
export class Model {
  readonly store: DocumentStore = createDocumentStore();
  readonly analysis: AnalysisService & { dispose(): void };
  readonly worker: EngineWorkerService;
  private timer: NodeJS.Timeout | undefined;
  private features: string[] = [];

  constructor(
    readonly document: vscode.TextDocument,
    makeWorker: (text: () => string, uri: vscode.Uri) => EngineWorkerService,
    settings: EngineSettings,
    onError: (label: string, message: string) => void,
  ) {
    this.store.setText(document.getText(), 'vscode');
    this.worker = makeWorker(() => this.store.getText(), document.uri);
    this.analysis = createAnalysisService({ worker: this.worker, documents: this.store, settings, onError });
    this.analysis.setSelectedSolver(settings.solver);
  }

  get uri(): vscode.Uri {
    return this.document.uri;
  }

  /** The folder of the model, if it is in one. */
  get folder(): vscode.Uri | undefined {
    return this.uri.scheme === 'untitled' ? undefined : vscode.Uri.joinPath(this.uri, '..');
  }

  changed(): void {
    this.store.setText(this.document.getText(), 'vscode');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.analysis.ensureValidated(), VALIDATE_AFTER_MS);
  }

  /** Throws when the model has problems, with a message for the user. */
  async requireValid(): Promise<void> {
    if (!(await this.analysis.ensureValidated())?.valid) throw new Error(INVALID_MODEL);
  }

  /** The features of the last text that was valid. */
  async lastFeatures(): Promise<string[]> {
    if (this.analysis.validation?.valid) {
      this.features = await this.analysis.getFeatures().catch(() => this.features);
    }
    return this.features;
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.analysis.dispose();
  }
}

/** The open models. The views and the commands are about the active one. */
export class Models implements vscode.Disposable {
  private readonly open = new Map<vscode.TextDocument, Model>();
  private readonly problems = vscode.languages.createDiagnosticCollection('flamapy');
  private readonly subscriptions: Array<vscode.Disposable | IdeDisposable> = [this.problems];
  private readonly activeEmitter = new vscode.EventEmitter<Model | undefined>();
  private readonly validationEmitter = new vscode.EventEmitter<Model>();
  private readonly makeWorker: (text: () => string, uri?: vscode.Uri) => EngineWorkerService;
  private importTimer: NodeJS.Timeout | undefined;
  active: Model | undefined;

  readonly onDidChangeActive = this.activeEmitter.event;
  /** A model was validated: its text, or the engine, changed. */
  readonly onDidValidate = this.validationEmitter.event;

  constructor(
    private readonly engine: Engine,
    private readonly settings: EngineSettings,
  ) {
    this.makeWorker = sharedModelWorker(engine.worker, readImports);
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.uvl');
    this.subscriptions.push(
      this.activeEmitter,
      watcher, watcher.onDidChange((uri) => this.importChanged(uri)), watcher.onDidCreate((uri) => this.importChanged(uri)), watcher.onDidDelete((uri) => this.importChanged(uri)),
      this.validationEmitter,
      vscode.workspace.onDidOpenTextDocument((document) => void this.add(document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.remove(document)),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
        if (contentChanges.length === 0) return;
        this.open.get(document)?.changed();
        if (document.languageId === 'uvl') this.importChanged(document.uri);
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => this.activate(editor?.document)),
      engine.worker.onStateChange(() => {
        if (engine.worker.isLoaded) for (const model of this.open.values()) void model.analysis.ensureValidated();
      }),
    );
    for (const document of vscode.workspace.textDocuments) this.add(document);
    this.activate(vscode.window.activeTextEditor?.document);
    this.activate(vscode.window.visibleTextEditors.map((editor) => editor.document).find((d) => this.open.has(d)));
  }

  all(): Model[] {
    return [...this.open.values()];
  }

  get(uri: vscode.Uri): Model | undefined {
    return this.all().find((model) => model.uri.toString() === uri.toString());
  }

  /** The active model. Throws, with a message for the user, when there is none. */
  require(): Model {
    if (!this.active) throw new Error('Open a feature model (a .uvl file) first.');
    return this.active;
  }

  /** The model of a file, which is opened if it is not yet. */
  async load(uri: vscode.Uri): Promise<Model> {
    const document = await vscode.workspace.openTextDocument(uri);
    const model = this.add(document);
    if (!model) throw new Error(`${vscode.workspace.asRelativePath(uri)} is not a feature model.`);
    return model;
  }

  private add(document: vscode.TextDocument): Model | undefined {
    // Not the old versions that a comparison of git shows.
    if (document.languageId !== 'uvl' || !['file', 'untitled', 'vscode-remote'].includes(document.uri.scheme)) {
      return undefined;
    }
    const known = this.open.get(document);
    if (known) return known;
    const model = new Model(document, this.makeWorker, this.settings, (label, message) =>
      void vscode.window.showErrorMessage(`${label}: ${message}`));
    this.open.set(document, model);
    model.analysis.onValidationChange(() => {
      void model.lastFeatures();
      this.showProblems(model);
      this.validationEmitter.fire(model);
    });
    if (document.getText().trim()) void model.analysis.ensureValidated();
    return model;
  }

  /** The open models that import others are read again when one of the others changes. */
  private importChanged(uri: vscode.Uri): void {
    clearTimeout(this.importTimer);
    this.importTimer = setTimeout(() => {
      for (const model of this.open.values()) {
        const isOther = model.uri.toString() !== uri.toString();
        if (isOther && uvlNames(model.store.getText()).imports.length > 0) void model.analysis.validateNow();
      }
    }, VALIDATE_AFTER_MS);
  }

  private remove(document: vscode.TextDocument): void {
    const model = this.open.get(document);
    if (!model) return;
    this.open.delete(document);
    this.problems.delete(document.uri);
    model.dispose();
    if (this.active === model) {
      this.active = undefined;
      this.activeEmitter.fire(undefined);
    }
  }

  /** Other documents and views do not change which model is active. */
  private activate(document: vscode.TextDocument | undefined): void {
    const model = document && this.add(document);
    if (!model || model === this.active) return;
    this.active = model;
    this.activeEmitter.fire(model);
  }

  private showProblems(model: Model): void {
    const { document } = model;
    const markers = markersFrom(model.analysis.validation, model.store.getText());
    this.problems.set(document.uri, markers.map((marker) => {
      const diagnostic = new vscode.Diagnostic(markedRange(document, marker), marker.message, SEVERITY[marker.severity]);
      diagnostic.source = 'flamapy';
      return diagnostic;
    }));
  }

  /** The engine with the model that `text` returns, for a model that is not open. `uri` is for what it imports. */
  workerFor(text: () => string, uri: vscode.Uri): EngineWorkerService {
    return this.makeWorker(text, uri);
  }

  /** How many problems the active model has. */
  problemCount(model: Model): number {
    return this.problems.get(model.uri)?.length ?? 0;
  }

  dispose(): void {
    clearTimeout(this.importTimer);
    for (const model of this.open.values()) model.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

/** What to underline: the name at the column, or without a column the text of the line. */
function markedRange(document: vscode.TextDocument, marker: { line?: number; column?: number }): vscode.Range {
  const line = document.lineAt(Math.min(Math.max(marker.line ?? 1, 1), document.lineCount) - 1);
  const from = (marker.column ?? 1) - 1;
  const name = /^(?:"[^"]*"|'[^']*'|[\p{L}\p{N}_]+|\S)/u.exec(line.text.slice(from));
  if (name && marker.column) return new vscode.Range(line.lineNumber, from, line.lineNumber, from + name[0].length);
  return new vscode.Range(line.lineNumber, line.firstNonWhitespaceCharacterIndex, line.lineNumber, line.text.trimEnd().length);
}
