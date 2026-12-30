import { Matrix4, Quaternion, Vector3, type WebGLRenderer } from 'three';
import { Brush, BRUSHES, Cup, MAX_PRESS } from './paint/brush';
import { MEDIUMS, type MediumId } from './paint/medium';
import { medium, useMedium } from './paint/pigments';
import { BrushView } from './scene/brushView';
import { CUP, JAR } from './scene/layout';
import type { Paintable } from './scene/paintable';
import type { Studio } from './scene/studio';
import { Spatter, Swing } from './spatter';
import { Tube } from './scene/tube';

const inverse = new Matrix4(), local = new Matrix4();
const position = new Vector3(), quaternion = new Quaternion(), normal = new Vector3(), tip = new Vector3(), inCup = new Vector3();
const ONE = new Vector3(1, 1, 1);
const UPRIGHT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);

/** Så mycket färg kommer ur en tub: µm höjd gånger m² per sekund. */
const FLOW = 1.7;

/** En pensel med allt som hör till hur den används just nu. */
export class BrushItem {
  readonly brush: Brush;
  readonly view: BrushView;
  where: 'jar' | 'held' | 'loose' = 'jar';
  /** Vad som ska kännas i handen. */
  readonly feel = { contact: 0, speed: 0, water: 0, spatter: 0 };
  readonly swing = new Swing();
  on: Paintable | null = null;
  lift = 0;
  stir = 0;
  lastX = 0;
  readonly tipBefore = new Vector3();
  tracking = false;

  constructor(readonly index: number) {
    this.brush = new Brush(BRUSHES[index]!);
    this.view = new BrushView(this.brush);
  }

  rest(): void {
    this.brush.lift();
    this.on = null;
    this.tracking = false;
    this.stir = this.feel.contact = this.feel.speed = this.feel.water = this.feel.spatter = 0;
    this.swing.reset();
  }
}

/** Penslar, tuber och vatten, och vad de gör med ytorna de rör. */
export class Painter {
  readonly items = BRUSHES.map((_, i) => new BrushItem(i));
  readonly tubes = [0, 1, 2, 3, 4, 5, 6, 7].map((pigment) => new Tube(pigment));
  readonly cup = new Cup();
  readonly spatter: Spatter;

  constructor(private readonly studio: Studio, private readonly renderer: WebGLRenderer) {
    this.spatter = new Spatter(studio, this.cup);
    for (const item of this.items) this.store(item);
  }

  get painting(): boolean { return this.items.some(({ feel }) => feel.contact > 0); }

  /** Ställer penseln i burken, med borsten upp och skaftet lutat mot kanten. */
  store(item: BrushItem): void {
    const { group } = item.view, i = item.index;
    item.where = 'jar';
    item.rest();
    this.studio.props.jar.group.add(group);
    const angle = i * 1.257 + 0.5, lean = 0.2;
    group.quaternion.setFromAxisAngle(normal.set(Math.sin(angle), 0, -Math.cos(angle)), lean).multiply(UPRIGHT);
    const above = 0.055 + BRUSHES[i]!.width * 0.4;
    const reach = JAR.radius * 0.72 + above * Math.sin(lean) * 0.55;
    group.position.set(Math.cos(angle) * reach, JAR.height + above, Math.sin(angle) * reach);
    group.updateMatrixWorld(true);
    item.view.update(1, null);
  }

  take(item: BrushItem): void {
    item.where = 'held';
    item.rest();
    this.studio.scene.add(item.view.group);
  }

  /** Flyttar penseln till handens läge. Hylsan stannar mot ytan även om handen går igenom. `flings`: om snabba svep skvätter. */
  move(item: BrushItem, at: Vector3, turn: Quaternion, dt: number, flings = true): void {
    const { brush, view, feel } = item, { spec } = brush, { length } = spec;
    feel.contact = feel.speed = feel.water = 0;
    position.copy(at);
    tip.set(0, 0, -length).applyQuaternion(turn).add(at);

    const surface = this.surfaceAt(item, tip, turn);
    if (surface !== item.on) { brush.lift(); item.lift = 0; }
    item.on = surface;
    let height = 0;
    if (surface) {
      const paint = surface.surface();
      this.toLocal(surface, position, turn);
      const e = local.elements;
      const tipX = e[12]! - e[8]! * length, tipY = e[13]! - e[9]! * length;
      item.lift += (Math.max(0, paint.heightAt(tipX, tipY) * 0.8 - 0.0004) - item.lift) * Math.min(1, dt * 30);
      height = item.lift;
      // Hylsan kan inte komma närmare än de hoptryckta stråna tillåter.
      const nearest = e[10]! * length - length * MAX_PRESS + height;
      const push = Math.max(0, Math.max(nearest, 0.003) - e[14]!);
      if (push > 0) position.addScaledVector(normal.setFromMatrixColumn(surface.frame, 2), push);
      // Runt en cylinder hoppar x ett helt varv på baksidan.
      if (Math.abs(e[12]! - item.lastX) > surface.width / 2) brush.lift();
      item.lastX = e[12]!;
      const m = [e[0]!, e[1]!, e[2]!, e[4]!, e[5]!, e[6]!, e[8]!, e[9]!, e[10]!];
      brush.stroke(paint, { x: e[12]!, y: e[13]!, z: e[14]! + push - height, m });
    }
    const touching = surface !== null && brush.pressure > 0;
    const dipped = this.inWater(tip);
    if (flings) feel.spatter = this.spatter.fling(item.swing, brush, tip, turn, !touching && !dipped, dt);
    view.group.position.copy(position);
    view.group.quaternion.copy(turn);
    view.group.updateMatrixWorld(true);

    tip.set(0, 0, -length * 0.6).applyMatrix4(view.group.matrixWorld);
    const speed = item.tracking && dt > 0 ? tip.distanceTo(item.tipBefore) / dt : 0;
    item.tipBefore.copy(tip);
    item.tracking = true;
    if (touching) {
      feel.contact = brush.pressure;
      feel.speed = brush.travelled / Math.max(dt, 1e-3);
    } else if (this.inWater(tip)) {
      item.stir += (speed - item.stir) * Math.min(1, dt * 12);
      brush.wash(dt, item.stir, this.cup);
      feel.water = Math.min(1, item.stir * 2.5);
    } else {
      item.stir = 0;
      brush.drain(dt);
    }
    view.update(dt, touching ? { matrix: surface.frame, height } : null, Math.min(0.1, speed * 0.1));
  }

  /** Trycker ut färg där tubens mynning är. Falskt om det inte finns något under den. */
  squeeze(tube: Tube, dt: number): boolean {
    tube.squeeze(true, dt);
    const { group } = tube;
    group.updateWorldMatrix(true, false);
    tip.set(0, 0, Tube.NOZZLE).applyMatrix4(group.matrixWorld);
    group.getWorldQuaternion(quaternion);
    let best: Paintable | null = null, bestX = 0, bestY = 0, nearest = 0.035;
    for (const paintable of this.studio.paintables) {
      if (!paintable.near(tip, 0)) continue;
      this.toLocal(paintable, tip, quaternion);
      const e = local.elements;
      if (e[10]! < 0.1 || Math.abs(e[14]!) > nearest || !within(paintable, e[12]!, e[13]!, 0)) continue;
      best = paintable; bestX = e[12]!; bestY = e[13]!; nearest = Math.abs(e[14]!);
    }
    if (!best) return false;
    const surface = best.surface();
    surface.pour(bestX, bestY, tube.pigment, (FLOW * dt) / surface.cell ** 2);
    return true;
  }

  /** Allt som sker oavsett om penslarna används. */
  update(dt: number): void {
    this.spatter.update(dt);
    this.studio.update(dt, this.renderer);
    let stir = 0;
    for (const item of this.items) stir = Math.max(stir, item.stir);
    this.studio.updateCup(this.cup, dt, stir);
  }

  /** Byter färgtyp. Det som redan är målat torkar och ligger kvar, penslar och palett blir rena. */
  use(id: MediumId): void {
    if (medium.id === id) return;
    for (const { view } of this.studio.paintables) view?.surface.bake();
    this.spatter.clear();
    useMedium(MEDIUMS[id]);
    for (const { brush, view, where } of this.items) {
      brush.lift();
      brush.clean();
      if (where !== 'held') view.update(1, null);
    }
    this.studio.palette.surface.clear();
  }

  private inWater(point: Vector3): boolean {
    this.studio.props.cup.group.worldToLocal(inCup.copy(point));
    return Math.hypot(inCup.x, inCup.z) < CUP.radius && inCup.y > 0 && inCup.y < CUP.water;
  }

  private toLocal(paintable: Paintable, at: Vector3, turn: Quaternion): void {
    local.compose(at, turn, ONE).premultiply(inverse.copy(paintable.frame).invert());
  }

  /** Ytan penseln rör. Den förra behålls så länge det går, annars väljs den som borsten nådde först. */
  private surfaceAt(item: BrushItem, point: Vector3, turn: Quaternion): Paintable | null {
    const { spec } = item.brush, margin = spec.width / 2;
    let best: Paintable | null = null, deepest = Infinity;
    for (const paintable of this.studio.paintables) {
      if (!paintable.near(point, margin)) continue;
      this.toLocal(paintable, point, turn);
      const e = local.elements;
      // Borsten måste komma framifrån.
      if (e[10]! < 0.05 || e[14]! > 0.006 || e[14]! < -paintable.depth || !within(paintable, e[12]!, e[13]!, margin)) continue;
      if (paintable === item.on) { best = paintable; break; }
      if (e[14]! < deepest) { deepest = e[14]!; best = paintable; }
    }
    // `near` räknar om planet, så det måste gälla den valda ytan när vi är klara.
    best?.near(point, margin);
    return best;
  }
}

const within = (p: Paintable, x: number, y: number, margin: number): boolean => Math.abs(x) < p.width / 2 + margin && Math.abs(y) < p.height / 2 + margin;
