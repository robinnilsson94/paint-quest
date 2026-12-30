import {
  Box2, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NoColorSpace, RGBAFormat,
  SRGBColorSpace, UnsignedByteType, Vector2, type WebGLRenderer,
} from 'three';
import type { PaintSurface, Rect } from '../paint/surface';

/** Visar en målad yta. Bara det område som ändrats skickas till grafikkortet. */
export class SurfaceView {
  readonly mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly targets: [DataTexture, DataTexture];
  private readonly sources: [DataTexture, DataTexture];
  private readonly region = new Box2();
  private readonly corner = new Vector2();
  private ready = false;

  constructor(readonly surface: PaintSurface, geometry: BufferGeometry, reliefMeters = 0, readonly clear = false) {
    const make = (data: Uint8Array, srgb: boolean, mipmaps: boolean): DataTexture => {
      const texture = new DataTexture(data as Uint8Array<ArrayBuffer>, surface.columns, surface.rows, RGBAFormat, UnsignedByteType);
      texture.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
      texture.magFilter = LinearFilter;
      texture.minFilter = mipmaps ? LinearMipmapLinearFilter : LinearFilter;
      texture.generateMipmaps = mipmaps;
      texture.anisotropy = mipmaps ? 8 : 1;
      return texture;
    };
    surface.compose();
    this.targets = [make(surface.color, true, true), make(surface.normal, false, true)];
    this.sources = [make(surface.color, true, false), make(surface.normal, false, false)];
    for (const texture of this.targets) texture.needsUpdate = true;

    const material = new MeshStandardMaterial({ map: this.targets[0], normalMap: this.targets[1], roughness: clear ? 0.38 : 1 });
    if (clear) Object.assign(material, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    material.onBeforeCompile = (shader) => {
      if (!clear) shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>', 'float roughnessFactor = texture2D( map, vMapUv ).a;',
      );
      if (reliefMeters > 0) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\ntransformed += objectNormal * texture2D( normalMap, uv ).a * ${reliefMeters.toFixed(5)};`,
        ).replace('#include <common>', '#include <common>\nuniform sampler2D normalMap;');
      }
    };
    material.customProgramCacheKey = () => `paint-${reliefMeters}-${clear}`;
    this.mesh = new Mesh(geometry, material);
    this.mesh.receiveShadow = true;
  }

  update(renderer: WebGLRenderer): void {
    const areas = this.surface.compose();
    if (!this.ready) {
      for (const texture of this.targets) renderer.initTexture(texture);
      this.ready = true;
      return;
    }
    areas.forEach((rect, i) => {
      // De förminskade nivåerna räknas om en gång, efter sista området.
      for (const texture of this.targets) texture.generateMipmaps = i === areas.length - 1;
      this.send(renderer, rect);
    });
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    for (const texture of [...this.targets, ...this.sources]) texture.dispose();
  }

  private send(renderer: WebGLRenderer, rect: Rect): void {
    this.region.min.set(rect.x0, rect.y0);
    this.region.max.set(rect.x1 + 1, rect.y1 + 1);
    this.corner.set(rect.x0, rect.y0);
    for (let i = 0; i < 2; i++) renderer.copyTextureToTexture(this.sources[i]!, this.targets[i]!, this.region, this.corner);
  }
}
