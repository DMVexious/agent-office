// Pixel-art sprites, drawn as SVG rectangles. One unit = one "pixel".
// Every worker is built from a persona: { shirt, hair, skin, accessory }.
const R = (x, y, w, h, fill, cls = '') => `<rect${cls ? ` class="${cls}"` : ''} x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const svg = (w, h, scale, body, cls = '') => `<svg class="${cls}" width="${w * scale}" height="${h * scale}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges" aria-hidden="true">${body}</svg>`;
const RIM = '#120f0b';
const DARK = '#1d1a28', INK = '#0e0c14', PANTS = '#2b2838', CHAIR = '#45405c';

export const ACCESSORIES = ['none', 'headset', 'headphones', 'glasses', 'cap', 'beanie', 'hardhat', 'beret', 'binoculars', 'bowtie', 'visor', 'bandana', 'crown'];

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// ----- seated, seen from behind (head x13-18, y12-16) -----
function backAccessory(a, p) {
  const acc = p.accent || '#5fd3f3';
  switch (a) {
    case 'headset': return R(12, 11, 8, 1, '#3a3650') + R(12, 13, 1, 3, '#3a3650') + R(19, 13, 1, 3, '#3a3650') + R(20, 15, 2, 1, '#3a3650');
    case 'headphones': return R(12, 11, 8, 1, acc) + R(11, 13, 2, 3, acc) + R(19, 13, 2, 3, acc);
    case 'glasses': return R(12, 14, 1, 1, INK) + R(19, 14, 1, 1, INK);
    case 'cap': return R(13, 11, 6, 2, acc) + R(15, 13, 2, 1, acc);
    case 'beanie': return R(13, 10, 6, 3, acc) + R(15, 9, 2, 1, '#ece9f5') + R(13, 12, 6, 1, shade(acc, 0.7));
    case 'hardhat': return R(12, 10, 8, 3, '#f5d76e') + R(11, 12, 10, 1, '#d9b84a');
    case 'beret': return R(12, 11, 7, 2, '#c0392b') + R(15, 10, 1, 1, '#c0392b');
    case 'binoculars': return R(12, 17, 8, 1, INK);
    case 'bowtie': return R(15, 17, 2, 1, '#c0392b');
    case 'visor': return R(12, 13, 8, 1, acc);
    case 'bandana': return R(13, 12, 6, 2, acc) + R(18, 14, 2, 1, acc) + R(19, 15, 1, 1, acc);
    case 'crown': return R(13, 10, 6, 2, '#f5d76e') + R(13, 9, 1, 1, '#f5d76e') + R(15, 9, 2, 1, '#f5d76e') + R(18, 9, 1, 1, '#f5d76e');
    default: return '';
  }
}

// ----- standing, seen from the front (whole figure moved down 2 units for hats; head x4-9, y2-7) -----
function frontAccessory(a, p) {
  const acc = p.accent || '#5fd3f3';
  switch (a) {
    case 'headset': return R(3, 2, 8, 1, '#3a3650') + R(3, 3, 1, 3, '#3a3650') + R(10, 3, 1, 3, '#3a3650') + R(8, 6, 3, 1, '#3a3650');
    case 'headphones': return R(3, 1, 8, 1, acc) + R(2, 3, 2, 3, acc) + R(10, 3, 2, 3, acc);
    case 'glasses': return R(4, 4, 2, 2, '#5fd3f3') + R(8, 4, 2, 2, '#5fd3f3') + R(6, 4, 2, 1, INK);
    case 'cap': return R(4, 1, 6, 2, acc) + R(2, 3, 4, 1, shade(acc, 0.75));
    case 'beanie': return R(4, 1, 6, 3, acc) + R(6, 0, 2, 1, '#ece9f5') + R(4, 3, 6, 1, shade(acc, 0.7));
    case 'hardhat': return R(3, 0, 8, 3, '#f5d76e') + R(2, 2, 10, 1, '#d9b84a');
    case 'beret': return R(3, 1, 7, 2, '#c0392b') + R(7, 0, 1, 1, '#c0392b');
    case 'binoculars': return R(4, 11, 2, 2, INK) + R(8, 11, 2, 2, INK) + R(6, 11, 2, 1, '#3a3650') + R(5, 10, 1, 1, INK) + R(8, 10, 1, 1, INK);
    case 'bowtie': return R(5, 8, 1, 2, '#c0392b') + R(8, 8, 1, 2, '#c0392b') + R(6, 8, 2, 1, '#e06666');
    case 'visor': return R(3, 2, 8, 1, acc) + R(2, 3, 5, 1, acc);
    case 'bandana': return R(4, 2, 6, 1, acc) + R(10, 2, 2, 1, acc) + R(11, 3, 1, 1, acc);
    case 'crown': return R(4, 1, 6, 2, '#f5d76e') + R(4, 0, 1, 1, '#f5d76e') + R(6, 0, 2, 1, '#f5d76e') + R(9, 0, 1, 1, '#f5d76e');
    default: return '';
  }
}

const HAT_HIDES_HAIR = new Set(['cap', 'beanie', 'hardhat', 'beret', 'bandana', 'crown']);

// A desk with its monitor. pose: 'working' | 'waiting' | 'empty'. Returns 32x30 units.
export function desk(p, pose, { screen = 'code' } = {}) {
  const shirt = p.shirt, hair = p.hair, skin = p.skin;
  let s = R(9, 1, 16, 11, '#3a3650');
  if (pose === 'working') {
    s += R(10, 2, 14, 9, '#0d2630', 'flick');
    s += screen === 'chat'
      ? R(11, 3, 9, 2, '#a98bf0') + R(14, 6, 9, 2, '#5fd3f3') + R(11, 9, 6, 1, '#a98bf0')
      : R(11, 3, 7, 1, '#5fd3f3') + R(12, 5, 9, 1, '#6fcf8f') + R(12, 7, 5, 1, '#5fd3f3') + R(11, 9, 8, 1, '#f5b544');
  } else if (pose === 'waiting') {
    s += R(10, 2, 14, 9, '#2a2210') + R(12, 4, 10, 5, '#f5b544') + R(16, 5, 2, 2, '#2a2210') + R(16, 8, 2, 1, '#2a2210');
  } else {
    s += R(10, 2, 14, 9, '#1b1928') + R(19, 4, 2, 1, '#4a4560') + R(21, 3, 1, 1, '#4a4560');
  }
  s += R(16, 12, 2, 3, '#3a3650') + R(1, 15, 30, 2, '#9a6a45') + R(2, 17, 2, 12, '#6b4430') + R(28, 17, 2, 12, '#6b4430') + R(11, 14, 10, 1, '#c9c4d9');
  if (pose === 'empty') return s + R(11, 19, 10, 9, CHAIR) + R(15, 28, 2, 2, CHAIR);
  s += R(11, 21, 10, 7, CHAIR) + R(15, 28, 2, 2, CHAIR);
  s += R(12, 18, 8, 7, shirt) + R(18, 18, 2, 7, shade(shirt, 0.78));
  if (!HAT_HIDES_HAIR.has(p.accessory)) s += R(13, 12, 6, 5, hair); else s += R(13, 13, 6, 4, hair);
  s += R(14, 17, 4, 1, skin);
  s += backAccessory(p.accessory, p);
  if (pose === 'working') s += R(10, 15, 2, 4, shirt, 'tapL') + R(20, 15, 2, 4, shirt, 'tapR');
  else s += R(10, 17, 2, 3, shirt) + R(20, 9, 2, 9, shirt) + R(20, 7, 2, 2, skin); // hand up
  return s;
}

// A standing worker, 14x28 units. mode: 'coffee' (mug), 'helper' (tablet, typing), 'done' (wave).
export function standing(p, mode = 'coffee') {
  const { shirt, hair, skin } = p;
  // a dark rim behind the figure so it reads against any floor
  let body = R(3, 1, 8, 3, RIM) + R(3, 3, 8, 6, RIM) + R(2, 7, 10, 11, RIM) + R(0, 9, 4, 7, RIM) + R(10, 7, 4, 9, RIM) + R(3, 17, 4, 9, RIM) + R(7, 17, 4, 9, RIM);
  if (!HAT_HIDES_HAIR.has(p.accessory)) body += R(4, 2, 6, 2, hair); else body += R(4, 3, 6, 1, hair);
  body += R(4, 4, 6, 4, skin) + R(9, 4, 1, 4, shade(skin, 0.85)) + R(5, 5, 1, 1, INK) + R(8, 5, 1, 1, INK);
  body += R(3, 8, 8, 9, shirt) + R(9, 8, 2, 9, shade(shirt, 0.78));
  let arms = '';
  if (mode === 'coffee') arms = R(11, 10, 2, 4, shirt) + R(11, 8, 3, 3, '#ece9f5') + R(1, 10, 2, 5, shirt);
  else if (mode === 'helper') arms = R(1, 10, 2, 4, shirt) + R(11, 10, 2, 4, shirt) + R(2, 12, 10, 4, '#3a3650') + R(3, 13, 8, 2, '#5fd3f3', 'flick') + R(5, 11, 2, 1, skin, 'tapL') + R(8, 11, 2, 1, skin, 'tapR');
  else arms = R(1, 10, 2, 5, shirt) + R(11, 4, 2, 6, shirt, 'wave') + R(11, 2, 2, 2, skin, 'wave');
  body += arms + frontAccessory(p.accessory, p);
  const head = mode === 'coffee' ? `<g class="sip">${body}</g>` : body;
  const steam = mode === 'coffee' ? `<g class="steam">${R(12, 5, 1, 2, '#ece9f5')}</g>` : '';
  const legs = R(4, 17, 2, 9, PANTS) + R(8, 17, 2, 9, PANTS) + R(3, 26, 3, 2, INK) + R(8, 26, 3, 2, INK);
  return steam + head + legs;
}

export const coffeeMachine = () => R(3, 3, 10, 13, '#c9c4d9') + R(4, 4, 8, 3, '#2b2838') + R(5, 5, 2, 1, '#6fcf8f') + R(7, 8, 2, 2, '#2b2838') +
  R(6, 12, 4, 4, '#ece9f5') + `<g class="steam">${R(7, 10, 1, 1, '#ece9f5')}</g>` + R(15, 10, 5, 6, '#2b2838') + R(15, 8, 5, 2, '#e8875b') +
  R(0, 16, 24, 2, '#9a6a45') + R(1, 18, 22, 11, '#6b4430') + R(3, 20, 8, 7, '#5a3a28') + R(13, 20, 8, 7, '#5a3a28');

export const kettle = () => R(4, 9, 8, 7, '#c9c4d9') + R(12, 11, 2, 3, '#c9c4d9') + R(6, 7, 4, 2, '#2b2838') +
  `<g class="steam">${R(7, 4, 1, 2, '#ece9f5')}${R(9, 2, 1, 2, '#ece9f5')}</g>` + R(16, 13, 3, 3, '#ece9f5') +
  R(0, 16, 24, 2, '#9a6a45') + R(1, 18, 22, 11, '#6b4430') + R(3, 20, 8, 7, '#5a3a28') + R(13, 20, 8, 7, '#5a3a28');

export const plant = () => R(3, 0, 2, 2, '#6fcf8f') + R(1, 2, 6, 3, '#4fa56a') + R(0, 4, 3, 2, '#6fcf8f') + R(5, 4, 3, 2, '#6fcf8f') +
  R(3, 5, 2, 2, '#3d7d52') + R(1, 7, 6, 5, '#c46a43') + R(1, 7, 6, 1, '#e8875b');

export const svgOf = svg;
