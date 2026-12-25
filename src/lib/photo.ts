"use client";
/** Makes a photo small enough to send. Drawing it again also drops its hidden data, such as where it was taken. */
export async function shrink(file: File, side = 768): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("That file could not be opened as a photo. Try a JPEG or PNG."); });
  const scale = Math.min(1, side / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("That photo could not be read."))), "image/jpeg", 0.82));
}
