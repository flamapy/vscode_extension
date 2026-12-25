import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { _electron, test as base, type ElectronApplication, expect, type FrameLocator, type Locator, type Page } from '@playwright/test';

const EXECUTABLE = process.env.VSCODE_PATH ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const ROOT = path.resolve(__dirname, '..');

export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

const SETTINGS = {
  // Dialogs that a test can use, and nothing over the editor.
  'files.simpleDialog.enable': true,
  'window.dialogStyle': 'custom',
  'window.menuStyle': 'custom',
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.autoUpdate': false,
  'extensions.autoCheckUpdates': false,
  'extensions.ignoreRecommendations': true,
  'workbench.startupEditor': 'none',
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'workbench.enableExperiments': false,
  'workbench.tips.enabled': false,
  'chat.disableAIFeatures': true,
  'files.hotExit': 'off',
  'git.openRepositoryInParentFolders': 'never',
  'window.restoreWindows': 'none',
  'security.workspace.trust.startupPrompt': 'never',
};

export interface VSCode {
  app: ElectronApplication;
  page: Page;
  folder: string;
  /** The webview of the active tab: the graph or a chart. */
  chart: FrameLocator;
  /** The panel with the result of the last operation. */
  results: FrameLocator;
  status: Locator;
  command(name: string): Promise<void>;
  /** Chooses in the list that is open. */
  pick(option: string | RegExp, timeout?: number): Promise<void>;
  /** Writes in the field that is open, and accepts. */
  answer(text?: string): Promise<void>;
  open(file: string): Promise<void>;
  /** Opens a model, and waits until flamapy says that it is valid. */
  openValid(file: string): Promise<void>;
  /** Accepts the file name that is offered, and reads the file. */
  saved(name: string): Promise<Buffer>;
  file(name: string): string;
  /** Leaves only one view of flamapy open, so that all its rows are there. */
  onlyView(name: string): Promise<Locator>;
}

export async function launch(files: Record<string, string>, trusted = true, settings: Record<string, unknown> = {}): Promise<VSCode & { close(): Promise<void> }> {
  const home = await mkdtemp(path.join(process.env.E2E_TMP ?? tmpdir(), 'fv-'));
  const folder = path.join(home, 'work');
  await mkdir(path.join(home, 'user/User'), { recursive: true });
  await mkdir(folder);
  await writeFile(path.join(home, 'user/User/settings.json'), JSON.stringify({ ...SETTINGS, ...settings }));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
    await writeFile(path.join(folder, name), content);
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(VSCODE_|ELECTRON_)/.test(name)),
  ) as Record<string, string>;
  const app = await _electron.launch({
    executablePath: EXECUTABLE,
    env,
    args: [
      `--user-data-dir=${home}/user`,
      `--extensions-dir=${process.env.E2E_EXTENSIONS ?? `${home}/ext`}`,
      ...(process.env.E2E_EXTENSIONS ? [] : [`--extensionDevelopmentPath=${ROOT}`]),
      ...(trusted ? ['--disable-workspace-trust'] : []),
      // The machines of GitHub do not allow the sandbox of Chromium.
      ...(process.platform === 'linux' && process.env.CI ? ['--no-sandbox'] : []),
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-updates',
      folder,
    ],
  });
  const page = await app.firstWindow();
  await page.locator('.monaco-workbench').waitFor({ timeout: 60_000 });
  await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {});

  const input = page.locator('.quick-input-widget input[type="text"]').first();
  const rows = page.locator('.quick-input-list .monaco-list-row');
  const webview = (purpose: string) =>
    page.locator(`iframe.webview.ready${purpose}`).last().contentFrame().locator('iframe#active-frame').contentFrame();
  const file = (name: string) => path.join(folder, name);
  const vscode: VSCode = {
    app,
    page,
    folder,
    file,
    chart: webview(':not([src*="purpose=webviewView"])'),
    results: webview('[src*="purpose=webviewView"]'),
    status: page.locator('.part.statusbar'),
    async command(name) {
      // A view that takes the focus at that moment closes the list, and an open list does not
      // get the commands that are enabled later: then, again.
      const timeout = 3000;
      await expect(async () => {
        if (await input.isVisible()) await page.keyboard.press('Escape');
        await page.keyboard.press('F1');
        await input.fill(`>Flamapy: ${name}`, { timeout });
        await rows.filter({ hasText: name }).first().click({ timeout });
      }).toPass({ timeout: 20_000 });
    },
    async pick(option, timeout) {
      await rows.filter({ hasText: option }).first().click({ timeout });
    },
    async answer(text) {
      await input.waitFor();
      await expect(input).not.toHaveValue(/^>/); // the list of commands closes first
      if (text !== undefined) await input.fill(text);
      await input.press('Enter');
    },
    async open(name) {
      await page.keyboard.press(`${MOD}+P`);
      await input.waitFor();
      await input.fill(name);
      await rows.filter({ hasText: path.basename(name) }).first().click();
      await expect(page.locator('.tab.active')).toContainText(path.basename(name));
    },
    async openValid(name) {
      await vscode.open(name);
      await expect(vscode.status).toContainText('Valid model', { timeout: 60_000 });
    },
    async onlyView(name) {
      if (!(await page.locator('.sidebar .pane-header', { hasText: 'Operations' }).isVisible())) {
        await page.getByRole('tab', { name: 'Flamapy' }).first().click();
      }
      const headers = page.locator('.sidebar .pane-header');
      for (const header of await headers.all()) {
        const isIt = (await header.getAttribute('aria-label'))?.startsWith(name);
        if ((await header.getAttribute('aria-expanded')) !== String(Boolean(isIt))) await header.click({ position: { x: 60, y: 8 } });
      }
      return page.getByRole('tree', { name });
    },
    async saved(name) {
      await expect(input).toHaveValue(new RegExp(`${name.replaceAll('.', '\\.')}$`));
      await input.press('Enter');
      let data = Buffer.alloc(0);
      await expect.poll(async () => (data = await readFile(file(name)).catch(() => data)).length).toBeGreaterThan(0);
      return data;
    },
  };
  return {
    ...vscode,
    async close() {
      // At once: closing would ask about the files that are not saved.
      const ended = new Promise((resolve) => app.process().once('exit', resolve));
      // Windows leaves alive what a process started: the engine, too.
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.process().pid), '/T', '/F']);
      else app.process().kill('SIGKILL');
      await ended;
      await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    },
  };
}

type Files = Record<string, string>;

export const test = base.extend<{ files: Files; trusted: boolean; settings: Record<string, unknown>; vscode: VSCode }>({
  files: [{}, { option: true }],
  trusted: [true, { option: true }],
  settings: [{}, { option: true }],
  vscode: async ({ files, trusted, settings }, use, testInfo) => {
    const vscode = await launch(files, trusted, settings);
    await use(vscode);
    if (testInfo.status !== testInfo.expectedStatus) {
      await vscode.page.screenshot({ path: testInfo.outputPath('window.png') }).catch(() => {});
    }
    await vscode.close();
  },
});

export { expect } from '@playwright/test';
