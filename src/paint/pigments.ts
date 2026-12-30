import { MEDIUMS, type Medium } from './medium';

/**
 * Färg blandas som riktiga pigment, inte som ljus. Kubelka–Munk: varje pigment absorberar (K) och sprider (S),
 * och i en blandning summeras K och S efter mängd. Därför blir blått och gult grönt.
 * Räknas i tre band (linjär sRGB) så att processorn i headsetet hinner med.
 */
export interface Pigment {
  name: string;
  /** Färgen i tjockt lager, linjär RGB. */
  masstone: readonly [number, number, number];
  /** Spridning per µm. Hög = täckande, låg = genomskinlig. */
  scatter: number;
}

export const PIGMENTS: readonly Pigment[] = [
  { name: 'Titanvit', masstone: [0.9, 0.895, 0.87], scatter: 0.06 },
  { name: 'Kadmiumgul', masstone: [0.93, 0.54, 0.012], scatter: 0.05 },
  { name: 'Kadmiumröd', masstone: [0.58, 0.022, 0.012], scatter: 0.04 },
  { name: 'Magenta', masstone: [0.36, 0.009, 0.075], scatter: 0.018 },
  { name: 'Ultramarin', masstone: [0.016, 0.018, 0.17], scatter: 0.018 },
  { name: 'Ftaloblå', masstone: [0.006, 0.06, 0.22], scatter: 0.014 },
  { name: 'Bränd sienna', masstone: [0.2, 0.045, 0.014], scatter: 0.025 },
  { name: 'Svart', masstone: [0.011, 0.011, 0.012], scatter: 0.008 },
];

export const WATER = PIGMENTS.length;
/** Pigmenten plus vatten. Alla mängder är höjd i µm, så att summan är lagrets tjocklek. */
export const CHANNELS = WATER + 1;

const K = new Float64Array(CHANNELS * 3);
const S = new Float64Array(CHANNELS);
/** Färgtypen som används nu. Den gäller all våt färg, så gammal färg ska torkas före ett byte. */
export let medium: Medium = MEDIUMS.acrylic;
export function useMedium(next: Medium): void {
  medium = next;
  PIGMENTS.forEach(({ masstone, scatter }, i) => {
    S[i] = scatter * next.scatter;
    masstone.forEach((r, band) => { K[i * 3 + band] = (scatter * next.absorb * (1 - r) ** 2) / (2 * r); });
  });
}
useMedium(medium);

/** Ljuset som ett färglager på ett underlag kastar tillbaka, linjär RGB. */
export function filmColor(paint: ArrayLike<number>, at: number, r: number, g: number, b: number, out: Float64Array): void {
  let s = 0, kr = 0, kg = 0, kb = 0;
  for (let i = 0; i < WATER; i++) {
    const amount = paint[at + i]!;
    if (amount === 0) continue;
    s += amount * S[i]!;
    kr += amount * K[i * 3]!;
    kg += amount * K[i * 3 + 1]!;
    kb += amount * K[i * 3 + 2]!;
  }
  if (s < 1e-7) {
    out[0] = r; out[1] = g; out[2] = b;
    return;
  }
  out[0] = film(s, kr, r);
  out[1] = film(s, kg, g);
  out[2] = film(s, kb, b);
}

function film(s: number, k: number, under: number): number {
  const a = 1 + k / s;
  const b = Math.sqrt(a * a - 1);
  const x = b * s;
  if (x < 1e-6) return under;
  if (x > 7) return a - b;
  const e = Math.exp(-2 * x);
  const bcoth = (b * (1 + e)) / (1 - e);
  return (1 - under * (a - bcoth)) / (a - under + bcoth);
}

const STEPS = 4095;
const SRGB = Uint8Array.from({ length: STEPS + 1 }, (_, i) => {
  const v = i / STEPS;
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
});
export const toSrgb = (v: number): number => SRGB[v <= 0 ? 0 : v >= 1 ? STEPS : (v * STEPS + 0.5) | 0]!;
/** Från en byte i sRGB till linjärt ljus. */
export const fromSrgb = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
