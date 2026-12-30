import { Euler, Matrix4, Quaternion, Vector3, type Object3D } from 'three';
import type { BrushItem, Painter } from './painter';
import { BRUSH_BACK } from './scene/brushView';
import { ARRANGEMENTS, JAR, TABLE, TUBE, type Spacing } from './scene/layout';
import type { Prop, Studio } from './scene/studio';
import type { Tube } from './scene/tube';

/** Så nära måste handen vara, meter. */
const REACH = 0.055;
const REACH_PROP = 0.03;
/** Under den här höjden ställs saker ner på bordet när man släpper dem. Högre upp stannar duk och palett i luften. */
const SET_DOWN = 0.1;

type Thing = { kind: 'brush'; item: BrushItem } | { kind: 'tube'; tube: Tube } | { kind: 'prop'; prop: Prop };
interface Hand {
  thing: Thing | null;
  /** Föremålets läge i handen. */
  readonly offset: Matrix4;
  readonly at: Vector3;
  readonly velocity: Vector3;
}

/** En pensel eller tub som tappats och faller. */
interface Fall { object: Object3D; front: number; back: number; radius: number; velocity: Vector3; spin: number }

const point = new Vector3(), a = new Vector3(), b = new Vector3(), axis = new Vector3(), scale = new Vector3(1, 1, 1);
const matrix = new Matrix4(), inverse = new Matrix4();
const flat = new Quaternion(), turn = new Quaternion();
const euler = new Euler(0, 0, 0, 'YXZ');

/** Allt man kan ta upp, hålla i och tappa. */
export class Grabbing {
  readonly hands: [Hand, Hand] = [emptyHand(), emptyHand()];
  private falls: Fall[] = [];
  private settling: { prop: Prop; speed: number }[] = [];
  spacing: Spacing = 'normal';

  constructor(private readonly studio: Studio, private readonly painter: Painter) {
    this.arrange(this.spacing);
  }

  /** Ställer allt på sin plats, med penslarna i burken. */
  arrange(spacing: Spacing): void {
    this.spacing = spacing;
    for (const hand of this.hands) hand.thing = null;
    this.falls = [];
    this.settling = [];
    this.studio.arrange(spacing);
    for (const item of this.painter.items) this.painter.store(item);
    const { x, z, yaw } = ARRANGEMENTS[spacing].tubes;
    this.painter.tubes.forEach((tube, i) => {
      const along = i * 0.0295;
      tube.hold(false);
      this.studio.setup.add(tube.group);
      tube.group.position.set(x + Math.cos(yaw) * along, TUBE.radius, z - Math.sin(yaw) * along);
      tube.group.rotation.set(0, Math.PI + yaw + 0.05 * Math.sin(i * 5), 0);
    });
  }

  /** Vad handen skulle få tag i här. `near` är strax framför handen, `hand` är handen själv. */
  find(near: Vector3, hand: Vector3): Thing | null {
    let best: Thing | null = null, distance = REACH;
    const rod = (object: Object3D, front: number, back: number, thing: Thing): void => {
      a.set(0, 0, front).applyMatrix4(object.matrixWorld);
      b.set(0, 0, back).applyMatrix4(object.matrixWorld);
      const d = Math.min(toSegment(near, a, b), toSegment(hand, a, b));
      if (d < distance) { distance = d; best = thing; }
    };
    for (const item of this.painter.items) {
      if (!this.holds((t) => t.kind === 'brush' && t.item === item)) rod(item.view.group, -item.brush.spec.length, BRUSH_BACK, { kind: 'brush', item });
    }
    for (const tube of this.painter.tubes) {
      if (!this.holds((t) => t.kind === 'tube' && t.tube === tube)) rod(tube.group, -TUBE.length / 2, TUBE.length / 2, { kind: 'tube', tube });
    }
    if (best) return best;
    distance = REACH_PROP;
    for (const prop of Object.values(this.studio.props)) {
      for (const from of [near, hand]) {
        const d = prop.box.distanceToPoint(prop.group.worldToLocal(point.copy(from)));
        if (d < distance) { distance = d; best = { kind: 'prop', prop }; }
      }
    }
    return best;
  }

  /** Tar upp det närmaste. Sant om handen fick tag i något. */
  grab(index: 0 | 1, near: Vector3, at: Vector3, rotation: Quaternion): boolean {
    const thing = this.find(near, at);
    if (!thing) return false;
    const other = this.hands[1 - index]!;
    // Tar man något ur andra handen byter det hand.
    if (thing.kind === 'prop' && other.thing?.kind === 'prop' && other.thing.prop === thing.prop) other.thing = null;
    const hand = this.hands[index];
    hand.thing = thing;
    hand.at.copy(at);
    hand.velocity.set(0, 0, 0);
    if (thing.kind === 'brush') {
      this.falls = this.falls.filter(({ object }) => object !== thing.item.view.group);
      this.painter.take(thing.item);
    } else if (thing.kind === 'tube') {
      this.falls = this.falls.filter(({ object }) => object !== thing.tube.group);
      thing.tube.hold(true);
      this.studio.scene.add(thing.tube.group);
    } else {
      this.settling = this.settling.filter(({ prop }) => prop !== thing.prop);
      thing.prop.group.updateWorldMatrix(true, false);
      hand.offset.compose(at, rotation, scale).invert().multiply(thing.prop.group.matrixWorld);
    }
    return true;
  }

  /** Flyttar det handen håller i. */
  carry(index: 0 | 1, near: Vector3, at: Vector3, rotation: Quaternion, squeezing: boolean, dt: number): void {
    const hand = this.hands[index], { thing } = hand;
    if (!thing) return;
    if (dt > 0) hand.velocity.lerp(point.copy(at).sub(hand.at).divideScalar(dt), 0.35);
    hand.at.copy(at);
    if (thing.kind === 'brush') this.painter.move(thing.item, near, rotation, dt);
    else if (thing.kind === 'tube') {
      const { group } = thing.tube;
      group.position.copy(near);
      group.quaternion.copy(rotation);
      if (squeezing) this.painter.squeeze(thing.tube, dt);
      else thing.tube.squeeze(false, dt);
    } else {
      const { group } = thing.prop;
      this.studio.setup.updateWorldMatrix(true, false);
      matrix.compose(at, rotation, scale).multiply(hand.offset).premultiply(inverse.copy(this.studio.setup.matrixWorld).invert());
      matrix.decompose(group.position, group.quaternion, point);
      group.updateMatrixWorld(true);
    }
  }

  drop(index: 0 | 1): void {
    const hand = this.hands[index], { thing } = hand;
    hand.thing = null;
    if (!thing) return;
    if (thing.kind === 'prop') { this.settling.push({ prop: thing.prop, speed: 0 }); return; }
    const object = thing.kind === 'brush' ? thing.item.view.group : thing.tube.group;
    if (thing.kind === 'brush') {
      thing.item.rest();
      if (this.overJar(object)) { this.painter.store(thing.item); return; }
      thing.item.where = 'loose';
    } else thing.tube.hold(false);
    this.studio.setup.attach(object);
    const velocity = hand.velocity.clone().applyQuaternion(this.studio.setup.quaternion.clone().invert()).clampLength(0, 4);
    this.falls.push(thing.kind === 'brush'
      ? { object, front: -thing.item.brush.spec.length, back: BRUSH_BACK, radius: 0.005, velocity, spin: 0 }
      : { object, front: -TUBE.length / 2, back: TUBE.length / 2, radius: TUBE.radius, velocity, spin: 0 });
  }

  /** Byter till nästa lediga pensel i burken utan att sträcka sig dit. */
  swap(index: 0 | 1, step: number): boolean {
    const hand = this.hands[index], { items } = this.painter;
    if (hand.thing?.kind !== 'brush') return false;
    const now = hand.thing.item;
    for (let i = 1; i < items.length; i++) {
      const next = items[(now.index + step * i + items.length * i) % items.length]!;
      if (next.where === 'held') continue;
      this.falls = this.falls.filter(({ object }) => object !== next.view.group);
      this.painter.store(now);
      this.painter.take(next);
      hand.thing = { kind: 'brush', item: next };
      return true;
    }
    return false;
  }

  update(dt: number): void {
    this.falls = this.falls.filter((fall) => this.fall(fall, dt));
    this.settling = this.settling.filter((entry) => this.settle(entry, dt));
  }

  private holds(test: (thing: Thing) => boolean): boolean {
    return this.hands.some(({ thing }) => thing !== null && test(thing));
  }

  private overJar(object: Object3D): boolean {
    object.updateWorldMatrix(true, false);
    const { group } = this.studio.props.jar;
    return [0, BRUSH_BACK].some((z) => {
      group.worldToLocal(point.set(0, 0, z).applyMatrix4(object.matrixWorld));
      return Math.hypot(point.x, point.z) < JAR.radius + 0.025 && point.y > 0 && point.y < JAR.height + 0.2;
    });
  }

  /** Bordet är platt inom uppställningen, utanför faller saker till golvet. */
  private floorAt(x: number, z: number): number {
    return Math.abs(x) < TABLE.width / 2 && Math.abs(z) < TABLE.depth / 2 ? 0 : -this.studio.setup.position.y;
  }

  private fall(fall: Fall, dt: number): boolean {
    const { object, velocity, radius } = fall;
    velocity.y -= 9.8 * dt;
    object.position.addScaledVector(velocity, dt);
    axis.set(0, 0, 1).applyQuaternion(object.quaternion);
    const front = object.position.y + axis.y * fall.front, back = object.position.y + axis.y * fall.back;
    const ground = this.floorAt(object.position.x, object.position.z) + radius;
    const sunk = ground - Math.min(front, back);
    // Har det redan passerat bordsskivan utanför kanten ska det inte ryckas upp igen.
    if (sunk <= 0 || (ground > -0.1 && sunk > 0.3 && velocity.y < -1)) return true;
    object.position.y += sunk;
    velocity.y = velocity.y < -0.5 ? -velocity.y * 0.22 : 0;
    const friction = Math.exp(-dt * 9);
    velocity.x *= friction; velocity.z *= friction;
    // Änden som slog i ligger kvar och resten välter ner tills det ligger plant.
    if (Math.abs(axis.y) > 0.004) {
      fall.spin += dt * 26;
      const level = Math.hypot(axis.x, axis.z) > 0.02 ? b.set(axis.x, 0, axis.z).normalize() : b.set(1, 0, 0);
      flat.setFromUnitVectors(axis, level);
      turn.identity().rotateTowards(flat, Math.min(0.4, fall.spin * dt));
      object.quaternion.premultiply(turn).normalize();
      return true;
    }
    // En platt pensel rullar inte runt på högkant.
    return velocity.lengthSq() > 1e-5;
  }

  private settle(entry: { prop: Prop; speed: number }, dt: number): boolean {
    const { group, name } = entry.prop;
    const floats = (name === 'easel' || name === 'palette') && group.position.y > SET_DOWN;
    if (floats) return false;
    entry.speed += 9.8 * dt;
    group.position.y = group.position.y > 0 ? Math.max(0, group.position.y - entry.speed * dt) : Math.min(0, group.position.y + dt * 0.6);
    euler.setFromQuaternion(group.quaternion);
    flat.setFromEuler(euler.set(0, euler.y, 0));
    group.quaternion.slerp(flat, 1 - Math.exp(-dt * 14));
    if (Math.abs(group.position.y) > 1e-5 || group.quaternion.angleTo(flat) > 0.003) return true;
    group.position.y = 0;
    group.quaternion.copy(flat);
    return false;
  }
}

function emptyHand(): Hand {
  return { thing: null, offset: new Matrix4(), at: new Vector3(), velocity: new Vector3() };
}

const along = new Vector3(), closest = new Vector3();
function toSegment(p: Vector3, from: Vector3, to: Vector3): number {
  along.copy(to).sub(from);
  const t = Math.min(1, Math.max(0, closest.copy(p).sub(from).dot(along) / along.lengthSq()));
  return closest.copy(from).addScaledVector(along, t).distanceTo(p);
}
