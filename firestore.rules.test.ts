/**
 * Phase 0 Adversarial Rules Specification Test Suite
 * Verifies the "Dirty Dozen+" payloads against Firestore Security Rules.
 */
export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated access', op: 'get', path: 'users/uid1/workspaces/default', auth: null, expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email create', op: 'create', path: 'users/uid1', auth: { uid: 'uid1', token: { email_verified: false } }, expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Cross-user workspace get', op: 'get', path: 'users/victim/workspaces/default', auth: { uid: 'attacker', token: { email_verified: true } }, expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'User collection enumeration', op: 'list', path: 'users', auth: { uid: 'uid1', token: { email_verified: true } }, expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Stranger access to shared master', op: 'get', path: 'sharedWorkspaces/master', auth: { uid: 'stranger', token: { email: 'stranger@x.com', email_verified: true } }, expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Viewer write escalation on shared master', op: 'update', path: 'sharedWorkspaces/master', auth: { uid: 'viewer1', token: { email: 'viewer@x.com', email_verified: true } }, role: 'viewer', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Viewer adding self as editor', op: 'create', path: 'sharedWorkspaces/master/members/viewer@x.com', auth: { uid: 'viewer1', token: { email: 'viewer@x.com', email_verified: true } }, data: { email: 'viewer@x.com', role: 'editor' }, expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'OwnerId or lastEditedByEmail spoofing', op: 'update', path: 'sharedWorkspaces/master', auth: { uid: 'ed1', token: { email: 'ed@x.com', email_verified: true } }, data: { lastEditedByEmail: 'victim@x.com' }, expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Orphan member create without shared workspace', op: 'create', path: 'sharedWorkspaces/master/members/a@b.com', parentExists: false, expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Path ID poisoning (>128 chars)', op: 'create', path: `users/uid1/workspaces/${'a'.repeat(130)}`, expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Client-forged timestamp', op: 'create', path: 'users/uid1', data: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Invalid enum/type poisoning (currency=BTC, horizon=99)', op: 'create', path: 'users/uid1/workspaces/default', data: { currency: 'BTC', horizon: 99 }, expected: 'PERMISSION_DENIED' }
];
