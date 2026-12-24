import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

// Everything that the extension adds to VS Code has to be in the guide.
const root = path.resolve(__dirname, '../..');
const { contributes } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const pages = readdirSync(path.join(root, 'docs')).filter((file) => file.endsWith('.md'));
const texts = new Map(pages.map((page) => [page, readFileSync(path.join(root, 'docs', page), 'utf8')]));
const guide = [...texts.values()].join('\n');

it('documents every command and setting', () => {
  // Clicking a feature does this one: it is not a command for the user.
  const commands = contributes.commands.filter(({ command }: { command: string }) => command !== 'flamapy.toggleFeature');
  expect(commands.map(({ title }: { title: string }) => title).filter((title: string) => !guide.includes(`**${title}**`))).toEqual([]);
  expect(Object.keys(contributes.configuration.properties).filter((name) => !guide.includes(`\`${name}\``))).toEqual([]);
});

it('has no broken links, and every page is in the index', () => {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const targets = (text: string) => [...text.matchAll(/\]\((?!https?:)([^)#]+)[^)]*\)/g)].map((match) => match[1]!);
  for (const [page, text] of texts) {
    expect(targets(text).filter((file) => !existsSync(path.join(root, 'docs', file))), page).toEqual([]);
  }
  expect(targets(readme).filter((file) => !existsSync(path.join(root, file)))).toEqual([]);
  expect(pages.filter((page) => page !== 'README.md' && !targets(texts.get('README.md')!).includes(page))).toEqual([]);
});
