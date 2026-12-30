import { CHANNELS, filmColor, toSrgb, WATER } from './pigments';

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** En klick färg som fylls på av sig själv när penseln är någon annanstans. */
export interface Blob { pigment: number; x: number; y: number; radius: number; height: number }

interface Options {
  /** Storlek i meter. */
  width: number;
  height: number;
  /** Rutornas sida i meter. */
  cell: number;
  /** Underlagets färg, linjär RGB, för en ruta. */
  ground(x: number, y: number, out: Float64Array): void;
  /** Underlagets struktur 0..1 (1 = trådens topp) och dess höjd i µm. */
  tooth?(x: number, y: number): number;
  toothHeight?: number;
  toothRoughness: number;
  /** Hur mycket strukturen förstärks i ljuset. */
  emboss?: number;
  /** Vad alfakanalen i normalkartan motsvarar, µm. */
  reliefMax: number;
}

const EVAPORATION_ROWS = 12;
const rgb = new Float64Array(3);

/** En yta med våt färg: duken eller paletten. Rad 0 är nederst. */
export class PaintSurface {
  readonly columns: number;
  readonly rows: number;
  readonly cell: number;
  /** µm av varje pigment och vatten per ruta. */
  readonly paint: Float32Array;
  readonly film: Float32Array;
  readonly tooth: Float32Array;
  /** Färg (sRGB) och strävhet i alfa. */
  readonly color: Uint8Array;
  /** Normal och relief i alfa. */
  readonly normal: Uint8Array;
  /** Vilka pigment som kan finnas på ytan. */
  readonly used: boolean[] = new Array<boolean>(CHANNELS).fill(false);
  private readonly relief: Float32Array;
  private readonly ground: Float32Array;
  private dirty: Rect | null = null;
  private evaporating = 0;
  private hasWater = false;
  private refill = 0;
  private readonly shapes: { cells: number[]; goals: Float32Array }[];
  private readonly settled: boolean[] = [];

  constructor(private readonly options: Options, readonly blobs: readonly Blob[] = []) {
    this.cell = options.cell;
    this.columns = Math.round(options.width / options.cell);
    this.rows = Math.round(options.height / options.cell);
    const n = this.columns * this.rows;
    this.paint = new Float32Array(n * CHANNELS);
    this.film = new Float32Array(n);
    this.tooth = new Float32Array(n).fill(1);
    this.relief = new Float32Array(n);
    this.ground = new Float32Array(n * 3);
    this.color = new Uint8Array(n * 4);
    this.normal = new Uint8Array(n * 4);
    for (let y = 0, i = 0; y < this.rows; y++) {
      for (let x = 0; x < this.columns; x++, i++) {
        if (options.tooth) this.tooth[i] = options.tooth(x, y);
        options.ground(x, y, rgb);
        this.ground.set(rgb, i * 3);
      }
    }
    this.shapes = blobs.map((blob) => blobShape(blob, this.columns, this.rows, this.cell));
    this.clear();
  }

  clear(): void {
    this.paint.fill(0);
    this.film.fill(0);
    this.hasWater = false;
    this.used.fill(false);
    for (const blob of this.blobs) this.used[blob.pigment] = true;
    this.blobs.forEach((_, i) => this.fillBlob(i, 1));
    this.touch(0, 0, this.columns - 1, this.rows - 1);
  }

  touch(x0: number, y0: number, x1: number, y1: number): void {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0);
    x1 = Math.min(this.columns - 1, x1); y1 = Math.min(this.rows - 1, y1);
    if (x1 < x0 || y1 < y0) return;
    const d = this.dirty;
    if (!d) this.dirty = { x0, y0, x1, y1 };
    else {
      d.x0 = Math.min(d.x0, x0); d.y0 = Math.min(d.y0, y0);
      d.x1 = Math.max(d.x1, x1); d.y1 = Math.max(d.y1, y1);
    }
  }

  wet(): void { this.hasWater = true; }

  /** Färgytans höjd över underlaget i meter, vid en punkt i ytans egna koordinater. */
  heightAt(x: number, y: number): number {
    const cx = Math.floor(x / this.cell + this.columns / 2), cy = Math.floor(y / this.cell + this.rows / 2);
    if (cx < 0 || cy < 0 || cx >= this.columns || cy >= this.rows) return 0;
    return this.film[cy * this.columns + cx]! * 1e-6;
  }

  /** Vatten dunstar och klickarna fylls på. `busy` är var penseln är, i ytans koordinater. */
  update(dt: number, busy: { x: number; y: number } | null): void {
    if (this.hasWater) this.evaporate(dt);
    if (!this.blobs.length) return;
    // Som att trycka ut mer ur tuben: klicken växer tillbaka och blir ren igen.
    if (busy) this.blobs.forEach((blob, i) => { if (Math.hypot(busy.x - blob.x, busy.y - blob.y) < blob.radius + 0.05) this.settled[i] = false; });
    this.refill = (this.refill + 1) % this.blobs.length;
    if (!this.settled[this.refill]) this.fillBlob(this.refill, 1 - Math.exp((-dt * this.blobs.length) / 0.8));
  }

  /** Räknar om bilden där något ändrats och returnerar området. */
  compose(): Rect | null {
    const d = this.dirty;
    if (!d) return null;
    this.dirty = null;
    const { columns, rows, film, tooth, relief, paint, ground, color, normal } = this;
    const toothHeight = this.options.toothHeight ?? 0;
    for (let y = d.y0; y <= d.y1; y++) {
      for (let x = d.x0, i = y * columns + x; x <= d.x1; x++, i++) {
        const h = film[i]!;
        relief[i] = h + (tooth[i]! * toothHeight) / (1 + h / 60);
      }
    }
    // Normalen beror på grannarna, så området växer med en ruta.
    const x0 = Math.max(0, d.x0 - 1), y0 = Math.max(0, d.y0 - 1);
    const x1 = Math.min(columns - 1, d.x1 + 1), y1 = Math.min(rows - 1, d.y1 + 1);
    // Åsarna förstärks lite, annars försvinner de i headsetets upplösning.
    const slope = (this.options.emboss ?? 1) / (2 * this.cell * 1e6);
    const { reliefMax, toothRoughness } = this.options;
    for (let y = y0; y <= y1; y++) {
      const up = y < rows - 1 ? columns : 0, down = y > 0 ? columns : 0;
      for (let x = x0, i = y * columns + x; x <= x1; x++, i++) {
        const dx = (relief[i + (x < columns - 1 ? 1 : 0)]! - relief[i - (x > 0 ? 1 : 0)]!) * slope;
        const dy = (relief[i + up]! - relief[i - down]!) * slope;
        const inverse = 127.5 / Math.sqrt(dx * dx + dy * dy + 1);
        const o = i * 4;
        normal[o] = 127.5 - dx * inverse;
        normal[o + 1] = 127.5 - dy * inverse;
        normal[o + 2] = 127.5 + inverse;
        normal[o + 3] = Math.min(255, (relief[i]! / reliefMax) * 255);
        const h = film[i]!;
        if (h > 0.05) filmColor(paint, i * CHANNELS, ground[i * 3]!, ground[i * 3 + 1]!, ground[i * 3 + 2]!, rgb);
        else { rgb[0] = ground[i * 3]!; rgb[1] = ground[i * 3 + 1]!; rgb[2] = ground[i * 3 + 2]!; }
        color[o] = toSrgb(rgb[0]!);
        color[o + 1] = toSrgb(rgb[1]!);
        color[o + 2] = toSrgb(rgb[2]!);
        // Tjock våt färg blänker, tunn färg är matt som duken.
        const wetness = h / (h + 45);
        color[o + 3] = 255 * (toothRoughness + (0.26 - toothRoughness) * wetness);
      }
    }
    return { x0, y0, x1, y1 };
  }

  private evaporate(dt: number): void {
    const { columns, rows, paint, film } = this;
    // En remsa i taget. Varje rad får hela tiden som gått sedan sist.
    const keep = Math.exp((-dt * (rows / EVAPORATION_ROWS)) / 25);
    const start = this.evaporating;
    const end = Math.min(rows, start + EVAPORATION_ROWS);
    let x0 = columns, x1 = -1;
    for (let y = start; y < end; y++) {
      for (let x = 0, i = y * columns; x < columns; x++, i++) {
        const w = i * CHANNELS + WATER;
        const water = paint[w]!;
        if (water <= 0) continue;
        const left = water < 0.5 ? 0 : water * keep;
        paint[w] = left;
        film[i] = Math.max(0, film[i]! - water + left);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
    this.touch(x0, start, x1, end - 1);
    this.evaporating = end >= rows ? 0 : end;
  }

  private fillBlob(index: number, amount: number): void {
    const { cells, goals } = this.shapes[index]!;
    const { paint, film, columns } = this;
    const pigment = this.blobs[index]!.pigment;
    let changed = false;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k]!;
      let total = 0;
      for (let c = 0; c < CHANNELS; c++) {
        const o = i * CHANNELS + c, goal = c === pigment ? goals[k]! : 0, old = paint[o]!;
        if (old !== goal) {
          const next = old + (goal - old) * amount;
          paint[o] = Math.abs(goal - next) < 0.5 ? goal : next;
          changed = true;
        }
        total += paint[o]!;
      }
      film[i] = total;
    }
    this.settled[index] = !changed;
    if (!changed) return;
    const first = cells[0]!, last = cells[cells.length - 1]!, half = Math.ceil(this.blobs[index]!.radius / this.cell);
    const cx = Math.round(this.blobs[index]!.x / this.cell + columns / 2);
    this.touch(cx - half, Math.floor(first / columns), cx + half, Math.floor(last / columns));
  }
}

/** Lite ojämn kant och en virvel, som en klick ur tuben. */
function blobShape(blob: Blob, columns: number, rows: number, cell: number): { cells: number[]; goals: Float32Array } {
  const cx = blob.x / cell + columns / 2, cy = blob.y / cell + rows / 2, r = blob.radius / cell;
  const cells: number[] = [], goals: number[] = [];
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(rows - 1, cy + r); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(columns - 1, cx + r); x++) {
      const dx = (x - cx) / r, dy = (y - cy) / r;
      const angle = Math.atan2(dy, dx);
      const d = Math.hypot(dx, dy) * (1.08 + 0.07 * Math.sin(angle * 3 + blob.pigment) + 0.04 * Math.sin(angle * 5));
      if (d >= 1) continue;
      cells.push(y * columns + x);
      goals.push(blob.height * (1 - d * d) ** 0.8 * (1 + 0.12 * Math.sin(d * 11 - angle + blob.pigment)));
    }
  }
  return { cells, goals: Float32Array.from(goals) };
}
