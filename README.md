# 🐇 Cottontale

A small 3D virtual tabletop for family adventures, played in the browser.
Build a map out of blocks and props, drop minis on it, roll dice, and chat —
with everyone connected **over Nostr relays**. No server, no accounts.

## Play

```sh
npm install
npm run dev        # http://localhost:5173
```

**Start a table** (you become its GM), or **Join** one from an invite link. Table → *Invite someone*
sends the link; everyone with it sits at the same table.

Everything is in one row at the bottom (a rail on the side when the phone is held sideways), and what
is selected decides what the row shows:

| | |
|---|---|
| **Play** | drag a figure to move it (its distance shows while it is carried); tap one for HP, Hide, More. *Fight* runs the turn order, *Dice* holds dice and chat, *Quick* is boards, sounds and sky in one tap, *Tools* has the ruler, fog and floors |
| **Build** | tap any piece to Move, Turn, Duplicate or Delete it. *Pieces* is the library (one search over everything; the star pins favourites) and puts a piece in your hand: tap or drag to place until *Done*. *Make* builds rooms and whole scenes, scatters loose pieces, selects an area, copies and pastes. *Shape* raises, lowers and levels the land |
| **Table** | people and inviting, boards, the pages for getting a table ready, this device's settings, save and load — with a search that finds any action, setting, page or piece |

Undo and Redo sit beside the row whenever there is something to take back: nothing asks "are you sure",
it is done and Undo brings it back.

**Running a game.** Whoever starts a table is its GM: the GM builds, hides things and moves every
figure; players move the figures the GM gives them (a figure's More → *Moved by*), or pick one the GM
left to everyone. Table → People → *Everyone can build* shares the building. The GM can also:

- hide a figure — players don't see it, the GM sees it ghosted;
- fog a whole room with one tap of the fog tool (drag to paint), check it with *As players*, and switch
  on line of sight so players only see what their own figures can;
- run a fight: *Start* puts everyone in with a roll, drag the grip to reorder, pick several figures and
  type damage or healing on the number pad; a small strip shows whose turn it is, with Next;
- break a wall or a thing: tap it in Play, then *Break*;
- make a figure fly, knock it down, give it stat lines, and roll in secret (players see blank dice);
- keep several **boards** on one table: prepare a map alone, then bring everyone over;
- put a **table screen** on the table (Table → People → *Table screen*): a TV or tablet opens the link
  and shows what the party sees, with no controls; the GM can send it their view;
- pick the **rules** the table plays by (Table → Rules): a game system is a data file (`public/systems`) describing the
  character sheet, dice, conditions and what happens by itself. Each figure then has a sheet: tap a stat or a roll to
  put its dice in your hand; the faces that land are read by the rules. A system may also bring small scripts for what
  data cannot say: they run only on the GM's device, boxed into a sandbox with no access to the app or the network,
  and only after the GM allows them.

**Making the table your own (Table → Prepare).** Full-screen pages, all usable on a phone:

- **Theme** — pick one (cosy, pirates, dark fantasy, vampires…) to set sky, season, light, haze, colour, dice and
  soundscape in one tap and bring its pieces to the front of the library. *Customise* makes a copy you can change
  with the table as the live preview, share as a text code, and save on your device. Each board keeps its own.
- **Import** — take a photo or choose pictures to make standing figures, things and map tiles (crop, tap away the
  background, name it), or bring a 3D model (`.glb`), which is shrunk to a phone's budget on the device. *Place it
  on the table* puts the new piece straight in your hand.
- **Packs** — the table's own pieces: what they weigh, rename, remove.
- **Rules** — the game system (see above).
- **Sound** — add your own music, ambience and effects, mix a soundscape from rain, wind, drones and chimes, and
  tap effects from the Quick board during play. All built-in sound is synthesised on the device.

Your own files are encrypted with the table code before they leave the device. They are offered to public
[Blossom](https://github.com/hzrd149/blossom) servers (`nostr.download` and `blossom.data.haus` by default) and
passed directly between players when no server has them; a table can also keep them to its own devices
(Packs → *Where files are kept*). *Save to a file* saves everything but the files themselves.

A table nobody is GM of is free play: everyone can do everything. These rules
decide what each player's app shows — everyone at the table holds the same key,
so they keep honest players from spoilers rather than stop a determined cheat.

**Phone / tablet (the primary target):** one finger looks around, or uses what is in hand; two fingers
pan, pinch to zoom and twist to turn — and never edit. Press and hold the table to ping. Add it to your
home screen to run it full-screen like an app.

**Desktop:** left-drag orbits, right-drag pans, wheel zooms; `Ctrl+Z` / `Ctrl+Shift+Z` undo and redo.

**Dice are real:** tap dice in *Dice* to pick them up (any mix, up to 12),
then touch the table — they hover and tumble under your finger — and let go to
throw. A flick flings them; they bounce off the terrain, everyone watches the
same tumble, and the faces that end up on top are the result. `/r 2d6+1d20+3`
in chat puts those dice in your hand; `/w name hello` whispers.

`npm run build` produces a static site in `dist/` that can be hosted anywhere
with HTTPS (the browser's crypto API requires it).

## How multiplayer works

- The table code is run through PBKDF2 to derive an **AES-GCM key** and a public
  **room tag**. All event content is encrypted; relays only see the tag.
- Live actions (edits, drags, dice, chat, pings, presence) are ephemeral events
  (kind `21420`), so relays don't keep them.
- Each player periodically publishes an encrypted, gzipped **snapshot** of the
  board as addressable events (kind `30078`, chunked). Late joiners and
  returning players rebuild the table from these. A copy is also kept in
  `localStorage` and re-published if the relays have lost it.
- A dice throw is simulated on the thrower's device (`src/dice.ts`, physics
  engine loaded on demand), recorded, and sent inside the roll event; everyone
  replays the recording, so all players see identical dice.
- State is a last-writer-wins map (`src/store.ts`), so ops and snapshots merge
  in any order and all players converge.
- Your Nostr key is generated on first visit and stays in the browser.

- Files a GM brings (images, models, sounds) never pass through a server of
  ours (`src/blob.ts`). Each is encrypted with a second key derived from the
  table code and named by the SHA-256 of the ciphertext; the table only stores
  that small reference. The blob itself is kept in the browser's cache, offered
  to public [Blossom](https://github.com/hzrd149/blossom) servers (table
  setting `set:blossom`, per-device override in `localStorage`), and when no
  server has it, fetched from another player at the table over WebRTC
  (signalling goes through the encrypted room channel). Whatever arrives is
  checked against its hash before it is decrypted.

Relays are editable on the join screen. For offline/LAN play, run the bundled
dev relay (`npm run relay`, `ws://<your-ip>:7777`) and use that instead.

## Develop

```sh
npm test                      # unit tests (state merge, crypto)
npm run build && npm run e2e  # every end-to-end suite (scripts/e2e-*.mjs): phones, two players, files, rules
                              # touch checks, on a local relay (needs Playwright)
```

`src/catalog.ts` holds every block, prop and mini (about 30, 50 and 40 of them)
— all built from primitives, so adding one is a few lines plus a shelf entry. Development is mobile first; see `CLAUDE.md`.
