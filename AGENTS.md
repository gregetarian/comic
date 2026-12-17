# AGENTS.md

Guidance for coding assistants (Claude Code, Codex, Cursor, Copilot and others) that change this repository. To make a figure with Comicbrain, read [llms.txt](llms.txt) instead: it lists the commands, the Python calls and how to make a figure look good.

## Layout

- `comicbrain/`: the Python package and the `comicbrain` command.
  - `core.py` parses the command line (`build_parser`, `cli`).
  - `figure.py` holds `render`, `render_spec`, `Scene` and `Figure`.
  - `render.py` drives the browser app in headless Chromium (`RenderSession`, `render_batch`, `render_orbit`).
  - `pipeline.py` turns each input into the buffers the renderer draws.
  - `parcels.py` reads atlases and parcel tables; `datasets.py` points to the bundled example maps.
- `comicbrain/web/`: the browser app. It is the only renderer, and the command line and Python run it headlessly.
- `comic/`: the package's former name, kept as an import alias alongside the `comic` command. Keep both working.
- `tests/`: pytest files, plus `comicbrain/web/core/*.test.js` for node's test runner.
- `docs/`, `examples/`, `figures/`: guides, example scripts (`examples/paper/make_figures.py` builds the manuscript figures) and the README images.

## Set up

```bash
pip install -e ".[dev,render]"
python -m playwright install chromium
```

## Checks

```bash
ruff check .
node --test comicbrain/web/core/*.test.js
pytest -q tests/test_cli_parsing.py tests/test_docs_commands.py tests/test_parcels.py
```

CI (`.github/workflows/ci.yml`) runs ruff, the node tests and every pytest file that needs no browser on each push; its `--ignore` list names the files that open headless Chromium. Those render tests take about five minutes in all: run the ones your change touches, and all of them after a change under `comicbrain/web/`.

## Rules

1. One processing pipeline. Edit `comicbrain/pipeline.py`; the browser's copy, `comicbrain/web/pyodide/pipeline.py`, must stay byte-identical (`comicbrain bake` copies it, and `tests/test_pyodide_sync.py` checks it).
2. One renderer and one colour path. Figures come only from `comicbrain/web/`, and value-to-colour mapping lives in `comicbrain/web/core/colormap.js`. Do not add a Python renderer or a second colour scale.
3. Cache tags. Web modules import each other with a version tag (for example `./app/main.js?v=ui-v1`). After changing a module, give it a new tag in every file that imports it, then do the same for each of those files, up to `index.html`, so that a returning browser does not mix old and new modules. The `*.test.js` files import without tags.
4. Golden images. A refactor or speed-up should render the same pixels: compare renders made before and after it byte for byte. Re-bless a golden image only after looking at the difference, and say why it changed.
5. Generated and third-party files. Do not hand-edit baked meshes, atlas binaries, `colormaps.json` or `comicbrain/web/vendor/`. Commit only assets the licence lets us redistribute, update `NOTICE.md` when one changes, and leave the FreeSurfer, Yeo and HCP atlases untracked (they are in `.gitignore`).
6. Documentation is tested. `tests/test_docs_commands.py` checks every flag in a documented `comicbrain` command and every keyword in a documented `cb.render`-style call against the code, and `tests/test_llms_txt.py` checks the view, colour map and atlas lists in `comicbrain/web/llms.txt`. Update the docs, `llms.txt` included, in the same change as the code.
7. Style. British spelling and plain sentences. Documentation has no em dashes (`tests/test_docs_commands.py` checks), and new help text and messages should follow suit. Python examples import the package as `import comicbrain as cb`.
8. Parcel names. `comicbrain parcels names <atlas>` prints the keys a parcel table uses; point users there instead of describing atlas JSON files.
