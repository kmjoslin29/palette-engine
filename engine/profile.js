// Palette Engine — the client printer profile (D52, C53).
// A client's own ICC output profile becomes a seventh print condition, converted in the page by LittleCMS compiled to
// WebAssembly (vendor/lcms-wasm). The six lookup tables stay the default and the reference; this condition is labeled with
// the profile's own name as the client's condition.
//
// This module never loads the library. The page loads it only when a profile is added and passes the instance in, so the
// engine bundle and the six built-in conditions do not depend on it. Transforms match build/build_luts.py: sRGB to CMYK
// relative colorimetric with black point compensation, CMYK to Lab D50 for the printed color, and the gamut round trip
// Lab to CMYK to Lab without black point compensation. No optimization, Float32 values (far finer than ΔE00 needs).
//
// The wrapper's own TYPE_*_DBL constants misread data (its cmsDoTransform treats byte width 0 as Float32), so the formats
// are built by hand here: FLOAT_SH(1) | COLORSPACE_SH | CHANNELS_SH | BYTES_SH(4).

export const CLIENT_ID = 'client';
/**
 * Larger than any press profile seen (the FOGRA39 file is about 8.6 MB); a file over this is refused before the library sees it.
 * It also keeps under the library's 15 MB stack: lcms-wasm copies the file onto that stack to open it, and a 20 MB file overflowed it
 * and left the instance unusable (found 2026-12-08). openClientProfile marks any thrown error `fatal` so the page can start a fresh instance.
 */
export const MAX_PROFILE_BYTES = 14 * 1024 * 1024;
/** Lab grid for the ink-limit estimate: L 0 to 100 in steps of 2, a and b −128 to 128 in steps of 8 (55,539 points). */
export const INK_GRID = { lStep: 2, abStep: 8, abMax: 128 };

const fmt = (space, ch) => (1 << 22) | (space << 16) | (ch << 3) | 4;
const RGB_FLT = fmt(4, 3), CMYK_FLT = fmt(6, 4), LAB_FLT = fmt(10, 3);
const INTENT_PERCEPTUAL = 0, INTENT_RELATIVE = 1;
const FLAG_NOOPTIMIZE = 0x0100, FLAG_BPC = 0x2000;
const INFO_DESCRIPTION = 0;

const sig = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const toHex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');

const ASK_FRESH = 'Ask the printer for a fresh copy.';
const CLASS_NAMES = {
  mntr: 'a display (monitor) profile', scnr: 'an input (scanner or camera) profile', link: 'a device link, which joins two conditions rather than describing one',
  spac: 'a color space profile', abst: 'an abstract profile', nmcl: 'a named color profile',
};

// --- MD5 (RFC 1321), for the version 4 Profile ID. WebCrypto has no MD5, so it is written out here; test_profile checks it against Node's.
const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
export function md5(bytes) {
  const len = bytes.length, padded = ((len + 8) >> 6) + 1 << 6;
  const m = new Uint8Array(padded); m.set(bytes); m[len] = 0x80;
  const bits = len * 8; const dv = new DataView(m.buffer);
  dv.setUint32(padded - 8, bits >>> 0, true); dv.setUint32(padded - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const w = new Uint32Array(16);
  for (let off = 0; off < padded; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const s = MD5_S[(i >> 4) * 4 + (i % 4)];
      const t = (a + f + MD5_K[i] + w[g]) >>> 0;
      a = d; d = c; c = b; b = (b + ((t << s) | (t >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16); const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((x, i) => ov.setUint32(i * 4, x, true));
  return out;
}

/** The Profile ID the file should carry (ICC.1:2010 7.2.18): MD5 of the whole file with the flags, rendering intent and ID fields zeroed. */
export function computeProfileId(bytes) {
  const c = new Uint8Array(bytes);
  c.fill(0, 44, 48); c.fill(0, 64, 68); c.fill(0, 84, 100);
  return toHex(md5(c));
}

/** SHA-256 as lowercase hex (WebCrypto; Node 20 and every current browser have it). */
export async function sha256Hex(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return toHex(new Uint8Array(d));
}

/**
 * Read and check the 128-byte header before the library sees the file. Returns { ok, reason, info }.
 * Checks, in order: an ICC signature ('acsp' at byte 36), the size field against the file length, major version 2 or 4,
 * the output (printer) class, CMYK data, a Lab or XYZ connection space, a tag table that fits, and for version 4 a
 * Profile ID that matches the contents when one is present (Kwade, 2026-12-08: refuse a mismatch, ask for a fresh copy).
 */
export function checkProfileFile(bytes) {
  const refuse = (reason, info = null) => ({ ok: false, reason, info });
  if (!(bytes instanceof Uint8Array)) return refuse('The file could not be read.');
  if (bytes.length > MAX_PROFILE_BYTES) return refuse(`The file is ${(bytes.length / 1048576).toFixed(1)} MB, larger than any press profile this tool expects (${MAX_PROFILE_BYTES / 1048576} MB). Check that it is the printer's profile.`);
  if (bytes.length < 132 || sig(bytes, 36) !== 'acsp') return refuse("This file is not an ICC color profile. A printer's profile is a file ending in .icc or .icm.");
  const size = u32(bytes, 0), major = bytes[8], minor = bytes[9] >> 4, bugfix = bytes[9] & 15;
  const info = { size: bytes.length, version: `${major}.${minor}${bugfix ? `.${bugfix}` : ''}`, major, cls: sig(bytes, 12), space: sig(bytes, 16).trim(), pcs: sig(bytes, 20).trim(), profileId: toHex(bytes.subarray(84, 100)), idCheck: 'not checked' };
  if (size > bytes.length) return refuse(`The file is shorter than its header says (${bytes.length.toLocaleString('en-US')} of ${size.toLocaleString('en-US')} bytes), so it is incomplete, perhaps from a download that stopped early. ${ASK_FRESH}`, info);
  if (size !== bytes.length) return refuse(`The file is longer than its header says (${bytes.length.toLocaleString('en-US')} bytes, header ${size.toLocaleString('en-US')}), so it may have been changed or joined to something else. ${ASK_FRESH}`, info);
  if (major === 5) return refuse('This is an iccMAX (version 5) profile. This tool reads version 2 and version 4 profiles, which is what press profiles are almost always made as. Ask the printer for a version 2 or 4 profile.', info);
  if (major !== 2 && major !== 4) return refuse(`The header gives version ${major}, which is not an ICC version this tool reads (2 or 4). The file may be damaged. ${ASK_FRESH}`, info);
  if (info.cls !== 'prtr') return refuse(`This is ${CLASS_NAMES[info.cls] || `a profile of class "${info.cls.trim()}"`}, not a printer's output profile. Ask the printer for the profile of their press and paper.`, info);
  if (info.space !== 'CMYK') return refuse(info.space === 'RGB' ? 'This is an RGB printer profile (the kind made for desktop and photo printers that take RGB). This tool needs a CMYK press profile.' : `This printer profile is for ${info.space} data, not CMYK. This tool reads four-color CMYK press profiles.`, info);
  if (info.pcs !== 'Lab' && info.pcs !== 'XYZ') return refuse(`The header's connection space ("${info.pcs}") is neither Lab nor XYZ, so the file is damaged or not a standard profile. ${ASK_FRESH}`, info);
  const tags = u32(bytes, 128);
  if (tags === 0 || 132 + tags * 12 > bytes.length) return refuse(`The profile's table of contents does not fit in the file, so the file is damaged. ${ASK_FRESH}`, info);
  if (major === 4) {
    if (/^0+$/.test(info.profileId)) info.idCheck = 'absent';
    else if (computeProfileId(bytes) === info.profileId) info.idCheck = 'match';
    else return refuse(`The profile's own fingerprint (its Profile ID) does not match its contents, so the file was changed or damaged after it was made. ${ASK_FRESH}`, { ...info, idCheck: 'mismatch' });
  }
  return { ok: true, reason: null, info };
}

/** Bytes to base64, in chunks so a 14 MB profile does not overflow the argument list. */
export function bytesToBase64(bytes) {
  let s = ''; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
/** Base64 to bytes; null when the text is not base64. */
export function base64ToBytes(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  let bin; try { bin = atob(text); } catch (e) { return null; }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Round an ink total to the nearest 5%, the precision the estimate is shown at. */
export const roundInk = (x) => Math.round(x / 5) * 5;

/**
 * Estimate the total ink limit a profile was built for: the highest C+M+Y+K its perceptual table (B2A0) gives over a Lab grid.
 * On the six reference profiles this gave 320.0, 299.9, 279.9, 301.3, 298.9 and 260.7 against the published 320, 300, 280, 300,
 * 300 and 260 (C53 probe, 2026-12-08). Low confidence: a profile can limit ink in ways a grid does not reach.
 */
export function estimateInkLimit(lcms, hProfile) {
  const { lStep, abStep, abMax } = INK_GRID;
  const pts = [];
  for (let L = 0; L <= 100; L += lStep) for (let a = -abMax; a <= abMax; a += abStep) for (let b = -abMax; b <= abMax; b += abStep) pts.push(L, a, b);
  const lab = lcms.cmsCreateLab4Profile(null);
  const x = lcms.cmsCreateTransform(lab, LAB_FLT, hProfile, CMYK_FLT, INTENT_PERCEPTUAL, FLAG_NOOPTIMIZE);
  try {
    if (!x) return null;
    const out = lcms.cmsDoTransform(x, new Float32Array(pts), pts.length / 3);
    let max = 0;
    for (let i = 0; i < out.length; i += 4) { const t = out[i] + out[i + 1] + out[i + 2] + out[i + 3]; if (t > max) max = t; }
    return Number.isFinite(max) && max > 0 ? { max: Math.round(max * 10) / 10, rounded: roundInk(max) } : null;
  } finally { if (x) lcms.cmsDeleteTransform(x); lcms.cmsCloseProfile(lab); }
}

/** A stated limit typed by the person: a whole percent from 100 to 400. Returns { ok, value } or { ok: false, reason }. */
export function parseStatedLimit(text) {
  const t = String(text ?? '').trim().replace(/%$/, '').trim();
  if (t === '') return { ok: true, value: null };
  if (!/^\d{3}$/.test(t)) return { ok: false, reason: 'Enter the limit as a whole percent, for example 300.' };
  const v = Number(t);
  if (v < 100 || v > 400) return { ok: false, reason: 'Press ink limits fall between 100% and 400%. Check the number with the printer.' };
  return { ok: true, value: v };
}

/**
 * Open a client profile that passed checkProfileFile and build its print condition.
 * Returns { ok: false, reason } or { ok: true, condition }. The condition has the shape of a decoded lookup table
 * (id, label, tacLimit) plus convert(rgb01) → { cmyk, printLab, rtLab }, which lut.js#lookup uses in place of a table,
 * so analyze(), the gamut flag and every reader of print values treat it like the six. close() frees the library's memory.
 * opts: fileName (used when the profile has no description), statedLimit (a number or null), sha256.
 */
export function openClientProfile(lcms, bytes, opts = {}) {
  const head = checkProfileFile(bytes);
  if (!head.ok) return { ok: false, reason: head.reason };
  let h = 0; const xs = []; let srgb = 0, lab = 0;
  const cleanup = () => { for (const x of xs) if (x) lcms.cmsDeleteTransform(x); for (const p of [h, srgb, lab]) if (p) lcms.cmsCloseProfile(p); };
  try {
    h = lcms.cmsOpenProfileFromMem(bytes, bytes.length);
    if (!h) return { ok: false, reason: `LittleCMS could not read the profile's contents, so the file is damaged. ${ASK_FRESH}` };
    srgb = lcms.cmsCreate_sRGBProfile(); lab = lcms.cmsCreateLab4Profile(null);
    const make = (src, sf, dst, df, bpc) => { const x = lcms.cmsCreateTransform(src, sf, dst, df, INTENT_RELATIVE, FLAG_NOOPTIMIZE | (bpc ? FLAG_BPC : 0)); xs.push(x); return x; };
    const rgbToCmyk = make(srgb, RGB_FLT, h, CMYK_FLT, true);
    const cmykToLab = make(h, CMYK_FLT, lab, LAB_FLT, false);
    const rgbToLab = make(srgb, RGB_FLT, lab, LAB_FLT, false);
    const labToCmyk = make(lab, LAB_FLT, h, CMYK_FLT, false);
    if (xs.some((x) => !x)) { cleanup(); return { ok: false, reason: `The profile opened, but LittleCMS could not build a conversion from it (it may lack the tables a press profile needs). ${ASK_FRESH}` }; }
    const raw = (rgb) => {
      const cmyk = Array.from(lcms.cmsDoTransform(rgbToCmyk, new Float32Array(rgb), 1));
      const printLab = Array.from(lcms.cmsDoTransform(cmykToLab, new Float32Array(cmyk), 1));
      const src = lcms.cmsDoTransform(rgbToLab, new Float32Array(rgb), 1);
      const rtLab = Array.from(lcms.cmsDoTransform(cmykToLab, lcms.cmsDoTransform(labToCmyk, src, 1), 1));
      return { cmyk, printLab, rtLab };
    };
    // Sanity: paper white takes no ink, and black is dark with plenty of ink. A file that fails this converts nonsense.
    const w = raw([1, 1, 1]), k = raw([0, 0, 0]);
    const all = [...w.cmyk, ...w.printLab, ...w.rtLab, ...k.cmyk, ...k.printLab, ...k.rtLab];
    const total = (c) => c[0] + c[1] + c[2] + c[3];
    if (!all.every(Number.isFinite) || total(w.cmyk) > 2 || w.printLab[0] < 70 || k.printLab[0] > 45 || total(k.cmyk) < 150) {
      cleanup();
      return { ok: false, reason: `The profile converts white or black to values no press would use (white ${w.cmyk.map(Math.round).join('/')}, black ${k.cmyk.map(Math.round).join('/')}), so it is damaged or not a press profile. ${ASK_FRESH}` };
    }
    const estimate = estimateInkLimit(lcms, h);
    let desc = '';
    try { desc = lcms.cmsGetProfileInfoASCII(h, INFO_DESCRIPTION, 'en', 'US') || ''; } catch (e) { desc = ''; }
    const name = (desc.replace(/[\u0000-\u001f]/g, '').trim() || String(opts.fileName || '').replace(/\.(icc|icm)$/i, '').trim() || 'Client profile').slice(0, 80);
    const stated = opts.statedLimit == null ? null : opts.statedLimit;
    const cache = new Map();
    const condition = {
      id: CLIENT_ID, label: name, short: name, client: true, n: null,
      tacLimit: stated ?? (estimate ? estimate.rounded : null), limitEstimated: stated == null && !!estimate,
      estimate, statedLimit: stated, profileSha256: opts.sha256 || null,
      info: { ...head.info, name, whiteCmyk: w.cmyk, blackCmyk: k.cmyk, blackLab: k.printLab },
      convert(rgb01) {
        const key = rgb01.map((c) => Math.min(Math.max(c, 0), 1).toFixed(6)).join(',');
        let r = cache.get(key);
        if (!r) { r = raw(rgb01.map((c) => Math.min(Math.max(c, 0), 1))); if (cache.size > 4096) cache.clear(); cache.set(key, r); }
        return { cmyk: r.cmyk.slice(), printLab: r.printLab.slice(), rtLab: r.rtLab.slice() };
      },
      /** A new condition sharing this one's conversions, with another stated limit (null returns to the estimate). */
      withStatedLimit(v) { const c = Object.create(this); c.statedLimit = v; c.tacLimit = v ?? (estimate ? estimate.rounded : null); c.limitEstimated = v == null && !!estimate; return c; },
      close() { cache.clear(); cleanup(); },
    };
    return { ok: true, condition };
  } catch (e) {
    cleanup();
    return { ok: false, fatal: true, reason: `The profile could not be converted (${String(e && e.message || e).slice(0, 120)}), so the file is damaged or of a kind this tool does not read. ${ASK_FRESH}` };
  }
}

/** The built-in condition whose table was computed from exactly this file, if any (by SHA-256). */
export function builtInMatch(sha256, luts) {
  if (!sha256) return null;
  return Object.values(luts || {}).find((l) => l && l.profileSha256 === sha256) || null;
}
