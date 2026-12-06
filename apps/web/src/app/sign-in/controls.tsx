"use client";
import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { useFormStatus } from "react-dom";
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
function Submit({ children, offline }: { children: React.ReactNode; offline: boolean }) {
  const { pending } = useFormStatus();
  return <Button className="w-full" type="submit" disabled={pending || offline} aria-busy={pending}>
    {pending ? <><LoaderCircle className="spinner" aria-hidden="true" />Please wait…</> : children}
  </Button>;
}
export function GoogleForm({ action, children }: { action: () => Promise<void>; children: React.ReactNode }) {
  const [offline, setOffline] = useState(false);
  const [failure, setFailure] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  return <><form action={async () => {
    setFailure(false);
    try { await action(); } catch { setFailure(true); }
  }}><Submit offline={offline}>{children}</Submit></form>
    {failure && <p role="alert" className="error-message"><AlertCircle size={16} aria-hidden="true" />We could not finish. Check your connection and try again.</p>}
    {offline && <p role="alert" className="error-message"><AlertCircle size={16} aria-hidden="true" />You are offline. Connect to the internet to continue.</p>}</>;
}

export function GoogleSignIn({ children }: { children: React.ReactNode }) {
  return <GoogleForm action={async () => { await signIn("google", { redirectTo: "/sign-in" }); }}>{children}</GoogleForm>;
}
