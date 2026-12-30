import {
  Box3, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, CylinderGeometry, DirectionalLight, DoubleSide, Group, LatheGeometry,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, PMREMGenerator, Scene, ShadowMaterial, SRGBColorSpace, TorusGeometry,
  Vector2, Vector3, type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Cup } from '../paint/brush';
import type { Support } from '../paint/medium';
import { filmColor, WATER } from '../paint/pigments';
import { PaintSurface } from '../paint/surface';
import { ARRANGEMENTS, BLOBS, CANVAS, CUP, JAR, NOTE, PALETTE, paletteEdge, TABLE, THUMB, type PropName, type Spacing } from './layout';
import { boxSides, Paintable } from './paintable';
import { SurfaceView } from './surfaceView';
import { grain, noise, woodTextures } from './wood';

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

/** Akvarellpapper: mjuka oregelbundna gropar i flera storlekar. */
function paperGrain(x: number, y: number): number {
  const bumps = 0.55 * noise(x * 0.16, y * 0.16) + 0.3 * noise(x * 0.37 + 20, y * 0.37) + 0.15 * noise(x * 0.9, y * 0.9 + 70);
  return Math.min(1, Math.max(0, 0.3 + (bumps - 0.5) * 1.9 + 0.35));
}

/** Ett föremål som går att ta upp och flytta. Origo är på undersidan. */
export class Prop {
  readonly group = new Group();
  /** Föremålets storlek i egna koordinater. Används för att veta när en hand är nära. */
  readonly box = new Box3();
  readonly shade: Mesh<PlaneGeometry, MeshBasicMaterial>;

  constructor(readonly name: PropName, shadeSize: [number, number], private readonly darkness: number) {
    this.shade = new Mesh(new PlaneGeometry(...shadeSize).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ map: softSpot(), transparent: true, depthWrite: false, color: 0x000000 }));
    this.shade.renderOrder = -1;
  }

  /** Den mjuka skuggan precis under föremålet. Den försvinner när det lyfts. */
  grounded(): void {
    const { position, rotation } = this.group;
    this.shade.position.set(position.x, 0.0008, position.z);
    this.shade.rotation.y = rotation.y;
    this.shade.material.opacity = this.darkness * Math.max(0, 1 - Math.abs(position.y) / 0.03);
    this.shade.visible = this.shade.material.opacity > 0.01;
  }
}

let spot: CanvasTexture | null = null;
function softSpot(): CanvasTexture {
  if (spot) return spot;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!;
  const gradient = c.createRadialGradient(64, 64, 20, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.6, 'rgba(255,255,255,.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gradient;
  c.fillRect(0, 0, 128, 128);
  return (spot = new CanvasTexture(canvas));
}

/** Allt som står på bordet. */
export class Studio {
  readonly scene = new Scene();
  /** Origo på bordet. Flyttas när uppställningen placeras. */
  readonly setup = new Group();
  readonly canvas: SurfaceView;
  readonly palette: SurfaceView;
  readonly props: Record<PropName, Prop> = {
    easel: new Prop('easel', [0.4, 0.34], 0.2), palette: new Prop('palette', [0.42, 0.31], 0.75), cup: new Prop('cup', [0.115, 0.115], 0.6),
    jar: new Prop('jar', [0.12, 0.12], 0.75), note: new Prop('note', [0.22, 0.17], 0.25),
  };
  /** Allt som går att måla på. Duken och paletten först. */
  readonly paintables: Paintable[] = [];
  private readonly table: Paintable;
  support: Support = 'canvas';
  private readonly wood = woodTextures([216, 172, 118], [146, 98, 54]);
  private readonly waterParts: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
  private readonly uniforms = { ripple: { value: 0 }, time: { value: 0 }, cloud: { value: 0 }, dye: { value: new Vector3(1, 1, 1) } };
  private lastPigment = 0;

  constructor(renderer: WebGLRenderer) {
    const { scene, setup, props } = this;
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
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.radius = 5;
    light.shadow.bias = -0.0003;
    light.shadow.normalBias = 0.0015;
    Object.assign(light.shadow.camera, { left: -0.8, right: 0.8, top: 0.65, bottom: -0.5, near: 0.3, far: 2.8 });
    setup.add(light, light.target);

    const shadow = new Mesh(new PlaneGeometry(1.6, 1.1).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.32, depthWrite: false }));
    shadow.position.y = 0.0005;
    shadow.receiveShadow = true;
    setup.add(shadow);

    this.canvas = this.buildEasel();
    this.palette = this.buildPalette();
    this.buildCup();
    this.buildJar();
    this.buildNote();
    const table = new Paintable({ kind: 'plane', width: TABLE.width, height: TABLE.depth }, { cell: 0.00125, depth: 0.05 });
    table.object.rotation.x = -Math.PI / 2;
    table.object.position.y = 0.0006;
    setup.add(table.object);
    this.paintables.push(table);
    this.table = table;

    for (const prop of Object.values(props)) {
      setup.add(prop.group, prop.shade);
      prop.group.updateMatrixWorld(true);
      prop.box.setFromObject(prop.group);
    }
    this.arrange('normal');
  }

  arrange(spacing: Spacing): void {
    for (const prop of Object.values(this.props)) {
      const { x, z, yaw } = ARRANGEMENTS[spacing][prop.name];
      this.setup.add(prop.group);
      prop.group.position.set(x, 0, z);
      prop.group.rotation.set(0, yaw, 0);
    }
    this.setup.updateMatrixWorld(true);
  }

  /** Tar ett nytt underlag: duk för akryl, papper för vattenfärger. */
  renew(support: Support): void {
    if (support !== this.support) {
      this.support = support;
      this.canvas.surface.texture(support === 'paper' ? paperGrain : weave);
    }
    this.canvas.surface.clear();
  }

  /** Torkar bort färg från allt utom duken och paletten. */
  /** Bordets färglager är stort. Det skapas i förväg så att det inte hackar när den första droppen landar. */
  prepare(): void { this.table.surface(); }

  wipe(): void { for (const paintable of this.paintables) paintable.wipe(); }

  update(dt: number, renderer: WebGLRenderer): void {
    for (const paintable of this.paintables) paintable.update(dt, renderer);
    for (const prop of Object.values(this.props)) prop.grounded();
  }

  /** En träbit, längst i X, med avrundade kanter. */
  private beam(material: MeshStandardMaterial, length: number, width: number, depth: number, sides = true): Group {
    const geometry = new RoundedBoxGeometry(length, width, depth, 2, Math.min(width, depth) * 0.14);
    const uv = geometry.attributes.uv!, position = geometry.attributes.position!, normal = geometry.attributes.normal!;
    const shift = this.paintables.length * 0.137;
    for (let i = 0; i < uv.count; i++) {
      // Ådringen följer träets längd på alla sidor.
      const flat = Math.abs(normal.getY(i)) > Math.abs(normal.getZ(i));
      uv.setXY(i, position.getX(i) / 0.24 + shift, (flat ? position.getZ(i) + 0.31 : position.getY(i)) / 0.06 + shift);
    }
    const group = new Group();
    group.add(shaded(new Mesh(geometry, material)));
    if (sides) this.paintables.push(...boxSides(group, length, width, depth));
    return group;
  }

  private buildEasel(): SurfaceView {
    const { width, height, depth, tilt, bottom } = CANVAS;
    const surface = new PaintSurface({
      width, height, cell: 0.4 / 1280, toothRoughness: 0.92, toothHeight: 55, emboss: 2.4, dries: true, reliefMax: RELIEF, tooth: weave,
      ground: (_x, _y, out) => { out[0] = 0.86; out[1] = 0.85; out[2] = 0.82; },
    });
    const view = new SurfaceView(surface, new PlaneGeometry(width, height));
    const front = new Paintable({ kind: 'plane', width, height }, { depth: 0.09 }, view);
    front.object.position.set(0, height / 2, depth / 2 + 0.0002);
    this.paintables.unshift(front);

    const { group } = this.props.easel;
    const board = new Group();
    board.position.set(0, bottom, 0);
    board.rotation.x = -tilt;
    const cloth = new MeshStandardMaterial({ color: 0xece8de, roughness: 0.95 });
    const body = shaded(new Mesh(new RoundedBoxGeometry(width, height, depth, 2, 0.0016), cloth));
    body.position.set(0, height / 2, 0);
    const edges = boxSides(body, width, height, depth);
    this.paintables.push(edges[1]!, edges[2]!, edges[3]!);
    for (const side of [-1, 1]) {
      const edge = new Paintable({ kind: 'plane', width: depth, height }, { depth: 0.03 });
      edge.object.position.x = (side * width) / 2;
      edge.object.rotation.y = (side * Math.PI) / 2;
      body.add(edge.object);
      this.paintables.push(edge);
    }

    const material = new MeshStandardMaterial({ ...this.wood, roughness: 1 });
    // Träets sidor sedda rakt från kanten lyste annars igenom duken som tunna streck.
    Object.assign(material, { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 1 });
    const place = (beam: Group, x: number, y: number, z: number): Group => { beam.position.set(x, y, z); return beam; };
    const behind = -depth / 2;
    const mast = place(this.beam(material, 0.47, 0.028, 0.014), 0, 0.2, behind - 0.008);
    mast.rotation.z = Math.PI / 2;
    const clamp = place(this.beam(material, 0.07, 0.03, 0.034), 0, height + 0.0155, 0);
    board.add(body, front.object, mast, clamp,
      place(this.beam(material, 0.3, 0.014, 0.05), 0, -0.0075, 0), place(this.beam(material, 0.3, 0.012, 0.006), 0, 0.0, 0.0245),
      place(this.beam(material, 0.26, 0.02, 0.012), 0, 0.035, behind - 0.021));
    for (const side of [-1, 1]) {
      const leg = place(this.beam(material, 0.46, 0.02, 0.013), side * 0.085, 0.135, behind - 0.0315);
      leg.rotation.z = Math.PI / 2 + side * 0.33;
      board.add(leg);
    }
    const strut = new Group();
    const back = this.beam(material, 0.4, 0.02, 0.013);
    back.rotation.set(0, Math.PI / 2, 0);
    strut.add(back);
    strut.position.set(0, 0.185, -0.155);
    strut.rotation.x = -1.18;

    // Mässingsskruvar med vingmuttrar håller ihop det.
    const brass = new MeshStandardMaterial({ color: 0xc79a4b, metalness: 1, roughness: 0.32 });
    const bolt = (x: number, y: number, z: number): void => {
      const screw = new Group();
      screw.add(shaded(new Mesh(new CylinderGeometry(0.0045, 0.0052, 0.004, 20).rotateX(Math.PI / 2), brass)));
      screw.add(new Mesh(new CylinderGeometry(0.0022, 0.0022, 0.008, 12).rotateX(Math.PI / 2).translate(0, 0, 0.003), brass));
      for (const wing of [-1, 1]) {
        const part = shaded(new Mesh(new TorusGeometry(0.0034, 0.0013, 8, 16), brass));
        part.position.set(wing * 0.0068, 0.0016, 0.002);
        part.scale.set(1.2, 0.9, 1);
        screw.add(part);
      }
      screw.position.set(x, y, z);
      board.add(screw);
    };
    bolt(0, height + 0.0155, 0.019);
    bolt(0.085, -0.0072, 0.029);
    bolt(-0.085, -0.0072, 0.029);
    group.add(board, strut);
    return view;
  }

  private buildPalette(): SurfaceView {
    const { width, height, thickness, lift } = PALETTE;
    const cell = 0.0005;
    const surface = new PaintSurface({
      width, height, cell, toothRoughness: 0.4, toothHeight: 14, emboss: 1.2, reliefMax: RELIEF,
      tooth: (x, y) => grain(x * cell * 100 + 40, y * cell * 100 + 11),
      ground: (cx, cy, out) => {
        const g = grain(cx * cell * 100 + 40, cy * cell * 100 + 11);
        out[0] = 0.4 + 0.24 * g; out[1] = 0.21 + 0.19 * g; out[2] = 0.085 + 0.12 * g;
        // Tumhålet och svaga spår av gammal färg som oljan dragit in.
        const x = (cx + 0.5) * cell - width / 2, y = (cy + 0.5) * cell - height / 2;
        const hole = Math.hypot(x - THUMB.x, y - THUMB.y) / THUMB.radius;
        const shade = hole < 1 ? 0.06 + 0.1 * hole : 1 - 0.3 * Math.exp(-(((hole - 1) / 0.12) ** 2));
        const stain = Math.max(0, noise(cx * 0.018 + 3, cy * 0.018) - 0.62) * 0.7 * Math.max(0, 1 - Math.hypot(x / 0.13, (y + 0.02) / 0.08));
        out[0] = (out[0]! * (1 - stain)) * shade; out[1] = (out[1]! * (1 - stain * 0.8)) * shade; out[2] = (out[2]! * (1 - stain * 0.3)) * shade;
      },
    }, BLOBS);
    const rings = 72, segments = 160;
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
    const covers = (x: number, y: number): boolean =>
      Math.abs((2 * x) / width) ** 2.5 + Math.abs((2 * y) / height) ** 2.5 < 1 && Math.hypot(x - THUMB.x, y - THUMB.y) > THUMB.radius;
    const top = new Paintable({ kind: 'plane', width, height }, { depth: 0.09, covers }, view);
    this.paintables.splice(1, 0, top);
    top.object.position.y = lift + thickness;
    top.object.rotation.x = -Math.PI / 2;

    // Kanten är avrundad: tre ringar neråt och inåt.
    const edge: number[] = [], edgeUv: number[] = [], edgeIndex: number[] = [];
    const profile = [[1, 0], [1.006, -0.0014], [1.006, -thickness + 0.002], [0.988, -thickness]];
    for (let s = 0; s <= segments; s++) {
      const [ex, ey] = paletteEdge((s / segments) * Math.PI * 2);
      profile.forEach(([k, z], p) => {
        edge.push(ex * k!, ey * k!, z!);
        edgeUv.push((s / segments) * 4, p * 0.04);
        if (s < segments && p < profile.length - 1) {
          const a = s * profile.length + p, b = a + profile.length;
          edgeIndex.push(a, a + 1, b, a + 1, b + 1, b);
        }
      });
    }
    const rim = new BufferGeometry();
    rim.setAttribute('position', new BufferAttribute(new Float32Array(edge), 3));
    rim.setAttribute('uv', new BufferAttribute(new Float32Array(edgeUv), 2));
    rim.setIndex(edgeIndex);
    rim.computeVertexNormals();
    top.object.add(shaded(new Mesh(rim, new MeshStandardMaterial({ ...this.wood, color: 0xd9b48a, roughness: 1, side: DoubleSide }))));
    this.props.palette.group.add(top.object);
    return view;
  }

  private buildCup(): void {
    const { radius, height, water: level } = CUP;
    const { group } = this.props.cup;
    const glass = new MeshStandardMaterial({
      color: 0xf1faf8, roughness: 0.03, metalness: 0, transparent: true, side: DoubleSide, depthWrite: false, envMapIntensity: 2.6,
    });
    glass.onBeforeCompile = (shader) => {
      // Glas syns mest i kanterna, där blicken snuddar längs ytan.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float rim = pow( 1.0 - abs( dot( normalize( normal ), normalize( vViewPosition ) ) ), 2.6 );
        diffuseColor.a = clamp( 0.05 + 0.6 * rim + 0.5 * dot( reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3( 0.333 ) ), 0.0, 0.9 );
        #include <opaque_fragment>`);
    };
    // Tjock botten, rak vägg och rundad kant.
    const wall = 0.0019;
    const profile = [
      [0, 0.0006], [radius - 0.005, 0.0006], [radius - 0.0014, 0.0016], [radius - 0.0002, 0.005], [radius, 0.012], [radius, height - 0.0012],
      [radius - wall / 2, height], [radius - wall, height - 0.0012], [radius - wall, 0.0105], [radius - 0.006, 0.0075], [0, 0.007],
    ];
    const shell = new Mesh(new LatheGeometry(profile.map(([a, b]) => new Vector2(a, b)), 64), glass);
    shell.renderOrder = 3;
    shell.castShadow = false;
    const inner = radius - wall - 0.0002;
    const liquid = (top: boolean): MeshStandardMaterial => {
      const material = new MeshStandardMaterial({ roughness: top ? 0.04 : 0.12, transparent: true, depthWrite: false, envMapIntensity: 1.4 });
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.uniforms);
        shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPlace;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying vec3 vPlace;
            uniform float ripple, time, cloud;
            uniform vec3 dye;
            float hash3( vec3 p ) { p = fract( p * 0.3183 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
            float soft( vec3 x ) {
              vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
              return mix( mix( mix( hash3( i ), hash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 0 ) ), hash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
                mix( mix( hash3( i + vec3( 0, 0, 1 ) ), hash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 1 ) ), hash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
            }`)
          .replace('#include <color_fragment>', `#include <color_fragment>
            // Nysköljt pigment virvlar som moln innan det blandat sig.
            if ( cloud > 0.01 ) {
              float turn = time * 0.7 + vPlace.y * 28.0;
              vec3 q = vec3( mat2( cos( turn ), - sin( turn ), sin( turn ), cos( turn ) ) * vPlace.xz, vPlace.y - time * 0.004 ).xzy * 85.0;
              float plume = smoothstep( 0.42, 0.78, 0.65 * soft( q ) + 0.35 * soft( q * 2.3 + time * 0.3 ) );
              diffuseColor.rgb = mix( diffuseColor.rgb, dye, plume * cloud * 0.85 );
              diffuseColor.a = mix( diffuseColor.a, 0.95, plume * cloud * 0.7 );
            }`)
          .replace('#include <normal_fragment_maps>', !top ? '#include <normal_fragment_maps>' : `#include <normal_fragment_maps>
            float ring = length( vPlace.xz );
            vec2 slope = vPlace.xz / max( ring, 1e-4 ) * cos( ring * 900.0 - time * 22.0 );
            slope += 0.6 * vec2( cos( vPlace.z * 420.0 + time * 13.0 ), sin( vPlace.x * 380.0 - time * 11.0 ) );
            // Vattnet kryper upp en aning längs glaset.
            slope = slope * ripple - vPlace.xz / max( ring, 1e-4 ) * smoothstep( 0.88, 1.0, ring / ${inner.toFixed(5)} ) * 0.9;
            normal = normalize( normal + ( viewMatrix * vec4( slope.x, 0.0, slope.y, 0.0 ) ).xyz );`);
      };
      material.customProgramCacheKey = () => `water-${top}`;
      return material;
    };
    const body = new Mesh(new CylinderGeometry(inner, inner - 0.0006, level - 0.0085, 56, 1, true).translate(0, (level + 0.0085) / 2, 0), liquid(false));
    body.renderOrder = 1;
    const top = new Mesh(new CircleGeometry(inner, 56).rotateX(-Math.PI / 2).translate(0, level, 0), liquid(true));
    top.renderOrder = 2;
    this.waterParts.push(body, top);
    group.add(body, top, shell);
    const outside = new Paintable({ kind: 'cylinder', radius, height: height - 0.006 }, { cell: 0.0006, renderOrder: 4 });
    outside.object.position.y = height / 2;
    group.add(outside.object);
    this.paintables.push(outside);
  }

  private buildJar(): void {
    const { radius, height } = JAR;
    const profile = [
      [0, 0.001], [radius * 0.9, 0.001], [radius * 0.94, 0.0018], [radius * 0.985, 0.006], [radius, 0.012], [radius, height - 0.004], [radius + 0.0012, height - 0.002],
      [radius + 0.0004, height], [radius - 0.0022, height - 0.0004], [radius - 0.0036, height - 0.004], [radius - 0.004, 0.012], [radius * 0.8, 0.006], [0, 0.006],
    ];
    // Glasyr: blank men lite ojämn, med små mörka stänk.
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 256;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#ece8df'; c.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 260; i++) {
      const r = 0.4 + 1.3 * noise(i * 3.1, 4) ** 3;
      c.fillStyle = `rgba(92,72,52,${0.15 + 0.5 * noise(i * 1.7, 9)})`;
      c.beginPath(); c.arc(512 * noise(i * 7.3, 1.5), 256 * noise(i * 5.9, 7.7), r, 0, 7); c.fill();
    }
    const glaze = new CanvasTexture(canvas);
    glaze.colorSpace = SRGBColorSpace;
    const { group } = this.props.jar;
    group.add(shaded(new Mesh(new LatheGeometry(profile.map(([a, b]) => new Vector2(a, b)), 64), new MeshStandardMaterial({ map: glaze, roughness: 0.27, side: DoubleSide }))));
    const outside = new Paintable({ kind: 'cylinder', radius, height: height - 0.018 }, { cell: 0.0006 });
    outside.object.position.y = height / 2 + 0.004;
    group.add(outside.object);
    this.paintables.push(outside);
  }

  private buildNote(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 1050; canvas.height = 800;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#f6f0e0'; c.fillRect(0, 0, 1050, 800);
    // Pappersfibrer.
    for (let i = 0; i < 700; i++) {
      c.strokeStyle = `rgba(120,96,60,${0.03 + 0.07 * noise(i, 3)})`;
      const x = 1050 * noise(i * 3.7, 0.5), y = 800 * noise(i * 5.3, 8.5), a = 7 * noise(i * 1.9, 2);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 14 * Math.cos(a), y + 14 * Math.sin(a)); c.stroke();
    }
    c.fillStyle = '#2d2a26';
    c.font = '600 54px Georgia, serif';
    c.fillText('Så här målar du', 60, 88);
    const rows = [
      ['Håll i en sak', 'Håll in sidoknappen. Släpper du tappar du den.'],
      ['Måla', 'Rör duken, eller något annat, med penseln.'],
      ['Ta färg', 'Doppa i en klick och dra runt lite.'],
      ['Fyll på', 'Ta en tub, rikta mot paletten och tryck på avtryckaren.'],
      ['Blanda', 'Dra ihop färger mitt på paletten.'],
      ['Tvätta', 'Rör om i vattnet tills borsten är ren.'],
      ['Byt pensel', 'Ta en annan ur burken, eller för spaken åt sidan.'],
      ['Skvätta', 'Svep en blöt pensel snabbt i luften.'],
      ['Flytta', 'Duk, palett, glas, burk och lapp går att ta upp.'],
      ['Meny', 'A, B, X eller Y.'],
    ];
    rows.forEach(([title, text], i) => {
      const y = 150 + i * 62;
      c.font = '600 30px system-ui, sans-serif';
      c.fillText(title!, 60, y);
      c.font = '27px system-ui, sans-serif';
      c.fillText(text!, 285, y);
    });
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    // Hörnen kupar sig en aning, som på en lapp som legat framme.
    const geometry = new PlaneGeometry(NOTE.width, NOTE.height, 12, 10).rotateX(-Math.PI / 2);
    const position = geometry.attributes.position!;
    for (let i = 0; i < position.count; i++) {
      const u = (2 * position.getX(i)) / NOTE.width, v = (2 * position.getZ(i)) / NOTE.height;
      position.setY(i, 0.0014 + 0.004 * (Math.abs(u * v) ** 3) * (u * v > 0 ? 1 : 0.4));
    }
    geometry.computeVertexNormals();
    const { group } = this.props.note;
    const sheet = shaded(new Mesh(geometry, new MeshStandardMaterial({ map: texture, roughness: 0.95, side: DoubleSide })));
    const face = new Paintable({ kind: 'plane', width: NOTE.width * 0.94, height: NOTE.height * 0.94 }, { cell: 0.0005, depth: 0.05 });
    face.object.rotation.x = -Math.PI / 2;
    face.object.position.y = 0.0018;
    group.add(sheet, face.object);
    this.paintables.push(face);
  }

  /** Vattnets färg efter hur mycket pigment som sköljts ut. `stir` är farten i vattnet. */
  updateCup(cup: Cup, dt: number, stir: number): void {
    const { ripple, time, cloud, dye } = this.uniforms;
    time.value += dt * (1 + stir * 3);
    ripple.value += (Math.min(0.22, stir * 0.9) - ripple.value) * Math.min(1, dt * (stir > 0 ? 8 : 1.4));
    let total = 0;
    for (let i = 0; i < WATER; i++) { film[i] = cup.pigment[i]! * 0.3; total += cup.pigment[i]!; }
    const fresh = total - this.lastPigment;
    this.lastPigment = total;
    if (fresh > 0) {
      cloud.value = Math.min(1, cloud.value + fresh * 0.09);
      for (let i = 0; i < WATER; i++) film[i] = cup.pigment[i]! * 4;
      filmColor(film, 0, 0.78, 0.86, 0.88, rgb);
      dye.value.set(rgb[0]!, rgb[1]!, rgb[2]!);
      for (let i = 0; i < WATER; i++) film[i] = cup.pigment[i]! * 0.3;
    }
    cloud.value *= Math.exp(-dt / 7);
    filmColor(film, 0, 0.78, 0.86, 0.88, rgb);
    const opacity = 0.12 + 0.8 * (1 - Math.exp(-total / 45));
    this.waterParts.forEach(({ material }, i) => {
      material.color.setRGB(rgb[0]!, rgb[1]!, rgb[2]!);
      material.opacity = Math.min(1, opacity + i * 0.14);
    });
  }
}

const film = new Float64Array(WATER);
const rgb = new Float64Array(3);
function shaded<T extends Object3D>(mesh: T): T {
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
