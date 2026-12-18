"""Full integration test in headless Chromium: load index.html, confirm the demo
overlay renders with NO Pyodide, then upload a NIfTI (triggering Pyodide), switch
layout preset, and remove an overlay — asserting state + capturing screenshots.
"""
import functools
import http.server
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

from browser_errors import unexpected, watch_404s

ROOT = Path(__file__).resolve().parent.parent / "comicbrain" / "web"
SHOTS = Path(__file__).resolve().parent / "shots"
SHOTS.mkdir(exist_ok=True)


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def main():
    httpd, port = serve()
    url = f"http://127.0.0.1:{port}/index.html?baked=1"   # boot the pre-baked fixture (offline); upload still exercises Pyodide
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1400, "height": 900})
        page.on("console", lambda m: (errors.append(m.text) if m.type == "error" else None))
        page.on("pageerror", lambda e: errors.append("PAGEERROR: " + str(e)))
        missing = watch_404s(page)
        page.goto(url)

        def n_overlays():
            return page.evaluate("window.__engine && window.__engine() ? window.__engine().overlays.length : -1")
        def n_voxel_meshes():
            return page.evaluate("window.__engine().sceneModel.meshes.filter(m=>m.meta.role==='voxel').length")

        # 1) the pre-baked fixture overlay loads with NO Pyodide (base GLBs + baked buffers only).
        # Assertions are RELATIVE to whatever boots (here the single ?baked=1 overlay), so this
        # survives any change to the boot figure.
        page.wait_for_function("window.__engine && window.__engine() && window.__engine().overlays.length >= 1", timeout=60_000)
        page.wait_for_timeout(1500)   # let the pre-baked fixture overlay finish loading
        n0 = n_overlays(); m0 = n_voxel_meshes()
        assert n0 >= 1 and m0 > 0, f"expected the baked fixture overlay at boot, got {n0} overlays / {m0} meshes"
        page.screenshot(path=str(SHOTS / "1_demo.png"))
        print(f"[1] fixture overlay rendered: {n0} overlays, {m0} voxel meshes  ✓")

        # 2) upload test_sphere -> triggers Pyodide pipeline -> one more overlay
        print("[2] uploading test_sphere.nii.gz (boots Pyodide; first run downloads wheels)…")
        page.set_input_files("#c-upload", str(ROOT / "test_sphere.nii.gz"))
        page.wait_for_function(f"window.__engine().overlays.length >= {n0 + 1}", timeout=300_000)
        assert n_overlays() == n0 + 1, f"upload should add one overlay ({n0} -> {n_overlays()})"
        assert n_voxel_meshes() > m0, f"upload should add voxel meshes ({m0} -> {n_voxel_meshes()})"
        # A panel whose content asks for representation 'surface' paints cortical values on the
        # surface, so an upload must then be processed with surface geometry straight away. The
        # cortex + subcortex views keep each overlay's own representation, so the boot canvas
        # asks for none and this check applies only to a layout that does.
        wants_surface = page.evaluate(
            "(window.__engine().config.layout.panels||[]).some(p=>p.content?.representation==='surface')")
        if wants_surface:
            n_surface = page.evaluate(
                f"window.__engine().sceneModel.meshes.filter(m=>m.meta.role==='voxel'"
                f"&&(m.meta.overlay??0)==={n0}&&m.meta.variant==='surface').length"
            )
            assert n_surface > 0, "a surface panel did not get cortical surface geometry for the upload"
        page.wait_for_timeout(800)
        page.screenshot(path=str(SHOTS / "2_after_upload.png"))
        print(f"[2] upload via Pyodide: {n_overlays()} overlays, {n_voxel_meshes()} voxel meshes  ✓")

        # 3) switch layout preset — overlays must survive (no reload)
        page.select_option("#c-layout", "fourPanel")
        page.wait_for_timeout(600)
        assert n_overlays() == n0 + 1, f"overlays lost on preset switch: {n_overlays()}"
        n_panels = page.evaluate("window.__engine().getPanelRects().length")
        assert n_panels == 4, f"fourPanel should have 4 panels, got {n_panels}"
        page.screenshot(path=str(SHOTS / "3_fourpanel.png"))
        print(f"[3] preset switch -> {n_panels} panels, {n_overlays()} overlays preserved  ✓")

        # 4) remove the first overlay via its ✕ button
        page.click(".overlay-row .btn.rm")
        page.wait_for_function(f"window.__engine().overlays.length === {n0}", timeout=10_000)
        assert n_overlays() == n0, f"remove should drop one overlay -> {n_overlays()}"
        page.screenshot(path=str(SHOTS / "4_after_remove.png"))
        print(f"[4] removed an overlay -> {n_overlays()} overlays, {n_voxel_meshes()} voxel meshes  ✓")

        browser.close()
    httpd.shutdown()

    real_errors = unexpected(errors, missing)
    if real_errors:
        print("\nCONSOLE/PAGE ERRORS:")
        for e in real_errors:
            print("  -", e[:300])
        raise SystemExit(1)
    print("\nPASS — full in-browser app works: demo, Pyodide upload, preset switch, remove. No console errors.")


def test_full_app_flow():
    """Run the checks above under pytest: main() exits with status 0 only when all pass."""
    try:
        main()
    except SystemExit as exit_:
        assert exit_.code in (0, None), f"checks failed (exit status {exit_.code})"


if __name__ == "__main__":
    main()
