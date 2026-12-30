import { describe, expect, it } from 'vitest';
import { Brush, BRUSHES, Cup, MAX_PRESS } from './brush';
import { CHANNELS, filmColor, PIGMENTS } from './pigments';
import { PaintSurface } from './surface';

const WHITE = 0, YELLOW = 1, RED = 2, BLUE = 5;
const DOWN = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const ground = (_x: number, _y: number, out: Float64Array): void => { out.fill(0.85); };
const plain = (blobs = [] as ConstructorParameters<typeof PaintSurface>[1]): PaintSurface =>
  new PaintSurface({ width: 0.12, height: 0.08, cell: 0.0004, ground, toothRoughness: 0.9, reliefMax: 6000 }, blobs);

function mix(...parts: [number, number][]): number[] {
  const paint = new Float32Array(CHANNELS);
  for (const [pigment, amount] of parts) paint[pigment] = amount;
  const out = new Float64Array(3);
  filmColor(paint, 0, 0.85, 0.85, 0.85, out);
  return [...out];
}
function drag(brush: Brush, surface: PaintSurface, x0: number, x1: number, y = 0, press = 0.5): void {
  const z = brush.spec.length * (1 - MAX_PRESS * press);
  brush.lift();
  for (let t = 0; t <= 1.001; t += 0.05) brush.stroke(surface, { x: x0 + (x1 - x0) * t, y, z, m: DOWN });
  brush.lift();
}
const sum = (a: ArrayLike<number>): number => Array.from(a).reduce((x, y) => x + y, 0);
const pigmentOnBrush = (b: Brush, p: number): number => {
  let n = 0;
  for (let i = p; i < b.store.length; i += CHANNELS) n += b.store[i]! + b.tip[i]!;
  return n;
};
function loaded(pigment: number): Brush {
  const brush = new Brush(BRUSHES[2]!);
  const pot = plain([{ pigment, x: 0, y: 0, radius: 0.03, height: 3500 }]);
  for (let i = 0; i < 6; i++) drag(brush, pot, -0.02, 0.02);
  return brush;
}

describe('pigment', () => {
  it('blått och gult blir grönt', () => {
    const [r, g, b] = mix([YELLOW, 150], [BLUE, 30]);
    expect(g).toBeGreaterThan(r! * 1.5);
    expect(g).toBeGreaterThan(b! * 1.5);
  });
  it('rött och gult blir orange', () => {
    const [r, g, b] = mix([YELLOW, 150], [RED, 50]);
    expect(r).toBeGreaterThan(g! * 2);
    expect(g).toBeGreaterThan(b! * 2);
  });
  it('tunn färg låter duken synas, tjock täcker', () => {
    expect(mix([7, 1])[0]).toBeGreaterThan(0.4);
    expect(mix([7, 200])[0]).toBeLessThan(0.02);
    expect(PIGMENTS).toHaveLength(8);
  });
});

describe('torkning', () => {
  const canvas = (): PaintSurface => new PaintSurface({ width: 0.12, height: 0.08, cell: 0.0004, ground, toothRoughness: 0.9, reliefMax: 6000, dries: true });
  const wait = (surface: PaintSurface, seconds: number): void => { for (let t = 0; t < seconds; t += 0.1) surface.update(0.1, null); };
  const center = (s: PaintSurface): number => ((s.rows / 2) * s.columns + s.columns / 2) * 4;

  it('färgen är våt först och torr efter någon minut, utan att ändra kulör', () => {
    const surface = canvas();
    drag(loaded(RED), surface, -0.04, 0.04);
    surface.compose();
    const before = [...surface.color.slice(center(surface), center(surface) + 3)];
    wait(surface, 30);
    expect(sum(surface.film)).toBeGreaterThan(0);
    wait(surface, 120);
    expect(sum(surface.film)).toBe(0);
    surface.compose();
    surface.color.slice(center(surface), center(surface) + 3).forEach((v, i) => expect(Math.abs(v - before[i]!)).toBeLessThan(3));
  });
  it('torr färg smutsar inte ner penseln', () => {
    const surface = canvas();
    drag(loaded(YELLOW), surface, -0.04, 0.04);
    wait(surface, 150);
    const brush = loaded(BLUE);
    drag(brush, surface, -0.04, 0.04);
    expect(pigmentOnBrush(brush, YELLOW)).toBe(0);
  });
  it('en sparad målning ser likadan ut när den öppnas', () => {
    const surface = canvas(), copy = canvas();
    drag(loaded(RED), surface, -0.04, 0.04);
    copy.restore(surface.snapshot());
    copy.compose(); surface.compose();
    let worst = 0;
    for (let i = 0; i < copy.color.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(copy.color[i]! - surface.color[i]!));
    expect(worst).toBeLessThan(4);
  });
  it('håller isär områden långt ifrån varandra', () => {
    const surface = canvas();
    surface.compose();
    surface.touch(0, 0, 20, 5);
    surface.touch(200, 150, 220, 160);
    expect(surface.compose()).toHaveLength(2);
  });
});

describe('pensel', () => {
  it('ingen färg försvinner eller uppstår när man målar', () => {
    const brush = loaded(RED), surface = plain();
    const before = sum(brush.tip) + sum(brush.store);
    expect(before).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) drag(brush, surface, -0.04, 0.04, i * 0.003);
    const after = sum(brush.tip) + sum(brush.store) + sum(surface.paint);
    expect(Math.abs(after / before - 1)).toBeLessThan(1e-3);
    expect(sum(surface.paint)).toBeGreaterThan(before * 0.01);
    expect(Math.abs(sum(surface.film) / sum(surface.paint) - 1)).toBeLessThan(1e-3);
  });
  it('hårdare tryck ger bredare streck med rund pensel', () => {
    const width = (press: number): number => {
      const brush = new Brush(BRUSHES[1]!), surface = plain();
      brush.store.forEach((_, i) => { if (i % CHANNELS === RED) brush.store[i] = 20000; });
      brush.wash(0, 0, new Cup());
      drag(brush, surface, -0.03, 0.03, 0, press);
      let n = 0;
      for (let y = 0; y < surface.rows; y++) if (surface.film[y * surface.columns + surface.columns / 2]! > 3) n++;
      return n * surface.cell;
    };
    expect(width(0.9)).toBeGreaterThan(width(0.2) * 1.8);
  });
  it('blir smutsig av våt färg och ren i vatten', () => {
    const surface = plain();
    for (let y = -4; y <= 4; y++) { const b = loaded(YELLOW); drag(b, surface, -0.04, 0.04, y * 0.006); }
    const brush = loaded(BLUE);
    expect(pigmentOnBrush(brush, YELLOW)).toBe(0);
    for (let i = 0; i < 4; i++) drag(brush, surface, -0.04, 0.04);
    expect(pigmentOnBrush(brush, YELLOW)).toBeGreaterThan(0);
    const cup = new Cup(), dirty = brush.paintLoad;
    for (let i = 0; i < 270; i++) brush.wash(1 / 90, 0.25, cup);
    expect(brush.paintLoad).toBeLessThan(dirty * 0.05);
    expect(cup.pigment[BLUE]).toBeGreaterThan(0);
    expect(cup.pigment[WHITE]).toBe(0);
  });
});
