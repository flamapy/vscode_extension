import { expect, test } from './vscode';

// The pictures of the README: SCREENSHOTS=1 npx playwright test screenshots
test.skip(!process.env.SCREENSHOTS, 'only when asked');
test.use({
  files: {
    'phone.uvl': 'features\n    Phone\n        mandatory\n            Screen\n                alternative\n                    Basic\n                    HD\n        optional\n            GPS\n            Camera\nconstraints\n    GPS => HD\n    Camera => HD\n',
  },
});

test('analysis', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await vscode.command('Show the Feature Model Graph');
  await expect(vscode.chart.locator('svg')).toContainText('GPS');
  await vscode.page.getByRole('tab', { name: 'Flamapy' }).first().click();
  await vscode.command('Run an Operation…');
  await vscode.answer('Configurations');
  await expect(vscode.results.locator('body')).toContainText('Solver');
  await vscode.page.waitForTimeout(800);
  await vscode.page.screenshot({ path: 'docs/analysis.png' });
});

test('product line', async ({ vscode }) => {
  const { page } = vscode;
  await vscode.command('New Product Line from an Example');
  await vscode.pick('Ice creams');
  await vscode.answer(vscode.folder);
  const lines = page.getByRole('tree', { name: 'Product Line' });
  await expect(lines).toContainText('cone', { timeout: 60_000 });
  await lines.getByText('cone').click();
  await expect(page.locator('.tab.active')).toContainText('cone.uvl.json');
  await vscode.command('Generate All the Products');
  await expect(page.locator('.notification-toast')).toContainText('Generated 3');
  await vscode.command('Preview a Product');
  await expect(page.locator('.tab.active')).toContainText('preview');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/product-line.png' });
});

test('configuration', async ({ vscode }) => {
  const { page } = vscode;
  await vscode.openValid('phone.uvl');
  const view = await vscode.onlyView('Configuration');
  await view.getByRole('treeitem', { name: /^GPS,/ }).click();
  await expect(view).toContainText('2 possible');
  await view.getByRole('treeitem', { name: /^HD,/ }).hover();
  await view.getByRole('treeitem', { name: /^HD,/ }).getByRole('button', { name: 'Why?' }).click();
  await expect(page.locator('.notification-toast')).toContainText('has to be selected');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/configuration.png' });
});

test('table', async ({ vscode }) => {
  const { page } = vscode;
  await vscode.command('New Product Line from an Example');
  await vscode.pick('Ice creams');
  await vscode.answer(vscode.folder);
  await expect(page.getByRole('tree', { name: 'Product Line' })).toContainText('cone', { timeout: 60_000 });
  await vscode.command('Show the Table of Configurations');
  await expect(vscode.chart.locator('table')).toContainText('Popsicle');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'docs/table.png' });
});

test.describe('of the tests of the products', () => {
  const one = (...names: string[]) => JSON.stringify({ file: 'model.uvl', config: Object.fromEntries(['Shop', ...names].map((name) => [name, true])) });
  test.use({
    files: {
      'model.uvl': 'features\n    Shop\n        optional\n            Pay\n            Search\n            Chat\n',
      'configs/basic.uvl.json': one(),
      'configs/large.uvl.json': one('Pay', 'Search', 'Chat'),
      'configs/paid.uvl.json': one('Pay', 'Chat'),
      'configs/search.uvl.json': one('Search'),
      'templates/main.js.jinja': "console.log('testing', process.env.FLAMAPY_PRODUCT);\n{% if Search %}\nthrow new Error('no index');\n{% endif %}\n",
      '.vscode/settings.json': '{"flamapy.testCommand": "node main.js"}',
    },
  });

  test('testing', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    await page.getByRole('tab', { name: 'Testing' }).first().click();
    await vscode.command('Generate and Test the Products');
    await expect(vscode.results.locator('body')).toContainText("with 'Search'", { timeout: 40_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: 'docs/testing.png' });
  });
});
