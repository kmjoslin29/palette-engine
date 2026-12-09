# lcms-wasm (vendored)

LittleCMS compiled to WebAssembly, used only for a client's own printer profile (D52, TO-CONFIRM C53). The page fetches these two
files only when a client profile is added, or when one saved in the browser is restored; the six built-in print conditions never use them.

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `lcms.js` | 67,586 | `1a5c8f81186211856ba7c5d6841e35fe3fa901b857a247f72318e1652c5e1cec` |
| `lcms.wasm` | 315,910 (114,690 gzipped) | `dbcbee3fb3a49459a60bb6b29d6ab25fe7c219b0cc0c2b9579c0cc78f7390ddd` |

- **Package:** `lcms-wasm` 1.0.5 on npm (https://www.npmjs.com/package/lcms-wasm), by Matt DesLauriers, MIT License (`LICENSE-lcms-wasm.md`).
  Both files are `dist/lcms.js` and `dist/lcms.wasm` from the npm tarball, unchanged. They are identical to the same files in
  https://github.com/mattdesl/lcms-wasm at commit 762214c (the package's `gitHead`), checked 2026-12-08.
- **Library inside:** LittleCMS 2.16 (`LCMS_VERSION 2160`), by Marti Maria Saguer, MIT License (`LICENSE-Little-CMS.txt`, the 2.16 release's
  license text). The package builds it from the submodule `Little-CMS` at commit c2a5401, from `Little-CMS/src/*.c` only (`build.sh`), so
  none of the GPL plugins in `Little-CMS/plugins/` are included.
- **Why vendored and not an npm dependency:** the page is built for static hosts and the files must be served next to it; keeping them
  in the repository makes what is served exactly what was checked. `engine/test_profile.mjs` fails if either file stops matching the
  hashes above, and `build/make_page.mjs` copies all four files here into `lib/` of each built page.
- **A quirk of the wrapper:** its `cmsDoTransform` treats a byte width of 0 (LittleCMS "double") as 4 and handles only Float32, so its
  `TYPE_*_DBL` constants misread data. `engine/profile.js` builds Float32 formats by hand instead.

To upgrade: replace both files from a newer release, read its license and build script (no GPL plugins), update the table above, and
run `npm test` with the real profiles in `profiles/` so the accuracy checks in `engine/test_profile.mjs` run too.
