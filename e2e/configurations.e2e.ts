import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, MOD, test, type VSCode } from './vscode';

const notification = (vscode: VSCode, text: string | RegExp) => vscode.page.locator('.notification-toast', { hasText: text });
const configs = (vscode: VSCode, folder = '') => readdirSync(vscode.file(`${folder}configs`)).sort();
const one = (config: object) => JSON.stringify({ file: 'model.uvl', config });
const problems = async (vscode: VSCode) => {
  await vscode.page.keyboard.press(`${MOD}+Shift+M`);
  return vscode.page.locator('.markers-panel');
};

test.describe('of a small product line', () => {
  test.use({
    files: {
      'model.uvl': 'features\n    Shop\n        optional\n            Pay\n            Search\n            Old\nconstraints\n    Search => Pay\n    !Old\n',
      'configs/a.uvl.json': one({ Shop: true, Pay: true }),
      'configs/b.uvl.json': one({ Shop: true, Pay: true, Old: false }),
      'templates/a.txt.jinja': '{{ Pay }}\n',
    },
  });

  test('says which features they do not use, and creates the ones that are missing', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    const panel = await problems(vscode);
    await expect(panel).toContainText("No configuration has these features: 'Search'"); // Old is dead
    await expect(panel).toContainText("Every configuration has these features, which are optional: 'Pay'");
    await page.locator('.editor-instance .view-line', { hasText: 'Shop' }).click();
    await page.keyboard.press(`${MOD}+.`);
    await page.getByText('Create configurations with these features').click();
    await expect(notification(vscode, 'Created 1 configuration.')).toBeVisible();
    expect(JSON.parse(readFileSync(vscode.file('configs/features-1.uvl.json'), 'utf8')).config).toEqual({ Shop: true, Pay: true, Search: true });
    await expect(panel).not.toContainText('No configuration has these features');
    await page.locator('.editor-instance .view-line', { hasText: 'Shop' }).click();
    await page.keyboard.press(`${MOD}+.`);
    await page.getByText('Create configurations without these features').click();
    await expect.poll(() => configs(vscode)).toContain('without-1.uvl.json');
    await expect(panel).not.toContainText('Every configuration has these features');
  });

  test('creates all, without those that there are, and shows the table', async ({ vscode }) => {
    await vscode.openValid('model.uvl');
    await vscode.command('Create Many Configurations');
    await vscode.answer('Every pair');
    await vscode.answer('50');
    await expect(notification(vscode, /Created 2 configurations\. 1 already existed/)).toBeVisible();
    await vscode.command('Create Many Configurations');
    await vscode.pick('Every configuration that the model allows');
    await vscode.answer('2');
    await expect(notification(vscode, 'The model allows 3 configurations, more than 2. Nothing was created.')).toBeVisible();
    expect(configs(vscode)).toHaveLength(4);

    await vscode.command('Show the Table of Configurations');
    const table = vscode.chart.locator('table');
    await expect(table.locator('tr', { hasText: 'Pay' })).toContainText('✓');
    await expect(table.locator('tbody tr:visible')).toHaveCount(4);
    await vscode.chart.locator('select').selectOption('none');
    await expect(table.locator('tbody tr:visible')).toHaveCount(1);
    await expect(table.locator('tbody tr:visible')).toContainText('Old');
    await table.getByRole('button', { name: 'a', exact: true }).click();
    await expect(vscode.page.locator('.tab.active')).toContainText('a.uvl.json');
  });

  test('says what a change of the model does to the products', async ({ vscode }) => {
    const git = (...args: string[]) => execFileSync('git', ['-C', vscode.folder, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args]);
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    writeFileSync(vscode.file('older.uvl'), 'features\n    Shop\n        optional\n            Pay\n            Search\n            Old\n');
    writeFileSync(vscode.file('model.uvl'), readFileSync(vscode.file('model.uvl'), 'utf8').replace('    Search => Pay\n', ''));
    await vscode.openValid('model.uvl');
    await expect(async () => {
      await vscode.command('Compare the Model with an Older Version');
      await expect(vscode.page.locator('.quick-input-list')).toContainText('The last commit', { timeout: 1500 });
    }).toPass();
    await vscode.answer('The last commit');
    const results = vscode.results.locator('body');
    await expect(results).toContainText('Generalization: the change adds products');
    await expect(results).toContainText('For example, a new one: Shop, Search');
    await vscode.command('Compare the Model with an Older Version');
    await vscode.answer('Another model');
    await vscode.answer(vscode.file('older.uvl'));
    await expect(results).toContainText('Specialization: the change removes products');
  });
});

test('covers the features of the ice creams, with several instances', async ({ vscode }) => {
  await vscode.command('New Product Line from an Example');
  await vscode.pick('Ice creams');
  await vscode.answer(vscode.folder);
  await expect(vscode.page.getByRole('tree', { name: 'Product Line' })).toContainText('cone', { timeout: 60_000 });
  await vscode.command('Create Many Configurations');
  await vscode.pick('Every feature');
  await vscode.answer('20');
  await expect(notification(vscode, /Created \d+ configurations?\./)).toBeVisible();
  expect(configs(vscode, 'icecream/').length).toBeGreaterThan(3);
  await expect(await problems(vscode)).not.toContainText('No configuration has');
  await vscode.command('Generate All the Products');
  await expect(notification(vscode, /Generated \d+ products/)).toBeVisible();
  await expect(notification(vscode, 'Not valid')).toHaveCount(0);
});
