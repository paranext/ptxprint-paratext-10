# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

A Paratext 10 (Platform.Bible) extension. Its UI is React web views inside the Paratext 10 desktop app, built with `platform-bible-react` and Tailwind. The bundled PTXprint engine runs on Windows x64 only for now.

## Users

- **Primary: translation teams printing drafts.** Translators, and the people who support them, print a draft so the team can read and check it on paper, as the Paratext training manual teaches. In the 2023 annual survey, 172 of 237 respondents said they need draft printouts. Most are not typesetters. Many are not very confident with computers. When this group's needs conflict with the typesetters', this group wins.
- **Secondary: typesetters and publishing teams.** They use PTXprint's fuller settings (layout, fonts, notes, pictures, finishing) to produce publication-quality PDFs. They get to that depth through the view levels, without slowing down the translators' path.

## Product Purpose

Bring PTXprint, SIL's Scripture typesetting engine, fully inside Paratext 10, so a team can make a PDF of its project without installing or running a separate program.

Paratext 10 cannot make a PDF today. In Paratext 9, "Export draft PDF (PTXprint)..." starts a separate program that users install themselves. Windows can block it, it opens on 15 tabs and hundreds of settings, and failures show raw PTXprint or TeX errors. Success means a translator picks one menu item, gets a PDF of the book they are working in, and can open, copy or print it, with nothing extra to install. The roadmap's gap analysis rates PTXprint a blocker for 2 of 7 partner groups and a help for 5.

## Positioning

This is PTXprint itself: its unchanged engine bundled as a Paratext 10 extension, not a new or simpler typesetter. Its PDFs, settings and saved configurations behave exactly as PTXprint's do, and configurations stay compatible with PTXprint. The extension provides the screen: Paratext 10's look and feel, a simple start (Mini), plain messages, and one place to find every PDF.

## Operating Context

- **Entry point:** ≡ tab menu › **Export or print › PDF** on the project text. All export and printing sits under this one menu item. There is no separate Print command and no keyboard shortcut.
- **Surface:** a panel docked beside the text for now; a dialog over the text later, once extensions can open one. The PDF shows on the left and PTXprint's settings, at the Mini view level, on the right. In a narrow panel a PDF | Settings switch shows one at a time.
- **What to export:** a Book(s) list (All books, Several books…, or one book; it starts on the book you're in) and a Range box for chapters and verses (such as `2-3` or `1.3-5`), typed with the project's own Scripture reference separators.
- **Configurations:** the Configuration row sits above the tabs. Its … menu holds the view level (Mini, Basic, Regular, Full), then the configuration actions. Save, Save as, Reset, Delete, Lock/Unlock, Import settings and Copy configuration to other projects work as in PTXprint, revealed by view level.
- **After a PDF:** a "Created <file>" line, marked temporary, with Open PDF, Save a copy… and Print… (opens the PDF in the system's PDF program). The PDF lives in a temp folder that is deleted when the panel closes; Save a copy… is how to keep it.
- **Environment:** field teams worldwide, often on low-end Windows PCs and slow or metered connections. One report from Papua New Guinea measured about two hours to download today's Paratext 10 installer over mobile data.

## Capabilities and Constraints

**Long-term scope:** all of PTXprint inside Paratext 10. Paratext 10 is a **Replicate** bet: PTXprint's design and behaviour stay the same, re-presented in Paratext 10's components and conventions.

**Current cycle: the "Export to PDF" bet** (one six-week cycle, January–February 2027 build, March 2027 release). The design brief and its human decision log are binding for this cycle: <https://claude.ai/artifact/6eAREP5nZHjNpQt3WYoDFV>.

- *Must-haves:* Export or print › PDF opens the settings dialog at Mini with nothing to install. The dialog uses Paratext 10's look and feel, with PTXprint's settings the same but simplified for this cycle. Create PDF shows the PDF beside the settings and saves it to the export folder. It also saves the configuration first. The Book(s) and Range selectors work. Configurations can be saved, saved as, reset, locked, deleted, imported and copied.
- *Nice-to-have (cut first):* plain messages when no books or no font are chosen, a book is not in the project, or a typed range can't be read. Each message says what is wrong and what to do. Other failures show PTXprint's own text.
- *No-gos this cycle:* a separate program or download, and changes to what PTXprint's settings do. Also out: the Printers tab and Cover wizard (later cycle), the Strong's index, Transcelerator questions (until Transcelerator exists for Paratext 10), the preview's page-fixing and analysis tools, and the Help tab's archive, report and tidy-up tools. So are Show PDF, Language and Donate; Bible modules; other export formats (RTF/USX belong to another bet); custom scripts (they never run in Paratext 10); Import scripture; Paratext 9's Print… (Ctrl+P); and PTXprint's Check for updates.
- *Kept from PTXprint:* the footnote-callers check (its message names Export or print › PDF), Give feedback (opens PTXprint's form in the browser), and the Peripherals and Finishing tabs from the Basic level up. There is one font list for Body text (regular); Bold, Italic and Bold italic follow it.

**Terminology:** "Export or print › PDF" (no "Draft", no "…"); "Create PDF" (PTXprint's Print (Make PDF)), then "Update PDF"; "Print…" prints on paper; "Configuration"; view levels "Mini, Basic, Regular, Full"; "What to export"; "Book(s)"; "Range". Sentence case throughout, and "…" only where more input follows.

**Technical constraints:**
- Download size: the engine is about 234.5 MB of a 238.7 MB built extension. Cross-reference data stays in the installer; there is no download-on-demand.
- Paratext 10 does not yet let an extension open a blocking dialog, close its own window from a button, or show a save-file dialog. Until it does, Save a copy… takes a typed folder and file name, and never saves into a project. The design keeps the intended behaviour so it can switch over when core supports it.
- Paratext 10 exposes only the chapter-verse and verse-range separators, read-only. Typed book names stay English or 3-letter codes.

**Undecided (the APM decides):** whether the exported file name keeps the book code; which PTXprint messages that mention Paratext 9 get reworded; whether six small settings (lines-per-page read-out, Only use English links, Disable all internet use, Test recording, Run tutorial, Layout only) are left out; whether a warning stays for a second click while a PDF is being made. The Paratext Design Lead prefers a simpler wizard. The interim APM ruled that it does not fit the appetite, and the incoming APM may reopen it. Not yet checked: whether an extension can open a web link, whether sync carries the shared PTXprint folder, and whether core's command log keeps the Lock password. Not committed: right-to-left interface languages.

## Brand Commitments

- Paratext 10's look and feel: `platform-bible-react` components, Paratext 10 themes (light and dark), and the Paratext 10 design guidelines. These include sentence case, buttons that name their action, Cancel on the left, visible feedback whenever a result isn't visible and always on failure, tooltips that add meaning, and help behind a tooltip or info button.
- The product name is **PTXprint** (`displayName` in `assets/displayData.json`). The more-info link is <https://software.sil.org/ptxprint/>.
- PTXprint's own labels, settings and messages are kept word for word unless a decision changes them.

## Evidence on Hand

- The design brief (PRD, Paratext 9 walkthrough, What changes with RICE scores, interactive sketch, sources): <https://claude.ai/artifact/6eAREP5nZHjNpQt3WYoDFV>.
- Graded user evidence cited there: the 2023 annual survey (237 respondents), YouTrack support cases (PTXS, PTX, PTUX), support.bible questions, Jira INTAKE and PT items, and free-text survey answers.
- Verbatim user quotes, from the brief's "What users say": "far too complex for the average user who is not an experienced typesetter"; "it's great to have the Mini View, so they don't get overwhelmed"; "I really use PTXprint. I hope that it can be incorporated into PT".
- Reference: PTXprint 3.1.11 source and manual (sillsdev/ptx2pdf), Paratext 9 code and Help, Paratext training manual module 14, paranext-core, and an engine prototype note (2 Dec 2026).
- There are no testimonials, usage metrics or usability-test results for the Paratext 10 extension yet. Do not invent any.

## Product Principles

1. **Translators first, typesetters underneath.** Open at Mini and keep the draft-printing path to a few obvious steps. Depth is available through view levels and never blocks the simple path.
2. **It is PTXprint.** Replicate PTXprint's behaviour, settings and words. Simplify by leaving things out for a cycle, never by changing what a setting does.
3. **Native to Paratext 10.** Nothing to install, one menu item, Paratext 10 components and conventions. It should feel like part of Paratext, not a program inside it.
4. **Never leave someone stuck.** When a PDF can't be made, say what is wrong and how to fix it, in plain words. Raw engine errors are a last resort.
5. **Keeping a PDF is one step.** Open, Save a copy and Print right after creating; a PDF that is not saved goes away with the panel, and the panel says so.

## Accessibility & Inclusion

- **WCAG 2.2 AA** for the dialog, preview and messages: contrast in both themes, full keyboard operation, visible focus, and screen-reader names for icon buttons and the preview.
- **Every visible string is localizable** through `contributions/localizedStrings.json`. No hard-coded UI text. Layouts must tolerate longer translated labels.
- **Low bandwidth and low-end PCs:** download size and runtime performance are product constraints. Size cuts are weighed against the installer download, and the UI must stay responsive while the engine typesets.
