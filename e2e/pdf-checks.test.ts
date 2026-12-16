import { describe, expect, it } from 'vitest';
import {
  columnCount,
  countWordsInOrder,
  hasPhrase,
  readPdfFacts,
  sfmScriptureWords,
  toWords,
} from './pdf-checks';

type Line = { x: number; y: number; size: number; text: string };

/**
 * A one-page PDF with lines of Helvetica text, at the given positions in points from the bottom
 * left. Small enough to write by hand, so the checks are tested on a PDF whose content is known.
 */
function makePdf(width: number, height: number, lines: Line[]): Uint8Array {
  const escape = (text: string) => text.replace(/[\\()]/g, (char) => `\\${char}`);
  const stream = lines
    .map(({ x, y, size, text }) => `BT /F1 ${size} Tf ${x} ${y} Td (${escape(text)}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** A5 in points */
const A5 = { width: 419.53, height: 595.28 };

/** Ten lines in one column, or ten in each of two */
function columnLines(columns: number): Line[] {
  const lefts = [40, A5.width / 2 + 5].slice(0, columns);
  return Array.from({ length: 10 }, (_, row) =>
    lefts.map((x, column) => ({
      x,
      y: 550 - row * 14,
      size: 10,
      text: `line ${row} of column ${column}`,
    })),
  ).flat();
}

describe('readPdfFacts', () => {
  it('reads the page size in millimetres and the text as words', async () => {
    const facts = await readPdfFacts(
      makePdf(A5.width, A5.height, [
        { x: 40, y: 550, size: 10, text: 'In the days when the judges judged,' },
        { x: 40, y: 536, size: 10, text: 'there was a fam-' },
        { x: 40, y: 522, size: 10, text: 'ine in the land.' },
      ]),
    );

    expect(facts.pages).toHaveLength(1);
    expect(facts.pages[0].widthMm).toBeCloseTo(148, 0);
    expect(facts.pages[0].heightMm).toBeCloseTo(210, 0);
    expect(facts.fonts).toContain('Helvetica');
    expect(facts.replacementCharacters).toBe(0);
    expect(hasPhrase(facts.words, 'when the judges judged')).toBe(true);
  });

  it('finds the left edge of each column', async () => {
    const one = await readPdfFacts(makePdf(A5.width, A5.height, columnLines(1)));
    const two = await readPdfFacts(makePdf(A5.width, A5.height, columnLines(2)));

    expect(columnCount(one.pages[0])).toBe(1);
    expect(columnCount(two.pages[0])).toBe(2);
    expect(two.pages[0].lineStarts).toEqual([10, 50]);
  });

  it('does not count small text as lines', async () => {
    const verseNumbers = Array.from({ length: 10 }, (_, row) => ({
      x: A5.width / 2,
      y: 550 - row * 14,
      size: 5,
      text: String(row + 1),
    }));
    const facts = await readPdfFacts(makePdf(A5.width, A5.height, verseNumbers));

    expect(facts.pages[0].lineStarts).toEqual([]);
  });
});

describe('sfmScriptureWords', () => {
  it('keeps verse text and drops markers, notes, headings and verse numbers', () => {
    const sfm = [
      '\\id RUT Test',
      '\\h Ruth',
      '\\mt1 The Book of Ruth',
      '\\c 1',
      '\\s1 A heading',
      '\\p',
      '\\v 1 In the days\\f + \\fr 1:1 \\ft A note.\\f* when the \\add judges\\add* judged,',
      'there was a famine.',
      '\\q1',
      '\\v 2 \\w Naomi|lemma\\w* went.',
    ].join('\n');

    expect(sfmScriptureWords(sfm)).toEqual(
      toWords('In the days when the judges judged, there was a famine. Naomi went.'),
    );
  });
});

describe('countWordsInOrder', () => {
  it('counts words found in order, skipping words in between', () => {
    expect(countWordsInOrder(['a', 'b', 'c'], ['x', 'a', '1', 'b', 'c'])).toBe(3);
  });

  it('stops counting where the text goes missing', () => {
    expect(countWordsInOrder(['a', 'b', 'c', 'd'], ['a', 'b'])).toBe(2);
  });

  it('counts nothing for another text', () => {
    expect(countWordsInOrder(['a', 'b'], ['c', 'd'])).toBe(0);
  });
});
