import { expect, test, type VSCode } from './vscode';

const PHONE = 'features\n    Phone\n        mandatory\n            Screen\n                alternative\n                    Basic\n                    HD\n        optional\n            GPS\n            Camera\nconstraints\n    GPS => HD\n';

const view = (vscode: VSCode) => vscode.page.getByRole('tree', { name: 'Configuration' });
const feature = (vscode: VSCode, name: string) => view(vscode).getByRole('treeitem', { name: new RegExp(`^${name},`) });
const notification = (vscode: VSCode, text: string | RegExp) => vscode.page.locator('.notification-toast', { hasText: text });

test.use({ files: { 'phone.uvl': PHONE } });

test('selects and rules out what the constraints imply, and says why', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await vscode.onlyView('Configuration');
  await expect(view(vscode)).toContainText('6 possible');
  await feature(vscode, 'GPS').click();
  await expect(feature(vscode, 'HD')).toHaveAccessibleName(/selected because of the others/);
  await expect(feature(vscode, 'Basic')).toHaveAccessibleName(/not possible with the others/);
  await expect(view(vscode)).toContainText('2 possible');
  await expect(view(vscode)).toContainText('Valid configuration');
  await feature(vscode, 'HD').hover();
  await feature(vscode, 'HD').getByRole('button', { name: 'Why?' }).click();
  await expect(notification(vscode, "'HD' has to be selected because of the decision about 'GPS'")).toBeVisible();
  // What was selected because of GPS goes away with it.
  await feature(vscode, 'GPS').click();
  await expect(feature(vscode, 'GPS')).toHaveAccessibleName(/not selected/);
  await expect(feature(vscode, 'HD')).toHaveAccessibleName(/not decided/);
  await expect(view(vscode)).toContainText('4 possible');
});

test('fixes the conflicts, and completes the configuration', async ({ vscode }) => {
  await vscode.openValid('phone.uvl');
  await vscode.onlyView('Configuration');
  await feature(vscode, 'GPS').click();
  await expect(feature(vscode, 'Basic')).toHaveAccessibleName(/not possible/);
  await feature(vscode, 'Basic').click();
  await expect(view(vscode)).toContainText('Your decisions are in conflict');
  await expect(view(vscode)).toContainText("The decisions about 'GPS' and 'Basic' cannot be together");
  await vscode.command('Fix the Conflicts of the Configuration');
  await expect(notification(vscode, "because of a conflict: 'GPS'")).toBeVisible();
  await expect(feature(vscode, 'Basic')).toHaveAccessibleName(/Basic, selected/); // the last decision wins
  await expect(view(vscode)).toContainText('Valid configuration');
  await vscode.command('Clear the Configuration');
  await expect(view(vscode)).toContainText('Not valid yet');
  await vscode.command('Complete the Configuration');
  await expect(view(vscode)).toContainText('Valid configuration');
});
