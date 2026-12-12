/**
 * Security Rules Specification Test Suite for Lawyer Text (Dirty Dozen).
 * Designed to execute against @firebase/rules-unit-testing with the Firebase
 * Firestore Emulator when running local emulator verification.
 */

export interface AdversarialCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; emailVerified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read of project',
    operation: 'get',
    path: '/projects/matter-wp-1042',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user PII read on /users/{otherUid}',
    operation: 'get',
    path: '/users/victim-uid',
    auth: { uid: 'attacker-uid', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Blanket collection list on /users',
    operation: 'list',
    path: '/users',
    auth: { uid: 'attacker-uid', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified email creating a project',
    operation: 'create',
    path: '/projects/matter-unverified',
    auth: { uid: 'user-1', emailVerified: false },
    payload: { ownerId: 'user-1', title: 'Unverified Matter' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity spoofing via mismatched ownerId',
    operation: 'create',
    path: '/projects/matter-spoof',
    auth: { uid: 'attacker-uid', emailVerified: true },
    payload: { ownerId: 'victim-uid', title: 'Spoofed Matter' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow field injection (isAdmin / plan)',
    operation: 'create',
    path: '/projects/matter-shadow',
    auth: { uid: 'user-1', emailVerified: true },
    payload: { ownerId: 'user-1', title: 'Shadow', isAdmin: true, plan: 'enterprise' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Path variable ID poisoning',
    operation: 'create',
    path: '/projects/invalid$id!with*bad^chars',
    auth: { uid: 'user-1', emailVerified: true },
    payload: { ownerId: 'user-1', title: 'Bad ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immutable ownerId tampering on update',
    operation: 'update',
    path: '/projects/matter-wp-1042',
    auth: { uid: 'user-1', emailVerified: true },
    payload: { ownerId: 'attacker-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client-forged createdAt timestamp',
    operation: 'create',
    path: '/projects/matter-forged-time',
    auth: { uid: 'user-1', emailVerified: true },
    payload: { ownerId: 'user-1', title: 'Backdated', createdAt: '1999-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Orphaned annotation pointing to nonexistent documentId',
    operation: 'create',
    path: '/projects/matter-wp-1042/annotations/ann-orphan',
    auth: { uid: 'user-1', emailVerified: true },
    payload: { ownerId: 'user-1', projectId: 'matter-wp-1042', documentId: 'missing-doc' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value poisoning on bullets array (> 25 items or non-string)',
    operation: 'create',
    path: '/projects/matter-wp-1042/notes/note-poison',
    auth: { uid: 'user-1', emailVerified: true },
    payload: { ownerId: 'user-1', projectId: 'matter-wp-1042', bullets: [12345] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Orphaned link referencing missing target card',
    operation: 'create',
    path: '/projects/matter-wp-1042/links/link-orphan',
    auth: { uid: 'user-1', emailVerified: true },
    payload: {
      ownerId: 'user-1',
      projectId: 'matter-wp-1042',
      fromCardId: 'card-1',
      toCardId: 'nonexistent-card',
    },
    expected: 'PERMISSION_DENIED',
  },
];
