import { Euler, Matrix4, Quaternion, Vector3, type Group } from 'three';

const matrix = new Matrix4(), inverse = new Matrix4();
const point = new Vector3(), up = new Vector3(), origin = new Vector3(), direction = new Vector3(), head = new Vector3();
const quaternion = new Quaternion();
const euler = new Euler(0, 0, 0, 'YXZ');

/** Ställer uppställningen på en riktig yta och håller den kvar där. */
export class Placement {
  active = false;
  /** Sant när strålen träffar en yta som headsetet känner till. Annars följer bordet kontrollens spets. */
  onSurface = false;
  private raise = 0;
  private turn = 0;
  private anchor: XRAnchor | null = null;
  private generation = 0;
  private readonly sources = new Map<XRInputSource, XRHitTestSource | null>();

  constructor(private readonly setup: Group) {}

  begin(): void {
    this.active = true;
    this.raise = this.turn = 0;
    this.generation++;
    this.anchor?.delete();
    this.anchor = null;
  }

  /** Sessionen är slut. Dess ankare och träfftest går inte att använda mer. */
  reset(): void {
    this.generation++;
    this.anchor = null;
    this.sources.clear();
    this.active = false;
  }

  aim(source: XRInputSource, frame: XRFrame, space: XRReferenceSpace, stickX: number, stickY: number, dt: number): void {
    const pose = frame.getPose(source.targetRaySpace, space);
    const viewer = frame.getViewerPose(space);
    if (!pose || !viewer) return;
    this.turn -= stickX * dt * 1.8;
    this.raise -= stickY * dt * 0.35;
    matrix.fromArray(pose.transform.matrix);
    origin.setFromMatrixPosition(matrix);
    direction.set(0, 0, -1).transformDirection(matrix);
    this.onSurface = this.hitTest(source, frame, space) || this.hitPlanes(frame, space);
    // Utan rumsdata: håll kontrollen mot bordet, så hamnar allt i den höjden.
    if (!this.onSurface) point.copy(origin).setY(origin.y - 0.02);
    const p = viewer.transform.position;
    head.set(p.x, p.y, p.z);
    this.setup.position.copy(point);
    this.setup.position.y += this.raise;
    this.setup.rotation.set(0, Math.atan2(head.x - point.x, head.z - point.z) + this.turn, 0);
  }

  confirm(frame: XRFrame, space: XRReferenceSpace): void {
    this.active = false;
    const { position: p, quaternion: q } = this.setup;
    if (!frame.createAnchor) return;
    const generation = ++this.generation;
    frame.createAnchor(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }), space)?.then((anchor) => {
      if (generation === this.generation) this.anchor = anchor;
      else anchor.delete();
    }).catch(() => {});
  }

  /** Följer ankaret, men bara när det flyttat sig så mycket att det syns. Annars darrar duken. */
  follow(frame: XRFrame, space: XRReferenceSpace): void {
    if (!this.anchor || this.active || !frame.trackedAnchors?.has(this.anchor)) return;
    const pose = frame.getPose(this.anchor.anchorSpace, space);
    if (!pose) return;
    const { position: p, orientation: o } = pose.transform;
    point.set(p.x, p.y, p.z);
    quaternion.set(o.x, o.y, o.z, o.w);
    if (point.distanceTo(this.setup.position) < 0.006 && quaternion.angleTo(this.setup.quaternion) < 0.01) return;
    this.setup.position.copy(point);
    this.setup.rotation.set(0, euler.setFromQuaternion(quaternion).y, 0);
  }

  private hitTest(source: XRInputSource, frame: XRFrame, space: XRReferenceSpace): boolean {
    const known = this.sources.get(source);
    if (known === undefined) {
      this.sources.set(source, null);
      frame.session.requestHitTestSource?.({ space: source.targetRaySpace })
        ?.then((hit) => this.sources.set(source, hit)).catch(() => {});
      return false;
    }
    if (!known) return false;
    for (const result of frame.getHitTestResults(known)) {
      const pose = result.getPose(space);
      if (!pose) continue;
      matrix.fromArray(pose.transform.matrix);
      up.set(0, 1, 0).transformDirection(matrix);
      if (up.y < 0.85) continue;
      point.setFromMatrixPosition(matrix);
      return true;
    }
    return false;
  }

  private hitPlanes(frame: XRFrame, space: XRReferenceSpace): boolean {
    const planes = (frame as XRFrame & { detectedPlanes?: Iterable<XRPlane> }).detectedPlanes;
    if (!planes || direction.y > -0.05) return false;
    let best = 5;
    for (const plane of planes) {
      if (plane.orientation?.toLowerCase() !== 'horizontal') continue;
      const pose = frame.getPose(plane.planeSpace, space);
      if (!pose) continue;
      const t = (pose.transform.position.y - origin.y) / direction.y;
      if (t <= 0 || t >= best) continue;
      inverse.fromArray(pose.transform.matrix).invert();
      up.copy(origin).addScaledVector(direction, t);
      head.copy(up).applyMatrix4(inverse);
      if (!contains(plane.polygon, head.x, head.z)) continue;
      best = t;
      point.copy(up);
    }
    return best < 5;
  }
}

function contains(polygon: readonly DOMPointReadOnly[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
