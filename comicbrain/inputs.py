"""Scientific inputs and the style defaults they imply, shared by the CLI and the Python API."""
from pathlib import Path
import math

# Parcels absent from a table, and the medial wall, are 0. A threshold of 0 would paint them as the
# bottom of the colour map; this one hides exact zeros and nothing else.
PARCEL_THRESHOLD = 1e-9
PARCEL_SURFACE_BASE = "#cccccc"


def _is_dscalar(item):
    return isinstance(item, (str, Path)) and str(item).lower().endswith(".dscalar.nii")


def _parcel_table(values):
    """(name, {region: value}) from a CSV/TSV path, or from a dict or pandas Series."""
    from . import parcels
    if isinstance(values, (str, Path)):
        return Path(values).stem, parcels.load_value_table(values)
    if not hasattr(values, "items"):
        raise ValueError("parcel_values must be a CSV/TSV path, or a dict or pandas Series of region "
                         f"names to values, not {type(values).__name__}")
    items = [(str(k).strip(), float(v)) for k, v in values.items()]
    table = dict(items)
    if len(table) != len(items):
        raise ValueError("parcel_values names a region more than once")
    if not table:
        raise ValueError("parcel_values is empty")
    name = getattr(values, "name", None)            # a Series may carry one
    return str(name) if name is not None else "parcels", table


def native_inputs(volumes=(), surface_maps=None, parcel_values=None, parcel_atlas=None, *,
                  allow_missing=False, template_dir=None):
    """Sort a figure's inputs into the renderer's order: volumes, surface maps, parcel table.

    A CIFTI dense scalar ends in .nii but is a surface map, so one among `volumes` moves to the
    surface maps. A parcel table becomes per-vertex maps that take the same path as a surface file.
    Returns (volumes, surface_maps, {subcortical structure: value} from the table).
    """
    surfaces = [dict(sm) for sm in (surface_maps or [])]
    surfaces += [{"cifti": v} for v in volumes if _is_dscalar(v)]
    volumes = [v for v in volumes if not _is_dscalar(v)]
    subcortex = {}
    if parcel_values is not None:
        from . import parcels
        name, table = _parcel_table(parcel_values)
        data = Path(template_dir) / "data" if template_dir else Path(__file__).parent / "web" / "data"
        maps, subcortex = parcels.table_to_maps(table, parcel_atlas, data / "parcels",
                                                allow_missing=allow_missing)
        surfaces.append({"lh": maps["lh"], "rh": maps["rh"], "name": name, "subcortex": subcortex or None})
    return volumes, surfaces, subcortex


def default_style(parcel_borders=None, subcortex=False):
    """The style a new figure starts from, under any preset and explicit options. `parcel_borders`
    names the atlas whose borders are drawn when the figure holds a parcel table; `subcortex` says
    that the table also colours subcortical structures."""
    style = {"colormap": "YlGnBu", "threshold": 0, "voxel": {"clusterMin": 0}}
    if parcel_borders:
        # An atlas figure wants a solid cortical sheet: without a base colour the unpainted medial
        # wall is a hole in the geometry and the far side of the hemisphere shows through it.
        style["threshold"] = PARCEL_THRESHOLD
        style["voxel"]["surfaceBase"] = PARCEL_SURFACE_BASE
        style["parcellation"] = {"enabled": True, "atlas": parcel_borders}
    if subcortex:
        # Cortex and subcortex on one scale: diverging RdBu_r (white at zero, so a map that is mostly
        # near zero stays light), linear, limits from every region (symmetric when signed, its
        # positive half when not).
        style.update(colormap="RdBu_r", gamma=1)
    return style


def input_descriptors(nifti=None, surface_maps=None, input_maps=None):
    if input_maps is not None:
        if nifti or surface_maps:
            raise ValueError("ordered inputs cannot be combined with positional volumes or surface_maps")
        items = list(input_maps)
    else:
        volumes = [] if nifti is None else ([nifti] if isinstance(nifti, (str, Path)) else list(nifti))
        items = [{"type": "volume", "path": p} for p in volumes]
        items += [{"type": "surface", **sm} for sm in (surface_maps or [])]
    out = []
    for i, item in enumerate(items):
        if not isinstance(item, dict):
            raise ValueError(f"input {i + 1} must be an object")
        d = dict(item)
        kind = d.get("type", "volume")
        if kind not in ("volume", "surface", "parcel"):
            raise ValueError(f"input {i + 1}: unknown type {kind!r}")
        if kind in ("volume", "parcel") and (not isinstance(d.get("path"), (str, Path)) or not str(d["path"]).strip()):
            raise ValueError(f"input {i + 1}: {kind} needs a path")
        if kind == "surface" and d.get("cifti") is not None:
            if d.get("lh") is not None or d.get("rh") is not None:
                raise ValueError(f"input {i + 1}: a cifti surface already holds both hemispheres; drop lh/rh")
        elif kind == "surface" and d.get("lh") is None and d.get("rh") is None:
            raise ValueError(f"input {i + 1}: surface needs lh or rh (or cifti)")
        if kind == "parcel" and (not isinstance(d.get("atlas"), str) or not d["atlas"].strip()):
            raise ValueError(f"input {i + 1}: parcel needs an atlas")
        if not isinstance(d.get("allowMissing", False), bool):
            raise ValueError(f"input {i + 1}: allowMissing must be true or false")
        d["type"] = kind
        out.append(d)
    return out


def processing_thresholds(doc, n, fallback=0):
    """Prefer recorded load cutoffs; old recipes retain their display-cutoff behavior."""
    style = doc.get("style") or {}
    overlays, slots = style.get("overlays") or [], doc.get("inputs") or []
    out = []
    for i in range(n):
        slot = slots[i] if i < len(slots) else {}
        ov = overlays[i] or {} if i < len(overlays) else {}
        value = slot.get("processingThreshold")
        if value is None:
            value = ov.get("threshold")
        if value is None:
            value = style.get("threshold")
        if value is None:
            value = fallback[i] if isinstance(fallback, (list, tuple)) else fallback
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
            raise ValueError(f"input {i + 1}: processing threshold must be finite and nonnegative")
        out.append(float(value))
    return out


def input_names(doc, n):
    slots = doc.get("inputs") or []
    overlays = (doc.get("style") or {}).get("overlays") or []
    return [((overlays[i] or {}).get("name") if i < len(overlays) else None)
            or (slots[i].get("label") if i < len(slots) else None) for i in range(n)]


def validate_input_types(doc, descriptors):
    for i, (slot, actual) in enumerate(zip(doc.get("inputs") or [], descriptors)):
        expected = slot.get("type", "volume")
        # Old parcel recipes advertised expanded native surfaces.
        if expected != actual["type"] and not (expected == "surface" and actual["type"] == "parcel"):
            raise ValueError(f"input {i + 1}: recipe expects {expected}, received {actual['type']}")
