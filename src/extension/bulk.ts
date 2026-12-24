import path from 'node:path';
import type { OperationResult } from '@flamapy/ide-plugin-api';
import * as vscode from 'vscode';

import type { EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { checkConfiguration } from '../product/check';
import { configurationText, featuresOf, type ModelDescription, type Values } from '../product/model';
import { freeNames, signature } from '../product/usage';
import { registerCommand } from './commands';
import type { Models } from './models';
import { ALWAYS_USED, CONFIGURATION, NEVER_USED, type Project, type Projects } from './projects';
import type { Reasoner } from './reasoner';
import { withStop } from './run';

type Way = 'never' | 'always' | 'features' | 'pairs' | 'triples' | 'random' | 'all';

interface Made {
  configs: Values[];
  /** Features that no product can have, or that all have to. */
  impossible?: string[];
}

const MOST = 1000;

/** Creates many configurations at once, for the products to test. */
export function registerBulkCommands(models: Models, projects: Projects, reasoner: Reasoner, pickProject: (item?: unknown) => Promise<Project | undefined>): vscode.Disposable {
  async function create(item?: unknown, asked?: Way): Promise<void> {
    const project = await pickProject(item);
    if (!project) return;
    const { description } = project;
    if (!description) throw new Error('The model is not valid. Fix the problems and try again.');
    const way = asked ?? (await pickWay(project, description));
    if (!way) return;
    const most = way === 'never' || way === 'always' ? 100 : await askNumber(way);
    if (!most) return;

    const worker = models.workerFor(() => project.modelText, project.model);
    const { configs, impossible = [] } = await withStop('Creating configurations', () => (worker.stop(), reasoner.stop()), async () =>
      make(way, most, description, worker, reasoner.ask, await projects.usageOf(project)));
    const { fresh, chosen } = await writeNewConfigurations(
      projects, project, configs, way === 'never' || way === 'features' ? 'features' : way === 'always' ? 'without' : way, most);
    const quoted = impossible.map((name) => `'${name}'`).join(', ');
    const toFill = [...featuresOf(description.root)].filter(({ type, name }) => type !== 'Boolean' && chosen.some((config) => JSON.stringify(config).includes(JSON.stringify(name))));
    void vscode.window.showInformationMessage([
      `Created ${chosen.length} configuration${chosen.length === 1 ? '' : 's'}.`,
      configs.length > fresh.length ? `${configs.length - fresh.length} already existed.` : '',
      fresh.length > most ? `There are ${fresh.length - most} more.` : '',
      toFill.length ? `Look at the values of ${toFill.map(({ name }) => `'${name}'`).join(', ')}: they are 0 or empty.` : '',
      impossible.length ? (way === 'always' ? `Every product needs ${quoted}.` : `No product can have ${quoted}.`) : '',
    ].filter(Boolean).join(' '));
  }

  return vscode.Disposable.from(
    registerCommand('createConfigurations', (item?: unknown) => create(item)),
    registerCommand('createMissingConfigurations', (project: unknown, way: Way) => create(project, way)),
    vscode.languages.registerCodeActionsProvider('uvl', {
      provideCodeActions(document, _, { diagnostics }) {
        const project = projects.of(document.uri);
        if (!project) return [];
        return diagnostics.flatMap((diagnostic) => {
          const [title, way] = diagnostic.code === NEVER_USED ? ['Create configurations with these features', 'never'] as const
            : diagnostic.code === ALWAYS_USED ? ['Create configurations without these features', 'always'] as const : [];
          if (!title) return [];
          const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
          action.diagnostics = [diagnostic];
          action.command = { command: 'flamapy.createMissingConfigurations', title, arguments: [{ project }, way] };
          return [action];
        });
      },
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
  );
}

/** Writes in new files the configurations that the product line does not have yet. */
export async function writeNewConfigurations(
  projects: Projects, project: Project, configs: Values[], prefix: string, most = MOST,
): Promise<{ fresh: Values[]; chosen: Values[]; names: string[] }> {
  const known = new Set(project.configurations.map(({ check }) => check && signature(check.config)));
  const fresh: Values[] = [];
  for (const config of configs) {
    const complete = checkConfiguration(project.description!, config).config;
    const id = signature(complete);
    if (known.has(id)) continue;
    known.add(id);
    fresh.push(complete);
  }
  const chosen = fresh.slice(0, most);
  const names = freeNames(prefix, chosen.length, project.configurations.map(({ name }) => name));
  for (const [i, config] of chosen.entries()) {
    const uri = vscode.Uri.joinPath(project.folder, 'configs', `${names[i]}${CONFIGURATION}`);
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(configurationText({ file: path.posix.basename(project.model.path), config })));
  }
  await projects.refresh();
  return { fresh, chosen, names };
}

async function pickWay({ usage }: Project, { root }: ModelDescription): Promise<Way | undefined> {
  const plain = [...featuresOf(root)].every(({ type, instances }) => type === 'Boolean' && !instances);
  const ways: Array<vscode.QuickPickItem & { way: Way }> = [
    ...(usage?.never.length ? [{ way: 'never' as const, label: 'The features that no configuration has', detail: usage.never.join(', ') }] : []),
    { way: 'features', label: 'Every feature', detail: 'A few configurations that have, together, every feature' },
    ...(plain ? [
      { way: 'pairs' as const, label: 'Every pair of features', detail: 'Pairwise testing: each two features together, only one of them, and none' },
      { way: 'triples' as const, label: 'Every three features', detail: 'As the pairs, with three. More configurations' },
      { way: 'random' as const, label: 'Random', detail: 'Any of the possible configurations, all with the same probability' },
      { way: 'all' as const, label: 'All', detail: 'Every configuration that the model allows' },
    ] : []),
  ];
  const placeHolder = plain ? 'What the new configurations have to cover'
    : 'What to cover (pairs, random and all need a model without numbers, texts or several instances)';
  return (await vscode.window.showQuickPick(ways, { placeHolder }))?.way;
}

async function askNumber(way: Way): Promise<number | undefined> {
  const answer = await vscode.window.showInputBox({
    title: way === 'random' ? 'How many configurations' : 'How many configurations, at most',
    value: way === 'random' ? '10' : '100',
    ignoreFocusOut: true,
    validateInput: (typed) => /^\d+$/.test(typed) && Number(typed) >= 1 && Number(typed) <= MOST ? undefined : `A number between 1 and ${MOST}`,
  });
  return answer === undefined ? undefined : Number(answer);
}

async function make(way: Way, most: number, model: ModelDescription, worker: EngineWorkerService, reasoning: Reasoner['ask'], usage: Project['usage']): Promise<Made> {
  const run = async (method: string, args: object) => (await worker.call('executeFacadeOperation', { method, args, asView: true })) as { result: string };
  const operation = async (method: string, args: object): Promise<Made> => {
    const view = JSON.parse((await run(method, args)).result) as OperationResult;
    if (view.kind !== 'configurations') throw new Error('flamapy found no configurations.');
    return { configs: view.configurations.map(({ selected }) => Object.fromEntries(selected.map((name) => [name, true]))) };
  };
  switch (way) {
    case 'never':
      return reasoning.cover(model, usage?.never ?? [], most);
    case 'features':
      return reasoning.cover(model, [...featuresOf(model.root)].map(({ name }) => name), most + 1);
    case 'always': {
      const configs: Values[] = [];
      let rest = usage?.always ?? [];
      while (rest.length > 0 && configs.length < most) {
        const { config, dropped } = await reasoning.complete(model, Object.fromEntries(rest.map((name) => [name, false])), { defaults: true });
        if (dropped.length === rest.length) return { configs, impossible: rest };
        configs.push(config);
        rest = dropped;
      }
      return { configs };
    }
    case 'pairs':
      return operation('t_wise_sampling', { t: 2 });
    case 'triples':
      return operation('t_wise_sampling', { t: 3 });
    case 'random':
      return operation('sampling', { size: most });
    case 'all': {
      const view = JSON.parse((await run('configurations_number', {})).result) as { value: string };
      if (Number(view.value) > most) throw new Error(`The model allows ${view.value} configurations, more than ${most}. Nothing was created.`);
      return operation('configurations', {});
    }
  }
}
