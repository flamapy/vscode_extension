import * as vscode from 'vscode';

import { defectText, hasNumbers, joinDefects, type Defect } from '../product/reasoning';
import type { ModelDescription } from '../product/model';
import { importOf, uvlNames, type UvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import { groupOf, setOptional } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/edits';
import type { Model, Models } from './models';
import { editOf } from './outline';
import { describeModel } from './projects';
import type { Reasoner } from './reasoner';

const REDUNDANT = 'redundant-constraint';
const FALSE_OPTIONAL = 'false-optional';
/** After the validation: the features that someone is writing are often defects for a moment. */
const WAIT_MS = 500;

/** The dead features, false optional features and redundant constraints, as problems. */
export class Defects implements vscode.CodeActionProvider, vscode.Disposable {
  private readonly problems = vscode.languages.createDiagnosticCollection('flamapy-defects');
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly models: Models, private readonly reasoner: Reasoner) {
    this.subscriptions = [
      this.problems,
      models.onDidValidate((model) => this.later(model)),
      vscode.workspace.onDidCloseTextDocument((document) => this.clear(document.uri)),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('flamapy.modelDefects')) for (const model of models.all()) this.later(model);
      }),
      vscode.languages.registerCodeActionsProvider('uvl', this, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    ];
  }

  private clear(uri: vscode.Uri): void {
    clearTimeout(this.timers.get(uri.toString()));
    this.problems.delete(uri);
  }

  private later(model: Model): void {
    this.clear(model.uri);
    if (!model.analysis.validation?.valid || !vscode.workspace.getConfiguration('flamapy').get('modelDefects', true)) return;
    this.timers.set(model.uri.toString(), setTimeout(() => void this.find(model).catch((error) => console.error(error)), WAIT_MS));
  }

  private async find(model: Model): Promise<void> {
    const text = model.store.getText();
    const isOld = () => model.document.isClosed || model.store.getText() !== text;
    if (isOld()) return;
    const description = await describeModel(model.worker);
    let { defects } = await this.reasoner.ask.defects(description);
    if (isOld()) return;
    if (hasNumbers(description) && !defects.some(({ kind }) => kind === 'void')) {
      const more = await model.worker.call('products.numberDefects', { known: defects }).catch(() => undefined) as { defects: Defect[] } | undefined;
      defects = joinDefects(description, defects, more?.defects ?? []);
    }
    if (isOld() || !this.models.get(model.uri)) return;
    const names = uvlNames(text);
    this.problems.set(model.uri, defects.flatMap((defect) => {
      const place = placeOf(defect, description, names);
      if (!place) return [];
      const range = new vscode.Range(model.document.positionAt(place.start), model.document.positionAt(place.end));
      const diagnostic = new vscode.Diagnostic(range, defectText(defect), SEVERITY[defect.kind]);
      diagnostic.source = 'flamapy';
      if (defect.kind === 'redundant') {
        diagnostic.code = REDUNDANT;
        diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
      }
      // Of a feature of another file, the change would be there.
      if (defect.kind === 'falseOptional' && !importOf(names.imports, defect.feature)) diagnostic.code = FALSE_OPTIONAL;
      return [diagnostic];
    }));
  }

  provideCodeActions(document: vscode.TextDocument, _: vscode.Range, { diagnostics }: vscode.CodeActionContext): vscode.CodeAction[] {
    return diagnostics.flatMap((diagnostic) => {
      if (diagnostic.code === FALSE_OPTIONAL) {
        const text = document.getText();
        const at = document.offsetAt(diagnostic.range.start);
        const feature = uvlNames(text).uses.find(({ start, declaration }) => declaration && start === at)?.name;
        // In a group of another kind there is no simple change.
        if (!feature || groupOf(text, feature) !== 'optional') return [];
        const action = new vscode.CodeAction(`Make '${feature}' mandatory`, vscode.CodeActionKind.QuickFix);
        action.diagnostics = [diagnostic];
        action.edit = editOf(document, setOptional(text, feature, false));
        return [action];
      }
      if (diagnostic.code !== REDUNDANT) return [];
      const { start, end } = diagnostic.range;
      const before = document.lineAt(start.line).text.slice(0, start.character);
      const after = document.lineAt(end.line).text.slice(end.character);
      if (before.trim() || after.trim()) return []; // a comment, which may still be useful
      const action = new vscode.CodeAction('Remove the redundant constraint', vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.edit = new vscode.WorkspaceEdit();
      action.edit.delete(document.uri, linesOf(document, diagnostic.range));
      return [action];
    });
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

const SEVERITY: Record<Defect['kind'], vscode.DiagnosticSeverity> = {
  void: vscode.DiagnosticSeverity.Error,
  dead: vscode.DiagnosticSeverity.Warning,
  falseOptional: vscode.DiagnosticSeverity.Warning,
  redundant: vscode.DiagnosticSeverity.Information,
};

/** The whole lines, with their line break: the last line of a file has it before. */
function linesOf(document: vscode.TextDocument, { start, end }: vscode.Range): vscode.Range {
  if (end.line + 1 < document.lineCount) return new vscode.Range(start.line, 0, end.line + 1, 0);
  const previous = Math.max(0, start.line - 1);
  return new vscode.Range(document.lineAt(previous).range.end, document.lineAt(end.line).range.end);
}

function placeOf(defect: Defect, { constraints }: ModelDescription, names: UvlNames): { start: number; end: number } | undefined {
  if (defect.kind !== 'redundant') {
    const declared = names.uses.filter(({ declaration }) => declaration);
    // One inside of an imported model is shown where this one uses it.
    const from = importOf(names.imports, defect.feature);
    return declared.find(({ name }) => name === defect.feature) ?? (from && declared.find(({ name }) => importOf(names.imports, name) === from));
  }
  if (names.constraints.length === constraints.length) return names.constraints[defect.constraint];
  // There are others in the attributes of the features. Only when it is clear which one it is.
  const { features } = constraints[defect.constraint]!;
  const like = names.constraints.filter((constraint) => constraint.features.size === features.length && features.every((name) => constraint.features.has(name)));
  return like.length === 1 ? like[0] : undefined;
}
