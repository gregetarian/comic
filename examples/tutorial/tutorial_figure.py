"""Build the tutorial figures: fourteen Comicbrain calls, each printed above the image it produced.

Every panel pairs a snippet with its output. The snippets are not transcribed by hand: this
script RUNS the exact text shown in the figure (shell commands through bash, Python through the
interpreter) in a scratch directory holding the tutorial inputs, then lays the code, the rendered
brain and its colour bar out on one page with headless Chromium, the browser Comicbrain already uses.
A snippet that stops working therefore breaks the figure build instead of going stale in print.

    python examples/tutorial/make_inputs.py       # once: derive the surface and parcel inputs
    python examples/tutorial/tutorial_figure.py   # writes figures/tutorial_*.{png,pdf} and tutorial.md

The panels fall into three page-sized figures, each lettered from A:

    tutorial_inputs    the command line, one panel per kind of input
    tutorial_display   the command line: projection, atlas borders, line style, threshold sweeps
    tutorial_python    the Python interface

Each is 180 mm wide and at most about 215 mm tall: the PNGs are about 560 dpi, the PDFs keep the
text as vector, and tutorial.md has the snippets as plain text for pasting into a manuscript.
--combined also writes tutorial.{png,pdf}, all fourteen panels on one tall page, for a quick look.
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
sys.path.insert(0, str(HERE.parent))
from figure_fonts import font_css, SERIF, MONO  # noqa: E402  (Computer Modern, inlined)

# The three figures, in order: (part, title in tutorial.md).
PARTS = [
    ("inputs", "The command line, one panel per kind of input"),
    ("display", "The command line: projection, atlas borders, line style and threshold sweeps"),
    ("python", "The Python interface"),
]

# (part, title, language, snippet, output stems). The snippet is executed exactly as written.
PANELS = [
    ("inputs", "A volume in MNI152 space", "bash", """\
comicbrain render language.nii.gz \\
  --threshold 4 --positive-only \\
  --grid 1x3 --views left_lateral,anterior,dorsal \\
  --crop content -o volume.png""", ["volume"]),

    ("inputs", "Three maps, each with its own colour scale", "bash", """\
comicbrain render faces.nii.gz language.nii.gz \\
  default_network.nii.gz \\
  --cmap Purples,YlGnBu,Reds --threshold 4 -k 100 \\
  --voxels smooth \\
  --grid 1x3 --views left_lateral,dorsal,right_medial \\
  --crop content -o overlays.png""", ["overlays"]),

    ("inputs", "A native fsaverage surface map (GIFTI)", "bash", """\
comicbrain render --surface-map \\
  lh=lh.default_network.func.gii,rh=rh.default_network.func.gii \\
  --threshold 3 --cmap YlOrRd --no-edges \\
  --surface-base '#eeeeee' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o fsaverage.png""", ["fsaverage"]),

    ("inputs", "A CIFTI map on its native fs_LR 32k mesh", "bash", """\
comicbrain render language.dscalar.nii \\
  --surface veryinflated \\
  --threshold 3 --positive-only --cmap YlGnBu \\
  --no-edges --surface-base '#eeeeee' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o fslr.png""", ["fslr"]),

    ("inputs", "One value per Desikan-Killiany region", "bash", """\
comicbrain render \\
  --parcel-values default_network_dk68.csv \\
  --parcel-atlas dk68 --cmap viridis --no-edges \\
  --border-color '#ffffff' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o parcels.png""", ["parcels"]),

    ("inputs", "1,000 cortical and 14 subcortical regions", "bash", """\
comicbrain render \\
  --parcel-values faces_schaefer1000_aseg.csv \\
  --parcel-atlas schaefer1000_7 \\
  --cmap Purples --threshold 2 --clim 2,12 \\
  --surface-base '#eeeeee' --border-w 1 \\
  --grid 1x3 --views cortex_subcort_l,cortex_subcort_rm,ventral \\
  --crop content -o model.png""", ["model"]),

    ("display", "A volume projected onto the cortical surface", "bash", """\
comicbrain render faces.nii.gz \\
  --voxels surface --threshold 4 --positive-only \\
  --cmap Purples --grid 1x3 \\
  --views cortex_subcort_l,cortex_subcort_rm,ventral \\
  --crop content -o projected.png""", ["projected"]),

    ("display", "Atlas borders over a projected volume", "bash", """\
comicbrain render language.nii.gz \\
  --voxels surface --threshold 3 --positive-only \\
  --cmap YlGnBu --borders schaefer400_7 \\
  --surface-base '#eeeeee' \\
  --grid 1x3 --views left_lateral,left_medial,dorsal \\
  --crop content -o borders.png""", ["borders"]),

    ("display", "Grey fold lines inside a heavy outline", "bash", """\
comicbrain render default_network.nii.gz \\
  --voxels smooth --threshold 4 -k 100 --cmap Reds \\
  --line-color '#9e9e9e' --line-w 2.5 \\
  --silhouette-color '#000000' --silhouette-w 6 \\
  --grid 1x3 --views left_lateral,dorsal,right_medial \\
  --crop content -o lines.png""", ["lines"]),

    ("display", "One map at three thresholds", "bash", """\
comicbrain render language.nii.gz --voxels smooth \\
  --positive-only --cmap YlGnBu --clim 2,12 \\
  --grid 1x1 --views left_lateral \\
  --width 800 --height 500 \\
  --sweep threshold=2.3,4,6 --crop content -o sweep.png""", ["sweep"]),

    ("python", "The same renderer from Python", "python", """\
import comicbrain as gb

fig = gb.render(
    "language.nii.gz",
    grid="2x2",
    views=["left_lateral", "right_lateral",
           "left_medial", "right_medial"],
    threshold=4, positiveOnly=True, clusterMin=100,
    cmap="YlGnBu", voxels="smooth", crop="content")
fig.save("python.png")""", ["python"]),

    ("python", "A batch of figures from one browser session", "python", """\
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

    ("python", "Overlays added one at a time, as in a notebook", "python", """\
import comicbrain as gb

with gb.Scene(grid="1x3", crop="content",
              views=["left_lateral", "dorsal",
                     "right_lateral"]) as scene:
    scene.add("faces.nii.gz", cmap="Purples")
    scene.add("language.nii.gz", cmap="YlGnBu")
    scene.style(threshold=4, positiveOnly=True,
                clusterMin=100, voxels="smooth")
    scene.save("scene.png")""", ["scene"]),

    ("python", "An array computed in Python", "python", """\
import nibabel as nib
import comicbrain as gb

lang = nib.load("language.nii.gz")
faces = nib.load("faces.nii.gz")
diff = lang.get_fdata() - faces.get_fdata()

fig = gb.render(
    (diff, lang.affine), cmap="RdBu_r", clim=[-12, 12],
    threshold=4, clusterMin=100, voxels="smooth",
    grid="1x3", crop="content",
    views=["left_lateral", "ventral", "right_lateral"])
fig.save("array.png")""", ["array"]),
]

CSS = font_css() + """
@page { margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; background: #fff; }
body { width: 180mm; padding: 2mm; color: #111; font-family: __SERIF__;
       font-kerning: normal; text-rendering: geometricPrecision; }
/* Each panel spans three rows of the page grid (title, code, images), so in each row the two
   titles, the two code boxes and the two image blocks share a height: the images of both panels
   start just below code boxes of equal height. */
.grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 5mm; row-gap: 0; }
.panel { display: grid; grid-row: span 3; grid-template-rows: subgrid; row-gap: 0; min-width: 0;
         break-inside: avoid; padding-bottom: 4.5mm; }
.panel:nth-last-child(-n+2) { padding-bottom: 0; }
.head { display: flex; align-items: baseline; gap: 1.8mm; margin-bottom: 1.1mm; }
.letter { font-weight: 700; font-size: 10pt; }
.title { font-size: 8.4pt; font-weight: 700; }
.lang { margin-left: auto; font-size: 6.6pt; font-style: italic; color: #555; }
pre { margin: 0; padding: 1.5mm 1.8mm; background: #f5f5f2; border-left: .5mm solid #8a8a84;
      font: 6.5pt/1.36 __MONO__; white-space: pre; overflow: hidden; }
.k { color: #8a3b00; }            /* flags and keywords */
.s { color: #0b5d2a; }            /* strings */
.c { color: #1d4f91; font-weight: 700; }   /* the command / the comicbrain calls */
.out { padding-top: 1.2mm; display: flex; flex-direction: column; align-items: center; }
.out img.brain { width: 100%; height: auto; display: block; }
.out img.bar { width: 32mm; height: auto; margin-top: .4mm; }
.shot + .shot { margin-top: 1.5mm; }
.shot { width: 100%; display: flex; flex-direction: column; align-items: center; }
""".replace("__SERIF__", SERIF).replace("__MONO__", MONO)


def highlight(code, language):
    """Minimal, dependency-free highlighting; the text itself is never altered."""
    text = html.escape(code, quote=False)
    if language == "bash":
        text = re.sub(r"('[^']*')", r'<span class="s">\1</span>', text)
        text = re.sub(r"(?<![\w-])(--?[a-zA-Z][\w-]*)", r'<span class="k">\1</span>', text)
        return re.sub(r"^(comicbrain render)", r'<span class="c">\1</span>', text, flags=re.M)
    text = re.sub(r'("[^"\n]*")', r'<span class="s">\1</span>', text)
    text = re.sub(r"\b(import|as|with|for|in|True|False|None)\b", r'<span class="k">\1</span>', text)
    return re.sub(r"\b(gb\.\w+|fig\.\w+|scene\.\w+)", r'<span class="c">\1</span>', text)


def run_panels(work, panels):
    """Execute every snippet verbatim inside `work` (which holds the inputs). A panel whose images
    are already in `work` is not run again."""
    for _, title, language, code, stems in panels:
        if all((work / f"{stem}.png").exists() for stem in stems):
            print(f"[kept] {title}", flush=True)
            continue
        print(f"[run]  {title}", flush=True)
        argv = ["bash", "-euo", "pipefail", "-c", code] if language == "bash" else [sys.executable, "-c", code]
        done = subprocess.run(argv, cwd=work, capture_output=True, text=True)
        if done.returncode or not all((work / f"{stem}.png").exists() for stem in stems):
            raise RuntimeError(f"panel {title!r} failed:\n{done.stdout}\n{done.stderr}")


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
        page.evaluate("document.fonts.ready")
        box = page.evaluate("(() => { const r = document.body.getBoundingClientRect(); return [r.width, r.height]; })()")
        overflow = page.evaluate(
            "[...document.querySelectorAll('pre')].filter((e) => e.scrollWidth > e.clientWidth + 1).length")
        if overflow:
            raise RuntimeError(f"{overflow} snippet(s) are wider than their panel: shorten the lines")
        page.locator("body").screenshot(path=str(out_dir / f"{stem}.png"))
        page.pdf(path=str(out_dir / f"{stem}.pdf"), width=f"{box[0]}px", height=f"{box[1] + 1}px",
                 print_background=True)
        browser.close()
    print(f"Wrote {out_dir / stem}.png and .pdf ({box[0] * 25.4 / 96:.0f} x {box[1] * 25.4 / 96:.0f} mm)")


def write_snippets(path, stem):
    fence = "```"
    parts = ["# Tutorial figures: the code behind each panel\n",
             "Generated by `examples/tutorial/tutorial_figure.py`, which runs each snippet as written.\n"]
    for part, heading in PARTS:
        parts.append(f"## {heading} (`{stem}_{part}`)\n")
        members = [panel for panel in PANELS if panel[0] == part]
        for index, (_, title, language, code, _) in enumerate(members):
            parts.append(f"### ({chr(ord('A') + index)}) {title}\n\n{fence}{language}\n{code}\n{fence}\n")
    path.write_text("\n".join(parts))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", default=str(ROOT / "figures"), help="output directory")
    parser.add_argument("--name", default="tutorial", help="output file stem")
    parser.add_argument("--scale", type=float, default=6, help="PNG pixels per CSS pixel (6 is about 560 dpi)")
    parser.add_argument("--work", default=None,
                        help="render in this directory and keep the renders there; a panel whose "
                             "images it already holds is not run again")
    parser.add_argument("--combined", action="store_true",
                        help="also write all the panels on one tall page (NAME.png and NAME.pdf)")
    args = parser.parse_args()
    if not (INPUTS / "faces_schaefer1000_aseg.csv").exists():
        sys.exit("Run examples/tutorial/make_inputs.py first.")

    with tempfile.TemporaryDirectory(prefix="comic_tutorial_") as tmp:
        work = Path(args.work) if args.work else Path(tmp)
        work.mkdir(parents=True, exist_ok=True)
        for item in INPUTS.iterdir():
            shutil.copy2(item, work / item.name)
        run_panels(work, PANELS)
        out = Path(args.out)
        if args.combined:
            export(build_html(work, PANELS), out, args.name, args.scale)
        for part, _ in PARTS:
            export(build_html(work, [panel for panel in PANELS if panel[0] == part]), out,
                   f"{args.name}_{part}", args.scale)
    write_snippets(Path(args.out) / f"{args.name}.md", args.name)


if __name__ == "__main__":
    main()
