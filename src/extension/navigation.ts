import path from 'node:path';
import * as vscode from 'vscode';

import { featuresOf, isSelected, type Feature, type ModelDescription, type Values } from '../product/model';
import { inConfiguration, inMapping, inModel, inTemplate, type Place } from '../product/rename';
import { nameProblem, uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import { locate, modelsWith, placeOfFeature, type Declared } from './imports';
import type { Models } from './models';
import { CONFIGURATION, describeModel, wordIn, type Project, type Projects } from './projects';

// Go to the definition of a feature, find its references, and rename it in the whole product
// line: the model, the configurations, the mapping and the templates.

const MODEL: vscode.DocumentFilter = { language: 'uvl' };
const NAMES: vscode.DocumentSelector = [MODEL, { pattern: `**/*${CONFIGURATION}` }, { pattern: '**/mapping.csv' }];
const EVERYWHERE: vscode.DocumentSelector = [...(NAMES as vscode.DocumentFilter[]), { pattern: '**/templates/**' }];

interface Found {
  /** As the model `from` calls it. */
  name: string;
  from: vscode.Uri;
  range: vscode.Range;
}

export function registerNavigation(projects: Projects, models: Models): vscode.Disposable {
  /** The feature at a position of any file of a product line. */
  async function featureAt(document: vscode.TextDocument, position: vscode.Position): Promise<Found | undefined> {
    const text = document.getText();
    const offset = document.offsetAt(position);
    const found = (name: string, start: number, end: number, from = document.uri): Found =>
      ({ name, from, range: new vscode.Range(document.positionAt(start), document.positionAt(end)) });
    if (document.languageId === 'uvl') {
      const use = uvlNames(text).uses.find(({ start, end }) => start <= offset && offset <= end);
      return use && found(use.name, use.start, use.end);
    }
    const project = await projectOf(document.uri);
    if (!project) return undefined;
    const names = project.description ? [...featuresOf(project.description.root)].map(({ name }) => name)
      : uvlNames(project.modelText).uses.filter(({ declaration }) => declaration).map(({ name }) => name);
    if (document.fileName.endsWith(CONFIGURATION) || path.basename(document.fileName) === 'mapping.csv') {
      const places = document.fileName.endsWith(CONFIGURATION) ? inConfiguration : inMapping;
      for (const name of names) {
        const place = places(text, name).find(({ start, end }) => start <= offset && offset <= end);
        if (place) return found(name, place.start, place.end, project.model);
      }
      return undefined;
    }
    // A template: flamapy knows which names of a line are features, maybe with other names.
    const file = document.uri.path.slice(project.folder.path.length + '/templates/'.length);
    const line = document.lineAt(position.line).text;
    for (const use of project.trace?.uses ?? []) {
      if (use.file !== file || use.line !== position.line + 1) continue;
      for (let at = 0, next = wordIn(line, use.name); next >= 0; next = wordIn(line.slice(at), use.name)) {
        const start = at + next;
        at = start + use.name.length;
        if (start <= position.character && position.character <= at) {
          return { name: use.feature, from: project.model, range: new vscode.Range(position.line, start, position.line, at) };
        }
      }
    }
    return undefined;
  }

  async function projectOf(uri: vscode.Uri): Promise<Project | undefined> {
    if (projects.all.length === 0) await projects.refresh();
    return projects.of(uri);
  }

  /**
   * Every place of a feature: in its file, in the models that import it, and in their product
   * lines. With `newName`, only what a renaming has to change.
   */
  async function placesOf(declared: Declared, newName?: string): Promise<Array<{ document: vscode.TextDocument; places: Place[] }>> {
    await projects.refresh(); // what is written just now, too
    const result: Array<{ document: vscode.TextDocument; places: Place[] }> = [];
    const look = async (uri: vscode.Uri, find: (text: string) => Place[]) => {
      const document = await vscode.workspace.openTextDocument(uri);
      const places = find(document.getText());
      if (places.length > 0) result.push({ document, places });
    };
    for (const { model, prefix } of await modelsWith(declared.uri)) {
      const name = prefix + declared.name;
      const newFull = newName === undefined ? undefined : prefix + newName;
      await look(model, (text) => inModel(text, name, newName));
      const project = projects.of(model);
      if (!project || project.model.toString() !== model.toString()) continue;
      for (const { uri } of project.configurations) await look(uri, (text) => inConfiguration(text, name, newFull));
      if (project.mapping !== undefined) await look(vscode.Uri.joinPath(project.folder, 'mapping.csv'), (text) => inMapping(text, name, newFull));
      const uses = project.trace?.uses.filter(({ feature }) => feature === name) ?? [];
      for (const file of new Set(uses.map((use) => use.file))) {
        const mine = uses.filter((use) => use.file === file);
        // The name that the mapping gives to a feature stays, also when it is the same.
        const kept = new Set(project.trace!.handlers[name] ?? []);
        for (const used of new Set(mine.map((use) => use.name))) {
          if (newName !== undefined && (used !== name || kept.has(used))) continue;
          const lines = new Set(mine.filter((use) => use.name === used).map(({ line }) => line));
          await look(vscode.Uri.joinPath(project.folder, 'templates', file), (text) => inTemplate(text, used, lines, newFull));
        }
      }
    }
    return result;
  }

  const descriptions = new WeakMap<vscode.TextDocument, { text: string; description: Promise<ModelDescription | undefined> }>();
  /** The model as flamapy reads it. Undefined while it is not valid. */
  async function descriptionOf(uri: vscode.Uri): Promise<ModelDescription | undefined> {
    const model = models.get(uri);
    if (!model) return projects.of(uri)?.description;
    const text = model.document.getText();
    const known = descriptions.get(model.document);
    // With imports the text is not all that it depends on.
    if (known?.text === text && uvlNames(text).imports.length === 0) return known.description;
    const description = model.requireValid().then(() => describeModel(model.worker)).catch(() => undefined);
    descriptions.set(model.document, { text, description });
    return description;
  }

  async function hoverOf({ name, from, range }: Found): Promise<vscode.Hover | undefined> {
    const [description, place] = [await descriptionOf(from), await placeOfFeature(from, name)];
    const parts: string[] = [];
    const at = description && whereIs(description.root, name);
    if (at) parts.push(at);
    const constraints = description?.constraints.filter(({ features }) => features.includes(name)).map(({ text }) => text) ?? [];
    if (constraints.length > 0) parts.push(`${constraints.length} constraint${constraints.length === 1 ? '' : 's'}:\n${code(constraints.slice(0, 5).join('\n'))}${constraints.length > 5 ? `\nand ${constraints.length - 5} more` : ''}`);
    const project = projects.of(from);
    if (project && project.model.toString() === from.toString()) {
      const configs = project.configurations.flatMap(({ check }) => (check ? [check.config] : []));
      if (configs.length > 0) parts.push(`In ${configs.filter((config) => has(config, name)).length} of ${configs.length} configurations.`);
      const files = [...new Set(project.trace?.uses.filter(({ feature }) => feature === name).map(({ file }) => file))];
      if (files.length > 0) parts.push(`In the templates ${files.slice(0, 5).map((file) => `\`${file}\``).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}.`);
    }
    if (parts.length === 0) return undefined;
    // Its line has the attributes.
    const line = place && (await vscode.workspace.openTextDocument(place.uri)).lineAt(place.range.start.line).text.trim();
    return new vscode.Hover(new vscode.MarkdownString([...(line ? [code(line)] : []), ...parts].join('\n\n')), range);
  }

  const rangeOf = (document: vscode.TextDocument, { start, end }: Place) =>
    new vscode.Range(document.positionAt(start), document.positionAt(end));

  const renameProvider: vscode.RenameProvider = {
    async prepareRename(document, position) {
      const feature = await featureAt(document, position);
      if (!feature) throw new Error('There is no feature here.');
      return { range: feature.range, placeholder: (await locate(feature.from, feature.name)).name };
    },
    async provideRenameEdits(document, position, typed) {
      const feature = await featureAt(document, position);
      if (!feature) throw new Error('There is no feature here.');
      const declared = await locate(feature.from, feature.name);
      const newName = typed.replace(/^"(.*)"$/, '$1');
      const problem = nameProblem(newName);
      if (problem) throw new Error(problem);
      const edit = new vscode.WorkspaceEdit();
      if (newName === declared.name) return edit;
      const model = await vscode.workspace.openTextDocument(declared.uri);
      if (uvlNames(model.getText()).uses.some(({ name }) => name === newName)) throw new Error(`There is already a feature '${newName}'.`);
      for (const { document: file, places } of await placesOf(declared, newName)) {
        for (const place of places) edit.replace(file.uri, rangeOf(file, place), place.newText);
      }
      return edit;
    },
  };

  // VS Code asks only the last one that was registered. The language server of UVL (UVLS) starts
  // later, and only knows the models: the configurations and the templates would keep the old name.
  let rename = vscode.languages.registerRenameProvider(NAMES, renameProvider);
  let timer: NodeJS.Timeout | undefined;
  const renaming = vscode.Disposable.from(
    { dispose: () => rename.dispose() },
    vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => {
      if (textEditor.document.languageId !== 'uvl' || !vscode.extensions.getExtension('caradhras.uvls-code')?.isActive) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const last = rename;
        rename = vscode.languages.registerRenameProvider(NAMES, renameProvider);
        last.dispose();
      }, 100);
    }),
  );

  return vscode.Disposable.from(
    vscode.languages.registerHoverProvider(EVERYWHERE, {
      async provideHover(document, position) {
        const feature = await featureAt(document, position);
        return feature && hoverOf(feature);
      },
    }),
    vscode.languages.registerDefinitionProvider(EVERYWHERE, {
      async provideDefinition(document, position) {
        const feature = await featureAt(document, position);
        const place = feature && (await placeOfFeature(feature.from, feature.name));
        return place && [{ originSelectionRange: feature.range, targetUri: place.uri, targetRange: place.range }];
      },
    }),
    vscode.languages.registerReferenceProvider(EVERYWHERE, {
      async provideReferences(document, position, { includeDeclaration }) {
        const feature = await featureAt(document, position);
        if (!feature) return undefined;
        const declared = await locate(feature.from, feature.name);
        const place = await placeOfFeature(declared.uri, declared.name);
        return (await placesOf(declared)).flatMap(({ document: file, places }) => places.map((other) => new vscode.Location(file.uri, rangeOf(file, other))))
          .filter(({ uri, range }) => includeDeclaration || !place || uri.toString() !== place.uri.toString() || !range.isEqual(place.range));
      },
    }),
    renaming,
    { dispose: () => clearTimeout(timer) },
  );
}

const code = (text: string) => `\`\`\`uvl\n${text}\n\`\`\``;

function has(config: Values, name: string): boolean {
  return Object.entries(config).some(([key, value]) =>
    isSelected(value) && (key === name || (Array.isArray(value) && value.some((instance) => has(instance, name)))));
}

/** 'Optional feature of `Phone`.' */
function whereIs(feature: Feature, name: string): string | undefined {
  if (feature.name === name) return 'The root of the model.';
  for (const { cardinality: [min, max], children } of feature.groups) {
    const child = children.find((other) => other.name === name);
    if (child) {
      const kind = children.length === 1 && max === 1 ? (min === 1 ? 'Mandatory feature' : 'Optional feature')
        : min === 1 && max === 1 ? `One of the ${children.length} alternatives`
          : min === 1 && (max === null || max === children.length) ? `One of the ${children.length} features of an *or* group` : `In a group [${min}..${max ?? '*'}]`;
      const instances = child.instances ? `, with ${child.instances[0]} to ${child.instances[1] ?? 'any number of'} instances` : '';
      return `${kind} of \`${feature.name}\`${child.type === 'Boolean' ? '' : `, of type ${child.type}`}${instances}.`;
    }
    for (const other of children) {
      const found = whereIs(other, name);
      if (found) return found;
    }
  }
  return undefined;
}
