export type MediumId = 'acrylic' | 'watercolor' | 'gouache';
export type Support = 'canvas' | 'paper';

/** Hur en färgtyp beter sig. Pigmenten är desamma, det är bindemedlet och vattnet som skiljer. */
export interface Medium {
  id: MediumId;
  name: string;
  /** Hur starkt färgen absorberar och sprider, jämfört med akryl. Låg spridning = genomskinlig. */
  absorb: number;
  scatter: number;
  /** Hur mycket en torr pensel får med sig. Akvarell kräver vatten. */
  dryPickup: number;
  /** Om vattnet rinner och drar med sig pigment. */
  flows: boolean;
  /** Tid tills vattnet har dunstat till en tredjedel, sekunder. */
  evaporation: number;
  /** Torktid för färgen: grundtid, tillägg per µm och högsta tid, sekunder. */
  dryBase: number;
  dryPerMicron: number;
  dryMax: number;
  wetRoughness: number;
  dryRoughness: number;
  /** Vad som sitter på staffliet när man tar ett nytt underlag. */
  support: Support;
}

export const MEDIUMS: Record<MediumId, Medium> = {
  acrylic: {
    id: 'acrylic', name: 'Akryl', absorb: 1, scatter: 1, dryPickup: 1, flows: false, evaporation: 25,
    dryBase: 50, dryPerMicron: 0.12, dryMax: 120, wetRoughness: 0.24, dryRoughness: 0.5, support: 'canvas',
  },
  watercolor: {
    id: 'watercolor', name: 'Akvarell', absorb: 0.05, scatter: 0.006, dryPickup: 0.04, flows: true, evaporation: 14,
    dryBase: 12, dryPerMicron: 0.1, dryMax: 60, wetRoughness: 0.12, dryRoughness: 0.93, support: 'paper',
  },
  gouache: {
    id: 'gouache', name: 'Vattenfärg', absorb: 0.45, scatter: 0.55, dryPickup: 0.15, flows: true, evaporation: 14,
    dryBase: 15, dryPerMicron: 0.12, dryMax: 75, wetRoughness: 0.3, dryRoughness: 0.98, support: 'paper',
  },
};
export const isMedium = (id: unknown): id is MediumId => typeof id === 'string' && Object.hasOwn(MEDIUMS, id);
