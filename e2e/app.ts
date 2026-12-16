/** Launches Platform.Bible with this extension, a fresh profile and the sample WEB project */
import { _electron as electron, ElectronApplication, expect, Page } from '@playwright/test';
import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getCoreDir, getElectronPath, REPO_DIR } from './core';

/** The sample WEB project's id (`<Guid>` in core's `c-sharp/assets/WEB/Settings.xml`) */
export const WEB_PROJECT_ID = '32664dc3288a28df2e2bb75ded887fc8f17a15fb';

/** Wide enough for the export panel to show the PDF and its settings side by side */
const WINDOW_SIZE = '1600x1000';

const LAUNCH_TIMEOUT_MS = 3 * 60_000;

/** Where the app's output goes. CI keeps this folder. */
const LOG_DIR = path.join(REPO_DIR, 'e2e', 'logs');

export type LaunchedApp = {
  app: ElectronApplication;
  page: Page;
  /** The folder the app's projects are in. The sample WEB project is installed here. */
  projectsRoot: string;
  /** The OS temp folder the app and the extension see */
  tempDir: string;
  close: () => Promise<void>;
};

/** Stops the app and every process it started (its .NET data provider and extension host) */
function stopProcessTree(pid: number) {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // Already stopped
  }
}

/**
 * Waits until the window has finished starting: the dock's saved layout is loaded and the loading
 * overlay is gone. The onboarding tour is kept from opening over it.
 */
async function waitForWindow(page: Page) {
  await page.waitForSelector('.dock-layout[data-layout-loaded="true"]', {
    state: 'attached',
    timeout: LAUNCH_TIMEOUT_MS,
  });
  await expect(page.locator('.pr-twp [role="status"]')).toBeHidden({ timeout: LAUNCH_TIMEOUT_MS });
  // Read on each render of the tour, so it does not open once this is set
  await page.evaluate(() => localStorage.setItem('platform-bible.onboardingTourComplete', 'true'));
  const tour = page.getByTestId('tour-dialog');
  if (await tour.isVisible()) {
    await page.keyboard.press('Escape');
    await expect(tour).toBeHidden();
  }
}

export async function launchApp(): Promise<LaunchedApp> {
  const coreDir = getCoreDir();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ptxprint-e2e-'));
  const projectsRoot = path.join(profileDir, 'projects');
  const tempDir = path.join(profileDir, 'temp');
  fs.mkdirSync(tempDir);

  const env: Record<string, string> = {};
  Object.entries(process.env).forEach(([name, value]) => {
    if (value !== undefined && name !== 'ELECTRON_RUN_AS_NODE') env[name] = value;
  });
  Object.assign(env, {
    // Loads the window from the renderer dev server global-setup.ts started
    NODE_ENV: 'development',
    // Core's test extensions stay unloaded
    DEV_NOISY: 'false',
    PT_NO_DEVTOOLS: 'true',
    // A project folder of its own, with the sample WEB project installed in it
    PLATFORM_BIBLE_PROJECT_ROOT_FOLDER: projectsRoot,
    PLATFORM_BIBLE_INSTALL_SAMPLE_PROJECT: 'true',
    // A temp folder of its own, so the test can find the panel's PDFs
    TMPDIR: tempDir,
    TEMP: tempDir,
    TMP: tempDir,
  });
  // With a Debug build of core's C# there, the app runs it as it is instead of under `dotnet
  // watch`, whose compiler and file watcher take memory a small CI runner does not have
  if (fs.existsSync(path.join(coreDir, 'c-sharp', 'bin', 'Debug'))) env.PT_DOTNET_NO_WATCH = 'true';

  const app = await electron.launch({
    executablePath: getElectronPath(coreDir),
    args: [
      `--user-data-dir=${path.join(profileDir, 'user-data')}`,
      coreDir,
      '--extensions',
      path.join(REPO_DIR, 'dist'),
      '--windowSize',
      WINDOW_SIZE,
    ],
    cwd: coreDir,
    env,
    timeout: LAUNCH_TIMEOUT_MS,
  });
  const appProcess = app.process();
  const { pid } = appProcess;
  // The app's own output: the main process, the extension host and the .NET data provider log here
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const appLog = fs.createWriteStream(path.join(LOG_DIR, 'app.log'));
  appProcess.stdout?.pipe(appLog);
  appProcess.stderr?.pipe(appLog);
  const close = async () => {
    if (pid) stopProcessTree(pid);
    await app.close().catch(() => {});
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  };
  let page: Page | undefined;
  try {
    page = await app.firstWindow({ timeout: LAUNCH_TIMEOUT_MS });
    await waitForWindow(page);
    return { app, page, projectsRoot, tempDir, close };
  } catch (error) {
    // What the window showed, for working out why it did not finish starting
    if (page) {
      await page.screenshot({ path: path.join(LOG_DIR, 'launch-failure.png') }).catch(() => {});
      const text = await page.evaluate(() => document.body.innerText).catch(() => '');
      fs.writeFileSync(path.join(LOG_DIR, 'launch-failure.txt'), `${page.url()}\n\n${text}`);
    }
    await close();
    throw error;
  }
}

/**
 * Runs a command in the app's window, as a web view would. `args` must survive Playwright's
 * serialisation.
 */
export async function sendCommand<T>(page: Page, command: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ([name, commandArgs]) => Reflect.get(window, 'papi').commands.sendCommand(name, ...commandArgs),
    [command, args] as const,
  );
}
