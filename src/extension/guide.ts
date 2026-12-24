import * as vscode from 'vscode';

import { registerCommand } from './commands';

/** The documentation of the extension, which comes with it. */
export function registerGuideCommand(extension: vscode.Uri): vscode.Disposable {
  return registerCommand('openGuide', () => vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.joinPath(extension, 'docs/README.md')));
}
