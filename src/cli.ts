/**
 * The command.
 *
 *   card-pipeline render  [--game <file>] [--all] [--card <name|id>] [--proposal <slug>]
 *   card-pipeline design  [--game <file>] --card <name|id> | --faction <id> [--limit N] | --art <image>
 *                         [--type <type>] [--prompt "…"] [--variants 1-5] [--model <id>]
 *                         [--apply <n>] [--dry-run]
 *   card-pipeline check   [--game <file>] [--proposal <slug> | --card <name|id> | --set] [--fix]
 *
 * `render` draws every missing or stale print. `design` asks a model for
 * card proposals and has the game review them; nothing becomes card data
 * without `--apply`. `check` says whether a design is VALID — the game's
 * gate alone: no model, no network, no cost. Credentials for `design`:
 * `ant auth login`, or ANTHROPIC_API_KEY in the environment.
 */
import Anthropic from '@anthropic-ai/sdk';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CheckError, allValid, checkCards, checkProposalFile, recheckedFile, type CheckedCard } from './check.js';
import { DEFAULT_MODEL, DesignError, designCard, designRequest, slugOf, verdictOf, type DesignJob, type ProposalFile } from './design.js';
import type { Card, CardGame } from './game.js';
import { loadGame } from './load.js';
import { cardFace } from './print.js';
import { rasterFace, renderSet } from './render.js';

/** Where the user typed the command (package managers run scripts from the
 *  package's own folder and keep the real one here). */
const cwd = process.env.INIT_CWD ?? process.cwd();

function fail(message: string): never {
  console.error(`card-pipeline: ${message}`);
  process.exit(1);
}

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    game: { type: 'string' },
    // render
    all: { type: 'boolean', default: false },
    proposal: { type: 'string' },
    // both
    card: { type: 'string' },
    // design
    faction: { type: 'string' },
    limit: { type: 'string' },
    art: { type: 'string' },
    type: { type: 'string' },
    prompt: { type: 'string' },
    variants: { type: 'string', default: '3' },
    model: { type: 'string' },
    apply: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    // check
    set: { type: 'boolean', default: false },
    fix: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const USAGE = `usage:
  card-pipeline render [--game <file>] [--all] [--card <name|id>] [--proposal <slug>]
  card-pipeline design [--game <file>] (--card <name|id> | --faction <id> [--limit N] | --art <image>)
                       [--type <type>] [--prompt "…"] [--variants 1-5] [--model <id>] [--apply <n>] [--dry-run]
  card-pipeline check  [--game <file>] [--proposal <slug> | --card <name|id> | --set] [--fix]

Without --game, ./card-game.ts is used.`;

const command = positionals[0];
if (args.help || !command) {
  console.log(USAGE);
  process.exit(args.help ? 0 : 1);
}
if (command !== 'render' && command !== 'design' && command !== 'check') fail(`unknown command "${command}"\n${USAGE}`);

// the game file: a script names it relative to its own package
// (process.cwd()), a person relative to where they stand (INIT_CWD)
const gameBase = args.game && !existsSync(resolve(process.cwd(), args.game)) ? cwd : process.cwd();
const game: CardGame = await loadGame(args.game, gameBase).catch((error: Error) => fail(error.message));

const findCard = (wanted: string): Card | undefined => {
  const lower = wanted.toLowerCase();
  return game.cards().find((c) => c.id === wanted || c.name.toLowerCase() === lower);
};

// ── render ────────────────────────────────────────────────────────────────────

async function renderProposal(slug: string): Promise<void> {
  const file = resolve(game.out.proposals, `${slug}.json`);
  if (!existsSync(file)) fail(`no proposal file ${file}`);
  const proposal = JSON.parse(readFileSync(file, 'utf8')) as ProposalFile;
  const source = proposal.id ? game.cards().find((c) => c.id === proposal.id) : undefined;
  for (const [i, { card }] of proposal.variants.entries()) {
    const target = resolve(game.out.proposals, `${slug}.${i + 1}.png`);
    // a preview wears the set the proposal names — or the card's own
    const face = cardFace(game, { ...card, id: `${slug}.${i + 1}`, credit: source?.credit, set: proposal.set ?? source?.set ?? null });
    await (await rasterFace(face, proposal.art || null)).png().toFile(target);
    console.log(`proposal ${i + 1}: ${target}`);
  }
}

async function render(): Promise<void> {
  if (args.proposal) return renderProposal(args.proposal);
  let only: ((card: Card) => boolean) | undefined;
  if (args.card) {
    const card = findCard(args.card);
    if (!card) fail(`no card named "${args.card}"`);
    only = (c) => c.id === card.id;
  }
  const result = await renderSet(game, {
    all: args.all,
    only,
    onProgress: (n) => {
      if (n % 50 === 0) console.log(`card-pipeline: ${n} …`);
    },
  });
  console.log(
    `card-pipeline: ${result.rendered} rendered, ${result.total} prints in ${game.out.prints}${
      result.missingArt ? ` — ${result.missingArt} without artwork` : ''
    }`,
  );
}

// ── design ────────────────────────────────────────────────────────────────────

function jobs(): DesignJob[] {
  if (args.faction && !game.factions.some((f) => f.id === args.faction)) {
    fail(`unknown faction "${args.faction}" (${game.factions.map((f) => f.id).join(', ')})`);
  }
  if (args.type && !game.types.includes(args.type)) fail(`unknown type "${args.type}" (${game.types.join(', ')})`);
  // a card whose artwork file is not there is designed from its data alone
  const jobOf = (card: Card): DesignJob => ({ slug: slugOf(card.name), art: card.art && existsSync(card.art) ? card.art : '', fixed: card });
  if (args.card) {
    const card = findCard(args.card);
    if (!card) fail(`no card named "${args.card}"`);
    return [jobOf(card)];
  }
  if (args.art) {
    const art = resolve(cwd, args.art);
    return [{ slug: `new-${slugOf(basename(art).replace(/\.[^.]+$/, ''))}`, art, faction: args.faction, type: args.type }];
  }
  if (args.faction) {
    const designable = game.designable ?? ((c: Card) => c.text === '');
    const blank = game.cards().filter((c) => c.faction === args.faction && designable(c));
    return blank.slice(0, Number(args.limit ?? blank.length)).map(jobOf);
  }
  return fail('give --card <name>, --faction <faction> or --art <image>');
}

function apply(job: DesignJob, index: number): void {
  if (!job.fixed) fail('--apply works on existing cards (--card)');
  if (!game.apply || !game.review) fail('the game defines no apply() — proposals stay files');
  const file = resolve(game.out.proposals, `${job.slug}.json`);
  if (!existsSync(file)) fail(`no proposals for "${job.fixed.name}" yet — run without --apply first`);
  const proposals = JSON.parse(readFileSync(file, 'utf8')) as ProposalFile;
  const pick = proposals.variants[index - 1];
  if (!pick) fail(`variant ${index} does not exist (${proposals.variants.length} proposed)`);
  // the gate runs again at apply time — the file may have been edited by hand
  const review = game.review(pick.card);
  if (review.errors.length > 0) fail(`variant ${index} does not pass the review:\n  ${review.errors.join('\n  ')}`);
  const next = game.apply(job.fixed, pick.card);
  console.log(`applied variant ${index} to "${job.fixed.name}":\n${pick.card.text.replace(/^/gm, '  ')}`);
  if (next) console.log(`→ ${next}`);
}

function report(job: DesignJob, file: ProposalFile): void {
  console.log(`\n${job.fixed ? job.fixed.name : `new card — ${job.art}`}`);
  file.variants.forEach(({ card, review }, i) => {
    const body = card.attack != null && card.defense != null ? ` ${card.attack}/${card.defense}` : card.defense != null ? ` · ${card.defense}` : '';
    console.log(`  ${i + 1}. [${verdictOf(review)}] ${card.name} — ${card.type} · cost ${card.cost}${body} · ${card.faction}`);
    for (const t of card.text.split('\n').filter(Boolean)) console.log(`       ${t}`);
    console.log(`       “${card.flavour}”`);
    for (const e of review.errors) console.log(`       ✗ ${e}`);
    for (const w of review.warnings) console.log(`       ! ${w}`);
  });
}

async function design(): Promise<void> {
  const list = jobs();
  if (args.apply) return apply(list[0]!, Number(args.apply));
  if (!game.brief || !game.review) fail('the game defines no brief() and review() — both are needed to design');
  const variants = Math.max(1, Math.min(5, Number(args.variants)));
  const request = (job: DesignJob): string =>
    designRequest(game, { variants, prompt: args.prompt, fixed: job.fixed, faction: job.faction, type: job.type });

  if (args['dry-run']) {
    const brief = game.brief();
    console.log(brief);
    for (const job of list) {
      console.log(`──── ${job.slug} (art: ${job.art ? `${job.art}${existsSync(job.art) ? '' : ' — MISSING'}` : 'none — designed from the data alone'})`);
      console.log(request(job));
    }
    console.log(`\n${list.length} job(s), brief ${brief.length} characters, model ${args.model ?? DEFAULT_MODEL} — nothing was sent.`);
    return;
  }

  const client = new Anthropic();
  mkdirSync(game.out.proposals, { recursive: true });
  try {
    for (const job of list) {
      console.log(`designing ${job.fixed?.name ?? job.art} …`);
      const file = await designCard(client, game, job, {
        variants,
        prompt: args.prompt,
        model: args.model,
        log: (line) => console.log(`  ${line}`),
      });
      writeFileSync(resolve(game.out.proposals, `${job.slug}.json`), `${JSON.stringify(file, null, 2)}\n`);
      report(job, file);
    }
    console.log(`\nproposals: ${game.out.proposals}`);
  } catch (error) {
    if (error instanceof DesignError) fail(error.message);
    if (error instanceof Error && error.name === 'CredentialsError') fail('no credentials — run `ant auth login` or set ANTHROPIC_API_KEY');
    if (error instanceof Anthropic.AuthenticationError) fail('no valid credentials — run `ant auth login` or set ANTHROPIC_API_KEY');
    if (error instanceof Anthropic.RateLimitError) fail('rate limited — try again in a moment');
    if (error instanceof Anthropic.APIError) fail(`API error ${error.status}: ${error.message}`);
    throw error;
  }
}

// ── check ─────────────────────────────────────────────────────────────────────

/** One checked design, as lines: the verdict, then the gate's own words. */
function checkLines(checked: CheckedCard, label: string): string[] {
  const { card, review, verdict, drift } = checked;
  const body = card.attack != null && card.defense != null ? ` ${card.attack}/${card.defense}` : card.defense != null ? ` · ${card.defense}` : '';
  return [
    `  ${label}[${verdict}] ${card.name} — ${card.type} · cost ${card.cost}${body} · ${card.faction}`,
    ...review.errors.map((e) => `       ✗ ${e}`),
    ...review.warnings.map((w) => `       ! ${w}`),
    ...(drift ? [`       ~ the file records "${drift.stored}" — the gate says "${verdict}" now`] : []),
  ];
}

/** Is a design valid? The gate over proposal files (one, or all of them),
 *  one card of the set, or the whole set. Exits 1 when anything is
 *  rejected. */
function check(): void {
  try {
    let checked: CheckedCard[] = [];
    let drifted = 0;
    if (args.set || args.card) {
      let only: ((card: Card) => boolean) | undefined;
      if (args.card) {
        const card = findCard(args.card);
        if (!card) fail(`no card named "${args.card}"`);
        only = (c) => c.id === card.id;
      }
      checked = checkCards(game, only);
      // the whole set: only what needs a look is listed
      for (const c of checked) if (args.card || c.verdict !== 'ok') console.log(checkLines(c, '').join('\n'));
    } else {
      const dir = game.out.proposals;
      const slugs = args.proposal
        ? [args.proposal]
        : existsSync(dir)
          ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort()
          : [];
      if (slugs.length === 0) fail(`no proposal files in ${dir}`);
      for (const slug of slugs) {
        const path = resolve(dir, `${slug}.json`);
        if (!existsSync(path)) fail(`no proposal file ${path}`);
        const file = JSON.parse(readFileSync(path, 'utf8')) as ProposalFile;
        const variants = checkProposalFile(game, file);
        console.log(slug);
        variants.forEach((c, i) => console.log(checkLines(c, `${i + 1}. `).join('\n')));
        const stale = variants.filter((c) => c.drift).length;
        drifted += stale;
        if (stale > 0 && args.fix) writeFileSync(path, `${JSON.stringify(recheckedFile(game, file), null, 2)}\n`);
        checked.push(...variants);
      }
    }
    const count = (verdict: CheckedCard['verdict']): number => checked.filter((c) => c.verdict === verdict).length;
    const record = drifted === 0 ? '' : args.fix ? ` — ${drifted} stored verdict(s) rewritten` : ` — ${drifted} stored verdict(s) out of date (--fix rewrites them)`;
    console.log(`\ncard-pipeline: ${checked.length} checked — ${count('ok')} ok, ${count('ok, check')} ok with warnings, ${count('REJECTED')} rejected${record}`);
    if (!allValid(checked)) process.exit(1);
  } catch (error) {
    if (error instanceof CheckError) fail(error.message);
    throw error;
  }
}

if (command === 'check') check();
else await (command === 'render' ? render() : design());
