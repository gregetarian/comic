"""Build the tutorial figure: eight Comicbrain calls, each printed above the image it produced.

Every panel pairs a snippet with its output. The snippets are not transcribed by hand: this
script RUNS the exact text shown in the figure (shell commands through bash, Python through the
interpreter) in a scratch directory holding the tutorial inputs, then lays the code, the rendered
brain and its colour bar out on one page with headless Chromium, the browser Comicbrain already uses.
A snippet that stops working therefore breaks the figure build instead of going stale in print.

    python examples/tutorial/make_inputs.py       # once: derive the surface and parcel inputs
    python examples/tutorial/tutorial_figure.py   # writes figures/tutorial.{png,pdf,md}

Outputs: tutorial.png (raster, 180 mm wide at ~560 dpi), tutorial.pdf (text stays vector) and
tutorial.md (the same snippets as plain text, for pasting into a manuscript).
"""
import argparse
import base64
import html
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
INPUTS = HERE / "inputs"

# (letter, title, language, snippet, output stems). The snippet is executed exactly as written.
PANELS = [
    ("a", "A volume in MNI152 space", "bash", """\
comicbrain render language.nii.gz \\
  --threshold 4 --positive-only \\
  --grid 1x3 --views left_lateral,anterior,dorsal \\
  --crop content -o volume.png""", ["volume"]),

    ("b", "Three maps, each with its own colour scale", "bash", """\
comicbrain render faces.nii.gz language.nii.gz \\
  default_network.nii.gz \\
  --cmap Purples,YlGnBu,Reds --threshold 4 -k 100 \\
  --voxels smooth \\
  --grid 1x3 --views left_lateral,dorsal,right_medial \\
  --crop content -o overlays.png""", ["overlays"]),

    ("c", "A volume projected onto the cortical surface", "bash", """\
comicbrain render faces.nii.gz \\
  --voxels surface --threshold 4 --positive-only \\
  --cmap Purples --grid 1x3 \\
  --views cortex_subcort_l,cortex_subcort_rm,ventral \\
  --crop content -o projected.png""", ["projected"]),

    ("d", "A native fsaverage surface map (GIFTI)", "bash", """\
comicbrain render --surface-map \\
  lh=lh.default_network.func.gii,rh=rh.default_network.func.gii \\
  --threshold 3 --cmap YlOrRd --no-edges \\
  --surface-base '#eeeeee' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o fsaverage.png""", ["fsaverage"]),

    ("e", "One value per atlas region (Desikan\u2013Killiany table)", "bash", """\
comicbrain render \\
  --parcel-values default_network_dk68.csv \\
  --parcel-atlas dk68 --cmap viridis --no-edges \\
  --border-color '#ffffff' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o parcels.png""", ["parcels"]),

    ("f", "An HCP fs_LR 32k map (CIFTI) on its native mesh", "bash", """\
comicbrain render language.dscalar.nii \\
  --surface veryinflated \\
  --threshold 3 --positive-only --cmap YlGnBu \\
  --no-edges --surface-base '#eeeeee' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o fslr.png""", ["fslr"]),

    ("g", "The same renderer from Python", "python", """\
import comicbrain as gb

fig = gb.render(
    "language.nii.gz",
    grid="2x2",
    views=["left_lateral", "right_lateral",
           "left_medial", "right_medial"],
    threshold=4, positiveOnly=True, clusterMin=100,
    cmap="YlGnBu", voxels="smooth", crop="content")
fig.save("python.png")""", ["python"]),

    ("h", "A batch of figures from one browser session", "python", """\
import comicbrain as gb

look = dict(
    grid="1x3", threshold=4, positiveOnly=True,
    views=["left_lateral", "dorsal", "right_medial"],
    clusterMin=100, voxels="smooth", crop="content")
cmaps = {"faces": "Purples", "default_network": "Reds"}

with gb.RenderSession() as session:
    for name, cmap in cmaps.items():
        fig = gb.render(f"{name}.nii.gz", cmap=cmap,
                        session=session, **look)
        fig.save(f"batch_{name}.png")""", ["batch_faces", "batch_default_network"]),
]

CSS = """
@page { margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; background: #fff; }
body { width: 180mm; padding: 2mm; color: #111;
       font-family: Inter, "Helvetica Neue", Helvetica, Arial, "DejaVu Sans", sans-serif; }
.grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 5mm; row-gap: 4.5mm; }
.panel { display: flex; flex-direction: column; min-width: 0; break-inside: avoid; }
.head { display: flex; align-items: baseline; gap: 1.6mm; margin-bottom: 1mm; }
.letter { font-weight: 700; font-size: 9pt; }
.title { font-size: 7.2pt; font-weight: 600; }
.lang { margin-left: auto; font-size: 5.6pt; letter-spacing: .04em; text-transform: uppercase; color: #666; }
pre { margin: 0; padding: 1.5mm 1.8mm; background: #f4f4f1; border-left: .5mm solid #8a8a84;
      font: 5.7pt/1.38 "DejaVu Sans Mono", Menlo, Consolas, "Liberation Mono", monospace;
      white-space: pre; overflow: hidden; }
.k { color: #8a3b00; }            /* flags and keywords */
.s { color: #0b5d2a; }            /* strings */
.c { color: #1d4f91; font-weight: 600; }   /* the command / the comicbrain calls */
.out { margin-top: auto; padding-top: 1.2mm; display: flex; flex-direction: column; align-items: center; }
.out img.brain { width: 100%; height: auto; display: block; }
.out img.bar { width: 32mm; height: auto; margin-top: .4mm; }
.shot + .shot { margin-top: 1.5mm; }
.shot { width: 100%; display: flex; flex-direction: column; align-items: center; }
"""


def highlight(code, language):
    """Minimal, dependency-free highlighting; the text itself is never altered."""
    text = html.escape(code, quote=False)
    if language == "bash":
        text = re.sub(r"('[^']*')", r'<span class="s">\1</span>', text)
        text = re.sub(r"(?<![\w-])(--?[a-zA-Z][\w-]*)", r'<span class="k">\1</span>', text)
        return re.sub(r"^(comicbrain render)", r'<span class="c">\1</span>', text, flags=re.M)
    text = re.sub(r'("[^"\n]*")', r'<span class="s">\1</span>', text)
    text = re.sub(r"\b(import|as|with|for|in|True|False|None)\b", r'<span class="k">\1</span>', text)
    return re.sub(r"\b(gb\.\w+|fig\.\w+)", r'<span class="c">\1</span>', text)


def run_panels(work):
    """Execute every snippet verbatim inside `work` (which holds the inputs)."""
    for letter, title, language, code, stems in PANELS:
        print(f"[{letter}] {title}", flush=True)
        argv = ["bash", "-euo", "pipefail", "-c", code] if language == "bash" else [sys.executable, "-c", code]
        done = subprocess.run(argv, cwd=work, capture_output=True, text=True)
        if done.returncode or not all((work / f"{stem}.png").exists() for stem in stems):
            raise RuntimeError(f"panel {letter} failed:\n{done.stdout}\n{done.stderr}")


def data_uri(raw):
    return "data:image/png;base64," + base64.b64encode(raw).decode()


def build_html(work, panels):
    """Lay out `panels`, lettered A, B, ... in the order given."""
    cells = []
    for index, (_, title, language, code, stems) in enumerate(panels):
        letter = chr(ord("A") + index)
        shots = []
        for stem in stems:
            bar = work / f"{stem}_colorbars.png"      # Comicbrain writes the legend beside the brain
            legend = f'<img class="bar" src="{data_uri(bar.read_bytes())}">' if bar.exists() else ""
            shots.append(f'<div class="shot"><img class="brain" src="{data_uri((work / f"{stem}.png").read_bytes())}">'
                         f'{legend}</div>')
        cells.append(
            f'<section class="panel"><div class="head"><span class="letter">{letter}</span>'
            f'<span class="title">{html.escape(title)}</span>'
            f'<span class="lang">{"shell" if language == "bash" else "python"}</span></div>'
            f'<pre>{highlight(code, language)}</pre>'
            f'<div class="out">{"".join(shots)}</div></section>')
    return (f'<!doctype html><html><head><meta charset="utf-8"><style>{CSS}</style></head>'
            f'<body><div class="grid">{"".join(cells)}</div></body></html>')


def export(page_html, out_dir, stem, scale):
    from playwright.sync_api import sync_playwright
    out_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 700, "height": 900}, device_scale_factor=scale)
        page.set_content(page_html, wait_until="load")
        box = page.evaluate("(() => { const r = document.body.getBoundingClientRect(); return [r.width, r.height]; })()")
        overflow = page.evaluate(
            "[...document.querySelectorAll('pre')].filter((e) => e.scrollWidth > e.clientWidth + 1).length")
        if overflow:
            raise RuntimeError(f"{overflow} snippet(s) are wider than their panel: shorten the lines")
        page.locator("body").screenshot(path=str(out_dir / f"{stem}.png"))
        page.pdf(path=str(out_dir / f"{stem}.pdf"), width=f"{box[0]}px", height=f"{box[1] + 1}px",
                 print_background=True)
        browser.close()


def write_snippets(path):
    fence = "```"
    parts = ["# Tutorial figure: the code behind each panel\n",
             "Generated by `examples/tutorial/tutorial_figure.py`, which runs each snippet as written.\n"]
    for letter, title, language, code, _ in PANELS:
        parts.append(f"## ({letter.upper()}) {title}\n\n{fence}{language}\n{code}\n{fence}\n")
    path.write_text("\n".join(parts))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", default=str(ROOT / "figures"), help="output directory")
    parser.add_argument("--name", default="tutorial", help="output file stem")
    parser.add_argument("--scale", type=float, default=6, help="PNG pixels per CSS pixel (6 is about 560 dpi)")
    parser.add_argument("--keep", default=None, help="keep the per-panel renders in this directory")
    args = parser.parse_args()
    if not (INPUTS / "language.dscalar.nii").exists():
        sys.exit("Run examples/tutorial/make_inputs.py first.")

    with tempfile.TemporaryDirectory(prefix="comic_tutorial_") as tmp:
        work = Path(tmp)
        for item in INPUTS.iterdir():
            shutil.copy2(item, work / item.name)
        run_panels(work)
        export(build_html(work, PANELS), Path(args.out), args.name, args.scale)
        # The full figure is taller than a journal page, so also write one figure per interface.
        for suffix, language in (("shell", "bash"), ("python", "python")):
            subset = [panel for panel in PANELS if panel[2] == language]
            export(build_html(work, subset), Path(args.out), f"{args.name}_{suffix}", args.scale)
        if args.keep:
            shutil.copytree(work, args.keep, dirs_exist_ok=True)
    write_snippets(Path(args.out) / f"{args.name}.md")
    print(f"Wrote {args.out}/{args.name}.png, .pdf and .md, plus {args.name}_shell and {args.name}_python")


if __name__ == "__main__":
    main()
