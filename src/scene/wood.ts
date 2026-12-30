import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';

const hash = (x: number, y: number): number => {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
export function noise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Ådring längs x. Koordinater i centimeter, 0 = mörk åder, 1 = ljust trä. */
export function grain(x: number, y: number): number {
  const warp = noise(x * 0.12, y * 0.7) * 3 + noise(x * 0.4, y * 2) * 0.5;
  const rings = 0.5 + 0.5 * Math.sin((y * 1.7 + warp) * 5);
  const fibre = noise(x * 1.6, y * 42);
  return Math.min(1, Math.max(0, 0.35 + 0.3 * rings + 0.4 * fibre));
}

export function woodTexture(light: readonly number[], dark: readonly number[]): CanvasTexture {
  const w = 512, h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = grain((x / w) * 24, (y / h) * 6);
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) image.data[o + c] = dark[c]! + (light[c]! - dark[c]!) * g;
      image.data[o + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}
