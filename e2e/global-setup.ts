/**
 * Gets paranext-core ready to launch in development, as its own end-to-end tests do: its main and
 * preload bundles and bundled extensions built, and its renderer dev server serving the window.
 * Also sets the settings that keep the first-run wizard out of the way, and puts the developer's
 * own settings back afterwards.
 */
/* eslint-disable no-console -- it reports what it builds and starts, which can take minutes */
import { execSync, spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { getCoreDir, getCoreSettingsPath, RENDERER_PORT, REPO_DIR, WEBSOCKET_PORT } from './core';

/**
 * Settings the app starts with. Core's own tests use the same ones (`smokeAppSettingsOverrides` in
 * its `e2e-tests/fixtures/helpers.ts`): without them a fresh profile opens the first-run wizard,
 * and a runner's missing Paratext registration brings it back later.
 */
const SETTINGS = {
  'platform.firstRunComplete': true,
  'platform.interfaceMode': 'power',
  'platform.interfaceLanguage': ['en'],
  'platform.showRegistrationReminderOnStartup': false,
  'platform.internetUseChoiceAsked': true,
};

const RENDERER_START_TIMEOUT_MS = 5 * 60_000;
/** The renderer's first build, which can take minutes on a cold cache */
const RENDERER_BUILD_TIMEOUT_MS = 10 * 60_000;

function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(true));
    server.once('listening', () => server.close(() => resolve(false)));
    server.listen(port);
  });
}

/**
 * Both loopback addresses: the dev server binds `localhost`, which can be IPv6 only, and Node can
 * resolve `localhost` to IPv4 only, so a connection by name can be refused while the server runs
 */
const LOOPBACK_ADDRESSES = ['127.0.0.1', '::1'];

function canConnect(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection(port, host);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

/**
 * The HTTP status of a GET. With `http`, not `fetch`: `fetch` gives up on a response whose headers
 * take more than five minutes.
 */
function getStatus(
  host: string,
  port: number,
  urlPath: string,
  timeoutMs: number,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.get({ host, port, path: urlPath, timeout: timeoutMs }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.once('timeout', () =>
      request.destroy(new Error(`No answer from ${urlPath} within ${timeoutMs / 1000} s`)),
    );
    request.once('error', reject);
  });
}

/** Waits until something listens on the port. Returns the loopback address it answered on. */
async function waitForPort(port: number, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Each try must end before the next starts
    // eslint-disable-next-line no-await-in-loop
    const results = await Promise.all(LOOPBACK_ADDRESSES.map((host) => canConnect(port, host)));
    const openAt = LOOPBACK_ADDRESSES.find((_host, index) => results[index]);
    if (openAt) return openAt;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
  }
  throw new Error(`Nothing listened on port ${port} within ${timeoutMs / 1000} s`);
}

function newestChange(folder: string): number {
  if (!fs.existsSync(folder)) return 0;
  return fs
    .readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .reduce(
      (newest, entry) =>
        Math.max(newest, fs.statSync(path.join(entry.parentPath, entry.name)).mtimeMs),
      0,
    );
}

/** Builds core's main and preload bundles when they are missing or older than core's code */
function buildCoreBundles(coreDir: string) {
  const sourceChanged = Math.max(
    ...['src/main', 'src/node', 'src/shared', 'src/extension-host'].map((folder) =>
      newestChange(path.join(coreDir, folder)),
    ),
  );
  [
    { bundle: '.erb/dll/main.bundle.dev.js', script: 'prestart' },
    { bundle: '.erb/dll/preload.js', script: 'build:preload:dev' },
  ].forEach(({ bundle, script }) => {
    const bundlePath = path.join(coreDir, bundle);
    if (fs.existsSync(bundlePath) && fs.statSync(bundlePath).mtimeMs >= sourceChanged) return;
    console.log(`Building core's ${bundle}`);
    execSync(`npm run ${script}`, { cwd: coreDir, stdio: 'inherit' });
  });
}

/** Sets {@link SETTINGS}, keeping the file as it was to put back */
function pinSettings(settingsPath: string): () => void {
  const backupPath = `${settingsPath}.ptxprint-e2e-backup`;
  // A run that was killed left its settings in place; the backup holds the real ones
  if (fs.existsSync(backupPath)) fs.renameSync(backupPath, settingsPath);
  const hadSettings = fs.existsSync(settingsPath);
  const current: Record<string, unknown> = hadSettings
    ? JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
    : {};
  if (hadSettings) fs.copyFileSync(settingsPath, backupPath);
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify({ ...current, ...SETTINGS }, undefined, 2));
  return () => {
    if (hadSettings) fs.renameSync(backupPath, settingsPath);
    else fs.rmSync(settingsPath, { force: true });
  };
}

/** Stops a process and the processes it started */
function stopProcessTree(pid: number) {
  try {
    if (process.platform === 'win32') execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    // Started detached, so it leads a process group that its children are in
    else process.kill(-pid, 'SIGTERM');
  } catch {
    // Already stopped
  }
}

/** Starts core's renderer dev server, unless one is running. Returns what stops it. */
async function startRenderer(coreDir: string, logPath: string): Promise<() => void> {
  if (await isPortInUse(RENDERER_PORT)) {
    console.log(`Using the renderer dev server already on port ${RENDERER_PORT}`);
    return () => {};
  }
  console.log(`Starting core's renderer dev server; its output is in ${logPath}`);
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const log = fs.openSync(logPath, 'w');
  const env: Record<string, string | undefined> = { ...process.env, SKIP_START_MAIN: '1' };
  // Electron would start as plain Node with this set
  delete env.ELECTRON_RUN_AS_NODE;
  const server = spawn('npm run start:renderer', {
    cwd: coreDir,
    shell: true,
    stdio: ['ignore', log, log],
    detached: process.platform !== 'win32',
    windowsHide: true,
    env,
  });
  fs.closeSync(log);
  server.unref();
  const stop = () => {
    if (server.pid) stopProcessTree(server.pid);
  };
  try {
    const host = await waitForPort(RENDERER_PORT, RENDERER_START_TIMEOUT_MS);
    // The dev server listens before its first build is done, and holds requests until it is. A
    // window loaded before then waits, and can outlast the test's launch timeout.
    console.log("Waiting for core's renderer to build");
    const status = await getStatus(host, RENDERER_PORT, '/index.html', RENDERER_BUILD_TIMEOUT_MS);
    if (status !== 200) throw new Error(`The renderer dev server answered ${status}`);
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}

export default async function globalSetup(): Promise<() => void> {
  const coreDir = getCoreDir();
  if (await isPortInUse(WEBSOCKET_PORT))
    throw new Error(
      `Port ${WEBSOCKET_PORT} is in use: Platform.Bible is running. Close it and run the test again.`,
    );
  if (!fs.existsSync(path.join(REPO_DIR, 'dist', 'src', 'main.js')))
    throw new Error('The extension is not built. Run `npm run build` first.');

  buildCoreBundles(coreDir);
  // Built before the dev server starts, as core's tests do: the dev server also watches and
  // rebuilds them, and a rebuild during the test restarts every extension
  console.log("Building core's extensions");
  execSync('npm run build:extensions', {
    cwd: coreDir,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'development' },
  });

  const restoreSettings = pinSettings(getCoreSettingsPath(coreDir));
  let stopRenderer: () => void;
  try {
    stopRenderer = await startRenderer(
      coreDir,
      path.join(REPO_DIR, 'e2e', 'logs', 'renderer-dev-server.log'),
    );
  } catch (error) {
    restoreSettings();
    throw error;
  }
  return () => {
    stopRenderer();
    restoreSettings();
  };
}
