# StackAudit AI Firestore Security Specification

## 1. Data Invariants
1. Every `/audits/{auditId}` and `/rulebooks/{rulebookId}` document belongs to a single verified user (`ownerId == request.auth.uid` and `request.auth.token.email_verified == true`).
2. `ownerId` and `createdAt` are immutable after document creation; `createdAt` and `updatedAt` must equal `request.time`.
3. Document IDs must match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars) to block path poisoning.
4. All strings and arrays are strictly size-bounded (`technicalIssues.size() <= 60`, `criteriaScorecard.size() <= 60`, `personaReviews.size() <= 10`, `enabledPresetIds.size() <= 20`, `customRules.size() <= 50`, `personas.size() <= 10`).
5. `allow list` strictly enforces `resource.data.ownerId == request.auth.uid`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. Unauthenticated `get` / `list` on `/audits/{auditId}` -> `PERMISSION_DENIED`.
2. Authenticated user with `email_verified: false` creating `/audits/{auditId}` -> `PERMISSION_DENIED`.
3. Identity spoofing: user A creating `/audits/{auditId}` with `ownerId: "userB"` -> `PERMISSION_DENIED`.
4. Shadow field injection: creating `/audits/{auditId}` with extra `"isAdmin": true` -> `PERMISSION_DENIED`.
5. Client-forged `createdAt` timestamp instead of `request.time` -> `PERMISSION_DENIED`.
6. Path ID poisoning: creating `/audits/bad..id!!` -> `PERMISSION_DENIED`.
7. Score out-of-range: `overallHealthScore: 150` or `-5` -> `PERMISSION_DENIED`.
8. Oversized array denial-of-wallet: `technicalIssues` with > 60 items -> `PERMISSION_DENIED`.
9. Cross-tenant `list` query without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
10. Cross-tenant `delete` of another user's `/rulebooks/{rulebookId}` -> `PERMISSION_DENIED`.
11. Immutable field mutation: updating `ownerId` or `createdAt` on `/rulebooks/{rulebookId}` -> `PERMISSION_DENIED`.
12. Value poisoning on update: updating `/rulebooks/{rulebookId}` `name` to empty string or > 120 chars -> `PERMISSION_DENIED`.
