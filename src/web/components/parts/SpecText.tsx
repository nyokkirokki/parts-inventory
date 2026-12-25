// Normalize legacy OHM SIGN only for display. Keep the symbol selectable
// and avoid relying on the system UI font's Japanese fallback for Omega.
export function SpecText({ text }: { text: string }) {
  if (!/[Ω\u2126]/.test(text)) return text;
  return text.split(/([Ω\u2126])/).map((segment, index) =>
    index % 2 === 0 ? segment : (
      <span key={index} style={{ fontFamily: 'Arial, "Roboto", "Noto Sans", sans-serif' }}>Ω</span>
    ),
  );
}
