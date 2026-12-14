"""Ask AI round trip in headless Chromium (offline: ?baked=1, no Pyodide).

Copy the prompt, build an assistant-style reply from the recipe it contains, paste it back and
Apply: the figure, the overlay row and the global controls must all follow, the controls must
still drive the live config afterwards, and Undo must restore everything. Replies that cannot be
used must leave the figure untouched.
"""
import functools
import http.server
import json
import re
import socketserver
import threading
from pathlib import Path

import pytest

playwright = pytest.importorskip("playwright.sync_api")

ROOT = Path(__file__).resolve().parent.parent / "comicbrain" / "web"


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def site():
    handler = functools.partial(_Quiet, directory=str(ROOT))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


def _recipe_from_prompt(text):
    m = re.search(r"CURRENT RECIPE\n```json\n(.*?)\n```", text, re.S)
    assert m, "prompt has no recipe block"
    return json.loads(m.group(1))


def test_ask_ai_round_trip(site):
    errors = []
    with playwright.sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1100, "height": 760},
                                  permissions=["clipboard-read", "clipboard-write"])
        page = ctx.new_page()
        missing = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append("PAGEERR " + str(e)))
        page.on("response", lambda r: missing.append(f"{r.request.method} {r.url}") if r.status == 404 else None)
        # Software WebGL makes every frame slow, and Playwright's click waits for stable frames.
        # A DOM click tests the same handlers without that wait.
        click = lambda sel: page.evaluate(f"document.querySelector('{sel}').click()")
        page.goto(f"{site}/index.html?baked=1")
        page.wait_for_function("window.__engine && window.__engine() && window.__engine().overlays.length >= 1",
                               timeout=60000)
        page.wait_for_timeout(300)
        cfg = lambda expr: page.evaluate(f"(() => {{ const c = window.__engine().config; return {expr}; }})()")
        before = {
            "width": cfg("c.style.outline.width"),
            "panels": cfg("c.layout.panels.length"),
            "bg": cfg("c.render.background"),
            "cmap": page.evaluate("document.querySelector('.overlay-row select').value"),
        }

        # 1. Copy the prompt: it carries the request and the current recipe.
        click("#c-ai")
        assert page.is_visible("#ai-modal")
        page.fill("#ai-request", "thinner lines, magma, two lateral views")
        click("#ai-copy")
        page.wait_for_function("document.getElementById('ai-status').classList.contains('ok')")
        prompt = page.evaluate("navigator.clipboard.readText()")
        assert prompt.rstrip().endswith("What I want: thinner lines, magma, two lateral views")
        recipe = _recipe_from_prompt(prompt)
        assert recipe["style"]["outline"]["width"] == before["width"]
        assert len(recipe["inputs"]) == 1

        # 2. An assistant-style reply: chat text around a partial edit.
        new_cmap = "magma" if before["cmap"] != "magma" else "viridis"
        edit = {
            "style": {"outline": {"width": 2.5}, "overlays": [{"colormap": new_cmap}]},
            "layout": {"panels": [{"view": "left_lateral", "cell": {"row": 0, "col": 0}},
                                  {"view": "right_lateral", "cell": {"row": 0, "col": 1}}]},
            "render": {"background": "#f5f0e6", "colorbar": True},
        }
        page.fill("#ai-reply", "Sure! Here are the changes:\n```json\n" + json.dumps(edit, indent=2)
                  + "\n```\nThinner lines, a new colormap and two lateral views.")
        click("#ai-apply")
        page.wait_for_function("!document.getElementById('ai-apply').disabled"
                               " && document.getElementById('ai-status').textContent.startsWith('Applied')")
        status = page.inner_text("#ai-status")
        assert "style.outline.width" in status and "layout.panels: 4 → 2 panels" in status

        assert cfg("c.style.outline.width") == 2.5
        assert cfg("c.layout.mode") == "grid" and cfg("c.layout.panels.length") == 2
        assert cfg("c.layout.panels.map(p => p.camera.plane).join()") == "left_lateral,right_lateral"
        assert cfg("c.render.background") == "#f5f0e6"
        assert page.evaluate("document.querySelector('.overlay-row select').value") == new_cmap
        assert abs(page.evaluate("parseFloat(document.getElementById('c-outline-width').value)") - 2.5) < 1e-9
        assert page.evaluate("!!document.querySelector('.colorbar')"), "colour bars shown on request"
        assert page.evaluate("window.__engine().getPanelRects().length") == 2

        # 3. The global controls still drive the live config after an edit, including the two that
        #    used to hold on to replaced objects (silhouette colour, border width).
        page.evaluate("""() => {
            const c = window.__engine().config;
            c.style.outline = { ...c.style.outline, silhouette: { ...c.style.outline.silhouette } };
            c.style.parcellation = { ...c.style.parcellation };   // as a style preset load does
            const set = (id, v) => { const el = document.getElementById(id); el.value = v;
                                     el.dispatchEvent(new Event('input', { bubbles: true })); };
            set('c-sil-color', '#ff0000');
            set('c-parc-width', '3.5');
        }""")
        assert cfg("c.style.outline.silhouette.color") == "#ff0000"
        assert cfg("c.style.parcellation.width") == 3.5

        # 4. Undo restores the figure from before Apply.
        click("#ai-undo")
        page.wait_for_function("document.getElementById('ai-status').textContent.startsWith('Undone')")
        assert cfg("c.layout.panels.length") == before["panels"]
        assert cfg("c.style.outline.width") == before["width"]
        assert cfg("c.render.background") == before["bg"]
        assert page.evaluate("document.querySelector('.overlay-row select').value") == before["cmap"]
        assert not page.evaluate("!!document.querySelector('.colorbar')")

        # 5. Replies that cannot be used change nothing and say why.
        for reply, message in [
            ("I'm sorry, I can't help with that.", "No recipe found"),
            ('```json\n{"style": {"voxel": {"representation": "glitter"}}}\n```', "would not render"),
        ]:
            page.fill("#ai-reply", reply)
            click("#ai-apply")
            page.wait_for_function("document.getElementById('ai-status').classList.contains('err')")
            assert message in page.inner_text("#ai-status")
            assert cfg("c.style.outline.width") == before["width"]
            assert cfg("c.layout.panels.length") == before["panels"]

        page.keyboard.press("Escape")
        assert not page.is_visible("#ai-modal")
        browser.close()

    # The border picker probes each listed atlas with a HEAD request, and atlases that may not be
    # redistributed are absent from a fresh checkout: those 404s are expected.
    assert all(m.startswith("HEAD ") and "/data/parcels/" in m for m in missing), missing
    bad = [e for e in errors if "favicon" not in e.lower()
           and not (e.startswith("Failed to load resource") and "404" in e)]
    assert not bad, bad
