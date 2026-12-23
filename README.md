![Versine](https://raw.githubusercontent.com/fzizzle/obsidian-versine/2418d23c200b715ba5b2e658e2867997a1dff1ab/assets/banner.svg)

Drag, play and compare interactive diagrams in Obsidian’s Reading view and Live Preview. Versine works offline with SVG and HTML files that contain a sequence of drawings. Ordinary SVGs stay still.

**[Download Versine for Obsidian](https://github.com/fzizzle/obsidian-versine/releases/download/1.2.0/interactive-svg-1.2.0.zip)** · Version 1.2.0 · Requires Obsidian 1.8 or later

## Install

1. Unzip **interactive-svg-1.2.0.zip**.
2. Move the **interactive-svg** folder into your vault’s hidden `.obsidian/plugins/` folder. Create `plugins` if needed. The script should now be at `.obsidian/plugins/interactive-svg/main.js`.
3. Restart Obsidian. In **Settings → Community plugins**, turn on community plugins if prompted, then enable **Versine**.

## Try it

**[Download the demo vault](https://github.com/fzizzle/obsidian-versine/releases/download/1.2.0/Versine-Demo-1.2.0.zip)** to try five diagrams in a separate vault. Unzip it, open **Versine Demo** as a vault in Obsidian, enable community plugins and open **Start here**.

### Try one diagram in your own vault

Right-click [one-file.svg](https://github.com/fzizzle/obsidian-versine/raw/2418d23c200b715ba5b2e658e2867997a1dff1ab/fixtures/one-file.svg), choose **Save link as**, and save it in your vault. Add this line to a note and move the cursor to another line.

```md
![[one-file.svg]]
```

Drag the drawing or press **Play** to see a square change shape. Click the number beside the slider to enter a value.

- **Compare two values.** With the slider focused, press **F** to expand the diagram. Press **A** at one value and **B** at another. Press **L** to loop between them, then **Space** to play or pause.
- **Share an animation.** Right-click the drawing and choose **Export animated GIF…**. Save the GIF to share it outside Obsidian. An active loop limits the export to the selected interval.
- **Reuse a setting.** Choose **Copy embed at this value** and paste it into another note in the same vault.

On Linux, **Copy GIF file** saves a temporary file outside your vault so other apps can paste it. Versine removes it after 30 minutes, when you copy another GIF, or when the plugin unloads.

[MIT license](LICENSE) · [Report a problem](https://github.com/fzizzle/obsidian-versine/issues)
