# Lawyer Text — Firestore & Storage Security Specification

## 1. Data Invariants

1. **User PII Isolation**: `/users/{userId}` documents contain private email addresses and profile metadata. Only the authenticated owner (`request.auth.uid == userId`) can `get`, `create`, `update`, or `delete` their own profile. Collection listing (`allow list`) on `/users` is denied.
2. **Project Ownership**: Every `/projects/{projectId}` document belongs to a single verified `ownerId`. Only the owner can read, list, update, or delete their projects. `ownerId` and `createdAt` are immutable after creation.
3. **Master Gate for Subcollections**: Every subcollection under `/projects/{projectId}` (`documents`, `annotations`, `notes`, `links`) MUST verify ownership against the parent `/projects/{projectId}` document via `get()` on create, update, get, list, and delete.
4. **Referential Integrity**:
   - Creating a `DocumentAnnotation` requires the referenced `documentId` to exist under `/projects/{projectId}/documents/{documentId}`.
   - Creating a `WorkspaceLink` requires both `fromCardId` and `toCardId` to exist under `/projects/{projectId}/notes/{cardId}` and `fromCardId != toCardId`.
5. **Strict Schema & Bounds**: Every write validates required/allowed keys via `hasAll` + `hasOnly` (on create) and action-based `affectedKeys().hasOnly(...)` (on update), validates every string `.size()`, bounds `bullets` array to `<= 25` elements with first-element type checking, validates all IDs with `^[a-zA-Z0-9_\-]+$`, and requires server timestamps (`request.time`).
6. **Private Storage Uploads**: Firebase Storage objects under `/users/{userId}/projects/{projectId}/documents/{fileName}` are strictly readable and writable only by the verified owner (`request.auth.uid == userId`), restricted to `application/pdf` and `<= 50 MB`.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Expected Result |
|---|---------------|-------------|-----------------|
| 1 | Unauthenticated read of another user's project | `/projects/matter-1` | `PERMISSION_DENIED` |
| 2 | Cross-user PII read on `/users/{otherUid}` | `/users/victim-uid` | `PERMISSION_DENIED` |
| 3 | Blanket collection scraping (`list /users`) | `/users` | `PERMISSION_DENIED` |
| 4 | Unverified email creating a project | `/projects/matter-unverified` | `PERMISSION_DENIED` |
| 5 | Identity spoofing (`ownerId` != `request.auth.uid`) | `/projects/matter-spoof` | `PERMISSION_DENIED` |
| 6 | Shadow field injection (`isAdmin: true`, `plan: 'pro'`) | `/projects/matter-shadow` | `PERMISSION_DENIED` |
| 7 | Path ID poisoning (`1.5KB` or illegal chars in `{projectId}`) | `/projects/bad$id!...` | `PERMISSION_DENIED` |
| 8 | Immutable field tampering (`ownerId` or `createdAt` on update) | `/projects/matter-1` | `PERMISSION_DENIED` |
| 9 | Client-forged timestamp (`createdAt` != `request.time`) | `/projects/matter-time` | `PERMISSION_DENIED` |
| 10 | Orphaned annotation referencing nonexistent `documentId` | `/projects/matter-1/annotations/a1` | `PERMISSION_DENIED` |
| 11 | Value poisoning on `bullets` (> 25 items or non-string element) | `/projects/matter-1/notes/n1` | `PERMISSION_DENIED` |
| 12 | Orphaned connector link referencing nonexistent `toCardId` | `/projects/matter-1/links/l1` | `PERMISSION_DENIED` |
