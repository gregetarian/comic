"""Command-line parsing and the small commands that need no headless browser (CI's required job)."""
import subprocess
import sys
from pathlib import Path

import pytest

import comicbrain as cb
from comicbrain.core import _attach_negative_values, _parse_clim, build_parser, cli


def test_negative_clim_needs_no_equals_sign():
    # argparse alone rejects `--clim -6,6` ("expected one argument"); the CLI attaches the value.
    argv = _attach_negative_values(["render", "map.nii.gz", "--clim", "-6,6", "--orbit", "-90", "-o", "x.png"])
    assert argv == ["render", "map.nii.gz", "--clim=-6,6", "--orbit", "-90", "-o", "x.png"]
    args = build_parser()[0].parse_args(argv)
    assert _parse_clim(args.clim) == [-6.0, 6.0] and args.orbit == -90
    assert _attach_negative_values(["render", "m.nii.gz", "--clim", "0,6"])[-1] == "0,6"


def test_example_maps_are_bundled_and_named():
    for name in cb.EXAMPLE_MAPS:
        assert Path(cb.example_map(name)).is_file()
    with pytest.raises(ValueError, match="language"):
        cb.example_map("not_a_map")
    args = build_parser()[0].parse_args(["render", "--example", "language", "--example", "faces", "-o", "x.png"])
    assert args.example == ["language", "faces"] and args.nifti == []


def test_parcels_names_prints_the_table_keys(capsys):
    cli(["parcels", "names", "dk68"])
    keys = capsys.readouterr().out.split()
    assert len(keys) == 68 and keys[0] == "lh_bankssts" and keys[-1] == "rh_insula"
    with pytest.raises(SystemExit):
        cli(["parcels", "names"])                   # one atlas is required


def test_python_dash_m_runs_the_cli():
    out = subprocess.run([sys.executable, "-m", "comicbrain", "parcels", "names", "dk68"],
                         capture_output=True, text=True, check=True).stdout
    assert out.split()[:2] == ["lh_bankssts", "lh_caudalanteriorcingulate"]
