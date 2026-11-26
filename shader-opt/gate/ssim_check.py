import glob
import json
import os
import sys
from skimage.io import imread
from skimage.metrics import structural_similarity as ssim

OUT_DIR = os.path.join("shader-opt", "gate", "out")
THRESH = float(os.environ.get("SSIM_THRESH", "0.98"))

ctrl_path = os.path.join(OUT_DIR, "control.png")
if not os.path.exists(ctrl_path):
    print("Missing control.png — run render.mjs first", file=sys.stderr)
    sys.exit(1)

ctrl = imread(ctrl_path)[..., :3]
compile_errors = {}
err_path = os.path.join(OUT_DIR, "compile_errors.json")
if os.path.exists(err_path):
    with open(err_path, "r", encoding="utf-8") as f:
        compile_errors = json.load(f)

report = {"threshold": THRESH, "variants": {}}
for name, msg in compile_errors.items():
    report["variants"][name] = {"ssim": 0.0, "pass": False, "error": msg}

for png_path in sorted(glob.glob(os.path.join(OUT_DIR, "*.png"))):
    name = os.path.splitext(os.path.basename(png_path))[0]
    if name == "control" or name in compile_errors:
        continue
    img = imread(png_path)[..., :3]
    if img.shape != ctrl.shape:
        report["variants"][name] = {"ssim": 0.0, "pass": False, "error": f"shape mismatch {img.shape}"}
        continue
    score = float(ssim(ctrl, img, channel_axis=-1, data_range=255))
    report["variants"][name] = {"ssim": round(score, 4), "pass": bool(score >= THRESH)}

report_path = os.path.join(OUT_DIR, "report.json")
with open(report_path, "w", encoding="utf-8") as f:
    json.dump(report, f, indent=2)
print(json.dumps(report, indent=2))
