# ie2

Browser-based image editor for a clean, camera-like look. Live: **https://sunnq3.github.io/ie2/**

Everything runs locally in the browser; images are never uploaded. Every edit is baked into the pixels of the exported JPEG.

Previous, full-featured versions: **v3** https://sunnq3.github.io/ie2/v3/ · **v2** https://sunnq3.github.io/ie2/v2/ (branches `v3`, `v2`).

## Controls (one panel)

- **Clean-up** — *Fix JPEG blocks & banding*: smooths 8×8 compression blocks and stepped gradients already in the photo.
- **Lens fringing** — *Amount* and *Type* (green/magenta like most lenses, or blue/yellow like a simple lens). Modelled on measured lenses; only colour changes, brightness detail is never resampled:
  - *lateral CA*: blue vs green dominates, red vs green is small; lensfun-style radial polynomial, ~0 in the middle third and growing toward the corners; slightly decentred axis so the two sides differ
  - *longitudinal CA*: purple rims in front of the focal plane, green behind, only on out-of-focus edges (anywhere in the frame); focus is estimated from the image (gradient-ratio defocus map)
  - *purple fringing*: violet halo on the dark side of blown highlights, wider toward the corners
  - fringes are softened the way a Bayer sensor and demosaic record them, never crisp 1-px coloured lines
- **Grain** — real camera sensor noise added last: *Amount*, *Shadow grain* (how much it builds up in dark areas), *Colour noise*, and *Fill smoothed patches* (puts matching noise back only where an earlier edit removed it).
- **Size** — *Final size*: resizes first, before any other edit (area averaging when shrinking), so nothing added later is resampled.
- **Export** — *Quality*, *Protect grain* (keeps fine grain from being rounded away by compression), filename. Colour is always full resolution (4:4:4).

Views: Result, Original, JPEG (the decoded export file with its size and how much fine detail survived), hold to compare (or Space), zoom.

Pixels stay in floating point and are rounded to 8-bit once, at the end. With every control at its default the output is identical to the input.

## Metadata cleaner

**https://sunnq3.github.io/ie2/clean/** (`clean/`) — removes EXIF, GPS, XMP, IPTC, colour profiles, comments, content credentials and any other embedded data from one or many images, then downloads each as `cleaned-<random digits>.jpg`. The picture is turned upright, redrawn as plain sRGB pixels and saved as a new JPEG holding only the segments needed to decode it (not even a JFIF header). Each image shows a full report of what was in the original, field by field with its value (camera, GPS, XMP, IPTC, Photoshop, colour profile, PNG text, C2PA, embedded thumbnails, data after the image), and the cleaned file is read back to confirm nothing is left.

## Photo piece mosaic

**https://sunnq3.github.io/ie2/mosaic/** (`mosaic/`) — splits a photo into 100 to 2,000 pieces (squares, bricks, hexagons, triangles or shards) and gives each piece its own very subtle effect: grain, colour channel shift, noise or dither, 18 effects in all. Choose which effects are dealt and how strong they are, or pick pieces and set them by hand. *Show changes ×10* exaggerates the difference on screen. Saves a full-size JPG. `engine.js` does the pixel work in a worker.
