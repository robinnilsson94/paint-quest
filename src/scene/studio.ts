import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Group,
  LatheGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, PMREMGenerator, Scene, ShadowMaterial, SRGBColorSpace, Vector2, type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Cup } from '../paint/brush';
import { filmColor, WATER } from '../paint/pigments';
import { PaintSurface } from '../paint/surface';
import { BLOBS, CANVAS, CUP, JAR, NOTE, PALETTE, paletteEdge } from './layout';
import { SurfaceView } from './surfaceView';
import { grain, noise, woodTexture } from './wood';

const RELIEF = 6000; // µm

/** Dukens väv: trådar över och under varandra. */
function weave(x: number, y: number): number {
  const period = 3.6;
  // Trådarna är spunna: de slingrar sig lite och är olika tjocka.
  const u = (x + 1.6 * noise(x * 0.05, y * 0.09)) / period, v = (y + 1.6 * noise(x * 0.09 + 50, y * 0.05)) / period;
  const i = Math.floor(u), j = Math.floor(v);
  const a = Math.sin(Math.PI * (u - i)), b = Math.sin(Math.PI * (v - j));
  const warp = (i + j) & 1;
  const thread = warp ? a * (0.5 + 0.5 * b) : b * (0.5 + 0.5 * a);
  const thickness = warp ? noise(i * 1.7, y * 0.04) : noise(j * 1.7 + 90, x * 0.04);
  return Math.min(1, thread * (0.68 + 0.3 * thickness + 0.25 * noise(x * 0.35, y * 0.35)));
}

/** Allt som står på bordet. */
export class Studio {
  readonly scene = new Scene();
  /** Origo på bordet. Flyttas när uppställningen placeras. */
  readonly setup = new Group();
  readonly canvas: SurfaceView;
  readonly palette: SurfaceView;
  readonly jar = new Group();
  readonly cup = new Group();
  private readonly water: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly waterTop: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly ripple = { value: 0 };
  private readonly time = { value: 0 };

  constructor(renderer: WebGLRenderer) {
    const { scene, setup } = this;
    const pmrem = new PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    scene.environment = pmrem.fromScene(room, 0.03).texture;
    scene.environmentIntensity = 0.42;
    room.dispose();
    pmrem.dispose();
    scene.add(setup);

    const light = new DirectionalLight(0xfff3e2, 1.7);
    light.position.set(-0.55, 1.25, 0.75);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.radius = 4;
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.002;
    Object.assign(light.shadow.camera, { left: -0.7, right: 0.7, top: 0.6, bottom: -0.45, near: 0.3, far: 2.8 });
    setup.add(light, light.target);

    const shadow = new Mesh(new PlaneGeometry(1.5, 1).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.35, depthWrite: false }));
    shadow.position.y = 0.0005;
    shadow.receiveShadow = true;
    setup.add(shadow);

    const wood = woodTexture([214, 170, 116], [150, 101, 56]);
    this.canvas = this.buildCanvas(wood);
    this.palette = this.buildPalette();
    [this.water, this.waterTop] = this.buildCup();
    this.buildJar();
    this.buildNote();
  }

  private buildCanvas(wood: CanvasTexture): SurfaceView {
    const { width, height, depth, tilt, bottom, z } = CANVAS;
    const surface = new PaintSurface({
      width, height, cell: 0.4 / 1280, toothRoughness: 0.92, toothHeight: 55, emboss: 2.4, dries: true, reliefMax: RELIEF, tooth: weave,
      ground: (_x, _y, out) => { out[0] = 0.86; out[1] = 0.85; out[2] = 0.82; },
    });
    const view = new SurfaceView(surface, new PlaneGeometry(width, height));
    const easel = new Group();
    easel.position.set(0, 0, z);
    const board = new Group();
    board.position.set(0, bottom, 0);
    board.rotation.x = -tilt;
    view.mesh.position.set(0, height / 2, depth / 2);
    const cloth = new MeshStandardMaterial({ color: 0xefece4, roughness: 0.95 });
    const body = shaded(new Mesh(new BoxGeometry(width, height, depth), cloth));
    body.position.set(0, height / 2, -0.0004);
    const material = new MeshStandardMaterial({ map: wood, roughness: 0.62 });
    // Träets sidor sedda rakt från kanten lyste annars igenom duken som tunna streck.
    Object.assign(material, { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 1 });
    const beam = (length: number, w: number, d: number): Mesh => {
      const geometry = new BoxGeometry(length, w, d);
      const uv = geometry.attributes.uv!;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * length * 4, uv.getY(i) * w * 16);
      return shaded(new Mesh(geometry, material));
    };
    const mast = beam(0.47, 0.028, 0.014);
    mast.rotation.z = Math.PI / 2;
    mast.position.set(0, 0.2, -depth / 2 - 0.008);
    const ledge = beam(0.3, 0.014, 0.05);
    ledge.position.set(0, -0.007, 0);
    const lip = beam(0.3, 0.012, 0.006);
    lip.position.set(0, 0.0, 0.024);
    const clamp = beam(0.07, 0.03, 0.034);
    clamp.position.set(0, height + 0.014, 0);
    const brace = beam(0.26, 0.02, 0.012);
    brace.position.set(0, 0.035, -depth / 2 - 0.02);
    board.add(body, view.mesh, mast, ledge, lip, clamp, brace);
    for (const side of [-1, 1]) {
      const leg = beam(0.46, 0.02, 0.013);
      leg.rotation.z = Math.PI / 2 + side * 0.33;
      leg.position.set(side * 0.085, 0.135, -depth / 2 - 0.031);
      board.add(leg);
    }
    const back = beam(0.4, 0.02, 0.013);
    back.rotation.set(0, Math.PI / 2, 0);
    const strut = new Group();
    strut.add(back);
    strut.position.set(0, 0.185, -0.155);
    strut.rotation.x = -1.18;
    easel.add(board, strut);
    this.setup.add(easel);
    return view;
  }

  private buildPalette(): SurfaceView {
    const { width, height, thickness, x, z, yaw, lift } = PALETTE;
    const cell = 0.0005;
    const surface = new PaintSurface({
      width, height, cell, toothRoughness: 0.42, reliefMax: RELIEF,
      ground: (cx, cy, out) => {
        const g = grain(cx * cell * 100 + 40, cy * cell * 100 + 11);
        out[0] = 0.4 + 0.24 * g; out[1] = 0.21 + 0.19 * g; out[2] = 0.085 + 0.12 * g;
      },
    }, BLOBS);
    const rings = 64, segments = 144;
    const positions: number[] = [0, 0, 0], uvs: number[] = [0.5, 0.5], index: number[] = [];
    for (let r = 1; r <= rings; r++) {
      for (let s = 0; s < segments; s++) {
        const [ex, ey] = paletteEdge((s / segments) * Math.PI * 2);
        const px = (ex * r) / rings, py = (ey * r) / rings;
        positions.push(px, py, 0);
        uvs.push(px / width + 0.5, py / height + 0.5);
        const next = (s + 1) % segments, a = 1 + (r - 1) * segments;
        if (r === 1) index.push(0, 1 + s, 1 + next);
        else index.push(a - segments + s, a + s, a + next, a - segments + s, a + next, a - segments + next);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const view = new SurfaceView(surface, geometry, RELIEF * 1e-6);
    const group = new Group();
    group.position.set(x, lift + thickness, z);
    group.rotation.set(-Math.PI / 2 + 0.03, yaw, 0, 'YXZ');

    const edge: number[] = [], edgeIndex: number[] = [];
    for (let s = 0; s <= segments; s++) {
      const [ex, ey] = paletteEdge((s / segments) * Math.PI * 2);
      edge.push(ex, ey, 0, ex, ey, -thickness);
      if (s < segments) { const a = s * 2; edgeIndex.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const rim = new BufferGeometry();
    rim.setAttribute('position', new BufferAttribute(new Float32Array(edge), 3));
    rim.setIndex(edgeIndex);
    rim.computeVertexNormals();
    group.add(view.mesh, shaded(new Mesh(rim, new MeshStandardMaterial({ color: 0xa8713c, roughness: 0.6, side: DoubleSide }))));
    this.setup.add(group);
    return view;
  }

  private buildCup(): [Mesh<BufferGeometry, MeshStandardMaterial>, Mesh<BufferGeometry, MeshStandardMaterial>] {
    const { radius, height, water: level, x, z } = CUP;
    this.cup.position.set(x, 0, z);
    const glass = new MeshStandardMaterial({
      color: 0xf4fbff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.16, side: DoubleSide, depthWrite: false, envMapIntensity: 2.2,
    });
    const profile = [[0, 0.0015], [radius - 0.003, 0.0015], [radius, 0.005], [radius, height - 0.001], [radius - 0.0008, height], [radius - 0.002, height - 0.001], [radius - 0.002, 0.007]];
    const shell = new Mesh(new LatheGeometry(profile.map(([a, b]) => new Vector2(a, b)), 48), glass);
    shell.renderOrder = 3;
    const inner = radius - 0.0025;
    const liquid = new MeshStandardMaterial({ roughness: 0.1, transparent: true, depthWrite: false });
    const body = new Mesh(new CylinderGeometry(inner, inner, level - 0.007, 40, 1, true).translate(0, (level + 0.007) / 2, 0), liquid);
    body.renderOrder = 1;
    const surface = liquid.clone();
    surface.roughness = 0.05;
    surface.onBeforeCompile = (shader) => {
      shader.uniforms.ripple = this.ripple;
      shader.uniforms.time = this.time;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRing;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRing = position.xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vRing;\nuniform float ripple;\nuniform float time;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          float ring = length( vRing );
          vec2 slope = vRing / max( ring, 1e-4 ) * cos( ring * 900.0 - time * 22.0 );
          slope += 0.6 * vec2( cos( vRing.y * 420.0 + time * 13.0 ), sin( vRing.x * 380.0 - time * 11.0 ) );
          normal = normalize( normal + ( viewMatrix * vec4( slope.x, 0.0, slope.y, 0.0 ) ).xyz * ripple );`);
    };
    const top = new Mesh(new CircleGeometry(inner, 40).rotateX(-Math.PI / 2).translate(0, level, 0), surface);
    top.renderOrder = 2;
    this.cup.add(body, top, shell);
    this.setup.add(this.cup);
    return [body, top];
  }

  private buildJar(): void {
    const { radius, height, x, z } = JAR;
    const profile = [[0, 0], [radius * 0.86, 0], [radius * 0.9, 0.003], [radius, height - 0.002], [radius - 0.0015, height], [radius - 0.004, height - 0.002], [radius * 0.82, 0.006], [0, 0.006]];
    const jar = shaded(new Mesh(
      new LatheGeometry(profile.map(([a, b]) => new Vector2(a, b)), 48),
      new MeshStandardMaterial({ color: 0xe9e6df, roughness: 0.55, side: DoubleSide }),
    ));
    this.jar.position.set(x, 0, z);
    this.jar.add(jar);
    this.setup.add(this.jar);
  }

  private buildNote(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1050; canvas.height = 740;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#f7f2e4'; c.fillRect(0, 0, 1050, 740);
    c.fillStyle = '#2d2a26';
    c.font = '600 58px Georgia, serif';
    c.fillText('Så här målar du', 60, 95);
    const rows = [
      ['Måla', 'Rör duken med penseln. Tryck hårdare för bredare streck.'],
      ['Ta färg', 'Doppa i en klick på paletten och dra runt lite.'],
      ['Blanda', 'Dra ihop färger mitt på paletten.'],
      ['Tvätta', 'Rör om i vattnet tills borsten är ren.'],
      ['Byt pensel', 'Spak åt sidan, eller rör en pensel i burken och tryck.'],
      ['Byt hand', 'Avtryckaren på andra kontrollen.'],
      ['Spara', 'Tryck in spaken. Allt sparas också av sig självt.'],
      ['Flytta allt', 'B eller Y.'],
      ['Ny duk, nytt vatten', 'Håll in B eller Y.'],
    ];
    rows.forEach(([title, text], i) => {
      const y = 165 + i * 65;
      c.font = '600 31px system-ui, sans-serif';
      c.fillText(title!, 60, y);
      c.font = '27px system-ui, sans-serif';
      c.fillText(text!, i === 8 ? 380 : 250, y);
    });
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    const note = new Mesh(new PlaneGeometry(NOTE.width, NOTE.height).rotateX(-Math.PI / 2), new MeshStandardMaterial({ map: texture, roughness: 0.95 }));
    note.position.set(NOTE.x, 0.0015, NOTE.z);
    note.rotation.y = 0.05;
    note.receiveShadow = true;
    this.setup.add(note);
  }

  /** Vattnets färg efter hur mycket pigment som sköljts ut. `stir` är farten i vattnet. */
  updateCup(cup: Cup, dt: number, stir: number): void {
    this.time.value += dt;
    this.ripple.value += (Math.min(0.22, stir * 0.9) - this.ripple.value) * Math.min(1, dt * (stir > 0 ? 8 : 1.4));
    let total = 0;
    for (let i = 0; i < WATER; i++) { film[i] = cup.pigment[i]! * 0.3; total += cup.pigment[i]!; }
    filmColor(film, 0, 0.78, 0.86, 0.88, rgb);
    const opacity = 0.14 + 0.8 * (1 - Math.exp(-total / 45));
    for (const { material } of [this.water, this.waterTop]) {
      material.color.setRGB(rgb[0]!, rgb[1]!, rgb[2]!);
      material.opacity = opacity;
    }
    this.waterTop.material.opacity = Math.min(1, opacity + 0.12);
  }
}

const film = new Float64Array(WATER);
const rgb = new Float64Array(3);
function shaded(mesh: Mesh): Mesh {
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
