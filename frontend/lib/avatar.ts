import { saveAvatarPath } from "@/lib/api";
import { getSupabase } from "@/lib/supabase";

const BUCKET = "avatars";
const SIZE = 256;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;

export function avatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return getSupabase()?.storage.from(BUCKET).getPublicUrl(path).data.publicUrl ?? null;
}

/** Centre-crop to a 256px square JPEG. Redrawing also drops GPS data. */
async function toSquareJpeg(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > MAX_INPUT_BYTES) throw new Error("Choose an image under 10 MB.");
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(file);
  } catch {
    throw new Error("This image can't be read. Try a JPG or PNG.");
  }
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize images.");
  ctx.fillStyle = "#fff"; // JPEG has no transparency
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't process the image."))), "image/jpeg", 0.85),
  );
}

/** Upload a new picture and save it on the profile. Returns its path. */
export async function uploadAvatar(file: File, oldPath: string | null): Promise<string> {
  const supabase = getSupabase();
  const { data } = (await supabase?.auth.getSession()) ?? { data: null };
  const uid = data?.session?.user.id;
  if (!supabase || !uid) throw new Error("Sign in again to change your picture.");

  const blob = await toSquareJpeg(file);
  // A new name each time, so browsers never show a cached old picture.
  const path = `${uid}/${Date.now()}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
  if (error) throw new Error(`Upload failed: ${error.message}`);

  if (!(await saveAvatarPath(path))) {
    await supabase.storage.from(BUCKET).remove([path]); // don't leave an unused file
    throw new Error("Couldn't save your picture.");
  }
  if (oldPath) await supabase.storage.from(BUCKET).remove([oldPath]);
  return path;
}

export async function removeAvatar(oldPath: string): Promise<void> {
  if (!(await saveAvatarPath(null))) throw new Error("Couldn't remove your picture.");
  await getSupabase()?.storage.from(BUCKET).remove([oldPath]);
}