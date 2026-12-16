/**
 * Rendering — faces to files. A print is `<id>.webp` (630×880) plus the
 * tile-size `<id>.s.webp` (252×352) — in a folder of its SET when the
 * card names one (`<set>/<id>.webp`); `manifest.json` in the prints folder records
 * the hash of the inputs each print was drawn from, so a card whose data
 * changed shows up as stale and a second run renders nothing.
 */
import sharp, { type Sharp } from 'sharp';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Card, CardGame, Faction } from './game.js';
import { PRINT_HEIGHT, PRINT_SMALL_HEIGHT, PRINT_SMALL_WIDTH, PRINT_WIDTH, cardFace, cardPrintSvg, printHash, type CardFace, type FacePictures } from './print.js';

export const MANIFEST_FILE = 'manifest.json';

/** Where a card's print lies inside the prints folder: `<id>.webp`, or
 *  `<set>/<id>.webp` for a card that names its set (`small`: the tile,
 *  `.s.webp`). */
export function printPath(card: Pick<Card, 'id' | 'set'>, small = false): string {
  return `${card.set ? `${card.set}/` : ''}${card.id}${small ? '.s' : ''}.webp`;
}

/** Does the artwork have a background of its own? A cut-out — a creature
 *  painted on transparency — does not: it needs its faction's backdrop. */
export async function isCutOut(file: string): Promise<boolean> {
  const { channels } = await sharp(file).stats();
  return channels.length === 4 && channels[3]!.min < 255;
}

/** A cut-out this full is a SCENE with nibbled edges, not a figure … */
const SCENE_COVER = 0.8;
/** … when it also takes up this much of its canvas. */
const SCENE_SIZE = 0.5;

/** A scene's picture without its empty margins, the gaps filled softly
 *  from the colours around them; null when the cut-out is a figure, which
 *  stands on its faction's backdrop instead. */
async function sceneOf(file: string): Promise<Sharp | null> {
  const clear = { r: 0, g: 0, b: 0, alpha: 0 };
  const canvas = await sharp(file).metadata();
  const trimmed = await sharp(file).ensureAlpha().trim({ background: clear, threshold: 10 }).png().toBuffer({ resolveWithObject: true });
  if (trimmed.info.width * trimmed.info.height < SCENE_SIZE * canvas.width * canvas.height) return null;
  const art = await sharp(trimmed.data).resize({ width: 1200, withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
  const { width, height } = art.info;
  const alpha = await sharp(art.data).extractChannel(3).raw().toBuffer();
  if (alpha.filter((a) => a > 200).length / alpha.length < SCENE_COVER) return null;
  // from coarse to fine: each level fills what the finer ones leave open
  let ground = await sharp(art.data).resize(1, 1, { fit: 'fill' }).removeAlpha().resize(width, height, { fit: 'fill' }).png().toBuffer();
  for (const cells of [2, 4, 8, 16, 32]) {
    const coarse = await sharp(art.data).resize(cells, cells, { fit: 'fill' }).png().toBuffer();
    const level = await sharp(coarse).resize(width, height, { fit: 'fill', kernel: 'cubic' }).png().toBuffer();
    ground = await sharp(ground).composite([{ input: level }]).png().toBuffer();
  }
  return sharp(await sharp(ground).composite([{ input: art.data }]).png().toBuffer());
}

/** A picture as a data URI — librsvg embeds JPEG and PNG reliably, so
 *  every picture is converted first (PNG keeps a cut-out's transparency). */
async function dataUri(source: Sharp | string, as: 'jpeg' | 'png'): Promise<string> {
  const picture = (typeof source === 'string' ? sharp(source) : source).resize({ width: 1200, withoutEnlargement: true });
  const data = await (as === 'png' ? picture.png() : picture.jpeg({ quality: 92 })).toBuffer();
  return `data:image/${as};base64,${data.toString('base64')}`;
}

/** The face's pictures: the artwork, and the faction's backdrop under a
 *  cut-out. Null when there is no such file. */
async function facePictures(file: string | null | undefined, faction: Faction): Promise<FacePictures | null> {
  if (!file || !existsSync(file)) return null;
  if (!(await isCutOut(file))) return { art: await dataUri(file, 'jpeg') };
  const scene = await sceneOf(file);
  if (scene) return { art: await dataUri(scene, 'jpeg') };
  const backdrop = faction.backdrop && existsSync(faction.backdrop) ? faction.backdrop : null;
  return { art: await dataUri(file, 'png'), cutOut: true, ground: backdrop ? await dataUri(backdrop, 'jpeg') : null };
}

const stamps = new Map<string, string>();
/** A stamp of the faction's backdrop file (its content), '' without one —
 *  mixed into the print hash, so adding or changing a backdrop stales the
 *  faction's prints. */
function backdropStamp(faction: Faction): string {
  const file = faction.backdrop;
  if (!file || !existsSync(file)) return '';
  const { size, mtimeMs } = statSync(file);
  const key = `${file}:${size}:${mtimeMs}`;
  if (!stamps.has(key)) stamps.set(key, createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16));
  return stamps.get(key)!;
}

/** The print hash of a face, the backdrop it stands on included. */
export function facePrintHash(face: CardFace): string {
  return printHash(face, [backdropStamp(face.faction)]);
}

/** One face as a picture, ready to be written in any format. */
export async function rasterFace(face: CardFace, art?: string | null): Promise<Sharp> {
  const svg = cardPrintSvg(face, await facePictures(art, face.faction));
  return sharp(Buffer.from(svg), { density: 144 }).resize(PRINT_WIDTH, PRINT_HEIGHT);
}

export function readManifest(dir: string): Record<string, string> {
  const file = resolve(dir, MANIFEST_FILE);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
}

/** The cards whose print is missing from the manifest or was drawn from
 *  other data — what a render run would redo. */
export function stalePrints(game: CardGame, manifest: Record<string, string> = readManifest(game.out.prints)): Card[] {
  return game.cards().filter((card) => manifest[card.id] !== facePrintHash(cardFace(game, card)));
}

export interface RenderOptions {
  /** Re-render everything, stale or not. */
  all?: boolean;
  /** Only these cards (always re-rendered). */
  only?: (card: Card) => boolean;
  onProgress?: (rendered: number) => void;
}

export interface RenderResult {
  rendered: number;
  /** Prints the manifest knows after the run. */
  total: number;
  /** Rendered cards whose artwork file was not there (a plain panel). */
  missingArt: number;
}

/** Render the set's missing and stale prints into `game.out.prints`. */
export async function renderSet(game: CardGame, options: RenderOptions = {}): Promise<RenderResult> {
  const out = game.out.prints;
  mkdirSync(out, { recursive: true });
  const manifest = readManifest(out);
  let rendered = 0;
  let missingArt = 0;
  // every folder a print can lie in: the prints folder itself, and each
  // set's — those on disk too, so a set nobody names any more is cleared
  const onDisk = readdirSync(out, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const folders = [null, ...new Set([...onDisk, ...game.cards().map((c) => c.set).filter((s): s is string => !!s)])];
  for (const card of game.cards()) {
    if (options.only && !options.only(card)) continue;
    const face = cardFace(game, card);
    const hash = facePrintHash(face);
    const big = resolve(out, printPath(card));
    const small = resolve(out, printPath(card, true));
    if (!options.all && !options.only && manifest[card.id] === hash && existsSync(big) && existsSync(small)) continue;
    if (!card.art || !existsSync(card.art)) missingArt += 1;
    const png = await (await rasterFace(face, card.art)).png().toBuffer();
    mkdirSync(dirname(big), { recursive: true });
    // a print has ONE place: a card that changed its set leaves no copy behind
    for (const folder of folders) {
      for (const tile of [false, true]) {
        const other = resolve(out, printPath({ id: card.id, set: folder }, tile));
        if (other !== big && other !== small) rmSync(other, { force: true });
      }
    }
    await sharp(png).webp({ quality: 88 }).toFile(big);
    await sharp(png).resize(PRINT_SMALL_WIDTH, PRINT_SMALL_HEIGHT).webp({ quality: 84 }).toFile(small);
    manifest[card.id] = hash;
    rendered += 1;
    options.onProgress?.(rendered);
  }
  writeFileSync(resolve(out, MANIFEST_FILE), `${JSON.stringify(manifest, null, 1)}\n`);
  return { rendered, total: Object.keys(manifest).length, missingArt };
}
