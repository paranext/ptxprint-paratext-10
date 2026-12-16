/**
 * A translator makes a PDF of Ruth: open the sample WEB project in the Scripture editor, choose
 * Project › Export or print › PDF…, Create PDF. Then change the layout in the panel and make it
 * again, and close the panel.
 *
 * The PDF is judged by what a useful print of Ruth must be (see `pdf-checks.ts`), not by comparing
 * it to a saved copy. The panel's page images are attached to the report for a person to look at.
 */
import { expect, FrameLocator, Locator, Page, test, TestInfo } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { LaunchedApp, launchApp, sendCommand, WEB_PROJECT_ID } from './app';
import {
  columnCount,
  countWordsInOrder,
  hasPhrase,
  PdfFacts,
  readPdfFacts,
  sfmScriptureWords,
} from './pdf-checks';

const PDF_FILE_NAME = 'WEB_Default_RUT_ptxp.pdf';
const PDF_TIMEOUT_MS = 5 * 60_000;
/** Page sizes may differ from the configuration by rounding */
const SIZE_TOLERANCE_MM = 0.5;

/** Ruth 1:1 and 4:22 in the WEB */
const FIRST_VERSE = 'In the days when the judges judged, there was a famine in the land';
const LAST_VERSE = 'Obed became the father of Jesse, and Jesse became the father of David';

let launched: LaunchedApp;

test.beforeAll(async () => {
  launched = await launchApp();
});

test.afterAll(async () => {
  await launched?.close();
});

/** Opens the editable Scripture editor on WEB at Ruth 1:1. Returns its web view id. */
async function openEditorAtRuth(page: Page): Promise<string> {
  let editorId: string | undefined;
  // The sample project is installed while the app starts, so the first tries can find no project
  await expect(async () => {
    await page.evaluate(() =>
      Reflect.get(window, 'papi').scrollGroups.setScrRef(0, {
        book: 'RUT',
        chapterNum: 1,
        verseNum: 1,
      }),
    );
    editorId = await sendCommand<string | undefined>(
      page,
      'platformScriptureEditor.openScriptureEditor',
      WEB_PROJECT_ID,
    );
    expect(editorId).toBeTruthy();
    await expect(page.locator(`iframe[data-web-view-id="${editorId}"]`)).toBeAttached();
  }).toPass({ timeout: 3 * 60_000, intervals: [2000] });
  if (!editorId) throw new Error('The Scripture editor did not open');
  return editorId;
}

/**
 * A menu item of the editor's Project menu, wherever it is drawn: in the editor's frame or in the
 * window around it. Waits up to `timeout` for it to show.
 */
async function findMenuItem(
  page: Page,
  editor: FrameLocator,
  name: string,
  timeout: number,
): Promise<Locator> {
  const places = [editor, page].map((place) => place.getByText(name, { exact: true }).first());
  let item: Locator | undefined;
  await expect(async () => {
    const visible = await Promise.all(places.map((place) => place.isVisible()));
    item = places[visible.indexOf(true)];
    expect(item, `menu item ${name}`).toBeTruthy();
  }).toPass({ timeout });
  if (!item) throw new Error(`No menu item ${name}`);
  return item;
}

/** The open export panel's web view id, if one is open */
async function getExportPanelId(page: Page): Promise<string | undefined> {
  const webViews = await page.evaluate(() =>
    Reflect.get(window, 'papi').webViews.getAllOpenWebViewDefinitions(),
  );
  return webViews.find(
    (webView: { webViewType: string }) => webView.webViewType === 'ptxprint.export',
  )?.id;
}

/**
 * Chooses Project › Export or print › PDF… in the editor and returns the panel's web view id. Tried
 * again if the panel does not open: a click can land while the menu is still opening or closing.
 */
async function openExportPanel(page: Page, editor: FrameLocator): Promise<string> {
  let panelId: string | undefined;
  await expect(async () => {
    await page.keyboard.press('Escape');
    await editor.locator('button[aria-label="Project"]:not([role="combobox"])').first().click();
    // Hovered: clicking a submenu's item can toggle it shut again
    await (await findMenuItem(page, editor, 'Export or print', 5000)).hover();
    await (await findMenuItem(page, editor, 'PDF…', 5000)).click({ noWaitAfter: true });
    await expect.poll(() => getExportPanelId(page), { timeout: 10_000 }).toBeTruthy();
    panelId = await getExportPanelId(page);
  }).toPass({ timeout: 90_000 });
  if (!panelId) throw new Error('The export panel did not open');
  return panelId;
}

/** The newest PDF in the panel's temp folder, and its path */
function newestPdf(sessionFolder: string): string | undefined {
  if (!fs.existsSync(sessionFolder)) return undefined;
  return fs
    .readdirSync(sessionFolder)
    .filter((name) => name.endsWith('.pdf'))
    .map((name) => path.join(sessionFolder, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

/** In a narrow panel, shows one of its two panes; a wide one shows both */
async function showPane(panel: FrameLocator, name: 'PDF' | 'Settings') {
  const tab = panel.getByRole('tab', { name, exact: true });
  if (await tab.isVisible()) await tab.click();
}

/** Chooses Create PDF (or Update PDF) and waits for a new PDF. Returns its path. */
async function createPdf(panel: FrameLocator, sessionFolder: string): Promise<string> {
  const before = newestPdf(sessionFolder);
  await showPane(panel, 'Settings');
  await panel.locator('#ptxprint-create-pdf').click();
  let pdfPath: string | undefined;
  await expect(async () => {
    await expect(panel.getByText('PTXprint could not create the PDF')).toHaveCount(0);
    pdfPath = newestPdf(sessionFolder);
    expect(pdfPath).toBeTruthy();
    expect(pdfPath).not.toBe(before);
    await expect(panel.getByText(`Created ${PDF_FILE_NAME}`)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: PDF_TIMEOUT_MS, intervals: [2000] });
  if (!pdfPath) throw new Error('No PDF was made');
  return pdfPath;
}

/** The words of Ruth's Scripture text, from the project's own file */
function ruthWords(projectsRoot: string): string[] {
  const projectFolder = path.join(projectsRoot, 'WEB');
  const ruthFile = fs
    .readdirSync(projectFolder)
    .map((name) => path.join(projectFolder, name))
    .find((file) => /\.SFM$/i.test(file) && /^\\id RUT\b/m.test(fs.readFileSync(file, 'utf8')));
  if (!ruthFile) throw new Error(`Ruth is not in ${projectFolder}`);
  return sfmScriptureWords(fs.readFileSync(ruthFile, 'utf8'));
}

/** Attaches the panel's page images, and checks it shows every page of the PDF */
async function attachPageImages(
  panel: FrameLocator,
  facts: PdfFacts,
  testInfo: TestInfo,
  label: string,
) {
  await showPane(panel, 'PDF');
  const pages = panel.locator('canvas');
  await expect(pages).toHaveCount(facts.pages.length);
  for (let index = 0; index < facts.pages.length; index += 1) {
    // One after another: each is scrolled into view to be captured
    // eslint-disable-next-line no-await-in-loop
    const image = await pages.nth(index).screenshot();
    // eslint-disable-next-line no-await-in-loop
    await testInfo.attach(`${label} page ${index + 1}`, { body: image, contentType: 'image/png' });
  }
}

/** Checks a PDF is all of Ruth, readable, at the expected page size and number of columns */
function checkRuthPdf(
  facts: PdfFacts,
  expectedWords: string[],
  expected: { widthMm: number; heightMm: number; columns: number; pages: [number, number] },
) {
  const [fewestPages, mostPages] = expected.pages;
  expect(facts.pages.length, 'page count').toBeGreaterThanOrEqual(fewestPages);
  expect(facts.pages.length, 'page count').toBeLessThanOrEqual(mostPages);
  facts.pages.forEach((page, index) => {
    expect(Math.abs(page.widthMm - expected.widthMm), `page ${index + 1} width`).toBeLessThan(
      SIZE_TOLERANCE_MM,
    );
    expect(Math.abs(page.heightMm - expected.heightMm), `page ${index + 1} height`).toBeLessThan(
      SIZE_TOLERANCE_MM,
    );
  });

  const found = countWordsInOrder(expectedWords, facts.words);
  expect(
    found / expectedWords.length,
    `words of Ruth found in order: ${found} of ${expectedWords.length}; missing from "${expectedWords
      .slice(found, found + 8)
      .join(' ')}"`,
  ).toBeGreaterThanOrEqual(0.99);
  expect(hasPhrase(facts.words, FIRST_VERSE), 'Ruth 1:1').toBe(true);
  expect(hasPhrase(facts.words, LAST_VERSE), 'Ruth 4:22').toBe(true);

  expect(facts.replacementCharacters, 'characters the PDF has no glyph for').toBe(0);
  expect(
    facts.fonts.some((font) => /charis/i.test(font)),
    `fonts: ${facts.fonts.join(', ')}`,
  ).toBe(true);

  // Most pages, not all: a short last page can have too few lines to show its columns
  const pagesWithColumns = facts.pages.filter((page) => columnCount(page) === expected.columns);
  expect(
    pagesWithColumns.length,
    `pages with ${expected.columns} column(s); line starts per page: ${JSON.stringify(
      facts.pages.map((page) => page.lineStarts),
    )}`,
  ).toBeGreaterThan(facts.pages.length / 2);
}

// Playwright needs the fixtures argument destructured, and this test uses none of them
// eslint-disable-next-line no-empty-pattern
test('makes a PDF of Ruth from the Scripture editor', async ({}, testInfo) => {
  const { app, page, projectsRoot, tempDir } = launched;
  await app.context().tracing.start({ screenshots: true, snapshots: true });
  try {
    let editor: FrameLocator;
    await test.step('open WEB in the Scripture editor at Ruth 1:1', async () => {
      const editorId = await openEditorAtRuth(page);
      editor = page.frameLocator(`iframe[data-web-view-id="${editorId}"]`);
    });

    let panel: FrameLocator;
    let sessionFolder = '';
    await test.step('choose Project › Export or print › PDF…', async () => {
      const panelId = await openExportPanel(page, editor);
      panel = page.frameLocator(`iframe[data-web-view-id="${panelId}"]`);
      sessionFolder = path.join(tempDir, 'ptxprint-paratext-10', panelId);
      await showPane(panel, 'Settings');
      await expect(panel.locator('#ptxprint-create-pdf')).toBeEnabled({ timeout: 60_000 });
    });

    const expectedWords = ruthWords(projectsRoot);

    await test.step('create a PDF of Ruth with PTXprint’s defaults', async () => {
      const pdfPath = await createPdf(panel, sessionFolder);
      const facts = await readPdfFacts(new Uint8Array(fs.readFileSync(pdfPath)));
      await testInfo.attach('Ruth, A5, two columns.pdf', {
        path: pdfPath,
        contentType: 'application/pdf',
      });
      checkRuthPdf(facts, expectedWords, {
        widthMm: 148,
        heightMm: 210,
        columns: 2,
        pages: [4, 9],
      });
      await attachPageImages(panel, facts, testInfo, 'A5');
    });

    await test.step('change to A4 in one column, save and update the PDF', async () => {
      await showPane(panel, 'Settings');
      await panel.getByRole('combobox', { name: 'Page size' }).click();
      await panel.getByRole('option', { name: '210mm, 297mm (A4)' }).click();
      await panel.getByRole('checkbox', { name: 'Two column layout' }).uncheck();
      await panel.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(panel.getByText('Saved', { exact: true })).toBeVisible();

      const pdfPath = await createPdf(panel, sessionFolder);
      const facts = await readPdfFacts(new Uint8Array(fs.readFileSync(pdfPath)));
      await testInfo.attach('Ruth, A4, one column.pdf', {
        path: pdfPath,
        contentType: 'application/pdf',
      });
      checkRuthPdf(facts, expectedWords, {
        widthMm: 210,
        heightMm: 297,
        columns: 1,
        pages: [2, 9],
      });
      await attachPageImages(panel, facts, testInfo, 'A4');
    });

    await test.step('close the panel, which deletes its PDFs', async () => {
      await page
        .locator('.dock-tab', { hasText: 'Export PDF' })
        .locator('.dock-tab-close-btn')
        .click();
      await expect.poll(() => fs.existsSync(sessionFolder), { timeout: 30_000 }).toBe(false);
    });
  } finally {
    const tracePath = testInfo.outputPath('trace.zip');
    await app.context().tracing.stop({ path: tracePath });
    await testInfo.attach('trace', { path: tracePath, contentType: 'application/zip' });
  }
});
