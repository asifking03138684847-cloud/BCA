# Security Specification — Burhan Computer Academy Pishin Downloader

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document lives under `/users/{userId}` and is strictly accessible only when `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **PII Isolation**: User profile documents containing `email` are never readable or listable by any other user.
3. **Immutable Identity & Creation Time**: `uid`, `ownerId`, and `createdAt` can never be mutated after document creation.
4. **Server Timestamps Only**: `createdAt`, `updatedAt`, and `playedAt` must equal `request.time`.
5. **Strict Key Allowlists & Size Bounds**: Every `create` verifies `keys().hasAll(...) && keys().hasOnly(...)`; every `update` uses `affectedKeys().hasOnly(...)` and runs the standalone entity validation helper.

## 2. The "Dirty Dozen" Attack Payloads (All Must Yield PERMISSION_DENIED)
1. **Cross-user read**: User B attempts `get /users/userA/downloads/d1`.
2. **Cross-user list**: User B attempts `list /users/userA/downloads`.
3. **Identity spoofing on create**: User A creates `/users/userA/downloads/d1` with `ownerId: "userB"`.
4. **Shadow field injection**: User A creates `/users/userA/downloads/d1` adding `isAdmin: true`.
5. **Unverified email write**: User with `email_verified: false` attempts to write `/users/userA`.
6. **ID poisoning**: User A creates `/users/userA/downloads/` + 200-char ID or invalid characters `a$b`.
7. **Timestamp forgery**: User A creates `/users/userA/downloads/d1` with `createdAt: Timestamp(2020-01-01)`.
8. **Immutable ownerId mutation**: User A updates `/users/userA/downloads/d1` changing `ownerId`.
9. **Oversized string DoS**: User A writes `title` with 1000 characters (max 240).
10. **Invalid enum status**: User A writes `status: "hacked"`.
11. **Negative file size**: User A writes `sizeBytes: -100`.
12. **Blanket root write**: Any user attempts to write `/otherCollection/doc1`.
