import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Writes the products. Only inside the products folder of the project, and over what this
// extension generated: a file that is not in the manifest, or that someone changed since, is
// replaced only when the user says so.

const MANIFEST = '.flamapy-products.json';

/** For each product, its files with the hash of what was generated. */
type Manifest = Record<string, Record<string, string>>;

/** For each product, its files: relative paths with "/". */
export type Products = Record<string, Record<string, Uint8Array>>;

export interface Plan {
  folder: string;
  manifest: Manifest;
  write: Array<{ file: string; data: Uint8Array }>;
  /** To write too, but over something that was not generated. */
  replace: Array<{ file: string; data: Uint8Array }>;
  /** Generated before, and not a part of the product any more. */
  remove: string[];
  /** Files that already are as they have to be. */
  same: string[];
}

const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function readIfAny(file: string): Promise<Uint8Array | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw error;
  }
}

async function readManifest(folder: string): Promise<Manifest> {
  const text = await readIfAny(path.join(folder, MANIFEST));
  if (!text) return {};
  try {
    const { products } = JSON.parse(Buffer.from(text).toString()) as { products?: Manifest };
    return products ?? {};
  } catch {
    return {}; // then nothing counts as generated, and the user is asked
  }
}

/** The path of a file of a product. Throws if it would be outside of the products folder. */
async function inside(folder: string, file: string): Promise<string> {
  const target = path.resolve(folder, file);
  if (!target.startsWith(folder + path.sep)) throw new Error(`${file} is outside of the products folder.`);
  // A link could lead anywhere, also when it is the products folder itself.
  for (let current = target; current !== path.dirname(folder); current = path.dirname(current)) {
    const stats = await lstat(current).catch(() => undefined);
    if (stats?.isSymbolicLink()) throw new Error(`${current} is a link. The products are only written in folders of the project.`);
    if (stats && current !== target && !stats.isDirectory()) throw new Error(`${current} is a file, and a folder is needed there.`);
    if (stats?.isDirectory() && current === target) throw new Error(`${current} is a folder, and a file is needed there.`);
  }
  return target;
}

export async function planProducts(project: string, products: Products): Promise<Plan> {
  const folder = path.join(await realpath(project), 'products');
  await inside(folder, MANIFEST);
  const manifest = await readManifest(folder);
  const plan: Plan = { folder, manifest: { ...manifest }, write: [], replace: [], remove: [], same: [] };
  for (const [name, files] of Object.entries(products)) {
    if (!name || name === '.' || name === '..' || /[/\\]/.test(name)) throw new Error(`'${name}' cannot be the name of a product.`);
    const before = manifest[name] ?? {};
    plan.manifest[name] = {};
    for (const [file, data] of Object.entries(files)) {
      const relative = `${name}/${file}`;
      const known = await readIfAny(await inside(folder, relative));
      if (known && hash(known) === hash(data)) plan.same.push(relative);
      else if (!known || hash(known) === before[file]) plan.write.push({ file: relative, data });
      else plan.replace.push({ file: relative, data });
      plan.manifest[name][file] = hash(data);
    }
    for (const [file, generated] of Object.entries(before)) {
      if (file in files) continue;
      const relative = `${name}/${file}`;
      const known = await readIfAny(await inside(folder, relative));
      if (known && hash(known) === generated) plan.remove.push(relative);
    }
  }
  return plan;
}

/** `replace`: whether the user wants to write over the files that were not generated. */
export async function writeProducts(plan: Plan, replace: boolean): Promise<number> {
  const { folder } = plan;
  const writes = replace ? [...plan.write, ...plan.replace] : plan.write;
  if (!replace) {
    for (const { file } of plan.replace) {
      const [name, ...rest] = file.split('/');
      // They stay out of the manifest, so that the next time the user is asked again.
      delete plan.manifest[name!]![rest.join('/')];
    }
  }
  for (const { file, data } of writes) {
    const target = await inside(folder, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  for (const file of plan.remove) {
    const target = await inside(folder, file);
    await rm(target);
    // The folders that are empty now. The first that is not ends it.
    for (let parent = path.dirname(target); parent !== folder; parent = path.dirname(parent)) {
      if (!(await rmdir(parent).then(() => true, () => false))) break;
    }
  }
  await mkdir(folder, { recursive: true });
  const products = Object.fromEntries(Object.entries(plan.manifest).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(path.join(folder, MANIFEST), `${JSON.stringify({ products }, null, 2)}\n`);
  return writes.length;
}
