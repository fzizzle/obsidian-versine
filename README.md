![Versine](assets/banner.svg)

**Diagrams you can move, inside your Obsidian notes.**

Slide a load along a beam and watch the bending moment follow. Hollow out a tube, turn a stress element, stop halfway and look closely. Versine turns compatible SVG and HTML study diagrams into something you can drag, play and compare. It works offline, in Reading view and Live Preview.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/beam-dark.png">
  <img src="assets/beam-light.png" alt="A 10 kN load on a beam, 1.2 m from the left support, with its bending moment diagram and a slider underneath" width="604">
</picture>

<sub>Version 1.2.0 · Obsidian 1.8 or later · Plugin id <code>interactive-svg</code></sub>

## New in 1.2

- **Go to an exact value.** Click the readout, or press Enter on the slider, and type a number. Versine moves to the nearest setting stored in the diagram.
- **Read the difference.** Set pins A and B in focus view and the header shows B − A, with its unit.
- **Link to a moment.** Right-click and choose **Copy embed at this value**. Paste it into a note and the diagram opens at that setting.
- **Take the motion with you.** Right-click and choose **Export animated GIF…**. With the A–B loop on, the GIF covers that interval. Otherwise it covers the full range.

## Try it

Extract **Versine Demo.zip** and open the extracted **Versine Demo** folder as a vault. The archive includes the plugin and five examples. Enable **Versine** under Community plugins and open **Start here**.

### Compare two settings

Press **F** on the slider or use the expand button on the drawing. In the beam example, set **A** at 1.2 m, slide to the midpoint at 2 m and set **B**. The header now reads B − A = +0.8 m. Click either saved value to return to it. Enable the loop between the pins and press Play. Choose **0.25×** to study small changes, **0.5×**, **1×** or **2×** to change pace.

To move a pin, scrub to another value and use the small button beside that pin. To clear a pin, recall it first and click the × beside it. Setting both pins at the same value keeps the last one you set. You can scrub anywhere while a loop is enabled. Playback returns to the selected interval when you press Play.

![Focus view with the difference between A and B](assets/focus.png)

### Share an animation

Right-click the drawing and choose **Export animated GIF…**. The animation uses the selected playback speed and loops back to the start. When looping is enabled it runs from A to B and back, even if B is smaller. **Save GIF** creates a standalone file that you can attach to a message. The recipient needs only an image viewer.

**Copy GIF file** appears where the clipboard can accept GIFs or on Linux desktop. On Linux this creates a temporary file for file pastes. Paste within 30 minutes while Obsidian is open. Copying another GIF or unloading the plugin removes the previous temporary file. Use **Save GIF** for chats that cannot paste files. A system share button appears when the device supports sharing the file.

Everything is generated locally. Closing the preview cancels an unfinished export. The GIF contains the diagram on a white background without player controls or surrounding notes.

## Install in another vault

1. Extract **interactive-svg-1.2.0.zip** into the vault’s hidden `.obsidian/plugins/` directory. The resulting `interactive-svg` folder should contain `manifest.json`, `main.js` and `styles.css` directly.
2. Reload Obsidian. In **Settings → Community plugins**, enable **Versine**.
3. Copy the demo’s **Diagrams** folder into your vault. Add one of the following embeds on its own line.

```md
![[Diagrams/beam.svg]]

![[Diagrams/one-file.svg|420]]

![[Diagrams/mohr-facet.html]]

![](Diagrams/section-stress.html)

![[Diagrams/beam.svg|a = 1.7 m]]
```

The last line opens the beam at 1.7 m. Add a width after it if you need one, as in `![[Diagrams/beam.svg|a = 1.7 m|420]]`.

The beam example pairs a still SVG with a same-name HTML file in the same folder. Keep both files together. The still works in other Markdown readers. The shear example stores all its settings in a single SVG. You can also embed a compatible HTML page directly, even when Obsidian hides HTML files in its file explorer.

## Controls

| Gesture | Result |
| --- | --- |
| Drag the drawing horizontally | Move relative to the current setting |
| Click or drag the track | Jump or scrub to a position |
| Click the readout, or Enter on the slider | Type a value. Enter confirms, Escape cancels |
| F | Enter or leave focus view |
| A or B | Pin the current setting or clear that pin at the same setting |
| 1 or 2 | Recall A or B |
| L | Toggle looping between two distinct pins |
| Play or Space | Play back and forth, or pause |
| Click a playing drawing | Stop at the nearest setting |
| Left or Right | Move one setting, or ten with Shift |
| Home or End | Go to the first or last setting |
| Double-click or Escape | Return to the starting setting. Escape stops playback first |
| Up or Down | Leave the slider. In Live Preview, step onto a diagram from an adjacent line |
| Right-click | Copy an embed at this value, copy a PNG, save a static SVG, export an animated GIF, or open the source in its default application on desktop |

The track fills from zero when the values cross zero. The small mark below the track takes you back to the starting setting. The readout may add trailing zeros to keep decimal points aligned. The diagram itself keeps its original labels.

Press shortcuts while the slider has keyboard focus. Escape closes focus view first. Pins, speed and selection last for this viewing session. Moving a slider never edits the note. Separate copies of one diagram share data and have independent controls. Playback starts only on request, pauses while hidden or unfocused, and follows the operating system’s reduced-motion preference.

## Compatible files

Versine reads diagrams containing a sequence of SVG drawings and a value for each one. Ordinary SVGs, general interactive websites and unsupported files keep their normal Obsidian behavior. To author a diagram, supply a JSON object in an HTML `<script id="frames" type="application/json">` or in an SVG `<metadata id="frames">`. In SVG, XML-escape the JSON or place it inside CDATA.

- `label` names the variable, `values` gives one number or string per setting, `start` is a zero-based index and `unit` is optional.
- `svgs` holds complete SVG strings. Alternatively supply `parts` as a list of strings and `frames` as lists of zero-based part indices. Concatenating the parts for a setting must give a complete SVG.
- All settings must share a canvas. Each root must declare the SVG namespace. Supported elements include groups, titles, descriptions, rectangles, lines, circles, ellipses, polylines, polygons, paths, text and tspans. Use presentation attributes for shapes and text. Scripts, styles, external references, links, images and filters are rejected inside frames.
- Input limits are 4 MiB per file, 4,194,304 characters of expanded SVG, 200 settings, 2,000 elements and 20,000 numeric parameters per setting.

Prefer the embeds above. The plugin reads their frame data without running page scripts. For older notes, it can also recognize local HTML iframes and resolve moved files by name inside the vault. Obsidian may start loading an iframe before the plugin sees it. Only use iframes and open external pages you trust.

## Build and test

Everything needed is in this repository. The tests and the demo vault share the seven engineering diagram files in [`fixtures/`](fixtures).

```sh
npm ci
npm test
npm run build
npm run test:obsidian
npm run bench:memory
npm run bench:render
npm run release
npm run test:demo
```

The desktop harness needs Linux, an X11 display and Obsidian on PATH. Set `OBSIDIAN` to an alternate executable. It uses a fresh temporary profile and vault, remote debugging on a random local port, and software rendering. Use an isolated display such as Xvfb on a headless machine. `npm run release` writes the installer and demo vault to `dist/`. Release packaging and the demo test also require Python 3.10 or later. No npm dependencies are needed at runtime.

See [implementation and measurements](PERFORMANCE.md) for what the tests cover.

## The name

The [versine](https://en.wikipedia.org/wiki/Versine) is an old trigonometric function, 1 − cos θ. It measures how far an arc rises above its chord. The logo is a string hung from two pins, with a weight sliding along it. The string keeps its length, the V keeps changing.

The mark is available as [SVG](assets/logo.svg) and [PNG](assets/logo.png).
