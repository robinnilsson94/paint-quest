import { Quaternion, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Brush, BRUSHES, Cup } from './paint/brush';
import { CHANNELS, WATER } from './paint/pigments';
import { PaintSurface } from './paint/surface';
import type { Studio } from './scene/studio';
import { Spatter, Swing } from './spatter';

const RED = 2, dt = 1 / 90;
const sum = (a: ArrayLike<number>): number => Array.from(a).reduce((x, y) => x + y, 0);

/** En pensel med blöt färg: `fill` av förrådet, varav `water` är vatten. */
function wet(fill: number, water = 0.5): Brush {
  const brush = new Brush(BRUSHES[3]!), cup = new Cup();
  for (let i = 0; i < brush.count; i++) {
    brush.store[i * CHANNELS + RED] = 42000 * fill * (1 - water);
    brush.store[i * CHANNELS + WATER] = 42000 * fill * water;
  }
  // Räknar om summorna utan att skölja bort något.
  brush.wash(0, 0, cup);
  return brush;
}

/** Svänger penseln i en båge runt handleden och stannar tvärt. */
function flick(brush: Brush, seconds: number): Spatter {
  const spatter = new Spatter({ scene: new Scene() } as unknown as Studio, new Cup()), swing = new Swing();
  const tip = new Vector3(), hold = new Quaternion(), out = new Vector3();
  for (let t = -0.1; t < seconds + 0.1; t += dt) {
    const s = Math.min(1, Math.max(0, t / seconds)), angle = 1.8 * s * s * (3 - 2 * s);
    out.set(Math.sin(angle), Math.cos(angle), 0);
    tip.copy(out).multiplyScalar(0.3);
    hold.setFromUnitVectors(new Vector3(0, 0, -1), out);
    spatter.fling(swing, brush, tip, hold, true, dt);
  }
  return spatter;
}

describe('stänk', () => {
  it('ett snabbt svep skvätter, ett lugnt gör det inte', () => {
    expect(flick(wet(0.6), 0.15).drops.length).toBeGreaterThan(8);
    expect(flick(wet(0.6), 0.8).drops).toHaveLength(0);
  });
  it('att föra penseln från paletten till duken skvätter inte, även om spårningen darrar', () => {
    const spatter = new Spatter({ scene: new Scene() } as unknown as Studio, new Cup()), swing = new Swing(), brush = wet(0.7, 0.8);
    const down = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(0, -1, 0)), tip = new Vector3();
    for (let i = 0; i < 90; i++) {
      const t = Math.min(1, (i * dt) / 0.5), noise = (): number => (Math.random() - 0.5) * 0.001;
      tip.set(-0.45 * t * t * (3 - 2 * t) + noise(), 0.3 * t * t * (3 - 2 * t) + noise(), noise());
      spatter.fling(swing, brush, tip, down, true, dt);
    }
    expect(spatter.drops).toHaveLength(0);
  });
  it('en torr pensel skvätter inte', () => {
    expect(flick(wet(0), 0.15).drops).toHaveLength(0);
  });
  it('färgen i dropparna kommer från penseln', () => {
    const brush = wet(0.6), before = sum(brush.store);
    const { drops } = flick(brush, 0.15);
    const lost = before - sum(brush.store);
    expect(lost / before).toBeGreaterThan(0.02);
    expect(lost / before).toBeLessThan(0.5);
    expect(Math.abs(drops.reduce((n, d) => n + sum(d.mix), 0) - lost) / lost).toBeLessThan(1e-3);
  });

  const canvas = (steepness: number): PaintSurface => {
    const s = new PaintSurface({ width: 0.12, height: 0.12, cell: 0.4 / 1280, toothRoughness: 0.9, reliefMax: 6000 });
    s.steepness = steepness;
    return s;
  };
  const drop = (red: number, water: number): Float64Array => { const m = new Float64Array(CHANNELS); m[RED] = red; m[WATER] = water; return m; };
  const box = (s: PaintSurface): { wide: number; tall: number; low: number } => {
    let x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
    s.film.forEach((h, i) => {
      if (h < 5) return;
      const x = i % s.columns, y = Math.floor(i / s.columns);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    });
    return { wide: x1 - x0 + 1, tall: y1 - y0 + 1, low: y0 };
  };
  it('en droppe landar utan att färg försvinner', () => {
    const s = canvas(0);
    s.splash({ x: 0, y: 0, u: 0.5, v: 0, n: 3, size: 0.002, mix: drop(20000, 20000) });
    expect(Math.abs(sum(s.film) - 40000) / 40000).toBeLessThan(1e-3);
  });
  it('en sned träff ger en avlång fläck', () => {
    const s = canvas(0);
    s.splash({ x: 0, y: 0, u: 3, v: 0, n: 1, size: 0.002, mix: drop(40000, 0) });
    const { wide, tall } = box(s);
    expect(wide).toBeGreaterThan(tall * 1.6);
  });
  it('en stor blöt droppe rinner ner på lodrät duk men ligger kvar på plan', () => {
    const lowest = [0, 1].map((steep) => {
      const s = canvas(steep);
      s.splash({ x: 0, y: 0.03, u: 0, v: 0, n: 3, size: 0.0035, mix: drop(110000, 110000) });
      const start = box(s).low, before = sum(s.film);
      const total = (): number => { let n = 0; for (let i = RED; i < s.paint.length; i += CHANNELS) n += s.paint[i]!; return n; };
      const red = total();
      for (let t = 0; t < 3; t += dt) s.update(dt);
      expect(before).toBeGreaterThan(0);
      expect(Math.abs(total() - red) / red).toBeLessThan(1e-3);
      return start - box(s).low;
    });
    expect(lowest[0]).toBeLessThan(3);
    expect(lowest[1]).toBeGreaterThan(20);
  });
});
