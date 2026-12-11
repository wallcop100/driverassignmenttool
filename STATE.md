# driverassignmenttool — state

Updated: 2026-12-11

<!-- Now / Next / Blocked are rewritten in place and never grow. Finish something, delete the
     line. Only Log appends. Format: /srv/projects/FORMAT.md -->

## Now

`main` is 3864673 (#56, 2026-11-05), shipping #44–#55, up to driver families (#51), What to check
fixes (#54) and hub approval on the Assessment (#55). The self-hosting app side (#9) has the companion probe, sent bug reports, build
names and badge. `dat-autodeploy.timer` keeps Connected on Pages' build. The host side, `/data/projects/dat_bridge`, is live on
`drivers.erikrees.co.uk` and `drivers-dev.wallcop.org`. Reports land in datajoin (#19 live
2026-10-27).

## Next

- Click-through fixes (branch `fix/clickthrough`): PR to `dev`. Not approved yet: "Design vs
  estimate" removals the patch cannot make, and Escape not closing the dialogs.
- Assessment patch reconcile: merged to `dev` (#73), not shipped. Overlay V1.17 (`Cabled`) is not saved to DJ 101681; its `Cabled` join was run read-only there on set 110388 (14 of 14 hubs have cabled elements). The full overlay file has not been run.
- Open reports (`REPORTS_PLAN.md`): EECDB2 and CBEK3X are fixed on branch `fix/dat-reports-1117`
  (not committed yet). Next: PR to `dev`, ship to `main`, then resolve all four reports.
0. Driver traces (`TRACES_PLAN.md` §9): phases 1–8 done. The app side is on `dev` (PR #52,
   merged 2026-11-04). The server side is datajoin branch `dat-part-reasons`:
   its tests haven't been run, then it needs a PR and Erik's merge. Until it is live, a `{reason}`
   body gets a 400 and is dropped, which the app tolerates.
1. n8n overlay sync (plan §7): not built; needs the read/save gateway actions in datajoin first.
2. AUSTHZ shared driver parts: app and datajoin are live; prod and dev bridges don't serve
   `parts` yet, so the feature stays off. Deploy dat_bridge `shared-parts`, then have Erik run
   datajoin `oneoff/dat-research-2026-10-28/seed.py dev`, check on drivers-dev, then `prod`, and
   resolve AUSTHZ.

## Blocked / needs Erik


## Log

### 2026-12-11 — Assessment patch reconciles with the DesignDB

It appended the whole estimate on top of drivers already there. Now: only the shortfall; removals
opt-in; a hub with any cabled driver is left alone (Erik). Overlay V1.17 sends `Cabled`; untested
live, DataJoin session had expired.

- **2026-12-10 (merged, PR #66 → dev 2086ad1):** DJ 101681 redeployed as V1.16 (revisions 103-105) by surgical edits adding Details, Description, InternalNotesText, ExternalNotesText and ExtRef to the type CSV; not yet run on a live page. After review: the matrix and Check Other Load moved under View, the exports under one Export menu, headers show the driver name, and an E/Em PositionType now ranks EM drivers first (an ordinary one still ranks them last, unflagged when EM is the only fit). The local `sysex-overlay-DJ101681.sql` still drifts from live on line numbers; re-copy from `get_datajoin` before the next edit.

- **2026-12-10 (driver Use With/For notes + matrix, branch `feat/driver-matrix`):** Project 5452 set 110380: drivers noted "For A1b type's" etc. were ignored. `useFor.js` reads the notes (Details, ExtRef, notes, Description, Name) loosely: a ref that is not a PositionType stands for its lettered family ("A2" is A2a/A2b/A2c, never A20 or A2E). Sizing ranks a noted type first and still takes it on a mismatch (flagged); one that cannot be sized gets `noteIssue`. The estimate shows a "Use For" chip and a red triangle. The Matrix button shows PositionType x driver across every hub, filled by the engine; a cell is allowed/ruled out per PositionType (`ruledOut`, set-level beside `ownLine`), and the engine picks among the drivers left in, so single- and dual-output can both stay in (Erik, 2026-12-10, replacing the first cut's bulk FORCE_TYPE). Column headers show ratings and outputs, with a hover card. Not parsed: ranges ("A1-A3") and words. In overlay mode the page has one hub, so the matrix has one too. `npm test` 414 pass; Playwright screenshots on the demo.

- **2026-11-17 (reports EECDB2, CBEK3X):** `REPORTS_PLAN.md`. LinkList gives one row per LinkRef × room × PositionType, and each row carries only its own destinations' load (`#LinkDataRaw` is keyed by LinkRefRowKey). Checked on 110084 X500427 and 109833 X500641. `parseLinks` now adds the rows together. Before, it kept the first row, which halved X500641. Rows that disagree no longer throw: the cable loads with `clash`, and `validate()` / the Block FAIL it as `LinkRows` (Erik: load and flag). `faults()` flags a blank ControlType. `npm test` 397 pass and the build is clean; no browser pass. XE8PNC is live via f32eb23 (#58) and DJ 101681 V1.15 rev 102; 9GYN2L is fixed by #53/#54. Neither is resolved yet.

- **2026-11-14 (state machine audit, branch `claude/wonderful-goodall-ughyxj`):** Escape put `null` in the selection, so every driver read as full and a node click wrote a null cable. Correcting a `:` node left the form drivers on the old name with their cables on a key nothing drew, undo across it brought old keys back, discarding the preset stranded them, and `fixNodeSyntax` was never saved, so a resume or Patch all hubs lost the sweep. A preset changing an added driver's outputs stranded its cables. An invented type could be discarded under a driver added as one, which crashed `driverLoad`. `REVERT_KEY` copied a moved cable. Late `dat:types` rebuilt over added or deleted drivers, forced types, layouts and newer presets. Ctrl+Z fired on every page and in inputs, and ⌘Z never did. All fixed with tests; `npm test` 385 passing (bugReports needs companion-kit, which this container couldn't install). `npm run build` and a browser pass not run here.

- **2026-11-05 (Assessment tweaks and hub approval, uncommitted):** The line kebab ("How N was worked out", "Change driver type") now sits beside the driver-type chip. View shows Expand all or Collapse all, never both. Standalone only, a hub row has a tick that approves it for the Elements patch (`approvedHubs` in state, kept out of undo and saved in the session). The patch dialog's new Hubs choice offers Selected (an "N of M approved" `<details>` holding the editable tick list), All, or One hub (a select). Routed to a hub, it opens on One hub. With nothing selected, Copy is disabled. A tick approves the hub's estimate as it stands: a hash of its patch rows. When the estimate changes, for example a forced type, the tick is cleared. The Filter doesn't count as a change: the hash is taken from the unfiltered estimate. Checked in Playwright on the demo: tick, dialog, force a type, re-tick, then Resume. The overlay harness has no ticks and its dialog is unchanged.

- **2026-11-04 (What to check, redone):** #53's "Filled… still left" note was the wrong fix (Erik: it says done and still to do, doesn't close, the chip stays). A Playwright pass over every remedy on every flagged card, plus injected real-data cases (a CC type with no current in Ref or Name, Ref and Name disagreeing), found that Fill and Use the spec page half-applied, the ⋮ menu did the same silently, and Fill took the Ref's current when Ref and Name disagreed. Now a fix is offered only if it leaves the card clean (`leaves()` in `typeFaults.js`). One needing the current waits for it, an mA in range or a Ref/Name pick. One the spec page can't finish (DC/DC with no supply) is withheld, says what it would leave, and "Answer the questions" is offered. The menu offers only one-press complete fixes, otherwise "What to check…". Every offered fix now closes the dialog on a clean card.

- **2026-11-04 (report 9GYN2L):** "does not work" in What to check, on cdc4bef. Every button acts in the harness. The likely cause is the state KKFPJV left: a fill that leaves another fault, such as a DC/DC driver with no supply still lacking OutputVoltage, keeps the dialog open looking unchanged. The dialog now says "Filled from the X spec page. This is still left:" above what remains. Uncommitted; resolve the report once it ships.

- **2026-11-04 (implicit companion, phases 6–8):** The wizard's answers now send, through `src/learn.js`. A yes to a family on another project's part votes `confirmed` once per rev, and "a different product" on it votes `rejected`. "Its own values are right" asks why, per value that differs (derated on purpose, a different variant, the datasheet's wrong) and sends `{reason}`. Only "the datasheet's wrong" also amends the part, and only from the datasheet, or from an earlier amendment that is agreed or the sender's. A type filled in by hand that matches no part is sent as an observation, its currents giving the range. The CLAUDE.md hard constraint now has the §8 wording. SharedCheck is gone, after Erik's complaint that "Are these ratings right" didn't say whose numbers it asked about. In its place, an unchecked amendment from another project gets one row per value it changes, in the wizard's family step and in the type editor (`Disputes.jsx`): datasheet / their correction / not sure. The pick fills the types and is the vote (`disputed`, `pickedSpec`, `pickedFamily` and `pickVotes` in `learn.js`). The family's yes waits for the answer. `partRows`/`conflicts` were removed. `docs/companion-shots.mjs` was rewritten. It asserts every body sent, and its images were retaken. `npm test` 383 passing.
- **2026-11-04 (companion surfaces out):** Removed what §6 of `TRACES_PLAN.md` replaces: SharePart ("Suggest a correction to X…" / "Suggest a catalogue part…") from the type editor, SharedCheck and the "Suggested" badge from the wizard's questions, the "suggested"/"to check" tags on part and supply buttons and crumbs, and the sparkle on New type. A shared part's field offer reads "another project: N". "Use this" no longer waits on a second person's check. Nothing is sent from type filling until phase 6. The SharedCheck card on the Types page editor stays, as the only way an unchecked part gets checked until then.
- **2026-11-04 (driver families):** The Driver attributes dialog now walks one product family per step (`src/components/Families.jsx`): the product and its datasheet values on the left, curves to each type, and on each type only what sets it apart (its current or voltage, a ~~was~~ → now correction, a guess); fills the whole family shares stay on the product. "Not right" sets a type aside; the review offers "a different product", "its own values are right" and "put it back", and groups with no product found get the questions once for the group. `identify`/`judge`/`familyPreset` in `typeFaults.js`. Styling is the v2 mock's, with the SP assessment's type pills. Checked in the harness against a 4746-style blank library: families, set aside, review, the `&` decoder starting fresh, the TCI group. `docs/companion-shots.mjs` is now stale.
- **2026-11-04 (driver questions):** Branch `driver-questions`. The wizard's "Which driver is this?" dropdowns are now questions with buttons: CC or CV first, then ControlType or outputs (whichever splits the parts left, while more than 4), then the part, the supply (DC/DC) and the current (CC with a range). Buttons are ordered by what this project's filled-in types use (`precedent` in `typeFaults.js`). Each has an "Other…" box, and an answer no part fits opens the hand-fill form carrying the answers. What the Ref, Name or type already says is a crumb, and clicking it asks again. Checked in the harness: the CC path to preview, a CV DC/DC asking the supply, a re-ask and an unmatched part. Companion: suggested parts are tagged "suggested"/"to check" on the buttons, a picked part brings its own agreed supply (a "suggested" crumb), and a part with no ControlType or outputs isn't dropped by those answers. `docs/companion-shots.mjs` retakes every companion surface in type filling against a mocked companion, shown in `docs/companion.md`.

- **2026-11-04 (types page reports):** Branch `fix/dat-reports-1104`. G78VGK: "N worth a look" is a filter toggle with ✕. KXA6KQ: the back button names its destination ("Estimate", the hub, "Zones"). VSGJFE: the setup banner and the wizard skip types filled in here, and the wizard's list is fixed when it opens. KKFPJV: the cause was that "Use the spec page" left a blank the page cannot fill (no current in the Ref/Name, or a DC/DC with no supply), and the dialog closed on a card still flagged. Now the dialog follows the type, stays open with what is left, and closes when nothing is. KWNT6U: the dialog asks the CC current inline, and "Answer the questions" opens the wizard for that one type.

- **2026-11-04 (resume):** Erik's "still showing all types / 13.4 fittings" was on Russet Newt (#45), before #46/#47. A real gap was found too: a resumed standalone session kept the saved model, so a session first opened by an older build never got UoMs or segments. Resume now re-applies them from the DesignDB handle when the browser still grants read. Without that grant, re-dropping the files is the only way.

- **2026-11-04 (row table):** The line's row table gets "Qty × fV each" when any row has fV. ControlGroup is now the first column, and it's hidden when drivers are kept apart by ControlGroup (Erik).

- **2026-11-04 (segments):** Linear lines are now packed from the DesignDB's segments. A segment is a measured Position inside a run, such as C01r in C01, and its `Dim` cannot be split across outputs (Erik). Segments are matched to assessment rows by hub|LocationRef|ControlGroup|PositionType. The hub is inherited from the run and then the Location. If the segments don't add up to SumQuantity, the line is flagged and sized both ways, and the count that needs more drivers wins (Erik). Runs with no segments keep plain division. On the test db.xlsx 13 of 29 measured rows match, and 7 of those don't add up: the DB is older than the CSV.

- **2026-11-04 (Russet Newt):** Driver types page and the estimate's type list now hold drivers only (`isDriverType`, the OP.n rule), not every ElementType. UoM comes from the type's own PositionTypes row, deleted rows included (live wins). No ParentRef inheritance, because the UoM never sits on a parent (Erik). The qty-based 'm' guess from #45 is gone.

### 2026-11-04 — Estimate reports AHA2MY, J5KE96, JZAJZ7, 95QTPK, 3NC4S3
- AHA2MY: with no UoM from the DesignDB, a PositionType with a part quantity is taken as metres (`withUom` in api.js), so the working says "13.4 m", not "13.4 fittings".
- J5KE96: the working names outputs after the type's own nodes (OP.1, OP.2), falling back to O1.
- JZAJZ7: in One hub at a time, the header figures (rows, PositionTypes, drivers, chips, unmatched) and the filter counts are that hub's.
- 95QTPK: pivot headers sort the hubs and the groups in each (click again to reverse); the header ⋮ has Reset sorting. The sort is not saved.
- 3NC4S3: the Filter menu has Clear all filters.

### 2026-11-04 — Driver types from the assessment
- The estimate's Driver types menu has "Edit driver types…", which opens the shared Types page (no zone, so it lists the whole library); Back returns to the estimate. An unmatched lot's kebab has "New driver type for these…": the shared NewTypeDialog, seeded from the rows (power type, CC current, control type, outputs = channels).
- The estimate patch now carries an ElementTypes section for every edited and every new type, used by a line or not (`estimatePatchTypes`, the same `patchablePresets`/`typeSection` as the assignment patch).
- Skipped: picked / could-fit / unused badges on the Types page.

### 2026-11-04 — Channel-aware sizing and Control Type badges
- `channelsOf(r)` = MAX_SecondaryPowerNodes (min 1). A fitting takes one output per channel, all on one driver, and each channel is sized for the whole fitting (W and fV), since one channel may be the only one lit. The driver becomes `floor(outputs / ch)` sets; every set is sized like one output. A type with fewer outputs than channels is no candidate, and forcing one says so.
- `channelClass` also counts MAX nodes > 2 as `multi` (RGBW 1+/4−). Rows now keep `posNodes` / `negNodes` (+ve/−ve).
- Before this, two 2-channel B02w went one per output onto a single 2CH driver. Now they take 2 drivers.
- Flags show a labelled chip ("Tunable · 2 ch" amber, "Colour · 4 ch" pink); the tooltip gives +ve/−ve and the address count. The working shows the channel note, "N per set × M sets of ch outputs", and output chips per channel.
- New Control Type column after Driver Type/Name, on by default (`pvCtl`), using the Kaizen badge colours (page 134871).
- The P11 assessment (DJ 100874, 2026-11-04 export) has 358 tunable rows: 210 CV 1+/2−, 147 CC 2+/2−, 1 CV 2+/2−. The test DesignDB has none of its types, so it was checked with `~/.playwright-mcp/dat/assessment-tw.csv` (B02w as 2+/2−).

### 2026-11-04 — "How N was worked out" redesign (#41)

- `Working` is now one numbered rail: Fittings → Driver → Per driver (or Packing) → Drivers. The labels are terse.
- Load is blue and capacity is black throughout. Per driver is a Load / Capacity / Fits table with the binding row marked "limit".
- Each driver gets a bar plus output chips (`O1 B02w ×1 · 35 V / 52.3 V`), and a spare output is a dashed chip.
- Alternatives sit behind a toggle with a "use" button. Every ET pill is a `TypePill`, so it shows hover facts.
- The old `.est-step`, `.est-fork` and `.est-usage` CSS is removed.
- Gotcha: the dialog renders inside a pivot `<td>`, so `.est-pivot th/td` rules leak in. The trace rules are scoped `.est-tr .est-tr-t tr …` to win.

### 2026-11-03 — Reports from 16:25–16:44 (#40)

- All 24 open DAT reports were resolved by Erik's request (as "Claude (MCP)", via `psr_app.resolve_report` in `datajoin-mcp`), including the older ones fixed on `dev` by #24, #29, #31 and a8142bf. This breaks the earlier "open until prod" habit, so the fixes are on dev only until the next ship.
- TRF856: Ctrl+Z / redo now cover `FORCE_TYPE` and `OWN_LINE`. Undo snapshots (`snapOf` in state.js) carry `forcedTypes` and `ownLine`; test in state.test.mjs.
- 4Y859E: the options bar's menus are `position: fixed` from the button's rect (`menuAt`), capped to the viewport, and close when the page scrolls. A short page no longer clips them.
- RDTQNJ: Driver Name (the ElementType's name) is a third column toggle in the header ⋮ (pref `pvName`).
- 3LD8AJ: the header's rows / PositionTypes / hubs count what the Filter keeps ("N of M rows"). Totals already did.
- 7SKR2E: one open in three now either flashes the note or (new) shows an "I understand" dialog first, a single roll in `nudge`.
- XH36LA: the "not sized" badge is a button that filters the pivot to just those lines, with ✕ when on. It isn't persisted, and Erik named that badge only, not "unmatched".
- 8WQAAN was already built (the hatched spare in `LoadBar`) and needs resolving only.

### 2026-11-03 — Pivot header: hidden totals, frozen bar and header, type pill facts (#39)

- Total Power and Total Forward Voltage are off by default (prefs `pvPower`/`pvFv`); the ⋮ on the header row turns them on.
- The header row is sticky (`top: -1rem` to clear `.drivers-page`'s padding; `.est-pivot-wrap` lost `overflow-x`, which would have captured it). The rule is `> thead > tr > th`, so the detail tables' own headers don't stick over it.
- The Filter / Keep separate / Driver types / View toolbar now sits under the Secondary Power Assessment card and is sticky too (z-index above the header so its menus open over it). The header sits under it at `--est-bar-h`, which a ResizeObserver keeps equal to the bar's height.
- Top card: the per-type counts use the table's ElementType pill (`TypePill`), not the old mono chip. Every `TypePill` has hover facts (Name, Drive, Rated, Outputs) from `model.inventory` via `ratingsOf`, the fields `TypeCard` shows.

### 2026-11-03 — Assessment view settings (#38)

- "How N was worked out" moved from the line body into the line's ⋮ menu; its dialog opens with the line collapsed.
- New **View** menu: Expand all / Collapse all rows, and **One hub at a time** (`prefs.hubByHub`). The last is standalone and whole-job only, with prev/next and a hub picker. Totals at the top stay whole-job.
- The lines are now a pivot: Hub > ControlGroup, with columns Total Power, Total Forward Voltage, Driver Type, Driver Count, Flags and Limited By. A group with several lines opens to one sub-row per line, and each line opens to its assessment rows. A line that serves several ControlGroups sits under the joined name ("A, B"), so its driver count is never split. Total Forward Voltage is the sum of fvPer × qty over the CC rows, and "–" when there are none.
- Tooltips with several cases now take `[head, body]` lines (`Tooltip.jsx`), so the head shows in bold. Converted: Pick by, Keep separate infos, limit, may-be-emergency and forced marks.

### 2026-11-03 — Hub Spacing from the DesignDB alone (#37)
- A dropped DesignDB on its own offers Hub Spacing. `hubsFromSheets` (designdb.js) ports the overlay's `datc_`/`date_` blocks (section 2d): compositions, plus per hub its row, bays and Elements. `api.hubRows(hub)` reads them per hub label.
- A hub is a live Position holding a driver Element (a type with `<`/`OP.`, or one with parts), or one named in a `Link_SecondaryPowerRef`. The model is `buildEmpty(labels)` and opens on the layout.
- Standalone, the patch now takes the hub's Position Ref from the workbook's hub row.
- Checked in Playwright with the 5642 DesignDB: 27 hubs (11 PSU.HUB plus 16 LE1/LE2 local drivers). HUB-A draws 8 drivers with 2 feed provisions in the tray, and the patch writes `contextRef` P50001. 368 tests pass, build clean.
- On resume, the workbook is read again through its saved handle when read permission is still granted, and the patch looks the hub Ref up at copy time. Without a handle (Firefox, or a picked file without one), the patch falls back to the label until the DesignDB is attached again.

### 2026-11-03 — Tunable and multi-address lines (#38)
- `channelClass` (engine.js): MAX_SecondaryPowerNodes = 2 or ControlAddressCount = 2 → `tunable`; ControlAddressCount > 2 → `multi`. The bucket key adds the class and the row ref, so each such row is its own line, to be checked.
- Line icon: tonality_2 in #fecd62 for tunable, instant_mix in grey for multi. Both are inline Material Symbols SVG, and the tooltip shows the two column values.
- Display and split only. Sizing still ignores nodes and addressCount.
- DJ 100874 has no such rows, so the demo used a modified copy (`~/.playwright-mcp/dat/dj100874-tw.csv`).

### 2026-11-03 — Emergency and feed marks (#36)
- Emergency follows Erik's symbol_E.svg on Material's 24 grid: a teal (#08a8ac) triangle border, white inside, a black E, at 19px.
- Feed is Erik's orange (#ff8200) five-point asterisk. Both are inline SVG (`MARK` in EstimatePage.jsx).

### 2026-11-03 — Filter (Select All) (uncommitted)
- Each filter has an Excel-style (Select All) that ticks or clears every value, and shows part-ticked when some values are off. It replaces "Show all".
- A filter's list only ever opens itself, so re-ticking everything no longer collapses it.

### 2026-11-03 — Line flags as icons, UoM from DesignDB (uncommitted)
- Line flags are icons with the detail in the popup:
  - voltage, driver-watts and output-watts limits: Material Symbols `horizontal_align_right` (inline SVG, since the app's font lacks it)
  - outputs `call_split`, emergency `emergency`, feed `power`, forced `push_pin` / `report_problem`
- The only pills are the driver ElementType (#fbe9de) and the PositionTypes (#e6f2fc).
- DJ 100874 has no UoM column, so a dropped DesignDB's PositionTypes.UoM now fills it (`positionUoms`). C01r reads 13.4 m, not qty 13.4.

### 2026-11-03 — Feed chip, cyan emergency chip, forceable unsized rows (uncommitted)
- "may be emergency" and the new "Feed" chip (PositionType starting with F) are soft cyan. Feed rows aren't highlighted as warnings and don't count as unmatched.
- Rows with no CC/CV are grouped per PositionType. "Driver type for every F01" now lists them (it showed 0 rows before), and forcing a type sizes them by watts.
- The hub header W counts every row, so feed and unsized hubs no longer read 0W. Checked in Playwright on DJ 100874: P50440 shows 100W, and forcing ET-CCR-FEED-PROV gives 1 driver.

- 2026-11-03: Erik reported that the DesignDB refresh never prompted after a save in Excel, and that resume didn't either: a picked file had no handle, and nothing survived a reload. Now the dropzone click uses `showOpenFilePicker` where it exists, so picks get handles too. The handle and its `lastModified` go to IndexedDB (`persist.saveDesignDbHandle`), and resume re-watches it (`api.resumeDesignDb`). If the browser wants read permission again, the banner says "Check for changes", which asks once. Checked in Playwright with an OPFS handle: save → banner; reload + resume → banner; refresh → gone; reload → none. The permission-prompt path is untested, since OPFS handles are always granted. The filter popup lost its prose; Link_SecondaryPowerRef/ExtRef are default filters.
- 2026-11-03: Filter on any SP column: each requirement keeps its exported columns as `cols`. `rowFilter` is keyed by column name; ControlTypeRef, CC/CV, MAX_SecondaryPowerNodes and ControlAddressCount (whichever name the DJ uses) are always listed, and others are added from a select. The estimate's right-hand panel is now a `hub-bar` toolbar like the hub layout: Filter (with a count badge), Keep separate, Driver types, Export CSV, Copy Elements patch. Checked in Playwright. Sessions saved before this have no `cols`, so their filters list nothing until the SP CSV is loaded again.
- 2026-11-03: Standalone estimate has Excel-style pivot filters: ControlTypeRef, CC/CV, MAX_SecondaryPowerNodes (now parsed as `maxNodes`) and ControlAddressCount. Each is a tick list with row counts, offered only for columns the export fills. The filter stores the values left out, so a new value is in by default. It is kept per session as `state.rowFilter` and applied in `engine.estimate` via `filterRequirements`, so the patch follows it. The hero shows "N row(s) filtered out". Off when embedded. Checked in Playwright with DJ 100874: unticking LOCAL and a blank CC/CV took 30 hubs to 13, still 34 drivers. 365 tests pass. PR #32.
- 2026-11-03: Rows with no CC/CV SecondaryPowerType (LOCAL F01, mains) or no power were dropped silently, so a hub of them read "0 drivers" with nothing to open. planFromRequirements now lists them as grey `skipped` lines in `unmatched` (`no-power-type`, `no-load`) giving the reason. The hero shows "N not sized" apart from "unmatched", the row chip says "no CC/CV", and they get no force-type picker. The hub's W still counts sized rows only. Checked in Playwright with DJ 100874 + the 5642 DesignDB: P50440 shows "No CC or CV SecondaryPowerType…" and its row. 364 tests pass. PR #32.
- 2026-11-03: Feature requests (#31, merged to `dev` as 25f7c06): 8WQAAN, the working dialog's load bars span the full rating with the spare margin hatched. 5SVFZX, a row's ⋮ has "Driver type for every <PositionType>", which forces every line it is on (one FORCE_TYPE with `keys`). E7P24F, embedded, the estimate's patch dialog ticks in the other hubs saved in this branch+set, each sized with its own forced types. Asked for in chat: standalone, a DesignDB saved while open brings up "Refresh design data". A dropped file in Chromium gives a FileSystemFileHandle that is polled every 5 s and on focus; a picked file can only say it changed (NotReadableError), so it offers "Choose it again". "Not now" waits for the next save. Checked in Playwright: the refresh with a stubbed handle (Playwright copies uploads, so a real save can't be simulated); the bars and the per-type dialog (8 B02w lines forced). The multi-hub patch is covered by a round-trip test only, as it needs the overlay. PHCJ7A (toolbar redesign) not started: it needs a design call. 363 tests pass, build clean.
- 2026-11-03: "0 drivers for all": the real SP assessment is DJ 100874, which renamed `CC/CV`→`SecondaryPowerType`, `CV_Voltage`/`CC_Current`→`PositionVoltage`/`PositionCurrent` (0 = n/a) and `ControlAddressCount`→`Unit_ControlAddressCount`, so every row had no power type. parseAssessment reads both shapes; the zone is BestRef (`Link_SecondaryPowerExtRef` or the Ref), hubRef stays the Position Ref. With the 5642 DesignDB the real export now sizes 34 drivers; the CV hubs stay unmatched because that DesignDB's only CV driver has a blank ControlType. 362 tests pass. PR #32.
- 2026-11-03: #29 merged to `dev` (86d6dba), not on prod until the next ship: KJ3JBU, tooltips are positioned fixed on hover so a scrolling card can't clip them, and flip up near the window's bottom. 5KEFGM, new warning wording ("…estimate made": read the report's "mate" as "made") and the warning flashes three times on about one estimate open in three (off under reduced motion). BERMQB, the count dialog gives watts per the row's own UoM (`24 W per m`, `W/ft`), "each" only for counted fittings. CYUKHH, an own line from an E/Em PositionType carries a "may be emergency" chip that says to change the driver type if it is. FA49UX, clicking a faded driver type in the count dialog forces it; clicking the automatic one clears it. Checked in Playwright (5642 DesignDB, and demo data with CV rows in metres); 361 tests pass, build clean. Not done: E7P24F (amend multiple hubs into one patch) and 5SVFZX (change driver type for every line of a fitting type). Reports stay open until prod.
- 2026-11-03: #28 merged to `dev` (fa9b261), not on prod until the next ship: a DesignDB .xlsx can stand in for the driver type library. `src/designdb.js` ports the overlay's section-0 SELECT over the ElementTypes/Elements/Positions sheets and hands parseTypes() the same CSV. The import screen is a drop zone, a tick box per file (DesignDB, Secondary Power Assessment, Links, Driver Assignment) and a button per function the ticked combination supports (Secondary Power Assessment / Hub Spacing / Driver Assignment); no prose, no purple (the companion's). Dropped files are kept across drops. The type library CSV is not named in the UI, as nobody has one. SetupNotice has "Attach DesignDB" (standalone only). Fixed on the way: `parseAuto`'s has-cables probe used a one-column stand-in library that PapaParse can't delimit, so Links + Driver Assignment without a type CSV always failed standalone (also on `main`). Checked in Playwright with the 5642 sample DesignDB on all three routes; 361 tests pass, build clean. SheetJS (cdn.sheetjs.com 0.20.3, as PS&R) is lazy-loaded, its own 500 kB chunk.
- 2026-10-30: branch `fix/drawer-drag` to `dev`: dragging out of the Add drivers drawer did nothing (broken since #25). Pressing a card sinks the drawer and makes it ignore the mouse, so the cursor was suddenly outside `.hub-lab`, whose mouseleave cancelled the drag. A drawer drag now listens on the window. Checked in the harness: into a bay, into Not placed, released on nothing, and a block drag still works. Not resolved anywhere until prod.
- 2026-10-30: branch `ui/drawer-swing` to `dev`: drawer size previews default off; a card pulled out of the drawer swings (`hub-swing`, off under reduced motion); dragging the drawer's grab handle down more than 60px closes it, less springs back. Checked in the harness; 357 tests pass, build clean.
- 2026-10-30: branch `ui/drawer-preview` to `dev`: the Add drivers drawer has roomier cards (names wrap) with a to-scale footprint preview (toggle in the drawer head, `prefs.drawerSizes`, on by default). Dragging a card shows a cursor ghost at the drawing's scale while the drawer sinks out of the way. Add drivers moved out of the toolbar to a tab fixed at the bottom centre; the report pip sits on it (`body.hub-page`). Checked in the harness; 357 tests pass, build clean.
- 2026-10-30: branch `ui/layout-toolbar` to `dev`: hub layout UI redesign. PHCJ7A: one-row toolbar (Back, hub, size, View▾/Layout▾/Patch▾ menus, + Add drivers, undo/redo, Copy patch); selection actions float as a pill over the drawing, junction boxes only for one entity; notices are a bottom-right toast; the "lab" badge is gone. GPLPG4/UM7SG5: Add drivers is a drawer popping up from the bottom, styled like the tray, this hub's types first; drag a type into a bay or + to Not placed; the report pip rises with it. 7EQPAA: tray groups carry the size on a collapsible header, rows show the Ref only. 3YYKDT: Patch menu reads "Sizes the DB doesn't have yet". Bounding Lines (`prefs.bounds`, magenta) and Bill of Materials (`prefs.showBom`, off) are View toggles. Checked in the harness with Playwright; 357 tests pass, build clean. Doc screenshots not retaken. Reports stay open until prod.
- 2026-10-30: branch `fix/dat-reports-1030` (uncommitted): ZXP9N9, the BoM, moved to the hub layout page and shows ElementType Refs, including a supply's own type when the library has one. RANFZQ: the Not placed tray wraps and never scrolls. E5B3RC: Ctrl/Shift multi-select in that tray, dragged as one. 39NFYZ: the editor's reset lifts the supply clear of the junction boxes as the layout does, and is disabled when already reset. RXN4WV: the estimate dialog shows load per driver (the packer's split, or fill order); grouped runs still show the total only. 357 tests pass and the build is clean. Not checked in a browser. Not done: PHCJ7A (taskbar redesign) and GPLPG4 (Add drivers as a drawer) need a design decision.

- 2026-10-30: #22 (c53dbec) to `dev`: "Suggest a correction" in the type editor is a purple companion card, not a blue link and bare form. Swept for the same miss: suggested parts get the sparkle in the New type list; two tooltips said "shared". TZUNGU resolved. Not on prod until the next ship.
- 2026-10-30: shipped `dev` to `main` (#21, 584f49d "Rose Deer"), carrying #14–#20. Autodeploy reported `ok: prod 584f49d`, and the live page's build-commit meta matches.
- 2026-10-30: #20 merged to `dev` (eaabc08), fixing WLN3JW (BoM on the assessment and in the hub header; `bom()` in recipe.js), RRKMER (type cards wrap the name; usage line removed) and ASJ33S (Add stays in the card). The uncommitted BoM work in this checkout went into #20 and is kept as a stash. All 10 DAT reports are resolved; each fix reaches prod with the next ship from `dev` to `main`.
- 2026-10-30: #18 merged to `dev`. #19 (`shared-check-card`) merged to `dev`: it splits shared parts the PS&R way. A suggestion is an agreed value shown inline under the field as "✨ Suggested: X" (Material `auto_awesome`) with a flag button that files a bug report anchored on it. The Driver attributes wizard marks parts "suggested" / "to check" and its "This writes" header shows Suggested + flag once the part is checked. An unchecked value is never offered: it is only asked about in the purple card, which compares it with its datasheet ("These look wrong") and asks "Are these ratings right for X?". The word "shared" and the source link are gone. `conflicts()` is in catalogue.js and tested. Verified in Playwright against a mocked catalogue.
## 2026-10-30

- PR #18 to `dev`: the bug reporter is now companion-kit 1.1.1 (api.github.com tarball + `.npmrc` token), with the once-per-tab opened ping. Tests and build pass; checked in a browser against a mocked companion. CI green once Erik set the `COMPANION_KIT_TOKEN` repo secret.

## 2026-10-29

ASJ33S: on "Add a driver to HUB-X" the Add button spilled out of narrow cards. Two causes: the
button padding sat on the wrapper span, and the usage text could not shrink. Now the usage text
truncates first, with the full list in its title. Checked at 1920 px and at the 280 px minimum card
width. WLN3JW: a "Bill of materials" (`Bom.jsx` over `recipe.bom()`) lists each type's driver part,
its supply and the default junction boxes (`defaultJboxes`, moved into `recipe.js`). On the
assessment it counts the estimate; in a hub's assignment header it is a dropdown counting the hub's
drivers, without feed provisions. Junction boxes edited per module in the layout are not counted.
Not committed.

- VMNW7Y: the hub layout hears Del (selection back to the tray, a layout undo step) and Ctrl+C /
  Ctrl+V (an ADD_DRIVER per copied type, placed just after the original through `pasting` in the
  redraw effect). Shift-click multi-select already worked; the hint line now names all four.
- MNBJ6W: "None - supplied elsewhere" (`NO_SUPPLY`) for a DC/DC driver's supply in New type and
  the setup wizard. The type is then the driver alone, with its watts left blank.
- Shared parts now also carry `sizeMm`, `jboxes` and a DC/DC driver's `psu`, through the share form,
  the check card, and datajoin `_dat_part` (branch `dat-parts`; its test is written but not run here,
  because docker was refused and the host has no `mcp`). `checked(part, key)` is the only reader. It
  fills a datasheet gap from an agreed amendment and never overrides the datasheet. Amendments are now
  voted on in the preset editor. Type attributes were already shared, but only on an explicit "Share…".
  A shared size shows as "suggested" in the layout and still goes into the patch. "Fill in all" pairs
  a DC/DC driver with its agreed supply. datajoin `test_psr_app.py`: 55 pass. It was run with a stub
  `mcp` module (`scratchpad/run_dat.py`), because docker and venv are unavailable here. The share
  form was checked in the browser against a mocked companion: the POST carries
  `sizeMm`/`jboxes`/`psu`.
  Merged to `dev` as #17 (307b9c9). The datajoin side is #23 (6c13c5a), autodeployed.

## 2026-10-28

- Shared parts carry no chip in the part list or dropdowns any more (Erik's call). The check card is
  the only sign of one. The Origin chip on a filled value says "suggested".
- Shared parts are checked by a second person, PS&R's way (suggestion_votes, `_tally`). Sending is
  the sender's yes; `checkOf()` in `catalogue.js` says confirmed / agreed (2 yes from 2 origins) /
  yours / unchecked, and a newer "no" asks again. `SharedCheck` asks Yes / No / Not sure in the
  editor and the setup wizard. An unchecked part is never filled by "Fill in all" or "Use this".
  Parts can carry per-current `windows` (TCI MP 32 is 19W/54fV at 350mA, 32W/46fV at 700mA),
  applied by `atCurrent()` in faults, fixes, fills and the editor. SetupNotice now flags in-use types
  a datasheet or checked part disagrees with (`disagreeing()`). 28 researched parts are ready as a
  seed in datajoin (origin `research`, with a source link). PR #32.
- Four more reports, uncommitted on `feat/shared-parts` (already merged as #15): WNUC6N wording
  "no attributes filled in"; MBVCAZ the setup offer says "in the DesignDB" and counts types filled
  here awaiting the patch (`engine.filledHere`); MBTBA2 a line whose fittings differ in size is packed
  fitting by fitting (`engine.packLine`, first-fit decreasing onto outputs, then outputs onto
  drivers) instead of every fitting counting as the largest, and its working shows a card per fitting type and per output (what is on it, volts and watts summed against the limits, why nothing more fits); SSCMMX the line's driver type select moved behind a ⋮
  "Change driver type" (still shown when forced). KWZZDH left open: needs the K6002 data checked.
  352 tests green, build clean, not clicked through.

- New reports: KWZZDH duplicate LinkRef K6002 now names the rows and differing columns (data not
  checked: Kaizen was down); a crash before INIT carries the host's context. YMD8JN the multi-run
  watts bound counted watts, not whole fittings (10 x 30W on 100W = 4 drivers, said 3); working says
  fittings are never split. U5EN7Q: the working's Fittings step now names the PositionTypes (aca899f). Report data: trail now carries each click's
  debug areas, the app's own dialogs are captured, estimate lines/options are tagged; datajoin's
  listing showed every DAT trail as null and hid estimate/patch (fixed on `dat-parts`).
- AUSTHZ, shared driver parts (scope: parts only; trust: live as observed). datajoin `dat_parts`
  table + `GET|POST /gateway/dat/parts`; bridge `companion/parts` (20 r/min, 8k body); app
  `setSharedParts` in catalogue.js, shared chip, amendments offered beside the datasheet, Share form
  under the type editor, origin `shared` in Review. 351 tests green, build clean, clicked through
  with a mocked companion. Not deployed. Docs: `docs/companion.md`.

- Worked the 8 open `dat` reports (PR to `dev`; reports resolved once on prod):
  B3TPLM a pending fix clears its type's "to check" flags; FTQH78 bug pip counts unsent only, menu
  gets "Send N unsent"; 6QSCLN types page goes back to the page that opened it; TZY2VC working is a
  dialog, one at a time; MEBAP4 `.dp-list` no longer clips row menus; RAJ9XJ "Own line" is stored
  per set, not per hub; FTGR6Z embed parse failure shows the crash card with Send, and says "data
  from DataJoin" not "CSV". AUSTHZ (shared type catalogue via companion) not started.

## 2026-10-27

- Shipped `dev` to `main` (#13, 86b4ae8); the Pages deploy run succeeded.
- Own line per PositionType (merged to `dev` in #12). A PositionTypeRef suffixed `E` or `Em`, case-sensitive (the emergency variant, e.g. `B02wE`), is taken out of a bundled estimate line onto its own line by default. Any type can be toggled in or out from the row's ⋮ menu (`OWN_LINE`, `state.ownLine`, saved with the session; engine `isOwnLine`). This only matters while "Fitting types" is not kept separate per driver. 347 tests green, build clean; not clicked through.
- Force a driver type per estimate line (merged to `dev` in #12). There is a "Driver type" select on each line. `FORCE_TYPE` stores the choice in `state.forcedTypes`, keyed by zone and line key, and it is saved with the session. The engine sizes the forced type even when it does not match the fittings, and flags it as `mismatch` (a red step and a "⚠ forced" chip). If the type cannot be sized, it keeps the automatic pick and reports `forcedIssue`. The working still shows the automatic pick as an untaken branch. 346 tests green, build clean, clicked through on HUB-A.
- Estimate working with several ControlGroups (merged to `dev` in #12). ControlGroups now always sit on separate outputs. An output is dimmed as one, so the per-output box is locked on and `prefs.nodeControlGroup` is gone. The working shows one step per group or per fitting type: "qty ÷ per = N outputs". After those comes "Drivers = max(outputs ÷ n, W ÷ usable W)", and a new `outputs` limit chip. Each line also lists the driver types it compared and why each lost (`considered`, using the same order as the ranking). Clicked through on demo HUB-A. 344 tests green, build clean. Erik turned down the vertical trace and kept the left-to-right row. Wherever the engine chose, the row now shows a fork: the options stacked in one column, the taken one solid and the others dashed. The forks are driver type, the tightest per-driver limit, each group, and enough drivers for both outputs and watts. "Prefer single output" became "Pick by": Single output, Fewest drivers or Spare outputs (`prefs.pickBy`, `PICK_BY` in the engine). Emergency stock always loses, and the reason a type lost comes from the same rules. 345 tests green.
- ContextRef bug (merged to `dev` in #11). The estimate patch wrote the hub label as `Elements.ContextRef`,
  and the assignment patch fell back to it. Both now take the Position Ref: the host's
  `hubRef`, or the assessment's `Link_SecondaryPowerRef`. When neither is known, ContextRef is left
  blank with a CHECK note. 342 tests green.
- Demo data for the assessment (merged to `dev` in #11): every cabled demo hub now carries assessment rows
  rolled up from its own cables (CC counted per cable; CV strip as metres at 24 W/m, as HUB-J
  does). So Cables vs Assessment and "Estimate and hub disagree" can be seen on any hub. HUB-J
  gained a no-load row that must add no driver.
- Fixed the three filed reports (merged to `dev` in #10, 329f0c9). RSM4NL: on resume `api.js` had no model,
  so App now hands it over (`domain.adopt`). ZQTY7D: rows with no load are left out of the estimate.
  CGNAM8: the Elements patch names rows after their ControlGroups, with a choice of one row per
  driver (Quantity 1) or one per type per hub. That choice lives in a "Copy Elements patch" dialog
  with a preview of the rows, and is remembered across sessions (`prefs.patchPerDriver`). Resume and
  the dialog were clicked through with no error. The crash screen now leads with "Send the report"
  whenever a companion answers; a forced crash posted `kind: crash` to a mocked companion. 341 tests green, build clean. Filing is unconfirmed, because Kaizen was disconnected.
- Estimate list redone (merged to `dev` in #10): one foldable line per type, a limit chip with a
  popup, rows with load and drive chips, and the working folded away. The engine returns `working` per
  line, and "Calculation looks wrong" sends it as `estimate`. Header redone as Erik's pick G: "Secondary
  Power Assessment", the result card left, and an assumptions panel right ("Keep separate" grid and
  "Driver type restrictions", each with an info popup).
- datajoin #19 live; a test report arrived (6ABJU2, resolved).
- Bridge live (see `dat_bridge/STATE.md`); Erik dropped the stale V1.11 overlay stash.
- GitHub: `dev` is the default branch; `main` is protected on the `test` check (admins exempt).
- "Report an issue" without report mode: a ⋮ on each assessment row (sends the row's loadings,
  not its location), the same item on every driver card, and a Report flag in Review changes that
  sends what the patch would change as refs and node keys (`patch`). Clicked through against the
  mock companion; one sent. 338 tests green. Seen, not fixed: a left-column driver's ⋮ menu opens
  under the tray.
- Actioned the self-host plan, taking §9's recommendations: nginx plus a datajoin gateway door (not
  a bridge service), a new private `dat_bridge`, its own `dat-autodeploy.timer`, Kaizen embed left on
  Pages, and overlay sync from `main` only. `dev` branch created and pushed. A report is sent only
  on a click, built from allowlists, with a preview of the payload. Builds carry PS&R-style names.
  Screenshots taken against a mock companion (`docs/companion.md`); Send round-tripped ("Sent QFFDRW").
  Not shot: the crash screen. 336 tests green.
- Auto-deploy brought in line with the PS&R tool: renamed `deploy.yml` → `pages.yml`, which now
  runs `npm test` before the build (test gates the deploy) and skips doc-only pushes via
  `paths-ignore`. Added `ci.yml` running test + build on every PR and non-`main` push, so `main`
  can be branch-protected on that check and a red suite is caught before merge, not by a failed
  deploy after it. 314 tests green locally. The embed env var and `main` as the branch are kept.
- Researched and planned self-hosting with a companion, a dev channel and n8n overlay sync
  (`SELFHOST_PLAN.md`). Findings:
  - The companion can't live at `./api/`, which is the embed entry. Use `./companion/`.
  - The gateway 404s `cf-ray` traffic, so browser reports need their own door and token.
  - Overlay drift is real: local V1.11 against live V1.14.

## 2026-10-21

- Rebased the two local record commits onto PRs #1–#3 and pushed (main was diverged 2/3). The
  uncommitted `sysex-overlay-DJ101681.sql` is untouched.

## 2026-09-17

- **Adopted the two-file record format** (`/srv/projects/FORMAT.md`). Added `CLAUDE.md`; this repo
  had none, though `README.md`, `ARCHITECTURE.md` and `EMBEDDING.md` were already strong — the gap
  was a single place stating the constraints and where things live, rather than a reader inferring
  them from three documents.
- **Deleted `ASSIGNMENT_UX_CHECKLIST.md`**, its content folded into the entries below. Every box in
  it was ticked, and it described a `validation.py` / `main.py` backend with a `POST /eligibility`
  endpoint — architecture this app no longer has, having become static and client-side. A finished
  work log kept next to the code reads like current design and actively misleads. This is exactly
  the state-vs-documentation split the format exists to enforce.
- **Deleted `.claude/RESUME.md`** — an auto-checkpoint from 2026-08-25 pointing at
  `refs/claude/checkpoint-0c16b623`, expired about two weeks later, for a session that lives on
  pathfinder. It was also why `.claude/` showed as untracked dirt in `git status`.
- Kept `REFRESH-catalogue.md` rather than folding it in, deviating from the plan: it is a durable
  how-to that would not need editing when any piece of work finishes, so by the format's own test it
  is documentation. It is linked from `CLAUDE.md`'s Map.

## 2026-09-16

- Keep the spacing layout, start it blank, and name a crash instead of blanking the screen.
- Shrink a bay under half a column and it merges into its neighbour.

## 2026-09-15

- Show what the space layout writes, scenario by scenario — `docs/hub-layout.md` with screenshots.
- Everything in the hub, a tray for what is not placed, and pieces as space groups.
- Draw a driver row with a `Quantity` as a stack, and break it apart into rows.
- Recreate the hub from the DB alone: sized spaces, driver parts, resizing on a snap. The space
  layout writes only Parameter Syntax, so another tool can draw the same hub from the DB alone.

## 2026-07-07 — workflow rounds 2 and 3

- Session autosave and resume via localStorage; the import screen offers Resume or Start fresh.
- Zone triage dashboard, sortable by problems / orphans / capacity / unassigned / name.
- Change ledger: Redo, plus per-row revert-to-baseline in Review.
- Global locate search — find any link or driver ref and jump to its zone.
- Multi-select bulk move: Ctrl/⌘-click toggles a selection set, best-fit by intersection.
- Cable-label config, tray drill-down filters, ordered zone colours, demo data and tutorial.
- Drag-drop import of both files at once, `detectKind` by header signature.
- 21 tests green.

## 2026-07-06 — assignment UX pass

- Reframed the UI as decide-support rather than record-keeping: surface the constraints that
  actually rule placements in or out, quiet the ones that do not.
- The insight that shaped it: for real data the decision is "same ControlGroup and fits the watts".
  CC/CV is a trivial eyeball, CV voltage is a no-op at 24 V throughout, CC current is unpopulated.
- Shipped: dim the impossible, ControlGroup as tray spine with place-group, fill-this-node, target
  count with forced-move badges, actionable-vs-expected warning split, provision links into a
  collapsed lane, and suggest-a-driver-to-add clustering orphans by fingerprint.
- Then implemented against a Python backend (`validation.py`, `main.py`, `POST /eligibility`). That
  backend was later removed when the app became static; the same logic now lives in `src/engine.js`
  and the tests were ported from pytest to `node --test`.

### 2026-11-17 — Tunable flags embedded (overlay V1.15)
- Embedded, no tunable/colour flag showed and channels weren't sized: the overlay's assessment had no ControlAddressCount or SecondaryPowerNodes columns, so `channelClass` was always null. V1.15 (DJ 101681 revision 102) sends `Unit_ControlAddressCount`, `SecondaryPowerNodes_+ve/-ve` and `MAX_SecondaryPowerNodes` from `#PositionTypes`, as DJ 100874 does. Not yet run live from here.
