// D52 part two (pe-update73): the client printer profile in project files (version 4) and in every export.
// A made-up condition stands in for a real profile, so these checks always run; engine/test_profile.mjs checks real ones.
// Run after: node build/bundle.mjs
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as PE from '../dist/engine.mjs';
import { luts, lex, DATE, stateA, stateB } from './export_fixtures.mjs';

let fails = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  ' + String(detail).slice(0, 300) : ''}`); if (!ok) fails++; };
const NOW = '2026-12-08T12:00:00.000Z';
const dir = fileURLToPath(new URL('../tmp/test_export/', import.meta.url));

// A made-up "profile": random bytes (project files do not read ICC contents; the page checks them on open) and a condition
// that converts like GRACoL's table with a little more ink, so its numbers differ from every built-in condition.
const bytes = new Uint8Array(crypto.randomBytes(300000));
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const g = luts.gracol2013_crpc6;
const fake = (stated = null) => ({
  id: 'client', label: 'Riverside Press Matte', short: 'Riverside Press Matte', client: true, n: null, profileSha256: sha,
  tacLimit: stated ?? 300, limitEstimated: stated == null, estimate: { max: 301.2, rounded: 300 }, statedLimit: stated, info: { version: '2.1' },
  convert: (rgb) => { const r = PE.lookup(g, rgb); return { cmyk: r.cmyk.map((v) => Math.min(100, v * 1.05)), printLab: r.printLab, rtLab: r.rtLab }; },
});
const withClient = (s, extra = {}) => { s.client = { name: 'Riverside Press Matte', fileName: 'riverside-matte.icc', size: bytes.length, sha256: sha, statedLimit: null, selected: true, ...extra }; return s; };

// ---- project files ---------------------------------------------------------------------------------------------------
{
  const s = withClient(stateA());
  const text = PE.serializeProject(s, { now: NOW, clientBytes: bytes });
  const o = JSON.parse(text);
  check('version 4: the profile is embedded as base64 beside the state, which keeps only its details', o.version === 4 && o.clientProfile.encoding === 'base64' && o.clientProfile.sha256 === sha && o.clientProfile.size === bytes.length && !('data' in o.state.client) && o.state.client.name === 'Riverside Press Matte');
  const r = PE.parseProject(text);
  check('version 4 reloads: same state, the same bytes back, no warning', r.ok && r.warnings.length === 0 && JSON.stringify(r.state) === JSON.stringify(PE.validateState(s).state) && Buffer.compare(Buffer.from(r.clientBytes), Buffer.from(bytes)) === 0);
  check('saving twice gives identical text', PE.serializeProject(s, { now: NOW, clientBytes: bytes }) === text);
  const noBytes = JSON.parse(PE.serializeProject(s, { now: NOW }));
  check('without the bytes the client is left out, so a file never names a profile it does not carry', noBytes.state.client === null && !('clientProfile' in noBytes));
  check('a project without a client writes no clientProfile and client: null', (() => { const t = JSON.parse(PE.serializeProject(stateA(), { now: NOW })); return t.state.client === null && !('clientProfile' in t); })());
  const tamper = (mut) => { const x = JSON.parse(text); mut(x); return PE.parseProject(JSON.stringify(x)); };
  let t = tamper((x) => { x.clientProfile.sha256 = '0'.repeat(64); });
  check('a clientProfile whose SHA-256 differs from the state\'s opens the project without the profile, with a warning', t.ok && t.state.client === null && t.clientBytes === null && /was not in the file or could not be read/.test(t.warnings.join()));
  t = tamper((x) => { x.clientProfile.data = 'not base64!'; });
  check('bad base64 opens without the profile, with a warning', t.ok && t.state.client === null && t.warnings.length === 1);
  t = tamper((x) => { x.clientProfile.data = x.clientProfile.data.slice(0, -8); });
  check('a cut-short profile opens without it, with a warning', t.ok && t.state.client === null);
  t = tamper((x) => { delete x.clientProfile; });
  check('a state naming a profile the file does not carry opens without it, with a warning naming it', t.ok && t.state.client === null && /"Riverside Press Matte"/.test(t.warnings.join()));
  t = tamper((x) => { x.state.client = null; });
  check('a profile the state does not name is ignored, with a warning', t.ok && t.state.client === null && /does not name/.test(t.warnings.join()));
  for (const [what, mut, msg] of [
    ['a stated limit outside 100 to 400', (x) => { x.state.client.statedLimit = 999; }, 'statedLimit'],
    ['a stated limit given as text', (x) => { x.state.client.statedLimit = '300'; }, 'statedLimit'],
    ['a malformed SHA-256', (x) => { x.state.client.sha256 = 'abc'; }, 'sha256'],
    ['a size over the 14 MB cap', (x) => { x.state.client.size = 15 * 1048576; }, 'size'],
    ['a client in a version 3 state', (x) => { x.version = 3; x.state.v = 3; }, 'version 4'],
  ]) { const r2 = tamper(mut); check(`refused: ${what}`, !r2.ok && r2.errors.some((e) => e.includes(msg)), JSON.stringify(r2.errors)); }
  const v3 = JSON.parse(PE.serializeProject(stateA(), { now: NOW })); v3.version = 3; v3.state.v = 3; delete v3.state.client;
  const r3 = PE.parseProject(JSON.stringify(v3));
  check('a version 3 file opens unchanged, with no warning and no client', r3.ok && r3.warnings.length === 0 && r3.state.client === null && r3.state.v === 4);
  const big = JSON.stringify({ ...v3, padding: 'x'.repeat(PE.MAX_PROJECT_BYTES) });
  check('a file over 2 MB with no embedded profile is still refused as too large', !PE.parseProject(big).ok);
  check('the whole-file limit leaves room for a 14 MB profile as base64', PE.MAX_PROJECT_FILE_BYTES > PE.MAX_PROJECT_BYTES + Math.ceil(PE.MAX_PROFILE_BYTES * 4 / 3));
}

// ---- exports with the client's condition ------------------------------------------------------------------------------
const sA = withClient(stateA());
const mNo = PE.buildExportModel(stateA(), luts, { lex, date: DATE });
const m = PE.buildExportModel(sA, luts, { lex, date: DATE, client: fake() });
{
  const c = m.conditions.client;
  check('the model appends the client\'s condition after the six, labeled with the profile\'s own name', m.conditions.profiles.length === 7 && m.conditions.profiles[6] === c && c.label === "Riverside Press Matte (client's condition)" && c.region === "Client's printer" && m.conditions.profiles[0].id === 'gracol2013_crpc6');
  check('every color carries the client\'s CMYK, with the estimate flag', m.colors.every((x) => x.print.client && x.print.client.limitEstimated === true && x.print.client.tacLimit === 300) && m.colors[0].print.client.cmyk.join() !== m.colors[0].print.gracol2013_crpc6.cmyk.join());
  check('a client the state does not name (another SHA-256) is not used', PE.buildExportModel(withClient(stateA(), { sha256: 'f'.repeat(64) }), luts, { lex, date: DATE, client: fake() }).conditions.profiles.length === 6);
  check('a condition passed without a client in the state is not used', PE.buildExportModel(stateA(), luts, { lex, date: DATE, client: fake() }).conditions.client === null);
  const files = await PE.buildAll(m, sA, { now: NOW, clientBytes: bytes });
  const by = Object.fromEntries(files.map((f) => [f.id, f]));
  const forge = JSON.parse(by.forge.data);
  const ext = (o) => JSON.stringify(o).includes('"condition":"client"') && JSON.stringify(o).includes('Riverside Press Matte');
  check('design tokens (Forge): conditions list the client with "condition": "client" and each color carries its CMYK', ext(forge) && /direct \(LittleCMS 2\.16\), not a lookup table/.test(by.forge.data));
  check('W3C tokens carry the client\'s CMYK too', ext(JSON.parse(by.dtcg.data)));
  check('CSS names the client\'s condition and how it was converted', /Client's printer: Riverside Press Matte \(client's condition\)/.test(by.css.data) && /converted directly from the client's own profile/.test(by.css.data));
  check('Markdown: a row per color, the condition line, and a client\'s-condition method line with the estimate', /Riverside Press Matte \(client's condition\) \| Client's printer/.test(by.md.data) && /of about 300% \(estimated from the profile\)/.test(by.md.data) && /- Client's condition: Riverside Press Matte \(client's condition\): converted directly/.test(by.md.data) && /built with LittleCMS from the GRACoL[^\n]*\(VIGC 260\) profiles/.test(by.md.data) && !/from the [^\n]*Riverside[^\n]* profiles \(/.test(by.md.data));
  const groups = PE.parseAse(by.ase.data).map((x) => x.name);
  check('ASE: a third CMYK group named for the client, after the two GRACoL groups', groups.join('|') === 'Screen RGB|Print GRACoL coated CMYK|Print uncoated CMYK|Print Riverside Press Matte CMYK (client)|Spot approximations', groups.join('|'));
  fs.writeFileSync(`${dir}client-sheet.pdf`, by.pdf.data);
  const txt = spawnSync('pdftotext', ['-layout', `${dir}client-sheet.pdf`, '-'], { encoding: 'utf8' });
  if (txt.error) console.log('SKIP  PDF text checks: pdftotext is not installed (CI runs them)');
  else check('brand color sheet: the client\'s condition in each color\'s table, the summary and the footer', /Riverside Press Matte \(client's condition\)/.test(txt.stdout) && /of about 300%/.test(txt.stdout) && /client's condition converted directly from its own profile/.test(txt.stdout), txt.stdout.slice(0, 200));
  const proj = PE.parseProject(by.project.data);
  check('the project file in the set embeds the profile', proj.ok && proj.state.client && proj.clientBytes && proj.clientBytes.length === bytes.length);
  const mStated = PE.buildExportModel(withClient(stateA(), { statedLimit: 280 }), luts, { lex, date: DATE, client: fake(280) });
  check('a stated limit shows as the printer\'s, not an estimate', /of 280%/.test(PE.markdownSpec(mStated)) && /ink limit 280%, as the printer states/.test(PE.markdownSpec(mStated)) && !/about 280%/.test(PE.markdownSpec(mStated)));
  const filesNo = await PE.buildAll(mNo, stateA(), { now: NOW });
  const filesNo2 = await PE.buildAll(PE.buildExportModel(stateA(), luts, { lex, date: DATE, client: fake() }), stateA(), { now: NOW, clientBytes: bytes });
  check('without a client in the state every file is byte-identical, whatever is passed', filesNo.every((f, i) => Buffer.compare(Buffer.from(f.data), Buffer.from(filesNo2[i].data)) === 0));
}

// ---- the palette review -----------------------------------------------------------------------------------------------
{
  const s = withClient(stateA());
  s.supporting.tertiary[0].locked = false;
  check('review fixture: the tertiary takes a proposal', PE.setProposal(s, 'tertiary', 0, { hex: '#00b050', origin: 'manual' }) === 0);
  const mm = PE.buildExportModel(s, luts, { lex, date: DATE, client: fake() });
  const rv = PE.reviewModel(s, { printOf: mm.printOf, client: mm.conditions.client });
  const row = rv.rows.find((r) => r.proposal);
  check('review: each color carries the client\'s CMYK beside GRACoL\'s, and a client gamut total', rv.clientProfile === 'Riverside Press Matte (client)' && row.existing.printClient && row.proposal.printClient && row.existing.print && typeof rv.totals.existing.gamutClient === 'number', JSON.stringify([rv.clientProfile, rv.totals]));
  const plain = PE.reviewModel(s, { printOf: mm.printOf });
  check('review without the client keeps its old shape (no client fields)', !('printClient' in plain.rows[0].existing) && !('gamutClient' in plain.totals.existing) && !('clientProfile' in plain));
  const f = await PE.buildFile('review', mm, s, { now: NOW });
  fs.writeFileSync(`${dir}client-review.pdf`, f.data);
  const txt = spawnSync('pdftotext', ['-layout', `${dir}client-review.pdf`, '-'], { encoding: 'utf8' });
  if (txt.error) console.log('SKIP  review PDF text checks: pdftotext is not installed (CI runs them)');
  else check('review PDF: a CMYK line and a gamut row for the client\'s condition', /\d+ \/ \d+ \/ \d+ \/ \d+ \(Riverside Press Matte \(client\)\)/.test(txt.stdout) && /Brand colors outside Riverside Press Matte \(client\) print gamut/.test(txt.stdout), txt.stdout.slice(0, 300));
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
