"use client";
import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { Input } from "@/components/ui/input";
import { ownerCredentials } from "@/server/core/auth-contract";
import { ThemeProvider, useTheme } from "next-themes";
import { AlertCircle, LoaderCircle, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

export function Appearance({ children }: { children: React.ReactNode }) {
  return <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>{children}</ThemeProvider>;
}
export function ThemeSwitch() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return <Button className="theme-switch" variant="ghost" size="icon" aria-label={`Switch to ${dark ? "light" : "dark"} theme`}
    onClick={() => setTheme(dark ? "light" : "dark")}><Sun className="sun" aria-hidden="true" /><Moon className="moon" aria-hidden="true" /></Button>;
}
function Submit({ disabled, children }: { disabled: boolean; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <Button className="w-full" type="submit" disabled={pending || disabled} aria-busy={pending}>
    {pending ? <><LoaderCircle className="spinner" aria-hidden="true" />Please wait…</> : children}
  </Button>;
}
function useConnection() {
  const [mounted, setMounted] = useState(false), [offline, setOffline] = useState(false);
  useEffect(() => {
    setMounted(true);
    const update = () => setOffline(!navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return { mounted, offline };
}
function Failure({ message }: { message: string }) {
  return message ? <p role="alert" className="error-message"><AlertCircle size={16} aria-hidden="true" />{message}</p> : null;
}
export function OwnerLogin() {
  const { mounted, offline } = useConnection();
  const [failure, setFailure] = useState("");
  const [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const [fields, setFields] = useState<{ email?: string[]; password?: string[] }>({});
  return <form noValidate action={async data => {
    setFailure(""); setFields({});
    const parsed = ownerCredentials.safeParse(Object.fromEntries(data));
    if (!parsed.success) {
      setFields(parsed.error.flatten().fieldErrors);
      document.getElementById(parsed.error.issues[0].path[0] as string)?.focus();
      return;
    }
    try {
      const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.data) });
      const result = await response.json();
      if (!response.ok) { setFailure(result.error.message); return; }
      window.location.assign("/roles");
    } catch { setFailure("We could not sign you in. Check your connection and try again."); }
  }} className="grid gap-4 text-left">
    <div><label htmlFor="email" className="mb-2 block">Email</label><Input id="email" name="email" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} disabled={!mounted} aria-invalid={!!fields.email} aria-describedby={fields.email ? "email-error" : undefined} />
      {fields.email && <p id="email-error" className="mt-2 text-sm text-destructive">{fields.email[0]}</p>}</div>
    <div><label htmlFor="password" className="mb-2 block">Password</label><Input id="password" name="password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required maxLength={1024} disabled={!mounted} aria-invalid={!!fields.password} aria-describedby={fields.password ? "password-error" : undefined} />
      {fields.password && <p id="password-error" className="mt-2 text-sm text-destructive">{fields.password[0]}</p>}</div>
    <Failure message={offline ? "You are offline. Connect to the internet to continue." : failure} />
    <Submit disabled={!mounted || offline}>Sign in</Submit>
    <noscript>Enable JavaScript in your browser to sign in.</noscript>
  </form>;
}
export async function leaveSession() {
  const response = await fetch("/api/auth/logout", { method: "POST" });
  if (!response.ok) throw new Error("Sign-out failed.");
  window.location.assign("/sign-in");
}
export function SignOutButton() {
  const { mounted, offline } = useConnection();
  const [failure, setFailure] = useState("");
  return <><form action={async () => {
    try { await leaveSession(); } catch { setFailure("We could not sign you out. Check your connection and try again."); }
  }}><Submit disabled={!mounted || offline}>Sign out</Submit></form><Failure message={offline ? "You are offline. Connect to the internet to continue." : failure} /></>;
}
