# Computer Modern for the example figures

The paper and tutorial figure scripts set their text in Computer Modern: CMU Serif for titles,
labels and legends, and CMU Typewriter for code. The regular serif weight is the copy already
vendored for the colour bars, `comicbrain/web/vendor/cm-fonts/cmunrm.woff`; this folder holds
the other four, unmodified:

| File | Face |
|---|---|
| `cmunbx.woff` | CMU Serif Bold |
| `cmunti.woff` | CMU Serif Italic |
| `cmuntt.woff` | CMU Typewriter Text |
| `cmuntb.woff` | CMU Typewriter Text Bold |

Source: the WOFF builds of the Computer Modern Unicode fonts in
[cm-web-fonts](https://github.com/aaaakshat/cm-web-fonts) (`font/Serif/` and `font/Typewriter/`),
the same source as the vendored regular weight. The fonts are by Andrey V. Panov and the authors
of the original METAFONT fonts, and are distributed under the SIL Open Font License 1.1
(`OFL.txt`, from the CTAN `cm-unicode` package).

`figure_fonts.py` in the parent folder inlines them into each figure page as `@font-face` rules.
