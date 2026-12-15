# Manuscript Figures 1 and 2

`make_figures.py` rebuilds the manuscript's Figures 1 and 2 from the four Neurosynth maps bundled
with Comicbrain. It needs the optional renderer (`python -m pip install -e ".[render]"`, then
`python -m playwright install chromium`) and, for Figure 1's comparison column, Nilearn
(`python -m pip install nilearn`; the manuscript used 0.14.1).

```bash
python examples/paper/make_figures.py --work paper_work
```

The script:

1. writes positive-only copies of the bundled maps to `paper_work/data/` (non-finite, negative and
   sub-2.3 values become zero, so both tools in Figure 1 receive identical inputs);
2. writes the two recipes in `recipes/` from the panel lists at the top of the script and copies
   them to `paper_work/recipes/`;
3. renders every brain image with a `comicbrain render` command printed in the script, run as
   written in `paper_work/`;
4. lays out `figures/paper_figure1.png` and `figures/paper_figure2.png`, with PDF copies, in
   headless Chromium, with labels in Computer Modern (`examples/fonts`) and legends drawn from the
   same lookup tables and gamma as the renders.

`--work` keeps the renders, so a second run only lays out the plates again. `--only 1` or
`--only 2` builds one figure, and `--scale` sets the PNG resolution (6, the default, is about
560 dpi at the 180 mm plate width).

Headless Chromium draws in software, so a full build takes several minutes; the four-overlay
composition of Figure 2 alone takes about three. The time allowed for each render grows with its
pixel count (`render_timeout_ms` in `comicbrain/render.py`).

Figure 3 needs its parcel table, which is not bundled; see
[Reproduce the paper figures](../../docs/publication-figures.md#reproduce-the-paper-figures).
