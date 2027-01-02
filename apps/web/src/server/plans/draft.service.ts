import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Prisma } from "@/generated/prisma/client";
import { database } from "@/server/core/database";
import type { requirePrincipal } from "@/server/core/principal";
import { readRole } from "@/server/roles/service";
import { generateRubric, PlannerSetupError } from "@/server/providers/llm.provider";
import { plannerConfig, projectRoot } from "@/server/providers/profiles";
import { parseDraftPlan, type planWriteSchema } from "./draft.contract";
import type { z } from "zod";

type Principal = Awaited<ReturnType<typeof requirePrincipal>>;
type Role = NonNullable<Awaited<ReturnType<typeof readRole>>>;

export class DraftGenerationError extends Error {}
export class DraftInProgressError extends Error {}

export async function latestPlan(role: Role, store: Prisma.TransactionClient = database(), number?: number) {
  const version = await store.roleRubricVersion.findFirst({
    where: { organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null, ...(number ? { version: number } : {}) },
    orderBy: { version: "desc" },
    select: { id: true, version: true, plan: true, approvedAtUtc: true, createdAtUtc: true, providerProfile: true, plannerModel: true },
  });
  return version && {
    version: version.version,
    id: version.id,
    approved: version.approvedAtUtc !== null,
    approvedAtUtc: version.approvedAtUtc?.toISOString() ?? null,
    createdAtUtc: version.createdAtUtc.toISOString(),
    providerProfile: version.providerProfile,
    plannerModel: version.plannerModel,
    ...parseDraftPlan(version.plan, role.durationSeconds),
  };
}

export async function planHistory(role: Role) {
  const versions = await database().roleRubricVersion.findMany({
    where: { organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null },
    orderBy: { version: "desc" }, select: { version: true, approvedAtUtc: true, createdAtUtc: true },
  });
  return versions.map(item => ({ version: item.version, approved: Boolean(item.approvedAtUtc), createdAtUtc: item.createdAtUtc.toISOString() }));
}

export class PlanConflictError extends Error {}

export async function writePlan(principal: Principal, role: Role, input: z.infer<typeof planWriteSchema>) {
  return database().$transaction(async tx => {
    const scope = "draft-rubric:" + role.organisationId + ":" + role.id;
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${scope}, 0)) AS acquired`;
    if (!lock.acquired) throw new PlanConflictError("Another plan change is in progress. Try again shortly.");
    const current = await tx.roleRubricVersion.findFirst({ where: {
      organisationId: role.organisationId, roleId: role.id, deletedAtUtc: null,
    }, orderBy: { version: "desc" } });
    if (!current || current.version !== input.version) throw new PlanConflictError("This plan changed in another tab. Reload the page before you save or approve.");
    if (!await readRole(principal, role.id)) return null;
    if (input.action === "approve") {
      parseDraftPlan(current.plan, role.durationSeconds);
      if (!current.approvedAtUtc) await tx.roleRubricVersion.update({ where: { id: current.id }, data: {
        approvedAtUtc: new Date(), approvedByAccountId: principal.id, modifiedByAccountId: principal.id,
      } });
    } else {
      // Append only. Sessions can keep the version ID they started with forever.
      await tx.roleRubricVersion.create({ data: {
        organisationId: role.organisationId, roleId: role.id, version: current.version + 1,
        plan: parseDraftPlan(input.plan, role.durationSeconds),
        providerProfile: current.providerProfile, plannerModel: current.plannerModel, promptHash: current.promptHash,
        createdByAccountId: principal.id, modifiedByAccountId: principal.id,
      } });
    }
    return latestPlan(role, tx);
  });
}

export async function createDraft(principal: Principal, role: Role) {
  return database().$transaction(async tx => {
    // One initial draft per role, even when browser tabs supply different retry keys.
    const scope = "draft-rubric:" + role.organisationId + ":" + role.id;
    const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${scope}, 0)) AS acquired`;
    if (!lock.acquired) throw new DraftInProgressError("A draft is already being generated. Try again shortly.");
    const existing = await latestPlan(role, tx);
    if (existing) return existing;

    let config: ReturnType<typeof plannerConfig>;
    try {
      config = plannerConfig();
    } catch {
      throw new PlannerSetupError("Set PROVIDER_PROFILE and confirm that the selected profile is allowed for this environment.");
    }

    const prompt = await readFile(resolve(projectRoot(), "apps/web/src/prompts/draft-plan.md"), "utf8");
    let plan;
    try {
      const facts = JSON.stringify({
        title: role.title, seniority: role.seniority, durationMinutes: role.durationSeconds / 60,
        jobDescription: role.jobDescription,
      });
      const signal = AbortSignal.timeout(30_000);
      const answer = await generateRubric(config, prompt, facts, signal);
      try {
        plan = parseDraftPlan(answer, role.durationSeconds);
      } catch {
        plan = parseDraftPlan(await generateRubric(config, prompt, facts, signal), role.durationSeconds);
      }
    } catch (error) {
      if (error instanceof PlannerSetupError) throw error;
      throw new DraftGenerationError("We could not generate a draft. Try again shortly.");
    }

    if (!await readRole(principal, role.id)) return null;
    const created = await tx.roleRubricVersion.create({ data: {
      organisationId: role.organisationId, roleId: role.id, version: 1, plan,
      providerProfile: config.profile, plannerModel: config.model,
      promptHash: createHash("sha256").update(prompt).digest("hex"),
      createdByAccountId: principal.id, modifiedByAccountId: principal.id,
    }, select: { version: true } });
    return { version: created.version, approved: false, ...plan };
  }, { timeout: 35_000 });
}
