import JSZip from 'jszip';
import * as vscode from 'vscode';

import { registerCommand } from './commands';
import type { Engine } from './engine';
import type { Model, Models } from './models';

const WEB_IDE = 'https://ide.flamapy.org/';
const UVLHUB = 'https://www.uvlhub.io/dataset/import/';
// Browsers and servers refuse longer addresses.
const MAX_MODEL_IN_LINK = 8000;

const EXPORTS = [
  { label: 'AFM', extension: 'afm' },
  { label: 'Glencoe', extension: 'gfm.json' },
  { label: 'JSON', extension: 'json' },
  { label: 'SPLOT', extension: 'sxfm' },
  { label: 'UVL', extension: 'uvl' },
];
const IMPORTS = ['gfm.json', 'afm', 'fide', 'json', 'xml'];

const SAMPLES = [
  { label: 'Pizza', description: 'Type level', file: 'pizza.uvl' },
  { label: 'SmartWatch', description: 'Boolean level', file: 'smart-watch.uvl' },
  { label: 'Data VIZ', description: 'Boolean level', file: 'visualization.uvl' },
  { label: 'Xiaomi SmartBand 8', description: 'Boolean level', file: 'xiaomi-band-8.uvl' },
];

/** Asks where to save something made from a model. */
export async function saveAs(model: Model, name: string, data: Uint8Array | string): Promise<vscode.Uri | undefined> {
  const folder = model.folder ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  const extension = name.slice(name.indexOf('.') + 1);
  const target = await vscode.window.showSaveDialog({
    defaultUri: folder && vscode.Uri.joinPath(folder, name),
    filters: { [extension.toUpperCase()]: [extension] },
  });
  if (target) {
    await vscode.workspace.fs.writeFile(target, typeof data === 'string' ? new TextEncoder().encode(data) : data);
  }
  return target;
}

export function baseName(model: Model): string {
  return model.uri.path.split('/').pop()!.replace(/\.uvl$/i, '');
}

/** The model for the address of a link, as the web IDE reads it. */
export function linkText(text: string): string {
  const encoded = Buffer.from(text, 'utf8').toString('base64');
  if (encoded.length > MAX_MODEL_IN_LINK) throw new Error('The model is too large for a link.');
  return encoded;
}

export function registerFileCommands(extension: vscode.Uri, engine: Engine, models: Models): vscode.Disposable {
  const command = registerCommand<[vscode.Uri?]>;

  async function openNew(content: string): Promise<void> {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'uvl', content }));
  }

  return vscode.Disposable.from(
    command('newFromSample', async () => {
      const sample = await vscode.window.showQuickPick(SAMPLES, { placeHolder: 'Sample model' });
      if (!sample) return;
      const file = vscode.Uri.joinPath(extension, 'dist/models', sample.file);
      await openNew(new TextDecoder().decode(await vscode.workspace.fs.readFile(file)));
    }),

    command('importModel', async (uri) => {
      const source = uri ?? (await vscode.window.showOpenDialog({
        title: 'Model to import',
        filters: { 'Feature models': [...new Set(IMPORTS.map((format) => format.split('.').pop()!))] },
      }))?.[0];
      if (!source) return;
      const name = source.path.split('/').pop()!;
      const fileExtension = IMPORTS.find((format) => name.toLowerCase().endsWith(`.${format}`));
      if (!fileExtension) throw new Error(`${name} is not in a known format: .${IMPORTS.join(', .')}`);
      const fileContent = new TextDecoder().decode(await vscode.workspace.fs.readFile(source));
      let model: string;
      try {
        model = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Window, title: `Importing ${name}` },
          () => engine.worker.call('importModel', { fileContent, fileExtension }) as Promise<string>,
        );
      } catch (error) {
        throw new Error(`${name} could not be imported. ${(error as Error).message}`);
      }
      await openNew(model);
    }),

    command('exportModel', async () => {
      const model = models.require();
      await model.requireValid();
      const format = await vscode.window.showQuickPick(
        EXPORTS.map((entry) => ({ ...entry, description: `.${entry.extension}` })), { placeHolder: 'Format' });
      if (!format) return;
      await saveAs(model, `${baseName(model)}.${format.extension}`, await model.analysis.exportModel(format.extension));
    }),

    command('copyLink', async () => {
      const url = new URL('editor', WEB_IDE);
      url.searchParams.set('model', linkText(models.require().store.getText()));
      await vscode.env.clipboard.writeText(url.href);
      vscode.window.setStatusBarMessage('Link copied: it opens the model in ide.flamapy.org', 4000);
    }),

    command('sendToUvlhub', async () => {
      const model = models.require();
      await model.requireValid();
      const raw = new URL('raw/model.uvl', WEB_IDE);
      raw.searchParams.set('model', linkText(model.store.getText()));
      const url = new URL(UVLHUB);
      url.searchParams.set('import', raw.href);
      await vscode.env.openExternal(vscode.Uri.parse(url.href, true));
    }),

    command('downloadConfigurator', async () => {
      const model = models.require();
      await model.requireValid();
      const file = vscode.Uri.joinPath(extension, 'dist/flamapy.conf.zip');
      const zip = await JSZip.loadAsync(await vscode.workspace.fs.readFile(file));
      zip.file('models/FeatureModel.uvl', model.store.getText());
      await saveAs(model, 'configurator.zip', await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
    }),
  );
}
