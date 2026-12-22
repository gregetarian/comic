"""cb.render and `comicbrain render` turn the same surface maps and parcel tables into the same
renderer call. Only the renderer is replaced here; test_python_cli_parity.py compares the PNGs."""
import importlib
import inspect
import json

import numpy as np
import pytest

import comicbrain as cb
from comicbrain.core import cli
from comicbrain.parcels import ASEG_SUBCORTEX, region_names, write_value_table

NAMES = region_names("dk68")
TABLE = {name: float(v) for name, v in zip(NAMES, np.sin(np.arange(68) / 5))}
MIXED = {**TABLE, **{s: i / 7 - 1 for i, s in enumerate(ASEG_SUBCORTEX.values())}}


class StubSession:
    template_dir = None

    def render(self, nifti, out, **kwargs):
        self.call = {"nifti": nifti, **kwargs}
        return b"\x89PNG\r\n\x1a\n", None


def python_call(*args, **kwargs):
    session = StubSession()
    cb.render(*args, session=session, **kwargs)
    return session.call


@pytest.fixture
def cli_call(tmp_path, monkeypatch):
    def run(*args):
        got = {}
        monkeypatch.setattr(importlib.import_module("comicbrain.render"), "render_to_png",
                            lambda nifti, out, **kw: got.update(nifti=nifti, **kw))
        cli(["render", *map(str, args), "-o", str(tmp_path / "x.png")])
        return got
    return run


@pytest.fixture
def csv(tmp_path):
    return write_value_table(TABLE, tmp_path / "values.csv")


def assert_same(python, command):
    """Every argument that reaches the renderer, with a lone volume and a list of one alike."""
    def volumes(call):
        return call["nifti"] if isinstance(call["nifti"], list) else [call["nifti"]]
    assert volumes(python) == volumes(command)
    for key in ("layout", "style", "threshold", "cmap", "names", "width", "height", "scale", "crop", "colorbar",
                "background", "background_alpha", "classify", "include_subcortical"):
        assert python[key] == command[key], key
    assert len(python["surface_maps"]) == len(command["surface_maps"])
    for a, b in zip(python["surface_maps"], command["surface_maps"]):
        assert a.keys() == b.keys()
        for key in a:
            np.testing.assert_array_equal(a[key], b[key])


def test_parcel_table_gets_the_cli_defaults(cli_call, csv):
    call = python_call(parcel_values=csv, parcel_atlas="dk68")
    assert_same(call, cli_call("--parcel-values", csv, "--parcel-atlas", "dk68"))
    assert call["style"]["parcellation"] == {"enabled": True, "atlas": "dk68"}
    assert call["style"]["voxel"]["surfaceBase"] == "#cccccc"
    assert call["style"]["threshold"] == 1e-9 and call["threshold"] == [1e-9]


def test_table_with_subcortex_gets_the_diverging_default(cli_call, tmp_path):
    csv = write_value_table(MIXED, tmp_path / "mixed.csv")
    call = python_call(parcel_values=csv, parcel_atlas="dk68")
    assert_same(call, cli_call("--parcel-values", csv, "--parcel-atlas", "dk68"))
    assert call["cmap"] == "RdBu_r" and call["style"]["gamma"] == 1


@pytest.mark.parametrize("keywords, flags", [
    ({"threshold": 0}, ["--threshold", "0"]),                   # an explicit 0 is not the default
    ({"threshold": 0.5, "cmap": "RdBu_r", "clim": [-1, 1], "gamma": 1},
     ["--threshold", "0.5", "--cmap", "RdBu_r", "--clim", "-1,1", "--gamma", "1"]),
    ({"cmap": "auto"}, ["--cmap", "auto"]),
    ({"style": {"parcellation": {"atlas": "schaefer100_7"}}}, ["--borders", "schaefer100_7"]),
    ({"style": {"voxel": {"surfaceBase": "#eeeeee"}}}, ["--surface-base", "#eeeeee"]),
])
def test_options_override_the_parcel_defaults_alike(cli_call, csv, keywords, flags):
    assert_same(python_call(parcel_values=csv, parcel_atlas="dk68", **keywords),
                cli_call("--parcel-values", csv, "--parcel-atlas", "dk68", *flags))


def test_a_style_preset_keeps_its_threshold_alike(cli_call, csv, tmp_path):
    style = {"threshold": 0.4, "voxel": {"clusterMin": 5}}
    preset = tmp_path / "style.json"
    preset.write_text(json.dumps(style))
    assert_same(python_call(parcel_values=csv, parcel_atlas="dk68", style=style),
                cli_call("--parcel-values", csv, "--parcel-atlas", "dk68", "--style", preset))


def test_surface_maps_alone_and_beside_other_inputs(cli_call, csv):
    call = python_call(surface_maps={"lh": "lh.a.mgh", "rh": "rh.a.mgh", "name": "A"})
    assert_same(call, cli_call("--surface-map", "lh=lh.a.mgh,rh=rh.a.mgh,name=A"))
    assert "parcellation" not in call["style"] and call["threshold"] == [0]
    assert_same(python_call(["v.nii.gz", "map.dscalar.nii"], surface_maps=[{"lh": "a.gii"}, {"cifti": "b.dscalar.nii"}],
                            parcel_values=csv, parcel_atlas="dk68", names=list("abcde")),
                cli_call("v.nii.gz", "map.dscalar.nii", "--surface-map", "lh=a.gii", "--surface-map",
                         "cifti=b.dscalar.nii", "--parcel-values", csv, "--parcel-atlas", "dk68",
                         "--names", "a,b,c,d,e"))


def test_a_dict_or_series_is_the_table(csv):
    want = python_call(parcel_values=csv, parcel_atlas="dk68")
    got = python_call(parcel_values=TABLE, parcel_atlas="dk68")
    assert got["surface_maps"][0]["name"] == "parcels" and want["surface_maps"][0]["name"] == "values"
    for hemi in ("lh", "rh"):
        np.testing.assert_array_equal(got["surface_maps"][0][hemi], want["surface_maps"][0][hemi])
    pd = pytest.importorskip("pandas")
    got = python_call(parcel_values=pd.Series(TABLE, name="beta"), parcel_atlas="dk68")
    assert got["surface_maps"][0]["name"] == "beta"
    np.testing.assert_array_equal(got["surface_maps"][0]["lh"], want["surface_maps"][0]["lh"])
    twice = pd.Series([1.0, 2.0], index=["lh_insula", "lh_insula"])
    with pytest.raises(ValueError, match="more than once"):
        python_call(parcel_values=twice, parcel_atlas="dk68")


def test_missing_regions_need_allow_missing():
    partial = {k: v for k, v in MIXED.items() if k != "lh_insula"}
    with pytest.raises(ValueError, match="allow_missing=True"):
        python_call(parcel_values=partial, parcel_atlas="dk68")
    assert python_call(parcel_values=partial, parcel_atlas="dk68", allow_missing=True)["cmap"] == "RdBu_r"


@pytest.mark.parametrize("keywords, message", [
    ({}, "needs a map"),
    ({"parcel_values": TABLE}, "needs parcel_atlas"),
    ({"parcel_atlas": "dk68", "surface_maps": {"lh": "a.gii"}}, "needs parcel_values"),
    ({"parcel_values": [1.0] * 68, "parcel_atlas": "dk68"}, "dict or pandas Series"),
    ({"parcel_values": {}, "parcel_atlas": "dk68"}, "empty"),
    ({"surface_maps": "lh.a.mgh"}, "surface_maps takes"),
    ({"surface_maps": {"left": "a.gii"}}, "needs lh or rh"),
    ({"surface_maps": {"lh": "a.gii", "cifti": "b.dscalar.nii"}}, "both hemispheres"),
])
def test_malformed_inputs_are_refused(keywords, message):
    with pytest.raises(ValueError, match=message):
        python_call(**keywords)


def test_volume_calls_are_unchanged():
    assert inspect.signature(cb.render).parameters["threshold"].default == 0
    call = python_call("v.nii.gz", style={"gamma": 1})
    assert call["style"] == {"gamma": 1, "colormap": "YlGnBu", "threshold": 0, "voxel": {"clusterMin": 0},
                             "overlays": [{}]}
    assert call["threshold"] == 0 and call["surface_maps"] == []
