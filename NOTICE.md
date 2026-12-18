# Third-party notices

The MIT licence in [LICENSE](LICENSE) covers Comicbrain's original source code. The repository
also contains third-party software and data. Those materials remain under the terms of
their respective copyright holders and are not relicensed by Comicbrain.

This file records the provenance known for the assets distributed in the repository. It
is an attribution and packaging record, not legal advice.

## Anatomical template assets

### FreeSurfer fsaverage

The cortical surfaces, cortical sampling arrays, segmentation-derived classifications and
internal anatomical meshes under `comicbrain/web/data/` are derived from the FreeSurfer
fsaverage distribution. The meshes in `comicbrain/web/data/subcortical/` (subcortical structures,
brainstem, cerebellum and ventral diencephalon) are built from fsaverage's aseg segmentation.

- Source: [FreeSurfer](https://surfer.nmr.mgh.harvard.edu/)
- Terms: [FreeSurfer Software License Agreement, version 1.0](https://surfer.nmr.mgh.harvard.edu/fswiki/FreeSurferSoftwareLicense)
- Copyright: The General Hospital Corporation, Boston, Massachusetts, USA

These assets are group-template anatomy and are not subject-specific reconstructions.

### ICBM 152 nonlinear atlas 2009c

`comicbrain/web/data/anat_uint8.bin.gz` is derived from the 1 mm ICBM 2009c nonlinear
asymmetric T1 template distributed with AFNI. Comicbrain stores a quantised, pial-masked form
for rendering exposed cut faces.

- Source: [ICBM 152 nonlinear atlases, 2009](https://nist.mni.mcgill.ca/icbm-152-nonlinear-atlases-2009/)
- Copyright: 1993-2004 Louis Collins, McConnell Brain Imaging Centre, Montreal
  Neurological Institute, McGill University
- Terms: use, copying, modification and distribution are permitted without fee provided
  that the upstream copyright notice appears in copies; the material is provided without
  warranty.

### HCP fs_LR 32k surface

`comicbrain/web/data/fslr32k/` holds the fs_LR 32k group-average midthickness surface for each
hemisphere, plus two inflated display surfaces that Comicbrain derives from it by smoothing.

- Source: [TemplateFlow `tpl-fsLR`](https://www.templateflow.org/), files
  `tpl-fsLR_den-32k_hemi-{L,R}_midthickness.surf.gii` (checksums pinned in `comicbrain/fslr.py`)
- Origin: [HCP Pipelines standard mesh atlases](https://github.com/Washington-University/HCPpipelines/tree/master/global/templates)
- Copyright: 2011-2021 The Human Connectome Project and The Connectome Coordination Facility
- Licence: HCP Pipelines licence (BSD-style), retained in `licenses/HCP-Pipelines-LICENSE.txt`
- Citations: Van Essen et al. (2012), *Cerebral Cortex*, 22, 2241-2262; Glasser et al.
  (2013), *NeuroImage*, 80, 105-124

## Atlas and demonstration data

### Desikan–Killiany DK68

The bundled `comicbrain/web/data/parcels/dk68.json` label vector is derived from the
`aparc_fsa5.csv` fsaverage5 Desikan–Killiany mapping distributed by the ENIGMA Toolbox.
Comicbrain expands the 10,242-vertex labels to its ico7 fsaverage mesh by nearest-neighbour
assignment without changing parcel identities.

- Source: [MICA-MNI/ENIGMA](https://github.com/MICA-MNI/ENIGMA)
- ENIGMA licence: BSD 3-Clause
- Underlying atlas: FreeSurfer `aparc` / Desikan–Killiany
- Citation: Desikan et al. (2006), *NeuroImage*, 31(3), 968–980
- FreeSurfer terms: [FreeSurfer Software License Agreement](https://surfer.nmr.mgh.harvard.edu/fswiki/FreeSurferSoftwareLicense)

The ENIGMA BSD 3-Clause text is retained in `licenses/ENIGMA-BSD-3-Clause.txt`.

### Schaefer parcellations

The bundled Schaefer 2018 fsaverage parcellations under
`comicbrain/web/data/parcels/schaefer*` come from the Computational Brain Imaging Group (CBIG),
pinned to `v0.14.3-Update_Yeo2011_Schaefer2018_labelname`.

- Source: [ThomasYeoLab/CBIG](https://github.com/ThomasYeoLab/CBIG)
- Licence: MIT
- Citation: Schaefer et al. (2018), *Cerebral Cortex*, 28, 3095-3114

FreeSurfer, Yeo and HCP-MMP atlases that have different terms are fetched from a user's
own installation and are deliberately excluded from this repository. The landmark mask below
keeps four labels of the Destrieux atlas (three sulci and the insula) and no parcellation.

### Landmark sulci (Destrieux)

`comicbrain/web/data/landmarks/` marks, for each vertex of the fsaverage and fs_LR 32k meshes,
whether it lies in the central sulcus, the lateral fissure, the circular sulcus of the insula or
the insula itself, so that a very inflated surface can draw lines along those sulci only. The
labels are taken from the Destrieux sulcal and gyral atlas on fsaverage and transferred to fs_LR
32k by nearest neighbour on TemplateFlow's fs_LR sphere registered to fsaverage.

- Source: [TemplateFlow](https://www.templateflow.org/) `tpl-fsaverage` and `tpl-fsLR`, files
  and checksums pinned in `comicbrain/landmarks.py`
- Underlying atlas: FreeSurfer `aparc.a2009s` / Destrieux 2009
- Citation: Destrieux et al. (2010), *NeuroImage*, 53(1), 1-15
- FreeSurfer terms: [FreeSurfer Software License Agreement](https://surfer.nmr.mgh.harvard.edu/fswiki/FreeSurferSoftwareLicense)

### Neurosynth demonstration maps

The four demonstration NIfTI files in `comicbrain/web/data/defaults/` are Neurosynth
association maps for faces, addiction, default network and language.

- Source: [Neurosynth](https://neurosynth.org/)
- Data terms: [Open Database License](https://github.com/neurosynth/neurosynth-data)
- Citation: Yarkoni et al. (2011), *Nature Methods*, 8, 665-670

### Example model output and simulated field

`examples/hc001_1014/` holds one value per region for 1,014 regions (Schaefer 1000 parcels and
14 subcortical structures): the change in firing rate, in hertz, between two conditions in a
FastDMF dynamic mean-field model. It is model output supplied by the author as a display example
and contains no imaging data.

`examples/paper/fig2_eigenfield_03.csv`, the field shown in the manuscript's Figure 3, is
simulated data with no biological interpretation.

### Comic-style graphics

The images in `comicbrain/web/kapow/` (the viewer's optional Kapow decorations) are
royalty-free graphics that need no licence for redistribution.

## Vendored browser software and fonts

### Three.js

The Three.js r170 module and selected loaders under `comicbrain/web/vendor/three/0.170.0/`
are distributed under the MIT licence.

- Source: [mrdoob/three.js](https://github.com/mrdoob/three.js)
- Copyright: 2010-2024 Three.js authors

### gifenc

`comicbrain/web/vendor/gifenc/gifenc.esm.js` is from gifenc and is distributed under the MIT
licence.

- Source: [mattdesl/gifenc](https://github.com/mattdesl/gifenc)
- Copyright: 2017 Matt DesLauriers

### Computer Modern Unicode

`comicbrain/web/vendor/cm-fonts/cmunrm.woff` is the CMU Serif Roman web font obtained from
`aaaakshat/cm-web-fonts`. The example figure scripts also use four unmodified faces from the same
source in `examples/fonts/` (CMU Serif Bold and Italic, CMU Typewriter Text and its bold), with
the licence text in `examples/fonts/OFL.txt`. Computer Modern Unicode is distributed under the
SIL Open Font License 1.1.

- Source: [aaaakshat/cm-web-fonts](https://github.com/aaaakshat/cm-web-fonts)
- Upstream project: [Computer Modern Unicode](https://cm-unicode.sourceforge.io/)
- Copyright: 2003-2009 Andrey V. Panov
- Licence: [SIL Open Font License 1.1](https://openfontlicense.org/)

### NiBabel browser wheel

`comicbrain/web/data/nibabel-5.4.2-py3-none-any.whl` is an unmodified NiBabel wheel used by
the Pyodide browser pipeline. NiBabel is MIT licensed; the wheel contains its full
copyright and third-party notices.

- Source: [nipy/nibabel](https://github.com/nipy/nibabel)
- Licence: MIT, with additional notices embedded in the wheel

### Colormap lookup tables

`comicbrain/web/data/colormaps.json` contains sampled lookup tables for continuous Matplotlib
colormaps, exported through the `cmap` Python package. The tables retain the provenance
and terms of their upstream collections.

- Source library: [pyapp-kit/cmap](https://github.com/pyapp-kit/cmap)
- Primary collection: [Matplotlib colormaps](https://matplotlib.org/stable/users/explain/colors/colormaps.html)
- Matplotlib licence: [Matplotlib licence](https://matplotlib.org/stable/project/license.html)

## MIT licence text for vendored MIT components

Permission is hereby granted, free of charge, to any person obtaining a copy of the
software and associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
