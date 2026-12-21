# Manuscript Figures 1 to 4

`make_figures.py` rebuilds the manuscript's Figures 1, 2 and 4 from the four Neurosynth maps bundled
with Comicbrain, and Figure 3 from `fig2_eigenfield_03.csv`, a field of 100 parcel values in this
folder. It needs the optional renderer (`python -m pip install -e ".[render]"`, then
`python -m playwright install chromium`) and, for Figure 1's comparison column, Nilearn
(`python -m pip install nilearn`; the manuscript used 0.14.1).

```bash
python examples/paper/make_figures.py --work paper_work
```

The script:

1. writes positive-only copies of the bundled maps to `paper_work/data/` (non-finite, negative and
   sub-2.3 values become zero, so both tools in Figure 1 receive identical inputs);
2. writes the seven recipes in `recipes/` from the panel lists in the script and copies them to
   `paper_work/recipes/`;
3. renders every brain image with a `comicbrain render` command printed in the script, run as
   written in `paper_work/`;
4. lays out `figures/paper_figure1.png` to `figures/paper_figure4.png`, with PDF copies, in
   headless Chromium, with labels in Computer Modern (`examples/fonts`) and legends drawn from the
   same lookup tables and gamma as the renders.

The recipes and the Figure 2B commands set the published line style: uniform 3.5 px fold lines at
an edge threshold of 0.018, with the outer contour as wide as the fold lines. It was the command
line's default when the figures were made; Comicbrain now tapers its fold lines by default.

`--work` keeps the renders, so a second run only lays out the plates again (delete them after
updating Comicbrain, so that they are rendered anew). `--only 1`, `--only 2`, `--only 3` or
`--only 4` builds one figure, and `--scale` sets the PNG resolution (6, the default, is about
560 dpi at the 180 mm plate width).

Headless Chromium draws in software, so a full build takes several minutes; the four-overlay
composition of Figure 2 alone takes about three. The time allowed for each render grows with its
pixel count (`render_timeout_ms` in `comicbrain/render.py`).

Figure 3 shows the field in `fig2_eigenfield_03.csv`: one value per line for the 100 parcels of
Schaefer 100 (17 networks), in the atlas's order with the left hemisphere first. The field is
simulated data with no biological interpretation, and `--field OTHER.csv` replaces it with another
field in the same form. The script checks that the field holds 100 finite, non-zero values (a zero
would take the medial wall's grey) and writes a copy with region names to `paper_work/data/`, which
the commands read; when that copy changes, the three parcel renders are made again. Panel C
outlines the parcels whose values are 0.5 or more in magnitude (`recipes/parcels_highlight.json`,
the `highlight` block of its style), with one line round each group of neighbouring parcels. A matching row
count cannot confirm the order; see
[Plot a Schaefer parcel table](../../docs/publication-figures.md#plot-a-schaefer-parcel-table).

Figure 4 shows the language map at two display thresholds, in the views of Figure 1. Panel A keeps
values of 8 and above, opaque and outlined in black (`recipes/one_threshold.json`). Panel B loads
the map a second time, keeps values of 2.3 and above and draws them at 40% opacity under the first
copy (`recipes/two_thresholds.json`). The thresholds are display choices: the bundled map has no
positive values below 3.4, so the second copy shows the map's whole positive extent.
