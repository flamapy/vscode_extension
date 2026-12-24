import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, MOD, test, type VSCode } from './vscode';

const notification = (vscode: VSCode, text: string | RegExp) => vscode.page.locator('.notification-toast', { hasText: text });
const one = (...names: string[]) => JSON.stringify({ file: 'model.uvl', config: Object.fromEntries(['Shop', ...names].map((name) => [name, true])) });
const read = (vscode: VSCode, file: string) => readFileSync(vscode.file(file), 'utf8');

test.use({
  files: {
    'model.uvl': 'features\n    Shop\n        optional\n            Pay\n            Search\n            Chat\n',
    'configs/a.uvl.json': one('Pay', 'Search'),
    'configs/b.uvl.json': one('Chat'),
    'configs/c.uvl.json': one(),
    // The program of a product fails when it has Search.
    'templates/main.js.jinja': "console.log('testing', process.env.FLAMAPY_PRODUCT);\n{% if Search %}\nthrow new Error('no index');\n{% endif %}\n",
  },
});

test('tests every product, and says which features may be the reason of the failures', async ({ vscode }) => {
  await vscode.openValid('model.uvl');
  await vscode.command('Generate and Test the Products');
  await vscode.answer('node main.js');
  await expect(notification(vscode, '2 of 3 products passed. Several features could be the reason')).toBeVisible({ timeout: 40_000 });
  expect(read(vscode, '.vscode/settings.json')).toContain('"flamapy.testCommand": "node main.js"');
  await expect(vscode.results.locator('body')).toContainText("- with 'Pay': 1 of the 1 that fail. In these products it is the same as with 'Search'");
  await notification(vscode, 'Several features').getByRole('button', { name: 'Create Configurations to Tell Them Apart' }).click();
  await expect(notification(vscode, /Created suspect-1/)).toBeVisible();
  await vscode.command('Generate and Test the Products');
  await expect(vscode.results.locator('body')).toContainText("- with 'Search': 2 of the 2 that fail", { timeout: 40_000 });
  await expect(vscode.results.locator('body')).not.toContainText("with 'Pay'");
  // The same tests are in the view of VS Code.
  await vscode.page.getByRole('tab', { name: 'Testing' }).first().click();
  await expect(vscode.page.locator('.test-explorer')).toContainText('work');
});

test.describe('with the products generated on save', () => {
  test.use({
    files: {
      'model.uvl': 'features\n    Shop\n        optional\n            Pay\n            Search\n',
      'configs/a.uvl.json': one('Pay'),
      'configs/b.uvl.json': one(),
      'templates/main.txt.jinja': 'Pay: {{ Pay }}\n',
      '.vscode/settings.json': '{"flamapy.generateOnSave": true}',
    },
  });

  test('follows the templates, and says before what would change', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    await vscode.command('Generate a Product');
    await vscode.pick('a');
    await expect.poll(() => existsSync(vscode.file('products/a/main.txt'))).toBe(true);
    await vscode.command('Show What Would Change in the Products');
    const list = page.locator('.quick-input-widget');
    await expect(list).toContainText('1 file of 1 product would change');
    await expect(list).toContainText('b/main.txt');
    await page.keyboard.press('Escape');
    await vscode.open('main.txt.jinja');
    await page.locator('.editor-instance .view-line').first().click();
    await page.keyboard.press('Home');
    await page.keyboard.type('With ');
    await page.keyboard.press(`${MOD}+S`);
    await expect.poll(() => read(vscode, 'products/a/main.txt')).toContain('With Pay');
    expect(existsSync(vscode.file('products/b'))).toBe(false); // it was not there
    // A file that someone changed stays.
    writeFileSync(vscode.file('products/a/main.txt'), 'by hand');
    await page.keyboard.type('or without ');
    await page.keyboard.press(`${MOD}+S`);
    await expect(vscode.status).toContainText('1 changed by hand and kept');
    expect(read(vscode, 'products/a/main.txt')).toBe('by hand');
  });

  test('says which configurations a change of the model breaks, and fixes them', async ({ vscode }) => {
    const { page } = vscode;
    writeFileSync(vscode.file('older.uvl'), read(vscode, 'model.uvl'));
    writeFileSync(vscode.file('model.uvl'), `${read(vscode, 'model.uvl')}constraints\n    Pay => Search\n`);
    await vscode.openValid('model.uvl');
    await vscode.command('Compare the Model with an Older Version');
    await vscode.answer('Another model');
    await vscode.answer(vscode.file('older.uvl'));
    const results = vscode.results.locator('body');
    await expect(results).toContainText('Specialization');
    await expect(results).toContainText('1 of the 2 configurations stops being valid');
    await notification(vscode, '1 configuration stops being valid').getByRole('button', { name: 'Fix Them' }).click();
    await expect(page.locator('.tab', { hasText: 'a.uvl.json' })).toBeVisible();
    await expect(page.locator('.editor-instance')).toContainText('Search');
    expect(read(vscode, 'configs/a.uvl.json')).not.toContain('Search'); // for the user to save
  });
});
