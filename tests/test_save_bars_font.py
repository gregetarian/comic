"""Save bars draws its legend in the colour-bar face (Computer Modern by default).

The interactive viewer hides its legend by default, so the page never lays out text in that face and
the browser does not load it; a canvas then draws the labels in a fallback serif. The test records,
as each label is drawn, whether its face is loaded. Uses ?baked=1, so no Pyodide.
"""
import functools
import http.server
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent / "comicbrain" / "web"

RECORD_FILLS = """() => {
    window.__fills = [];
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
        window.__fills.push({ text: String(text), font: this.font, loaded: document.fonts.check(this.font, String(text)) });
        return draw.call(this, text, ...rest);
    };
}"""


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def test_save_bars_draws_labels_in_a_loaded_face():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(_Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    errors = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader"])
            page = browser.new_page(viewport={"width": 1000, "height": 720})
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.goto(f"http://127.0.0.1:{server.server_port}/index.html?baked=1", wait_until="domcontentloaded")
            page.wait_for_function("window.__engine && window.__engine().overlays.length === 1", timeout=90000)
            assert page.evaluate("!document.querySelector('.colorbar')")   # the legend starts hidden
            page.evaluate(RECORD_FILLS)
            with page.expect_download(timeout=60000) as download:
                page.evaluate("document.getElementById('c-save-bars').click()")
            assert download.value.suggested_filename == "glassbrain_colorbars.png"
            fills = page.evaluate("window.__fills")
            browser.close()
    finally:
        server.shutdown()
    assert not errors, errors
    labels = [f for f in fills if "Computer Modern" in f["font"]]
    assert labels, fills                                   # the tick labels use the default face
    assert all(f["loaded"] for f in labels), labels
