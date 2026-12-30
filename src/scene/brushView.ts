import {
  BufferAttribute, BufferGeometry, CanvasTexture, CylinderGeometry, DynamicDrawUsage, Group, LatheGeometry, Matrix4, Mesh, MeshStandardMaterial, SplineCurve, SRGBColorSpace, Vector2,
  Vector3,
} from 'three';
import type { Brush } from '../paint/brush';
import { CHANNELS, filmColor, WATER } from '../paint/pigments';

const RINGS = 6;
const SIDES = 3;
const HAIR_LIGHT = [0.5, 0.25, 0.1], HAIR_DARK = [0.24, 0.1, 0.035];
/** Skaftets längd, och hela penselns längd bakom borsten. */
const HANDLE = 0.17;
export const BRUSH_BACK = 0.19;

const free = new Vector3(), root = new Vector3(), bend = new Vector3(), tip = new Vector3(), control = new Vector3();
const point = new Vector3(), tangent = new Vector3(), sideA = new Vector3(), sideB = new Vector3();
const inverse = new Matrix4();
const rgb = new Float64Array(3);

/** Penselns utseende: skaft, hylsa och varje strå för sig, böjt som i simuleringen. */
export class BrushView {
  /** Origo sitter där borsten börjar. -Z pekar mot spetsen, X är penselns bredd. */
  readonly group = new Group();
  private readonly hair: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly bends: Float32Array;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly colors: Float32Array;
  private colorTurn = 0;

  constructor(readonly brush: Brush) {
    const { count } = brush;
    this.bends = new Float32Array(count * 3);
    const vertices = count * RINGS * SIDES;
    this.positions = new Float32Array(vertices * 3);
    this.normals = new Float32Array(vertices * 3);
    this.colors = new Float32Array(vertices * 3);
    const index: number[] = [];
    for (let i = 0; i < count; i++) {
      for (let r = 0; r < RINGS - 1; r++) {
        for (let s = 0; s < SIDES; s++) {
          const a = (i * RINGS + r) * SIDES + s, b = (i * RINGS + r) * SIDES + ((s + 1) % SIDES);
          index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
        }
      }
    }
    const geometry = new BufferGeometry();
    for (const [name, data] of [['position', this.positions], ['normal', this.normals], ['color', this.colors]] as const) {
      geometry.setAttribute(name, new BufferAttribute(data, 3).setUsage(DynamicDrawUsage));
    }
    geometry.setIndex(index);
    this.hair = new Mesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    this.hair.frustumCulled = false;
    this.hair.castShadow = true;
    this.group.add(this.hair, ...this.handle());
    this.update(0, null);
    for (let i = 0; i < 8; i++) this.paintHair();
  }

  private handle(): Mesh[] {
    const { spec } = this.brush;
    const metal = new MeshStandardMaterial({ color: 0xd4d6d8, metalness: 1, roughness: 0.24 });
    const wood = new MeshStandardMaterial({ map: lacquer(spec), roughness: 0.2, envMapIntensity: 1.3 });
    const flat = spec.shape === 'flat';
    const w = spec.width / 2 + 0.0004, t = spec.thickness / 2 + 0.0004;
    const neck = Math.min(0.0055, Math.max(0.0028, spec.width * 0.42));
    const ferruleLength = 0.022;
    // Hylsan är platt vid borsten och rund vid skaftet.
    const ferruleShape = new CylinderGeometry(1, 1, ferruleLength, 36, 24, false).rotateX(Math.PI / 2).translate(0, 0, ferruleLength / 2);
    const position = ferruleShape.attributes.position!;
    for (let i = 0; i < position.count; i++) {
      const z = position.getZ(i), k = z / ferruleLength;
      const crimp = 1 - 0.05 * Math.exp(-(((k - 0.62) / 0.035) ** 2)) - 0.05 * Math.exp(-(((k - 0.8) / 0.035) ** 2));
      position.setXY(i, position.getX(i) * (w + (neck - w) * k) * crimp, position.getY(i) * (t + (neck - t) * k) * crimp);
    }
    ferruleShape.computeVertexNormals();
    const profile = [
      [neck, 0], [neck * 1.25, 0.018], [neck * 1.3, 0.035], [neck * 0.95, 0.08], [neck * 0.7, HANDLE - 0.01], [neck * 0.5, HANDLE - 0.002], [0, HANDLE],
    ].map(([r, z]) => new Vector2(r, z));
    const handle = new LatheGeometry(smooth(profile), 24).rotateX(Math.PI / 2).translate(0, 0, ferruleLength - 0.001);
    const meshes = [new Mesh(ferruleShape, metal), new Mesh(handle, wood)];
    if (!flat) meshes[1]!.scale.set(1.15, 1.15, 1);
    for (const mesh of meshes) mesh.castShadow = true;
    return meshes;
  }

  /** `contact` är ytans matris och färgens höjd när penseln målar, annars null. */
  update(dt: number, contact: { matrix: Matrix4; height: number } | null, wobble = 0): void {
    const { brush, bends, positions, normals } = this;
    const { root: roots, lengths, across, spec, count, tips, touching } = brush;
    const [gu, gv] = brush.gather(contact ? brush.pressure : Math.min(0.12, wobble));
    const relax = Math.exp(-dt * 16);
    if (contact) {
      this.group.updateWorldMatrix(true, false);
      inverse.copy(this.group.matrixWorld).invert().multiply(contact.matrix);
    }
    for (let i = 0; i < count; i++) {
      const u = roots[i * 2]!, v = roots[i * 2 + 1]!, length = lengths[i]!;
      root.set(u, v, 0.001);
      free.set(u * gu, v * gv, -length);
      if (contact && touching[i]) {
        tip.set(tips[i * 2]!, tips[i * 2 + 1]!, contact.height + 0.0002).applyMatrix4(inverse);
        bend.copy(tip).sub(free);
      } else {
        bend.fromArray(bends, i * 3).multiplyScalar(relax);
        tip.copy(free).add(bend);
      }
      bend.toArray(bends, i * 3);
      // Stråna buktar lite på mitten och böjs mot spetsen.
      const belly = 1 + 0.12 * (spec.shape === 'round' ? 1 : 0.5);
      control.set(u * belly, v * belly * 1.1, -length * 0.62).addScaledVector(bend, 0.18);
      const thick = spec.width > 0.03 ? 0.00036 : 0.00027;
      for (let r = 0; r < RINGS; r++) {
        const t = r / (RINGS - 1), q = 1 - t;
        point.copy(root).multiplyScalar(q * q).addScaledVector(control, 2 * q * t).addScaledVector(tip, t * t);
        tangent.copy(control).sub(root).multiplyScalar(q).addScaledVector(tip, t).addScaledVector(control, -t).normalize();
        sideA.set(tangent.z, 0, -tangent.x).normalize();
        if (sideA.lengthSq() < 0.5) sideA.set(1, 0, 0);
        sideB.crossVectors(tangent, sideA);
        const radius = thick * (1 - 0.72 * t * t);
        for (let s = 0; s < SIDES; s++) {
          const angle = (s / SIDES) * Math.PI * 2 + i;
          const o = ((i * RINGS + r) * SIDES + s) * 3;
          // Normalen lutas ut från borstens mitt så att den ljussätts som en tuss, inte som lösa trådar.
          const c = Math.cos(angle), d = Math.sin(angle);
          positions[o] = point.x + (sideA.x * c + sideB.x * d) * radius;
          positions[o + 1] = point.y + (sideA.y * c + sideB.y * d) * radius;
          positions[o + 2] = point.z + (sideA.z * c + sideB.z * d) * radius;
          const nx = across[i * 2]! * 0.8 + sideA.x * c + sideB.x * d, ny = across[i * 2 + 1]! * 1.2 + sideA.y * c + sideB.y * d;
          const nz = sideA.z * c + sideB.z * d, inv = 1 / (Math.hypot(nx, ny, nz) || 1);
          normals[o] = nx * inv; normals[o + 1] = ny * inv; normals[o + 2] = nz * inv;
        }
      }
    }
    this.hair.geometry.attributes.position!.needsUpdate = true;
    this.hair.geometry.attributes.normal!.needsUpdate = true;
    this.paintHair();
  }

  /** En fjärdedel av stråna får ny färg varje bild. */
  private paintHair(): void {
    const { brush, colors } = this;
    this.colorTurn = (this.colorTurn + 1) % 4;
    for (let i = this.colorTurn; i < brush.count; i += 4) {
      const shade = 0.5 + 0.5 * Math.sin(i * 12.9898);
      const wet = Math.min(1, (brush.store[i * CHANNELS + WATER]! + brush.tip[i * CHANNELS + WATER]! * 8) / 6000);
      const dark = 1 - 0.45 * wet;
      const r = (HAIR_DARK[0]! + (HAIR_LIGHT[0]! - HAIR_DARK[0]!) * shade) * dark;
      const g = (HAIR_DARK[1]! + (HAIR_LIGHT[1]! - HAIR_DARK[1]!) * shade) * dark;
      const b = (HAIR_DARK[2]! + (HAIR_LIGHT[2]! - HAIR_DARK[2]!) * shade) * dark;
      let paint = 0;
      for (let c = 0; c < WATER; c++) { sample[c] = brush.tip[i * CHANNELS + c]! + brush.store[i * CHANNELS + c]! * 0.02; paint += sample[c]!; }
      filmColor(sample, 0, r, g, b, rgb);
      const cover = Math.min(1, paint / 260);
      for (let ring = 0; ring < RINGS; ring++) {
        const t = ring / (RINGS - 1), k = cover * Math.min(1, Math.max(0, (t - 0.28) * 3));
        for (let s = 0; s < SIDES; s++) {
          const o = ((i * RINGS + ring) * SIDES + s) * 3;
          colors[o] = r + (rgb[0]! - r) * k;
          colors[o + 1] = g + (rgb[1]! - g) * k;
          colors[o + 2] = b + (rgb[2]! - b) * k;
        }
      }
    }
    this.hair.geometry.attributes.color!.needsUpdate = true;
  }
}
const sample = new Float32Array(CHANNELS);

/** Mjuk kurva genom punkterna, så att skaftet inte får kanter. */
function smooth(points: Vector2[]): Vector2[] {
  const curve = new SplineCurve(points).getPoints(48);
  curve[curve.length - 1]!.x = 0;
  return curve.map((p) => new Vector2(Math.max(0, p.x), p.y));
}

/** Lackat skaft: rött trä, guldtryck med storleken och mörk doppad ände. */
function lacquer(spec: Brush['spec']): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  // v = 0 vid hylsan ligger nederst i bilden.
  c.fillStyle = '#7d2118'; c.fillRect(0, 0, 128, 1024);
  for (let i = 0; i < 90; i++) {
    c.fillStyle = `rgba(${i % 2 ? '40,6,2' : '190,80,50'},.09)`;
    c.fillRect((i * 37) % 128, 0, 1 + (i % 3), 1024);
  }
  c.fillStyle = '#171313'; c.fillRect(0, 0, 128, 150);
  c.fillStyle = '#d8b25c'; c.fillRect(0, 150, 128, 8); c.fillRect(0, 985, 128, 6);
  c.save();
  c.translate(64, 640);
  c.rotate(-Math.PI / 2);
  c.scale(1.7, 1);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = '600 30px Georgia, serif';
  c.fillText(spec.name, 0, 0);
  c.restore();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
