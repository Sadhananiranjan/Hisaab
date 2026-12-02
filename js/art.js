/* Original, simple grocery illustrations drawn as SVG. No brands, no downloads. */
(() => {
'use strict';
const H = window.H;

const leaf = (x, y, r = 0) => `<path transform="translate(${x} ${y}) rotate(${r})" d="M0 0q18-24 40-8q-16 22-40 8z" fill="#3f9142"/>`;
const shine = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" fill="#fff" opacity=".35"/>`;
const label = (x, y, w, h, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="#fffaf0"/>` +
  `<rect x="${x + 11}" y="${y + h - 17}" width="${w - 22}" height="6" rx="3" fill="${c}"/>` + leaf(x + w / 2 - 16, y + h / 2 - 2, -12);
const dots = (list, r, fill) => list.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`).join('');

const SHAPES = {
  sack: c => `<path d="M62 52q38 14 76 0l16 20q14 50 4 96q-3 12-18 12H60q-15 0-18-12q-10-46 4-96z" fill="${c}"/><path d="M70 28q30 12 60 0l-8 26q-22 9-44 0z" fill="${c}"/><rect x="72" y="49" width="56" height="9" rx="4" fill="#8a5a2b"/>${label(66, 92, 68, 58, '#c8862b')}${shine(55, 82, 9, 76)}`,
  bottle: c => `<rect x="84" y="20" width="32" height="18" rx="5" fill="#23734a"/><path d="M88 36h24v18q28 12 28 40v74q0 14-16 14H76q-16 0-16-14V94q0-28 28-40z" fill="${c}"/>${label(68, 104, 64, 52, '#c8862b')}${shine(68, 92, 8, 80)}`,
  jar: c => `<rect x="62" y="38" width="76" height="24" rx="8" fill="#7b4a26"/><rect x="52" y="58" width="96" height="124" rx="22" fill="${c}"/>${label(64, 94, 72, 56, '#7b4a26')}${shine(61, 72, 9, 92)}`,
  packet: c => `<path d="M50 34l10-8l10 8l10-8l10 8l10-8l10 8l10-8l10 8l10-8l10 8l-6 74l6 66q-50 14-100 0l6-66z" fill="${c}"/>${label(66, 76, 68, 60, '#d2602a')}${shine(60, 52, 8, 108)}`,
  box: c => `<path d="M54 52l22-20h82l-20 20z" fill="${c}" opacity=".7"/><path d="M138 52l20-20v128l-20 22z" fill="${c}"/><path d="M138 52l20-20v128l-20 22z" fill="#000" opacity=".18"/><rect x="54" y="52" width="84" height="130" rx="3" fill="${c}"/>${label(64, 82, 64, 62, '#8a3b2b')}${shine(61, 62, 7, 108)}`,
  pouch: c => `<path d="M66 42h68l20 128q2 12-12 12H58q-14 0-12-12z" fill="${c}"/><rect x="62" y="30" width="76" height="14" rx="4" fill="#2f6f9f"/>${label(66, 90, 68, 56, '#2f6f9f')}${shine(63, 58, 8, 104)}`,
  tub: c => `<path d="M50 80h100l-12 92q-2 10-14 10H76q-12 0-14-10z" fill="${c}"/><ellipse cx="100" cy="78" rx="58" ry="16" fill="#2f6f9f"/><ellipse cx="100" cy="72" rx="52" ry="13" fill="#4b8dbd"/>${label(70, 106, 60, 50, '#2f6f9f')}`,
  block: () => `<path d="M42 92l50-32l70 22l-50 34z" fill="#fffdf2"/><path d="M42 92v52l70 28v-56z" fill="#f4ecd0"/><path d="M112 116v56l50-34V82z" fill="#e8dcb4"/>${leaf(118, 68, -20)}`,
  soap: c => `<rect x="38" y="92" width="124" height="74" rx="30" fill="${c}"/>${shine(56, 102, 74, 11)}<ellipse cx="100" cy="132" rx="32" ry="17" fill="#fff" opacity=".4"/>${dots([[64, 66], [88, 50], [132, 62]], 10, '#bfe3f2')}${dots([[111, 70], [150, 80]], 6, '#bfe3f2')}`,
  tomato: () => `<circle cx="76" cy="126" r="46" fill="#d93a2b"/><circle cx="132" cy="120" r="40" fill="#e8503a"/><path d="M76 82l8 13l17-3l-13 11l7 14l-19-8l-19 8l7-14l-13-11l17 3z" fill="#3f9142"/>${shine(48, 106, 10, 32)}${shine(113, 101, 8, 26)}`,
  onion: () => `<path d="M80 74q-52 26-42 70q8 34 42 34t42-34q10-44-42-70z" fill="#a8457a"/><path d="M134 92q-40 20-32 54q7 27 32 27t32-27q8-34-32-54z" fill="#bd5c8e"/><path d="M80 76q-26 40 0 100M80 76q26 40 0 100" stroke="#fff" stroke-opacity=".4" stroke-width="3" fill="none"/><path d="M80 76q-4-22 6-34M134 94q-2-18 10-28" stroke="#7d8f3a" stroke-width="6" fill="none" stroke-linecap="round"/>`,
  potato: () => `<ellipse cx="80" cy="132" rx="52" ry="38" fill="#c99a58" transform="rotate(-18 80 132)"/><ellipse cx="132" cy="108" rx="42" ry="31" fill="#d9ad6b" transform="rotate(24 132 108)"/>${dots([[62, 122], [92, 146], [78, 132], [138, 98], [150, 120], [120, 112]], 3, '#8d6434')}`,
  banana: () => `<path d="M44 76q8 80 94 82q18 0 28-14q-22 38-70 32q-62-10-60-100z" fill="#f0c52e"/><path d="M62 62q12 66 80 68q18 0 28-12q-20 34-62 28q-52-10-54-84z" fill="#f7d447"/><path d="M44 76l-4-18l14-2l6 12z" fill="#6f5a1e"/>`,
  apple: () => `<path d="M100 78q36-24 58 8q18 34-8 72q-22 34-50 18q-28 16-50-18q-26-38-8-72q22-32 58-8z" fill="#c92f38"/><path d="M100 80q-2-26 14-42" stroke="#6b3f1d" stroke-width="7" fill="none" stroke-linecap="round"/>${leaf(112, 52, -8)}${shine(62, 98, 11, 42)}`,
  basket: c => `<circle cx="72" cy="88" r="24" fill="#d93a2b"/><circle cx="112" cy="76" r="28" fill="#f0a52e"/><circle cx="140" cy="94" r="20" fill="#3f9142"/>${leaf(96, 50, -30)}<path d="M36 100h128l-16 70q-3 10-14 10H66q-11 0-14-10z" fill="${c}"/><path d="M40 118h120M46 142h108M52 164h96M78 102l6 76M122 102l-6 76" stroke="#7b4a26" stroke-width="5" fill="none"/>`
};
H.ART_KINDS = Object.keys(SHAPES);

const cache = {};
H.art = (kind, color = '#d9b26f') => {
  const key = kind + color;
  if (!cache[key]) {
    const shape = SHAPES[kind] || SHAPES.packet;
    cache[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><ellipse cx="100" cy="183" rx="68" ry="8" fill="#000" opacity=".08"/>${shape(color)}</svg>`);
  }
  return cache[key];
};
})();
