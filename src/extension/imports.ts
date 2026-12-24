import * as vscode from 'vscode';

import { importOf, uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import { textOf } from './projects';

// The models that import others: `parts.engine as e` is parts/engine.uvl, and the feature
// Electric of that file is e.Electric in the one that imports it.

/** A feature, in the file that declares it. */
export interface Declared {
  uri: vscode.Uri;
  name: string;
}

const MOST_FILES = 200;
const importedBy = (model: vscode.Uri, file: string) => vscode.Uri.joinPath(model, '..', ...file.split('/'));

/** Whether it is worth reading: most models import nothing. */
const mayImport = (text: string) => /^imports\b/m.test(text);

/** The files that a model needs, also those of its imports, by their path from its folder. */
export function readImports(text: string, model: vscode.Uri): Promise<Record<string, string>> | undefined {
  if (model.scheme === 'untitled' || !mayImport(text)) return undefined;
  const files: Record<string, string> = {};
  const read = async (content: string, folder: string): Promise<void> => {
    for (const { file } of uvlNames(content).imports) {
      const path = folder + file;
      if (path in files || Object.keys(files).length >= MOST_FILES) continue;
      const imported = await textOf(importedBy(model, path)).catch(() => undefined);
      if (imported === undefined) continue; // flamapy says that it is missing
      files[path] = imported;
      await read(imported, path.slice(0, path.lastIndexOf('/') + 1));
    }
  };
  return read(text, '').then(() => files);
}

/** Where the feature that a model calls `name` is declared. */
export async function locate(model: vscode.Uri, name: string, depth = 0): Promise<Declared> {
  const text = await textOf(model).catch(() => '');
  const from = mayImport(text) && depth < 50 ? importOf(uvlNames(text).imports, name) : undefined;
  return from ? locate(importedBy(model, from.file), name.slice(from.prefix.length + 1), depth + 1) : { uri: model, name };
}

/** The place of a feature in the file that declares it. */
export async function placeOfFeature(model: vscode.Uri, name: string): Promise<vscode.Location | undefined> {
  const { uri, name: local } = await locate(model, name);
  const document = await vscode.workspace.openTextDocument(uri);
  const use = uvlNames(document.getText()).uses.find((other) => other.declaration && other.name === local);
  return use && new vscode.Location(uri, new vscode.Range(document.positionAt(use.start), document.positionAt(use.end)));
}

/** Shows a feature in the text of its model. */
export async function openFeature(model: vscode.Uri, name: string, preserveFocus = false): Promise<vscode.TextEditor | undefined> {
  const place = await placeOfFeature(model, name);
  if (!place) return undefined;
  // Where the model already is, and not over a graph or a table.
  const known = vscode.window.tabGroups.all.find(({ tabs }) =>
    tabs.some(({ input }) => input instanceof vscode.TabInputText && input.uri.toString() === place.uri.toString()));
  const document = await vscode.workspace.openTextDocument(place.uri);
  return vscode.window.showTextDocument(document, { selection: place.range, viewColumn: known?.viewColumn ?? vscode.ViewColumn.One, preserveFocus });
}

/** The models of the workspace that have the features of `target`, and what each writes before their names. */
export async function modelsWith(target: vscode.Uri): Promise<Array<{ model: vscode.Uri; prefix: string }>> {
  const all = await vscode.workspace.findFiles('**/*.uvl', '**/{node_modules,products,.git}/**');
  const importsOf = new Map<string, Array<{ prefix: string; uri: string }>>();
  for (const uri of all) {
    const text = await textOf(uri).catch(() => '');
    importsOf.set(uri.toString(), !mayImport(text) ? [] : uvlNames(text).imports.map(({ prefix, file }) => ({ prefix, uri: importedBy(uri, file).toString() })));
  }
  const prefixes = (uri: string, seen: string[]): string[] => uri === target.toString() ? [''] : seen.includes(uri) ? []
    : (importsOf.get(uri) ?? []).flatMap((other) => prefixes(other.uri, [...seen, uri]).map((rest) => `${other.prefix}.${rest}`));
  return [
    { model: target, prefix: '' },
    ...all.filter((uri) => uri.toString() !== target.toString())
      .flatMap((model) => prefixes(model.toString(), []).map((prefix) => ({ model, prefix }))),
  ];
}
