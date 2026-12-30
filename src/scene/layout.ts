import type { Blob } from '../paint/surface';

/** Mått i meter. Uppställningens origo ligger på bordet, målaren står på +Z. */
export const CANVAS = { width: 0.4, height: 0.3, depth: 0.018, tilt: 0.2, bottom: 0.075, z: -0.12 };
export const PALETTE = { width: 0.36, height: 0.25, thickness: 0.007, x: 0.4, z: 0.1, yaw: -0.25, lift: 0.008 };
export const CUP = { x: -0.3, z: 0.1, radius: 0.036, height: 0.095, water: 0.07 };
export const JAR = { x: -0.34, z: -0.08, radius: 0.04, height: 0.11 };
export const NOTE = { x: -0.02, z: 0.16, width: 0.21, height: 0.148 };

const WELL = 0.019;
/** Färgklickarna ligger i en båge längs palettens bortre kant. Mitten och framkanten är till för att blanda. */
export const BLOBS: readonly Blob[] = [0, 1, 2, 3, 4, 5, 6, 7].map((pigment) => {
  const angle = Math.PI * (1.08 - (pigment / 7) * 1.16);
  return {
    pigment, radius: WELL, height: 3600,
    x: Math.cos(angle) * (PALETTE.width / 2 - 0.031),
    y: Math.sin(angle) * (PALETTE.height / 2 - 0.029),
  };
});

/** Palettens kant: en mjuk oval, lite rundare än en ellips. */
export function paletteEdge(angle: number): [number, number] {
  const c = Math.cos(angle), s = Math.sin(angle), n = 2 / 2.5;
  return [
    (Math.sign(c) * Math.abs(c) ** n * PALETTE.width) / 2,
    (Math.sign(s) * Math.abs(s) ** n * PALETTE.height) / 2,
  ];
}
export const insidePalette = (x: number, y: number): boolean =>
  Math.abs((2 * x) / PALETTE.width) ** 2.5 + Math.abs((2 * y) / PALETTE.height) ** 2.5 < 1;
