import { describe, expect, it } from 'vitest';
import { exampleRanges, parseRange } from './range';

const COLON = { chapterVerse: ':', range: '-' };
const DOT = { chapterVerse: '.', range: '-' };
/** Ruth has 4 chapters */
const RUTH = 4;

describe('parseRange', () => {
  it.each([
    ['2-3', COLON, '2-3'],
    ['3', COLON, '3'],
    ['1:3-5', COLON, '1:3-5'],
    ['1.3-5', DOT, '1:3-5'],
    ['2.1-3.12', DOT, '2:1-3:12'],
    ['2.1-12', DOT, '2:1-12'],
    [' 2 - 3 ', COLON, '2-3'],
  ])('reads %j with %j as PTXprint range %j', (text, separators, ptxprint) => {
    expect(parseRange(text, separators, RUTH)).toEqual({ kind: 'ok', ptxprint });
  });

  it.each(['', '   '])('treats %j as no range', (text) => {
    expect(parseRange(text, COLON, RUTH)).toEqual({ kind: 'empty' });
  });

  it.each([
    ['3-2', 'chapters out of order'],
    ['1:5-1:3', 'verses out of order'],
    ['5', 'a chapter past the end of the book'],
    ['2-5', 'a range ending past the end of the book'],
    ['x', 'text that is not a number'],
    ['1-2-3', 'more than one range separator'],
    ['0', 'chapter zero'],
    ['1:0', 'verse zero'],
    ['2-3:x', 'a verse that is not a number'],
  ])('rejects %j: %s', (text) => {
    expect(parseRange(text, COLON, RUTH)).toEqual({ kind: 'invalid' });
  });

  it("does not read the other separator as the project's", () => {
    expect(parseRange('1:3-5', DOT, RUTH)).toEqual({ kind: 'invalid' });
  });

  it('accepts any chapter when the chapter count is unknown', () => {
    expect(parseRange('40', COLON, 0)).toEqual({ kind: 'ok', ptxprint: '40' });
  });

  it('falls back to ":" and "-" when the project has no separators', () => {
    expect(parseRange('1:3-5', { chapterVerse: '', range: '' }, RUTH)).toEqual({
      kind: 'ok',
      ptxprint: '1:3-5',
    });
  });
});

describe('exampleRanges', () => {
  it("writes the examples in the project's separators", () => {
    expect(exampleRanges(DOT)).toBe('2-3, 1.3-5');
    expect(exampleRanges({ chapterVerse: ':', range: '–' })).toBe('2–3, 1:3–5');
  });

  it('falls back to ":" and "-"', () => {
    expect(exampleRanges({ chapterVerse: '', range: '' })).toBe('2-3, 1:3-5');
  });
});
