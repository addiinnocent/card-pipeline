/**
 * card-pipeline — artwork and card data in, printed card faces out, with a
 * model-assisted design step gated by the game's own rules reader.
 *
 *   game.ts     the game definition (the one thing you write)
 *   print.ts    card → face → SVG (pure)
 *   render.ts   faces → webp files + the stale-print manifest
 *   design.ts   artwork + prompt → reviewed proposals (the model call)
 *   check.ts    is a design valid? — the gate alone, no model
 *   load.ts     reading a game file
 */
export * from './game.js';
export * from './print.js';
export * from './render.js';
export * from './design.js';
export * from './check.js';
export * from './load.js';
