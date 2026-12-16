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

The pipeline is made to be **driven by an AI agent**: a coding agent that
runs the commands, reads the proposals and shows you the candidates, while
you decide. And its usual starting point is **a picture** — an original
artwork, a freely licensed one, or an AI-generated image — that it turns
into a finished card. Both are described below.

## Use it with an AI agent

Every step is a command with plain-text output and files as results, so an
agent such as Claude Code can do the whole round for you. You say what you
want ("make a card from this picture for the Tide faction, something
defensive") and the agent:

1. runs `design` with your picture, faction and wish as the `--prompt`;
2. reads the proposal file and the verdict of each variant (`ok`,
   `ok, check`, `REJECTED`) — the gate has already thrown out anything your
   game cannot play;
3. runs `render --proposal <slug>` and shows you the variants as real card
   faces, side by side;
4. on your choice, writes the card into your card data and runs `render`;
5. runs your tests, so a card the engine cannot read never lands.

What makes this safe to hand to an agent is the split of roles: **a model
proposes, your rules reader checks, a person approves.** The agent cannot
talk a card past the gate, and nothing becomes card data without your word.

Good to tell your agent once (for example in its project instructions):

- where the game file is, and that `--dry-run` shows a request without
  sending or costing anything;
- that proposals are files in `out.proposals` and stay there until approved;
- that a real `design` run calls the Anthropic API and is billed — the agent
  should say what it is about to run;
- your rule for approval: always show the rendered variants and wait.

You can run every command by hand as well; nothing requires an agent.

## From a picture to a card

Any image works as the start of a new card: your own artwork, a freely
licensed one, or an image made with an AI image generator. The pipeline
does not make pictures — it takes one and designs the card around it.

```bash
card-pipeline design --art art/harbour-at-dawn.png --faction tide --prompt "a cheap defensive unit"
card-pipeline render --proposal new-harbour-at-dawn
```

- `design --art` shows the model the picture and asks for complete cards
  that fit it: name, type, cost, stats and rules text, in your game's
  notation. `--faction`, `--type` and `--prompt` narrow it; leave them out
  and the picture decides.
- The variants are stored as `new-<image name>.json` in `out.proposals`;
  `render --proposal` prints each one as a PNG beside it.
- A new card is yours to add: put the chosen variant into your card data
  with the picture as its `art`, then run `render`. (`--apply` writes
  approved texts for cards that already exist.)
- Say where the picture comes from in the card's `credit` lines — the
  artist and licence of an artwork, or that an image is AI-generated. The
  credit is printed on every face.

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
| `face(card)` | render | The value in the leaf (or a `tag` word such as `CITY` instead of it) and up to two stat badges — and the card's `mark`, the set it belongs to (`{ name }`, printed beside the faction's). Default: the cost, and ATTACK / DEFENCE when the card has both; no mark. |
| `checkable(card)` | check | Which cards of the set `check --set` reads through the gate. Default: all. Leave out what is not a design (a token an effect makes). |
| `brief()` | design | The system prompt: the game in a paragraph, the exact notation, reference cards. Keep it identical between calls — it is sent as a cached prefix. |
| `review(proposal)` | design, check | The gate: `errors` block a variant, `warnings` flag it for a human. Errors are sent back to the model verbatim, so say what would be right. |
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
card-pipeline check  [--game <file>] [--proposal <slug> | --card <name|id> | --set] [--fix]
```

Without `--game`, `./card-game.ts` is used.

### render

- No flags: every print that is missing or stale. `--all` re-renders
  everything; `--card` one card.
- Output: `<id>.webp`, `<id>.s.webp` and `manifest.json` in `out.prints`.
  A card that names its `set` is printed into that set's folder —
  `out.prints/<set>/<id>.webp` (`printPath(card)`); a card that changes
  its set leaves no copy behind. The manifest stays one file.
  The manifest holds a hash of each print's inputs (`printHash`, which
  includes the layout version), which is how a changed card is found.
- A card without an artwork file prints a plain panel in its faction's
  colour, and the run says how many did.
- A cut-out artwork (one with transparency) stands on its faction's
  `backdrop`, unless it is a scene (see *The face*); replacing a backdrop file makes that faction's prints stale.
- `--proposal <slug>` previews a design run's variants as PNGs beside the
  proposal file. A proposal file may name a `set`; it reaches your `face`
  as `card.set`, so the preview can wear that set's mark (an existing
  card's proposal uses the card's own).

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

### check

Is a card design VALID? `check` reads designs through your `review` and
says so — the gate alone: no model, no network, no credentials, no cost,
and the same answer every time.

| Mode | Arguments | What is checked |
|---|---|---|
| Every proposal | *(none)* | Every variant of every file in `out.proposals`. |
| One proposal | `--proposal <slug>` | The variants of that file — one you wrote by hand included. |
| One card | `--card "<name or id>"` | That card of the set, as it is now. |
| The set | `--set` | Every card your `checkable` lets through (default: all). Only what is not plainly `ok` is listed. |

- Each design gets a verdict — `ok`, `ok, check` (warnings) or `REJECTED`
  — followed by the gate's own sentences.
- The command exits 1 when anything is rejected, so it can guard a build.
  Warnings do not fail it.
- A proposal file stores the review of the run that wrote it (or what was
  typed in by hand). Where that record no longer matches the gate —
  the rules moved, the file was edited — the line says so; `--fix`
  rewrites the stored reviews. Nothing else in the file changes.
- `check` judges whether a card is LEGAL in your game, not whether it is
  balanced or fits its picture.

A hand-written design is a proposal file with one variant: write it,
`check --proposal <slug>`, then `render --proposal <slug>` to see it.

## As a library

Everything the command does is exported:

```ts
import { cardFace, cardPrintSvg, renderSet, stalePrints, designCard, designRequest, checkProposal, checkCards, loadGame } from 'card-pipeline';
```

- `cardFace(game, card)` → `cardPrintSvg(face, pictures)` — the face as an
  SVG string (pure; no files). `pictures` is `{ art, cutOut?, ground? }`,
  data URIs, or null for a plain panel.
- `renderSet(game, { all?, only?, onProgress? })`, `stalePrints(game)`,
  `rasterFace(face, artFile)`, `isCutOut(artFile)`, `facePrintHash(face)`
  (the print hash with the backdrop's content).
- `designCard(client, game, job, options)` — one card's conversation, with
  an `Anthropic` client you construct; `designRequest`, `proposalsSchema`.
- `checkProposal(game, proposal, stored?)`, `checkProposalFile(game, file)`,
  `recheckedFile(game, file)`, `checkCards(game, only?)`, `allValid(checked)`
  — the gate over designs (pure; no model, no files).
- `loadGame(file, cwd)`, `anchorGame(game, root)`.

The package ships TypeScript sources (no build step). Import it from
TypeScript run by `tsx`, Vitest, or a bundler.

## The face

One fixed layout: a dark frame with a metal line, the cost (or a tag) in a
leaf at the top left, the name and type line at the foot of the artwork,
the text on the faction's colour, up to two stats (a round seal and a
shield; a lone one is the shield), the faction's name (and the set's) and
two credit lines.

Artwork painted on transparency — a creature with no background — is
stood on its faction's `backdrop` picture (scaled to cover the artwork),
so every cut-out of a faction shares one ground, and in front of the name
plate. A cut-out that is nearly full is a SCENE with nibbled edges: it is
trimmed, its gaps are filled from its own colours, and it fills the window.
An opaque artwork keeps
its own background; without a backdrop file a cut-out stands on the
faction's `deep` colour. The text size steps down until the text fits,
and a long credit line is set smaller, never cut. Changing the
layout means editing `src/print.ts` and bumping `PRINT_LAYOUT`, which makes
every print stale.

Fonts are whatever the machine resolves for Georgia and Helvetica Neue /
Arial, so prints rendered on different machines can differ by a few pixels.

## Licence

MIT for the code (see `LICENSE`). Your cards, texts and artwork are yours —
and artwork usually comes with its own licence: put what it asks for in a
card's `credit` lines, which are printed on every face.
