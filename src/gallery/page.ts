import type { Keeper } from './keeper';
import { listPaintings, removePainting, type SavedPainting } from './store';

/** Listan med sparade målningar på startsidan. */
export function setupGallery(keeper: Keeper, onError: (error: unknown) => void): void {
  const dialog = document.querySelector<HTMLDialogElement>('#gallery')!;
  const list = dialog.querySelector<HTMLUListElement>('ul')!;
  const empty = dialog.querySelector<HTMLParagraphElement>('#empty')!;
  let links: string[] = [];

  const release = (): void => { links.forEach((link) => URL.revokeObjectURL(link)); links = []; };
  const show = async (): Promise<void> => {
    const paintings = await listPaintings();
    release();
    empty.hidden = paintings.length > 0;
    list.replaceChildren(...paintings.map(card));
  };

  const card = (painting: SavedPainting): HTMLLIElement => {
    const item = document.createElement('li');
    const link = URL.createObjectURL(painting.image);
    links.push(link);
    const date = new Date(painting.savedAt);
    const name = date.toLocaleString('sv-SE', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    const image = document.createElement('img');
    image.src = link;
    image.alt = `Målning från ${name}`;
    const label = document.createElement('span');
    label.textContent = name;
    const open = button('Fortsätt måla', async () => { await keeper.open(painting); dialog.close(); });
    const download = document.createElement('a');
    download.href = link;
    download.download = `malning-${date.toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')}.png`;
    download.textContent = 'Ladda ner';
    let sure = false;
    const remove = button('Ta bort', async () => {
      if (!sure) { sure = true; remove.textContent = 'Ta bort för alltid?'; return; }
      await removePainting(painting.id);
      keeper.forget(painting.id);
      await show();
    });
    const row = document.createElement('div');
    row.append(open, download, remove);
    item.append(image, label, row);
    return item;
  };

  const button = (text: string, action: () => Promise<void>): HTMLButtonElement => {
    const element = document.createElement('button');
    element.textContent = text;
    element.addEventListener('click', () => { action().catch(onError); });
    return element;
  };

  document.querySelector('#open-gallery')!.addEventListener('click', () => {
    keeper.save().catch(onError).then(show).then(() => dialog.showModal()).catch(onError);
  });
  dialog.querySelector('#close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { list.replaceChildren(); release(); });
}
