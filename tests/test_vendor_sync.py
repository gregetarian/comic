"""Vendored-assets guard (pure-Python, no browser).

three.js and the Computer Modern font are vendored under comicbrain/web/vendor/ so the
viewer + headless render are fully offline and deterministic (no CDN on the critical path,
nothing to drift to @latest). This test asserts:
  - the three version in index.html's importmap matches web/vendor/VERSION,
  - every vendored file the importmap / font link points at actually exists,
  - index.html no longer references a CDN (so a render can't silently depend on the network).
"""
import json
import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "comicbrain" / "web"
VENDOR = WEB / "vendor"


class _Loads(HTMLParser):
    """Collect the URLs a browser fetches while loading the page."""

    def __init__(self):
        super().__init__()
        self.urls, self._importmap = [], None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if a.get("src") and tag in ("script", "img", "iframe", "source", "audio", "video"):
            self.urls.append(a["src"])
        rels = set((a.get("rel") or "").split())
        if tag == "link" and rels & {"stylesheet", "preload", "modulepreload", "icon", "manifest"}:
            self.urls.append(a.get("href", ""))
        self._importmap = "" if (tag == "script" and a.get("type") == "importmap") else None

    def handle_data(self, data):
        if self._importmap is not None:
            self._importmap += data

    def handle_endtag(self, tag):
        if tag == "script" and self._importmap is not None:
            self.urls += list(json.loads(self._importmap)["imports"].values())
            self._importmap = None


def _fetched_urls(index):
    loads = _Loads()
    loads.feed(index)
    return loads.urls + re.findall(r"""import\(\s*['"]([^'"]+)""", index)


def test_vendor_assets_in_sync():
    index = (WEB / "index.html").read_text()

    # three version: from the importmap path ./vendor/three/<ver>/three.module.js
    m = re.search(r'vendor/three/([0-9.]+)/three\.module\.js', index)
    assert m, "index.html importmap does not point at a vendored three.module.js"
    idx_ver = m.group(1)

    ver_txt = (VENDOR / "VERSION").read_text()
    vm = re.search(r'three=([0-9.]+)', ver_txt)
    assert vm, "web/vendor/VERSION has no three=<ver> line"
    assert vm.group(1) == idx_ver, (
        f"three version drift: importmap {idx_ver} != VERSION {vm.group(1)}")

    # vendored files exist
    must = [
        VENDOR / "three" / idx_ver / "three.module.js",
        VENDOR / "three" / idx_ver / "addons" / "loaders" / "GLTFLoader.js",
        VENDOR / "three" / idx_ver / "addons" / "utils" / "BufferGeometryUtils.js",
        VENDOR / "cm-fonts" / "fonts.css",
        VENDOR / "cm-fonts" / "cmunrm.woff",
    ]
    missing = [str(p.relative_to(ROOT)) for p in must if not p.exists()]
    assert not missing, f"missing vendored files: {missing}"

    # nothing the page loads comes from the network (offline determinism). Search-engine metadata
    # (the canonical link, Open Graph tags, JSON-LD) names URLs that the browser never fetches.
    remote = [u for u in _fetched_urls(index) if u.startswith(("http:", "https:", "//"))]
    assert "cdn.jsdelivr" not in index and not remote, (
        f"index.html loads {remote or 'a CDN'}; renders must be fully offline")

    print(f"PASS — three {idx_ver} vendored offline; importmap + VERSION + files all agree")


if __name__ == "__main__":
    test_vendor_assets_in_sync()
