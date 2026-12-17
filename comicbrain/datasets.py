"""Example maps bundled with Comicbrain, so a first figure needs no data of your own."""
from pathlib import Path

_DEFAULTS = Path(__file__).resolve().parent / "web" / "data" / "defaults"

# Neurosynth association maps (z values, MNI152 space; Yarkoni et al., 2011, Nature Methods 8,
# 665-670; Open Database License, see NOTICE.md), the same four the viewer's Demo button loads.
EXAMPLE_MAPS = ("language", "faces", "default_network", "addiction")


def example_map(name="language"):
    """Path to a bundled example NIfTI volume: one of 'language', 'faces', 'default_network' or
    'addiction'.

    >>> import comicbrain as cb
    >>> cb.render(cb.example_map("language"), out="language.png")  # doctest: +SKIP
    """
    if name not in EXAMPLE_MAPS:
        raise ValueError(f"unknown example map {name!r}; choose one of: {', '.join(EXAMPLE_MAPS)}")
    return str(_DEFAULTS / f"{name}.nii.gz")
