# Palette Engine C53 probe: the client printer profile (2026-12-08)

Opus, 2026-12-08, run on the public repository at 1b6817f (pe-update71) with the six reference ICC profiles listed in [`profiles/README.md`](../profiles/README.md). No real client profile was available (Kwade has none); the six reference profiles and made-up bad files stood in. This record is the basis for D52 (pe-update72 and 73). Copied from the maintainer's project notes on 2026-12-08, unchanged apart from this line and the one above.

## Results

| # | Question | Result |
| --- | --- | --- |
| 1 | Library and license | **lcms-wasm 1.0.5** (npm, mattdesl), MIT, LittleCMS 2.16 (`LCMS_VERSION 2160`), built from `Little-CMS/src` only, so no GPL plugins. wasm 315,910 B (114,690 gzip) plus JS about 15 KB gzip. Rejected: @kittl/little-cms 1.0.3 (MIT, but no `cmsCreateLab4Profile` and no repository listed), jsColorEngine 1.7.3 (MPL-2.0). |
| 1a | Wrapper quirk | Its `cmsDoTransform` maps byte width 0 (lcms "double") to 4 and only handles Float32, so its `TYPE_*_DBL` constants misread data. Use FLT formats built by hand: `(1<<22) \| (space<<16) \| (ch<<3) \| 4` (RGB 4, CMYK 6, Lab 10). Float32 is far finer than ΔE00 needs. |
| 2 | Loads on a static host | Chrome, plain static server, dynamic `import('./lcms.js')` with `locateFile` pointing at `lcms.wasm`: 29 ms to load, 93 ms to load, open GRACoL and convert. #1F5FA8 → 90/61/0/0, identical to the engine's GRACoL table. Fetch it only when a client profile is added. |
| 3 | Accuracy, 11,000 colors × 6 profiles | Against native LittleCMS 2.14 via `build/lcms.py` (same transforms as `build_luts.py`: relative + BPC for CMYK, no-BPC round trip, NOOPTIMIZE): CMYK and printed Lab identical to 4 decimals; round trip max ΔE00 0.0048. Against the engine's 33³ tables: printed Lab ΔE00 p95 0.14, max 0.99; CMYK p95 0.43 to 0.57 points, max 1.9 to 3.3 points (the tables' interpolation, within their target). Speed: init 9 ms, open 11 to 63 ms, 44,000 conversions 14 to 52 ms. |
| 4 | Wrong files | A header check before the library (size field equals file length, `acsp` at byte 36, major version 2 or 4, class `prtr`, data space `CMYK`) then open, transform and a white/black sanity check refused all seven test files with plain reasons: monitor sRGB, RGB printer, device link, iccMAX v5, truncated, random bytes, JPEG. All six reference profiles pass (three v2, three v4). |
| 4a | Corruption inside a valid file | No crash on six internally corrupted copies. Four gave identical colors (damage in tags the engine doesn't use); two threw errors (caught). The v4 Profile ID (MD5 over the file with bytes 44-47, 64-67 and 84-99 zeroed) caught all six. Five of the six reference profiles carry an ID; the FOGRA39 file (v2.1) doesn't. A round-trip sanity test was rejected: good profiles already show ΔE00 4 to 8 there. |
| 5 | Storage | Chrome localStorage holds about 5,214,843 characters per origin. As base64, GRACoL CRPC6 is 4.6 M characters and the FOGRA39 file 11.5 M, so the profile cannot live in the page's current localStorage save. IndexedDB took a 12 MB blob (quota about 10.7 GB here). Plan: profile bytes in IndexedDB, state keeps name, size and SHA-256. |
| 6 | Ink limit | Most profiles state none. Max C+M+Y+K over a Lab grid (L 0-100 step 2, a and b ±128 step 8) through the perceptual BToA: 320.0, 299.9, 279.9, 301.3, 298.9, 260.7 against the published 320, 300, 280, 300, 300, 260 (within 1.3). The relative-intent grid read up to 3.2 high. The highest total any sRGB color reaches reads low (274.2 for CRPC3). |

## Kwade's choices (2026-12-08)

- Earlier the same day: the profile is saved with the project, and its results appear in the exports and the palette review PDF, labeled with the profile's own name as the client's condition.
- **Project file:** one JSON file with the profile embedded as base64 (project file version 4), about 3 to 12 MB with a profile.
- **Ink limit:** show the estimate ("about 320%, estimated from the profile", low confidence) with a field for the limit the printer states, which replaces it.
- **Fingerprint:** refuse a v4 profile whose Profile ID doesn't match; ask for a fresh copy.

## Build split

- pe-update72: engine and page. Vendored lcms-wasm (MIT notice), the profile check, IndexedDB storage, a "Client" condition beside the six (relative colorimetric with BPC, as the tables), live values in Analyze and Checks, the ink-limit estimate and field.
- pe-update73: project file version 4 with the embedded profile, and the client condition in every export and the review PDF.

## Not tested

A real printer's profile (none available); Safari and Firefox (Chrome only here); GitHub Pages' actual MIME type for `.wasm` (check on the first deploy).
