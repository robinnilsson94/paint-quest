import { Matrix4, Plane, Quaternion, Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three';
import type { Painter } from './painter';
import { CUP } from './scene/layout';
import type { Studio } from './scene/studio';

/** Provmålning med mus eller finger på webbsidan, utan headset. */
export function setupMouse(element: HTMLCanvasElement, camera: PerspectiveCamera, studio: Studio, painter: Painter): (dt: number) => void {
  const pointer = new Vector2(), ray = new Raycaster();
  let inside = false, down = false, press = 0;
  const target = new Vector3(), normal = new Vector3(), axis = new Vector3(), x = new Vector3(), y = new Vector3(), at = new Vector3();
  const matrix = new Matrix4(), turn = new Quaternion(), plane = new Plane();

  const locate = (event: PointerEvent): void => {
    pointer.set((event.clientX / innerWidth) * 2 - 1, 1 - (event.clientY / innerHeight) * 2);
    inside = true;
  };
  element.addEventListener('pointermove', locate);
  element.addEventListener('pointerdown', (event) => {
    locate(event);
    element.setPointerCapture(event.pointerId);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(studio.jar.children, true)[0];
    if (hit) {
      const found = painter.inJar(hit.point);
      if (found !== null) { painter.select(found); return; }
    }
    down = true;
  });
  for (const name of ['pointerup', 'pointercancel'] as const) element.addEventListener(name, () => { down = false; });
  element.addEventListener('pointerleave', () => { inside = false; });

  return (dt) => {
    painter.hold(inside);
    if (!inside) return;
    ray.setFromCamera(pointer, camera);
    press += ((down ? 1 : 0) - press) * Math.min(1, dt * 14);
    const length = painter.brush.spec.length;
    const surface = ray.intersectObjects([studio.canvas.mesh, studio.palette.mesh])[0];
    const cupCenter = studio.cup.localToWorld(at.set(0, CUP.height, 0));
    const overCup = ray.ray.distanceToPoint(cupCenter) < CUP.radius;
    if (overCup) {
      plane.setFromNormalAndCoplanarPoint(normal.set(0, 1, 0), cupCenter);
      ray.ray.intersectPlane(plane, target);
      target.y += 0.05 - 0.1 * press;
      axis.set(0.15, 1, 0.1).normalize();
    } else if (surface) {
      normal.set(0, 0, 1).transformDirection(surface.object.matrixWorld);
      axis.copy(normal).add(x.set(0.25, surface.object === studio.canvas.mesh ? -0.15 : 0.1, 0.35)).normalize();
      // Spetsen svävar strax ovanför ytan och trycks ner när knappen hålls.
      target.copy(surface.point).addScaledVector(normal, 0.012 - press * (0.012 + length * 0.3));
    } else {
      ray.ray.at(0.75, target);
      axis.set(0.25, 0.3, 0.9).normalize();
    }
    x.set(1, 0, 0).addScaledVector(axis, -axis.x).normalize();
    y.crossVectors(axis, x);
    turn.setFromRotationMatrix(matrix.makeBasis(x, y, axis));
    painter.move(target.addScaledVector(axis, length), turn, dt);
  };
}
