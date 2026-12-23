import type { PhotoSkin } from '../three/mpfb2Builder';

/** Pieles sacadas de las fotos, guardadas en el navegador (IndexedDB): son demasiado grandes para localStorage. */

const DB_NAME = 'ghosthuman';
const STORE = 'photo-skins';

interface StoredSkin {
  image: Blob;
  x: number;
  y: number;
  width: number;
  height: number;
}

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error ?? request.error);
      };
    };
  });
}

export async function saveSkin(id: string, skin: PhotoSkin): Promise<void> {
  const image = await new Promise<Blob | null>((resolve) => skin.canvas.toBlob(resolve, 'image/png'));
  if (!image) throw new Error('No se pudo guardar la piel de la foto.');
  const { x, y, width, height } = skin;
  await run('readwrite', (store) => store.put({ image, x, y, width, height } satisfies StoredSkin, id));
}

export async function loadSkin(id: string): Promise<PhotoSkin | null> {
  const stored = (await run('readonly', (store) => store.get(id))) as StoredSkin | undefined;
  if (!stored) return null;
  const bitmap = await createImageBitmap(stored.image);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { x, y, width, height } = stored;
  return { canvas, x, y, width, height };
}

/** Borra las pieles que ya no usa ninguna figura. */
export async function pruneSkins(inUse: Set<string>): Promise<void> {
  const keys = await run('readonly', (store) => store.getAllKeys());
  for (const key of keys) {
    if (!inUse.has(String(key))) await run('readwrite', (store) => store.delete(key));
  }
}
