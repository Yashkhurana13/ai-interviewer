---
status: accepted
confirmed_by: "Yash Khurana"
date: 2026-12-08
stories: []
supersedes: ""
---

# v1 demo, v2 multi-company

## Context
The owner may later sell the product or host it as a service for many companies. Each company needs its own space, and no company may see another's data. Decision 0005 limits v1 to one organisation of volunteers, and decision 0006 chose Google sign-in. The owners are students with no budget (decision 0013), so v1 must stay small. Agreed one choice at a time with the owner on 2026-12-08.

## Decision
v1 is a demo only and is never published or made live. It has one organisation and candidate invite links. The recruiter side has one fixed account from env (`OWNER_EMAIL` and `OWNER_PASSWORD_HASH`), checked on a simple login page with a 7-day signed session cookie, both locally and when hosted for a demo. Google sign-in is dropped from v1 because it slows down building; it replaces the Google sign-in built in PROTO part T1.

v2 makes the product serve many companies (organisations):
- **Roles.**
  - The platform admin is only the owner of this product.
  - The admin invites each company's Owner, and the invite creates the organisation.
  - The Owner invites HR.
  - HR schedules interviews and reads results. The Owner also reads results.
  - Candidates have no account.
- **No sign-up anywhere.**
- **Sign-in.** Email, password, and an authenticator-app code on every login. Each person sets up the authenticator app when they accept their first invite.
- **Isolation.** One Postgres database. Every row carries its organisation, and Postgres Row-Level Security enforces the walls between organisations. Files sit under a per-organisation prefix in R2, behind signed links that check the organisation.
- **Admin access.** The admin can open any organisation in a marked, read-only "viewing as admin" mode. Every such visit is logged, and that organisation's Owner can see the log.

The design is in [HLD](../architecture/HLD.md) section 15.

## Consequences
- **v1** keeps the organisation field on every table, so v2 adds Row-Level Security without reshaping data. Decision 0005's volunteer rule holds for v1. Decision 0006's Google sign-in is replaced in v1 by the fixed env account, and the PROTO plan needs a part that swaps it.
- **v2** replaces the fixed env account with email, password and an authenticator app. The account rules in HLD section 15.4 apply:
  - recovery codes
  - lockout after failed attempts
  - session limits
  - single-use invites bound to one email
  - removal of a user signs them out everywhere at once
  - one email belongs to one organisation
- **A separate database per organisation** is offered later only to a paying company that requires it.
- **Before any real company uses v2:**
  - a paid host, because Vercel Hobby is for non-commercial use (decision 0008)
  - the legal review under India's DPDP Act that decision 0005 requires
  - a security review of the sign-in, isolation and audit code
