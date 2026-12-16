/** Where paranext-core is, and the parts of it the end-to-end test uses */
import fs from 'fs';
import path from 'path';

/** This extension's repo */
export const REPO_DIR = path.resolve(__dirname, '..');

/**
 * The paranext-core checkout: `PARANEXT_CORE_DIR`, or `../paranext-core` beside this repo. Resolved
 * through junctions and links, as `scripts/start-core.cjs` does: core misbehaves when run from
 * one.
 */
export function getCoreDir(): string {
  const coreDir = process.env.PARANEXT_CORE_DIR ?? path.resolve(REPO_DIR, '../paranext-core');
  if (!fs.existsSync(path.join(coreDir, 'package.json')))
    throw new Error(`No paranext-core checkout at ${coreDir}. Set PARANEXT_CORE_DIR to one.`);
  return fs.realpathSync.native(coreDir);
}

/** The Electron program core runs on */
export function getElectronPath(coreDir: string): string {
  const electronDir = path.join(coreDir, 'node_modules', 'electron');
  const binary = fs.readFileSync(path.join(electronDir, 'path.txt'), 'utf8').trim();
  return path.join(electronDir, 'dist', binary);
}

/** The settings file core reads in development, shared by every development run of the app */
export function getCoreSettingsPath(coreDir: string): string {
  return path.join(coreDir, 'dev-appdata', 'data', 'settings.json');
}

/** The WebSocket port the app's services talk on. Only one app can run at a time. */
export const WEBSOCKET_PORT = 8876;

/** The port the app, run in development, loads its window from */
export const RENDERER_PORT = 1212;
