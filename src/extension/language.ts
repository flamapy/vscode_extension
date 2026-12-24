import * as vscode from 'vscode';

import type { Models } from './models';

const BLOCKS: Array<[name: string, snippet: string, detail: string]> = [
  ['namespace', 'namespace ${1:ModelName}\n', 'Name of the model'],
  ['features', 'features\n\t${1:Root}\n', 'The tree of features'],
  ['constraints', 'constraints\n\t${1:constraint}\n', 'The constraints between features'],
  ['mandatory', 'mandatory\n\t${1:Feature}\n', 'Features that are always with their parent'],
  ['optional', 'optional\n\t${1:Feature}\n', 'Features that may be with their parent'],
  ['alternative', 'alternative\n\t${1:Feature}\n', 'Exactly one of these features'],
  ['or', 'or\n\t${1:Feature}\n', 'At least one of these features'],
];

/** The suggestions of the IDE, and the names of the features in the constraints. */
export function registerLanguage(models: Models): vscode.Disposable {
  return vscode.languages.registerCompletionItemProvider('uvl', {
    async provideCompletionItems(document, position) {
      const before = document.getText(new vscode.Range(new vscode.Position(0, 0), position));
      if (/^constraints\b/m.test(before) && position.character > 0) {
        const model = models.get(document.uri);
        // Of the last valid text: while someone writes a constraint, the model is not valid.
        const names = (await model?.lastFeatures()) ?? [];
        return names.map((name) => new vscode.CompletionItem(
          /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `"${name}"`, vscode.CompletionItemKind.EnumMember));
      }
      return BLOCKS.map(([name, snippet, detail]) => {
        const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Keyword);
        item.insertText = new vscode.SnippetString(snippet);
        item.detail = detail;
        return item;
      });
    },
  });
}
