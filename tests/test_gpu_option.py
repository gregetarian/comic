"""gpu=True and --gpu reach Chromium, and pages open at the address the server listens on."""
import importlib
import re
import sys
import types
from pathlib import Path

import pytest

from comicbrain.core import cli

# comicbrain.render names the function once the package is imported, so load the module itself.
rendering = importlib.import_module('comicbrain.render')


@pytest.fixture
def launched(monkeypatch):
    """Replace Playwright with a stand-in that records the arguments given to Chromium."""
    calls = []
    browser = types.SimpleNamespace(close=lambda: None)
    chromium = types.SimpleNamespace(launch=lambda **kw: calls.append(kw['args']) or browser)
    playwright = types.SimpleNamespace(chromium=chromium, stop=lambda: None)
    module = types.ModuleType('playwright.sync_api')
    module.sync_playwright = lambda: types.SimpleNamespace(start=lambda: playwright)
    monkeypatch.setitem(sys.modules, 'playwright.sync_api', module)
    return calls


def test_gpu_session_enables_the_gpu(launched):
    rendering.RenderSession(gpu=True).close()
    assert '--enable-gpu' in launched[0]
    assert not any('swiftshader' in arg for arg in launched[0])


def test_default_session_draws_in_software(launched):
    rendering.RenderSession().close()
    assert '--use-angle=swiftshader' in launched[0]
    assert '--enable-gpu' not in launched[0]


@pytest.mark.parametrize('extra, name', [
    ([], 'render_to_png'),
    (['--orbit', '90'], 'render_orbit'),
    (['--sweep', 'threshold=2,3'], 'render_sweep'),
])
@pytest.mark.parametrize('flag', [[], ['--gpu']])
def test_command_line_passes_gpu(monkeypatch, tmp_path, extra, name, flag):
    seen = {}
    monkeypatch.setattr(rendering, name, lambda *args, **kw: seen.update(kw))
    cli(['render', 'map.nii.gz', '-o', str(tmp_path / 'x.png'), *extra, *flag])
    assert seen['gpu'] is bool(flag)


def test_pages_open_at_the_server_address():
    source = Path(rendering.__file__).read_text(encoding='utf-8')
    hosts = re.findall(r"http://([^:/{]+):\{port\}", source)
    assert hosts and set(hosts) == {'127.0.0.1'}
