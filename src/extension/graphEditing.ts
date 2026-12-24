import * as vscode from 'vscode';

import { addFeature, removeFeature, setOptional } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/edits';
import { GROUP_NAMES } from '../product/uvlTree';
import { importOf, nameProblem, uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import { registerCommand } from './commands';
import { locate, openFeature, placeOfFeature } from './imports';
import { editOf } from './outline';

/** What the graph says about the node where the menu was opened (`data-vscode-context`). */
interface NodeContext {
  feature: string;
  model: string;
}

const GROUP_HELP: Record<(typeof GROUP_NAMES)[number], string> = {
  mandatory: 'Always with its parent', optional: 'Maybe with its parent',
  alternative: 'Exactly one of the group', or: 'At least one of the group',
};

/** In the question before deleting. */
const MOST_NAMES = 8;

/** The text with the line of a feature: also of the root of an imported model, in the one that uses it. */
async function lineOf({ feature, model }: NodeContext): Promise<{ document: vscode.TextDocument; name: string }> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(model));
  if (uvlNames(document.getText()).lines.some((line) => line.feature === feature)) return { document, name: feature };
  const { uri, name } = await locate(document.uri, feature);
  return { document: await vscode.workspace.openTextDocument(uri), name };
}

/** The other files with some of the features: configurations, templates, models that import this one... */
async function otherFilesWith(document: vscode.TextDocument, features: string[]): Promise<string[]> {
  const files = new Set<string>();
  const declared = uvlNames(document.getText()).uses.filter(({ name, declaration }) => declaration && features.includes(name));
  for (const { start } of declared) {
    const found = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, document.positionAt(start));
    for (const { uri } of found) if (uri.toString() !== document.uri.toString()) files.add(vscode.workspace.asRelativePath(uri));
  }
  return [...files].sort();
}

async function deleteFeature(context: NodeContext): Promise<void> {
  const { document, name } = await lineOf(context);
  const text = document.getText();
  const { features, constraints, edits } = removeFeature(text, name);
  const { imports, uses } = uvlNames(text);
  const from = importOf(imports, name);
  if (from && uses.some((use) => use.name !== name && importOf(imports, use.name) === from)) {
    throw new Error(`Other lines use features of '${from.file}'. Change them first.`);
  }
  const files = from ? [] : await otherFilesWith(document, features);
  const parts = [
    features.length > 1 && `Also what is below it: ${shortList(features.slice(1))}.`,
    constraints.length > 0 && `And these constraints:\n${constraints.join('\n')}`,
    files.length > 0 && `These files use what goes, and are not changed:\n${shortList(files, '\n')}`,
  ].filter(Boolean);
  if (parts.length > 0) {
    const answer = await vscode.window.showWarningMessage(`Delete '${context.feature}'?`, { modal: true, detail: parts.join('\n\n') }, 'Delete');
    if (answer !== 'Delete') return;
  }
  if (document.getText() !== text) throw new Error('The model has changed. Try again.');
  await vscode.workspace.applyEdit(editOf(document, edits));
}

const shortList = (names: string[], separator = ', ') =>
  names.slice(0, MOST_NAMES).join(separator) + (names.length > MOST_NAMES ? `${separator}and ${names.length - MOST_NAMES} more` : '');

async function changeGroup(context: NodeContext, optional: boolean): Promise<void> {
  const { document, name } = await lineOf(context);
  await vscode.workspace.applyEdit(editOf(document, setOptional(document.getText(), name, optional)));
}

/** In the whole product line. A name that is not possible is an error. */
export async function renameEverywhere(model: vscode.Uri, feature: string, newName: string): Promise<void> {
  const { uri, name } = await locate(model, feature);
  const place = await placeOfFeature(uri, name);
  if (!place) throw new Error(`'${feature}' is not in the text of the model any more.`);
  const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', uri, place.range.start, newName);
  await vscode.workspace.applyEdit(edit, { isRefactoring: true });
}

/** The menu of the features in the graph. All of them change the text of the model. */
export function registerGraphEditing(): vscode.Disposable {
  const askName = async (title: string, model: vscode.Uri, value = '') => {
    const taken = new Set(uvlNames((await vscode.workspace.openTextDocument(model)).getText()).uses.map(({ name }) => name));
    return vscode.window.showInputBox({
      title, value, prompt: 'Name of the feature', ignoreFocusOut: true, // the graph may take it back
      validateInput: (name) => nameProblem(name) ?? (name !== value && taken.has(name) ? `There is already a feature '${name}'.` : undefined),
    });
  };
  return vscode.Disposable.from(
    registerCommand('goToFeature', ({ feature, model }: NodeContext) => openFeature(vscode.Uri.parse(model), feature)),
    registerCommand('addChildFeature', async ({ feature, model }: NodeContext) => {
      const parent = await locate(vscode.Uri.parse(model), feature);
      const title = `New feature below '${feature}'`;
      const group = await vscode.window.showQuickPick(GROUP_NAMES.map((label) => ({ label, description: GROUP_HELP[label] })), { title, ignoreFocusOut: true });
      const name = group && (await askName(title, parent.uri));
      if (!name) return;
      const document = await vscode.workspace.openTextDocument(parent.uri);
      await vscode.workspace.applyEdit(editOf(document, addFeature(document.getText(), parent.name, name, group.label)));
      await openFeature(parent.uri, name, true);
    }),
    registerCommand('renameFeature', async ({ feature, model }: NodeContext) => {
      const { uri, name } = await locate(vscode.Uri.parse(model), feature);
      const newName = await askName(`Rename '${feature}'`, uri, name);
      if (newName && newName !== name) await renameEverywhere(uri, name, newName);
    }),
    registerCommand('makeFeatureMandatory', (context: NodeContext) => changeGroup(context, false)),
    registerCommand('makeFeatureOptional', (context: NodeContext) => changeGroup(context, true)),
    registerCommand('deleteFeature', deleteFeature),
  );
}
