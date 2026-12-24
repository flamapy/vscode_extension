import { readFileSync } from 'node:fs';
import { expect, MOD, test, type VSCode } from './vscode';

const problems = async (vscode: VSCode) => {
  await vscode.page.keyboard.press(`${MOD}+Shift+M`);
  return vscode.page.locator('.markers-panel');
};
const read = (vscode: VSCode, file: string) => readFileSync(vscode.file(file), 'utf8');

test.describe('defects with numbers', () => {
  test.use({
    files: { 'prices.uvl': 'features\n    Shop\n        optional\n            Pay {Price 5}\n            Gold {Price 50}\nconstraints\n    sum(Price) < 20\n' },
  });

  test('are underlined, with their reasons', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('prices.uvl');
    await page.keyboard.press(`${MOD}+Shift+M`);
    await expect(page.locator('.markers-panel')).toContainText("'Gold' is dead: no product can have it. Because of:");
    await expect(page.locator('.markers-panel')).not.toContainText("'Pay'");
    await expect(page.locator('.editor-instance .squiggly-warning').first()).toBeVisible();
  });
});

test.describe('defects', () => {
  test.use({
    files: { 'phone.uvl': 'features\n    Phone\n        mandatory\n            Screen\n        optional\n            GPS\n            Old\nconstraints\n    Screen => GPS\n    !Old\n    Old => GPS\n' },
  });

  test('shows them with the reasons, and removes a redundant constraint', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('phone.uvl');
    const panel = await problems(vscode);
    await expect(panel).toContainText("'Old' is dead: no product can have it. Because of:");
    await expect(panel).toContainText("'GPS' is not really optional: every product with 'Phone' has it.");
    await expect(panel).toContainText('This constraint is redundant');
    await panel.getByText('This constraint is redundant').click();
    await page.locator('.editor-instance .view-line', { hasText: 'Old => GPS' }).click();
    await page.keyboard.press(`${MOD}+.`);
    await page.getByText('Remove the redundant constraint').click();
    await expect(panel).not.toContainText('This constraint is redundant');
    await expect(page.locator('.editor-instance')).not.toContainText('Old => GPS');
    await expect(panel).toContainText("'Old' is dead");
  });
});

test.describe('names', () => {
  test.use({
    files: {
      'model.uvl': 'features\n    Phone\n        optional\n            GPS\n            HD\nconstraints\n    GPS => HD\n',
      'configs/one.uvl.json': '{\n  "file": "model.uvl",\n  "config": {\n    "Phone": true,\n    "GPS": true,\n    "HD": true\n  }\n}\n',
      'mapping.csv': 'Feature, Handler, Value\nGPS,,on\nHD, Screen, hd\n',
      'templates/a.txt.jinja': 'GPS:\n{% if GPS %}{{ Screen }}{% endif %}\n',
    },
  });

  test('renames a feature in the whole product line, and goes to its definition', async ({ vscode }) => {
    const { page } = vscode;
    await vscode.openValid('model.uvl');
    await page.locator('.editor-instance .view-line', { hasText: 'GPS => HD' }).getByText('GPS').first().click();
    await page.keyboard.press('F2');
    const field = page.locator('.rename-input');
    await expect(field).toHaveValue('GPS');
    await field.fill('Location');
    await field.press('Enter');
    await expect.poll(() => read(vscode, 'configs/one.uvl.json')).toContain('"Location": true');
    // VS Code saves one file after another.
    await expect.poll(() => read(vscode, 'templates/a.txt.jinja')).toBe('GPS:\n{% if Location %}{{ Screen }}{% endif %}\n');
    await expect.poll(() => read(vscode, 'mapping.csv')).toBe('Feature, Handler, Value\nLocation,,on\nHD, Screen, hd\n');
    await expect.poll(() => read(vscode, 'model.uvl')).toContain('Location => HD');
    // From the name that the mapping gives to HD, to HD in the model.
    await vscode.open('a.txt.jinja');
    await page.locator('.editor-instance .view-line', { hasText: 'Screen' }).getByText(/Screen/).click();
    await page.keyboard.press(`${MOD}+F`);
    await page.locator('.find-widget textarea').first().fill('Screen');
    await page.keyboard.press('Escape');
    await page.keyboard.press('F12');
    await expect(page.locator('.tab.active')).toContainText('model.uvl');
    await expect(vscode.status).toContainText('Ln 5');
  });
});

test('opens the guide', async ({ vscode }) => {
  await vscode.command('Open the Guide');
  await expect(vscode.chart.locator('body')).toContainText('One page for each part of the extension', { timeout: 20_000 });
});
