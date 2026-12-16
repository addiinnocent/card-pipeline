/**
 * The pipeline against its own example game: the face says what the data
 * holds, the manifest finds stale prints, the request fixes an existing
 * card's identity, and a game file loads with its paths anchored.
 */
import sharp from 'sharp';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  anchorGame,
  cardFace,
  cardPrintSvg,
  designRequest,
  isCutOut,
  loadGame,
  plainFace,
  plainTextLines,
  printHash,
  printPath,
  CheckError,
  allValid,
  checkCards,
  checkProposal,
  checkProposalFile,
  proposalOf,
  recheckedFile,
  type ProposalFile,
  proposalsSchema,
  rasterFace,
  readManifest,
  renderSet,
  slugOf,
  stalePrints,
  verdictOf,
  type CardFace,
  type CardGame,
} from '../src/index.js';
import example from '../example/game.js';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'card-pipeline-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** The example game, printing into a temp folder. */
const game: CardGame = anchorGame(example, tmp);
const card = (name: string) => game.cards().find((c) => c.name === name)!;

describe('the face', () => {
  it('carries the name, type line, cost, stats, every text line and the credit', () => {
    const svg = cardPrintSvg(cardFace(game, card('Harbour Watch')), null);
    expect(svg).toContain('Harbour Watch');
    expect(svg).toContain('Unit · Soldier');
    expect(svg).toMatch(/>Guard –<.*>Must be attacked/);
    expect(svg).toContain('ATTACK');
    expect(svg).toContain('DEFENCE');
    expect(svg).toContain('THE TIDE');
    expect(svg).toContain('Art: none yet');
  });

  it('a long credit is set smaller, never cut — the licence stands at its end', () => {
    const line = `${'A very long source '.repeat(5)}· CC BY-SA 4.0`;
    const svg = cardPrintSvg({ ...cardFace(game, card('Harbour Watch')), credit: ['Art: A', line] }, null);
    expect(svg).toContain(`>${line}<`);
    expect(svg).toContain('font-size="12" fill="#C9BF9F">Art: A<');
  });

  it('a card without stats has no badges; a tag replaces the gem', () => {
    const spell = cardPrintSvg(cardFace(game, card('Spark')), null);
    expect(spell).not.toContain('ATTACK');
    const tagged = cardPrintSvg({ ...cardFace(game, card('Spark')), tag: 'RELIC' }, null);
    expect(tagged).toContain('>RELIC<');
  });

  it('a mark prints the set — its name beside the faction\'s', () => {
    const plain = cardFace(game, card('Spark'));
    expect(plain.mark).toBeNull();
    const marked = { ...plain, mark: { name: 'First Tide' } };
    expect(cardPrintSvg(marked, null)).toContain('·  FIRST TIDE<');
    expect(printHash(marked)).not.toBe(printHash(plain));
  });

  it('escapes text — a name cannot break the picture', () => {
    const svg = cardPrintSvg({ ...cardFace(game, card('Spark')), name: 'Tom & <Jerry>' }, null);
    expect(svg).toContain('Tom &amp; &lt;Jerry&gt;');
  });

  it('the defaults: one line per text line, cost in the gem, attack/defence badges', () => {
    expect(plainTextLines({ text: 'Flying.\n\nDraw a card.' })).toEqual([
      { head: 'Flying.', rule: '' },
      { head: 'Draw a card.', rule: '' },
    ]);
    expect(plainFace(card('Harbour Watch'))).toEqual({
      gem: '2',
      badges: [
        { label: 'ATTACK', value: '1' },
        { label: 'DEFENCE', value: '4' },
      ],
    });
    expect(plainFace(card('Spark')).badges).toEqual([]);
  });

  it('the hash follows the data — a changed card is a stale print', () => {
    const face = cardFace(game, card('Cinder Hound'));
    expect(printHash(face)).toBe(printHash({ ...face }));
    expect(printHash(cardFace(game, { ...card('Cinder Hound'), text: 'Swift.' }))).not.toBe(printHash(face));
    expect(printHash(cardFace(game, { ...card('Cinder Hound'), attack: 5 }))).not.toBe(printHash(face));
  });
});

describe('rendering', () => {
  it('prints every card once, then only what changed', async () => {
    expect(stalePrints(game)).toHaveLength(4);
    const first = await renderSet(game);
    expect(first).toEqual({ rendered: 4, total: 4, missingArt: 4 });
    for (const c of game.cards()) {
      expect(existsSync(resolve(game.out.prints, `${c.id}.webp`))).toBe(true);
      expect(existsSync(resolve(game.out.prints, `${c.id}.s.webp`))).toBe(true);
    }
    expect(Object.keys(readManifest(game.out.prints))).toHaveLength(4);
    expect(stalePrints(game)).toEqual([]);
    expect((await renderSet(game)).rendered).toBe(0);

    // one card's text changes — exactly that print is stale
    const edited: CardGame = Object.create(game) as CardGame;
    edited.cards = () => game.cards().map((c) => (c.id === 'cinder-hound' ? { ...c, text: 'Swift.' } : c));
    expect(stalePrints(edited).map((c) => c.id)).toEqual(['cinder-hound']);
    expect((await renderSet(edited)).rendered).toBe(1);
    expect((await renderSet(edited, { only: (c) => c.id === 'spark' })).rendered).toBe(1);
  });
});

describe('prints are filed by set', () => {
  it('a card that names its set is printed into that set\'s folder — and moves with it', async () => {
    const out = mkdtempSync(join(tmpdir(), 'card-pipeline-sets-'));
    const one = game.cards()[0]!;
    const inSet = (set: string | null): CardGame => {
      const g: CardGame = Object.create(game) as CardGame;
      g.out = { prints: out, proposals: out };
      g.cards = () => [{ ...one, set }];
      return g;
    };
    expect(printPath(one)).toBe(`${one.id}.webp`);
    expect(printPath({ id: 'a', set: 'first' }, true)).toBe('first/a.s.webp');
    await renderSet(inSet('first'));
    expect(existsSync(resolve(out, 'first', `${one.id}.webp`))).toBe(true);
    expect(existsSync(resolve(out, 'first', `${one.id}.s.webp`))).toBe(true);
    expect(existsSync(resolve(out, `${one.id}.webp`))).toBe(false);
    expect((await renderSet(inSet('first'))).rendered).toBe(0);
    // the card changes its set: printed there, gone here
    expect((await renderSet(inSet('second'))).rendered).toBe(1);
    expect(existsSync(resolve(out, 'second', `${one.id}.webp`))).toBe(true);
    expect(existsSync(resolve(out, 'first', `${one.id}.webp`))).toBe(false);
    expect(existsSync(resolve(out, 'first', `${one.id}.s.webp`))).toBe(false);
    // … and back to no set at all: the prints folder itself
    expect((await renderSet(inSet(null))).rendered).toBe(1);
    expect(existsSync(resolve(out, `${one.id}.webp`))).toBe(true);
    expect(existsSync(resolve(out, 'second', `${one.id}.webp`))).toBe(false);
    rmSync(out, { recursive: true, force: true });
  });
});

describe('backdrops', () => {
  const dir = join(tmp, 'backdrops');
  mkdirSync(dir, { recursive: true });
  const solid = (file: string, r: number, g: number, b: number, alpha = 1): Promise<unknown> =>
    sharp({ create: { width: 400, height: 300, channels: 4, background: { r, g, b, alpha } } }).png().toFile(join(dir, file));
  /** A cut-out: a red square on transparency. */
  const cutOut = (): Promise<unknown> =>
    sharp({ create: { width: 400, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: { create: { width: 100, height: 100, channels: 4, background: '#FF0000' } }, left: 150, top: 100 }])
      .png()
      .toFile(join(dir, 'cut-out.png'));
  /** The pixel near the art window's top right corner — background, not figure. */
  const corner = async (face: CardFace, art: string): Promise<number[]> => {
    const { data } = await (await rasterFace(face, art)).removeAlpha().extract({ left: 570, top: 60, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    return [...data];
  };
  const near = (pixel: number[], [r, g, b]: number[]): boolean => Math.abs(pixel[0]! - r!) + Math.abs(pixel[1]! - g!) + Math.abs(pixel[2]! - b!) < 30;
  const withBackdrop = (backdrop: string | null): CardGame => {
    const g: CardGame = Object.create(game) as CardGame;
    g.factions = game.factions.map((f) => (f.id === 'tide' ? { ...f, backdrop } : f));
    return g;
  };

  it('a cut-out stands on its faction’s backdrop; an opaque artwork keeps its own background', async () => {
    await cutOut();
    await solid('green.png', 0, 200, 0);
    await solid('blue.png', 0, 0, 220);
    const face = cardFace(withBackdrop(join(dir, 'green.png')), card('Harbour Watch'));
    expect(await isCutOut(join(dir, 'cut-out.png'))).toBe(true);
    expect(await isCutOut(join(dir, 'blue.png'))).toBe(false);
    expect(near(await corner(face, join(dir, 'cut-out.png')), [0, 200, 0])).toBe(true);
    expect(near(await corner(face, join(dir, 'blue.png')), [0, 0, 220])).toBe(true);
  });

  it('without a backdrop file a cut-out stands on the faction’s deep colour', async () => {
    await cutOut();
    const face = cardFace(withBackdrop(join(dir, 'missing.png')), card('Harbour Watch'));
    expect(near(await corner(face, join(dir, 'cut-out.png')), [0x0f, 0x25, 0x40])).toBe(true);
  });

  it('a new or changed backdrop stales the faction’s prints, and only those', async () => {
    const file = join(dir, 'later.png');
    rmSync(file, { force: true });
    const g = withBackdrop(file);
    g.out = { ...game.out, prints: join(tmp, 'backdrop-prints') };
    await renderSet(g);
    expect(stalePrints(g)).toEqual([]);
    await solid('later.png', 120, 80, 40);
    expect(stalePrints(g).map((c) => c.faction)).toEqual(['tide', 'tide']);
    await renderSet(g);
    await solid('later.png', 40, 80, 120);
    expect(stalePrints(g)).toHaveLength(2);
  });

  it('the hash does not depend on where the backdrop lies', () => {
    const a = cardFace(withBackdrop('/one/place.png'), card('Harbour Watch'));
    const b = cardFace(withBackdrop('/another/place.png'), card('Harbour Watch'));
    expect(printHash(a)).toBe(printHash(b));
  });

  it('a relative backdrop is anchored at the game file', () => {
    const g = anchorGame({ ...example, factions: [{ id: 'tide', name: 'The Tide', ink: '#000', deep: '#000', backdrop: 'bd/tide.webp' }] }, '/games/x');
    expect(g.factions[0]!.backdrop).toBe('/games/x/bd/tide.webp');
  });
});

describe('designing', () => {
  it('the request fixes an existing card’s identity and adds the game’s notes', () => {
    const request = designRequest(game, { variants: 3, fixed: card('Cinder Hound'), prompt: 'a pack hunter' });
    expect(request).toContain('name "Cinder Hound", faction ember, type Unit, subTypes ["Beast"], cost 3.');
    expect(request).toContain('Its printed body is 4/2');
    expect(request).toContain('a pack hunter');
    expect(request).toContain('Return 3 clearly different variants');
    const fresh = designRequest(game, { variants: 1, faction: 'tide', type: 'Spell' });
    expect(fresh).toContain('Design a NEW card');
    expect(fresh).toContain('Return 1 clearly different variant ');
  });

  it('the answer schema knows the game’s factions and types', () => {
    const schema = proposalsSchema(game);
    const variant = { name: 'Gull', faction: 'tide', type: 'Unit', subTypes: [], cost: 1, attack: 1, defense: 1, text: 'Flying.', flavour: '', rationale: '' };
    expect(schema.safeParse({ variants: [variant] }).success).toBe(true);
    expect(schema.safeParse({ variants: [{ ...variant, faction: 'void' }] }).success).toBe(false);
    expect(schema.safeParse({ variants: [{ ...variant, type: 'Land' }] }).success).toBe(false);
  });

  it('the game’s review is the gate; the verdict is its worst word', () => {
    const base = { name: 'Gull', faction: 'tide', type: 'Unit', subTypes: [], cost: 1, attack: 1, defense: 1, text: 'Flying.', flavour: '', rationale: '' };
    expect(verdictOf(game.review!(base))).toBe('ok');
    expect(verdictOf(game.review!({ ...base, attack: 6 }))).toBe('ok, check');
    const rejected = game.review!({ ...base, text: 'Flying.\nDraw two cards.' });
    expect(verdictOf(rejected)).toBe('REJECTED');
    expect(rejected.errors[0]).toMatch(/Draw two cards/);
  });

  it('every reference card of the example passes its own gate', () => {
    for (const c of game.cards().filter((x) => x.text)) {
      expect(game.review!({ ...c, cost: c.cost ?? 0, flavour: '', rationale: '' }).errors, c.name).toEqual([]);
    }
  });

  it('slugs are file names', () => {
    expect(slugOf("Borg's Keep")).toBe('borg-s-keep');
  });
});

describe('checking — is a design valid? the gate alone, no model', () => {
  const base = { name: 'Gull', faction: 'tide', type: 'Unit', subTypes: [], cost: 1, attack: 1, defense: 1, text: 'Flying.', flavour: '', rationale: '' };
  /** The example game with some parts replaced (its own stay reachable). */
  const withParts = (parts: Partial<CardGame>): CardGame => Object.assign(Object.create(game) as CardGame, parts);
  const fileOf = (variants: ProposalFile['variants']): ProposalFile => ({ slug: 'gull', id: null, art: '', prompt: null, model: 'by hand', variants });

  it('a design gets the gate\'s verdict and its own words', () => {
    expect(checkProposal(game, base)).toMatchObject({ verdict: 'ok', drift: null, review: { errors: [], warnings: [] } });
    expect(checkProposal(game, { ...base, attack: 6 }).verdict).toBe('ok, check');
    const rejected = checkProposal(game, { ...base, text: 'Flying.\nDraw two cards.' });
    expect(rejected.verdict).toBe('REJECTED');
    expect(rejected.review.errors[0]).toMatch(/Draw two cards/);
    expect(allValid([checkProposal(game, base), checkProposal(game, { ...base, attack: 6 })])).toBe(true);
    expect(allValid([checkProposal(game, base), rejected])).toBe(false);
  });

  it('a proposal file: every variant, and where its stored verdict is out of date', () => {
    const broken = { ...base, text: 'Draw two cards.' };
    const file = fileOf([
      { card: base, review: { errors: [], warnings: [] } },
      // typed in by hand as fine — the gate disagrees
      { card: broken, review: { errors: [], warnings: [] } },
    ]);
    const checked = checkProposalFile(game, file);
    expect(checked.map((c) => c.verdict)).toEqual(['ok', 'REJECTED']);
    expect(checked.map((c) => c.drift)).toEqual([null, { stored: 'ok' }]);
    // the rewritten file holds the gate's reviews — and then nothing drifts
    const fixed = recheckedFile(game, file);
    expect(fixed.variants[1]!.review.errors.length).toBeGreaterThan(0);
    expect(fixed.variants[1]!.card).toEqual(broken);
    expect(checkProposalFile(game, fixed).every((c) => c.drift === null)).toBe(true);
    expect(file.variants[1]!.review.errors).toEqual([]); // the input is left alone
  });

  it('the set: every card through the gate — but for what the game says is no design', () => {
    const all = checkCards(game);
    expect(all).toHaveLength(game.cards().length);
    expect(allValid(all)).toBe(true);
    expect(all.every((c) => c.drift === null)).toBe(true);
    const one = game.cards()[0]!;
    expect(checkCards(game, (c) => c.id === one.id).map((c) => c.card.name)).toEqual([one.name]);
    expect(checkCards(withParts({ checkable: (c) => c.id !== one.id }))).toHaveLength(all.length - 1);
    expect(proposalOf({ ...one, cost: null }).cost).toBe(0);
  });

  it('a game without a gate cannot be checked', () => {
    expect(() => checkProposal(withParts({ review: undefined }), base)).toThrow(CheckError);
    expect(() => checkCards(withParts({ review: undefined }))).toThrow(/no review/);
  });
});

describe('loading a game file', () => {
  it('imports the default export and anchors its paths at the file', async () => {
    const loaded = await loadGame('example/game.ts', resolve(here, '..'));
    expect(loaded.name).toBe('Tide & Ember');
    expect(isAbsolute(loaded.out.prints)).toBe(true);
    expect(loaded.out.prints).toBe(resolve(here, '../example/out/print'));
    expect(loaded.cards()).toHaveLength(4);
    expect(typeof loaded.brief).toBe('function');
  });

  it('says what is wrong with a missing or empty file', async () => {
    await expect(loadGame('nope.ts', here)).rejects.toThrow(/no such game file/);
    await expect(loadGame(undefined, here)).rejects.toThrow(/no game file/);
    await expect(loadGame('pipeline.test.ts', here)).rejects.toThrow(/does not export a game/);
  });
});
