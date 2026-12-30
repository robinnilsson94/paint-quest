import { CHANNELS, medium, WATER } from './pigments';
import type { PaintSurface } from './surface';

export interface BrushSpec {
  name: string;
  shape: 'round' | 'flat';
  /** Bredd och tjocklek vid hylsan, meter. */
  width: number;
  thickness: number;
  /** Borstens längd, meter. */
  length: number;
}

export const BRUSHES: readonly BrushSpec[] = [
  { name: 'Rund 3 mm', shape: 'round', width: 0.003, thickness: 0.003, length: 0.013 },
  { name: 'Rund 6 mm', shape: 'round', width: 0.006, thickness: 0.006, length: 0.02 },
  { name: 'Flat 12 mm', shape: 'flat', width: 0.012, thickness: 0.0035, length: 0.017 },
  { name: 'Flat 22 mm', shape: 'flat', width: 0.022, thickness: 0.0045, length: 0.022 },
  { name: 'Flat 38 mm', shape: 'flat', width: 0.038, thickness: 0.006, length: 0.028 },
];

/** Avstånd mellan stråna. Den bredaste penseln har glesare strån så att den inte blir tyngst att räkna. */
const spacing = (width: number): number => (width > 0.03 ? 0.00054 : 0.0004);

// Mängder per strå, i µm gånger ruta. Spetsen byter färg med duken, förrådet matar spetsen långsamt.
// Uppdelningen gör att penseln blir smutsig direkt i spetsen men först efter en stund rakt igenom.
const TIP = 1000;
const STORE = 42000;
const DEPOSIT = 0.042;
const PICKUP = 0.12;
const PICKUP_MAX = 420;
const PLOW = 0.05;
const FEED = 0.12;
const MIX = 0.012;
/** Så långt kan stråna tryckas ihop innan hylsan tar emot. */
export const MAX_PRESS = 0.62;

/** Hylsans läge i ytans koordinater: x, y i ytan och z ut från den. Matrisens kolumner är bredd, tjocklek, skaft. */
export interface LocalPose { x: number; y: number; z: number; m: ArrayLike<number> }

const hash = (i: number): number => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };

export class Brush {
  readonly count: number;
  /** Stråets fäste i hylsan (bredd, tjocklek) i meter, längd, samt läge -1..1 i bredd och tjocklek. */
  readonly root: Float32Array;
  readonly lengths: Float32Array;
  readonly across: Float32Array;
  /** Stråspetsarna på ytan, i ytans koordinater. */
  readonly tips: Float32Array;
  readonly touching: Uint8Array;
  readonly tip: Float32Array;
  readonly store: Float32Array;
  /** Hur hårt penseln trycks, 0..1, och hur långt den dragits senast. För vibration och bild. */
  pressure = 0;
  travelled = 0;
  /** Hur mycket färg varje strå lämnar. Ojämnheten ger åsarna i ett penseldrag. */
  private readonly flow: Float32Array;
  /** Pigmenten som finns på penseln eller ytan just nu. Övriga hoppas över, det sparar mest tid. */
  private channels: number[] = [];
  private readonly tipSum: Float32Array;
  private readonly storeSum: Float32Array;
  private previous: { x: number; y: number; z: number; m: number[] } | null = null;
  private velocityX = 0;
  private velocityY = 0;
  private surface: PaintSurface | null = null;

  constructor(readonly spec: BrushSpec) {
    const places: [number, number][] = [];
    if (spec.shape === 'flat') {
      const columns = Math.round(spec.width / spacing(spec.width));
      for (let row = 0; row < 4; row++) {
        for (let i = 0; i < columns; i++) {
          const n = places.length;
          places.push([((i + 0.5 + (hash(n) - 0.5) * 0.9) / columns) * 2 - 1, ((row + 0.5 + (hash(n + 999) - 0.5) * 0.8) / 4) * 2 - 1]);
        }
      }
    } else {
      const n = Math.round((Math.PI * (spec.width / 2) ** 2) / spacing(spec.width) ** 2);
      for (let i = 0; i < n; i++) {
        const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996;
        places.push([r * Math.cos(a), r * Math.sin(a)]);
      }
    }
    this.count = places.length;
    this.root = new Float32Array(this.count * 2);
    this.across = new Float32Array(this.count * 2);
    this.lengths = new Float32Array(this.count);
    places.forEach(([u, v], i) => {
      this.across.set([u, v], i * 2);
      this.root.set([(u * spec.width) / 2, (v * spec.thickness) / 2], i * 2);
      const rounding = spec.shape === 'round' ? 0.3 * (u * u + v * v) : 0.05 * u ** 4 + 0.06 * v * v;
      this.lengths[i] = spec.length * (1 - rounding - 0.07 * hash(i + 77));
    });
    this.flow = Float32Array.from(this.lengths, (_, i) => {
      // Grova stråk som är lika för alla rader, plus varje strås egen variation.
      const lane = Math.round((this.across[i * 2]! * spec.width) / 2 / 0.0008);
      return (0.45 + 1.1 * hash(lane + 311)) * (0.75 + 0.5 * hash(i + 41));
    });
    this.tips = new Float32Array(this.count * 2);
    this.touching = new Uint8Array(this.count);
    this.tip = new Float32Array(this.count * CHANNELS);
    this.store = new Float32Array(this.count * CHANNELS);
    this.tipSum = new Float32Array(this.count);
    this.storeSum = new Float32Array(this.count);
  }

  /** Hur mycket stråspetsarna samlas: runda penslar går ihop till en udd. */
  gather(pressure: number): [number, number] {
    const open = Math.min(1, pressure * 1.7);
    return this.spec.shape === 'round'
      ? [0.12 + 1.05 * open, 0.12 + 1.05 * open]
      : [0.97 + 0.12 * open, 0.35 + 0.75 * open];
  }

  /** Lyfter penseln från ytan. */
  lift(): void {
    this.previous = null;
    this.surface = null;
    this.velocityX = this.velocityY = 0;
    this.touching.fill(0);
    this.pressure = 0;
    this.travelled = 0;
  }

  /** Drar penseln till ett nytt läge över ytan och låter stråna byta färg med den. */
  stroke(surface: PaintSurface, pose: LocalPose): void {
    if (this.surface !== surface) this.lift();
    this.surface = surface;
    this.channels = this.present(surface);
    const from = this.previous ?? { x: pose.x, y: pose.y, z: pose.z, m: Array.from(pose.m) };
    const dx = pose.x - from.x, dy = pose.y - from.y;
    const distance = Math.hypot(dx, dy, pose.z - from.z);
    const steps = Math.min(24, Math.max(1, Math.ceil(distance / (surface.cell * 3))));
    const m = new Array<number>(9);
    this.travelled = 0;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      // Hermitekurva mellan mätpunkterna, annars blir snabba bågar kantiga.
      const h1 = t * t * (3 - 2 * t), h2 = t * (1 - t) * (1 - t), h3 = t * t * (t - 1);
      const x = from.x + dx * h1 + this.velocityX * h2 + dx * h3;
      const y = from.y + dy * h1 + this.velocityY * h2 + dy * h3;
      for (let i = 0; i < 9; i++) m[i] = from.m[i]! + (pose.m[i]! - from.m[i]!) * t;
      this.step(surface, x, y, from.z + (pose.z - from.z) * t, m);
    }
    this.velocityX = dx; this.velocityY = dy;
    this.previous = { x: pose.x, y: pose.y, z: pose.z, m: Array.from(pose.m) };
    this.blendNeighbours();
  }

  private present(surface: PaintSurface): number[] {
    const found: number[] = [];
    for (let c = 0; c < CHANNELS; c++) {
      let on = surface.used[c]!;
      for (let i = c; !on && i < this.store.length; i += CHANNELS) on = this.store[i]! > 0 || this.tip[i]! > 0;
      surface.used[c] = on;
      if (on) found.push(c);
    }
    return found;
  }

  private step(surface: PaintSurface, x: number, y: number, z: number, m: readonly number[]): void {
    const { root, lengths, tips, touching, across, spec, count } = this;
    // Skaftet pekar bakåt, så stråna går åt motsatt håll.
    const ax = -m[6]!, ay = -m[7]!, az = -m[8]!;
    const press = Math.min(1, Math.max(0, (-az * spec.length - z) / (spec.length * MAX_PRESS)));
    this.pressure = press;
    const [gu, gv] = this.gather(press);
    let moved = 0;
    for (let i = 0; i < count; i++) {
      const u = root[i * 2]!, v = root[i * 2 + 1]!, length = lengths[i]!;
      const rootX = x + m[0]! * u + m[3]! * v, rootY = y + m[1]! * u + m[4]! * v, rootZ = z + m[2]! * u + m[5]! * v;
      const freeX = x + m[0]! * u * gu + m[3]! * v * gv + ax * length;
      const freeY = y + m[1]! * u * gu + m[4]! * v * gv + ay * length;
      const depth = -(z + m[2]! * u * gu + m[5]! * v * gv + az * length);
      if (depth <= 0) { touching[i] = 0; continue; }
      let px = tips[i * 2]!, py = tips[i * 2 + 1]!;
      if (!touching[i]) {
        touching[i] = 1;
        px = freeX; py = freeY;
      }
      const oldX = px, oldY = py;
      // Friktion: spetsen ligger kvar tills stråets fjädring drar med den. Då släpar borsten efter handen.
      let ex = freeX - px, ey = freeY - py;
      const pull = Math.hypot(ex, ey), slack = Math.min(0.45 * length, 0.15 * length + depth * 0.7);
      if (pull > slack) { px += ex * (1 - slack / pull); py += ey * (1 - slack / pull); }
      // Ett strå kan inte bli längre än det är.
      ex = px - rootX; ey = py - rootY;
      const reach = Math.sqrt(Math.max(1e-10, length * length - rootZ * rootZ)), far = Math.hypot(ex, ey);
      if (far > reach) { px = rootX + (ex * reach) / far; py = rootY + (ey * reach) / far; }
      tips[i * 2] = px; tips[i * 2 + 1] = py;
      moved += Math.hypot(px - oldX, py - oldY);
      const contact = Math.min(1, 0.25 + depth / (0.3 * spec.length));
      this.drag(surface, i, oldX, oldY, px, py, contact, across[i * 2]!);
    }
    this.travelled += moved / count;
  }

  /** Ett strå dras över ytan. Allt som lämnar strået hamnar på ytan och tvärtom. */
  private drag(surface: PaintSurface, i: number, x0: number, y0: number, x1: number, y1: number, contact: number, side: number): void {
    const { tip, store, tipSum, storeSum, channels } = this;
    const active = channels.length, share = DEPOSIT * this.flow[i]! * (medium.flows ? 1.9 : 1);
    const { columns, rows, cell, paint, film, tooth, touched, clock } = surface;
    let cx = x0 / cell + columns / 2 - 0.5, cy = y0 / cell + rows / 2 - 0.5;
    const dx = (x1 - x0) / cell, dy = (y1 - y0) / cell, distance = Math.hypot(dx, dy);
    // Även en stilla pensel byter lite färg.
    const steps = Math.max(1, Math.ceil(distance));
    const amount = Math.max(0.04, distance / steps);
    const stepX = dx / steps, stepY = dy / steps;
    // Stråna plogar upp åsar: ytterst utåt, annars åt slumpvis håll.
    const outward = Math.abs(side) > 0.75 ? Math.sign(side) : hash(i + 5) > 0.5 ? 1 : -1;
    const plowX = distance > 0.2 ? Math.round((-dy / distance) * outward) : 0;
    const plowY = distance > 0.2 ? Math.round((dx / distance) * outward) : 0;
    const base = i * CHANNELS;
    let minX = columns, minY = rows, maxX = -1, maxY = -1;

    for (let s = 0; s < steps; s++) {
      cx += stepX; cy += stepY;
      const ix = Math.floor(cx), iy = Math.floor(cy);
      if (ix < 1 || iy < 1 || ix >= columns - 2 || iy >= rows - 2) continue;
      const fx = cx - ix, fy = cy - iy;
      if (ix - 1 < minX) minX = ix - 1;
      if (iy - 1 < minY) minY = iy - 1;
      if (ix + 2 > maxX) maxX = ix + 2;
      if (iy + 2 > maxY) maxY = iy + 2;

      // Förrådet matar spetsen, eller tar emot överskott när penseln doppas.
      const full = storeSum[i]! / STORE;
      const wanted = TIP * Math.sqrt(full);
      let flow = (wanted - tipSum[i]!) * FEED * amount;
      flow = flow > 0 ? Math.min(flow, storeSum[i]!) : Math.max(flow * 5 * Math.max(0, 1 - full), -tipSum[i]! * 0.5);
      const swap = MIX * amount;
      const fromStore = storeSum[i]! > 1e-6 ? (Math.max(0, flow) + swap * Math.min(tipSum[i]!, storeSum[i]!)) / storeSum[i]! : 0;
      const fromTip = tipSum[i]! > 1e-6 ? (Math.max(0, -flow) + swap * Math.min(tipSum[i]!, storeSum[i]!)) / tipSum[i]! : 0;
      let tipTotal = 0, storeTotal = 0;
      for (let k = 0; k < active; k++) {
        const c = channels[k]!, a = tip[base + c]!, b = store[base + c]!;
        const out = Math.min(1, fromTip) * a, back = Math.min(1, fromStore) * b;
        tipTotal += tip[base + c] = a - out + back;
        storeTotal += store[base + c] = b - back + out;
      }
      storeSum[i] = storeTotal;

      const load = Math.min(1, tipTotal / TIP);
      // Torr akvarellfärg fastnar knappt på en torr pensel. Vattnet löser upp den.
      const solve = medium.dryPickup + (1 - medium.dryPickup) * Math.min(1, (tip[base + WATER]! / (tipTotal + 1)) * 4);
      const room = Math.max(0, 1 - tipTotal / (TIP * 3.5));
      for (let corner = 0; corner < 4; corner++) {
        const ox = corner & 1, oy = corner >> 1;
        const weight = (ox ? fx : 1 - fx) * (oy ? fy : 1 - fy);
        if (weight < 0.03) continue;
        const at = (iy + oy) * columns + ix + ox;
        const h = film[at]!;
        // En torr pensel når bara dukens trådtoppar, en mättad fyller även groparna.
        const reach = 0.12 + 0.5 * contact + 0.95 * load + h / 90;
        const grip = Math.min(1, Math.max(0, (tooth[at]! - 1 + reach) * 4)) * weight * contact * amount;
        if (grip <= 0) continue;
        const o = at * CHANNELS;
        const lifted = h > 1e-4 ? Math.min(PICKUP * h, PICKUP_MAX) * grip * room * solve / h : 0;
        const left = share * grip * (h > 1200 ? Math.max(0, 1 - (h - 1200) / 600) : 1);
        const plowed = h > 15 && (plowX || plowY) ? PLOW * grip : 0;
        const side = (at + plowY * columns + plowX) * CHANNELS;
        let filmTotal = 0, sideTotal = 0;
        tipTotal = 0;
        for (let k = 0; k < active; k++) {
          const c = channels[k]!, onCanvas = paint[o + c]!, onTip = tip[base + c]!;
          const up = onCanvas * lifted, down = onTip * left, away = onCanvas * plowed;
          filmTotal += paint[o + c] = onCanvas - up - away + down;
          tipTotal += tip[base + c] = onTip + up - down;
          if (plowed) sideTotal += paint[side + c] = paint[side + c]! + away;
        }
        film[at] = filmTotal;
        touched[at] = clock;
        if (plowed) { film[side / CHANNELS] = sideTotal; touched[side / CHANNELS] = clock; }
        if (paint[o + WATER]! > 0.5) surface.wet(ix + ox, iy + oy);
      }
      tipSum[i] = tipTotal;
    }
    if (maxX < 0) return;
    surface.touch(minX, minY, maxX, maxY);
    surface.edits++;
  }

  /** Inne i borsten rinner färgen långsamt ihop mellan stråna. */
  private blendNeighbours(): void {
    const rate = Math.min(0.12, this.travelled * 3);
    if (rate < 1e-4) return;
    const { store, storeSum, count } = this;
    for (let i = 0; i < count - 1; i++) {
      let a = 0, b = 0;
      for (let c = 0; c < CHANNELS; c++) {
        const p = i * CHANNELS + c, q = p + CHANNELS;
        const move = (store[p]! - store[q]!) * rate;
        a += store[p] = store[p]! - move;
        b += store[q] = store[q]! + move;
      }
      storeSum[i] = a; storeSum[i + 1] = b;
    }
  }

  /** Sköljer penseln. Pigmentet hamnar i `cup`. `stir` är farten i vattnet, m/s. */
  wash(dt: number, stir: number, cup: Cup): void {
    const rate = 0.35 + Math.min(9, stir * 28);
    const keep = Math.exp(-dt * rate);
    const soak = 1 - Math.exp(-dt * 6);
    for (let i = 0; i < this.count; i++) {
      let tipTotal = 0, storeTotal = 0;
      for (let c = 0; c < WATER; c++) {
        const o = i * CHANNELS + c;
        // Smutsigt vatten lämnar kvar lite av sin egen färg.
        const dirt = cup.pigment[c]! * 0.0025;
        const a = this.tip[o]!, b = this.store[o]!;
        const nextA = a > dirt * 0.03 ? Math.max(a * keep, dirt * 0.03) : a;
        const nextB = b > dirt ? Math.max(b * keep, dirt) : b;
        cup.pigment[c]! += ((a - nextA + b - nextB) / STORE) * (180 / Math.max(180, this.count));
        tipTotal += this.tip[o] = nextA;
        storeTotal += this.store[o] = nextB;
      }
      const w = i * CHANNELS + WATER;
      this.tip[w] = this.tip[w]! + (Math.max(0, TIP * 0.5 - tipTotal) - this.tip[w]!) * soak;
      this.store[w] = this.store[w]! + (Math.max(0, STORE * 0.35 - storeTotal) - this.store[w]!) * soak;
      this.tipSum[i] = tipTotal + this.tip[w]!;
      this.storeSum[i] = storeTotal + this.store[w]!;
    }
  }

  /** Färg som inte sitter fast mellan stråna, och hur stor del av den som är vatten. */
  loose(): { loose: number; wetness: number } {
    let total = 0, water = 0;
    for (let i = 0; i < this.count; i++) { total += this.storeSum[i]!; water += this.store[i * CHANNELS + WATER]!; }
    return { loose: Math.max(0, total - 0.08 * STORE * this.count), wetness: total > 0 ? water / total : 0 };
  }

  /** Tar en droppe ur strån som sitter bredvid varandra. Lägger färgen i `out` och returnerar hur mycket det blev. */
  shed(volume: number, out: Float64Array): number {
    let taken = 0;
    const start = Math.floor(Math.random() * this.count);
    for (let n = 0; n < this.count && taken < volume * 0.999; n++) {
      const i = (start + n) % this.count, sum = this.storeSum[i]!;
      const share = sum > 1 ? Math.min(0.3, (volume - taken) / sum) : 0;
      if (!share) continue;
      for (let c = 0; c < CHANNELS; c++) {
        const o = i * CHANNELS + c, m = this.store[o]! * share;
        this.store[o] = this.store[o]! - m;
        out[c] = out[c]! + m;
      }
      this.storeSum[i] = sum * (1 - share);
      taken += sum * share;
    }
    return taken;
  }

  /** Gör penseln ren och torr, till exempel vid byte av färgtyp. */
  clean(): void {
    for (const part of [this.tip, this.store, this.tipSum, this.storeSum]) part.fill(0);
  }

  /** Vattnet i borsten rinner av och dunstar när penseln är i luften. */
  drain(dt: number): void {
    const keep = Math.exp(-dt / (medium.flows ? 60 : 14));
    for (let i = 0; i < this.count; i++) {
      const w = i * CHANNELS + WATER;
      const a = this.tip[w]! * (1 - keep), b = this.store[w]! * (1 - keep);
      this.tip[w]! -= a; this.tipSum[i]! -= a;
      this.store[w]! -= b; this.storeSum[i]! -= b;
    }
  }

  /** Andel av borstens förråd som är pigment, 0..1. */
  get paintLoad(): number {
    let total = 0;
    for (let i = 0; i < this.store.length; i++) if (i % CHANNELS !== WATER) total += this.store[i]!;
    return total / (this.count * STORE);
  }
}

/** Pigmentet i vattenkoppen, i penselfyllningar per strå. */
export class Cup {
  readonly pigment = new Float64Array(WATER);
  clear(): void { this.pigment.fill(0); }
  /** En droppe färg som ramlar i vattnet. */
  catch(mix: ArrayLike<number>): void { for (let c = 0; c < WATER; c++) this.pigment[c] = this.pigment[c]! + mix[c]! / STORE; }
}
