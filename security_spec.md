# SkemaMesin Security Specification (`firestore.rules`)

## 1. Data Invariants
1. **Strict Ownership**: Every document under `/users/{userId}` and its subcollections (`/private/info`, `/state/session`, `/documents/{docKey}`, `/annotations/{annKey}`) belongs strictly to `userId` where `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Master Gate**: Subcollection single-document writes (`create`, `update`, `delete`) and reads (`get`) require the parent `/users/{userId}` document to exist.
3. **PII Isolation**: User email, display name, and photo URL live exclusively in `/users/{userId}/private/info` and cannot be read by any other user.
4. **Immutable Ownership & Timestamps**: `ownerId`, `createdAt`, `docKey`/`annKey`, `docId`, and `createdAtMs` cannot be altered on update. `createdAt` and `updatedAt` must equal `request.time`.
5. **Bounded Payloads & Safe IDs**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`1..128` chars), all strings enforce explicit `size()` ceilings, coordinates are constrained to `[0, 1]`, and `points` arrays are capped at `500` items with first-element type verification.
6. **No Blanket List Access**: All `allow list` rules explicitly enforce `resource.data.ownerId == request.auth.uid` on the server side.

## 2. The "Dirty Dozen" Malicious Payloads
1. **Unauthenticated read** of `/users/u1/private/info` -> `PERMISSION_DENIED`.
2. **Cross-user read** of `/users/u2/annotations/ann-1` while signed in as `u1` -> `PERMISSION_DENIED`.
3. **Unverified email write** (`email_verified: false`) to `/users/u1/documents/doc_1` -> `PERMISSION_DENIED`.
4. **Identity spoofing** creating `/users/u1/annotations/ann-1` with `ownerId: "u2"` -> `PERMISSION_DENIED`.
5. **Shadow / ghost field injection** adding `isAdmin: true` to `/users/u1/private/info` -> `PERMISSION_DENIED`.
6. **Client-forged timestamp** setting `createdAt` to a historical timestamp instead of `request.time` -> `PERMISSION_DENIED`.
7. **Orphaned subcollection create** writing `/users/u1/documents/doc_1` when `/users/u1` does not exist -> `PERMISSION_DENIED`.
8. **ID poisoning** creating `/users/u1/documents/<150-char-junk>` -> `PERMISSION_DENIED`.
9. **Immutable ownerId hijack** updating `ownerId` on `/users/u1/documents/doc_1` -> `PERMISSION_DENIED`.
10. **Value poisoning** updating `color` on `/users/u1/annotations/ann-1` to `"not-a-hex"` or a 10KB string -> `PERMISSION_DENIED`.
11. **Unbounded pen stroke array** sending `points` with `501` entries -> `PERMISSION_DENIED`.
12. **Blanket cross-user list query** listing `/users/u2/documents` without owner scope -> `PERMISSION_DENIED`.
