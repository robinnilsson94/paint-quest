import { BufferAttribute, BufferGeometry, CanvasTexture, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { filmColor, PIGMENTS, toSrgb } from '../paint/pigments';
import { TUBE } from './layout';

const RINGS = 22, SIDES = 28;

/** En färgtub av aluminium. Origo mitt på tuben, mynningen åt -Z. */
export class Tube {
  readonly group = new Group();
  private readonly cap: Mesh;
  private readonly bead: Mesh;
  private readonly body: BufferGeometry;
  private squeezed = 0;

  constructor(readonly pigment: number) {
    const metal = new MeshStandardMaterial({ color: 0xc9ccd0, metalness: 1, roughness: 0.34 });
    this.body = new BufferGeometry();
    const index: number[] = [];
    const uv = new Float32Array((RINGS + 1) * (SIDES + 1) * 2);
    for (let r = 0; r <= RINGS; r++) {
      for (let s = 0; s <= SIDES; s++) {
        const o = r * (SIDES + 1) + s;
        uv[o * 2] = s / SIDES; uv[o * 2 + 1] = 1 - r / RINGS;
        if (r < RINGS && s < SIDES) index.push(o, o + SIDES + 1, o + 1, o + 1, o + SIDES + 1, o + SIDES + 2);
      }
    }
    this.body.setAttribute('position', new BufferAttribute(new Float32Array((RINGS + 1) * (SIDES + 1) * 3), 3));
    this.body.setAttribute('uv', new BufferAttribute(uv, 2));
    this.body.setIndex(index);
    this.shape();
    const { map, metalnessMap } = label(pigment);
    const skin = new MeshStandardMaterial({ map, metalnessMap, roughnessMap: metalnessMap, metalness: 1, roughness: 0.55 });
    const front = -TUBE.length / 2;
    const shoulder = new Mesh(new CylinderGeometry(0.0042, TUBE.radius, 0.005, SIDES).rotateX(-Math.PI / 2).translate(0, 0, front - 0.0025), metal);
    const neck = new Mesh(new CylinderGeometry(0.0034, 0.0036, 0.007, 18).rotateX(-Math.PI / 2).translate(0, 0, front - 0.0075), metal);
    this.cap = new Mesh(new CylinderGeometry(0.0058, 0.0066, 0.011, 20).rotateX(-Math.PI / 2).translate(0, 0, front - 0.0105),
      new MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.42 }));
    const [r, g, b] = paintColor(pigment);
    const wet = new MeshStandardMaterial({ roughness: 0.18 });
    wet.color.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
    this.bead = new Mesh(new CylinderGeometry(0.0026, 0.003, 0.006, 14).rotateX(-Math.PI / 2).translate(0, 0, front - 0.0125), wet);
    this.bead.visible = false;
    this.group.add(new Mesh(this.body, skin), shoulder, neck, this.cap, this.bead);
    this.group.traverse((o) => { o.castShadow = o.receiveShadow = true; });
  }

  /** Mynningen i tubens koordinater. */
  static readonly NOZZLE = -TUBE.length / 2 - 0.013;

  hold(held: boolean): void { this.cap.visible = !held; if (!held) this.bead.visible = false; }

  squeeze(on: boolean, dt: number): void {
    this.bead.visible = on;
    if (!on) return;
    // Tuben plattas till bakifrån när den töms, men tar aldrig riktigt slut.
    this.squeezed += (0.62 - this.squeezed) * dt * 0.05;
    this.shape();
  }

  /** Rund framme, hopklämd till ett veck längst bak. */
  private shape(): void {
    const position = this.body.attributes.position as BufferAttribute;
    for (let r = 0; r <= RINGS; r++) {
      const t = r / RINGS;
      const start = 0.25 - this.squeezed * 0.35;
      const k = Math.min(1, Math.max(0, (t - start) / (0.94 - start)));
      const flat = Math.max(0.045, 1 - k ** (1.35 - this.squeezed * 0.7));
      const wide = TUBE.radius * (1 + 0.42 * (1 - flat));
      const fold = t > 0.93 ? 1.8 : 1;
      for (let s = 0; s <= SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2;
        const dent = 1 + this.squeezed * 0.12 * Math.sin(a * 2 + t * 9) * k;
        position.setXYZ(r * (SIDES + 1) + s, Math.cos(a) * wide, Math.sin(a) * TUBE.radius * flat * fold * dent, (t - 0.5) * TUBE.length);
      }
    }
    position.needsUpdate = true;
    this.body.computeVertexNormals();
  }
}

const sample = new Float32Array(PIGMENTS.length + 1), rgb = new Float64Array(3);
export function paintColor(pigment: number): [number, number, number] {
  sample.fill(0);
  sample[pigment] = 400;
  filmColor(sample, 0, 0.9, 0.9, 0.9, rgb);
  return [toSrgb(rgb[0]!), toSrgb(rgb[1]!), toSrgb(rgb[2]!)];
}

function label(pigment: number): { map: CanvasTexture; metalnessMap: CanvasTexture } {
  const make = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 512;
    return [canvas, canvas.getContext('2d')!];
  };
  const [canvas, c] = make(), [mask, m] = make();
  c.fillStyle = '#cfd2d6'; c.fillRect(0, 0, 512, 512);
  c.fillStyle = '#f4f1ea'; c.fillRect(0, 70, 512, 330);
  c.fillStyle = `rgb(${paintColor(pigment).join()})`; c.fillRect(0, 70, 512, 120);
  c.fillStyle = '#26241f';
  c.textAlign = 'center';
  // Texten läses med mynningen åt vänster, på både över- och undersidan.
  for (const x of [128, 384]) {
    c.save();
    c.translate(x, 295);
    c.rotate(x < 256 ? -Math.PI / 2 : Math.PI / 2);
    c.font = '600 34px Georgia, serif';
    c.fillText(PIGMENTS[pigment]!.name, 0, 2, 200);
    c.font = '20px system-ui, sans-serif';
    c.fillText('40 ml', 0, 34);
    c.restore();
  }
  // Grön kanal: strävhet, blå: metall.
  m.fillStyle = 'rgb(0,150,255)'; m.fillRect(0, 0, 512, 512);
  m.fillStyle = 'rgb(0,200,0)'; m.fillRect(0, 70, 512, 330);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return { map, metalnessMap: new CanvasTexture(mask) };
}
