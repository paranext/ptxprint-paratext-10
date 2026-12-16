/**
 * Facts about a PDF that say whether it is a useful print of a book, without comparing it to a
 * saved copy: an exact comparison breaks on every PTXprint, XeTeX or font update, and PDFs carry
 * dates and IDs that change each run.
 */
import type * as PdfJs from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';

/** Where pdf.js's Node build is. Held in a variable so the import stays a runtime one. */
const PDFJS_NODE_BUILD = 'pdfjs-dist/legacy/build/pdf.mjs';

const MM_PER_POINT = 25.4 / 72;

/** Text smaller than this (in points) is not body text: verse numbers, note callers and the like */
const BODY_TEXT_MIN_SIZE = 6;

/** How many lines must start at one place on a page to count as a column's left edge */
const MIN_LINES_PER_COLUMN = 8;

export type PageFacts = {
  /** Width and height in millimetres, to 0.1 mm */
  widthMm: number;
  heightMm: number;
  /**
   * Where lines of body text start, as a percentage of the page width rounded to 5%, for each place
   * at least {@link MIN_LINES_PER_COLUMN} lines start
   */
  lineStarts: number[];
};

export type PdfFacts = {
  pages: PageFacts[];
  /** Font names, without the subset prefix (`ABCDEF+`) */
  fonts: string[];
  /** How many times U+FFFD appears: text the PDF has no character for */
  replacementCharacters: number;
  /** The PDF's text as words, lower case, in reading order */
  words: string[];
};

/** Lower case words: letters, digits and apostrophes */
export function toWords(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/’/g, "'")
      .match(/[\p{L}\p{N}']+/gu) ?? []
  );
}

function roundTo(value: number, step: number) {
  return Math.round(value / step) * step;
}

/** Read the facts the checks need from a PDF */
export async function readPdfFacts(data: Uint8Array): Promise<PdfFacts> {
  const pdfjs: typeof PdfJs = await import(PDFJS_NODE_BUILD);
  const loadingTask = pdfjs.getDocument({ data, verbosity: 0, fontExtraProperties: true });
  const document = await loadingTask.promise;
  const pages: PageFacts[] = [];
  const fonts = new Set<string>();
  let replacementCharacters = 0;
  const words: string[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      // Pages are read one after another to keep memory low
      // eslint-disable-next-line no-await-in-loop
      const page = await document.getPage(pageNumber);
      const [x0, y0, x1, y1] = page.view;
      const width = x1 - x0;
      // eslint-disable-next-line no-await-in-loop
      const content = await page.getTextContent();
      // Loads the page's fonts into commonObjs, where their names are
      // eslint-disable-next-line no-await-in-loop
      await page.getOperatorList();

      const items = content.items.filter((item): item is TextItem => 'str' in item);
      const startCounts = new Map<number, number>();
      replacementCharacters += items.filter((item) => item.str.includes('\uFFFD')).length;
      items.forEach((item) => {
        try {
          const font: { name?: string } | undefined = page.commonObjs.get(item.fontName);
          if (font?.name) fonts.add(font.name.replace(/^[A-Z]{6}\+/, ''));
        } catch {
          // A font pdf.js has not loaded has no name to give
        }
        if (!item.str.trim() || Math.abs(item.transform[0]) <= BODY_TEXT_MIN_SIZE) return;
        const start = roundTo(((item.transform[4] - x0) / width) * 100, 5);
        startCounts.set(start, (startCounts.get(start) ?? 0) + 1);
      });
      pages.push({
        widthMm: roundTo(width * MM_PER_POINT, 0.1),
        heightMm: roundTo((y1 - y0) * MM_PER_POINT, 0.1),
        lineStarts: [...startCounts]
          .filter(([, count]) => count >= MIN_LINES_PER_COLUMN)
          .map(([start]) => start)
          .sort((a, b) => a - b),
      });
      // A word broken at a line end ("fam-" / "ine") is joined again
      const text = items
        .map((item) => item.str + (item.hasEOL ? '\n' : ' '))
        .join('')
        .replace(/-\s*\n\s*/g, '');
      words.push(...toWords(text));
      page.cleanup();
    }
  } finally {
    await loadingTask.destroy();
  }
  return { pages, fonts: [...fonts].sort(), replacementCharacters, words };
}

/**
 * The words of a book's Scripture text as an SFM file gives them, in order: verse and paragraph
 * text, without footnotes, cross references, headings, titles or markers.
 */
export function sfmScriptureWords(sfm: string): string[] {
  const body = sfm
    .split(/\r?\n/)
    .filter((line) => /^\\(v|p|pi\d?|q\d?|m|mi|li\d?|nb|pc)\b/.test(line) || /^[^\\]\S/.test(line))
    .join(' ')
    .replace(/\\f .*?\\f\*/g, ' ')
    .replace(/\\x .*?\\x\*/g, ' ')
    .replace(/\\v \S+/g, ' ')
    // Word attributes: `\w grace|lemma="grace"\w*`
    .replace(/\|[^\\]*(?=\\\+?\w+\*)/g, '')
    .replace(/\\\+?\w+\*?/g, ' ');
  return toWords(body);
}

/**
 * How many of `expected` appear in `actual` in the same order, matching each word at the first
 * place it can. Headers, footnotes and verse numbers in between do not break the order; a missing
 * or repeated passage does.
 */
export function countWordsInOrder(expected: string[], actual: string[]): number {
  let found = 0;
  actual.forEach((word) => {
    if (found < expected.length && word === expected[found]) found += 1;
  });
  return found;
}

/** Whether the words of `phrase` appear together, in order, in `words` */
export function hasPhrase(words: string[], phrase: string): boolean {
  return ` ${words.join(' ')} `.includes(` ${toWords(phrase).join(' ')} `);
}

/**
 * How many columns of text a page has: two when lines also start near the middle of the page, one
 * when they start only near the left edge
 */
export function columnCount(page: PageFacts): number {
  return page.lineStarts.some((start) => start >= 40 && start <= 60) ? 2 : 1;
}
