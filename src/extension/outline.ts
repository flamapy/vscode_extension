import * as vscode from 'vscode';

import { addFeature, uvlTree, type TreeNode } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/edits';
import { similar } from '../product/uvlTree';
import { uvlName, uvlNames } from '../../flamapy-ide/packages/plugin-flamapy-engine/src/uvl/names';
import type { Place } from '../product/rename';

const UNDECLARED = /'([^']+)', which is not declared/g;

/** The features and the constraints in the Outline view, and fixes for the names of the constraints. */
export function registerOutline(): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.languages.registerDocumentSymbolProvider('uvl', { provideDocumentSymbols: symbolsOf }, { label: 'Flamapy' }),
    vscode.languages.registerCodeActionsProvider('uvl', { provideCodeActions: fixesFor }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
  );
}

function lastOf(node: TreeNode): TreeNode {
  const last = node.children[node.children.length - 1];
  return last ? lastOf(last) : node;
}

function symbolsOf(document: vscode.TextDocument): vscode.DocumentSymbol[] {
  const { lines, constraints } = uvlNames(document.getText());
  const range = (start: number, end: number) => new vscode.Range(document.positionAt(start), document.positionAt(end));
  const symbol = (node: TreeNode, group = ''): vscode.DocumentSymbol => {
    const result = new vscode.DocumentSymbol(node.feature!, group, vscode.SymbolKind.Field, range(node.start, lastOf(node).end), range(node.nameStart, node.nameEnd));
    result.children = node.children.flatMap((child) => (child.group ? child.children.filter(({ feature }) => feature).map((other) => symbol(other, child.group)) : []));
    return result;
  };
  const symbols = uvlTree(lines).filter(({ feature }) => feature).map((root) => symbol(root));
  if (constraints.length > 0) {
    const all = range(constraints[0]!.start, constraints[constraints.length - 1]!.end);
    const list = new vscode.DocumentSymbol('constraints', String(constraints.length), vscode.SymbolKind.Namespace, all, all);
    list.children = constraints.map(({ start, end }) =>
      new vscode.DocumentSymbol(document.getText(range(start, end)), '', vscode.SymbolKind.Operator, range(start, end), range(start, end)));
    symbols.push(list);
  }
  return symbols;
}

/** For a name of a constraint that is not a feature: the most similar ones, or to add it. */
function fixesFor(document: vscode.TextDocument, range: vscode.Range, { diagnostics }: vscode.CodeActionContext): vscode.CodeAction[] {
  const text = document.getText();
  const names = uvlNames(text);
  const root = names.lines.find(({ feature }) => feature)?.feature;
  return diagnostics.flatMap((diagnostic) => {
    const undeclared = new Set([...diagnostic.message.matchAll(UNDECLARED)].map(([, name]) => name!));
    return [...undeclared].flatMap((name) => {
      const uses = names.unknown.filter((use) => use.name === name);
      const isHere = uses.some(({ start }) => document.positionAt(start).line === range.start.line);
      if (!isHere) return [];
      const action = (title: string, places: Place[]) => {
        const result = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
        result.diagnostics = [diagnostic];
        result.edit = editOf(document, places);
        return result;
      };
      const features = names.uses.filter(({ declaration }) => declaration).map((use) => use.name);
      return [
        ...similar(name, features).map((other) => action(`Change '${name}' to '${other}'`,
          uses.map(({ start, end }) => ({ start, end, newText: other.split('.').map(uvlName).join('.') })))),
        ...(root ? [action(`Add '${name}' as an optional feature of '${root}'`, addFeature(text, root, name, 'optional'))] : []),
      ];
    });
  });
}

export function editOf(document: vscode.TextDocument, places: Place[]): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  for (const { start, end, newText } of places) {
    edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), newText);
  }
  return edit;
}
