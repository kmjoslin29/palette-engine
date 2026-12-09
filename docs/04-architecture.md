# 04 Architecture

## Shape

```
 build step (Python, run rarely)                      page (runs in the browser, no server)
 ───────────────────────────────                      ─────────────────────────────────────
 3 ICC profiles ──► build_luts.py ──► data/lut_*.json ─────────────┐
 (LittleCMS, double precision)                                      │
 lexicon/*.json ──► build_lexicon.py ──► data/lexicon.json ─────────┤
                                                                    ▼
 engine/*.js ──► esbuild ──► dist/engine.iife.js ──► make_page.mjs ──► dist/site/index.html + data/
 web/app.js, web/style.css ─────────────────────────────────────────────────┘
```

- The **build step** turns slow, exact things into data: the ICC transform becomes a 33×33×33 lookup table per print condition, and the reviewed lexicon becomes
  one JSON file. Rerun it only when a profile or the lexicon changes.
- The **engine** is plain ES modules with no browser dependencies, so the same code runs in Node (tests, the example build) and in the page (bundled with esbuild). The bundler replaces the `colorparsley` package, which `apca-w3` imports and which is AGPL-licensed, with `build/stubs/colorparsley-hex.js`; the engine only ever passes hex strings (see `docs/08-data-and-licences.md`).
  `@material/material-color-utilities` needs bundling because its files use extensionless imports.
- The **page** is one HTML file plus the three lookup tables fetched from `data/`. State lives in memory, is autosaved to browser storage, and can be saved
  to and reopened from a project file. There is no backend.

## Engine modules

| File | Module | Job |
| --- | --- | --- |
| `color.js` | M1 | Parse colors; OKLCH, Lab D50, hex; sRGB gamut test; CSS Color 4 gamut mapping (chroma reduced in OKLCH). The hub the others use |
| `lut.js` | M2 | Decode a lookup table; tetrahedral interpolation to CMYK and printed Lab; CMYK rounding and total ink |
| `gamut.js` | M3 | "P3 only" flag with the original kept; print-gamut flag (round-trip ΔE00 above 2.0) and the printable neighbor |
| `spot.js` | M4 | Parse pasted names and Lab values; score Coated and Uncoated by ΔE00; bands |
| `harmony.js` | M5 | Harmony lenses, candidates with contrast, CVD collapse and nearest text-safe lightness; advisory Ou & Luo score |
| `palette.js` | M6 | Tonal palettes (HCT), 29 light and dark roles (Material 3, 2021 tones), overrides, nearest passing tone fixes |
| `checks.js` | M7 | WCAG 2.2 contrast, role-pair matrix, APCA (advisory; names the `apca-w3` version it was built with), CVD simulation (Machado 2009), print ΔL* |
| `matcher.js` | M8 | Descriptor terms to ranked seed candidates |
| `de.js` | shared | The only ΔE2000 entry point; keeps Lab in D50 |
| `analyze.js` | glue | One call: screen record, print per profile, gamut flags |
| `project.js` | state | The single definition of project state (version 4: up to three colors per supporting tier, each existing color with an optional proposal and a choice, plus up to three brand neutrals, D47, and the client printer profile's details, with its file embedded in the project file as base64, D52; version 1 files are migrated on load and versions 2 and 3 open unchanged); the choice, proposal and neutral operations (`setChoice`, `setProposal`, `clearProposal`, `moveToNeutrals`, `restoreNeutral`, `remapTier`) so they are tested in the engine; strict validation and save/load of project files |
| `review.js` | review | The brand as entered against its proposals (D48): `reviewModel` (both palettes built without overrides; per-slot stats, closest color under each color-blind type, role previews, totals, strips, plain sentences), `distanceLabel`, `deBetween`. Read by the Checks step and `export/review-pdf.js` |
| `fix.js` | fix | `nearestFix(state, tier, i)` (D49): the closest color, hue within 15°, that keeps the color and its key role ΔE00 10 or more from the others under color-blind simulation; statuses fixed, partial, none, clear, neutral. Uses `keyRoleOf` and `hexFromHct` from `palette.js` |
| `export/*` | exports | One shared model feeds every exporter (see [05](05-exports.md)) |

## Rules every module follows

1. Never call culori's `differenceCiede2000` directly (it converts to D65 first, up to 26 ΔE00 error on D50 input). Use `de00` from `de.js`. The one place
   D65 appears is the Ou et al. 2004 color-emotion models, because that is how they were measured.
2. Lab is D50 everywhere else.
3. WCAG 2.2 is the pass/fail gate. APCA is advisory, web only, never in print.
4. Color-blind simulation is Machado et al. 2009 at full severity; pairs closer than ΔE2000 10 collapse.
5. Rounding at the boundary: CMYK to whole percent, ΔE00 to one decimal, OKLCH to L 2 / C 3 / h whole degrees, contrast to two decimals.
6. Accessibility never silently re-ranks or removes a suggestion. Filters are the designer's choice and list what they hide.
7. Everything a designer types is placed with `textContent`, never as HTML.

## The page

| Step | What it holds |
| --- | --- |
| Seed | Color entry, descriptor words and seed candidates, or a whole existing palette (up to seven colors) |
| Analyze | Every color at a glance when there is more than one; screen values, print per profile with gamut flags, the spot scorer for the chosen color |
| Supporting colors | Harmony lenses (a radio list), filters, up to three secondary and three tertiary slots, where picks go (a radio list), harmonize per extended color; on an existing color, the proposal beside it with an Existing / Proposal segmented switch, and Suggest a fix for color-blind views (D49); the neutral flag and the Brand neutrals group |
| Palette and roles | Light and dark roles from the colors in use, overrides, role-pair table with fixes and accepted-failure notes; a role group built from a proposal is tagged with the color it replaces |
| Checks | When any slot has a proposal, first "Brand as entered against the proposals" (D48); then WCAG summary, color-blind views, APCA, print legibility, color origins |
| Export | "What will export" summary (kept, replaced, added, brand neutrals, proposals not used), the Palette review (PDF) under "Before you choose" when a proposal exists (D48), seven outputs, "download all", project file save and open |

Interface mechanics follow Material Design 3 (values taken from the Material Web 2.5.0 tokens): 48px touch targets, 40px buttons, 32px chips, 48px tabs with a 3px
indicator, a 52×32 switch, state layers 8% hover and 10% focus and pressed (12% on chips, switches and tabs), a 3px focus ring with a 2px offset, 38% for disabled.
Choice controls follow the m3.material.io guidelines, read in the Claude app's browser on 2026-11-17: segmented buttons hold 2 to 5 options and, past five, chips are the suggested control; a single-select chip set is an alternative to segmented buttons, but all chip sets on one page should be either single-select or multi-select; radio buttons are listed vertically, one option always selected, with a 20dp icon, 40dp state layer and 48dp target, recommended for five or fewer options. So the Analyze color switcher (up to seven colors) is a single-select chip set, the only chip set on that step, and on Supporting colors the Lens and Send picks to choices are stacked radio lists, leaving Show only (multi-select) as that step's one chip set. One intentional deviation: Lens has six options and Send picks to can reach six, against the radio guidance of five or fewer; Kwade chose visible radio lists over dropdown menus (2026-11-17) so every lens and its evidence tag stays in view.
The Existing / Proposal switch is a two-option segmented button (M3: 2 to 5 options, one selected), with focus kept on the chosen segment after the page re-renders.
The client printer controls (D52) reuse existing parts: Add or Replace client profile is an outlined button and Remove client profile a text button (40px tall, 48px target); the ink limit is a text field with supporting text that an error message replaces; the client's condition is a one-segment group under the region groups. A single segment is a deviation from the 2 to 5 options above, kept because the print choice is already split into region groups that act as one single-select set (exactly one button pressed across them); the guidelines were not re-read for this, since the site cannot be read by the session's fetch tool.
Intentional deviations: field labels sit above the field instead of floating in the outline; the tab bar is used as a wizard stepper with a done mark; the visual
design is Kwade's, not Material's.

## Data flow for one color

hex or words → **M1/M8** normalize → Lab D50, OKLCH → **M2** CMYK and printed Lab per profile → **M3** gamut flags → **M4** spot scores → **M6** tonal palette and roles →
**M7** checks → export model → files.
