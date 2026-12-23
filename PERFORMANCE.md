# Versine implementation and measurements

## Plan and outcome

1. Use real engineering diagrams to define compatibility. Exercise HTML frame lists, shared parts, single-file SVG metadata, still images with HTML companions and local iframe links.
2. Parse off the UI thread, share identical data, and keep only the current SVG tree on screen. Reject unsupported content before creating nodes.
3. Make pointer movement and playback follow the display’s refresh rate. Check keyboard navigation, reduced motion, theme changes, file edits and cleanup in Obsidian.
4. Measure retained data and animation timing. Package a demo vault using the same production bundle as the installer.

## Memory

A single worker processes one source at a time. It validates SVG, interns shapes and strings, and transfers packed records and frame indices to the UI. Shapes share tag names, parent indices and attribute names. Packed records, offsets and frame indices each use 16 bits where their full range fits, with a 32-bit fallback. Each renderer caches up to 96 decoded shapes in a ring. Focus view moves the existing player and releases its extra controls on close. Other diagrams in the same window stop scheduling work while covered. Playback keeps interpolation data for a single segment and releases it on settling. There is no bitmap cache. Temporary canvases are used for PNG and GIF export.

The worker shuts down after 1.8 seconds idle. A diagram that remains outside the loading region for five seconds releases its renderer and data lease. CodeMirror can recycle the entire widget sooner. The editor remembers up to 256 recently removed positions and their pin, speed and loop settings per document. The last lease release removes the compiled file from the shared store.

Estimated retained JavaScript memory in Obsidian 1.15.1 on Linux, rounded to decimal kB. A warm player includes its diagram data. The measured examples use 47–48% fewer bytes for their typed arrays.

| Diagram | Data v1.0 | Data v1.1 | Warm v1.0 | Warm v1.1 | Warm v1.2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Beam | 94 kB | 71 kB | 129 kB | 93 kB | 94 kB |
| Hollow tube | 82 kB | 65 kB | 117 kB | 78 kB | 75 kB |
| Simple shear | 65 kB | 50 kB | 101 kB | 68 kB | 64 kB |
| Section stress | 111 kB | 89 kB | 121 kB | 84 kB | 84 kB |
| Mohr circle | 178 kB | 150 kB | 181 kB | 136 kB | 150 kB |

In v1.2, the five packed datasets measured 70, 65, 50, 89 and 149 kB respectively. The warm Mohr player used about 14 kB more than v1.1 in these runs, while the other four were within 4 kB. In the v1.2 test, dropping the last segment when stationary brought the warm Mohr estimate down from 158 to 150 kB.

The memory harness parses 20 independent copies per file. It measures the change in the renderer’s V8 heap after garbage collection against the mean of the before and after baselines, divides by 20 and adds the transferred array buffers. The warm measurement creates one detached player per copy, draws each segment and returns to the starting setting. Treat these numbers as estimates. They exclude native DOM and layout storage, the worker’s peak memory, Electron process overhead and GPU memory.

## Playback

The renderer changes only the attributes and text that need updating. It interpolates geometry between compatible settings, with labels from the nearest real setting. Incompatible paths and coordinate jumps greater than 24 canvas units snap to the nearer shape. For flat frames with different annotation counts, v1.2 matches compatible shapes from both ends of the list. Unmatched content and changes in nested structure switch at the midpoint. This keeps the Mohr point moving across all 60 intervals, including 22 where the element count changes. Reduced motion uses discrete settings throughout. Playback runs for two to six seconds each way, with eased turns and a short pause at the ends. Pointer events are coalesced into animation frames.

Version 1.1 skips unchanged shapes, restores only attributes that stop moving, and sleeps through endpoint holds. In reduced motion the player waits for the next visible step. Pausing, hiding the note or unloading cancels the pending wake-up.

### Synchronous SVG updates

Two consecutive runs of `node tests/render-bench.mjs` used the archived v1.0 runtime and then v1.1. Set `ISVG_RUNTIME` to the extracted plugin folder to compare a previous build. Each pass draws 720 positions on a detached SVG in Obsidian. The table shows the median time per update over seven passes after two warm-ups. Absolute times vary with machine load. This benchmark excludes layout and painting.

| Diagram | v1.0 | v1.1 | Time saved |
| --- | ---: | ---: | ---: |
| Beam | 16.81 µs | 15.56 µs | 7% |
| Hollow tube | 11.67 µs | 10.83 µs | 7% |
| Simple shear | 11.25 µs | 9.31 µs | 17% |
| Section stress | 13.06 µs | 10.28 µs | 21% |
| Mohr circle | 28.19 µs | 25.97 µs | 8% |

### Live playback

In consecutive runs of the Mohr playback test in Live Preview, both versions recorded 188 callbacks in 3.1 seconds with median and 95th-percentile frame intervals of 16.7 ms. The same SVG root was reused throughout. The mean synchronous update took 0.262 ms in v1.0 and 0.200 ms in v1.1. The 95th percentile fell from 0.7 to 0.5 ms. This reduces the time spent drawing on the main thread. Both runs were limited to 60 Hz.

Timings depend on system load. In a separate full integration run, v1.1 recorded 180 callbacks, a 16.8 ms 95th-percentile frame interval and 0.48 ms mean update time. After stopping and scrolling, the parser worker exited, two diagrams stayed loaded and no player had an animation frame scheduled.

In the v1.2 integration run, Live Preview recorded 182 callbacks with 16.7 ms median and 16.8 ms 95th-percentile intervals. Synchronous updates averaged 0.399 ms. The dot on Mohr’s circle was checked numerically against the midpoint for every adjacent pair of settings.

The desktop test measures requestAnimationFrame intervals during 3.1 seconds of Mohr playback and times synchronous SVG updates separately. These timings do not measure display latency or isolate browser rasterization. The test uses a 60 Hz Xvfb display with GPU acceleration disabled. Physical high-refresh displays, native mobile Obsidian and macOS have not been tested.

## Animated GIFs

An export uses one detached SVG tree sharing the original frame data, a canvas of at most 800 × 640 pixels and a temporary encoder worker. The plugin sends the worker a single raster at a time. The worker quantizes that frame to up to 128 colours, compresses it with gifenc and signals when it is ready for another. Export samples up to 20 frames per second with a limit of 151 samples on the outward journey. The return journey reuses the compressed frame blocks in reverse order. A forward stream larger than 8 MiB ends the export. Closing the dialog aborts pending work and revokes the preview URL.

The beam test produced a 12.6-second, 240-frame GIF at 1× and a 4.7-second, 88-frame GIF between reversed pins at 2×. Both were 800 × 518 pixels. FFmpeg decoded all frames and the return frames matched the forward frames in reverse order. The Linux file clipboard test used an isolated X11 display, compared the file bytes to the downloaded animation and checked removal on unload. To run that clipboard check, set `ISVG_TEST_FILE_COPY=1` for `npm run test:demo` on an isolated Linux display. It replaces that display’s clipboard.

## Checks

The 40 unit tests passed. They cover both storage formats, validation limits, malformed SVG, the five real fixtures, interpolation, shape reuse, theme switching, value parsing, copied labels, GIF scheduling and playback timing. The Obsidian tests cover Reading view and Live Preview, pointer capture outside the slider, keyboard operation, touch emulation, reduced motion, context menus, shared data with independent positions, live edits and reloads, virtualized notes, unsupported data, no script execution for direct embeds, inactivity and unloading.

The study test checks that focus view reuses the same SVG, compares two pins, loops in reverse at 2× and sleeps between steps at 0.25× with reduced motion. It checks keyboard and pointer controls, the 320-pixel touch layout, unchanged Markdown and cleanup with the dialog open.

The packaged demo opened in Reading view. Its five control rows fit at widths of 320, 480 and 680 pixels. Tests confirmed the signed bar fills outwards from zero, the thumb stays put when grabbed off-center, the start mark seeks precisely, and the slider’s tooltip stays hidden. Callouts, list items and returning to a recycled widget in a 2,000-line Live Preview note passed.

The export tests intercept the generated PNG and SVG before they reach the operating system. Native PNG paste, third-party chat apps, system sharing, native save dialogs and PDF export remain unverified. In the legacy iframe test, Obsidian logs a local-resource warning while trying the raw file URL. The plugin resolves the file through the vault and the test checks that the inline slider appears in both views.
