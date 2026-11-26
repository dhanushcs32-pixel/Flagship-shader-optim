import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request

SHADERS_DIR = os.path.join("shader-opt", "shaders")
OUT_DIR = os.path.join("shader-opt", "gate", "out")

PROMPT_TMPL = """Optimize this WebGL2 GLSL ES 3.00 fragment shader for lower GPU frame time.
Rules:
- Keep #version 300 es, precision, all uniform declarations, and out vec4 fragColor unchanged.
- Output must remain visually identical (SSIM >= 0.98) at all uTime values.
- Focus on: {strategy}
- Return ONLY raw GLSL code with no prose.

{source}"""

STRATEGIES = [
    "hoisting loop-invariant math, precomputing matrices/constants, and skipping zero-density shadow work",
    "reducing ALU pressure with cheaper noise/interpolation and early raymarch termination",
]

def draft_with_gemini(source, strategy, model):
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("Set GEMINI_API_KEY or pass --skip-draft")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {"contents": [{"parts": [{"text": PROMPT_TMPL.format(strategy=strategy, source=source)}]}]}
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    m = re.search(r"```(?:glsl)?\s*(.*?)```", text, re.S)
    return (m.group(1) if m else text).strip() + "\n"

def run(cmd):
    print(f"\n$ {' '.join(cmd)}")
    subprocess.run(cmd, check=True)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-draft", action="store_true", help="Benchmark existing shaders without calling LLM")
    ap.add_argument("--model", default="gemini-2.5-flash")
    ap.add_argument("--target", default=os.path.join(SHADERS_DIR, "control.glsl"), help="Live Roamer shader path to update")
    args = ap.parse_args()

    with open(os.path.join(SHADERS_DIR, "control.glsl"), "r", encoding="utf-8") as f:
        ctrl_src = f.read()

    if not args.skip_draft:
        for idx, strat in enumerate(STRATEGIES, 1):
            out_path = os.path.join(SHADERS_DIR, f"llm_{idx}.glsl")
            print(f"[LLM] Drafting {out_path}...")
            code = draft_with_gemini(ctrl_src, strat, args.model)
            with open(out_path, "w", encoding="utf-8") as f:
                f.write(code)

    node_bin = shutil.which("node") or "node"
    run([node_bin, "shader-opt/gate/render.mjs"])
    run([sys.executable, "shader-opt/gate/ssim_check.py"])
    run([node_bin, "shader-opt/gate/run_bench.mjs"])

    with open(os.path.join(OUT_DIR, "bench.json"), "r", encoding="utf-8") as f:
        bench = json.load(f)

    candidates = [r for r in bench if r.get("variant") != "control" and isinstance(r.get("medianMs"), (int, float))]
    ctrl = next((r for r in bench if r.get("variant") == "control"), None)
    if not ctrl or not candidates:
        print("No passing benchmark candidates found.")
        return

    best = min(candidates, key=lambda r: r["medianMs"])
    if best["medianMs"] >= ctrl["medianMs"]:
        print(f"Control ({ctrl['medianMs']} ms) remains fastest; nothing to promote.")
        return

    mult = best.get("speedup") or round(ctrl["medianMs"] / max(best["medianMs"], 1e-6), 2)
    pct = ((ctrl["medianMs"] - best["medianMs"]) / ctrl["medianMs"]) * 100.0
    print(f"\nWinner: {best['variant']} ({best['medianMs']} ms vs control {ctrl['medianMs']} ms, {mult}x / -{pct:.1f}%)")
    ans = input(f"Promote {best['variant']}.glsl -> {args.target} and run npm run build? [y/N]: ").strip().lower()
    if ans != "y":
        print("Promotion cancelled.")
        return

    with open(os.path.join(SHADERS_DIR, f"{best['variant']}.glsl"), "r", encoding="utf-8") as f:
        winner_code = f.read()
    if args.target.endswith(".frag.glsl"):
        winner_code = re.sub(r"^\s*#version\s+300\s+es\s*\r?\n", "", winner_code)
    with open(args.target, "w", encoding="utf-8") as f:
        f.write(winner_code)
    run([shutil.which("npm") or "npm", "run", "build"])
    print(f"Promoted {best['variant']} -> {args.target} and verified build.")

if __name__ == "__main__":
    main()
