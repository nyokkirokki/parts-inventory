import { useEffect, useRef, useState } from "react";
import { forgetThumbnail, loadThumbnail, peekThumbnail } from "../../lib/thumbnails";

export function PartThumbnail({ version, size = 44, group }: { version?: string; size?: number; group?: string[] }) {
  return version ? <SavedThumbnail key={version} version={version} size={size} group={group} /> : null;
}

function SavedThumbnail({ version, size, group }: { version: string; size: number; group?: string[] }) {
  const target = useRef<HTMLSpanElement>(null);
  const [jpeg, setJpeg] = useState<string | null | undefined>(() => peekThumbnail(version));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const load = () => loadThumbnail(version).then(value => { if (active) setJpeg(value ?? null); });
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void load();
        group?.forEach(key => { if (key !== version) void loadThumbnail(key); });
      }
    }, { rootMargin: "200px" });
    observer.observe(target.current!);
    return () => { active = false; observer.disconnect(); };
  }, [version, group, attempt]);
  return (
    <span ref={target} style={{ width: size, height: size }} className="inline-block shrink-0 overflow-hidden rounded-md bg-slate-50">
      {jpeg === null && (
        <button type="button" className="size-full text-xs text-app-link" aria-label="写真を再読み込み"
          onClick={event => {
            event.stopPropagation();
            forgetThumbnail(version);
            setJpeg(undefined);
            setAttempt(count => count + 1);
          }}>再試行</button>
      )}
      {jpeg && <img alt="部品の写真" onError={() => setJpeg(null)} className="size-full object-contain" src={"data:image/jpeg;base64," + jpeg} />}
    </span>
  );
}
