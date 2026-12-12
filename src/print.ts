/**
 * The card face — a card's picture, drawn from its artwork and its data.
 * This is the pure half: face → SVG (`render.ts` rasterises it). Nothing
 * here is designed by a model: the face is a fixed layout, so a card always
 * shows exactly the name, cost, stats and rules text its data holds — and
 * the credit lines an artwork's licence may require.
 */
import { createHash } from 'node:crypto';
import { factionOf, plainFace, plainTextLines, type Badge, type Card, type CardGame, type Faction, type TextLine } from './game.js';

/** Everything a face is drawn from. */
export interface CardFace {
  name: string;
  /** "CREATURE — SOLDIER" (printed in capitals). */
  typeLine: string;
  faction: Faction;
  /** The value in the round gem, or null. */
  gem: string | null;
  /** A word in a pill instead of the gem, or null. */
  tag: string | null;
  lines: TextLine[];
  /** At most two are drawn. */
  badges: Badge[];
  /** At most two are drawn. */
  credit: string[];
}

export const PRINT_WIDTH = 630;
export const PRINT_HEIGHT = 880;
/** The tile-size print. */
export const PRINT_SMALL_WIDTH = 252;
export const PRINT_SMALL_HEIGHT = 352;
/** Bump when the layout changes — every print is then stale. */
export const PRINT_LAYOUT = 7;

const BADGE_FILL = ['#B3402E', '#3D5A80'];

/** A game's card as its face. */
export function cardFace(game: CardGame, card: Card): CardFace {
  const parts = (game.face ?? plainFace)(card);
  return {
    name: card.name,
    typeLine: [card.type, card.subTypes.join(' ')].filter(Boolean).join(' — '),
    faction: factionOf(game, card.faction),
    gem: parts.gem ?? null,
    tag: parts.tag ?? null,
    lines: (game.textLines ?? plainTextLines)(card),
    badges: (parts.badges ?? []).slice(0, 2),
    credit: (card.credit ?? []).slice(0, 2),
  };
}

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Greedy word wrap by an average glyph width — good enough for a fixed
 *  layout with short lines; the box shrinks the type when lines run out. */
function wrap(text: string, fontSize: number, width: number, glyph = 0.5): string[] {
  const max = Math.max(8, Math.floor(width / (fontSize * glyph)));
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > max) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The inputs a print depends on — a changed hash means a stale print.
 *  `assets` are stamps of the files the face is drawn with beyond its data
 *  (the renderer passes the backdrop's), so a new picture stales it too. */
export function printHash(face: CardFace, assets: string[] = []): string {
  // the backdrop's path is where it lies on this machine, not what it shows
  const { backdrop: _path, ...faction } = face.faction;
  return createHash('sha256')
    .update(JSON.stringify([PRINT_LAYOUT, face.name, face.typeLine, faction, face.gem, face.tag, face.lines, face.badges, face.credit, ...assets]))
    .digest('hex')
    .slice(0, 16);
}

/**
 * The card face. `artHref` is the artwork as an href the rasteriser can
 * load (a data URI); null draws a placeholder panel.
 */
export function cardPrintSvg(face: CardFace, artHref: string | null): string {
  const W = PRINT_WIDTH;
  const H = PRINT_HEIGHT;
  const f = face.faction;
  const M = 16; // frame
  const artX = M;
  const artY = M;
  const artW = W - 2 * M;
  const artH = 452;
  const barY = artY + artH; // type bar
  const barH = 46;
  const boxY = barY + barH + 10;
  const boxH = H - boxY - 70;

  // ── the rules text: fit the box by stepping the type size down
  const textW = artW - 44;
  let size = 25;
  let rows: { text: string; kind: 'head' | 'rule'; gap: boolean }[] = [];
  for (; size >= 15; size -= 1) {
    rows = [];
    for (const line of face.lines) {
      wrap(line.head, size, textW, 0.53).forEach((text, i) => rows.push({ text, kind: 'head', gap: i === 0 }));
      if (line.rule) wrap(line.rule, size - 4, textW, 0.47).forEach((text) => rows.push({ text, kind: 'rule', gap: false }));
    }
    const height = rows.reduce((sum, r) => sum + (r.kind === 'head' ? size * 1.28 : (size - 4) * 1.3) + (r.gap ? size * 0.45 : 0), 0);
    if (height <= boxH - 30) break;
  }
  let y = boxY + 12;
  const text = rows
    .map((r) => {
      const fs = r.kind === 'head' ? size : size - 4;
      y += (r.gap ? size * 0.45 : 0) + fs * (r.kind === 'head' ? 1.28 : 1.3);
      return r.kind === 'head'
        ? `<text x="${artX + 22}" y="${y.toFixed(1)}" font-family="Georgia, 'Times New Roman', serif" font-size="${fs}" font-weight="700" fill="#F2EEE3">${esc(r.text)}</text>`
        : `<text x="${artX + 22}" y="${y.toFixed(1)}" font-family="Georgia, 'Times New Roman', serif" font-size="${fs}" font-style="italic" fill="#B9B3A4">${esc(r.text)}</text>`;
    })
    .join('\n  ');

  // ── name: shrink to fit the banner
  const nameMax = artW - 150;
  let nameSize = 40;
  while (nameSize > 22 && face.name.length * nameSize * 0.55 > nameMax) nameSize -= 1;

  // ── stats: up to two badges, the last one in the corner
  const badge = (cx: number, label: string, value: string, fill: string): string => `
  <g>
    <circle cx="${cx}" cy="${H - 52}" r="40" fill="${fill}" stroke="#0B0F18" stroke-width="5"/>
    <text x="${cx}" y="${H - 37}" text-anchor="middle" font-family="Georgia, serif" font-size="44" font-weight="700" fill="#FFFFFF">${esc(value)}</text>
    <text x="${cx}" y="${H - 98}" text-anchor="middle" font-family="'Helvetica Neue', Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1.5" fill="#B9B3A4">${esc(label)}</text>
  </g>`;
  const badges = face.badges.slice(0, 2);
  const stats = badges
    .map((b, i) => {
      const fromRight = badges.length - 1 - i;
      // a lone badge takes the corner and the corner's colour
      const fill = b.fill ?? BADGE_FILL[badges.length === 1 ? 1 : i]!;
      return badge(W - M - 52 - fromRight * 90, b.label, b.value, fill);
    })
    .join('');

  const cost = face.tag
    ? `<g><rect x="${W - M - 108}" y="${M + 14}" width="94" height="40" rx="20" fill="${f.ink}" stroke="#0B0F18" stroke-width="4"/>
       <text x="${W - M - 61}" y="${M + 42}" text-anchor="middle" font-family="'Helvetica Neue', Arial, sans-serif" font-size="20" font-weight="800" letter-spacing="2" fill="#0B0F18">${esc(face.tag)}</text></g>`
    : face.gem != null
      ? `<g><circle cx="${W - M - 50}" cy="${M + 50}" r="38" fill="${f.ink}" stroke="#0B0F18" stroke-width="5"/>
       <text x="${W - M - 50}" y="${M + 66}" text-anchor="middle" font-family="Georgia, serif" font-size="46" font-weight="700" fill="#0B0F18">${esc(face.gem)}</text></g>`
      : '';

  // an artwork's licence usually asks for the artist, the source and the
  // licence on every copy — two short lines that always fit beside the stats
  const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
  const credit = [clip(face.credit[0] ?? '', 42), clip(face.credit[1] ?? '', 46)];

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="frame" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${f.ink}"/><stop offset="1" stop-color="${f.deep}"/>
    </linearGradient>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.82"/>
    </linearGradient>
    <clipPath id="art"><path d="M ${artX + 20} ${artY} H ${artX + artW - 20} A 20 20 0 0 1 ${artX + artW} ${artY + 20} V ${artY + artH} H ${artX} V ${artY + 20} A 20 20 0 0 1 ${artX + 20} ${artY} Z"/></clipPath>
  </defs>
  <rect width="${W}" height="${H}" rx="34" fill="#0B0F18"/>
  <rect x="5" y="5" width="${W - 10}" height="${H - 10}" rx="30" fill="url(#frame)"/>
  <rect x="${M - 3}" y="${M - 3}" width="${W - 2 * M + 6}" height="${H - 2 * M + 6}" rx="22" fill="#10151F"/>
  ${
    artHref
      ? `<image x="${artX}" y="${artY}" width="${artW}" height="${artH}" preserveAspectRatio="xMidYMid slice" clip-path="url(#art)" xlink:href="${artHref}" href="${artHref}"/>`
      : `<rect x="${artX}" y="${artY}" width="${artW}" height="${artH}" clip-path="url(#art)" fill="${f.deep}"/>`
  }
  <rect x="${artX}" y="${artY + artH - 130}" width="${artW}" height="130" fill="url(#shade)"/>
  <text x="${artX + 22}" y="${artY + artH - 22}" font-family="Georgia, 'Times New Roman', serif" font-size="${nameSize}" font-weight="700" fill="#FFFFFF" stroke="#000" stroke-width="0.6">${esc(face.name)}</text>
  ${cost}
  <rect x="${artX}" y="${barY}" width="${artW}" height="${barH}" fill="${f.deep}"/>
  <rect x="${artX}" y="${barY}" width="${artW}" height="3" fill="${f.ink}"/>
  <text x="${artX + 22}" y="${barY + 31}" font-family="'Helvetica Neue', Arial, sans-serif" font-size="20" font-weight="700" letter-spacing="1" fill="#E8E4D8">${esc(face.typeLine.toUpperCase())}</text>
  <rect x="${artX}" y="${boxY - 10}" width="${artW}" height="${H - M - boxY + 10}" fill="#161C28"/>
  ${text}
  ${stats}
  <text x="${artX + 22}" y="${H - M - 44}" font-family="'Helvetica Neue', Arial, sans-serif" font-size="13" font-weight="700" letter-spacing="1.5" fill="${f.ink}">${esc(f.name.toUpperCase())}</text>
  <text x="${artX + 22}" y="${H - M - 27}" font-family="'Helvetica Neue', Arial, sans-serif" font-size="12" fill="#8D96A6">${esc(credit[0]!)}</text>
  <text x="${artX + 22}" y="${H - M - 11}" font-family="'Helvetica Neue', Arial, sans-serif" font-size="12" fill="#8D96A6">${esc(credit[1]!)}</text>
</svg>`;
}
