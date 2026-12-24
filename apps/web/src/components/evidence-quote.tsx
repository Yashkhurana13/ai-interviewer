// Minutes and seconds into the interview. Playing the recording from this moment comes later.
export function clock(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

// One thing the candidate said, word for word, with when they said it.
export function EvidenceQuote({ seconds, quote }: { seconds: number; quote: string }) {
  return <figure className="flex gap-3 rounded-md bg-accent-soft px-3 py-2.5">
    <figcaption className="shrink-0 pt-0.5 font-mono text-xs tabular-nums text-accent"><span className="sr-only">Said at </span>{clock(seconds)}</figcaption>
    <blockquote className="min-w-0 break-words">“{quote}”</blockquote>
  </figure>;
}
