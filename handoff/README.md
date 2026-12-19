# Avantor SignalPlan · Project handoff

**Start here when moving to another computer or a new ChatGPT or Codex session.** This is the working history, product brief and maintenance guide for the existing planner. The parent folder is the full application. Use the current `main` branch to continue development.

[Copy the starter prompt](./PROMPT.txt) · [Open the repository](https://github.com/Gabelebron/signalplan-wireless-pages) · [Download the full source ZIP](https://github.com/Gabelebron/signalplan-wireless-pages/archive/refs/heads/main.zip) · [Read the user guide](../README.md) · [Open the planner](https://gabelebron.github.io/signalplan-wireless-pages/)

## Pick up in a new chat

1. Paste [PROMPT.txt](./PROMPT.txt) into the new session. If GitHub is connected, select `Gabelebron/signalplan-wireless-pages`. The [plain Markdown handoff](https://raw.githubusercontent.com/Gabelebron/signalplan-wireless-pages/main/handoff/README.md) also works with a browser.
2. If that session cannot open the repo, attach the full source ZIP above. For a coding workspace, extract the ZIP and open the directory containing `index.html`, `studio/`, `backend/` and `tests/`. A Git clone also carries version history and the remote. The two smaller ZIPs inside the repo are AI setup packages.
3. Read the current source and recent commits alongside this document. Report the version inspected and any differences. GitHub write access and Firebase administrator access must be available separately for tasks that need them.

**To use the planner on another machine**, open the existing site and sign in with an approved work email. Shared maps are already in Firebase. There is no need to reinstall an AI helper, configure another key or import a copy of the team data. Browser-specific design defaults may need to be selected again.

## Last verified state

| Item | Snapshot on December 19, 2026 UTC |
| --- | --- |
| Application baseline | Version 22 adds full-sheet height readings, recovery for existing cropped maps and team save safeguards to the per-area height support in [`c5e97e0`](https://github.com/Gabelebron/signalplan-wireless-pages/commit/c5e97e00b8ee2124f2d554fb79f41b785145e16b). |
| Front end | GitHub Pages at the existing project URL. Version 23 adds manual upright entry for floors with no height evidence. Version 24 adds AP count comparisons. Version 25 tests the next two smaller counts after overlap adjustments and saved-layout checks, down to the number of pinned APs or one AP. Version 26 sets a combined 5 ft patch allowance per run. Version 27 uses green for runs within both length limits and red for runs over either one, including traced routes. Scaled maps, previews and reports show overall width and depth along the coverage bounds. Version 28 reads full-sheet legends and AI rack ranges, uses the upper endpoint and identifies unmatched rows as estimates. A local scan can recover heights on saved maps that still contain their legends. Entered AP heights, explicit row overrides and placements are preserved. Version 29 inspects small PDF dimensions at higher resolution and can estimate scale from an explicit total plus an AI building outline. Previously analyzed unscaled images without APs are eligible for local recovery on open. Version 30 checks title margins before the longer scan on existing AI outlines. Users can skip this recovery. The placement worker remains at `v=29`. |
| Hosted AI | Firebase project `avantor-site-budget-planner`, functions codebase `signalplan`, callable `signalplanRead` in `us-central1`. The updated function was active and team hosting enabled at handoff. |
| Validation | All 130 Node tests across 18 files passed in version 30, including area and perimeter recovery, conflicting scale safeguards, mixed rack legends, height ranges, overrides, RF clearance, save and reopen, cable thresholds, traced routes, perimeter measurements, CSV and report checks. Earlier Firebase emulator sessions checked map reopens, access, concurrent edits, disconnects and recovery. A full-page PDF import was checked locally with empty simulated AI height readings. |
| Outstanding check | A new live OpenAI request on an approved drawing with known heights has **not** been verified for this release. The site and service deployment checks do not measure recognition accuracy. |

The same repo serves the public site. No team drawings, customer exports, private account lists, access tokens or OpenAI secret belong in this handoff. The source ZIP is a code snapshot. Firebase holds the live records and access rules. Google Secret Manager holds the server credential.

## What the owner wants

SignalPlan helps a small team turn office and warehouse floor plans into preliminary Wi-Fi access point (AP) layouts and copper run estimates. Make common tasks obvious, use short labels and explanations, and keep the existing Avantor branding. Improve behavior for different drawings, buildings and floors. Avoid site-specific coordinates, desired AP counts or filenames in planning logic.

| User decision | Behavior to preserve |
| --- | --- |
| One shared workspace | Four approved accounts, full work email and password, password recovery, no public project list and no new local drafts. Everyone on the approved team can edit the shared maps. |
| Files first | Choose files or PDF pages, name the project and maps, then **Save & measure**. A project groups multiple floors or buildings. Rename in place. Move to Trash, undo and restore are shared actions. |
| AI is a deliberate action | Import and initial measurement run locally. Mark MDFs and IDFs in any order. **Analyze with AI** sends just the selected map and design brief. Adding another map, comparing layouts or editing a height does not need another analysis. |
| Preview before replacement | When scale is usable, analysis opens the AP preview automatically. If scale is missing, explain how to confirm one dimension and resume. After AI, offer **Review layout** or **Compare layouts**. The user should never have to run a second auto-place step. |
| Controls stay visible | Keep both layout choices, both coverage goals, **Add MDF**, **Add IDF** and **AP list** at the top of the right panel in the editor and preview, even if both layouts match. On mobile the panel sits below the drawing. Keep the short hover and keyboard tips. |
| Clear units | Display feet and square feet. A floor uses pixels for drawing coordinates and metres internally. `ppm` means pixels per metre. Convert at input and output boundaries. |

Analysis saves findings to the shared floor. **Apply layout** or **Apply estimate** commits the proposed APs. Main-workspace changes save to the team. When a user sees zero APs, check the selected map, scale and preview state first. Review the boundary, obstacles, exclusions, cable reach and fixed mounts before changing the AI prompt. **Compare layouts** recalculates locally. **Design & AI → Analyze again with AI** makes a fresh request.

## How a drawing becomes a layout

1. **Read and scale.** `studio/imports.mjs` opens PDFs, images and backups. `sheet.mjs`, `dimensions.mjs`, `bands.mjs`, `regions.mjs`, `footprint.mjs` and `shading.mjs` handle evidence, isolation, rotation and geometry. `analysis.mjs` also runs local OCR. Prefer consistent printed dimensions. Surface uncertain units, scale warnings and provisional estimates. Keep a known-distance fallback. A height label must never calibrate a floor span.
   For small exterior dimensions, `perimeter.mjs` locates thin page-edge rules with extensions and tiny centered captions. Re-render a limited number of original PDF windows and require horizontal and vertical scales to agree within 2.5%. For images without spans, `area-scale.mjs` checks for a labeled total and a usable AI outline. The estimator uses the polygon area. It is disabled for mixed views, scale warnings, manually edited boundaries and existing placements. Area cannot override a scale or a conflicting length. The app checks for releases while active without reloading.
2. **Ask AI for evidence.** [backend/engineering.mjs](../backend/engineering.mjs) is the source of the wireless engineering master prompt, structured output schema, request builder and response handling. The deployed configuration uses `gpt-6.3-astra`, original image detail and `store: false`. `studio/design.mjs` and `preferences.mjs` build the settings and optional site instructions. Treat sheet text as data. Only use approved maps. No key goes into the browser, site notes or chat.
3. **Validate observations.** `studio/analysis.mjs` converts normalized 0–1000 coordinates into drawing pixels, bounds the results and parses height labels with explicit units. The model supplies dimensions, boundary, walls, racks, areas, office and warehouse spaces, checks, heights and labeled closets. `studio/planning.mjs` combines accepted features and preserves marked rooms.
4. **Plan locally.** `studio/app.mjs` orchestrates `analyzePlan` and `autoPlan`. `placement-worker.mjs` runs `planning.mjs` in the background. `engine.mjs` scores grid and aisle locations against obstacles, signal, spacing, exclusions and cable reach. `balance.mjs` supplies an alternative starting layout and coverage limits. `counts.mjs` tries successively smaller counts, moves free mounts, tries adding sites back and rechecks options against the final Full Coverage reference. For speed it samples up to roughly 1,400 eligible locations, limits movement on large maps and stops after two misses below the best count once it has tested four reductions or runs out of removable APs. It also checks a qualifying smaller saved layout. This is a heuristic. Comparison rows stay in the preview, outside the shared project. Editing equipment clears the comparison until the next calculation.
5. **Review and save.** `studio/ui.mjs`, `preview.mjs`, `map.mjs` and `studio.css` render the controls, map, AP inventory and comparisons. `storage.mjs` handles the AP schedule, CSV and print output. Editable JSON keeps the map settings and geometry. Exports cover the active map.

## Decisions that are easy to break

- **Exports v35** adds two local downloads for the applied map. `studio/takeoff.mjs` uses the existing equipment and cable functions, including individual overrides. `studio/cabler.mjs` generates a numbered tabloid PDF and paginates at 36 drops. `studio/materials.mjs` fills a printable Excel template with per-AP rows, formulas and their cached results. Keep the caches, formulas, parts assumptions and the 500-AP schema limit in sync. Rebuild the committed template from the repository root with `node scripts/materials-template.mjs` in an environment with `@oai/artifact-tool`. Browser exports only load the local files under `studio/vendor` and the template on demand. License notices are in that folder.
- Version 35 passed 141 Node tests, including export checks for pagination, pack rounding, custom gain, length checks and missing inputs. PDF render checks and workbook readback included a historical 32-AP example kept outside the repository. There are no Firebase schema, auth or AI changes. Purchasing references are estimates. Check product variants and mounting conditions before ordering.

- **Layout names and stored values differ.** Avantor Standard is the leaner default and still uses `balanced`. Full Coverage still uses `standard`. Keep the mapping in `studio/ui.mjs`. Switching labels or reversing saved keys would silently change old projects. Full Coverage is a goal, never a guarantee.
- **Coverage goals are separate.** With one AP at target, trimming may give up at most two percentage points if at least 97% remains. A weaker baseline cannot lose further primary coverage. Protect priority samples and check overlap. The two-AP goal protects the first and second qualifying signals. Existing efficient layouts may be retained when they pass the checks. See [calculation notes](../README.md#calculation-notes).
- **Placement v32** measures the 90-cell map grid and checks a second 180-cell grid along the longest side. The 97% goal uses unrounded counts on both. If either misses, `gap-sites.mjs` searches around missed cells, parallel aisles and facing rack ends. `counts.mjs` tests eligible moves, additions and lower counts using the same radio and cabling model. Keep the lean result when improving a larger reference would disqualify it. At 97–98% on the finer grid, eligible single-coverage proposals of up to 64 APs get a final search for more margin at the same count. This preserves the overlap floor and skips retained saved layouts. The two grids can disagree in narrow aisles. A failed search shows a warning. Preview metrics stay out of shared records. Keep the page import map and explicit worker imports in sync.
- **Hardware follows usage.** Blue office markers default to Aruba AP-635 with integrated antennas. Purple warehouse markers default to AP-634 with an external AP-ANT-311 estimate of 5 dBi net at 5 GHz. Confirm the installed antenna. AI area labels, geometry, facility and manual corrections affect assignment. Manually placed, moved or corrected APs can be pinned. Applying another layout replaces unpinned mounts and their routes.
- **HazLoc v33** uses the existing AP-565EX model and 5.4 dBi planning gain. Users can click a numbered preview AP to open its model field. Keep the orange hexagon and cable ring tied to the resolved model in `markers.mjs`. The underlying office or warehouse area sets the height. The default area policy never selects HazLoc. Changing a model pins the AP, preserves the cable route, and refreshes both coverage checks. Keep regional part numbers and site classifications out of automatic assignment.
- **Use the actual mount height.** Set warehouse and office heights separately in **Edit heights**. A manual value takes priority. Auto prefers a printed AP height. Otherwise estimate 3 ft above the highest known warehouse rack, capped at a known ceiling. A printed ceiling alone is an estimate. With no evidence the defaults are 30 ft warehouse and 10 ft office. **I don’t know** shows available comparisons for the same APs, one area at a time. Percentages describe the whole floor. With no rack or ceiling constraints, the usual trials are 25/30/35 ft and 8/10/12 ft.
- **Rack height has its own field.** `studio/heights.mjs` resolves `cfg.heights` and `heightEvidence`. A row’s `rackHeight` override takes precedence over its AI `readHeight`, then the typical height. Rectangle `h` is depth in pixels. Editing a row can change the inferred warehouse mount. A straight radio path above a known rack clears it. Otherwise the configured crossing loss applies. A row marked unknown keeps the full loss. `height-ui.mjs` renders evidence and warnings. Legacy plans can retain `cfg.height` and `cfg.rise`.
- **Cable limits are exact.** The fixed link is limited to 90 m (about 295.3 ft), and the full channel to 100 m (about 328.1 ft) or a tighter site limit. Include AP height and extra vertical travel for area-based settings, service loops and patch cords. Use the selected room or the nearest by right-angle route length. Verify actual tray paths. Pinned runs can remain flagged.
- **Patch cords total 5 ft per run.** Both ends share this allowance. Version 26 sets `cfg.cords` to 1.524 m for new floors and for older team or imported floors without `cfg.patchAllowanceVersion`. The validated floor carries the updated value immediately. The next normal save persists it and the version marker. Later manual changes persist. Keep the existing service loop, route and mount settings separate.
- **Estimates need field checks.** The 5.2 GHz model uses a sampled grid, distance, gain, client and AP power, margin and obstacle loss. It does not simulate full antenna patterns, reflections, interference, roaming or capacity. Validate loaded aisles and representative clients on site. There is no Ekahau integration.

## Shared state and access

- The PDF importer inspects the selected page before cropping. `studio/sheet-heights.mjs` extracts labeled dimensions with explicit units, including adjacent rotated fragments. The map stores `sheetHeights` separately from the AI response in `heightEvidence`. Save the typed measurements and counts only. Preserve the image and coordinates on recovery through **Drawing → Read heights from PDF**. Page-level elevations do not establish which load sits on which beam. Retain the frame warning and never use beam or pallet dimensions for scaling or automatic AP mounting.
- A local Firebase event can precede the server acknowledgment. The save queue waits for the write promise, preserves newer pending edits and checks the current account and map. `syncStatus` prioritizes failures, offline state, outstanding writes and newer team versions before showing Saved. Draft previews still need Apply. There is no new browser store for unsaved maps.

- `studio/team.mjs`, `signin.mjs` and `access.mjs` handle the Firebase session, team access check and work-email recovery flow. The reset address filter is a UI safeguard. Server rules determine data access. `scripts/rules.mjs` contains the rules template. Deployed rules and membership are managed separately.
- `studio/projects.mjs` reads and writes under `signalplan/` in the existing Realtime Database. `catalog/{id}` holds listing metadata. `projects/{id}` holds the serialized body and revision. `drawings/{id}` holds the original image separately. `studio/maps.mjs` groups maps by `projectId`. The URL parameter `?project=` identifies a map key. Use `studio/schema.mjs` to validate saved files.
- Preserve revision and conflict handling, undo, Trash, restore and the legacy recovery flow. Never reseed the database to fix a missing item without checking sign-in, the selected project, maps and Trash. Other applications share the Firebase project. Keep changes scoped to SignalPlan.
- `backend/index.mjs` checks authentication and membership before analysis. The current team allowance is 30 requests per UTC day. `SIGNALPLAN_OPENAI_API_KEY` is the deployed secret name. The normal path is hosted. `studio/relay.mjs` and `scripts/signalplan-ai.mjs` support the optional helper. A new development machine needs no secret to read source or run the test suite.

## Run and verify from a clean copy

Use the repo root. These commands work with the tested Node.js 24 environment. The Firebase function targets Node.js 22. The static app and test suite need no root package install.

```sh
git clone https://github.com/Gabelebron/signalplan-wireless-pages.git
cd signalplan-wireless-pages
git status -sb
git log -5 --oneline
node --test tests/*.test.mjs
```

With an extracted archive, skip the Git commands and run the tests in the extracted repo root. For a focused check, run `node --test tests/heights.test.mjs`. The [tests directory](../tests/) also covers scaling, AI observations, hardware, previews, placement, routes, authentication, project conflicts and grouping.

For static inspection, run `python -m http.server 8295 --bind 127.0.0.1` and open `http://127.0.0.1:8295/`. **A normal localhost page still points to the configured Firebase project.** For isolated UI testing use `?emulate=1` on localhost with separately running demo Auth and Database emulators on ports 9099 and 9000, project `demo-signalplan`, synthetic users, rules and fixtures. The URL alone does not start or populate the emulators. The hosted AI client checks for the official Pages hostname.

For the optional integration check, run disposable Firebase Auth and Realtime Database emulators for `demo-signalplan` on loopback ports 19099 and 19000. Run `node scripts/check-shared.mjs --disposable-emulators`. This replaces the demo namespace rules and creates synthetic users and maps. Expected denied writes exercise access, stale revisions and Trash. The test uses the actual bundled client in separate Node processes and deliberately disconnects one session. No production login or OpenAI request is involved.

## Next verification and release

**Best next check when requested.** On an approved test map with clearly printed heights, compare the AI readings with the drawing. Check a second map without heights. Verify the editor distinguishes ceiling, AP and rack labels, preserves overrides and shows assumptions. Check the AP list, coverage, cable warnings and CSV after changing heights. Reopen the shared test map after save. A local test case with 25 ft racks and a 34 ft ceiling should compare 28, 31 and 34 ft. Avoid using a customer map for a smoke test.

For authorized releases, check the working tree and latest remote branch first. Keep the existing Pages URL and deploy only the intended changes.

1. The active site starts at `index.html` and `studio/app.mjs`. The original bundle under `assets/` supplies dependencies including PDF support. Keep the PDF worker and preload mapping paired. For UI changes update relevant version URLs in the HTML import map and stylesheet or entry script. Workers also have explicit imports in `app.mjs`, `placement-worker.mjs`, `planning.mjs` and `balance.mjs`. Check new worker dependencies for stale URLs.
2. Run regression tests and `git diff --check`. Push the intended commit to `main` when publishing. Check the GitHub Pages deployment for that commit and compare the live files. A successful Git push alone does not verify publication.
3. Hosted prompt, schema and function changes need a separate Firebase deployment. When authorized, install with `npm ci --prefix backend --ignore-scripts` and use `npx firebase-tools@16.0.1 deploy --only functions:signalplan --project avantor-site-budget-planner` from the repo root with the authorized administrator session. Reuse the configured secret. Check the function and team service afterward. Never run a blanket deploy against the shared project.
4. If shared AI code changes, refresh both setup archives and their download version links as described in [Maintenance](../README.md#maintenance). Keep machine-specific files, secrets, local exports and logs out of Git.
5. Update this handoff with the application commit, what changed, which checks ran and what remains unverified. Keep code publication, hosted AI deployment, actual AI recognition and browser trust checks separate. A prior site review request has no documented Google decision in this snapshot. Respect any browser warning.

## Useful history

| Change | Commit |
| --- | --- |
| Floor planning rebuild and feet-based shared data | `0a802eb` · `c504251` |
| AI drawing interpretation and team workspace | `8db6c7f` · `19df2b1` |
| Branding, recovery, naming, Trash and safe import dialogs | `69bae04` · `a0d158c` · `22f212f` |
| Guided previews, multi-map projects, explicit AI and rotated scans | `cae0a73` · `1d40781` · `4317f97` |
| Area-based hardware, persistent controls, leaner layouts and naming | `6467eab` · `5d812b5` · `c633521` · `323fe46` |
| Heights, rack clearance, comparisons and cable integration | `c5e97e0` |
