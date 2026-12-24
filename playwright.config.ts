import process from 'node:process';
import { defineConfig } from '@playwright/test';

// The extension in the VS Code that is installed, each test with a new profile. Build it
// first: npm run build.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts', // *.test.ts are vitest's
  timeout: 90_000, // each test starts VS Code and the engine
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0, // the machines of GitHub are slow at times
  forbidOnly: Boolean(process.env.CI),
  use: { actionTimeout: 10_000 },
  reporter: 'list',
});
