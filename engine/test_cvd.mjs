// D51: the Brettel (1997) simulation in engine/brettel.js against DaltonLens-Python (engine/brettel_vectors.json).
import fs from 'node:fs';
import * as PE from '../dist/engine.mjs';
const { BRETTEL, brettelRgb, brettelHex } = PE;
let fails = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  ' + String(detail).slice(0, 300) : ''}`); if (!ok) fails++; };
const ref = JSON.parse(fs.readFileSync(new URL('./brettel_vectors.json', import.meta.url), 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
check('the matrices in brettel.js are the ones make_brettel.py wrote', same(BRETTEL.LMS_from_linearRGB, ref.LMS_from_linearRGB) && same(BRETTEL.linearRGB_from_LMS, ref.linearRGB_from_LMS) && same(BRETTEL.types, ref.types));
for (const type of ['protan', 'deutan', 'tritan']) {
  let worst = 0, at = null;
  for (const v of ref.vectors) {
    const out = brettelRgb(v.rgb.map((u) => u / 255), type);
    const d = Math.max(...out.map((u, i) => Math.abs(u - v[type][i])));
    if (d > worst) { worst = d; at = v.rgb; }
  }
  check(`${type}: 2,000 colors match DaltonLens within 1e-4 (worst ${worst.toExponential(2)})`, worst < 1e-4, JSON.stringify(at));
}
check('white, black and mid gray are unchanged under all three types', ['protan', 'deutan', 'tritan'].every((t) => ['#ffffff', '#000000', '#808080'].every((h) => brettelHex(h, t) === h)));
check('red and green collapse toward the same hue for a deutan (both yellowish, blue channel low)', (() => { const r = brettelRgb([1, 0, 0], 'deutan'), g = brettelRgb([0, 0.6, 0], 'deutan'); return r[2] < 0.05 && g[2] < 0.2 && r[0] > r[2] && g[0] > g[2]; })());
check('an unknown type is refused', (() => { try { brettelHex('#123456', 'achromat'); return false; } catch { return true; } })());
// Second opinion (D51): Machado stays the line, Brettel only notes disagreements.
const ex = PE.parseProject(fs.readFileSync(new URL('../examples/fernhill-bakery/fernhill-bakery.palette-project.json', import.meta.url), 'utf8')).state;
const pal = PE.buildPalette(ex.seed.hex, PE.supportingForPalette(ex));
const fk = pal.brandCvdSecond.find((d) => d.type === 'protan');
check('Fernhill: one brand pair under protanopia is under the line for Brettel only (Machado 10.3, Brettel 9.6)', !!fk && fk.flaggedBy === 'brettel' && fk.machado === 10.3 && fk.brettel === 9.6, JSON.stringify(pal.brandCvdSecond));
check('the second opinion adds no failure: brandCvd and role flags are Machado alone, as before', !pal.brandCvd.some((f) => f.type === 'protan' && f.dE00 >= 10) && JSON.stringify(pal.checks.light.cvd) === JSON.stringify(PE.cvdDistinctPairs(Object.fromEntries(['primary', 'secondary', 'tertiary', ...pal.extended.map((e) => e.id), 'error'].map((r) => [r, pal.schemes.light[r]])))));
check('every disagreement has the two distances on opposite sides of 10, and names the model that flags it', [...pal.brandCvdSecond, ...pal.checks.light.cvdSecond, ...pal.checks.dark.cvdSecond].every((d) => (d.machado < 10) !== (d.brettel < 10) && d.flaggedBy === (d.machado < 10 ? 'machado' : 'brettel')));
check('cvdModelCompare is empty for black and white', PE.cvdModelCompare({ a: '#000000', b: '#ffffff' }).length === 0);
check('preview severity: full equals the default, mild moves less than full', (() => { const c = '#cc3333'; const d = (x) => PE.de00(PE.labD50(c), PE.labD50(x)); return PE.simulateCvd(c, 'deutan', 1) === PE.simulateCvd(c, 'deutan') && d(PE.simulateCvd(c, 'deutan', 0.4)) < d(PE.simulateCvd(c, 'deutan')); })());
check('three preview severities, full first', PE.CVD_SEVERITIES.map((x) => x.id).join() === 'full,strong,mild' && PE.CVD_SEVERITIES[0].value === 1);
{
  const slot = PE.supportSlots(ex).find((x) => x.stored.origin === 'manual' && !PE.nearNeutral(x.stored.hex).near);
  const r = slot ? PE.nearestFix(ex, slot.tier, slot.index) : null;
  check('the fix reports a Brettel count beside its own result, before (and after when it moves a color)', !!r && r.second && Number.isInteger(r.second.before) && (!('hex' in r) || Number.isInteger(r.second.after)), JSON.stringify(r && r.second));
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS'); process.exit(fails ? 1 : 0);
