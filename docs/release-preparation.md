# Make a release

This guide is for maintainers. It covers how a Comicbrain version is checked, published to
PyPI and archived on Zenodo.

## What a version is

A version is a name for one exact commit. Commits pushed to `main` update the hosted viewer
at once, but they do not change any release: a tag such as `v1.1.0` always points to the
commit it was made from.

The version is written in `pyproject.toml`, `comicbrain/__init__.py`, `CITATION.cff` and the
top entry of `CHANGELOG.md`, and a test checks that the four agree. The tag is the version
with a `v` in front.

## Check the revision

1. Run the checks in [CONTRIBUTING.md](../CONTRIBUTING.md), including the browser tests.
2. Look at rendered examples, including medial anatomy, native surface and parcel inputs,
   colour bars and browser-to-CLI replay.
3. Describe the changes in `CHANGELOG.md`, and name any change that can alter earlier output,
   such as corrected voxel coordinates or revised recipe replay.

## Publish

1. Raise the version in the four files above, add its `CHANGELOG.md` entry and push to `main`.
2. The push starts `.github/workflows/publish.yml`. When the new version has no tag yet, the
   workflow builds the package, uploads it to PyPI through trusted publishing (the PyPI project
   trusts this workflow and its `pypi` environment), then creates the tag (for example `v1.2.1`)
   and the GitHub release, with the changelog entry as its notes. A push that leaves the
   version unchanged publishes nothing.
3. PyPI never accepts the same version twice, so a mistake is corrected with a new version.
   Publishing a release by hand on GitHub (**Releases**, **Draft a new release**) still works
   and uploads to PyPI in the same way.
4. Zenodo archives each published release and gives it a version DOI. The concept DOI
   [10.5281/zenodo.25385349](https://doi.org/10.5281/zenodo.25385349) always resolves to the
   latest version.

The PyPI project page shows the README as it was at upload time, so a README change reaches
PyPI only with the next release.

## Papers that use a release

Cite the version DOI of the release that made the figures, and keep the exact commit with the
figure scripts. Do not cite the hosted viewer URL as the record of the software, because it
changes with every push to `main`. `examples/paper/make_figures.py` rebuilds the paper's
figures from a clone of the repository.
