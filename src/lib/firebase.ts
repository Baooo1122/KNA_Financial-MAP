import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type ActionCodeSettings,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { generateHighEntropyBootstrapPassword } from '../domain/centralizedAuth.ts';

export const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'] as const;

export const FIREBASE_AUTH_RUNTIME_META = Object.freeze({
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
});

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const SECONDARY_PROVISIONER_APP_NAME = 'kna-member-provisioner';

function getSecondaryProvisionerAuth() {
  const existing = getApps().find((a) => a.name === SECONDARY_PROVISIONER_APP_NAME);
  const secondaryApp = existing ?? initializeApp(firebaseConfig, SECONDARY_PROVISIONER_APP_NAME);
  return getAuth(secondaryApp);
}

function buildAuthActionCodeSettings(): ActionCodeSettings | undefined {
  if (typeof window === 'undefined' || !window.location?.origin) return undefined;
  return {
    url: `${window.location.origin}/`,
    handleCodeInApp: false,
  };
}

const googleProvider = new GoogleAuthProvider();
for (const scope of SHEETS_SCOPES) {
  googleProvider.addScope(scope);
}

// Lưu Google Sheets OAuth access token thuần trong bộ nhớ phiên (KHÔNG lưu localStorage/sessionStorage)
let cachedSheetsAccessToken: string | null = null;
let isSigningIn = false;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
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
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Không thể kết nối Firestore. Vui lòng kiểm tra cấu hình Firebase.');
      return false;
    }
    // PERMISSION_DENIED trên test/connection nghĩa là kết nối server Firestore đã thông suốt
    return true;
  }
}

export function subscribeAuthState(
  onReady: (user: User | null, sheetsToken: string | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedSheetsAccessToken = null;
      onReady(null, null);
      return;
    }
    if (!isSigningIn) {
      onReady(user, cachedSheetsAccessToken);
    }
  });
}

export async function signInWithGoogleWorkspace(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  isSigningIn = true;
  try {
    await setPersistence(auth, browserLocalPersistence);
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedSheetsAccessToken = credential?.accessToken ?? null;
    return { user: result.user, accessToken: cachedSheetsAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signInWithEmailPasswordWorkspace(
  email: string,
  password: string,
  rememberMe: boolean,
): Promise<{
  user: User;
  authTimeMs: number;
}> {
  isSigningIn = true;
  try {
    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
    const result = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    cachedSheetsAccessToken = null;
    let authTimeMs = Date.now();
    try {
      const tokenRes = await result.user.getIdTokenResult();
      const parsed = Date.parse(tokenRes.authTime);
      if (!Number.isNaN(parsed)) authTimeMs = parsed;
    } catch {
      // fallback to Date.now()
    }
    return { user: result.user, authTimeMs };
  } finally {
    isSigningIn = false;
  }
}

export async function sendEmployeeActivationOrResetEmail(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const settings = buildAuthActionCodeSettings();
  await sendPasswordResetEmail(auth, cleanEmail, settings);
}

/**
 * Tạo tài khoản Email/Mật khẩu cho nhân viên trên Firebase Auth bằng phiên phụ hoàn toàn tách biệt
 * trong bộ nhớ, đảm bảo KHÔNG làm gián đoạn hay đăng xuất phiên Google Sign-in của Root Admin.
 */
export async function provisionEmployeeAuthAccountByAdmin(params: {
  email: string;
  displayName: string;
}): Promise<{
  uid: string | null;
  emailAlreadyInUse: boolean;
  resetEmailSent: boolean;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  const secondaryAuth = getSecondaryProvisionerAuth();
  const settings = buildAuthActionCodeSettings();
  await setPersistence(secondaryAuth, inMemoryPersistence);

  try {
    const bootstrapSecret = generateHighEntropyBootstrapPassword(28);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, bootstrapSecret);
    if (params.displayName.trim()) {
      try {
        await updateProfile(cred.user, { displayName: params.displayName.trim() });
      } catch {
        // non-blocking
      }
    }
    let resetEmailSent = false;
    try {
      await sendPasswordResetEmail(secondaryAuth, cleanEmail, settings);
      resetEmailSent = true;
    } catch {
      resetEmailSent = false;
    }
    return {
      uid: cred.user.uid,
      emailAlreadyInUse: false,
      resetEmailSent,
    };
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (code === 'auth/email-already-in-use') {
      let resetEmailSent = false;
      try {
        await sendPasswordResetEmail(auth, cleanEmail, settings);
        resetEmailSent = true;
      } catch {
        resetEmailSent = false;
      }
      return {
        uid: null,
        emailAlreadyInUse: true,
        resetEmailSent,
      };
    }
    throw err;
  } finally {
    try {
      await signOut(secondaryAuth);
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function changeCurrentEmployeePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Phiên đăng nhập chưa sẵn sàng. Vui lòng đăng nhập lại.');
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

export async function getCurrentAuthSessionTimeMs(): Promise<number | null> {
  if (!auth.currentUser) return null;
  try {
    const res = await auth.currentUser.getIdTokenResult();
    const parsed = Date.parse(res.authTime);
    return Number.isNaN(parsed) ? null : parsed;
  } catch {
    return null;
  }
}

export function getCurrentAuthProviderType(): 'google' | 'password' | null {
  const providers = auth.currentUser?.providerData ?? [];
  if (providers.some((p) => p.providerId === 'google.com')) return 'google';
  if (providers.some((p) => p.providerId === 'password')) return 'password';
  return null;
}

export function getSheetsAccessToken(): string | null {
  return cachedSheetsAccessToken;
}

export function clearSheetsAccessToken(): void {
  cachedSheetsAccessToken = null;
}

export async function getCurrentFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function signOutGoogleWorkspace(): Promise<void> {
  cachedSheetsAccessToken = null;
  await signOut(auth);
}
