# SignalPlan

[Open the planner](https://gabelebron.github.io/signalplan-wireless-pages/) · [Original public workspace](https://gabelebron.github.io/signalplan-wireless-pages/shared.html)

SignalPlan opens your last draft or shared floor. A new browser opens the active floor from the original workspace. **Projects** lists shared originals above drafts on this device. Each first edit to an original creates an independent draft in the browser's IndexedDB. Export an editable project before changing devices or clearing site data. **Exported files contain floor details.**

Distances, settings, CSV schedules and printed reports use feet. Areas use square feet. Scale calibration also accepts metric references. Existing editable files keep their original units internally so older calibrations and planning assumptions still work.

## First floor

1. Use **Import plan** or drop a PDF, PNG, JPG or WebP into the window. Select a sheet if needed. Importing creates a new draft.
2. Check the proposed outline. Trace any polygon or click opposite corners for a rectangle. Confirm the PDF ratio only when the sheet is at the original print size. A scale shared across different views can be misleading.
3. If scale is missing, enter the width of the outlined area or click two points along a known dimension. For a rectangular room with a printed area, choose square feet or square metres, click opposite corners, and enter its area. Without two points, an area applies to the entire outlined polygon. Cross-check a second long dimension.
4. Review orange suggestions. Click one to reject or restore it. The detector looks for long orthogonal strokes and repeated parallel rack outlines. It can miss oblique, broken, shaded or irregular structures and mistake text or title blocks for walls. Material and contents must be checked manually. Add missing segments and racks from the toolbar. Excluded regions can optionally retain signal samples.
5. Mark an MDF and any IDFs. Set rise and drop, service loops and patch lengths under **Cabling**. The assumed routes are orthogonal. Select any AP to assign a room or trace the bends in its actual tray path, from room to AP. Review all crossings.
6. Choose the Aruba model and set client power, AP height, target, loss reserve, spacing and clearances. Enter net antenna gain for AP-634. Use **Auto-place APs** to review a proposal. Applying it replaces unpinned APs and their routes. Hand-placed and dragged APs are pinned. Click the pin control to release them.
7. Click a clear point in Coverage to inspect its strongest signals. Review gap samples, second-AP reach, placement warnings and long runs. Export the cable schedule, print a report or save the editable JSON.

Use **Projects** to switch floors, refresh the shared list or start a fresh sample. The planner reads shared data when opening a shared floor or loading the original project list. It preserves the calibrated drawing, model, AP positions, boundary, wall losses, exclusions and spacing where present. New radio and cable assumptions start at the studio defaults. The planner never writes to that workspace. The address for an open original includes its project name. Local drafts stay on this device and have no shared link. The original app and its sharing, recovery and multi-building features remain in `shared.html`. Anyone with access to that public workspace can read and change its data.

## Calculation notes

- Coordinates stay in original drawing pixels. One uniform pixels-per-metre factor supplies all physical distances. PDF text extraction recognizes conventional 1:n ratios and feet/inch scales. It does not OCR scans. Resized sheets and perspective photos need a reliable physical reference.
- The 5.2 GHz estimate uses the lower of AP conducted power and client EIRP, plus the AP peak or entered gain, minus the reserve, 46.77 dB at one metre, 10 n log10 of 3D distance in metres (minimum 1 m) and crossed obstacles. Radio inputs and attenuation values are provisional engineering assumptions. Each intersected rack box adds its loss once. Treat double lines as one physical wall.
- The primary and secondary percentages are shares of a grid with a maximum of 90 samples along the longer axis. A qualifying signal meets the configured target. Rack footprints and fully excluded regions are outside the denominator. Inspect small rooms manually. The displayed heat layer interpolates the grid.
- The candidate search uses a regular grid plus aisle centers. It rejects invalid mounting sites and runs outside copper limits when closets exist. A greedy search rewards new signal coverage, headroom, aisle locations and shorter runs, then removes redundant mounts. Nominal spacing caps the placement radius at 87% of the chosen spacing. Minimum separation is 65% of spacing adjusted for intervening loss, capped at 16 dB of adjustment. These are heuristics. The search stops at 160 APs or when candidates are exhausted. Existing pinned APs stay in place even if flagged.
- Unassigned runs use the nearest marked room by horizontal plus vertical map distance. For equal-length bends the planner favors fewer crossings. No wall penetration, firestop, bend radius or pathway clearance is guaranteed. A traced polyline uses the sum of its segment lengths. The link includes vertical travel and service loops. The channel also includes patch cords. The displayed limits of 295.3 ft fixed and 328.1 ft total are rounded. The checks use the exact 90 m and 100 m limits. Less than 16.4 ft (5 m) remaining is amber. CSV coordinates are relative to the upper left of the coverage bounds.
- The planner does not simulate antenna patterns, spectral interference, channels, throughput, capacity, roaming, stock variation or regulatory compliance. Validate mounting, environmental ratings, device support, power and cable paths with the site team. Survey with representative clients and loaded racks, then certify installed cabling.

## Reference material

[Ekahau AI Pro on Cisco Marketplace](https://marketplace.cisco.com/en-US/apps/404912/ekahau-ai-pro) describes environment modeling, automatic planning and survey calibration. SignalPlan uses an independent simplified model and has no Ekahau integration.

[HPE 630 Series QuickSpecs](https://www.hpe.com/psnow/doc/a50002582enw.html) and the [630 Series installation guide](https://www.arubanetworks.com/techdocs/hardware/aps/ap630/ig/AP-630_Install_Guide_EN.pdf) distinguish AP-635 integrated 7.0 dBi peak gain at 5 GHz and AP-634 external antennas. [AP-565EX hardware specifications](https://apps.juniper.net/hct/product/AP-565EX) give 5.4 dBi at 5 GHz. Using peak gain in every direction can overestimate coverage.

[Fluke Networks on channel and permanent-link testing](https://www.flukenetworks.com/blog/cabling-chronicles/channel-permanent-link-patch-cords-mptl-e2e-oh-my) explains the length checks. Equipment selection in a classified area requires site-specific approval. See [OSHA 1910.307](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.307).

## Maintenance

Serve the repository through HTTP or HTTPS. No build step is necessary. Use a recent Node.js release for the calculation tests.

```sh
python -m http.server 8295 --bind 127.0.0.1
node --test tests/planning.test.mjs
```

The application code lives in `studio/`. The original published bundle is unchanged. The studio import map redirects PDF.js's Vite preload helper to a local callback so importing a PDF does not start the shared app. Keep the PDF module path, preload mapping, and worker version together if updating the older bundle. The legacy page uses its original GitHub Pages base path.

Inter and Lucide are served locally under the licenses included in `studio/`.
