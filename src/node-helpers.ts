import { ExecutionActivationContext } from '@papi/core';

/**
 * Extension code is sandboxed and cannot use `fs`. These functions run small Node scripts from
 * `public/helpers/` that do the file work and print one JSON object to stdout.
 *
 * The scripts run with `spawn`, using the app's own executable as Node (`ELECTRON_RUN_AS_NODE`).
 * `createProcess.fork` would be simpler, but it fails in the extension host: Electron's `fork`
 * wrapper calls `process._linkedBinding`, which the extension sandbox blocks.
 */

/** Where a Paratext project lives on disk, in the form PTXprint needs (`-p <root> <folder>`). */
export type ProjectFolder = {
  /** The folder that holds the project folder. PTXprint takes this as `-p`. */
  projectsRoot: string;
  /** The project folder's name. PTXprint takes this as the project id. */
  folderName: string;
  /** Full path to the project folder */
  projectPath: string;
  /** The OS temp folder */
  tempDir: string;
};

let activationContext: ExecutionActivationContext | undefined;

export function initializeNodeHelpers(context: ExecutionActivationContext) {
  activationContext = context;
}

export function getCreateProcess() {
  const createProcess = activationContext?.elevatedPrivileges.createProcess;
  if (!createProcess)
    throw new Error('Forgot to add "createProcess" to "elevatedPrivileges" in manifest.json');
  return createProcess;
}

export function getExecutionToken() {
  if (!activationContext) throw new Error('PTXprint extension is not activated');
  return activationContext.executionToken;
}

export function isWindows() {
  return getCreateProcess().osData.platform === 'win32';
}

export function joinPath(...parts: string[]) {
  return parts.join(isWindows() ? '\\' : '/');
}

/** Run a helper script from `public/helpers/` and return the JSON object it prints. */
async function runHelper<T>(script: string, args: string[]): Promise<T> {
  // The platform runs the child in the extension folder, so the script path is relative to it.
  const child = getCreateProcess().spawn(
    getExecutionToken(),
    process.execPath,
    [`helpers/${script}`, ...args],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    },
  );
  child.stdin.end();
  const stdout: Buffer[] = [];
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      const output = Buffer.concat(stdout).toString();
      let result: T & { error?: string };
      try {
        result = JSON.parse(output);
      } catch {
        reject(new Error(`${script} exited with code ${code}: ${stderr || output}`));
        return;
      }
      if (result.error) reject(new Error(result.error));
      else resolve(result);
    });
  });
}

/** Find a project's folder on disk from its project id (the Paratext `<Guid>`). */
export async function findProjectFolder(projectId: string): Promise<ProjectFolder> {
  const result = await runHelper<Partial<ProjectFolder>>('find-project-folder.js', [projectId]);
  if (!result.projectsRoot || !result.folderName || !result.projectPath || !result.tempDir)
    throw new Error('Project folder lookup returned an incomplete result');
  return {
    projectsRoot: result.projectsRoot,
    folderName: result.folderName,
    projectPath: result.projectPath,
    tempDir: result.tempDir,
  };
}

/** Read a whole file as base64 */
export async function readFileBase64(filePath: string): Promise<string> {
  const { base64 } = await runHelper<{ base64: string }>('fs-helper.js', ['base64', filePath]);
  return base64;
}

/** List the names of a project's PTXprint configurations */
export async function listPtxprintConfigs(projectPath: string): Promise<string[]> {
  const { configs } = await runHelper<{ configs: string[] }>('fs-helper.js', [
    'configs',
    projectPath,
  ]);
  return configs;
}

/** A PTXprint configuration template: a ready-made layout a new configuration can start from */
export type PtxprintTemplate = { id: string; name: string; description: string };

/**
 * List PTXprint's configuration templates: the ones shipped next to the PTXprint program, and the
 * user's own.
 */
export async function listPtxprintTemplates(ptxprintPath: string): Promise<PtxprintTemplate[]> {
  const { templates } = await runHelper<{ templates: PtxprintTemplate[] }>('fs-helper.js', [
    'templates',
    ptxprintPath,
  ]);
  return templates;
}

/** Read the last non-empty lines of a text file */
export async function readFileTail(filePath: string, lineCount: number): Promise<string[]> {
  const { lines } = await runHelper<{ lines: string[] }>('fs-helper.js', [
    'tail',
    filePath,
    String(lineCount),
  ]);
  return lines;
}

/** The OS temp folder */
export async function getTempDir(): Promise<string> {
  const { path } = await runHelper<{ path: string }>('fs-helper.js', ['tmpdir']);
  return path;
}

/** Move a file, making the destination folder if needed */
export async function moveFile(from: string, to: string): Promise<void> {
  await runHelper('fs-helper.js', ['move', from, to]);
}

/** Make a folder and its parents if they do not exist */
export async function makeFolder(folder: string): Promise<void> {
  await runHelper('fs-helper.js', ['mkdir', folder]);
}

/** Copy a file, replacing the destination */
export async function copyFile(from: string, to: string): Promise<void> {
  await runHelper('fs-helper.js', ['copy', from, to]);
}

/**
 * Delete files or folders. The helper refuses anything outside the temp folder's
 * `ptxprint-paratext-10` folder.
 */
export async function removePaths(...paths: string[]): Promise<void> {
  if (paths.length) await runHelper('fs-helper.js', ['remove', ...paths]);
}

/** Run a program and return what it wrote to stdout and its exit code */
async function runProgram(
  command: string,
  args: string[],
): Promise<{ code: number | null; stdout: string }> {
  const child = getCreateProcess().spawn(getExecutionToken(), command, args, {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end();
  const stdout: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
  child.stderr.resume();
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      resolve({ code, stdout: Buffer.concat(stdout).toString('utf8').trim() }),
    );
  });
}

/**
 * Ask the user where to save a PDF, with the operating system's Save As dialog. Papi has no file
 * dialog yet (see TODO.md), so this runs one in a separate process.
 *
 * @returns The chosen path, or `undefined` if the user cancelled
 */
export async function showSavePdfDialog(defaultName: string): Promise<string | undefined> {
  const { platform } = getCreateProcess().osData;
  let result: { code: number | null; stdout: string };
  if (platform === 'win32') {
    // The platform runs the child in the extension folder, so the script path is relative to it
    result = await runProgram('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-STA',
      '-File',
      'helpers/save-dialog.ps1',
      defaultName,
    ]);
  } else if (platform === 'darwin') {
    // Not tested yet. Cancel makes osascript exit with an error and no output.
    result = await runProgram('osascript', [
      '-e',
      'on run argv',
      '-e',
      'POSIX path of (choose file name with prompt "Save PDF" default name (item 1 of argv))',
      '-e',
      'end run',
      defaultName,
    ]);
  } else {
    // Not tested yet. Needs zenity, which most desktop Linux systems have.
    result = await runProgram('zenity', [
      '--file-selection',
      '--save',
      '--confirm-overwrite',
      '--title=Save PDF',
      `--filename=${defaultName}`,
    ]);
  }
  return result.stdout || undefined;
}
