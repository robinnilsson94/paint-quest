import type { Snapshot } from '../paint/surface';
import { encode, putPainting } from './store';

// Packar bilden vid sidan av, så att det inte hackar i headsetet.
self.onmessage = async ({ data }: MessageEvent<{ job: number; id: string; snapshot: Snapshot }>) => {
  try {
    await putPainting(await encode(data.id, data.snapshot));
    self.postMessage({ job: data.job });
  } catch (error) {
    self.postMessage({ job: data.job, error: error instanceof Error ? error.message : String(error) });
  }
};
