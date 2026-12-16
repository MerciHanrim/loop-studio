**English** · [한국어](README_KO.md)

# Loop Studio

Loop Studio is a visual systems editor and simulator that runs in your browser. Draw how
resources flow and how state changes — in a game economy, a production line, a service queue
or a budget — then run the diagram step by step, or many times at once, and watch the result.

**[Open Loop Studio](https://cozy-loop-studio.pages.dev)**

![Loop Studio's workbench in a temporary session: the menu bar with its Temporary session button at the far end, the tool row, the list of every node on the left, and the Coffee roastery Template as node symbols with each name below, grouped into three labelled zone frames with its money in $/day, three steps into a run: the run row with Play and its Observation view button, and the Timeline filling in below](docs/assets/hero-coffee.png)

## Try an example

1. In the menu bar, open **File ▸ Templates ▸ Coffee roastery operations flow**.
2. Press **Play** in the run row under the canvas.
3. Read the result in the **Timeline** below as each step fills it in.

To give the canvas and the Timeline the window while a run plays, turn on **Observation view**
in the run row or the **View** menu; it hides the side panels and the tool row until you turn
it off.

## Representative examples

Loop Studio's menu opens six Templates from different fields, because the model is about flows
and states, not about one genre: a seawater desalination plant, a coffee roasting batch, a
coffee roastery's daily operations, and, under Games, the *3-zone gacha banner comparison*,
*Early MMO progression* and the *Pickup gacha*. The comparison runs three single-banner gacha
rule sets side by side; the Pickup gacha is one banner with a hard pity ceiling and a pickup
guarantee, to open and change on its own.

**Supply, demand and timetables — *Seawater desalination process*.** A day of city demand
draws water from intake through pretreatment, reverse osmosis and post-treatment, in five
numbered frames; six run rules move its stages, and six chemical tanks are refilled by
deliveries every 14 days. It is checked over 90 days. The Timeline shows the tanks in one tab
and, in the other, each stage's run against its target and each delivery against what moved.

![The Seawater desalination Template fifteen days into a run: its five numbered process frames from Intake to Discharge and solids on the canvas, the list of every node on the left with each Pool's amount, the run row with Play and the Observation view button, and the Timeline on its Timetables and run rules tab showing the hypochlorite deliveries: what a delivery made available, dotted, standing at 300 kg per day above what moved, solid, with the words "available" and "moved" at the line ends](docs/assets/desalination-process.png)

**Rule sets and the spread of their results — *3-zone gacha banner comparison*.** Three
pity/pickup rule sets — **General/Free**, **Premium Standard** (hard-pity ceiling) and
**Premium Pickup** (hard pity + a pickup guarantee) — run side by side, 200 pulls per zone
under identical run settings. One run puts their hit and pickup rates next to each other; a
Monte Carlo analysis shows how those rates spread across many runs.

![The 3-zone gacha Template after a completed 200-pull-per-zone run, its Comparison row across the top of the canvas with five cards: 200 pulls per zone, the hit rates of General / Free at 0.5 %, Premium Standard at 1 % and Premium Pickup at 2 %, and Premium Pickup's pickup rate at 1.5 %; below them only the top of the General / Free zone and the left edge of Premium Standard; the run row at its end with Replay and the Observation view button; the Timeline with each zone's SSR count and the Pickup wins as stepped lines; and the selected pickup-rate Register's read-back, Pickup wins 3 / Pulls per zone 200 = 1.5 %, in the right panel](docs/assets/gacha-overview.png)

How the Premium Pickup zone's hard-pity counter and pickup guarantee work, with that zone
framed on its own, is in
[`docs/gacha-banner-zones.md` §GZ5](docs/gacha-banner-zones.md#gz5-engine-mapping--the-pickup-guarantee-zone-3-only).

## Key features

- **Diagram editor** — pools, sources, drains, gates and converters on a grid; move a selected
  region together, or keep nodes in a named frame that moves with them
- **Repeatable runs** — a seeded simulation gives the same result for the same seed, step by
  step or as a Monte Carlo analysis with percentile bands across many runs
- **Kinds, units, timetables and run rules** — name resource kinds and units, set the length
  of a step, keep a kind balanced, drive a connection from a timetable, run a stage by a rule
- **A small model language** — `parameter` and `register` nodes with safe arithmetic
  expressions, `@` suggestions while you type, and each formula shown with its names and
  values
- **State connections** — `trigger` (with a delay), `activator` and `label` modifiers, with a
  pulse, tint or flash on the canvas when they act
- **Playback you can follow** — resources leave, travel the drawn path and arrive before the
  values change, in dependency order
- **Your data, your files** — bring spreadsheet numbers (CSV/TSV) in as Parameters and refresh
  them with a three-way diff ([`docs/import-guide.md`](docs/import-guide.md)); share project
  revisions and proposals as files, with no accounts and no server
- **Runs anywhere** — an installable offline app, a single-file portable build, share links
  (optionally password-protected) and a UI in [18 languages](#languages)

## Languages

<!-- LOCALES:BEGIN — the codes in this table are checked against the locale
     registry by `src/i18n/readmeLocales.test.ts`. Adding or removing a shipped
     language must update this table in the same change. -->

The UI ships in 18 languages, listed here the way the in-app picker orders
them. Pick one under **View → Language**; the first visit follows your
browser's language when it is one of these, and English otherwise, and the
choice is remembered on that device.

| Code | Language | In its own words |
|---|---|---|
| `ar` | Arabic | العربية |
| `zh-Hans` | Chinese (Simplified) | 简体中文 |
| `zh-Hant` | Chinese (Traditional) | 繁體中文 |
| `nl` | Dutch | Nederlands |
| `en` | English | English |
| `fr` | French | Français |
| `de` | German | Deutsch |
| `it` | Italian | Italiano |
| `ja` | Japanese | 日本語 |
| `ko` | Korean | 한국어 |
| `pt-BR` | Portuguese (Brazil) | Português (Brasil) |
| `pt-PT` | Portuguese (Portugal) | Português (Portugal) |
| `ru` | Russian | Русский |
| `es-419` | Spanish (Latin America) | Español (Latinoamérica) |
| `es-ES` | Spanish (Spain) | Español (España) |
| `th` | Thai | ไทย |
| `tr` | Turkish | Türkçe |
| `vi` | Vietnamese | Tiếng Việt |

<!-- LOCALES:END -->

The text added or changed in the 2026-10 redesign is a translation draft in
every language but English and Korean: it has not yet been read by a native
speaker. [`docs/localization.md`](docs/localization.md) §L2.0a records each
language's review status, and describes how the language is chosen.

## Where your work is kept

Loop Studio is an independent, client-only app: nothing is uploaded, the whole app runs in
your browser, and a diagram is a plain JSON file you own. Your work is kept in your browser
profile only when you say it is your own browser. On a shared computer, a temporary session
neither reads nor saves stored work, author information or settings
([`docs/storage-sessions.md`](docs/storage-sessions.md)).

## Latest release — v0.36.0

Errors that keep your saved work, a Select all for the model, and a tablet that keeps its controls.

- **Errors**: a render error shows an error screen instead of an empty page, an error in a
  panel or in a dialog that reads the document replaces only that part, and saving stops until
  a reload so the saved diagram is not overwritten; Save a copy of the document keeps the
  later changes
- **Selection and keys**: Ctrl+A on the canvas and Edit ▸ Select all select the whole model;
  Undo, Redo and Delete wait while you drag, and Delete acts only while the canvas has the
  keyboard
- **Tablet**: the language list stays open so a language can be chosen, the run row keeps the
  Observation view button more often, and a touch pan on the canvas closes an open menu
- **Runs**: a stage that moved no longer reads as stopped, a stop by a rate of 0 says so, a
  random Gate's chances match the run, and a step the engine refuses pauses Play and fails a
  Monte Carlo run with the reason
- **Opening files**: a node name that is not text, or an entry in the connection list that is
  not a connection, is refused with the reason; a very large timetable file no longer empties
  the page
- **Project revisions**: a revision keeps its run settings, Choose changes offers only lines it
  can apply, and a language switch no longer marks an open revision as changed

Every earlier release, from v0.35.0 back to the first, is in [`CHANGELOG.md`](CHANGELOG.md).

## Develop locally

```bash
npm install
npm run dev             # http://localhost:5173
npm run build            # -> dist/            static SPA, deploy anywhere
npm run build:portable   # -> dist-portable/   single self-contained index.html (file://)
npm run lint             # oxlint: fails on a correctness error or above 3 warnings
npm test                 # vitest (engine + store unit tests)
npm run e2e              # Playwright browser end-to-end
```

Requires **Node 22.18+** (`.nvmrc` pins `22`; the check scripts import `.ts` files, which Node runs without a flag from 22.18.0). React + TypeScript + Vite,
[React Flow](https://reactflow.dev) for the canvas, Zustand for state; the
simulation engine is a dependency-free, unit-tested TypeScript module kept
separate from the UI. Deployed on Cloudflare Pages; CI on GitHub Actions.

## Technical reference

Behaviour is frozen in versioned spec documents; a behavioural change means a
new spec id, never an edit to a frozen one.
Reviewed Korean translations of the engine specs sit beside the original as `*_KO.md` (for example [`SEMANTICS_KO.md`](docs/specs/SEMANTICS_KO.md)); the English original is authoritative.

- **Engine & simulation** — [`SEMANTICS.md`](docs/specs/SEMANTICS.md), [`SEMANTICS-B1.md`](docs/specs/SEMANTICS-B1.md) (seeded RNG), [`SEMANTICS-B2.md`](docs/specs/SEMANTICS-B2.md) (Monte Carlo), [`SEMANTICS-E.md`](docs/specs/SEMANTICS-E.md) (a step's moves are exact and recorded; what is moved and what is shown)
- **State connections** — [`SEMANTICS-S4.md`](docs/specs/SEMANTICS-S4.md) (`trigger` / `activator` / `label`; the latest of a sequential S1→S4 series, each frozen on its own)
- **Model language & expressions** — [`SEMANTICS-X.md`](docs/specs/SEMANTICS-X.md), [`SEMANTICS-M7.md`](docs/specs/SEMANTICS-M7.md) (a table of what a line can move — the latest of a sequential M1→M7 series; [`SEMANTICS-M6.md`](docs/specs/SEMANTICS-M6.md) is run rules, [`SEMANTICS-M5.md`](docs/specs/SEMANTICS-M5.md) is timetables, [`SEMANTICS-M4.md`](docs/specs/SEMANTICS-M4.md) units and the step length, [`SEMANTICS-M3.md`](docs/specs/SEMANTICS-M3.md) resource kinds and per-kind conservation)
- **File formats & revisions** — [`SEMANTICS-W2.md`](docs/specs/SEMANTICS-W2.md) (Workspace — the latest of a sequential W1→W2 series), [`SEMANTICS-U.md`](docs/specs/SEMANTICS-U.md) (Share links, with [errata](docs/specs/SEMANTICS-U-ERRATA.md)), [`SEMANTICS-P.md`](docs/specs/SEMANTICS-P.md) (password-protected share links), [`SEMANTICS-R8.md`](docs/specs/SEMANTICS-R8.md) (revision projection/diff/Apply — the latest of a sequential R1→R8 series)

**Project revisions & proposals** — a worked, file-based walkthrough of the
create → propose → review → apply flow lives in
[`examples/revision/README.md`](examples/revision/README.md).

**Where the model could grow** (not on a committed schedule — continuous-time
models, spatial/grid models, external-engine integration for specialized
physics) is recorded in [`docs/product-direction.md`](docs/product-direction.md).

Additional feature-specific design documents (localization, mobile, module
system, large-graph readability, simulation playback, edge routing, data
import, …) live under [`docs/`](docs/).

## Credits

Created by Hanrim · [Cozy Shelter](https://cozyshelter.tistory.com/).

Loop Studio is directed by Hanrim, who defines the product direction and
concept and tests the application. Lumi (OpenAI Codex) works on design and
review; Daisy (Claude) writes the documentation and code. Lumi and Daisy also
help with testing when needed.

Loop Studio is an independent project and is not affiliated with or
endorsed by Machinations.io. Its modeling approach is informed by
publicly documented academic work on game-economy diagrams.

## Copyright

Copyright © 2026 Hanrim. All rights reserved.

Loop Studio includes third-party open-source components. Their licenses are in the app
(About Loop Studio → Third-party open-source licenses) and in every build
([`licenses/README.md`](licenses/README.md)); they cover those components only.
