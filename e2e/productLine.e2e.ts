import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, MOD, test, type VSCode } from './vscode';

const expected = (file: string) => readFileSync(path.join(__dirname, '../src/product/expected', file), 'utf8');

const tree = (vscode: VSCode, name: string) => vscode.page.getByRole('tree', { name });
const configuration = (vscode: VSCode) => tree(vscode, 'Configuration');
const feature = (vscode: VSCode, name: string) => configuration(vscode).getByRole('treeitem', { name: new RegExp(`^${name},`) });
const notification = (vscode: VSCode, text: string | RegExp) => vscode.page.locator('.notification-toast', { hasText: text });

/** An example of the extension, in the open folder. */
async function create(vscode: VSCode, example: string, folder: string): Promise<void> {
  await vscode.command('New Product Line from an Example');
  await vscode.pick(example);
  // The dialog writes the folder in the field after it opens.
  await expect(vscode.page.locator('.quick-input-widget input[type="text"]').first()).toHaveValue(/work/);
  await vscode.answer(vscode.folder);
  await expect(vscode.page.locator('.tab.active')).toContainText('model.uvl');
  await expect(tree(vscode, 'Product Line')).toContainText(folder, { timeout: 60_000 });
}
const read = (vscode: VSCode, ...file: string[]) => readFileSync(vscode.file(path.join(...file)), 'utf8');

test('generates the ice creams of UVengine', async ({ vscode }) => {
  await create(vscode, 'Ice creams', 'icecream');
  await vscode.command('Generate All the Products');
  await expect(notification(vscode, 'Generated 3 products: 3 files written.')).toBeVisible({ timeout: 60_000 });
  for (const name of ['stick', 'cone', 'cup']) {
    expect(read(vscode, 'icecream/products', name, 'main.txt')).toBe(expected(`${name}.main.txt`));
  }
  // Again: nothing to write, unless someone changed a file. Then the user decides.
  await vscode.command('Generate All the Products');
  await expect(notification(vscode, '0 files written, 3 already up to date')).toBeVisible();
  writeFileSync(vscode.file('icecream/products/cup/main.txt'), 'by hand');
  await vscode.command('Generate All the Products');
  const dialog = vscode.page.getByRole('dialog', { name: /Replace a file/ });
  await expect(dialog).toContainText('products/cup/main.txt');
  await dialog.getByRole('button', { name: 'Keep Them' }).click();
  await expect(notification(vscode, '1 kept as they were')).toBeVisible();
  expect(read(vscode, 'icecream/products/cup/main.txt')).toBe('by hand');
});

test('generates the Docker composition of UVengine, after a preview', async ({ vscode }) => {
  await create(vscode, 'Docker compose', 'docker');
  await vscode.command('Preview a Product');
  await vscode.pick('website');
  await expect(vscode.page.locator('.tab.active')).toContainText('main.yaml');
  await expect(vscode.page.locator('.editor-instance .view-lines').last()).toContainText('MyWebSite');
  expect(existsSync(vscode.file('docker/products'))).toBe(false);
  await vscode.command('Generate a Product');
  await vscode.pick('website');
  await expect(notification(vscode, "Generated 'website': 1 file written.")).toBeVisible();
  expect(read(vscode, 'docker/products/website/main.yaml')).toBe(expected('website.main.yaml'));
});

test('makes a new configuration, with several instances, and its product', async ({ vscode }) => {
  const { page } = vscode;
  await create(vscode, 'Ice creams', 'icecream');
  await vscode.command('New Configuration');
  await vscode.answer('mine');
  await expect(vscode.page.locator('.tab.active')).toContainText('mine.uvl.json');
  await vscode.onlyView('Configuration');
  await expect(configuration(vscode)).toContainText('Not valid yet');
  await feature(vscode, 'Popsicle').click();
  await expect(feature(vscode, 'Popsicle')).toHaveAccessibleName(/Popsicle, selected/);
  await feature(vscode, 'Flavors').click(); // adds one
  await expect(configuration(vscode)).toContainText('Flavors 1');
  await feature(vscode, 'Dark').click();
  await feature(vscode, 'Cup').click();
  await expect(configuration(vscode)).toContainText('It does not satisfy the constraint');
  await feature(vscode, 'Stick').click(); // instead of the cup
  await expect(configuration(vscode)).toContainText('Valid configuration');
  await feature(vscode, 'Name of customer').click();
  await vscode.answer('Ana');
  await expect(feature(vscode, 'Name of customer')).toHaveAccessibleName(/Ana/);
  await vscode.command('Save the Configuration');
  await expect.poll(() => read(vscode, 'icecream/configs/mine.uvl.json')).toContain('Ana');
  expect(JSON.parse(read(vscode, 'icecream/configs/mine.uvl.json'))).toMatchObject({
    file: 'model.uvl', config: { Popsicle: true, Stick: true, Container: true, Flavors: [{ Flavors: true, Chocolate: true, Dark: true }], 'Name of customer': 'Ana' },
  });
  await vscode.command('Generate a Product');
  await expect(notification(vscode, "Generated 'mine': 1 file written.")).toBeVisible();
  expect(read(vscode, 'icecream/products/mine/main.txt')).toContain('Ana');
  // Typing in the file changes the view, too.
  await page.locator('.tab', { hasText: 'mine.uvl.json' }).click();
  await page.locator('.editor-instance .view-line', { hasText: 'Ana' }).click();
  await page.keyboard.press(`${MOD}+Z`);
  await expect(feature(vscode, 'Name of customer')).toHaveAccessibleName(/not decided/);
});

test('marks what the model does not allow, and does not generate it', async ({ vscode }) => {
  const { page } = vscode;
  await create(vscode, 'Ice creams', 'icecream');
  await expect(tree(vscode, 'Product Line')).toContainText('cup');
  writeFileSync(vscode.file('icecream/configs/cup.uvl.json'), read(vscode, 'icecream/configs/cup.uvl.json').replace('"Cup"', '"Mug"'));
  await expect(tree(vscode, 'Product Line').getByRole('treeitem', { name: /cup/ })).toContainText('not valid');
  writeFileSync(vscode.file('icecream/templates/label.txt.jinja'), 'For {{ Customer }}\n');
  await page.keyboard.press(`${MOD}+Shift+M`);
  const problems = page.locator('.markers-panel');
  await expect(problems).toContainText("The model has no feature 'Mug'");
  await expect(problems).toContainText("The model has no feature 'Customer', nor the mapping");
  await vscode.command('Generate All the Products');
  await expect(notification(vscode, 'Not valid, so not generated: cup.')).toBeVisible();
  expect(existsSync(vscode.file('icecream/products/cup'))).toBe(false);
  expect(existsSync(vscode.file('icecream/products/cone/label.txt'))).toBe(true);
});

test.describe('when VS Code does not see what other programs change', () => {
  // As it happens on Linux, at times, in a folder that was just created.
  test.use({ settings: { 'files.watcherExclude': { '**/icecream/**': true } } });
  test.skip(process.platform === 'win32', 'there it always sees it');

  test('follows it', async ({ vscode }) => {
    await create(vscode, 'Ice creams', 'icecream');
    const view = await vscode.onlyView('Product Line');
    const row = (name: string) => view.getByRole('treeitem', { name: new RegExp(`configs/${name}\\.`) });
    const cup = 'icecream/configs/cup.uvl.json';
    const text = read(vscode, cup);
    writeFileSync(vscode.file(cup), text.replace('"Cup"', '"Mug"'));
    await expect(row('cup')).toContainText('not valid');
    writeFileSync(vscode.file(cup), text);
    await expect(row('cup')).not.toContainText('not valid');
    writeFileSync(vscode.file('icecream/configs/other.uvl.json'), text);
    await expect(row('other')).toBeVisible();
    // Another folder with the same name.
    renameSync(vscode.file('icecream/configs'), vscode.file('icecream/older'));
    await expect(row('cup')).toHaveCount(0);
    mkdirSync(vscode.file('icecream/configs'));
    writeFileSync(vscode.file('icecream/configs/late.uvl.json'), text);
    await expect(row('late')).toBeVisible();
    writeFileSync(vscode.file('icecream/configs/late.uvl.json'), text.replace('"Cup"', '"Mug"'));
    await expect(row('late')).toContainText('not valid');
  });
});

test('shows where the templates use a feature', async ({ vscode }) => {
  await create(vscode, 'Ice creams', 'icecream');
  const view = await vscode.onlyView('Product Line');
  await view.getByText('Features in the templates').click();
  await view.getByText('Name of customer').click();
  await view.getByText('icecream_cone_template.txt.jinja:13').click();
  await expect(vscode.page.locator('.tab.active')).toContainText('icecream_cone_template.txt.jinja');
  await expect(vscode.status).toContainText('Ln 13');
});

test.describe('without a product line', () => {
  test.use({
    files: { 'phone.uvl': 'features\n    Phone\n        mandatory\n            Screen\n                alternative\n                    Basic\n                    HD\n        optional\n            GPS\nconstraints\n    GPS => HD\n' },
  });

  test('configures step by step, and runs operations with the configuration', async ({ vscode }) => {
    await vscode.openValid('phone.uvl');
    await vscode.command('Configure Step by Step');
    const { page } = vscode;
    await expect(page.locator('.quick-input-widget')).toBeVisible();
    const list = page.locator('.quick-input-widget');
    // Screen first or GPS first: the order is that of flamapy.
    for (let i = 0; i < 2; i++) {
      await expect(list).toContainText(`${i + 1}`);
      const hd = list.locator('.monaco-list-row', { hasText: 'HD' });
      const gps = list.locator('.monaco-list-row', { hasText: 'GPS' });
      await expect(hd.or(gps)).toBeVisible();
      if (await hd.isVisible()) await hd.click();
      else {
        await gps.click();
        await page.keyboard.press('Enter');
      }
      await page.waitForTimeout(500);
    }
    await expect(configuration(vscode)).toContainText('Valid configuration');
    await expect(feature(vscode, 'GPS')).toHaveAccessibleName(/GPS, selected/);
    await vscode.command('Run an Operation with the Configuration');
    await vscode.answer('Commonality');
    await expect(vscode.results.locator('body')).toContainText(/Commonality\s*0?\.\d+/);
  });
});

test.describe('in a folder that the user does not trust', () => {
  test.use({
    trusted: false,
    files: {
      'model.uvl': 'features\n    A\n',
      'configs/one.uvl.json': '{"file": "model.uvl", "config": {"A": true}}',
      'templates/a.txt.jinja': '{{ A }}',
      '.vscode/settings.json': '{"flamapy.computeBackend": "remote", "flamapy.restApiUrl": "http://127.0.0.1:9"}',
    },
  });

  test('analyses the model, on this computer, and generates nothing', async ({ vscode }) => {
    await vscode.openValid('model.uvl');
    await vscode.command('Run an Operation…');
    await vscode.answer('Number of configurations');
    await expect(vscode.results.locator('body')).toContainText(/1\s*Solver: /);
    await vscode.command('Generate All the Products');
    await expect(notification(vscode, 'Products are only generated in folders that you trust')).toBeVisible();
    expect(existsSync(vscode.file('products'))).toBe(false);
  });
});
