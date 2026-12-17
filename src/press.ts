/**
 * The press — every card as a file a print shop takes: an opaque RGB PNG of
 * a poker card at 300 dpi with bleed (825×1125), named after the card, in a
 * folder per set. The same face as the print, only laid out for the cut.
 */
import sharp from 'sharp';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { slugOf } from './design.js';
import type { Card, CardGame } from './game.js';
import { PRESS_DPI, PRESS_HEIGHT, PRESS_SAFE, PRESS_WIDTH, cardFace } from './print.js';
import { rasterPress } from './render.js';

export const PRESS_BACK_FILE = 'card-back.png';

/** Each card's file inside the press folder, by card id. A shop replaces an
 *  upload by one of the same name, so no two files share one — in any set. */
export function pressPaths(cards: Pick<Card, 'id' | 'name' | 'set'>[]): Map<string, string> {
  const count = new Map<string, number>([[PRESS_BACK_FILE.replace('.png', ''), 1]]);
  for (const c of cards) count.set(slugOf(c.name), (count.get(slugOf(c.name)) ?? 0) + 1);
  return new Map(
    cards.map((c) => {
      const slug = slugOf(c.name);
      const name = !slug ? c.id : count.get(slug)! > 1 ? `${slug}-${c.id}` : slug;
      return [c.id, `${c.set ? `${c.set}/` : ''}${name}.png`];
    }),
  );
}

export interface PressResult {
  dir: string;
  rendered: number;
  /** Was the card back written? */
  back: boolean;
  missingArt: number;
}

/** Draw the press sheets (always anew) and the game's card back. */
export async function pressSet(game: CardGame, options: { only?: (card: Card) => boolean; onProgress?: (rendered: number) => void } = {}): Promise<PressResult> {
  const dir = game.out.press ?? join(game.out.prints, '../press');
  mkdirSync(dir, { recursive: true });
  const cards = game.cards();
  const paths = pressPaths(cards);
  let rendered = 0;
  let missingArt = 0;
  for (const card of cards) {
    if (options.only && !options.only(card)) continue;
    if (!card.art || !existsSync(card.art)) missingArt += 1;
    const file = resolve(dir, paths.get(card.id)!);
    mkdirSync(dirname(file), { recursive: true });
    await (await rasterPress(cardFace(game, card), card.art)).png().toFile(file);
    rendered += 1;
    options.onProgress?.(rendered);
  }
  const back = !!game.back && existsSync(game.back.picture);
  if (back) {
    const side = PRESS_WIDTH - 2 * PRESS_SAFE;
    const picture = await sharp(game.back!.picture).resize(side, side, { fit: 'inside' }).png().toBuffer();
    await sharp({ create: { width: PRESS_WIDTH, height: PRESS_HEIGHT, channels: 3, background: game.back!.color } })
      .composite([{ input: picture }])
      .removeAlpha()
      .withMetadata({ density: PRESS_DPI })
      .png()
      .toFile(resolve(dir, PRESS_BACK_FILE));
  }
  return { dir, rendered, back, missingArt };
}
