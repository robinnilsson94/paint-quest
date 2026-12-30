import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three';

export interface Choice { label: string; chosen?(): boolean; pick(): void; /** Menyn är kvar efter valet. */ stay?: boolean }
export interface Row { title?: string; choices: Choice[] }

const W = 1024, H = 860, WIDTH = 0.44;
const PAD = 44, TOP = 118, ROW = 104, GAP = 14, TITLE = 210;

interface Box { x: number; y: number; w: number; h: number; choice: Choice }

const local = new Vector3(), way = new Vector3();

/** Panel i rummet. Man pekar med kontrollen och väljer med avtryckaren. */
export class Menu {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private boxes: Box[] = [];
  private hovered: Choice | null = null;

  constructor(private readonly rows: Row[]) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    this.context = canvas.getContext('2d')!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.mesh = new Mesh(new PlaneGeometry(WIDTH, (WIDTH * H) / W), new MeshBasicMaterial({ map: this.texture, toneMapped: false, transparent: true, depthTest: false }));
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
    rows.forEach(({ title, choices }, r) => {
      const left = title ? PAD + TITLE : PAD, space = W - PAD - left;
      const w = (space - GAP * (choices.length - 1)) / choices.length;
      choices.forEach((choice, i) => this.boxes.push({ x: left + i * (w + GAP), y: TOP + r * ROW, w, h: ROW - GAP, choice }));
    });
  }

  get open(): boolean { return this.mesh.visible; }

  show(head: Vector3, forward: Vector3): void {
    way.copy(forward).setY(0).normalize();
    this.mesh.position.copy(head).addScaledVector(way, 0.55);
    this.mesh.position.y = head.y - 0.12;
    this.mesh.lookAt(head);
    this.mesh.updateMatrixWorld(true);
    this.mesh.visible = true;
    this.hovered = null;
    this.draw();
  }

  hide(): void { this.mesh.visible = false; }

  /** Var strålen träffar menyn, som avstånd längs strålen. Null om den missar. */
  hit(origin: Vector3, direction: Vector3): { choice: Choice | null; distance: number } | null {
    this.mesh.worldToLocal(local.copy(origin));
    way.copy(direction).transformDirection(this.mesh.matrixWorld.clone().invert());
    if (way.z >= -1e-4) return null;
    const distance = -local.z / way.z;
    if (distance < 0) return null;
    const x = (local.x + way.x * distance) / WIDTH + 0.5, y = 0.5 - (local.y + way.y * distance) / ((WIDTH * H) / W);
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    const px = x * W, py = y * H;
    return { choice: this.boxes.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h)?.choice ?? null, distance };
  }

  /** Sant om något nytt pekas ut. */
  hover(choice: Choice | null): boolean {
    if (choice === this.hovered) return false;
    this.hovered = choice;
    this.draw();
    return choice !== null;
  }

  pick(choice: Choice): void {
    choice.pick();
    if (choice.stay) this.draw();
    else this.hide();
  }

  private draw(): void {
    const { context: c } = this;
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#f3efe6';
    c.beginPath(); c.roundRect(0, 0, W, H, 36); c.fill();
    c.fillStyle = '#25211c';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.font = '600 50px Georgia, serif';
    c.fillText('Meny', PAD, 66);
    this.rows.forEach(({ title }, r) => {
      if (!title) return;
      c.font = '600 32px system-ui, sans-serif';
      c.fillText(title, PAD, TOP + r * ROW + (ROW - GAP) / 2);
    });
    c.textAlign = 'center';
    for (const { x, y, w, h, choice } of this.boxes) {
      const chosen = choice.chosen?.() ?? false, hovered = choice === this.hovered;
      c.fillStyle = chosen ? '#1f4f8a' : hovered ? '#cdbf9f' : '#ddd5c5';
      c.beginPath(); c.roundRect(x, y, w, h, 16); c.fill();
      if (hovered) { c.strokeStyle = '#1f4f8a'; c.lineWidth = 5; c.stroke(); }
      c.fillStyle = chosen ? '#fff' : '#25211c';
      c.font = '600 32px system-ui, sans-serif';
      c.fillText(choice.label, x + w / 2, y + h / 2 + 2, w - 20);
    }
    this.texture.needsUpdate = true;
  }
}
