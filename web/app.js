/* Palette Engine — web tool. Uses the bundled engine (window.PE) and the approved lexicon.
   Everything a designer types is placed with textContent, never as HTML. */
(function () {
'use strict';
const PE = window.PE;
const LEX = JSON.parse(document.getElementById('lexicon-data').textContent);
const IX = PE.indexLexicon(LEX);
const PROFILES = PE.PRINT_PROFILES;
const REGIONS = PE.PRINT_REGIONS;
const regionName = (id) => (REGIONS.find((r) => r.id === id) || {}).name || '';
const TIERS = PE.TIERS;
// Set to true only after the .ase file has been opened in Illustrator or InDesign and checked. It has not been.
const ASE_TESTED_IN_ADOBE = false;
const STEPS = [
  { id: 'seed', label: 'Seed' }, { id: 'analyze', label: 'Analyze' }, { id: 'support', label: 'Supporting colors' },
  { id: 'palette', label: 'Palette and roles' }, { id: 'checks', label: 'Checks' }, { id: 'export', label: 'Export' },
];
const STORE_KEY = 'pe.state.v1';

// --- tiny DOM helper --------------------------------------------------------------------------------------------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
  return el;
}
const $ = (s, r = document) => r.querySelector(s);
const ratioText = (r) => `${r.toFixed(2)}:1`;
const inkOn = (hex) => (PE.contrastRatio('#000000', hex) >= PE.contrastRatio('#ffffff', hex) ? '#000000' : '#ffffff');
const okText = (o) => `L ${o.l.toFixed(2)}  C ${o.c.toFixed(3)}  h ${Math.round(o.h)}°`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const srcLabel = (id) => {
  const s = LEX.sources[id]; if (!s) return id;
  const m = s.cite.match(/^(.*?)\s*\((\d{4})\)/);
  if (!m) return s.cite.split(/[,.]/)[0];
  const lead = m[1].includes(',') ? `${m[1].split(',')[0]} et al.` : m[1];
  return `${lead} (${m[2]})`;
};

// --- state ------------------------------------------------------------------------------------------------------
const defaults = () => PE.defaultState();
let S = defaults();
let saveNote = 'Not saved yet';
function loadState() {
  try { const raw = localStorage.getItem(STORE_KEY); if (raw) { const obj = JSON.parse(raw); let r = PE.validateState(obj); if (!r.ok && obj && obj.client) r = PE.validateState({ ...obj, client: null }); if (r.ok) { S = r.state; saveNote = 'Restored from this browser'; } else saveNote = 'Saved work in this browser could not be read and was ignored'; } }
  catch (e) { saveNote = 'Browser storage unavailable: work is not saved'; }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); saveNote = 'Saved in this browser'; }
    catch (e) { saveNote = 'Browser storage unavailable: work is not saved'; }
    const el = $('#savestate'); if (el) el.textContent = saveNote;
  }, 400);
}
// Write right away when the page is being closed or hidden, so a change made in the last 400 ms is not lost.
function flushSave() { if (!saveTimer) return; clearTimeout(saveTimer); saveTimer = null; try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* storage unavailable: nothing to flush */ } }
window.addEventListener('pagehide', flushSave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
function commit(opts) { save(); if (!opts || !opts.quiet) render(); }
function say(msg) { const l = $('#live'); if (l) l.textContent = msg; }

// --- print data (fetched next to the page) --------------------------------------------------------------------------
const luts = {}; let lutStatus = 'loading';
async function loadLuts() {
  try {
    await Promise.all(PROFILES.map(async (p) => {
      const r = await fetch(`data/lut_${p.id}.json`); if (!r.ok) throw new Error(p.id);
      luts[p.id] = PE.decodeLut(await r.json());
    }));
    lutStatus = 'ready';
  } catch (e) { lutStatus = 'failed'; }
  render();
}

// --- client printer profile (D52) ------------------------------------------------------------------------------------
// A client's own ICC output profile as a seventh print condition, converted here by LittleCMS (vendor/lcms-wasm, MIT). The library
// is fetched only when a profile is added, opened from a project file, or restored. The profile belongs to the project: its details
// are S.client (saved with the rest of the state) and its file is embedded in the project file (version 4). In this browser the file
// is kept in IndexedDB, because it is too large for localStorage.
const LEGACY_CLIENT_KEY = 'pe.client.v1'; // pe-update72 kept the details here, apart from the project
const CL = { cond: null, bytes: null, status: 'none', error: null, limitError: null, storeNote: null, busy: false }; // error: { title, text }
let lcmsP = null;
function loadLcms() {
  if (!lcmsP) {
    lcmsP = (async () => {
      const r = await fetch('lib/lcms.wasm'); if (!r.ok) throw new Error(`lcms.wasm ${r.status}`);
      const wasmBinary = await r.arrayBuffer();
      const mod = await import(new URL('lib/lcms.js', document.baseURI).href);
      return mod.instantiate({ wasmBinary });
    })();
    lcmsP.catch(() => { lcmsP = null; });
  }
  return lcmsP;
}
function idbOpen() {
  return new Promise((res, rej) => { const r = indexedDB.open('pe-client', 1); r.onupgradeneeded = () => r.result.createObjectStore('profiles'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function idbDo(mode, fn) {
  const db = await idbOpen();
  try { return await new Promise((res, rej) => { const tx = db.transaction('profiles', mode); const st = tx.objectStore('profiles'); let out; const q = fn(st); if (q) q.onsuccess = () => { out = q.result; }; tx.oncomplete = () => res(out); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); }
  finally { db.close(); }
}
const idbPutProfile = (sha, bytes) => idbDo('readwrite', (st) => { st.clear(); st.put(bytes, sha); });
const idbGetProfile = (sha) => idbDo('readonly', (st) => st.get(sha));
const idbClearProfiles = () => idbDo('readwrite', (st) => { st.clear(); });
/** The print condition shown on Analyze and Checks: the client's when it is loaded and chosen, else the project's built-in one. */
const selId = () => (CL.cond && S.client && S.client.selected ? PE.CLIENT_ID : S.profile);
/** The tables plus the client condition, when one is loaded. */
const printLuts = () => (CL.cond ? { ...(lutStatus === 'ready' ? luts : {}), [PE.CLIENT_ID]: CL.cond } : (lutStatus === 'ready' ? luts : {}));
const selReady = () => (selId() === PE.CLIENT_ID ? !!CL.cond : lutStatus === 'ready');
const selName = () => (selId() === PE.CLIENT_ID ? `${CL.cond.label} (client)` : (PROFILES.find((x) => x.id === S.profile) || PROFILES[0]).short);
/** Close the loaded condition, if any (its library memory is freed). */
function dropClient() { if (CL.cond) CL.cond.close(); CL.cond = null; CL.bytes = null; CL.status = 'none'; CL.limitError = null; CL.storeNote = null; }
async function openClientBytes(bytes, fileName, statedLimit) {
  const lcms = await loadLcms();
  const sha256 = await PE.sha256Hex(bytes);
  const r = PE.openClientProfile(lcms, bytes, { fileName, statedLimit, sha256 });
  // A thrown error inside the library can leave its instance unusable, so the next profile gets a fresh one (the one in use keeps its own).
  if (r.fatal) lcmsP = null;
  return { r, sha256 };
}
async function keepBytes(sha, bytes) {
  try { await idbPutProfile(sha, bytes); CL.storeNote = null; }
  catch (e) { CL.storeNote = 'This browser could not keep the file, so after a reload the profile comes back only from the project file. Save the project file to keep it.'; }
}
async function addClientProfile(file) {
  CL.error = null; CL.limitError = null;
  let bytes;
  const refocus = () => { const b = document.getElementById('client-add'); if (b) b.focus(); };
  const refuse = (text) => { CL.busy = false; CL.error = { title: 'Profile not added. ', text }; render(); say(`Profile not added. ${text}`); refocus(); };
  if (file.size > PE.MAX_PROFILE_BYTES) { refuse(PE.checkProfileFile(new Uint8Array(PE.MAX_PROFILE_BYTES + 1)).reason.replace(/^The file is [\d.]+ MB/, `The file is ${(file.size / 1048576).toFixed(1)} MB`)); return; }
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { refuse('The file could not be read.'); return; }
  const head = PE.checkProfileFile(bytes);
  if (!head.ok) { refuse(head.reason); return; }
  CL.busy = true; render(); say('Checking the profile.');
  let out;
  try { out = await openClientBytes(bytes, file.name, null); }
  catch (e) { refuse('The color engine (LittleCMS) did not load, so a client profile cannot be used here right now. The six built-in conditions still work.'); return; }
  CL.busy = false;
  if (!out.r.ok) { refuse(out.r.reason); return; }
  dropClient();
  CL.cond = out.r.condition; CL.bytes = bytes; CL.status = 'ready';
  S.client = { name: CL.cond.label, fileName: file.name.slice(0, 200), size: bytes.length, sha256: out.sha256, statedLimit: null, selected: true };
  save();
  await keepBytes(out.sha256, bytes);
  render(); say(`Client profile added: ${CL.cond.label}. It is now the selected print condition and is saved with the project.`); refocus();
}
/**
 * Load the profile S.client names: from `bytes` (a project file just opened) or from this browser's IndexedDB (a reload).
 * Returns null when it opened, else the reason; on failure S.client is cleared, because a project must not name a profile it cannot use.
 */
async function loadClientFor(bytes) {
  const want = S.client;
  if (!want) { dropClient(); return null; }
  CL.status = 'restoring'; CL.busy = true; render();
  let reason = null;
  try {
    const b = bytes || await idbGetProfile(want.sha256).catch(() => null);
    if (!b) throw new Error('This browser no longer has the file. Open the project file again to bring it back.');
    const u8 = new Uint8Array(b);
    const head = PE.checkProfileFile(u8);
    if (!head.ok) throw new Error(head.reason);
    const { r, sha256 } = await openClientBytes(u8, want.fileName, want.statedLimit ?? null);
    if (sha256 !== want.sha256) throw new Error('The file does not match the one the project names (its SHA-256 differs).');
    if (!r.ok) throw new Error(r.reason);
    dropClient();
    CL.cond = r.condition; CL.bytes = u8; CL.status = 'ready';
    if (bytes) await keepBytes(sha256, u8);
  } catch (e) {
    reason = (e && e.message) || 'The profile could not be opened.';
    dropClient(); S.client = null; save();
  }
  CL.busy = false; render();
  return reason;
}
async function restoreClientProfile() {
  // pe-update72 kept the details apart from the project; carry them into it once, then forget the old key.
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY_CLIENT_KEY) || 'null');
    if (old && !S.client) {
      const v = PE.validateState({ ...S, client: { name: old.name, fileName: old.fileName, size: old.size, sha256: old.sha256, statedLimit: old.statedLimit ?? null, selected: old.selected === true } });
      if (v.ok && v.state.client) { S.client = v.state.client; save(); }
    }
    localStorage.removeItem(LEGACY_CLIENT_KEY);
  } catch (e) { /* storage unavailable or old details unreadable: nothing to carry over */ }
  if (!S.client) return;
  const name = S.client.name;
  const reason = await loadClientFor(null);
  if (reason) { CL.error = { title: 'Client profile not restored. ', text: `${reason} The project's profile (${name || 'unnamed'}) was set aside; add it again to use it.` }; render(); }
}
async function removeClientProfile() {
  const name = CL.cond ? CL.cond.label : 'The client profile';
  dropClient(); CL.error = null; S.client = null; save();
  try { await idbClearProfiles(); } catch (e) { /* nothing stored */ }
  render(); say(`${name} removed from the project. The print condition is back to ${selName()}.`);
  const b = document.getElementById('client-add'); if (b) b.focus();
}
function setStatedLimit(text) {
  const r = PE.parseStatedLimit(text);
  if (r.ok && !CL.limitError && r.value === (S.client.statedLimit ?? null)) return;
  if (!r.ok) { CL.limitError = r.reason; render(); const el = document.getElementById('client-limit'); if (el) el.focus(); return; }
  CL.limitError = null; CL.cond = CL.cond.withStatedLimit(r.value); S.client.statedLimit = r.value; save();
  render(); say(r.value == null ? `Ink limit back to the estimate, about ${CL.cond.estimate ? CL.cond.estimate.rounded : '?'}%.` : `Ink limit set to ${r.value}%, as the printer states.`);
}

// --- shared building blocks ---------------------------------------------------------------------------------------
function tierPill(tier) {
  const r = TIERS.indexOf(tier);
  return h('span', { class: 'pill tier', title: 'Evidence tier' }, h('span', { class: 'bars', 'aria-hidden': 'true' }, [0, 1, 2, 3].map((i) => h('i', { class: i <= r ? 'on' : '' }))), cap(tier));
}
const pill = (text, kind) => h('span', { class: `pill ${kind || ''}` }, text);
function contrastPill(r) {
  if (r >= 7) return pill('✓ AAA', 'pass');
  if (r >= 4.5) return pill('✓ AA text', 'pass');
  if (r >= 3) return pill('! Large text and UI only', 'warn');
  return pill('✕ Below 3:1', 'fail');
}
function contrastRow(label, r) { return h('div', { class: 'row' }, h('span', { class: 'small muted' }, label), h('span', { class: 'mono' }, ratioText(r)), contrastPill(r)); }
function swatchBand(hex, sub, extra) {
  const ink = inkOn(hex);
  return h('div', { class: 'sw', style: `background:${hex};color:${ink}` }, h('span', { class: 'hex' }, hex.toUpperCase()), sub && h('span', { class: 'ok' }, sub), extra);
}
function sourceLinks(ids) {
  const out = [];
  (ids || []).forEach((id, i) => { const s = LEX.sources[id]; if (!s) return; if (i) out.push(', '); out.push(h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, srcLabel(id))); });
  return out;
}
function a11yColumn(acc, extra) {
  const nodes = [
    h('h4', null, 'Accessibility (WCAG 2.2)'),
    contrastRow('On white', acc.vsWhite), contrastRow('On black', acc.vsBlack),
    h('div', { class: 'small muted' }, `Roles: text on white ${acc.textOnWhite ? '✓' : '✕'} · text on black ${acc.textOnBlack ? '✓' : '✕'} · UI on white ${acc.uiOnWhite ? '✓' : '✕'} · UI on black ${acc.uiOnBlack ? '✓' : '✕'}`),
    h('div', { class: 'small muted' }, `APCA Lc ${acc.apca.onWhite} on white, ${acc.apca.onBlack} on black (advisory, web only)`),
  ];
  return h('div', null, nodes, extra);
}
function fixLine(acc) {
  if (acc.textOnWhite || !acc.textFix) return null;
  return h('div', { class: 'row small' }, h('span', { class: 'swatch', style: `width:20px;height:20px;border-radius:4px;border:1px solid var(--line);background:${acc.textFix.hex};display:inline-block` }),
    h('span', null, `Nearest text-safe lightness: `), h('span', { class: 'mono' }, acc.textFix.hex.toUpperCase()), h('span', { class: 'muted' }, `(${ratioText(PE.contrastRatio(acc.textFix.hex, '#ffffff'))} on white)`));
}
function segmented(options, current, onPick, label, cls, disabled) {
  return h('div', { class: cls ? `seg ${cls}` : 'seg', role: 'group', 'aria-label': label }, options.map((o) => h('button', { type: 'button', 'aria-pressed': String(o.id === current), disabled: !!disabled, onclick: () => onPick(o.id) }, o.label)));
}
function chip(label, pressed, onclick, extra, id) {
  return h('button', { type: 'button', class: 'chip', id, 'aria-pressed': String(!!pressed), onclick }, h('span', { class: 'tick', 'aria-hidden': 'true' }, '✓'), label, extra);
}
/**
 * A stacked radio list (Material 3 radio buttons: listed vertically, one option always selected, the label selects too).
 * Used where one choice is made from a visible set, so that each page's chip sets stay all multi-select (Material 3 chips:
 * do not mix single- and multi-select chip sets on one page). The page re-renders on change, so focus is put back on the
 * chosen option and arrow keys keep moving through the group.
 */
function radioList(name, legend, options, current, onPick, note) {
  return h('fieldset', { class: 'radios' }, h('legend', null, legend),
    options.map((o) => h('label', { class: 'radio', for: `${name}-${o.id}` },
      h('input', { type: 'radio', id: `${name}-${o.id}`, name, value: o.id, checked: o.id === current, onchange: () => { onPick(o.id); const el = document.getElementById(`${name}-${o.id}`); if (el) el.focus(); } }),
      h('span', { class: 'rl' }, o.label, o.extra ? h('span', { class: 'small muted' }, ` ${o.extra}`) : null))),
    note || null);
}
function toggleSwitch(label, on, onchange, disabled) {
  return h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(!!on), disabled: !!disabled, onclick: () => onchange(!on) }, h('span', { class: 'track' }, h('span', { class: 'handle' })), label);
}
function field(id, label, value, opts) {
  opts = opts || {};
  const input = h(opts.textarea ? 'textarea' : 'input', { id, value: opts.textarea ? null : value, type: opts.textarea ? null : 'text', class: opts.mono ? 'mono' : '', spellcheck: opts.mono ? 'false' : null, autocomplete: 'off', placeholder: opts.placeholder, rows: opts.rows, maxlength: opts.maxlength });
  if (opts.textarea) input.textContent = value || '';
  if (opts.oninput) input.addEventListener('input', () => opts.oninput(input.value));
  if (opts.onchange) input.addEventListener('change', () => opts.onchange(input.value));
  if (opts.onenter) input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !opts.textarea) { e.preventDefault(); opts.onenter(input.value); } });
  return h('div', { class: `field ${opts.error ? 'err' : ''} ${opts.compact ? 'compact' : ''}` }, h('label', { for: id }, label), input, opts.error ? h('div', { class: 'errtext', role: 'alert' }, opts.error) : opts.support && h('div', { class: 'support' }, opts.support));
}
function notice(kind, ...kids) { return h('div', { class: `notice ${kind || ''}`, role: kind === 'fail' ? 'alert' : null }, h('div', null, kids)); }

// --- filters (accessibility never hides a candidate silently) ---------------------------------------------------------
const FILTERS = [
  { k: 'textOnWhite', label: 'Text on white (4.5:1)', test: (c) => c.acc.textOnWhite },
  { k: 'textOnBlack', label: 'Text on black (4.5:1)', test: (c) => c.acc.textOnBlack },
  { k: 'uiOnWhite', label: 'UI on white (3:1)', test: (c) => c.acc.uiOnWhite },
  { k: 'noCvd', label: 'Distinct for color-blind viewers', harmonyOnly: true, test: (c) => !c.cvd || c.cvd.length === 0 },
];
function filterBar(isHarmony) {
  return h('div', { class: 'stack-s' }, h('h4', null, 'Show only'),
    h('div', { class: 'chips' }, FILTERS.filter((f) => isHarmony || !f.harmonyOnly).map((f) => chip(f.label, S.filters[f.k], () => { S.filters[f.k] = !S.filters[f.k]; commit(); }))));
}
function applyFilters(items, isHarmony) {
  const active = FILTERS.filter((f) => S.filters[f.k] && (isHarmony || !f.harmonyOnly));
  const shown = [], hidden = [];
  for (const it of items) { const failed = active.filter((f) => !f.test(it)); (failed.length ? hidden : shown).push({ it, failed }); }
  return { shown, hidden };
}
function filteredGrid(items, isHarmony, renderCard) {
  const { shown, hidden } = applyFilters(items, isHarmony);
  return h('div', { class: 'stack' },
    h('div', { class: 'grid cards' }, shown.map((s) => renderCard(s.it))),
    !shown.length && notice('warn', 'Your filters hide every candidate. Nothing has been removed: open the list below or switch a filter off.'),
    hidden.length > 0 && h('details', null, h('summary', null, `${hidden.length} hidden by your filters (${hidden.map((x) => x.failed.map((f) => f.label)).flat().filter((v, i, a) => a.indexOf(v) === i).join('; ')})`),
      h('div', { class: 'grid cards', style: 'margin-top:8px' }, hidden.map((s) => renderCard(s.it)))));
}

// --- record helpers -----------------------------------------------------------------------------------------------
function lockAndNote(rec, idPrefix, onchange) {
  return h('div', { class: 'stack-s' },
    field(`${idPrefix}-name`, 'Color name (optional, used in the exports)', rec.name || '', { compact: true, oninput: (v) => { if (v.trim()) rec.name = v.slice(0, 80); else delete rec.name; save(); } }),
    toggleSwitch(rec.locked ? 'Locked (kept when you change other choices)' : 'Lock this color', rec.locked, (v) => { rec.locked = v; onchange(); }),
    field(`${idPrefix}-note`, 'Rationale (travels into the exports)', rec.rationale || '', { textarea: true, rows: 3, oninput: (v) => { rec.rationale = v; save(); } }));
}
function hexOf(str) { const a = PE.analyze(str, {}); return a ? a : null; }

// --- Step 1: seed ---------------------------------------------------------------------------------------------------
/**
 * Reads a typed color (D46). The color parser also reads a bare word made of the letters a to f as shorthand hex ("bad" is
 * #BBAADD, "cafe" is #CCAAFFEE), so bare hex without # is accepted only as six digits with at least one numeral (0083A8);
 * anything else that looks like bare hex is refused with a hint to add the #. Hex with #, rgb(), oklch() and the other CSS
 * color functions, and CSS color names (teal) read as before. Returns { a } or { error }.
 */
function readTypedColor(text) {
  const t = (text || '').trim();
  if (/^[0-9a-f]{3,8}$/i.test(t)) {
    if (t.length === 6 && /\d/.test(t)) { const a = PE.analyze(`#${t}`, {}); return a ? { a } : { error: 'notColor' }; }
    return [3, 4, 6, 8].includes(t.length) ? { error: 'bareHex', hex: `#${t}` } : { error: 'notColor' };
  }
  const a = PE.analyze(t, {});
  return a ? { a } : { error: 'notColor' };
}
const typedColorMessage = (r) => (r.error === 'bareHex' ? `"${r.hex.slice(1)}" is read as a word, not a color. If you meant the hex code, type ${r.hex}.` : 'That is not a color this tool can read. Try #1F5FA8, rgb(31 95 168) or oklch(0.49 0.13 255).');
function chooseSeed(hex, origin, tier, extra) {
  if (S.seed && S.seed.locked) return;
  const keep = S.seed || {};
  S.seed = { hex, origin, tier: tier || null, rationale: keep.rationale || '', locked: false, ...(extra || {}) };
  S.seedError = ''; commit();
  say(`Seed set to ${hex}`);
}
function renderSeed() {
  const known = S.path === 'known';
  const opener = projectOpener('seed', 'outlined');
  const seedMsg = exportUi.projectMsg && exportUi.projectMsg.where === 'seed' ? exportUi.projectMsg : null;
  const box = h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, h('h2', { id: 'panel-title', tabindex: '-1' }, 'Choose a seed color'),
      h('p', { class: 'lead' }, 'The seed is the brand primary. Start with a color you have, with words that describe the brand, or with a whole palette you already use.'),
      h('div', { class: 'row' }, opener.button, opener.input, h('span', { class: 'small muted' }, 'Have a project file from an earlier session? Open it to carry on.')),
      opener.confirm, seedMsg && projectResult(seedMsg)),
    segmented([{ id: 'known', label: 'I have a color' }, { id: 'words', label: 'I have words' }, { id: 'palette', label: 'I have a palette' }], S.path, (id) => { S.path = id; commit(); }, 'How to start'),
    S.seed && seedCard(),
    known ? renderKnown() : S.path === 'words' ? renderWords() : renderPaletteEntry());
  return box;
}
function seedCard() {
  const s = S.seed; const a = PE.analyze(s.hex, {});
  return h('div', { class: 'slot filled' },
    h('div', { class: 'top' }, h('div', { class: 'dot', style: `background:${s.hex}` }),
      h('div', { class: 'stack-s', style: 'flex:1;min-width:0' }, h('div', { class: 'row' }, h('h3', null, 'Your seed'), h('span', { class: 'mono' }, s.hex.toUpperCase()),
        s.origin === 'descriptor' ? [pill('From descriptor words'), s.tier && tierPill(s.tier)] : pill('Your own color')),
        h('div', { class: 'small muted mono' }, okText(a.screen.oklch)))),
    s.mappedFrom && notice('warn', h('b', null, 'Beyond sRGB. '), `You entered a color outside sRGB (the range of ordinary screens). It is flagged "P3 only" and shown here mapped into sRGB by reducing chroma; the original is kept: ${okText(s.mappedFrom)}.`),
    lockAndNote(s, 'seed', () => commit()),
    PE.hasSupporting(S) && h('div', { class: 'row small' }, h('span', { class: 'muted' }, 'Also in this palette:'), PE.supportSlots(S).map((x) => h('span', { class: 'row', style: 'gap:6px' }, h('span', { class: 'dot-s', style: `background:${x.rec.hex}`, 'aria-hidden': 'true' }), `${x.label} ${x.rec.hex.toUpperCase()}`))),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', onclick: () => setStep('analyze') }, 'Continue to analysis')));
}
function renderKnown() {
  const input = field('seed-input', 'Color', S.input, { mono: true, maxlength: 500, error: S.seedError, placeholder: '#1F5FA8', support: 'Hex, rgb() or oklch(). Colors outside sRGB are flagged "P3 only" and mapped in.',
    oninput: (v) => { S.input = v; save(); }, onenter: (v) => useInput(v) });
  const picker = h('input', { type: 'color', id: 'seed-picker', value: /^#[0-9a-f]{6}$/i.test(S.input) ? S.input : (S.seed ? S.seed.hex : '#1f5fa8'), 'aria-label': 'Pick a color', style: 'width:56px;height:56px;padding:0;border:1px solid var(--line-strong);border-radius:4px;background:none;cursor:pointer;flex:none' });
  picker.addEventListener('input', () => { S.input = picker.value; const t = $('#seed-input'); if (t) t.value = picker.value; save(); });
  return h('div', { class: 'stack-s' }, h('div', { class: 'row', style: 'align-items:flex-start;flex-wrap:nowrap' }, h('div', { style: 'flex:1;min-width:0' }, input), h('div', { style: 'padding-top:20px' }, picker)),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', disabled: S.seed && S.seed.locked, onclick: () => useInput($('#seed-input').value) }, 'Use this color'),
      S.seed && S.seed.locked && h('span', { class: 'small muted' }, 'The seed is locked. Unlock it to replace it.')));
}
function useInput(v) {
  S.input = v; const r = readTypedColor(v); const a = r.a;
  if (!a) { S.seedError = typedColorMessage(r); commit(); return; }
  chooseSeed(a.screen.hex, 'manual', null, { mappedFrom: a.screen.mappedFrom });
}
// palette path (D44): enter a whole existing palette at once, for reviewing a brand that already exists
const MAX_TIER = PE.MAX_PER_TIER;
const paletteUi = { errors: {}, confirm: false };
/**
 * "Harbour Teal #0083A8", "#0083A8", "0083A8" or "oklch(0.5 0.1 220)": a color, with any other text kept as its name.
 * Only explicit color syntax counts (a # hex, a bare six-digit hex with a digit in it, or a CSS color function), because the
 * color parser also reads words such as "bad" or "Cafe" as shorthand hex and would turn a name into a color.
 */
const COLOR_TOKEN = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|\b(?=[0-9a-f]*\d)[0-9a-f]{6}\b/i;
function parseNamedColor(text) {
  const t = (text || '').trim(); if (!t) return null;
  const m = t.match(COLOR_TOKEN);
  if (!m) return { error: true };
  const tok = /^[0-9a-f]{6}$/i.test(m[0]) ? `#${m[0]}` : m[0];
  const a = PE.analyze(tok, {}); if (!a) return { error: true };
  const name = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/[\s,;:–—-]+$|^[\s,;:–—-]+/g, '').replace(/\s{2,}/g, ' ').slice(0, 80);
  return { a, name };
}
function paletteRow(id, label, value, onInput, removable, onRemove) {
  const parsed = parseNamedColor(value);
  const dot = h('span', { class: 'dot', 'aria-hidden': 'true', style: parsed && parsed.a ? `background:${parsed.a.screen.hex}` : 'background:transparent;border-style:dashed' });
  const f = field(id, label, value, { compact: true, mono: false, maxlength: 120, placeholder: id === 'pal-primary' ? 'Kiln Terracotta #B5532A' : 'Name and color, or just #RRGGBB', error: paletteUi.errors[id],
    oninput: (v) => { onInput(v); const p2 = parseNamedColor(v); dot.style.cssText = p2 && p2.a ? `background:${p2.a.screen.hex}` : 'background:transparent;border-style:dashed'; save(); } });
  return h('div', { class: 'pal-row' }, h('div', { style: 'padding-top:26px' }, dot), h('div', { style: 'flex:1;min-width:0' }, f),
    removable && h('div', { style: 'padding-top:22px' }, h('button', { type: 'button', class: 'btn text small', onclick: onRemove, 'aria-label': `Remove ${label}` }, 'Remove')));
}
function renderPaletteEntry() {
  const P = S.paletteInput;
  const lockedAny = (S.seed && S.seed.locked) || PE.supportSlots(S).some((x) => x.rec.locked);
  const tierBlock = (tier) => {
    const list = P[tier]; const name = cap(tier);
    return h('fieldset', { class: 'stack-s pal-tier' }, h('legend', null, `${name} colors`, h('span', { class: 'small muted' }, ` · up to ${MAX_TIER}`)),
      list.map((v, i) => paletteRow(`pal-${tier}-${i}`, `${name} ${i + 1}${i === 0 ? '' : ' (extended)'}`, v, (nv) => { list[i] = nv; }, list.length > 1, () => { list.splice(i, 1); for (const k of Object.keys(paletteUi.errors)) if (k.startsWith(`pal-${tier}-`)) delete paletteUi.errors[k]; commit(); })),
      list.length < MAX_TIER && h('div', null, h('button', { type: 'button', class: 'btn outlined small', onclick: () => { list.push(''); commit(); const el = $(`#pal-${tier}-${list.length - 1}`); if (el) el.focus(); } }, `Add a ${tier} color`)));
  };
  return h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, `Enter the colors you already have, each as a color or as a name and a color (Harbour Teal #0083A8). A color is a hex value (#0083A8 or 0083A8), rgb() or oklch(). Primary is the seed. Secondary 1 and Tertiary 1 set Material's secondary and tertiary roles; Secondary 2–${MAX_TIER} and Tertiary 2–${MAX_TIER} become extended colors with roles of their own. Leave a field empty to skip it.`),
    paletteRow('pal-primary', 'Primary (the seed)', P.primary, (v) => { P.primary = v; }),
    h('div', { class: 'grid cols-2' }, tierBlock('secondary'), tierBlock('tertiary')),
    paletteUi.confirm && !lockedAny && notice('warn', h('div', { class: 'stack-s' }, h('span', null, h('b', null, 'This replaces your current colors. '), 'The seed and every supporting color are swapped for the ones above. Names, notes, proposals and harmonize settings on the replaced colors are dropped, and so are brand neutrals, role overrides and accepted-failure notes.'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled small', onclick: () => usePalette(true) }, 'Replace them'), h('button', { type: 'button', class: 'btn text small', onclick: () => { paletteUi.confirm = false; commit(); } }, 'Cancel')))),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', disabled: lockedAny, onclick: () => usePalette(false) }, 'Use this palette'),
      lockedAny && h('span', { class: 'small muted' }, 'A color is locked. Unlock it to replace the palette.')));
}
function usePalette(confirmed) {
  if ((S.seed && S.seed.locked) || PE.supportSlots(S).some((x) => x.rec.locked)) { paletteUi.confirm = false; commit(); say('A color is locked. Unlock it to replace the palette.'); return; }
  const P = S.paletteInput; const errors = {}; const out = { secondary: [], tertiary: [] };
  const pr = parseNamedColor(P.primary);
  if (!pr) errors['pal-primary'] = 'A primary color is needed.'; else if (pr.error) errors['pal-primary'] = 'That is not a color this tool can read. Try #1F5FA8, or a name and a color: Harbour Teal #0083A8.';
  for (const tier of PE.SUPPORT_TIERS) P[tier].forEach((v, i) => { const r = parseNamedColor(v); if (!r) return; if (r.error) { errors[`pal-${tier}-${i}`] = 'Not a color this tool can read.'; return; } out[tier].push(r); });
  paletteUi.errors = errors;
  if (Object.keys(errors).length) { commit(); const first = $(`#${Object.keys(errors)[0]}`); if (first) first.focus(); say(`${Object.keys(errors).length} field${Object.keys(errors).length === 1 ? '' : 's'} need a fix`); return; }
  if (!confirmed && (S.seed || PE.hasSupporting(S) || (S.neutrals || []).length)) { paletteUi.confirm = true; commit(); return; }
  paletteUi.confirm = false;
  const rec = (r, seed) => ({ hex: r.a.screen.hex, origin: 'manual', tier: null, rationale: '', locked: false, ...(r.name ? { name: r.name } : {}), ...(r.a.screen.mappedFrom ? { mappedFrom: r.a.screen.mappedFrom } : {}), ...(seed ? {} : { lens: null, offset: null }) });
  S.seed = rec(pr, true); S.seedError = '';
  S.supporting = { secondary: out.secondary.map((r) => rec(r)), tertiary: out.tertiary.map((r) => rec(r)) }; S.neutrals = [];
  S.focus = 'primary'; S.target = 'secondary'; S.overrides = { light: {}, dark: {} }; S.accepted = {};
  commit();
  const n = 1 + out.secondary.length + out.tertiary.length;
  say(`Palette set: ${n} color${n === 1 ? '' : 's'}`);
}
// words path
function toggleTerm(row) {
  const on = PE.matchTerms(S.words, IX).matched.some((m) => m.id === row.id);
  if (on) {
    let w = S.words;
    const said = PE.matchTerms(S.words, IX).matched.filter((m) => m.id === row.id).map((m) => m.input);
    for (const p of [row.term, ...row.synonyms, ...(row.studyWords || []), ...(row.strongSynonyms || []), ...said]) w = w.replace(new RegExp(`(^|[\\s,;])${p.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&').replace(/[- ]/g, '[- ]')}(?=$|[\\s,;])`, 'ig'), '$1');
    S.words = w.replace(/\s*,\s*(,\s*)+/g, ', ').replace(/^[\s,]+|[\s,]+$/g, '').replace(/\s{2,}/g, ' ');
  } else S.words = (S.words.trim() ? S.words.trim().replace(/,$/, '') + ', ' : '') + row.term;
  S.searched = false; commit();
}
function renderWords() {
  const res = S.searched ? PE.matchDescriptors(S.words, IX) : null;
  const matchedIds = new Set(PE.matchTerms(S.words, IX).matched.map((m) => m.id));
  const groups = [['perceptual', 'Perceived qualities'], ['personality', 'Brand personality'], ['emotion', 'Associated emotions']];
  const node = h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, field('words-input', 'Descriptor words', S.words, { placeholder: 'calm, trustworthy, modern',
      support: 'Words match the lexicon, its synonyms, the studies\' own words and their forms (calming, calm). A near-synonym lowers the evidence tier one step; any other word is flagged, never guessed.', oninput: (v) => { S.words = v; S.searched = false; save(); }, onenter: () => findSeeds() }),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', onclick: () => findSeeds() }, 'Find seed candidates'))),
    h('details', { open: !S.searched }, h('summary', null, `Vocabulary (${LEX.rows.length} approved terms)`),
      h('div', { class: 'stack', style: 'margin-top:8px' }, groups.map(([cls, title]) => h('div', { class: 'stack-s' }, h('h4', null, title),
        h('div', { class: 'chips' }, LEX.rows.filter((r) => r.class === cls).map((r) => chip(r.term, matchedIds.has(r.id), () => toggleTerm(r)))))))),
    res && renderMatch(res));
  return node;
}
function findSeeds() { S.searched = true; commit(); const m = PE.matchDescriptors(S.words, IX); say(`${m.seeds.length} seed candidates`); }
function renderMatch(res) {
  return h('div', { class: 'stack', 'aria-live': 'polite' },
    h('h3', null, 'Seed candidates'),
    res.matched.length > 0 && h('div', { class: 'row small' }, h('span', { class: 'muted' }, 'Matched:'), res.matched.map((m) => pill(m.via === 'term' ? m.term : `${m.input} → ${m.term}${m.strong ? ' (near-synonym, tier lowered)' : ''}`, m.strong ? 'warn' : 'neutral'))),
    res.unknown.length > 0 && notice('warn', h('b', null, 'Not in the lexicon: '), res.unknown.join(', '), '. These words were left out rather than guessed.'),
    res.conflicts.map((c) => notice('warn', h('b', null, c.type === 'hue' ? 'Words pull against each other. ' : 'Words cannot be combined. '), c.detail)),
    res.note && notice('', res.note),
    res.seeds.length > 0 && [filterBar(false), filteredGrid(res.seeds.map((s) => ({ ...s, acc: s.accessibility })), false, seedCandidateCard)],
    h('p', { class: 'small muted' }, 'Ranked by how well the evidence supports each one. Accessibility is shown beside it and changes nothing unless you turn a filter on.'),
    res.seeds.length > 0 && h('p', { class: 'small muted', 'data-association-note': '' }, 'Each candidate is a color people in the studies associated with these words. An association is not an effect: the research does not show that a color changes how people feel or act.'),
    res.seeds.length > 0 && h('p', { class: 'small muted', 'data-band-note': '' }, 'Color-word bands (blue, green and so on) are design choices, centered on colors the studies measured; their edges are low confidence.'));
}
function seedCandidateCard(s) {
  const acc = { ...s.accessibility, textFix: s.accessibility.textOnWhite ? null : PE.nearestPassingLightness({ l: s.oklch.l, c: s.oklch.c, h: s.oklch.h }, '#ffffff', 4.5) };
  const locked = S.seed && S.seed.locked;
  return h('article', { class: 'card', 'aria-label': `Seed candidate ${s.hex}` },
    swatchBand(s.hex, okText(s.oklch), h('span', { class: 'ok' }, `${cap(s.family)} family · score ${s.score.toFixed(2)}`)),
    h('div', { class: 'cols' },
      h('div', null, h('h4', null, 'Evidence'), h('div', null, tierPill(s.lowestTier)), h('div', { class: 'small muted' }, 'Weakest tier among the terms that support it.'),
        s.beyondTested && h('div', { class: 'small', 'data-beyond-tested': s.beyondTested.side }, h('b', null, `${cap(s.beyondTested.side)} than the study tested. `), `The lightness lean from ${s.beyondTested.terms.join(', ')} was measured on colors between L ${s.beyondTested.range[0].toFixed(2)} and ${s.beyondTested.range[1].toFixed(2)}; this one is at L ${s.oklch.l.toFixed(2)}, so the lean is extended here. Low confidence.`),
        s.supporting.length > 0 && h('ul', null, s.supporting.map((t) => h('li', null, h('b', null, t.term), t.contribution ? ` ${t.contribution > 0 ? '+' : ''}${t.contribution.toFixed(2)}` : ' (range met)', ' ', h('span', { class: 'muted small' }, `· ${t.tier}`)))),
        s.conflicting.length > 0 && [h('div', { class: 'small' }, h('b', null, 'Works against:')), h('ul', null, s.conflicting.map((t) => h('li', null, `${t.term} ${t.contribution.toFixed(2)}`)))],
        s.unaddressed.length > 0 && h('div', { class: 'small muted' }, `Not addressed: ${s.unaddressed.map((t) => t.term).join(', ')}`),
        s.sources.length > 0 && h('div', { class: 'small muted' }, 'Sources: ', sourceLinks(s.sources))),
      a11yColumn(acc, fixLine(acc))),
    h('div', { class: 'foot' }, h('button', { type: 'button', class: 'btn filled small', disabled: locked, title: locked ? 'The seed is locked' : null,
      onclick: () => chooseSeed(s.hex, 'descriptor', s.lowestTier, { words: S.words }) }, 'Use as seed')));
}

// --- Step 2: analyze -----------------------------------------------------------------------------------------------
/** Every brand color in display order: [{ id, label, rec }], primary first. */
function brandList() { return [{ id: 'primary', label: 'Primary', rec: S.seed }, ...PE.supportSlots(S), ...PE.neutralSlots(S)]; }
function analyzeOverview(list) {
  const map = Object.fromEntries(list.map((x) => [x.id, x.rec.hex]));
  const cvd = PE.cvdDistinctPairs(map);
  const labelOf = (id) => (list.find((x) => x.id === id) || {}).label || id;
  const rows = list.map((x) => {
    const a = PE.analyze(x.rec.hex, printLuts()); const p = a.print[selId()];
    const acc = PE.accessibilityOf(x.rec.hex);
    const mine = cvd.filter((f) => f.a === x.id || f.b === x.id);
    const partners = [...new Set(mine.map((f) => labelOf(f.a === x.id ? f.b : f.a)))];
    return [h('span', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, h('span', { class: 'dot-s', style: `background:${x.rec.hex}`, 'aria-hidden': 'true' }), h('span', null, h('b', null, x.label), x.rec.name ? h('span', { class: 'muted' }, ` · ${x.rec.name}`) : null), x.choice === 'proposal' ? pill('Proposal') : null),
      h('span', { class: 'mono' }, x.rec.hex.toUpperCase()),
      p ? h('span', { class: 'mono' }, p.cmyk.join(' / ')) : h('span', { class: 'muted' }, '—'),
      p ? (p.inGamut ? pill(`✓ ΔE00 ${p.gamutDE00.toFixed(1)}`, 'pass') : pill(`✕ ΔE00 ${p.gamutDE00.toFixed(1)}`, 'fail')) : h('span', { class: 'muted' }, '—'),
      h('span', { class: 'mono' }, ratioText(acc.vsWhite)), h('span', { class: 'mono' }, ratioText(acc.vsBlack)),
      partners.length ? pill(`! Close to ${partners.join(', ')}`, 'warn') : pill('✓ Distinct', 'pass'),
      // Visible text "Details" is the start of the accessible name (WCAG 2.5.3); aria-pressed says which one is shown below.
      h('button', { type: 'button', class: 'btn text small', 'aria-pressed': String(S.focus === x.id), 'aria-label': `Details for ${x.label}`, onclick: () => { S.focus = x.id; commit(); const t = $('#detail-title'); if (t) t.focus(); } }, 'Details')];
  });
  return h('div', { class: 'stack-s' }, h('h3', null, `Every color at a glance (${list.length})`),
    table(['Color', 'Hex', `CMYK, ${selName()}`, 'Print gamut', 'On white', 'On black', 'Color-blind views', 'Details'], rows, [4, 5]),
    h('p', { class: 'small muted' }, cvd.length ? `Close under color-blind simulation (ΔE00 under 10, a convention): ${cvd.map((f) => `${labelOf(f.a)} and ${labelOf(f.b)} under ${f.type} (${f.dE00.toFixed(1)})`).join('; ')}. Pair those colors with a label, shape or position, not color alone (WCAG 1.4.1).` : 'Every pair stays distinct under protan, deutan and tritan simulation (Machado et al. 2009, full severity).'));
}
function renderAnalyze() {
  const list = brandList();
  const cur = list.find((x) => x.id === S.focus) || list[0];
  const many = list.length > 1;
  const a = PE.analyze(cur.rec.hex, printLuts());
  const p = a.print[selId()];
  const prof = PROFILES.find((x) => x.id === S.profile) || PROFILES[0];
  const isClient = selId() === PE.CLIENT_ID;
  const spotCard = renderSpot(a, many ? cur.label : 'the seed');
  return h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, h('h2', { id: 'panel-title', tabindex: '-1' }, many ? 'Analyze the palette' : 'Analyze the seed'),
      h('p', { class: 'lead' }, many ? 'Every color side by side first, then screen values, what a press can print and a spot-color scorer for one color at a time.' : 'Screen values, what a press can print, and a scorer for spot colors you already have values for.')),
    many && analyzeOverview(list),
    many && h('div', { class: 'stack-s' }, h('h3', { id: 'detail-title', tabindex: '-1' }, `Details: ${cur.label}${cur.rec.name ? ` · ${cur.rec.name}` : ''}`),
      // Up to seven colors: Material 3 segmented buttons hold 2 to 5 options, so this is a single-select chip set (the only chip set on this step).
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Color to analyze' }, list.map((x) => chip(x.label, x.id === cur.id, () => { S.focus = x.id; commit(); const b = $(`#focus-${x.id}`); if (b) b.focus(); }, null, `focus-${x.id}`)))),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'stack' },
        h('div', { class: 'big-sw', style: `background:${a.screen.hex};color:${inkOn(a.screen.hex)}` }, h('span', { class: 'hex' }, a.screen.hex.toUpperCase()), h('span', { class: 'mono small' }, okText(a.screen.oklch))),
        h('h4', null, 'Screen'),
        h('dl', { class: 'kv' }, h('dt', null, 'sRGB'), h('dd', null, a.screen.srgb.join(', ')), h('dt', null, 'OKLCH'), h('dd', null, okText(a.screen.oklch)),
          h('dt', null, 'HCT'), h('dd', null, `hue ${a.screen.hct[0]}  chroma ${a.screen.hct[1]}  tone ${a.screen.hct[2]}`),
          h('dt', null, 'Lab D50'), h('dd', null, `${a.labD50.l.toFixed(1)}, ${a.labD50.a.toFixed(1)}, ${a.labD50.b.toFixed(1)}`),
          h('dt', null, 'Beyond sRGB'), h('dd', null, cur.rec.mappedFrom ? `P3 only, mapped in from ${okText(cur.rec.mappedFrom)}` : 'No')),
        h('p', { class: 'small muted' }, 'Lab D50 is the hub for print and spot color: ICC profiles and Pantone reference values use it.')),
      h('div', { class: 'stack' }, h('h4', null, 'Print'),
        h('div', { class: 'stack-s', role: 'group', 'aria-label': 'Print condition' }, REGIONS.map((r) => h('div', { class: 'stack-xs' }, h('span', { class: 'small muted' }, `${r.label}`),
          segmented(PROFILES.filter((x) => x.region === r.id).map((x) => ({ id: x.id, label: x.short })), selId(), (id) => { S.profile = id; if (S.client) S.client.selected = false; commit(); }, r.label, 'seg-wrap'))),
          // The client's condition (D52): one option, so a one-button group; it joins the six as one single choice across the groups.
          CL.cond && h('div', { class: 'stack-xs' }, h('span', { class: 'small muted' }, 'Client printer'),
            segmented([{ id: PE.CLIENT_ID, label: CL.cond.short }], selId(), () => { S.client.selected = true; commit(); }, 'Client printer', 'seg-wrap'))),
        clientBlock(),
        isClient ? clientNote() : h('p', { class: 'small' }, h('b', null, `${regionName(prof.region)}. `), prof.where),
        isClient ? printCard(a, p) : lutStatus === 'loading' ? h('p', { class: 'muted' }, 'Loading print data…') : lutStatus === 'failed' || !p ? notice('warn', 'The print lookup tables did not load, so print values are unavailable. Screen values above still work.') : printCard(a, p))),
    lutStatus === 'ready' && printTable(a),
    spotCard);
}
/** Add, replace or remove the client's profile (D52), with the reason when a file is refused. */
function clientBlock() {
  const input = h('input', { type: 'file', id: 'client-file', accept: '.icc,.icm', style: 'display:none', 'aria-label': 'Add a client printer profile', tabindex: '-1' });
  input.addEventListener('change', () => { const f = input.files && input.files[0]; input.value = ''; if (f) addClientProfile(f); });
  return h('div', { class: 'stack-s', id: 'client-block' },
    !CL.cond && !CL.busy && h('p', { class: 'small muted' }, "Have the printer's own ICC profile? Add it as the client's condition beside these six. The file is checked first and is saved with the project."),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn outlined small', id: 'client-add', disabled: CL.busy, onclick: () => input.click() }, CL.cond ? 'Replace client profile…' : 'Add client profile…'),
      CL.cond && h('button', { type: 'button', class: 'btn text small', id: 'client-remove', disabled: CL.busy, onclick: removeClientProfile }, 'Remove client profile'),
      input),
    CL.busy && h('p', { class: 'muted' }, CL.status === 'restoring' ? 'Restoring the client profile…' : 'Checking the profile…'),
    CL.error && notice('fail', h('b', null, CL.error.title), CL.error.text),
    CL.storeNote && notice('warn', CL.storeNote));
}
/** What the client's condition is, how it was checked, and its ink limit (estimate or the printer's figure). */
function clientNote() {
  const c = CL.cond, m = S.client, i = c.info, est = c.estimate;
  const same = PE.builtInMatch(c.profileSha256, lutStatus === 'ready' ? luts : {});
  const idLine = i.idCheck === 'match' ? 'Its Profile ID, the fingerprint inside the file, matches its contents.' : i.idCheck === 'absent' ? 'It carries no Profile ID, so its contents could not be checked against one.' : 'Version 2 profiles carry no Profile ID to check.';
  return h('div', { class: 'stack-s' },
    h('p', { class: 'small' }, h('b', null, "Client's condition. "), `${c.label}${m.fileName && m.fileName.replace(/\.(icc|icm)$/i, '') !== c.label.replace(/\.(icc|icm)$/i, '') ? `, from the file ${m.fileName}` : ''} (${Math.round(m.size / 1024).toLocaleString('en-US')} KB, ICC version ${i.version}). Converted in this page by LittleCMS, with the same intent as the six tables. It is the client's own condition, not a reference one, so its values are only as good as the file. ${idLine}`),
    same && h('p', { class: 'small muted' }, `This is the same file the ${(PROFILES.find((x) => x.id === same.id) || {}).short || same.label} table is computed from (identical SHA-256).`),
    h('p', { class: 'small muted' }, "Saved with the project: the project file carries the profile, and every export and the palette review show this condition, named as the client's."),
    field('client-limit', 'Ink limit the printer states (%)', m.statedLimit == null ? '' : String(m.statedLimit), { compact: true, onchange: setStatedLimit, onenter: setStatedLimit, error: CL.limitError,
      support: est ? `Estimated from the profile: about ${est.rounded}%, the highest total ink its tables give (low confidence). A limit the printer states replaces it; leave this blank to use the estimate.` : 'The profile gave no estimate. Enter the limit the printer states.' }));
}
function printCard(a, p) {
  const bars = [['C', p.cmyk[0], '#00A0DC'], ['M', p.cmyk[1], '#D6006E'], ['Y', p.cmyk[2], '#F2C600'], ['K', p.cmyk[3], '#222']];
  const noLimit = p.tacLimit == null, over = !noLimit && p.tac > p.tacLimit, est = !!p.limitEstimated;
  const limitText = est ? `Total ink ${p.tac}% of about ${p.tacLimit}%, estimated from the profile` : `Total ink ${p.tac}% of a ${p.tacLimit}% limit${p.client ? ', as the printer states' : ''}`;
  return h('div', { class: 'stack' },
    h('div', { class: 'cmyk', role: 'group', 'aria-label': 'CMYK values' }, bars.map(([n, v, c]) => h('div', { class: 'bar' }, h('b', null, n), h('div', { class: 't' }, h('i', { style: `width:${v}%;background:${c}` })), h('span', { class: 'mono' }, `${v}%`)))),
    noLimit ? h('div', { class: 'small' }, `Total ink ${p.tac}%. This profile states no ink limit, so there is nothing to check it against.`) : h('div', { class: 'row small' }, h('span', null, limitText), est ? pill(over ? '! Over the estimate' : '✓ Within the estimate', over ? 'warn' : 'pass') : pill(over ? '✕ Over limit' : '✓ Within limit', over ? 'fail' : 'pass')),
    h('div', { class: 'small muted' }, p.client ? `Rendering intent: ${p.intent}. Converted directly from the client's profile, not from a table. Brand values, not proofs.` : `Rendering intent: ${p.intent}. Brand values, not proofs.`),
    h('h4', null, 'Screen color and what the press can hold'),
    h('div', { class: 'pair' }, h('div', { style: `background:${a.screen.hex};color:${inkOn(a.screen.hex)}` }, 'Screen', h('span', null, a.screen.hex.toUpperCase())),
      h('div', { style: `background:${p.printableNeighbor.hex};color:${inkOn(p.printableNeighbor.hex)}` }, 'Press neighbor', h('span', null, p.printableNeighbor.hex.toUpperCase()))),
    h('div', { class: 'row small' }, p.inGamut ? pill(`✓ Printable: ΔE00 ${p.gamutDE00.toFixed(1)}`, 'pass') : pill(`✕ Out of print gamut: ΔE00 ${p.gamutDE00.toFixed(1)} (flag above 2.0)`, 'fail'), tierPill('supported but contested')),
    p.note && notice('', p.note),
    !p.inGamut && !p.note && h('div', { class: 'small muted' }, 'Screen and print differ visibly. The press neighbor is the closest color this profile can print. The 2.0 threshold is a convention.'));
}
function printTable(a) {
  const c = a.print[PE.CLIENT_ID];
  const clientRow = c && h('tr', null, h('td', null, `${c.label} (client)`), h('td', null, "Client's printer"), c.cmyk.map((v) => h('td', { class: 'num' }, v)),
    h('td', { class: 'num' }, c.tacLimit == null ? `${c.tac} / none` : c.limitEstimated ? `${c.tac} / about ${c.tacLimit}%` : `${c.tac} / ${c.tacLimit}%`),
    h('td', null, c.inGamut ? pill(`✓ ΔE00 ${c.gamutDE00.toFixed(1)}`, 'pass') : pill(`✕ ΔE00 ${c.gamutDE00.toFixed(1)}`, 'fail')));
  return h('div', { class: 'stack-s' }, h('h4', null, `All ${PROFILES.length} print conditions${c ? " and the client's" : ''}`), h('div', { class: 'tbl-wrap' }, h('table', null,
    h('thead', null, h('tr', null, ['Profile', 'Region', 'C', 'M', 'Y', 'K', 'Total ink', 'Print gamut'].map((t, i) => h('th', { class: i > 1 && i < 7 ? 'num' : '' }, t)))),
    h('tbody', null, PROFILES.map((x) => { const p = a.print[x.id]; return h('tr', null, h('td', null, x.short), h('td', null, regionName(x.region)), p.cmyk.map((v) => h('td', { class: 'num' }, v)), h('td', { class: 'num' }, p.tacLimit == null ? `${p.tac} / none stated` : `${p.tac} / ${p.tacLimit}%`),
      h('td', null, p.inGamut ? pill(`✓ ΔE00 ${p.gamutDE00.toFixed(1)}`, 'pass') : pill(`✕ ΔE00 ${p.gamutDE00.toFixed(1)}`, 'fail'))); }), clientRow))),
    h('p', { class: 'small muted' }, 'CMYK is rounded to whole percent. The lookup tables agree with LittleCMS to ΔE00 0.15 (95th percentile) and 0.99 (worst case) on the printed color, across all six.'),
    c && h('p', { class: 'small muted' }, "The client's row is converted directly by LittleCMS in this page, so it carries no table error; it is only as accurate as the client's file."));
}
function renderSpot(a, against) {
  const parsed = PE.parseEntries(S.spot.text, { illuminant: S.spot.illum });
  const result = parsed.entries.length ? PE.score(a.labD50, parsed.entries, 3) : null;
  const book = (k, title) => result && h('div', { class: 'stack-s' }, h('h4', null, title), result[k].length === 0 ? h('div', { class: 'small muted' }, 'No entries for this book.') :
    h('div', { class: 'tbl-wrap' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Name (approx.)'), h('th', { class: 'num' }, 'ΔE00'), h('th', null, 'Match'), h('th', null, 'Source'))),
      h('tbody', null, result[k].map((r) => h('tr', null, h('td', null, `${r.name} (approx.)`), h('td', { class: 'num' }, r.dE00.toFixed(1)),
        h('td', null, pill(r.band, r.dE00 <= 2 ? 'pass' : r.dE00 <= 3 ? 'warn' : r.dE00 <= 5 ? 'warn' : 'fail')), h('td', { class: 'small' }, r.source === 'hex' ? 'Screen hex: weaker' : 'Lab you entered')))))));
  return h('div', { class: 'sect stack' },
    h('div', { class: 'stack-s' }, h('h3', null, 'Spot color scorer'),
      h('p', { class: 'lead' }, `No Pantone data is bundled. Paste names and Lab values from a source you are licensed to use; they are scored against ${against || 'the seed'} by ΔE2000, Coated and Uncoated separately. The result is a shortlist, not a specification.`)),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'stack-s' }, field('spot-text', 'Names and Lab values', S.spot.text, { textarea: true, mono: true, rows: 6, placeholder: 'name, L, a, b   (add " C" or " U" to the name)\nExample Blue C, 40.1, 4.2, -45.3', support: 'One per line: name, L, a, b. Comma, tab or semicolon. A hex value in place of Lab is accepted but weaker.',
        oninput: (v) => { S.spot.text = v; save(); } }),
        h('div', { class: 'row' }, segmented([{ id: 'D50', label: 'Lab is D50' }, { id: 'D65', label: 'Lab is D65' }], S.spot.illum, (id) => { S.spot.illum = id; commit(); }, 'Illuminant of the pasted Lab'),
          h('button', { type: 'button', class: 'btn outlined', onclick: () => commit() }, 'Score'))),
      h('div', { class: 'stack' }, parsed.errors.length > 0 && notice('warn', h('b', null, 'Skipped: '), parsed.errors.map((e) => `line ${e.line} (${e.reason})`).join('; ')),
        result ? [book('C', 'Coated'), book('U', 'Uncoated')] : h('p', { class: 'small muted' }, `Target: Lab D50 ${a.labD50.l.toFixed(1)}, ${a.labD50.a.toFixed(1)}, ${a.labD50.b.toFixed(1)}. Matches appear here. Bands: under 1 near-identical, 1–2 close, 2–3 acceptable, 3–5 loose, over 5 no good match (industry practice, not a standard).`),
        result && h('p', { class: 'small muted' }, 'Verify against a current physical guide under D50 light before a client commits. Guides drift; replace them every 12–18 months.'))));
}

// --- Step 3: supporting colors -------------------------------------------------------------------------------------
// Each tier holds up to MAX_TIER colors (D44). Secondary 1 and Tertiary 1 set Material's secondary and tertiary role
// palettes; Secondary 2–3 and Tertiary 2–3 are extended colors with roles of their own. A pick from a lens goes to the
// slot chosen under "Send picks to".
const supportUi = { open: { secondary: false, tertiary: false }, errors: {}, fix: {}, fixBusy: '' };
const tierList = (tier) => S.supporting[tier];
const slotLabel = (tier, i) => `${cap(tier)} ${i + 1}`;
function targetOf() {
  const m = /^(secondary|tertiary)([23])?$/.exec(S.target || '') || [null, 'secondary', null];
  const tier = m[1]; const i = Math.min(m[2] ? Number(m[2]) - 1 : 0, tierList(tier).length, MAX_TIER - 1);
  return { tier, i, id: PE.slotId(tier, i), label: slotLabel(tier, i), rec: tierList(tier)[i] || null };
}
function setTarget(tier, i) { S.target = PE.slotId(tier, i); }
/** Role names of a slot and the reorder bookkeeping live in the engine (project.js), so they are tested there (D44, D47). */
const remapTier = (tier, order, oldLen) => PE.remapTier(S, tier, order, oldLen);
function useSupporting(cand, lens) {
  const t = targetOf(); if (t.rec && t.rec.locked) return;
  if (t.rec && t.rec.origin === 'manual') { // an existing brand color keeps its place; the pick becomes its proposal (D47)
    const dropped = PE.setProposal(S, t.tier, t.i, { hex: cand.hex, origin: `harmony:${lens}`, tier: cand.tier, lens, offset: cand.offset, ...(cand.mappedFrom ? { mappedFrom: cand.mappedFrom } : {}) });
    commit();
    say(`${cand.hex} is now the proposal for ${t.label}.${PE.choiceOf(t.rec) === 'proposal' ? ' It is in use.' : ` ${t.rec.hex.toUpperCase()} stays in use until you choose Proposal.`}${dropped > 0 ? ` ${dropped} note${dropped === 1 ? '' : 's'} on the earlier proposal ${dropped === 1 ? 'was' : 'were'} dropped.` : ''}`);
    return;
  }
  const list = tierList(t.tier);
  const rec = { hex: cand.hex, origin: `harmony:${lens}`, tier: cand.tier, lens, offset: cand.offset, rationale: t.rec ? t.rec.rationale : '', locked: false,
    ...(t.rec && t.rec.name ? { name: t.rec.name } : {}), ...(t.rec && t.rec.harmonize ? { harmonize: true } : {}) };
  list[t.i] = rec; supportUi.open[t.tier] = false;
  commit(); say(`${t.label} set to ${cand.hex}`);
}
function targetPicker() {
  const opts = [];
  for (const tier of PE.SUPPORT_TIERS) {
    const list = tierList(tier);
    list.forEach((r, i) => opts.push({ id: PE.slotId(tier, i), label: slotLabel(tier, i), extra: `· ${r.hex.toUpperCase()} · ${r.origin === 'manual' ? 'existing' : 'generated'}${r.locked ? ' · locked' : ''}` }));
    if (list.length < MAX_TIER) opts.push({ id: PE.slotId(tier, list.length), label: slotLabel(tier, list.length), extra: `· ${list.length ? 'new' : 'empty'}` });
  }
  const t = targetOf();
  return radioList('target', 'Send picks to', opts, t.id, (id) => { const m = /^(secondary|tertiary)([23])?$/.exec(id); setTarget(m[1], m[2] ? Number(m[2]) - 1 : 0); commit(); },
    h('p', { class: 'small muted' }, !t.rec ? `A pick fills ${t.label}.` : t.rec.origin === 'manual' ? `A pick becomes the proposal for ${t.label}. Your existing ${t.rec.hex.toUpperCase()} stays in use until you choose Proposal.` : `A pick replaces ${t.label} (${t.rec.hex.toUpperCase()}).`));
}
function renderSupport() {
  const seed = S.seed.hex;
  const lensKeys = Object.keys(PE.LENSES);
  const lens = PE.LENSES[S.lens] || PE.LENSES.complementary;
  const off = S.offsets[S.lens];
  const opts = off ? { offsets: off } : {};
  const cands = PE.harmonyCandidates(seed, S.lens, opts).map((c) => ({ ...c, acc: c.accessibility, cvd: c.accessibility.cvdVsSeed }));
  return h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, h('h2', { id: 'panel-title', tabindex: '-1' }, 'Choose supporting colors'),
      h('p', { class: 'lead' }, 'Each lens proposes colors from a rule, with its evidence on the card; the evidence is weak for classical wheel geometry. Treat the lenses as a starting vocabulary.'),
      h('p', { class: 'small muted' }, `Up to ${MAX_TIER} secondary and ${MAX_TIER} tertiary colors. Secondary 1 and Tertiary 1 set Material's secondary and tertiary roles; the others become extended colors, each with its own color, on-color, container and on-container roles.`)),
    h('div', { class: 'grid cols-2' }, PE.SUPPORT_TIERS.map((tier) => tierColumn(tier))),
    neutralsBlock(),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'stack-s' },
      radioList('lens', 'Lens', lensKeys.map((k) => ({ id: k, label: PE.LENSES[k].name, extra: `· ${PE.LENSES[k].tier === 'low confidence' ? 'low confidence' : 'supported but contested'}` })), S.lens in PE.LENSES ? S.lens : 'complementary', (k) => { S.lens = k; commit(); }),
      notice('', h('b', null, `${lens.name}: `), PE.TIER_NOTE[lens.tier], ` Hue offsets are computed on the ${PE.WHEEL}; an artist's RYB wheel or an RGB wheel gives different complements for the same color.`),
      h('div', { class: 'row' }, h('div', { style: 'width:min(100%,320px)' }, field('offsets', 'Hue offsets in degrees (editable)', (off || lens.offsets).join(', '), { compact: true, mono: true,
        onchange: (v) => { const n = v.split(/[\s,;]+/).filter(Boolean).map(Number); if (n.length && n.every((x) => Number.isFinite(x) && Math.abs(x) <= 360)) { S.offsets[S.lens] = n; } commit(); } })),
        off && h('button', { type: 'button', class: 'btn text', onclick: () => { delete S.offsets[S.lens]; commit(); } }, 'Reset offsets'))),
      targetPicker()),
    filterBar(true), filteredGrid(cands, true, (c) => harmonyCard(c)));
}
function harmonyCard(c) {
  const acc = c.accessibility;
  const cvd = c.cvd;
  const t = targetOf(); const locked = t.rec && t.rec.locked;
  const cvdNode = cvd.length ? h('div', null, pill(`✕ Collapses against the seed under ${[...new Set(cvd.map((f) => f.type))].join(', ')}`, 'fail'), h('div', { class: 'small muted' }, cvd.map((f) => `${f.type} ΔE00 ${f.dE00.toFixed(1)}`).join(' · ') + ' (flagged under 10)')) : pill('✓ Distinct from the seed under all three color-blind views', 'pass');
  return h('article', { class: 'card', 'aria-label': `${c.lensName} candidate ${c.hex}` },
    swatchBand(c.hex, okText(c.oklch), h('span', { class: 'ok' }, `${c.lensName} ${c.offset > 0 ? '+' : ''}${c.offset}°`)),
    h('div', { class: 'cols' },
      h('div', null, h('h4', null, 'Evidence'), h('div', null, tierPill(c.tier)), h('div', { class: 'small muted' }, c.tierNote),
        c.mappedFrom && h('div', { class: 'small' }, `Beyond sRGB: mapped in from ${okText(c.mappedFrom)}.`),
        h('div', { class: 'small' }, h('b', null, 'Harmony score '), h('span', { class: 'mono' }, c.harmony.score.toFixed(2)), ' ', pill('Advisory · lab-patch model', 'warn')),
        h('div', { class: 'small muted' }, 'Ou & Luo (2006) two-color model against the seed. Fitted on color patches on gray (R² 0.71), not brand contexts, so it is advisory, not a pass or fail.')),
      a11yColumn(acc, h('div', { class: 'stack-s' }, cvdNode, fixLine(acc)))),
    h('div', { class: 'foot' }, h('button', { type: 'button', class: 'btn outlined small', disabled: locked, title: locked ? `${t.label} is locked` : null, onclick: () => useSupporting(c, c.lens) }, `${t.rec && t.rec.origin === 'manual' ? 'Propose for' : 'Use for'} ${t.label}`)));
}
function tierColumn(tier) {
  const list = tierList(tier);
  const showEmpty = list.length === 0 || (supportUi.open[tier] && list.length < MAX_TIER);
  return h('div', { class: 'stack-s' }, h('div', { class: 'row-between' }, h('h3', null, `${cap(tier)} colors`), h('span', { class: 'small muted' }, `${list.length} of ${MAX_TIER}`)),
    list.map((rec, i) => supportSlot(tier, i, rec)),
    showEmpty && emptySlot(tier, list.length),
    !showEmpty && list.length < MAX_TIER && h('div', null, h('button', { type: 'button', class: 'btn outlined small', onclick: () => { supportUi.open[tier] = true; setTarget(tier, list.length); commit(); const el = $(`#manual-${PE.slotId(tier, list.length)}`); if (el) el.focus(); } }, `Add a ${tier} color`)));
}
function roleNote(tier, i) {
  return h('div', { class: 'small muted' }, i === 0 ? `Sets Material's ${tier} role palette.` : `Extended color: its own ${tier}${i + 1}, on-color, container and on-container roles.`);
}
function emptySlot(tier, i) {
  const id = PE.slotId(tier, i); const t = targetOf();
  return h('div', { class: 'slot' }, h('div', { class: 'top' }, h('div', { class: 'dot', style: 'background:transparent;border-style:dashed' }),
    h('div', null, h('h3', null, slotLabel(tier, i)), h('div', { class: 'small muted' }, t.id === id ? 'Empty. Pick a candidate below, or enter your own color.' : 'Empty. Enter your own color, or choose this slot under "Send picks to".'), roleNote(tier, i))),
    manualEntry(tier, i),
    i > 0 && h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn text', onclick: () => { supportUi.open[tier] = false; if (t.id === id) setTarget(tier, 0); commit(); } }, 'Cancel')));
}
const distanceLabel = PE.distanceLabel, deBetween = PE.deBetween; // D47 labels live in the engine (review.js)
/** Existing color beside its proposal, the distance between them, and the switch that decides which one exports (D47). */
function compareBlock(tier, i, s) {
  const p = s.proposal; const label = slotLabel(tier, i); const use = PE.choiceOf(s);
  const d = deBetween(s.hex, p.hex);
  const side = (title, hex, sub, on) => h('div', { class: `cmp-side${on ? ' on' : ''}` }, h('div', { class: 'cmp-sw', style: `background:${hex};color:${inkOn(hex)}` }, h('span', { class: 'mono' }, hex.toUpperCase())),
    h('div', { class: 'small' }, h('b', null, title), on ? ' · in use' : ''), h('div', { class: 'small muted' }, sub));
  const pSub = p.origin === 'manual' ? 'Typed as an alternative' : p.origin === 'fix' ? 'Nearest fix for color-blind views' : `From the ${(PE.LENSES[p.lens] || {}).name || 'lens'} lens${p.offset != null ? ` (${p.offset > 0 ? '+' : ''}${p.offset}°)` : ''}`;
  return h('div', { class: 'stack-s cmp' }, h('h4', null, `Existing or proposal for ${label}`),
    h('div', { class: 'cmp-row' }, side('Existing', s.hex, 'The brand\'s color as entered', use === 'existing'),
      h('div', { class: 'cmp-gap small' }, h('span', { class: 'mono' }, `ΔE00 ${d.toFixed(1)}`), h('span', { class: 'muted' }, distanceLabel(d))),
      side('Proposal', p.hex, pSub, use === 'proposal')),
    h('div', { class: 'row' }, h('div', { id: `cmp-${PE.slotId(tier, i)}` }, segmented([{ id: 'existing', label: 'Use existing' }, { id: 'proposal', label: 'Use proposal' }], use, (v) => {
      if (s.locked) return; if (PE.setChoice(S, tier, i, v)) { commit(); say(`${label} now uses the ${v === 'proposal' ? `proposal ${p.hex.toUpperCase()}` : `existing ${s.hex.toUpperCase()}`}. Palette, checks and exports follow.`); const b = $(`#cmp-${PE.slotId(tier, i)} button[aria-pressed="true"]`); if (b) b.focus(); } }, `Color used for ${label}`, null, s.locked)),
      h('button', { type: 'button', class: 'btn text small', disabled: s.locked, onclick: () => { const n = PE.clearProposal(S, tier, i); commit(); say(`Proposal removed. ${label} uses ${s.hex.toUpperCase()}.${n > 0 ? ` ${n} note${n === 1 ? '' : 's'} on the proposal ${n === 1 ? 'was' : 'were'} dropped.` : ''}`); } }, 'Remove proposal')),
    s.locked && h('div', { class: 'small muted' }, 'Locked: unlock this color to switch or change the proposal.'),
    h('p', { class: 'small muted' }, 'Palette and roles, Checks and every export use the side that is in use. Notes and role overrides stay with the side they were written for.'));
}
/** Flag for a gray in an accent slot, with the offer to keep it as a brand neutral (D47). */
function neutralFlag(tier, i, s) {
  const nn = PE.nearNeutral(s.hex); if (!nn.near) return null;
  const list = tierList(tier); const full = (S.neutrals || []).length >= PE.MAX_NEUTRALS; const lockedBelow = list.slice(i + 1).some((x) => x.locked);
  const why = s.locked ? 'Unlock this color first.' : full ? `The brand neutrals are full (${PE.MAX_NEUTRALS}).` : lockedBelow ? 'A locked color below would move up. Unlock it first.' : null;
  return notice('warn', h('div', { class: 'stack-s' }, h('span', null, h('b', null, 'This looks like a neutral. '), `Its chroma is ${nn.chroma}. Roles keep only a color's hue and chroma (Material sets the tone of every role), so this color's own lightness, tone ${nn.tone}, is lost and its roles land among the neutral roles. Two grays of different lightness give practically the same roles.`),
    h('span', { class: 'small' }, 'As a brand neutral it is kept as a swatch at tone ' + nn.tone + ' in every export, and the neutral roles still come from the seed.'),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined small', disabled: !!why, onclick: () => { const lab = slotLabel(tier, i); if (PE.moveToNeutrals(S, tier, i)) { commit(); say(`${s.hex.toUpperCase()} moved to Brand neutrals as Neutral ${S.neutrals.length}.${list[i] ? ` ${slotLabel(tier, i + 1)} moved up to ${lab}.` : ''}`); } } }, 'Treat as neutral'),
      why && h('span', { class: 'small muted' }, why))));
}
function supportSlot(tier, i, s) {
  const list = tierList(tier); const id = PE.slotId(tier, i); const label = slotLabel(tier, i);
  const c = PE.chosenOf(s); const existing = s.origin === 'manual';
  const harm = i > 0 ? PE.harmonizeToward(c.hex, S.seed.hex) : null;
  return h('div', { class: 'slot filled' },
    h('div', { class: 'top' }, h('div', { class: 'dot', style: `background:${s.hex}` }), h('div', { class: 'stack-s', style: 'flex:1;min-width:0' }, h('div', { class: 'row' }, h('h3', null, label), h('span', { class: 'mono' }, s.hex.toUpperCase())),
      h('div', { class: 'row' }, existing ? [pill('Existing color'), s.proposal && pill(PE.choiceOf(s) === 'proposal' ? 'Proposal in use' : 'Has a proposal', PE.choiceOf(s) === 'proposal' ? 'warn' : '')] : [pill(`Generated · ${(PE.LENSES[s.lens] || {}).name || 'lens'}`), s.tier && tierPill(s.tier)]), roleNote(tier, i))),
    s.mappedFrom && notice('warn', h('b', null, 'Beyond sRGB. '), `Entered outside sRGB and mapped in by reducing chroma; the original is kept: ${okText(s.mappedFrom)}.`),
    existing && neutralFlag(tier, i, s),
    existing && s.proposal && compareBlock(tier, i, s),
    existing && !s.proposal && h('p', { class: 'small muted' }, `To compare an alternative, choose ${label} under "Send picks to" and use "Propose for ${label}" on a candidate, or type one below.`),
    manualEntry(tier, i, true),
    existing && fixRow(tier, i, s),
    existing && proposalEntry(tier, i, s),
    lockAndNote(s, `sup-${id}`, () => commit()),
    harm && h('div', { class: 'stack-s' }, toggleSwitch(s.harmonize ? 'Harmonized toward the primary (roles only)' : 'Harmonize toward the primary (roles only)', !!s.harmonize, (v) => { if (v) s.harmonize = true; else delete s.harmonize; commit(); }, s.locked),
      h('div', { class: 'small muted' }, harm.dE00 < 0.5 ? 'Already close to the primary\'s hue: harmonizing would change almost nothing.' :
        `${s.harmonize ? 'Roles are built from' : 'Harmonizing would build the roles from'} ${harm.hex.toUpperCase()}: hue ${harm.hueShift > 0 ? '+' : ''}${harm.hueShift}° toward the primary, ΔE00 ${harm.dE00} from the color in use. The brand token keeps ${c.hex.toUpperCase()}.`)),
    h('div', { class: 'row' },
      i > 0 && h('button', { type: 'button', class: 'btn text', disabled: s.locked || list[i - 1].locked, title: s.locked || list[i - 1].locked ? 'A locked color keeps its place' : null,
        onclick: () => { const n = list.length; [list[i - 1], list[i]] = [list[i], list[i - 1]]; const order = [...Array(n).keys()]; [order[i - 1], order[i]] = [order[i], order[i - 1]]; remapTier(tier, order, n); commit(); say(`${label} is now ${slotLabel(tier, i - 1)}${i - 1 === 0 ? ` and sets the ${tier} role` : ''}`); } }, `Move up to ${slotLabel(tier, i - 1)}`),
      (() => { const lockedBelow = list.slice(i + 1).some((x) => x.locked); const blocked = s.locked || lockedBelow;
        return h('button', { type: 'button', class: 'btn text', disabled: blocked, title: lockedBelow && !s.locked ? 'A locked color below would move up. Unlock it first.' : null, onclick: () => {
          const n = list.length; list.splice(i, 1); remapTier(tier, [...Array(n).keys()].filter((o) => o !== i), n); commit();
          say(list[i] ? `${label} removed. ${slotLabel(tier, i + 1)} moved up to ${label}${i === 0 ? ` and now sets the ${tier} role` : ''}.` : `${label} removed`); } }, 'Remove'); })()));
}
function manualEntry(tier, i, replace) {
  const id = `manual-${PE.slotId(tier, i)}`;
  const locked = () => { const r = tierList(tier)[i]; return r && r.locked; };
  const curRec = tierList(tier)[i];
  const wrap = h('div', { class: 'stack-s' }, field(id, !replace ? 'Enter your own color (counts as existing)' : curRec && curRec.origin === 'manual' ? 'Change the existing color' : 'Replace with your own color (counts as existing)', supportUi.errors[id] ? supportUi.errors[id].value : '', { compact: true, mono: true, placeholder: '#D9822B', error: supportUi.errors[id] && supportUi.errors[id].msg, onenter: (v) => set(v) }),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined small', disabled: locked(), onclick: () => set($(`#${id}`).value) }, 'Set')));
  function set(v) {
    const r = readTypedColor(v); const a = r.a;
    if (!a) { supportUi.errors[id] = { msg: typedColorMessage(r), value: v }; commit(); const f = $(`#${id}`); if (f) f.focus(); say(typedColorMessage(r)); return; }
    delete supportUi.errors[id];
    if (locked()) return;
    const list = tierList(tier); const cur = list[i];
    if (cur && cur.origin === 'manual') { // editing the existing color keeps its proposal and choice (D47)
      cur.hex = a.screen.hex; if (a.screen.mappedFrom) cur.mappedFrom = a.screen.mappedFrom; else delete cur.mappedFrom;
      commit(); say(`${slotLabel(tier, i)} existing color set to ${a.screen.hex}${cur.proposal ? '; its proposal is kept' : ''}`); return;
    }
    list[Math.min(i, list.length)] = { hex: a.screen.hex, origin: 'manual', tier: null, lens: null, offset: null, rationale: cur ? cur.rationale : '', locked: false,
      ...(cur && cur.name ? { name: cur.name } : {}), ...(cur && cur.harmonize ? { harmonize: true } : {}), ...(a.screen.mappedFrom ? { mappedFrom: a.screen.mappedFrom } : {}) };
    supportUi.open[tier] = false; commit(); say(`${slotLabel(tier, Math.min(i, list.length - 1))} set to ${a.screen.hex}`);
  }
  return wrap;
}

/** Names a pair the fix reports: another brand color, or another key role in light or dark. */
function pairText(p, mode) {
  const who = p.other === 'primary' ? 'Primary' : p.other === 'error' ? 'Error' : (() => { const m = p.other.match(/^(secondary|tertiary)(\d?)$/); return m ? `${cap(m[1])} ${m[2] || 1}` : p.other; })();
  return `${who}${mode ? ` role (${mode})` : ''}, ${({ protan: 'protanopia', deutan: 'deuteranopia', tritan: 'tritanopia' })[p.type]} ΔE00 ${p.dE00.toFixed(1)}`;
}
const pairList = (r) => [...r.brand.map((p) => pairText(p)), ...r.roles.light.map((p) => pairText(p, 'light')), ...r.roles.dark.map((p) => pairText(p, 'dark'))];
/**
 * Suggest a fix (D49): the closest color, hue within 15°, that keeps this color and its key role at least ΔE00 10 from the
 * others under color-blind simulation. The result is shown first; "Make it the proposal" puts it beside the existing color.
 */
function fixRow(tier, i, s) {
  if (PE.nearNeutral(s.hex).near) return null; // the neutral flag answers grays
  const id = PE.slotId(tier, i); const label = slotLabel(tier, i); const res = supportUi.fix[id]; const busy = supportUi.fixBusy === id;
  // what the search depended on: this slot's existing color and harmonize, the seed, and the other colors in use
  const sig = () => JSON.stringify([S.seed.hex, s.hex, !!s.harmonize, PE.supportSlots(S).filter((x) => x.id !== id).map((x) => [x.id, x.rec.hex, !!x.stored.harmonize])]);
  const run = () => {
    if (supportUi.fixBusy) return; supportUi.fixBusy = id; render(); say(`Searching for a fix for ${label}…`);
    setTimeout(() => {
      let r; try { r = PE.nearestFix(S, tier, i); } catch (e) { r = { status: 'error', message: String(e && e.message || e) }; }
      r.forKey = sig(); supportUi.fix[id] = r; supportUi.fixBusy = ''; commit();
      const msg = r.status === 'fixed' ? `Fix found for ${label}: ${r.hex.toUpperCase()}, ΔE00 ${r.dE00.toFixed(1)} from the existing color. It clears every pair.`
        : r.status === 'partial' ? `No color within 15° of hue clears every pair for ${label}. Best found: ${r.hex.toUpperCase()}.`
          : r.status === 'none' ? `No color within 15° of hue does better than ${s.hex.toUpperCase()}.`
            : r.status === 'clear' ? `Nothing to fix: ${label} already stays clear under color-blind views.` : `The search failed: ${r.message || r.reason}`;
      say(msg); const b = $(`#fix-${id}`); if (b) b.focus();
    }, 30);
  };
  const stale = res && res.forKey !== sig();
  const n = (x) => x.brand.length + x.roles.light.length + x.roles.dark.length;
  const pl = (k) => `${k} pair${k === 1 ? '' : 's'}`;
  const second = (r) => r && r.second && h('p', { class: 'small muted', 'data-fix-second': '' }, 'Second opinion, Brettel et al. (1997): ',
    r.second.after != null ? `${pl(r.second.before)} under the line before, ${r.second.after} after.` : `${pl(r.second.before)} under the line.`, ' The search itself uses Machado.');
  let body = null;
  if (res && !stale) {
    if (res.status === 'fixed' || res.status === 'partial') {
      const already = s.proposal && s.proposal.hex === res.hex;
      body = h('div', { class: 'stack-s' },
        h('div', { class: 'row', style: 'gap:8px' }, h('span', { class: 'dot-s', style: `background:${res.hex}`, 'aria-hidden': 'true' }),
          h('b', null, res.status === 'fixed' ? `Fix found: ${res.hex.toUpperCase()}` : `Best found: ${res.hex.toUpperCase()}`),
          h('span', { class: 'small muted' }, `ΔE00 ${res.dE00.toFixed(1)} from the existing color (${distanceLabel(res.dE00).toLowerCase()}), hue ${res.hueShift > 0 ? '+' : ''}${res.hueShift}°`)),
        h('p', { class: 'small' }, res.status === 'fixed' ? `It keeps this color and its key role at least ΔE00 10 from the others under all three color-blind views (${n(res.before)} pair${n(res.before) === 1 ? '' : 's'} under the line before).`
          : `No color within 15° of hue clears every pair: moving one color cannot separate everything here. This one clears the most, ${n(res.before)} pair${n(res.before) === 1 ? '' : 's'} under the line before, ${n(res.after)} after. Still close: ${pairList(res.after).slice(0, 4).join('; ')}${n(res.after) > 4 ? '; …' : ''}.`),
        second(res),
        h('div', { class: 'row' }, already ? h('span', { class: 'small muted' }, 'This is the proposal now.')
          : h('button', { type: 'button', class: 'btn outlined small', disabled: s.locked, onclick: () => {
            const d = PE.setProposal(S, tier, i, { hex: res.hex, origin: 'fix' }); if (d < 0) return; commit();
            say(`${res.hex.toUpperCase()} is now the proposal for ${label}. Choose Use proposal to put it in use.${d > 0 ? ` ${d} note${d === 1 ? '' : 's'} on the earlier proposal ${d === 1 ? 'was' : 'were'} dropped.` : ''}`);
          } }, s.proposal ? 'Make it the proposal (replaces the current one)' : 'Make it the proposal')));
    } else if (res.status === 'none') {
      body = h('div', { class: 'stack-s' }, h('p', { class: 'small' }, `No color within 15° of hue does better than ${s.hex.toUpperCase()}. Still close: ${pairList(res.before).slice(0, 4).join('; ')}. A bigger change of hue is a design decision: try the lenses.`), second(res));
    } else if (res.status === 'clear') {
      body = h('div', { class: 'stack-s' }, h('p', { class: 'small pass-text' }, 'Nothing to fix: this color and its key role stay at least ΔE00 10 from the others under all three color-blind views.'), second(res));
    } else body = notice('warn', `The search did not finish: ${res.message || res.reason}`);
  }
  return h('div', { class: 'stack-s fix-row' },
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined small', id: `fix-${id}`, disabled: s.locked || !!supportUi.fixBusy, onclick: run }, busy ? 'Searching…' : 'Suggest a fix for color-blind views'),
      h('span', { class: 'small muted' }, busy ? 'This takes about a second.' : 'Closest color, hue within 15°, that stays clear of the others.')),
    stale && h('p', { class: 'small muted' }, 'This color or the others in use changed since the last search. Search again.'),
    body);
}
/** A typed alternative for an existing color: it becomes the slot's proposal (D47). */
function proposalEntry(tier, i, s) {
  const id = `propose-${PE.slotId(tier, i)}`; const label = slotLabel(tier, i);
  const set = (v) => {
    const r = readTypedColor(v);
    if (!r.a) { supportUi.errors[id] = { msg: typedColorMessage(r), value: v }; commit(); const f = $(`#${id}`); if (f) f.focus(); say(typedColorMessage(r)); return; }
    delete supportUi.errors[id];
    const n = PE.setProposal(S, tier, i, { hex: r.a.screen.hex, origin: 'manual', ...(r.a.screen.mappedFrom ? { mappedFrom: r.a.screen.mappedFrom } : {}) });
    if (n < 0) return; commit(); say(`${r.a.screen.hex} is now the proposal for ${label}.${PE.choiceOf(s) === 'proposal' ? ' It is in use.' : ' Choose Use proposal to put it in use.'}`);
  };
  return h('div', { class: 'stack-s' }, field(id, s.proposal ? 'Type a different proposal' : 'Type a proposal (an alternative to compare)', supportUi.errors[id] ? supportUi.errors[id].value : '', { compact: true, mono: true, placeholder: '#00739A', error: supportUi.errors[id] && supportUi.errors[id].msg, onenter: set }),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined small', disabled: s.locked, onclick: () => set($(`#${id}`).value) }, 'Set proposal')));
}
/** Brand neutrals: grays kept as swatches, out of the role palettes (D47). */
function neutralsBlock() {
  const ns = PE.neutralSlots(S); if (!ns.length) return null;
  return h('div', { class: 'stack-s' }, h('div', { class: 'row-between' }, h('h3', null, 'Brand neutrals'), h('span', { class: 'small muted' }, `${ns.length} of ${PE.MAX_NEUTRALS}`)),
    h('p', { class: 'small muted' }, 'Kept at their own lightness in every export. They do not set roles: the neutral roles come from the seed, as in Material 3.'),
    h('div', { class: 'grid cols-3' }, ns.map((x) => { const nn = PE.nearNeutral(x.rec.hex); const full = tierList(x.rec.fromTier).length >= MAX_TIER;
      return h('div', { class: 'slot filled' }, h('div', { class: 'top' }, h('div', { class: 'dot', style: `background:${x.rec.hex}` }), h('div', { class: 'stack-s' }, h('div', { class: 'row' }, h('h3', null, x.label), h('span', { class: 'mono' }, x.rec.hex.toUpperCase())),
        h('div', { class: 'small muted' }, `${x.rec.name ? `${x.rec.name} · ` : ''}tone ${nn.tone}`))),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn text small', disabled: full, title: full ? `${cap(x.rec.fromTier)} colors are full` : null, onclick: () => { if (PE.restoreNeutral(S, x.index)) { commit(); say(`${x.rec.hex.toUpperCase()} moved back to ${cap(x.rec.fromTier)} ${tierList(x.rec.fromTier).length}.`); } } }, `Move back to ${cap(x.rec.fromTier)} colors`),
          full && h('span', { class: 'small muted' }, `${cap(x.rec.fromTier)} colors are full.`)));
    })));
}

// --- Step 4: palette and roles ----------------------------------------------------------------------------------------
let palCache = { key: '', value: null };
function palette() {
  const sup = PE.supportingForPalette(S);
  const key = JSON.stringify([S.seed.hex, sup, S.overrides]);
  if (palCache.key !== key) palCache = { key, value: PE.buildPalette(S.seed.hex, sup, { overrides: S.overrides }) };
  return palCache.value;
}
const GROUPS = [['Primary', ['primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer']], ['Secondary', ['secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer']],
  ['Tertiary', ['tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer']], ['Error', ['error', 'onError', 'errorContainer', 'onErrorContainer']],
  ['Surfaces', ['surface', 'surfaceContainerLow', 'surfaceContainer', 'surfaceContainerHigh', 'onSurface', 'surfaceVariant', 'onSurfaceVariant', 'outline', 'outlineVariant', 'background', 'onBackground', 'inverseSurface', 'inverseOnSurface']]];
/** Groups for the role tiles: the core ones, then one per extended color (D44). */
function groupsOf(pal) { return [...GROUPS.slice(0, 3), ...pal.extended.map((e) => [`${e.label} (extended)`, e.roles]), ...GROUPS.slice(3)]; }
/** "Proposal" tag for a role group whose slot uses a proposal (D47); the group's first role is the slot id. */
function proposalTag(roles) { const x = PE.supportSlots(S).find((y) => y.id === roles[0]); return x && x.choice === 'proposal' ? pill(`Proposal · replaces ${x.stored.hex.toUpperCase()}`, 'warn') : null; }
/** Background each "on" role sits on, extended roles included. */
function pairBgOf(pal) { const out = { ...PAIR_BG }; for (const e of pal.extended) { out[e.roles[1]] = e.roles[0]; out[e.roles[3]] = e.roles[2]; } return out; }
const PAIR_BG = { onPrimary: 'primary', onPrimaryContainer: 'primaryContainer', onSecondary: 'secondary', onSecondaryContainer: 'secondaryContainer', onTertiary: 'tertiary', onTertiaryContainer: 'tertiaryContainer', onError: 'error', onErrorContainer: 'errorContainer', onSurface: 'surface', onSurfaceVariant: 'surfaceVariant', onBackground: 'background', inverseOnSurface: 'inverseSurface' };
function renderPalette() {
  const pal = palette(); const mode = S.scheme; const sc = pal.schemes[mode]; const chk = pal.checks[mode];
  const b = pal.brand;
  const gap = mode === 'light' ? b.lightPrimary : b.darkPrimary;
  return h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, h('h2', { id: 'panel-title', tabindex: '-1' }, 'Palette and roles'),
      h('p', { class: 'lead' }, 'Tonal palettes use Material 3 color science (HCT). Roles are assigned by tone, then every text and UI pair is checked against WCAG 2.2, with a fix for each failure.')),
    exportBanner(pal),
    h('div', { class: 'row-between' }, segmented([{ id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }], mode, (id) => { S.scheme = id; commit(); }, 'Scheme'),
      h('span', { class: 'small muted' }, 'Spec: Material 3 (2021 role tones)')),
    notice('', h('b', null, 'Brand token. '), `${b.hex.toUpperCase()} stays its own token (HCT hue ${b.hct.hue}, chroma ${b.hct.chroma}, tone ${b.hct.tone}). ` +
      (Math.abs(gap.toneGap) < 0.6 ? `In ${mode} mode it sits at the primary role's tone, so ${gap.hex.toUpperCase()} is the same color.` : `The ${mode} primary role is ${gap.hex.toUpperCase()}, ${Math.abs(gap.toneGap)} tone steps ${gap.toneGap > 0 ? 'darker' : 'lighter'} than your brand color, to keep text on it readable.`)),
    h('div', { id: 'override-host' }),
    pal.extended.length > 0 && notice('', h('b', null, 'Extended colors. '), `Material 3 has one secondary and one tertiary role palette, so ${pal.extended.map((e) => e.label).join(', ')} ${pal.extended.length === 1 ? 'is an extended color' : 'are extended colors'} (as in Material Theme Builder): each gets its own four roles, built the same way as Secondary 1 and Tertiary 1.`),
    groupsOf(pal).map(([title, roles]) => h('div', { class: 'stack-s' }, h('div', { class: 'row' }, h('h4', null, title), proposalTag(roles)), h('div', { class: 'role-grid' }, roles.map((r) => roleTile(r, sc, mode, pal))))),
    h('div', { class: 'stack-s' }, h('h4', null, 'Tonal palettes (tones 0–100)'), ['primary', 'secondary', 'tertiary', ...pal.extended.map((e) => e.id), 'neutral'].map((n) => h('div', { class: 'stack-s' }, h('div', { class: 'small muted' }, (pal.extended.find((e) => e.id === n) || {}).label || cap(n)),
      h('div', { class: 'ramp', role: 'img', 'aria-label': `${n} tonal palette` }, Object.entries(pal.tones[n]).map(([t, hex]) => h('div', { style: `background:${hex};color:${inkOn(hex)}` }, t)))))),
    h('div', { class: 'stack-s' }, h('h4', null, `Role pairs (${mode})`), pairTable(chk, mode, pal)));
}
function roleTile(role, sc, mode, pal) {
  const PB = pairBgOf(pal);
  const hex = sc[role]; const bg = PB[role] ? sc[PB[role]] : null; const overridden = (S.overrides[mode] || {})[role];
  const isOn = !!PB[role];
  const style = isOn ? `background:${bg};color:${hex}` : `background:${hex};color:${inkOn(hex)}`;
  return h('div', { class: 'role' }, h('div', { class: 'c', style }, isOn ? 'Aa' : ''),
    h('div', { class: 'm' }, h('span', { class: 'mono' }, role), h('span', { class: 'mono muted' }, hex.toUpperCase() + (overridden ? ' · yours' : '')),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn text small', onclick: () => overrideRole(role, mode) }, 'Override'), overridden && h('button', { type: 'button', class: 'btn text small', onclick: () => { delete S.overrides[mode][role]; commit(); } }, 'Reset'))));
}
function overrideRole(role, mode) {
  const dlg = h('div', { class: 'notice' }, h('div', { class: 'stack-s', style: 'width:100%' }, field('ov-hex', `Override ${role} (${mode}) with your own color`, '', { compact: true, mono: true, placeholder: '#123456' }),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled small', onclick: () => { const a = PE.analyze($('#ov-hex').value, {}); if (!a) { say('Not a color'); return; } S.overrides[mode][role] = a.screen.hex; commit(); } }, 'Apply'),
      h('button', { type: 'button', class: 'btn text small', onclick: () => commit() }, 'Cancel'))));
  const host = $('#override-host'); host.replaceChildren(dlg); host.scrollIntoView({ block: 'center' }); $('#ov-hex').focus();
}
const acceptKey = PE.acceptKey;
function pairTable(chk, mode, pal) {
  const rows = chk.rows.filter((r, i, a) => a.findIndex((x) => x.fg === r.fg && x.bg === r.bg && x.kind === r.kind) === i);
  return h('div', { class: 'stack-s' }, h('div', { class: 'tbl-wrap' }, h('table', null,
    h('thead', null, h('tr', null, ['Pair', 'Sample', 'Ratio', 'Result', 'Fix or note'].map((t) => h('th', { class: t === 'Ratio' ? 'num' : '' }, t)))),
    h('tbody', null, rows.map((r) => { const sc = pal.schemes[mode]; const pass = r.kind === 'text' ? r.aa : r.pass; const key = acceptKey(mode, r.fg, r.bg, r.kind); const accepted = S.accepted[key];
      return h('tr', null, h('td', { class: 'mono' }, `${r.fg} on ${r.bg}${r.kind === 'non-text' ? ' (UI)' : ''}`),
        h('td', null, r.kind === 'non-text' ? h('span', { 'aria-hidden': 'true', style: `display:inline-block;width:44px;height:28px;border-radius:4px;background:${sc[r.bg]};border:3px solid ${sc[r.fg]}` }) : h('span', { style: `display:inline-flex;align-items:center;justify-content:center;width:44px;height:28px;border-radius:4px;border:1px solid var(--line);background:${sc[r.bg]};color:${sc[r.fg]};font-weight:600` }, 'Aa')),
        h('td', { class: 'num' }, ratioText(r.ratio)),
        h('td', null, pass ? (r.kind === 'text' && r.aaa ? pill('✓ AAA', 'pass') : pill(r.kind === 'text' ? '✓ AA' : '✓ 3:1', 'pass')) : accepted ? pill('! Accepted with note', 'warn') : pill(`✕ ${r.kind === 'text' ? 'Below AA' : 'Below 3:1'}`, 'fail')),
        h('td', null, pass ? '' : h('div', { class: 'stack-s' }, r.fix && h('button', { type: 'button', class: 'btn outlined small', onclick: () => { S.overrides[mode][r.fg] = r.fix.hex; commit(); } }, `Use tone ${r.fix.tone} (${r.fix.hex.toUpperCase()}) for ${r.fg}`),
          field(`acc-${key.replace(/[^a-z0-9]/gi, '-')}`, 'Accept this failure with a note', accepted || '', { compact: true, oninput: (v) => { if (v.trim()) S.accepted[key] = v; else delete S.accepted[key]; save(); }, onchange: () => commit() }))));
    })))));
}
function exportStatus(pal) {
  const items = [];
  for (const mode of ['light', 'dark']) for (const f of pal.checks[mode].failures) if (!S.accepted[acceptKey(mode, f.fg, f.bg, f.kind)]) items.push({ mode, ...f });
  return items;
}
function exportBanner(pal) {
  const items = exportStatus(pal);
  return items.length ? notice('fail', h('b', null, `Export blocked: ${items.length} WCAG failure${items.length === 1 ? '' : 's'} without a fix or a note. `), 'Apply a fix, or accept a failure with a note. Accepted failures travel into the exports.')
    : notice('pass', h('b', null, 'Export ready. '), 'No unresolved WCAG 2.2 failures in the role pairs.');
}

// --- Step 5: checks ---------------------------------------------------------------------------------------------------
const swatchBox = (hex, w) => h('span', { style: `display:inline-block;width:${w || 64}px;height:28px;border-radius:4px;border:1px solid var(--line);background:${hex}`, title: hex });
function table(head, rows, numCols) {
  return h('div', { class: 'tbl-wrap' }, h('table', null,
    h('thead', null, h('tr', null, head.map((t, i) => h('th', { class: numCols && numCols.includes(i) ? 'num' : '' }, t)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: numCols && numCols.includes(i) ? 'num' : '' }, c)))))));
}
function summaryCards(pal) {
  return h('div', { class: 'grid cols-2' }, ['light', 'dark'].map((mode) => {
    const rows = pal.checks[mode].rows; const t = rows.filter((r) => r.kind === 'text'); const n = rows.filter((r) => r.kind === 'non-text');
    const open = pal.checks[mode].failures.filter((f) => !S.accepted[acceptKey(mode, f.fg, f.bg, f.kind)]).length;
    return h('div', { class: 'slot filled' }, h('h3', null, cap(mode)), h('dl', { class: 'kv' },
      h('dt', null, 'Text pairs at AA'), h('dd', null, `${t.filter((r) => r.aa).length} of ${t.length}`),
      h('dt', null, 'UI pairs at 3:1'), h('dd', null, `${n.filter((r) => r.pass).length} of ${n.length}`),
      h('dt', null, 'Unresolved'), h('dd', null, open)));
  }));
}
/** Color-blind flags: one sentence when there are few, one line per simulation type when there are many (D44). */
function cvdFlagList(flags, lead, tail) {
  const txt = (f) => `${f.a} and ${f.b} (ΔE00 ${f.dE00.toFixed(1)})`;
  if (flags.length <= 4) return [h('b', null, `${lead}: `), flags.map((f) => `${f.a} and ${f.b} under ${f.type} (ΔE00 ${f.dE00.toFixed(1)})`).join('; ') + `. ${tail}`];
  return h('div', { class: 'stack-s' }, h('span', null, h('b', null, `${lead}, ${flags.length} pairs. `), tail),
    h('ul', { class: 'cvd-list' }, ['protan', 'deutan', 'tritan'].map((t) => { const fs = flags.filter((f) => f.type === t); return fs.length > 0 && h('li', null, h('b', null, `${cap(t)}: `), fs.map(txt).join('; ')); })));
}
/** Which simulation the color-blind swatches show (D51). Page-only: not saved, and the flags never depend on it. */
const cvdView = { model: 'machado', severity: 'full' };
const NAMES_CVD = { protan: 'protanopia', deutan: 'deuteranopia', tritan: 'tritanopia' };
/** Second opinion (D51): pairs where Brettel and Machado land on different sides of the ΔE00 10 line. */
function cvdSecondNote(list) {
  if (!list.length) return null;
  return notice('', h('b', null, 'Models disagree: '), list.map((d) => `${d.a} and ${d.b} under ${NAMES_CVD[d.type]} (Machado ${d.machado.toFixed(1)}, Brettel ${d.brettel.toFixed(1)}; under the line for ${d.flaggedBy === 'brettel' ? 'Brettel' : 'Machado'} only)`).join('; '),
    '. Machado decides the flag above; treat these as borderline and check them with a label, shape or position too.');
}
function cvdSection(pal) {
  const roles = ['primary', 'secondary', 'tertiary', ...pal.extended.map((e) => e.id), 'error'];
  const sev = (PE.CVD_SEVERITIES.find((x) => x.id === cvdView.severity) || PE.CVD_SEVERITIES[0]).value;
  const simOne = (hex, t) => (cvdView.model === 'brettel' ? PE.brettelHex(hex, t) : PE.simulateCvd(hex, t, sev));
  const modes = ['light', 'dark'].map((mode) => {
    const sim = (r, t) => (t ? simOne(pal.schemes[mode][r], t) : pal.schemes[mode][r]);
    const rows = roles.map((r) => [h('span', { class: 'mono' }, r), ...[null, 'protan', 'deutan', 'tritan'].map((t) => swatchBox(sim(r, t)))]);
    const flags = pal.checks[mode].cvd;
    const msg = flags.length
      ? notice('warn', cvdFlagList(flags, 'Collapse', 'Do not rely on these roles differing by color alone (WCAG 1.4.1).'))
      : notice('pass', `The ${roles.length === 4 ? 'four' : roles.length} key roles stay distinct under all three color-blind views.`);
    return h('div', { class: 'stack-s' }, h('h4', null, mode), table(['Role', 'Normal', 'Protan', 'Deutan', 'Tritan'], rows), msg, cvdSecondNote(pal.checks[mode].cvdSecond || []));
  });
  const brand = pal.extended.length > 0 && h('div', { class: 'stack-s' }, h('h4', null, 'Brand colors as entered'),
    pal.brandCvd.length ? notice('warn', cvdFlagList(pal.brandCvd, 'Close', 'Pair these with a label, shape or position, not color alone (WCAG 1.4.1).'))
      : notice('pass', 'Every brand color stays distinct from the others under all three color-blind views.'), cvdSecondNote(pal.brandCvdSecond || []));
  const viewName = cvdView.model === 'brettel' ? 'Brettel et al. 1997, full' : `Machado et al. 2009, ${(PE.CVD_SEVERITIES.find((x) => x.value === sev) || {}).label.toLowerCase()}`;
  return h('div', { class: 'sect stack' }, h('h3', null, 'Color-blind views'),
    h('p', { class: 'small muted' }, 'Roles whose simulated colors fall within ΔE00 10 of each other are flagged. The threshold is a convention. Flags always use Machado et al. (2009) at full severity, the worst case; Brettel et al. (1997) is a second opinion and adds a note where the two models disagree, never a flag.'),
    h('div', { class: 'row', 'data-cvd-view': '' },
      h('span', { class: 'small muted' }, 'Model'),
      segmented([{ id: 'machado', label: 'Machado' }, { id: 'brettel', label: 'Brettel' }], cvdView.model, (id) => { cvdView.model = id; render(); say(`Swatches show the ${id === 'brettel' ? 'Brettel' : 'Machado'} simulation. Flags are unchanged.`); }, 'Swatch simulation model'),
      h('span', { class: 'small muted' }, 'Severity'),
      segmented(PE.CVD_SEVERITIES.map((x) => ({ id: x.id, label: x.label })), cvdView.model === 'brettel' ? 'full' : cvdView.severity, (id) => { cvdView.severity = id; render(); say(`Swatches show ${id} severity. Flags are unchanged.`); }, 'Swatch severity', null, cvdView.model === 'brettel')),
    h('p', { class: 'small muted', 'data-cvd-view-note': '' }, `Swatches: ${viewName}. Brettel models full color blindness only, so its severity is fixed. Strong and mild are points on Machado's severity scale, a convention, not measured groups.`),
    modes, brand);
}
function apcaSection(pal) {
  const light = pal.schemes.light;
  const rows = pal.checks.light.rows.filter((r) => r.kind === 'text').map((r) => [h('span', { class: 'mono' }, `${r.fg} on ${r.bg}`), String(PE.apcaScore(light[r.fg], light[r.bg])), ratioText(r.ratio)]);
  return h('div', { class: 'sect stack' }, h('h3', null, 'APCA (advisory)'),
    h('p', { class: 'small muted' }, 'A readability score from the WCAG 3 drafts: web only, never applied to print, and not a pass or fail.'),
    table(['Pair (light)', 'Lc', 'WCAG ratio'], rows, [1, 2]),
    PE.APCA_INFO.version && h('p', { class: 'small muted' }, `Computed with apca-w3 ${PE.APCA_INFO.version} (APCA ${PE.APCA_INFO.algorithm}), used under its W3 license for web-content contrast only.`));
}
function printSection(pal) {
  const name = selName();
  let body = h('span', { class: 'muted' }, 'Print data not loaded.');
  if (selReady()) {
    const lab = (hex) => PE.analyze(hex, printLuts()).print[selId()].printLab;
    const d = PE.printLegibility(lab(pal.schemes.light.onSurface), lab(pal.schemes.light.surface)).deltaL;
    body = h('div', { class: 'row' }, h('span', null, `onSurface on surface under ${name}: ΔL* ${d}`), pill(d >= 50 ? '✓ Strong' : '! Check', d >= 50 ? 'pass' : 'warn'));
  }
  return h('div', { class: 'sect stack' }, h('h3', null, 'Print'),
    h('p', { class: 'small muted' }, 'WCAG does not apply to print. ΔL* between text and background under the selected profile is a legibility guide; the 50-point marker is a rule of thumb, not a standard.'), body);
}
function originSection() {
  const choiceText = (x) => (!x ? '—' : x.choice === 'proposal' ? `Proposal (replaces ${x.stored.hex.toUpperCase()})` : x.choice === 'existing' ? (x.stored.proposal ? `Existing (proposal ${x.stored.proposal.hex.toUpperCase()} not used)` : 'Existing') : 'Generated');
  const recs = [['Seed', S.seed, null, null], ...PE.supportSlots(S).map((x) => [x.label, x.rec, x.index, x]), ...PE.neutralSlots(S).map((x) => [x.label, { ...x.rec, origin: 'manual' }, null, 'neutral'])];
  const rows = recs.map(([label, v, i, x]) => [label, h('span', { class: 'mono' }, v.hex.toUpperCase()), x === 'neutral' ? 'Brand neutral' : choiceText(x), v.origin, v.tier ? tierPill(v.tier) : 'Your choice', v.locked ? 'Yes' : 'No', i ? (x.stored.harmonize ? 'Yes (roles only)' : 'No') : '—', v.rationale || '—']);
  return h('div', { class: 'sect stack' }, h('h3', null, 'Where each color came from'), table(['Role', 'Color', 'Choice', 'Origin', 'Evidence tier', 'Locked', 'Harmonized', 'Rationale'], rows));
}
/** The comparison model (D48) with the default print profile when the tables have loaded. */
function reviewNow() {
  const id = PE.PRINT_PROFILES[0].id;
  const cl = CL.cond && S.client ? { id: PE.CLIENT_ID, short: CL.cond.label } : null; // the client's condition beside GRACoL (D52)
  const rec = (p) => ({ cmyk: p.cmyk, inGamut: p.inGamut, printableNeighbor: p.printableNeighbor.hex });
  const printOf = lutStatus === 'ready' ? (hex) => { const a = PE.analyze(hex, printLuts()); return { [id]: rec(a.print[id]), ...(cl ? { [cl.id]: rec(a.print[cl.id]) } : {}) }; } : null;
  return PE.reviewModel(S, { printOf, client: cl });
}
/** Top of Checks when any slot has a proposal: the brand as entered against the proposals (D48). */
function comparisonSection() {
  if (!S.seed || !PE.supportSlots(S).some((x) => x.stored.proposal)) return null;
  const rv = reviewNow(); const te = rv.totals.existing, tp = rv.totals.proposed;
  const cell = (a, b) => h('span', { class: b < a ? 'pass-text' : b > a ? 'fail-text' : '' }, String(b), b < a ? ' (fewer)' : b > a ? ' (more)' : '');
  const rows = [
    ['Brand colors that look alike to someone color-blind (pairs under ΔE00 10)', te.brandCvd, tp.brandCvd],
    ['Key roles that collapse under color-blind views, light (pairs)', te.roleCvdLight, tp.roleCvdLight],
    ['Key roles that collapse under color-blind views, dark (pairs)', te.roleCvdDark, tp.roleCvdDark],
    ['Role pairs failing WCAG 2.2 AA, light and dark', te.wcag, tp.wcag],
    ...(te.gamut == null ? [] : [[`Brand colors outside ${rv.profile} print gamut`, te.gamut, tp.gamut]]),
  ].map(([k, a, b]) => [k, String(a), cell(a, b)]);
  return h('div', { class: 'sect stack' }, h('h3', null, 'Brand as entered against the proposals'),
    h('p', { class: 'small muted' }, `${rv.proposalCount} of ${rv.rows.length} supporting colors have a proposal. Each is compared whichever side is in use, so this answers "what would change" before you switch. Role overrides are left out so both sides are built the same way; brand neutrals are not counted. Fewer is better on every row.`),
    table(['Measure', 'Brand as entered', 'With the proposals'], rows),
    h('div', { class: 'stack-s' }, rv.rows.filter((x) => x.proposal).map((x) => h('div', { class: 'stack-s cmp-say' },
      h('div', { class: 'row', style: 'gap:8px' }, h('span', { class: 'dot-s', style: `background:${x.existing.hex}`, 'aria-hidden': 'true' }), h('span', { 'aria-hidden': 'true' }, '→'), h('span', { class: 'dot-s', style: `background:${x.proposal.hex}`, 'aria-hidden': 'true' }),
        h('b', null, `${x.label}: ${x.existing.hex.toUpperCase()} or ${x.proposal.hex.toUpperCase()}`), pill(x.choice === 'proposal' ? 'Proposal in use' : 'Existing in use')),
      h('p', { class: 'small' }, x.sentences.join(' '))))),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined small', onclick: () => setStep('export') }, 'Save the palette review (PDF)'),
      h('span', { class: 'small muted' }, 'A review draft for a client meeting, in Export.')));
}
function renderChecks() {
  const pal = palette();
  return h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, h('h2', { id: 'panel-title', tabindex: '-1' }, 'Checks'),
      h('p', { class: 'lead' }, 'WCAG 2.2 decides pass or fail. Color-blind and APCA results are shown beside it so you can weigh them.')),
    comparisonSection(), exportBanner(pal), summaryCards(pal), cvdSection(pal), apcaSection(pal), printSection(pal), originSection());
}


// --- Step 6: export ---------------------------------------------------------------------------------------------------
const exportUi = { busy: '', results: {}, aseTones: false, projectMsg: null, confirmOpen: false };
const NOW_BLOCK = 'Export is blocked until every WCAG 2.2 role-pair failure has a fix or an accepted note.';
function triggerDownload(name, data, mime) {
  const blob = new Blob([data], { type: mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, style: 'display:none' }); document.body.append(a); a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}
/** Hand a built file to the viewer's save dialog when the downloads capability exists, else to the browser. */
async function deliver(file) {
  let dl = null;
  try { dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null; } catch (e) { dl = null; }
  if (dl && dl.save) {
    const shape = PE.saveShape(file);
    try { await dl.save({ filename: shape.filename, data: shape.data }); return { ok: true, text: shape.wrapped ? `Saved as ${shape.filename} (the viewer only saves some file types, so this one is inside a .zip; unzip it to get ${file.name}).` : `Saved ${shape.filename}.` }; }
    catch (e) {
      const code = e && e.code;
      if (code === 'declined') return { ok: false, text: 'Not saved: you closed the save prompt.' };
      if (code === 'rate_limited') return { ok: false, text: 'A save prompt is already open. Answer it, then try again.' };
      if (code === 'too_large') return { ok: false, text: 'The viewer says this file is too large to save.' };
      // any other code: this view cannot save through the viewer, so fall through to a browser download
    }
  }
  try { triggerDownload(file.name, file.data, file.mime); return { ok: true, text: `Downloaded ${file.name}.` }; }
  catch (e) { return { ok: false, text: 'This browser refused the download.' }; }
}
function currentModel() { return PE.buildExportModel(S, luts, { lex: LEX, client: CL.cond }); }
async function runExport(id) {
  if (exportUi.busy) return;
  exportUi.busy = id; exportUi.results[id] = { ok: true, text: 'Building…' }; render();
  let res;
  try {
    const model = currentModel();
    const file = id === 'all' ? null : await PE.buildFile(id, model, S, { aseTones: exportUi.aseTones, clientBytes: CL.bytes });
    if (id === 'all') {
      const files = await PE.buildAll(model, S, { aseTones: exportUi.aseTones, clientBytes: CL.bytes });
      res = await deliver(PE.zipAll(files, model));
      res.warnings = files.flatMap((f) => f.warnings.map((w) => `${f.name}: ${w}`));
    } else { res = await deliver(file); res.warnings = file.warnings; }
  } catch (e) {
    res = { ok: false, text: e && e.name === 'ExportBlockedError' ? NOW_BLOCK : `Could not build this file: ${e && e.message ? e.message : e}` };
  }
  exportUi.busy = ''; exportUi.results[id] = res; render(); say(res.text);
  const b = document.getElementById(`exp-${id}`); if (b) b.focus();
}
async function openProject(file, where = 'export') {
  const fail = (errors, warnings) => { exportUi.projectMsg = { ok: false, where, errors, warnings: warnings || [] }; render(); say('The project file was not opened'); };
  if (!file) return;
  if (file.size > PE.MAX_PROJECT_FILE_BYTES) return fail(['The file is too large to be a Palette Engine project.']);
  let text; try { text = await file.text(); } catch (e) { return fail(['The file could not be read.']); }
  const r = PE.parseProject(text);
  if (!r.ok) return fail(r.errors, r.warnings);
  S = r.state; S.step = S.seed ? where : 'seed'; // stay on the step it was opened from (a project with no seed has nothing to show past Seed)
  CL.error = null;
  // The client profile (D52) comes with the project: open the one it carries, or drop the one that was loaded.
  const warnings = r.warnings.slice();
  if (S.client) { const name = S.client.name; const why = await loadClientFor(r.clientBytes); if (why) warnings.push(`The client printer profile${name ? ` "${name}"` : ''} could not be opened, so the project opened without it: ${why}`); }
  else { dropClient(); idbClearProfiles().catch(() => {}); }
  exportUi.results = {}; exportUi.projectMsg = { ok: true, where: S.step, errors: [], warnings, savedAt: r.savedAt, name: file.name };
  saveNote = 'Opened from a project file'; commit(); say(S.client ? `Project opened, with the client profile ${S.client.name}` : 'Project opened');
  requestAnimationFrame(() => { const t = $('#panel-title'); if (t) t.focus({ preventScroll: false }); }); // the control that was used is gone after the redraw
}
// One way to open a project file, used on the Seed step (so a saved project can be the starting point) and on the Export step.
// Opening over existing work asks first (rule S12.1); a failed open changes nothing (S11.2) and says why (S11.1).
function projectOpener(where, cls) {
  const hasWork = !!S.seed;
  const input = h('input', { type: 'file', id: 'project-file', accept: '.json,application/json', style: 'display:none', 'aria-label': 'Open a project file', tabindex: '-1' });
  input.addEventListener('change', () => { const f = input.files && input.files[0]; input.value = ''; if (f) openProject(f, where); });
  const pick = () => { exportUi.confirmOpen = false; input.click(); };
  const button = h('button', { type: 'button', class: `btn ${cls}`, id: 'open-project', onclick: () => (hasWork ? (exportUi.confirmOpen = true, render(), (document.getElementById('open-confirm') || {}).focus?.()) : pick()) }, 'Open project file…');
  const confirm = exportUi.confirmOpen && notice('warn', h('div', { class: 'stack-s' }, h('div', null, h('b', null, 'Replace your current work? '), 'Opening a project file replaces what is on this page. Save it first if you want to keep it.'),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled small', id: 'open-confirm', onclick: pick }, 'Choose a file to open'), h('button', { type: 'button', class: 'btn text small', onclick: () => { exportUi.confirmOpen = false; render(); } }, 'Cancel'))));
  return { input, button, confirm };
}
function projectResult(m) {
  if (!m) return null;
  return m.ok
    ? notice('pass', h('b', null, 'Opened. '), `${m.name}${m.savedAt ? `, saved ${m.savedAt}` : ''}.`, m.warnings.length > 0 && ` Note: ${m.warnings.slice(0, 5).join(' ')}`)
    : notice('fail', h('div', { class: 'stack-s' }, h('div', null, h('b', null, 'That file was not opened, and your work is unchanged. ')), h('ul', null, m.errors.slice(0, 12).map((e) => h('li', null, e))), m.errors.length > 12 && h('div', null, `…and ${m.errors.length - 12} more.`)));
}
function projectSection() {
  const { input, button, confirm } = projectOpener('export', 'outlined');
  const m = exportUi.projectMsg;
  return h('div', { class: 'sect stack' }, h('h3', null, 'Save or open project'),
    h('p', { class: 'small muted' }, 'Save your choices (colors, locks, notes, overrides, accepted failures, pasted spot values) as a JSON file to open later or on another device. Saving is never blocked by accessibility failures.'),
    field('project-name', 'Project name (used in file names and the spec)', S.name, { compact: true, oninput: (v) => { S.name = v; save(); } }),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn outlined', id: 'exp-project', disabled: !!exportUi.busy, onclick: () => runExport('project') }, 'Save project file'),
      button,
      input),
    exportUi.results.project && h('div', { class: 'small', role: 'status' }, exportUi.results.project.text),
    confirm,
    projectResult(m));
}
/**
 * What will export (D47): every supporting slot, the side in use and any proposal left out, plus the brand neutrals.
 * This replaces a separate "confirm choices" step: the per-slot switch is the decision and this list is the check before saving.
 */
function exportSummary() {
  const slots = PE.supportSlots(S); const ns = PE.neutralSlots(S);
  if (!slots.length && !ns.length) return null;
  const sw = (hex) => h('span', { class: 'dot-s', style: `background:${hex}`, 'aria-hidden': 'true' });
  const rows = slots.map((x) => {
    const st = x.choice === 'proposal' ? h('span', null, pill('Replaced', 'warn'), ` ${x.stored.hex.toUpperCase()} → ${x.rec.hex.toUpperCase()}`)
      : x.choice === 'existing' ? h('span', null, pill('Kept', 'pass'), x.stored.proposal ? h('span', { class: 'muted' }, ` Proposal ${x.stored.proposal.hex.toUpperCase()} not used`) : null)
      : h('span', null, pill('Added'), h('span', { class: 'muted' }, ' Generated by a lens'));
    return [h('span', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, sw(x.rec.hex), h('b', null, x.label)), h('span', { class: 'mono' }, x.rec.hex.toUpperCase()), st];
  });
  for (const x of ns) rows.push([h('span', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, sw(x.rec.hex), h('b', null, x.label)), h('span', { class: 'mono' }, x.rec.hex.toUpperCase()), h('span', null, pill('Brand neutral'), h('span', { class: 'muted' }, ' Swatch only, no roles'))]);
  const counts = { kept: slots.filter((x) => x.choice === 'existing').length, replaced: slots.filter((x) => x.choice === 'proposal').length, added: slots.filter((x) => x.choice === 'generated').length, unused: slots.filter((x) => x.choice === 'existing' && x.stored.proposal).length };
  const parts = [counts.kept && `${counts.kept} kept`, counts.replaced && `${counts.replaced} replaced`, counts.added && `${counts.added} added`, ns.length && `${ns.length} brand neutral${ns.length === 1 ? '' : 's'}`].filter(Boolean);
  return h('div', { class: 'sect stack-s' }, h('h3', null, 'What will export'),
    h('p', { class: 'small' }, `Supporting colors: ${parts.join(', ')}.${counts.unused ? ` ${counts.unused} proposal${counts.unused === 1 ? ' is' : 's are'} not used and will not export.` : ''}`),
    table(['Slot', 'Exports as', 'Decision'], rows),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined small', onclick: () => setStep('support') }, 'Change in Supporting colors')));
}
/** The palette review (D48): offered once any slot has a proposal; never blocked, never in Download all. */
function reviewCard() {
  if (!S.seed || !PE.supportSlots(S).some((x) => x.stored.proposal)) return null;
  const f = PE.REVIEW_FORMAT; const r = exportUi.results.review; const n = PE.supportSlots(S).filter((x) => x.stored.proposal).length;
  return h('div', { class: 'sect stack-s' }, h('h3', null, 'Before you choose'),
    h('div', { class: 'slot filled' },
      h('div', { class: 'row-between' }, h('h3', null, f.label), h('span', { class: 'mono small muted' }, `${PE.slugify((S.name || '').trim() || 'palette')}${f.suffix}`)),
      h('p', null, f.plain), h('p', { class: 'small muted' }, `${f.blurb} Compares ${n} proposal${n === 1 ? '' : 's'}. Saving it is never blocked, and it is not part of Download all.`),
      lutStatus !== 'ready' && h('p', { class: 'small muted' }, 'Print data is still loading; CMYK appears once it has.'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', id: 'exp-review', disabled: !!exportUi.busy, onclick: () => runExport('review') }, exportUi.busy === 'review' ? 'Building…' : 'Save'),
        r && h('span', { class: 'small', role: 'status' }, r.text))));
}
function renderExport() {
  const pal = palette(); const items = exportStatus(pal);
  const blocked = items.length > 0; const noLut = lutStatus !== 'ready';
  const off = blocked || noLut || !!exportUi.busy;
  const model = !blocked && !noLut ? (() => { try { return currentModel(); } catch (e) { return null; } })() : null;
  const gated = PE.FORMATS.filter((f) => f.gated);
  const card = (f) => {
    const r = exportUi.results[f.id];
    return h('div', { class: 'slot filled' },
      h('div', { class: 'row-between' }, h('h3', null, f.label), h('span', { class: 'mono small muted' }, model ? `${model.slug}${f.suffix}` : `…${f.suffix}`)),
      h('p', null, f.plain), h('p', { class: 'small muted' }, f.blurb),
      f.id === 'ase' && h('div', { class: 'stack-s' }, toggleSwitch('Also include the 84 tonal-palette colors', exportUi.aseTones, (v) => { exportUi.aseTones = v; render(); }),
        notice('warn', h('div', null, h('b', null, 'What this file is. '), `Colors are stored as plain RGB, CMYK and Lab values. No color profile is embedded, so set the CMYK working space to the profile named in each group. SWOP and the three European conditions are not included, ${CL.cond && S.client ? `the client's condition (${CL.cond.label}) has its own group, ` : ''}and the spot group appears only when you pasted spot values. `,
          ASE_TESTED_IN_ADOBE ? 'Opened and checked in Adobe apps.' : h('b', null, 'It has not been opened in Illustrator or InDesign; its structure was checked with three independent readers.')))),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', id: `exp-${f.id}`, disabled: off, onclick: () => runExport(f.id) }, exportUi.busy === f.id ? 'Building…' : 'Save'),
        r && h('span', { class: 'small', role: 'status' }, r.text)),
      r && r.warnings && r.warnings.length > 0 && notice('warn', h('div', null, h('b', null, 'Characters replaced: '), r.warnings.join(' '))));
  };
  return h('div', { class: 'stack' },
    h('div', { class: 'stack-s' }, h('h2', { id: 'panel-title', tabindex: '-1' }, 'Export'),
      h('p', { class: 'lead' }, 'Design tokens are named color values that design and code tools share. The text spec, Adobe swatches and printable sheet come from the same model, so every rationale, lock and accepted failure appears in each.')),
    exportBanner(pal),
    exportSummary(),
    reviewCard(),
    blocked && h('div', { class: 'stack-s' }, h('ul', null, items.slice(0, 12).map((f) => h('li', null, h('span', { class: 'mono' }, `${f.mode}: ${f.fg} on ${f.bg}${f.kind === 'non-text' ? ' (UI)' : ''}`)))), items.length > 12 && h('div', { class: 'small muted' }, `…and ${items.length - 12} more.`),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn outlined', onclick: () => setStep('palette') }, 'Go to Palette and roles'))),
    !blocked && noLut && (lutStatus === 'failed' ? notice('warn', 'The print lookup tables did not load, so print data cannot be included and exports are unavailable. The project file still works.') : h('p', { class: 'muted' }, 'Loading print data…')),
    h('div', { class: 'stack' }, gated.map(card)),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn filled', id: 'exp-all', disabled: off, onclick: () => runExport('all') }, 'Download all (.zip)'),
      exportUi.results.all && h('span', { class: 'small', role: 'status' }, exportUi.results.all.text)),
    exportUi.results.all && exportUi.results.all.warnings && exportUi.results.all.warnings.length > 0 && notice('warn', h('div', null, h('b', null, 'Characters replaced: '), exportUi.results.all.warnings.join(' '))),
    h('p', { class: 'small muted' }, 'Spot names are approximate and come only from values you pasted.'),
    projectSection());
}

// --- shell ------------------------------------------------------------------------------------------------------
function setStep(id) { if (exportUi.projectMsg && exportUi.projectMsg.where !== 'export') exportUi.projectMsg = null; // the Export step keeps its note, as before; any other step's note ends when the person leaves it
  S.step = id; commit(); requestAnimationFrame(() => { const t = $('#panel-title'); if (t) t.focus({ preventScroll: false }); }); }
function renderTabs() {
  const tabs = $('#tabs'); tabs.replaceChildren(...STEPS.map((s, i) => { const disabled = i > 0 && !S.seed; const done = (s.id === 'seed' && S.seed) || (s.id === 'support' && PE.hasSupporting(S));
    return h('button', { type: 'button', class: 'tab', role: 'tab', id: `tab-${s.id}`, 'aria-selected': String(S.step === s.id), 'aria-controls': 'panel', tabindex: S.step === s.id ? '0' : '-1', disabled: disabled, onclick: () => setStep(s.id) },
      h('span', { class: `n ${done ? 'done' : ''}`, 'aria-hidden': 'true' }, done ? '✓' : i + 1), s.label); }));
}
// Tabs pattern (WAI-ARIA APG, manual activation): the selected tab is the one Tab stop; the arrow keys, Home and End move focus between the
// open tabs (wrapping) and Enter or Space opens the one in focus. Activation is manual because opening a step moves focus into its panel,
// which would otherwise happen on every arrow press.
function onTabKeys(e) {
  const cur = e.target.closest && e.target.closest('.tab'); if (!cur) return;
  const open = Array.from($('#tabs').querySelectorAll('.tab:not([disabled])')); if (!open.length) return;
  const i = open.indexOf(cur); let to = null;
  if (e.key === 'ArrowRight') to = open[(i + 1) % open.length];
  else if (e.key === 'ArrowLeft') to = open[(i - 1 + open.length) % open.length];
  else if (e.key === 'Home') to = open[0];
  else if (e.key === 'End') to = open[open.length - 1];
  if (!to) return;
  e.preventDefault(); to.focus();
}
// Notices for the print profiles the tables are built from. The GRACoL and SWOP wording is the text PRINTING United Alliance asked for
// (their reply of 2026-10-01); the ECI line is copied from the copyright field inside the profiles; the VIGC line is the notice on the
// ICC Profile Registry page for the FOGRA39 file (read 2026-10-13, TO-CONFIRM C23 and C30).
const PROFILE_NOTICES = [
  ['GRACoL2013_CRPC6, GRACoL2013UNC_CRPC3', 'Copyright © PRINTING United Alliance 2013. This profile is based upon the GRACoL® trademark color specification, made available by PRINTING United Alliance (www.printing.org), and may be used, embedded, exchanged, and shared without restriction. It may not be altered or sold without the prior written permission of PRINTING United Alliance. GRACoL® is a registered trademark of the PRINTING United Alliance.'],
  ['SWOP2013C3_CRPC5', 'Copyright © PRINTING United Alliance 2013. This profile is based upon the SWOP® trademark color specification, made available by PRINTING United Alliance (www.printing.org), and may be used, embedded, exchanged, and shared without restriction. It may not be altered or sold without the prior written permission of PRINTING United Alliance. SWOP® is a registered trademark of the PRINTING United Alliance.'],
  ['PSOcoated_v3, PSOuncoated_v3_FOGRA52', 'This profile is made available by ECI European Color Initiative (www.eci.org), with permission of Heidelberger Druckmaschinen AG (www.heidelberg.com), and may be used, embedded and exchanged without restriction. It may not be distributed, sold or altered without written permission of ECI European Color Initiative. Color Toolbox 17.0.0 - (c) Copyright 2015 Heidelberger Druckmaschinen AG. All Rights Reserved.'],
  ['Coated_Fogra39L_VIGC_260', 'This profile is made available by VIGC, with permission of X-rite, and may be used, embedded, exchanged, and shared without restriction. It may not be altered or sold without written permission of VIGC. (Notice from the ICC Profile Registry page for this file; inside the file the only notice is "Copyright X-Rite, Inc.")'],
];
function renderFoot() {
  $('#foot').replaceChildren(
    h('div', { class: 'row' }, h('h4', null, 'Evidence tiers'), TIERS.slice().reverse().map((t) => tierPill(t))),
    h('p', null, 'Well-established: standards and measurement science. Supported but contested: peer-reviewed effects that depend on context. Low confidence: weak or poorly replicated evidence, or an engineering choice. Speculative: convention, shown but not scored.'),
    h('p', null, 'These findings are associations, and they are averages across the people studied. A 2025 review of 128 years of research found color and emotion associations consistent across studies and cultures, but most were measured in the abstract, so whether a color changes how people feel in a real setting is not established. A review of the research notes that age, culture, design training and the setting a color appears in can shift how it is rated, so check a suggestion with your own audience. Many of the studies behind these suggestions showed people one color, or one pair, under controlled lighting. Colors on your screen or in print can look different, and a full palette in real use can behave differently.'),
    h('p', null, 'Print swatches are lookup-table approximations, not proofs. Spot names are approximate and unlicensed; verify against a physical guide. Pantone is a trademark of its owner.'),
    h('details', null, h('summary', null, 'Print profile notices'),
      h('p', { class: 'small muted' }, 'The print tables are computed from these profiles. The profile files themselves are not part of this tool.'),
      h('p', { class: 'small' }, h('b', null, 'Credit. '), 'The PSO Coated v3 and PSO Uncoated v3 tables are computed from profiles published by ECI European Color Initiative (www.eci.org).'),
      PROFILE_NOTICES.map(([names, text]) => h('p', { class: 'small' }, h('b', null, `${names}. `), text)),
      h('p', { class: 'small' }, h('b', null, 'Client profiles. '), "A profile you add is converted in this page with LittleCMS 2.16 (MIT License, Copyright © Marti Maria Saguer) through lcms-wasm 1.0.5 (MIT License, Copyright © Matt DesLauriers), fetched only when a profile is added. The file stays in this browser; its terms are between you and whoever made it.")),
    h('p', null, 'Palette Engine was designed and built by Kwade Joslin with Claude. More of his work is at ', h('a', { href: 'https://kwadejoslin.com', target: '_blank', rel: 'noopener noreferrer' }, 'kwadejoslin.com'), '.'));
}
let rendering = false, again = false;
function render() {
  // Removing a focused field can fire its change handler, which calls render() again mid-replace; run that one after this one.
  if (rendering) { again = true; return; }
  rendering = true;
  try { renderNow(); } finally { rendering = false; }
  if (again) { again = false; render(); }
}
function renderNow() {
  if (!S.seed && S.step !== 'seed') S.step = 'seed';
  $('#savestate').textContent = saveNote;
  renderTabs();
  const panel = $('#panel'); panel.setAttribute('aria-labelledby', `tab-${S.step}`);
  const view = { seed: renderSeed, analyze: renderAnalyze, support: renderSupport, palette: renderPalette, checks: renderChecks, export: renderExport }[S.step]();
  panel.replaceChildren(view);
}
let resetArmed = false;
function init() {
  loadState();
  $('#reset').addEventListener('click', () => { const b = $('#reset'); if (!resetArmed) { resetArmed = true; b.textContent = 'Click again to clear this project'; setTimeout(() => { resetArmed = false; b.textContent = 'New project'; }, 4000); return; }
    resetArmed = false; b.textContent = 'New project'; S = defaults(); dropClient(); CL.error = null; idbClearProfiles().catch(() => {}); exportUi.results = {}; exportUi.projectMsg = null; exportUi.confirmOpen = false; saveNote = 'Cleared'; try { localStorage.removeItem(STORE_KEY); } catch (e) {} render(); });
  $('#tabs').addEventListener('keydown', onTabKeys);
  renderFoot(); render(); loadLuts(); restoreClientProfile();
}
window.__PE_APP = { get state() { return S; }, render };
init();
})();
