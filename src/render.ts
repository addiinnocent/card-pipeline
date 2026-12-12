/**
 * Rendering — faces to files. A print is `<id>.webp` (630×880) plus the
 * tile-size `<id>.s.webp` (252×352); `manifest.json` beside them records
 * the hash of the inputs each print was drawn from, so a card whose data
 * changed shows up as stale and a second run renders nothing.
 */
import sharp, { type Sharp } from 'sharp';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Card, CardGame, Faction } from './game.js';
import { PRINT_HEIGHT, PRINT_SMALL_HEIGHT, PRINT_SMALL_WIDTH, PRINT_WIDTH, cardFace, cardPrintSvg, printHash, type CardFace } from './print.js';

export const MANIFEST_FILE = 'manifest.json';

/** Does the artwork have a background of its own? A cut-out — a creature
 *  painted on transparency — does not: it needs its faction's backdrop. */
export async function isCutOut(file: string): Promise<boolean> {
  const { channels } = await sharp(file).stats();
  return channels.length === 4 && channels[3]!.min < 255;
}

/** The artwork, standing on the faction's backdrop when it is a cut-out
 *  (or on the faction's deep colour while there is no backdrop file). */
async function artOnBackdrop(file: string, faction: Faction): Promise<Sharp> {
  const art = sharp(file).resize({ width: 1200, withoutEnlargement: true });
  if (!(await isCutOut(file))) return art;
  const { data, info } = await art.png().toBuffer({ resolveWithObject: true });
  const backdrop = faction.backdrop && existsSync(faction.backdrop) ? faction.backdrop : null;
  const ground = backdrop
    ? sharp(backdrop).resize(info.width, info.height, { fit: 'cover' })
    : sharp({ create: { width: info.width, height: info.height, channels: 3, background: faction.deep } });
  return sharp(await ground.composite([{ input: data }]).png().toBuffer());
}

/** The artwork as a data URI — librsvg embeds JPEG reliably, so every
 *  picture is converted first. Null when there is no such file. */
async function artHref(file: string | null | undefined, faction: Faction): Promise<string | null> {
  if (!file || !existsSync(file)) return null;
  const jpeg = await (await artOnBackdrop(file, faction)).jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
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
  const svg = cardPrintSvg(face, await artHref(art, face.faction));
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
  for (const card of game.cards()) {
    if (options.only && !options.only(card)) continue;
    const face = cardFace(game, card);
    const hash = facePrintHash(face);
    const big = resolve(out, `${card.id}.webp`);
    const small = resolve(out, `${card.id}.s.webp`);
    if (!options.all && !options.only && manifest[card.id] === hash && existsSync(big) && existsSync(small)) continue;
    if (!card.art || !existsSync(card.art)) missingArt += 1;
    const png = await (await rasterFace(face, card.art)).png().toBuffer();
    await sharp(png).webp({ quality: 88 }).toFile(big);
    await sharp(png).resize(PRINT_SMALL_WIDTH, PRINT_SMALL_HEIGHT).webp({ quality: 84 }).toFile(small);
    manifest[card.id] = hash;
    rendered += 1;
    options.onProgress?.(rendered);
  }
  writeFileSync(resolve(out, MANIFEST_FILE), `${JSON.stringify(manifest, null, 1)}\n`);
  return { rendered, total: Object.keys(manifest).length, missingArt };
}
