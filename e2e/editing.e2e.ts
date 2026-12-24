import { readFileSync, writeFileSync } from 'node:fs';
import { expect, MOD, test, type VSCode } from './vscode';

const read = (vscode: VSCode, file: string) => readFileSync(vscode.file(file), 'utf8');
const line = (vscode: VSCode, text: string) => vscode.page.locator('.editor-instance .view-line', { hasText: text });
const problems = async (vscode: VSCode) => {
  await vscode.page.keyboard.press(`${MOD}+Shift+M`);
  return vscode.page.locator('.markers-panel');
};
const save = (vscode: VSCode) => vscode.page.keyboard.press(`${MOD}+S`);

test.describe('one model', () => {
  test.use({
    files: {
      'model.uvl': 'features\n    Phone\n        optional\n            Screen {Price 3}\n            GPS\nconstraints\n    Phone => Screen\n    GPS => Screen\n',
      'configs/a.uvl.json': '{"file": "model.uvl", "config": {"Phone": true, "Screen": true, "GPS": true}}',
      'configs/b.uvl.json': '{"file": "model.uvl", "config": {"Phone": true, "Screen": true}}',
      'templates/a.txt.jinja': '{% if GPS %}gps{% endif %}\n',
    },
  });

  test('says what it knows of a feature, and has the outline', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    const hover = page.locator('.monaco-hover:visible');
    await expect(async () => {
      await page.mouse.move(5, 5);
      await line(vscode, 'GPS => Screen').getByText('GPS').first().hover();
      await expect(hover).toContainText('Optional feature of Phone', { timeout: 3000 });
      await expect(hover).toContainText('In 1 of 2 configurations', { timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(hover).toContainText('1 constraint:');
    await expect(hover).toContainText('a.txt.jinja');
    await page.keyboard.press(`${MOD}+Shift+O`);
    const list = page.locator('.quick-input-list');
    await expect(list).toContainText('Screen');
    await expect(list).toContainText('Phone => Screen');
    await page.keyboard.press('Escape');
  });

  test('fixes a feature that is not really optional, and a name with a mistake', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    const panel = await problems(vscode);
    await expect(panel).toContainText("'Screen' is not really optional");
    await line(vscode, 'Screen {Price 3}').getByText('Screen').first().click();
    await page.keyboard.press(`${MOD}+.`);
    await page.getByText("Make 'Screen' mandatory").click();
    await expect(panel).not.toContainText("'Screen' is not really optional");
    await save(vscode);
    await expect.poll(() => read(vscode, 'model.uvl')).toContain('        mandatory\n            Screen {Price 3}\n        optional\n            GPS\n');
    await line(vscode, 'GPS => Screen').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('ne');
    await page.keyboard.press('Escape');
    await expect(panel).toContainText("'Screne', which is not declared");
    await line(vscode, 'Screne').getByText('Screne').first().click();
    await page.keyboard.press(`${MOD}+.`);
    await expect(page.getByText("Add 'Screne' as an optional feature of 'Phone'")).toBeVisible();
    await page.getByText("Change 'Screne' to 'Screen'").click();
    await expect(vscode.status).toContainText('Valid model');
    await expect(line(vscode, 'GPS => Screen')).toBeVisible();
  });

  test('goes from the graph to the text, adds a feature and renames another', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    await vscode.command('Feature model graph');
    const node = (name: string) => vscode.chart.locator('g.rd3t-node, g.rd3t-leaf-node').locator('text', { hasText: name });
    // The graph moves for a moment when it opens, and a slow machine may miss a click.
    await expect(async () => {
      await node('GPS').click();
      await expect(vscode.status).toContainText('Ln 5, Col', { timeout: 3000 });
    }).toPass({ timeout: 30_000 });
    const menu = async (name: string, item: string) => {
      const entry = page.locator('.context-view').getByText(item);
      await expect(async () => {
        if (!(await entry.isVisible())) await node(name).click({ button: 'right', timeout: 3000 });
        await entry.click({ timeout: 3000, delay: 100 });
        await expect(entry).toBeHidden({ timeout: 1000 });
      }).toPass({ timeout: 30_000 });
    };
    await menu('Phone', 'Add a Child Feature');
    await vscode.pick('optional');
    await vscode.answer('Night mode');
    await expect(node('Night mode')).toBeVisible();
    await menu('GPS', 'Rename the Feature');
    await vscode.answer('Location');
    await expect(node('Location')).toBeVisible();
    await expect.poll(() => read(vscode, 'configs/a.uvl.json')).toContain('"Location": true');
    expect(read(vscode, 'templates/a.txt.jinja')).toContain('{% if Location %}');
    await expect.poll(() => read(vscode, 'model.uvl')).toContain('            Location\n            "Night mode"\nconstraints');
  });
});

test.describe('models that import others', () => {
  test.use({
    files: {
      'car.uvl': 'imports\n    parts.engine as e\nfeatures\n    Car\n        mandatory\n            e.Engine\n        optional\n            Radio\nconstraints\n    Radio => e.Electric\n',
      'parts/engine.uvl': 'features\n    Engine\n        alternative\n            Electric\n            Gas\n',
      'configs/a.uvl.json': '{"file": "car.uvl", "config": {"Car": true, "e.Engine": true, "e.Electric": true, "Radio": true}}',
      'templates/car.txt.jinja': 'Radio: {{ Radio }}\n',
    },
  });

  test('analyses them, follows a change in the other file, and renames in both', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('car.uvl');
    await vscode.command('Generate a Product');
    await vscode.pick(/^a/);
    await expect.poll(() => { try { return read(vscode, 'products/a/car.txt'); } catch { return ''; } }).toContain('Radio: True');
    // From the constraint to the other file.
    await line(vscode, 'Radio => e.Electric').getByText('Electric').first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('F12');
    await expect(page.locator('.tab.active')).toContainText('engine.uvl');
    await page.keyboard.press('F2');
    const field = page.locator('.rename-input');
    await expect(field).toHaveValue('Electric');
    await field.fill('Battery');
    await field.press('Enter');
    await expect.poll(() => read(vscode, 'car.uvl')).toContain('Radio => e.Battery');
    expect(read(vscode, 'configs/a.uvl.json')).toContain('"e.Battery"');
    expect(read(vscode, 'parts/engine.uvl')).toContain('            Battery\n');
    // Without the feature, the model that imports it has a problem.
    await vscode.openValid('car.uvl');
    writeFileSync(vscode.file('parts/engine.uvl'), 'features\n    Engine\n        alternative\n            Diesel\n            Gas\n');
    await expect(await problems(vscode)).toContainText("'e.Battery', which is not declared");
  });
});
