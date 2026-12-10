import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { database } from "@/server/core/database";
import type { requirePrincipal } from "@/server/core/principal";
import { readRole } from "@/server/roles/service";
import { generateRubric } from "@/server/providers/llm.provider";
import { plannerConfig, projectRoot } from "@/server/providers/profiles";
import { parseDraftPlan } from "./draft.contract";

type Principal = Awaited<ReturnType<typeof requirePrincipal>>;
type Role = NonNullable<Awaited<ReturnType<typeof readRole>>>;

export class DraftGenerationError extends Error {}

export async function latestPlan(role: Role) {
  const version = await database().roleRubricVersion.findFirst({
    where: { organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null },
    orderBy: { version: "desc" },
    select: { version: true, plan: true, approvedAtUtc: true },
  });
  return version && {
    version: version.version,
    approved: version.approvedAtUtc !== null,
    ...parseDraftPlan(version.plan, role.durationSeconds),
  };
}

export async function createDraft(principal: Principal, role: Role) {
  const existing = await latestPlan(role);
  if (existing) return existing;

  const prompt = await readFile(resolve(projectRoot(), "apps/web/src/prompts/draft-plan.md"), "utf8");
  let config, plan;
  try {
    config = plannerConfig();
    const facts = JSON.stringify({
      title: role.title, seniority: role.seniority, durationMinutes: role.durationSeconds / 60,
      jobDescription: role.jobDescription,
    });
    plan = parseDraftPlan(await generateRubric(config, prompt, facts), role.durationSeconds);
  } catch {
    throw new DraftGenerationError("We could not generate a draft. Try again shortly.");
  }

  if (!await readRole(principal, role.id)) return null;
  await database().roleRubricVersion.createMany({ skipDuplicates: true, data: {
    organisationId: role.organisationId, roleId: role.id, version: 1, plan,
    providerProfile: config.profile, plannerModel: config.model,
    promptHash: createHash("sha256").update(prompt).digest("hex"),
    createdByAccountId: principal.id, modifiedByAccountId: principal.id,
  } });
  return latestPlan(role);
}
