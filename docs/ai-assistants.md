# Use Comicbrain with an AI assistant

Every Comicbrain figure is described by a short JSON recipe (`figure.json`): panel layout,
views, colours, thresholds and line styling. AI assistants read and write JSON well, so you
can describe a figure in words and let an assistant edit the recipe for you. Which route to
take depends on the kind of assistant:

| You use | Route | Needs |
|---|---|---|
| A chat assistant in a browser tab (ChatGPT, Claude, Gemini, Copilot, ...) | **Ask AI** button in the viewer | Nothing to install |
| A coding assistant that runs commands (Claude Code, Codex, Cursor, Gemini CLI, ...) | `comicbrain render --spec` in a loop | The `render` extra (see below) |
| A notebook | `comicbrain.render_spec` | The `render` extra |

## 1. Ask AI in the browser

1. Load your maps and pick a starting layout.
2. Click **Ask AI** and type what you want, for example *"thinner black outlines, magma for
   the first map, and only the two lateral views side by side"*.
3. Click **Copy prompt**, paste it into any chat assistant and send it.
4. Copy the assistant's whole reply, paste it into the second box and click **Apply**
   (or press Ctrl+Enter).

The dialog lists every setting the reply changed. **Undo** restores the figure from before
the last Apply. To keep refining, carry on in the same chat and paste each new reply. If you
change the figure by hand in between, copy a fresh prompt first so the assistant sees the
current settings.

The prompt tells the assistant to answer with only the settings it changes, for example:

```json
{"style": {"outline": {"width": 2, "color": "#000000"}, "overlays": [{"colormap": "magma"}]}}
```

Comicbrain merges that into the current figure, so everything the reply leaves out stays as
it was. A complete recipe works too.

### What the assistant sees

The prompt holds the figure's settings, the names of your loaded files and a short guide to
the recipe's fields. **It never contains your maps or any voxel values**: those stay in the
browser. If a file name is itself sensitive, rename the file before loading it, or edit the
`"inputs"` names in the prompt before sending it.

### When a reply does not apply

Nothing on screen changes unless the whole reply is usable. The dialog says why:

- **No recipe found**: the reply had no JSON. Ask the assistant to *"reply with the changes
  as a json code block"*.
- **The edit would not render**: a value is out of range or misspelt, and the message names
  it, for example `style.voxel.representation must be one of blocky/smooth/surface`. Paste
  the message back into the chat.
- **Ignored settings Comicbrain does not have**: the assistant invented a setting. The rest
  of the reply was applied.

Window size, pixel ratio and the template are not taken from replies: the browser canvas
follows the window, and **Save brain** and **Copy CLI** set the output size.

## 2. Coding assistants: edit, render, look, repeat

An assistant that can run commands and open images can iterate on the real output. Give it
the recipe, the maps and this loop:

```bash
comicbrain render maps/zstat.nii.gz --spec figure.json -o figure.png --crop content
```

1. Export `figure.json` from the browser with **Copy CLI** (or start from any saved recipe).
2. Ask the assistant to edit `figure.json`, render, inspect `figure.png`, and repeat until
   the figure matches your request.

A prompt that works well:

> Use Comicbrain to render `maps/zstat.nii.gz` with `figure.json`
> (`comicbrain render maps/zstat.nii.gz --spec figure.json -o figure.png --crop content`).
> Open the PNG, then edit `figure.json` until the outlines are thinner, the map uses
> `magma`, and only the left and right lateral views are shown, side by side. The recipe
> format is described at https://gregetarian.github.io/comic/llms.txt.

[`llms.txt`](https://gregetarian.github.io/comic/llms.txt) is a plain-text reference to the
recipe format, the view and colormap names, and the commands, written for language models.
In a checkout it is at `comicbrain/web/llms.txt`. The headless renderer needs the `render`
extra and Chromium; see [Reusing `figure.json`](reusing-figure-json.md) for installation
and for multi-map and mixed surface, volume and parcel inputs.

## 3. Notebooks

```python
import comicbrain as cb

cb.render_spec("figure.json", ["maps/zstat.nii.gz"], crop="content")
```

The returned figure displays inline in Jupyter and VS Code, so an assistant working in a
notebook can render, look and adjust in the same way.

## Why copy and paste?

It works with every assistant, needs no accounts, keys or plugins, and keeps your data in
the browser. A Model Context Protocol (MCP) server that lets an assistant drive the renderer
directly could be added later; coding assistants already get most of that benefit from the
command-line loop above.
