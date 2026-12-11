import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  limit,
  where,
  serverTimestamp,
  type Unsubscribe
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      displayName?: string | null;
      email?: string | null;
      photoUrl?: string | null;
    }[];
  };
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  testConnection();
}

export type SyncMode = 'private' | 'shared';
export type SharedRole = 'owner' | 'editor' | 'viewer' | 'none' | null;
export type SharePolicy = 'open' | 'restricted';

export interface WorkspaceMemberItem {
  email: string;
  role: 'editor' | 'viewer';
}

export interface CloudStatus {
  authReady: boolean;
  user: { uid: string; email: string; displayName: string } | null;
  syncMode: SyncMode;
  sharePolicy: SharePolicy;
  sharedRole: SharedRole;
  isAdmin: boolean;
  syncState: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  lastSyncedAt: number | null;
  lastEditedByUid: string;
  lastEditedByName: string;
  sharedUpdatedAt: number | null;
  members: WorkspaceMemberItem[];
  membersBusy: boolean;
  errorMsg: string;
}

declare global {
  interface Window {
    __dwBridge?: {
      getState: () => Record<string, any>;
      applyCloudState: (modelState: Record<string, any>, savedAtMs?: number, targetMode?: SyncMode) => void;
      restorePrivateLocal?: () => void;
      onCloudStatus: (st: CloudStatus) => void;
    };
    __dwCloud?: {
      signIn: () => Promise<void>;
      signOut: () => Promise<void>;
      queueSave: (stateObj: Record<string, any>) => void;
      flushSave: (stateObj: Record<string, any>) => Promise<boolean>;
      pullCloud: () => Promise<void>;
      setSyncMode: (mode: SyncMode) => Promise<void>;
      setSharePolicy: (policy: SharePolicy) => Promise<boolean>;
      promoteToSharedMaster: () => Promise<boolean>;
      listMembers: () => Promise<WorkspaceMemberItem[]>;
      saveMember: (email: string, role: 'editor' | 'viewer') => Promise<{ ok: boolean; msg: string }>;
      removeMember: (email: string) => Promise<{ ok: boolean; msg: string }>;
      getStatus: () => CloudStatus;
    };
  }
}

const VALID_CURRENCIES = new Set(['MYR', 'CNY', 'USD', 'EUR']);
const PRIVATE_WORKSPACE_ID = 'default';
const SHARED_WORKSPACE_ID = 'master';
const APP_TITLE = 'Nansha-Malaysia App';
const ADMIN_EMAIL = 'youming.cheah@gmail.com';
const SYNC_MODE_STORAGE_KEY = 'dw10_syncMode';
const EMAIL_DOC_REGEX = /^[a-z0-9._+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/;

function readSavedSyncMode(): SyncMode {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(SYNC_MODE_STORAGE_KEY) === 'shared' ? 'shared' : 'private';
    }
  } catch (e) {}
  return 'private';
}

function saveSyncModePref(mode: SyncMode) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SYNC_MODE_STORAGE_KEY, mode);
    }
  } catch (e) {}
}

function isUserAdmin(user: User | null): boolean {
  return !!(user && user.emailVerified && user.email && user.email.trim().toLowerCase() === ADMIN_EMAIL);
}

function sanitizeValue(val: any, depth = 0): any {
  if (val === undefined || typeof val === 'function' || typeof val === 'symbol') return undefined;
  if (val === null || typeof val === 'boolean' || typeof val === 'string') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (depth > 12) return null;
  if (Array.isArray(val)) {
    return val.map(item => {
      if (Array.isArray(item)) {
        const obj: Record<string, any> = { __nestedArr: true };
        item.forEach((sub, idx) => {
          const sv = sanitizeValue(sub, depth + 2);
          obj['i' + idx] = sv === undefined ? null : sv;
        });
        return obj;
      }
      const sv = sanitizeValue(item, depth + 1);
      return sv === undefined ? null : sv;
    });
  }
  if (typeof val === 'object') {
    const out: Record<string, any> = {};
    Object.keys(val).forEach(k => {
      if (k === '_baToast' || k === '_baKw' || k === '_dirtyBeforeAuth') return;
      const sv = sanitizeValue(val[k], depth + 1);
      if (sv !== undefined) out[k] = sv;
    });
    return out;
  }
  return undefined;
}

function restoreValue(val: any): any {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(restoreValue);
  if (val.__nestedArr) {
    const keys = Object.keys(val).filter(k => /^i\d+$/.test(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    return keys.map(k => restoreValue(val[k]));
  }
  const out: Record<string, any> = {};
  Object.keys(val).forEach(k => {
    out[k] = restoreValue(val[k]);
  });
  return out;
}

function buildModelPayload(rawState: Record<string, any>) {
  const cloned = sanitizeValue(rawState) || {};
  if (!cloned.g || typeof cloned.g !== 'object') cloned.g = {};
  if (!Array.isArray(cloned.cos) || !cloned.cos.length) cloned.cos = [{ id: 'mfg', n: 'Entity 1' }];
  if (cloned.cos.length > 20) cloned.cos = cloned.cos.slice(0, 20);
  cloned.cos.forEach((c: any) => {
    if (Array.isArray(c.opexHistory) && c.opexHistory.length > 10) {
      c.opexHistory = c.opexHistory.slice(-10);
    }
  });
  if (!Array.isArray(cloned.p)) cloned.p = [];
  if (cloned.p.length > 50) cloned.p = cloned.p.slice(0, 50);

  const keys = Object.keys(cloned);
  if (keys.length > 60) {
    const keep = new Set(['g', 'cos', 'p', 'r', 'a', 'cn', 'mkt', 'w', 'rates', 'ex', 'eqView', 'capCols', 'mktCap', 'mu']);
    keys.forEach(k => {
      if (Object.keys(cloned).length > 60 && !keep.has(k)) delete cloned[k];
    });
  }
  return cloned;
}

function computePayloadHash(rawState: Record<string, any>, fallbackEntity?: string, fallbackHorizon?: number, fallbackCcy?: string) {
  const modelState = buildModelPayload(rawState);
  const activeEntity = String(rawState.co || fallbackEntity || 'all').slice(0, 64) || 'all';
  const horizon = Number(rawState.hz || fallbackHorizon) === 10 ? 10 : 5;
  const currency = VALID_CURRENCIES.has(String(rawState.ccy || fallbackCcy)) ? String(rawState.ccy || fallbackCcy) : 'CNY';
  return {
    modelState,
    activeEntity,
    horizon,
    currency,
    hash: JSON.stringify({ activeEntity, horizon, currency, modelState: { ...modelState, _savedAt: 0 } })
  };
}

let status: CloudStatus = {
  authReady: false,
  user: null,
  syncMode: readSavedSyncMode(),
  sharePolicy: 'open',
  sharedRole: null,
  isAdmin: false,
  syncState: 'idle',
  lastSyncedAt: null,
  lastEditedByUid: '',
  lastEditedByName: '',
  sharedUpdatedAt: null,
  members: [],
  membersBusy: false,
  errorMsg: ''
};

let currentUser: User | null = null;
let cloudVersion = 0;
let workspaceExists = false;
let sharedWorkspaceExists = false;
let lastSyncedHash = '';
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let unsubWorkspace: Unsubscribe | null = null;
let inFlightWrite = false;
let pendingWriteState: Record<string, any> | null = null;

function emitStatus(partial?: Partial<CloudStatus>) {
  if (partial) status = { ...status, ...partial };
  try {
    window.__dwBridge?.onCloudStatus(status);
  } catch (e) {}
}

function formatCloudErr(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Quota exceeded/i.test(msg)) {
    return 'Daily cloud quota exceeded. Local backup still saved; resets midnight Pacific.';
  }
  if (/permission|PERMISSION_DENIED/i.test(msg)) {
    return 'This Shared Master Copy is currently restricted to invited members. Switched to Private.';
  }
  if (/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
    return 'Sign-in cancelled — staying in Private mode on this device.';
  }
  if (/popup-blocked/i.test(msg)) {
    return 'Pop-up was blocked by your browser. Please allow pop-ups and try Share again.';
  }
  if (/offline|network-request-failed/i.test(msg)) {
    return 'Offline — changes saved locally and will sync when back online.';
  }
  return 'Cloud sync error — local copy is safe.';
}

async function ensureUserProfile(user: User) {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const email = (user.email || 'user@example.com').slice(0, 254);
  const displayName = (user.displayName || user.email || 'Financial User').slice(0, 120);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      const d = snap.data();
      if (d.email !== email || d.displayName !== displayName) {
        await updateDoc(ref, {
          email,
          displayName,
          updatedAt: serverTimestamp()
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

async function readOwnMemberRole(user: User): Promise<'editor' | 'viewer' | null> {
  const emailLower = (user.email || '').trim().toLowerCase();
  if (!EMAIL_DOC_REGEX.test(emailLower)) return null;
  try {
    const mSnap = await getDoc(doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID, 'members', emailLower));
    if (!mSnap.exists()) return null;
    const role = mSnap.data()?.role;
    return role === 'editor' || role === 'viewer' ? role : null;
  } catch (e) {
    return null;
  }
}

async function writeWorkspace(rawState: Record<string, any>, targetMode: SyncMode = status.syncMode): Promise<boolean> {
  if (!currentUser || !currentUser.emailVerified) return false;
  if (targetMode === 'shared' && status.sharedRole === 'viewer') {
    return false;
  }
  if (inFlightWrite) {
    pendingWriteState = rawState;
    return false;
  }

  const uid = currentUser.uid;
  const emailName = (currentUser.email || '').split('@')[0] || 'Team Member';
  const displayName = (currentUser.displayName || emailName).slice(0, 120);
  const isShared = targetMode === 'shared';
  const path = isShared ? `sharedWorkspaces/${SHARED_WORKSPACE_ID}` : `users/${uid}/workspaces/${PRIVATE_WORKSPACE_ID}`;
  const { modelState, activeEntity, horizon, currency, hash } = computePayloadHash(rawState);

  if (workspaceExists && hash === lastSyncedHash) {
    emitStatus({ syncState: 'synced', errorMsg: '' });
    return true;
  }

  inFlightWrite = true;
  emitStatus({ syncState: 'syncing', errorMsg: '' });

  try {
    const nextVer = Math.min(1000000, Math.max(1, cloudVersion + 1));
    if (isShared) {
      const ref = doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID);
      if (!sharedWorkspaceExists) {
        const policy: SharePolicy = status.sharePolicy === 'restricted' ? 'restricted' : 'open';
        await setDoc(ref, {
          ownerId: uid,
          sharePolicy: policy,
          title: APP_TITLE,
          version: nextVer,
          activeEntity,
          horizon,
          currency,
          modelState,
          lastEditedByUid: uid,
          lastEditedByName: displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        sharedWorkspaceExists = true;
        workspaceExists = true;
        emitStatus({ sharedRole: 'owner', sharePolicy: policy });
      } else {
        await updateDoc(ref, {
          title: APP_TITLE,
          version: nextVer,
          activeEntity,
          horizon,
          currency,
          modelState,
          lastEditedByUid: uid,
          lastEditedByName: displayName,
          updatedAt: serverTimestamp()
        });
      }
      cloudVersion = nextVer;
      lastSyncedHash = hash;
      const nowMs = Date.now();
      emitStatus({
        syncState: 'synced',
        lastSyncedAt: nowMs,
        sharedUpdatedAt: nowMs,
        lastEditedByUid: uid,
        lastEditedByName: displayName,
        errorMsg: ''
      });
      return true;
    } else {
      const ref = doc(db, 'users', uid, 'workspaces', PRIVATE_WORKSPACE_ID);
      if (!workspaceExists) {
        await setDoc(ref, {
          ownerId: uid,
          title: APP_TITLE,
          version: nextVer,
          activeEntity,
          horizon,
          currency,
          modelState,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        workspaceExists = true;
      } else {
        await updateDoc(ref, {
          title: APP_TITLE,
          version: nextVer,
          activeEntity,
          horizon,
          currency,
          modelState,
          updatedAt: serverTimestamp()
        });
      }
      cloudVersion = nextVer;
      lastSyncedHash = hash;
      emitStatus({ syncState: 'synced', lastSyncedAt: Date.now(), errorMsg: '' });
      return true;
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch (wrappedErr) {
      emitStatus({ syncState: 'error', errorMsg: formatCloudErr(error) });
      return false;
    }
    return false;
  } finally {
    inFlightWrite = false;
    if (pendingWriteState) {
      const queued = pendingWriteState;
      pendingWriteState = null;
      void writeWorkspace(queued, status.syncMode);
    }
  }
}

async function fetchMembersInternal(user: User): Promise<WorkspaceMemberItem[]> {
  if (!isUserAdmin(user) && status.sharedRole !== 'owner') return [];
  emitStatus({ membersBusy: true });
  const path = `sharedWorkspaces/${SHARED_WORKSPACE_ID}/members`;
  try {
    const colRef = collection(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID, 'members');
    const q = isUserAdmin(user)
      ? query(colRef, limit(50))
      : query(colRef, where('addedBy', '==', user.uid), limit(50));
    const snap = await getDocs(q);
    const list: WorkspaceMemberItem[] = snap.docs
      .map(d => {
        const data = d.data();
        const role = data.role === 'editor' ? 'editor' : 'viewer';
        return { email: String(data.email || d.id).toLowerCase(), role } as WorkspaceMemberItem;
      })
      .sort((a, b) => a.email.localeCompare(b.email));
    emitStatus({ members: list, membersBusy: false });
    return list;
  } catch (error) {
    emitStatus({ membersBusy: false });
    try {
      handleFirestoreError(error, OperationType.LIST, path);
    } catch (e) {
      emitStatus({ errorMsg: formatCloudErr(error) });
    }
    return status.members;
  }
}

async function syncWorkspace(user: User, preferLocalIfDirty = true) {
  if (unsubWorkspace) {
    unsubWorkspace();
    unsubWorkspace = null;
  }
  workspaceExists = false;
  cloudVersion = 0;
  lastSyncedHash = '';
  emitStatus({ syncState: 'syncing', errorMsg: '' });

  await ensureUserProfile(user);

  const adminFlag = isUserAdmin(user);
  const activeMode: SyncMode = status.syncMode;
  const isShared = activeMode === 'shared';
  const uid = user.uid;
  const path = isShared ? `sharedWorkspaces/${SHARED_WORKSPACE_ID}` : `users/${uid}/workspaces/${PRIVATE_WORKSPACE_ID}`;
  const ref = isShared
    ? doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID)
    : doc(db, 'users', uid, 'workspaces', PRIVATE_WORKSPACE_ID);

  const memberRole = isShared ? await readOwnMemberRole(user) : null;

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    if (isShared) {
      saveSyncModePref('private');
      window.__dwBridge?.restorePrivateLocal?.();
      emitStatus({
        syncMode: 'private',
        sharedRole: 'none',
        syncState: 'error',
        errorMsg: 'Shared Master is set to Invited Team Only. Switched back to Private.'
      });
      await syncWorkspace(user, false);
      return;
    }
    try {
      handleFirestoreError(error, OperationType.GET, path);
    } catch (e) {
      emitStatus({ syncState: 'error', errorMsg: formatCloudErr(error) });
      return;
    }
  }

  let effectiveRole: SharedRole = adminFlag ? 'owner' : status.sharedRole;
  let effectivePolicy: SharePolicy = status.sharePolicy;

  const localState = window.__dwBridge?.getState() || {};
  const localDirty = !!localState._dirtyBeforeAuth;
  const localSavedAt = Number(localState._savedAt || 0);

  if (snap && snap.exists()) {
    const d = snap.data();
    workspaceExists = true;
    if (isShared) {
      sharedWorkspaceExists = true;
      effectivePolicy = d.sharePolicy === 'restricted' ? 'restricted' : 'open';
      if (adminFlag || d.ownerId === uid) {
        effectiveRole = 'owner';
      } else if (effectivePolicy === 'open') {
        effectiveRole = memberRole === 'viewer' ? 'viewer' : 'editor';
      } else {
        effectiveRole = memberRole || 'none';
      }
      emitStatus({ sharedRole: effectiveRole, sharePolicy: effectivePolicy });
      if (effectiveRole === 'none') {
        saveSyncModePref('private');
        window.__dwBridge?.restorePrivateLocal?.();
        emitStatus({
          syncMode: 'private',
          sharedRole: 'none',
          syncState: 'error',
          errorMsg: 'Shared Master is restricted to invited emails. Switched back to Private.'
        });
        await syncWorkspace(user, false);
        return;
      }
    }

    cloudVersion = Number(d.version || 1);
    const cloudMs = d.updatedAt && typeof d.updatedAt.toMillis === 'function' ? d.updatedAt.toMillis() : 0;
    const restored = restoreValue(d.modelState || {});

    const canWriteHere = !isShared || effectiveRole === 'owner' || effectiveRole === 'editor';
    if (preferLocalIfDirty && !isShared && localDirty && localSavedAt > cloudMs && canWriteHere) {
      await writeWorkspace(localState, activeMode);
    } else {
      const computed = computePayloadHash(restored, d.activeEntity, d.horizon, d.currency);
      lastSyncedHash = computed.hash;
      window.__dwBridge?.applyCloudState(restored, cloudMs || Date.now(), activeMode);
      emitStatus({
        syncState: 'synced',
        lastSyncedAt: cloudMs || Date.now(),
        lastEditedByUid: isShared ? String(d.lastEditedByUid || '') : status.lastEditedByUid,
        lastEditedByName: isShared ? String(d.lastEditedByName || '') : status.lastEditedByName,
        sharedUpdatedAt: isShared ? (cloudMs || Date.now()) : status.sharedUpdatedAt,
        errorMsg: ''
      });
    }
  } else {
    workspaceExists = false;
    if (isShared) {
      sharedWorkspaceExists = false;
      effectiveRole = 'owner';
      effectivePolicy = 'open';
      emitStatus({ sharedRole: 'owner', sharePolicy: 'open' });
    }
    cloudVersion = 0;
    await writeWorkspace(localState, activeMode);
  }

  if (isShared && sharedWorkspaceExists && (adminFlag || effectiveRole === 'owner')) {
    void fetchMembersInternal(user);
  }

  unsubWorkspace = onSnapshot(
    ref,
    (liveSnap) => {
      if (!liveSnap.exists() || liveSnap.metadata.hasPendingWrites) return;
      const d = liveSnap.data();
      const ver = Number(d.version || 0);
      if (ver < cloudVersion) return;

      const cloudMs = d.updatedAt && typeof d.updatedAt.toMillis === 'function' ? d.updatedAt.toMillis() : Date.now();
      const restored = restoreValue(d.modelState || {});
      const computed = computePayloadHash(restored, d.activeEntity, d.horizon, d.currency);
      const nextPolicy: SharePolicy = d.sharePolicy === 'restricted' ? 'restricted' : 'open';
      if (ver === cloudVersion && computed.hash === lastSyncedHash && (!isShared || nextPolicy === status.sharePolicy)) return;

      cloudVersion = ver;
      workspaceExists = true;
      if (isShared) sharedWorkspaceExists = true;
      lastSyncedHash = computed.hash;
      window.__dwBridge?.applyCloudState(restored, cloudMs, activeMode);
      emitStatus({
        syncState: 'synced',
        sharePolicy: isShared ? nextPolicy : status.sharePolicy,
        lastSyncedAt: cloudMs,
        lastEditedByUid: isShared ? String(d.lastEditedByUid || '') : status.lastEditedByUid,
        lastEditedByName: isShared ? String(d.lastEditedByName || '') : status.lastEditedByName,
        sharedUpdatedAt: isShared ? cloudMs : status.sharedUpdatedAt,
        errorMsg: ''
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (e) {
        emitStatus({ syncState: 'error', errorMsg: formatCloudErr(error) });
      }
    }
  );
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (unsubWorkspace) {
    unsubWorkspace();
    unsubWorkspace = null;
  }
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  workspaceExists = false;
  sharedWorkspaceExists = false;
  cloudVersion = 0;
  lastSyncedHash = '';

  if (user) {
    const adminFlag = isUserAdmin(user);
    emitStatus({
      authReady: true,
      user: {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email || 'Signed-in User'
      },
      isAdmin: adminFlag,
      sharedRole: adminFlag ? 'owner' : null,
      syncState: 'syncing',
      errorMsg: ''
    });
    try {
      await syncWorkspace(user, true);
    } catch (err) {
      emitStatus({ syncState: 'error', errorMsg: formatCloudErr(err) });
    }
  } else {
    // If signed out, default display mode to 'private' so local editing always works seamlessly
    saveSyncModePref('private');
    emitStatus({
      authReady: true,
      user: null,
      syncMode: 'private',
      isAdmin: false,
      sharedRole: null,
      members: [],
      lastEditedByUid: '',
      lastEditedByName: '',
      sharedUpdatedAt: null,
      syncState: 'idle',
      lastSyncedAt: null,
      errorMsg: ''
    });
  }
});

window.__dwCloud = {
  async signIn() {
    emitStatus({ syncState: 'syncing', errorMsg: '' });
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      emitStatus({ syncState: 'error', errorMsg: formatCloudErr(err) });
    }
  },
  async signOut() {
    if (saveTimer && currentUser) {
      clearTimeout(saveTimer);
      saveTimer = null;
      const st = window.__dwBridge?.getState();
      if (st) await writeWorkspace(st, status.syncMode);
    }
    if (unsubWorkspace) {
      unsubWorkspace();
      unsubWorkspace = null;
    }
    saveSyncModePref('private');
    await signOut(auth);
  },
  queueSave(stateObj: Record<string, any>) {
    if (!currentUser) return;
    if (status.syncMode === 'shared' && status.sharedRole === 'viewer') return;
    if (saveTimer) clearTimeout(saveTimer);
    emitStatus({ syncState: 'syncing', errorMsg: '' });
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void writeWorkspace(stateObj, status.syncMode);
    }, 1500);
  },
  async flushSave(stateObj: Record<string, any>) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!currentUser) return false;
    if (status.syncMode === 'shared' && status.sharedRole === 'viewer') return false;
    return writeWorkspace(stateObj, status.syncMode);
  },
  async pullCloud() {
    if (!currentUser) return;
    await syncWorkspace(currentUser, false);
  },
  async setSyncMode(mode: SyncMode) {
    const nextMode: SyncMode = mode === 'shared' ? 'shared' : 'private';
    if (!currentUser) {
      if (nextMode === 'private') {
        saveSyncModePref('private');
        emitStatus({ syncMode: 'private', errorMsg: '' });
        return;
      }
      // User clicked Share while signed out: store preference and trigger Google sign-in right away
      saveSyncModePref('shared');
      emitStatus({ syncMode: 'shared', syncState: 'syncing', errorMsg: '' });
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        saveSyncModePref('private');
        emitStatus({ syncMode: 'private', syncState: 'error', errorMsg: formatCloudErr(err) });
      }
      return;
    }

    if (nextMode === status.syncMode) return;

    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      const st = window.__dwBridge?.getState();
      if (st && !(status.syncMode === 'shared' && status.sharedRole === 'viewer')) {
        await writeWorkspace(st, status.syncMode);
      }
    }

    if (nextMode === 'private') {
      window.__dwBridge?.restorePrivateLocal?.();
    }

    saveSyncModePref(nextMode);
    emitStatus({ syncMode: nextMode, errorMsg: '' });
    await syncWorkspace(currentUser, false);
  },
  async setSharePolicy(policy: SharePolicy) {
    if (!currentUser || !currentUser.emailVerified) return false;
    if (!isUserAdmin(currentUser) && status.sharedRole !== 'owner') return false;
    const nextPolicy: SharePolicy = policy === 'restricted' ? 'restricted' : 'open';
    const ref = doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID);
    const uid = currentUser.uid;
    const emailName = (currentUser.email || '').split('@')[0] || 'Owner';
    const displayName = (currentUser.displayName || emailName).slice(0, 120);
    const localState = window.__dwBridge?.getState() || {};
    const { modelState, activeEntity, horizon, currency } = computePayloadHash(localState);

    try {
      const mSnap = await getDoc(ref);
      if (!mSnap.exists()) {
        await setDoc(ref, {
          ownerId: uid,
          sharePolicy: nextPolicy,
          title: APP_TITLE,
          version: 1,
          activeEntity,
          horizon,
          currency,
          modelState,
          lastEditedByUid: uid,
          lastEditedByName: displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        sharedWorkspaceExists = true;
      } else {
        await updateDoc(ref, {
          sharePolicy: nextPolicy,
          version: Math.min(1000000, Math.max(1, Number(mSnap.data()?.version || 1) + 1)),
          lastEditedByUid: uid,
          lastEditedByName: displayName,
          updatedAt: serverTimestamp()
        });
      }
      emitStatus({ sharePolicy: nextPolicy, errorMsg: '' });
      return true;
    } catch (err) {
      emitStatus({ errorMsg: formatCloudErr(err) });
      return false;
    }
  },
  async promoteToSharedMaster() {
    if (!currentUser || !currentUser.emailVerified) return false;
    if (status.syncMode === 'shared' && status.sharedRole === 'viewer') {
      emitStatus({ errorMsg: 'View-Only members cannot push changes to the Master Copy.' });
      return false;
    }
    const localState = window.__dwBridge?.getState();
    if (!localState) return false;
    try {
      const mSnap = await getDoc(doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID));
      sharedWorkspaceExists = mSnap.exists();
      if (mSnap.exists()) {
        cloudVersion = Math.max(cloudVersion, Number(mSnap.data()?.version || 1));
      }
    } catch (e) {}
    lastSyncedHash = '';
    const ok = await writeWorkspace(localState, 'shared');
    if (ok && status.syncMode !== 'shared') {
      saveSyncModePref('shared');
      emitStatus({ syncMode: 'shared' });
      await syncWorkspace(currentUser, false);
    }
    return ok;
  },
  async listMembers() {
    if (!currentUser) return [];
    return fetchMembersInternal(currentUser);
  },
  async saveMember(rawEmail: string, role: 'editor' | 'viewer') {
    if (!currentUser || !currentUser.emailVerified) {
      return { ok: false, msg: 'Please sign in first.' };
    }
    const adminFlag = isUserAdmin(currentUser);
    if (!adminFlag && status.sharedRole !== 'owner') {
      return { ok: false, msg: 'Only the Owner can manage team members.' };
    }
    const cleanEmail = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL_DOC_REGEX.test(cleanEmail) || cleanEmail.length < 5 || cleanEmail.length > 254) {
      return { ok: false, msg: 'Please enter a valid Google email address.' };
    }
    if (currentUser.email && cleanEmail === currentUser.email.trim().toLowerCase()) {
      return { ok: false, msg: 'You are already the Owner with full edit and admin access.' };
    }
    const safeRole: 'editor' | 'viewer' = role === 'viewer' ? 'viewer' : 'editor';

    const masterRef = doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID);
    try {
      const masterSnap = await getDoc(masterRef);
      if (!masterSnap.exists()) {
        const localState = window.__dwBridge?.getState() || {};
        const emailName = (currentUser.email || '').split('@')[0] || 'Owner';
        const displayName = (currentUser.displayName || emailName).slice(0, 120);
        const { modelState, activeEntity, horizon, currency } = computePayloadHash(localState);
        await setDoc(masterRef, {
          ownerId: currentUser.uid,
          sharePolicy: status.sharePolicy,
          title: APP_TITLE,
          version: 1,
          activeEntity,
          horizon,
          currency,
          modelState,
          lastEditedByUid: currentUser.uid,
          lastEditedByName: displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        sharedWorkspaceExists = true;
      } else {
        sharedWorkspaceExists = true;
      }
    } catch (err) {
      return { ok: false, msg: formatCloudErr(err) };
    }

    const memberPath = `sharedWorkspaces/${SHARED_WORKSPACE_ID}/members/${cleanEmail}`;
    const memberRef = doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID, 'members', cleanEmail);
    try {
      const existingSnap = await getDoc(memberRef);
      if (existingSnap.exists()) {
        await updateDoc(memberRef, {
          role: safeRole,
          updatedAt: serverTimestamp()
        });
      } else {
        await setDoc(memberRef, {
          email: cleanEmail,
          role: safeRole,
          addedBy: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
      await fetchMembersInternal(currentUser);
      return { ok: true, msg: `Saved ${cleanEmail} as ${safeRole === 'editor' ? 'Editor' : 'Viewer'}.` };
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, memberPath);
      } catch (e) {
        return { ok: false, msg: formatCloudErr(err) };
      }
      return { ok: false, msg: formatCloudErr(err) };
    }
  },
  async removeMember(rawEmail: string) {
    if (!currentUser || !currentUser.emailVerified) {
      return { ok: false, msg: 'Please sign in first.' };
    }
    const adminFlag = isUserAdmin(currentUser);
    if (!adminFlag && status.sharedRole !== 'owner') {
      return { ok: false, msg: 'Only the Owner can remove team members.' };
    }
    const cleanEmail = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL_DOC_REGEX.test(cleanEmail)) {
      return { ok: false, msg: 'Invalid email address.' };
    }
    const memberPath = `sharedWorkspaces/${SHARED_WORKSPACE_ID}/members/${cleanEmail}`;
    const memberRef = doc(db, 'sharedWorkspaces', SHARED_WORKSPACE_ID, 'members', cleanEmail);
    try {
      await deleteDoc(memberRef);
      await fetchMembersInternal(currentUser);
      return { ok: true, msg: `Removed ${cleanEmail}.` };
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, memberPath);
      } catch (e) {
        return { ok: false, msg: formatCloudErr(err) };
      }
      return { ok: false, msg: formatCloudErr(err) };
    }
  },
  getStatus() {
    return status;
  }
};
