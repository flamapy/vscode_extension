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
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  use: { actionTimeout: 10_000 },
  reporter: 'list',
});
