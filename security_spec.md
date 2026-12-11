# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Owner-Only Profile & Private Workspace Isolation**: `/users/{userId}` and `/users/{userId}/workspaces/{workspaceId}` may only be read (`get`), created, or updated by the verified authenticated user whose `request.auth.uid == userId`. Collection listing (`allow list`) on `/users` is strictly denied to prevent PII enumeration.
2. **Master Gate & Parent Existence**: No workspace document under `/users/{userId}/workspaces/{workspaceId}` can be created or updated unless `/users/{userId}` exists; no member document under `/sharedWorkspaces/{workspaceId}/members/{memberEmail}` can be created or updated unless `/sharedWorkspaces/{workspaceId}` exists.
3. **Shared Master Access & Tiered Updates (`open` vs `restricted`)**:
   - `/sharedWorkspaces/{workspaceId}` stores zero email PII (`ownerId`, `lastEditedByUid`, `lastEditedByName`, `sharePolicy`).
   - When `sharePolicy == 'open'` (default), any verified signed-in user (except explicitly listed `'viewer'` members) may read and update the model fields (`affectedKeys().hasOnly(...)`) with `lastEditedByUid == request.auth.uid`; only the owner/admin can change `sharePolicy` or delete the workspace.
   - When `sharePolicy == 'restricted'`, reading and writing are restricted to the owner/admin or listed members in `/sharedWorkspaces/{workspaceId}/members/{memberEmail}` (`editor` / `viewer`).
   - Managing `/sharedWorkspaces/{workspaceId}/members/{memberEmail}` is restricted to the owner/admin; a signed-in user may `get` only their own membership doc (PII isolation).
4. **Immutable Ownership & Timestamps**: `uid`, `ownerId`, `addedBy`, `email`, and `createdAt` are immutable once written; `createdAt` and `updatedAt` must equal `request.time` on create, and `updatedAt` must equal `request.time` on update.
5. **Strict Payload Blueprints**: Unknown/shadow keys (e.g. `isAdmin`, `role` on workspace/user) are rejected via `keys().hasAll(...) && keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.
6. **Bounded Structural Collections**: `modelState.cos` is bounded `1..20` maps, `modelState.p` is bounded `0..50` maps, `modelState` keys are bounded `3..60`, strings have explicit `.size()` ceilings, and `version` is monotonically non-decreasing.
