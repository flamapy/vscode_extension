import * as vscode from 'vscode';

/** Registers a command whose errors are messages for the user. */
export function registerCommand<T extends unknown[]>(name: string, run: (...args: T) => unknown): vscode.Disposable {
  return vscode.commands.registerCommand(`flamapy.${name}`, async (...args: T) => {
    try {
      return await run(...args);
    } catch (error) {
      void vscode.window.showErrorMessage((error as Error).message);
      return undefined;
    }
  });
}
