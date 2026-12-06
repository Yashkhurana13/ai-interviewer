import NextAuth, { AuthError } from "next-auth";
import Google from "next-auth/providers/google";
import { configuration } from "./config";
import { admitGoogleIdentity } from "./access";

declare module "next-auth" {
  interface Session { user: { id: string } & DefaultSession["user"] }
}
import type { DefaultSession } from "next-auth";

export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const config = configuration();
  return {
  secret: config.AUTH_SECRET, trustHost: true,
  providers: [Google({ clientId: config.AUTH_GOOGLE_ID, clientSecret: config.AUTH_GOOGLE_SECRET,
    checks: ["pkce", "state", "nonce"], authorization: { params: { prompt: "select_account" } } })],
  pages: { signIn: "/sign-in", error: "/sign-in" },
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return false;
      const id = await admitGoogleIdentity(profile);
      if (!id) return false;
      user.id = id;
      return true;
    },
    jwt({ token, user }) { return user ? { sub: user.id } : token; },
    session({ session, token }) { session.user = { id: token.sub ?? "" }; return session; },
  },
  logger: { error(error) { console.error(JSON.stringify({ event: "authentication_failed", type: error instanceof AuthError ? error.type : "Unknown" })); } },
};
});
