import { redirect } from "next/navigation";
import { requirePrincipal } from "@/server/core/principal";
import { AccessError } from "@/server/core/errors";
import { RoleForm } from "./role-form";
export const metadata = { title: "New role · AI Interviewer" };
export default async function NewRole() {
  try { await requirePrincipal(); }
  catch (error) {
    if (error instanceof AccessError && error.status === 401) redirect("/sign-in");
    return <><h1>Access unavailable</h1><p role="alert">{error instanceof AccessError ? error.message : "We could not check your access. Reload to try again."}</p></>;
  }
  return <><div className="mb-6"><h1>New role</h1><p className="text-muted-foreground">Start with a job description. You will review the interview plan before inviting anyone.</p></div><RoleForm /></>;
}
