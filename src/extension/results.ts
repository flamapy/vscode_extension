import type { OperationResult } from '@flamapy/ide-plugin-api';
import * as vscode from 'vscode';

import { registerCommand } from './commands';
import { escapeHtml, resultHtml, resultText } from './resultHtml';

const VIEW = 'flamapy.results';

/** The bottom panel with the result of the last operation. */
export class Results implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private title = 'Results';
  private body = '<p class="quiet">The results of the operations show here.</p>';
  private text = '';
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor() {
    this.subscriptions.push(
      vscode.window.registerWebviewViewProvider(VIEW, this),
      registerCommand('copyResult', async () => {
        await vscode.env.clipboard.writeText(this.text);
        vscode.window.setStatusBarMessage('Result copied', 2000);
      }),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: false };
    view.onDidDispose(() => (this.view = undefined));
    this.render();
  }

  /** `result` is text, or what an operation returns. */
  async show(title: string, result: OperationResult | string): Promise<void> {
    this.title = title;
    this.body = typeof result === 'string' ? `<pre>${escapeHtml(result)}</pre>` : resultHtml(result);
    this.text = typeof result === 'string' ? result : resultText(result);
    this.render();
    if (this.view) this.view.show(true);
    else await vscode.commands.executeCommand(`${VIEW}.focus`, { preserveFocus: true });
  }

  private render(): void {
    if (!this.view) return;
    this.view.description = this.title;
    this.view.webview.html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
    <style>
      body { color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
      h2 { font-size: 1.1em; margin: 8px 0; }
      p { margin: 4px 0; }
      pre, td, .chip { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); }
      pre { white-space: pre-wrap; margin: 4px 0; }
      table { border-collapse: collapse; }
      th { text-align: left; border-bottom: 1px solid var(--vscode-panel-border); }
      th, td { padding: 2px 12px 2px 4px; vertical-align: top; }
      li { padding: 2px 0; }
      .chip { display: inline-block; padding: 0 5px; margin: 1px 0; border-radius: 3px;
              background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
      .chip.off { opacity: .6; text-decoration: line-through; }
      .quiet { color: var(--vscode-descriptionForeground); }
      .warning { color: var(--vscode-editorWarning-foreground); }
    </style>
  </head>
  <body><h2>${escapeHtml(this.title)}</h2>${this.body}</body>
</html>`;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
