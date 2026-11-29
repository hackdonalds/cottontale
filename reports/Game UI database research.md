# Phone UI patterns from comparable games (Game UI Database)

Research on gameuidatabase.com, 29 Nov 2026, to find ways to improve Cottontale's chrome on phones.
The owner's answers and the build order that follows from them are at the end.

## What was looked at

The database has no virtual tabletops (no Tabletop Simulator, Gloomhaven, Baldur's Gate 3 or Townscaper), so the
nearest neighbours were taken from three angles: mobile **Strategy** (tactics on a grid), mobile **User Creation**
(building), and mobile **RPG** (turn-based parties), plus Armello (a digital board game with dice, PC/console).

| Game | Platform as filed | Why it is a neighbour |
|---|---|---|
| Dragon Quest Tact | iPhone, portrait | grid tactics with a turn order, one-thumb |
| ENYO | iPhone, portrait | turn-based tactics, abilities as four big buttons |
| Hexonia | iPad | turn-based 4X on hexes, contextual bottom bar |
| Clash of Clans | phone, landscape | placing and moving buildings on a grid |
| Clash Royale, LEGO Star Wars Battles | phone, portrait | dragging pieces from a hand onto the field |
| Mini Motorways | phone/tablet | building with a tool rail and counts |
| Wonderbox: The Adventure Maker | iPhone + iPad | **the closest match**: players build 3D diorama adventures by touch and share them |
| Fantasian | iPhone/iPad | hand-made diorama RPG, turn order, on-board labels |
| Armello | PC/console | dice, hex board, player medallions, game log |

Cottontale itself was looked at on a 375 × 812 viewport (lobby, Start with…, Build, Pieces, armed brush, Shape, Table).

## Patterns worth taking, mapped to Cottontale

### 1. A piece rail on the edge instead of a library over the table (Wonderbox)
Wonderbox's editor keeps the whole diorama in view: a thin, scrollable column of piece pictures on the right edge,
category tabs that bulge out of it, three quick picks on the left, eraser and undo in the bottom corners.
Cottontale's Pieces opens a drawer at full height that hides the table, and the hotbar while a brush is in hand
starts as a single slot. **Opportunity:** while building, the hotbar grows into an edge rail (recents, then the
current category) with the library at full screen only for search. Landscape already puts the dock on a rail.

### 2. Accept and cancel on the piece being placed (Clash of Clans, LEGO Battles)
Moving a building shows its footprint green or red and a ✕ / ✓ pair floating just above it; LEGO Battles draws the
legal drop zone as a grid on the ground while a card is dragged. Cottontale's Move is "tap Move, then tap where"
with the answer in the dock. **Opportunity:** a ghost footprint tinted for a legal or blocked spot, and Done/Cancel
beside the piece. (Tension: the chrome rules say no ring and nothing over the table — this is two buttons, not a ring.)

### 3. Reach, path and threat painted on the board (DQ Tact, ENYO, Hexonia)
All three draw what a move or action *will* do before it is committed: blue tiles in reach, red tiles blocked,
a dotted path for a dash, small arrows on enemies showing where they strike next. Hexonia pairs the blue marks
with one caption: "Select a blue mark to move." Cottontale shows distance while a mini is carried. **Opportunity:**
during a fight, a selected mini shows its reach (speed from the rules system, or a table default) as tinted cells,
and a ruler template shows who it covers before it is placed.

### 4. One instruction line attached to the bar (Hexonia, DQ Tact)
When a mode is on, the bottom bar carries a single line saying what the next touch does ("Select a blue mark to
move", "Deals damage to 1 enemy"), right above the buttons. Cottontale's hints appear at the top of the screen
and fade. **Opportunity:** for every modal dock state (brush, Move, Area, Break, Fog, ruler) a caption sits on
the dock's top edge for as long as the state lasts — inside the thumb's field of view, never over the scene's middle.

### 5. Turn order as faces, and a beat between rounds (DQ Tact, Fantasian, Hexonia)
A row of small overlapping portraits, the one acting drawn large with its HP; a full-width "Turn 2" banner for a
moment when a round starts; Hexonia's "Next Unit" with a count of who still has to act. **Opportunity:** the turn
strip uses the minis' pictures (the library thumbs exist), shows a round banner, and gives the GM a "next figure
still to act" button for running several monsters.

### 6. Labels on targets, values on pieces (DQ Tact, Fantasian, Armello)
DQ Tact writes "Attack" over an enemy in reach; Fantasian prints the last two actions ("FIGHT", "Potion S") at the
actor's feet; damage numbers rise from the target. This is Cottontale's own rule ("values on the piece") taken one
step further. **Opportunity:** while a player's mini is selected in a fight, the minis in reach get a small tap-label
that opens the HP pad already pointed at them; rolls and damage float up from the mini.

### 7. A short, coloured log over the table (DQ Tact, Armello, Hexonia)
Combat results appear as two or three centred lines that fade, with names in the player's colour (Armello);
Hexonia stacks banners ("You conquered…", "Tribe defeated") for a few seconds. Cottontale's notice is one line.
**Opportunity:** allow up to three stacked notices with player-coloured names for rolls and hits, still fading.

### 8. A player's own vitals in a corner medallion (Armello, Fantasian, DQ Tact)
The player always sees their character's face with hearts/HP in a corner, and tapping it opens the character.
**Opportunity:** for a player, a small portrait chip with HP replaces the Sheet slot in the dock and frees a slot.

### 9. A share-worthy moment: title card and photo mode (Wonderbox)
Entering an adventure shows its name over the diorama ("Tiny Town Explorer — tap to take screenshots"); the pause
menu has Photo Mode. Cottontale is for family adventures and is a 3D diorama. **Opportunity:** when the GM brings
everyone to a board, its name appears over it for a moment; a photo mode hides the chrome and saves a picture.

### 10. A gallery of ready-made adventures (Wonderbox)
Wonderbox opens on a gallery of community adventures in categories (Journey, Challenge, Brain teaser…), each a
card with the diorama turning and a big Play. Cottontale's "Start with…" offers four looks as text buttons.
**Opportunity:** picture or live-3D cards for themes and starter scenes; later, scenes shared between GMs.

## Found in passing in Cottontale (not from the database)

- **Bug, fixed:** Table → Boards showed "Delete “Main” and everything on it / Keep it" every time the drawer opened.
  The first board's id is `''` and the "asking" state starts as `''`, so `asking === b.id` was true
  (`src/ui/tableSheet.ts`). The confirm now needs a board with an id; checked on a phone viewport that Main no
  longer shows it and a second board's Delete still asks.
- Reloading your own table as its GM lands on "Join the table — You are invited", not straight back at the table.
- Dock labels are 11 px under 24 px icons in 63 × 51 targets: legible, but on the small side next to the games above.

## The owner's answers

| Question | Answer |
|---|---|
| Piece library while building | **Edge rail.** With a brush in hand the hotbar grows into a scrollable rail (recents, then the current category); the full library is for search and browsing |
| Confirm by the piece | **Ghost tint only.** A green/red ghost where the selection would land; the answers stay in the dock |
| A fight on the board | **Floating numbers** (rolls, damage, healing rise from the mini) and **turn faces + round banner**. Not movement reach, not target labels |
| A player's character | **Portrait chip** in a corner (face + HP, tap opens the sheet), replacing the Sheet slot |
| Instructions in a mode | **Caption on the dock's edge** for every modal state, for as long as it lasts |
| Notices | **Up to three stacked, names in the player's colour**, still fading, still no log panel |
| Moments | **Board title card**, **photo mode**, **picture cards in Start with…** |

## Build order

Smallest and most widely felt first; each step gets its checks in the e2e suite it belongs to, and every new
piece of chrome goes through `layout()` in `scripts/e2e-shell.mjs` (screen budget on 360 × 640 and 640 × 360).

1. **Dock caption.** `dockFor` returns a `caption` with the slots for each modal state (brush, Move, Area, Break,
   Fog, ruler, As players); `dock.ts` draws it on the dock's top edge. Pure and tested in `dockFor.test.ts`. The
   first-time hints for the same states can then retire.
2. **Stacked, coloured notices.** `notice.ts` keeps up to three lines; `SessionHooks.notice` gains who it is about
   so the name takes their colour. Fades as now.
3. **Floating numbers.** A roll's total, damage or healing rises from the mini and fades. Drawn as a short-lived DOM
   label projected from the mini's position (no per-instance geometry); the board renders only while one is moving.
4. **Turn faces and round banner.** The fight's turn strip shows each mini's picture (library thumbs; `packThumb`
   for pack pieces), the acting one larger with HP; a new round shows "Round N" across the table for a moment.
5. **Player portrait chip.** For a player with a figure, a corner chip (face, HP, conditions as dots) opens the
   sheet; `dockFor`'s player dock drops Sheet. Counts against the "nothing open ≥ 85%" budget.
6. **Ghost tint for Move.** While a selection is carried or Move is waiting for a tap, a translucent copy stands at
   the target, tinted for a legal or a blocked spot (one shared material per tint). Needs a pure `canPlace` in `pick.ts`.
7. **Build edge rail.** `hotbar.ts` becomes a rail on the thumb-side edge in portrait and landscape: recents and
   pins, then the current category, with category tabs; tapping the current piece still opens the full library.
   Biggest step: e2e `hotbar` and `shell` change with it.
8. **Moments.** Board title card when the GM brings everyone to a board; photo mode (chrome hidden, the canvas saved
   or shared with the Web Share API); picture cards in Start with… (pictures rendered with the thumbs script).

## What was built (29–30 Nov 2026)

All eight steps, on the branch `game-ui-research`:

1. **Dock caption** — `captionFor` in `src/ui/dockFor.ts` (tested), drawn by `src/ui/dock.ts`: one line on the dock's top edge
   for every modal state; a touch goes through it; it steps up over the turn strip.
2. **Stacked notices** — `src/ui/notice.ts`: the newest line stays `.notice`, up to two older ones step down beside it and
   fade on their own; chat from others is said over the table with the speaker's name in their colour.
3. **Floating numbers** — `src/ui/floaters.ts`: damage and healing rise from the figure on every device that can see it
   (also the table screen), driven by `SessionHooks.hit` from the store, so it works whoever made the change. Dice already
   show their faces over where they land, so rolls are not repeated.
4. **Turn faces and round banner** — the turn strip shows who acts (face ringed in their colour, HP) and the next two;
   "Round N" crosses the table when a round begins (on the table screen too).
5. **Player portrait** — `src/ui/portrait.ts`: a player's own figure in the top corner; it opens the sheet (or finds the
   figure), and the player's dock drops its Sheet slot (`DockState.own`).
6. **Ghost tint** — the carried selection's ghost (already there) is now green where it fits and red where it does not.
7. **Edge rail** — `src/ui/hotbar.ts`: the hotbar became a column on the right edge with a head that picks the kind of
   piece (it follows the piece in hand), then pins and recents, then more of that kind (`railShelf`, tested).
8. **Moments** — the board's name over the scene on arrival (`SessionHooks.entered`); photo mode (`src/ui/photo.ts`,
   `board.snapshot()`), from Table, Tools and the search; "Start with…" draws themes as picture cards (`cardPieces`, tested).

Checked: unit tests; the shell, hotbar, fight, rules suites carry new checks (caption, notices, photo mode, rail, round
banner and faces, floating numbers, the portrait, the board title card).
