import * as vscode from 'vscode';

import { planProducts, writeProducts, type Plan, type Products } from '../product/output';
import { registerCommand } from './commands';
import { readImports } from './imports';
import type { Models } from './models';
import { CONFIGURATION, TEMPLATE, type Project, type ProjectConfiguration, type Projects } from './projects';
import { withStop } from './run';

const PREVIEW = 'flamapy-preview';

const EXAMPLES = [
  { label: 'Ice creams', folder: 'icecream', detail: 'Three ice creams in text, with a mapping between features and names of the templates' },
  { label: 'Docker compose', folder: 'docker', detail: 'A docker-compose file with several services' },
];

type Item =
  | { kind: 'project'; project: Project }
  | { kind: 'group'; group: 'configurations' | 'templates' | 'features'; project: Project }
  | { kind: 'configuration'; project: Project; configuration: ProjectConfiguration; uri: vscode.Uri }
  | { kind: 'template'; project: Project; file: string }
  | { kind: 'feature'; project: Project; feature: string }
  | { kind: 'use'; project: Project; file: string; line: number; label: string }
  | { kind: 'problem'; message: string };

interface Generated {
  files: Record<string, string>;
  problems: Array<{ file: string; line: number | null; message: string }>;
}

/** The product lines of the workspace, and their products. */
export class ProductLine implements vscode.TreeDataProvider<Item>, vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly previews = new Map<string, string>();
  private readonly previewChanged = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.previewChanged.event;
  readonly onDidChangeTreeData: vscode.Event<void>;
  private readonly subscriptions: vscode.Disposable[];
  private saving: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly extension: vscode.Uri,
    private readonly models: Models,
    private readonly projects: Projects,
  ) {
    this.onDidChangeTreeData = projects.onDidChange;
    this.subscriptions = [
      this.previewChanged,
      projects.onDidChange(() => {
        void vscode.commands.executeCommand('setContext', 'flamapy.hasProductLine', projects.all.length > 0);
      }),
      vscode.window.registerTreeDataProvider('flamapy.productLine', this),
      vscode.workspace.registerTextDocumentContentProvider(PREVIEW, this),
      registerCommand('newProductLine', () => this.create()),
      registerCommand('generateProduct', (item?: Item | vscode.Uri) => this.generateOne(item)),
      registerCommand('generateAllProducts', (item?: Item) => this.generateAll(item)),
      registerCommand('showProductChanges', (item?: Item) => this.showChanges(item)),
      vscode.workspace.onDidSaveTextDocument((document) => this.saved(document)),
      registerCommand('previewProduct', (item?: Item | vscode.Uri) => this.preview(item)),
    ];
  }

  // --- View ---------------------------------------------------------------------------

  getChildren(item?: Item): Item[] {
    if (!item) return this.projects.all.map((project) => ({ kind: 'project', project }));
    if (item.kind === 'project') {
      const { project } = item;
      const groups = (['configurations', 'templates', 'features'] as const).map((group): Item => ({ kind: 'group', group, project }));
      return project.problem ? [{ kind: 'problem', message: project.problem }, ...groups.slice(0, 2)] : groups;
    }
    if (item.kind === 'group') {
      const { project, group } = item;
      switch (group) {
        case 'configurations':
          return project.configurations.map((configuration) => ({ kind: 'configuration', project, configuration, uri: configuration.uri }));
        case 'templates':
          return [...Object.keys(project.templates), ...project.copies].sort().map((file) => ({ kind: 'template', project, file }));
        case 'features':
          return [...new Set(project.trace?.uses.map(({ feature }) => feature))].sort((a, b) => a.localeCompare(b))
            .map((feature) => ({ kind: 'feature', project, feature }));
      }
    }
    if (item.kind === 'feature') {
      return item.project.trace!.uses.filter(({ feature }) => feature === item.feature)
        .map(({ file, line }) => ({ kind: 'use', project: item.project, file, line, label: `${file}:${line}` }));
    }
    return [];
  }

  getTreeItem(item: Item): vscode.TreeItem {
    const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
    const color = (id: string) => new vscode.ThemeColor(id);
    switch (item.kind) {
      case 'project': {
        const { folder, model } = item.project;
        const result = new vscode.TreeItem(folder.path.split('/').pop()!, Expanded);
        result.description = model.path.split('/').pop();
        result.iconPath = new vscode.ThemeIcon('package');
        result.contextValue = 'project';
        result.tooltip = folder.fsPath;
        return result;
      }
      case 'group': {
        const { project, group } = item;
        const label = { configurations: 'Configurations', templates: 'Templates', features: 'Features in the templates' }[group];
        const result = new vscode.TreeItem(label, group === 'configurations' ? Expanded : Collapsed);
        result.id = `${project.folder.toString()} ${group}`;
        result.contextValue = group;
        if (group === 'features') result.tooltip = 'Where the templates use each feature';
        return result;
      }
      case 'configuration': {
        const { name, uri, check, problem } = item.configuration;
        const result = new vscode.TreeItem(name);
        const reasons = check?.reasons.map(({ message }) => message) ?? [];
        result.description = problem ? 'cannot be read' : !check ? '' : check.state === 'invalid' ? 'not valid' : check.state === 'unchecked' ? 'not checked completely' : '';
        result.iconPath = !check ? new vscode.ThemeIcon(problem ? 'error' : 'circle-outline', problem ? color('list.errorForeground') : undefined)
          : check.state === 'valid' ? new vscode.ThemeIcon('pass', color('testing.iconPassed'))
            : check.state === 'unchecked' ? new vscode.ThemeIcon('question', color('list.warningForeground'))
              : new vscode.ThemeIcon('error', color('list.errorForeground'));
        result.tooltip = [`configs/${name}${CONFIGURATION}`, problem, ...reasons].filter(Boolean).join('\n');
        result.contextValue = check && check.state !== 'invalid' ? 'configuration valid' : 'configuration';
        result.command = { command: 'flamapy.editConfiguration', title: 'Edit', arguments: [uri] };
        return result;
      }
      case 'template': {
        const { project, file } = item;
        const result = new vscode.TreeItem(file);
        const isTemplate = TEMPLATE.test(file);
        result.resourceUri = vscode.Uri.joinPath(project.folder, 'templates', file);
        result.label = file;
        result.description = !isTemplate ? 'copied' : project.trace?.parts.includes(file) ? 'part of others' : '';
        result.iconPath = new vscode.ThemeIcon(isTemplate ? 'file-code' : 'file');
        result.command = { command: 'vscode.open', title: 'Open', arguments: [result.resourceUri] };
        return result;
      }
      case 'feature': {
        const result = new vscode.TreeItem(item.feature, Collapsed);
        result.iconPath = new vscode.ThemeIcon('symbol-field');
        result.description = String(this.getChildren(item).length);
        return result;
      }
      case 'use': {
        const result = new vscode.TreeItem(item.label, None);
        const start = new vscode.Position(item.line - 1, 0);
        result.iconPath = new vscode.ThemeIcon('go-to-file');
        result.command = {
          command: 'vscode.open', title: 'Open',
          arguments: [vscode.Uri.joinPath(item.project.folder, 'templates', item.file), { selection: new vscode.Range(start, start) }],
        };
        return result;
      }
      case 'problem': {
        const result = new vscode.TreeItem(item.message);
        result.iconPath = new vscode.ThemeIcon('error', color('list.errorForeground'));
        return result;
      }
    }
  }

  // --- Products -----------------------------------------------------------------------

  async pickProject(item?: Item): Promise<Project | undefined> {
    await this.projects.refresh(); // what was written just now, too
    const { all } = this.projects;
    if (item && 'project' in item) return all.find(({ folder }) => folder.toString() === item.project.folder.toString());
    if (all.length === 0) throw new Error('There is no product line in this folder: a model (.uvl) with the folders "configs" and "templates".');
    const editor = vscode.window.activeTextEditor;
    const active = editor && this.projects.of(editor.document.uri);
    if (active || all.length === 1) return active ?? all[0];
    return (await vscode.window.showQuickPick(
      all.map((project) => ({ label: vscode.workspace.asRelativePath(project.folder), project })), { placeHolder: 'Product line' }))?.project;
  }

  private async pickConfiguration(item?: Item | vscode.Uri): Promise<[Project, ProjectConfiguration] | undefined> {
    const uri = item instanceof vscode.Uri ? item : item && 'uri' in item ? item.uri : vscode.window.activeTextEditor?.document.uri;
    const project = uri && this.projects.of(uri) ? (await this.projects.refresh(), this.projects.of(uri)) : await this.pickProject();
    if (!project) return undefined;
    const known = uri && project.configurations.find((configuration) => configuration.uri.toString() === uri.toString());
    const configuration = known ?? (await vscode.window.showQuickPick(
      project.configurations.map((other) => ({ label: other.name, description: other.check?.state === 'invalid' ? 'not valid' : '', other })),
      { placeHolder: 'Configuration' }))?.other;
    return configuration && [project, configuration];
  }

  /** The files of the products. Throws when a template fails or a configuration is not valid. */
  private async make(project: Project, configurations: ProjectConfiguration[]): Promise<Products> {
    // Jinja templates are programs.
    if (!vscode.workspace.isTrusted) {
      throw new Error('Products are only generated in folders that you trust: templates can run code. Use "Workspaces: Manage Workspace Trust".');
    }
    if (!project.description) throw new Error('The model is not valid. Fix the problems and try again.');
    for (const { name, check, problem } of configurations) {
      if (!check || check.state === 'invalid') {
        throw new Error(`The configuration '${name}' is not valid: ${problem ?? check?.reasons.map(({ message }) => message).join('; ')}`);
      }
    }
    if (Object.keys(project.templates).length + project.copies.length === 0) throw new Error('The product line has no templates.');
    const worker = this.models.workerFor(() => project.modelText, project.model);
    const generated = (await withStop('Generating products', () => worker.stop(), async () => worker.call('products.generate', {
      model: project.modelText,
      imports: await readImports(project.modelText, project.model),
      mapping: project.mapping,
      templates: project.templates,
      configurations: Object.fromEntries(configurations.map(({ name, text }) => [name, text])),
    }))) as Record<string, Generated>;

    const copies: Record<string, Uint8Array> = {};
    for (const file of project.copies) {
      const uri = vscode.Uri.joinPath(project.folder, 'templates', file);
      copies[file] = await vscode.workspace.fs.readFile(uri);
    }
    const products: Products = {};
    for (const [name, { files, problems }] of Object.entries(generated)) {
      if (problems.length > 0) {
        const { file, line, message } = problems[0]!;
        throw new Error(`Nothing was generated: ${file}${line ? `, line ${line}` : ''}: ${message}`);
      }
      const twice = Object.keys(files).find((file) => file in copies);
      if (twice) throw new Error(`Nothing was generated: both a template and a file make ${twice}.`);
      products[name] = { ...copies };
      for (const [file, text] of Object.entries(files)) products[name][file] = new TextEncoder().encode(text);
    }
    return products;
  }

  /**
   * Writes the products. Over files of the user only if they say so; with `quiet` it does not
   * ask, and leaves them. Undefined when the user cancels.
   */
  async generate(project: Project, configurations: ProjectConfiguration[], quiet = false): Promise<{ plan: Plan; written: number; kept: number } | undefined> {
    const plan = await planProducts(project.folder.fsPath, await this.make(project, configurations));
    let replace = false;
    if (plan.replace.length > 0 && !quiet) {
      const files = plan.replace.map(({ file }) => `products/${file}`);
      const shown = files.slice(0, 10).join('\n') + (files.length > 10 ? `\n… and ${files.length - 10} more` : '');
      const answer = await vscode.window.showWarningMessage(
        `Replace ${files.length === 1 ? 'a file that was' : `${files.length} files that were`} not generated, or changed by hand?`,
        { modal: true, detail: shown }, 'Replace', 'Keep Them');
      if (!answer) return undefined;
      replace = answer === 'Replace';
    }
    return { plan, written: await writeProducts(plan, replace), kept: replace ? 0 : plan.replace.length };
  }

  private async write(project: Project, configurations: ProjectConfiguration[], skipped: string[] = []): Promise<void> {
    const done = await this.generate(project, configurations);
    if (!done) return;
    const { plan, written, kept } = done;
    const names = configurations.length === 1 ? `'${configurations[0]!.name}'` : `${configurations.length} products`;
    const parts = [
      `Generated ${names}: ${written} file${written === 1 ? '' : 's'} written`,
      plan.same.length ? `${plan.same.length} already up to date` : '',
      plan.remove.length ? `${plan.remove.length} removed` : '',
      kept ? `${kept} kept as they were` : '',
    ].filter(Boolean).join(', ');
    const target = vscode.Uri.joinPath(project.folder, 'products', configurations.length === 1 ? configurations[0]!.name : '');
    const report = skipped.length
      ? vscode.window.showWarningMessage(`${parts}. Not valid, so not generated: ${skipped.join(', ')}.`, 'Show')
      : vscode.window.showInformationMessage(`${parts}.`, 'Show');
    void report.then((answer) => answer && vscode.commands.executeCommand('revealInExplorer', target));
  }

  private async generateOne(item?: Item | vscode.Uri): Promise<void> {
    const picked = await this.pickConfiguration(item);
    if (picked) await this.write(picked[0], [picked[1]]);
  }

  private async generateAll(item?: Item): Promise<void> {
    const project = await this.pickProject(item);
    if (!project) return;
    if (project.problem) throw new Error(project.problem);
    const isValid = ({ check }: ProjectConfiguration) => check !== undefined && check.state !== 'invalid';
    const valid = project.configurations.filter(isValid);
    const skipped = project.configurations.filter((configuration) => !isValid(configuration)).map(({ name }) => name);
    if (valid.length === 0) throw new Error(skipped.length ? `No configuration is valid: ${skipped.join(', ')}.` : 'The product line has no configurations.');
    await this.write(project, valid, skipped);
  }

  // --- What changes -------------------------------------------------------------------

  /** The products that there are, or the one of a configuration, follow what is saved. */
  private saved({ uri }: vscode.TextDocument): void {
    if (!vscode.workspace.isTrusted || !vscode.workspace.getConfiguration('flamapy', uri).get('generateOnSave', false)) return;
    const isPart = (file: string) => /^(configs\/.*\.uvl\.json|templates\/.*|(?!products\/).*\.uvl|mapping\.csv)$/.test(file);
    const folder = this.projects.of(uri)?.folder;
    if (!folder || !isPart(uri.path.slice(folder.path.length + 1))) return;
    this.saving = this.saving.then(async () => {
      await this.projects.refresh();
      const project = this.projects.of(uri);
      if (!project) return;
      const own = project.configurations.filter((configuration) => configuration.uri.toString() === uri.toString());
      const products = new Map(await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(folder, 'products')).then((list) => list, () => []));
      const asked = (own.length ? own : project.configurations.filter(({ name }) => products.has(name)))
        .filter(({ check }) => check && check.state !== 'invalid');
      if (asked.length === 0) return;
      const done = await this.generate(project, asked, true);
      if (done) vscode.window.setStatusBarMessage(`$(check) Products: ${done.written} file${done.written === 1 ? '' : 's'} written${done.kept ? `, ${done.kept} changed by hand and kept` : ''}`, 5000);
    }).catch((error: Error) => void vscode.window.setStatusBarMessage(`$(error) Products not generated: ${error.message}`, 10_000));
  }

  /** The files that would change if all the products were generated now. Writes nothing. */
  private async showChanges(item?: Item): Promise<void> {
    const project = await this.pickProject(item);
    if (!project) return;
    const valid = project.configurations.filter(({ check }) => check && check.state !== 'invalid');
    if (valid.length === 0) throw new Error('No configuration is valid.');
    const plan = await planProducts(project.folder.fsPath, await this.make(project, valid));
    const products = vscode.Uri.joinPath(project.folder, 'products');
    const files = await Promise.all([
      ...plan.write.map(async ({ file, data }) => ({ file, data, note: (await exists(vscode.Uri.joinPath(products, file))) ? 'changes' : 'new' })),
      ...plan.replace.map(async ({ file, data }) => ({ file, data, note: 'changed by hand, or not generated' })),
      ...plan.remove.map(async (file) => ({ file, data: undefined, note: 'removed' })),
    ]);
    if (files.length === 0) {
      void vscode.window.showInformationMessage(`Nothing would change: the ${plan.same.length} files of the products are up to date.`);
      return;
    }
    const count = new Set(files.map(({ file }) => file.split('/')[0])).size;
    const picked = await vscode.window.showQuickPick(
      files.sort((a, b) => a.file.localeCompare(b.file)).map((file) => ({ label: file.file, description: file.note, ...file })),
      { title: `${files.length} file${files.length === 1 ? '' : 's'} of ${count} product${count === 1 ? '' : 's'} would change`, placeHolder: 'Choose one to see it. Nothing is written', matchOnDescription: true });
    if (!picked) return;
    if (picked.data) await this.compare(vscode.Uri.joinPath(products, picked.file), picked.data, picked.file);
    else await vscode.window.showTextDocument(vscode.Uri.joinPath(products, picked.file), { preview: true });
  }

  // --- Preview ------------------------------------------------------------------------

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.previews.get(uri.toString()) ?? '';
  }

  /** Shows a file of a product as it would be, next to the one that there is. Writes nothing. */
  private async preview(item?: Item | vscode.Uri): Promise<void> {
    const picked = await this.pickConfiguration(item);
    if (!picked) return;
    const [project, configuration] = picked;
    const { name } = configuration;
    const files = (await this.make(project, [configuration]))[name]!;
    const texts = Object.keys(files).filter((file) => !project.copies.includes(file));
    const file = texts.length === 1 ? texts[0] : await vscode.window.showQuickPick(texts, { placeHolder: `File of '${name}'` });
    if (!file) return;
    await this.compare(vscode.Uri.joinPath(project.folder, 'products', name, file), files[file]!, `${name}/${file}`);
  }

  /** A file as it would be, next to the one that there is. */
  private async compare(target: vscode.Uri, data: Uint8Array, title: string): Promise<void> {
    const preview = target.with({ scheme: PREVIEW });
    this.previews.set(preview.toString(), new TextDecoder().decode(data));
    this.previewChanged.fire(preview);
    if (await exists(target)) await vscode.commands.executeCommand('vscode.diff', target, preview, `${title} (now ↔ preview)`);
    else await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(preview), { preview: true });
  }

  // --- New ----------------------------------------------------------------------------

  private async create(): Promise<void> {
    const example = await vscode.window.showQuickPick(EXAMPLES, { placeHolder: 'Example to start from' });
    if (!example) return;
    const workspace = vscode.workspace.workspaceFolders?.[0]?.uri;
    const parent = (await vscode.window.showOpenDialog({
      title: 'Where to create the product line', openLabel: 'Create Here', canSelectFolders: true, canSelectFiles: false, defaultUri: workspace,
    }))?.[0];
    if (!parent) return;
    const taken = new Set((await vscode.workspace.fs.readDirectory(parent)).map(([name]) => name.toLowerCase()));
    let name = example.folder;
    for (let i = 2; taken.has(name); i++) name = `${example.folder}-${i}`;
    const folder = vscode.Uri.joinPath(parent, name);
    await vscode.workspace.fs.copy(vscode.Uri.joinPath(this.extension, 'dist/examples', example.folder), folder);
    if (!vscode.workspace.getWorkspaceFolder(folder)) {
      const answer = await vscode.window.showInformationMessage(`Created ${folder.fsPath}`, 'Open the Folder');
      if (answer) await vscode.commands.executeCommand('vscode.openFolder', folder);
      return;
    }
    await vscode.window.showTextDocument(vscode.Uri.joinPath(folder, 'model.uvl'));
    await this.projects.refresh();
    await vscode.commands.executeCommand('flamapy.productLine.focus');
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

function exists(uri: vscode.Uri): Promise<boolean> {
  return Promise.resolve(vscode.workspace.fs.stat(uri)).then(() => true, () => false);
}
