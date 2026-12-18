"""Console-error filtering shared by the headless viewer tests.

The border picker sends one HEAD request per listed atlas, and the atlases that may not be
redistributed (FreeSurfer, Yeo, HCP) are absent from a fresh checkout and from the published
site. Chromium logs each of those 404s as a console error without naming the file, so the tests
record every 404 response and forgive the console messages only when all of them were those
atlas probes.
"""


def watch_404s(page):
    """Record 'METHOD url' for every 404 response the page receives."""
    missing = []
    page.on("response", lambda r: missing.append(f"{r.request.method} {r.url}") if r.status == 404 else None)
    return missing


def unexpected(errors, missing):
    """The console errors a test should fail on, plus any 404 that was not an atlas probe."""
    probes_only = all(m.startswith("HEAD ") and "/data/parcels/" in m for m in missing)
    bad = [e for e in errors if "favicon" not in e.lower()
           and not (probes_only and e.startswith("Failed to load resource") and "404" in e)]
    return bad + [f"404 {m}" for m in missing if not (m.startswith("HEAD ") and "/data/parcels/" in m)]
