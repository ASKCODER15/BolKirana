import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import { connectAuthEmulator } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';

export type BackendMode = 'firebase' | 'express';

interface FirebaseExtraConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

interface GoogleSignInExtraConfig {
  webClientId?: string;
}

const extra = (Constants.expoConfig?.extra ?? {}) as {
  backendMode?: BackendMode;
  firebase?: FirebaseExtraConfig;
  google?: GoogleSignInExtraConfig;
  functionsEmulatorHost?: string;
  authEmulatorHost?: string;
  firestoreEmulatorHost?: string;
};

const firebaseConfig = {
  apiKey: extra.firebase?.apiKey || process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: extra.firebase?.authDomain || process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
  projectId: extra.firebase?.projectId || process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '',
  storageBucket: extra.firebase?.storageBucket || process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId:
    extra.firebase?.messagingSenderId || process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: extra.firebase?.appId || process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '',
};

export const APP_BACKEND_MODE: BackendMode =
  extra.backendMode === 'express' ? 'express' : 'firebase';

/**
 * Public Web Client ID used by the native Google Sign-In SDK to return an
 * ID token that Firebase Auth can exchange. No private credential is stored.
 */
export const GOOGLE_WEB_CLIENT_ID = (
  extra.google?.webClientId ||
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
  ''
).trim();

export const isGoogleSignInConfigured = Boolean(GOOGLE_WEB_CLIENT_ID);

export const isMobileFirebaseReady = Boolean(
  APP_BACKEND_MODE === 'firebase' &&
    firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.authDomain
);

/**
 * Persistent key-value storage adapter for Firebase Auth on React Native,
 * backed by expo-file-system (Paths.document) so sessions survive cold app restarts
 * without adding extra C++ NDK/CMake native dependencies.
 */
const AUTH_STORE_FILE = 'bolkirana-firebase-auth.json';

function readAuthMap(): Record<string, string> {
  try {
    if (Platform.OS === 'web') return {};
    const file = new File(Paths.document, AUTH_STORE_FILE);
    if (!file.exists) return {};
    const parsed = JSON.parse(file.textSync()) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeAuthMap(map: Record<string, string>): void {
  try {
    if (Platform.OS === 'web') return;
    const file = new File(Paths.document, AUTH_STORE_FILE);
    if (!file.exists) {
      file.create({ intermediates: true, overwrite: true });
    }
    file.write(JSON.stringify(map));
  } catch {
    // non-fatal fallback
  }
}

export const expoFileAuthStorage = {
  async getItem(key: string): Promise<string | null> {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      return window.localStorage.getItem(key);
    }
    const map = readAuthMap();
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
  },
  async setItem(key: string, value: string): Promise<void> {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
      return;
    }
    const map = readAuthMap();
    map[key] = value;
    writeAuthMap(map);
  },
  async removeItem(key: string): Promise<void> {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.localStorage.removeItem(key);
      return;
    }
    const map = readAuthMap();
    delete map[key];
    writeAuthMap(map);
  },
};

let appInstance: FirebaseApp | null = null;
let authInstance: FirebaseAuth.Auth | null = null;
let dbInstance: Firestore | null = null;
let functionsInstance: Functions | null = null;
let functionsEmulatorConnected = false;
let authEmulatorConnected = false;
let firestoreEmulatorConnected = false;

export function getMobileFirebaseApp(): FirebaseApp | null {
  if (!isMobileFirebaseReady) return null;
  if (!appInstance) {
    appInstance = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  }
  return appInstance;
}

export function getMobileAuth(): FirebaseAuth.Auth | null {
  const app = getMobileFirebaseApp();
  if (!app) return null;
  if (!authInstance) {
    try {
      const rnPersistenceFactory = (
        FirebaseAuth as unknown as {
          getReactNativePersistence?: (storage: typeof expoFileAuthStorage) => FirebaseAuth.Persistence;
        }
      ).getReactNativePersistence;

      if (Platform.OS !== 'web' && typeof rnPersistenceFactory === 'function') {
        authInstance = FirebaseAuth.initializeAuth(app, {
          persistence: rnPersistenceFactory(expoFileAuthStorage),
        });
      } else {
        authInstance = FirebaseAuth.getAuth(app);
      }
    } catch {
      authInstance = FirebaseAuth.getAuth(app);
    }
  }
  const authHost = extra.authEmulatorHost;
  if (typeof __DEV__ !== 'undefined' && __DEV__ && authHost && !authEmulatorConnected) {
    connectAuthEmulator(authInstance, `http://${authHost}:9099`, { disableWarnings: true });
    authEmulatorConnected = true;
  }
  return authInstance;
}

export function getMobileFirestore(): Firestore | null {
  const app = getMobileFirebaseApp();
  if (!app) return null;
  if (!dbInstance) {
    try {
      dbInstance = initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
      });
    } catch {
      dbInstance = getFirestore(app);
    }
  }
  const firestoreHost = extra.firestoreEmulatorHost;
  if (typeof __DEV__ !== 'undefined' && __DEV__ && firestoreHost && !firestoreEmulatorConnected) {
    connectFirestoreEmulator(dbInstance, firestoreHost, 8080);
    firestoreEmulatorConnected = true;
  }
  return dbInstance;
}

export function getMobileFunctions(): Functions | null {
  const app = getMobileFirebaseApp();
  if (!app) return null;
  if (!functionsInstance) functionsInstance = getFunctions(app, 'us-central1');
  const emulatorHost = extra.functionsEmulatorHost;
  if (typeof __DEV__ !== 'undefined' && __DEV__ && emulatorHost && !functionsEmulatorConnected) {
    connectFunctionsEmulator(functionsInstance, emulatorHost, 5001);
    functionsEmulatorConnected = true;
  }
  return functionsInstance;
}
