import { CHANNELS, filmColor, fromSrgb, medium, toSrgb, WATER } from './pigments';

export interface Rect { x0: number; y0: number; x1: number; y1: number }

/** En klick färg, som när den nyss tryckts ur tuben. */
export interface Blob { pigment: number; x: number; y: number; radius: number; height: number }

/** En droppe som träffar ytan. Fart längs ytan (u, v) och in i den (n) i m/s, storlek i meter, `mix` i färg per duk-ruta. */
export interface Splash { x: number; y: number; u: number; v: number; n: number; size: number; mix: ArrayLike<number> }
/** Färg som rinner nerför ytan i en rännil. */
interface Run { x: number; y: number; half: number; wait: number; pace: number }

interface Options {
  /** Storlek i meter. */
  width: number;
  height: number;
  /** Rutornas sida i meter. */
  cell: number;
  /** Underlagets färg, linjär RGB, för en ruta. */
  ground?(x: number, y: number, out: Float64Array): void;
  /** Ytan är bara ett genomskinligt lager ovanpå ett föremål. Då blir alfa täckning i stället för strävhet. */
  clear?: boolean;
  /** Underlagets struktur 0..1 (1 = trådens topp) och dess höjd i µm. */
  tooth?(x: number, y: number): number;
  toothHeight?: number;
  toothRoughness: number;
  /** Hur mycket strukturen förstärks i ljuset. */
  emboss?: number;
  /** Vad alfakanalen i normalkartan motsvarar, µm. */
  reliefMax: number;
  /** Om färgen torkar. Paletten hålls fuktig så att färgen där går att använda hela tiden. */
  dries?: boolean;
}

/** En målning som den sparas: färg (RGBA, sRGB) och färgens tjocklek i µm. Rad 0 är nederst. */
export interface Snapshot { columns: number; rows: number; color: Uint8Array<ArrayBuffer>; height: Uint16Array<ArrayBuffer> }

/** Så många rutor får torka per bild, så att det inte hackar när mycket torkar samtidigt. */
const DRY_CELLS = 2500;

const EVAPORATION_ROWS = 12;
/** Vatten rinner i block om så här många rutor, och så här många block hinns med per bild. */
const TILE = 32;
const TILES_PER_FRAME = 8;
/** Så brant kan en färgklump stå innan den sjunker ihop. */
const SLOPE = 0.5;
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
  /** För genomskinliga lager: samma färg sedd mot vitt. Skillnaden mot svart ger täckningen. */
  private readonly bright: Float32Array | null;
  private readonly gloss: Uint8Array;
  /** När rutan senast målades, enligt `clock`. */
  readonly touched: Float32Array;
  clock = 0;
  /** Räknas upp när någon målar, så att det går att se om något är osparat. */
  edits = 0;
  private readonly dry: Float32Array;
  private readonly weave: Float32Array;
  private dirty: Rect[] = [];
  private evaporating = 0;
  private drying = 0;
  private hasWater = false;
  /** Blocken där vatten kan rinna, i den ordning de ska räknas. */
  private flowing = new Map<number, number>();
  private runs: Run[] = [];
  private slumping: (Rect & { left: number }) | null = null;
  /** Hur mycket ytan lutar: 1 = lodrät, 0 = ligger ner. */
  steepness = 0;

  constructor(private readonly options: Options, private readonly blobs: readonly Blob[] = []) {
    this.cell = options.cell;
    this.columns = Math.round(options.width / options.cell);
    this.rows = Math.round(options.height / options.cell);
    const n = this.columns * this.rows;
    this.paint = new Float32Array(n * CHANNELS);
    this.film = new Float32Array(n);
    this.tooth = new Float32Array(n).fill(1);
    this.relief = new Float32Array(n);
    this.touched = new Float32Array(n);
    this.dry = new Float32Array(n);
    this.ground = new Float32Array(n * 3);
    this.color = new Uint8Array(n * 4);
    this.normal = new Uint8Array(n * 4);
    this.gloss = new Uint8Array(n);
    this.bright = options.clear ? new Float32Array(n * 3) : null;
    this.weave = options.dries ? new Float32Array(n).fill(1) : this.tooth;
    if (options.tooth) this.texture(options.tooth);
    this.clear();
  }

  /** Byter underlagets struktur, till exempel från duk till papper. Syns efter `clear`. */
  texture(tooth: (x: number, y: number) => number): void {
    for (let y = 0, i = 0; y < this.rows; y++) for (let x = 0; x < this.columns; x++, i++) this.weave[i] = tooth(x, y);
  }

  clear(): void {
    this.paint.fill(0);
    this.film.fill(0);
    this.dry.fill(0);
    if (this.weave !== this.tooth) this.tooth.set(this.weave);
    if (!this.options.ground) this.ground.fill(0);
    else for (let y = 0, i = 0; y < this.rows; y++) {
      for (let x = 0; x < this.columns; x++, i++) {
        this.options.ground?.(x, y, rgb);
        this.ground.set(rgb, i * 3);
      }
    }
    this.bright?.fill(1);
    this.gloss.fill(0);
    this.flowing.clear();
    this.slumping = null;
    this.runs = [];
    this.hasWater = false;
    this.used.fill(false);
    for (const blob of this.blobs) this.lay(blob);
    this.touch(0, 0, this.columns - 1, this.rows - 1);
  }

  touch(x0: number, y0: number, x1: number, y1: number): void {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0);
    x1 = Math.min(this.columns - 1, x1); y1 = Math.min(this.rows - 1, y1);
    if (x1 < x0 || y1 < y0) return;
    // Områden långt ifrån varandra hålls isär. Annars räknas allt mellan penseln och det som torkar om.
    const area = (x1 - x0 + 1) * (y1 - y0 + 1);
    let nearest: Rect | undefined, least = Infinity;
    for (const d of this.dirty) {
      const ux0 = Math.min(d.x0, x0), uy0 = Math.min(d.y0, y0), ux1 = Math.max(d.x1, x1), uy1 = Math.max(d.y1, y1);
      const both = (ux1 - ux0 + 1) * (uy1 - uy0 + 1), own = (d.x1 - d.x0 + 1) * (d.y1 - d.y0 + 1);
      if (both - own < least) { least = both - own; nearest = d; }
      if (both > 1.3 * (area + own) + 2000) continue;
      d.x0 = ux0; d.y0 = uy0; d.x1 = ux1; d.y1 = uy1;
      return;
    }
    if (nearest && this.dirty.length >= 12) {
      nearest.x0 = Math.min(nearest.x0, x0); nearest.y0 = Math.min(nearest.y0, y0);
      nearest.x1 = Math.max(nearest.x1, x1); nearest.y1 = Math.max(nearest.y1, y1);
    } else this.dirty.push({ x0, y0, x1, y1 });
  }

  /** Det finns vatten i rutan, så att den kan dunsta och rinna. */
  wet(x: number, y: number): void {
    this.hasWater = true;
    if (!medium.flows) return;
    const tile = (y / TILE | 0) * 4096 + (x / TILE | 0);
    if (!this.flowing.has(tile)) this.flowing.set(tile, this.clock);
  }

  /** Färgytans höjd över underlaget i meter, vid en punkt i ytans egna koordinater. */
  heightAt(x: number, y: number): number {
    const cx = Math.floor(x / this.cell + this.columns / 2), cy = Math.floor(y / this.cell + this.rows / 2);
    if (cx < 0 || cy < 0 || cx >= this.columns || cy >= this.rows) return 0;
    return this.film[cy * this.columns + cx]! * 1e-6;
  }

  /** Allt som händer med färgen av sig själv: vatten rinner och dunstar, klumpar sjunker ihop, färg torkar. */
  update(dt: number): void {
    this.clock += dt;
    if (this.slumping) this.slump(dt);
    if (this.runs.length) this.run(dt);
    if (this.flowing.size) this.flow();
    if (this.hasWater) this.evaporate(dt);
    if (this.options.dries) this.harden(DRY_CELLS);
  }

  /** Torkar allt på en gång, till exempel före byte av färgtyp. */
  bake(): void {
    if (!this.options.dries) return;
    this.drying = 0;
    this.harden(Infinity, true);
    this.runs = [];
    this.flowing.clear();
  }

  /** Räknar om bilden där något ändrats och returnerar områdena. */
  compose(): Rect[] {
    const areas = this.dirty;
    if (!areas.length) return areas;
    this.dirty = [];
    return areas.map((area) => this.composeArea(area));
  }

  private composeArea(d: Rect): Rect {
    const { columns, rows, film, dry, weave, relief, paint, ground, bright, gloss, color, normal } = this;
    const toothHeight = this.options.toothHeight ?? 0, level = medium.flows ? 0.85 : 0;
    for (let y = d.y0; y <= d.y1; y++) {
      for (let x = d.x0, i = y * columns + x; x <= d.x1; x++, i++) {
        // Vatten lägger sig plant, så det syns inte som struktur.
        const h = film[i]! + dry[i]! - level * paint[i * CHANNELS + WATER]!;
        relief[i] = h + (weave[i]! * toothHeight) / (1 + h / 60);
      }
    }
    // Normalen beror på grannarna, så området växer med en ruta.
    const x0 = Math.max(0, d.x0 - 1), y0 = Math.max(0, d.y0 - 1);
    const x1 = Math.min(columns - 1, d.x1 + 1), y1 = Math.min(rows - 1, d.y1 + 1);
    // Åsarna förstärks lite, annars försvinner de i headsetets upplösning.
    const slope = (this.options.emboss ?? 1) / (2 * this.cell * 1e6);
    const { reliefMax, toothRoughness } = this.options;
    const { wetRoughness } = medium;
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
        if (bright) { this.veil(i, h); continue; }
        if (h > 0.05) filmColor(paint, i * CHANNELS, ground[i * 3]!, ground[i * 3 + 1]!, ground[i * 3 + 2]!, rgb);
        else { rgb[0] = ground[i * 3]!; rgb[1] = ground[i * 3 + 1]!; rgb[2] = ground[i * 3 + 2]!; }
        color[o] = toSrgb(rgb[0]!);
        color[o + 1] = toSrgb(rgb[1]!);
        color[o + 2] = toSrgb(rgb[2]!);
        // Tjock våt färg blänker, tunn färg är matt som duken.
        const wetness = h / (h + 45), d = dry[i]!;
        const under = d > 0 ? toothRoughness + ((gloss[i]! / 255 - toothRoughness) * d) / (d + 20) : toothRoughness;
        color[o + 3] = 255 * (under + (wetRoughness - under) * wetness);
      }
    }
    return { x0, y0, x1, y1 };
  }

  /** Färg som fått vara i fred torkar: den blir en del av underlaget och går inte längre att blanda med. */
  private harden(budget: number, now = false): void {
    const { columns, rows, paint, film, dry, ground, bright, gloss, tooth, touched, clock } = this;
    const { dryBase, dryPerMicron, dryMax, flows } = medium;
    const matte = medium.dryRoughness * 255;
    const end = now ? rows : Math.min(rows, this.drying + EVAPORATION_ROWS);
    let y = this.drying;
    for (; y < end && budget > 0; y++) {
      let x0 = columns, x1 = -1;
      for (let x = 0, i = y * columns; x < columns; x++, i++) {
        const h = film[i]!;
        if (h <= 0) continue;
        // Lite olika fort överallt, så att det torkar fläckvis som på riktigt.
        const o = i * CHANNELS, g = i * 3;
        if (!now) {
          const time = Math.min(dryMax, dryBase + h * dryPerMicron) + ((x * 7919 + y * 104729) % 97) * 0.1;
          if (clock - touched[i]! < time || (flows && paint[o + WATER]! > 0.5)) continue;
        }
        filmColor(paint, o, ground[g]!, ground[g + 1]!, ground[g + 2]!, rgb);
        ground[g] = rgb[0]!; ground[g + 1] = rgb[1]!; ground[g + 2] = rgb[2]!;
        if (bright) {
          filmColor(paint, o, bright[g]!, bright[g + 1]!, bright[g + 2]!, rgb);
          bright[g] = rgb[0]!; bright[g + 1] = rgb[1]!; bright[g + 2] = rgb[2]!;
        }
        gloss[i] = matte;
        const solid = h - paint[o + WATER]!;
        dry[i] = dry[i]! + solid;
        tooth[i] = 1 - (1 - tooth[i]!) * Math.exp(-solid / 80);
        paint.fill(0, o, o + CHANNELS);
        film[i] = 0;
        budget--;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
      this.touch(x0, y, x1, y);
    }
    this.drying = y >= rows ? 0 : y;
  }

  /** Målningen som den ser ut nu. */
  snapshot(): Snapshot {
    // Områdena ligger kvar som ändrade, så att de också når skärmen.
    for (const area of this.dirty) this.composeArea(area);
    const height = new Uint16Array(this.film.length);
    for (let i = 0; i < height.length; i++) height[i] = Math.min(65535, Math.ceil(this.film[i]! + this.dry[i]!));
    return { columns: this.columns, rows: this.rows, color: this.color.slice(), height };
  }

  /** Lägger upp en sparad målning. Den är torr. */
  restore({ columns, rows, color, height }: Snapshot): void {
    if (columns !== this.columns || rows !== this.rows) throw new Error('Målningen har fel storlek');
    this.clear();
    for (let i = 0; i < height.length; i++) {
      const h = height[i]!;
      if (!h) continue;
      for (let c = 0; c < 3; c++) this.ground[i * 3 + c] = fromSrgb[color[i * 4 + c]!]!;
      this.dry[i] = h;
      this.gloss[i] = 0.6 * 255;
      this.tooth[i] = 1 - (1 - this.weave[i]!) * Math.exp(-h / 80);
    }
  }

  private evaporate(dt: number): void {
    const { columns, rows, paint, film } = this;
    // En remsa i taget. Varje rad får hela tiden som gått sedan sist.
    const keep = Math.exp((-dt * (rows / EVAPORATION_ROWS)) / medium.evaporation);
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

  /** Färg och täckning för ett genomskinligt lager, räknat ur hur det ser ut mot svart och mot vitt. */
  private veil(i: number, h: number): void {
    const { ground, paint, color } = this;
    const bright = this.bright!, g = i * 3, o = i * 4;
    let r0 = ground[g]!, g0 = ground[g + 1]!, b0 = ground[g + 2]!, r1 = bright[g]!, g1 = bright[g + 1]!, b1 = bright[g + 2]!;
    if (h > 0.05) {
      filmColor(paint, i * CHANNELS, r0, g0, b0, rgb);
      r0 = rgb[0]!; g0 = rgb[1]!; b0 = rgb[2]!;
      filmColor(paint, i * CHANNELS, r1, g1, b1, rgb);
      r1 = rgb[0]!; g1 = rgb[1]!; b1 = rgb[2]!;
    }
    const cover = 1 - (r1 - r0 + g1 - g0 + b1 - b0) / 3;
    if (cover > 0.004) {
      color[o] = toSrgb(r0 / cover); color[o + 1] = toSrgb(g0 / cover); color[o + 2] = toSrgb(b0 / cover);
    }
    color[o + 3] = 255 * Math.min(1, cover);
  }

  /** Lägger en klick färg på en gång. */
  lay({ pigment, x, y, radius, height }: Blob): void {
    const { columns, rows, cell, paint, film } = this;
    const cx = x / cell + columns / 2, cy = y / cell + rows / 2, r = radius / cell;
    for (let row = Math.max(0, Math.floor(cy - r)); row <= Math.min(rows - 1, cy + r); row++) {
      for (let column = Math.max(0, Math.floor(cx - r)); column <= Math.min(columns - 1, cx + r); column++) {
        const dx = (column - cx) / r, dy = (row - cy) / r;
        const angle = Math.atan2(dy, dx);
        // Lite ojämn kant och en virvel.
        const d = Math.hypot(dx, dy) * (1.08 + 0.07 * Math.sin(angle * 3 + pigment) + 0.04 * Math.sin(angle * 5));
        if (d >= 1) continue;
        const i = row * columns + column;
        const amount = height * (1 - d * d) ** 0.8 * (1 + 0.12 * Math.sin(d * 11 - angle + pigment));
        paint[i * CHANNELS + pigment] = paint[i * CHANNELS + pigment]! + amount;
        film[i] = film[i]! + amount;
        this.touched[i] = this.clock;
      }
    }
    this.used[pigment] = true;
    this.touch(cx - r | 0, cy - r | 0, cx + r | 0, cy + r | 0);
  }

  /** Trycker ut färg ur en tub. `amount` är µm gånger rutor. */
  pour(x: number, y: number, pigment: number, amount: number): void {
    const { columns, rows, cell, paint, film } = this;
    const cx = Math.floor(x / cell + columns / 2), cy = Math.floor(y / cell + rows / 2);
    const r = Math.max(1, Math.round(0.0032 / cell));
    let weights = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) weights += Math.max(0, 1 - (dx * dx + dy * dy) / (r * r + 1));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const weight = Math.max(0, 1 - (dx * dx + dy * dy) / (r * r + 1)), px = cx + dx, py = cy + dy;
        if (!weight || px < 1 || py < 1 || px >= columns - 1 || py >= rows - 1) continue;
        const i = py * columns + px, share = (amount * weight) / weights;
        paint[i * CHANNELS + pigment] = paint[i * CHANNELS + pigment]! + share;
        film[i] = film[i]! + share;
        this.touched[i] = this.clock;
      }
    }
    this.used[pigment] = true;
    this.edits++;
    // Klumpen flyter ut en stund efter att man släppt.
    const reach = Math.round(0.022 / cell);
    const s = this.slumping;
    this.slumping = {
      x0: Math.min(s?.x0 ?? columns, cx - reach), y0: Math.min(s?.y0 ?? rows, cy - reach),
      x1: Math.max(s?.x1 ?? 0, cx + reach), y1: Math.max(s?.y1 ?? 0, cy + reach), left: 0.8,
    };
    this.touch(cx - r, cy - r, cx + r, cy + r);
  }

  /**
   * En droppe slår i ytan. Hur långt den plattas ut beror på fart och seghet, och träffar den snett blir fläcken
   * avlång i färdriktningen. Hårda träffar kastar ut små stänk framför sig.
   */
  splash({ x, y, u, v, n, size, mix }: Splash): void {
    let total = 0;
    for (let c = 0; c < CHANNELS; c++) total += mix[c]!;
    if (total <= 0) return;
    const speed = Math.max(0.3, Math.hypot(u, v, n)), water = mix[WATER]! / total;
    // Seghet i Pa·s: från tubfärg till nästan vatten. Vattenfärgerna är lösare från början.
    const viscosity = (medium.flows ? 0.05 : 1.2) * Math.exp(-7 * water) + 0.001;
    const weber = (1000 * speed * speed * size) / 0.05, ohnesorge = viscosity / Math.sqrt(1000 * 0.05 * size);
    const spread = Math.min(4.5, Math.max(1.25, 0.61 * (weber / ohnesorge) ** 0.166));
    // Sinus för träffvinkeln: 1 = rakt på.
    const angle = Math.min(1, Math.max(0.22, n / speed)), along = Math.hypot(u, v);
    const cos = along > 0.01 ? u / along : 1, sin = along > 0.01 ? v / along : 0;
    const width = size * spread * (0.6 + 0.4 * angle), length = width / angle;
    const force = Math.min(1, Math.max(0, weber * angle * angle - 60) / 700) * Math.min(1, 0.12 / ohnesorge);
    const specks = Math.round(force * 7 * Math.random() + (angle < 0.6 ? 1.5 * Math.random() : 0));
    const shed = specks * 0.025;
    // Kvantiteterna är per ruta på duken. Andra ytor har större rutor.
    const scale = (0.4 / 1280) ** 2 / this.cell ** 2;
    this.stain(x, y, length / 2, width / 2, cos, sin, mix, scale * (1 - shed), angle);
    for (let i = 0; i < specks; i++) {
      const way = (Math.random() - 0.5) * (angle < 0.7 ? 1.1 : 6.28), far = (length / 2) * (1.15 + 1.6 * Math.random());
      const c = cos * Math.cos(way) - sin * Math.sin(way), s = sin * Math.cos(way) + cos * Math.sin(way);
      const r = width * (0.04 + 0.06 * Math.random());
      this.stain(x + c * far, y + s * far, r * 1.5, r, c, s, mix, scale * 0.025, 1);
    }
    this.edits++;
    // På en lodrät yta orkar en stor lös droppe inte sitta kvar. Vattenfärgerna rinner av sig själva.
    const height = (total * scale * this.cell ** 2) / (Math.PI * 0.25 * width * length);
    if (!medium.flows && this.steepness > 0.5 && water > 0.3 && height > 80 && width > 0.0026) {
      this.runs.push({
        x: Math.floor(x / this.cell + this.columns / 2), y: Math.floor(y / this.cell + this.rows / 2),
        half: Math.max(1, Math.round((width / this.cell) * 0.12)), wait: 0, pace: 0.02 + 0.05 * water * Math.random(),
      });
    }
  }

  /** Lägger en fläck med halvaxlarna `a` och `b` (meter), vriden längs (cos, sin). Fördelar exakt `mix * scale`. */
  private stain(x: number, y: number, a: number, b: number, cos: number, sin: number, mix: ArrayLike<number>, scale: number, angle: number): void {
    const { columns, rows, cell, paint, film } = this;
    const cx = x / cell + columns / 2 - 0.5, cy = y / cell + rows / 2 - 0.5;
    const ra = Math.max(0.6, a / cell), rb = Math.max(0.6, b / cell), reach = Math.ceil(Math.max(ra, rb) * 1.25 + 1);
    const p1 = Math.random() * 6.28, p2 = Math.random() * 6.28, p3 = Math.random() * 6.28, rough = rb > 2 ? 1 : 0;
    const x0 = Math.max(1, Math.floor(cx - reach)), x1 = Math.min(columns - 2, Math.ceil(cx + reach));
    const y0 = Math.max(1, Math.floor(cy - reach)), y1 = Math.min(rows - 2, Math.ceil(cy + reach));
    if (x1 < x0 || y1 < y0) return;
    let weights = 0;
    const span = x1 - x0 + 1, shape = new Float32Array(span * (y1 - y0 + 1));
    for (let py = y0, k = 0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++, k++) {
        const dx = px - cx, dy = py - cy;
        const s = (dx * cos + dy * sin) / ra;
        // En sned träff ger en droppform som smalnar av framåt.
        const t = (dy * cos - dx * sin) / (rb * (1 - 0.55 * (1 - angle) * Math.max(-0.4, s)));
        const way = Math.atan2(t, s);
        const edge = 1 + rough * (0.05 * Math.sin(3 * way + p1) + 0.045 * Math.sin(7 * way + p2) + 0.03 * Math.sin(13 * way + p3));
        const d = Math.hypot(s, t) / edge;
        const cover = Math.min(1, Math.max(0, (1 - d) * rb + 0.5));
        // Droppen är lite tjockare i kanten, dit vätskan trycktes ut.
        weights += shape[k] = cover * (0.75 + 0.45 * Math.exp(-(((d - 0.78) / 0.16) ** 2)));
      }
    }
    if (weights <= 0) return;
    for (let py = y0, k = 0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++, k++) {
        const share = (shape[k]! / weights) * scale;
        if (!share) continue;
        const i = py * columns + px;
        let added = 0;
        for (let c = 0; c < CHANNELS; c++) {
          const m = mix[c]! * share;
          paint[i * CHANNELS + c] = paint[i * CHANNELS + c]! + m;
          added += m;
        }
        film[i] = film[i]! + added;
        this.touched[i] = this.clock;
        if (paint[i * CHANNELS + WATER]! > 0.5) this.wet(px, py);
      }
    }
    for (let c = 0; c < CHANNELS; c++) if (mix[c]! > 0) this.used[c] = true;
    this.touch(x0, y0, x1, y1);
  }

  /** Rännilarna tar med sig det mesta av färgen neråt och lämnar ett tunt spår. */
  private run(dt: number): void {
    const { columns, film } = this, channels = this.present();
    this.runs = this.runs.filter((run) => {
      const top = run.y;
      run.wait += (run.pace * dt) / this.cell;
      let alive = true;
      for (; run.wait >= 1 && alive; run.wait--) {
        if (run.y < 3) { alive = false; break; }
        // Rännilen vinglar lite.
        if (Math.random() < 0.06) run.x += Math.random() < 0.5 ? -1 : 1;
        if (run.x - run.half < 2 || run.x + run.half > columns - 3) { alive = false; break; }
        let most = 0;
        for (let k = -run.half; k <= run.half; k++) {
          const i = run.y * columns + run.x + k, h = film[i]!;
          if (h > most) most = h;
          if (h < 12) continue;
          this.shift(i, i - columns, 0.96 * (1 - 6 / h), 0.97 * (1 - 6 / h), channels);
          this.touched[i - columns] = this.clock;
        }
        run.y--;
        // Farten avtar när droppen tunnas ut.
        run.pace *= 0.997;
        if (most < 22) alive = false;
      }
      if (run.y !== top) this.touch(run.x - run.half - 3, run.y - 1, run.x + run.half + 3, top + 1);
      return alive;
    });
  }

  /** Vilka pigment som kan finnas på ytan, som en lista. */
  private present(): number[] {
    const list: number[] = [];
    for (let c = 0; c < CHANNELS; c++) if (this.used[c]) list.push(c);
    return list;
  }

  /** Flyttar en andel av rutans färg till en annan ruta. */
  private shift(from: number, to: number, share: number, waterShare: number, channels: readonly number[]): void {
    const { paint, film } = this;
    const a = from * CHANNELS, b = to * CHANNELS;
    let moved = 0;
    for (const c of channels) {
      const m = paint[a + c]! * (c === WATER ? waterShare : share);
      paint[a + c] = paint[a + c]! - m;
      paint[b + c] = paint[b + c]! + m;
      moved += m;
    }
    film[from] = Math.max(0, film[from]! - moved);
    film[to] = film[to]! + moved;
  }

  private slump(dt: number): void {
    const area = this.slumping!;
    const { columns, rows, cell, film } = this;
    const channels = this.present(), steepest = cell * 1e6 * SLOPE;
    const x0 = Math.max(1, area.x0), x1 = Math.min(columns - 2, area.x1), y0 = Math.max(1, area.y0), y1 = Math.min(rows - 2, area.y1);
    for (let pass = 0; pass < 4; pass++) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0, i = y * columns + x; x <= x1; x++, i++) {
          const h = film[i]!;
          if (h < steepest) continue;
          for (const j of [i + 1, i - 1, i + columns, i - columns]) {
            const over = film[i]! - film[j]! - steepest;
            if (over <= 0) continue;
            const share = (over * 0.22) / film[i]!;
            this.shift(i, j, share, share, channels);
            this.touched[j] = this.clock;
          }
        }
      }
    }
    this.touch(x0, y0, x1, y1);
    area.left -= dt;
    if (area.left <= 0) this.slumping = null;
  }

  /**
   * Vattnet rinner dit det är lägre, neråt om ytan lutar, och tar med sig pigment. Torrt papper håller emot,
   * så våta fläckar får skarpa kanter medan vått i vått flyter ihop. Pigment samlas längs kanten när det torkar.
   */
  private flow(): void {
    const { columns, rows, paint, film, tooth, touched, clock } = this;
    const channels = this.present(), across = Math.ceil(columns / TILE), down = Math.ceil(rows / TILE);
    let left = TILES_PER_FRAME;
    for (const [tile] of this.flowing) {
      if (left-- <= 0) break;
      this.flowing.delete(tile);
      const tx = tile % 4096, ty = (tile / 4096) | 0;
      const x0 = Math.max(1, tx * TILE), x1 = Math.min(columns - 2, tx * TILE + TILE - 1);
      const y0 = Math.max(1, ty * TILE), y1 = Math.min(rows - 2, ty * TILE + TILE - 1);
      let wet = false, edgeX = 0, edgeY = 0;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0, i = y * columns + x; x <= x1; x++, i++) {
          for (let k = 0; k < 2; k++) {
            const j = k ? i + columns : i + 1;
            const wi = paint[i * CHANNELS + WATER]!, wj = paint[j * CHANNELS + WATER]!;
            if (wi < 0.6 && wj < 0.6) continue;
            wet = true;
            let slope = film[i]! - film[j]!;
            // Tyngdkraften märks först när det är riktigt blött. Då bildas rinningar.
            if (k) slope -= this.steepness * Math.max(0, Math.min(film[i]!, film[j]! + 60) - 55) * 0.9 + (film[j]! > 70 ? this.steepness * (film[j]! - 70) : 0);
            const from = slope > 0 ? i : j, to = slope > 0 ? j : i;
            const water = slope > 0 ? wi : wj;
            if (water < 0.6) continue;
            slope = Math.abs(slope);
            let rate = 0.2;
            if (film[to]! < 1) {
              if (water < 16 + 34 * (1 - tooth[to]!)) {
                // Kanten: pigmentet inifrån dras hit och blir en mörkare rand.
                const inner = from - (to - from);
                if (inner >= 0 && inner < film.length && paint[inner * CHANNELS + WATER]! > 0.6) this.shift(inner, from, 0.03, 0, channels);
                continue;
              }
              rate = 0.07;
            }
            const share = Math.min(0.2, (slope * rate) / (film[from]! + 1));
            if (share > 1e-3) {
              this.shift(from, to, share * 0.85, share, channels);
              touched[to] = clock;
              if (x === x1 && !k) edgeX = 1;
              if (y === y1 && k) edgeY = 1;
            }
            if (wi > 0.6 && wj > 0.6) this.mingle(i, j, channels);
          }
        }
      }
      if (!wet) continue;
      this.flowing.set(tile, clock);
      if (edgeX && tx + 1 < across && !this.flowing.has(tile + 1)) this.flowing.set(tile + 1, clock);
      if (edgeY && ty + 1 < down && !this.flowing.has(tile + 4096)) this.flowing.set(tile + 4096, clock);
      // Nästa block åt vänster och nedåt äger paren över sin egen kant och måste också räknas.
      if (tx > 0 && !this.flowing.has(tile - 1) && this.damp(x0, y0, y1, true)) this.flowing.set(tile - 1, clock);
      if (ty > 0 && !this.flowing.has(tile - 4096) && this.damp(y0, x0, x1, false)) this.flowing.set(tile - 4096, clock);
      this.touch(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
    }
  }

  private damp(fixed: number, from: number, to: number, column: boolean): boolean {
    for (let v = from; v <= to; v++) {
      const i = column ? v * this.columns + fixed : fixed * this.columns + v;
      if (this.paint[i * CHANNELS + WATER]! > 8) return true;
    }
    return false;
  }

  /** Pigment i två våta rutor blandas långsamt utan att vattnet flyttar sig. */
  private mingle(i: number, j: number, channels: readonly number[]): void {
    const { paint, film, tooth } = this;
    // Kornen sjunker ner i papprets gropar. Det ger akvarellens korniga yta.
    const sink = (tooth[i]! - tooth[j]!) * 0.09;
    let moved = 0;
    for (const c of channels) {
      if (c === WATER) continue;
      const a = paint[i * CHANNELS + c]!, b = paint[j * CHANNELS + c]!;
      const m = (a - b) * 0.05 + sink * (sink > 0 ? a : b);
      if (m === 0) continue;
      paint[i * CHANNELS + c] = paint[i * CHANNELS + c]! - m;
      paint[j * CHANNELS + c] = paint[j * CHANNELS + c]! + m;
      moved += m;
    }
    film[i] = Math.max(0, film[i]! - moved);
    film[j] = Math.max(0, film[j]! + moved);
  }
}
