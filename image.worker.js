/* Image processing worker. Keeps canvas work off the UI thread. */
self.onmessage = async (event) => {
  const { id, file, thumbSize = 150, maxSide = 0, resizeThreshold = 0 } = event.data || {};
  let bitmap = null;
  try {
    if (!file || typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') throw new Error('OffscreenCanvas is not supported');
    bitmap = await createImageBitmap(file);
    const width = bitmap.width, height = bitmap.height;
    if (!width || !height) throw new Error('Invalid image dimensions');

    const hashCanvas = new OffscreenCanvas(9, 8);
    const hashCtx = hashCanvas.getContext('2d', { willReadFrequently: true });
    if (!hashCtx) throw new Error('Cannot create hash canvas context');
    hashCtx.drawImage(bitmap, 0, 0, 9, 8);
    const pixels = hashCtx.getImageData(0, 0, 9, 8).data;
    const gray = new Float32Array(72);
    for (let i = 0; i < 72; i++) {
      const p = i * 4;
      gray[i] = 0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2];
    }
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
    let phash = '';
    for (let i = 0; i < 64; i += 4) phash += parseInt(bits.slice(i, i + 4), 2).toString(16);

    const ratio = width / height;
    const size = Math.max(32, Math.min(512, Number(thumbSize) || 150));
    const tw = Math.max(1, Math.round(ratio >= 1 ? size : size * ratio));
    const th = Math.max(1, Math.round(ratio >= 1 ? size / ratio : size));
    const thumbCanvas = new OffscreenCanvas(tw, th);
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) throw new Error('Cannot create thumbnail canvas context');
    thumbCtx.drawImage(bitmap, 0, 0, tw, th);
    const thumbBlob = await thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.55 });

    let resizedBlob = null;
    if (maxSide > 0 && (Math.max(width, height) > maxSide || (file.size || 0) > resizeThreshold)) {
      const scale = Math.min(1, maxSide / Math.max(width, height));
      const rw = Math.max(1, Math.round(width * scale)), rh = Math.max(1, Math.round(height * scale));
      const resizeCanvas = new OffscreenCanvas(rw, rh);
      const resizeCtx = resizeCanvas.getContext('2d');
      if (!resizeCtx) throw new Error('Cannot create resize canvas context');
      resizeCtx.fillStyle = '#ffffff'; resizeCtx.fillRect(0, 0, rw, rh);
      resizeCtx.drawImage(bitmap, 0, 0, rw, rh);
      resizedBlob = await resizeCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    }
    self.postMessage({ id, result: { phash, thumbBlob, resizedBlob, width, height } });
  } catch (error) {
    self.postMessage({ id, error: error && error.message ? error.message : String(error) });
  } finally {
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
  }
};
