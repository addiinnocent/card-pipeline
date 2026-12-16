/**
 * Designing — artwork plus a prompt in, reviewed card proposals out. A
 * model proposes; the game's own `review` is the gate. A rejected variant
 * goes back to the model with the reviewer's words (at most
 * `REPAIR_ROUNDS` times), and what still fails is stored as rejected — so
 * nothing a game cannot play is ever offered as usable.
 *
 * The pure parts (schema, request, proposal files) are separate from the
 * one function that talks to the API (`designCard`).
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { z } from 'zod';
import type { Card, CardGame, Proposal, Review } from './game.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const REPAIR_ROUNDS = 2;

/** $ per million tokens (input, output) — for a run's cost line. A model
 *  that is not listed gets a token count instead. */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-fable-5-2': { input: 8, output: 40 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

/** The answer's shape — faction and type are the game's own lists. */
export function proposalsSchema(game: Pick<CardGame, 'factions' | 'types'>) {
  const oneOf = (values: string[]) => z.enum(values as [string, ...string[]]);
  return z.object({
    variants: z.array(
      z.object({
        name: z.string(),
        faction: oneOf(game.factions.map((f) => f.id)),
        type: oneOf(game.types),
        /** Subtypes ("Soldier", "Knight") — empty where the type has none. */
        subTypes: z.array(z.string()),
        /** 0 where the type has no cost. */
        cost: z.number().int(),
        /** Null where the type has no attack. */
        attack: z.number().int().nullable(),
        /** Null where the type has no defense. */
        defense: z.number().int().nullable(),
        /** The rules text — one ability per line. */
        text: z.string(),
        /** One line of flavour (not rules). */
        flavour: z.string(),
        /** Why this design fits the artwork and the brief. */
        rationale: z.string(),
      }),
    ),
  });
}

/** The request for one card: what is fixed, what is free, how many variants. */
export function designRequest(
  game: Pick<CardGame, 'fixedNotes'>,
  input: {
    variants: number;
    prompt?: string;
    /** An existing card being given its text — its identity is fixed. */
    fixed?: Card;
    faction?: string;
    type?: string;
  },
): string {
  const parts: string[] = [];
  if (input.fixed) {
    const c = input.fixed;
    parts.push(
      `Design the rules text for an EXISTING card. Its identity is fixed — return these values unchanged: name "${c.name}", faction ${c.faction}, type ${c.type}, subTypes ${JSON.stringify(c.subTypes)}, cost ${c.cost ?? 0}.`,
    );
    parts.push(...(game.fixedNotes?.(c) ?? []));
  } else {
    parts.push('Design a NEW card for the attached artwork.');
    if (input.faction) parts.push(`Faction: ${input.faction}.`);
    if (input.type) parts.push(`Type: ${input.type}.`);
  }
  if (input.prompt) parts.push(`The designer's brief: ${input.prompt}`);
  parts.push(
    `Return ${input.variants} clearly different variant${input.variants === 1 ? '' : 's'} (different mechanics, not rewordings), best first.`,
  );
  return parts.join('\n');
}

/** One job: a card that needs a text, or a picture that needs a card. */
export interface DesignJob {
  /** The proposal file's name. */
  slug: string;
  /** The artwork (absolute path) — '' when the card has none: the model
   *  then designs from the card's data and the prompt alone. */
  art: string;
  fixed?: Card;
  faction?: string;
  type?: string;
}

export interface ReviewedProposal {
  card: Proposal;
  review: Review;
}

/** What a run writes to `<proposals>/<slug>.json`. */
export interface ProposalFile {
  slug: string;
  /** The existing card's id, or null for a new card. */
  id: string | null;
  art: string;
  prompt: string | null;
  model: string;
  /** The set the card is meant for, as the game names it — a preview
   *  prints that set's mark. Without one an existing card's own is used. */
  set?: string | null;
  variants: ReviewedProposal[];
}

export const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The worst that can be said of a variant, in one word. */
export function verdictOf(review: Review): 'ok' | 'ok, check' | 'REJECTED' {
  return review.errors.length > 0 ? 'REJECTED' : review.warnings.length > 0 ? 'ok, check' : 'ok';
}

const MEDIA: Record<string, 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** A design run that cannot go on — the command prints the message. */
export class DesignError extends Error {}

function imageBlock(file: string): Anthropic.Beta.BetaImageBlockParam {
  const media = MEDIA[extname(file).toLowerCase()];
  if (!media) throw new DesignError(`unsupported image type: ${file}`);
  if (!existsSync(file)) throw new DesignError(`no such image: ${file}`);
  return { type: 'image', source: { type: 'base64', media_type: media, data: readFileSync(file).toString('base64') } };
}

export interface DesignOptions {
  variants: number;
  prompt?: string;
  model?: string;
  /** Progress lines ("round 1: 2 variant(s) rejected — repairing"). */
  log?: (line: string) => void;
}

/**
 * Design one card: one conversation with the model, the game's review
 * after every answer, repair rounds while variants are rejected.
 */
export async function designCard(client: Anthropic, game: CardGame, job: DesignJob, options: DesignOptions): Promise<ProposalFile> {
  if (!game.brief || !game.review) throw new DesignError('the game defines no brief() and review() — both are needed to design');
  const review = game.review.bind(game);
  const model = options.model ?? DEFAULT_MODEL;
  const schema = proposalsSchema(game);
  const log = options.log ?? (() => {});
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: 'user',
      content: [
        ...(job.art ? [imageBlock(job.art)] : []),
        { type: 'text' as const, text: designRequest(game, { ...options, fixed: job.fixed, faction: job.faction, type: job.type }) },
      ],
    },
  ];
  let reviewed: ReviewedProposal[] = [];
  const tokens = { input: 0, output: 0 };
  let spent = 0;
  const price = PRICES[model];

  for (let round = 0; round <= REPAIR_ROUNDS; round++) {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      // a refusal re-runs on a fallback model inside the same call
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: zodOutputFormat(schema) },
      // the brief is identical for every card — cached after the first call
      system: [{ type: 'text', text: game.brief(), cache_control: { type: 'ephemeral' } }],
      messages,
    });
    const usage = response.usage;
    const written = usage.cache_creation_input_tokens ?? 0;
    const read = usage.cache_read_input_tokens ?? 0;
    tokens.input += usage.input_tokens + written + read;
    tokens.output += usage.output_tokens;
    if (price) spent += ((usage.input_tokens + written * 1.25 + read * 0.1) * price.input + usage.output_tokens * price.output) / 1e6;
    if (response.stop_reason === 'refusal') throw new DesignError(`the model declined (${response.stop_details?.category ?? 'no category'})`);
    if (response.stop_reason === 'max_tokens') throw new DesignError('the answer was cut off at max_tokens');

    const text = response.content.find((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')?.text ?? '';
    const parsed = schema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new DesignError(`the answer does not match the schema: ${parsed.error.message}`);
    reviewed = parsed.data.variants.map((card) => ({ card, review: review(card) }));

    const broken = reviewed.filter((r) => r.review.errors.length > 0);
    if (broken.length === 0 || round === REPAIR_ROUNDS) break;
    // back to the model with the reviewer's own words
    messages.push({ role: 'assistant', content: response.content });
    messages.push({
      role: 'user',
      content: `The review rejected ${broken.length} variant(s). Fix them and return ALL ${reviewed.length} variants again.\n${broken
        .map((r) => `- "${r.card.name}":\n${r.review.errors.map((e) => `    ${e}`).join('\n')}`)
        .join('\n')}\nUse only the exact wording the brief allows.`,
    });
    log(`round ${round + 1}: ${broken.length} variant(s) rejected — repairing`);
  }
  log(price ? `cost ≈ $${spent.toFixed(3)}` : `${tokens.input} input + ${tokens.output} output tokens`);
  return { slug: job.slug, id: job.fixed?.id ?? null, art: job.art, prompt: options.prompt ?? null, model, variants: reviewed };
}
