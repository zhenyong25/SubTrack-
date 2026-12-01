import { getSupabaseClient } from './appDataService';
import type { SlabPhoto, SlabPhotoSlot } from './pokemonCardService';

// Card photos live in the private statements bucket at "<user_id>/pokemon/<card_id>/<uuid>.<ext>".
// The bucket's storage policies already limit every object to the folder named after its owner.
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_EDGE = 1800; // keeps the slab label readable while phone photos shrink to a few hundred KB

export const photoStorageAvailable = () => !!getSupabaseClient();

async function context() {
  const client = getSupabaseClient();
  if (!client) throw new Error('Sign in with cloud sync to add photos.');
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new Error('Sign in again to add photos.');
  return { bucket: client.storage.from('account-statements'), prefix: `${data.user.id}/pokemon/` };
}

export function validatePhoto(file: Pick<File, 'type' | 'size'>) {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP photo.');
  if (!file.size || file.size > MAX_INPUT_BYTES) throw new Error('Choose a photo up to 25 MB.');
}

// Re-encode large photos as JPEG; small ones go up untouched. Falls back to the original file.
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1.5 * 1024 * 1024) { bitmap.close(); return file; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export async function uploadSlabPhoto(cardId: string, slot: SlabPhotoSlot, file: File): Promise<SlabPhoto> {
  validatePhoto(file);
  const { bucket, prefix } = await context();
  const body = await shrink(file);
  const type = body.type || file.type;
  const path = `${prefix}${cardId}/${crypto.randomUUID()}.${type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg'}`;
  const { error } = await bucket.upload(path, body, { contentType: type, upsert: false });
  if (error) throw new Error(`Could not upload the photo: ${error.message}`);
  return { slot, path, type, size: body.size, uploadedAt: new Date().toISOString() };
}

// Signed links for <img> tags; the bucket is private. Paths outside this account are skipped.
export async function slabPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length || !photoStorageAvailable()) return {};
  const { bucket, prefix } = await context();
  const own = paths.filter(path => path.startsWith(prefix));
  if (!own.length) return {};
  const { data, error } = await bucket.createSignedUrls(own, 60 * 60);
  if (error || !data) throw new Error('Could not load your card photos.');
  return Object.fromEntries(data.filter(item => item.signedUrl && item.path).map(item => [item.path!, item.signedUrl]));
}

/** Best-effort removal: a leftover file only costs storage, so failures are not surfaced. */
export async function removeSlabPhotos(paths: string[]) {
  if (!paths.length) return;
  try {
    const { bucket, prefix } = await context();
    const own = paths.filter(path => path.startsWith(prefix));
    if (own.length) await bucket.remove(own);
  } catch { /* ignore */ }
}
