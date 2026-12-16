/**
 * Checking — is a card design VALID? The game's own gate (`review`) read
 * over a proposal file or over the cards of the set, with no model, no
 * network and no cost: the answer is the gate's, every time the same.
 *
 * A proposal file also STORES a verdict — the one of the run that wrote
 * it, or whatever was typed in by hand. The check says where that record
 * no longer matches what the gate says now (`drift`): the rules moved, or
 * the file was edited.
 */
import { verdictOf, type ProposalFile } from './design.js';
import type { Card, CardGame, Proposal, Review } from './game.js';

export type Verdict = ReturnType<typeof verdictOf>;

export interface CheckedCard {
  card: Proposal;
  /** What the gate says NOW. */
  review: Review;
  verdict: Verdict;
  /** The stored review differs from the gate's — null when there is no
   *  stored one (a card of the set), or when they agree. */
  drift: { stored: Verdict } | null;
}

export class CheckError extends Error {}

function gateOf(game: CardGame): (proposal: Proposal) => Review {
  if (!game.review) throw new CheckError('the game defines no review() — there is no gate to check against');
  return game.review.bind(game);
}

const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((line, i) => line === b[i]);

/** A set card as the gate reads a design (a card without a cost reads 0). */
export function proposalOf(card: Card): Proposal {
  return {
    name: card.name,
    faction: card.faction,
    type: card.type,
    subTypes: card.subTypes,
    cost: card.cost ?? 0,
    attack: card.attack,
    defense: card.defense,
    text: card.text,
    flavour: '',
    rationale: '',
  };
}

/** One design through the gate. */
export function checkProposal(game: CardGame, card: Proposal, stored?: Review | null): CheckedCard {
  const review = gateOf(game)(card);
  const drifted = stored != null && !(same(stored.errors ?? [], review.errors) && same(stored.warnings ?? [], review.warnings));
  return { card, review, verdict: verdictOf(review), drift: drifted ? { stored: verdictOf({ errors: stored.errors ?? [], warnings: stored.warnings ?? [] }) } : null };
}

/** Every variant of a proposal file through the gate. */
export function checkProposalFile(game: CardGame, file: ProposalFile): CheckedCard[] {
  return file.variants.map((variant) => checkProposal(game, variant.card, variant.review ?? null));
}

/** The file with the gate's reviews written over the stored ones. */
export function recheckedFile(game: CardGame, file: ProposalFile): ProposalFile {
  const checked = checkProposalFile(game, file);
  return { ...file, variants: file.variants.map((variant, i) => ({ ...variant, review: checked[i]!.review })) };
}

/** The cards of the set through the gate — every card the game calls
 *  `checkable` (default: all), or those `only` picks. */
export function checkCards(game: CardGame, only?: (card: Card) => boolean): CheckedCard[] {
  gateOf(game);
  return game
    .cards()
    .filter((card) => (only ? only(card) : (game.checkable?.(card) ?? true)))
    .map((card) => checkProposal(game, proposalOf(card)));
}

/** Is everything valid? (warnings do not block) */
export const allValid = (checked: CheckedCard[]): boolean => checked.every((c) => c.verdict !== 'REJECTED');
