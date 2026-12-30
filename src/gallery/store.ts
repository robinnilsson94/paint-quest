import type { Snapshot } from '../paint/surface';

/** En sparad målning. Allt ligger i webbläsarens egen databas (IndexedDB) på enheten. */
export interface SavedPainting {
  id: string;
  /** Millisekunder sedan 1970. */
  savedAt: number;
  columns: number;
  rows: number;
  image: Blob;
  /** Färgens tjocklek, komprimerad. Utan den blir en öppnad målning platt. */
  relief: Blob;
}

const NAME = 'paint-quest', STORE = 'paintings';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      // Klart först när allt är skrivet, inte när begäran är mottagen.
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export const putPainting = (painting: SavedPainting): Promise<IDBValidKey> => run('readwrite', (store) => store.put(painting));
export const removePainting = (id: string): Promise<undefined> => run('readwrite', (store) => store.delete(id));
export const listPaintings = async (): Promise<SavedPainting[]> =>
  (await run<SavedPainting[]>('readonly', (store) => store.getAll())).sort((a, b) => b.savedAt - a.savedAt);

export async function encode(id: string, { columns, rows, color, height }: Snapshot): Promise<SavedPainting> {
  const pixels = new ImageData(columns, rows);
  for (let y = 0; y < rows; y++) {
    // Målningens första rad är nederst, bildens är överst.
    pixels.data.set(color.subarray(y * columns * 4, (y + 1) * columns * 4), (rows - 1 - y) * columns * 4);
  }
  for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255;
  const canvas = new OffscreenCanvas(columns, rows);
  canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  const image = await canvas.convertToBlob({ type: 'image/png' });
  const relief = await new Response(new Blob([height]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return { id, savedAt: Date.now(), columns, rows, image, relief };
}

export async function decode({ columns, rows, image, relief }: SavedPainting): Promise<Snapshot> {
  const bitmap = await createImageBitmap(image);
  const context = new OffscreenCanvas(columns, rows).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, columns, rows).data;
  const color = new Uint8Array(pixels.length);
  for (let y = 0; y < rows; y++) color.set(pixels.subarray(y * columns * 4, (y + 1) * columns * 4), (rows - 1 - y) * columns * 4);
  const height = new Uint16Array(await new Response(relief.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  return { columns, rows, color, height };
}
