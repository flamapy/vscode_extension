import type { Place } from './rename';
import { uvlName, uvlNames, type TreeLine } from './uvlNames';

// Changes of the tree of features in the text of a UVL model, which keep the rest as it is.

export interface TreeNode extends TreeLine {
  parent?: TreeNode;
  children: TreeNode[];
}

export const GROUP_NAMES = ['mandatory', 'optional', 'alternative', 'or'] as const;

/** The features and the groups, one inside of the other. */
export function uvlTree(lines: TreeLine[]): TreeNode[] {
  const roots: TreeNode[] = [];
  const open: TreeNode[] = [];
  for (const line of lines) {
    while (open.length > 0 && open[open.length - 1]!.indent >= line.indent) open.pop();
    const parent = open[open.length - 1];
    const node: TreeNode = { ...line, parent, children: [] };
    (parent?.children ?? roots).push(node);
    open.push(node);
  }
  return roots;
}

export function lastOf(node: TreeNode): TreeNode {
  const last = node.children[node.children.length - 1];
  return last ? lastOf(last) : node;
}

function find(nodes: TreeNode[], feature: string): TreeNode | undefined {
  for (const node of nodes) {
    const found = node.feature === feature ? node : find(node.children, feature);
    if (found) return found;
  }
  return undefined;
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
/** Before the line break, and after a comment at the end of the line. */
function lineEnd(text: string, at: number): number {
  const next = text.indexOf('\n', at);
  const end = next < 0 ? text.length : next;
  return text[end - 1] === '\r' ? end - 1 : end;
}
const indentOf = (text: string, node: TreeNode) => text.slice(lineStart(text, node.start), node.start);

/** What each level of the text adds: tabs, or some spaces. */
function stepOf(text: string, nodes: TreeNode[]): string {
  for (const node of nodes) {
    const [child] = node.children;
    if (child) return indentOf(text, child).slice(indentOf(text, node).length);
  }
  return indentOf(text, nodes[0]!) || '    ';
}

/** Adds a feature below another one, in its last group of that kind or in a new one. */
export function addFeature(text: string, parent: string, name: string, group: string): Place[] {
  const roots = uvlTree(uvlNames(text).lines);
  const node = find(roots, parent);
  if (!node) return [];
  const step = stepOf(text, roots);
  const known = [...node.children].reverse().find((child) => child.group === group);
  const [sibling] = known?.children ?? [];
  const at = lineEnd(text, lastOf(known ?? node).end);
  const groupIndent = known ? indentOf(text, known) : node.children[0] ? indentOf(text, node.children[0]) : indentOf(text, node) + step;
  const line = `\n${sibling ? indentOf(text, sibling) : groupIndent + step}${uvlName(name)}`;
  return [{ start: at, end: at, newText: known ? line : `\n${groupIndent}${group}${line}` }];
}

/** Makes an optional feature mandatory. Nothing when it is not in an optional group. */
export function makeMandatory(text: string, feature: string): Place[] {
  const roots = uvlTree(uvlNames(text).lines);
  const node = find(roots, feature);
  const group = node?.parent;
  const owner = group?.parent;
  if (!node || !owner || group.group !== 'optional') return [];
  if (group.children.length === 1) return [{ start: group.nameStart, end: group.nameEnd, newText: 'mandatory' }];
  // With what is below it, and the comments just above.
  let start = lineStart(text, node.start);
  while (start > 0 && text.slice(lineStart(text, start - 1), start).trimStart().startsWith('//')) start = lineStart(text, start - 1);
  const end = lineEnd(text, lastOf(node).end);
  const block = text.slice(start, end);
  const other = owner.children.find((child) => child.group === 'mandatory');
  // The same depth in both groups: the lines can move as they are.
  const fits = other && (!other.children[0] || other.children[0].indent === node.indent);
  const next = text.indexOf('\n', end);
  const cut = { start, end: next < 0 ? text.length : next + 1, newText: '' };
  if (next < 0) cut.start = Math.max(0, start - 1); // the last line of the file
  if (fits) {
    const at = lineEnd(text, lastOf(other).end);
    return [cut, { start: at, end: at, newText: `\n${block}` }];
  }
  const at = lineStart(text, group.start);
  return [cut, { start: at, end: at, newText: `${indentOf(text, group)}mandatory\n${block}\n` }];
}

/** The names most like one with a mistake. */
export function similar(name: string, names: Iterable<string>, most = 3): string[] {
  const limit = Math.max(1, Math.floor(name.length / 3));
  return [...new Set(names)].map((other) => ({ other, far: distance(name.toLowerCase(), other.toLowerCase()) }))
    .filter(({ far }) => far <= limit).sort((a, b) => a.far - b.far || a.other.localeCompare(b.other)).slice(0, most).map(({ other }) => other);
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

/** The feature of a node of the graph, which writes also its instances and its type. */
export function nameOfNode(text: string): string {
  return text.replace(/( \[\d+\.\.(\d+|\*)\])?( : [A-Za-z]+)?$/, '');
}
