import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';

import type { EngineWorkerService } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/services';
import { checkConfiguration, type Check } from '../product/check';
import { lineOf } from '../product/edit';
import { featuresOf, parseConfiguration, type ModelDescription, type Values } from '../product/model';
import { usageOf } from '../product/usage';
import { uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import type { Models } from './models';
import type { Reasoner } from './reasoner';

// A product line is a folder with a model (.uvl) next to the folders `configs` and `templates`,
// and maybe a mapping.csv and the generated `products`.

export const CONFIGURATION = '.uvl.json';
export const TEMPLATE = /\.(jinja2?|j2)$/i;
/** Codes of the problems about the features that the configurations use. */
export const NEVER_USED = 'never-used';
export const ALWAYS_USED = 'always-used';
const REFRESH_AFTER_MS = 400;
const LEFT_OUT = '**/{node_modules,products,.git}/**';

export interface CheckedConfiguration extends Check {
  /** `unchecked`: neither this extension nor flamapy can check some constraints. */
  state: 'valid' | 'unchecked' | 'invalid';
}

export interface ProjectConfiguration {
  uri: vscode.Uri;
  name: string;
  text: string;
  check?: CheckedConfiguration;
  /** Why it could not be checked. */
  problem?: string;
}

interface Use {
  name: string;
  file: string;
  line: number;
}
export interface Trace {
  uses: Array<Use & { feature: string }>;
  unknown: Use[];
  problems: Array<{ file: string | null; line: number | null; message: string }>;
  parts: string[];
  unmapped: string[];
  /** The names that the mapping gives to the features. */
  handlers: Record<string, string[]>;
}

export interface Project {
  folder: vscode.Uri;
  model: vscode.Uri;
  modelText: string;
  description?: ModelDescription;
  problem?: string;
  mapping?: string;
  configurations: ProjectConfiguration[];
  templates: Record<string, string>;
  /** The files that are copied as they are. */
  copies: string[];
  trace?: Trace;
  /** The features that could be in a configuration and are in none, and those that are in all and could not be. */
  usage?: { never: string[]; always: string[] };
}

/** The text of a file, with the changes that are not saved yet. */
export async function textOf(uri: vscode.Uri): Promise<string> {
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
  return open ? open.getText() : new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

export async function describeModel(worker: EngineWorkerService): Promise<ModelDescription> {
  return (await worker.call('products.describeModel')) as ModelDescription;
}

/** Checks a configuration, with flamapy what is not logic between features. */
export async function check(worker: EngineWorkerService, model: ModelDescription, config: Values): Promise<CheckedConfiguration> {
  const result = checkConfiguration(model, config);
  if (result.reasons.length > 0) return { ...result, state: 'invalid' };
  if (result.unchecked.length === 0) return { ...result, state: 'valid' };
  const texts = result.unchecked.map(({ text }) => text).join('; ');
  if (result.plain) {
    const every = Object.fromEntries([...featuresOf(model.root)].map(({ name }) => [name, result.config[name] ?? false]));
    try {
      const answer = (await worker.call('executeFacadeOperationWithConfig', {
        action: { method: 'satisfiable_configuration', args: { full_configuration: true } },
        configs: { configuration_path: every },
      })) as { result: string };
      if (/true/i.test(answer.result)) return { ...result, unchecked: [], state: 'valid' };
      if (/false/i.test(answer.result)) {
        const message = `It does not satisfy ${result.unchecked.length === 1 ? 'the constraint' : 'one of the constraints'} ${texts}`;
        return { ...result, reasons: [{ message, feature: result.unchecked[0]!.features[0] }], state: 'invalid' };
      }
    } catch {
      // No solver of those installed can: it stays unchecked.
    }
  }
  return { ...result, state: 'unchecked' };
}

export class Projects implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly problems = vscode.languages.createDiagnosticCollection('flamapy-product-line');
  private readonly subscriptions: vscode.Disposable[];
  private timer: NodeJS.Timeout | undefined;
  private refreshing: Promise<void> | undefined;
  private again = false;
  all: Project[] = [];
  /** The last answers about the use of the features, by folder. */
  private readonly usages = new Map<string, { key: string; usage: Promise<Project['usage']> }>();

  /** On the folders of the projects, by path. */
  private readonly watchers = new Map<string, FSWatcher>();
  /** Those of the last time that the projects were read. */
  private foldersRead = new Set<string>();

  constructor(private readonly models: Models, private readonly reasoner: Reasoner) {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    const onFile = (uri: vscode.Uri) => this.onFile(uri);
    this.subscriptions = [
      this.changed, this.problems, watcher,
      watcher.onDidCreate(onFile), watcher.onDidChange(onFile), watcher.onDidDelete(onFile),
      vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => contentChanges.length > 0 && onFile(document.uri)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.later()),
    ];
    this.later();
  }

  private onFile(uri: vscode.Uri): void {
    if (this.isRelevant(uri)) this.later();
  }

  /**
   * On Linux, VS Code may miss for good what other programs change in a folder that was just
   * created. On Windows it does not, and there a folder watched like this cannot be renamed.
   */
  private watch(folder: vscode.Uri): void {
    const file = folder.fsPath;
    this.foldersRead.add(file);
    if (process.platform === 'win32' || this.watchers.has(file)) return;
    try {
      const watcher = watch(file, { persistent: false }, (event, name) => {
        this.onFile(name ? vscode.Uri.joinPath(folder, name) : folder);
        // Maybe the folder itself: another one with its name needs its own.
        if (event === 'rename' && name === path.basename(file)) this.unwatch(file, watcher);
      });
      watcher.on('error', () => this.unwatch(file, watcher));
      this.watchers.set(file, watcher);
    } catch { /* there is no such folder */ }
  }

  private unwatch(file: string, watcher: FSWatcher): void {
    watcher.close();
    if (this.watchers.get(file) === watcher) this.watchers.delete(file);
  }

  private isRelevant(uri: vscode.Uri): boolean {
    if (uri.scheme !== 'file' || /\/(node_modules|products|\.git)\//.test(vscode.workspace.asRelativePath(uri))) return false;
    if (/(\.uvl|\.uvl\.json|\/mapping\.csv)$/i.test(uri.path) || uri.path.includes('/templates/')) return true;
    // A folder that is created, moved or deleted.
    return /\/(templates|configs)$/.test(uri.path) || this.all.some(({ folder }) => `${folder.path}/`.startsWith(`${uri.path}/`));
  }

  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), REFRESH_AFTER_MS);
  }

  /** The project of a file. */
  of(uri: vscode.Uri): Project | undefined {
    return this.all
      .filter(({ folder }) => uri.path.startsWith(`${folder.path}/`))
      .sort((a, b) => b.folder.path.length - a.folder.path.length)[0];
  }

  configuration(uri: vscode.Uri): ProjectConfiguration | undefined {
    return this.of(uri)?.configurations.find((other) => other.uri.toString() === uri.toString());
  }

  /** Reads the projects again. What changes meanwhile is read after it. */
  async refresh(): Promise<void> {
    clearTimeout(this.timer);
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        this.foldersRead = new Set();
        try {
          this.all = await this.read();
        } catch (error) {
          console.error(error);
        }
      } while (this.again);
    })();
    await this.refreshing;
    this.refreshing = undefined;
    for (const [file, watcher] of this.watchers) if (!this.foldersRead.has(file)) this.unwatch(file, watcher);
    this.showProblems();
    this.changed.fire();
    void this.showUsage();
  }

  /** Later than the rest: it may take seconds, and only gives warnings. */
  private async showUsage(): Promise<void> {
    const { all } = this;
    for (const project of all) await this.usageOf(project);
    if (this.all === all && all.some(({ usage }) => usage)) this.showProblems();
  }

  private async read(): Promise<Project[]> {
    const folders = new Map<string, vscode.Uri[]>();
    for (const uri of await vscode.workspace.findFiles('**/*.uvl', LEFT_OUT)) {
      if (uri.scheme !== 'file') continue;
      const folder = path.posix.dirname(uri.path);
      folders.set(folder, [...(folders.get(folder) ?? []), uri]);
    }
    const projects: Project[] = [];
    for (const [folderPath, uris] of [...folders].sort(([a], [b]) => a.localeCompare(b))) {
      const folder = uris[0]!.with({ path: folderPath });
      const names = new Map(await vscode.workspace.fs.readDirectory(folder));
      const isFolder = (name: string) => ((names.get(name) ?? 0) & vscode.FileType.Directory) !== 0;
      if (!isFolder('templates') && !isFolder('configs')) continue;
      const model = uris.find((uri) => uri.path.endsWith('/model.uvl')) ?? (await mainOf(uris.sort((a, b) => a.path.localeCompare(b.path))));
      projects.push(await this.readProject(folder, model, names.has('mapping.csv')));
    }
    return projects;
  }

  private async readProject(folder: vscode.Uri, model: vscode.Uri, hasMapping: boolean): Promise<Project> {
    // Before reading them, to miss nothing.
    for (const uri of [folder, vscode.Uri.joinPath(folder, 'configs'), vscode.Uri.joinPath(folder, 'templates')]) this.watch(uri);
    const project: Project = { folder, model, modelText: await textOf(model), configurations: [], templates: {}, copies: [] };
    const files = (pattern: string) => vscode.workspace.findFiles(new vscode.RelativePattern(folder, pattern), null);
    if (hasMapping) project.mapping = await textOf(vscode.Uri.joinPath(folder, 'mapping.csv'));
    for (const uri of await files('templates/**/*')) {
      const file = uri.path.slice(folder.path.length + '/templates/'.length);
      if (file.endsWith('.DS_Store')) continue;
      this.watch(vscode.Uri.joinPath(uri, '..'));
      if (TEMPLATE.test(file)) project.templates[file] = await textOf(uri);
      else project.copies.push(file);
    }
    project.copies.sort();
    for (const uri of await files(`configs/*${CONFIGURATION}`)) {
      project.configurations.push({ uri, name: path.posix.basename(uri.path, CONFIGURATION), text: await textOf(uri) });
    }
    project.configurations.sort((a, b) => a.name.localeCompare(b.name));

    const worker = this.models.workerFor(() => project.modelText, project.model);
    try {
      project.description = await describeModel(worker);
    } catch (error) {
      project.problem = (error as Error).message;
      return project;
    }
    for (const configuration of project.configurations) {
      try {
        configuration.check = await check(worker, project.description, parseConfiguration(configuration.text).config);
      } catch (error) {
        configuration.problem = (error as Error).message;
      }
    }
    try {
      project.trace = (await worker.call('products.trace', {
        features: [...featuresOf(project.description.root)].map(({ name }) => name),
        templates: project.templates,
        mapping: project.mapping,
      })) as Trace;
    } catch (error) {
      project.problem = (error as Error).message;
    }
    return project;
  }

  /** The features that no configuration has, or that all have. Also leaves them in the project. */
  async usageOf(project: Project): Promise<Project['usage']> {
    const { folder, configurations, description } = project;
    if (!description) return undefined;
    const configs = configurations.flatMap(({ check: result }) => (result && result.state !== 'invalid' ? [result.config] : []));
    if (configs.length === 0) return undefined;
    const key = JSON.stringify([description, configs]);
    const known = this.usages.get(folder.toString());
    if (known?.key === key) return (project.usage = await known.usage);
    const usage = this.findUsage(description, configs).catch(() => {
      this.usages.delete(folder.toString()); // another time
      return undefined;
    });
    this.usages.set(folder.toString(), { key, usage });
    return (project.usage = await usage);
  }

  private async findUsage(description: ModelDescription, configs: Values[]): Promise<Project['usage']> {
    const reasoning = this.reasoner.ask;
    const scopes = await reasoning.propagate(description, {});
    const { never, always } = usageOf(description, configs, new Set(scopes[0]!.selected));
    // The dead features are a problem of the model, not of the configurations.
    const { impossible } = never.length ? await reasoning.cover(description, never, 100) : { impossible: [] as string[] };
    return { never: never.filter((name) => !impossible.includes(name)), always };
  }

  private showProblems(): void {
    this.problems.clear();
    const found = new Map<string, vscode.Diagnostic[]>();
    const add = (uri: vscode.Uri, text: string, line: number, word: string | undefined, message: string, severity: vscode.DiagnosticSeverity, code?: string) => {
      const content = text.split('\n')[line] ?? '';
      const at = word ? wordIn(content, word) : -1;
      const start = at < 0 ? content.length - content.trimStart().length : at;
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(line, start, line, at < 0 ? content.trimEnd().length : at + word!.length), message, severity);
      diagnostic.source = 'flamapy';
      diagnostic.code = code;
      found.set(uri.toString(), [...(found.get(uri.toString()) ?? []), diagnostic]);
    };
    const { Error: ERROR, Warning: WARNING, Information: INFO } = vscode.DiagnosticSeverity;
    for (const { folder, configurations, templates, trace, mapping = '', model, modelText, usage } of this.all) {
      const root = uvlNames(modelText).uses[0];
      const about = (names: string[], message: string, code: string) => {
        if (names.length === 0 || !root) return;
        const line = modelText.slice(0, root.start).split('\n').length - 1;
        const shown = names.slice(0, 10).map((name) => `'${name}'`).join(', ') + (names.length > 10 ? ` and ${names.length - 10} more` : '');
        add(model, modelText, line, modelText.slice(root.start, root.end), `${message}: ${shown}`, INFO, code);
      };
      about(usage?.never ?? [], 'No configuration has these features', NEVER_USED);
      about(usage?.always ?? [], 'Every configuration has these features, which are optional', ALWAYS_USED);
      for (const { uri, text, check: result, problem } of configurations) {
        if (problem) add(uri, text, 0, undefined, problem, ERROR);
        for (const { message, feature } of result?.reasons ?? []) add(uri, text, lineOf(text, feature), feature, message, ERROR);
        if (result?.state === 'unchecked') {
          const texts = result.unchecked.map((constraint) => constraint.text).join('; ');
          add(uri, text, lineOf(text, undefined), 'config', `These constraints could not be checked: ${texts}`, INFO);
        }
      }
      const template = (file: string) => vscode.Uri.joinPath(folder, 'templates', file);
      const mappingUri = vscode.Uri.joinPath(folder, 'mapping.csv');
      for (const { file, line, message } of trace?.problems ?? []) {
        if (file === null) add(mappingUri, mapping, 0, undefined, message, ERROR);
        else add(template(file), templates[file] ?? '', (line ?? 1) - 1, undefined, message, ERROR);
      }
      for (const { file, line, name } of trace?.unknown ?? []) {
        add(template(file), templates[file]!, line - 1, name, `The model has no feature '${name}', nor the mapping`, WARNING);
      }
      for (const feature of trace?.unmapped ?? []) {
        const line = mapping.split('\n').findIndex((row) => row.replace(/^\s*"?/, '').startsWith(feature));
        add(mappingUri, mapping, Math.max(line, 0), feature, `The model has no feature '${feature}'`, WARNING);
      }
    }
    for (const [uri, diagnostics] of found) this.problems.set(vscode.Uri.parse(uri), diagnostics);
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const [file, watcher] of this.watchers) this.unwatch(file, watcher);
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

/** The model of a folder with several: the first one that the others do not import. */
async function mainOf(uris: vscode.Uri[]): Promise<vscode.Uri> {
  if (uris.length === 1) return uris[0]!;
  const imported = new Set<string>();
  for (const uri of uris) {
    for (const { file } of uvlNames(await textOf(uri)).imports) imported.add(vscode.Uri.joinPath(uri, '..', file).toString());
  }
  return uris.find((uri) => !imported.has(uri.toString())) ?? uris[0]!;
}

/** Where a whole word is in a line, or -1. */
export function wordIn(line: string, word: string): number {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return line.search(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'u'));
}
