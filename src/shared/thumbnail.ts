export const thumbnailBatchSize = 24;
export const maxThumbnailEdge = 160;
export const maxThumbnailChars = 16_384; // 12 KiB JPEG as base64

// Accept the single-scan baseline JPEG layout produced by canvas.
// Check segment boundaries and dimensions without decoding pixels in a Worker.
export function validThumbnail(value: string): boolean {
  if (!value || value.length > maxThumbnailChars || value.length % 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const bytes = atob(value);
  const byte = (i: number) => bytes.charCodeAt(i);
  const word = (i: number) => byte(i) * 256 + byte(i + 1);
  if (word(0) !== 0xffd8 || word(bytes.length - 2) !== 0xffd9) return false;
  let frame = false, quantization = false, huffman = false;
  for (let i = 2; i + 4 < bytes.length - 2;) {
    if (byte(i) !== 0xff) return false;
    const marker = byte(i + 1);
    const length = word(i + 2);
    if (length < 2 || i + 2 + length > bytes.length - 2) return false;
    if (marker === 0xc0) {
      if (frame || length < 11 || byte(i + 4) !== 8) return false;
      const height = word(i + 5), width = word(i + 7);
      if (!height || !width || Math.max(height, width) > maxThumbnailEdge) return false;
      frame = true;
    } else if (marker === 0xdb) quantization = true;
    else if (marker === 0xc4) huffman = true;
    else if (marker === 0xda) {
      if (!frame || !quantization || !huffman || length < 8 || i + 2 + length >= bytes.length - 2) return false;
      for (let j = i + 2 + length; j < bytes.length - 2; j++) {
        if (byte(j) === 0xff && byte(++j) !== 0) return false;
      }
      return true;
    } else if (marker < 0xe0 || marker > 0xef) return false;
    i += 2 + length;
  }
  return false;
}
