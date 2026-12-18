"""The README, llms.txt files, AGENTS.md and docs teach people and language models how to call
Comicbrain, so every command-line option and Python keyword they use must exist. A renamed or
removed option fails here instead of in a reader's terminal."""
import inspect
import re
from pathlib import Path

import comicbrain
from comicbrain.core import build_parser

ROOT = Path(__file__).resolve().parent.parent
DOCS = sorted({ROOT / "README.md", ROOT / "llms.txt", ROOT / "AGENTS.md", ROOT / "METHODS.md",
               ROOT / "CONTRIBUTING.md", ROOT / "comicbrain" / "web" / "llms.txt",
               *(ROOT / "docs").glob("*.md"), *(ROOT / "examples").rglob("*.md")})
DOCS = [p for p in DOCS if p.exists()]

# `comicbrain <sub> ...` or `comic <sub> ...`, continued over backslash line ends, up to the end
# of the line or the closing backtick of inline code.
COMMAND = re.compile(r"(?<![\w/.-])(?:comicbrain|comic)\s+(render|open|show|bake|parcels)\b((?:[^`\n]|\\\n)*)")
OPTION = re.compile(r"(?<![\w-])(--[a-z][a-z0-9-]*)")


def _subparsers():
    parser, _ = build_parser()
    action = next(a for a in parser._actions if a.__class__.__name__ == "_SubParsersAction")
    return action.choices


def _documented_commands():
    for path in DOCS:
        text = path.read_text(encoding="utf-8")
        for m in COMMAND.finditer(text):
            yield path.relative_to(ROOT), m.group(1), m.group(2)


def test_docs_were_found():
    names = {p.name for p in DOCS}
    assert {"README.md", "llms.txt", "usage.md"} <= names
    assert sum(1 for _ in _documented_commands()) >= 20


def test_every_documented_option_exists():
    subs = _subparsers()
    bad = []
    for where, sub, rest in _documented_commands():
        known = {o for a in subs[sub]._actions for o in a.option_strings}
        for opt in OPTION.findall(rest):
            if opt not in known:
                bad.append(f"{where}: comicbrain {sub} {opt}")
    assert not bad, "documented options that the CLI does not accept:\n" + "\n".join(sorted(set(bad)))


# Python calls in fenced code blocks: cb.render(...), comicbrain.render_spec(...), gb.render(...)
CALL = re.compile(r"\b(?:cb|gb|comicbrain)\.(render|render_spec|render_batch|render_orbit|render_to_png)\(")


def _call_keywords(code, start):
    """Keyword names in the call whose argument list opens at code[start]."""
    depth, i, args = 0, start, ""
    while i < len(code):
        ch = code[i]
        depth += ch in "([{"
        depth -= ch in ")]}"
        if depth == 0:
            break
        args += ch if depth == 1 else " "      # keep only the top level of the argument list
        i += 1
    return re.findall(r"[(,]\s*([A-Za-z_]\w*)\s*=(?!=)", args)


def test_every_documented_python_keyword_exists():
    bad = []
    for path in DOCS:
        text = path.read_text(encoding="utf-8")
        for block in re.findall(r"```python\n(.*?)```", text, re.S):
            for m in CALL.finditer(block):
                fn = getattr(comicbrain, m.group(1))
                params = inspect.signature(fn).parameters
                takes_any = any(p.kind is p.VAR_KEYWORD for p in params.values())
                for kw in _call_keywords(block, m.end() - 1):
                    if kw not in params and not takes_any:
                        bad.append(f"{path.relative_to(ROOT)}: {m.group(1)}({kw}=...)")
    assert not bad, "documented keywords the Python API does not accept:\n" + "\n".join(sorted(set(bad)))


def test_docs_use_no_em_dashes():
    # House style for everything a reader or language model learns Comicbrain from.
    bad = [str(p.relative_to(ROOT)) for p in DOCS if "\u2014" in p.read_text(encoding="utf-8")]
    assert not bad, f"em dashes in: {bad}"


def test_api_reference_covers_the_public_api():
    """docs/api.md has an entry for every public name, and names no call the package lacks."""
    import comicbrain
    text = (ROOT / "docs" / "api.md").read_text(encoding="utf-8")
    missing = [n for n in comicbrain.__all__ if f"cb.{n}" not in text]
    assert not missing, f"docs/api.md has no entry for: {missing}"
    unknown = sorted({n for n in re.findall(r"\bcb\.([A-Za-z_]\w*)", text) if not hasattr(comicbrain, n)})
    assert not unknown, f"docs/api.md names calls that do not exist: {unknown}"


def test_version_is_the_same_everywhere():
    import comicbrain
    pyproject = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
    citation = (ROOT / "CITATION.cff").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    v = comicbrain.__version__
    assert f'\nversion = "{v}"' in pyproject
    assert f'\nversion: "{v}"' in citation
    assert re.search(r"^## (\S+)", changelog, re.M).group(1) == v
