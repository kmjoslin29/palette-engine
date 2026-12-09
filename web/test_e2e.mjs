// Phase 6 end-to-end tests: a designer's whole session in the real page (headless Chromium), both entry paths, every step,
// light and dark, phone width, keyboard focus, reload. Gate: zero page errors, console errors or failed requests.
// Run after: node build/bundle.mjs && node build/make_page.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PE from '../dist/engine.mjs';
import { makeChecker, startSite, launch, openApp, download, readZip, contrastAudit } from './harness.mjs';

const { check, done } = makeChecker();
const site = await startSite();
const browser = await launch();
const STEPS = ['seed', 'analyze', 'support', 'palette', 'checks', 'export'];
const SPOT = 'Sample Blue C, 40.1, 4.2, -45.3\nSample Blue U, 42, 3, -40\nSample Rust C, 45, 38, 40\nSample Rust U, 47, 35, 36\nbad line without numbers';

const st = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__PE_APP.state)));
const goto = async (page, id) => { await page.click(`#tab-${id}`); await page.waitForSelector('#panel-title'); };
const panelText = (page) => page.textContent('#panel');

/** Accept every unresolved role-pair failure with a note, via the Palette step's own fields. */
async function resolveFailures(page) {
  await goto(page, 'palette');
  for (const mode of ['Light', 'Dark']) {
    await page.click(`.seg button:has-text("${mode}")`);
    const ids = await page.$$eval('input[id^="acc-"]', (l) => l.map((e) => e.id));
    for (const id of ids) { await page.fill(`#${id}`, `Accepted in the ${mode.toLowerCase()} scheme for the test.`); await page.dispatchEvent(`#${id}`, 'change'); }
  }
  const remaining = await page.$$eval('#panel .notice.fail', (l) => l.length);
  return remaining;
}

// ---- Path B: I already have a color ------------------------------------------------------------------------------------
{
  const { ctx, page, errors } = await openApp(browser, site.url);
  check('fresh start: only the Seed step is open', (await page.$$eval('.tab', (t) => t.map((x) => x.disabled))).join() === 'false,true,true,true,true,true');
  const foot = await page.textContent('#foot');
  check('the header frames the tool as a reference and support tool, not a brand generator, and says what is calculated and what is approximate (decision 222)', await page.$eval('header.top .scope', (e) => { const t = e.textContent; return /reference and support tool, not a brand generator/.test(t) && /Screen and contrast values are calculated/.test(t) && /research averages/.test(t) && /print and spot values are approximations/.test(t); }));
  check('the footer says the findings are averages across the people studied and can shift with age, culture, training and setting', /averages across the people studied/.test(foot) && /age, culture, design training and the setting/.test(foot));
  check('the footer says many studies used controlled stimuli and lighting, and that screen, print and full palettes can differ', /under controlled lighting/.test(foot) && /on your screen or in print can look different/i.test(foot) && /full palette in real use can behave differently/.test(foot));
  check('D50: the footer cites the 2025 review: associations are consistent, effects in real settings are not established', /These findings are associations/.test(foot) && /2025 review of 128 years of research/.test(foot) && /not established/.test(foot));
  check('the footer credits ECI for the PSO tables and carries the registry notice for the FOGRA39 file (C30)', /computed from profiles published by ECI European Color Initiative/.test(foot) && /made available by VIGC, with permission of X-rite/.test(foot) && /may not be altered or sold without written permission of VIGC/.test(foot));
  await page.fill('#seed-input', 'not a color'); await page.click('button:has-text("Use this color")');
  check('a bad color gives a clear message and sets no seed', (await panelText(page)).includes('not a color this tool can read') && (await st(page)).seed === null);
  await page.fill('#seed-input', '#B5532A'); await page.click('button:has-text("Use this color")');
  await page.waitForSelector('text=Your seed');
  check('a good color becomes the seed, origin manual', (await st(page)).seed.hex === '#b5532a' && (await st(page)).seed.origin === 'manual');
  await page.fill('#seed-name', 'Terracotta'); await page.fill('#seed-note', 'Warm, baked, hand-made feel.');
  await page.click('[role="switch"]');
  check('name, rationale and lock are stored on the seed', await page.evaluate(() => { const s = window.__PE_APP.state.seed; return s.name === 'Terracotta' && s.rationale.startsWith('Warm') && s.locked === true; }));
  await page.click('button:has-text("Continue to analysis")'); await page.waitForSelector('text=Analyze the seed');
  const t = await panelText(page);
  check('Analyze shows screen values, CMYK, total ink and the gamut verdict', /sRGB/.test(t) && /Total ink/.test(t) && /Printable|Out of print gamut/.test(t));
  check('all six print profiles are tabulated, with their regions', ['GRACoL 2013 coated', 'SWOP 2013', 'GRACoL 2013 uncoated', 'PSO Coated v3 (FOGRA51)', 'PSO Uncoated v3 (FOGRA52)', 'FOGRA39 (VIGC 260)', 'North America', 'Europe'].every((n) => t.includes(n)));
  // Region groups and the FOGRA39 file's 260% limit from its registry page (D38, D43, C23, C31)
  const pick = async (label) => { await page.click(`button[aria-pressed]:has-text("${label}")`); await page.waitForTimeout(150); return panelText(page); };
  check('the print selector has one group per region, each button named and pressed state exposed', (await page.$$eval('#panel [role="group"][aria-label="Print condition"] [role="group"]', (g) => g.map((x) => x.getAttribute('aria-label') + ':' + x.querySelectorAll('button').length).join('|'))) === 'United States and North America:3|Europe:3');
  check('default is GRACoL coated, with a limit check', (await st(page)).profile === 'gracol2013_crpc6' && /Total ink \d+% of a 320% limit/.test(t) && /Within limit/.test(t));
  const tEu = await pick('PSO Coated v3 (FOGRA51)');
  check('choosing a European profile shows its region note, a 300% limit and keeps the choice in the project state', (await st(page)).profile === 'pso_coated_v3' && /Europe\./.test(tEu) && /ISO 12647-2:2013/.test(tEu) && /of a 300% limit/.test(tEu));
  const tFo = await pick('FOGRA39 (VIGC 260)');
  check('the FOGRA39 file is checked against the 260% its registry page lists: a limit line, a verdict, no null in the text', (await st(page)).profile === 'fogra39_vigc260' && /Total ink \d+% of a 260% limit/.test(tFo) && /ICC registry page lists a total ink limit of 260%/.test(tFo) && !/states no ink limit/.test(tFo) && /Within limit/.test(tFo.replace(/All 6 print conditions[\s\S]*/, '')) && !/null|undefined|NaN/.test(tFo));
  check('the table row for the FOGRA39 file shows its 260% limit', /\d+ \/ 260%/.test(tFo));
  check('exactly one print button is pressed', (await page.$$eval('#panel [aria-label="Print condition"] button[aria-pressed="true"]', (b) => b.length)) === 1);
  await pick('GRACoL 2013 coated');
  check('back on GRACoL coated the limit check returns', (await st(page)).profile === 'gracol2013_crpc6' && /of a 320% limit/.test(await panelText(page)));
  await page.fill('#spot-text', SPOT); await page.click('button:has-text("Score")'); await page.waitForSelector('text=Sample Blue C (approx.)').catch(() => {});
  const t2 = await panelText(page);
  check('the spot scorer lists pasted names as approximate and skips the bad line', /\(approx\.\)/.test(t2) && /line 5/.test(t2));
  await goto(page, 'support');
  check('picks go to Secondary 1 by default', /A pick fills Secondary 1/.test(await panelText(page)));
  await page.click('button:has-text("Use for Secondary 1")');
  check('a harmony candidate becomes the secondary, with its lens as origin', (await st(page)).supporting.secondary[0].origin.startsWith('harmony:'));
  await page.fill('#manual-tertiary', '#2E7D32'); await page.press('#manual-tertiary', 'Enter');
  check('a manual color becomes the tertiary', (await st(page)).supporting.tertiary[0]?.hex === '#2e7d32');
  await goto(page, 'palette');
  await page.click('.role:has(span:text-is("onSurface")) button:has-text("Override")'); await page.fill('#ov-hex', '#b0b0b0'); await page.click('button:has-text("Apply")');
  check('a role override is stored', (await st(page)).overrides.light.onSurface === '#b0b0b0');
  check('a low-contrast override blocks export and names the failing pairs', /Export blocked/.test(await panelText(page)));
  await goto(page, 'export');
  check('while blocked, every export button is disabled', await page.$$eval('#panel button[id^="exp-"]:not(#exp-project)', (b) => b.length === 7 && b.every((x) => x.disabled)));
  const rem = await resolveFailures(page);
  check('all role-pair failures can be resolved from the Palette step', rem === 0, rem);
  await goto(page, 'checks');
  const tc = await panelText(page);
  check('Checks shows WCAG, color-blind, APCA (advisory), print and origin sections', ['Text pairs at AA', 'Color-blind views', 'APCA (advisory)', 'Print', 'Where each color came from'].every((x) => tc.includes(x)) && tc.includes('Warm, baked'));
  check('D51: the color-blind section says flags use Machado at full severity and Brettel is a second opinion', /Flags always use Machado et al\. \(2009\) at full severity/.test(tc) && /Brettel et al\. \(1997\) is a second opinion/.test(tc));
  {
    const sw = () => page.$$eval('.sect:has(h3:text-is("Color-blind views")) table td:nth-child(3) .swatch, .sect:has(h3:text-is("Color-blind views")) table td:nth-child(3) [style*="background"]', (els) => els.map((e) => e.getAttribute('style')).join('|'));
    const before = await sw();
    const flagsBefore = await page.$$eval('.sect:has(h3:text-is("Color-blind views")) .notice', (n) => n.map((x) => x.textContent).filter((t) => !/Models disagree/.test(t)).join('|'));
    await page.click('[aria-label="Swatch simulation model"] button:has-text("Brettel")');
    const after = await sw();
    check('D51: switching the swatches to Brettel changes them and disables severity', before !== after && await page.$eval('[aria-label="Swatch severity"] button', (b) => b.disabled) && /Swatches: Brettel et al\. 1997, full/.test(await page.textContent('[data-cvd-view-note]')), [before.slice(0, 80), after.slice(0, 80)]);
    check('D51: the flags are the same whichever view is shown', flagsBefore === await page.$$eval('.sect:has(h3:text-is("Color-blind views")) .notice', (n) => n.map((x) => x.textContent).filter((t) => !/Models disagree/.test(t)).join('|')));
    await page.click('[aria-label="Swatch simulation model"] button:has-text("Machado")'); await page.click('[aria-label="Swatch severity"] button:has-text("Mild")');
    check('D51: Machado at mild severity is a different view from full', (await sw()) !== before && /Machado et al\. 2009, mild/.test(await page.textContent('[data-cvd-view-note]')));
    await page.click('[aria-label="Swatch severity"] button:has-text("Full")');
  }
  const apcaVer = JSON.parse(fs.readFileSync('node_modules/apca-w3/package.json', 'utf8')).version;
  check('the APCA section says which apca-w3 computed it, and that it is used for web content only', tc.includes(`apca-w3 ${apcaVer}`) && tc.includes('for web-content contrast only'), tc.slice(tc.indexOf('APCA (advisory)'), tc.indexOf('APCA (advisory)') + 400));
  await goto(page, 'export');
  const files = await download(page, '#exp-all'); const z = readZip(files.bytes);
  const names = Object.keys(z);
  check('Download all: seven files and a README', names.length === 8 && names.includes('README.txt'), names.join());
  const md = z[names.find((n) => n.endsWith('-color-spec.md'))].toString();
  check('the typed name, rationale and accepted-failure notes reach the Markdown spec', md.includes('Terracotta') && md.includes('Warm, baked') && md.includes('Accepted in the light scheme'));
  const proj = PE.parseProject(z[names.find((n) => n.endsWith('.palette-project.json'))].toString());
  check('the project file in the bundle reloads to the state on the page', proj.ok && proj.state.seed.hex === '#b5532a' && Object.keys(proj.state.accepted).length > 0);
  // reload keeps the work
  await page.reload(); await page.waitForSelector('#panel-title');
  check('after a reload the work is still there', (await st(page)).seed?.hex === '#b5532a' && (await st(page)).step === 'export');
  check('path B: zero console errors, page errors or failed requests', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ---- Path A: I have words -----------------------------------------------------------------------------------------------
{
  const { ctx, page, errors } = await openApp(browser, site.url);
  await page.click('button:has-text("I have words")');
  await page.fill('#words-input', 'trustworthy, calm, zorpy'); await page.click('button:has-text("Find seed candidates")');
  await page.waitForSelector('text=Seed candidates');
  const t = await panelText(page);
  check('an unknown word is flagged, not guessed', /Not in the lexicon:\s*zorpy/.test(t));
  await page.fill('#words-input', 'cheerful, peaceful'); await page.click('button:has-text("Find seed candidates")');
  await page.waitForSelector('[data-beyond-tested]');
  const bt = await page.$eval('[data-beyond-tested]', (e) => e.textContent);
  check('a seed lighter than the study tested says so on its card, with the range', /Lighter than the study tested/.test(bt) && /between L 0\.30 and 0\.91/.test(bt) && /Low confidence/.test(bt), bt);
  check('the seed list says color-word bands are design choices with low-confidence edges', /Color-word bands[^.]*design choices[^.]*centered on colors the studies measured[^.]*low confidence/.test(await page.$eval('[data-band-note]', (e) => e.textContent)));
  check('D50: the seed list says the candidates are associations, not effects', /associated with these words[^.]*\. An association is not an effect/.test(await page.$eval('[data-association-note]', (e) => e.textContent)));
  check('D50: the word groups are labeled Perceived qualities and Associated emotions', /Perceived qualities/.test(await panelText(page)) && /Associated emotions/.test(await panelText(page)) && !/How it feels/.test(await panelText(page)));
  check('a strong-synonym match is labeled on the page', /peaceful → calm \(near-synonym, tier lowered\)/.test(await panelText(page)));
  await page.fill('#words-input', 'trustworthy, calm, zorpy'); await page.click('button:has-text("Find seed candidates")');
  await page.waitForSelector('text=Seed candidates');
  check('candidates show their evidence tier and accessibility side by side', (await page.$$('article.card')).length >= 3 && /Accessibility \(WCAG 2\.2\)/.test(t) && /Evidence/.test(t));
  const before = await page.$$eval('article.card .hex', (l) => l.map((e) => e.textContent));
  await page.click('.chip:has-text("Text on white")');
  const after = await page.$$eval('article.card .hex', (l) => l.map((e) => e.textContent));
  const hiddenNote = await page.$$eval('details summary', (l) => l.map((e) => e.textContent).join('|'));
  check('a filter hides nothing silently: the hidden candidates stay listed', after.length + (hiddenNote.match(/(\d+) hidden/) ? +hiddenNote.match(/(\d+) hidden/)[1] : 0) >= before.length || after.length === before.length, `${before.length} -> ${after.length}; ${hiddenNote}`);
  await page.click('.chip:has-text("Text on white")');
  await page.click('article.card >> nth=0 >> button:has-text("Use as seed")');
  await page.waitForSelector('text=From descriptor words');
  const s = (await st(page)).seed;
  check('the chosen candidate is a descriptor seed with a tier and the words kept', s.origin === 'descriptor' && !!s.tier && s.words.includes('trustworthy'), JSON.stringify(s));
  await goto(page, 'support'); await page.click('button:has-text("Use for Secondary 1")');
  const rem = await resolveFailures(page);
  check('path A reaches an exportable palette', rem === 0);
  await goto(page, 'export');
  check('path A: export buttons are enabled', await page.$$eval('#panel button[id^="exp-"]', (b) => b.every((x) => !x.disabled)));
  const pdf = await download(page, '#exp-pdf');
  check('path A: the PDF downloads', pdf.bytes.slice(0, 5).toString() === '%PDF-');
  check('path A: zero console errors, page errors or failed requests', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ---- Path C: I have a palette (D44): enter an existing seven-color palette, review it, change it --------------------------------
{
  const { ctx, page, errors } = await openApp(browser, site.url);
  await page.click('button:has-text("I have a palette")');
  await page.fill('#pal-primary', 'Kiln Terracotta #B5532A');
  await page.fill('#pal-secondary-0', 'Harbour Teal #0083A8');
  for (const [tier, vals] of [['secondary', ['#F2C14E', 'Oat, #E8DCC4']], ['tertiary', ['Plum oklch(0.45 0.12 330)', 'not a color']]]) {
    for (const v of vals) { await page.click(`button:has-text("Add a ${tier} color")`); const n = await page.$$eval(`input[id^="pal-${tier}-"]`, (l) => l.length); await page.fill(`#pal-${tier}-${n - 1}`, v); }
  }
  await page.fill('#pal-tertiary-0', 'Fern Green #5B7F3A');
  check('palette entry: no fourth field can be added to a tier', (await page.$$('button:has-text("Add a secondary color")')).length === 0 && (await page.$$eval('input[id^="pal-secondary-"]', (l) => l.length)) === 3);
  await page.click('button:has-text("Use this palette")');
  check('palette entry: an unreadable color is flagged on its own field and nothing is set', (await page.$eval('#pal-tertiary-2', (e) => e.closest('.field').classList.contains('err'))) && (await st(page)).seed === null);
  await page.fill('#pal-tertiary-2', '#C2185B'); await page.click('button:has-text("Use this palette")');
  await page.waitForSelector('text=Your seed');
  let s = await st(page);
  check('palette entry: the primary becomes the seed with its name', s.seed.hex === '#b5532a' && s.seed.name === 'Kiln Terracotta' && s.seed.origin === 'manual');
  check('palette entry: three secondary and three tertiary colors, in order, with names split from colors', s.supporting.secondary.map((x) => x.hex).join() === '#0083a8,#f2c14e,#e8dcc4' && s.supporting.tertiary.map((x) => x.hex).join() === '#5b7f3a,#793974,#c2185b' && s.supporting.secondary[2].name === 'Oat' && s.supporting.tertiary[1].name === 'Plum' && !('name' in s.supporting.secondary[1]));
  check('palette entry: a typed hex is never flagged as beyond sRGB', !s.supporting.secondary[0].mappedFrom && !s.seed.mappedFrom);
  await page.fill('#pal-primary', '#1F5FA8'); await page.click('button:has-text("Use this palette")');
  check('palette entry: replacing existing colors asks first', /This replaces your current colors/.test(await panelText(page)) && (await st(page)).seed.hex === '#b5532a');
  await page.click('button:has-text("Cancel")'); await page.fill('#pal-primary', 'Kiln Terracotta #B5532A');

  await page.click('button:has-text("Continue to analysis")'); await page.waitForSelector('text=Analyze the palette');
  let t = await panelText(page);
  check('Analyze: every color at a glance, seven rows, with CMYK, gamut, contrast and a color-blind verdict', /Every color at a glance \(7\)/.test(t) && (await page.$eval('#panel table', (tb) => tb.querySelectorAll('tbody tr').length)) === 7);
  check('Analyze: colors that collapse under color-blind views are named', /Close under color-blind simulation/.test(t) && /Close to/.test(t));
  await page.click('#panel button[aria-label="Details for Tertiary 2"]');
  t = await panelText(page);
  check('Analyze: Details moves the detail view to that color and focuses its heading', (await st(page)).focus === 'tertiary2' && /Details: Tertiary 2 · Plum/.test(t) && (await page.evaluate(() => document.activeElement.id)) === 'detail-title' && t.includes('#793974'));
  check('Analyze: the spot scorer names the color it scores against', /scored against Tertiary 2/.test(t));
  await page.click('#panel [aria-label="Color to analyze"] button:has-text("Secondary 3")');
  check('Analyze: the switcher shows one pressed color', (await st(page)).focus === 'secondary3' && (await page.$$eval('#panel [aria-label="Color to analyze"] button[aria-pressed="true"]', (b) => b.length)) === 1);

  await goto(page, 'support');
  t = await panelText(page);
  check('Supporting: both tiers are full (3 of 3) and say which colors set the core roles', (t.match(/3 of 3/g) || []).length === 2 && /Sets Material's secondary role palette/.test(t) && /Extended color: its own tertiary3/.test(t));
  check('Supporting: no Beyond-sRGB warning for colors typed as hex', !/Beyond sRGB\./.test(t));
  await page.check('#target-tertiary2');
  check('Supporting: on an existing color the pick is offered as a proposal (D47)', /A pick becomes the proposal for Tertiary 2\. Your existing #793974 stays in use/.test(await panelText(page)) && (await page.$$('button:has-text("Propose for Tertiary 2")')).length > 0 && (await page.$$('button:has-text("Use for Tertiary 2")')).length === 0);
  await page.click('article.card >> nth=0 >> button:has-text("Propose for Tertiary 2")');
  s = await st(page);
  check('Supporting: the pick becomes the proposal; the existing color stays in use and keeps its name', s.supporting.tertiary[1].origin === 'manual' && s.supporting.tertiary[1].hex === '#793974' && s.supporting.tertiary[1].proposal.origin.startsWith('harmony:') && !s.supporting.tertiary[1].use && s.supporting.tertiary[1].name === 'Plum' && s.supporting.tertiary.length === 3);
  t = await panelText(page);
  check('Supporting: the slot shows both swatches, the distance with its label, and which side is in use', /Existing or proposal for Tertiary 2/.test(t) && /ΔE00 \d+\.\d/.test(t) && /(Within print tolerance|Visible adjustment|New color)/.test(t) && /Existing · in use/.test(t));
  const propHex = s.supporting.tertiary[1].proposal.hex;
  await page.click('#cmp-tertiary2 button:has-text("Use proposal")');
  s = await st(page);
  check('Supporting: Use proposal switches the slot, keeps focus on the switch and announces it', s.supporting.tertiary[1].use === 'proposal' && (await page.evaluate(() => document.activeElement.textContent)) === 'Use proposal' && new RegExp(`Tertiary 2 now uses the proposal ${propHex.toUpperCase()}`).test(await page.textContent('#live')));
  await goto(page, 'palette');
  check('Palette: a role group built from a proposal is tagged with what it replaces', /Proposal · replaces #793974/.test(await panelText(page)));
  await goto(page, 'export');
  t = await panelText(page);
  check('Export: the summary says what is kept, replaced and added before anything is saved', /What will export/.test(t) && /Supporting colors: 5 kept, 1 replaced\./.test(t) && new RegExp(`#793974 → ${propHex.toUpperCase()}`).test(t));
  check('Export: the palette review is offered once a proposal exists, apart from the final files', (await page.$$('#exp-review')).length === 1 && /Before you choose/.test(t) && /not part of Download all/.test(t));
  const rvf = await download(page, '#exp-review');
  check('Export: the palette review downloads as a PDF named -palette-review.pdf', /-palette-review\.pdf$/.test(rvf.name) && rvf.bytes.subarray(0, 5).toString() === '%PDF-' && rvf.bytes.length > 5000);
  await goto(page, 'checks');
  t = await panelText(page);
  check('Checks: the comparison sits at the top with both columns and a plain sentence per proposal (D48)', /Brand as entered against the proposals/.test(t) && /With the proposals/.test(t) && /Tertiary 2: #793974 or/.test(t) && /The proposal is ΔE00 \d+\.\d from the existing color/.test(t));
  check('Checks: the comparison comes before the WCAG summary', await page.evaluate(() => { const hs = [...document.querySelectorAll('#panel h3')].map((x) => x.textContent); return hs.indexOf('Brand as entered against the proposals') === 0; }));
  await goto(page, 'export');
  await page.click('#panel button:has-text("Change in Supporting colors")');
  check('Export: Change in Supporting colors goes back to Step 3', (await st(page)).step === 'support');
  await page.click('#cmp-tertiary2 button:has-text("Use existing")');
  await page.click('.slot:has(h3:text-is("Tertiary 2")) button:has-text("Remove proposal")');
  s = await st(page);
  check('Supporting: Remove proposal goes back to the existing color', !s.supporting.tertiary[1].proposal && !s.supporting.tertiary[1].use && s.supporting.tertiary[1].hex === '#793974');
  await page.fill('#propose-tertiary2', '#5a2d6e'); await page.press('#propose-tertiary2', 'Enter');
  s = await st(page);
  check('Supporting: a typed proposal is kept beside the existing color', s.supporting.tertiary[1].proposal.hex === '#5a2d6e' && s.supporting.tertiary[1].proposal.origin === 'manual' && s.supporting.tertiary[1].hex === '#793974');
  await page.fill('#propose-tertiary2', 'cafe'); await page.press('#propose-tertiary2', 'Enter');
  check('Supporting: a typed proposal is read with the same rule as other fields (D46)', (await st(page)).supporting.tertiary[1].proposal.hex === '#5a2d6e' && /read as a word, not a color/.test(await panelText(page)));
  await page.click('.slot:has(h3:text-is("Tertiary 2")) [role="switch"]:has-text("Lock")');
  check('Supporting: a locked slot cannot switch sides or change its proposal (D47)', await page.$eval('.slot:has(h3:text-is("Tertiary 2"))', (el) => [...el.querySelectorAll('#cmp-tertiary2 button, button')].filter((b) => /Use existing|Use proposal|Remove proposal|Set proposal/.test(b.textContent)).every((b) => b.disabled)));
  await page.click('.slot:has(h3:text-is("Tertiary 2")) [role="switch"]:has-text("Locked")');
  await page.click('.slot:has(h3:text-is("Tertiary 2")) button:has-text("Remove proposal")');
  const harm = page.locator('.slot:has(h3:text-is("Secondary 2")) [role="switch"]:has-text("Harmonize")');
  await harm.click();
  t = await panelText(page);
  check('Supporting: harmonize is per color, says what it moves and keeps the brand token', (await st(page)).supporting.secondary[1].harmonize === true && /Roles are built from #[0-9A-F]{6}: hue [-+]?\d/.test(t) && /The brand token keeps #F2C14E/.test(t));
  check('Supporting: Secondary 1 and Tertiary 1 have no harmonize switch', (await page.$$('.slot:has(h3:text-is("Secondary 1")) [role="switch"]:has-text("armoniz")')).length === 0);
  await page.click('.slot:has(h3:text-is("Secondary 2")) button:has-text("Move up to Secondary 1")');
  s = await st(page);
  check('Supporting: Move up swaps the two colors', s.supporting.secondary[0].hex === '#f2c14e' && s.supporting.secondary[1].hex === '#0083a8');
  await page.click('.slot:has(h3:text-is("Secondary 1")) button:has-text("Remove")');
  s = await st(page);
  check('Supporting: removing Secondary 1 moves the next color up and announces it', s.supporting.secondary.map((x) => x.hex).join() === '#0083a8,#e8dcc4' && /moved up to Secondary 1/.test(await page.textContent('#live')));
  await page.click('button:has-text("Add a secondary color")');
  await page.fill('#manual-secondary3', '#F2C14E'); await page.press('#manual-secondary3', 'Enter');
  check('Supporting: Add a secondary color fills the next slot', (await st(page)).supporting.secondary.length === 3 && (await st(page)).supporting.secondary[2].hex === '#f2c14e');
  await page.click('.slot:has(h3:text-is("Tertiary 3")) [role="switch"]:has-text("Lock")');
  check('Supporting: a locked color cannot be removed, moved or harmonized', await page.$eval('.slot:has(h3:text-is("Tertiary 3"))', (el) => [...el.querySelectorAll('button')].filter((b) => /Remove|Move up|Set/.test(b.textContent) || /armoniz/.test(b.textContent)).every((b) => b.disabled)));

  await goto(page, 'palette');
  t = await panelText(page);
  check('Palette: extended colors have their own role groups and tonal palettes', /Secondary 2 \(extended\)/.test(t) && /Tertiary 3 \(extended\)/.test(t) && (await page.$$('.role:has(span:text-is("onSecondary3Container"))')).length === 1 && (await page.$$('[aria-label="tertiary3 tonal palette"]')).length === 1);
  // on-color set to the role color itself (1:1), so the pair must fail
  const sec2 = (await page.$eval('.role:has(span:text-is("secondary2")) .mono.muted', (e) => e.textContent)).slice(0, 7).toLowerCase();
  await page.click('.role:has(span:text-is("onSecondary2")) button:has-text("Override")'); await page.fill('#ov-hex', sec2); await page.click('button:has-text("Apply")');
  check('Palette: an extended role can be overridden, and a failure there blocks export', (await st(page)).overrides.light.onSecondary2 === sec2 && /Export blocked/.test(await panelText(page)), sec2);
  const rem = await resolveFailures(page);
  check('Palette: the extended failure can be accepted with a note', rem === 0 && Object.keys((await st(page)).accepted).some((k) => k.includes('onSecondary2')));
  await goto(page, 'checks');
  t = await panelText(page);
  check('Checks: color-blind views list the extended roles and the brand colors as entered', /secondary3/.test(t) && /Brand colors as entered/.test(t) && /Harmonized/.test(t));
  await goto(page, 'export');
  const files = await download(page, '#exp-all'); const z = readZip(files.bytes); const names = Object.keys(z);
  const tok = JSON.parse(z[names.find((n) => n.endsWith('-design-tokens.json'))].toString());
  const css = z[names.find((n) => n.endsWith('-colors.css'))].toString();
  check('Export: tokens and CSS carry the extended roles and brand colors', tok.color.role.onTertiary3Container && tok.color.brand.secondary3 && /--color-role-on-secondary2-container/.test(css) && /--color-brand-tertiary3/.test(css));
  const proj = PE.parseProject(z[names.find((n) => n.endsWith('.palette-project.json'))].toString());
  check('Export: the project file reloads with all seven colors, the override and the accepted note', proj.ok && proj.state.supporting.secondary.length === 3 && proj.state.supporting.tertiary.length === 3 && proj.state.overrides.light.onSecondary2 === sec2 && Object.keys(proj.state.accepted).some((k) => k.includes('onSecondary2')));
  check('path C: zero console errors, page errors or failed requests', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ---- review fixes for pe-update62: notes and overrides follow the color; locks are respected ------------------------------
{
  const base = PE.defaultState();
  const m = (hex, extra) => ({ hex, origin: 'manual', tier: null, rationale: '', locked: false, lens: null, offset: null, ...(extra || {}) });
  base.seed = { hex: '#1f5fa8', origin: 'manual', tier: null, rationale: '', locked: false };
  base.supporting.secondary = [m('#d9822b'), m('#0083a8'), m('#f2c14e')];
  base.overrides.light.onSecondary2 = '#0083a8';
  base.accepted['light|onSecondary2|secondary2|text'] = 'Note written about the teal.';
  base.accepted['light|onSecondary3|secondary3|text'] = 'Note written about the gold.';
  base.focus = 'secondary3'; base.target = 'secondary3';
  const { ctx, page, errors } = await openApp(browser, site.url, { state: base, step: 'support' });
  await page.click('.slot:has(h3:text-is("Secondary 1")) button:has-text("Remove")');
  let s = await st(page);
  check('review: after Remove, an override moves with its color (teal is now Secondary 1)', s.overrides.light.onSecondary === '#0083a8' && !('onSecondary2' in s.overrides.light), JSON.stringify(s.overrides));
  check('review: after Remove, accepted notes move with their colors', s.accepted['light|onSecondary|secondary|text'] === 'Note written about the teal.' && s.accepted['light|onSecondary2|secondary2|text'] === 'Note written about the gold.' && !('light|onSecondary3|secondary3|text' in s.accepted), JSON.stringify(s.accepted));
  check('review: the Analyze focus and the pick target follow the color', s.focus === 'secondary2' && s.target === 'secondary2', `${s.focus} ${s.target}`);
  await page.click('button:has-text("Add a secondary color")'); await page.fill('#manual-secondary3', '#7a4fa0'); await page.press('#manual-secondary3', 'Enter');
  s = await st(page);
  check('review: a newly added color inherits no override or note from a removed one', !Object.keys(s.overrides.light).some((r) => /3/.test(r)) && !Object.keys(s.accepted).some((k) => /3/.test(k)));
  await page.click('.slot:has(h3:text-is("Secondary 2")) button:has-text("Move up")');
  s = await st(page);
  check('review: Move up carries notes with the colors', s.accepted['light|onSecondary|secondary|text'] === 'Note written about the gold.' && s.accepted['light|onSecondary2|secondary2|text'] === 'Note written about the teal.');
  await page.click('.slot:has(h3:text-is("Secondary 3")) [role="switch"]:has-text("Lock")');
  check('review: a color cannot be removed while a locked color below it would move up', await page.$eval('.slot:has(h3:text-is("Secondary 1")) button:text-is("Remove")', (b) => b.disabled) && await page.$eval('.slot:has(h3:text-is("Secondary 2")) button:text-is("Remove")', (b) => b.disabled) && !(await page.$eval('.slot:has(h3:text-is("Secondary 3")) button:text-is("Remove")', (b) => b.disabled === false)));
  // a seed locked while the replace question is open cannot be replaced
  await goto(page, 'seed'); await page.click('button:has-text("I have a palette")');
  await page.fill('#pal-primary', '#B5532A');
  check('review: Use this palette is refused while any color is locked', (await page.$eval('button:has-text("Use this palette")', (b) => b.disabled)) && /A color is locked/.test(await panelText(page)) && (await st(page)).seed.hex === '#1f5fa8');
  check('review: palette-entry fields cap their length', (await page.getAttribute('#pal-primary', 'maxlength')) === '120');
  check('review fixes: zero console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{
  // a seed that gets locked after the replace question opened is still protected
  const base = PE.defaultState();
  base.seed = { hex: '#1f5fa8', origin: 'manual', tier: null, rationale: '', locked: false }; base.path = 'palette';
  base.paletteInput = { primary: '#B5532A', secondary: ['#0083A8', 'bad', 'bad too'], tertiary: [''] };
  const { ctx, page } = await openApp(browser, site.url, { state: base, step: 'seed' });
  await page.click('button:has-text("Use this palette")');
  check('review: errors show on the rows that hold them (a word like "bad" is not read as the hex #BBAADD)', await page.$eval('#pal-secondary-1', (e) => e.closest('.field').classList.contains('err')) && await page.$eval('#pal-secondary-2', (e) => e.closest('.field').classList.contains('err')));
  await page.click('button[aria-label="Remove Secondary 2 (extended)"]');
  check('review: removing a row clears that tier\'s stale errors instead of shifting them', !(await page.$eval('#pal-secondary-1', (e) => e.closest('.field').classList.contains('err'))));
  await page.fill('#pal-secondary-1', '#F2C14E'); await page.click('button:has-text("Use this palette")');
  check('review: replacing existing work asks first', /Replace them/.test(await panelText(page)));
  await page.click('.slot.filled [role="switch"]');
  check('review: locking the seed while the question is open hides Replace them', (await st(page)).seed.locked === true && !/Replace them/.test(await panelText(page)));
  await ctx.close();
}

// ---- D46 (C48): typed colors need explicit color syntax; bare words made of a to f are not read as hex ------------------
{
  const { ctx, page, errors } = await openApp(browser, site.url);
  await page.fill('#seed-input', 'bad'); await page.click('button:has-text("Use this color")');
  let t = await panelText(page);
  check('D46: "bad" is not read as #BBAADD; the error says to add the #', (await st(page)).seed === null && t.includes('"bad" is read as a word, not a color. If you meant the hex code, type #bad.'), t.slice(0, 200));
  check('D46: the error is text, tied to the field and announced', await page.$eval('#seed-input', (e) => e.getAttribute('aria-invalid') === 'true' || e.closest('.field').classList.contains('err')) && (await page.$$('.field.err .errtext[role="alert"]')).length === 1);
  for (const [typed, hex] of [['#bad', '#bbaadd'], ['1F5FA8', '#1f5fa8'], ['teal', '#008080'], ['oklch(0.49 0.13 255)', null]]) {
    await page.fill('#seed-input', typed); await page.click('button:has-text("Use this color")');
    const s = await st(page);
    check(`D46: "${typed}" still reads as a color`, !!s.seed && (hex === null || s.seed.hex === hex), JSON.stringify(s.seed && s.seed.hex));
  }
  await page.fill('#seed-input', 'facade'); await page.click('button:has-text("Use this color")');
  check('D46: a six-letter word with no numeral ("facade") is refused with the # hint', (await st(page)).seed.hex !== '#facade' && (await panelText(page)).includes('type #facade'));
  await goto(page, 'support');
  await page.fill('#manual-tertiary', 'cafe'); await page.press('#manual-tertiary', 'Enter');
  t = await panelText(page);
  check('D46: Enter your own color refuses "cafe", shows the message under the field and keeps what was typed', (await st(page)).supporting.tertiary.length === 0 && t.includes('If you meant the hex code, type #cafe.') && (await page.inputValue('#manual-tertiary')) === 'cafe');
  await page.fill('#manual-tertiary', '#2E7D32'); await page.press('#manual-tertiary', 'Enter');
  check('D46: a valid color then clears the error and sets the slot', (await st(page)).supporting.tertiary[0]?.hex === '#2e7d32' && !(await panelText(page)).includes('type #cafe'));
  check('D46: zero console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ---- C49 audit fixes (pe-update64): one main landmark around the steps; visible text is part of each control's name ----------
{
  const st5 = PE.defaultState(); const mk = (hex) => ({ hex, origin: 'manual', tier: null, rationale: '', locked: false, lens: null, offset: null });
  st5.seed = { hex: '#1f5fa8', origin: 'manual', tier: null, rationale: '', locked: false };
  st5.supporting.secondary = [mk('#d9822b'), mk('#0083a8')]; st5.supporting.tertiary = [mk('#2e7d32'), mk('#7a4fa0')];
  const { ctx, page } = await openApp(browser, site.url, { state: st5, step: 'analyze' });
  check('C49: the page has one main landmark, and the step tabs and panel are inside it (ST4.1)', (await page.$$('main')).length === 1 && (await page.$$('main #panel[role="tabpanel"]')).length === 1 && (await page.$$('main #tabs[role="tablist"]')).length === 1 && (await page.$$('main[role]')).length === 0);
  const names = await page.$$eval('#panel table button', (b) => b.map((x) => [x.textContent.trim(), x.getAttribute('aria-label') || '']));
  check('C49: each Details button\'s accessible name starts with its visible text (WCAG 2.5.3, F3.1)', names.length === 5 && names.every(([t, n]) => n.startsWith(t)), JSON.stringify(names));
  check('C49: no empty column header in the overview table', await page.$eval('#panel table', (tb) => [...tb.querySelectorAll('th')].every((th) => th.textContent.trim().length > 0)));
  await ctx.close();
}

// ---- version 1 work kept in browser storage opens in the new format --------------------------------------------------------
{
  const v1 = JSON.parse(fs.readFileSync('engine/fixtures/project_v1_fernhill.json', 'utf8')).state;
  const { ctx, page, errors } = await openApp(browser, site.url, { state: v1 });
  await page.waitForSelector('#panel-title');
  const s = await st(page);
  check('a version 1 state in browser storage is restored, migrated to lists', s.v === 4 && s.seed.hex === v1.seed.hex && s.supporting.secondary.length === 1 && s.supporting.secondary[0].hex === v1.supporting.secondary.hex && /Restored/.test(await page.textContent('#savestate')), JSON.stringify([(await st(page)).seed?.hex, (await st(page)).client, await page.textContent('#savestate')]));
  check('version 1 restore: zero console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ---- every step, light and dark, phone and desktop ---------------------------------------------------------------------------
const sample = PE.defaultState();
sample.name = 'Sweep test'; sample.seed = { hex: '#1f5fa8', origin: 'manual', tier: null, rationale: 'Sweep.', locked: false, mappedFrom: null };
sample.supporting.secondary = [{ hex: '#d9822b', origin: 'harmony:complementary', tier: 'low confidence', lens: 'complementary', offset: 180, rationale: '', locked: false },
  { hex: '#0083a8', origin: 'manual', tier: null, lens: null, offset: null, rationale: '', locked: false, name: 'Harbour Teal', harmonize: true }];
sample.supporting.tertiary = [{ hex: '#2e7d32', origin: 'manual', tier: null, lens: null, offset: null, rationale: '', locked: false },
  { hex: '#7a4fa0', origin: 'manual', tier: null, lens: null, offset: null, rationale: '', locked: true }];
sample.paletteInput = { primary: 'Harbor Blue #1F5FA8', secondary: ['#D9822B', 'Harbour Teal #0083A8'], tertiary: ['#2E7D32', '#7A4FA0'] };
sample.spot = { text: SPOT, illum: 'D50' };
sample.words = 'calm, bold'; sample.searched = true;
for (const scheme of ['light', 'dark']) for (const width of [375, 1100]) {
  const { ctx, page, errors } = await openApp(browser, site.url, { state: sample, step: 'seed', scheme, width });
  let worst = 0, audited = 0, badNames = [], fails = [];
  for (const id of STEPS) {
    await goto(page, id);
    if (id === 'seed') { // audit the palette-entry view too, then leave the words view open for the main audit
      await page.click('button:has-text("I have a palette")');
      worst = Math.max(worst, await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
      const ap = await contrastAudit(page); audited += ap.count; fails.push(...ap.fail.map((f) => `seed/palette: ${f.t}`));
      badNames.push(...(await page.$$eval('#panel button, #panel input, #panel textarea', (els) => els.filter((e) => e.type !== 'file' && !(e.getAttribute('aria-label') || (e.labels && e.labels.length) || e.textContent.trim() || e.getAttribute('title'))).map((e) => `${e.tagName}#${e.id}`))));
      await page.click('button:has-text("I have words")');
    }
    worst = Math.max(worst, await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
    const au = await contrastAudit(page); audited += au.count; fails.push(...au.fail.map((f) => `${id}: ${f.t}`));
    badNames.push(...(await page.$$eval('#panel button, #panel input, #panel textarea, #panel select', (els) => els.filter((e) => e.type !== 'file' && !(e.getAttribute('aria-label') || (e.labels && e.labels.length) || e.textContent.trim() || e.getAttribute('title'))).map((e) => `${e.tagName}#${e.id}`))));
  }
  check(`every step (${scheme}, ${width}px): no sideways scroll`, worst <= 0, worst);
  check(`every step (${scheme}, ${width}px): text passes WCAG AA (${audited} text nodes)`, audited > 200 && fails.length === 0, fails.slice(0, 5).join('; '));
  check(`every step (${scheme}, ${width}px): every control has an accessible name`, badNames.length === 0, badNames.join());
  check(`every step (${scheme}, ${width}px): zero console errors, page errors or failed requests`, errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ---- keyboard focus follows the M3 focus ring (3px, 2px offset) and the tab bar is reachable -----------------------------------
{
  const { ctx, page } = await openApp(browser, site.url, { state: sample, step: 'seed' });
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  let seen = null;
  for (let i = 0; i < 25 && !seen; i++) {
    await page.keyboard.press('Tab');
    seen = await page.evaluate(() => { const e = document.activeElement; if (!e || !e.matches('.btn,.chip,.switch,.tab')) return null; const c = getComputedStyle(e); return { w: c.outlineWidth, o: c.outlineOffset, s: c.outlineStyle, tag: e.className }; });
  }
  check('keyboard focus on a button, chip, switch or tab draws a 3px ring', !!seen && seen.w === '3px' && seen.s === 'solid', JSON.stringify(seen));
  await page.focus('#tab-support'); await page.keyboard.press('Enter');
  check('the Enter key opens a step from the tab bar', (await st(page)).step === 'support');
  // pe-update63: Lens and Send picks to are stacked radio lists (Material 3 radio buttons); the page's only chip set is Show only (multi-select)
  check('Supporting: Lens and Send picks to are radio lists, and the only chips left are the Show only filters', (await page.$$('fieldset.radios input[name="lens"]')).length === 6 && (await page.$$('fieldset.radios input[name="target"]')).length >= 2 && (await page.$$eval('#panel .chip', (c) => c.every((x) => x.closest('.stack-s').querySelector('h4')?.textContent === 'Show only'))));
  const lensBefore = (await st(page)).lens;
  await page.focus('fieldset.radios input[name="lens"]:checked'); await page.keyboard.press('ArrowDown');
  const afterKey = await page.evaluate(() => ({ id: document.activeElement.id, checked: document.activeElement.checked }));
  check('Supporting: an arrow key moves the lens, and focus stays on the chosen radio after the page redraws', (await st(page)).lens !== lensBefore && afterKey.checked && afterKey.id === `lens-${(await st(page)).lens}`, JSON.stringify(afterKey));
  const ring = await page.evaluate(() => { const c = getComputedStyle(document.activeElement); return c.outlineWidth + ' ' + c.outlineStyle; });
  check('Supporting: a focused radio draws the 3px focus ring', ring === '3px solid', ring);
  const box = await page.$eval('label[for="lens-analogous"]', (l) => l.getBoundingClientRect().height);
  check('Supporting: each radio row is at least 48px tall (Material 3 target size)', box >= 48, String(box));
  await goto(page, 'analyze');
  check('Analyze: the color switcher is a single-select chip set (more than five options), the only chip set on the step', (await page.$$('#panel [aria-label="Color to analyze"] .chip')).length === 5 && (await page.$$('#panel .seg[aria-label="Color to analyze"]')).length === 0 && (await page.$$('#panel .chip')).length === 5);
  await page.click('#focus-tertiary2');
  check('Analyze: a chip keeps keyboard focus after the page redraws', (await page.evaluate(() => document.activeElement.id)) === 'focus-tertiary2' && (await st(page)).focus === 'tertiary2');
  await ctx.close();
}

// ---- C18: the step bar follows the tabs pattern (one Tab stop, arrow keys, Home and End, manual activation) -------------------------
{
  const { ctx, page } = await openApp(browser, site.url, { state: sample, step: 'seed' });
  const stops = await page.$$eval('.tab', (t) => t.filter((x) => x.tabIndex === 0).map((x) => x.id));
  check('tabs: only the selected tab is a Tab stop', stops.join() === 'tab-seed', stops.join());
  await page.focus('#tab-seed');
  await page.keyboard.press('Tab');
  check('tabs: Tab leaves the tab bar after one stop', await page.evaluate(() => !document.activeElement.matches('.tab')));
  await page.focus('#tab-seed');
  const act = () => page.evaluate(() => document.activeElement.id);
  await page.keyboard.press('ArrowRight');
  check('tabs: ArrowRight moves focus to the next tab', (await act()) === 'tab-analyze');
  check('tabs: arrow keys move focus without opening the step', (await st(page)).step === 'seed');
  await page.keyboard.press('End');
  check('tabs: End moves focus to the last tab', (await act()) === 'tab-export');
  await page.keyboard.press('ArrowRight');
  check('tabs: ArrowRight wraps from the last tab to the first', (await act()) === 'tab-seed');
  await page.keyboard.press('ArrowLeft');
  check('tabs: ArrowLeft wraps from the first tab to the last', (await act()) === 'tab-export');
  await page.keyboard.press('Home');
  check('tabs: Home moves focus to the first tab', (await act()) === 'tab-seed');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await page.waitForSelector('#panel-title');
  check('tabs: Space opens the focused tab', (await st(page)).step === 'support');
  const stops2 = await page.$$eval('.tab', (t) => t.filter((x) => x.tabIndex === 0).map((x) => x.id));
  check('tabs: the Tab stop follows the selected tab', stops2.join() === 'tab-support', stops2.join());
  await ctx.close();
}
{
  const { ctx, page } = await openApp(browser, site.url, { step: 'seed' });
  await page.focus('#tab-seed'); await page.keyboard.press('ArrowRight');
  check('tabs: arrow keys skip steps that are not open yet', await page.evaluate(() => document.activeElement.id) === 'tab-seed');
  await ctx.close();
}

// ---- persistence problems degrade, they do not break ------------------------------------------------------------------------------
// ---- D47: a brand with gray accents (Kwade's screenshot palette): flag, Treat as neutral, export summary, move back ---------
{
  const { ctx, page, errors } = await openApp(browser, site.url);
  await page.click('button:has-text("I have a palette")');
  await page.fill('#pal-primary', '#E64123');
  await page.fill('#pal-secondary-0', '#6CC0A6');
  for (const v of ['#E7D323', '#84BDC6']) { await page.click('button:has-text("Add a secondary color")'); const n = await page.$$eval('input[id^="pal-secondary-"]', (l) => l.length); await page.fill(`#pal-secondary-${n - 1}`, v); }
  await page.fill('#pal-tertiary-0', 'Fog #B8B8B8');
  await page.click('button:has-text("Add a tertiary color")'); await page.fill('#pal-tertiary-1', 'Charcoal #333333');
  await page.click('button:has-text("Use this palette")');
  await goto(page, 'support');
  let t = await panelText(page);
  check('D47: both grays are flagged as neutrals, the colorful accents are not', (await page.$$('.slot:has(h3:text-is("Tertiary 1")) button:has-text("Treat as neutral")')).length === 1 && (await page.$$('.slot:has(h3:text-is("Tertiary 2")) button:has-text("Treat as neutral")')).length === 1 && (await page.$$('.slot:has(h3:text-is("Secondary 1")) button:has-text("Treat as neutral")')).length === 0);
  check('D47: the flag explains why a gray collapses in the roles, with its tone', /This looks like a neutral\./.test(t) && /tone 75/.test(t) && /tone 21/.test(t));
  check('D47: every entered color is labelled existing', (await page.$$('.slot.filled .pill:text-is("Existing color")')).length === 5);
  await page.click('.slot:has(h3:text-is("Tertiary 2")) button:has-text("Treat as neutral")');
  await page.click('.slot:has(h3:text-is("Tertiary 1")) button:has-text("Treat as neutral")');
  let s = await st(page);
  check('D47: Treat as neutral moves each gray to Brand neutrals, names kept, tertiary emptied', s.supporting.tertiary.length === 0 && s.neutrals.map((x) => `${x.hex}:${x.name}`).join() === '#333333:Charcoal,#b8b8b8:Fog' && /Brand neutrals/.test(await panelText(page)));
  check('D47: the move is announced', /moved to Brand neutrals as Neutral 2/.test(await page.textContent('#live')));
  await goto(page, 'analyze');
  check('D47: Analyze lists the brand neutrals with the other colors', (await page.$$('#panel button[aria-label="Details for Neutral 1"]')).length === 1 && (await page.$$('#panel button[aria-label="Details for Neutral 2"]')).length === 1);
  await goto(page, 'palette');
  check('D47: neutrals get no role group of their own', !/Neutral 1/.test(await panelText(page)) && (await page.$$('[aria-label="tertiary2 tonal palette"]')).length === 0);
  await goto(page, 'export');
  t = await panelText(page);
  check('D48: with no proposals there is no palette review to save', (await page.$$('#exp-review')).length === 0);
  check('D47: the export summary lists the brand neutrals as swatches only', /Supporting colors: 3 kept, 2 brand neutrals\./.test(t) && /Swatch only, no roles/.test(t));
  await goto(page, 'support');
  // D49: Suggest a fix on Secondary 1 (grays now neutrals): a partial result with the pairs still close, then made the proposal
  check('D49: grays (now neutrals) have no fix button; existing accents do', (await page.$$('#fix-secondary')).length === 1);
  await page.click('#fix-secondary');
  await page.waitForSelector('#panel :text("Best found:"), #panel :text("Fix found:")', { timeout: 15000 });
  let ft = await panelText(page);
  check('D49: the result names the color, its distance and what is still close', /(Best|Fix) found: #[0-9A-F]{6}/.test(ft) && /ΔE00 \d+\.\d from the existing color/.test(ft) && (/Fix found/.test(ft) || /Still close: .*(protanopia|deuteranopia|tritanopia)/.test(ft)));
  check('D51: the fix result gives a Brettel second-opinion count', /Second opinion, Brettel et al\. \(1997\): \d+ pairs? under the line before, \d+ after\. The search itself uses Machado\./.test(await page.textContent('[data-fix-second]')));
  check('D49: focus returns to the button and the result is announced', (await page.evaluate(() => document.activeElement.id)) === 'fix-secondary' && /(Best found|Fix found)/.test(await page.textContent('#live')));
  check('D49: nothing changes until it is made the proposal', !(await st(page)).supporting.secondary[0].proposal);
  await page.click('.slot:has(h3:text-is("Secondary 1")) button:has-text("Make it the proposal")');
  let fs = await st(page);
  check('D49: Make it the proposal sets a proposal with origin fix, existing still in use', fs.supporting.secondary[0].proposal.origin === 'fix' && !fs.supporting.secondary[0].use && /Nearest fix for color-blind views/.test(await panelText(page)));
  await page.click('.slot:has(h3:text-is("Neutral 2")) button:has-text("Move back to Tertiary colors")');
  s = await st(page);
  check('D47: a neutral can be moved back to its tier as an existing color', s.neutrals.length === 1 && s.supporting.tertiary.length === 1 && s.supporting.tertiary[0].hex === '#b8b8b8' && s.supporting.tertiary[0].origin === 'manual');
  check('D47: no page errors in the neutral flow', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
// ---- D52: details kept by pe-update72 (apart from the project) are carried into the project once -------------------------------
{
  const legacy = { sha256: 'a'.repeat(64), name: 'Old press', fileName: 'old.icc', size: 1000, statedLimit: null, selected: true };
  const { ctx, page, errors } = await openApp(browser, site.url, { state: { ...PE.defaultState(), seed: { hex: '#336699', origin: 'manual', tier: null, rationale: '', locked: false } }, step: 'analyze', init: `try { localStorage.setItem('pe.client.v1', ${JSON.stringify(JSON.stringify(legacy))}); } catch (e) {}` });
  await page.waitForFunction(() => /Client profile not restored|Add client profile/.test(document.querySelector('#panel').textContent));
  await page.waitForTimeout(300);
  const t = await panelText(page);
  check('D52: pe-update72 details are read once: the old key is removed, and a profile this browser no longer has is set aside with a reason', !(await page.evaluate(() => localStorage.getItem('pe.client.v1'))) && /Client profile not restored\./.test(t) && /Old press/.test(t) && (await st(page)).client === null && errors.length === 0, errors.join(' | ') + t.slice(0, 200));
  await ctx.close();
}
// ---- D52: a client's own printer profile ----------------------------------------------------------------------------------
// The refusals run on made-up files. The rest needs GRACoL2013_CRPC6.icc in profiles/ (or PE_ICC_DIR); without it those checks are skipped.
{
  const { ctx, page, errors } = await openApp(browser, site.url);
  const lib = []; page.on('request', (r) => { if (/\/lib\/lcms\./.test(r.url())) lib.push(r.url()); });
  await page.fill('#seed-input', '#1F5FA8'); await page.click('button:has-text("Use this color")'); await page.waitForSelector('text=Your seed');
  await page.click('button:has-text("Continue to analysis")'); await page.waitForSelector('text=Analyze the seed');
  check('D52: Analyze offers Add client profile, and LittleCMS is not fetched until one is added', (await page.isVisible('#client-add')) && /Add it as the client's condition beside these six/.test(await panelText(page)) && lib.length === 0);
  const header = (cls, space) => { const b = Buffer.alloc(2048); b.writeUInt32BE(2048, 0); b[8] = 4; b.write(cls, 12, 'latin1'); b.write(space, 16, 'latin1'); b.write('Lab ', 20, 'latin1'); b.write('acsp', 36, 'latin1'); b.writeUInt32BE(1, 128); return b; };
  const refused = async (name, buffer) => { await page.setInputFiles('#client-file', { name, mimeType: 'application/octet-stream', buffer }); await page.waitForSelector('#client-block .notice.fail'); return page.textContent('#client-block'); };
  const jpg = Buffer.alloc(3000); jpg.set([0xff, 0xd8, 0xff, 0xe0]);
  let t = await refused('photo.jpg', jpg);
  check('D52: a JPEG is refused with a plain reason, before the library is fetched', /Profile not added\./.test(t) && /not an ICC color profile/.test(t) && lib.length === 0 && /Profile not added/.test(await page.textContent('#live')));
  t = await refused('sRGB.icc', header('mntr', 'RGB '));
  check('D52: a monitor profile is refused as a display profile', /display \(monitor\) profile/.test(t) && lib.length === 0);
  t = await refused('desk.icc', header('prtr', 'RGB '));
  check('D52: an RGB printer profile is refused, asking for a CMYK press profile', /RGB printer profile/.test(t));
  check('D52: a refused file adds no condition and leaves the project profile alone', (await page.$$('[aria-label="Client printer"]')).length === 0 && (await st(page)).profile === 'gracol2013_crpc6');
  const icc = path.join(process.env.PE_ICC_DIR || fileURLToPath(new URL('../profiles/', import.meta.url)), 'GRACoL2013_CRPC6.icc');
  if (!fs.existsSync(icc)) console.log(`SKIP  D52 checks with a real profile: ${icc} not found`);
  else {
    await page.setInputFiles('#client-file', icc);
    await page.waitForSelector('[aria-label="Client printer"] button[aria-pressed="true"]', { timeout: 30000 });
    t = await panelText(page);
    check('D52: the profile is added as a Client printer group with one button, pressed; nothing else is pressed', (await page.$$eval('#panel [aria-label="Print condition"] button[aria-pressed="true"]', (b) => b.map((x) => x.closest('[role="group"]').getAttribute('aria-label')).join())) === 'Client printer');
    check('D52: the card names the client\'s condition by the profile\'s own name and says it is not a reference', /Client's condition\. GRACoL2013_CRPC6\.icc \(3,381 KB, ICC version 4\.2\)\./.test(t) && /not a reference one/.test(t) && /Profile ID, the fingerprint inside the file, matches its contents/.test(t));
    check('D52: it says when the file is the one a built-in table comes from', /same file the GRACoL 2013 coated table is computed from/.test(t));
    check('D52: the ink limit is the estimate, shown as about 320%', /Total ink \d+% of about 320%, estimated from the profile/.test(t) && /Within the estimate/.test(t) && /Estimated from the profile: about 320%/.test(t));
    const row = await page.$$eval('#panel tbody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim()).join('|')).filter((x) => /\(client\)/.test(x)));
    const grac = await page.$$eval('#panel tbody tr', (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim()).join('|')).filter((x) => /^GRACoL 2013 coated\|/.test(x)));
    check('D52: the table gains a client row; #1F5FA8 is 90/61/0/0 there and in the GRACoL row', row.length === 1 && /^GRACoL2013_CRPC6\.icc \(client\)\|Client's printer\|90\|61\|0\|0\|\d+ \/ about 320%/.test(row[0]) && /\|90\|61\|0\|0\|/.test(grac[0]), [row, grac]);
    check('D52: the library was fetched once each (lcms.js, lcms.wasm)', lib.length === 2 && lib.some((u) => u.endsWith('lcms.js')) && lib.some((u) => u.endsWith('lcms.wasm')), lib.join());
    await page.waitForTimeout(500); // the browser save is debounced by 400 ms
    { const cs = (await st(page)).client; check('D52 (pe-update73): the project names the profile, without its bytes, and keeps its own built-in choice', (await st(page)).profile === 'gracol2013_crpc6' && cs && cs.name === 'GRACoL2013_CRPC6.icc' && cs.size === 3462308 && /^[0-9a-f]{64}$/.test(cs.sha256) && cs.selected === true && !('data' in cs) && (await page.evaluate(() => localStorage.getItem('pe.state.v1').length)) < 200000); }
    await page.fill('#client-limit', '300'); await page.press('#client-limit', 'Enter'); await page.waitForTimeout(150);
    t = await panelText(page);
    check('D52: a stated limit replaces the estimate', /of a 300% limit, as the printer states/.test(t) && /\d+ \/ 300%/.test(t) && /Ink limit set to 300%/.test(await page.textContent('#live')));
    await page.fill('#client-limit', 'about 300'); await page.press('#client-limit', 'Enter'); await page.waitForTimeout(150);
    check('D52: a limit that is not a whole percent shows an error under the field and changes nothing', /Enter the limit as a whole percent/.test(await panelText(page)) && /of a 300% limit/.test(await panelText(page)));
    await page.fill('#client-limit', ''); await page.press('#client-limit', 'Enter'); await page.waitForTimeout(150);
    check('D52: clearing the field returns to the estimate', /of about 320%, estimated from the profile/.test(await panelText(page)));
    await goto(page, 'checks');
    check('D52: Checks reads print legibility under the client\'s condition while it is selected', /onSurface on surface under GRACoL2013_CRPC6\.icc \(client\): ΔL\*/.test(await panelText(page)));
    await page.reload(); await page.waitForFunction(() => document.querySelector('#panel-title')); await goto(page, 'analyze');
    await page.waitForSelector('[aria-label="Client printer"] button[aria-pressed="true"]', { timeout: 30000 });
    check('D52: after a reload the profile is restored from this browser and still selected', /Client's condition\. GRACoL2013_CRPC6\.icc/.test(await panelText(page)));
    await page.click('#panel button[aria-pressed]:has-text("SWOP 2013")'); await page.waitForTimeout(150);
    check('D52: choosing a built-in condition deselects the client\'s, and the client row stays in the table', (await st(page)).profile === 'swop2013c3_crpc5' && /of a 300% limit/.test(await panelText(page)) && !/Client's condition\./.test(await panelText(page)) && /\(client\)/.test(await panelText(page)) && (await page.$$eval('#panel [aria-label="Print condition"] button[aria-pressed="true"]', (b) => b.length)) === 1);
    await page.click('#client-remove'); await page.waitForTimeout(200);
    check('D52: Remove takes the profile away, announces it and puts focus on Add', (await page.$$('[aria-label="Client printer"]')).length === 0 && !/\(client\)/.test(await panelText(page)) && /removed/.test(await page.textContent('#live')) && (await page.evaluate(() => document.activeElement.id)) === 'client-add');
    await page.reload(); await page.waitForFunction(() => document.querySelector('#panel-title')); await goto(page, 'analyze'); await page.waitForTimeout(300);
    check('D52: after Remove and a reload nothing is restored', (await page.$$('[aria-label="Client printer"]')).length === 0 && (await st(page)).client === null);
    await page.setInputFiles('#client-file', icc); await page.waitForSelector('[aria-label="Client printer"] button[aria-pressed="true"]', { timeout: 30000 });
    const audit = await contrastAudit(page);
    await page.waitForTimeout(500); // let the debounced save land first, or the page would write over the tampered copy as it unloads
    await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('pe.state.v1')); o.client = { ...o.client, statedLimit: '<b>9999</b>', name: '<img src=x onerror=alert(1)>' }; localStorage.setItem('pe.state.v1', JSON.stringify(o)); });
    await page.reload(); await page.waitForFunction(() => document.querySelector('#panel-title')); await goto(page, 'analyze'); await page.waitForTimeout(300);
    check('D52: tampered client details in browser storage are refused: the work stays, the profile is set aside, nothing is rendered as markup', (await st(page)).seed?.hex === '#1f5fa8' && (await st(page)).client === null && (await page.$$('[aria-label="Client printer"]')).length === 0 && (await page.$$('#panel img')).length === 0 && /Restored/.test(await page.textContent('#savestate')), JSON.stringify([(await st(page)).seed?.hex, (await st(page)).client, await page.textContent('#savestate')]));
    check('D52: the client controls pass the contrast audit', audit.count > 0 && audit.fail.length === 0, JSON.stringify(audit.fail.slice(0, 3)));
    // pe-update73: the profile travels in the project file and reaches every export.
    await page.setInputFiles('#client-file', icc); await page.waitForSelector('[aria-label="Client printer"] button[aria-pressed="true"]', { timeout: 30000 });
    await page.fill('#client-limit', '300'); await page.press('#client-limit', 'Enter'); await page.waitForTimeout(150);
    await goto(page, 'export');
    check('D52: the ASE note says the client\'s condition has its own group', /the client's condition \(GRACoL2013_CRPC6\.icc\) has its own group/.test(await panelText(page)));
    const proj = await download(page, '#exp-project');
    const pj = JSON.parse(proj.bytes.toString('utf8'));
    check('D52: the saved project file is version 4 and embeds the profile, byte for byte', pj.version === 4 && pj.state.client.statedLimit === 300 && pj.clientProfile.size === 3462308 && Buffer.compare(Buffer.from(pj.clientProfile.data, 'base64'), fs.readFileSync(icc)) === 0);
    const all = await download(page, '#exp-all'); const z = readZip(all.bytes); const zn = Object.keys(z);
    const md = z[zn.find((n) => n.endsWith('.md'))].toString('utf8');
    const css = z[zn.find((n) => n.endsWith('.css'))].toString('utf8');
    const tok = z[zn.find((n) => n.endsWith('design-tokens.json'))].toString('utf8');
    check('D52: every export in Download all names the client\'s condition, with the printer\'s 300%', /GRACoL2013\\?_CRPC6\.icc \(client's condition\)/.test(md) && /of 300%/.test(md) && /client's condition/.test(css) && /"condition": "client"/.test(tok) && PE.parseProject(z[zn.find((n) => n.endsWith('.palette-project.json'))].toString('utf8')).clientBytes?.length === 3462308, JSON.stringify([/GRACoL2013_CRPC6\.icc \(client's condition\)/.test(md), /of 300%/.test(md), /client's condition/.test(css), /"condition": "client"/.test(tok), zn]));
    // A fresh browser (no IndexedDB, no storage): opening the project file brings the profile back from the file.
    const fresh = await openApp(browser, site.url);
    const pf = `${fileURLToPath(new URL('../tmp/', import.meta.url))}d52-project.palette-project.json`; fs.mkdirSync(path.dirname(pf), { recursive: true }); fs.writeFileSync(pf, proj.bytes);
    await fresh.page.setInputFiles('#project-file', pf); await fresh.page.waitForSelector('text=Opened.');
    await goto(fresh.page, 'analyze'); await fresh.page.waitForSelector('[aria-label="Client printer"] button[aria-pressed="true"]', { timeout: 30000 });
    const ft = await panelText(fresh.page);
    check('D52: in a fresh browser, opening the project file restores the client\'s condition, selected, with its stated limit', /Client's condition\. GRACoL2013_CRPC6\.icc/.test(ft) && /of a 300% limit, as the printer states/.test(ft));
    await fresh.page.reload(); await fresh.page.waitForFunction(() => document.querySelector('#panel-title')); await fresh.page.waitForSelector('[aria-label="Client printer"] button[aria-pressed="true"]', { timeout: 30000 });
    check('D52: the opened profile is kept in that browser too, so a reload keeps it', (await st(fresh.page)).client?.name === 'GRACoL2013_CRPC6.icc');
    // A file whose embedded profile was changed opens without it, and says why.
    const bad = JSON.parse(proj.bytes.toString('utf8')); const raw = Buffer.from(bad.clientProfile.data, 'base64'); raw[raw.length - 5000] ^= 0x55; bad.clientProfile.data = raw.toString('base64');
    const bf = pf.replace('d52-project', 'd52-bent'); fs.writeFileSync(bf, JSON.stringify(bad));
    await goto(fresh.page, 'seed'); await fresh.page.click('#open-project'); await fresh.page.click('#open-confirm').catch(() => {});
    await fresh.page.setInputFiles('#project-file', bf); await fresh.page.waitForSelector('text=Opened.');
    const bt = await panelText(fresh.page);
    check('D52: a project file with a changed profile opens without it and says why', (await st(fresh.page)).client === null && /could not be opened, so the project opened without it/.test(bt) && /(Profile ID|SHA-256)/.test(bt), bt.slice(0, 400));
    // A project without a client drops the one that was loaded; New project does too.
    await page.click('#reset'); await page.click('#reset'); await page.waitForTimeout(200);
    check('D52: New project clears the client profile', (await st(page)).client === null && (await page.evaluate(async () => new Promise((res) => { const r = indexedDB.open('pe-client', 1); r.onsuccess = () => { const q = r.result.transaction('profiles').objectStore('profiles').count(); q.onsuccess = () => res(q.result); }; }))) === 0);
    check('D52: the fresh browser had no page errors', fresh.errors.length === 0, fresh.errors.join(' | '));
    await fresh.ctx.close();
  }
  check('D52: no page errors, console errors or failed requests', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{
  const { ctx, page, errors } = await openApp(browser, site.url, { init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); } });
  check('with browser storage blocked the page says work is not saved', /not saved|unavailable/i.test(await page.textContent('#savestate')), await page.textContent('#savestate'));
  await page.fill('#seed-input', '#336699'); await page.click('button:has-text("Use this color")'); await page.waitForSelector('text=Your seed');
  check('with storage blocked a seed can still be chosen, with no page error', (await st(page)).seed?.hex === '#336699' && errors.filter((e) => !/blocked/.test(e)).length === 0, errors.join(' | '));
  await ctx.close();
}
{
  const { ctx, page, errors } = await openApp(browser, site.url, { init: () => { try { localStorage.setItem('pe.state.v1', '{"v":1,"seed":{"hex":"javascript:alert(1)","origin":"manual"}}'); } catch (e) {} } });
  check('hostile saved data in browser storage is rejected, not rendered', (await st(page)).seed === null && errors.length === 0, errors.join(' | '));
  await ctx.close();
}

await browser.close(); site.close();
process.exit(done());
