/**
 * A complete, tiny game — the smallest useful `CardGame`. Run it:
 *
 *   card-pipeline render --game example/game.ts          # prints into example/out/print
 *   card-pipeline design --game example/game.ts --card "Harbour Watch" --dry-run
 *
 * The notation here is three keywords and one effect; `review` is the gate
 * that keeps a model (or a person) inside it.
 */
import { defineGame, type Card, type Proposal, type Review, type TextLine } from '../src/index.js';

const KEYWORDS: Record<string, string> = {
  swift: 'Attacks the turn it is played.',
  guard: 'Must be attacked before anything else.',
  flying: 'Only flying units can block it.',
};
const EFFECT = /^Deal \d+ damage to target unit\.$/;

/** Every line must be a keyword line or the one effect. */
function issues(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const words = line.replace(/\.$/, '').toLowerCase().split(/\s*,\s*/);
      return !EFFECT.test(line) && !words.every((w) => w in KEYWORDS);
    })
    .map((line) => `not in the notation: "${line}"`);
}

const CARDS: Card[] = [
  { id: 'harbour-watch', name: 'Harbour Watch', faction: 'tide', type: 'Unit', subTypes: ['Soldier'], cost: 2, attack: 1, defense: 4, text: 'Guard.', credit: ['Art: none yet', 'example card'] },
  { id: 'storm-petrel', name: 'Storm Petrel', faction: 'tide', type: 'Unit', subTypes: ['Bird'], cost: 1, attack: 1, defense: 1, text: 'Flying, Swift.' },
  { id: 'cinder-hound', name: 'Cinder Hound', faction: 'ember', type: 'Unit', subTypes: ['Beast'], cost: 3, attack: 4, defense: 2, text: '' },
  { id: 'spark', name: 'Spark', faction: 'ember', type: 'Spell', subTypes: [], cost: 1, attack: null, defense: null, text: 'Deal 2 damage to target unit.' },
];

export default defineGame({
  name: 'Tide & Ember',
  factions: [
    { id: 'tide', name: 'The Tide', ink: '#3F8BE0', deep: '#0F2540' },
    { id: 'ember', name: 'The Ember', ink: '#E0483F', deep: '#3A1210' },
  ],
  types: ['Unit', 'Spell'],
  cards: () => CARDS,
  out: { prints: 'out/print', proposals: 'out/proposals' },

  textLines(card): TextLine[] {
    return card.text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .flatMap((line) => {
        const words = line.replace(/\.$/, '').toLowerCase().split(/\s*,\s*/);
        if (!words.every((w) => w in KEYWORDS)) return [{ head: line, rule: '' }];
        return words.map((w) => ({ head: w.charAt(0).toUpperCase() + w.slice(1), rule: KEYWORDS[w]! }));
      });
  },

  brief(): string {
    return `You design cards for Tide & Ember, a two-player duelling game.

A card's text uses ONLY these forms, one per line:
- a keyword line, e.g. "Flying, Swift." — keywords: ${Object.entries(KEYWORDS)
      .map(([k, rule]) => `${k} (${rule})`)
      .join('; ')}
- "Deal N damage to target unit."

Units cost 1–5 and have attack + defense of about cost + 3. Spells have no attack or defense.

Reference cards:
${CARDS.filter((c) => c.text)
  .map((c) => `- ${c.name} — ${c.type}, cost ${c.cost}${c.attack != null ? `, ${c.attack}/${c.defense}` : ''}: ${c.text.replace(/\n/g, ' ')}`)
  .join('\n')}
`;
  },

  review(p: Proposal): Review {
    const errors = issues(p.text);
    const warnings: string[] = [];
    if (!p.name.trim()) errors.push('a card needs a name');
    if (p.cost < 1 || p.cost > 5) errors.push('cost must be 1–5');
    if (p.type === 'Unit') {
      if (p.attack == null || p.defense == null) errors.push('a unit needs attack and defense');
      else if (p.attack + p.defense > p.cost + 4) warnings.push(`a ${p.attack}/${p.defense} body is big for cost ${p.cost}`);
    } else {
      if (p.attack != null || p.defense != null) errors.push('a spell has no attack or defense');
      if (errors.length === 0 && !p.text.trim()) errors.push('a spell needs an effect');
    }
    return { errors, warnings };
  },

  fixedNotes: (card) => (card.type === 'Unit' ? [`Its printed body is ${card.attack}/${card.defense} — keep it.`] : ['attack and defense are null.']),
});
