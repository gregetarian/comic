"""llms.txt is a hand-written reference for language models. Keep its name lists in step with
the code, so an assistant is never told to use a view, colormap or atlas that does not exist,
or left unaware of one that does."""
import json
import re
from pathlib import Path

from comicbrain.render import VIEWS

WEB = Path(__file__).resolve().parent.parent / "comicbrain" / "web"
TEXT = (WEB / "llms.txt").read_text(encoding="utf-8")


def _names(label):
    m = re.search(rf"^{label}: (.+?)(?:\. Add _r.*)?$", TEXT, re.M)
    assert m, f"no '{label}:' line in llms.txt"
    return [re.sub(r"\s*\(.*?\)", "", n).strip() for n in m.group(1).rstrip(".").split(", ")]


def test_views_match_the_renderer():
    assert sorted(_names("Views")) == sorted(VIEWS)


def test_colormaps_match_the_bundled_set():
    maps = json.loads((WEB / "data" / "colormaps.json").read_text())["maps"]
    base = [n for n in maps if not n.endswith("_r")]
    assert all(f"{n}_r" in maps for n in base)
    assert _names("Colormaps") == base


def test_atlases_are_the_shipped_ones():
    listed = re.search(r"Atlases: (.+?)\.$", TEXT, re.M).group(1).split(", ")
    index = json.loads((WEB / "data" / "parcels" / "index.json").read_text())["atlases"]
    shipped = [n for n, spec in index.items()
               if (WEB / "data" / "parcels" / (f"{n}.json" if spec.get("inlineLabels") else f"{n}.bin.gz")).exists()]
    assert sorted(listed) == sorted(shipped)


def test_no_em_dashes():
    assert "—" not in TEXT
