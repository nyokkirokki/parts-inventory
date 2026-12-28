import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent } from "react";

type PartsSearchInputProps = {
  value: string;
  onValueChange: (value: string) => void;
};

export function PartsSearchInput({ value, onValueChange }: PartsSearchInputProps) {
  const [draft, setDraft] = useState(value);
  const isComposingRef = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const notify = useRef(onValueChange);
  useEffect(() => { notify.current = onValueChange; }, [onValueChange]);
  const lastCommittedValueRef = useRef(value);

  useEffect(() => {
    lastCommittedValueRef.current = value;
    if (!isComposingRef.current) setDraft(value);
    return () => window.clearTimeout(timer.current);
  }, [value]);

  function commit(nextValue: string) {
    window.clearTimeout(timer.current);
    if (nextValue === lastCommittedValueRef.current) return;
    lastCommittedValueRef.current = nextValue;
    notify.current(nextValue);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const nextValue = event.target.value;
    setDraft(nextValue);

    window.clearTimeout(timer.current);
    if (isComposingRef.current) return;
    if (!nextValue) commit("");
    else timer.current = window.setTimeout(() => commit(nextValue), 400);
  }

  function handleCompositionStart() {
    window.clearTimeout(timer.current);
    isComposingRef.current = true;
  }

  function handleCompositionEnd(event: CompositionEvent<HTMLInputElement>) {
    isComposingRef.current = false;
    const nextValue = event.currentTarget.value;
    setDraft(nextValue);
    commit(nextValue);
  }

  return (
    <input
      aria-label="部品を検索"
      className="h-8 min-w-[220px] rounded border border-slate-300 px-2 text-xs sm:min-w-[260px]"
      placeholder="型番・メーカー・メモ・属性を検索"
      value={draft}
      onChange={handleChange}
      onKeyDown={event => {
        if (event.key === "Enter" && !isComposingRef.current && !event.nativeEvent.isComposing) commit(event.currentTarget.value);
      }}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
    />
  );
}
