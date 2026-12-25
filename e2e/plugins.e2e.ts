import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, MOD, test, type VSCode } from './vscode';

// The plugins of the web IDE, from a site: here, one on this computer.

const MODEL = 'features\n    Shop\n        mandatory\n            Payment // keep me\n                or\n                    Card\n                    Cash\nconstraints\n    Card => Payment\n';
const WHEEL = 'hello_python-1.0-py3-none-any.whl';
const FEATUREDRAW = 'https://www.flamapy.org/flamapyide-plugin-featuredraw/featuredraw.js';

test.use({
  files: {
    'shop.uvl': MODEL,
    'configs/a.uvl.json': '{"file": "shop.uvl", "config": {"Shop": true, "Payment": true, "Card": true}}',
    'templates/a.txt.jinja': '{% if Card %}card{% endif %}\n',
  },
});

let server: Server;
let site: string;
test.beforeAll(async () => {
  server = createServer(({ url }, response) => {
    if (!['/plugin.js', `/${WHEEL}`].includes(url!)) return response.writeHead(404).end();
    return response.writeHead(200, { 'content-type': url === '/plugin.js' ? 'text/javascript' : 'application/octet-stream', 'access-control-allow-origin': '*' })
      .end(readFileSync(path.join(__dirname, `plugin${url}`)));
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => { server.close(); });

const read = (vscode: VSCode, file = 'shop.uvl') => readFileSync(vscode.file(file), 'utf8');
const line = (vscode: VSCode, text: string) => vscode.page.locator('.editor-instance .view-line', { hasText: text });
const dialog = (vscode: VSCode) => vscode.page.locator('.monaco-dialog-box');

async function install(vscode: VSCode, address: string): Promise<void> {
  await vscode.command('Manage Plugins');
  await vscode.pick('Install a Plugin from its Address');
  await vscode.answer(address);
  await expect(dialog(vscode)).toContainText(address);
  await dialog(vscode).getByRole('button', { name: 'Install' }).click();
}

test('a plugin reads and changes the model, with one step of undo for each change', async ({ vscode }) => {
  const { chart, page } = vscode;
  const click = (name: string) => chart.getByRole('button', { name, exact: true }).click();
  const features = chart.getByTestId('features');
  const saved = async () => { await page.keyboard.press(`${MOD}+S`); return read(vscode); };
  await vscode.openValid('shop.uvl');
  await install(vscode, `${site}/plugin.js`);
  await expect(features).toHaveText('Card Cash Payment Shop', { timeout: 30_000 });

  await click('Add');
  await expect(features).toHaveText('Card Cash New one Payment Shop');
  await expect.poll(saved).toContain('                    Cash\n        optional\n            "New one"\nconstraints');
  await expect.poll(() => read(vscode)).toContain('// keep me');
  await click('Undo');
  await expect(features).toHaveText('Card Cash Payment Shop');
  await expect.poll(saved).toBe(MODEL);
  await click('Two at once');
  await expect.poll(saved).toBe(`${MODEL}// one\n// two\n`);

  await click('Wrong name');
  await expect(chart.getByTestId('error')).toContainText("already a feature 'Cash'");
  // Questions about another text, without changing this one: Shop has Card, Cash or both.
  await click('Another text');
  await expect(chart.getByTestId('error')).toHaveText('2 and 3');
  // Everywhere, as any other renaming, and with the same limits.
  await click('Name for no template');
  await expect(chart.getByTestId('error')).toContainText('A template uses');
  await click('Rename');
  await expect(features).toHaveText('Cash CreditCard Payment Shop');
  await expect.poll(() => read(vscode, 'configs/a.uvl.json')).toContain('"CreditCard": true');

  // What is written in the text reaches the plugin. With errors, it keeps the last model.
  await line(vscode, 'Cash').click();
  await page.keyboard.press('End');
  await page.keyboard.type('2');
  await expect(features).toHaveText('Cash2 CreditCard Payment Shop');
  await click('Problem');
  await page.keyboard.press(`${MOD}+Shift+M`);
  await expect(page.locator('.markers-panel')).toContainText('A problem of the plugin');
});

test('a plugin installs Python packages only if the user allows it, and only its own', async ({ vscode }) => {
  const { chart } = vscode;
  const click = (name: string) => chart.getByRole('button', { name, exact: true }).click();
  const error = chart.getByTestId('error');
  await vscode.openValid('shop.uvl');
  await install(vscode, `${site}/plugin.js`);
  await expect(chart.getByTestId('features')).toContainText('Shop', { timeout: 30_000 });
  await click('Python of others');
  await expect(error).toContainText('only install the Python packages that are in its own folder');
  await click('Install Python');
  await expect(dialog(vscode)).toContainText('it can read, change and delete your files');
  await expect(dialog(vscode)).toContainText(`${site}/plugin.js`);
  await dialog(vscode).getByRole('button', { name: 'Cancel' }).click();
  await expect(error).toContainText('was not allowed');
  // It does not insist.
  await click('Python of others');
  await expect(error).toContainText('its own folder');
  await click('Install Python');
  await expect(error).toContainText('was not allowed');

  const again = async (action: string) => {
    await vscode.command('Manage Plugins');
    await vscode.pick('Everything');
    await vscode.pick(action);
  };
  await again('Load It Again');
  await click('Install Python');
  await dialog(vscode).getByRole('button', { name: 'Allow' }).click();
  await expect(error).toHaveText('Installed', { timeout: 30_000 });
  await again('Load It Again');
  await click('Install Python');
  await expect(error).toHaveText('Installed', { timeout: 30_000 });
  // Another day, it is asked again.
  await again('Uninstall It');
  await expect(chart.getByText('No plugin has a view')).toBeVisible({ timeout: 20_000 });
  await install(vscode, `${site}/plugin.js`);
  await click('Install Python');
  await expect(dialog(vscode)).toContainText('install Python packages?');
});

test('a plugin connects to another site only if the user allows it', async ({ vscode }) => {
  const { chart } = vscode;
  const click = (name: string) => chart.getByRole('button', { name, exact: true }).click();
  const error = chart.getByTestId('error');
  const seen: string[] = [];
  const other = createServer(async (request, response) => {
    let body = '';
    for await (const piece of request) body += piece;
    seen.push(`${request.method} ${request.headers.authorization} ${body}`);
    response.write('one ');
    setTimeout(() => response.end('two'), 50);
  });
  await new Promise<void>((resolve) => { other.listen(0, '127.0.0.1', resolve); });
  const host = `127.0.0.1:${(other.address() as AddressInfo).port}`;
  try {
    await vscode.openValid('shop.uvl');
    await install(vscode, `${site}/plugin.js`);
    await expect(chart.getByTestId('features')).toContainText('Shop', { timeout: 30_000 });
    await chart.getByLabel('Note').fill(`http://${host}/x`);
    await click('Connect alone');
    await expect(error).toContainText('Failed to fetch');
    await click('Connect');
    await expect(dialog(vscode)).toContainText(`Allow Everything to connect to ${host}?`);
    await dialog(vscode).getByRole('button', { name: 'Cancel' }).click();
    await expect(error).toContainText(`not allowed to connect to ${host}`);
    expect(seen).toEqual([]);

    const again = async (action: string) => {
      // The menu closes if the tab of the plugin, which is loading, takes the focus.
      await expect(async () => {
        await vscode.command('Manage Plugins');
        await vscode.pick('Everything', 5_000);
        await vscode.pick(action, 5_000);
      }).toPass();
      await expect(chart.getByTestId('features')).toContainText('Shop', { timeout: 30_000 });
    };
    await again('Load It Again');
    await click('Connect');
    await dialog(vscode).getByRole('button', { name: 'Allow' }).click();
    await expect(error).toHaveText('200 one two');
    expect(seen).toEqual(['POST Bearer key hello']);
    // Once is enough, until the user takes it back.
    await again('Load It Again');
    await click('Connect');
    await expect(error).toHaveText('200 one two');
    await again('Forget Where It May Connect To');
    await click('Connect');
    await expect(dialog(vscode)).toContainText('connect to');
  } finally {
    other.close();
  }
});

test('the plugins have their views, panels, windows, actions and operations', async ({ vscode }) => {
  const { chart, page, results } = vscode;
  const bar = chart.getByRole('toolbar', { name: 'Plugins' });
  await vscode.openValid('shop.uvl');
  await install(vscode, `${site}/plugin.js`);
  await expect(chart.getByTestId('features')).toContainText('Shop', { timeout: 30_000 });
  await expect(chart.locator('footer')).toContainText('Status of the plugin');
  await bar.getByRole('button', { name: 'Panel' }).click();
  await expect(chart.getByText('The side panel')).toBeVisible();
  await chart.getByRole('button', { name: 'Window' }).click();
  await chart.getByRole('button', { name: 'Close it' }).click();
  await expect(chart.getByRole('dialog')).toHaveCount(0);

  await bar.getByRole('button', { name: 'Actions' }).click();
  await vscode.pick('Say hello');
  await expect(results.locator('body')).toContainText('Hello from the plugin');
  await bar.getByRole('button', { name: 'Actions' }).click();
  await vscode.pick('Features times a number');
  await vscode.answer('3');
  await expect(results.locator('body')).toContainText('12');
  await expect(chart.getByTestId('last')).toHaveText('test.times 12');
  await bar.getByRole('button', { name: 'Actions' }).click();
  await vscode.pick('Something slow');
  await expect(results.locator('body')).toContainText('Half way (50%)');
  await page.locator('.notification-toast', { hasText: 'Something slow' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(results.locator('body')).toContainText('Operation stopped');
  // The operations of flamapy, too.
  await (await vscode.onlyView('Operations')).getByText('Core features', { exact: true }).click();
  await expect(chart.getByTestId('last')).toHaveText('core_features 2');

  await chart.getByRole('button', { name: 'Export' }).click();
  expect(JSON.parse((await vscode.saved('model.json')).toString())).toHaveProperty('features');
  await chart.getByLabel('Note').fill('remember me');
  await chart.getByRole('button', { name: 'Other view' }).click();
  await expect(chart.getByText('The other view')).toBeVisible();
  await bar.getByRole('button', { name: 'Broken' }).click();
  await expect(chart.getByText('The plugin failed: on purpose')).toBeVisible();

  // Closed and open again, from the list of views.
  await page.locator('.editor-group-container.active .tab.active').click();
  await page.keyboard.press(`${MOD}+W`);
  await (await vscode.onlyView('Operations')).getByText('Tree').click();
  await expect(chart.getByLabel('Note')).toHaveValue('remember me', { timeout: 20_000 });

  await vscode.command('Manage Plugins');
  await vscode.pick('Everything');
  await vscode.pick('Uninstall It');
  await expect(chart.getByText('No plugin has a view')).toBeVisible({ timeout: 20_000 });
});

test('says why a plugin cannot be loaded, and only takes safe addresses', async ({ vscode }) => {
  const { page } = vscode;
  await vscode.openValid('shop.uvl');
  await vscode.command('Open the Plugins');
  await vscode.pick('Install a Plugin from its Address');
  await vscode.answer('http://example.org/plugin.js');
  await expect(page.locator('.quick-input-message')).toContainText('An https address');
  await page.keyboard.press('Escape');
  await install(vscode, `${site}/nothing.js`);
  await expect(page.locator('.notification-toast', { hasText: 'could not be loaded' })).toBeVisible({ timeout: 30_000 });
});

test('waits for a valid model', async ({ vscode }) => {
  const { chart, page } = vscode;
  await vscode.openValid('shop.uvl');
  await line(vscode, 'constraints').click();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await expect(vscode.status).toContainText('problem');
  await install(vscode, `${site}/plugin.js`);
  await expect(chart.getByText('Fix the model first.')).toBeVisible({ timeout: 30_000 });
  await line(vscode, 'constraintsx').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(chart.getByTestId('features')).toHaveText('Card Cash Payment Shop');
});

test('works with a model that is not saved yet', async ({ vscode }) => {
  const { chart } = vscode;
  await vscode.command('New Model from a Sample');
  await vscode.pick('Pizza');
  await expect(vscode.status).toContainText('Valid model', { timeout: 60_000 });
  await install(vscode, `${site}/plugin.js`);
  await expect(chart.getByTestId('features')).toContainText('Pizza', { timeout: 30_000 });
});

// With the network: FEATUREDRAW=1 npx playwright test plugins
test('draws the model with the FeatureDraw that is published', async ({ vscode }) => {
  test.skip(!process.env.FEATUREDRAW, 'only when asked');
  const { chart, page } = vscode;
  const box = (name: string) => chart.locator('.react-flow__node').filter({ hasText: new RegExp(`^${name}$`) });
  await vscode.openValid('shop.uvl');
  await install(vscode, FEATUREDRAW);
  await expect(box('Cash')).toBeVisible({ timeout: 30_000 });
  await box('Card').getByText('Card').dblclick();
  await chart.getByLabel('New name of Card').fill('CreditCard');
  await page.keyboard.press('Enter');
  await expect(box('CreditCard')).toBeVisible();
  await expect.poll(() => read(vscode, 'configs/a.uvl.json')).toContain('"CreditCard": true');
  await box('Payment').click();
  await chart.getByRole('button', { name: 'Add below' }).click();
  await chart.getByLabel('Name of the feature').fill('Voucher');
  await page.keyboard.press('Enter');
  await expect(box('Voucher')).toBeVisible();
  // One step: neither two, nor the text when what moved is a box.
  await page.keyboard.press(`${MOD}+Z`);
  await expect(box('Voucher')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(box('CreditCard')).toBeVisible();
  await page.keyboard.press(`${MOD}+Shift+Z`);
  await expect(box('Voucher')).toBeVisible();
  await page.waitForTimeout(1000); // the drawing makes room for it
  const place = (await box('Voucher').boundingBox())!;
  await page.mouse.move(place.x + 15, place.y + 15);
  await page.mouse.down();
  await page.mouse.move(place.x + 15, place.y + 90, { steps: 5 });
  await page.mouse.up();
  expect((await box('Voucher').boundingBox())!.y - place.y).toBeGreaterThan(20);
  await page.keyboard.press(`${MOD}+Z`);
  await expect.poll(async () => Math.round((await box('Voucher').boundingBox())!.y - place.y)).toBe(0);
  await expect(box('Voucher')).toBeVisible();
  await chart.locator('.react-flow__controls-fitview').click();
  await (await vscode.onlyView('Operations')).getByText('Core features', { exact: true }).click();
  await expect(chart.locator('[role=status]')).toContainText('Core features: 2');
  await page.waitForTimeout(500);
  await chart.locator('.react-flow__controls-fitview').click();
  await page.waitForTimeout(1000);
  if (process.env.SCREENSHOTS) await page.screenshot({ path: 'docs/plugins.png' });
  await chart.getByRole('button', { name: 'Export' }).click();
  await chart.getByRole('button', { name: '↓ PDF' }).click();
  expect((await vscode.saved('Shop.pdf')).subarray(0, 4).toString()).toBe('%PDF');
});
