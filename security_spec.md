# Security Specification — SkemaMesin v2.0.0

## Architecture Context
SkemaMesin v2.0.0 replaces Google Sign-In popup auth (which failed on distributed domains with `auth/unauthorized-domain`) with a shared cloud workspace auto-connected to Firestore plus an in-app username/password login screen (`admin` / `user` roles).

Because Google Sign-In is disabled at the user's request and no Firebase Admin SDK is available on Starter Tier projects, Firestore rules cannot cryptographically verify which in-app username sent a request. Therefore, security relies on:
1. Strong salted **PBKDF2-SHA256 (100,000 iterations)** password hashes — plaintext passwords are never stored in Firestore, `localStorage`, or client source.
2. Strict schema validation, regex guards, size caps, immutable key fields, server timestamps (`request.time`), and action-based `affectedKeys().hasOnly(...)` in `firestore.rules`.
3. UI-layer and service-layer RBAC enforcement separating `admin` and `user` capabilities, plus in-memory-only session state (no credential/token persistence in `localStorage`).
4. Explicit user guidance to change the initial `admin` password immediately and to adopt server-verified auth if confidential data is ever stored.

## Data Invariants
1. Every document ID (`accountKey`, `docKey`, `annKey`) must match `^[a-zA-Z0-9_\-]+$` with length `1..128`.
2. Every `Account` requires a valid lowercase `username` (`^[a-z0-9._\-]+$`, `3..32`), `role` in `['admin', 'user']`, boolean `active`, and a PBKDF2-SHA256 hash matching `^pbkdf2\$[0-9a-f]{32}\$[0-9a-f]{64}$`.
3. `accountKey`, `username`, and `createdAt` on `/accounts/{accountKey}` are immutable after creation.
4. `docKey`, `docId`, `uploadedBy`, and `createdAt` on `/sharedDocuments/{docKey}` are immutable after creation.
5. `annKey`, `docId`, `createdBy`, `createdAtMs`, and `createdAt` on `/sharedAnnotations/{annKey}` are immutable after creation.
6. All `createdAt` and `updatedAt` fields must equal `request.time` on create/update respectively.
7. Freehand pen `points` arrays are capped at `500` points with normalized `0..1` coordinates.
8. Non-required/shadow fields are rejected on both create (`hasOnly`) and update (`affectedKeys().hasOnly`).

## Adversarial Payloads ("Dirty Dozen")
1. **Plaintext Password Storage**: `passwordHash: "admin"` -> rejected by regex `^pbkdf2\$[0-9a-f]{32}\$[0-9a-f]{64}$`.
2. **Invalid Role Escalation Value**: `role: "superadmin"` -> rejected by enum allowlist `['admin', 'user']`.
3. **Shadow Field Injection on Account**: adding `isRoot: true` -> rejected by `hasOnly`.
4. **Account Username Mutation**: updating `username` after create -> rejected by `affectedKeys().hasOnly` + immutability check.
5. **Poisoned Document ID**: `/sharedDocuments/bad.id:with spaces` -> rejected by `isValidId`.
6. **Oversized Document Filename**: `name` > 260 chars -> rejected by `.size() <= 260`.
7. **Base64 Blob in Document Record**: adding `base64Data: "..."` -> rejected by `hasOnly`.
8. **Forged Timestamp**: `createdAt: Timestamp(2020)` -> rejected by `incoming().createdAt == request.time`.
9. **Oversized Annotation Points Array**: `points` length 501 -> rejected by `.size() <= 500`.
10. **Out-of-Bounds Coordinate**: `x: 1.5` or `y: -0.2` -> rejected by `>= 0 && <= 1`.
11. **Invalid Annotation Color**: `color: "red"` -> rejected by `^#[0-9a-fA-F]{6}$`.
12. **Unrecognized Collection Write**: writing `/secrets/data` -> rejected by default-deny catch-all.
13. **Oversized or Mutated Binary Chunk**: `/sharedFileChunks/{chunkKey}` caps `data` at `700000` chars (`0 <= index < totalChunks <= 20`), denies `list` and `update`, and requires `createdAt == request.time`.
