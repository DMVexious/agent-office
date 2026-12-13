// Furniture and decorations for the office. Each item is pixel art (SVG rectangles), can be turned
// on or off, and (except the lights and the rug) dragged to a new place in its room.
// Colours that follow the theme use CSS variables (--sky, --hill, --orb, --star), set on .scene.
const R = (x, y, w, h, fill, cls = '') => `<rect${cls ? ` class="${cls}"` : ''} x="${x}" y="${y}" width="${w}" height="${h}" ${fill.startsWith('var(') ? `style="fill:${fill}"` : `fill="${fill}"`}/>`;

const draw = {
  window: () => R(0, 0, 38, 17, '#6b6585') + R(1, 1, 36, 15, 'var(--sky)') + R(4, 3, 1, 1, 'var(--star)') + R(12, 7, 1, 1, 'var(--star)') +
    R(25, 4, 1, 1, 'var(--star)') + R(31, 10, 1, 1, 'var(--star)') + R(28, 2, 4, 4, 'var(--orb)') + R(1, 12, 9, 4, 'var(--hill)') +
    R(7, 10, 6, 6, 'var(--hill)') + R(22, 11, 15, 5, 'var(--hill)') + R(18, 1, 2, 15, '#6b6585') + R(0, 16, 38, 1, '#4a4560'),
  clock: () => R(1, 1, 11, 11, '#6b6585') + R(2, 2, 9, 9, '#ece9f5') + R(6, 3, 1, 4, '#1d1a28') + R(7, 6, 3, 1, '#e8875b', 'tick'),
  posters: () => R(0, 0, 14, 20, '#6b6585') + R(1, 1, 12, 18, '#1d1a28') + R(6, 3, 2, 2, '#ece9f5') + R(5, 5, 4, 7, '#ece9f5') +
    R(6, 7, 2, 2, '#5fd3f3') + R(3, 10, 2, 3, '#e8875b') + R(9, 10, 2, 3, '#e8875b') + R(6, 12, 2, 3, '#f5b544', 'flame') +
    R(19, 0, 14, 20, '#6b6585') + R(20, 1, 12, 18, '#f5b544') + R(22, 4, 8, 2, '#1d1a28') + R(22, 8, 8, 2, '#1d1a28') + R(22, 12, 5, 2, '#1d1a28') + R(28, 12, 2, 2, '#e8875b'),
  whiteboard: () => R(0, 0, 30, 18, '#8a8499') + R(1, 1, 28, 15, '#f4f2f8') + R(3, 3, 10, 1, '#5b8def') + R(3, 6, 14, 1, '#e06666') +
    R(3, 9, 8, 1, '#6fcf8f') + R(19, 4, 7, 7, '#f5d76e') + R(20, 5, 5, 1, '#c9a63a') + R(4, 16, 22, 2, '#6b6585') + R(22, 16, 3, 1, '#5b8def'),
  shelf: () => R(0, 0, 18, 27, '#6b4430') + R(1, 1, 16, 7, '#3b2a20') + R(1, 9, 16, 7, '#3b2a20') + R(1, 17, 16, 9, '#3b2a20') +
    R(2, 3, 2, 5, '#5fd3f3') + R(4, 2, 2, 6, '#e8875b') + R(6, 4, 2, 4, '#f5b544') + R(9, 3, 2, 5, '#a98bf0') + R(11, 2, 2, 6, '#6fcf8f') +
    R(3, 11, 2, 5, '#f39ab8') + R(5, 10, 2, 6, '#ece9f5') + R(10, 12, 5, 4, '#6fcf8f') + R(12, 10, 1, 2, '#4fa56a') +
    R(3, 20, 4, 6, '#c46a43') + R(9, 19, 2, 7, '#5fd3f3') + R(11, 18, 2, 8, '#f5b544') + R(13, 20, 2, 6, '#a98bf0'),
  rack: () => R(0, 0, 12, 28, '#3a3650') + R(1, 2, 10, 5, '#1d1a28') + R(1, 9, 10, 5, '#1d1a28') + R(1, 16, 10, 5, '#1d1a28') +
    R(2, 4, 1, 1, '#6fcf8f', 'blink') + R(4, 4, 1, 1, '#f5b544', 'blink2') + R(2, 11, 1, 1, '#6fcf8f', 'blink2') + R(2, 18, 1, 1, '#6fcf8f', 'blink') +
    R(6, 4, 4, 1, '#45405c') + R(6, 11, 4, 1, '#45405c') + R(6, 18, 4, 1, '#45405c') + R(1, 24, 2, 4, '#1d1a28') + R(9, 24, 2, 4, '#1d1a28'),
  plant: () => R(3, 0, 2, 2, '#6fcf8f') + R(1, 2, 6, 3, '#4fa56a') + R(0, 4, 3, 2, '#6fcf8f') + R(5, 4, 3, 2, '#6fcf8f') +
    R(3, 5, 2, 2, '#3d7d52') + R(1, 7, 6, 5, '#c46a43') + R(1, 7, 6, 1, '#e8875b'),
  bigplant: () => R(4, 0, 2, 3, '#6fcf8f') + R(1, 2, 3, 2, '#6fcf8f') + R(6, 1, 3, 2, '#6fcf8f') + R(0, 4, 10, 4, '#4fa56a') +
    R(2, 3, 6, 6, '#3d7d52') + R(0, 7, 3, 2, '#6fcf8f') + R(7, 7, 3, 2, '#6fcf8f') + R(4, 8, 2, 2, '#3d7d52') + R(2, 10, 6, 6, '#5fd3f3') + R(2, 10, 6, 1, '#9be6f8'),
  beanbags: () => R(2, 1, 8, 2, '#e8875b') + R(1, 3, 10, 4, '#e8875b') + R(0, 5, 12, 3, '#c46a43') + R(3, 2, 2, 1, '#f3a37e') +
    R(16, 1, 8, 2, '#a98bf0') + R(15, 3, 10, 4, '#a98bf0') + R(14, 5, 12, 3, '#7d63c4') + R(17, 2, 2, 1, '#c3adf5'),
  arcade: () => R(0, 0, 12, 22, '#7d63c4') + R(1, 1, 10, 3, '#f39ab8') + R(1, 5, 10, 7, '#1d1a28') + R(2, 6, 8, 5, '#0d2630', 'flick') +
    R(4, 8, 2, 2, '#f5b544', 'blink') + R(7, 7, 1, 1, '#e8875b') + R(0, 12, 12, 3, '#a98bf0') + R(3, 13, 1, 1, '#e8875b') +
    R(7, 13, 1, 1, '#5fd3f3') + R(9, 13, 1, 1, '#6fcf8f') + R(1, 15, 10, 7, '#5a46a0'),
  tank: () => R(0, 0, 20, 13, '#c9c4d9') + R(1, 1, 18, 11, '#1f5a6e') + R(1, 1, 18, 2, '#2d7a92') + R(2, 7, 1, 5, '#6fcf8f') +
    R(3, 9, 1, 3, '#4fa56a') + R(15, 8, 1, 4, '#6fcf8f') + R(1, 11, 18, 1, '#f3e9c6') +
    `<g class="swim">${R(6, 5, 3, 2, '#e8875b')}${R(5, 5, 1, 2, '#f5b544')}</g><g class="swim slow">${R(11, 8, 2, 1, '#f5b544')}</g>` +
    R(2, 13, 16, 9, '#6b4430') + R(3, 15, 14, 1, '#9a6a45'),
  lamp: () => R(0, 0, 6, 4, '#f5b544') + R(1, 4, 4, 1, '#f3e9c6') + R(2, 5, 2, 13, '#6b6585') + R(0, 18, 6, 2, '#6b6585'),
  cat: () => `<g class="breathe">${R(2, 2, 8, 4, '#f5a65b')}${R(1, 1, 3, 3, '#f5a65b')}${R(1, 0, 1, 1, '#f5a65b')}${R(3, 0, 1, 1, '#f5a65b')}${R(4, 3, 4, 1, '#d9863f')}</g>` +
    R(9, 4, 3, 1, '#f5a65b') + R(11, 3, 1, 1, '#f5a65b') + R(2, 2, 1, 1, '#1d1a28'),
  coffee: () => R(3, 3, 10, 13, '#c9c4d9') + R(4, 4, 8, 3, '#2b2838') + R(5, 5, 2, 1, '#6fcf8f') + R(7, 8, 2, 2, '#2b2838') +
    R(6, 12, 4, 4, '#ece9f5') + `<g class="steam">${R(7, 10, 1, 1, '#ece9f5')}</g>` + R(15, 10, 5, 6, '#2b2838') + R(15, 8, 5, 2, '#e8875b') +
    R(0, 16, 24, 2, '#9a6a45') + R(1, 18, 22, 11, '#6b4430') + R(3, 20, 8, 7, '#5a3a28') + R(13, 20, 8, 7, '#5a3a28'),
  kettle: () => R(4, 9, 8, 7, '#c9c4d9') + R(12, 11, 2, 3, '#c9c4d9') + R(6, 7, 4, 2, '#2b2838') +
    `<g class="steam">${R(7, 4, 1, 2, '#ece9f5')}${R(9, 2, 1, 2, '#ece9f5')}</g>` + R(16, 13, 3, 3, '#ece9f5') +
    R(0, 16, 24, 2, '#9a6a45') + R(1, 18, 22, 11, '#6b4430') + R(3, 20, 8, 7, '#5a3a28') + R(13, 20, 8, 7, '#5a3a28'),
};

const isPi = (mid) => /\bpi\b|raspberry|rpi/i.test(mid);

// w, h: size in pixel units; s: how many screen pixels per unit; at(roomWidth, roomIndex, machine) -> default {x, y} in the room.
// on(roomIndex, machine): shown by default. wall: hangs on the wall (drawn behind everything on the floor).
export const DECOR = [
  { id: 'lights', label: 'String lights', fixed: true, on: () => true },
  { id: 'rug', label: 'Rug', fixed: true, on: () => true },
  { id: 'window', label: 'Window', w: 38, h: 17, s: 3, wall: true, on: () => true, at: () => ({ x: 270, y: 22 }) },
  { id: 'clock', label: 'Clock', w: 13, h: 13, s: 3, wall: true, on: () => true, at: () => ({ x: 404, y: 30 }) },
  { id: 'posters', label: 'Posters', w: 33, h: 20, s: 3, wall: true, on: () => true, at: () => ({ x: 470, y: 18 }) },
  { id: 'whiteboard', label: 'Whiteboard', w: 30, h: 18, s: 3, wall: true, on: (ri) => ri === 0, at: (w) => ({ x: Math.max(270, w - 330), y: 20 }) },
  { id: 'shelf', label: 'Bookshelf', w: 18, h: 27, s: 4, on: (ri, mid) => !isPi(mid), at: (w) => ({ x: w - 200, y: 26 }) },
  { id: 'rack', label: 'Server rack', w: 12, h: 28, s: 4, on: (ri, mid) => isPi(mid), at: (w) => ({ x: w - 130, y: 22 }) },
  { id: 'plant', label: 'Small plant', w: 8, h: 12, s: 4, on: () => true, at: (w) => ({ x: w - 56, y: 118 }) },
  { id: 'bigplant', label: 'Big plant', w: 10, h: 16, s: 4, on: () => true, at: (w) => ({ x: Math.round(w * 0.5), y: 476 }) },
  { id: 'beanbags', label: 'Beanbags', w: 26, h: 8, s: 4, on: (ri) => ri === 0, at: () => ({ x: 60, y: 432 }) },
  { id: 'lamp', label: 'Floor lamp', w: 6, h: 20, s: 4, on: () => true, at: () => ({ x: 22, y: 384 }) },
  { id: 'arcade', label: 'Arcade machine', w: 12, h: 22, s: 4, on: (ri) => ri === 0, at: (w) => ({ x: w - 340, y: 372 }) },
  { id: 'tank', label: 'Fish tank', w: 20, h: 22, s: 4, on: (ri) => ri === 0, at: (w) => ({ x: w - 270, y: 404 }) },
  { id: 'cat', label: 'Office cat', w: 12, h: 6, s: 4, on: (ri) => ri === 0, at: () => ({ x: 200, y: 486 }) },
  { id: 'coffee', label: 'Coffee corner', w: 24, h: 30, s: 4, on: () => true, at: (w) => ({ x: w - 120, y: 344 }), draw: (ri) => (ri % 2 ? 'kettle' : 'coffee') },
];

export function decorSvg(item, ri = 0) {
  const name = item.draw ? item.draw(ri) : item.id;
  return `<svg width="${item.w * item.s}" height="${item.h * item.s}" viewBox="0 0 ${item.w} ${item.h}" shape-rendering="crispEdges" aria-hidden="true">${draw[name]()}</svg>`;
}

export const LIGHT_COLORS = ['#f5b544', '#e8875b', '#5fd3f3', '#6fcf8f', '#f39ab8', '#a98bf0'];
