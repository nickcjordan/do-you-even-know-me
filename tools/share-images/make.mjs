// Draws the pictures a phone shows for the site outside the page itself:
//
//   apps/web/public/og.png                the card a messaging app shows under an invite link
//   apps/web/public/apple-touch-icon.png  the icon on an iPhone's Home Screen
//   apps/web/public/icon-192.png          the icon Android uses, small
//   apps/web/public/icon-512.png          and large
//
// Each one is a small web page, built here from the app's own logo, colors, font and cards,
// then photographed by a browser running without a window. The pictures are kept in git, so
// this only needs running when the look changes:
//
//   node tools/share-images/make.mjs
//
// It needs Chrome or Edge. Set CHROME to the browser's path if it isn't found.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(repo, 'apps', 'web', 'public');

const BROWSERS = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browser = BROWSERS.find((path) => path && existsSync(path));
if (!browser) {
  console.error('No Chrome or Edge found. Set CHROME to the path of one.');
  process.exit(1);
}

// ---- What the pictures are made of, read from the app so they can't drift from it ----

const symbols = readFileSync(join(repo, 'apps', 'web', 'src', 'assets', 'token-symbols.svg'), 'utf8');
const logoSymbol = symbols.match(/<symbol id="logo"[^>]*>([\s\S]*?)<\/symbol>/);
if (!logoSymbol) throw new Error('The logo is missing from token-symbols.svg.');
const logo = (width) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-9.6 -6 19.2 12" width="${width}" height="${(width * 12) / 19.2}">${logoSymbol[1]}</svg>`;

const deck = JSON.parse(readFileSync(join(repo, 'packages', 'engine', 'src', 'cards.json'), 'utf8'));
const categories = deck.mainDeck.categories;
function card(categoryId, number) {
  const category = categories.find((c) => c.id === categoryId);
  const found = category?.cards.find((c) => c.number === number);
  if (!category || !found) throw new Error(`No card ${categoryId} ${number}.`);
  const icon = deck.iconPaths.paths?.[category.icon] ?? deck.iconPaths[category.icon] ?? '';
  return { ...found, category, icon };
}

const fontFile = (weight) =>
  pathToFileURL(
    join(repo, 'node_modules', '@fontsource', 'plus-jakarta-sans', 'files', `plus-jakarta-sans-latin-${weight}-normal.woff2`),
  ).href;

const INK = '#1e1a1d';
const PAPER = '#f4f2ee';

const page = (width, height, background, body, css = '') => `<!doctype html>
<html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Plus Jakarta Sans'; font-weight: 500; src: url('${fontFile(500)}') format('woff2'); }
@font-face { font-family: 'Plus Jakarta Sans'; font-weight: 700; src: url('${fontFile(700)}') format('woff2'); }
* { box-sizing: border-box; margin: 0; }
html, body { width: ${width}px; height: ${height}px; overflow: hidden; }
body { background: ${background}; color: ${INK}; font-family: 'Plus Jakarta Sans', sans-serif; font-weight: 500; }
${css}
</style></head><body>${body}</body></html>`;

// ---- The link card: the logo, the name, the one-line pitch, and three real cards ----

function cardHtml({ text, description, category, icon }, style) {
  return `<div class="card" style="--c:${category.color};--bg:${category.tint};--d:${category.deep};${style}">
    <div class="tab"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${icon}"/></svg>${category.name}</div>
    <p class="phrase">${text}</p>
    ${description ? `<p class="desc">${description}</p>` : ''}
  </div>`;
}

const ogCards = [card('travel', 7), card('hot', 5), card('popculture', 17)];
const og = page(
  1200,
  630,
  PAPER,
  `<div class="words">
    <div class="logo">${logo(150)}</div>
    <h1>Do You Even<br>Know Me?</h1>
    <p class="pitch">A card game about guessing what the people you know best love and loathe.</p>
  </div>
  <div class="fan">
    ${cardHtml(ogCards[0], 'left:0;top:36px;transform:rotate(-5deg)')}
    ${cardHtml(ogCards[2], 'left:16px;top:356px;transform:rotate(-2deg)')}
    ${cardHtml(ogCards[1], 'left:196px;top:186px;transform:rotate(4deg)')}
  </div>`,
  `
  .words { position: absolute; left: 80px; top: 0; width: 620px; height: 630px; display: flex; flex-direction: column; justify-content: center; gap: 28px; }
  .logo { color: ${INK}; }
  h1 { font-size: 92px; font-weight: 700; line-height: 1.02; letter-spacing: -0.02em; }
  .pitch { font-size: 34px; line-height: 1.3; color: #5a5357; max-width: 560px; }
  .fan { position: absolute; left: 730px; top: 0; width: 470px; height: 630px; }
  .card { position: absolute; width: 250px; min-height: 216px; display: flex; flex-direction: column; border: 4px solid var(--c); border-radius: 22px; background: var(--bg); color: var(--d); box-shadow: 0 10px 28px rgb(30 26 29 / 0.16); }
  .tab { align-self: flex-start; display: flex; align-items: center; gap: 10px; margin: -4px 0 0 -4px; padding: 12px 18px 12px 18px; border-top-left-radius: 22px; border-bottom-right-radius: 22px; background: var(--c); color: #fff; font-size: 17px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; white-space: nowrap; }
  .phrase { flex: 1; display: flex; align-items: center; justify-content: center; padding: 14px 18px 6px; font-size: 28px; font-weight: 700; line-height: 1.16; text-align: center; text-wrap: balance; }
  .desc { padding: 0 20px 18px; font-size: 17px; font-style: italic; line-height: 1.25; opacity: 0.7; }
  `,
);

// ---- The icons: the logo in white on the app's charcoal, edge to edge ----
// The phone rounds the corners itself, and Android may crop to a circle, so the logo stays
// inside the middle of the square.

const icon = (size) =>
  page(
    size,
    size,
    INK,
    `<div class="mark">${logo(Math.round(size * 0.62))}</div>`,
    `.mark { width: ${size}px; height: ${size}px; display: grid; place-items: center; color: #fff; }`,
  );

// ---- Photograph them ----

const work = mkdtempSync(join(tmpdir(), 'dykm-share-'));
function shoot(name, html, width, height) {
  const source = join(work, `${name}.html`);
  const target = join(out, `${name}.png`);
  writeFileSync(source, html);
  execFileSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      // Its own empty profile, so it never touches (or waits on) a browser that's already open.
      `--user-data-dir=${join(work, 'profile')}`,
      `--window-size=${width},${height}`,
      // Give the fonts a moment to load before the picture is taken.
      '--virtual-time-budget=3000',
      `--screenshot=${target}`,
      pathToFileURL(source).href,
    ],
    { stdio: 'ignore' },
  );
  console.log(`wrote ${target}`);
}

try {
  shoot('og', og, 1200, 630);
  shoot('apple-touch-icon', icon(180), 180, 180);
  shoot('icon-192', icon(192), 192, 192);
  shoot('icon-512', icon(512), 512, 512);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
