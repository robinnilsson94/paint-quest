import { Group, Matrix4, Quaternion, Vector3, type WebGLRenderer } from 'three';
import { Brush, BRUSHES, Cup, MAX_PRESS } from './paint/brush';
import { BrushView } from './scene/brushView';
import { CUP, JAR } from './scene/layout';
import type { Studio } from './scene/studio';
import type { SurfaceView } from './scene/surfaceView';

/** Djupare bakom ytan än så räknas penseln som att den är på andra sidan. */
const BEHIND = 0.09;

const inverse = new Matrix4(), local = new Matrix4(), world = new Matrix4();
const position = new Vector3(), quaternion = new Quaternion(), normal = new Vector3(), tip = new Vector3();
const ONE = new Vector3(1, 1, 1);

export interface Feel { contact: number; speed: number; water: number }

/** Håller i penslarna och avgör vad den aktiva penseln rör: duk, palett eller vatten. */
export class Painter {
  readonly brushes = BRUSHES.map((spec) => new Brush(spec));
  readonly views = this.brushes.map((brush) => new BrushView(brush));
  readonly cup = new Cup();
  /** Vad målaren ska känna i handen. */
  readonly feel: Feel = { contact: 0, speed: 0, water: 0 };
  active = 3;
  held = false;
  private readonly tipBefore = new Vector3();
  private tracking = false;
  private lift = 0;
  private stir = 0;

  constructor(private readonly studio: Studio, private readonly renderer: WebGLRenderer) {
    this.putBack();
  }

  get brush(): Brush { return this.brushes[this.active]!; }
  get view(): BrushView { return this.views[this.active]!; }

  select(index: number): void {
    const next = (index + this.brushes.length) % this.brushes.length;
    if (next === this.active) return;
    this.brush.lift();
    this.active = next;
    this.tracking = false;
    this.putBack();
  }

  hold(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    this.tracking = false;
    this.brush.lift();
    this.putBack();
  }

  /** Närmaste pensel i burken, om punkten är nära nog. */
  inJar(point: Vector3): number | null {
    let best = 0.05, found: number | null = null;
    this.views.forEach((view, i) => {
      if (i === this.active && this.held) return;
      // Avståndet till skaftet, från burkens kant och upp till borsten.
      for (let t = 0; t <= 0.12; t += 0.02) {
        const d = view.group.localToWorld(tip.set(0, 0, t)).distanceTo(point);
        if (d < best) { best = d; found = i; }
      }
    });
    return found;
  }

  /** Flyttar penseln till handens läge. Hylsan stannar mot ytan även om handen går igenom. */
  move(at: Vector3, turn: Quaternion, dt: number): void {
    const { brush, view, studio, feel } = this;
    feel.contact = feel.speed = feel.water = 0;
    position.copy(at);
    let touched: SurfaceView | null = null;
    let height = 0;
    for (const surface of [studio.canvas, studio.palette]) {
      const mesh = surface.mesh;
      mesh.updateWorldMatrix(true, false);
      inverse.copy(mesh.matrixWorld).invert();
      local.compose(position, turn, ONE).premultiply(inverse);
      const e = local.elements;
      const { columns, rows, cell } = surface.surface;
      const length = brush.spec.length;
      const tipX = e[12]! - e[8]! * length, tipY = e[13]! - e[9]! * length, tipZ = e[14]! - e[10]! * length;
      const margin = brush.spec.width / 2;
      const inside = Math.abs(tipX) < (columns * cell) / 2 + margin && Math.abs(tipY) < (rows * cell) / 2 + margin;
      // Borsten måste komma framifrån.
      if (!inside || tipZ > 0.006 || tipZ < -BEHIND || e[10]! < 0.05) continue;
      const wanted = surface.surface.heightAt(tipX, tipY) * 0.8;
      this.lift += (wanted - this.lift) * Math.min(1, dt * 30);
      height = surface === studio.palette ? this.lift : 0;
      // Hylsan kan inte komma närmare än de hoptryckta stråna tillåter.
      const nearest = e[10]! * length - length * MAX_PRESS + height;
      const push = Math.max(0, Math.max(nearest, 0.003) - e[14]!);
      if (push > 0) {
        normal.setFromMatrixColumn(mesh.matrixWorld, 2);
        position.addScaledVector(normal, push);
      }
      const m = [e[0]!, e[1]!, e[2]!, e[4]!, e[5]!, e[6]!, e[8]!, e[9]!, e[10]!];
      brush.stroke(surface.surface, { x: e[12]!, y: e[13]!, z: e[14]! + push - height, m });
      if (brush.pressure > 0) touched = surface;
      break;
    }
    if (!touched) brush.lift();
    view.group.position.copy(position);
    view.group.quaternion.copy(turn);
    view.group.updateMatrixWorld(true);

    tip.set(0, 0, -brush.spec.length * 0.6).applyMatrix4(view.group.matrixWorld);
    const speed = this.tracking && dt > 0 ? tip.distanceTo(this.tipBefore) / dt : 0;
    this.tipBefore.copy(tip);
    this.tracking = true;
    if (touched) {
      feel.contact = brush.pressure;
      feel.speed = brush.travelled / Math.max(dt, 1e-3);
    } else {
      studio.cup.worldToLocal(tip);
      if (Math.hypot(tip.x, tip.z) < CUP.radius && tip.y > -0.02 && tip.y < CUP.water) {
        this.stir += (speed - this.stir) * Math.min(1, dt * 12);
        brush.wash(dt, this.stir, this.cup);
        feel.water = Math.min(1, this.stir * 2.5);
      } else {
        this.stir = 0;
        brush.drain(dt);
      }
    }
    view.update(dt, touched && { matrix: touched.mesh.matrixWorld, height }, Math.min(0.1, speed * 0.1));
  }

  /** Allt som sker oavsett om penseln används. */
  update(dt: number): void {
    const { studio } = this;
    studio.canvas.surface.update(dt, null);
    const busy = this.held ? studio.palette.mesh.worldToLocal(tip.copy(this.tipBefore)) : null;
    studio.palette.surface.update(dt, busy && Math.abs(busy.z) < 0.05 ? busy : null);
    studio.canvas.update(this.renderer);
    studio.palette.update(this.renderer);
    studio.updateCup(this.cup, dt, this.stir);
  }

  /** Ny duk och rent vatten. Penslarna behåller sin färg. */
  renew(): void {
    this.studio.canvas.surface.clear();
    this.cup.clear();
  }

  private putBack(): void {
    this.views.forEach((view, i) => {
      if (this.held && i === this.active) {
        this.studio.scene.add(view.group);
        return;
      }
      const jar: Group = this.studio.jar;
      jar.add(view.group);
      // Skaftet i burken och borsten upp, lutad mot kanten.
      const angle = i * 1.257 + 0.5;
      const lean = 0.2;
      world.makeRotationX(Math.PI / 2);
      quaternion.setFromRotationMatrix(world);
      view.group.quaternion.setFromAxisAngle(normal.set(Math.sin(angle), 0, -Math.cos(angle)), lean).multiply(quaternion);
      const above = 0.055 + BRUSHES[i]!.width * 0.4;
      const reach = JAR.radius * 0.72 + above * Math.sin(lean) * 0.55;
      view.group.position.set(Math.cos(angle) * reach, JAR.height + above, Math.sin(angle) * reach);
      view.group.updateMatrixWorld(true);
      view.update(1, null);
    });
  }
}
