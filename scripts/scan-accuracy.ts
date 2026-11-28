/**
 * Wristband decode accuracy under photograph-like conditions.
 * Renders signed wristband codes exactly as issued, applies capture conditions in a real browser
 * (rotation, blur, low light, perspective, glare, damage, low resolution), saves each image as PNG,
 * then decodes the PNG with ZXing and verifies the signature. Usage: tsx scripts/scan-accuracy.ts <outDir> [legacy|m4|q4]
 * One frame per image: a live camera retries every frame, so these rates are a floor, not the in-use rate.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { chromium, type Page } from '@playwright/test';
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library';
import { WRISTBAND_QR, macMatches, parseWristbandPayload, wristbandMac, wristbandPayload } from '../src/lib/crypto/wristband';

interface Variant {
  name: string;
  qrPx: number;
  css: string;
  overlay?: string;
  expectFail?: boolean;
}

const VARIANTS: Variant[] = [
  { name: 'clean', qrPx: 220, css: '' },
  { name: 'rotated-15', qrPx: 220, css: 'transform: rotate(15deg);' },
  { name: 'rotated-45', qrPx: 220, css: 'transform: rotate(45deg);' },
  { name: 'upside-down', qrPx: 220, css: 'transform: rotate(180deg);' },
  { name: 'blur-1.5px', qrPx: 220, css: 'filter: blur(1.5px);' },
  { name: 'blur-3px', qrPx: 220, css: 'filter: blur(3px);' },
  { name: 'low-light', qrPx: 220, css: 'filter: brightness(0.35) contrast(0.6);' },
  { name: 'low-contrast', qrPx: 220, css: 'filter: contrast(0.3) brightness(1.3);' },
  { name: 'perspective-35', qrPx: 220, css: 'transform: perspective(500px) rotateX(35deg);' },
  { name: 'curved-band', qrPx: 220, css: 'transform: perspective(400px) rotateY(40deg) scaleX(0.9);' },
  { name: 'angle-blur-dim', qrPx: 220, css: 'transform: perspective(500px) rotateX(25deg) rotate(10deg); filter: blur(1.2px) brightness(0.6);' },
  { name: 'glare', qrPx: 220, css: '', overlay: 'background: radial-gradient(circle at 40% 40%, rgba(255,255,255,0.85) 0, rgba(255,255,255,0.55) 18%, rgba(255,255,255,0) 40%);' },
  { name: 'damage-scratch', qrPx: 220, css: '', overlay: 'background: linear-gradient(115deg, transparent 47%, #c9c2b8 47%, #c9c2b8 51%, transparent 51%);' },
  { name: 'damage-corner-tear', qrPx: 220, css: '', overlay: 'background: linear-gradient(135deg, transparent 80%, #e9e4dc 80%);' },
  { name: 'low-resolution', qrPx: 80, css: '' },
  { name: 'damage-heavy-control', qrPx: 220, css: '', overlay: 'background: linear-gradient(90deg, transparent 30%, #e9e4dc 30%, #e9e4dc 62%, transparent 62%);', expectFail: true },
];

async function decodePng(page: Page, file: string): Promise<string | null> {
  // Read the saved PNG back from disk, so the decoder sees exactly the file on record.
  const b64 = readFileSync(file).toString('base64');
  const { width, height, lumB64 } = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const lum = new Uint8Array(c.width * c.height);
    for (let i = 0; i < lum.length; i++) lum[i] = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000;
    let bin = '';
    for (let i = 0; i < lum.length; i += 0x8000) bin += String.fromCharCode(...lum.subarray(i, i + 0x8000));
    return { width: c.width, height: c.height, lumB64: btoa(bin) };
  }, b64);
  const lum = new Uint8ClampedArray(Buffer.from(lumB64, 'base64'));
  const reader = new MultiFormatReader();
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  try {
    return reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, width, height))), hints).getText();
  } catch {
    return null;
  }
}

async function main() {
  const outDir = path.resolve(process.argv[2] ?? 'scan-captures');
  const CONFIGS = { legacy: { errorCorrectionLevel: 'M', margin: 1 }, m4: { errorCorrectionLevel: 'M', margin: 4 }, q4: { errorCorrectionLevel: 'Q', margin: 4 } } as const;
  const qr = CONFIGS[process.argv[3] as keyof typeof CONFIGS] ?? WRISTBAND_QR;
  mkdirSync(outDir, { recursive: true });
  const key = randomBytes(32);
  const bands = Array.from({ length: 10 }, (_, i) => {
    const mrn = `DEMO-${String(900001 + i).padStart(6, '0')}`;
    const serial = randomBytes(16).toString('base64url');
    return { mrn, serial, payload: wristbandPayload(key, mrn, serial) };
  });

  const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
  const page = await browser.newPage({ viewport: { width: 420, height: 420 }, deviceScaleFactor: 1 });
  const rows: { mrn: string; variant: string; decoded: boolean; verified: boolean; expectFail: boolean; file: string }[] = [];

  for (const b of bands) {
    // Same options as issueWristband unless overridden, so the test covers the code that is actually printed.
    const svg = await QRCode.toString(b.payload, { type: 'svg', ...qr });
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    for (const v of VARIANTS) {
      await page.setContent(`<!doctype html><html><body style="margin:0;background:#8a8f96">
        <div id="scene" style="width:420px;height:420px;display:grid;place-items:center;background:#8a8f96">
          <div style="background:#e9e4dc;padding:18px;border-radius:10px;${v.css}">
            <div style="position:relative;width:${v.qrPx}px;height:${v.qrPx}px">
              <img src="${src}" style="width:100%;height:100%;display:block;image-rendering:auto" />
              ${v.overlay ? `<div style="position:absolute;inset:0;${v.overlay}"></div>` : ''}
            </div>
          </div>
        </div></body></html>`);
      await page.waitForFunction(() => Array.from(document.images).every((i) => i.complete));
      const file = path.join(outDir, `${b.mrn}-${v.name}.png`);
      await page.locator('#scene').screenshot({ path: file });
      const text = await decodePng(page, file);
      const parsed = text ? parseWristbandPayload(text) : null;
      const verified = !!parsed && parsed.mrn === b.mrn && macMatches(wristbandMac(key, b.mrn, b.serial), parsed.mac);
      rows.push({ mrn: b.mrn, variant: v.name, decoded: text !== null, verified, expectFail: !!v.expectFail, file: path.basename(file) });
    }
  }
  await browser.close();

  const byVariant = VARIANTS.map((v) => {
    const r = rows.filter((x) => x.variant === v.name);
    return { variant: v.name, expectFail: !!v.expectFail, decoded: r.filter((x) => x.decoded).length, verified: r.filter((x) => x.verified).length, total: r.length };
  });
  const realistic = rows.filter((r) => !r.expectFail);
  const wrongReads = rows.filter((r) => r.decoded && !r.verified).length;
  const summary = {
    generatedAt: new Date().toISOString(),
    qr,
    bands: bands.length,
    images: rows.length,
    realisticImages: realistic.length,
    realisticVerified: realistic.filter((r) => r.verified).length,
    wrongReads,
    byVariant,
  };
  writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ summary, rows }, null, 2));
  console.info(JSON.stringify(summary, null, 2));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : 'scan accuracy run failed');
  process.exit(1);
});
