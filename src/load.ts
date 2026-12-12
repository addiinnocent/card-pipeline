/**
 * Loading a game file — the module a command is pointed at with `--game`.
 * It exports the game as `default` (or as `game`). Paths in it (`out`, a
 * card's `art`, a faction's `backdrop`) may be relative to the file; they
 * come back absolute.
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Card, CardGame } from './game.js';

export const DEFAULT_GAME_FILES = ['card-game.ts', 'card-game.js', 'card-game.mjs'];

/** A game with every path made absolute against `root`. */
export function anchorGame(game: CardGame, root: string): CardGame {
  const abs = (path: string): string => (isAbsolute(path) ? path : resolve(root, path));
  const anchored: CardGame = Object.create(game) as CardGame;
  anchored.out = { prints: abs(game.out.prints), proposals: abs(game.out.proposals) };
  anchored.factions = game.factions.map((f) => (f.backdrop ? { ...f, backdrop: abs(f.backdrop) } : f));
  anchored.cards = (): Card[] => game.cards().map((card) => (card.art ? { ...card, art: abs(card.art) } : card));
  return anchored;
}

/** Import the game file (`cwd`-relative; without a name, `card-game.ts`
 *  and its siblings are tried). Throws with a readable message. */
export async function loadGame(file: string | undefined, cwd: string): Promise<CardGame> {
  const path = file ? resolve(cwd, file) : DEFAULT_GAME_FILES.map((name) => resolve(cwd, name)).find(existsSync);
  if (!path) throw new Error(`no game file — pass --game <file> or add ${DEFAULT_GAME_FILES[0]} here`);
  if (!existsSync(path)) throw new Error(`no such game file: ${path}`);
  const module = (await import(pathToFileURL(path).href)) as { default?: CardGame; game?: CardGame };
  const game = module.default ?? module.game;
  if (!game || typeof game.cards !== 'function' || !game.out) {
    throw new Error(`${path} does not export a game (export default defineGame({ … }))`);
  }
  return anchorGame(game, dirname(path));
}
