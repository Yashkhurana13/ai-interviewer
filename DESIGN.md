---
name: AI Interviewer
description: Round-1 voice interviewer for engineering hires; calm, fair, precise.
colors:
  background: "#ffffff"
  foreground: "#0a0a0a"
  card: "#ffffff"
  muted: "#f4f4f5"
  muted-foreground: "#5f5f66"
  border: "#e4e4e7"
  primary: "#18181b"
  primary-foreground: "#fafafa"
  accent: "#0f766e"
  accent-soft: "#e8f6f3"
  success: "#15803d"
  warning: "#a16207"
  destructive: "#b91c1c"
  dark-background: "#09090b"
  dark-foreground: "#fafafa"
  dark-card: "#131316"
  dark-muted: "#222226"
  dark-muted-foreground: "#a1a1aa"
  dark-border: "#2a2a2f"
  dark-primary: "#ececee"
  dark-primary-foreground: "#18181b"
  dark-accent: "#2dd4bf"
  dark-accent-soft: "#0c2a27"
  dark-success: "#4ade80"
  dark-warning: "#facc15"
  dark-destructive: "#f87171"
typography:
  heading:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  body-candidate:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "Geist Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  full: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 14px"
  button-secondary:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "36px"
  input:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "36px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
  evidence-quote:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  badge:
    rounded: "{rounded.full}"
    height: "22px"
---

# AI Interviewer design

Canvas: https://claude.ai/artifact/QbY3ddRUjqa3PFcrafaoTB (every screen, state and flow, light and dark). Claude design system: not made yet; there is no app yet, so this file records the chosen look.

## Overview

Operate mode for every screen. shadcn neutral greys with one calm teal accent. The look words are calm, fair, precise: the recruiter reads evidence quickly, the candidate is never surprised. The signature move is evidence: every score shows the quoted answer that earned it in a soft teal block with a mono timestamp that jumps to the recording.

## Colors

- Page `background`, text `foreground`, secondary text `muted-foreground` (6.3:1 on white).
- The one main action per screen uses `primary` (near-black in light, near-white in dark).
- `accent` teal is reserved for evidence, focus rings, the current step and the live state. It is never a second button colour.
- Status uses `success`, `warning`, `destructive`, always with an icon and a word.
- Dark theme uses the `dark-*` values. Every text pair passes 4.5:1 in both themes.

## Typography

Geist for all text, Geist Mono only for timestamps, versions and keyboard hints. Scale 12, 13, 14, 16, 20, 24, 30 px. Hierarchy by size and colour, weight 400 and 500 only. Recruiter body 14 px (dense tables), candidate body 16 px. Numbers are tabular and right-aligned.

## Layout

Recruiter screens: shadcn Sidebar (icon-collapsible, groups Hiring and Admin), a 56 px top bar with breadcrumbs, search (Ctrl K) and theme switch, one h1 per page in the page header with one primary action. 24 px page padding and section gap, 16 px card and field gap, table rows 44 px. Candidate screens: no sidebar; a slim top bar with the organisation, the role and a four-step progress. Desktop first; at 375 px nothing scrolls sideways and tables scroll in their own box.

## Elevation & Depth

Flat: 1 px borders on cards and tables, no shadows except dialogs and sheets, which take one soft shadow over a dimmed page.

## Shapes

Corners 8 px on controls, 12 px on cards, full on badges and pills.

## Components

shadcn Button (primary, secondary, ghost, destructive), Input, Textarea, Select, RadioGroup, Checkbox, Table, Badge, Dialog, Sheet, Tabs, Progress, Sonner toasts, Lucide icons. Buttons scale to 0.97 on press over 160 ms with a strong ease-out; no transition of all properties; nothing over 300 ms; reduced motion turns movement off.

## Do's and Don'ts

- Do give every score its quote and timestamp.
- Do keep one primary button per view, with a verb.
- Do show loading, empty, error and no-permission states with a next action.
- Don't use bold above 500, all caps, gradients, coloured side borders on cards, or emoji.
- Don't use the accent for decoration or a second action.
- Don't let proctoring or delivery signals appear near scores.
