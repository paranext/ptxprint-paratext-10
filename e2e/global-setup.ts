/**
 * Gets paranext-core ready to launch in development: its main and preload bundles and bundled
 * extensions built, and its renderer built and served where the window loads it from. Also sets the
 * settings that keep the first-run wizard out of the way, and puts the developer's own settings
 * back afterwards.
 */
/* eslint-disable no-console -- it reports what it builds, which can take minutes */
import { execSync } from 'child_process';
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

/** Content types of the files in core's renderer build */
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

/** Both loopback addresses: the window loads `localhost`, which can resolve to either */
const LOOPBACK_ADDRESSES = ['127.0.0.1', '::1'];

function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(true));
    server.once('listening', () => server.close(() => resolve(false)));
    server.listen(port);
  });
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

/** Runs a core build script when its output is missing or older than the folders it is built from */
function buildIfStale(coreDir: string, output: string, script: string, sources: string[]) {
  const outputPath = path.join(coreDir, output);
  const sourceChanged = Math.max(
    ...sources.map((folder) => newestChange(path.join(coreDir, folder))),
  );
  if (fs.existsSync(outputPath) && fs.statSync(outputPath).mtimeMs >= sourceChanged) return;
  console.log(`Building core's ${output}`);
  execSync(`npm run ${script}`, { cwd: coreDir, stdio: 'inherit' });
}

/**
 * Builds core's main and preload bundles for development, and its renderer for production. The
 * renderer is served as built files, not by core's dev server: that one also runs webpack watchers
 * over the preload and every bundled extension, which take more memory than a small runner has.
 */
function buildCoreBundles(coreDir: string) {
  const mainSources = ['src/main', 'src/node', 'src/shared', 'src/extension-host'];
  buildIfStale(coreDir, '.erb/dll/main.bundle.dev.js', 'prestart', mainSources);
  buildIfStale(coreDir, '.erb/dll/preload.js', 'build:preload:dev', mainSources);
  buildIfStale(coreDir, 'release/app/dist/renderer/index.html', 'build:renderer', [
    'src/renderer',
    'src/shared',
    'lib/platform-bible-react/dist',
    'lib/platform-bible-utils/dist',
  ]);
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

/** Starts an HTTP server on one address, or gives `undefined` if the machine lacks that address */
function listen(server: http.Server, host: string): Promise<http.Server | undefined> {
  return new Promise((resolve, reject) => {
    server.once('error', (error: Error & { code?: string }) => {
      // A machine without IPv6 has no ::1
      if (error.code === 'EADDRNOTAVAIL') resolve(undefined);
      else reject(error);
    });
    server.listen(RENDERER_PORT, host, () => resolve(server));
  });
}

/**
 * Serves core's built renderer where the app, started in development, loads its window from. A path
 * that is not a file gets `index.html`, as from the dev server. Uses a renderer dev server that is
 * already running instead. Returns what stops the server.
 */
async function serveRenderer(coreDir: string): Promise<() => void> {
  if (await isPortInUse(RENDERER_PORT)) {
    console.log(`Using the renderer already served on port ${RENDERER_PORT}`);
    return () => {};
  }
  const rendererDir = path.join(coreDir, 'release', 'app', 'dist', 'renderer');
  const handle = (request: http.IncomingMessage, response: http.ServerResponse) => {
    const urlPath = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    let filePath = path.join(rendererDir, path.normalize(urlPath));
    if (
      !filePath.startsWith(rendererDir + path.sep) ||
      !fs.existsSync(filePath) ||
      !fs.statSync(filePath).isFile()
    )
      filePath = path.join(rendererDir, 'index.html');
    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream',
    });
    fs.createReadStream(filePath).pipe(response);
  };
  const servers = await Promise.all(
    LOOPBACK_ADDRESSES.map((host) => listen(http.createServer(handle), host)),
  );
  console.log(`Serving core's renderer from ${rendererDir}`);
  return () => servers.forEach((server) => server?.close());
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
  console.log("Building core's extensions");
  execSync('npm run build:extensions', {
    cwd: coreDir,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'development' },
  });

  const restoreSettings = pinSettings(getCoreSettingsPath(coreDir));
  let stopRenderer: () => void;
  try {
    stopRenderer = await serveRenderer(coreDir);
  } catch (error) {
    restoreSettings();
    throw error;
  }
  return () => {
    stopRenderer();
    restoreSettings();
  };
}
