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
//        fs-helper.js readcfg <projectPath> <config>
//                                           -> { exists, values } with the configuration's
//                                              ptxprint.cfg as { "section/key": "value" }
//        fs-helper.js writecfg <projectPath> <config> <json>
//                                           -> {} after setting { "section/key": "value" } in an
//                                              existing ptxprint.cfg, keeping everything else. A
//                                              null value removes the key.
//        fs-helper.js newcfg <projectPath> <config>
//                                           -> {} after making an empty ptxprint.cfg for a
//                                              configuration that has none
//        fs-helper.js projectfont <projectPath>
//                                           -> { font } with the project's default font in
//                                              Paratext (Settings.xml), or an empty string
//        fs-helper.js resetcfg <projectPath> <config>
//                                           -> {} after emptying a ptxprint.cfg down to its
//                                              [config] name and version, as PTXprint's Reset does
//        fs-helper.js deletecfg <projectPath> <config>
//                                           -> {} after deleting a configuration's folder
//        fs-helper.js lock <projectPath> <config> <password>
//                                           -> { locked } after locking an unlocked configuration,
//                                              or unlocking a locked one if the password matches
// Prints one JSON object to stdout, or { error } if something cannot be read.

const crypto = require('crypto');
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

// A configuration name names a folder, so it must be a plain name
function checkConfigName(name) {
  if (!name || /[\\/:*?"<>|]/.test(name) || name === '.' || name === '..')
    throw new Error(`Not a valid configuration name: ${name}`);
}

// The folder of a configuration: the first of CONFIG_FOLDERS that has it, as PTXprint looks
function findConfigFolder(projectPath, name) {
  checkConfigName(name);
  const found = CONFIG_FOLDERS.map((parts) => path.join(projectPath, ...parts, name)).find(
    (folder) => fs.existsSync(path.join(folder, 'ptxprint.cfg')),
  );
  return found;
}

function configFile(projectPath, name) {
  const folder = findConfigFolder(projectPath, name);
  if (!folder) throw new Error(`The configuration ${name} has no ptxprint.cfg yet`);
  return path.join(folder, 'ptxprint.cfg');
}

// ptxprint.cfg is a Python configparser file: [section] headers, `key = value` lines, and
// continuation lines that start with white space.
const SECTION_LINE = /^\s*\[([^\]]+)\]\s*$/;
const VALUE_LINE = /^([^=\s#;][^=]*?)\s*=\s?(.*)$/;

function readCfgValues(file) {
  const values = {};
  let section = '';
  let lastKey;
  fs.readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .forEach((line) => {
      const sectionMatch = SECTION_LINE.exec(line);
      if (sectionMatch) {
        [, section] = sectionMatch;
        lastKey = undefined;
        return;
      }
      if (lastKey && /^\s+\S/.test(line)) {
        values[lastKey] += `\n${line.trim()}`;
        return;
      }
      const valueMatch = VALUE_LINE.exec(line);
      if (valueMatch && section) {
        lastKey = `${section}/${valueMatch[1].trim().toLowerCase()}`;
        [, , values[lastKey]] = valueMatch;
      } else lastKey = undefined;
    });
  return values;
}

// Set values in a ptxprint.cfg, keeping its other lines and their order
function writeCfgValues(file, updates) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  // A value that is not a string (JSON null) removes the key: PTXprint treats a missing key
  // differently from an empty one
  const removals = new Set(
    Object.entries(updates)
      .filter(([, value]) => typeof value !== 'string')
      .map(([key]) => key),
  );
  const pending = new Map(Object.entries(updates).filter(([, value]) => typeof value === 'string'));
  let section = '';
  const out = [];
  // Lines of the section being read, so new keys can go at its end
  let sectionStart = -1;
  const flushSection = () => {
    if (!section) return;
    const added = [...pending.entries()].filter(([key]) => key.startsWith(`${section}/`));
    if (!added.length) return;
    // Before the blank lines that end the section
    let at = out.length;
    while (at > sectionStart + 1 && !out[at - 1].trim()) at -= 1;
    out.splice(
      at,
      0,
      ...added.map(([key, value]) => `${key.slice(section.length + 1)} = ${value}`),
    );
    added.forEach(([key]) => pending.delete(key));
  };
  let skipContinuation = false;
  lines.forEach((line) => {
    const sectionMatch = SECTION_LINE.exec(line);
    if (sectionMatch) {
      flushSection();
      [, section] = sectionMatch;
      out.push(line);
      sectionStart = out.length - 1;
      skipContinuation = false;
      return;
    }
    if (skipContinuation && /^\s+\S/.test(line)) return;
    skipContinuation = false;
    const valueMatch = VALUE_LINE.exec(line);
    const key = valueMatch && section ? `${section}/${valueMatch[1].trim().toLowerCase()}` : '';
    if (key && removals.has(key)) {
      skipContinuation = true;
      return;
    }
    if (key && pending.has(key)) {
      out.push(`${valueMatch[1].trim()} = ${pending.get(key)}`);
      pending.delete(key);
      skipContinuation = true;
      return;
    }
    out.push(line);
  });
  flushSection();
  // Sections the file does not have yet
  const bySection = new Map();
  pending.forEach((value, key) => {
    const [name, ...rest] = key.split('/');
    if (!bySection.has(name)) bySection.set(name, []);
    bySection.get(name).push(`${rest.join('/')} = ${value}`);
  });
  bySection.forEach((entries, name) => {
    if (out.length && out[out.length - 1].trim()) out.push('');
    out.push(`[${name}]`, ...entries, '');
  });
  fs.writeFileSync(file, out.join(eol), 'utf8');
}

// PTXprint keeps a locked configuration's password as base64 of its MD5 digest (gtkview.py,
// onLockUnlockSavedConfig)
function passwordDigest(password) {
  return crypto.createHash('md5').update(password, 'utf8').digest('base64');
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
      return {
        lines: lines.slice(-(Number(rest[0]) || 20)),
        modified: fs.statSync(target).mtimeMs,
      };
    }
    if (mode === 'configs') return { configs: listConfigs(target) };
    if (mode === 'readcfg') {
      const folder = findConfigFolder(target, rest[0]);
      if (!folder) return { exists: false, values: {} };
      return { exists: true, values: readCfgValues(path.join(folder, 'ptxprint.cfg')) };
    }
    if (mode === 'writecfg') {
      const updates = JSON.parse(rest[1]);
      Object.entries(updates).forEach(([key, value]) => {
        if (!/^[a-z0-9_]+\/[a-z0-9_]+$/i.test(key) || /[\r\n]/.test(String(value)))
          throw new Error(`Will not write ${key} = ${value}`);
      });
      writeCfgValues(configFile(target, rest[0]), updates);
      return {};
    }
    if (mode === 'newcfg') {
      if (findConfigFolder(target, rest[0])) return {};
      const folder = path.join(target, ...CONFIG_FOLDERS[0], rest[0]);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'ptxprint.cfg'), '', 'utf8');
      return {};
    }
    if (mode === 'projectfont') {
      const settingsFile = path.join(target, 'Settings.xml');
      const settings = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : '';
      const match = /<DefaultFont>([^<]*)<\/DefaultFont>/.exec(settings);
      const font = (match ? match[1] : '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&')
        .trim();
      return { font };
    }
    if (mode === 'resetcfg') {
      const file = configFile(target, rest[0]);
      const values = readCfgValues(file);
      const keep = ['config/name', 'config/version', 'config/gitversion'];
      const lines = ['[config]'];
      keep.forEach((key) => {
        if (values[key] !== undefined) lines.push(`${key.split('/')[1]} = ${values[key]}`);
      });
      fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
      return {};
    }
    if (mode === 'deletecfg') {
      if (rest[0] === 'Default')
        return { error: 'The Default configuration is reset, not deleted' };
      const folder = findConfigFolder(target, rest[0]);
      if (!folder) return { error: `There is no configuration ${rest[0]}` };
      fs.rmSync(folder, { recursive: true, force: true });
      return {};
    }
    if (mode === 'lock') {
      const file = configFile(target, rest[0]);
      const stored = readCfgValues(file)['config/pwd'] || '';
      const given = rest[1] || '';
      if (!stored) {
        if (!given) return { error: 'Enter a password to lock this configuration' };
        writeCfgValues(file, { 'config/pwd': passwordDigest(given) });
        return { locked: true };
      }
      if (passwordDigest(given) !== stored) return { locked: true, wrongPassword: true };
      writeCfgValues(file, { 'config/pwd': '' });
      return { locked: false };
    }
    return { error: `Unknown mode ${mode}` };
  } catch (error) {
    return { error: `${mode} ${target} failed: ${error.message}` };
  }
}

process.stdout.write(`${JSON.stringify(run(...process.argv.slice(2)))}\n`);
