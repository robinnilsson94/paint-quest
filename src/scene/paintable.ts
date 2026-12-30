import { CylinderGeometry, Matrix4, Object3D, PlaneGeometry, Quaternion, Vector3, type WebGLRenderer } from 'three';
import { PaintSurface } from '../paint/surface';
import { SurfaceView } from './surfaceView';

const inverse = new Matrix4(), basis = new Matrix4();
const point = new Vector3(), across = new Vector3(), out = new Vector3();
const UP = new Vector3(0, 1, 0);
/** Lagret ligger en aning utanför föremålet så att det inte flimrar. */
const GAP = 0.00025;

type Shape =
  | { kind: 'plane'; width: number; height: number }
  /** Utsidan av en cylinder runt Y-axeln, med origo på halva höjden. */
  | { kind: 'cylinder'; radius: number; height: number };

/** Där något flygande träffar: läge på ytan, fart längs den (u, v) och in i den (n), och när mellan 0 och 1. */
export interface Hit { t: number; x: number; y: number; u: number; v: number; n: number }

interface Options {
  /** Om en punkt finns på föremålet, när det inte är en rektangel. */
  covers?(x: number, y: number): boolean;
  /** Rutornas sida, meter. */
  cell?: number;
  /** Så djupt bakom ytan som penseln fortfarande räknas som på den. */
  depth?: number;
  renderOrder?: number;
}

/**
 * Något som går att måla på. Duken och paletten har en egen yta från början. Allt annat får ett genomskinligt
 * färglager först när penseln rör det, eftersom varje lager tar minne.
 */
export class Paintable {
  readonly object = new Object3D();
  readonly depth: number;
  readonly width: number;
  readonly height: number;
  /** Ytans plan där penseln är nu: X längs ytan, Z rakt ut. För en cylinder är det tangentplanet. */
  readonly frame = new Matrix4();
  private layer: SurfaceView | null = null;
  private readonly inward = new Matrix4();
  private shown = 0;

  constructor(private readonly shape: Shape, private readonly options: Options = {}, main?: SurfaceView) {
    this.width = shape.kind === 'plane' ? shape.width : 2 * Math.PI * shape.radius;
    this.height = shape.height;
    this.depth = options.depth ?? 0.09;
    if (main) {
      this.layer = main;
      this.object.add(main.mesh);
    }
  }

  /** Finns bara om någon målat här. */
  get view(): SurfaceView | null { return this.layer; }

  /** Räknar fram `frame` för en punkt i rummet. Falskt om punkten är för långt bort för att röra ytan. */
  near(tip: Vector3, margin: number): boolean {
    const { shape, object, frame } = this;
    point.copy(tip).applyMatrix4(inverse.copy(object.matrixWorld).invert());
    if (Math.abs(point.y) > shape.height / 2 + margin) return false;
    if (shape.kind === 'plane') {
      if (Math.abs(point.x) > shape.width / 2 + margin || point.z > 0.05 || point.z < -this.depth) return false;
      frame.copy(object.matrixWorld);
      return true;
    }
    const reach = Math.hypot(point.x, point.z);
    if (reach > shape.radius + 0.05 || reach < shape.radius * 0.35) return false;
    const angle = Math.atan2(point.x, point.z);
    out.set(Math.sin(angle), 0, Math.cos(angle));
    across.set(Math.cos(angle), 0, -Math.sin(angle));
    basis.makeBasis(across, UP, out);
    // Origo flyttas så att x blir sträckan runt cylindern.
    basis.setPosition(out.multiplyScalar(shape.radius).addScaledVector(across, -angle * shape.radius));
    frame.copy(object.matrixWorld).multiply(basis);
    return true;
  }

  /** Förbereder `hit` för föremålets läge just nu. */
  aim(): void { this.inward.copy(this.object.matrixWorld).invert(); }

  /** Var en sträcka träffar utsidan. */
  hit(from: Vector3, to: Vector3, velocity: Vector3): Hit | null {
    const { shape, inward } = this;
    point.copy(from).applyMatrix4(inward);
    out.copy(to).applyMatrix4(inward);
    if (shape.kind === 'plane') {
      if (point.z < 0 || out.z >= 0) return null;
      const t = point.z / (point.z - out.z);
      const x = point.x + (out.x - point.x) * t, y = point.y + (out.y - point.y) * t;
      if (Math.abs(x) > shape.width / 2 || Math.abs(y) > shape.height / 2 || this.options.covers?.(x, y) === false) return null;
      across.copy(velocity).transformDirection(inward).multiplyScalar(velocity.length());
      return { t, x, y, u: across.x, v: across.y, n: -across.z };
    }
    const { radius } = shape, dx = out.x - point.x, dz = out.z - point.z;
    const a = dx * dx + dz * dz, b = point.x * dx + point.z * dz, c = point.x ** 2 + point.z ** 2 - radius ** 2;
    if (c < 0 || b >= 0 || a === 0 || b * b < a * c) return null;
    const t = (-b - Math.sqrt(b * b - a * c)) / a, y = point.y + (out.y - point.y) * t;
    if (t > 1 || Math.abs(y) > shape.height / 2) return null;
    const angle = Math.atan2(point.x + dx * t, point.z + dz * t), s = Math.sin(angle), k = Math.cos(angle);
    across.copy(velocity).transformDirection(inward).multiplyScalar(velocity.length());
    return { t, x: angle * radius, y, u: across.x * k - across.z * s, v: across.y, n: -(across.x * s + across.z * k) };
  }

  surface(): PaintSurface {
    if (this.layer) return this.layer.surface;
    const { shape, width, height } = this;
    const paint = new PaintSurface({
      width, height, cell: this.options.cell ?? 0.0008, clear: true, dries: true, toothRoughness: 0.4, reliefMax: 6000, emboss: 1.6,
    });
    const geometry = shape.kind === 'plane'
      ? new PlaneGeometry(width, height)
      : new CylinderGeometry(shape.radius + GAP, shape.radius + GAP, height, 48, 1, true, -Math.PI);
    this.layer = new SurfaceView(paint, geometry, 0, true);
    if (shape.kind === 'plane') this.layer.mesh.position.z = GAP;
    this.layer.mesh.renderOrder = this.options.renderOrder ?? 0;
    this.object.add(this.layer.mesh);
    this.layer.mesh.updateWorldMatrix(true, false);
    return paint;
  }

  update(dt: number, renderer: WebGLRenderer): void {
    if (!this.layer) return;
    // Hur brant ytan är avgör om blöt färg rinner neråt.
    this.layer.surface.steepness = Math.max(0, out.setFromMatrixColumn(this.object.matrixWorld, 1).normalize().y);
    this.layer.surface.update(dt);
    this.layer.update(renderer);
    // Ett lager som bara är förberett ritas några bilder, så att det är redo, och göms sedan tills någon målar.
    if (this.layer.clear) this.layer.mesh.visible = this.layer.surface.edits > 0 || this.shown++ < 3;
  }

  /** Tar bort färglagret. Gäller inte duken och paletten. */
  wipe(): void {
    if (!this.layer?.clear) return;
    this.layer.dispose();
    this.layer = null;
    this.shown = 0;
  }
}

const turn = new Quaternion();
/** De fyra långsidorna på en låda, som målbara ytor. Lådan är längst i X. */
export function boxSides(box: Object3D, length: number, width: number, depth: number): Paintable[] {
  return [0, 1, 2, 3].map((side) => {
    const tall = side % 2 === 0 ? width : depth, off = side % 2 === 0 ? depth : width;
    const face = new Paintable({ kind: 'plane', width: length, height: tall }, { depth: Math.min(0.09, off + 0.008) });
    turn.setFromAxisAngle(point.set(1, 0, 0), (-side * Math.PI) / 2);
    face.object.quaternion.copy(turn);
    face.object.position.set(0, 0, off / 2).applyQuaternion(turn);
    box.add(face.object);
    return face;
  });
}
