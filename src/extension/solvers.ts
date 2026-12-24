import * as vscode from 'vscode';

import { registerCommand } from './commands';
import type { Engine } from './engine';

/** Installs and removes the solvers and the other Python plugins of flamapy. */
export function registerSolverCommand(engine: Engine): vscode.Disposable {
  return registerCommand('manageSolvers', async () => {
    const { worker } = engine;
    const separator = (label: string) => ({ label, kind: vscode.QuickPickItemKind.Separator, run: undefined, done: '' });
    const known = worker.flamapyPlugins();
    const fromUrl = worker.urlPythonPlugins();
    const picked = await vscode.window.showQuickPick(
      [
        separator('Installed: choose one to remove it'),
        ...known.filter((plugin) => plugin.installed).map((plugin) => ({
          label: `$(check) ${plugin.label}`, description: plugin.version, detail: plugin.description,
          run: () => worker.removeFlamapyPlugin(plugin.key), done: `${plugin.label} removed`,
        })),
        ...fromUrl.map((plugin) => {
          const label = plugin.label ?? plugin.wheelRefs?.[0]?.split('/').pop() ?? 'Plugin';
          return { label: `$(check) ${label}`, detail: plugin.wheelRefs?.join(', '), run: () => worker.removePythonPlugin(plugin), done: `${label} removed` };
        }),
        separator('Not installed: choose one to install it'),
        ...known.filter((plugin) => !plugin.installed).map((plugin) => ({
          label: `$(cloud-download) ${plugin.label}`, description: plugin.available ? plugin.version : 'not available here yet',
          detail: plugin.note ?? plugin.description,
          run: () => worker.installFlamapyPlugin(plugin.key), done: `${plugin.label} installed`,
        })),
        {
          label: '$(link) Install a flamapy plugin from a URL…', detail: 'The address of a pure Python wheel (.whl)',
          run: installFromUrl, done: 'Plugin installed',
        },
      ],
      { placeHolder: 'Solvers and plugins of flamapy', matchOnDetail: true },
    );
    if (!picked?.run) return;
    const { run } = picked;
    const ended = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: picked.label.replace(/^\$\([^)]*\) /, '') }, run);
    if (ended !== false) vscode.window.setStatusBarMessage(picked.done, 3000);
  });

  async function installFromUrl(): Promise<false | void> {
    const url = await vscode.window.showInputBox({
      prompt: 'Address of the wheel. Only install plugins that you trust: they run in the analysis engine.',
      placeHolder: 'https://…/flamapy_plugin-1.0.0-py3-none-any.whl',
      ignoreFocusOut: true,
      validateInput: (value) => (/^https:\/\/\S+\.whl$/.test(value) ? undefined : 'An https address that ends in .whl'),
    });
    if (!url) return false;
    await engine.worker.installPythonPlugin({ wheelRefs: [url], label: url.split('/').pop() });
  }
}
