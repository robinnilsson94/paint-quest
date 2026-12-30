import { CanvasTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace } from 'three';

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

export interface Wood { map: CanvasTexture; normalMap: CanvasTexture; roughnessMap: CanvasTexture }

/** Trä med ådring som både syns och känns: färg, små fåror och olika glans i åder och fiber. */
export function woodTextures(light: readonly number[], dark: readonly number[]): Wood {
  const w = 1024, h = 256;
  const height = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Sista biten tonas över till början så att skarven inte syns när mönstret upprepas.
      const u = (x / w) * 24, v = (y / h) * 6, blend = Math.max(0, (x / w - 0.85) / 0.15);
      height[y * w + x] = grain(u, v) * (1 - blend) + grain(u - 24, v) * blend;
    }
  }
  const at = (x: number, y: number): number => height[((y + h) % h) * w + ((x + w) % w)]!;
  const draw = (pixel: (x: number, y: number, out: Uint8ClampedArray, o: number) => void, srgb: boolean): CanvasTexture => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      pixel(x, y, image.data, o);
      image.data[o + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  };
  return {
    map: draw((x, y, out, o) => {
      // Mörka porer och en långsam skiftning i tonen.
      const pore = noise(x * 0.05, y * 1.1) > 0.8 ? 0.82 : 1;
      const tone = 0.93 + 0.14 * noise(x * 0.006 + 9, y * 0.02);
      const g = at(x, y);
      for (let c = 0; c < 3; c++) out[o + c] = (dark[c]! + (light[c]! - dark[c]!) * g) * pore * tone;
    }, true),
    normalMap: draw((x, y, out, o) => {
      out[o] = 128 - (at(x + 1, y) - at(x - 1, y)) * 60;
      out[o + 1] = 128 + (at(x, y + 1) - at(x, y - 1)) * 60;
      out[o + 2] = 255;
    }, false),
    roughnessMap: draw((x, y, out, o) => { out[o] = out[o + 1] = out[o + 2] = 175 - 60 * at(x, y); }, false),
  };
}
