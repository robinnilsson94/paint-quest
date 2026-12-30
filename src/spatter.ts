import {
  Color, DynamicDrawUsage, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3,
} from 'three';
import type { Brush, Cup } from './paint/brush';
import { CHANNELS, filmColor, WATER } from './paint/pigments';
import { CUP } from './scene/layout';
import type { Hit, Paintable } from './scene/paintable';
import type { Studio } from './scene/studio';

const MAX_DROPS = 120;
const PER_FRAME = 10;
/** Så många stänk får landa per bild, så att det inte hackar när en hel svärm träffar samtidigt. */
const LANDINGS = 4;
const GRAVITY = 9.8;
/** Långsammare än så här (m/s) lossnar inget, hur ryckig rörelsen än är. */
const MIN_SPEED = 1.9;
/** Fortare än så här är det headsetet som tappat bort kontrollen, inte en hand. */
const MAX_SPEED = 14;
/** Kraften (m/s²) där droppar börjar lossna ur en blöt pensel, och hur mycket mer som krävs för tjock färg. */
const HOLD = 27, HOLD_THICK = 12;

interface Drop {
  at: Vector3;
  velocity: Vector3;
  /** Diameter i meter. */
  size: number;
  mix: Float64Array;
  volume: number;
  age: number;
}
interface Landing extends Hit { on: Paintable; drop: Drop }

/** Hur penselspetsen rör sig, för att veta när färgen slits loss. */
export class Swing {
  readonly before = new Vector3();
  readonly velocity = new Vector3();
  readonly force = new Vector3();
  /** Mätpunkter sedan penseln togs upp. De första säger inget om farten. */
  samples = 0;
  owed = 0;
  reset(): void { this.samples = this.owed = 0; this.velocity.set(0, 0, 0); this.force.set(0, 0, 0); }
}

const raw = new Vector3(), pull = new Vector3(), axis = new Vector3(), side = new Vector3(), next = new Vector3();
const matrix = new Matrix4(), turn = new Quaternion(), stretch = new Vector3(), FORWARD = new Vector3(0, 0, 1);
const rgb = new Float64Array(3), color = new Color();
const around = (): number => Math.random() + Math.random() - 1;

/** Droppar som slungas ur penseln, flyger genom luften och landar på det de träffar. */
export class Spatter {
  readonly drops: Drop[] = [];
  private readonly landings: Landing[] = [];
  private readonly mesh: InstancedMesh;

  constructor(private readonly studio: Studio, private readonly cup: Cup) {
    this.mesh = new InstancedMesh(new SphereGeometry(0.5, 10, 8), new MeshStandardMaterial({ roughness: 0.12 }), MAX_DROPS);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.setColorAt(0, color);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    studio.scene.add(this.mesh);
  }

  clear(): void { this.drops.length = this.landings.length = 0; }

  /**
   * Följer spetsen på en pensel i luften. När handen svänger eller bromsar vill färgen fortsätta rakt fram, och när
   * den kraften är större än vad som håller kvar färgen i borsten lossnar droppar. Returnerar hur kraftigt det skvätter, 0..1.
   */
  fling(swing: Swing, brush: Brush, tip: Vector3, hold: Quaternion, free: boolean, dt: number): number {
    if (dt <= 0) return 0;
    raw.copy(tip).sub(swing.before).divideScalar(dt);
    // Efter ett hack i bilden är tidssteget kapat och farten går inte att lita på.
    if (swing.samples === 0 || dt > 0.045 || raw.length() > MAX_SPEED) {
      swing.reset();
      swing.before.copy(tip);
      swing.samples = 1;
      return 0;
    }
    // Spårningen darrar lite, så både fart och kraft jämnas ut.
    pull.copy(swing.velocity);
    swing.velocity.lerp(raw, swing.samples === 1 ? 1 : 0.65);
    if (swing.samples++ > 1) swing.force.lerp(pull.sub(swing.velocity).divideScalar(dt), 0.55);
    const speed = swing.velocity.length();
    let strength = 0;
    if (free && speed > MIN_SPEED && swing.samples > 4) {
      axis.set(0, 0, -1).applyQuaternion(hold);
      pull.copy(swing.force);
      pull.y -= GRAVITY;
      // Längs stråna glider färgen lätt av. Åt sidan håller de emot lite.
      const along = pull.dot(axis), across = Math.sqrt(Math.max(0, pull.lengthSq() - along * along));
      const force = Math.hypot(Math.max(0, along), across * 0.75);
      const { loose, wetness } = brush.loose();
      strength = Math.min(1.5, Math.max(0, force - HOLD - HOLD_THICK * (1 - Math.min(1, wetness * 2.5))) / 55);
      swing.owed += strength * 7 * dt * loose * (0.45 + 0.55 * Math.min(1, wetness * 2));
      if (loose <= 0) strength = 0;
      this.release(swing, brush, tip, hold, speed);
    } else swing.owed = Math.min(0, swing.owed);
    swing.before.copy(tip);
    return Math.min(1, strength);
  }

  private release(swing: Swing, brush: Brush, tip: Vector3, hold: Quaternion, speed: number): void {
    const largest = Math.min(0.0036, 0.0014 + brush.spec.width * 0.09);
    side.set(1, 0, 0).applyQuaternion(hold);
    for (let n = 0; n < PER_FRAME && swing.owed > 0 && this.drops.length + this.landings.length < MAX_DROPS; n++) {
      // Många små droppar och några få stora.
      const size = largest * (0.2 + 0.8 * Math.random() ** 2.4);
      const mix = new Float64Array(CHANNELS), wanted = dropVolume(size);
      const volume = brush.shed(wanted, mix);
      if (volume <= 0) { swing.owed = 0; return; }
      swing.owed -= volume;
      const at = swing.before.clone().lerp(tip, Math.random()).addScaledVector(side, around() * 0.5 * brush.spec.width);
      const spread = 0.13 * speed;
      const velocity = swing.velocity.clone().multiplyScalar(0.85 + 0.25 * Math.random());
      velocity.x += around() * spread; velocity.y += around() * spread; velocity.z += around() * spread;
      this.drops.push({ at, velocity, size: size * Math.cbrt(volume / wanted), mix, volume, age: 0 });
    }
  }

  update(dt: number): void {
    if (this.drops.length) this.fly(dt);
    let left = LANDINGS, built = false;
    while (left-- > 0 && this.landings.length) {
      const { on, drop, x, y, u, v, n } = this.landings[0]!;
      // Ett nytt färglager tar tid att skapa, så högst ett per bild.
      if (!on.view) { if (built) break; built = true; }
      this.landings.shift();
      on.surface().splash({ x, y, u, v, n, size: drop.size, mix: drop.mix });
    }
    this.show();
  }

  private fly(dt: number): void {
    const { drops, studio } = this;
    for (const paintable of studio.paintables) paintable.aim();
    const cup = studio.props.cup.group;
    for (let i = drops.length - 1; i >= 0; i--) {
      const drop = drops[i]!, { at, velocity } = drop;
      drop.age += dt;
      // Små droppar bromsas mer av luften än stora.
      velocity.multiplyScalar(Math.exp((-0.00045 / drop.size) * velocity.length() * dt));
      velocity.y -= GRAVITY * dt;
      next.copy(at).addScaledVector(velocity, dt);
      let first: Landing | null = null;
      for (const on of studio.paintables) {
        const hit = on.hit(at, next, velocity);
        if (hit && (!first || hit.t < first.t)) first = { ...hit, on, drop };
      }
      if (first) this.landings.push(first);
      else {
        at.copy(next);
        cup.worldToLocal(raw.copy(at));
        if (Math.hypot(raw.x, raw.z) < CUP.radius && raw.y > 0 && raw.y < CUP.water) this.cup.catch(drop.mix);
        else if (drop.age < 1.5) continue;
      }
      drops[i] = drops[drops.length - 1]!;
      drops.pop();
    }
  }

  private show(): void {
    const { mesh, drops } = this;
    mesh.count = drops.length;
    if (!drops.length) return;
    drops.forEach(({ at, velocity, size, mix, volume }, i) => {
      // I farten dras dropparna ut till korta streck, som ögat ser dem.
      const long = 1 + Math.min(5, velocity.length() * 0.8);
      turn.setFromUnitVectors(FORWARD, axis.copy(velocity).normalize());
      mesh.setMatrixAt(i, matrix.compose(at, turn, stretch.set(size, size, size * long)));
      film.fill(0);
      for (let c = 0; c < WATER; c++) film[c] = (mix[c]! / volume) * size * 6e5;
      filmColor(film, 0, 0.75, 0.78, 0.8, rgb);
      mesh.setColorAt(i, color.setRGB(rgb[0]!, rgb[1]!, rgb[2]!));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }
}

const film = new Float32Array(CHANNELS);
/** En ruta på duken, m². Penselns färg räknas i µm gånger en sådan ruta. */
export const BRUSH_CELL = (0.4 / 1280) ** 2;
const dropVolume = (size: number): number => ((Math.PI / 6) * size ** 3) / (1e-6 * BRUSH_CELL);
