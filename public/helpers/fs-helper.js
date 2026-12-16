// Runs as a Node child process (the app's own executable with ELECTRON_RUN_AS_NODE). Extension
// code is sandboxed and cannot use `fs`, so this helper does the file work for it.
//
// Usage: fs-helper.js base64 <path>         -> { base64 } with the whole file
//        fs-helper.js tail <path> <lines>   -> { lines } with the last <lines> non-empty lines
//        fs-helper.js configs <projectPath> -> { configs } with the project's PTXprint
//                                              configuration names
//        fs-helper.js templates [<ptxprint>] -> { templates } with PTXprint's configuration
//                                              templates ({ id, name, description })
//        fs-helper.js tmpdir                -> { path } of the OS temp folder
//        fs-helper.js move <from> <to>      -> {} after moving a file, making <to>'s folder
//        fs-helper.js copy <from> <to>      -> {} after copying a file over <to>
//        fs-helper.js mkdir <path>          -> {} after making a folder and its parents
//        fs-helper.js remove <path>...      -> {} after deleting files or folders. Only paths
//                                              inside the temp folder's ptxprint-paratext-10 folder.
// Prints one JSON object to stdout, or { error } if something cannot be read.

const fs = require('fs');
const os = require('os');
const path = require('path');

// Where PTXprint looks for configurations, as in ptx2pdf's python/lib/ptxprint/project.py
// (findConfigs): one folder per configuration, holding a ptxprint.cfg.
const CONFIG_FOLDERS = [
  ['shared', 'ptxprint'],
  ['shared', 'PTXprint'],
  ['local', 'ptxprint'],
];

function listConfigs(projectPath) {
  const configs = new Set();
  CONFIG_FOLDERS.forEach((parts) => {
    const folder = path.join(projectPath, ...parts);
    let entries;
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    entries
      .filter(
        (entry) =>
          entry.isDirectory() && fs.existsSync(path.join(folder, entry.name, 'ptxprint.cfg')),
      )
      .forEach((entry) => configs.add(entry.name));
  });
  return [...configs];
}

// PTXprint's user data folder, as appdirs.user_data_dir("ptxprint", "SIL") gives it
function getUserDataDir() {
  if (process.platform === 'win32')
    return path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'SIL',
      'ptxprint',
    );
  if (process.platform === 'darwin')
    return path.join(os.homedir(), 'Library', 'Application Support', 'ptxprint');
  return path.join(
    process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
    'ptxprint',
  );
}

// The template folders, as in ptx2pdf's python/lib/ptxprint/configtemplates.py: the ones shipped
// with PTXprint (found next to the program), then the user's, which replace shipped ones with the
// same id.
function getTemplateDirs(ptxprintPath) {
  const dirs = [];
  if (ptxprintPath && path.isAbsolute(ptxprintPath)) {
    const programDir = path.dirname(ptxprintPath);
    dirs.push(
      path.join(programDir, 'ptxprint', 'resources', 'templates'),
      path.join(programDir, 'resources', 'templates'),
    );
  }
  dirs.push(path.join(getUserDataDir(), 'templates'));
  return dirs;
}

function listTemplates(ptxprintPath) {
  const templates = new Map();
  getTemplateDirs(ptxprintPath).forEach((dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries
      .filter(
        (entry) => entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, 'ptxprint.cfg')),
      )
      .forEach((entry) => {
        let meta = {};
        try {
          meta = JSON.parse(
            fs
              .readFileSync(path.join(dir, entry.name, 'template.json'), 'utf8')
              .replace(/^\uFEFF/, ''),
          );
        } catch {
          // A template with no readable template.json is still a template
        }
        templates.set(entry.name, {
          id: entry.name,
          name: (meta && meta.name) || entry.name,
          description: (meta && meta.description) || '',
        });
      });
  });
  return [...templates.values()];
}

// The only folder `remove` deletes from: this extension's own temp files
const TEMP_ROOT = path.join(os.tmpdir(), 'ptxprint-paratext-10');

function isInsideTempRoot(target) {
  const relative = path.relative(TEMP_ROOT, path.resolve(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function moveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (error) {
    // Rename cannot cross drives
    if (error.code !== 'EXDEV') throw error;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

function run(mode, target, ...rest) {
  if (mode === 'templates') return { templates: listTemplates(target) };
  if (mode === 'tmpdir') return { path: os.tmpdir() };
  if (!target) return { error: 'No path given' };
  try {
    if (mode === 'move') {
      moveFile(target, rest[0]);
      return {};
    }
    if (mode === 'copy') {
      fs.copyFileSync(target, rest[0]);
      return {};
    }
    if (mode === 'mkdir') {
      fs.mkdirSync(target, { recursive: true });
      return {};
    }
    if (mode === 'remove') {
      const targets = [target, ...rest];
      const outside = targets.find((item) => !isInsideTempRoot(item));
      if (outside) return { error: `Will not delete ${outside}: it is not in ${TEMP_ROOT}` };
      targets.forEach((item) => fs.rmSync(item, { recursive: true, force: true }));
      return {};
    }
    if (mode === 'base64') return { base64: fs.readFileSync(target).toString('base64') };
    if (mode === 'tail') {
      const lines = fs
        .readFileSync(target, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line.trim());
      return { lines: lines.slice(-(Number(rest[0]) || 20)) };
    }
    if (mode === 'configs') return { configs: listConfigs(target) };
    return { error: `Unknown mode ${mode}` };
  } catch (error) {
    return { error: `${mode} ${target} failed: ${error.message}` };
  }
}

process.stdout.write(`${JSON.stringify(run(...process.argv.slice(2)))}\n`);
