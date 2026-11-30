/// <reference types="vite/client" />
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyAPL9JGsJWmJcLlqW0v_hq-eBgfCvL11Jg',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'bolkirana-market-2026.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'bolkirana-market-2026',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'bolkirana-market-2026.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '532862952418',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:532862952418:web:36b933838bec30d7e74fbb',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.authDomain
);

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let functionsInstance: Functions | null = null;
let functionsEmulatorConnected = false;
let authEmulatorConnected = false;
let firestoreEmulatorConnected = false;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured) return null;
  if (!appInstance) {
    appInstance = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  }
  return appInstance;
}

export function getFirebaseAuth(): Auth | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!authInstance) authInstance = getAuth(app);
  const emulatorHost = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST;
  if (import.meta.env.DEV && emulatorHost && !authEmulatorConnected) {
    connectAuthEmulator(authInstance, `http://${emulatorHost}:9099`, { disableWarnings: true });
    authEmulatorConnected = true;
  }
  return authInstance;
}

export function getFirebaseDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!dbInstance) dbInstance = getFirestore(app);
  const emulatorHost = import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST;
  if (import.meta.env.DEV && emulatorHost && !firestoreEmulatorConnected) {
    connectFirestoreEmulator(dbInstance, emulatorHost, 8080);
    firestoreEmulatorConnected = true;
  }
  return dbInstance;
}

export function getFirebaseFunctions(): Functions | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!functionsInstance) functionsInstance = getFunctions(app, 'us-central1');
  const emulatorHost = import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST;
  if (import.meta.env.DEV && emulatorHost && !functionsEmulatorConnected) {
    connectFunctionsEmulator(functionsInstance, emulatorHost, 5001);
    functionsEmulatorConnected = true;
  }
  return functionsInstance;
}
