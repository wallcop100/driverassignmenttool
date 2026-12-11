---
name:     driverassignmenttool
summary:  Driver sizing and bin-packing UI for the Lighting DesignDB secondary-power workflow
status:   active
host:     none
path:     /data/projects/driverassignmenttool
repo:     https://github.com/wallcop100/driverassignmenttool
url:      https://wallcop100.github.io/driverassignmenttool/
companion: dat
---

# driverassignmenttool

Recorded in the format at `/srv/projects/FORMAT.md`. Live state is in `STATE.md` beside this file.

## What this is

A static, client-side React app for the Lighting DesignDB secondary-power workflow. It takes
DataJoin CSV exports, lets a designer place cables onto driver output nodes, live-validates every
placement against the same rules as `DriverHealthCheck.sql`, and exports an updated Driver
Assignment CSV plus an ExcelScript patch for `LinksMap`.

It works out which of its three modes it is in from the data, not from which file was dropped —
`detectMode()` in `src/engine.js`. Embedded, the host is DJ 101681.

## Where it runs

| | |
|---|---|
| Host | none — static, no server, no backend, no database |
| Path | `/data/projects/driverassignmenttool` |
| Published | https://wallcop100.github.io/driverassignmenttool/ (verified 200, 2026-09-17) |
| Deploy | push to `main` → `.github/workflows/pages.yml` → `npm ci && npm test && npm run build` → Pages |
| CI | `.github/workflows/ci.yml` — test + build on every PR and non-`main` push; protect `main` on this check |
| Embedded in | DJ 101681, via `sysex-overlay-DJ101681.sql` — see `EMBEDDING.md` |
| Connected | the same build self-hosted with a companion (bug reports sent, not just saved) — a private bridge on rosetta; see `docs/companion.md` |
| Branches | work goes to `dev` (CI only); `main` is what Pages serves |

```bash
npm install && npm run dev      # dev server
npm test                        # node --test
npm run build                   # -> dist/
```

## Hard constraints

- **Static and client-side only. Never add a server, a database, or a build-time secret.** The data
  never leaving the browser is a real property of a tool handling clients' design data, not a
  convenience. A backend would add deployment surface for no benefit — parsing, validation and
  bin-packing are pure functions over a few hundred rows. The one exception is the optional
  companion (`src/companion.js`): the app must stay complete without it, and only what the person's
  answers produce leaves the browser: a bug report built from allowlists in `remoteReport()`, and,
  while filling in driver types, the part they settled on (`partFromDraft` in `src/learn.js`), a
  reason code when they keep their own values, and a vote when they use another project's part.
  Never a CSV, the session, or free text.
- **`src/engine.js` stays plain exported functions over a `model`** — no classes, no internal mutable
  state, no singleton. That is exactly how `test/engine.test.mjs` uses them: build a synthetic model,
  assert on the output, no mocking. An OO layer would be pure indirection.
- **`engine.validate()` must stay in lockstep with `DriverHealthCheck.sql`.** It is a client-side
  pre-flight, not the authority — the SQL running inside DataJoin against live tables this app never
  sees is. It deliberately skips checks needing data only DataJoin has, such as node-name validation
  against `ElementTypes.Parameters`. If the SQL's rules change, change these too.
- **Never rename a `Ref`.** It is the key Elements point at. Where the Ref and the Name disagree
  about current, both are offered and the choice corrects the *Name*.
- **The exported CSV must stay byte-compatible with the original schema**, because re-importing one
  is how a designer resumes. Parsing requires only the signature columns, so added or removed
  optional columns break neither old nor new files.
- **`src/catalogue.js` is static on purpose** — the app runs as a sandboxed iframe on GitHub Pages
  and cannot reach Kaizen at runtime. Regenerate it deliberately via `REFRESH-catalogue.md`.
- **Playwright is a local tool, not a dependency.** It is deliberately absent from `package.json`:
  200 MB of browser has no business in the install for a static app. `npm i --no-save playwright`
  when you need to retake screenshots.
- **Keep `base: './'` in `vite.config.js`.** Three entries build into one Pages artifact and relative
  asset paths are what let them coexist with no base-path juggling.
- **"In the hub but not placed" is the absence of a space, not an error.** A renderer must list those
  Elements beside the drawing, never drop them.

## Map

| Path | What it is |
|---|---|
| `src/engine.js` | all the logic — parse, validate, eligibility, bin-pack, CSV and patch generation |
| `src/state.js` | the whole app state machine: one `useReducer`, ~19 actions, undo/redo per dispatch |
| `src/App.jsx` | root; re-runs `validate()`/`eligibility()` in effects keyed on model+assignments |
| `src/api.js` | thin promise-based wrapper keeping engine calls behind a stable interface |
| `src/catalogue.js` | 34 driver parts transcribed from the Driver Specs page group |
| `src/components/` | ~30 components; `ImportScreen`, `Landing`, `ZonePage`, `Tray`, `DriverBin`, `ReviewModal` are the spine |
| `src/designdb.js` | DesignDB .xlsx → type library CSV; the overlay's section 0 ported to sheet rows |
| `src/persist.js` | the only persistence — session autosave to localStorage, offered back as "Resume" |
| `src/companion.js` | probes `./companion/capabilities` once; null on Pages. Reports and the shared parts catalogue |
| `src/learn.js` | what the answers send: votes, reason codes, amendments and observations. The only caller of `parts.send` |
| `src/build.js`, `src/buildNames.json` | build commit, channel and name (stamped by `vite.config.js`), shown as the bottom-right badge |
| `test/` | `node:test`, no Jest/Vitest/jsdom — the engine and reducer are pure and need no DOM |
| `docs/screens.mjs`, `docs/shoot.mjs` | re-render every surface and retake screenshots in one pass |

Deeper documents, linked rather than duplicated:

- `README.md` — the three modes, the catalogue, running, building, deploying.
- `ARCHITECTURE.md` — why static-only, the stack table with the reasoning per choice, the full
  import→store→derive→render→export flow, and how a hub layout is stored.
- `EMBEDDING.md` — how it embeds in the host DataJoin via postMessage.
- `docs/hub-layout.md` — scenario by scenario, with screenshots, what the space layout writes.
- `REFRESH-catalogue.md` — how to regenerate `src/catalogue.js` from Kaizen.

## Verify

```bash
npm test          # engine parse/validate/eligibility/export, reducer, catalogue, hub layout, embed
npm run build     # must be clean
npm run preview   # serve the built site and click through
```

On a UI change, retake the documentation images in one pass so they cannot drift:

```bash
node docs/screens.mjs      # -> docs/*.html
node docs/shoot.mjs        # -> docs/img/*.png
node docs/hub-layout-shots.mjs
node docs/companion-shots.mjs  # mocked companion, and asserts every body sent; PW_CHROMIUM=<path> for a browser on disk
```

## Gotchas

- (2026-11-17) **One LinkRef can arrive as several Links rows, each carrying only part of the cable.** LinkList (DJ 101585)
  groups by location and position type, and `#LinkDataRaw` is per LinksMap row, so each row's W/Vf is its own
  destinations' share. The cable is the sum (110084 X500427: 3W + 9W). Never keep one row's figures.

- **A picked file can't see an Excel save (2026-11-03).** An `<input type=file>` File is a snapshot and dies on reload, so the DesignDB refresh needs a FileSystemFileHandle (from a drop or `showOpenFilePicker`), kept in IndexedDB. To test with a real handle, write the workbook into OPFS (`navigator.storage.getDirectory()`), stub `getAsFileSystemHandle`, and rewrite the OPFS file to stand in for a save.
- **DesignDB names parts by product code, with lookalike characters.** `SL0240A3` has a zero where
  the letter O belongs, and `SLO560S3`/`DL0560S3` differ by prefix only. Matching is by model token
  because the names are free text. Add aliases **from the data, not from the spec page**.
- **Spec pages are duplicated into every project's own book** — SoloDrive 360/A exists four times.
  Project 123, *Lighting and Shading Technology*, is the master. The copies agree today and nothing
  enforces it; if they ever disagree, 123 wins and the difference is worth reporting.
- **The ElementTypes library states a max power for only ~4% of driver types**, so most of the time
  the tool must size a driver whose ratings nobody wrote down. The type's `Name` almost always says
  which part it is — that is why the catalogue exists at all.
- **`MISMATCH` vs `FAIL` vs `WARN` is this tool's invention**, layered on the SQL's binary
  FAIL/WARN. Both `FAIL` and `MISMATCH` count as actionable everywhere in the UI.
- **The overlay file drifts from live DJ 101681** because agents save in Kaizen and hand-copy back
  (2026-10-27: the local file said V1.11 while live was V1.14, revision 97). Check `get_datajoin`'s
  `revisionref` before trusting the file. Its `sqlincludes` field carries per-include tokens. Never
  copy it into a file or into chat.
- **`Elements.ContextRef` is always the hub's Position Ref**, never its label. The label (Pullzone,
  `zone`) is COALESCE(ExtRef, Ref), so it is not a key on a hub with an ExtRef. The Ref comes from
  the host's `context.hubRef` or an assessment row's `Link_SecondaryPowerRef` (`hubRef`). When
  neither is known, ContextRef is left blank with a CHECK note (2026-10-27).
- **`src/api.js` holds its own module-level `model`**, set only by the parse functions. Any path
  that puts a model into state some other way, like a resume, must hand it over via `domain.adopt`
  or the engine runs against null (2026-10-27).
- **ControlGroups never share an output** — an output is dimmed as one. In the estimate only the
  per-driver rule is a choice; per output it is always on (2026-10-27).
- **A forced driver type is keyed by `zone|line key`**, and the line key comes from the
  Keep-separate options. Changing those options re-buckets the lines, so earlier forced choices
  quietly stop applying (2026-10-27).
- **For real datasets the deciding constraints are ControlGroup and capacity.** CC/CV is a trivial
  eyeball, CV voltage is a no-op (all 24 V) and CC current is unpopulated — so surfacing those two
  loudly and quieting the rest is deliberate, not an oversight (2026-07-06).
- **Shared parts reach the engine through module state in `src/catalogue.js`** (`setSharedParts`),
  not a parameter, because 36 call sites read the catalogue. `allParts()` is the list; App
  re-renders on a change via `onSharedParts`. A test that sets shared parts must clear them with
  `setSharedParts([])` or it leaks into the next (2026-10-28).
- **A shared part's checks belong to one version (`rev`, a hash of the stored part).** Any amendment
  starts the votes again, so a part edited after two people agreed it is unchecked once more and
  "Fill in all" skips it until someone checks it again. That is deliberate (2026-10-28).
- **A shared size, box count or supply is read only through `checked(part, key)`** in
  `src/catalogue.js`. Reading `part.sizeMm` directly would draw an unchecked size, or miss an agreed
  amendment that fills a datasheet part's gap. An amendment never overrides a value the datasheet has.
  A shared size reports its origin as `shared` ("suggested"), and the patch treats it like a datasheet size (2026-10-29).
- **A driver dropped from the Add drivers drawer lands through the `landing` ref** in
  `HubLayoutLab.jsx`. `ADD_DRIVER` only creates the Elements, and the placement effect takes the
  bay and index from `landing`. Without that, the drivers fall into Not placed. Bounding Lines and
  the BoM panel are viewer prefs (`prefs.bounds`, `prefs.showBom`), not per-bay layout (2026-10-30).
- **A drag out of the Add drivers drawer listens on `window`, not on `.hub-lab`.** The drawer sinks
  and turns off pointer events as the drag starts, so the cursor can land outside `.hub-lab` and its
  mouseleave would cancel the drag. That is what broke it in #25. The listener hook sits above the
  `if (!cur) return` and reaches `onDrop` through `dropRef` (2026-10-30).
- **`src/designdb.js` is a second copy of the overlay's type-library filter** (section 0 of
  `sysex-overlay-DJ101681.sql`): live types whose Parameters have `<` or `OP.`, parts of live
  Elements, and types placed on a hub. The workbook doesn't say which PositionTypes are hubs, so a
  hub there is any Position named as a `Link_SecondaryPowerRef`. Change both together (2026-11-03).
- 2026-11-03: `hubsFromSheets` in `src/designdb.js` is a copy of the overlay's section 2d (`datc_`/`date_`). Change both together. Standalone, `elementText` is a map of hub label to CSV, while embedded it is one hub's CSV string. `hubRows(hub)` handles both.
- 2026-11-03: The SP assessment in use is DJ 100874, not 100053. Its column names differ (`SecondaryPowerType`, `PositionVoltage`/`PositionCurrent` with 0 for n/a, `Unit_ControlAddressCount`, `Link_SecondaryPowerExtRef`). parseAssessment accepts both, and the zone is BestRef = ExtRef or Ref. A missing column there fails silently, giving powerType null and 0 drivers, not an error.
- 2026-11-03: Playwright's `setInputFiles` copies the file, so a File in the page never sees a later change on disk. To test the DesignDB refresh, stub `DataTransferItem.prototype.getAsFileSystemHandle` and dispatch a synthetic drop. `getAsFileSystemHandle()` has to be called inside the drop handler, before any await.
- 2026-11-04: `SetupWizard`'s `only` must be a Set fixed when it opens (`TypesPage`'s `setup` state). Recomputed per render, a type filled in mid-walk drops out of `steps` and shifts the index under you.
- 2026-11-04: In `identify()`'s `rest`, `spec: null` on a named type means the part itself is in doubt (an `&` Name matching one product, or Parameters' output count disagreeing), so the review opens the questions with the part cleared. A no-Name type is guessed into a family only when the Ref says `-NCH`, because a FEED-PROV's nodes would otherwise match.
- 2026-11-04: The wizard runs `identify()` once per opening (`useMemo` on the inventory). A yes sends a vote and the shared set comes back changed, which would otherwise reshuffle the families mid-walk.
- 2026-11-04: Every send from the wizard goes through `src/learn.js`. A vote goes once per `rev`, remembered in localStorage `dat.sharedCheck`, which `disputed()` reads too, so whichever asks first counts. A family on a shared part fills blanks only, so it never "differs", and "its own values" sends nothing for it.
- 2026-11-04: An amendment (`ownValues`) builds on an earlier one for the same part only when that one is agreed or the sender's own. Built on someone's unchecked amendment, it would pass their values off as this person's word.
- 2026-11-04: The wizard walks only types with no numeric rating stated (`statedAttributes == 0`), so in it a value "differs" only through PowerType, ControlType or the address count. `docs/companion-shots.mjs` gives the harness a ControlType column to reach that. The harness's CSV parser is strict: an added column needs a value, even empty, in every row.
- 2026-11-04: The installed Playwright wants chromium 1248, which isn't on disk. Run the shots with `PW_CHROMIUM=~/.cache/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell`.
- 2026-11-04: DesignDB vs datasheet is never a question: the datasheet's value is offered. Only an overrule ("the datasheet's wrong") is learned, as an amendment. In a later session an unchecked amendment is asked about **per value**, where the part is used (the family step and the type editor, `Disputes.jsx`): datasheet / their correction / not sure. The pick fills the types and is the vote. The rows are fixed when the step or editor opens (`asked` in SetupWizard, a memo in PresetEditor), because the vote marks the rev answered and `disputed()` would then drop the row still on screen. SharedCheck ("Are these ratings right?") is gone: it never said whose numbers (Erik's complaint), and a part no datasheet has is checked by the family yes.
- 2026-11-04: A fix in What to check or the card's ⋮ menu is offered only when `leaves(t, spec, mode, a)` is empty, so every press ends on a clean card and closes the dialog. A half-fix (a CC type with no current anywhere, a DC/DC with no supply) left the card "to check" under a dialog that said it had filled it (9GYN2L, Erik). The current is asked first. A fix the spec page can't finish is withheld in favour of the questions.
- 2026-11-05: Hub approval (`approvedHubs`, `APPROVE_HUB`) is standalone only. There the patch dialog estimates the whole job and filters by scope: selected, all or one. The overlay keeps its own path, `others` plus `estimateHubs`, and shows no ticks. Approvals map hub label (`z.zone`) to a hash of that hub's patch rows, estimated with `rowFilter: null` so the Filter never clears a tick (`useApproval` in `EstimatePage.jsx`, its own estimate call) and are kept out of undo. A hub whose estimate no longer hashes the same is cleared, but only when a view that estimates it (the page, or the dialog for every hub) renders it. A state field the autosave should keep has to be in App's autosave effect deps, which `approvedHubs` was missing at first.
- 2026-11-14: Assignments are keyed by node name, and presets are out of undo. So any action that changes a type's node list (`SET_PRESET`, `DELETE_PRESET`, `FIX_NODE_SYNTAX`) re-spells the keys in the live map and in every undo and redo step (`nodeChanges`/`respellAll` in `src/state.js`). A form driver's node follows only a banned `:` to `-` (`applyPresets` renames it, the baseline keeps the old name, so the diff shows the cable repointed). An added driver's keys follow the type by position, and a removed output hands its cables back to the tray. `FIX_NODE_SYNTAX` is not an undo step.
- The Assessment patch only touches the difference (2026-12-11): a hub with a cabled driver, no
  `Cabled` column (overlay older than 1.17) or no loaded rows gets neither adds nor removals.
