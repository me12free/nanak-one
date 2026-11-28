import sharp from 'sharp';

function esc(s: string): string {
  return s.replace(/[<>&"']/g, '');
}

/** A plain synthetic identity card with a SPECIMEN watermark, for tests only. */
export async function buildIdCard(mrn: string, photoPath: string): Promise<Buffer> {
  const photo = await sharp(photoPath).resize(170, 210, { fit: 'cover' }).toBuffer();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">
  <rect width="640" height="400" rx="24" fill="#e9eef2"/>
  <rect width="640" height="64" rx="24" fill="#2f5d73"/>
  <text x="32" y="42" font-family="sans-serif" font-size="24" fill="#ffffff">SYNTHETIC IDENTITY CARD</text>
  <text x="240" y="130" font-family="sans-serif" font-size="20" fill="#223">Number</text>
  <text x="240" y="160" font-family="monospace" font-size="26" fill="#111">ID-${esc(mrn)}</text>
  <text x="240" y="220" font-family="sans-serif" font-size="20" fill="#223">Test card, not valid</text>
  <text x="120" y="330" font-family="sans-serif" font-size="56" fill="#c0392b" fill-opacity="0.35" transform="rotate(-12 320 300)">SPECIMEN / SYNTHETIC</text>
</svg>`;
  return sharp(Buffer.from(svg)).composite([{ input: photo, left: 40, top: 96 }]).png().toBuffer();
}
