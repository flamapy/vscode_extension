import * as vscode from 'vscode';

import { runCommand } from '../product/command';
import { apart, suspectsOf, suspectsText, type Suspect, type Tested } from '../product/suspects';
import { writeNewConfigurations } from './bulk';
import { registerCommand } from './commands';
import type { ProductLine } from './productLine';
import type { Project, ProjectConfiguration, Projects } from './projects';
import type { Reasoner } from './reasoner';
import type { Results } from './results';

const SHOWN_LINES = 20;

/** Runs a command of the user in each product, in the Testing view of VS Code. */
export class ProductTests implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController('flamapy.products', 'Products');
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly projects: Projects,
    private readonly productLine: ProductLine,
    private readonly results: Results,
    private readonly reasoner: Reasoner,
  ) {
    const profile = this.controller.createRunProfile('Generate and Test', vscode.TestRunProfileKind.Run,
      (request, token) => this.run(request, token).catch((error: Error) => void vscode.window.showErrorMessage(error.message)), true);
    this.subscriptions = [
      this.controller, profile,
      projects.onDidChange(() => this.show()),
      registerCommand('testProducts', async (item?: unknown) => {
        const project = await productLine.pickProject(item as never);
        if (!project) return;
        this.show();
        const tests = this.controller.items.get(project.folder.toString());
        await this.run(new vscode.TestRunRequest(tests && [tests], undefined, profile), undefined);
      }),
    ];
    this.show();
  }

  private show(): void {
    this.controller.items.replace(this.projects.all.map((project) => {
      const known = this.controller.items.get(project.folder.toString());
      const item = known ?? this.controller.createTestItem(project.folder.toString(), project.folder.path.split('/').pop()!, project.model);
      item.children.replace(project.configurations.map(({ name, uri }) =>
        item.children.get(name) ?? this.controller.createTestItem(name, name, uri)));
      return item;
    }));
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken | undefined): Promise<void> {
    if (!vscode.workspace.isTrusted) throw new Error('Products are only generated and tested in folders that you trust. Use "Workspaces: Manage Workspace Trust".');
    await this.projects.refresh();
    const excluded = new Set(request.exclude?.map((item) => item));
    const isAsked = (item: vscode.TestItem): boolean => !excluded.has(item)
      && (!request.include || request.include.includes(item) || Boolean(item.parent && !excluded.has(item.parent) && request.include.includes(item.parent)));
    for (const project of this.projects.all) {
      const items = this.controller.items.get(project.folder.toString());
      const asked = project.configurations.flatMap((configuration): Array<[ProjectConfiguration, vscode.TestItem]> => {
        const item = items?.children.get(configuration.name);
        return item && isAsked(item) ? [[configuration, item]] : [];
      });
      if (asked.length > 0 && !token?.isCancellationRequested) await this.test(project, asked, request, token);
    }
  }

  private async test(
    project: Project, asked: Array<[ProjectConfiguration, vscode.TestItem]>, request: vscode.TestRunRequest, token: vscode.CancellationToken | undefined,
  ): Promise<void> {
    const command = await commandOf(project);
    if (!command) return;
    const settings = vscode.workspace.getConfiguration('flamapy', project.folder);
    const seconds = settings.get('testTimeout', 300);
    const run = this.controller.createTestRun(request, project.folder.path.split('/').pop());
    const tested: Tested[] = [];
    try {
      const valid = asked.filter(([{ check }, item]) => {
        if (check && check.state !== 'invalid') return true;
        run.skipped(item);
        return false;
      });
      for (const [, item] of valid) run.enqueued(item);
      if (valid.length === 0) throw new Error('No configuration is valid, so there is nothing to test.');
      const done = await this.productLine.generate(project, valid.map(([configuration]) => configuration));
      if (!done) return; // the user did not want to replace their files
      const abort = new AbortController();
      const stopped = vscode.Disposable.from(run.token.onCancellationRequested(() => abort.abort()), token?.onCancellationRequested(() => abort.abort()) ?? { dispose() {} });
      const waiting = [...valid];
      const work = async () => {
        for (let next = waiting.shift(); next && !abort.signal.aborted; next = waiting.shift()) {
          const [{ name, check }, item] = next;
          run.started(item);
          let output = '';
          const say = (text: string) => {
            output = (output + text).slice(-20_000);
            run.appendOutput(text.replace(/\r?\n/g, '\r\n'), undefined, item);
          };
          run.appendOutput(`\r\n[${name}] ${command}\r\n`, undefined, item);
          const { code, why, seconds: took } = await runCommand(command, vscode.Uri.joinPath(project.folder, 'products', name).fsPath, {
            seconds, signal: abort.signal, onOutput: say, env: { FLAMAPY_PRODUCT: name },
          });
          if (why === 'stopped') {
            run.skipped(item);
            continue;
          }
          const end = output.trimEnd().split(/\r?\n/).slice(-SHOWN_LINES).join('\n');
          if (code === 0) run.passed(item, took * 1000);
          else if (why) run.errored(item, new vscode.TestMessage(why === 'timeout' ? `It did not end in ${seconds} seconds.\n${end}` : `The command failed to start.\n${end}`), took * 1000);
          else run.failed(item, new vscode.TestMessage(`The command ended with the code ${code}.\n${end}`), took * 1000);
          tested.push({ config: check!.config, passed: code === 0 });
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(16, settings.get('testJobs', 1))) }, work));
      stopped.dispose();
    } catch (error) {
      for (const [, item] of asked) run.errored(item, new vscode.TestMessage((error as Error).message));
      throw error;
    } finally {
      run.end();
    }
    // The run has ended: it does not wait for the user to close the message.
    void this.report(project, tested).catch((error: Error) => void vscode.window.showErrorMessage(error.message));
  }

  /** What the products that fail have in common. */
  private async report(project: Project, tested: Tested[]): Promise<void> {
    const failures = tested.filter(({ passed }) => !passed).length;
    const summary = `${tested.length - failures} of ${tested.length} products passed.`;
    if (failures === 0 || !project.description) {
      if (tested.length > 0) void vscode.window.showInformationMessage(summary);
      return;
    }
    const suspects = suspectsOf(project.description, tested);
    if (tested.length > 1) await this.results.show('Tests of the products', `${summary}\n\n${suspectsText(suspects, tested)}`);
    const best = suspects.filter(({ failed }) => failed === suspects[0]!.failed);
    const button = 'Create Configurations to Tell Them Apart';
    const unclear = best.length > 1 || Boolean(best[0]?.same.length);
    const answer = await vscode.window.showWarningMessage(
      `${summary}${unclear ? ' Several features could be the reason: more products would tell which.' : ''}`, ...(unclear ? [button] : []));
    if (answer === button) await this.tellApart(project, best);
  }

  private async tellApart(project: Project, suspects: Suspect[]): Promise<void> {
    const configs = [];
    for (const decisions of apart(suspects)) {
      const { config, dropped } = await this.reasoner.ask.complete(project.description!, decisions, { defaults: true });
      if (dropped.length === 0) configs.push(config);
    }
    const { names } = await writeNewConfigurations(this.projects, project, configs, 'suspect');
    void vscode.window.showInformationMessage(names.length
      ? `Created ${names.join(', ')}. Test the products again.` : 'The model allows no other products that tell them apart.');
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

/** The command of the settings. The first time, asks for it and keeps it there. */
async function commandOf({ folder }: Project): Promise<string | undefined> {
  const settings = vscode.workspace.getConfiguration('flamapy', folder);
  const known = settings.get('testCommand', '').trim();
  if (known) return known;
  const typed = (await vscode.window.showInputBox({
    title: 'Command that tests a product',
    prompt: 'It runs in the folder of each product, which passes when the command ends well (with code 0). It is saved in the settings of the workspace.',
    placeHolder: 'npm test', ignoreFocusOut: true,
  }))?.trim();
  if (typed) {
    const many = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    await settings.update('testCommand', typed, many ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace);
  }
  return typed;
}
