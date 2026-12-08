import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { Appearance } from "./sign-in/controls";
import "./globals.css";
const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
export const metadata: Metadata = { title: "Sign in · Screenly", description: "Engineering interviews with evidence for a human decision." };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" suppressHydrationWarning><body className={geist.variable}><Appearance>{children}</Appearance></body></html>;
}
