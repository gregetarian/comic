# Prepare a release and archive

This guide connects a reviewed Comicbrain revision, its figure reproduction materials and the
Aperture Neuro manuscript. It is a preparation guide: it does not identify an existing
Zenodo deposit.

## Review and record the software

1. Choose the revision after the Python, JavaScript and browser checks have passed. Inspect
   the rendered examples, including medial anatomy, native surface and parcel inputs,
   colour bars and browser-to-CLI replay.
2. Record the exact commit and the environment used for the figures. Regenerate the
   manuscript figures from that revision, then update their provenance and checksums.
3. Set the version. It is written in `pyproject.toml`, `comicbrain/__init__.py`,
   `CITATION.cff` and the top entry of `CHANGELOG.md`, and a test checks that the four agree.
   The tag is the version with a `v` in front, such as `v1.1.0`.
4. Write release notes around tested behavior and remaining limitations. Identify any
   changes that can alter earlier output, such as corrected voxel coordinates or revised
   recipe replay.

The test commands are in [CONTRIBUTING.md](../CONTRIBUTING.md). The supported workflow and
its scientific limits are described in [METHODS.md](../METHODS.md).

## Assemble the reproduction materials

Keep the following together:

- original and prepared inputs, with source attribution and any redistribution terms;
- named parcel values and the independently verified atlas ordering;
- saved recipes, exact input order, processing choices and figure assembly scripts;
- the source revision, environment record and checksums;
- final images and their legends, plus the manuscript source and reading copy.

Check that commands use paths relative to the package and that the package can be unpacked
and reproduced in a clean environment. Resolve author information, funding and the parcel
field's provenance before treating the manuscript as final.

## Create the release and Zenodo record

A version is a name for one exact commit. Commits pushed to `main` update the hosted viewer at
once, but they do not change any release: `v1.0.0` still points to the commit it was made
from. A new release takes three steps:

1. Raise the version (step 3 above) and describe the changes in `CHANGELOG.md`.
2. On GitHub, open **Releases**, choose **Draft a new release**, create the tag (for example
   `v1.1.0`) on `main` and publish it.
3. Publishing the release starts `.github/workflows/publish.yml`, which builds the package,
   checks that the tag matches the version and uploads it to PyPI, so that
   `pip install comicbrain` gives that version. PyPI never lets a version be uploaded twice;
   a mistake is corrected with a new version.

PyPI must trust the workflow before the first upload. On pypi.org, under **Publishing** in
the account settings, add a pending publisher with project name `comicbrain`, owner
`gregetarian`, repository `comic`, workflow `publish.yml` and environment `pypi`. To have
Zenodo archive each release and give it a DOI, switch the repository on at
zenodo.org/account/settings/github before publishing the release.

After the review is complete, use the agreed tag for the software release and archive that
release with its reproduction materials. Review the archive contents and metadata before
publishing the record: title, authors, ORCIDs, licence, software version, description and
related identifiers should describe the same release.

Use the permanent identifier actually assigned to the archived release. Add it to the
manuscript and citation metadata; keep the exact source commit as well. Do not substitute
a planned DOI or the changing hosted viewer URL for an immutable source record.

## Prepare the Aperture Neuro submission

Confirm the current author guidance at the time of submission. Review the manuscript,
figures, declarations, AI disclosure and cover letter together, and confirm that every
code, data and archive link resolves. The paper should report the release and figures that
were actually checked.

Release publication, archive publication and journal submission are separate actions.
Record the resulting identifiers and dates after each has occurred.
