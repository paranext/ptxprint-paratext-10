import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileTailAndTime } from './node-helpers';
import { readTexError } from './ptxprint';

vi.mock('./node-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./node-helpers')>()),
  joinPath: (...parts: string[]) => parts.join('/'),
  readFileTailAndTime: vi.fn(),
}));

const readTail = vi.mocked(readFileTailAndTime);

const PROJECT = {
  projectsRoot: '/projects',
  folderName: 'WEB',
  projectPath: '/projects/WEB',
  tempDir: '/tmp',
};
const STARTED_AT = 1_000_000;

/** The end of a XeTeX log that stopped at a footnote with no caller (WEB, GEN 24:30) */
const FAILED_LOG = [
  'Overfull \\hbox (1.2pt too wide) in paragraph at lines 640--645',
  '! note marker (f) after GEN24.30 has no caller. is it a nested or unclosed note?.',
  '\\n@xt ...caller. is it a nested or unclosed note?}',
  '                                                  \\let \\n@tec@ller \\pl@s \\el...',
  'l.649 ...̣ܐ ܠܘܬ ܓܒܪܐ. ܘܗܐ\\f \\fr 24.30 \\ft \\fk ܘܗܘ ',
  '                                                  \\ft \\ft 5b1\\f* ܩܐܡ ܠܘܬ ܓܡ̈...',
  'If you just continue, I will try to carry on.',
  "Here is how much of TeX's memory you used:",
];

describe('readTexError', () => {
  beforeEach(() => {
    readTail.mockReset();
  });

  it("reads XeTeX's log for the run's book in the configuration's working folder", async () => {
    readTail.mockResolvedValue({ lines: [], modified: STARTED_AT });
    await readTexError(PROJECT, 'Default', ['GEN'], STARTED_AT);
    expect(readTail).toHaveBeenCalledWith(
      '/projects/WEB/local/ptxprint/Default/WEB_Default_GEN_ptxp.log',
      expect.any(Number),
    );
  });

  it('names several books first-last, as PTXprint does', async () => {
    readTail.mockResolvedValue({ lines: [], modified: STARTED_AT });
    await readTexError(PROJECT, 'Default', ['MAT', 'MRK', 'JHN'], STARTED_AT);
    expect(readTail.mock.calls[0][0]).toMatch(/WEB_Default_MAT-JHN_ptxp\.log$/);
  });

  it('returns the first error line and the input XeTeX shows after it', async () => {
    readTail.mockResolvedValue({ lines: FAILED_LOG, modified: STARTED_AT + 5000 });
    const result = await readTexError(PROJECT, 'Default', ['GEN'], STARTED_AT);
    expect(result?.error).toBe(
      'note marker (f) after GEN24.30 has no caller. is it a nested or unclosed note?.',
    );
    expect(result?.context).toEqual(FAILED_LOG.slice(1, 7));
    expect(result?.texLog).toMatch(/WEB_Default_GEN_ptxp\.log$/);
  });

  it('ignores a log written before the run started: XeTeX did not run this time', async () => {
    readTail.mockResolvedValue({ lines: FAILED_LOG, modified: STARTED_AT - 1 });
    expect(await readTexError(PROJECT, 'Default', ['GEN'], STARTED_AT)).toBeUndefined();
  });

  it('returns nothing for a log with no error', async () => {
    readTail.mockResolvedValue({ lines: [FAILED_LOG[0], FAILED_LOG[7]], modified: STARTED_AT });
    expect(await readTexError(PROJECT, 'Default', ['GEN'], STARTED_AT)).toBeUndefined();
  });

  it('returns nothing when there is no log', async () => {
    readTail.mockRejectedValue(new Error('ENOENT'));
    expect(await readTexError(PROJECT, 'Default', ['GEN'], STARTED_AT)).toBeUndefined();
  });
});
