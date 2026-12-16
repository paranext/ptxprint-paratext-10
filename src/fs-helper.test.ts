import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * Tests of public/helpers/fs-helper.js's ptxprint.cfg modes. The extension runs the helper as a
 * Node script and reads the JSON it prints, so these do the same, on a project in a temp folder.
 */

const HELPER = path.resolve(__dirname, '../public/helpers/fs-helper.js');

/** A ptxprint.cfg as PTXprint writes it, cut down: CRLF line ends, a continuation line */
const CFG = [
  '[config]',
  'name = Default',
  'version = 2.24',
  'gitversion = 3.1.13',
  '',
  '[document]',
  'fontregular = Sarabun|Medium|false|false|',
  'fontbold = Sarabun|Bold|false|false|',
  'fontitalic = ',
  'fontbolditalic = ',
  'script = Thai',
  '',
  '[paper]',
  'pagesize = 148mm, 210mm (A5)',
  'fontfactor = 14',
  'columns = False',
  'notes = first line',
  '\tsecond line',
  '',
].join('\r\n');

let project: string;

function runHelper(...args: string[]) {
  return JSON.parse(execFileSync(process.execPath, [HELPER, ...args], { encoding: 'utf8' }));
}

function cfgPath(config = 'Default', folder = ['shared', 'ptxprint']) {
  return path.join(project, ...folder, config, 'ptxprint.cfg');
}

function writeCfg(text: string, config = 'Default', folder = ['shared', 'ptxprint']) {
  fs.mkdirSync(path.dirname(cfgPath(config, folder)), { recursive: true });
  fs.writeFileSync(cfgPath(config, folder), text, 'utf8');
}

function readCfg(config = 'Default') {
  return fs.readFileSync(cfgPath(config), 'utf8');
}

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'ptxprint-fs-helper-test-'));
});

afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

describe('readcfg', () => {
  it('reads every key as section/key', () => {
    writeCfg(CFG);
    const { exists, values } = runHelper('readcfg', project, 'Default');
    expect(exists).toBe(true);
    expect(values).toMatchObject({
      'config/name': 'Default',
      'document/fontregular': 'Sarabun|Medium|false|false|',
      'document/fontitalic': '',
      'paper/pagesize': '148mm, 210mm (A5)',
      'paper/fontfactor': '14',
    });
  });

  it('reads a file that starts with a byte order mark', () => {
    writeCfg(`\uFEFF${CFG}`);
    expect(runHelper('readcfg', project, 'Default').values['config/name']).toBe('Default');
  });

  it('reports a configuration with no ptxprint.cfg as not existing', () => {
    expect(runHelper('readcfg', project, 'Default')).toEqual({ exists: false, values: {} });
  });

  it('finds a configuration in the folders PTXprint looks in, in its order', () => {
    writeCfg('[config]\nname = local\n', 'Draft', ['local', 'ptxprint']);
    expect(runHelper('readcfg', project, 'Draft').values['config/name']).toBe('local');
    writeCfg('[config]\nname = shared\n', 'Draft', ['shared', 'ptxprint']);
    expect(runHelper('readcfg', project, 'Draft').values['config/name']).toBe('shared');
  });

  it.each(['..', '../Default', 'a/b', 'a:b'])('refuses configuration name %j', (name) => {
    expect(runHelper('readcfg', project, name).error).toContain('Not a valid configuration name');
  });
});

describe('writecfg', () => {
  it('changes only the lines of the keys it sets, and keeps line ends', () => {
    writeCfg(CFG);
    runHelper('writecfg', project, 'Default', JSON.stringify({ 'paper/fontfactor': '11' }));
    expect(readCfg()).toBe(CFG.replace('fontfactor = 14', 'fontfactor = 11'));
  });

  it("adds a new key at the end of its section's values", () => {
    writeCfg(CFG);
    runHelper('writecfg', project, 'Default', JSON.stringify({ 'paper/ifverticalrule': 'True' }));
    expect(readCfg()).toMatch(/\tsecond line\r\nifverticalrule = True\r\n$/);
  });

  it('adds a section the file does not have', () => {
    writeCfg(CFG);
    runHelper('writecfg', project, 'Default', JSON.stringify({ 'texpert/foo': 'bar' }));
    expect(readCfg()).toMatch(/\[texpert\]\r\nfoo = bar\r\n$/);
  });

  it('replaces a value that runs onto continuation lines', () => {
    writeCfg(CFG);
    runHelper('writecfg', project, 'Default', JSON.stringify({ 'paper/notes': 'one line' }));
    expect(readCfg()).toMatch(/notes = one line\r\n$/);
    expect(readCfg()).not.toContain('second line');
  });

  it('removes the keys given as null, which PTXprint reads differently from empty ones', () => {
    writeCfg(CFG);
    runHelper(
      'writecfg',
      project,
      'Default',
      // The extension sends keys to remove as JSON null
      /* eslint-disable no-null/no-null */
      JSON.stringify({
        'document/fontregular': null,
        'document/fontbold': null,
        'document/fontitalic': null,
        'document/fontbolditalic': null,
      }),
      /* eslint-enable no-null/no-null */
    );
    const { values } = runHelper('readcfg', project, 'Default');
    expect(Object.keys(values).filter((key) => key.startsWith('document/font'))).toEqual([]);
    expect(values['document/script']).toBe('Thai');
  });

  it('refuses a value that would start a new line', () => {
    writeCfg(CFG);
    const result = runHelper(
      'writecfg',
      project,
      'Default',
      JSON.stringify({ 'paper/fontfactor': '11\n[config]' }),
    );
    expect(result.error).toContain('Will not write');
    expect(readCfg()).toBe(CFG);
  });

  it('refuses a key that is not section/key', () => {
    writeCfg(CFG);
    expect(
      runHelper('writecfg', project, 'Default', JSON.stringify({ fontfactor: '11' })).error,
    ).toContain('Will not write');
  });

  it('refuses a configuration with no ptxprint.cfg yet', () => {
    expect(
      runHelper('writecfg', project, 'Default', JSON.stringify({ 'paper/fontfactor': '11' })).error,
    ).toContain('has no ptxprint.cfg yet');
  });
});

describe('newcfg', () => {
  it('makes an empty ptxprint.cfg in shared/ptxprint, which writecfg can then fill', () => {
    expect(runHelper('newcfg', project, 'Default')).toEqual({});
    expect(readCfg()).toBe('');
    runHelper(
      'writecfg',
      project,
      'Default',
      JSON.stringify({ 'document/fontregular': 'Charis SIL||false|false|' }),
    );
    expect(runHelper('readcfg', project, 'Default').values).toEqual({
      'document/fontregular': 'Charis SIL||false|false|',
    });
  });

  it('leaves a configuration that has a ptxprint.cfg as it is', () => {
    writeCfg(CFG, 'Default', ['local', 'ptxprint']);
    runHelper('newcfg', project, 'Default');
    expect(fs.existsSync(cfgPath())).toBe(false);
  });
});

describe('projectfont', () => {
  it("reads the project's default font from Settings.xml", () => {
    fs.writeFileSync(
      path.join(project, 'Settings.xml'),
      '<ScriptureText>\n  <DefaultFont>Noto Sans &amp; Serif</DefaultFont>\n</ScriptureText>',
    );
    expect(runHelper('projectfont', project)).toEqual({ font: 'Noto Sans & Serif' });
  });

  it('gives an empty font for a project with no default font', () => {
    fs.writeFileSync(path.join(project, 'Settings.xml'), '<ScriptureText />');
    expect(runHelper('projectfont', project)).toEqual({ font: '' });
  });
});

describe('resetcfg', () => {
  it('empties the configuration down to its name and version', () => {
    writeCfg(CFG);
    runHelper('resetcfg', project, 'Default');
    expect(readCfg()).toBe('[config]\nname = Default\nversion = 2.24\ngitversion = 3.1.13\n');
  });
});

describe('deletecfg', () => {
  it('deletes the configuration folder', () => {
    writeCfg(CFG, 'Draft');
    expect(runHelper('deletecfg', project, 'Draft')).toEqual({});
    expect(fs.existsSync(path.dirname(cfgPath('Draft')))).toBe(false);
  });

  it('refuses to delete Default', () => {
    writeCfg(CFG);
    expect(runHelper('deletecfg', project, 'Default').error).toContain('reset, not deleted');
    expect(fs.existsSync(cfgPath())).toBe(true);
  });

  it('reports a configuration that does not exist', () => {
    expect(runHelper('deletecfg', project, 'Draft').error).toContain('no configuration Draft');
  });
});

describe('lock', () => {
  const digest = (password: string) => createHash('md5').update(password).digest('base64');

  it("locks with the password's MD5 digest in base64, as PTXprint stores it", () => {
    writeCfg(CFG, 'Draft');
    expect(runHelper('lock', project, 'Draft', 'secret')).toEqual({ locked: true });
    expect(runHelper('readcfg', project, 'Draft').values['config/pwd']).toBe(digest('secret'));
  });

  it('stays locked when given the wrong password', () => {
    writeCfg(CFG, 'Draft');
    runHelper('lock', project, 'Draft', 'secret');
    expect(runHelper('lock', project, 'Draft', 'guess')).toEqual({
      locked: true,
      wrongPassword: true,
    });
    expect(runHelper('readcfg', project, 'Draft').values['config/pwd']).toBe(digest('secret'));
  });

  it('unlocks when given the right password', () => {
    writeCfg(CFG, 'Draft');
    runHelper('lock', project, 'Draft', 'secret');
    expect(runHelper('lock', project, 'Draft', 'secret')).toEqual({ locked: false });
    expect(runHelper('readcfg', project, 'Draft').values['config/pwd']).toBe('');
  });

  it('needs a password to lock', () => {
    writeCfg(CFG, 'Draft');
    expect(runHelper('lock', project, 'Draft').error).toContain('Enter a password');
  });
});
