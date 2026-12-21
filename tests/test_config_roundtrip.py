"""Parity keystone: a figure spec carrying the M2/M3 fields (clim, units,
voxel.representation:'surface', per-panel zoom, layout.view, template) validates in CPython
exactly as the browser would, and an existing Copy-CLI figure.json still passes. spec.validate
is the CPython mirror of web/core/config-schema.js:validateConfig — the proof that the browser,
the CLI (--spec), and the notebook API agree on what a valid figure is.
"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

import comicbrain as cb
from comicbrain import spec

ROOT = Path(__file__).resolve().parent.parent

GOOD = {
    "template": {"kind": "mni", "dir": None, "space": "MNI152"},
    "style": {
        "clim": [0, 8], "units": {"value": "z", "cluster": "voxels"},
        "voxel": {"representation": "surface", "subcortexRepresentation": "smooth", "surfaceDepth": 6},
        "overlays": [{"clim": 5, "voxel": {"representation": "smooth", "subcortexRepresentation": "blocky"}}],
    },
    "layout": {
        "mode": "free",
        "view": {"s": 1.4, "cx": 800, "cy": 500},
        "panels": [{
            "id": "a", "camera": {"plane": "dorsal"},
            "place": {"x": 0, "y": 0, "w": 1, "h": 1, "z": 0},
            "zoom": 1.5, "rotate": {"yaw": 25, "pitch": 0},
            "slice": {"shape": "sphere", "mode": "bite", "center": [0, -18, 22], "radius": 45},
            "content": {"roles": ["cortex", "voxel"], "hemisphere": "both", "representation": "surface"},
        }],
    },
}


def test_good_spec_validates_and_is_a_fixed_point():
    cfg = spec.validate(GOOD)
    assert spec.validate(cfg) is cfg or spec.validate(cfg)  # re-validate is stable, no raise
    # round-trips through JSON unchanged (figure.json is the on-disk form)
    assert spec.validate(json.loads(json.dumps(GOOD)))["layout"]["view"]["s"] == 1.4


def test_exported_input_slots_validate_and_enforce_count():
    exported = json.loads(json.dumps(GOOD))
    exported["inputs"] = [
        {"slot": 1, "name": "language.nii.gz", "type": "volume"},
        {"slot": 2, "name": "left.func.gii", "type": "surface"},
        {"slot": 3, "name": "values.csv", "type": "parcel"},
    ]
    spec.validate(exported)
    spec.validate_input_count(exported, 3)
    with pytest.raises(ValueError, match="expects 3 input"):
        spec.validate_input_count(exported, 1)

    exported["inputs"][1]["slot"] = 7
    with pytest.raises(ValueError, match=r"inputs\[1\]\.slot"):
        spec.validate(exported)


def test_cli_rejects_wrong_declared_input_count_before_loading_data(tmp_path):
    exported = json.loads(json.dumps(GOOD))
    exported["inputs"] = [
        {"slot": 1, "name": "language.nii.gz", "type": "volume"},
        {"slot": 2, "name": "dmn.nii.gz", "type": "volume"},
    ]
    recipe = tmp_path / "figure.json"
    recipe.write_text(json.dumps(exported))
    result = subprocess.run(
        [sys.executable, "-m", "comicbrain.core", "render", "only-one.nii.gz",
         "--spec", str(recipe), "-o", str(tmp_path / "out.png")],
        capture_output=True, text=True,
    )
    assert result.returncode == 2
    assert "expects 2 input(s)" in result.stderr and "received 1" in result.stderr


def test_python_render_spec_binds_declared_slots_in_order_without_rewriting_paths():
    exported = json.loads(json.dumps(GOOD))
    exported["inputs"] = [
        {"slot": 1, "name": "language.nii.gz", "type": "volume"},
        {"slot": 2, "name": "dmn.nii.gz", "type": "volume"},
    ]

    class StubSession:
        def render(self, nifti, out, **kwargs):
            self.nifti, self.kwargs = nifti, kwargs
            return b"\x89PNG\r\n\x1a\n", None

    session = StubSession()
    figure = cb.render_spec(exported, ["replacement-a.nii.gz", "replacement-b.nii.gz"],
                            session=session, colorbar=False)
    assert session.nifti == ["replacement-a.nii.gz", "replacement-b.nii.gz"]
    assert figure.png.startswith(b"\x89PNG")

    with pytest.raises(ValueError, match="expects 2 input"):
        cb.render_spec(exported, ["only-one.nii.gz"], session=session)


def test_paired_category_lists_and_anatomy_hemisphere_validate():
    paired = json.loads(json.dumps(GOOD))
    paired["layout"]["panels"][0]["content"] = {
        "roles": ["cortex", "anatomy", "voxel"],
        "hemisphere": "lh",
        "anatomyHemisphere": "rh",
        "anatomyCategories": ["subcort_r", "cereb_r", "brainstem"],
        "voxelCategories": ["lh_cortex", "subcort_r", "cereb_r", "brainstem"],
    }
    assert spec.validate(paired)


def test_existing_copycli_spec_still_validates():
    # the spec tests/test_free_canvas.py emits via Copy-CLI (pre-M2/M3 shape) must still pass.
    p = ROOT / "tests" / "shots" / "free_spec.json"
    if not p.exists():
        pytest.skip("free_spec.json not generated (run test_free_canvas.py first)")
    spec.validate(json.loads(p.read_text()))


@pytest.mark.parametrize("mutate, frag", [
    (lambda s: {**s, "template": {"kind": "bogus"}}, "template.kind"),
    (lambda s: {**s, "style": {**s["style"], "clim": [8, 1]}}, "clim"),
    (lambda s: {**s, "style": {**s["style"], "voxel": {"representation": "blobby"}}}, "representation"),
    (lambda s: {**s, "style": {**s["style"], "voxel": {"subcortexRepresentation": "surface"}}}, "subcortexRepresentation"),
    (lambda s: {**s, "style": {**s["style"], "outline": {"sulci": "central"}}}, "outline.sulci"),
    (lambda s: {**s, "style": {**s["style"], "outline": {"stroke": "wobbly"}}}, "outline.stroke"),
    (lambda s: {**s, "layout": {**s["layout"], "panels": [{**s["layout"]["panels"][0],
        "content": {**s["layout"]["panels"][0]["content"], "anatomyHemisphere": "left"}}]}}, "anatomy hemisphere"),
])
def test_bad_specs_fail_loudly(mutate, frag):
    bad = mutate(json.loads(json.dumps(GOOD)))
    with pytest.raises(ValueError) as e:
        spec.validate(bad)
    assert frag in str(e.value)


def test_none_template_rejects_shell_and_hemisphere_split():
    none = json.loads(json.dumps(GOOD))
    none["template"]["kind"] = "none"   # but panel still has cortex role + (implicitly) shell
    with pytest.raises(ValueError) as e:
        spec.validate(none)
    assert "none" in str(e.value)


if __name__ == "__main__":
    test_good_spec_validates_and_is_a_fixed_point()
    test_none_template_rejects_shell_and_hemisphere_split()
    print("PASS — config round-trip + loud-failure spec validation")


def test_highlight_block_is_validated():
    cfg = json.loads(json.dumps(GOOD))
    cfg["style"]["highlight"] = {"enabled": True, "threshold": None, "color": "#000000", "width": 6,
                                 "opacity": 1, "glow": {"radius": 8, "color": None, "opacity": 0.6}}
    cfg["style"].setdefault("overlays", [{}])
    cfg["style"]["overlays"][0]["highlight"] = {"threshold": 0.5, "glow": {"radius": 0}}
    spec.validate(cfg)
    for path, bad in [(("width",), -1), (("opacity",), 2), (("color",), "black"), (("threshold",), "high"),
                      (("glow", "radius"), -3), (("glow", "opacity"), 1.5), (("glow", "color"), "#12")]:
        broken = json.loads(json.dumps(cfg))
        block = broken["style"]["highlight"]
        for key in path[:-1]:
            block = block[key]
        block[path[-1]] = bad
        with pytest.raises(ValueError, match="highlight"):
            spec.validate(broken)
    broken = json.loads(json.dumps(cfg))
    broken["style"]["overlays"][0]["highlight"]["width"] = 0
    with pytest.raises(ValueError, match=r"overlays\[0\]\.highlight"):
        spec.validate(broken)
