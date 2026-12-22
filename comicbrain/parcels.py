"""Cortical parcellations as per-vertex label fields on fsaverage (ico7, 163842 verts/hemi).

The bake pipeline preserves fsaverage vertex order bit-exactly (verified: the baked
cortex_*.glb POSITION accessors equal `mni305_to_mni152(read_geometry('?h.pial'))` with max
diff 0.0, and the pial/white/inflated GLBs share one index buffer). So ONE label array indexes
pial, white and inflated simultaneously, and the browser can attach it to the already-loaded
cortex geometries without re-baking any mesh.

Asset layout, one directory per install (`comicbrain/web/data/parcels/`):
    index.json          {version, atlases: {name: {label, nparcels, source, license, ...}}}
    <name>.json         {nverts, dtype, lh:[off,len], rh:[off,len], names, colors, networks}
    <name>.bin.gz       gzip(int16 lh labels ++ int16 rh labels)

Label convention: **-1 = not cortex** (medial wall / unknown / background), 0..K-1 = an index
into `names`/`colors`. Normalising this is not cosmetic — the four source atlases mark the
medial wall four different ways (-1, 0, 0x7FFFFFFF, and by region name), and Schaefer's mask
differs from FreeSurfer's by 79 vertices, which would otherwise draw a spurious ring around
the corpus callosum when two atlases are compared.

Licensing drives where each atlas comes from. Schaefer is MIT (CBIG) and ships in the repo.
DK68 ships from the BSD-3-Clause ENIGMA Toolbox as an fsaverage5 label vector and is expanded
to ico7 by nearest-neighbour using Comicbrain's baked fsaverage surface. FreeSurfer's own atlas files
and Glasser are baked on demand, from a local FreeSurfer fsaverage when there is one and otherwise
from MNE's copy, into the same directory and git-ignored.
"""

from __future__ import annotations

import gzip
import json
import os
import re
import urllib.request
from pathlib import Path

import numpy as np

PARCEL_VERSION = "fsaverage-ico7-v1"
ICO7_NVERTS = 163842

# Pinned CBIG tag. `master` is a moving target and versions before v0.14.3 shipped erroneous
# region names (CBIG's own Update_20190916_README documents the fix), which matters because we
# parse network membership out of those names.
_CBIG_TAG = "v0.14.3-Update_Yeo2011_Schaefer2018_labelname"
_CBIG_URL = ("https://raw.githubusercontent.com/ThomasYeoLab/CBIG/" + _CBIG_TAG
             + "/stable_projects/brain_parcellation/Schaefer2018_LocalGlobal/Parcellations"
             + "/FreeSurfer5.3/fsaverage/label/{hemi}.Schaefer2018_{n}Parcels_{net}Networks_order.annot")

# Anything matching this is "not a cortical parcel" and becomes -1.
_NON_CORTEX = re.compile(r"unknown|medial_?wall|background|corpuscallosum|^\?\?\?$", re.IGNORECASE)
# FreeSurfer's own "no annotation" sentinel, and the INT32_MAX one some third-party
# conversions (e.g. Gordon) use instead.
_RAW_UNASSIGNED = {0, 2147483647}


def _schaefer_entries():
    out = {}
    for n in (100, 200, 400, 1000):
        for net in (7, 17):
            out[f"schaefer{n}_{net}"] = {
                "label": f"Schaefer {n} ({net} networks)",
                "source": "CBIG " + _CBIG_TAG,
                "license": "MIT",
                "shipped": True,
                "urls": {h: _CBIG_URL.format(hemi=h, n=n, net=net) for h in ("lh", "rh")},
            }
    return out


# `fs` entries come from the user's own fsaverage: a local FreeSurfer install, or MNE's download
# (mne.datasets.fetch_fsaverage; see _fsaverage_label_dir), so nothing non-redistributable is ever
# vendored into the repo.
ATLASES = {
    **_schaefer_entries(),
    "dk68": {"label": "Desikan–Killiany (DK68)",
             "source": "ENIGMA Toolbox aparc_fsa5 (fsaverage5 Desikan–Killiany)",
             "license": "BSD-3-Clause; underlying FreeSurfer terms apply",
             "shipped": True, "inline": "dk68.json"},
    "aparc": {"label": "Desikan-Killiany (68)", "source": "FreeSurfer fsaverage",
              "license": "FreeSurfer (not OSI)", "shipped": False, "fs": "aparc"},
    "a2009s": {"label": "Destrieux (148)", "source": "FreeSurfer fsaverage",
               "license": "FreeSurfer (not OSI)", "shipped": False, "fs": "aparc.a2009s"},
    "aparc_sub": {"label": "aparc subdivided (~450)", "source": "FreeSurfer fsaverage",
                  "license": "FreeSurfer (not OSI)", "shipped": False, "fs": "aparc_sub"},
    "yeo7": {"label": "Yeo 7 networks", "source": "FreeSurfer fsaverage (Yeo 2011)",
             "license": "cite Yeo et al. 2011", "shipped": False, "fs": "Yeo2011_7Networks_N1000"},
    "yeo17": {"label": "Yeo 17 networks", "source": "FreeSurfer fsaverage (Yeo 2011)",
              "license": "cite Yeo et al. 2011", "shipped": False, "fs": "Yeo2011_17Networks_N1000"},
    "hcpmmp1": {"label": "Glasser HCP-MMP1 (360)", "source": "fsaverage (Mills 2016 conversion)",
                "license": "HCP Open Access Data Use Terms", "shipped": False, "fs": "HCPMMP1"},
}


def read_annot(path):
    """Read a FreeSurfer .annot as (labels, names, colors); medial wall / unknown → -1.

    Deliberately does NOT use nibabel's default label mapping. `nibabel.freesurfer.read_annot`
    resolves each vertex's packed-RGB annotation value to a colour-table row with
    `np.searchsorted` and never verifies the value was found, which fails two ways on real
    files: a value between two table ids is silently mapped to the wrong region, and a value
    above the table maximum raises IndexError (Gordon's fsaverage annot uses 0x7FFFFFFF for
    its 13,887 medial-wall vertices and crashes outright). An explicit dict plus an assertion
    turns both into either a correct answer or a loud one.
    """
    import nibabel as nib

    raw, ctab, names = nib.freesurfer.read_annot(str(path), orig_ids=True)
    names = [n.decode() if isinstance(n, bytes) else n for n in names]
    ids = np.asarray(ctab)[:, 4].astype(np.int64)

    row_of = {int(v): i for i, v in enumerate(ids)}
    unmapped = set(np.unique(raw).astype(np.int64).tolist()) - set(row_of)
    assert unmapped <= _RAW_UNASSIGNED, f"{path}: annotation values absent from the colour table: {sorted(unmapped)}"

    # Which colour-table rows are real cortical parcels? Drop the non-cortex ones and
    # renumber what survives to a dense 0..K-1.
    keep = [i for i, nm in enumerate(names) if not _NON_CORTEX.search(nm)]
    dense = {row: k for k, row in enumerate(keep)}

    labels = np.full(len(raw), -1, dtype=np.int16)
    for value, row in row_of.items():
        if row in dense:
            labels[raw == value] = dense[row]
    return labels, [names[i] for i in keep], np.asarray(ctab)[keep, :3].astype(int)


def network_of(name):
    """Yeo network token for a Schaefer/Yeo region name, else None.

    Schaefer encodes membership in the name itself ('7Networks_LH_Vis_1',
    '17Networks_LH_DefaultB_PFCd_2'), which is exact. The colour table cannot be used for
    this: CBIG perturbs each parcel's RGB off the network colour so every parcel gets a
    unique packed value, and the perturbed ranges of neighbouring networks overlap.
    """
    m = re.match(r"^\d+Networks_(?:LH|RH)_([A-Za-z]+)", name)
    return m.group(1) if m else None


def _fetch(url):
    with urllib.request.urlopen(url, timeout=120) as r:
        return r.read()


# Variables that name a local FreeSurfer fsaverage subject folder (the one holding label/ and
# surf/). COMIC_FSAVERAGE is the name from before the package was renamed.
FSAVERAGE_ENV = ("COMICBRAIN_FSAVERAGE", "COMIC_FSAVERAGE")


def _local_fsaverage_dirs():
    """Local fsaverage subject folders to try, in order: $COMICBRAIN_FSAVERAGE (or
    $COMIC_FSAVERAGE), $SUBJECTS_DIR/fsaverage and $FREESURFER_HOME/subjects/fsaverage."""
    env = os.environ
    out = [Path(env[v]).expanduser() for v in FSAVERAGE_ENV if env.get(v)]
    if env.get("SUBJECTS_DIR"):
        out.append(Path(env["SUBJECTS_DIR"]).expanduser() / "fsaverage")
    if env.get("FREESURFER_HOME"):
        out.append(Path(env["FREESURFER_HOME"]).expanduser() / "subjects" / "fsaverage")
    return out


def _fsaverage_label_dir(annot=None):
    """The label/ folder of the first fsaverage that holds lh.<annot>.annot and rh.<annot>.annot
    (any label/ folder when `annot` is None). A local FreeSurfer install comes first
    (_local_fsaverage_dirs), so a server with FreeSurfer needs no download; MNE's copy of
    fsaverage (mne.datasets.fetch_fsaverage, downloaded on first use) is the fallback."""
    def holds(d):
        return d.is_dir() and (annot is None or all((d / f"{h}.{annot}.annot").is_file() for h in ("lh", "rh")))
    for fs in _local_fsaverage_dirs():
        for candidate in (fs / "label", fs / "fsaverage" / "label"):
            if holds(candidate):
                return candidate
    import mne
    fs = Path(mne.datasets.fetch_fsaverage(verbose=False))
    for candidate in (fs / "label", fs / "fsaverage" / "label"):
        if candidate.exists():
            return candidate
    raise FileNotFoundError(f"no fsaverage label/ directory under {fs}")


def _annot_paths(name, cache):
    """Resolve one atlas to {hemi: path}, downloading into `cache` when it is a URL atlas."""
    spec = ATLASES[name]
    if "inline" in spec:
        raise ValueError(f"{name} is bundled as compact labels and does not need an annot bake")
    if "fs" in spec:
        d = _fsaverage_label_dir(spec["fs"])
        return {h: d / f"{h}.{spec['fs']}.annot" for h in ("lh", "rh")}
    cache.mkdir(parents=True, exist_ok=True)
    out = {}
    for hemi, url in spec["urls"].items():
        p = cache / f"{hemi}.{name}.annot"
        if not p.exists():
            print(f"  fetching {hemi} {name} …")
            p.write_bytes(_fetch(url))
        out[hemi] = p
    return out


def bake_parcellation(name, out_dir, cache=None):
    """Write <name>.bin.gz + <name>.json for one atlas. Returns its index entry."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    paths = _annot_paths(name, Path(cache) if cache else out / "_cache")

    blob, layout, names, colors, hemis = bytearray(), {}, None, None, []
    for hemi in ("lh", "rh"):
        labels, hemi_names, hemi_colors = read_annot(paths[hemi])
        assert len(labels) == ICO7_NVERTS, (
            f"{name} {hemi}: {len(labels)} vertices, expected fsaverage ico7 ({ICO7_NVERTS}). "
            "Only ico7 annots can index the baked cortex meshes.")
        # lh and rh carry separate region lists; concatenate so a label index is unique
        # across the whole brain (rh indices are offset by len(lh names)).
        if names is None:
            names, colors = list(hemi_names), hemi_colors.tolist()
        else:
            labels = np.where(labels >= 0, labels + len(names), -1).astype(np.int16)
            names += list(hemi_names)
            colors += hemi_colors.tolist()
        hemis += [hemi] * len(hemi_names)
        b = np.ascontiguousarray(labels, dtype="<i2").tobytes()
        layout[hemi] = [len(blob), len(b)]
        blob.extend(b)

    (out / f"{name}.bin.gz").write_bytes(gzip.compress(bytes(blob), 9))
    (out / f"{name}.json").write_text(json.dumps({
        "nverts": ICO7_NVERTS, "dtype": "int16", **layout,
        "names": names, "colors": colors, "hemis": hemis,
        "networks": [network_of(n) for n in names],
    }))
    spec = ATLASES[name]
    size = (out / f"{name}.bin.gz").stat().st_size
    print(f"  baked {name}: {len(names)} parcels, {size/1024:.0f} kB")
    # uniqueNames drives the browser's bare-vector guard. When an atlas spells a region identically
    # in both hemispheres (aparc, yeo7) a plain vector of numbers cannot be trusted: its order is
    # the FreeSurfer colour-table order, which is NOT alphabetical (29 of aparc's 34 positions
    # differ), while aparcstats2table/ENIGMA-style exports are — so a bare vector would be silently
    # and completely mis-assigned. Those atlases require a table with region names.
    return {"label": spec["label"], "nparcels": len(names), "source": spec["source"],
            "license": spec["license"], "shipped": spec["shipped"], "bytes": size,
            "uniqueNames": len(set(names)) == len(names)}


def load_value_table(path):
    """Read a CSV/TSV of `region,value` into {region: float}.

    Takes the first two columns and skips a header row if its second field is not numeric, so
    the usual exports (`region,value`, `label,beta`, `name,t`) all just work. Delimiter is
    sniffed between comma and tab.
    """
    import csv

    text = Path(path).read_text().strip().splitlines()
    assert text, f"{path} is empty"
    delim = "\t" if text[0].count("\t") > text[0].count(",") else ","
    rows = [r for r in csv.reader(text, delimiter=delim) if len(r) >= 2]
    try:
        float(rows[0][1])
    except ValueError:
        rows = rows[1:]                       # that first row was a header
    return {r[0].strip(): float(r[1]) for r in rows}


def _match_regions(key, names, hemis):
    """Indices of the regions a table key refers to; [] if none.

    FreeSurfer-style atlases name the SAME region identically in both hemispheres
    ('bankssts' appears twice in aparc), so a name is not a unique key. A bare name therefore
    matches BOTH hemispheres — which is what a table of bilateral values means — while an
    'lh_'/'rh_' prefix or '_lh'/'_rh' suffix selects one. Schaefer/Yeo names already carry LH/RH,
    so they match exactly and this never fires.
    """
    k = key.strip()
    want = None
    low = k.lower()
    for pre in ("lh_", "lh-", "left_"):
        if low.startswith(pre):
            want, k = "lh", k[len(pre):]
            break
    else:
        for pre in ("rh_", "rh-", "right_"):
            if low.startswith(pre):
                want, k = "rh", k[len(pre):]
                break
        else:
            for suf in ("_lh", "-lh"):
                if low.endswith(suf):
                    want, k = "lh", k[:-len(suf)]
                    break
            else:
                for suf in ("_rh", "-rh"):
                    if low.endswith(suf):
                        want, k = "rh", k[:-len(suf)]
                        break
    exact = [i for i, n in enumerate(names) if n == key.strip()]
    if exact:
        return exact                     # the atlas's own spelling always wins
    return [i for i, n in enumerate(names) if n == k and (want is None or hemis[i] == want)]


_INLINE_LABEL_INDEX = {}


def _labels_for_hemi(meta, parcels_dir, hemi):
    """Return one atlas hemisphere as full ico7 int16 labels.

    Ordinary baked atlases read their gzip payload directly. Compact bundled atlases such as
    DK68 carry fsaverage5 labels in the JSON sidecar; because standard fsaverage ico meshes are
    nested, the first 10,242 ico7 vertices are exactly the fsaverage5 vertices. Expand them with
    the same nearest-neighbour rule used for lower-resolution surface maps.
    """
    d = Path(parcels_dir)
    if not meta.get("sourceLabels"):
        buf = gzip.decompress((d / f"{meta['_atlas_name']}.bin.gz").read_bytes())
        off, ln = meta[hemi]
        return np.frombuffer(buf[off:off + ln], "<i2")

    src = np.asarray(meta["sourceLabels"][hemi], dtype=np.int16)
    source_n = int(meta.get("sourceNverts", len(src)))
    if len(src) != source_n:
        raise ValueError(f"{meta['_atlas_name']} {hemi}: {len(src)} source labels, expected {source_n}")
    target_n = int(meta.get("nverts", ICO7_NVERTS))
    if source_n == target_n:
        return src

    key = (str(d.resolve()), hemi, source_n, target_n)
    idx = _INLINE_LABEL_INDEX.get(key)
    if idx is None:
        layout = json.loads((d.parent / "cortex_surface.json").read_text())
        raw = gzip.decompress((d.parent / "cortex_surface.bin.gz").read_bytes())
        off, ln = layout[hemi]["pial"]
        verts = np.frombuffer(raw[off:off + ln], np.float32).reshape(-1, 3)
        if len(verts) != target_n:
            raise ValueError(
                f"{meta['_atlas_name']} targets {target_n} vertices but the template has {len(verts)}")
        from scipy.spatial import cKDTree
        _, idx = cKDTree(verts[:source_n]).query(verts, k=1)
        idx = np.asarray(idx, dtype=np.int32)
        _INLINE_LABEL_INDEX[key] = idx
    return np.ascontiguousarray(src[idx], dtype=np.int16)


def values_to_vertex_maps(values, atlas, parcels_dir, require_all=False):
    """Expand {region: value} into per-vertex fsaverage maps: {'lh': (163842,), 'rh': (163842,)}.

    Regions are matched by exact name against the atlas's own region list, or — when every key
    parses as an integer — by 1-based parcel index. Unmatched keys are an ERROR, not a warning:
    silently dropping half a table because the names came from a different Schaefer variant would
    produce a figure that looks fine and means nothing. Parcels absent from the table (and the
    medial wall) are left at 0, i.e. transparent at any threshold >= 0; `require_all=True` makes
    an absent parcel an error instead.
    """
    d = Path(parcels_dir)
    meta = json.loads((d / f"{atlas}.json").read_text())
    meta["_atlas_name"] = atlas
    names = meta["names"]

    per_parcel = np.zeros(len(names), dtype=np.float32)
    covered = np.zeros(len(names), dtype=bool)
    keys = list(values)
    if keys and all(k.lstrip("+-").isdigit() for k in keys):
        for k, v in values.items():
            i = int(k) - 1
            assert 0 <= i < len(names), f"parcel index {k} out of range 1..{len(names)} for {atlas}"
            per_parcel[i] = v
            covered[i] = True
    else:
        for k, v in values.items():
            hits = _match_regions(k, names, meta["hemis"])
            assert hits, (f"region {k!r} is not in {atlas}. Expected names like {names[:2]}; "
                          "prefix with lh_/rh_ to target one hemisphere. "
                          f"Accepted aseg structures: {', '.join(STRUCTURE_ROWS)}")
            for i in hits:
                per_parcel[i] = v
                covered[i] = True
    if require_all and not covered.all():
        gaps = [names[i] for i in np.flatnonzero(~covered)]
        raise ValueError(f"{len(gaps)} of {len(names)} {atlas} parcels are missing from the table, "
                         f"e.g. {gaps[:3]}; pass --allow-missing-regions (allow_missing=True in Python) to leave them unpainted")

    out = {}
    for hemi in ("lh", "rh"):
        labels = _labels_for_hemi(meta, d, hemi)
        vals = np.zeros(len(labels), dtype=np.float32)
        inside = labels >= 0
        vals[inside] = per_parcel[labels[inside]]
        out[hemi] = vals
    return out


# --- aseg structures in a parcel table ------------------------------------------------------
# A model that adds the subcortex to a cortical atlas (Schaefer-1000 + 14 aseg structures, as in
# 1,014-region whole-brain models) produces ONE vector, so one table carries both. Cortical rows
# go through values_to_vertex_maps; these rows colour the baked subcortical meshes flat, through
# the same colormap and limits (the viewer reads them from the overlay meta, `subcortexValues`).
# Keys are Comicbrain's own mesh names (comicbrain/subcortical.py); FreeSurferColorLUT spellings map onto
# them, including the pre-v6 'Thalamus-Proper' and the LUT's 'Accumbens-area'.
ASEG_SUBCORTEX = {10: "L-Thalamus", 11: "L-Caudate", 12: "L-Putamen", 13: "L-Pallidum",
                  17: "L-Hippocampus", 18: "L-Amygdala", 26: "L-Accumbens",
                  49: "R-Thalamus", 50: "R-Caudate", 51: "R-Putamen", 52: "R-Pallidum",
                  53: "R-Hippocampus", 54: "R-Amygdala", 58: "R-Accumbens"}
# Optional further rows: the cerebellar cortex (coloured on the cerebellum meshes, which also hold
# its white matter), the brainstem and the ventral diencephalon (drawn only while a table gives it
# a value). Unlike the 14 above, a table may name any of them without naming the rest.
ASEG_EXTRA = {8: "L-Cerebellum", 47: "R-Cerebellum", 16: "Brainstem",
              28: "L-VentralDC", 60: "R-VentralDC"}
SUBCORTEX_NAMES = {n: n for n in (*ASEG_SUBCORTEX.values(), *ASEG_EXTRA.values())}
for _c in (*ASEG_SUBCORTEX.values(), *ASEG_EXTRA.values()):
    if _c[1] == "-":
        _side, _s = ("Left", "Right")[_c[0] == "R"], _c[2:]
        SUBCORTEX_NAMES[f"{_side}-{_s}"] = _c
SUBCORTEX_NAMES.update({"Left-Thalamus-Proper": "L-Thalamus", "Right-Thalamus-Proper": "R-Thalamus",
                        "Left-Accumbens-area": "L-Accumbens", "Right-Accumbens-area": "R-Accumbens",
                        "Left-Cerebellum-Cortex": "L-Cerebellum", "Right-Cerebellum-Cortex": "R-Cerebellum",
                        "Brain-Stem": "Brainstem"})
# The spelling of each structure that messages and documentation list: FreeSurfer's own.
STRUCTURE_ROWS = [f"{_side}-{_s}" for _side in ("Left", "Right")
                  for _s in ("Thalamus", "Caudate", "Putamen", "Pallidum", "Hippocampus", "Amygdala",
                             "Accumbens-area", "Cerebellum-Cortex", "VentralDC")] + ["Brain-Stem"]

# Short structure codes in model region names such as '7Networks_LH_Subcortex_thal'.
_MODEL_SUBCORTEX = re.compile(r"^\d+Networks_(LH|RH)_Subcortex_([a-z]+)$")
_MODEL_CODES = {"thal": "Thalamus", "caud": "Caudate", "put": "Putamen", "pall": "Pallidum",
                "hipp": "Hippocampus", "amyg": "Amygdala", "acc": "Accumbens"}


def split_subcortex(values):
    """Split {region: value} into (cortical rows, {Comicbrain structure name: value})."""
    cortex, sub = {}, {}
    for k, v in values.items():
        s = SUBCORTEX_NAMES.get(k.strip())
        if s is None:
            cortex[k] = v
            continue
        if s in sub:
            raise ValueError(f"{s} appears twice in the table (as {k!r} and an earlier alias)")
        sub[s] = float(v)
    return cortex, sub


def table_to_maps(values, atlas, parcels_dir, allow_missing=False):
    """A mixed cortex + subcortex table → ({'lh','rh'} vertex maps, {structure: value}).

    A table without rows for the 14 core structures (ASEG_SUBCORTEX) is an ordinary parcel table
    and keeps that path's rules (absent parcels stay unpainted). Once a table names any of the 14
    it is read as the complete atlas + 14 vector, so a missing parcel or core structure is an
    error unless `allow_missing` is set. The cerebellum, brainstem and ventral diencephalon rows
    (ASEG_EXTRA) are optional either way.
    """
    cortex, sub = split_subcortex(values)
    complete = any(s in sub for s in ASEG_SUBCORTEX.values()) and not allow_missing
    maps = values_to_vertex_maps(cortex, atlas, parcels_dir, require_all=complete)   # unmatched names first
    gaps = [s for s in ASEG_SUBCORTEX.values() if s not in sub]
    if complete and gaps:
        raise ValueError(f"{len(gaps)} of 14 subcortical structures are missing from the table: "
                         f"{gaps}; pass --allow-missing-regions (allow_missing=True in Python) to leave them uncoloured")
    return maps, sub


def model_vector_to_table(values, names, atlas="schaefer1000_7", parcels_dir=None):
    """Turn a model-order vector and its region names into a named {region: value} table.

    Model subcortex names ('7Networks_LH_Subcortex_thal', ... '_caud', '_put', '_pall', '_hipp',
    '_amyg', '_acc'; LH left, RH right) become Comicbrain's aseg structure names ('L-Thalamus').
    Every other name must already be a region of `atlas`, spelled exactly as Comicbrain spells it;
    the table keeps the model's order. Write it with `write_value_table` for `--parcel-values`.
    """
    values = np.asarray(values, dtype=float)
    names = [str(n).strip() for n in names]
    if values.ndim != 1 or len(values) != len(names):
        raise ValueError(f"{values.shape} values for {len(names)} names")
    if not np.isfinite(values).all():
        raise ValueError(f"{int((~np.isfinite(values)).sum())} values are not finite")
    if len(set(names)) != len(names):
        raise ValueError("region names repeat")
    d = Path(parcels_dir) if parcels_dir else Path(__file__).parent / "web" / "data" / "parcels"
    known = set(json.loads((d / f"{atlas}.json").read_text())["names"])
    table, unmatched = {}, []
    for n, v in zip(names, values):
        m = _MODEL_SUBCORTEX.match(n)
        if m:
            if m.group(2) not in _MODEL_CODES:
                raise ValueError(f"{n!r}: unknown subcortical code {m.group(2)!r}; "
                                 f"expected one of {sorted(_MODEL_CODES)}")
            n = ("L-" if m.group(1) == "LH" else "R-") + _MODEL_CODES[m.group(2)]
        elif n not in known:
            unmatched.append(n)
        table[n] = float(v)
    if unmatched:
        raise ValueError(f"{len(unmatched)} region name(s) are not in {atlas}, e.g. {unmatched[:3]}")
    return table


def region_names(atlas, parcels_dir=None):
    """The `--parcel-values` table keys for every region of `atlas`, in the atlas's order: its own
    names, with an `lh_` or `rh_` prefix where both hemispheres share a name (Desikan-Killiany)."""
    from collections import Counter
    d = Path(parcels_dir) if parcels_dir else Path(__file__).parent / "web" / "data" / "parcels"
    path = d / f"{atlas}.json"
    if not path.exists():
        if atlas not in ATLASES:
            raise ValueError(f"unknown atlas {atlas!r}; `comicbrain parcels list` shows the atlases")
        raise ValueError(f"atlas {atlas!r} is not baked here; `comicbrain parcels bake {atlas}` adds it")
    meta = json.loads(path.read_text())
    names = meta["names"]
    hemis = meta.get("hemis") or [None] * len(names)
    shared = {n for n, k in Counter(names).items() if k > 1}
    return [f"{h}_{n}" if n in shared and h else n for n, h in zip(names, hemis)]


def write_value_table(table, path):
    """Write {region: value} as the `region,value` CSV that --parcel-values reads."""
    lines = ["region,value"] + [f"{k},{v!r}" for k, v in table.items()]
    Path(path).write_text("\n".join(lines) + "\n")
    return path


def available_atlases(parcels_dir):
    """index.json's atlases whose payload is present in `parcels_dir`. Atlases that may not be
    redistributed are baked locally and git-ignored, so a listed atlas can be missing."""
    out = Path(parcels_dir)
    index_path = out / "index.json"
    index = json.loads(index_path.read_text())["atlases"] if index_path.exists() else {}
    return {k: v for k, v in index.items()
            if (out / f"{k}.bin.gz").exists() or (v.get("inlineLabels") and (out / f"{k}.json").exists())}


def bake_parcellations(out_dir, names=None, cache=None):
    """Bake `names` (default: every shipped atlas) and rewrite index.json.

    index.json accumulates: baking one extra atlas locally never drops the ones already there.
    """
    out = Path(out_dir)
    names = list(names) if names else [k for k, v in ATLASES.items() if v["shipped"] and "inline" not in v]
    unknown = [n for n in names if n not in ATLASES]
    if unknown:
        raise ValueError(f"unknown atlas(es): {', '.join(unknown)}. Known: {', '.join(sorted(ATLASES))}")

    index_path = out / "index.json"
    # Drop entries whose payload is gone (e.g. a locally-baked, git-ignored atlas on a fresh
    # clone) so the viewer's picker never offers something that cannot load.
    index = available_atlases(out)
    for name in names:
        index[name] = bake_parcellation(name, out, cache=cache)
    out.mkdir(parents=True, exist_ok=True)
    index_path.write_text(json.dumps({"version": PARCEL_VERSION, "atlases": index}, indent=2))
    print(f"Parcellations -> {out} ({len(index)} available)")
    return index
