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

/**
 * The ptxprint.cfg values for Mini-level settings. Bold, italic and bold italic follow the body
 * text font, as decided for Paratext 10, so they are written with it, and only when it changes:
 * otherwise a style PTXprint chose (such as `Medium`) would be lost. An empty body font removes the
 * font keys, so PTXprint chooses: it uses the project's default font from Paratext. An empty value
 * would not do: PTXprint reads it as a font with no name, and stops without a PDF.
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
    if (/[|\r\n]/.test(family)) throw new Error(`Not a font name: ${family}`);
    values['document/fontregular'] = family ? fontRef(family, '') : undefined;
    values['document/fontbold'] = family ? fontRef(family, 'Bold') : undefined;
    values['document/fontitalic'] = family ? fontRef(family, 'Italic') : undefined;
    values['document/fontbolditalic'] = family ? fontRef(family, 'Bold Italic') : undefined;
  }
  return values;
}
