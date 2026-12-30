import type { PaintSurface } from '../paint/surface';
import { decode, type SavedPainting } from './store';

/** Så ofta sparas en ändrad målning av sig själv, sekunder. */
const INTERVAL = 45;

/** Håller reda på vilken målning som är på duken och sparar den. */
export class Keeper {
  private id: string = crypto.randomUUID();
  private savedEdits: number;
  private since = 0;
  private opened = false;
  /** Målningen på duken finns i listan. */
  private kept = false;
  private jobs = 0;
  private asked = false;
  private readonly waiting = new Map<number, { resolve(): void; reject(error: Error): void }>();
  private readonly worker = new Worker(new URL('./saveWorker.ts', import.meta.url), { type: 'module' });

  constructor(private readonly surface: PaintSurface, private readonly onError: (error: unknown) => void, private readonly clear: () => void) {
    this.savedEdits = surface.edits;
    this.worker.onmessage = ({ data }: MessageEvent<{ job: number; error?: string }>) => {
      const job = this.waiting.get(data.job);
      this.waiting.delete(data.job);
      if (data.error) job?.reject(new Error(data.error));
      else job?.resolve();
    };
    this.worker.onerror = () => {
      for (const { reject } of this.waiting.values()) reject(new Error('Sparandet stoppades'));
      this.waiting.clear();
    };
  }

  /** Ingen har målat något på duken. */
  get blank(): boolean { return !this.opened && !this.unsaved && !this.kept; }

  get unsaved(): boolean { return this.surface.edits !== this.savedEdits; }

  /** Sparar om något har ändrats. Sant om det fanns något att spara. */
  async save(): Promise<boolean> {
    if (!this.unsaved) return false;
    const { edits } = this.surface;
    const before = this.savedEdits, { id } = this;
    this.savedEdits = edits;
    this.since = 0;
    if (!this.asked) {
      // Ber webbläsaren att inte rensa målningarna när det är ont om plats.
      this.asked = true;
      void navigator.storage?.persist?.().catch(() => false);
    }
    const snapshot = this.surface.snapshot();
    const job = ++this.jobs;
    try {
      await new Promise<void>((resolve, reject) => {
        this.waiting.set(job, { resolve, reject });
        this.worker.postMessage({ job, id, snapshot }, [snapshot.color.buffer, snapshot.height.buffer]);
      });
    } catch (error) {
      // Målningen räknas som osparad igen, om den ligger kvar.
      if (this.id === id && this.savedEdits === edits) this.savedEdits = before;
      throw error;
    }
    if (this.id === id) this.kept = true;
    return true;
  }

  /** Sparar av sig själv, men aldrig mitt i ett penseldrag. */
  update(dt: number, painting: boolean): void {
    if (!this.unsaved) { this.since = 0; return; }
    this.since += dt;
    if (this.since < INTERVAL || painting) return;
    this.save().catch(this.onError);
  }

  /** Den gamla målningen sparas innan duken byts. Går det inte ligger den kvar. Sant om något sparades. */
  async fresh(): Promise<boolean> {
    const saved = await this.save();
    this.clear();
    this.opened = this.kept = false;
    this.id = crypto.randomUUID();
    this.savedEdits = this.surface.edits;
    return saved;
  }

  async open(painting: SavedPainting): Promise<void> {
    await this.save();
    this.surface.restore(await decode(painting));
    this.id = painting.id;
    this.opened = true;
    this.savedEdits = this.surface.edits;
  }

  /** Målningen på duken togs bort ur listan. Ligger den kvar på duken blir den en ny. */
  forget(id: string): void {
    if (id === this.id) this.id = crypto.randomUUID();
  }
}
