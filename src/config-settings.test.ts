import type { MiniSettings } from 'ptxprint';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MINI_SETTINGS,
  fontValues,
  needsProjectFont,
  toCfgValues,
  toConfigSettings,
} from './config-settings';

/** Ptxprint.cfg values as PTXprint writes them, from the WEB sample project */
const SAVED_VALUES: Record<string, string> = {
  'paper/pagesize': '210mm, 297mm (A4)',
  'paper/fontfactor': '12.5',
  'paper/columns': 'False',
  'paper/ifverticalrule': 'True',
  'document/fontregular': 'Sarabun|Medium|false|false|',
  'document/fontbold': 'Sarabun|Bold|false|false|',
};

const SETTINGS: MiniSettings = {
  pageSize: '148mm, 210mm (A5)',
  fontSize: 11,
  twoColumns: true,
  verticalRule: false,
  bodyFont: 'Charis SIL',
};

describe('toConfigSettings', () => {
  it('reads each Mini setting from its ptxprint.cfg key', () => {
    expect(toConfigSettings(true, SAVED_VALUES)).toEqual({
      exists: true,
      locked: false,
      settings: {
        pageSize: '210mm, 297mm (A4)',
        fontSize: 12.5,
        twoColumns: false,
        verticalRule: true,
        bodyFont: 'Sarabun',
      },
    });
  });

  it("uses PTXprint's defaults for a configuration with no values", () => {
    expect(toConfigSettings(false, {})).toEqual({
      exists: false,
      locked: false,
      settings: DEFAULT_MINI_SETTINGS,
    });
  });

  it('uses the default for a font size that is not a positive number', () => {
    expect(toConfigSettings(true, { 'paper/fontfactor': 'big' }).settings.fontSize).toBe(11);
    expect(toConfigSettings(true, { 'paper/fontfactor': '0' }).settings.fontSize).toBe(11);
  });

  it('reads a configuration with a password as locked', () => {
    expect(toConfigSettings(true, { 'config/pwd': 'abc=' }).locked).toBe(true);
    expect(toConfigSettings(true, { 'config/pwd': ' ' }).locked).toBe(false);
  });

  it('reads an empty body font as PTXprint choosing the font', () => {
    expect(toConfigSettings(true, { 'document/fontregular': '' }).settings.bodyFont).toBe('');
  });
});

describe('toCfgValues', () => {
  it("writes each Mini setting under PTXprint's key, in PTXprint's form", () => {
    expect(toCfgValues(SETTINGS, 'Charis SIL')).toEqual({
      'paper/pagesize': '148mm, 210mm (A5)',
      'paper/width': '148mm, 210mm (A5)',
      'paper/height': '148mm, 210mm (A5)',
      'paper/fontfactor': '11',
      'paper/columns': 'True',
      'paper/ifverticalrule': 'False',
    });
  });

  it('leaves the font keys alone when the body font has not changed', () => {
    // Rewriting them would turn PTXprint's `Sarabun|Medium` into plain `Sarabun`
    const values = toCfgValues({ ...SETTINGS, bodyFont: 'Sarabun' }, 'Sarabun');
    expect(Object.keys(values).filter((key) => key.startsWith('document/'))).toEqual([]);
  });

  it('writes all four font keys in the new family when the body font changes', () => {
    expect(toCfgValues(SETTINGS, 'Sarabun')).toMatchObject({
      'document/fontregular': 'Charis SIL||false|false|',
      'document/fontbold': 'Charis SIL|Bold|false|false|',
      'document/fontitalic': 'Charis SIL|Italic|false|false|',
      'document/fontbolditalic': 'Charis SIL|Bold Italic|false|false|',
    });
  });

  it('removes the font keys, rather than emptying them, when PTXprint is to choose the font', () => {
    // An empty value is a font with no name to PTXprint, which then stops without a PDF
    const values = toCfgValues({ ...SETTINGS, bodyFont: '' }, 'Sarabun');
    const fontKeys = [
      'document/fontregular',
      'document/fontbold',
      'document/fontitalic',
      'document/fontbolditalic',
    ];
    fontKeys.forEach((key) => {
      expect(values).toHaveProperty([key]);
      expect(values[key]).toBeUndefined();
    });
  });

  it('rounds the font size to two decimal places', () => {
    expect(toCfgValues({ ...SETTINGS, fontSize: 10.123 }, 'Charis SIL')['paper/fontfactor']).toBe(
      '10.12',
    );
  });

  it.each([0, -1, 100, Number.NaN])('refuses font size %s', (fontSize) => {
    expect(() => toCfgValues({ ...SETTINGS, fontSize }, 'Charis SIL')).toThrow('Not a font size');
  });

  it.each(['', '  ', 'A4\n[paper]'])('refuses page size %j', (pageSize) => {
    expect(() => toCfgValues({ ...SETTINGS, pageSize }, 'Charis SIL')).toThrow('Not a page size');
  });

  it.each(['Charis|SIL', 'Charis\nSIL'])('refuses font name %j', (bodyFont) => {
    expect(() => toCfgValues({ ...SETTINGS, bodyFont }, 'Sarabun')).toThrow('Not a font name');
  });
});

describe('fontValues', () => {
  it('gives regular, bold and italic of one family', () => {
    expect(fontValues('Charis SIL')).toEqual({
      'document/fontregular': 'Charis SIL||false|false|',
      'document/fontbold': 'Charis SIL|Bold|false|false|',
      'document/fontitalic': 'Charis SIL|Italic|false|false|',
      'document/fontbolditalic': 'Charis SIL|Bold Italic|false|false|',
    });
  });

  it.each(['', 'Charis|SIL'])('refuses font name %j', (family) => {
    expect(() => fontValues(family)).toThrow('Not a font name');
  });
});

describe('needsProjectFont', () => {
  it('gives the Default configuration the font before its first PDF, when it does not exist', () => {
    expect(needsProjectFont('Default', { exists: false, values: {} })).toBe(true);
  });

  it('leaves a configuration still to be made from a template to PTXprint', () => {
    expect(needsProjectFont('Booklet', { exists: false, values: {} })).toBe(false);
  });

  it.each<Record<string, string>>([
    {},
    { 'document/fontregular': '' },
    { 'document/fontregular': '  ' },
  ])('gives a configuration with no body font (%j) the font', (values) => {
    expect(needsProjectFont('Booklet', { exists: true, values })).toBe(true);
  });

  it('leaves a configuration with a body font alone', () => {
    expect(needsProjectFont('Default', { exists: true, values: SAVED_VALUES })).toBe(false);
  });

  it('leaves a locked configuration alone', () => {
    expect(needsProjectFont('Default', { exists: true, values: { 'config/pwd': 'abc=' } })).toBe(
      false,
    );
  });
});
