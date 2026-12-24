import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { planProducts, writeProducts, type Products } from './output';

let project: string;
beforeEach(() => (project = mkdtempSync(path.join(tmpdir(), 'products-'))));
afterEach(() => rmSync(project, { recursive: true }));

const at = (...file: string[]) => path.join(project, 'products', ...file);
const text = (...file: string[]) => readFileSync(at(...file), 'utf8');
const product = (files: Record<string, string>): Products =>
  ({ web: Object.fromEntries(Object.entries(files).map(([file, content]) => [file, Buffer.from(content)])) });
async function generate(files: Record<string, string>, replace = false) {
  const plan = await planProducts(project, product(files));
  await writeProducts(plan, replace);
  return plan;
}

describe('the products folder', () => {
  it('writes the products, and later only what changes', async () => {
    await generate({ 'a.txt': '1', 'src/b.txt': '1' });
    expect([text('web', 'a.txt'), text('web', 'src', 'b.txt')]).toEqual(['1', '1']);
    const again = await generate({ 'a.txt': '2', 'src/b.txt': '1' });
    expect([again.write.map(({ file }) => file), again.same, again.replace]).toEqual([['web/a.txt'], ['web/src/b.txt'], []]);
    expect(text('web', 'a.txt')).toBe('2');
  });

  it('does not write over what it did not generate, unless told so', async () => {
    await generate({ 'a.txt': '1' });
    writeFileSync(at('web', 'a.txt'), 'by hand');
    writeFileSync(at('web', 'new.txt'), 'of the user');
    for (let i = 0; i < 2; i++) {
      const plan = await generate({ 'a.txt': '2', 'new.txt': '2' });
      expect(plan.replace.map(({ file }) => file)).toEqual(['web/a.txt', 'web/new.txt']);
      expect([text('web', 'a.txt'), text('web', 'new.txt')]).toEqual(['by hand', 'of the user']);
    }
    await generate({ 'a.txt': '2', 'new.txt': '2' }, true);
    expect([text('web', 'a.txt'), text('web', 'new.txt')]).toEqual(['2', '2']);
  });

  it('removes what is not a part of the product any more, unless someone changed it', async () => {
    await generate({ 'a.txt': '1', 'old/b.txt': '1', 'old/c.txt': '1', 'gone/d.txt': '1' });
    writeFileSync(at('web', 'old', 'c.txt'), 'by hand');
    await generate({ 'a.txt': '1' });
    expect(existsSync(at('web', 'old', 'b.txt'))).toBe(false);
    expect(existsSync(at('web', 'gone'))).toBe(false);
    expect(text('web', 'old', 'c.txt')).toBe('by hand');
  });

  it('writes nothing outside', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'outside-'));
    try {
      await expect(generate({ '../../escape.txt': '1' })).rejects.toThrow('outside');
      await expect(planProducts(project, { '..': { 'a.txt': Buffer.from('1') } })).rejects.toThrow('name of a product');
      await generate({ 'a.txt': '1' });
      symlinkSync(outside, at('web', 'link'));
      await expect(generate({ 'link/a.txt': '1' })).rejects.toThrow('is a link');
      rmSync(at(), { recursive: true });
      symlinkSync(outside, at());
      await expect(generate({ 'a.txt': '1' })).rejects.toThrow('is a link');
      writeFileSync(path.join(outside, '.flamapy-products.json'), '{"products":{"web":{"../../x":"1"}}}');
      expect(existsSync(path.join(outside, 'web'))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true });
    }
  });
});
