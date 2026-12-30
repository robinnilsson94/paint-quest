import type { Blob } from '../paint/surface';

/** Mått i meter. Uppställningens origo ligger på bordet, målaren står på +Z. */
export const CANVAS = { width: 0.4, height: 0.3, depth: 0.018, tilt: 0.2, bottom: 0.075 };
export const PALETTE = { width: 0.36, height: 0.25, thickness: 0.007, lift: 0.001 };
export const CUP = { radius: 0.036, height: 0.095, water: 0.07 };
export const JAR = { radius: 0.04, height: 0.11 };
export const NOTE = { width: 0.21, height: 0.16 };
export const TUBE = { length: 0.098, radius: 0.0115 };
/** Ytan på bordet som går att måla på och som saker landar på. */
export const TABLE = { width: 1.3, depth: 0.8 };

export type PropName = 'easel' | 'palette' | 'cup' | 'jar' | 'note';
export type Spacing = 'tight' | 'normal' | 'wide';
export interface Home { x: number; z: number; yaw: number }
interface Arrangement extends Record<PropName, Home> {
  /** Den första tuben. De andra ligger bredvid. */
  tubes: Home;
}

export const SPACINGS: Record<Spacing, string> = { tight: 'Tätt', normal: 'Normalt', wide: 'Glest' };
export const ARRANGEMENTS: Record<Spacing, Arrangement> = {
  tight: {
    easel: { x: 0, z: -0.14, yaw: 0 }, palette: { x: 0.15, z: 0.15, yaw: -0.08 }, cup: { x: -0.09, z: 0.08, yaw: 0 },
    jar: { x: -0.185, z: 0.02, yaw: 0 }, note: { x: 0.33, z: -0.05, yaw: -0.3 }, tubes: { x: -0.275, z: 0.2, yaw: 0 },
  },
  normal: {
    easel: { x: 0, z: -0.12, yaw: 0 }, palette: { x: 0.35, z: 0.13, yaw: -0.25 }, cup: { x: -0.24, z: 0.09, yaw: 0 },
    jar: { x: -0.3, z: -0.05, yaw: 0 }, note: { x: 0.02, z: 0.16, yaw: 0.05 }, tubes: { x: 0.27, z: -0.1, yaw: -0.12 },
  },
  wide: {
    easel: { x: 0, z: -0.16, yaw: 0 }, palette: { x: 0.45, z: 0.12, yaw: -0.3 }, cup: { x: -0.34, z: 0.1, yaw: 0 },
    jar: { x: -0.44, z: -0.07, yaw: 0 }, note: { x: -0.02, z: 0.18, yaw: 0.05 }, tubes: { x: 0.33, z: -0.18, yaw: -0.15 },
  },
};

const WELL = 0.019;
/** Färgklickarna ligger i en båge längs palettens bortre kant. Mitten och framkanten är till för att blanda. */
export const BLOBS: readonly Blob[] = [0, 1, 2, 3, 4, 5, 6, 7].map((pigment) => {
  const angle = Math.PI * (1.08 - (pigment / 7) * 1.16);
  return {
    pigment, radius: WELL, height: 4200,
    x: Math.cos(angle) * (PALETTE.width / 2 - 0.031),
    y: Math.sin(angle) * (PALETTE.height / 2 - 0.029),
  };
});

/** Tumhålet, i palettens koordinater. */
export const THUMB = { x: 0.105, y: -0.068, radius: 0.0125 };

/** Palettens kant: en mjuk oval, lite rundare än en ellips. */
export function paletteEdge(angle: number): [number, number] {
  const c = Math.cos(angle), s = Math.sin(angle), n = 2 / 2.5;
  return [
    (Math.sign(c) * Math.abs(c) ** n * PALETTE.width) / 2,
    (Math.sign(s) * Math.abs(s) ** n * PALETTE.height) / 2,
  ];
}
