import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from 'three';

/** En liten skylt med en eller två rader text. */
export class Label {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;

  constructor(width: number, height: number, pixels: number, private readonly dark = true) {
    const canvas = document.createElement('canvas');
    canvas.width = pixels;
    canvas.height = Math.round((pixels * height) / width);
    this.context = canvas.getContext('2d')!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ map: this.texture, toneMapped: false }));
  }

  write(...lines: string[]): void {
    const { context: c } = this;
    const { width, height } = c.canvas;
    c.fillStyle = this.dark ? '#22262b' : '#f7f2e4';
    c.fillRect(0, 0, width, height);
    c.fillStyle = this.dark ? '#fff' : '#2d2a26';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    lines.forEach((line, i) => {
      c.font = `${i ? 400 : 600} ${Math.round((height / lines.length) * (i ? 0.42 : 0.5))}px system-ui, sans-serif`;
      c.fillText(line, width / 2, (height * (i + 0.5)) / lines.length, width * 0.95);
    });
    this.texture.needsUpdate = true;
  }
}
