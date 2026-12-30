import {
  BufferGeometry, Group, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, Quaternion, RingGeometry, SphereGeometry, Vector3, type WebGLRenderer,
} from 'three';
import type { Grabbing } from '../grabbing';
import { Label } from '../scene/label';
import type { Studio } from '../scene/studio';
import type { Menu } from './menu';
import { Placement } from './placement';

/** Punkten strax framför kontrollen där penslar och tuber hålls. */
const FORWARD = 0.05;

const matrix = new Matrix4();
const at = new Vector3(), near = new Vector3(), scale = new Vector3(), direction = new Vector3(), head = new Vector3(), gaze = new Vector3();
const quaternion = new Quaternion();

interface Before { trigger: boolean; grip: boolean; press: boolean; menu: boolean; stick: boolean }
interface Pointer { ray: Line; dot: Mesh; hovering: unknown; pulse: number; before: Before | null; aiming: boolean }

/** Quest-kontrollerna. Sidoknappen håller i saker, avtryckaren väljer och trycker på tuber, bokstavsknapparna öppnar menyn. */
export class Controls {
  readonly placement: Placement;
  private placer: XRHandedness = 'right';
  private readonly pointers: [Pointer, Pointer];
  private readonly marker: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly hint = new Label(0.42, 0.075, 1024);
  private hinted: boolean | null = null;
  private readonly message = new Label(0.24, 0.035, 768);
  private messageLeft = 0;
  private readonly tools = new Group();

  constructor(
    private readonly renderer: WebGLRenderer, private readonly studio: Studio, private readonly grabbing: Grabbing,
    private readonly menu: Menu, private readonly save: () => void,
  ) {
    this.placement = new Placement(studio.setup);
    this.marker = new Mesh(
      new RingGeometry(0.03, 0.036, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: 0x46d18a, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }),
    );
    this.marker.position.y = 0.002;
    this.marker.visible = false;
    this.hint.mesh.position.set(0, 0.06, 0.24);
    this.hint.mesh.rotation.x = -0.6;
    this.hint.mesh.visible = this.message.mesh.visible = false;
    studio.setup.add(this.marker, this.hint.mesh);
    const pointer = (): Pointer => {
      const ray = new Line(new BufferGeometry().setFromPoints([new Vector3(), new Vector3(0, 0, -1)]), new LineBasicMaterial({ color: 0xffffff, depthTest: false, toneMapped: false }));
      const dot = new Mesh(new SphereGeometry(0.0045, 16, 12), new MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, toneMapped: false }));
      ray.renderOrder = dot.renderOrder = 21;
      ray.visible = dot.visible = false;
      ray.frustumCulled = false;
      this.tools.add(ray, dot);
      return { ray, dot, hovering: null, pulse: 0, before: null, aiming: false };
    };
    this.pointers = [pointer(), pointer()];
    this.tools.add(this.message.mesh, menu.mesh);
    studio.scene.add(this.tools);
  }

  /** Visar ett kort besked ovanför duken. */
  say(text: string): void {
    this.message.write(text);
    this.messageLeft = 2.5;
  }

  start(): void {
    for (const pointer of this.pointers) pointer.before = null;
    this.hinted = null;
    this.placement.begin();
  }

  stop(): void {
    this.placement.reset();
    this.menu.hide();
    this.marker.visible = this.hint.mesh.visible = this.message.mesh.visible = false;
    for (const { ray, dot } of this.pointers) ray.visible = dot.visible = false;
    this.grabbing.arrange(this.grabbing.spacing);
  }

  move(): void { this.placement.begin(); }

  update(dt: number): void {
    const frame = this.renderer.xr.getFrame(), space = this.renderer.xr.getReferenceSpace();
    if (!frame || !space) return;
    const viewer = frame.getViewerPose(space);
    if (viewer) {
      matrix.fromArray(viewer.transform.matrix);
      head.setFromMatrixPosition(matrix);
      gaze.set(0, 0, -1).transformDirection(matrix);
    }
    const sources = [...frame.session.inputSources].filter((s) => s.gamepad && s.handedness !== 'none' && !s.hand);
    if (sources.length && !sources.some((s) => s.handedness === this.placer)) this.placer = sources[0]!.handedness;
    for (const index of [0, 1] as const) {
      const source = sources.find((s) => s.handedness === (index ? 'right' : 'left'));
      // En kontroll som somnar eller tappas bort släpper det den håller i.
      if (source) this.handle(index, source, frame, space, dt);
      else {
        const { ray, dot } = this.pointers[index];
        ray.visible = dot.visible = false;
        this.pointers[index].before = null;
        this.grabbing.drop(index);
      }
    }
    this.placement.follow(frame, space);
    this.panels(dt);
  }

  private handle(index: 0 | 1, source: XRInputSource, frame: XRFrame, space: XRReferenceSpace, dt: number): void {
    const { grabbing, menu, placement } = this;
    const pointer = this.pointers[index], hand = grabbing.hands[index];
    const pad = source.gamepad!;
    const down = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
    const x = pad.axes[2] ?? 0, y = pad.axes[3] ?? 0;
    // Sidoknappen är steglös. Olika gränser för grepp och släpp gör att man inte tappar saker av misstag.
    const squeeze = pad.buttons[1]?.value ?? 0;
    const old = pointer.before;
    const now: Before = {
      trigger: down(0), grip: squeeze > (old?.grip ? 0.25 : 0.55) || (squeeze === 0 && down(1)), press: down(3), menu: down(4) || down(5), stick: Math.abs(x) > 0.6,
    };
    pointer.before = now;
    pointer.ray.visible = pointer.dot.visible = false;
    const pose = frame.getPose(source.targetRaySpace, space);
    if (!old || !pose) return;
    const pulled = now.trigger && !old.trigger, gripped = now.grip && !old.grip;
    matrix.fromArray(pose.transform.matrix).decompose(at, quaternion, scale);
    direction.set(0, 0, -1).applyQuaternion(quaternion);
    near.copy(at).addScaledVector(direction, FORWARD);

    if (now.menu && !old.menu && !placement.active) {
      if (menu.open) menu.hide();
      else menu.show(head, gaze);
      buzz(source, 0.3, 20);
    }
    if (placement.active) {
      if (pulled && source.handedness !== this.placer) { this.placer = source.handedness; return; }
      if (source.handedness !== this.placer) return;
      const dead = (v: number): number => (Math.abs(v) < 0.2 ? 0 : v);
      placement.aim(source, frame, space, dead(x), dead(y), dt);
      if (pulled) { placement.confirm(frame, space); buzz(source, 0.6, 40); }
      return;
    }

    if (gripped && !hand.thing && grabbing.grab(index, near, at, quaternion)) buzz(source, 0.5, 30);
    if (!now.grip && hand.thing) { grabbing.drop(index); buzz(source, 0.2, 20); }

    if (menu.open) {
      const hit = menu.hit(at, direction);
      if (hit) {
        this.point(pointer, hit.distance);
        if (menu.hover(hit.choice)) buzz(source, 0.15, 12);
        pointer.aiming = true;
        if (pulled && hit.choice) { menu.pick(hit.choice); buzz(source, 0.5, 30); }
      } else if (pointer.aiming) { pointer.aiming = false; menu.hover(null); }
    }
    if (now.press && !old.press) { this.save(); buzz(source, 0.5, 40); }
    // Ett menyval kan ha ställt tillbaka det handen höll i.
    if (hand.thing) {
      if (now.stick && !old.stick && grabbing.swap(index, Math.sign(x))) buzz(source, 0.35, 20);
      grabbing.carry(index, near, at, quaternion, now.trigger && !menu.open, dt);
      this.haptics(pointer, index, source, now.trigger, dt);
    } else if (!menu.open) {
      const thing = grabbing.find(near, at);
      const key = thing && (thing.kind === 'prop' ? thing.prop : thing.kind === 'brush' ? thing.item : thing.tube);
      if (key && key !== pointer.hovering) buzz(source, 0.12, 12);
      pointer.hovering = key;
      pointer.dot.visible = key !== null;
      pointer.dot.position.copy(near);
    }
  }

  private point({ ray, dot }: Pointer, distance: number): void {
    ray.position.copy(at);
    ray.quaternion.copy(quaternion);
    ray.scale.set(1, 1, distance);
    dot.position.copy(at).addScaledVector(direction, distance);
    ray.visible = dot.visible = true;
  }

  private panels(dt: number): void {
    this.messageLeft -= dt;
    const { mesh } = this.message;
    mesh.visible = this.messageLeft > 0;
    if (mesh.visible) {
      mesh.position.set(0, 0.45, 0).applyMatrix4(this.studio.props.easel.group.matrixWorld);
      mesh.lookAt(head);
    }
    const { active, onSurface } = this.placement;
    this.hint.mesh.visible = this.marker.visible = active;
    if (active && this.hinted !== onSurface) {
      this.hinted = onSurface;
      this.hint.write(onSurface ? 'Tryck på avtryckaren för att ställa här' : 'Lägg kontrollen på bordet och tryck av', 'Spak: vrid i sidled, höj och sänk');
    }
    this.marker.material.color.setHex(onSurface ? 0x46d18a : 0xffb454);
  }

  /** Lätt sträv vibration när borsten dras, starkare ju hårdare man trycker. */
  private haptics(pointer: Pointer, index: 0 | 1, source: XRInputSource, squeezing: boolean, dt: number): void {
    pointer.pulse -= dt;
    const { thing } = this.grabbing.hands[index];
    if (pointer.pulse > 0 || !thing || thing.kind === 'prop') return;
    let strength = squeezing ? 0.1 : 0;
    if (thing.kind === 'brush') {
      const { contact, speed, water, spatter } = thing.item.feel;
      strength = contact > 0 ? 0.04 + contact * 0.2 * Math.min(1, speed * 5) + (contact > 0.95 ? 0.12 : 0) : Math.max(water * 0.12, spatter * 0.35);
    }
    if (strength < 0.03) return;
    buzz(source, strength, 30);
    pointer.pulse = 0.028;
  }
}

function buzz(source: XRInputSource, strength: number, milliseconds: number): void {
  const actuator = source.gamepad?.hapticActuators?.[0] as (GamepadHapticActuator & { pulse?(v: number, d: number): Promise<boolean> }) | undefined;
  void actuator?.pulse?.(Math.min(1, strength), milliseconds)?.catch(() => {});
}
