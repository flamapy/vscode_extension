import { readFile, writeFile } from 'node:fs/promises';
import { expect, MOD, test, type VSCode } from './vscode';

// What the browser tests of the IDE check (flamapy-ide/e2e/ide.e2e.js), in VS Code.

// 3 configurations: Basic, HD, and HD with GPS.
const PHONE = `features
    Phone
        mandatory
            Screen
                alternative
                    Basic
                    HD
        optional
            GPS
constraints
    GPS => HD
`;
// Too many configurations to list: something to stop.
const MANY = `features\n    R\n        optional\n${Array.from({ length: 40 }, (_, i) => `            F${i}`).join('\n')}\n`;
const PRICES = `features
    Shop
        optional
            A {Price 1, Weight 9}
            B {Price 5, Weight 2}
`;

test.use({
  files: {
    'phone.uvl': PHONE,
    'many.uvl': MANY,
    'prices.uvl': PRICES,
    'infinite.uvl': 'features\n    Shop\n        optional\n            Integer Stock\nconstraints\n    Stock > 3\n',
    'marks.uvl': 'features\n    Shop\n        mandatory\n            Safe\n        optional\n            Ssl\n            Gone\nconstraints\n    Shop => Ssl\n    Safe => !Gone\n',
    'syntax.uvl': 'features\n    A\n        optionall\n            B\n',
    'twice.uvl': 'features\n    A\n        optional\n            Bee\n            Bee\n',
    'phone.afm': '%Relationships\nPhone: Screen [GPS];\nScreen: [1,1]{Basic HD};\n%Constraints\nGPS REQUIRES HD;\n',
    'broken.gfm.json': '{"a": 1}',
  },
});

async function run(vscode: VSCode, operation: string): Promise<void> {
  await vscode.command('Run an Operation…');
  await vscode.answer(operation);
}
const editor = (vscode: VSCode, text: string) => vscode.page.locator('.editor-instance .view-line', { hasText: text });
const notification = (vscode: VSCode, text: string) => vscode.page.locator('.notification-toast', { hasText: text });

test('every solver counts the configurations, without the network', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  for (const name of ['SDD', '#SAT']) {
    await vscode.command('Install or Remove Solvers');
    await vscode.answer(name);
    await expect(vscode.status).toContainText(`${name} installed`);
  }
  // Each result names another solver than the one before, so an old one cannot pass.
  for (const solver of ['BDD', 'SAT', 'SDD', 'SHARPSAT', 'Z3', 'Auto']) {
    await vscode.command('Select the Solver');
    await vscode.answer(solver);
    await expect(vscode.status).toContainText(solver);
    await run(vscode, 'Number of configurations');
    const name = solver === 'Auto' ? '(?!Z3)' : solver;
    await expect(vscode.results.locator('body')).toContainText(new RegExp(`configurations\\s*3\\D*Solver: ${name}`));
  }
});

test('a sample model with numbers runs on Z3 without choosing it', async ({ vscode }) => {
  await vscode.command('New Model from a Sample');
  await vscode.pick('Pizza');
  await expect(vscode.status).toContainText('Valid model', { timeout: 60_000 });
  await run(vscode, 'Satisfiable');
  await expect(vscode.results.locator('body')).toContainText(/True\s*Solver: Z3/);
});

test('says why it cannot count infinite configurations', async ({ vscode }) => {
  await vscode.openValid('infinite.uvl');
  await run(vscode, 'Number of configurations');
  await expect(vscode.results.locator('body')).toContainText("infinite configurations, because the Integer feature 'Stock'");
});

test('shows the problems of a model until they are solved', async ({ vscode }) => {
  const { page } = vscode;
  await vscode.open('syntax.uvl');
  await expect(vscode.status).toContainText(/Model with \d+ problem/, { timeout: 60_000 });
  await page.keyboard.press(`${MOD}+Shift+M`);
  const problems = page.locator('.markers-panel');
  await expect(problems).toContainText("mismatched input 'optionall'");
  await expect(problems).toContainText('[Ln 3, Col 9]');

  await vscode.open('twice.uvl');
  await expect(problems).toContainText("feature 'Bee' is declared twice (lines 4 and 5)");
  const underlined = page.locator('.editor-instance .squiggly-error');
  await expect(underlined).toHaveCount(2);
  await run(vscode, 'Satisfiable');
  await expect(notification(vscode, 'The model is not valid')).toBeVisible();

  // Rename the second one.
  await editor(vscode, 'Bee').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type('2');
  await expect(vscode.status).toContainText('Valid model');
  await expect(underlined).toHaveCount(0);
});

test('each model has its own analysis', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await vscode.openValid('many.uvl');
  await run(vscode, 'Number of configurations');
  await expect(vscode.results.locator('body')).toContainText(String(2 ** 40));
  await vscode.open('phone.uvl');
  await run(vscode, 'Number of configurations');
  await expect(vscode.results.locator('body')).toContainText(/configurations\s*3\s*Solver/);
});

test('Stop ends a long operation and keeps the model', async ({ vscode }) => {
  await vscode.openValid('many.uvl');
  await vscode.command('Select the Solver');
  await vscode.answer('BDD');
  await run(vscode, 'Configurations');
  await vscode.page.locator('.notification-toast').getByRole('button', { name: 'Cancel' }).click();
  await expect(vscode.results.locator('body')).toContainText('Operation interrupted.');
  await run(vscode, 'Number of configurations');
  await expect(vscode.results.locator('body')).toContainText(String(2 ** 40));
});

test('asks for the inputs of an operation', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await run(vscode, 'Configurations with N features');
  await vscode.answer('3');
  await expect(vscode.results.locator('body')).toContainText('2 configurations');
  await run(vscode, 'Feature ancestors');
  await vscode.answer('HD');
  await expect(vscode.results.locator('body')).toContainText(/Screen\s*Phone|Phone\s*Screen/);
});

test('shows and saves the graph and the charts, and exports the model', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await vscode.command('Export the Model');
  await vscode.pick('SPLOT');
  expect((await vscode.saved('phone.sxfm')).toString()).toContain('GPS');

  await vscode.command('Show the Feature Model Graph');
  await expect(vscode.chart.locator('svg')).toContainText('GPS');
  await vscode.chart.getByRole('button', { name: 'Export as SVG' }).click();
  expect((await vscode.saved('tree-visualization.svg')).toString()).toContain('GPS');
  // The graph follows the text.
  await editor(vscode, 'GPS').first().click();
  await vscode.page.keyboard.press('End');
  await vscode.page.keyboard.press('Enter');
  await vscode.page.keyboard.type('Radio');
  await expect(vscode.chart.locator('svg')).toContainText('Radio');

  await vscode.command('Show the Configuration Distribution');
  await vscode.chart.getByRole('button', { name: 'Download PNG' }).click();
  expect((await vscode.saved('configuration-distribution.png')).subarray(1, 4).toString()).toBe('PNG');
  await vscode.command('Show the Feature Inclusion Probabilities');
  await expect(vscode.chart.locator('canvas')).toBeVisible();
});

test('the graph shows what the user chooses, and remembers it', async ({ vscode }) => {
  const { chart } = vscode;
  const graph = chart.locator('svg.rd3t-svg');
  await vscode.openValid('prices.uvl');
  await vscode.command('Show the Feature Model Graph');
  await expect(graph).toContainText('Shop');
  await expect(graph).not.toContainText('Price');
  await chart.getByRole('button', { name: 'Display options' }).click();
  await chart.getByLabel('Attributes').check();
  await expect(graph).toContainText('Price = 5');
  await chart.getByLabel('Weight').uncheck();
  await chart.getByLabel('Direction').selectOption('Left to right');
  await expect(graph).not.toContainText('Weight');
  if (process.env.SCREENSHOTS) await vscode.page.screenshot({ path: 'test-results/graph.png' });
  // The names are still links to the text.
  await graph.getByText('B', { exact: true }).click();
  await expect(vscode.page.locator('#status\\.editor\\.selection, .statusbar-item', { hasText: /Ln 5/ }).first()).toBeVisible();

  await vscode.page.locator('.tab', { hasText: 'Feature model graph' }).click();
  await vscode.page.keyboard.press(`${MOD}+W`);
  await expect(vscode.page.locator('.tab', { hasText: 'Feature model graph' })).toHaveCount(0);
  await vscode.command('Show the Feature Model Graph');
  await expect(graph).toContainText('Price = 5');
  await expect(graph).not.toContainText('Weight');
});

test('the graph marks the features that an operation finds, until the model changes', async ({ vscode }) => {
  const { chart, page } = vscode;
  await vscode.openValid('marks.uvl');
  await run(vscode, 'Dead features');
  await expect(vscode.results.locator('body')).toContainText('Gone');
  await vscode.command('Show the Feature Model Graph');
  const box = (name: string) => chart.locator('g.rd3t-node, g.rd3t-leaf-node').filter({ hasText: new RegExp(`^${name}$`) }).locator('rect').first();
  await expect(box('Gone')).toHaveAttribute('stroke', '#dc2626');
  await expect(box('Shop')).toHaveAttribute('stroke', 'blue');
  await expect(chart.getByRole('status')).toContainText('Dead features: 1');
  // With the graph open, those of another one.
  await editor(vscode, 'Shop => Ssl').click();
  await run(vscode, 'False optional features');
  await expect(box('Ssl')).toHaveAttribute('stroke', '#d97706');
  await expect(box('Gone')).toHaveAttribute('stroke', 'blue');
  if (process.env.SCREENSHOTS) await page.screenshot({ path: 'test-results/marks.png' });
  await chart.getByRole('button', { name: 'Clear' }).click();
  await expect(box('Ssl')).toHaveAttribute('stroke', 'blue');

  await editor(vscode, 'Shop => Ssl').click();
  await run(vscode, 'Core features');
  await expect(chart.getByRole('status')).toContainText('Core features: 3');
  await editor(vscode, 'Shop => Ssl').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' // changed');
  await expect(chart.getByRole('status')).toHaveCount(0);
});

test('optimizes attributes and shows their flow', async ({ vscode }) => {
  await vscode.openValid('prices.uvl');
  await vscode.command('Optimize Attributes');
  await vscode.pick('Maximize Price');
  await vscode.pick('Minimize Weight');
  await vscode.answer();
  await expect(vscode.results.locator('body')).toContainText(/Price=6/);
  await expect(vscode.chart.locator('canvas')).toBeVisible();
  await vscode.command('Show the Feature Flow Map');
  await vscode.answer('Weight');
  await expect(vscode.chart.locator('svg')).toContainText('Shop');
});

test('imports other formats, and says why an import fails', async ({ vscode }) => {
  const { page } = vscode;
  const importFile = async (name: string) => {
    await vscode.command('Import a Model from Another Format');
    await vscode.answer(vscode.file(name));
  };
  await importFile('phone.afm');
  await expect(vscode.status).toContainText('Valid model', { timeout: 60_000 });
  await run(vscode, 'Number of configurations');
  await expect(vscode.results.locator('body')).toContainText(/3\s*Solver: /);
  await importFile('broken.gfm.json');
  await expect(page.locator('.notification-toast')).toContainText('broken.gfm.json could not be imported.');
});

test('computes the model information, and forgets it when the model changes', async ({ vscode }) => {
  const { page } = vscode;
  await vscode.openValid('phone.uvl');
  await vscode.command('Compute the Model Metrics');
  const view = page.getByRole('tree', { name: 'Model Information' });
  await expect(view).toContainText(/Leaf Number\s*3/);
  await expect(view).toContainText(/Atomic Sets\s*\d/);
  await editor(vscode, 'GPS').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('2');
  await expect(page.getByText('Compute the Metrics')).toBeVisible();
});

test('a link opens the model in the web IDE', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await vscode.command('Copy a Link to the Model');
  await expect(vscode.status).toContainText('Link copied');
  const link = new URL(await vscode.app.evaluate(({ clipboard }) => clipboard.readText()));
  expect(link.origin + link.pathname).toBe('https://ide.flamapy.org/editor');
  expect(Buffer.from(link.searchParams.get('model')!, 'base64').toString()).toBe(PHONE);
});

test('follows a file that another program changes', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await writeFile(vscode.file('phone.uvl'), PHONE.replace('GPS => HD', 'GPS => Zed'));
  await expect(vscode.status).toContainText('Model with 1 problem');
  expect(await readFile(vscode.file('phone.uvl'), 'utf8')).toContain('Zed');
});
