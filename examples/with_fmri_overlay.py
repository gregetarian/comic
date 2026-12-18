"""Render a statistical overlay to a figure (needs the `[render]` extra + Chromium).

It uses a bundled example map; replace it with your own z or t map in MNI152 space. In a Jupyter / VSCode
interactive notebook, `fig` displays inline. For the interactive viewer instead, call
open_viewer() and drag the NIfTI into the browser.
"""
import comicbrain as cb

fig = cb.render(
    cb.example_map("language"),   # or the path to your own map, such as "zstat1.nii.gz"
    views=["left_lateral", "right_lateral", "left_medial", "right_medial"],
    grid="2x2", threshold=2.3, cmap="YlGnBu",
)
fig.save("figure.png")   # in a notebook, just evaluate `fig` to show it inline

# Several maps, each with its own colour map (scalar = same for all; list = one per overlay):
#   cb.render(["faces.nii.gz", "language.nii.gz"], cmap=["Reds", "YlGnBu"], threshold=[4.0, 2.3])
#
# Reproduce a browser Copy-CLI figure.json exactly:
#   cb.render_spec("figure.json", ["faces.nii.gz", "language.nii.gz"])
#
# Interactive viewer (drag the NIfTI into the browser):
#   cb.open_viewer()
