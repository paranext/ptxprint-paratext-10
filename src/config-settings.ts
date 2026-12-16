import type { ConfigSettings, MiniSettings } from 'ptxprint';

/**
 * PTXprint's Mini-level settings and where ptxprint.cfg keeps them. The keys and how values are
 * written come from ptx2pdf's `python/lib/ptxprint/modelmap.py`: the cfg holds each control's own
 * value (the base font size in points, `True`/`False` for check boxes).
 */

/** PTXprint's defaults (its .glade file), shown for a configuration that has no value yet */
export const DEFAULT_MINI_SETTINGS: MiniSettings = {
  pageSize: '148mm, 210mm (A5)',
  fontSize: 11,
  twoColumns: true,
  verticalRule: true,
  bodyFont: '',
};

function parseBool(value: string | undefined, fallback: boolean) {
  if (value === undefined || value === '') return fallback;
  return /^(true|1|yes|on)$/i.test(value.trim());
}

function parseNumber(value: string | undefined, fallback: number) {
  const number = Number.parseFloat(value ?? '');
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/** The family name of a PTXprint font reference: `Family|Style|graphite|ctxtspace|features` */
function fontFamily(reference: string | undefined) {
  return (reference ?? '').split('|')[0].trim();
}

export function toConfigSettings(exists: boolean, values: Record<string, string>): ConfigSettings {
  return {
    exists,
    locked: !!values['config/pwd']?.trim(),
    settings: {
      pageSize: values['paper/pagesize']?.trim() || DEFAULT_MINI_SETTINGS.pageSize,
      fontSize: parseNumber(values['paper/fontfactor'], DEFAULT_MINI_SETTINGS.fontSize),
      twoColumns: parseBool(values['paper/columns'], DEFAULT_MINI_SETTINGS.twoColumns),
      verticalRule: parseBool(values['paper/ifverticalrule'], DEFAULT_MINI_SETTINGS.verticalRule),
      bodyFont: fontFamily(values['document/fontregular']),
    },
  };
}

function cfgBool(value: boolean) {
  return value ? 'True' : 'False';
}

/** A font reference in PTXprint's form, with the default (not Graphite) rendering */
function fontRef(family: string, style: string) {
  return `${family}|${style}|false|false|`;
}

/** The four font keys for a body text font family: regular, and bold and italic of the same family */
export function fontValues(family: string): Record<string, string> {
  if (!family.trim() || /[|\r\n]/.test(family)) throw new Error(`Not a font name: ${family}`);
  return {
    'document/fontregular': fontRef(family, ''),
    'document/fontbold': fontRef(family, 'Bold'),
    'document/fontitalic': fontRef(family, 'Italic'),
    'document/fontbolditalic': fontRef(family, 'Bold Italic'),
  };
}

/**
 * Whether a configuration must be given the project's default font before PTXprint prints with it.
 * PTXprint's window falls back to that font when a configuration has none, but run headless it does
 * not, and stops without a PDF (docs/ptxprint-issues.md). That is so for a project's first PDF,
 * when the Default configuration does not exist yet, and after Reset or Let PTXprint choose. A
 * configuration to be made from a template is left alone: PTXprint chooses its fonts. So is a
 * locked one.
 *
 * @param config The configuration's name
 * @param cfg The configuration's ptxprint.cfg, as readcfg gives it
 */
export function needsProjectFont(
  config: string,
  cfg: { exists: boolean; values: Record<string, string> },
): boolean {
  if (!cfg.exists) return config === 'Default';
  return !cfg.values['document/fontregular']?.trim() && !cfg.values['config/pwd']?.trim();
}

/**
 * The ptxprint.cfg values for Mini-level settings. Bold, italic and bold italic follow the body
 * text font, as decided for Paratext 10, so they are written with it, and only when it changes:
 * otherwise a style PTXprint chose (such as `Medium`) would be lost. An empty body font removes the
 * font keys, and the next print gives the configuration the project's default font from Paratext
 * ({@link needsProjectFont}), as PTXprint's window would. An empty value would not do: PTXprint
 * reads it as a font with no name, and stops without a PDF.
 *
 * @param settings The settings to write
 * @param savedBodyFont The body font family in the file now
 */
export function toCfgValues(
  settings: MiniSettings,
  savedBodyFont: string,
): Record<string, string | undefined> {
  const fontSize = Math.round(settings.fontSize * 100) / 100;
  if (!(fontSize > 0 && fontSize < 100)) throw new Error(`Not a font size: ${settings.fontSize}`);
  const pageSize = settings.pageSize.trim();
  if (!pageSize || /[\r\n]/.test(pageSize)) throw new Error(`Not a page size: ${pageSize}`);
  const values: Record<string, string | undefined> = {
    // PTXprint stores the whole page size text in all three; it reads width and height from it
    'paper/pagesize': pageSize,
    'paper/width': pageSize,
    'paper/height': pageSize,
    'paper/fontfactor': String(fontSize),
    'paper/columns': cfgBool(settings.twoColumns),
    'paper/ifverticalrule': cfgBool(settings.verticalRule),
  };
  const family = settings.bodyFont.trim();
  if (family !== savedBodyFont.trim()) {
    if (family) Object.assign(values, fontValues(family));
    else
      Object.assign(values, {
        'document/fontregular': undefined,
        'document/fontbold': undefined,
        'document/fontitalic': undefined,
        'document/fontbolditalic': undefined,
      });
  }
  return values;
}
