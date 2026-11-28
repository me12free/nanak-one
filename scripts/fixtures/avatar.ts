import { deflateSync } from 'node:zlib';

/**
 * Flat, illustrated avatars drawn from simple shapes. They are deliberately not faces of
 * anyone: each one differs by background, clothing, hair shape and accessory so a reviewer
 * can tell two same-name patients apart at a glance in the demo.
 */
const SIZE = 160;
type RGB = [number, number, number];

const BACKGROUNDS: RGB[] = [
  [198, 225, 232], [232, 214, 190], [214, 232, 200], [236, 205, 214], [210, 208, 236], [240, 230, 180],
  [190, 220, 210], [228, 196, 176], [200, 214, 240], [222, 236, 214], [244, 214, 196], [214, 200, 224],
];
const CLOTHES: RGB[] = [[11, 94, 110], [163, 90, 0], [29, 107, 58], [120, 40, 80], [61, 79, 122], [90, 90, 90], [170, 50, 50], [40, 120, 140]];
const SKIN: RGB[] = [[94, 62, 40], [120, 80, 52], [146, 100, 66], [176, 128, 90], [200, 156, 116], [224, 186, 150]];
const HAIR_DARK: RGB[] = [[30, 24, 22], [55, 40, 30], [80, 50, 30]];
const HAIR_GREY: RGB = [190, 190, 186];
const WRAPS: RGB[] = [[180, 60, 60], [60, 110, 170], [210, 160, 40], [90, 140, 80]];

type Style = 'short' | 'long' | 'bun' | 'bald' | 'wrap' | 'curly';
type Accessory = 'none' | 'glasses' | 'earrings' | 'beard';

class Canvas {
  px = new Uint8Array(SIZE * SIZE * 3);
  fill(c: RGB) {
    for (let i = 0; i < SIZE * SIZE; i++) this.px.set(c, i * 3);
  }
  set(x: number, y: number, c: RGB) {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    this.px.set(c, (y * SIZE + x) * 3);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, clip?: (x: number, y: number) => boolean) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++)
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1 && (!clip || clip(x, y))) this.set(x, y, c);
      }
  }
  ring(cx: number, cy: number, r: number, w: number, c: RGB) {
    for (let y = cy - r - w; y <= cy + r + w; y++)
      for (let x = cx - r - w; x <= cx + r + w; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d >= r && d <= r + w) this.set(x, y, c);
      }
  }
  rect(x0: number, y0: number, w: number, h: number, c: RGB) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c);
  }
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePng(px: Uint8Array): Buffer {
  const raw = Buffer.alloc((SIZE * 3 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE * 3 + 1)] = 0;
    Buffer.from(px.buffer, y * SIZE * 3, SIZE * 3).copy(raw, y * (SIZE * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function renderAvatar(index: number, who: { sex: string; ageYears: number }): Buffer {
  const c = new Canvas();
  const bg = BACKGROUNDS[index % BACKGROUNDS.length];
  const cloth = CLOTHES[(index * 5 + 3) % CLOTHES.length];
  const skin = SKIN[(index * 7 + 1) % SKIN.length];
  const elderly = who.ageYears >= 60;
  const hair = elderly ? HAIR_GREY : HAIR_DARK[index % HAIR_DARK.length];
  const styles: Style[] = who.sex === 'female' ? ['long', 'bun', 'wrap', 'curly', 'short'] : ['short', 'bald', 'curly', 'wrap', 'short'];
  const style = styles[Math.floor(index / 2) % styles.length];
  const accs: Accessory[] = who.sex === 'female' ? ['none', 'earrings', 'glasses', 'none'] : ['none', 'glasses', 'beard', 'none'];
  const acc = elderly && index % 2 === 0 ? 'glasses' : accs[Math.floor(index / 3) % accs.length];
  const wrap = WRAPS[index % WRAPS.length];
  const dark: RGB = [25, 25, 25];

  c.fill(bg);
  if (style === 'long') c.rect(46, 52, 68, 70, hair);
  c.ellipse(80, 158, 58, 42, cloth);
  c.rect(70, 106, 20, 14, skin);
  c.ellipse(80, 76, 32, 38, skin);

  switch (style) {
    case 'short':
      c.ellipse(80, 56, 34, 24, hair, (_x, y) => y <= 60);
      break;
    case 'long':
      c.ellipse(80, 54, 35, 24, hair, (_x, y) => y <= 62);
      break;
    case 'bun':
      c.ellipse(80, 56, 34, 22, hair, (_x, y) => y <= 58);
      c.ellipse(80, 30, 14, 12, hair);
      break;
    case 'bald':
      c.ellipse(80, 60, 34, 14, hair, (x) => x < 52 || x > 108);
      break;
    case 'wrap':
      c.ellipse(80, 50, 38, 28, wrap, (_x, y) => y <= 58);
      c.rect(44, 52, 72, 8, wrap);
      break;
    case 'curly':
      for (let i = 0; i < 7; i++) c.ellipse(52 + i * 9.5, 46 + (i % 2) * 6, 11, 11, hair);
      break;
  }

  c.ellipse(68, 76, 4, 4, dark);
  c.ellipse(92, 76, 4, 4, dark);
  c.rect(72, 96, 16, 3, [120, 50, 50]);

  if (acc === 'glasses') {
    c.ring(68, 76, 9, 2, dark);
    c.ring(92, 76, 9, 2, dark);
    c.rect(77, 75, 6, 2, dark);
  } else if (acc === 'earrings') {
    c.ellipse(47, 88, 4, 4, [212, 175, 55]);
    c.ellipse(113, 88, 4, 4, [212, 175, 55]);
  } else if (acc === 'beard') {
    c.ellipse(80, 102, 26, 14, hair, (_x, y) => y >= 98);
  }
  return encodePng(c.px);
}
