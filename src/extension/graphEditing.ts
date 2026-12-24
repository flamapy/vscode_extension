import * as vscode from 'vscode';

import { addFeature, GROUP_NAMES } from '../product/uvlTree';
import { nameProblem, uvlNames } from '../product/uvlNames';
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
      const places = addFeature(document.getText(), parent.name, name, group.label);
      if (places.length === 0) throw new Error(`'${feature}' is not in the text of the model any more.`);
      await vscode.workspace.applyEdit(editOf(document, places));
      await openFeature(parent.uri, name, true);
    }),
    registerCommand('renameFeature', async ({ feature, model }: NodeContext) => {
      const { uri, name } = await locate(vscode.Uri.parse(model), feature);
      const place = await placeOfFeature(uri, name);
      if (!place) throw new Error(`'${feature}' is not in the text of the model any more.`);
      const newName = await askName(`Rename '${feature}'`, uri, name);
      if (!newName || newName === name) return;
      const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', uri, place.range.start, newName);
      await vscode.workspace.applyEdit(edit, { isRefactoring: true });
    }),
  );
}
