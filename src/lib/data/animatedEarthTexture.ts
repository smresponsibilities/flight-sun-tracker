/**
 * Animated Cel-Shaded Earth Texture Generator
 * Generates a high-contrast, Jumpseat-grade stylized equirectangular texture:
 * - Uses real 2048x1024 Earth coastlines & elevation from /earth-topology.png when loaded
 * - Falls back to EXPANDED_LANDMASSES vector polygons immediately before async image load
 * - Deep slate-navy oceans (#0b1e33), stylized cel-shaded emerald/olive continents, zero wireframes
 */

import { CONTINENTS } from './worldLand';

export const EXPANDED_LANDMASSES: [number, number][][] = [
  ...CONTINENTS,
  // Antarctica
  [
    [-180, -78], [-140, -75], [-100, -72], [-80, -74], [-60, -64], [-55, -64],
    [-60, -75], [-20, -72], [20, -69], [60, -67], [90, -66], [120, -66],
    [140, -68], [160, -71], [180, -78], [180, -90], [-180, -90], [-180, -78]
  ],
  // New Zealand North Island
  [
    [173, -35], [175, -37], [178, -38], [177, -40], [175, -41], [173, -40], [174, -36], [173, -35]
  ],
  // New Zealand South Island
  [
    [167, -45], [170, -43], [174, -41], [173, -43], [170, -46], [167, -46], [167, -45]
  ],
  // Iceland
  [
    [-24, 64], [-22, 66], [-14, 66], [-14, 64], [-18, 63], [-24, 64]
  ],
  // Indonesia / Sumatra / Java / Borneo
  [
    [95, 5], [100, 0], [105, -5], [103, -5], [98, -1], [95, 5]
  ],
  [
    [106, -6], [114, -8], [114, -7], [106, -6]
  ],
  [
    [109, 1], [117, 4], [118, -3], [111, -3], [109, 1]
  ],
  // Philippines
  [
    [120, 18], [122, 14], [126, 8], [122, 7], [120, 13], [120, 18]
  ],
  // Caribbean - Cuba / Hispaniola
  [
    [-84, 22], [-76, 21], [-74, 20], [-80, 22], [-84, 22]
  ],
  [
    [-74, 19], [-69, 19], [-69, 18], [-74, 18], [-74, 19]
  ]
];

let cachedCanvas: HTMLCanvasElement | null = null;
let topologyLoaded = false;

function drawFallbackPolygons(ctx: CanvasRenderingContext2D, width: number, height: number) {
  // Deep oceanic navy-slate
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0, '#0c233a');
  oceanGrad.addColorStop(0.5, '#0f2d4a');
  oceanGrad.addColorStop(1, '#0b1d30');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle continental shelf
  ctx.strokeStyle = '#163c5e';
  ctx.lineWidth = 10;
  EXPANDED_LANDMASSES.forEach((poly) => {
    if (poly.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(((poly[0][0] + 180) / 360) * width, ((90 - poly[0][1]) / 180) * height);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(((poly[i][0] + 180) / 360) * width, ((90 - poly[i][1]) / 180) * height);
    }
    ctx.closePath();
    ctx.stroke();
  });

  // Solid vibrant stylized continents
  ctx.fillStyle = '#2e7d52';
  ctx.strokeStyle = '#3ea36c';
  ctx.lineWidth = 2;
  EXPANDED_LANDMASSES.forEach((poly) => {
    if (poly.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(((poly[0][0] + 180) / 360) * width, ((90 - poly[0][1]) / 180) * height);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(((poly[i][0] + 180) / 360) * width, ((90 - poly[i][1]) / 180) * height);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
}

function renderTopologyCelShaded(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number
) {
  const tmp = document.createElement('canvas');
  tmp.width = width;
  tmp.height = height;
  const tctx = tmp.getContext('2d');
  if (!tctx) return;

  tctx.drawImage(img, 0, 0, width, height);
  const srcData = tctx.getImageData(0, 0, width, height);
  const dstData = ctx.createImageData(width, height);
  const src = srcData.data;
  const dst = dstData.data;

  for (let i = 0; i < src.length; i += 4) {
    const elev = src[i];
    const pixelIdx = i >> 2;
    const y = Math.floor(pixelIdx / width);
    const latNorm = Math.abs((y / height) - 0.5) * 2;

    if (elev <= 2) {
      // Deep slate-navy ocean with subtle polar cooling
      const poleMix = Math.max(0, (latNorm - 0.72) / 0.28);
      dst[i] = Math.round(13 + poleMix * 16);
      dst[i + 1] = Math.round(35 + poleMix * 28);
      dst[i + 2] = Math.round(58 + poleMix * 30);
      dst[i + 3] = 255;
    } else if (latNorm > 0.82 && elev > 10) {
      // Polar ice cap
      dst[i] = 216;
      dst[i + 1] = 228;
      dst[i + 2] = 238;
      dst[i + 3] = 255;
    } else if (elev < 28) {
      // Coastal lowlands: vibrant cel-shaded emerald
      dst[i] = 44;
      dst[i + 1] = 126;
      dst[i + 2] = 82;
      dst[i + 3] = 255;
    } else if (elev < 75) {
      // Continental plains: rich olive-green
      dst[i] = 68;
      dst[i + 1] = 148;
      dst[i + 2] = 88;
      dst[i + 3] = 255;
    } else if (elev < 140) {
      // Plateaus / arid highlands: warm sage-ochre
      dst[i] = 112;
      dst[i + 1] = 152;
      dst[i + 2] = 94;
      dst[i + 3] = 255;
    } else {
      // Mountain ranges: crisp cel-shaded slate-stone
      dst[i] = 158;
      dst[i + 1] = 172;
      dst[i + 2] = 162;
      dst[i + 3] = 255;
    }
  }

  ctx.putImageData(dstData, 0, 0);
}

export function generateAnimatedEarthCanvas(onTextureReady?: () => void): HTMLCanvasElement {
  if (typeof document === 'undefined') {
    return {} as HTMLCanvasElement;
  }

  const width = 2048;
  const height = 1024;

  if (!cachedCanvas) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      drawFallbackPolygons(ctx, width, height);
    }
    cachedCanvas = canvas;
  }

  if (!topologyLoaded) {
    const img = new Image();
    img.src = '/earth-topology.png';
    img.onload = () => {
      if (!cachedCanvas) return;
      const ctx = cachedCanvas.getContext('2d');
      if (ctx) {
        renderTopologyCelShaded(ctx, img, width, height);
        topologyLoaded = true;
        if (onTextureReady) onTextureReady();
      }
    };
  } else if (onTextureReady) {
    onTextureReady();
  }

  return cachedCanvas;
}
