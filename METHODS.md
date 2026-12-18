# Comicbrain methods

This document describes how Comicbrain turns already-computed neuroimaging results into
figures. It is intended to make the scientific and computational behaviour inspectable
without reproducing every implementation detail. The source code and tests remain the
authoritative specification.

## Scope

Comicbrain is a visualisation tool. It does not estimate statistical models, correct for
multiple comparisons, register images, or convert a 4D time series into a result map.
Thresholds, cluster cut-offs, smoothing and surface projection affect the display only.

The standard template workflow expects 3D volumes in MNI152 space and surface data in
fsaverage or HCP fs_LR 32k correspondence. Custom aligned template bundles and a volume-only mode are
available through the command-line and Python interfaces.

## One processing pipeline and one renderer

Comicbrain has one per-input Python pipeline (`comicbrain/pipeline.py`) and one Three.js renderer
(`comicbrain/web/`). They are used through three interfaces:

| Interface | Processing | Rendering |
|---|---|---|
| Hosted viewer | `pipeline.py` in Pyodide | WebGL in the user's browser |
| `comicbrain open` | `pipeline.py` in Pyodide | WebGL in the user's browser |
| CLI and Python API | `pipeline.py` in CPython | WebGL in headless Chromium |

The browser ships a byte-for-byte copy of `comicbrain/pipeline.py` at
`comicbrain/web/pyodide/pipeline.py`. A test prevents the two files from drifting. Both
processing routes pass geometry arrays and a declarative figure configuration to the
same JavaScript renderer.

The CLI and Python API are not native Python rasterisers. They launch Chromium through
Playwright in headless mode, render the same web application without a visible window,
capture the canvas, and close the browser. Reusing a `RenderSession` avoids starting a
new browser for every figure.

Shared source code keeps geometry, normalisation and display semantics aligned. It does
not guarantee byte-identical PNG files across operating systems, browsers or graphics
backends.

## Inputs

### Volumes

Comicbrain accepts a 3D NIfTI image from a file path, browser upload, in-memory nibabel image,
or an array with an affine through the Python API. Singleton dimensions are removed; a
genuine 4D image is rejected. NaN and infinite values are replaced with zero before
thresholding and colour-limit estimation.

The browser, CLI and public Python figure API use an intensity threshold of zero and a
cluster cut-off of zero unless the user requests otherwise. The lower-level processing
functions retain historical defaults for direct internal calls. Public interfaces pass
their chosen values explicitly.

The hosted template performs a permissive spatial sanity check on the NIfTI shape and
affine. This can identify clear mismatches, but it is not registration and cannot prove
that a map is correctly aligned.

### Surface data

Native fsaverage surface values can be loaded from GIFTI, MGH, MGZ and FreeSurfer
morphometry files. A pair of left- and right-hemisphere files may be supplied, or either
hemisphere may be used alone. Supported lower-resolution icosahedral maps are expanded
onto the bundled fsaverage vertex ordering before rendering.

Maps on the HCP fs_LR 32k mesh (32,492 vertices per hemisphere) are identified by their
vertex count and are not resampled. Each value is assigned to the fs_LR vertex with the same
index and drawn on a bundled copy of that mesh: the fs_LR group-average midthickness surface
in MNI152 space, distributed by TemplateFlow from the HCP Pipelines standard mesh atlases.
Per-hemisphere GIFTI files and CIFTI-2 dense scalar files are read; for CIFTI, the first map
is taken and the cortical brain models are expanded to full vertex arrays. NaN values and
vertices absent from a CIFTI brain model are flagged as carrying no data and are drawn in a
uniform grey, independently of the threshold and colour scale; they do not contribute to the
automatic colour limits. The inflated and very inflated fs_LR display surfaces are produced
by Laplacian smoothing of the midthickness surface (8 and 60 iterations) with rescaling about
the centroid, so they remain in the template's world coordinates.

### Parcel tables

Parcel-wise results are read from CSV or TSV tables. Region names are matched to the
chosen atlas, and unmatched names are errors. A bare vector can be inferred only when its
length identifies one atlas unambiguously. For example, a 400-value vector without names
cannot distinguish the 7-network and 17-network Schaefer atlases, so the browser asks the
user to choose.

A parcel table may also list the 14 FreeSurfer aseg subcortical structures (left and right
thalamus, caudate, putamen, pallidum, hippocampus, amygdala and accumbens), named as in Comicbrain
(`L-Thalamus`) or as in the FreeSurfer colour table (`Left-Thalamus`, `Left-Thalamus-Proper`,
`Left-Accumbens-area`). We paint the rows that name atlas parcels onto the cortex as above and
colour each subcortical mesh uniformly with the colour its value takes on the same colour
scale. Because such a table describes the whole brain model, every parcel and structure must
appear in it unless the caller allows gaps (`--allow-missing-regions`). Rows for the left and
right cerebellar cortex (`Left-Cerebellum-Cortex`), the brainstem (`Brain-Stem`) and the left and
right ventral diencephalon (`Left-VentralDC`) are optional. A cerebellar cortex value colours the
whole cerebellum mesh of that side, which also encloses the cerebellar white matter, and the
ventral diencephalon, meshed from the same fsaverage aseg as the other structures, is drawn only
when the table gives it a value. Ordinary parcel tables
end the colour scale at the 99th percentile of painted vertex values; for a table with
subcortical rows we end it at m, the largest absolute value among all regions, so that no
region is clipped. With the default colormap for such tables (the diverging RdBu_r, white at zero) and linear colour spacing
(gamma 1), signed data use the full map from −m to +m with zero at its neutral midpoint, and
data without negative values use its upper half from 0 to m; in both cases a given value takes
the same colour. An explicit `[vmin, vmax]` replaces these limits and maps linearly across the
whole colormap. We draw each structure flat and unlit, as we draw cortical parcels, and darken
it only where its surface turns edge-on to the viewer, so that touching structures with similar
values stay separable.

## Bundled anatomical template

The standard template combines:

- fsaverage pial and white cortical surfaces, plus inflated and very inflated display meshes
  generated by Laplacian smoothing of the pial geometry (30 and 300 iterations, rescaled
  about the centroid); the very inflated mesh has the shape of the fs_LR one, as measured by
  the ratio of surface area to volume^(2/3), which agrees to 1%;
- cortical, subcortical, cerebellar and brainstem classifications derived from a
  FreeSurfer segmentation;
- internal anatomical meshes;
- a 1 mm ICBM 2009c nonlinear asymmetric T1 volume for exposed cut faces; and
- an explicit MNI305-to-MNI152 affine used for the bundled surface geometry.

These assets are group templates, not participant anatomy. A template manifest records
the coordinate space, available surfaces and transform identity. Alignment quality checks
compare the cortical surface with the anatomical footprint and reject bundles that exceed
the configured tolerance.

Custom bundles must provide mutually aligned surfaces, anatomy, segmentation and maps.
In volume-only mode Comicbrain omits the anatomical shell and renders a volume in its own world
coordinates.

## Volume processing

### Thresholding and clusters

At load time, values with absolute magnitude below the load threshold are set to zero.
Positive and negative components are labelled separately using 26-neighbour connectivity,
and each retained voxel stores the size of its component.

Live threshold controls hide prepared geometry. They do not relabel components, so cluster
sizes always refer to connectivity at the load threshold. This makes interaction fast but
means that raising the live threshold is not equivalent to recomputing clusters at the new
threshold. New figure recipes save this processing threshold per input, independently of
the display threshold. CLI and Python replay use the saved processing value. Explicit
`--processing-threshold` changes request recomputation; recipes without this metadata
fall back to their effective display threshold.

### Anatomical classification

Retained voxel centres are transformed from the input affine into the bundled segmentation
grid. Segmentation labels assign voxels to left or right cortex, subcortex, cerebellum or
brainstem. Unclassified retained voxels are omitted in template mode. Volume-only mode
places all retained voxels in a single category instead.

### Blocky geometry

The blocky representation emits only voxel faces exposed to the background. Integer
NIfTI indices denote voxel centres: a voxel at index `i` spans `i − 0.5` to `i + 0.5`
along that axis before the full affine is applied. Adjacent retained voxels share no
internal face. Vertices carry world coordinates, statistical values and component sizes,
allowing display thresholds and colours to change without remeshing.

### Smooth geometry

The smooth representation builds an occupancy field, applies Gaussian smoothing and uses
marching cubes to extract an isosurface. Statistical values and cluster sizes are sampled
back onto its vertices. Sparse maps target a fine grid; dense maps are adaptively coarsened
under a memory budget to avoid creating impractically large browser arrays. Grid-to-world
coordinates account for the actual resampled grid shape so positions and sampled values
remain aligned. Smoothing follows the voxel-grid axes and need not be isotropic in world
space for a sheared affine.

An optional size-preserving smoothing pass can further round the displayed surface. This
changes only display geometry, not the source data.

### Colour along the line of sight

Vertices of the smooth surface lie at the edge of each blob, where values are close to the
threshold, so colouring by the values sampled there gives pale blobs. By default
(`voxel.colorBy: "peak"`), each vertex of blocky or smooth geometry takes instead the
largest value along the line of sight within its own blob. The vertex shader steps from
the vertex away from the viewer through the retained two-channel volume (thresholded
values and component sizes, the grid that Cut map samples) and keeps the largest
sign-adjusted value while the samples stay above the display threshold and the cluster
minimum. Steps are half the smallest voxel edge, lengthened for very large grids so that
the volume's diagonal takes at most 600 steps. The march may travel up to 1.5 voxel edges
before entering the blob, because the smoothed surface can sit just outside the retained
voxels, and it stops where it leaves the blob or meets a cut, so a stronger blob behind a
weaker one does not change the weaker blob's colour. A vertex whose march never enters the
blob keeps its own value. The values are interpolated across each triangle (the meshes
have edges of about one voxel) and mapped to colours per pixel, so the cost depends on the
number of vertices, not on the size of the image. The result matches a maximum-intensity
projection where blobs do not overlap along the line of sight; where they do, the nearest
blob hides the others. `colorBy: "surface"` keeps the per-vertex values. Peak colouring
changes colours only, not geometry, thresholds or cluster membership.

## Surface projection and atlas boundaries

Volume-to-surface mode samples the source volume at corresponding positions between the
pial and white surfaces. It averages six trilinearly interpolated samples from the
thresholded volume, including zero values introduced during loading. This is a visual
projection, not a surface-based statistical analysis. Values classified as subcortical,
cerebellar or brainstem remain volumetric because they have no corresponding cortical sheet.

Native surface data bypass volume classification and meshing. Values are staged directly
on the chosen cortical surface. The panel may display pial, white, inflated or very inflated geometry
without changing the value ordering.

Bundled Schaefer and Desikan-Killiany (DK68) labels are stored per fsaverage vertex. Atlas boundaries are rendered
from a signed geodesic distance field rather than as fixed mesh edges, which keeps their
apparent width approximately constant as the panel is zoomed or the cortical surface is
changed. The atlas label set can also mask medial-wall vertices.

## Cut planes and cut overlays

A panel may apply a plane, spherical bite or cubic bite to the cortical shell, internal
anatomy and volumetric overlays. When Cut MRI is enabled, the exposed plane samples the
bundled 1 mm template anatomy and clips it to the displayed pial footprint. The cap is
visible only from the cut side and participates in the depth buffer.

For Cut map, the processing pipeline retains a cropped two-channel volume containing the
source statistical values and component sizes with its affine. The renderer samples that
grid on the cut face using nearest or linear interpolation. A configurable slab selects
the maximum-absolute value around the plane when slab sampling is enabled. The overlay
therefore comes from the source grid, not from colours copied from the display mesh.

## Colour and rendering

Colormaps are stored as 256-entry sRGB lookup tables. JavaScript is the single authority
for mapping values to colours in the browser, headless output and colour bars. Automatic
mode chooses sequential or diverging normalisation from the data unless the user supplies
explicit limits or a mode. PNG and SVG legends share the JavaScript sampling model,
including gamma, sign selection, threshold gaps and explicit bounds.

The renderer draws the cortical shell, internal anatomy, statistical geometry, surface
values, atlas boundaries and cut caps in WebGL. Statistical voxels are opaque and write
depth at an opacity of 1. Lower opacity allows genuine transparency but gives up exact
front-to-back sorting where translucent overlays intersect. A translucent overlay writes no
depth and is drawn before the glass cortex and subcortex, which write depth and then shade it
as they shade an opaque overlay; drawn after them, each part of it behind their surfaces would
fail the depth test. Both faces of a translucent blob are drawn, so at opacity a it covers
1 - (1 - a)^2 of what lies behind it: 64% at an opacity of 0.4.

Screen-space passes draw cortical folds, anatomical lines, voxel edges and the outer
silhouette. These line sets can be styled independently. A cortical fold line follows a
depth step, a jump in depth between neighbouring pixels where one part of the surface hides
another. A line starts only where the jump stands out from the slope around it, at more than
twice the depth step between the next pair of pixels on either side, and only along a run of
such jumps about five pixels longer than the line is wide; it then continues through weaker
steps. Across a steep but smooth slope seen nearly edge-on the depth changes by similar
amounts at every pixel, so such a slope can only extend a line that starts elsewhere. A
cortical line lies on the surface nearest the viewer, so it is drawn over any blob behind
that surface, including a blob seen through the glass cortex. A blob hides the line only
where it lies more than 3 mm in front of the surface, about the thickness of the cortical
ribbon: the threshold surface of a smoothed map extends a millimetre or two beyond the grey
matter that holds it, and the template surface and the volume do not agree to the
millimetre. The `outline.overVoxelOpacity` setting sets the strength of a line under a blob
in front (0 by default, which hides it). A blob's own outline is hidden where another
overlay lies in front of it. Translucent overlays are left out of this test, so an opaque
overlay inside a translucent one keeps its outline: one map loaded twice, at a strict
threshold with an outline and at a lenient threshold with an opacity below 1, shows the
values between the two thresholds around the outlined regions. The optional depth veil fades
deeper voxels towards a selected colour without changing their source values.

On a very inflated surface the sulci are opened out into shallow valleys, so the cortical
lines follow the sulcal fundi. Each vertex's sulcal depth is the distance it moved outward
along its normal between the folded surface and the very inflated one; we smooth it with a
2 mm Gaussian and take its gradient along the surface. In screen space a fundus is a ridge of
this depth. The eigenvector of the matrix of its second derivatives with the most negative
eigenvalue points across the ridge, and a line point is placed where the slope along that
direction changes sign, between neighbouring pixels. A line starts only where the sulcus is
at least 1 mm deep and sharply curved across, continues through shallower stretches, and is
not drawn on the medial wall. By default the surface keeps two landmarks besides its outline:
the central sulcus and the lateral (Sylvian) fissure, which here includes the circular sulcus
of the insula. Their vertices come from the Destrieux sulcal and gyral labels on fsaverage
(Destrieux et al., 2010), transferred to fs_LR 32k by nearest neighbour on TemplateFlow's
fs_LR sphere registered to fsaverage. Fundi are drawn only in these sulci. Depth steps, where
one part of the surface hides another, are drawn in them, over the insula (the edges of the
frontal and temporal lobes that close over it) and within 3 mm of either label, measured
along the very inflated surface, so that a step lying just outside a label keeps its line.
Elsewhere on the surface neither fundi nor depth steps are drawn, except where one hemisphere
meets the other; `outline.sulci: "all"` draws every sulcus.

A step left undrawn can still hide an atlas boundary. At the intraparietal sulcus, for
example, one bank still overhangs the other, and two parcels can meet along the step with no
boundary line between them. When atlas boundaries are shown, such a step is drawn in their
colour, width and opacity. Each pixel's parcel is read from the signs of the signed distance
fields that the boundary lines are drawn from, so the colour changes exactly where a boundary
line runs, and the line along a step meets the visible boundary lines at its ends. Two parcels
that do not touch can share those signs, so their vertex labels are compared as well.

## Figure configuration and reproducibility

Layout and styling are represented by a JSON-serialisable configuration. It includes
panel positions, cameras, surfaces, cuts, thresholds, colour limits, overlay styles,
canvas dimensions and output settings. Grid layouts and the Free Canvas both resolve to
this configuration.

The browser's Copy CLI action exports a complete `figure.json` for both grid and Free
Canvas layouts, with matching CLI and Python commands.
The JSON is a display recipe, not a complete scientific record. It does not contain input
NIfTIs, surface maps or parcel tables. Ordered input descriptions preserve mixed input
types and bind each file to its saved overlay slot. Explicit CLI style options override
saved values; options that are not supplied leave the recipe unchanged.

To reproduce a published figure, retain:

- the original input data;
- `figure.json`;
- any custom template assets; and
- a tagged Comicbrain release or exact commit.

Small raster differences may still occur across WebGL implementations. Scientific
comparisons should rely on the saved inputs and configuration rather than PNG hashes.

## Outputs

The browser exports the brain canvas and colour bars separately so legends do not shrink
the panels. The CLI follows the same convention. Comicbrain can also write vector SVG colour
bars, turntable frame sequences and animated GIFs.

## Validation

The repository includes tests for:

- parity between the CPython and browser copies of the processing pipeline;
- geometry, affine handling, clustering and memory budgets;
- configuration validation and browser-to-CLI round trips;
- surface projection, atlas labels and parcel tables;
- cuts, per-overlay controls and Free Canvas behaviour;
- vendored asset versions; and
- representative headless renders.

Pure Python and JavaScript tests are required in continuous integration. Browser render
tests run separately because software WebGL can be slower and less stable across hosted
runners. A non-blocking render job is useful evidence, but it is not a substitute for
manual inspection of intentional visual changes.

## Main modules

| Path | Responsibility |
|---|---|
| `comicbrain/pipeline.py` | Input loading, clustering, classification and meshing |
| `comicbrain/arrays.py` | Binary geometry hand-off for scripted rendering |
| `comicbrain/figure.py` | Public Python and notebook API |
| `comicbrain/render.py` | Layouts, headless Chromium sessions and output capture |
| `comicbrain/spec.py` | Figure specification validation |
| `comicbrain/parcels.py` | Atlas assets and parcel-value matching |
| `comicbrain/template.py` | Template manifest and alignment checks |
| `comicbrain/web/` | Interactive application and the sole Three.js renderer |

## Data and software provenance

Comicbrain's original source code is MIT licensed. Bundled third-party code, fonts, template
data, atlas data and demonstration maps retain their own terms. Their sources and licences
are listed in [NOTICE.md](NOTICE.md).
