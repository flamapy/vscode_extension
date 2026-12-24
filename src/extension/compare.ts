import * as vscode from 'vscode';

import { impactText, onlyKnown, type Impact } from '../product/impact';
import { configurationText, parseConfiguration, type ModelDescription, type Values } from '../product/model';
import { comparisonText } from '../product/reasoning';
import { registerCommand } from './commands';
import type { Models } from './models';
import { check, describeModel, type ProjectConfiguration, type Projects } from './projects';
import type { Reasoner } from './reasoner';
import type { Results } from './results';
import { withStop } from './run';

/** The part of the API of the git extension of VS Code that is used here. */
interface GitApi {
  getRepository(uri: vscode.Uri): { show(ref: string, path: string): Promise<string> } | null;
}

/** Says what a change of the model does to the products. */
export function registerCompareCommand(models: Models, results: Results, reasoner: Reasoner, projects: Projects): vscode.Disposable {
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
    await projects.refresh();
    const project = projects.all.find((other) => other.model.toString() === model.uri.toString());
    const { text, broken } = await withStop(title, () => (worker.stop(), reasoner.stop()), async () => {
      const oldWorker = models.workerFor(() => old, model.uri);
      const before = await describeModel(oldWorker).catch((error: Error) => {
        throw new Error(`The older version cannot be compared: ${error.message}`);
      });
      const now = await describeModel(worker);
      const comparison = comparisonText(await reasoner.ask.compare(before, now));
      const impacts: Impact[] = [];
      for (const { name, text: content } of project?.configurations ?? []) {
        const config = configOf(content);
        if (!config) continue; // the Problems panel says why it cannot be read
        const [then, after] = [await check(oldWorker, before, config), await check(worker, now, config)];
        impacts.push({ name, before: then.state !== 'invalid', reasons: after.reasons.map(({ message }) => message) });
      }
      const stops = new Set(impacts.filter((impact) => impact.before && impact.reasons.length > 0).map(({ name }) => name));
      const configurations = impactText(impacts);
      return {
        text: configurations ? `${comparison}\n\nConfigurations\n${configurations}` : comparison,
        broken: { now, configurations: project?.configurations.filter(({ name }) => stops.has(name)) ?? [] },
      };
    });
    await results.show(title, text);
    const count = broken.configurations.length;
    if (count === 0) return;
    const answer = await vscode.window.showWarningMessage(
      `${count} configuration${count === 1 ? ' stops' : 's stop'} being valid with this version of the model.`, 'Fix Them');
    if (answer) await fix(broken.now, broken.configurations, reasoner);
  });
}

function configOf(text: string): Values | undefined {
  try {
    return parseConfiguration(text).config;
  } catch {
    return undefined;
  }
}

/** Changes as little as it can. The files stay open and not saved, for the user to look at them. */
async function fix(model: ModelDescription, configurations: ProjectConfiguration[], reasoner: Reasoner): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  const dropped = new Set<string>();
  const needs = new Set<string>();
  for (const { uri } of configurations) {
    const document = await vscode.workspace.openTextDocument(uri);
    const { file, config } = parseConfiguration(document.getText());
    const answer = await reasoner.ask.complete(model, onlyKnown(model, config));
    answer.dropped.forEach((name) => dropped.add(name));
    answer.needs.forEach((name) => needs.add(name));
    edit.replace(uri, new vscode.Range(0, 0, document.lineCount, 0), configurationText({ file, config: answer.config }));
  }
  await vscode.workspace.applyEdit(edit);
  for (const { uri } of configurations) await vscode.window.showTextDocument(uri, { preview: false, preserveFocus: true });
  const quoted = (names: Set<string>) => [...names].map((name) => `'${name}'`).join(', ');
  void vscode.window.showInformationMessage([
    'Look at the changes, and save them.',
    dropped.size ? `The decisions about ${quoted(dropped)} were changed.` : '',
    needs.size ? `Give a value to ${quoted(needs)}.` : '',
  ].filter(Boolean).join(' '));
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
