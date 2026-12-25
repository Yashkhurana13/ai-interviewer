// Minutes and seconds into the interview. Playing the recording from this moment comes later.
export function clock(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

// One thing the candidate said, word for word, with when they said it and, when it differs from the
// quote before, the question it answers.
export function EvidenceQuote({ seconds, quote, asked }: { seconds: number; quote: string; asked?: { seconds: number; text: string } | null }) {
  return <>
    {asked && <p className="mt-1 break-words text-xs"><span className="text-muted-foreground">Asked at <span className="font-mono tabular-nums">{clock(asked.seconds)}</span> · </span>{asked.text}</p>}
    <figure className="flex gap-3 rounded-md bg-accent-soft px-3 py-2.5">
      <figcaption className="shrink-0 pt-0.5 font-mono text-xs tabular-nums text-accent"><span className="sr-only">Said at </span>{clock(seconds)}</figcaption>
      <blockquote className="min-w-0 break-words">“{quote}”</blockquote>
    </figure>
  </>;
}
