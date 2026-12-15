# Manuscript Figures 1 to 3

`make_figures.py` rebuilds the manuscript's Figures 1 and 2 from the four Neurosynth maps bundled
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
2. writes the four recipes in `recipes/` from the panel lists at the top of the script and copies
   them to `paper_work/recipes/`;
3. renders every brain image with a `comicbrain render` command printed in the script, run as
   written in `paper_work/`;
4. lays out `figures/paper_figure1.png`, `figures/paper_figure2.png` and `figures/paper_figure3.png`, with
   PDF copies, in
   headless Chromium, with labels in Computer Modern (`examples/fonts`) and legends drawn from the
   same lookup tables and gamma as the renders.

`--work` keeps the renders, so a second run only lays out the plates again (delete them after
updating Comicbrain, so that they are rendered anew). `--only 1`,
`--only 2` or `--only 3` builds one figure, and `--scale` sets the PNG resolution (6, the default, is about
560 dpi at the 180 mm plate width).

Headless Chromium draws in software, so a full build takes several minutes; the four-overlay
composition of Figure 2 alone takes about three. The time allowed for each render grows with its
pixel count (`render_timeout_ms` in `comicbrain/render.py`).

Figure 3 shows the field in `fig2_eigenfield_03.csv`: one value per line for the 100 parcels of
Schaefer 100 (17 networks), in the atlas's order with the left hemisphere first. The field is a
display example with no biological interpretation, and `--field OTHER.csv` replaces it with another
field in the same form. The script checks that the field holds 100 finite, non-zero values (a zero
would take the medial wall's grey) and writes a copy with region names to `paper_work/data/`, which
the commands read; when that copy changes, the two parcel views are rendered again. A matching row
count cannot confirm the order; see
[Plot a Schaefer parcel table](../../docs/publication-figures.md#plot-a-schaefer-parcel-table).
