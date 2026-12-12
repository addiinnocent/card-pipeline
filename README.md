# card-pipeline

Artwork and card data in, printed card faces out — plus a model-assisted
design step that is gated by **your game's own rules reader**.

Two commands, one file you write:

| | |
|---|---|
| `card-pipeline render` | Draws every card of your set as a picture (630×880 webp and a 252×352 tile). A print is a deterministic function of the card's data and its artwork, so it can never disagree with your game — and a second run renders nothing. |
| `card-pipeline design` | Shows a model a card's artwork and asks for variants of its rules text. Every proposal is judged by a `review` function you supply; a rejected one goes back to the model with the reviewer's words. Nothing becomes card data unless you approve it. |
| your **game file** | One object: the cards, the factions, how a text is printed, what a legal card is, and what a designer has to know. |

No model draws a card here. A model may *propose* a card's text; the face
is a fixed layout filled from data.

## Try it

```bash
npm install
npm run example        # prints the four cards of example/game.ts into example/out/print
node bin/card-pipeline.js design --game example/game.ts --card "Cinder Hound" --dry-run
```

`--dry-run` prints the brief and the request and sends nothing, so it needs
no credentials. Installed as a dependency of your game, the command is
`npx card-pipeline …`.

Requires Node 22 or newer. The command runs TypeScript directly (through
`tsx`), so your game file can be `.ts` and import your game's own code.

## Your game file

```ts
// card-game.ts
import { defineGame } from 'card-pipeline';
import { myCards, readText, isLegal } from './src/rules.js';

export default defineGame({
  name: 'My Game',
  factions: [{ id: 'tide', name: 'The Tide', ink: '#3F8BE0', deep: '#0F2540', backdrop: 'art/backdrops/tide.png' }],
  types: ['Unit', 'Spell'],
  cards: () => myCards.map((c) => ({
    id: c.id, name: c.name, faction: c.faction, type: c.type, subTypes: c.tribes,
    cost: c.cost, attack: c.attack, defense: c.health, text: c.rules,
    art: `art/${c.id}.png`,                       // relative to this file
    credit: [`Art: ${c.artist}`, 'CC BY-SA 4.0'], // printed on the face
  })),
  out: { prints: 'assets/print', proposals: 'assets/proposals' },

  // printing — both optional
  textLines: (card) => readText(card.text),   // [{ head: 'Flying', rule: 'Only flyers can block it.' }, …]
  face: (card) => ({ gem: String(card.cost), badges: [{ label: 'POWER', value: String(card.attack) }] }),

  // designing — brief and review are required for `design`
  brief: () => 'You design cards for My Game. A text may ONLY use these forms: …',
  review: (proposal) => ({ errors: isLegal(proposal) ? [] : ['…what is wrong…'], warnings: [] }),
});
```

`example/game.ts` is a complete game in about a hundred lines, with a
three-keyword notation and its gate.

| Field | Needed for | What it is |
|---|---|---|
| `name`, `factions`, `types` | both | The frame colours of a face; the factions and types a proposal may have. A faction's optional `backdrop` is the picture behind a cut-out artwork (see *The face*). |
| `cards()` | both | Every card of the set. `id` is the print's file name. |
| `out.prints`, `out.proposals` | both | Output folders, absolute or relative to the game file. |
| `textLines(card)` | render | The rules text as printed lines — a bold `head` and an optional smaller `rule` (a keyword with its reminder). Default: one line per line of `text`. |
| `face(card)` | render | The value in the gem (or a `tag` word such as `CITY` instead of it) and up to two stat badges. Default: the cost, and ATTACK / DEFENCE when the card has both. |
| `brief()` | design | The system prompt: the game in a paragraph, the exact notation, reference cards. Keep it identical between calls — it is sent as a cached prefix. |
| `review(proposal)` | design | The gate: `errors` block a variant, `warnings` flag it for a human. Errors are sent back to the model verbatim, so say what would be right. |
| `fixedNotes(card)` | design | Extra sentences when an existing card gets its text ("Its body is 2/3 — keep it"). |
| `designable(card)` | design | Which cards a `--faction` batch picks up. Default: an empty `text`. |
| `apply(card, proposal)` | `--apply` | Write an approved proposal into your card data. Without it, proposals stay files. |

The best `review` is the reader your game already uses to play its cards:
if the engine cannot read a line, the proposal is not a card.

## Commands

```
card-pipeline render [--game <file>] [--all] [--card <name|id>] [--proposal <slug>]
card-pipeline design [--game <file>] (--card <name|id> | --faction <id> [--limit N] | --art <image>)
                     [--type <type>] [--prompt "…"] [--variants 1-5] [--model <id>] [--apply <n>] [--dry-run]
```

Without `--game`, `./card-game.ts` is used.

### render

- No flags: every print that is missing or stale. `--all` re-renders
  everything; `--card` one card.
- Output: `<id>.webp`, `<id>.s.webp` and `manifest.json` in `out.prints`.
  The manifest holds a hash of each print's inputs (`printHash`, which
  includes the layout version), which is how a changed card is found.
- A card without an artwork file prints a plain panel in its faction's
  colour, and the run says how many did.
- A cut-out artwork (one with transparency) is drawn on its faction's
  `backdrop`; replacing a backdrop file makes that faction's prints stale.
- `--proposal <slug>` previews a design run's variants as PNGs beside the
  proposal file.

To fail a build on stale prints:

```ts
import { stalePrints } from 'card-pipeline';
import game from './card-game.js';

expect(stalePrints(game).map((c) => c.name)).toEqual([]);
```

### design

| Mode | Arguments | Result |
|---|---|---|
| An existing card | `--card "<name or id>" [--prompt "…"]` | Variants of rules text for that card; its identity is fixed. |
| A batch | `--faction <id> [--limit N]` | The same for every designable card of the faction. |
| A new card | `--art <image> [--faction f] [--type t] [--prompt "…"]` | Complete new cards for the picture. |
| Approve | `--card "<name>" --apply <n>` | Variant *n* goes through `review` again, then to your `apply`. |
| Preview | any of the above with `--dry-run` | Prints the brief and the request. Nothing is sent. |

- Proposals are written to `out.proposals/<slug>.json` and listed with a
  verdict per variant: `ok`, `ok, check` (warnings) or `REJECTED`.
- A rejected variant is repaired at most twice; what still fails is stored
  as rejected.
- A card whose artwork file is missing is designed from its data and your
  prompt alone.
- The model is Claude (`claude-opus-5-5` unless you pass `--model`), called
  through the official Anthropic SDK with a structured-output schema built
  from your factions and types. Each run prints its approximate cost.
- Credentials: `ant auth login`, or `ANTHROPIC_API_KEY` in the environment.
  A design run sends the artwork, your brief and the request to the
  Anthropic API and is billed to that account.

## As a library

Everything the command does is exported:

```ts
import { cardFace, cardPrintSvg, renderSet, stalePrints, designCard, designRequest, loadGame } from 'card-pipeline';
```

- `cardFace(game, card)` → `cardPrintSvg(face, artHref)` — the face as an
  SVG string (pure; no files).
- `renderSet(game, { all?, only?, onProgress? })`, `stalePrints(game)`,
  `rasterFace(face, artFile)`, `isCutOut(artFile)`, `facePrintHash(face)`
  (the print hash with the backdrop's content).
- `designCard(client, game, job, options)` — one card's conversation, with
  an `Anthropic` client you construct; `designRequest`, `proposalsSchema`.
- `loadGame(file, cwd)`, `anchorGame(game, root)`.

The package ships TypeScript sources (no build step). Import it from
TypeScript run by `tsx`, Vitest, or a bundler.

## The face

One fixed layout: artwork under the name, a gem (or a tag) in the corner,
a type bar, the text box, up to two stat badges, the faction's name and two
credit lines.

Artwork painted on transparency — a creature with no background — is
stood on its faction's `backdrop` picture (scaled to cover the artwork),
so every cut-out of a faction shares one ground. An opaque artwork keeps
its own background; without a backdrop file a cut-out stands on the
faction's `deep` colour. The text size steps down until the text fits. Changing the
layout means editing `src/print.ts` and bumping `PRINT_LAYOUT`, which makes
every print stale.

Fonts are whatever the machine resolves for Georgia and Helvetica Neue /
Arial, so prints rendered on different machines can differ by a few pixels.

## Licence

MIT for the code (see `LICENSE`). Your cards, texts and artwork are yours —
and artwork usually comes with its own licence: put what it asks for in a
card's `credit` lines, which are printed on every face.
