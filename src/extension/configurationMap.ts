import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

import { mapRows } from '../product/usage';
import { uvlNames } from '../product/uvlNames';
import { registerCommand } from './commands';
import type { Project, Projects } from './projects';
import { escapeHtml } from './resultHtml';

/** The table of the features and the configurations of a product line, in a tab. */
export class ConfigurationMap implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly projects: Projects, pickProject: (item?: unknown) => Promise<Project | undefined>) {
    this.subscriptions = [
      registerCommand('showConfigurationMap', async (item?: unknown) => {
        const project = await pickProject(item);
        if (project) this.open(project);
      }),
      projects.onDidChange(() => {
        for (const [key, panel] of this.panels) {
          const project = this.find(key);
          if (project) void panel.webview.postMessage({ table: tableHtml(project) });
        }
      }),
    ];
  }

  private find(key: string): Project | undefined {
    return this.projects.all.find(({ folder }) => folder.toString() === key);
  }

  private open(project: Project): void {
    if (!project.description) throw new Error('The model is not valid. Fix the problems and try again.');
    const key = project.folder.toString();
    const known = this.panels.get(key);
    if (known) return known.reveal();
    const panel = vscode.window.createWebviewPanel('flamapy.map', `Configurations of ${project.folder.path.split('/').pop()}`,
      vscode.ViewColumn.Active, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
    this.panels.set(key, panel);
    panel.onDidDispose(() => this.panels.delete(key));
    panel.webview.onDidReceiveMessage(async ({ configuration, feature }: { configuration?: number; feature?: string }) => {
      const current = this.find(key);
      if (!current) return;
      if (configuration !== undefined) {
        const uri = current.configurations[configuration]?.uri;
        if (uri) await vscode.commands.executeCommand('flamapy.editConfiguration', uri);
      } else if (feature !== undefined) {
        const document = await vscode.workspace.openTextDocument(current.model);
        const use = uvlNames(document.getText()).uses.find(({ name, declaration }) => declaration && name === feature);
        const selection = use && new vscode.Range(document.positionAt(use.start), document.positionAt(use.end));
        await vscode.window.showTextDocument(document, { selection });
      }
    });
    panel.webview.html = pageHtml(tableHtml(project));
  }

  dispose(): void {
    for (const panel of this.panels.values()) panel.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

export function tableHtml({ description, configurations }: Pick<Project, 'description' | 'configurations'>): string {
  if (!description) return '<p>The model is not valid.</p>';
  if (configurations.length === 0) return '<p>The product line has no configurations.</p>';
  const rows = mapRows(description, configurations.map(({ check }) => check?.config ?? {}));
  const heads = configurations.map(({ name, check }, i) => {
    const bad = !check || check.state === 'invalid';
    return `<th scope="col"><button data-configuration="${i}"${bad ? ' class="bad" title="Not valid"' : ''}>${escapeHtml(name)}${bad ? ' (not valid)' : ''}</button></th>`;
  });
  const lines = rows.map(({ name, depth, abstract, cells }) => {
    const count = cells.filter(Boolean).length;
    const kind = count === 0 ? 'none' : count === cells.length ? 'all' : 'some';
    return `<tr data-kind="${kind}"><th scope="row" style="padding-left:${depth * 1.2 + 0.5}em"><button data-feature="${escapeHtml(name)}"${abstract ? ' class="abstract"' : ''}>${escapeHtml(name)}</button></th>${
      cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}<td class="count">${count} of ${cells.length}</td></tr>`;
  });
  return `<table><thead><tr><th scope="col">Feature</th>${heads.join('')}<th scope="col">Used in</th></tr></thead><tbody>${lines.join('')}</tbody></table>`;
}

function pageHtml(table: string): string {
  const nonce = randomBytes(16).toString('hex');
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'" />
    <title>Configurations</title>
    <style>
      body { padding: 0; }
      label { display: block; padding: 0.7em 1em; }
      select { color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border); padding: 0.2em; }
      table { border-collapse: collapse; margin: 0 1em 1em; }
      th, td { padding: 0.25em 0.8em; border-bottom: 1px solid var(--vscode-panel-border); text-align: center; }
      tr > :first-child { text-align: left; position: sticky; left: 0; background: var(--vscode-editor-background); }
      thead th { position: sticky; top: 0; background: var(--vscode-editor-background); z-index: 1; }
      thead th:first-child { z-index: 2; }
      tbody th { font-weight: normal; }
      button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
      button:hover, button:focus-visible { color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
      .abstract { font-style: italic; }
      .bad { color: var(--vscode-errorForeground); }
      .count { color: var(--vscode-descriptionForeground); }
      [data-kind=none] .count { color: var(--vscode-editorWarning-foreground); }
    </style>
  </head>
  <body>
    <label>Show
      <select>
        <option value="">every feature</option>
        <option value="some">the features that make a difference</option>
        <option value="none">the features that no configuration has</option>
        <option value="all">the features that every configuration has</option>
      </select>
    </label>
    <main>${table}</main>
    <script nonce="${nonce}">
      const vscode = acquireVsCodeApi();
      const select = document.querySelector('select');
      const main = document.querySelector('main');
      const filter = () => {
        for (const row of main.querySelectorAll('[data-kind]')) row.hidden = select.value !== '' && row.dataset.kind !== select.value;
      };
      select.addEventListener('change', filter);
      main.addEventListener('click', ({ target }) => {
        const { configuration, feature } = target.dataset;
        if (configuration !== undefined) vscode.postMessage({ configuration: Number(configuration) });
        else if (feature !== undefined) vscode.postMessage({ feature });
      });
      // The table is made by the extension, with every name escaped.
      addEventListener('message', ({ data }) => { main.innerHTML = data.table; filter(); });
    </script>
  </body>
</html>`;
}
