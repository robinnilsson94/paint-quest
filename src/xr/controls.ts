import { Matrix4, Mesh, MeshBasicMaterial, Quaternion, RingGeometry, Vector3, type WebGLRenderer } from 'three';
import type { Painter } from '../painter';
import type { Studio } from '../scene/studio';
import { Label } from '../scene/label';
import { Placement } from './placement';

const HOLD = 1.2; // sekunder för ny duk

const matrix = new Matrix4();
const position = new Vector3(), scale = new Vector3(), direction = new Vector3();
const quaternion = new Quaternion();

interface Actions { renew(): void; save(): void }
interface Before { trigger: boolean; grip: boolean; press: boolean; a: boolean; b: boolean; stick: boolean }

/** Quest-kontrollerna: penseln i ena handen, knappar för byte och flytt. */
export class Controls {
  readonly placement: Placement;
  private hand: XRHandedness = 'right';
  private readonly before = new Map<XRHandedness, Before>();
  private holding = 0;
  private renewed = false;
  private pulse = 0;
  private readonly marker: Mesh;
  private readonly hint = new Label(0.42, 0.075, 1024);
  private hinted: boolean | null = null;
  private readonly message = new Label(0.24, 0.035, 768);
  private messageLeft = 0;

  constructor(private readonly renderer: WebGLRenderer, studio: Studio, private readonly painter: Painter, private readonly actions: Actions) {
    this.placement = new Placement(studio.setup);
    this.marker = new Mesh(
      new RingGeometry(0.03, 0.036, 40).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: 0x46d18a, transparent: true, opacity: 0.9, depthTest: false, toneMapped: false }),
    );
    this.marker.position.y = 0.002;
    this.marker.visible = false;
    this.hint.mesh.position.set(0, 0.06, 0.24);
    this.hint.mesh.rotation.x = -0.6;
    this.hint.mesh.visible = false;
    this.message.mesh.position.set(0, 0.45, -0.13);
    this.message.mesh.visible = false;
    studio.setup.add(this.marker, this.hint.mesh, this.message.mesh);
  }

  /** Visar ett kort besked ovanför duken. */
  say(text: string): void {
    this.message.write(text);
    this.messageLeft = 2.5;
  }

  start(): void {
    this.before.clear();
    this.holding = 0;
    this.placement.begin();
    this.painter.hold(false);
  }

  stop(): void {
    this.placement.reset();
    this.marker.visible = this.hint.mesh.visible = this.message.mesh.visible = false;
    this.painter.hold(false);
  }

  update(dt: number): void {
    const frame = this.renderer.xr.getFrame(), space = this.renderer.xr.getReferenceSpace();
    if (!frame || !space) return;
    const sources = [...frame.session.inputSources].filter((s) => s.gamepad && s.handedness !== 'none' && !s.hand);
    if (sources.length && !sources.some((s) => s.handedness === this.hand)) this.hand = sources[0]!.handedness;

    let held = false;
    let pressingB = false;
    for (const source of sources) {
      const pad = source.gamepad!;
      const down = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
      const x = pad.axes[2] ?? 0, y = pad.axes[3] ?? 0;
      const now: Before = { trigger: down(0), grip: down(1), press: down(3), a: down(4), b: down(5), stick: Math.abs(x) > 0.6 };
      const old = this.before.get(source.handedness) ?? now;
      this.before.set(source.handedness, now);
      const pulled = now.trigger && !old.trigger, gripped = now.grip && !old.grip;
      const mine = source.handedness === this.hand;
      if (now.b) pressingB = true;

      if (this.placement.active) {
        if (pulled && !mine) this.hand = source.handedness;
        if (!mine) continue;
        const dead = (v: number): number => (Math.abs(v) < 0.2 ? 0 : v);
        this.placement.aim(source, frame, space, dead(x), dead(y), dt);
        if (pulled) {
          this.placement.confirm(frame, space);
          buzz(source, 0.6, 40);
        }
        continue;
      }
      if (!mine) {
        if (pulled || gripped) { this.hand = source.handedness; this.painter.hold(false); buzz(source, 0.4, 30); }
        continue;
      }
      const pose = frame.getPose(source.targetRaySpace, space);
      if (!pose) continue;
      matrix.fromArray(pose.transform.matrix).decompose(position, quaternion, scale);
      direction.set(0, 0, -1).applyQuaternion(quaternion);
      position.addScaledVector(direction, 0.05);
      if (now.stick && !old.stick) { this.painter.select(this.painter.active + Math.sign(x)); buzz(source, 0.35, 20); }
      if (now.press && !old.press) { this.actions.save(); buzz(source, 0.5, 40); }
      if (now.a && !old.a) { this.painter.select(this.painter.active + 1); buzz(source, 0.35, 20); }
      if (pulled || gripped) {
        const found = this.painter.inJar(position);
        if (found !== null) { this.painter.select(found); buzz(source, 0.5, 30); }
      }
      held = true;
      this.painter.hold(true);
      this.painter.move(position, quaternion, dt);
      this.haptics(source, dt);
    }
    if (!held) this.painter.hold(false);

    // Kort tryck flyttar uppställningen, långt tryck ger ny duk.
    if (pressingB) {
      this.holding += dt;
      if (this.holding > HOLD && !this.renewed) {
        this.renewed = true;
        this.actions.renew();
        for (const source of sources) buzz(source, 0.8, 90);
      }
    } else {
      if (this.holding > 0 && !this.renewed && !this.placement.active) this.placement.begin();
      this.holding = 0;
      this.renewed = false;
    }
    this.placement.follow(frame, space);
    this.messageLeft -= dt;
    this.message.mesh.visible = this.messageLeft > 0;
    const { active, onSurface } = this.placement;
    this.hint.mesh.visible = active;
    if (active && this.hinted !== onSurface) {
      this.hinted = onSurface;
      this.hint.write(onSurface ? 'Tryck på avtryckaren för att ställa här' : 'Lägg kontrollen på bordet och tryck av', 'Spak: vrid i sidled, höj och sänk');
    }
    this.marker.visible = active;
    (this.marker.material as MeshBasicMaterial).color.setHex(this.placement.onSurface ? 0x46d18a : 0xffb454);
  }

  /** Lätt sträv vibration när borsten dras, starkare ju hårdare man trycker. */
  private haptics(source: XRInputSource, dt: number): void {
    this.pulse -= dt;
    if (this.pulse > 0) return;
    const { contact, speed, water } = this.painter.feel;
    const strength = contact > 0 ? 0.04 + contact * 0.2 * Math.min(1, speed * 5) + (contact > 0.95 ? 0.12 : 0) : water * 0.12;
    if (strength < 0.03) return;
    buzz(source, strength, 30);
    this.pulse = 0.028;
  }
}

function buzz(source: XRInputSource, strength: number, milliseconds: number): void {
  const actuator = source.gamepad?.hapticActuators?.[0] as (GamepadHapticActuator & { pulse?(v: number, d: number): Promise<boolean> }) | undefined;
  void actuator?.pulse?.(Math.min(1, strength), milliseconds)?.catch(() => {});
}
