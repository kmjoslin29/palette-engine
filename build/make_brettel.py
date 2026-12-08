"""Build step for D51: Brettel, Viénot & Mollon (1997) dichromacy simulation.

Writes engine/brettel_vectors.json: the projection data DaltonLens uses (MIT license,
https://github.com/DaltonLens/DaltonLens-Python, version pinned below) and 2,000 reference
results, so engine/cvd.js can be checked against an independent implementation.

DaltonLens settings: LMSModel_sRGB_SmithPokorny75, anchors from the CIE 1931 2° observer
(475/575 nm for protan and deutan, 485/660 nm for tritan), sRGB white as the neutral axis.

Run:  pip install daltonlens==0.1.5 numpy
      python build/make_brettel.py
"""
import json
import pathlib
import random

import numpy as np
from daltonlens import convert, simulate

OUT = pathlib.Path(__file__).resolve().parent.parent / "engine" / "brettel_vectors.json"
DEFS = {"protan": simulate.Deficiency.PROTAN, "deutan": simulate.Deficiency.DEUTAN, "tritan": simulate.Deficiency.TRITAN}


def params(sim, deficiency):
    """Capture H1, H2 and the separation normal by running the simulator's own code path."""
    cap = {}
    sim.dumpPrecomputedValues = True
    sim._dump_brettel_data = lambda d, H1, H2, n: cap.update(H1=H1, H2=H2, n=n)
    sim._simulate_dichromacy_linear_rgb(np.zeros((1, 1, 3), dtype=np.float32), deficiency)
    sim.dumpPrecomputedValues = False
    return {"H1": cap["H1"].tolist(), "H2": cap["H2"].tolist(), "sep": cap["n"].tolist()}


def main():
    sim = simulate.Simulator_Brettel1997(convert.LMSModel_sRGB_SmithPokorny75())
    model = sim.color_model
    out = {
        "source": "DaltonLens-Python 0.1.5 (MIT), Simulator_Brettel1997, LMSModel_sRGB_SmithPokorny75, CIE 1931 anchors, white as neutral",
        "LMS_from_linearRGB": model.LMS_from_linearRGB.tolist(),
        "linearRGB_from_LMS": model.linearRGB_from_LMS.tolist(),
        "types": {k: params(sim, d) for k, d in DEFS.items()},
        "vectors": [],
    }
    rng = random.Random(51)
    colors = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 128, 128]]
    colors += [[rng.randrange(256) for _ in range(3)] for _ in range(2000 - len(colors))]
    img = np.array(colors, dtype=np.uint8).reshape(-1, 1, 3)
    lin = convert.linearRGB_from_sRGB(convert.as_float32(img))
    sims = {}
    for k, d in DEFS.items():
        s = sim._simulate_dichromacy_linear_rgb(lin.copy(), d)
        sims[k] = convert.sRGB_from_linearRGB(s).reshape(-1, 3)
    for i, c in enumerate(colors):
        out["vectors"].append({"rgb": c, **{k: [round(float(v), 6) for v in sims[k][i]] for k in DEFS}})
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"wrote {OUT} ({len(out['vectors'])} vectors)")


if __name__ == "__main__":
    main()
