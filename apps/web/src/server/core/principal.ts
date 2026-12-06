import { auth } from "./auth";
import { currentMembership } from "./access";
import { AccessError } from "./errors";

// All recruiter endpoints use this boundary. Cookies carry identity, never current permissions.
export async function requirePrincipal() {
  const session = await auth();
  if (!session?.user.id) throw new AccessError("SIGN_IN_REQUIRED", "Sign in with Google to continue.", 401);
  const membership = await currentMembership(session.user.id);
  if (!membership) throw new AccessError("ACCESS_DENIED", "Ask your organisation admin for access.", 403);
  return { id: membership.account.id, email: membership.account.email,
    organisation: membership.organisation, role: membership.role };
}
