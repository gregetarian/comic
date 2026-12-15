"""Computer Modern for the figure pages: @font-face rules with the fonts inlined, so a page laid
out with `page.set_content` in headless Chromium needs no file or network access to find them.

    from figure_fonts import font_css, SERIF, MONO
    css = font_css() + f"body {{ font-family: {SERIF}; }}"
"""
import base64
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

# (family, weight, style) -> file. See fonts/README.md for the source and licence.
FACES = {
    ("CMU Serif", 400, "normal"): ROOT / "comicbrain" / "web" / "vendor" / "cm-fonts" / "cmunrm.woff",
    ("CMU Serif", 700, "normal"): HERE / "fonts" / "cmunbx.woff",
    ("CMU Serif", 400, "italic"): HERE / "fonts" / "cmunti.woff",
    ("CMU Typewriter", 400, "normal"): HERE / "fonts" / "cmuntt.woff",
    ("CMU Typewriter", 700, "normal"): HERE / "fonts" / "cmuntb.woff",
}
SERIF = "'CMU Serif', 'Latin Modern Roman', 'Computer Modern Serif', serif"
MONO = "'CMU Typewriter', 'Latin Modern Mono', monospace"


def font_css():
    rules = []
    for (family, weight, style), path in FACES.items():
        data = base64.b64encode(path.read_bytes()).decode()
        rules.append(f"@font-face {{ font-family: '{family}'; font-weight: {weight}; font-style: {style}; "
                     f"src: url(data:font/woff;base64,{data}) format('woff'); }}")
    return "\n".join(rules) + "\n"
