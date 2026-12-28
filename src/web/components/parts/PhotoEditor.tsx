import { maxThumbnailEdge } from "@shared/thumbnail";
import { useEffect, useRef, useState } from "react";
import type { PartDetail, PhotoChanges, PhotoSlot } from "@shared/types";
import { cropArea, drawCrop, loadThumbnail, makeThumbnail } from "../../lib/thumbnails";
import { PartThumbnail } from "./PartThumbnail";

type Job = { slot: PhotoSlot; file?: File; jpeg?: string; version?: string };
type Props = {
  saved: PartDetail["photoVersions"];
  changes: PhotoChanges;
  onChange: (changes: PhotoChanges) => void;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
};

const slots = [1, 2, 3] as const;
const clamp = (value: number) => Math.max(0, Math.min(1, value));

async function decode(job: Job) {
  if (job.file) return createImageBitmap(job.file);
  const jpeg = job.jpeg ?? (job.version && await loadThumbnail(job.version));
  if (!jpeg) throw new Error("Photo unavailable");
  const bytes = Uint8Array.from(atob(jpeg), c => c.charCodeAt(0));
  return createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
}

function CropEditor({ job, finish }: { job: Job; finish: (jpeg?: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap>();
  const [zoom, setZoom] = useState(job.file ? 0 : 1);
  const [left, setLeft] = useState(0.5);
  const [top, setTop] = useState(0.5);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let source: ImageBitmap | undefined;
    decode(job).then(image => {
      if (!active) return image.close();
      source = image;
      setBitmap(image);
    }).catch(() => { if (active) setError("写真を読み込めませんでした。別の画像を選んでください。"); });
    return () => { active = false; source?.close(); };
  }, [job]);
  useEffect(() => {
    if (canvas.current && bitmap) drawCrop(canvas.current, bitmap, cropArea(bitmap, zoom, left, top), 640);
  }, [bitmap, zoom, left, top]);

  function apply() {
    if (!bitmap) return;
    try {
      finish(makeThumbnail(bitmap, cropArea(bitmap, zoom, left, top)));
    } catch {
      setError("縮小に失敗しました。別の画像を選んでください。");
    }
  }

  return (
    <div className="grid min-w-0 gap-3 rounded-lg border bg-slate-50 p-3 sm:grid-cols-2">
      <div className="grid place-items-center">
        <canvas ref={canvas} aria-label="切り取りプレビュー"
          className={zoom ? "w-full max-w-64 cursor-move touch-none" : "max-h-64 max-w-full"}
          onPointerDown={event => {
            if (!zoom) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, left, top };
          }}
          onLostPointerCapture={() => { drag.current = null; }}
          onPointerMove={event => {
            const start = drag.current;
            if (!start || !zoom || !bitmap) return;
            const side = Math.min(bitmap.width, bitmap.height) / zoom;
            const scale = side / event.currentTarget.clientWidth;
            if (bitmap.width > side) setLeft(clamp(start.left - (event.clientX - start.x) * scale / (bitmap.width - side)));
            if (bitmap.height > side) setTop(clamp(start.top - (event.clientY - start.y) * scale / (bitmap.height - side)));
          }} />
      </div>
      <div className="grid min-w-0 content-center gap-2">
        <strong>写真 {job.slot} の調整</strong>
        {!job.file && <p className="text-xs">保存用に縮小した画像から切り取ります。高画質で調整するには元の写真を選び直してください。</p>}
        {bitmap && <>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" aria-pressed={!zoom} onClick={() => setZoom(0)}>全体</button>
            <button type="button" className="btn" aria-pressed={!!zoom} onClick={() => setZoom(1)}>正方形に切り取る</button>
          </div>
          {zoom > 0 && <>
            <p className="text-xs">写真をドラッグして位置を調整できます。</p>
            <label>倍率 {zoom.toFixed(1)}倍<input type="range" className="block w-full" min={1} max={5} step={0.1} value={zoom} onChange={e => setZoom(+e.target.value)} /></label>
            <label>左右<input type="range" className="block w-full" min={0} max={1} step={0.01} value={left} disabled={zoom === 1 && bitmap.width <= bitmap.height} onChange={e => setLeft(+e.target.value)} /></label>
            <label>上下<input type="range" className="block w-full" min={0} max={1} step={0.01} value={top} disabled={zoom === 1 && bitmap.height <= bitmap.width} onChange={e => setTop(+e.target.value)} /></label>
          </>}
        </>}
        {error && <p role="alert" className="text-app-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={!bitmap} onClick={apply}>この写真を使う</button>
          <button type="button" className="btn" onClick={() => finish()}>キャンセル</button>
        </div>
      </div>
    </div>
  );
}

export function PhotoEditor({ saved, changes, onChange, disabled, onBusy }: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState("");
  const job = jobs[0];
  const occupied = slots.filter(slot => changes[slot] === undefined ? saved?.[slot] : changes[slot]);
  const free = slots.filter(slot => !occupied.includes(slot));
  function schedule(next: Job[]) {
    setError("");
    setJobs(next);
    onBusy(next.length > 0);
  }
  function picker(targets: readonly PhotoSlot[], label: string) {
    return (
      <label className="btn relative cursor-pointer overflow-hidden focus-within:ring-2">
        {label}
        <input type="file" className="absolute inset-0 w-full cursor-pointer opacity-0" multiple={targets.length > 1}
          accept="image/jpeg,image/png,image/webp" disabled={disabled || !!job}
          onChange={e => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length > targets.length) return setError("選択できる写真はあと" + targets.length + "枚です。");
            if (files.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 16 * 1024 ** 2))
              return setError("1枚16 MB 以下の JPEG・PNG・WebP を選んでください。");
            schedule(files.map((file, i) => ({ file, slot: targets[i] })));
          }} />
      </label>
    );
  }
  return (
    <section className="grid min-w-0 gap-2 text-sm sm:col-span-2">
      <strong>部品の写真（任意） {occupied.length} / 3</strong>
      <p className="text-xs text-slate-500">先頭の写真を一覧に表示します。長辺{maxThumbnailEdge}px以下に縮小し、元画像は送信しません。</p>
      {job ? <CropEditor key={job.slot} job={job} finish={jpeg => {
        if (jpeg) onChange({ ...changes, [job.slot]: jpeg });
        schedule(jobs.slice(1));
      }} /> : <>
        {occupied.map(slot => (
          <div key={slot} className="flex flex-wrap items-center gap-2">
            {changes[slot] ? <img alt="保存する部品の写真" className="size-20 rounded-md border object-contain" src={"data:image/jpeg;base64," + changes[slot]} />
              : <PartThumbnail version={saved?.[slot]} size={80} />}
            <span>写真 {slot}{occupied[0] === slot && "（一覧）"}</span>
            <button type="button" className="btn" disabled={disabled} onClick={() => schedule([{ slot, jpeg: changes[slot] ?? undefined, version: saved?.[slot] }])}>トリミング</button>
            {picker([slot], "差し替え")}
            <button type="button" className="btn" disabled={disabled} onClick={() => {
              const next = { ...changes };
              if (saved?.[slot]) next[slot] = null;
              else delete next[slot];
              onChange(next);
              setError("");
            }}>写真を外す</button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {!!free.length && picker(free, "写真を追加")}
          {!!Object.keys(changes).length && <button type="button" className="btn" disabled={disabled} onClick={() => { onChange({}); setError(""); }}>写真の変更を取り消す</button>}
        </div>
      </>}
      {error && <p role="alert" className="text-app-danger">{error}</p>}
    </section>
  );
}
