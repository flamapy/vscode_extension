import * as vscode from 'vscode';

import { comparisonText } from '../product/reasoning';
import { registerCommand } from './commands';
import type { Models } from './models';
import { describeModel } from './projects';
import type { Reasoner } from './reasoner';
import type { Results } from './results';
import { withStop } from './run';

/** The part of the API of the git extension of VS Code that is used here. */
interface GitApi {
  getRepository(uri: vscode.Uri): { show(ref: string, path: string): Promise<string> } | null;
}

/** Says what a change of the model does to the products. */
export function registerCompareCommand(models: Models, results: Results, reasoner: Reasoner): vscode.Disposable {
  return registerCommand('compareModels', async () => {
    const model = models.require();
    await model.requireValid();
    const committed = await lastCommit(model.uri);
    const choice = await vscode.window.showQuickPick([
      ...(committed !== undefined ? [{ label: 'The last commit', detail: 'What this file was in git', text: async () => committed }] : []),
      ...(model.document.isDirty && model.uri.scheme === 'file'
        ? [{ label: 'The saved file', detail: 'Without the changes that are not saved', text: () => read(model.uri) }] : []),
      { label: 'Another model…', detail: 'An older version, in another .uvl file', text: async () => {
        const uri = (await vscode.window.showOpenDialog({ title: 'Older version', filters: { 'Feature models': ['uvl'] }, defaultUri: model.folder }))?.[0];
        return uri && read(uri);
      } },
    ], { placeHolder: 'Compare the products of this model with those of…' });
    const old = await choice?.text();
    if (!choice || old === undefined) return;
    const title = `Compared with ${choice.label === 'Another model…' ? 'another model' : choice.label.toLowerCase()}`;
    const { worker } = model;
    const text = await withStop(title, () => (worker.stop(), reasoner.stop()), async () => {
      const before = await describeModel(models.workerFor(() => old)).catch((error: Error) => {
        throw new Error(`The older version cannot be compared: ${error.message}`);
      });
      return comparisonText(await reasoner.ask.compare(before, await describeModel(worker)));
    });
    await results.show(title, text);
  });
}

async function read(uri: vscode.Uri): Promise<string> {
  return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

/** The text of a file in the last commit. Undefined when git does not have it. */
async function lastCommit(uri: vscode.Uri): Promise<string | undefined> {
  if (uri.scheme !== 'file') return undefined;
  try {
    const git = await vscode.extensions.getExtension<{ getAPI(version: 1): GitApi }>('vscode.git')?.activate();
    return await git?.getAPI(1).getRepository(uri)?.show('HEAD', uri.fsPath);
  } catch {
    return undefined;
  }
}
