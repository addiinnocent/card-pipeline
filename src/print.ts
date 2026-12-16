/**
 * The card face — a card's picture, drawn from its artwork and its data.
 * This is the pure half: face → SVG (`render.ts` rasterises it). Nothing
 * here is designed by a model: the face is a fixed layout, so a card always
 * shows exactly the name, cost, stats and rules text its data holds — and
 * the credit lines an artwork's licence may require.
 */
import { createHash } from 'node:crypto';
import { factionOf, plainFace, plainTextLines, type Badge, type Card, type CardGame, type Faction, type Mark, type TextLine } from './game.js';

/** Everything a face is drawn from. */
export interface CardFace {
  name: string;
  /** "Creature · Soldier" — the small line under the name. */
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
  /** The card's set — its name is printed beside the faction's. */
  mark: Mark | null;
}

export const PRINT_WIDTH = 630;
export const PRINT_HEIGHT = 880;
/** The tile-size print. */
export const PRINT_SMALL_WIDTH = 252;
export const PRINT_SMALL_HEIGHT = 352;
/** Bump when the layout changes — every print is then stale. */
export const PRINT_LAYOUT = 9;

const BADGE_FILL = ['#B3402E', '#3D5A80'];

/** A game's card as its face. */
export function cardFace(game: CardGame, card: Card): CardFace {
  const parts = (game.face ?? plainFace)(card);
  return {
    name: card.name,
    typeLine: [card.type, card.subTypes.join(' ')].filter(Boolean).join(' · '),
    faction: factionOf(game, card.faction),
    gem: parts.gem ?? null,
    tag: parts.tag ?? null,
    lines: (game.textLines ?? plainTextLines)(card),
    badges: (parts.badges ?? []).slice(0, 2),
    credit: (card.credit ?? []).slice(0, 2),
    mark: parts.mark ?? null,
  };
}

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Two hex colours mixed — `t` is the share of the second. */
const mix = (a: string, b: string, t: number): string =>
  `#${[1, 3, 5].map((k) => Math.round(parseInt(a.slice(k, k + 2), 16) * (1 - t) + parseInt(b.slice(k, k + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`;

interface TextRow {
  head: string;
  rule: string;
  /** The line's head is followed by a rule: both are set in italics. */
  keyword: boolean;
  first: boolean;
}

/** The text lines as rows: a keyword and its rule run on in one paragraph
 *  ("Ranged – I can …"). Greedy, by an average glyph width — the box
 *  shrinks the type when the rows run out. */
function textRows(lines: TextLine[], max: number): TextRow[] {
  const split = (t: string): string[] => t.split(/\s+/).filter(Boolean);
  return lines.flatMap((line) => {
    const words = [
      ...split(line.head).map((w) => ({ w, bold: true })),
      ...(line.rule ? [{ w: '–', bold: true }, ...split(line.rule).map((w) => ({ w, bold: false }))] : []),
    ];
    const rows: (typeof words)[] = [[]];
    let used = 0;
    for (const word of words) {
      const width = word.w.length * (word.bold ? 1.08 : 0.95);
      if (used && used + width > max) {
        rows.push([]);
        used = 0;
      }
      rows.at(-1)!.push(word);
      used += width + 1;
    }
    const join = (row: typeof words, bold: boolean): string => row.filter((x) => x.bold === bold).map((x) => x.w).join(' ');
    return rows.map((row, i) => ({ head: join(row, true), rule: join(row, false), keyword: !!line.rule, first: i === 0 }));
  });
}

/** The baseline that centres a value on `cy`: Georgia's figures are
 *  old-style — a 6 stands tall, a 4 hangs below the line. */
function centredBaseline(value: string, size: number, cy: number): number {
  const top = /[68A-Z]/.test(value) ? 0.7 : 0.5;
  const foot = /[34579]/.test(value) ? 0.19 : 0;
  return cy + ((top - foot) / 2) * size;
}

/** The inputs a print depends on — a changed hash means a stale print.
 *  `assets` are stamps of the files the face is drawn with beyond its data
 *  (the renderer passes the backdrop's), so a new picture stales it too. */
export function printHash(face: CardFace, assets: string[] = []): string {
  // the backdrop's path is where it lies on this machine, not what it shows
  const { backdrop: _path, ...faction } = face.faction;
  return createHash('sha256')
    .update(JSON.stringify([PRINT_LAYOUT, face.name, face.typeLine, faction, face.gem, face.tag, face.lines, face.badges, face.credit, face.mark, ...assets]))
    .digest('hex')
    .slice(0, 16);
}

/** The pictures of a face, as hrefs the rasteriser can load (data URIs). */
export interface FacePictures {
  art: string;
  /** The artwork is painted on transparency: the figure stands on its
   *  faction's ground, in front of the name plate. */
  cutOut?: boolean;
  /** That ground — null: the faction's deep colour. */
  ground?: string | null;
}

const DARK = '#07080C';
const CREAM = '#EBDDAE';
const SERIF = `font-family="Georgia, 'Times New Roman', serif"`;
const SANS = `font-family="'Helvetica Neue', Arial, sans-serif"`;

/**
 * The card face, after Arcmage's own cards: a dark frame with a fine metal
 * line, the cost in a leaf at the top left, the name on the right at the
 * foot of the art, the text on the faction's colour, and the stats — a
 * round seal and a shield — on the lower right corner. `pictures` null
 * draws a placeholder panel.
 */
export function cardPrintSvg(face: CardFace, pictures: FacePictures | null): string {
  const W = PRINT_WIDTH;
  const H = PRINT_HEIGHT;
  const f = face.faction;
  const L = 34; // the frame
  const innerW = W - 2 * L;
  const right = W - L - 20;
  const artEnd = 520;
  const artH = artEnd - L;
  const plateY = 392; // a cut-out's ground ends here, the name plate begins
  const boxEnd = 838;
  const badges = face.badges.slice(0, 2);

  // an artwork's licence usually asks for the artist, the source and the
  // licence on every copy — two lines beside the stats, never cut: a long
  // one is set smaller
  const credit = face.credit.slice(0, 2);
  const creditW = [innerW - 48, 470, 384][badges.length]!;
  const creditSize = (line: string): number => Math.min(12, Math.floor((creditW / (line.length * 0.51)) * 10) / 10);

  // ── the rules text: it ends above the stats and the credit; the type
  //    size steps down until it fits
  const room = (badges.length ? 770 : credit.length ? boxEnd - 50 : boxEnd - 16) - artEnd - 8;
  let size = 24;
  let rows: TextRow[] = [];
  for (; size >= 14; size -= 1) {
    rows = textRows(face.lines, Math.floor((innerW - 48) / (size * 0.515)));
    if (rows.reduce((sum, r) => sum + size * (r.first ? 1.82 : 1.32), 0) <= room) break;
  }
  let y = artEnd + 8;
  const text = rows
    .map((r) => {
      y += size * (r.first ? 1.82 : 1.32);
      const head = r.head ? `<tspan font-weight="700"${r.keyword ? ' font-style="italic"' : ''}>${esc(r.head)}</tspan>` : '';
      const rule = r.rule ? `<tspan font-style="italic">${esc(r.rule)}</tspan>` : '';
      return `<text x="${L + 24}" y="${y.toFixed(1)}" ${SERIF} font-size="${size}" fill="${CREAM}">${[head, rule].filter(Boolean).join(' ')}</text>`;
    })
    .join('\n  ');

  // ── name and type line: shrink to the width of the art
  let nameSize = 42;
  while (nameSize > 22 && face.name.length * nameSize * 0.6 > innerW - 44) nameSize -= 1;
  let typeSize = 23;
  while (typeSize > 14 && face.typeLine.length * typeSize * 0.5 > innerW - 44) typeSize -= 1;

  // ── stats: a round seal and a shield; a lone badge is the shield
  const value = (cx: number, v: string): string =>
    `<text x="${cx}" y="${centredBaseline(v, 48, 818).toFixed(1)}" text-anchor="middle" ${SERIF} font-size="48" fill="#F4E9C8">${esc(v)}</text>`;
  const stats = badges
    .map((b, i) => {
      const shield = i === badges.length - 1;
      const fill = b.fill ?? BADGE_FILL[shield ? 1 : 0]!;
      const shape = shield
        ? `<path d="M538 782 Q572 772 608 782 V822 Q604 850 573 864 Q542 850 538 822 Z" fill="url(#badge${i})" stroke="${DARK}" stroke-width="4" stroke-linejoin="round"/>`
        : `<circle cx="494" cy="818" r="42" fill="url(#badge${i})" stroke="${DARK}" stroke-width="4"/>`;
      return `<g aria-label="${esc(b.label)}">
    <linearGradient id="badge${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${mix(fill, '#FFFFFF', 0.25)}"/><stop offset="1" stop-color="${mix(fill, '#000000', 0.5)}"/></linearGradient>
    ${shape}${value(shield ? 573 : 494, b.value)}</g>`;
    })
    .join('\n  ');

  // ── the cost, or a word, in the leaf
  const leaf =
    face.tag || face.gem
      ? `<path d="M212 25 C154 3 80 5 18 10 C6 54 6 102 27 136 C45 112 82 112 114 102 C156 90 172 48 212 25 Z" fill="url(#leaf)" stroke="url(#metal)" stroke-width="4" stroke-linejoin="round"/>
  ${
    face.tag
      ? `<text x="76" y="66" text-anchor="middle" ${SANS} font-size="${face.tag.length > 4 ? 23 : 28}" font-weight="800" letter-spacing="1.5" fill="${CREAM}">${esc(face.tag)}</text>`
      : `<text x="72" y="${centredBaseline(face.gem!, 76, 58).toFixed(1)}" text-anchor="middle" ${SERIF} font-size="76" font-weight="700" fill="${CREAM}">${esc(face.gem!)}</text>`
  }`
      : '';

  // ── the picture
  const image = (href: string, x: number, top: number, w: number, h: number, fit: string): string =>
    `<image x="${x}" y="${top}" width="${w}" height="${h}" preserveAspectRatio="${fit}" xlink:href="${href}" href="${href}"/>`;
  const inWindow = (href: string): string => `<g clip-path="url(#window)">${image(href, L, L, innerW, artH, 'xMidYMid slice')}</g>`;
  const ground = !pictures
    ? ''
    : pictures.cutOut
      ? `${pictures.ground ? inWindow(pictures.ground) : ''}
  <rect x="${L}" y="${plateY}" width="${innerW}" height="${artEnd - plateY}" fill="${DARK}" opacity="0.86"/>`
      : inWindow(pictures.art);
  // a cut-out stands in front of its name plate
  const figure = pictures?.cutOut ? image(pictures.art, L, L, innerW, artH, 'xMidYMax meet') : '';

  // the set is named after the faction
  const footer = [f.name, face.mark?.name ?? ''].filter(Boolean).join('  ·  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="frame" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${DARK}"/><stop offset="0.55" stop-color="${f.deep}"/><stop offset="1" stop-color="${DARK}"/>
    </linearGradient>
    <linearGradient id="metal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${f.ink}"/><stop offset="0.5" stop-color="#E9D9B0"/><stop offset="1" stop-color="${f.ink}"/>
    </linearGradient>
    <linearGradient id="leaf" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${mix(f.deep, f.ink, 0.2)}"/><stop offset="1" stop-color="${DARK}"/>
    </linearGradient>
    <linearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${DARK}" stop-opacity="0"/><stop offset="0.55" stop-color="${DARK}" stop-opacity="0.72"/><stop offset="1" stop-color="${DARK}" stop-opacity="0.92"/>
    </linearGradient>
    <linearGradient id="box" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${mix(f.deep, f.ink, 0.2)}"/><stop offset="0.55" stop-color="${f.deep}"/><stop offset="1" stop-color="${mix(f.deep, DARK, 0.6)}"/>
    </linearGradient>
    <clipPath id="window"><rect x="${L}" y="${L}" width="${innerW}" height="${artH}"/></clipPath>
    <clipPath id="card"><rect width="${W}" height="${H}" rx="34"/></clipPath>
  </defs>
  <g clip-path="url(#card)">
  <rect width="${W}" height="${H}" fill="url(#frame)"/>
  <rect x="${L}" y="${L}" width="${innerW}" height="${artH}" fill="${f.deep}"/>
  ${ground}
  <rect x="${L}" y="${L}" width="${innerW}" height="${boxEnd - L}" fill="none" stroke="${DARK}" stroke-width="7"/>
  <rect x="${L - 5}" y="${L - 5}" width="${innerW + 10}" height="${boxEnd - L + 10}" fill="none" stroke="url(#metal)" stroke-width="3"/>
  ${figure}
  <rect x="${L}" y="${artEnd - 170}" width="${innerW}" height="170" fill="url(#plate)"/>
  <rect x="${L}" y="${artEnd}" width="${innerW}" height="${boxEnd - artEnd}" fill="url(#box)"/>
  </g>
  ${leaf}
  <text x="${right}" y="${artEnd - 46}" text-anchor="end" ${SERIF} font-size="${nameSize}" font-weight="700" fill="${CREAM}" stroke="${DARK}" stroke-width="5" paint-order="stroke">${esc(face.name)}</text>
  <text x="${right}" y="${artEnd - 16}" text-anchor="end" ${SERIF} font-size="${typeSize}" font-style="italic" fill="#DDD3B8" stroke="${DARK}" stroke-width="3" paint-order="stroke">${esc(face.typeLine)}</text>
  ${text}
  ${credit.map((line, i) => `<text x="${L + 24}" y="${boxEnd - 14 - (credit.length - 1 - i) * 16}" ${SANS} font-size="${creditSize(line)}" fill="#C9BF9F">${esc(line)}</text>`).join('\n  ')}
  ${stats}
  <text x="${L}" y="862" ${SANS} font-size="12" font-weight="700" letter-spacing="1.4" fill="${CREAM}">${esc(footer.toUpperCase())}</text>
</svg>`;
}
