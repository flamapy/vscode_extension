import path from 'node:path';
import * as vscode from 'vscode';

import { inConfiguration, inMapping, inModel, inTemplate, type Place } from '../product/rename';
import { nameProblem, uvlNames } from '../product/uvlNames';
import { CONFIGURATION, wordIn, type Project, type Projects } from './projects';

// Go to the definition of a feature, find its references, and rename it in the whole product
// line: the model, the configurations, the mapping and the templates.

const MODEL: vscode.DocumentFilter = { language: 'uvl' };
const NAMES: vscode.DocumentSelector = [MODEL, { pattern: `**/*${CONFIGURATION}` }, { pattern: '**/mapping.csv' }];
const EVERYWHERE: vscode.DocumentSelector = [...(NAMES as vscode.DocumentFilter[]), { pattern: '**/templates/**' }];

interface Found {
  name: string;
  range: vscode.Range;
}

export function registerNavigation(projects: Projects): vscode.Disposable {
  /** The feature at a position of any file of a product line. */
  async function featureAt(document: vscode.TextDocument, position: vscode.Position): Promise<Found | undefined> {
    const text = document.getText();
    const offset = document.offsetAt(position);
    const found = (name: string, start: number, end: number): Found =>
      ({ name, range: new vscode.Range(document.positionAt(start), document.positionAt(end)) });
    if (document.languageId === 'uvl') {
      const use = uvlNames(text).uses.find(({ start, end }) => start <= offset && offset <= end);
      return use && found(use.name, use.start, use.end);
    }
    const project = await projectOf(document.uri);
    if (!project) return undefined;
    const names = [...uvlNames(project.modelText).uses].filter(({ declaration }) => declaration).map(({ name }) => name);
    if (document.fileName.endsWith(CONFIGURATION) || path.basename(document.fileName) === 'mapping.csv') {
      const places = document.fileName.endsWith(CONFIGURATION) ? inConfiguration : inMapping;
      for (const name of names) {
        const place = places(text, name).find(({ start, end }) => start <= offset && offset <= end);
        if (place) return found(name, place.start, place.end);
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
          return { name: use.feature, range: new vscode.Range(position.line, start, position.line, at) };
        }
      }
    }
    return undefined;
  }

  async function projectOf(uri: vscode.Uri): Promise<Project | undefined> {
    if (projects.all.length === 0) await projects.refresh();
    return projects.of(uri);
  }

  /** Every place of a feature. With `newName`, only what a renaming has to change. */
  async function placesOf(model: vscode.Uri, name: string, newName?: string): Promise<Array<{ document: vscode.TextDocument; places: Place[] }>> {
    await projects.refresh(); // what is written just now, too
    const project = projects.of(model);
    const result: Array<{ document: vscode.TextDocument; places: Place[] }> = [];
    const look = async (uri: vscode.Uri, find: (text: string) => Place[]) => {
      const document = await vscode.workspace.openTextDocument(uri);
      const places = find(document.getText());
      if (places.length > 0) result.push({ document, places });
    };
    await look(model, (text) => inModel(text, name, newName));
    if (!project || project.model.toString() !== model.toString()) return result;
    for (const { uri } of project.configurations) await look(uri, (text) => inConfiguration(text, name, newName));
    if (project.mapping !== undefined) await look(vscode.Uri.joinPath(project.folder, 'mapping.csv'), (text) => inMapping(text, name, newName));
    const uses = project.trace?.uses.filter(({ feature }) => feature === name) ?? [];
    for (const file of new Set(uses.map((use) => use.file))) {
      const mine = uses.filter((use) => use.file === file);
      // The name that the mapping gives to a feature stays, also when it is the same.
      const kept = new Set(project.trace!.handlers[name] ?? []);
      for (const used of new Set(mine.map((use) => use.name))) {
        if (newName !== undefined && (used !== name || kept.has(used))) continue;
        const lines = new Set(mine.filter((use) => use.name === used).map(({ line }) => line));
        await look(vscode.Uri.joinPath(project.folder, 'templates', file), (text) => inTemplate(text, used, lines, newName));
      }
    }
    return result;
  }

  const rangeOf = (document: vscode.TextDocument, { start, end }: Place) =>
    new vscode.Range(document.positionAt(start), document.positionAt(end));

  /** The model where the feature of a file is declared. */
  async function modelOf(document: vscode.TextDocument): Promise<vscode.Uri | undefined> {
    return document.languageId === 'uvl' ? document.uri : (await projectOf(document.uri))?.model;
  }

  return vscode.Disposable.from(
    vscode.languages.registerDefinitionProvider(EVERYWHERE, {
      async provideDefinition(document, position) {
        const [feature, uri] = [await featureAt(document, position), await modelOf(document)];
        if (!feature || !uri) return undefined;
        const model = await vscode.workspace.openTextDocument(uri);
        const use = uvlNames(model.getText()).uses.find(({ name, declaration }) => declaration && name === feature.name);
        return use && [{
          originSelectionRange: feature.range, targetUri: uri,
          targetRange: new vscode.Range(model.positionAt(use.start), model.positionAt(use.end)),
        }];
      },
    }),
    vscode.languages.registerReferenceProvider(EVERYWHERE, {
      async provideReferences(document, position, { includeDeclaration }) {
        const [feature, uri] = [await featureAt(document, position), await modelOf(document)];
        if (!feature || !uri) return undefined;
        const files = await placesOf(uri, feature.name);
        return files.flatMap(({ document: file, places }) => {
          const declared = uvlNames(file.languageId === 'uvl' ? file.getText() : '').uses.find((use) => use.declaration && use.name === feature.name);
          return places.filter(({ start }) => includeDeclaration || start !== declared?.start).map((place) => new vscode.Location(file.uri, rangeOf(file, place)));
        });
      },
    }),
    vscode.languages.registerRenameProvider(NAMES, {
      async prepareRename(document, position) {
        const feature = await featureAt(document, position);
        if (!feature) throw new Error('There is no feature here.');
        return { range: feature.range, placeholder: feature.name };
      },
      async provideRenameEdits(document, position, typed) {
        const [feature, uri] = [await featureAt(document, position), await modelOf(document)];
        if (!feature || !uri) throw new Error('There is no feature here.');
        const newName = typed.replace(/^"(.*)"$/, '$1');
        const problem = nameProblem(newName);
        if (problem) throw new Error(problem);
        const edit = new vscode.WorkspaceEdit();
        if (newName === feature.name) return edit;
        const model = await vscode.workspace.openTextDocument(uri);
        if (uvlNames(model.getText()).uses.some(({ name }) => name === newName)) throw new Error(`There is already a feature '${newName}'.`);
        for (const { document: file, places } of await placesOf(uri, feature.name, newName)) {
          for (const place of places) edit.replace(file.uri, rangeOf(file, place), place.newText);
        }
        return edit;
      },
    }),
  );
}
