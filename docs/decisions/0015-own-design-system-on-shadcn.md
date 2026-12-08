---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-08
stories: [DSYS]
supersedes: ""
---

# Own design system on shadcn

## Context
PROTO uses shadcn/ui with a neutral theme and one teal accent, as decision 0010 and `DESIGN.md` specify.
The owner chose a shared design system for the work after PROTO.
The owners are students with no budget, as decision 0013 records.

## Decision
Build the app's own design system on shadcn/ui. It includes:

- tokens for color, type, spacing, radius and motion, in light and dark themes
- a shared component library on top of shadcn
- a documentation page for each component, which grows out of `DESIGN.md`

Use no other UI library and no Figma.
Build the design system as its own story after PROTO and before SCHED's screen parts.

Rejected:

- **MUI, Mantine or Chakra.** Each one requires work to replace the PROTO screens.
- **Figma first.** It costs money that the owners do not have.

## Consequences
- The [roadmap](../../plans/roadmap.json) places "Design system on shadcn" (key DSYS) after PROTO.
- The intended seed is `docs/design/SCHED/SCREENS.md`. That file is currently missing from this checkout. The design-system story needs that seed before it can derive components and tokens from it.
- Two choices stay open for that story: whether to keep the 11 px `--text-2xs` size for dates on the day picker or widen the buttons and use 12 px, and the 15 px `--text-email` size for email body text.
- SCHED's screen parts wait for the design system story and use its components. SCHED's parts that have no screens can still go first.
- PROTO keeps its current screens. The design system story moves PROTO's components into the shared library and preserves their appearance.
