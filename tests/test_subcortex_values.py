"""Cortex + subcortex parcel tables: one vector of Schaefer-1000 parcels + 14 aseg structures,
painted on one colour scale (names, completeness, limits, and subcortical colours)."""
import json
from pathlib import Path

import numpy as np
import pytest

from comicbrain import parcels as P
from comicbrain import pipeline

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "comicbrain" / "web" / "data"
EXAMPLE = ROOT / "examples" / "parcels_1014"
ATLAS = "schaefer1000_7"


def _example():
    values = np.loadtxt(EXAMPLE / "simulated_values.txt")                 # (1014,)
    names = (EXAMPLE / "model_order_names.txt").read_text().split()          # (1014,)
    return values, names


def _table():
    values, names = _example()
    return P.model_vector_to_table(values, names, ATLAS)


def test_all_1014_example_names_match():
    values, names = _example()
    table = _table()
    assert len(table) == 1014
    maps, sub = P.table_to_maps(table, ATLAS, DATA / "parcels")
    assert sorted(sub) == sorted(P.ASEG_SUBCORTEX.values())
    assert sub["L-Thalamus"] == values[0] and sub["L-Accumbens"] == values[6]
    assert sub["R-Thalamus"] == values[7] and sub["R-Accumbens"] == values[13]
    # Every cortical vertex carries its parcel's value; Schaefer names pass through unchanged.
    meta = json.loads((DATA / "parcels" / f"{ATLAS}.json").read_text())
    assert set(names[14:]) == set(meta["names"])
    painted = np.concatenate([maps["lh"], maps["rh"]])
    assert np.isin(np.unique(painted[painted != 0]), values[14:].astype(np.float32)).all()


def test_freesurfer_lut_names_are_accepted():
    cortex, sub = P.split_subcortex({"Left-Thalamus-Proper": 1.0, "Right-Thalamus": 2.0,
                                     "Left-Accumbens-area": 3.0, "R-Caudate": 4.0, "7Networks_LH_Vis_1": 5.0})
    assert sub == {"L-Thalamus": 1.0, "R-Thalamus": 2.0, "L-Accumbens": 3.0, "R-Caudate": 4.0}
    assert cortex == {"7Networks_LH_Vis_1": 5.0}
    with pytest.raises(ValueError, match="twice"):
        P.split_subcortex({"Left-Thalamus": 1.0, "L-Thalamus": 2.0})


def test_unmatched_name_is_an_error():
    values, names = _example()
    bad = list(names)
    bad[20] = "7Networks_LH_Vis_9999"
    with pytest.raises(ValueError, match="not in schaefer1000_7"):
        P.model_vector_to_table(values, bad, ATLAS)
    bad = list(names)
    bad[0] = "7Networks_LH_Subcortex_cereb"
    with pytest.raises(ValueError, match="unknown subcortical code"):
        P.model_vector_to_table(values, bad, ATLAS)
    table = _table()
    table["Left-Thalamus-Typo"] = table.pop("L-Thalamus")
    with pytest.raises(AssertionError, match="not in schaefer1000_7"):
        P.table_to_maps(table, ATLAS, DATA / "parcels")


def test_missing_region_is_an_error_unless_gaps_are_allowed():
    table = _table()
    no_parcel = {k: v for k, v in table.items() if k != "7Networks_RH_Vis_1"}
    with pytest.raises(ValueError, match="1 of 1000 schaefer1000_7 parcels are missing"):
        P.table_to_maps(no_parcel, ATLAS, DATA / "parcels")
    no_structure = {k: v for k, v in table.items() if k != "R-Amygdala"}
    with pytest.raises(ValueError, match="R-Amygdala"):
        P.table_to_maps(no_structure, ATLAS, DATA / "parcels")
    maps, sub = P.table_to_maps(no_structure, ATLAS, DATA / "parcels", allow_missing=True)
    assert len(sub) == 13
    P.table_to_maps(no_parcel, ATLAS, DATA / "parcels", allow_missing=True)


def test_cerebellum_brainstem_and_ventral_dc_rows_are_optional():
    table = _table()
    extra = {"Left-Cerebellum-Cortex": 1.5, "Right-Cerebellum-Cortex": -1.5, "Brain-Stem": 0.5,
             "Left-VentralDC": 2.0, "R-VentralDC": -2.0}
    maps, sub = P.table_to_maps({**table, **extra}, ATLAS, DATA / "parcels")
    assert {k: sub[k] for k in P.ASEG_EXTRA.values()} == {
        "L-Cerebellum": 1.5, "R-Cerebellum": -1.5, "Brainstem": 0.5, "L-VentralDC": 2.0, "R-VentralDC": -2.0}
    maps, sub = P.table_to_maps({**table, "L-VentralDC": 1.0}, ATLAS, DATA / "parcels")
    assert len(sub) == 15
    # On their own the extra rows colour their meshes without making the table a complete
    # whole-brain vector, so absent parcels stay unpainted as in any parcel table.
    some = {k: v for k, v in table.items() if k.startswith("7Networks_LH_Vis_")}
    maps, sub = P.table_to_maps({**some, "Left-Cerebellum-Cortex": 3.0}, ATLAS, DATA / "parcels")
    assert sub == {"L-Cerebellum": 3.0}
    assert (maps["lh"] != 0).any() and not (maps["rh"] != 0).any()
    # They do not stand in for a missing core structure.
    no_structure = {k: v for k, v in {**table, **extra}.items() if k != "R-Amygdala"}
    with pytest.raises(ValueError, match="1 of 14 subcortical structures"):
        P.table_to_maps(no_structure, ATLAS, DATA / "parcels")


def test_freesurfer_lut_names_of_the_extra_rows():
    for name, structure in [("Left-Cerebellum-Cortex", "L-Cerebellum"), ("Left-Cerebellum", "L-Cerebellum"),
                            ("L-Cerebellum", "L-Cerebellum"), ("Right-Cerebellum-Cortex", "R-Cerebellum"),
                            ("Brain-Stem", "Brainstem"), ("Brainstem", "Brainstem"),
                            ("Left-VentralDC", "L-VentralDC"), ("Right-VentralDC", "R-VentralDC")]:
        assert P.split_subcortex({name: 1.0}) == ({}, {structure: 1.0})
    with pytest.raises(ValueError, match="twice"):
        P.split_subcortex({"Left-Cerebellum-Cortex": 1.0, "L-Cerebellum": 2.0})


def test_browser_reader_knows_the_same_names():
    """parcel-values.js mirrors SUBCORTEX_NAMES and STRUCTURE_ROWS; compare them key by key."""
    import shutil
    import subprocess
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    js = ROOT / "comicbrain" / "web" / "core" / "parcel-values.js"
    out = subprocess.run([node, "--input-type=module", "-e",
                          f"import {{ SUBCORTEX_NAMES, STRUCTURE_ROWS }} from {json.dumps(js.as_uri())};"
                          "console.log(JSON.stringify([SUBCORTEX_NAMES, STRUCTURE_ROWS]));"],
                         capture_output=True, text=True, check=True)
    assert json.loads(out.stdout) == [P.SUBCORTEX_NAMES, P.STRUCTURE_ROWS]


def _meta(table):
    pipeline.init_cortex((DATA / "cortex_surface.bin.gz").read_bytes(), (DATA / "cortex_surface.json").read_text())
    maps, sub = P.table_to_maps(table, ATLAS, DATA / "parcels")
    return json.loads(pipeline.process_surface(maps["lh"], maps["rh"], "t", 1e-9, subcortex=sub))


def test_signed_data_get_limits_symmetric_about_zero():
    values, _ = _example()
    meta = _meta(_table())
    assert meta["diverging"] and not meta["negativeOnly"]
    # Scale = the largest |value| over all 1,014 regions, cortex and subcortex alike.
    assert meta["maxAbsValue"] == pytest.approx(np.abs(values).max(), rel=1e-6)
    assert meta["subcortexValues"]["L-Thalamus"] == pytest.approx(values[0])


def test_largest_value_in_the_subcortex_sets_the_scale():
    table = {k: abs(v) for k, v in _table().items()}
    table["R-Putamen"] = 12.5
    meta = _meta(table)
    assert not meta["diverging"] and not meta["negativeOnly"]
    assert meta["maxAbsValue"] == pytest.approx(12.5)
