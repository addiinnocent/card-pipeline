/**
 * The game definition — everything the pipeline needs to know about YOUR
 * card game, in one object. The pipeline owns the mechanics that are the
 * same for every game (the model conversation with its repair rounds, the
 * proposal files, the card face, the rasteriser, the stale-print
 * manifest); the game owns its rules: what a legal card is, how its text
 * reads, and what a designer has to know.
 */

/** A faction (colour, clan, house …) — the frame of a card face. */
export interface Faction {
  id: string;
  /** As printed on the face. */
  name: string;
  /** The bright frame colour (the cost gem, the rule under the artwork). */
  ink: string;
  /** The dark companion (the type bar, the frame's lower end). */
  deep: string;
  /** The picture behind an artwork that has no background of its own (a
   *  cut-out with transparency): absolute, or relative to the game file.
   *  Without one, or while its file is missing, a cut-out stands on `deep`. */
  backdrop?: string | null;
}

/** One card of the set — data only; the face is printed from it. */
export interface Card {
  /** Stable id — the print's file name. */
  id: string;
  name: string;
  /** A `Faction.id`; an unknown id prints a neutral frame. */
  faction: string;
  /** One of `CardGame.types`. */
  type: string;
  subTypes: string[];
  /** Null when the card has no cost (see `CardGame.face`). */
  cost: number | null;
  attack: number | null;
  defense: number | null;
  /** The rules text, in whatever notation the game reads. */
  text: string;
  /** The artwork — an absolute path, or relative to the game file. Null or
   *  a missing file prints a plain panel. */
  art?: string | null;
  /** Up to two credit lines on the face (artist, source, licence). */
  credit?: string[];
  /** The set (edition, expansion …) the card belongs to, as the game
   *  names it — `face` may print its mark. A proposal file's `set` comes
   *  here when a proposal is previewed. */
  set?: string | null;
}

/** A card as the model proposes it (and as `review` judges it). */
export interface Proposal {
  name: string;
  faction: string;
  type: string;
  subTypes: string[];
  cost: number;
  attack: number | null;
  defense: number | null;
  text: string;
  /** One line of flavour (not rules). */
  flavour: string;
  /** Why this design fits the artwork and the brief. */
  rationale: string;
}

export interface Review {
  /** Blocking — the card cannot be used as proposed. */
  errors: string[];
  /** Worth a human look — the card works. */
  warnings: string[];
}

/** One printed line of rules text: a bold head and, optionally, its rule
 *  in smaller italics (a keyword with its reminder). */
export interface TextLine {
  head: string;
  rule: string;
}

/** A stat on the face's lower right corner: the first of two is a round
 *  seal, the last one a shield. */
export interface Badge {
  /** What the value is ("ATTACK") — not printed; the shape says it. */
  label: string;
  value: string;
  /** Fill colour (default: red for the first badge, blue for the second). */
  fill?: string;
}

/** A card's MARK — the set (edition, expansion …) it belongs to, printed
 *  on the face beside the faction's name. */
export interface Mark {
  /** As printed ("FIRST EDITION"). */
  name: string;
}

/** The parts of a face that differ by card type. */
export interface FaceParts {
  /** The value in the leaf (top left) — usually the cost. */
  gem?: string | null;
  /** A word in the leaf instead of the value ("CITY", "TOKEN"). */
  tag?: string | null;
  /** At most two. */
  badges?: Badge[];
  /** The set the card belongs to. */
  mark?: Mark | null;
}

export interface CardGame {
  /** The game's name — the command's log lines use it. */
  name: string;
  factions: Faction[];
  /** The card types a proposal may have. */
  types: string[];
  /** Every card of the set. */
  cards(): Card[];
  /** Where prints and proposals are written — absolute, or relative to the
   *  game file. */
  out: { prints: string; proposals: string };

  // ── printing ──
  /** The card's rules text as printed lines. Default: one line per line of
   *  `text`. */
  textLines?(card: Card): TextLine[];
  /** The gem and the stat badges. Default: the cost in the gem, and
   *  ATTACK / DEFENCE badges when the card has both numbers. */
  face?(card: Card): FaceParts;

  // ── designing (only needed for `card-pipeline design`) ──
  /** The designer's brief — the system prompt: the game in a paragraph,
   *  the exact notation a text must be written in, and reference cards.
   *  Keep it identical between calls: it is sent as a cached prefix. */
  brief?(): string;
  /** The gate. A proposal with errors goes back to the model with these
   *  very words, so say what is wrong and what would be right. */
  review?(proposal: Proposal): Review;
  /** Which cards of the set `check` reads through the gate. Default:
   *  every card. Leave out what is not a design — a token an effect
   *  makes, a card that is never cast. */
  checkable?(card: Card): boolean;
  /** Extra sentences for the request when an EXISTING card gets its text
   *  ("Its printed body is 2/3 — keep it unless …"). */
  fixedNotes?(card: Card): string[];
  /** Which cards `design --faction` picks up. Default: an empty `text`. */
  designable?(card: Card): boolean;
  /** `design --apply`: make an approved proposal the card's data. Returns
   *  a line to print (what to do next). Without it, proposals stay files. */
  apply?(card: Card, proposal: Proposal): string | void;
}

/** Identity — gives a game file its types. */
export function defineGame(game: CardGame): CardGame {
  return game;
}

const NEUTRAL: Faction = { id: 'none', name: '', ink: '#98A2B8', deep: '#1C2230' };

export function factionOf(game: Pick<CardGame, 'factions'>, id: string): Faction {
  return game.factions.find((f) => f.id === id) ?? NEUTRAL;
}

/** The default reading of a text: one printed line per line of text. */
export function plainTextLines(card: Pick<Card, 'text'>): TextLine[] {
  return card.text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((head) => ({ head, rule: '' }));
}

/** The default face parts: cost in the gem, attack and defence badges. */
export function plainFace(card: Card): FaceParts {
  return {
    gem: card.cost == null ? null : String(card.cost),
    badges:
      card.attack != null && card.defense != null
        ? [
            { label: 'ATTACK', value: String(card.attack) },
            { label: 'DEFENCE', value: String(card.defense) },
          ]
        : [],
  };
}
