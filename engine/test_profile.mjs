// D52: the client printer profile. The header check and the Profile ID run on made-up files, so they always run. The vendored
// LittleCMS is checked byte for byte against vendor/lcms-wasm/README.md and loaded in Node. Accuracy against the six lookup tables
// needs the real profile files (not stored in this repository): put them in profiles/ or set PE_ICC_DIR; each one missing is a SKIP line.
// Run after: node build/bundle.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as PE from '../dist/engine.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0, skips = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  ' + String(detail).slice(0, 300) : ''}`); if (!ok) fails++; };
const skip = (name) => { console.log(`SKIP  ${name}`); skips++; };

// ---- MD5 against Node's -------------------------------------------------------------------------------------------------
{
  let bad = 0; const lens = [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 4096, 100003];
  for (const n of lens) { const b = crypto.randomBytes(n); if (Buffer.from(PE.md5(new Uint8Array(b))).toString('hex') !== crypto.createHash('md5').update(b).digest('hex')) bad++; }
  check(`md5 equals Node's on ${lens.length} lengths, padding edges included`, bad === 0, `${bad} differ`);
  check('md5 of "abc" is the RFC 1321 value', Buffer.from(PE.md5(new TextEncoder().encode('abc'))).toString('hex') === '900150983cd24fb0d6963f7d28e17f72');
}

// ---- made-up profiles for the header check ------------------------------------------------------------------------------
/** A file with a valid-looking ICC header and `tags` empty tag entries; the body is random unless `body` is given. */
function fakeProfile({ size = 2048, version = [4, 0x30], cls = 'prtr', space = 'CMYK', pcs = 'Lab ', tags = 3, sizeField = null, withId = false, magic = 'acsp' } = {}) {
  const b = new Uint8Array(size); crypto.randomFillSync(b);
  const put = (o, s) => { for (let i = 0; i < 4; i++) b[o + i] = s.charCodeAt(i); };
  new DataView(b.buffer).setUint32(0, sizeField ?? size); b[8] = version[0]; b[9] = version[1]; b[10] = 0; b[11] = 0;
  put(12, cls); put(16, space.padEnd(4)); put(20, pcs.padEnd(4)); put(36, magic);
  b.fill(0, 84, 100); new DataView(b.buffer).setUint32(128, tags);
  if (withId) { const id = PE.computeProfileId(b); for (let i = 0; i < 16; i++) b[84 + i] = parseInt(id.slice(i * 2, i * 2 + 2), 16); }
  return b;
}
const reasonOf = (bytes) => PE.checkProfileFile(bytes).reason || '';
{
  const jpeg = new Uint8Array(4096); jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  check('a JPEG is refused: not an ICC profile', /not an ICC color profile/.test(reasonOf(jpeg)));
  check('random bytes are refused: not an ICC profile', /not an ICC color profile/.test(reasonOf(new Uint8Array(crypto.randomBytes(5000)))));
  check('a file too short for a header is refused', /not an ICC color profile/.test(reasonOf(new Uint8Array(100))));
  check('a truncated file is refused, saying it is shorter than its header says', /shorter than its header says/.test(reasonOf(fakeProfile({ sizeField: 4096 }))));
  check('a file longer than its size field is refused', /longer than its header says/.test(reasonOf(fakeProfile({ sizeField: 1024 }))));
  check('an iccMAX (version 5) profile is refused, asking for version 2 or 4', /iccMAX \(version 5\)/.test(reasonOf(fakeProfile({ version: [5, 0] }))));
  check('an unknown major version is refused', /version 3/.test(reasonOf(fakeProfile({ version: [3, 0] }))));
  check('a monitor profile is refused as a display profile', /display \(monitor\) profile/.test(reasonOf(fakeProfile({ cls: 'mntr', space: 'RGB' }))));
  check('a device link is refused as a device link', /device link/.test(reasonOf(fakeProfile({ cls: 'link' }))));
  check('an input profile is refused', /input \(scanner or camera\) profile/.test(reasonOf(fakeProfile({ cls: 'scnr', space: 'RGB' }))));
  check('an RGB printer profile is refused, asking for CMYK', /RGB printer profile/.test(reasonOf(fakeProfile({ space: 'RGB' }))));
  check('a gray printer profile is refused, naming its data', /GRAY data, not CMYK/.test(reasonOf(fakeProfile({ space: 'GRAY' }))));
  check('an odd connection space is refused', /connection space/.test(reasonOf(fakeProfile({ pcs: 'RGB ' }))));
  check('a tag table that does not fit is refused', /table of contents/.test(reasonOf(fakeProfile({ tags: 1000 }))));
  const good = PE.checkProfileFile(fakeProfile({ withId: true }));
  check('a version 4 CMYK printer header with a matching Profile ID passes the header check', good.ok && good.info.idCheck === 'match' && good.info.version === '4.3', JSON.stringify(good));
  const tampered = fakeProfile({ withId: true }); tampered[1500] ^= 0xff;
  check('one changed byte in a version 4 profile is refused by its Profile ID, asking for a fresh copy', /fingerprint \(its Profile ID\) does not match/.test(reasonOf(tampered)) && /fresh copy/.test(reasonOf(tampered)));
  const flags = fakeProfile({ withId: true }); flags[45] ^= 0xff; flags[65] ^= 0x01;
  check('the flags and rendering intent fields are outside the Profile ID, as the ICC specification says', PE.checkProfileFile(flags).ok);
  check('a version 4 profile without a Profile ID passes, marked absent', PE.checkProfileFile(fakeProfile()).info.idCheck === 'absent');
  const v2 = PE.checkProfileFile(fakeProfile({ version: [2, 0x10] }));
  check('a version 2 profile passes and its ID is not checked', v2.ok && v2.info.idCheck === 'not checked' && v2.info.version === '2.1');
  check('a file larger than the cap is refused before reading', /larger than any press profile/.test(reasonOf(new Uint8Array(PE.MAX_PROFILE_BYTES + 1))));
}

// ---- the stated ink limit and rounding -------------------------------------------------------------------------------
{
  const p = PE.parseStatedLimit;
  check('a stated limit takes a whole percent, with or without %', p('300').value === 300 && p(' 280% ').value === 280 && p('').value === null);
  check('a stated limit refuses words, decimals and numbers outside 100 to 400', !p('abc').ok && !p('300.5').ok && !p('90').ok && !p('450').ok && !p('3000').ok);
  check('the estimate rounds to the nearest 5', PE.roundInk(320.0) === 320 && PE.roundInk(299.9) === 300 && PE.roundInk(301.3) === 300 && PE.roundInk(260.7) === 260 && PE.roundInk(302.5) === 305);
}

// ---- a condition with convert() is read like a table ------------------------------------------------------------------
{
  const fake = { id: 'client', label: 'Fake press', client: true, tacLimit: 300, limitEstimated: true, convert: (rgb) => ({ cmyk: [10, 20, 30, 40], printLab: [50, 0, 0], rtLab: [50, 0, 0] }) };
  const r = PE.lookup(fake, [0.2, 0.4, 0.6]);
  check('lookup() uses a condition\'s convert() in place of a table', r.cmyk.join() === '10,20,30,40');
  const a = PE.analyze('#808080', { client: fake });
  check('analyze() reports the client condition with its estimate flag', a.print.client.client === true && a.print.client.limitEstimated === true && a.print.client.tac === 100 && a.print.client.tacLimit === 300);
  const lut = PE.decodeLut(JSON.parse(fs.readFileSync(path.join(root, 'data', 'lut_gracol2013_crpc6.json'), 'utf8')));
  check('a built-in table\'s analyze() record has no client fields (exports unchanged)', !('client' in PE.analyze('#808080', { g: lut }).print.g) && !('limitEstimated' in PE.analyze('#808080', { g: lut }).print.g));
  check('builtInMatch finds the table computed from the same file', PE.builtInMatch(lut.profileSha256, { g: lut }) === lut && PE.builtInMatch('0'.repeat(64), { g: lut }) === null);
}

// ---- the vendored library -------------------------------------------------------------------------------------------
const vend = path.join(root, 'vendor', 'lcms-wasm');
const readme = fs.readFileSync(path.join(vend, 'README.md'), 'utf8');
for (const f of ['lcms.js', 'lcms.wasm']) {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(vend, f))).digest('hex');
  check(`vendor/lcms-wasm/${f} is byte for byte the file recorded in its README (lcms-wasm 1.0.5)`, readme.includes(sha), sha);
}
check('both MIT notices are vendored beside the library', /MIT License[\s\S]*Marti Maria Saguer/.test(fs.readFileSync(path.join(vend, 'LICENSE-Little-CMS.txt'), 'utf8')) && /MIT License[\s\S]*Matt DesLauriers/.test(fs.readFileSync(path.join(vend, 'LICENSE-lcms-wasm.md'), 'utf8')));
const lcmsMod = await import(pathToFileURL(path.join(vend, 'lcms.js')).href); // a file URL, so the import also works on Windows
const lcms = await lcmsMod.instantiate();
check('the vendored library loads in Node and is LittleCMS 2.16', lcmsMod.LCMS_VERSION === 2160 && typeof lcms.cmsOpenProfileFromMem === 'function');
{
  // A good header over random contents must be refused without a crash (the probe's corruption cases, made up here).
  let refused = 0, threw = 0;
  for (let k = 0; k < 20; k++) { try { const r = PE.openClientProfile(lcms, fakeProfile({ size: 4096 + k * 17 })); if (!r.ok) refused++; } catch (e) { threw++; } }
  check('20 files with a valid header and garbage inside are refused, none throws', refused === 20 && threw === 0, `${refused} refused, ${threw} threw`);
  const big = new Uint8Array(PE.MAX_PROFILE_BYTES + 1);
  check('a file over the cap never reaches the library (a 20 MB file overflowed its stack in testing)', /larger than any press profile/.test(PE.openClientProfile(lcms, big).reason || '') && PE.MAX_PROFILE_BYTES <= 14 * 1048576);
  const notCmyk = PE.openClientProfile(lcms, fakeProfile({ cls: 'mntr', space: 'RGB' }));
  check('openClientProfile runs the header check first', !notCmyk.ok && /display \(monitor\)/.test(notCmyk.reason));
}

// ---- the real profiles, when present -----------------------------------------------------------------------------------
const iccDir = process.env.PE_ICC_DIR || path.join(root, 'profiles');
const REAL = [ // file, table id, published total ink limit (D43 for the FOGRA39 file)
  ['GRACoL2013_CRPC6.icc', 'gracol2013_crpc6', 320], ['SWOP2013C3_CRPC5.icc', 'swop2013c3_crpc5', 300], ['GRACoL2013UNC_CRPC3.icc', 'gracol2013_unc_crpc3', 280],
  ['PSOcoated_v3.icc', 'pso_coated_v3', 300], ['PSOuncoated_v3_FOGRA52.icc', 'pso_uncoated_v3', 300], ['Coated_Fogra39L_VIGC_260.icc', 'fogra39_vigc260', 260],
];
const L = (x) => ({ l: x[0], a: x[1], b: x[2] });
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(p * (s.length - 1))]; };
for (const [file, id, limit] of REAL) {
  const fp = path.join(iccDir, file);
  if (!fs.existsSync(fp)) { skip(`${file}: not in ${iccDir}, so its accuracy against the ${id} table is not checked here`); continue; }
  const bytes = new Uint8Array(fs.readFileSync(fp));
  const lut = PE.decodeLut(JSON.parse(fs.readFileSync(path.join(root, 'data', `lut_${id}.json`), 'utf8')));
  const sha256 = await PE.sha256Hex(bytes);
  if (sha256 !== lut.profileSha256) { skip(`${file}: SHA-256 differs from the one its table was built from (a newer registry version?), so it is not compared`); continue; }
  const r = PE.openClientProfile(lcms, bytes, { fileName: file, sha256 });
  if (!r.ok) { check(`${file}: opens as a client profile`, false, r.reason); continue; }
  const c = r.condition;
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const dP = [], dR = [], dC = [];
  for (let i = 0; i < 2000; i++) {
    const rgb = [rnd(), rnd(), rnd()]; const t = PE.lookup(lut, rgb), d = PE.lookup(c, rgb);
    dP.push(PE.de00(L(t.printLab), L(d.printLab))); dR.push(PE.de00(L(t.rtLab), L(d.rtLab))); dC.push(Math.max(...t.cmyk.map((v, k) => Math.abs(v - d.cmyk[k]))));
  }
  check(`${file}: printed Lab within the table's own error of direct conversion (p95 ${q(dP, 0.95).toFixed(2)}, max ${q(dP, 1).toFixed(2)} ΔE00 over 2,000 colors)`, q(dP, 0.95) < 0.3 && q(dP, 1) < 1.5);
  check(`${file}: gamut round trip and CMYK agree with the table (round trip p95 ${q(dR, 0.95).toFixed(2)} ΔE00; CMYK p95 ${q(dC, 0.95).toFixed(2)}, max ${q(dC, 1).toFixed(2)} points)`, q(dR, 0.95) < 0.4 && q(dC, 0.95) < 1 && q(dC, 1) < 4);
  check(`${file}: the ink estimate (${c.estimate && c.estimate.max}) rounds to the published ${limit}%`, c.estimate && c.estimate.rounded === limit && Math.abs(c.estimate.max - limit) <= 2);
  check(`${file}: paper white takes no ink`, c.info.whiteCmyk.every((v) => Math.abs(v) < 0.5));
  check(`${file}: the condition is labeled with the profile's own name and matched to its table`, c.label.length > 0 && PE.builtInMatch(sha256, { [id]: lut }) === lut);
  if (id === 'gracol2013_crpc6') {
    const a = PE.analyze('#1F5FA8', { [id]: lut, client: c });
    check('GRACoL: #1F5FA8 is 90/61/0/0 both from the table and converted directly', a.print[id].cmyk.join('/') === '90/61/0/0' && a.print.client.cmyk.join('/') === '90/61/0/0');
    const s = c.withStatedLimit(300);
    check('a stated limit replaces the estimate and keeps the conversions', s.tacLimit === 300 && !s.limitEstimated && s.convert([0.5, 0.5, 0.5]).cmyk.join() === c.convert([0.5, 0.5, 0.5]).cmyk.join() && s.withStatedLimit(null).tacLimit === 320);
    const cut = bytes.slice(0, bytes.length - 1000);
    check('GRACoL cut short is refused as incomplete', /shorter than its header says/.test(PE.openClientProfile(lcms, cut).reason || ''));
    const bent = bytes.slice(); bent[bent.length - 5000] ^= 0x55;
    check('GRACoL with one byte changed is refused by its Profile ID', /Profile ID\) does not match/.test(PE.openClientProfile(lcms, bent).reason || ''));
  }
  c.close();
}

console.log(fails ? `\n${fails} FAILED` : `\nALL PASS${skips ? ` (${skips} skipped: real profiles not present)` : ''}`);
process.exit(fails ? 1 : 0);
