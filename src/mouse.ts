import { Matrix4, Plane, Quaternion, Raycaster, Vector2, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import type { Painter } from './painter';
import { BLOBS, CUP } from './scene/layout';
import type { Studio } from './scene/studio';

/** Provmålning med mus eller finger på webbsidan, utan headset. Tuber och penslar väljs med ett klick. */
export class Mouse {
  active = 3;
  private readonly pointer = new Vector2();
  private readonly ray = new Raycaster();
  private inside = false;
  private down = false;
  private press = 0;
  private filling: number | null = null;

  constructor(element: HTMLCanvasElement, private readonly camera: PerspectiveCamera, private readonly studio: Studio, private readonly painter: Painter) {
    const locate = (event: PointerEvent): void => {
      this.pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);
      this.inside = true;
    };
    element.addEventListener('pointermove', locate);
    element.addEventListener('pointerdown', (event) => {
      locate(event);
      element.setPointerCapture(event.pointerId);
      this.ray.setFromCamera(this.pointer, camera);
      const tube = painter.tubes.findIndex(({ group }) => this.ray.intersectObject(group, true).length > 0);
      if (tube >= 0) { this.filling = tube; return; }
      const brush = painter.items.findIndex(({ view, where }) => where === 'jar' && this.ray.intersectObject(view.group, true).length > 0);
      if (brush >= 0) { this.select(brush); return; }
      this.down = true;
    });
    for (const name of ['pointerup', 'pointercancel'] as const) element.addEventListener(name, () => { this.down = false; this.filling = null; });
    element.addEventListener('pointerleave', () => { this.inside = false; });
  }

  select(index: number): void {
    const item = this.painter.items[this.active]!;
    if (item.where === 'held') this.painter.store(item);
    this.active = index % this.painter.items.length;
  }

  update(dt: number): void {
    const { painter, studio, ray, camera } = this;
    const item = painter.items[this.active]!;
    if (this.filling !== null) {
      // Färg ur tuben hamnar på sin plats på paletten.
      const { x, y } = BLOBS[this.filling]!, { surface } = studio.palette;
      surface.pour(x, y, this.filling, (1.2 * dt) / surface.cell ** 2);
    }
    if (!this.inside) { if (item.where === 'held') painter.store(item); return; }
    if (item.where !== 'held') painter.take(item);
    ray.setFromCamera(this.pointer, camera);
    this.press += ((this.down ? 1 : 0) - this.press) * Math.min(1, dt * 14);
    const { length } = item.brush.spec;
    const solid: Object3D[] = studio.paintables.slice(0, 2).map(({ object }) => object);
    const surface = ray.intersectObjects([...solid, studio.props.easel.group, studio.props.jar.group, studio.props.note.group].filter(Boolean), true)
      .find(({ object, face }) => face && !hasParent(object, painter.items.map(({ view }) => view.group)));
    const cupCenter = studio.props.cup.group.localToWorld(at.set(0, CUP.height, 0));
    if (ray.ray.distanceToPoint(cupCenter) < CUP.radius) {
      plane.setFromNormalAndCoplanarPoint(normal.set(0, 1, 0), cupCenter);
      ray.ray.intersectPlane(plane, target);
      target.y += 0.05 - 0.1 * this.press;
      axis.set(0.15, 1, 0.1).normalize();
    } else if (surface) {
      normal.copy(surface.face!.normal).transformDirection(surface.object.matrixWorld);
      axis.copy(normal).add(x.set(0.25, normal.y > 0.7 ? 0.1 : -0.15, 0.35)).normalize();
      // Spetsen svävar strax ovanför ytan och trycks ner när knappen hålls.
      target.copy(surface.point).addScaledVector(normal, 0.012 - this.press * (0.012 + length * 0.3));
    } else {
      ray.ray.at(0.75, target);
      axis.set(0.25, 0.3, 0.9).normalize();
    }
    x.set(1, 0, 0).addScaledVector(axis, -axis.x).normalize();
    y.crossVectors(axis, x);
    turn.setFromRotationMatrix(matrix.makeBasis(x, y, axis));
    painter.move(item, target.addScaledVector(axis, length), turn, dt, false);
  }
}

const target = new Vector3(), normal = new Vector3(), axis = new Vector3(), x = new Vector3(), y = new Vector3(), at = new Vector3();
const matrix = new Matrix4(), turn = new Quaternion(), plane = new Plane();

function hasParent(object: Object3D, parents: Object3D[]): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (parents.includes(o)) return true;
  return false;
}
