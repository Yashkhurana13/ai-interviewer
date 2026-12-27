import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleCheck, CircleDashed, CircleX, Info, TriangleAlert } from "lucide-react";
import { z } from "zod";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { candidatePath } from "@/server/candidates/candidate.contract";
import { readRole } from "@/server/roles/service";
import { readScorecard } from "@/server/scoring/scorecard-query.service";
import { LocalTime } from "@/components/recruiter-shell";
import { EvidenceQuote, clock } from "@/components/evidence-quote";

export const metadata = { title: "Scorecard · Screenly" };
const attemptNumber = z.coerce.number().int().min(1).max(1000).optional();
const areaNames = [["technical", "Technical"], ["projects", "Projects"], ["communication", "Communication"]] as const;
const rules: Record<string, string> = { "Strong yes": "Strong yes: weighted score of 4.0 or more and no competency below 3.",
  Maybe: "Maybe: weighted score of 3.0 or more, without meeting the rule for Strong yes.", No: "No: weighted score below 3.0." };
const card = "rounded-lg border border-border bg-card p-5";
const pill = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-border px-2 py-0.5 text-xs";
const one = (value: number) => value.toFixed(1);
// The weighted score with two decimals, cut and never rounded up, so 3.996 reads 3.99: on the side
// of the 3.0 and 4.0 cut-offs that the recommendation used.
const exact = (value: number) => (Math.floor(value * 100 + 1e-9) / 100).toFixed(2);

export default async function ScorecardPage({ params, searchParams }: { params: Promise<{ roleId: string; candidateId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const path = candidatePath.safeParse(await params), attempt = attemptNumber.safeParse((await searchParams).attempt);
  let role, data;
  try {
    const principal = await requirePrincipal();
    if (path.success && path.data.candidateId && attempt.success) role = await readRole(principal, path.data.roleId);
    if (role) data = await readScorecard(role, path.data!.candidateId!, attempt.data);
  } catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <><h1>Scorecard unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">{error instanceof AccessError ? error.message : "We could not load this scorecard. Reload the page, or return to Roles."}</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  }
  if (!role || !data) return <><h1>Scorecard unavailable</h1><p role="alert" className="mb-4 text-muted-foreground">This scorecard does not exist, or you may not have access to it.</p><Link className="underline" href="/roles">Back to Roles</Link></>;
  const shown = data;
  const list = `/roles/${role.id}/candidates`, here = `${list}/${shown.candidate.id}/scorecard`;
  const completed = shown.status === "Completed", ended = !["Not started", "In progress"].includes(shown.status);
  const header = <header className="mb-6">
    <p className="mb-2 text-xs text-muted-foreground"><Link className="underline" href={list}>{role.title}</Link> / Scorecard</p>
    <div className="mb-2 flex flex-wrap items-center gap-3"><h1 className="mb-0 break-words">{shown.candidate.name}</h1>
      <span className={`${pill} ${completed ? "text-success" : ended ? "text-warning" : "text-muted-foreground"}`}>{completed ? <CircleCheck size={12} aria-hidden="true" /> : ended ? <CircleX size={12} aria-hidden="true" /> : <CircleDashed size={12} aria-hidden="true" />}<span className="sr-only">Interview status: </span>{shown.status}</span></div>
    <p className="text-muted-foreground">{role.title} · {role.seniority}{"startedAtUtc" in shown && shown.startedAtUtc ? <> · <LocalTime value={shown.startedAtUtc.toISOString()} /></> : null}
      {"seconds" in shown && shown.seconds !== null ? <> · <span className="font-mono text-xs tabular-nums">{clock(shown.seconds)}{completed ? "" : ` of ${clock(shown.plannedSeconds)}`}</span></> : null}{"planVersion" in shown && shown.planVersion !== null ? ` · plan v${shown.planVersion}` : ""}</p>
    {shown.attempts > 1 && <nav aria-label="Interview attempts" className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground"><span>Attempt {shown.attempt} of {shown.attempts}</span>
      {Array.from({ length: shown.attempts }, (_, index) => index + 1).filter(number => number !== shown.attempt).map(number => <Link key={number} className="underline" href={`${here}?attempt=${number}`}>See attempt {number}</Link>)}</nav>}
  </header>;
  if (shown.state !== "scored") {
    const [title, text] = shown.state === "waiting" ? [shown.status === "In progress" ? "The interview is in progress" : "The interview has not started", "The scorecard appears here after the interview ends."]
      : shown.state === "no_transcript" ? ["No transcript", "Nothing the candidate said was saved for this interview, so there is nothing to score. Use New link on the candidate list to start a new attempt."]
      : shown.state === "pending" ? ["Scoring is not finished", "The interview has ended and its transcript is saved. Scores appear here when scoring finishes, usually within a few minutes. Reload this page to check."]
      : shown.state === "unavailable" ? ["Scoring could not run", "The scoring service did not answer after several tries, so this interview has no scores. The transcript is saved. Use New link on the candidate list to start a new attempt."]
      : ["Scoring failed", "The scoring model's answer did not pass the checks on its scores and quotes, so no scores are shown. The transcript is saved. Use New link on the candidate list to start a new attempt."];
    const stopped = shown.state === "failed" || shown.state === "unavailable";
    return <>{header}<section className={`${card} max-w-2xl`}><h2 className="mb-2 flex items-center gap-2 text-base font-medium">{stopped ? <TriangleAlert size={16} className="text-warning" aria-hidden="true" /> : <CircleDashed size={16} className="text-muted-foreground" aria-hidden="true" />}{title}</h2>
      <p role={stopped ? "alert" : "status"} className="text-muted-foreground">{text}</p>
      <p className="mt-4 flex flex-wrap gap-4">{shown.state === "pending" && <Link className="underline" href={`${here}?attempt=${shown.attempt}`}>Reload</Link>}<Link className="underline" href={list}>Back to candidates</Link></p></section></>;
  }
  const partial = shown.partial || shown.competencies.some(item => item.score === null);
  return <>{header}
    {partial && <section aria-label="Partial scorecard" className={`${card} mb-6 flex gap-3`}><TriangleAlert size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" /><div><h2 className="mb-1 text-sm font-medium">{completed ? "Partial scorecard: some competencies were not reached" : <>Partial scorecard: the interview ended early{shown.seconds !== null ? <>, at <span className="font-mono tabular-nums">{clock(shown.seconds)}</span></> : null}</>}</h2>
      <p className="text-muted-foreground">{completed && "Some competencies were not reached because time ran out. "}Screenly scored only what the interview covered. Competencies it did not reach show Not reached, area and overall scores are partial, and there is no recommendation.</p></div></section>}
    <section aria-label="Result" className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-lg bg-accent-soft p-5"><h2 className="mb-2 text-sm font-normal text-muted-foreground">Recommendation</h2>
        <p className={`mb-2 flex items-center gap-2 text-2xl font-medium ${shown.recommendation === "Strong yes" ? "text-success" : shown.recommendation ? "" : "text-muted-foreground"}`}>{shown.recommendation === "Strong yes" && <CircleCheck size={20} aria-hidden="true" />}{shown.recommendation ?? "No recommendation"}</p>
        <p className="text-xs text-muted-foreground">{shown.recommendation ? rules[shown.recommendation] : <>{completed ? "A recommendation needs a completed interview and a score for every competency." : "Only completed interviews get a recommendation."} Use New link on the candidate list to start a new attempt.</>}</p></div>
      {areaNames.map(([key, name]) => { const score = shown.areaScores[key] ?? null, some = shown.competencies.filter(item => item.area === key);
        return <div className={card} key={key} role="group" aria-label={`${name} score`}><div className="mb-2 flex flex-wrap items-center gap-2"><h2 className="mb-0 text-sm font-normal text-muted-foreground">{name}</h2>{partial && score !== null && <span className={`${pill} text-warning`}>Partial</span>}</div>
          <p className="mb-2 whitespace-nowrap"><span className="text-2xl font-medium tabular-nums">{score === null ? "—" : one(score)}</span><span className="text-muted-foreground"> / 5</span></p>
          <p className="break-words text-xs text-muted-foreground">{score === null ? "Not reached" : some.filter(item => item.score !== null).map(item => item.name).join(", ")}</p></div>; })}
    </section>
    {shown.summary && <section className={`${card} mb-6`}><h2 className="mb-2 text-base font-medium">Summary</h2><p className="max-w-3xl break-words">{shown.summary}</p></section>}
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="mb-0 text-base font-medium">Competencies</h2>
      <p className="text-xs text-muted-foreground">Weighted score <span className="font-mono tabular-nums text-foreground">{shown.overallScore === null ? "—" : exact(shown.overallScore)}{partial ? ", partial" : ""}</span> · rubric anchors at 1, 3 and 5</p></div>
    <ul className="mb-6 grid gap-3">{shown.competencies.map(item => <li className={card} key={item.name}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 flex-wrap items-center gap-2"><h3 className="mb-0 break-words text-base font-medium">{item.name}</h3><span className={`${pill} text-muted-foreground`}>Weight {item.weight}%</span></div>
        {item.score === null ? <span className={`${pill} text-muted-foreground`}>Not reached</span> : <p className="flex items-center gap-4"><span aria-hidden="true" className="flex gap-1">{[1, 2, 3, 4, 5].map(step => <span key={step} className={`h-1.5 w-6 rounded-full ${step <= item.score! ? "bg-accent" : "bg-muted"}`} />)}</span><span className="whitespace-nowrap font-mono text-sm tabular-nums"><span className="sr-only">Score </span>{item.score} / 5</span></p>}</div>
      {item.anchors && <p className="mb-3 break-words text-xs text-muted-foreground">{item.score === null ? `3: ${item.anchors["3"]} 5: ${item.anchors["5"]}` : item.score >= 4 ? `5: ${item.anchors["5"]}` : item.score >= 2 ? `3: ${item.anchors["3"]}` : `1: ${item.anchors["1"]}`}</p>}
      {item.score !== null && <><p className="mb-3 break-words text-sm">{item.reason}</p>
        <div className="grid gap-2">{item.evidence.map((quote, index) => <EvidenceQuote key={`${quote.seconds}-${quote.quote}`} {...quote}
          asked={index > 0 && item.evidence[index - 1].asked?.seconds === quote.asked?.seconds ? null : quote.asked} />)}</div></>}
    </li>)}</ul>
    <p className={`${card} mb-4 flex gap-3 text-xs text-muted-foreground`}><Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span>Not scored: accent, speaking pace, camera and integrity signals never change a score. Scores use answer content only. You make every hiring decision; the recommendation is a fixed rule over the scores.</span></p>
    <p className="font-mono text-xs text-muted-foreground">Profile {shown.scored.profile} · scoring model {shown.scored.model} · prompt {shown.scored.prompt}{shown.planVersion !== null ? ` · plan and rubric v${shown.planVersion}` : ""} · scored <LocalTime value={shown.scored.atUtc.toISOString()} /></p>
  </>;
}
