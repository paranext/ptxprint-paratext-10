/**
 * The Range box: chapters or verses of one book, typed with the project's own separators (Paratext
 * 9's rule). `2-3` is chapters 2 to 3; with the separator `:`, `1:3-5` is verses 3 to 5 of chapter
 * 1 and `2:1-3:12` runs from 2:1 to 3:12. PTXprint takes the same ranges with `:` and `-`.
 */

export type ParsedRange =
  | { kind: 'empty' }
  | { kind: 'ok'; ptxprint: string }
  | { kind: 'invalid' };

type Point = { chapter: number; verse?: number };

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePoint(text: string, chapterVerse: string): Point | undefined {
  const parts = text.split(chapterVerse).map((part) => part.trim());
  if (parts.length > 2 || parts.some((part) => !/^\d+$/.test(part))) return undefined;
  const [chapter, verse] = parts.map(Number);
  if (chapter < 1 || (verse !== undefined && verse < 1)) return undefined;
  return { chapter, verse };
}

function comesAfter(a: Point, b: Point) {
  if (a.chapter !== b.chapter) return a.chapter > b.chapter;
  return (a.verse ?? 0) > (b.verse ?? Number.MAX_SAFE_INTEGER);
}

/**
 * Read what was typed in the Range box
 *
 * @param text What was typed
 * @param separators The project's chapter-verse and verse-range separators
 * @param chapterCount Chapters in the book, to reject chapters past its end. 0 if unknown.
 */
export function parseRange(
  text: string,
  separators: { chapterVerse: string; range: string },
  chapterCount: number,
): ParsedRange {
  const trimmed = text.trim();
  if (!trimmed) return { kind: 'empty' };
  const chapterVerse = separators.chapterVerse || ':';
  const rangeSeparator = separators.range || '-';
  const ends = trimmed.split(new RegExp(`\\s*${escapeRegExp(rangeSeparator)}\\s*`));
  if (ends.length > 2) return { kind: 'invalid' };
  const start = parsePoint(ends[0], chapterVerse);
  if (!start) return { kind: 'invalid' };
  let end: Point | undefined;
  if (ends.length === 2) {
    end = parsePoint(ends[1], chapterVerse);
    if (!end) {
      // `1:3-5` means verses 3 to 5 of chapter 1
      if (start.verse === undefined || !/^\d+$/.test(ends[1])) return { kind: 'invalid' };
      end = { chapter: start.chapter, verse: Number(ends[1]) };
    } else if (
      start.verse !== undefined &&
      end.verse === undefined &&
      !ends[1].includes(chapterVerse)
    )
      // `1:3-5` again: a bare number after a verse is a verse in the same chapter
      end = { chapter: start.chapter, verse: end.chapter };
    if (comesAfter(start, end)) return { kind: 'invalid' };
  }
  const lastChapter = end?.chapter ?? start.chapter;
  if (chapterCount > 0 && lastChapter > chapterCount) return { kind: 'invalid' };

  const pointText = (point: Point) =>
    point.verse === undefined ? `${point.chapter}` : `${point.chapter}:${point.verse}`;
  if (!end) return { kind: 'ok', ptxprint: pointText(start) };
  const endText =
    end.chapter === start.chapter && start.verse !== undefined && end.verse !== undefined
      ? `${end.verse}`
      : pointText(end);
  return { kind: 'ok', ptxprint: `${pointText(start)}-${endText}` };
}

/** An example range for the help text, in the project's separators */
export function exampleRanges(separators: { chapterVerse: string; range: string }) {
  const cv = separators.chapterVerse || ':';
  const r = separators.range || '-';
  return `2${r}3, 1${cv}3${r}5`;
}
