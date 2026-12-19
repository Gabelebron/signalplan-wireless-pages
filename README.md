# Avantor SignalPlan

[Open the team planner](https://gabelebron.github.io/signalplan-wireless-pages/)

**Continuing on another computer?** Open the [project handoff](./handoff/README.md) and copy the [ChatGPT or Codex prompt](./handoff/PROMPT.txt). The [complete source ZIP](https://github.com/Gabelebron/signalplan-wireless-pages/archive/refs/heads/main.zip) includes the handoff and tests.

## Team workspace

Use the full **@avantorsciences.com** work email and password for your approved account. Every signed-in teammate sees the same project list. Firebase Authentication handles credentials, and Realtime Database rules restrict the project paths to specific account IDs. The GitHub Pages site and its code remain public. The Firebase client configuration identifies the application and grants no data access by itself.

Choose **Forgot password?** on the sign-in screen and enter your work email. Open the reset link in your inbox, choose a new password, then return to SignalPlan. This updates the password for any other planner using that Firebase account. The form does not create accounts or confirm membership.

**Reset scope.** SignalPlan filters requests to the four approved work addresses. Firebase Authentication handles delivery to existing accounts and hosts the reset page. The browser filter cannot restrict independent calls to the shared Firebase Authentication service. Keep its roster in sync with the project rules when membership changes. Use `recipientDigest(email)` in `studio/access.mjs` locally to generate entries without checking addresses into the repository. These hashes are public and must never be used to authorize data access. Only the Firebase account IDs in the server rules grant project access.

**Projects** lists shared projects. Each can contain multiple maps for different floors or buildings. Use **Maps** to open, rename or remove an individual map, or add more. Trash retains the drawing and its rooms. Project names are shared across maps. Exports cover the current map.

Use the pencil beside any project to rename it. **Delete → Move to Trash** removes it from everyone’s active list. Choose **Undo** immediately or **Projects → Trash → Restore** later. All approved teammates can restore the original link, drawing and settings. Trash has no automatic expiry or permanent purge.

Changes save to the team. A project link opens the same project for another approved user. The initial save includes the drawing. Further edits save settings, notes, APs and drawing features. A revision check blocks stale edits and offers reload, recovery export or a new shared project. Wait for **Shared · Saved** before closing a tab.

**Apply layout** or **Apply estimate** saves the APs in a preview. To continue on another computer, wait for **Shared · Saved**, then open the same map link with an approved account. On a small screen the double check means saved. **Offline · Keep open** means the app needs to reconnect. Leave the tab open and click the status to export a recovery copy if needed. Closing or refreshing before confirmation can lose pending edits. **New team version** means another session updated the map. Open the status to load it.

The planner creates no browser drafts. Existing files from earlier releases are preserved. The administrator can import unmatched previous browser projects into the team using **Projects**. The legacy database state is a read-only recovery source for the same team. Team assignments are based on Firebase account IDs. When changing access, update only the signalplan rules with the approved IDs using the template in `scripts/rules.mjs`. Avoid granting read or write access at a parent path.

Distances, settings, CSV schedules and printed reports use feet. Areas use square feet. Scale calibration also accepts metric references. Existing editable files keep their original units internally so older calibrations and planning assumptions still work.

## First floor

1. Choose **Import plan** and select one or more files, or drop them on the workspace. Use **Save to** to create a new project or add maps to an existing one. Name each map and enter the required pages for a PDF. **Save & measure** checks the drawings on this device and saves each map separately to the team.
2. In **Map setup**, mark each MDF or IDF by choosing **Add MDF** or **Add IDF** and clicking its location. Repeat on other floors using **Maps**. When ready, open a map, review **Edit settings** if needed and select **Analyze with AI** to send that map to OpenAI. The planner uses that map’s marked rooms when calculating cable reach. Before analysis you can also choose **Auto-place APs** for local calculations. Once AI has read the map, the preview opens automatically as soon as the scale is ready. No other map is analyzed or changed.
3. If the app asks for scale, select a printed length and check its endpoints. You can also click both ends of a known distance or choose **Square feet** to enter the area inside the outline. For a plan with a scale warning, check the estimated size and verify a long span on site.
4. **Avantor Standard**, **Full Coverage**, **1 AP** and **2 APs** stay at the top of the right panel in both the workspace and the preview, including when both solutions match. On small screens, the panel sits below the map. Use **Add MDF** or **Add IDF** in that panel and click its location. Repeat in any order. The preview recalculates APs and cable lengths for each new room. Check the proposed runs, wall and rack crossings, and longest channel. Use **Drawing** to inspect the boundary and obstacles.
5. Choose **Apply estimate** or **Apply layout** and wait for **Shared · Saved**. **Coverage** shows predicted signal and gaps. **Cabling** lists runs in feet. Select a run to trace the actual route. Verify rise, slack and patch allowances.
6. Click a numbered AP or open **AP list** to see each area, model, gain and cable estimate. Blue circles indicate office APs and purple circles indicate warehouse APs. An orange hexagon marks a hazardous-location AP. In Cabling the ring keeps the marker color and the center indicates cable status. A manual area or model change pins the AP. Auto follows the selected assignment policy. Preview corrections apply at that exact location in layouts that contain it. Apply the chosen layout to save. Changes in the main workspace are shared immediately and can be undone. Use **Download AP list (CSV)** to export the schedule.
7. To mark another room after applying, choose **Add IDF** or **Add MDF** at the top of the controls panel. Click its location on the map. This updates cable estimates and keeps APs in place. To try new positions, choose **Compare layouts**. This runs locally without a new OpenAI request. **Add one AP manually** waits for a map click. Dragging or manually adding an AP pins it. Applying a new layout replaces unpinned APs and their routes. Use Undo to reverse the change.

SignalPlan reads horizontal and vertical labels on your device when the sheet lacks a usable printed scale. On scanned warehouse plans it looks for a building boundary and separate rack rows. If enough independent lengths agree across both directions, check the estimated floor size and review the proposed APs. After a scale check, a pending AI preview opens automatically. **Quick guide** in the toolbar explains the steps at any time.

**Small print and unscaled images.** When a PDF has tiny dimensions at the sheet edges, SignalPlan can render just those labels at higher resolution. It checks for readable units and agreement between the two axes. Where no lengths are available, it can also use an explicit total floor area with an AI-detected building perimeter. Image totals are checked again on an enlarged crop. The area estimate assumes a single floor with consistent proportions. Verify that the boundary matches the printed total, especially on sheets with additions, future rooms, or separate buildings. Confirm a known span before installation.

Reopen a previously analyzed, unscaled map with no APs to try local recovery on the saved drawing. When a preview is available, **Apply estimate** saves the selected layout. Reopening on its own does not change the shared floor or rerun the paid AI analysis. If an update notice appears, open the newer version in a new tab after your work saves.

On rotated drawings and site plans, SignalPlan checks printed spans in both directions. When at least four independent spans of different lengths agree but units are missing, it can offer a preview **assuming millimeters**. Review the size in feet, click **Review** to inspect the marked endpoints, and check the proposed outline against the exterior walls. A large shaded building can supply an initial outline. Use **Adjust boundary** if it includes a parking lot or misses a wing. If measurements disagree or the drawing has no usable scale, enter one known distance.

**AI analysis complete** means the drawing has already been read. If you closed a preview, choose **Review layout** to reopen it. After applying, **Compare layouts** opens Avantor Standard and Full Coverage with your current equipment rooms. Both choices stay available when identical. The coverage goal can target one or two APs at each location. The 2+ APs percentage estimates how often two signals reach target strength. Applying saves the layout and goal. **Design & AI → Analyze again with AI** sends a new request. Check the layout before applying it. Dashed lines compare two right-angle routes, preferring a path inside the outline where possible. Trace actual pathways in **Cabling**.

## Design and AI

Open **Design & AI** for the facility type, primary devices, AP model, warehouse and office mounting heights, minimum signal, maximum channel, rack load, coverage priority and secondary coverage goal. Changing facility or device populates editable starting estimates. Verify the actual radio and client settings. Rack load affects new rows. Existing rack rows keep their assigned losses unless you explicitly apply the new setting to all of them.

### AP and rack heights

**The floor stays cropped.** SignalPlan reads explicit height labels on the entire selected PDF page before cropping the floor plan. Check the height summary, or select a rack to see its source. Expand **Elevation details** for beam levels and pallet load heights when available. Upright height measures the steel frame. Stored goods may extend above it. Confirm the actual top of stock and AP mounting heights before relying on the estimate.

**Recover heights on an older map.** Open **Drawing → Read heights from PDF**, select the original drawing, choose the page with the elevations if asked, and review the readings. Choose **Save heights**. This saves the readings to the current map and retains the crop, scale, AP positions, routes and individual overrides. The source PDF stays on the device. No new AI request or layout is required. Undo can reverse this change.

**Mixed rack heights.** The full-sheet reader checks the legend for pallet racks, shelves and forklift tunnels. For a 24–26 ft range it keeps both values and uses 26 ft in calculations. Rows with their own readings keep them. Unmatched rows can use the tallest listed height as a labeled estimate. Check these estimates in **Design & AI**. You can enter a different height on a row or mark **Height unknown** to keep the full crossing loss. An isolated shelf reading does not establish the height of other rack types. Sheets with multiple plans still need review.

On older maps where the legend is still visible, SignalPlan can recover the readings locally. Choose **Drawing → Save recovered rack heights** when offered. Opening the map alone does not write to the team project. Entered AP heights take priority over Auto.

For an existing image with no rack height evidence or default, choose **Drawing → Enter upright height** to record a verified common frame height in feet and the number of matching labels. This keeps the PDF on your device and marks the value **Entered**. A legacy map retains its saved AP height and cable allowance. Choose **Edit upright height** to correct it.

Choose **Analyze with AI** to look for explicit mounting heights, ceiling or clear heights, and rack tops for the current map. The importer keeps these readings separate from plan distances. Use **Edit heights** in the preview or **Design & AI** to change warehouse and office AP heights independently, in feet above the floor. Existing projects keep their previous settings until you edit them or run a new analysis. Height changes in the preview take effect on the shared floor when you apply the layout.

- **Auto** prefers the AP height printed for that area. In the warehouse it can estimate 3 ft above the tallest known rack, capped at a printed ceiling. Otherwise a printed ceiling is an estimate. With no evidence, the starting heights are 30 ft for warehouse APs and 10 ft for offices. Confirm these on site.
- **I don’t know** uses an estimate. The preview compares whole-floor coverage for the same AP positions while changing one area at a time. It shows over-limit cable counts where rooms are marked. A tight gap between the rack and ceiling may leave no alternative heights. Change a height and choose **Update preview** to recalculate placement locally.
- **Rack height** supplies a default for missing rows. To correct an individual row, select it on the map and enter its height or mark it unknown. A row override takes priority over a row reading, which takes priority over the default. Check stock height and rack contents in the field.
- Vertical travel for a run uses the AP mounting height plus the extra vertical cable allowance. Loops and patch cords are separate. Check real tray routes, drop lengths and equipment locations. Older single-height projects keep their original vertical allowance until converted.
- Each AP run includes **5 ft total for both patch cords combined**. This applies to new and existing floors. Service loops keep their separate setting. If a particular run requires different allowances, review **Cable settings** for that floor.

An optional checkbox reuses preferences for the current account in this browser. Floor instructions always stay with the project and its JSON export. Teammates can see them. Keep credentials out. Review the wireless engineering prompt in the same dialog. The prompt guides OpenAI to identify floor features, priority areas, mounting restrictions and uncertainties. It treats printed notes as evidence. Site instructions steer AI review. Use **Drawing** to mark hard restrictions or priority areas yourself.

**Avantor Standard** is the default for new layouts on every floor, including AI-assisted imports. **Full Coverage** may use extra APs to fill more gaps. Check both estimates before applying a layout. Hover over either choice or focus it with the keyboard for a short explanation. Preview shows both AP counts and estimated coverage on the same sampling grid.

Open **Compare layouts** and expand **Compare AP counts**. **1+ AP** measures coverage on the map. **Fine** checks coverage on a second grid with twice the resolution along the longest side. **2+ APs** measures overlap on the map. Extra APs can improve overlap while leaving gaps in the same places. The summary compares both changes in percentage points.

The planner aims for at least 97% on both grids using the same signal threshold, heights, obstacles and floor boundary. When either check falls short, it searches near gaps and between rack ends, tries moving unpinned APs and adds a mount only for a coverage gain. It then tests smaller counts and eligible saved layouts. A failed check names the first limit missed. **Avantor Standard** recommends the smallest passing layout found. **Best fit** means the search fell short. Review the scale, wall materials, actual rack loads, room locations and gaps before applying. A bounded search can miss other solutions, and both grids are predictions.

With the **1 AP** goal, the planner allows up to 0.5 percentage points of net coverage loss per AP saved, capped at two percentage points overall. At least 97% must remain for any loss. If Full Coverage is already below 97%, every point it covers must stay covered. Previously covered priority points are protected. Any new gap must still have a signal within 5 dB of target. Overlap can drop by at most 15 percentage points or 20% of its previous value, whichever is smaller. The preview shows the floor's overlap limit. These are planning preferences. A device that needs two strong signals should use the **2 APs** goal, which preserves each first and second qualifying signal wherever present.

Both options keep pins and respect mounting exclusions, spacing and cable limits for new positions. Existing pinned warnings remain visible. If an eligible saved layout passes at the recommended smaller count, the planner keeps its AP locations and manual routes. Verify the drawing scale, actual loaded rack heights, coverage and roaming on site before installation.

Use **AP layout** in the preview to switch between the two proposals and compare the closest pair and two-AP coverage. Changing layouts does not contact OpenAI. Only applying a proposal changes the saved AP list.

Previewing a layout uses a local calculation. Aisle or zone priority changes the score for qualifying samples. The dual goal rewards a second AP at the target and reports the fraction reached by at least two. The overall coverage denominator stays the same. Priority coverage is reported separately. Physical channel and fixed-link ceilings always apply, including when a site limits channels further.

## Reading dimensions and features

SignalPlan first checks the direction of PDF words. For scans it looks for a clearly divided title strip along one edge and turns that strip to the bottom. Sheets without a clear direction keep their supplied orientation. Use **Rotate drawing 90° left** beside the zoom buttons to correct a sheet. Undo and Redo include the rotation. The drawing, APs, cable bends, closets, walls, racks and dimensions turn together.

On a single floor with a missing paper ratio, a scale warning can still allow **Apply estimate**. This requires six or more consistent measured spans with visible lines and endpoints, including overall dimensions and shorter spans on both axes. The preview identifies assumed millimeters. Check a known distance before applying. Conflicting scales and explicit not-to-scale warnings still require review. An unscoped CH note appears for confirmation without changing your mount heights.

The local reader works with PDF text and pixels. It looks for labeled horizontal and vertical spans with extension marks at both ends. Longer spans take precedence over small rack details. Automatic scaling requires independent PDF spans with at most 2.5% spread, no conflicting readings and no warning about the sheet scale. OCR, AI, single references and drawings marked NTS require review. A preview can use a provisional scale without changing the shared floor. On an isolated plan with a scale warning, this requires at least three consistent native PDF spans of 90 pixels or more covering both axes. Supplemental AI and OCR readings remain available for inspection. Conflicting native PDF readings or an inconsistent printed ratio require a manual choice. The percentage compares the readings to each other. It does not guarantee accuracy. Use a verified field distance when in doubt. Older projects retain their image. Import the source PDF as a new map to run a fresh crop and scale analysis.

Images and scanned sheets without usable labels can run local OCR. This downloads the bundled recognition engine on demand. No API key is required. Local detection checks colored rack rails and estimated exterior walls. Materials, losses, mounting heights and equipment room locations require review.

### Connect OpenAI once for the team

Use a dedicated OpenAI project key and monitor its usage. The administrator chooses one of the following setups. Teammates use their ordinary planner login.

**Always-on Firebase service** — Run the [Windows setup package](./signalplan-cloud.zip) after extracting all files. Requires Node.js 22 or 24, an administrator login for the existing Firebase project and permission to deploy billable cloud services. It installs the declared backend dependencies, prompts through Firebase CLI for the secret and deploys the signalplan codebase only. It leaves the other apps and database rules alone. When finished, use **Team → Always-on AI service → Check and enable cloud AI**. The readiness check does not analyze a plan. Initial setup and usage may incur Firebase, Google Cloud and OpenAI charges.

Equivalent commands from the repository root are shown below. Sign in with the correct Firebase project administrator. Keep deployment logs private.

```shell
npm ci --prefix backend --ignore-scripts
npx firebase-tools@16.0.1 login
npx firebase-tools@16.0.1 functions:secrets:set SIGNALPLAN_OPENAI_API_KEY --project avantor-site-budget-planner
npx firebase-tools@16.0.1 deploy --only functions:signalplan --project avantor-site-budget-planner
```

The function requires Firebase authentication and a successful rules check. It reserves a request before calling OpenAI and caps total team requests at 30 per UTC day. To disable hosted requests at the server, disable the function or revoke the OpenAI key. The in-app toggle controls the client route.

**Windows host** — Extract the [team helper](./signalplan-ai.zip), open **Start SignalPlan AI.cmd** and supply the key in that window only. Node.js 22 or later is required. Save it encrypted for the current Windows user if desired. The helper also accepts OPENAI_API_KEY. Choose **Team → Team AI connection** in the administrator tab, enter the eight-digit code, then keep the tab and helper open. Allow a local connection if prompted. The helper listens on 127.0.0.1 and checks the origin and session. A signed-in teammate requests analysis by project ID and revision. The host reads that shared revision and returns the result through an authenticated queue. A helper launch allows up to 30 analyses. Use **Forget saved key.cmd** to clear the saved credential and close the helper to clear the active session.

Selecting **Analyze with AI** sends the rendered image, visible labels, design settings and site notes to the OpenAI Responses API. GPT-6.3 Astra receives original detail, a fixed master prompt and a strict structured output schema with response storage disabled. Only analyze approved drawings. The account's data policies apply. Inspect the suggested marks and site checks, confirm scale and verify real cable paths. Neither the API key nor a password belongs in the public repository, project, drawing or site notes.

See the OpenAI [vision guide](https://developers.openai.com/api/docs/guides/images-vision), [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs) and [API key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety).

## Hazardous-location APs

Click the AP on the drawing and choose **HazLoc · AP-565EX** in its **Model** dropdown. The area still controls mounting height. Use the individual selector on mixed floors because the AP assignment in Design applies to the whole floor. The default **By area** setting continues to select AP-635 and AP-634. It never infers a hazardous classification from a room name. Choose **Auto** to return an AP to the floor policy. Unpin it separately to allow movement during replanning.

The preview updates both coverage grids without moving APs. The print report and CSV identify the selected model. Verify the area classification and regional variant before ordering. [HPE lists R4W63A as the US AP-565EX](https://buy.hpe.com/us/en/networking/wireless-devices/wlan-access-points/hpe-aruba-networking-ap%E2%80%91565ex-us-802-11ax-dual-2x2-radio-internal-omni-antennas-outdoor-hazloc-ap/p/r4w63a).

## Export a cabling plan or equipment list

Open a map, apply your AP layout and select **Export**. Generating a file leaves the shared project unchanged.

- **Cabling handoff · PDF** opens a review of the current project. Check the maps to include. Maps with no applied APs are listed but excluded. Check the model totals, room counts and routing warnings. The preview starts on the Avantor vendor guide. Jump to the job overview, AP map, all paths, room details or installation records. **Save full PDF** includes the page count in the filename. **Open PDF** opens the same file in a new tab for printing. A single marked MDF with no other equipment rooms on a single map uses the MDF-only guide. Mixed rooms and incomplete room data retain the full guide. If the team updates a chosen map, reopen the current version before exporting.
- **All paths** shows the full floor as it appears in Cabling, with the suggested runs to every equipment room. The side legend lists AP number, room, route type and fixed and total lengths in feet. Dashed lines indicate automatic estimates and solid lines follow traced paths. If there are more than 40 APs, each part of the legend appears alongside the full map.
- **By room** groups cables by equipment room. The map follows each saved path or the automatic estimate in Cabling. Fixed length includes vertical travel and the service loop. Total length includes the configured patch cords. Green and red use the same unrounded checks as the editor. An asterisk flags a wall, rack or mapped boundary for review. Runs with missing scale or rooms remain pending. Confirm pathways and distances on site.
- The job overview fills the vendor guide's Maps page. Full-size plans and records follow the guide. A leader connects a displaced number to its original position. Orange hexagons indicate AP-565EX units. Verify cable paths, room assignments and mounting surfaces on site. The installer records the actual panel, port and MAC for each AP.
- **AP materials · Excel** makes a printable Materials sheet and an AP list. The model dropdowns on the second sheet recalculate quantities in Excel. Edits stay in the file. The reference order includes one five-year Central Foundation subscription per AP, four AP-ANT-311 antennas per AP-634, one universal bracket per AP-634 or AP-635 rounded up to ten-packs, and one separate H1 or H2 mount per AP-565EX. Confirm regional part numbers, antenna choice, license availability and fixing type before purchase. Check site-specific power, enclosures, support and cabling separately.
- **Print coverage report** and the Excel workbook cover the active map. The AP list and Cabling panels retain their CSV shortcuts. Save recovery still offers a backup if needed.

## Calculation notes

- Coordinates use pixels in the rendered drawing or isolated panel. One uniform pixels-per-metre factor supplies all physical distances. PDF text extraction recognizes conventional 1:n ratios and feet/inch scales. Resized sheets and perspective photos need a reliable physical reference.
- The 5.2 GHz estimate uses the lower of AP conducted power and client EIRP, plus the AP peak or entered gain, minus the reserve, 46.77 dB at one metre, 10 n log10 of 3D distance in metres (minimum 1 m) and crossed obstacles. Radio inputs and attenuation values are provisional engineering assumptions. A rack adds its configured loss once when the straight AP-to-client path intersects the row at or below its top. An unknown height applies the full loss. The model omits diffraction, reflections and vertical antenna patterns. Treat double lines as one physical wall.
- The primary and secondary percentages are shares of a grid with a maximum of 90 samples along the longer axis. A qualifying signal meets the configured target. Rack footprints and fully excluded regions are outside the denominator. Inspect small rooms manually. The displayed heat layer interpolates the grid.
- The candidate search uses a regular grid plus aisle centers. It rejects invalid mounting sites and runs outside copper limits when closets exist. A greedy search rewards new signal coverage, headroom, aisle locations and shorter runs, then removes redundant mounts. Nominal spacing caps the placement radius at 87% of the chosen spacing. Minimum separation is 65% of spacing adjusted for intervening loss, capped at 16 dB of adjustment. These are heuristics. The search stops at 160 APs or when candidates are exhausted. Existing pinned APs stay in place even if flagged.
- On a scaled map, the top and bottom dimensions show the overall width of the coverage outline in feet. The sides show the depth. Both span the outermost points, even on an irregular floor. A suggested outline or estimated scale adds ≈ to the labels. These measurements also appear in the layout preview and printed maps.
- Unassigned runs use the nearest marked room by horizontal plus vertical map distance. For equal-length bends the planner favors fewer crossings. No wall penetration, firestop, bend radius or pathway clearance is guaranteed. A traced polyline uses the sum of its segment lengths. The link includes vertical travel and service loops. The channel also includes patch cords. The displayed limits of 295.3 ft fixed and 328.1 ft total are rounded. The checks use exact metric limits internally and apply any shorter site channel limit. A green route passes both checks, including equality. Red means the permanent link, full channel or both exceed a limit. Select an AP for the exact check that failed and how much shorter the route needs to be. CSV coordinates are relative to the upper left of the coverage bounds.
- The planner does not simulate antenna patterns, spectral interference, channels, throughput, capacity, roaming, stock variation or regulatory compliance. Validate mounting, environmental ratings, device support, power and cable paths with the site team. Survey with representative clients and loaded racks, then certify installed cabling.

## Reference material

[Ekahau AI Pro on Cisco Marketplace](https://marketplace.cisco.com/en-US/apps/404912/ekahau-ai-pro) describes environment modeling, automatic planning and survey calibration. SignalPlan uses an independent simplified model and has no Ekahau integration.

[HPE 630 Series QuickSpecs](https://www.hpe.com/psnow/doc/a50002582enw.html) and the [630 Series installation guide](https://www.arubanetworks.com/techdocs/hardware/aps/ap630/ig/AP-630_Install_Guide_EN.pdf) distinguish AP-635 integrated 7.0 dBi peak gain at 5 GHz and AP-634 external antennas. By default, office APs use AP-635 and warehouse APs use AP-634. The planner checks AI-interpreted area labels first, then nearby racks and partitions, then floor type. Inspect guesses for open floors and mixed-use buildings. A fixed model in Design overrides automatic hardware selection. Corrections on an individual AP take precedence. For AP-634 the planner assumes the [AP-ANT-311 direct-mount antenna](https://www.hpe.com/psnow/doc/a00134289enw) with 6 dBi peak at 5 GHz, less 1 dB internal loss. Confirm the antenna and enter the actual net gain if different. [AP-565EX hardware specifications](https://apps.juniper.net/hct/product/AP-565EX) give 5.4 dBi at 5 GHz. Using peak gain in every direction can overestimate coverage.

[Fluke Networks on channel and permanent-link testing](https://www.flukenetworks.com/blog/cabling-chronicles/channel-permanent-link-patch-cords-mptl-e2e-oh-my) explains the length checks. Equipment selection in a classified area requires site-specific approval. See [OSHA 1910.307](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.307).

## Maintenance

Serve the repository through HTTP or HTTPS. No build step is necessary. Use a recent Node.js release for the calculation tests.

```sh
python -m http.server 8295 --bind 127.0.0.1
node --test tests/*.test.mjs
```

The application code lives in `studio/`. The original published bundle is unchanged. The studio import map redirects PDF.js's Vite preload helper to a local callback so importing a PDF does not start the shared app. Keep the PDF module path, preload mapping, and worker version together if updating the older bundle. Old shared.html links redirect to the team sign-in page.

Inter and Lucide are served locally under the licenses included in `studio/`. Tesseract and the English OCR data are served from `studio/ocr/`. See the notices there. Firebase SDK 12.19.0 is bundled locally from `scripts/firebase-sdk.mjs` using esbuild. Use `scripts/package-helper.ps1 -Destination <empty folder>` to rebuild the helper ZIP. Refresh the hosted setup ZIP from `firebase.json`, `scripts/Set up hosted AI.cmd`, and the four files in `backend/` without deployment logs, environment files or node_modules.
