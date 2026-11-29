# Cottontale

3D virtual tabletop in the browser; multiplayer over Nostr. See README.md.

## Mobile first (standing rule)

Phones are the primary target. Design and build every feature for a phone
first, then enhance for larger screens.

- **Screen real estate drives the design:** on the smallest phone the table gets
  the screen and chrome rents space from it. Prefer swapping what is shown over
  adding to it, show chrome only while it is useful, and send dense content to a
  full-screen page instead of squeezing it beside the table.
- **Layout:** base CSS is the portrait-phone layout; landscape-phone and desktop
  are media-query layers on top (`src/style.css`). New UI goes in the bottom
  dock or a sheet, within thumb reach, and must respect the safe-area and
  keyboard variables (`--st/--sb/--sl/--sr`, `--kb`).
- **Touch:** every action must be reachable by touch alone — no hover-only,
  keyboard-only or right-click-only features. Touch targets ≥ 44px; inputs
  ≥ 16px font (iOS zooms otherwise).
- **Gestures:** one finger = the current tool, two fingers = camera. A second
  finger must never cause an edit (`src/board.ts`).
- **Budget:** render on demand (`board.invalidate()`), no per-frame work when
  idle, keep the bundle and GPU cost phone-sized. Draw calls are the scarce
  resource: pieces are baked into shared merged geometry (`makeProp`/`makeMini`
  in `src/catalog.ts`) — never add per-instance geometry or materials. Shadows
  redraw only when the table changes (`touched()`), not when the camera moves.
- **Replace, never stack:** the dock shows at most five or six slots in any mode; a sheet takes
  the place of what it would cover; Prep pages take the whole screen. New states go into `layout()` in `scripts/e2e-shell.mjs`.
- **Verify on a phone viewport:** `npm run e2e` runs phone portrait/landscape
  checks (touch gestures, overlap, target sizes). Extend them with new UI.

## Layout of the code

- `src/store.ts` shared last-writer-wins state · `src/net.ts` Nostr transport
- `src/rules.ts` pure table rules (GM, visibility, line of sight, turns) — unit-test here
- `src/board.ts` 3D view and pointer input · `src/dice.ts` physics dice
- `src/lands.ts` what land and what liquids there are, as data: `GROUND` and `LIQUID` fill from `src/lands.json` (the core's) and from a theme's own (`GameTheme.lands`, registered as `land:<name>` by `registerLands` while that theme is on; at most 6 of each). Everything goes through `parseGround`/`parseLiquid` (clamped, untrusted) — unit-test here. Each is also a block on the Terrain shelf. `tags` (`hazard`, `difficult`, `deep`…) are for game systems only: a trigger asks `on(tag)` about where a piece stands (`standsOn` in `src/rules.ts`), a script reads `ctx.self.ground`; the app itself enforces nothing. An id is the name of one thing: a ground may not share one with a prop
- `src/terrain.ts` natural ground as one mesh, pure geometry from the columns: a level pad in every cell, eased banks between, a cliff of rock where the drop is two levels or more; also the map of grounds (a texel a cell) — unit-test here. `src/groundlook.ts` is its shader: it reads that map for every pixel, so borders between grounds wander and each ground draws its own surface (`grain` in `GROUND`). A new ground is an entry in `src/lands.json`, never a mesh or a material; a new look for one is a `grain` in the shader
- `src/liquid.ts` water, lava and the other liquids of `LIQUID`: still blocks in the table, drawn as one sheet a liquid over every cell it fills, with how deep it is at each point — pure geometry, unit-test here. The ground carries on under a liquid as its bed (`Column.under`), so a pool is as deep as the land under it is low; Raise and Lower shape the bed and leave the surface (`poolBed`, `sculpt` in `src/rules.ts`); a liquid at two levels side by side pours. `src/liquidlook.ts` is the two shaders (water: shallows, depth, foam, falls; lava: crust and glow), told apart and tuned by a liquid's `look`, and the clock they move by: an idle table is drawn about 25 times a second only while a liquid is in view and ambience is live. Figures in a liquid are drawn standing in it (`wade` in `board.ts`): where they are has not changed
- `src/main.ts` where the app starts (device plumbing, then the lobby) · `src/catalog.ts` blocks, props, minis (and their shelves)
- `src/kit.ts` loads the modelled pieces (`public/kit/*.glb`), built by the Blender scripts in `assets/blender`
- `src/gen.ts` seeded scene generators: four ways of laying a scene out (wilderness, dungeon, cave, building) are code — pure, whole numbers only, return ordinary edits. Everything thematic is a *preset*, data (`public/gens/*.json`, listed in `index.json`; a theme may carry its own in `gens`): pieces, room kinds and their furnishing, names, slider labels, icon. `generate(opts, preset, …)` is handed its preset and never looks one up; `parsePreset(raw, known)` reads untrusted ones. Never name a piece in the engine — unit-test here (old seeds are pinned by hash)
- `src/sound.ts` one Web Audio engine that plays *recipes*, data (`public/sounds/*.json` + `index.json` for soundscapes, `effects.json` for the dice clack, ping, emote stings; a theme may carry its own in `sounds`): noise layers, drones, timed patterns. No audio files are shipped; a recipe may name a recording (`file`), played only through `Sound.resolver` when the app sets one. `parseRecipe`/`parseEffect` clamp everything (untrusted). `SOUNDSCAPES` and `PRESETS` fill as the files load: `id in …` is how "known" is asked
- The GM's own 3D models: `src/model.ts` is the piece kind `model` (all of it that loads up front). `src/ingest.ts` (run in `ingest.worker.ts`, one worker per import) shrinks a `.glb` to budget with `meshoptimizer`: one mesh, one material, at most one atlas texture; a figure or thing ≤ 15k triangles and 1.5 MB, a set piece ≤ 50k and 4 MB; refused with the reason if it cannot. `src/glb.ts` reads untrusted GLBs (pure, bounds-checked, never follows a URI) — unit-test here (`model.test.ts`). `src/modelBuild.ts` checks the stored file again and decodes it into one shared geometry and material per model (untextured models all share `PLAIN`). `src/ui/modelPage.ts` is the flow inside Prep → Import. Only `model.ts` and `modelBudget.ts` (and the pure `moves.ts`) may be imported statically by the main bundle
- Figures that move: the app plays *verbs*, never a clip's name (`src/moves.ts`, synonyms in `src/moves.json` — unit-test in `moves.test.ts`). States follow what is stored (`idle`; `walk` while a figure is on its way; `die` once `d` is set, instead of toppling), moments are played once (`attack` on a roll at someone or a shot, `hurt` when hit points drop, the emotes) and a model's other clips are its *own moves*, by name, offered beside the emotes to whoever may emote with it. A verb without a clip falls back to the app's own movement. The importer keeps a figure's skeleton and clips (`src/rigIngest.ts`: one skin of ≤ 128 joints, ≤ 16 clips sampled at 15 fps and cut at 12 s, root motion taken out, 2.5 MB — `RIGGED`); a thing or set piece stands still. `matchClips` guesses the mapping, the GM checks it in the import's Moves rows (and later in Packs → the piece → Moves); it is stored as the entry's `anim`. At the table each figure is a copy of the bones only, geometry and material shared (`src/rig.ts`, `RigPlayer`, loaded with `modelBuild.ts`); moves are live messages (`emote`), never store writes. A system's trigger can `{ play: verb | own move, who? }`. A figure with a walk walks between tiles: the shortest way on foot round walls and blocks, up and down banks of one (`walkPath` in `src/forces.ts`), at walking pace, turned the way it goes; dragged, it waits on its tile and walks there when let go, stored facing its last step. A shove or blast bumps the figure's `pu`, and a figure whose `pu` changed is thrown (a hop), not walked. A moment plays to its last frame before it blends back
- Performance tiers (`Tier` in `src/board.ts`, Menu → This device, `cottontale:tier`): **Performant** (the finished look, up to 2× resolution, soft shadows, liquids ~25 fps, idle figures in view move on ambient frames, up to `TIER_LIVE` of them) and **Fast** (plain picture, ≤ 1.5×, hard smaller shadows, no lamp shadows, liquids at half rate, figures hold still between moments). A phone short of memory starts on Fast. Moments play in both; `adapt` still steps down on its own
- `src/sounds.ts` the table's own sounds (`snd:<id>`, table-wide, read strictly by `parseSound`, at most 24): the GM's recordings (a recipe's `file` is a `BlobRef` as JSON, `encodeRef`/`decodeRef`; fetched from `src/blob.ts` only on devices with sound on), soundscapes mixed from `public/sounds/mixer.json`, and effects that re-voice a built-in one (`as`) or sit on the soundboard (live message `sfx`, never a store write). A board's `amb` names one as `t:<id>`. The screen is Prep → Sound (`src/ui/soundPage.ts`). Budgets, checked before upload: effect ≤ 10 s / 150 KB, music or ambience ≤ 5 min / 4 MB; no transcoding except shrinking a short WAV effect
- `src/theme.ts` themes: plain data, never code — a mood, the pieces shown first, a generator. None is written into the app: the ones on offer are files (`public/themes/*.json`, listed in `index.json`), and picking one copies it whole into the board's `at:theme`. A mood may carry its own look as data (`light`, `fog`, `grade`, and the theme's `dice`), over the three named skies. Everything goes through `parseTheme` — unit-test here
- The world round the table is a 360° photograph, a *panorama* (`src/panorama.ts`, pure — unit-test in `panorama.test.ts`): the format and strict `parsePanorama`, `groundedSphere`, `groundTile`, `measure`, `wrapLayout`. `src/worldview.ts` draws one as a grounded sky (one sphere whose lower half is pressed onto the ground, so the photo's ground lies under the table): far out the photo itself, under the table its own ground seen from above (the *tile*, crisp at real scale) tinted by the blurred photo, the grid pressed in. The photo lights the scene (PMREM `environment`, hemi colours), the sun stands where the photo's does, the table top becomes a `ShadowMaterial`; a panorama's `light` (day/dusk/night) replaces the board's sky, so the Menu offers Sky only on the bare table. Presets are files (`public/skies/<id>.json` + `.webp`, `-1k.webp` for the Fast tier, `-thumb`, `-ground`; CC0 from Poly Haven, made by `node scripts/skies.mjs <folder of 2k .hdr>`); a table's own are `pano:<id>` (table-wide, ≤ 8, pictures as blobs ≤ 1.5 MB). `src/skies.ts` is the catalogue the session asks; a board says which in `at:world` (an id, or `table` for the bare wooden table; a theme may name one in `mood.world`). Prep → Around the table and its make-your-own page are `src/ui/skyPage.ts` (a 360° photo as it is, any other photo wrapped round; a see-through page that previews on this device only, `session.previewWorld`)
- Atmosphere (`at:theme|sky|season|glow|amb|world|sun|reach`) belongs to a board (`at:sun` is the GM moving the sun during play: `{ r, u, i }`, read with `parseSun`, Menu → This scene → Sun, `sunSheet` in `src/ui/playSheets.ts`; `at:reach` is how far off the world round the table is, a whole % of its panorama's `height` and `tileSize`, read with `parseReach`, applied in `showWorld` in `session.ts`, `reachSheet`); read and write it only with `atmo`/`setAtmo` (`src/theme.ts`), which fall back to the table-wide `set:*` as the default
- `src/registry.ts` pieces that are not built in: `registerPack(ns, pack)` puts `ns:name` blocks, props, minis and shelves into the catalog records at run time (`known`, `onRegistry`). Bare ids are the core. An id nobody has registered is drawn as a stand-in, never a crash
- `src/blob.ts` the GM's own files without a server of ours: encrypted, named by the SHA-256 of the ciphertext, kept in a
  local cache, offered to Blossom servers (`set:blossom`), else passed between players (`src/blobpeer.ts`, WebRTC).
  The store only ever holds the small reference `{h,n,m,s?}`; read it back with `parseRef` — use `blobs.put/get/objectUrl`.
- `src/packs.ts` the GM's own pieces, as data in the table: one key `pk:<ns>` (table-wide; a device's own is `ownNs(me)`) holds a manifest
  `{ v, id, name, pieces: { props, minis }, shelves? }` whose entries point at files by blob reference. Untrusted: `parsePack` (≤ 8 packs, ≤ 64 pieces, sizes per kind;
  40 MB soft / 100 MB hard a table). Every device follows `pk:*`: pieces register at once as stand-ins and are fetched and built when first *drawn*
  (or their picture asked for with `packThumb`). What a piece is, is a kind: `registerPieceKind(kind, { parse, build, budget?, groups? })`. Write with `addPiece/removePiece/renamePack/removePack`
- `src/standee.ts` the kinds `standee` (an upright picture; all of them share atlas pages and are drawn by ONE InstancedMesh a page — `standees`, synced
  by the board when the table changes; what the registry holds is an invisible, pickable card) and `flat` (a picture on the ground, own texture). `src/pixels.ts`: pure pixel work (flood-erase, crop, budgets)
- `src/ui/` the chrome, wired together by `src/app.ts` — new UI logic goes into a module here, never into `app.ts` (see "The chrome" below). Among it:
  - `sheets.ts` the heights and grab handle of the two sheets the page still brings (`#sheet`, the character sheet, and `#rules`): peek, half, full (`setSheetHeight`, `pushSheetPage` for a page with Back inside one). Everything else the chrome opens is a drawer (`drawer.ts`)
  - `library.ts` (pure: recents, favourites, search, what the rail shows — `hotbarKeys`, `railShelf` — unit-test here). Pieces are named by key (`b_grass`, `p_barrel`, `m_knight`) and looked up at draw time, never assumed to exist. The library itself is `piecesSheet` in `buildSheets.ts` (one search over every shelf, `libraryShelves`; the star pins, by tap); `hotbar.ts` is the rail while a brush is in hand: a slim column on the right edge (beside the dock's rail sideways) — its head picks the kind of piece it carries (ground, walls, things, figures; it follows the piece in hand), then pinned and recent pieces (`cottontale:favs2`, `cottontale:recent2`), then under a line more of that kind
  - `prep.ts` the full-screen pages for getting a table ready (reached from Menu → Prepare): a title bar and Back (button, Escape and the phone's back button share the history). Add a page with `registerPrepPage({ id, title, icon, order, hint, render(el, ctx), update?(el, ctx) })`; `prepPages.ts` has the Theme gallery and placeholders that a page with the same id replaces
- `src/ui/display.ts` the table screen (`?display=1#room=…`: a TV on the table; no lobby, no chrome, changes nothing, its own key `skd`). It sits in the seat `PARTY` (`src/rules.ts`): never any powers, sees what any player-owned mini sees. It says so in presence (`d` in `hi` → `Peer.disp`; `session.screens()`, not in `people()`). The GM's side is Menu → People: the link with a QR code (`src/qr.ts`, pure) and "Show this on the table screen" / "Follow me" (live message `cam`, read with `readView` in `src/glide.ts`, taken up only from a GM and only by a screen: `board.flyTo`). Checked by `scripts/e2e-display.mjs`
- `src/system.ts` game systems as data (pure, whole numbers only — unit-test in `src/system.test.ts`): the format and
  strict `parseSystem`, the expression language, dice notation (`planRoll` picks the physical dice, `readRoll` reads
  the landed faces), `derive` (sheet from what was entered + condition modifiers), triggers (`fire`), `authority`.
  Nothing game-specific in code: systems are files in `public/systems` (listed in `index.json`), copied whole into
  `set:system` when picked. With none picked the app behaves as it always did.
- `src/ui/sheet.ts` the character sheet drawn from a system's schema, the rules picker (`renderSystemPicker`), and the
  referee: triggers are applied by one device only (the GM's; lowest id of several; the actor's with no GM here).
- Scripts of a system (`scripts: { name: source }`, run by a trigger's `{ script }`) are a stranger's code: they run
  only in QuickJS-in-WebAssembly inside a worker — `src/scriptbox.ts` (the box and its limits; pure, unit-tested under
  node in `src/script.test.ts`), `src/script.worker.ts`, `src/script.ts` (the worker's keeper, budgets, and the
  per-device "Allow" for that exact set of scripts). Never `eval`/`new Function` them, never give the box a host
  function beyond `roll` and `log`; all that comes out is edits for `parseEdits`. `app.ts` imports `./script` lazily,
  and the worker and `.wasm` load only on the device that referees, on the first script due: keep it that way
  (e2e checks the request log). `public/systems/hard-knocks.json` is the example.
- A mini stores only inputs and outcomes: `sv` (entered stats), `cn` (conditions), `fx` (ids of the last events applied
  to it, so a repeat is harmless) beside the old `hp`/`mhp`/`ini`. Derived values are never stored.
- `src/themeEdit.ts` pure theme editing (copy under `<player>:<slug>`, set/clamp, pieces, share code, size, undo): every edit is read
  back through `parseTheme`, so what is written is what is read — unit-test here (`src/themeEdit.test.ts`).
  `src/ui/themeEditor.ts` (+ its own `.css`) is the UI: the Prep → Theme gallery, the see-through editor page (one panel with tabs,
  the table as live preview: `PrepPage.see`, `board.setInset`) and the piece-picker page. It writes the whole theme to `at:theme` at
  most every 300 ms; "Mine" is this device's `cottontale:themes`; "Use on every board" writes `set:theme`.
  - `importPage.ts` Prep → Import (photo or picture → crop → cut out → name → the device's pack; a flow is steps of one page, its state in the module) and `packsPage.ts` Prep → Packs (confirming is a step in the page, never `confirm()`)
- Thin walls live on cell edges, not in cells: `w:x,y,z,n|w` (low-z / low-x side of a cell, see `src/rules.ts`).
  They block sight unless the piece is a window or doorway; corner posts are derived, never stored.
- Loose pieces lie where they fell, at any angle: `l:<id>` → `{ i, p: [cm], q: [‰] }` (`src/loose.ts`; poured by `src/pour.ts`, drawn by `src/looseview.ts`).
- Board-specific keys (`b:` `m:` `f:` `w:` `l:` `at:` `turn`) are scoped per board by the store;
  everything else is table-wide. Live messages carry the board id (`bd`).

## The chrome

Everything around the table (`reports/Redesign plan.md` has the design; `reports/Mobile first VTT UX research.md` the reasons).
`index.html` holds only the canvas, the icon set and the few elements the chrome does not build itself (`#hud`: the character sheet,
the rules picker, the roll toast, the full-screen pages).

- `src/session.ts` one seat at one table with no chrome: identity, store, net, board, sound, files, and everything a player
  or GM can do (dice, boards, fights, scenes…). It never touches the DOM; the chrome is told things through `SessionHooks`
  (`notice`, `log`, `rolled`, `changed`) and reads the rest off the session. New table logic goes here, never into a UI module
- `src/app.ts` wires a session to the chrome (`#app`, styles in `src/ui/shell.css`). It only wires
- `src/ui/dockFor.ts` what the dock shows, pure: one function from the table's state to at most six slots — add a state here
  first, with a test (`dockFor.test.ts`). Every row is the same four kinds of slot, never mixed: the mode (Play/Build: the other
  one), then the tools of that mode — each says what one finger does, none opens a menu of more tools (Build: Select · Place ·
  Land · Erase; Play: Dice · Measure · Fog · Fight; a player: Dice · Measure · Chat) — then Menu last, the one home of everything
  that is not a tool (`tableSheet.ts`: this scene — sound, sky, New scene —, view, people, boards, Prep, device, file; nothing in
  it is also elsewhere). A tool with choices swaps the row for them and Done (Place: the piece, Turn or a scatter's count, Pick;
  Land: Raise, Lower, Flatten, Paint — tapped again it asks which ground, or Plants —, Size; Measure; Fog); one without (Select,
  Erase) lights up in place and a second tap puts it down. A selection swaps the row for what can be done to it. Erase takes
  everything on the land — walls, things, loose pieces, figures, built blocks — and never the land (`TERRAIN` in `board.ts`);
  Land is what changes the ground. Rooms, scatters and the copied area are pieces of the library (`t_…` keys, `MAKES` in
  `face.ts`); Copy and a light's strength are in a selection's More. And `captionFor`, the one line on the dock's top edge that says what the next touch
  does while a state is modal (brush, Move, Select, Break, Measure, Fog; a touch goes through it). `src/ui/dock.ts` draws both, with
  the Undo / Redo pair; `src/ui/notice.ts` is the fading lines that replace system messages in the log: the newest is `.notice`,
  up to two older ones step down beside it (`.notice-old`), and a line about someone (chat) names them in their colour
- On the table, never in the way of a touch (`src/ui/floaters.ts`): hit points that change rise from the figure as a number on
  every device that sees it (`SessionHooks.hit`, from the store; a DOM label pinned with `board.spotOf`, moved only while one is
  up), and words across the scene for a moment: a board's name when this device comes to it (`SessionHooks.entered`), "Round N"
  when a round begins. The turn strip shows faces (who acts, large with HP; the next two, small)
- `src/ui/portrait.ts` a player's own character in the top corner (face, HP; a tap opens its sheet, or finds it): with it up,
  the player's dock has no Sheet slot (`DockState.own`). `src/ui/photo.ts` photo mode (Menu → View, search): the chrome steps
  aside, `board.snapshot()` takes the next frame as a JPEG for the share sheet (or a download). Start with… shows themes as
  picture cards (sky and a few of their pieces, `cardPieces` in `firstStep.ts`)
- `src/ui/drawer.ts` the one sheet of the chrome: a slot opens a drawer, another slot swaps it, a touch on the table puts it away
  (unless `stay`). A GM's tap on a wall or thing in Play offers to break it: the dock becomes Break and Done (`board.breakOffered`, `board.withdrawOffer`). What the slots open lives in `buildSheets.ts`, `playSheets.ts` and `tableSheet.ts`, each a function returning `DrawerOpts`;
  `dock.ts` maps slot ids to them. Half height keeps the table ≥ 45% of the screen (`e2e-shell.mjs` measures it); `full` is for lists and forms. What is rebuilt on a sync (the dock's slots, a drawer, the character sheet, a Prep page) waits while a finger is down on it (`src/ui/press.ts`), so a press that straddles a sync still clicks.
- `src/pick.ts` editing what is already placed, pure (move, turn, copy, remove a selection of store keys) — unit-test here.
  The board's `pick` tool is Build with nothing in hand: tap selects, a finger on the selection carries it, anything else is
  the camera. Select (`board.pickArea`, a tool of Build; `areaKeys`) lets one finger drag a rectangle: what stands in it
  is picked, and is then moved, turned about its middle (`turnAreaEdits`), copied a footprint over or removed as one step
  (`node scripts/e2e-area.mjs`). `board.write` is an undoable edit anyone may make to what is theirs; `board.commit` is the same for whoever may build
- Fog by the room: with the fog tool a tap hides or reveals the whole room under the finger as one step of undo (`regions` in
  `src/rules.ts`: the floor of one level, bounded by walls of every kind, doorways too, and by blocks; null on open ground, where a
  tap is one column as before), a drag still paints columns. "As players" in its dock is `board.preview(on)`: only this device's view
  (fog solid, hidden minis gone, the players' line of sight), no brush edits while it is on, and it ends with the tool.
  `node scripts/e2e-fog.mjs` checks both
- Sitting down: `src/ui/lobby.ts` is the lobby (Start a table / Join a table / Back to your table; an invite link shows only name, colour, Join;
  the code and the relays are under Advanced) and calls `play(…, { started })`. Whoever *starts* a table that turns out to be new is its GM
  (`session.claimNew()`: after `session.synced`, no GM and an empty store — never a table that exists). `src/ui/firstRun.ts` draws the first-run
  drawers ("Start with…" for the GM of an empty board, "Pick your character" for a player without a figure; which is due is pure, `firstStep.ts`)
  and offers the hints (`src/ui/hints.ts`: once per device, one at a time, sequencing pure). Checked by `node scripts/e2e-lobby.mjs`
- Roles: `fullPowers` is the GM (and everyone at a table without one); `canBuild` adds everyone at a table whose GM set `set:free`. Build powers are
  the scene only (brushes, the pick tool, scenes, scatter: `session.build()`, the board's `build` flag); fog, hidden minis, secret rolls, line of
  sight, boards, Prep and other players' figures stay with `full()`. A figure a builder puts down is theirs (`o`). A player takes a figure the GM
  left to everyone (`o: '*'`) with `session.claim(id)`
- Rules of the chrome: no top bar; a new state swaps the dock's slots and never adds a row; no ring and no hidden
  gestures (long-press is only ever a shortcut); nothing is confirmed with a dialog — it is done, said in a notice, and Undo takes it back
- End-to-end checks are suites, `scripts/e2e-<name>.mjs`, sharing `scripts/e2e-lib.mjs` (servers, `join` through the lobby, touch, the files they import). `shell` is the dock and
  drawers on phone viewports with the screen budget (every dock state goes through its `layout()`); `fight`, `fog`, `area`, `hotbar`, `search`, `lobby`, `display`, `moves` (figures that move, the tiers) are one feature each;
  `table` (two players, GM tools), `rules` (systems, scripts, themes, boards, scatter), `phone` (touch on the table, the full-screen pages) and `files` (blobs, sounds, packs, models)
  cover the engine through the chrome. A new feature gets its checks in the suite it belongs to, or a suite of its own

## Commands

- `npm run dev` · `npm test` · `npm run build && npm run e2e` (every suite; `npm run e2e -- shell fog` for some; they take over an hour together)
- `npm run relay` — local in-memory relay (used by e2e)
- `npm run blossom` — local in-memory Blossom file server (used by e2e; `MAX_SIZE`/`REJECT_MIME` make it picky)
- `npm run thumbs` — re-render the library pictures (`public/ui/thumbs.webp`, indexed by `src/thumbs.json`) after the kit changes
- `npm run kit` — rebuild the kit packs with headless Blender (`-- --sheet out.png` also renders a contact sheet); which family ships in which pack is `assets/blender/packs.py`
