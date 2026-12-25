import { Check } from "lucide-react";

const steps = ["Book a time", "Consent", "Resume", "Wait", "Interview"];
// The five steps of a booked interview. `current` counts from 1; the steps before it are done.
export function BookedSteps({ current }: { current: number }) {
  return <nav aria-label="Interview progress" className="border-b border-border px-4 py-4">
    <ol className="mx-auto flex max-w-[760px] flex-wrap items-center gap-x-6 gap-y-3 text-sm">
      {steps.map((step, index) => { const number = index + 1, active = number === current, done = number < current;
        return <li key={step} aria-current={active ? "step" : undefined} className={`flex items-center gap-2 ${active ? "text-accent" : "text-muted-foreground"}`}>
          <span className={`grid size-6 shrink-0 place-items-center rounded-full border ${active ? "border-accent bg-accent text-background" : "border-border"}`}>{done ? <Check className="size-3.5 text-success" aria-hidden="true" /> : number}</span>{step}
          {(active || done) && <span className="hidden text-xs text-muted-foreground sm:inline">{done ? "· done" : `· step ${number} of 5`}</span>}
        </li>; })}
    </ol>
  </nav>;
}
