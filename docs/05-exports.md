# 05 Exports

Every output is built from one export model (`engine/export/model.js`), so a value, a rationale or an accepted-failure note is identical wherever it appears.
Each format is parsed back by a reader that shares no code with the writer, in the tests.

| Output (label in the page) | File | What it is |
| --- | --- | --- |
| Design tokens (JSON) | `<name>-design-tokens.json` | Default. `color.<palette>.<tone>` with hex-string `$value` and `$type: color`; light roles under `color.role`; a `color-dark` group; `$themes`. Print and spot data under `$extensions.com.kwadejoslin.palette` |
| Design tokens (W3C standard) | `<name>.w3c.tokens.json` | The same tree in DTCG 2025.10: `$value` is `{ colorSpace, components, hex }`. No `$version` or `$themes` (the format leaves modes to its resolver module) |
| Website colors (CSS) | `<name>-colors.css` | `--color-<palette>-<tone>`, `--color-brand-<slot>`, `--color-role-<name>`. Light on `:root`; dark under `prefers-color-scheme` and `[data-theme="dark"]`; OKLCH in a comment after each value |
| Color specification (text) | `<name>-color-spec.md` | Per-color values, CMYK for all six print conditions (with their regions) and gamut flags, spot matches, contrast, evidence tier, rationale, locks and accepted failures |
| Adobe swatches (.ase) | `<name>.ase` | Groups: Screen RGB; Print GRACoL coated CMYK; Print uncoated CMYK; Spot approximations (Lab, named e.g. "185 C (approx.)"). Optional: the 84 tonal-palette colors |
| Brand color sheet (PDF) | `<name>-color-spec-sheet.pdf` | US Letter: summary, one page per color, roles, role-pair checks. Footer states profile, intent and that swatches are not proofs |
| Palette review (PDF) | `<name>-palette-review.pdf` | Offered only when a supporting color has a proposal (D48). US Letter: what changes (the brand as entered against the proposals), the palette in typical vision and three color-blind simulations, one page per proposal with a decision box, and how to read it. Every page says "Review draft, not final colors". Never blocked by WCAG failures and not part of "Download all" |
| Save or open project | `<name>.palette-project.json` | Everything chosen, so work is not tied to one browser, including a client printer profile embedded as base64 (version 4, D52). Loading validates strictly and refuses a bad file with reasons. Opening is offered on the Seed step as well as on the Export step, so a saved project can be the starting point |

"Download all" gives one `<name>-color-files.zip` with the seven files and a `README.txt`. `<name>` comes from the project name, reduced to `a–z 0–9 -`.

## Rules

- **Extended colors (D44).** Secondary 2–3 and Tertiary 2–3 appear in every format: brand tokens (`secondary2` … `tertiary3`), a tonal palette each, four roles each in light and dark (`secondary2`, `onSecondary2`, `secondary2Container`, `onSecondary2Container`; CSS `--color-role-on-secondary2-container`), a section in the Markdown spec, a page of extended roles in the PDF, and the ASE swatches (and tone swatches when asked). A project with one secondary and one tertiary exports exactly as before.
- **Existing colors and proposals (D47).** Every format uses the side in use for each slot. When a proposal is in use, the Forge and W3C token files add `replaces: "#rrggbb"` (the existing hex) to that brand token's extension record, the Markdown spec adds a **Replaces** line with the ΔE00 between them, and the PDF names it under the color's title. CSS and ASE carry only the color in use. A project with no proposals in use exports byte-identically to before.
- **Suggested fixes (D49).** A fix chosen as a proposal exports like any other proposal; its origin is `fix`, the tokens' evidence says how it was found, and the Markdown spec and PDF say "the nearest fix for color-blind views".
- **The client's condition (D52).** When the project has a client printer profile, every format adds it after the six built-in conditions, named "<profile name> (client's condition)" in the region "Client's printer": its CMYK, total ink and gamut per color in the Markdown spec, the brand color sheet and both token files (`"condition": "client"` and how it was converted, directly with LittleCMS rather than from a table), a comment line in the CSS, a fourth ASE group "Print <name> CMYK (client)" after the two GRACoL groups, and in the palette review a CMYK line per color, a gamut row and a sentence when a color is outside it. An estimated ink limit reads "of about N% (estimated from the profile)"; a limit the printer states reads as a plain limit. The project file (version 4) carries the profile itself, about 3 to 12 MB. Without a client profile every file is byte-identical to before.
- **Brand neutrals (D47).** Each neutral is a brand token (`brand.neutral1` …, with `brandNeutral: { tone, rolesFrom: "seed" }` in its extension record), a `--color-brand-neutral1` CSS variable, a swatch after the brand colors in each ASE group, a Brand neutrals table in the Markdown spec and the PDF. Neutrals get no tonal palette or roles: the neutral roles come from the seed.
- **Blocked by accessibility.** All outputs except the project file and the palette review are blocked while any WCAG AA role-pair failure has neither a fix nor an accepted note.
- **Notes travel.** Every rationale, lock and accepted-failure note appears in the Markdown spec and the PDF, and in the token files' extension data.
- **Nothing hidden.** A note that no longer matches a failing pair (because a color changed) is kept and marked stale rather than deleted.
- **Duplicate color names** are disambiguated in the outputs.
- Forge's old bare `$extensions.cmyk` key is deliberately not written; print data sits under the namespaced extension.

## Known limits

| Limit | Detail |
| --- | --- |
| **ASE untested in Adobe apps** | Written to the community-documented format (big-endian blocks, models RGB, CMYK, LAB, Gray). Checked by three independent readers and a third-party sample, never opened in Illustrator or InDesign. The page says so, and a flag in `web/app.js` (`ASE_TESTED_IN_ADOBE`) drives that notice |
| No ICC profile in the ASE | The file stores plain values. Set the CMYK working space to the profile named in each group |
| SWOP and the European conditions not in the ASE | The spec lists two print groups (GRACoL coated and uncoated). The spec text, spec sheet and token files carry all six, with their regions. Adding the two PSO groups would be an option (D38) |
| Spot group is conditional | Present only when the designer pasted spot values, and only entries within ΔE00 5 |
| Viewer saves allow-listed types | In the claude.ai viewer `.css` and `.ase` are saved inside a `.zip`. Local use and the browser fallback keep native names |
| PDF uses standard fonts | Characters outside WinAnsi become "?" and are reported; Δ, arrows, ≥, ≤ and ✓ are transliterated. Print swatches are drawn as the printable neighbor's RGB |
| Tokens Studio import | The DTCG file follows the 2025.10 specification. Kwade imported it into Tokens Studio in Figma on 2026-09-29 without problems (only that was observed) |
