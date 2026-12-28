/* Image processing worker. Keeps canvas work off the UI thread. */
self.onmessage = async (event) => {
  const { id, file, thumbSize = 150, maxSide = 0, resizeThreshold = 0 } = event.data || {};
  try {
    if (!file || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
      throw new Error('OffscreenCanvas is not supported');
    }

    const bitmap = await createImageBitmap(file);
    const width = bitmap.width;
    const height = bitmap.height;
    if (!width || !height) throw new Error('Invalid image dimensions');

    const hashCanvas = new OffscreenCanvas(9, 8);
    const hashCtx = hashCanvas.getContext('2d', { willReadFrequently: true });
    if (!hashCtx) throw new Error('Cannot create canvas context');
    hashCtx.drawImage(bitmap, 0, 0, 9, 8);
    const pixels = hashCtx.getImageData(0, 0, 9, 8).data;
    const gray = new Float32Array(72);
    for (let i = 0; i < 72; i++) {
      const p = i * 4;
      gray[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    }

    let bits = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
      }
    }
    let phash = '';
    for (let i = 0; i < 64; i += 4) phash += parseInt(bits.slice(i, i + 4), 2).toString(16);

    const ratio = width / height;
    const thumbWidth = Math.max(1, Math.round(ratio >= 1 ? thumbSize : thumbSize * ratio));
    const thumbHeight = Math.max(1, Math.round(ratio >= 1 ? thumbSize / ratio : thumbSize));
    const thumbCanvas = new OffscreenCanvas(thumbWidth, thumbHeight);
    const thumbCtx = thumbCanvas.getContext('2d');
    thumbCtx.drawImage(bitmap, 0, 0, thumbWidth, thumbHeight);
    const thumbBlob = await thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.55 });

    let resizedBlob = null;
    if (maxSide > 0 && (Math.max(width, height) > maxSide || (file.size || 0) > resizeThreshold)) {
      const scale = Math.min(1, maxSide / Math.max(width, height));
      const outWidth = Math.max(1, Math.round(width * scale));
      const outHeight = Math.max(1, Math.round(height * scale));
      const resizeCanvas = new OffscreenCanvas(outWidth, outHeight);
      const resizeCtx = resizeCanvas.getContext('2d');
      resizeCtx.fillStyle = '#ffffff';
      resizeCtx.fillRect(0, 0, outWidth, outHeight);
      resizeCtx.drawImage(bitmap, 0, 0, outWidth, outHeight);
      resizedBlob = await resizeCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    }

    bitmap.close();
    self.postMessage({ id, result: { phash, thumbBlob, resizedBlob, width, height } });
  } catch (error) {
    self.postMessage({ id, error: error && error.message ? error.message : String(error) });
  }
};
