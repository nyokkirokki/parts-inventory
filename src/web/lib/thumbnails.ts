import { maxThumbnailEdge, thumbnailBatchSize, validThumbnail } from "@shared/thumbnail";

export type Crop = { x: number; y: number; width: number; height: number };

export function cropArea(bitmap: ImageBitmap, zoom: number, left: number, top: number): Crop {
  const { width, height } = bitmap;
  if (!zoom) return { x: 0, y: 0, width, height };
  const side = Math.min(width, height) / zoom;
  return { x: (width - side) * left, y: (height - side) * top, width: side, height: side };
}

export function drawCrop(canvas: HTMLCanvasElement, bitmap: ImageBitmap, area: Crop, edge: number) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("このブラウザでは画像を縮小できません。");
  const scale = Math.min(1, edge / Math.max(area.width, area.height));
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
}

export function makeThumbnail(bitmap: ImageBitmap, area: Crop): string {
  const canvas = document.createElement("canvas");
  for (const edge of [maxThumbnailEdge, 128, 96]) {
    drawCrop(canvas, bitmap, area, edge);
    for (const quality of [0.82, 0.65, 0.48]) {
      const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (jpeg && validThumbnail(jpeg)) return jpeg;
    }
  }
  throw new Error("画像を縮小できませんでした。別の画像をお試しください。");
}

// Version UUIDs change on every replacement. Never persist private images.
const cacheLimit = 50 * 3; // One default page, including all detail photos.
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();
const queue = new Map<string, (jpeg?: string) => void>();

let active = 0;

function flush() {
  while (active < 3 && queue.size) {
    const batch = [...queue].slice(0, thumbnailBatchSize);
    for (const [key] of batch) queue.delete(key);
    active++;
    void fetchBatch(batch).finally(() => {
      active--;
      flush();
    });
  }
}

async function fetchBatch(batch: [string, (jpeg?: string) => void][]) {
  const query = new URLSearchParams(batch.map(([key]) => ["v", key]));
  let images: Record<string, string> = {};
  try {
    const response = await fetch("/api/parts/thumbnails?" + query, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
    if (response.ok) images = (await response.json() as { data?: Record<string, string> }).data ?? {};
  } catch {
    // A temporary failure must not break inventory browsing. Retry on remount.
  }
  for (const [key, resolve] of batch) {
    const jpeg = images[key];
    if (jpeg) {
      cache.set(key, jpeg);
      if (cache.size > cacheLimit) cache.delete(cache.keys().next().value!);
    }
    pending.delete(key);
    resolve(jpeg);
  }
}

export function peekThumbnail(version: string) {
  return cache.get(version);
}

export function forgetThumbnail(version: string) {
  cache.delete(version);
}

export function loadThumbnail(version: string) {
  const cached = cache.get(version);
  if (cached) {
    cache.delete(version);
    cache.set(version, cached);
    return Promise.resolve(cached);
  }
  const existing = pending.get(version);
  if (existing) return existing;
  const request = new Promise<string | undefined>(resolve => {
    if (!queue.size) setTimeout(flush, 16);
    queue.set(version, resolve);
  });
  pending.set(version, request);
  return request;
}
