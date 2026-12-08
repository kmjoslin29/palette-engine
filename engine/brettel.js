// Palette Engine — Brettel, Viénot & Mollon (1997) dichromacy simulation (D51).
// A second color-blindness model beside Machado et al. (2009), for full protanopia, deuteranopia and tritanopia.
// Numbers are DaltonLens-Python 0.1.5's (MIT): sRGB with the Smith & Pokorny (1975) cone model, anchors at 475/575 nm
// (protan, deutan) and 485/660 nm (tritan) from the CIE 1931 2° observer, sRGB white as the neutral axis.
// build/make_brettel.py writes them with 2,000 reference results to engine/brettel_vectors.json; test_cvd checks this file against it.

export const BRETTEL = {
  LMS_from_linearRGB: [[0.1788595581, 0.43997116989800006, 0.03596576702400001], [0.03380393502, 0.27515242401400003, 0.036206345976000004], [0.00031087464, 0.0019166073600000002, 0.015280889928]],
  linearRGB_from_LMS: [[8.005328596048955, -12.88195449917583, 11.680649428743665], [-0.9782114906043382, 5.269449034168102, -10.183004327358567], [-0.040168230105817854, -0.3988505815643625, 66.48078797381677]],
  types: {"protan": {"H1": [[0.0, 2.1839432772492007, -5.655538650248988], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], "H2": [[0.0, 2.1661393080962634, -5.30454849662342], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], "sep": [0.0, 0.017508371928, -0.34516270501]}, "deutan": {"H1": [[1.0, 0.0, 0.0], [0.4616508256243508, 0.0, 2.4488491930306107], [0.0, 0.0, 1.0]], "H2": [[1.0, 0.0, 0.0], [0.4578873501053362, 0.0, 2.5895996059808186], [0.0, 0.0, 1.0]], "sep": [-0.017508371928, 0.0, 0.6547964950220001]}, "tritan": {"H1": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [-0.0021311449439688967, 0.0547679047976722, 0.0]], "H2": [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [-0.061954832542766014, 0.16825739943426266, 0.0]], "sep": [0.34516270501, -0.6547964950220001, 0.0]}},
};

const toLin = (u) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
const toGam = (u) => (u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055);
const mul = (M, v) => M.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const clamp01 = (u) => Math.min(1, Math.max(0, u));

/** sRGB [0-1] in, sRGB [0-1] out, as seen with full dichromacy of the given type (Brettel 1997). */
export function brettelRgb(rgb, type) {
  const t = BRETTEL.types[type];
  if (!t) throw new Error(`Unknown CVD type: ${type} (expected protan, deutan, or tritan)`);
  const lms = mul(BRETTEL.LMS_from_linearRGB, rgb.map(toLin));
  const side = lms[0] * t.sep[0] + lms[1] * t.sep[1] + lms[2] * t.sep[2];
  const out = mul(BRETTEL.linearRGB_from_LMS, mul(side >= 0 ? t.H1 : t.H2, lms));
  return out.map((u) => toGam(clamp01(u)));
}

/** Hex in, hex out. */
export function brettelHex(hex, type) {
  const n = parseInt(hex.replace('#', ''), 16);
  const out = brettelRgb([(n >> 16) & 255, (n >> 8) & 255, n & 255].map((u) => u / 255), type);
  return '#' + out.map((u) => Math.round(u * 255).toString(16).padStart(2, '0')).join('');
}
