import { Platform } from 'react-native';
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import { collection, doc, getDoc, setDoc, addDoc, writeBatch, type DocumentData } from 'firebase/firestore';
import {
  getMobileAuth,
  getMobileFirestore,
  GOOGLE_WEB_CLIENT_ID,
  isGoogleSignInConfigured,
} from './firebaseClient';
import type { UserRole } from './api';

export interface MobileAuthProfile {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  role: UserRole;
  storeId: string;
  deliveryAddress: string;
  preferredLanguage: string;
  photoURL: string;
}

export interface GoogleProfileDraft {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: UserRole;
}

export type GoogleSignInResult =
  | { kind: 'profile'; profile: MobileAuthProfile }
  | { kind: 'profile_setup'; draft: GoogleProfileDraft };

export interface ProfileCompletionParams {
  displayName: string;
  phone: string;
  deliveryAddress?: string;
  storeName?: string;
  storeAddress?: string;
  upiId?: string;
}

interface ProfileRecordParams extends ProfileCompletionParams {
  uid: string;
  email: string;
  role: UserRole;
  photoURL?: string;
}

const STARTER_PRODUCTS = [
  { name: 'Chakki Fresh Atta', localName: 'गेहूँ आटा', aliases: 'atta,aata,flour,wheat,godhumai', category: 'Staples', unit: 'kg', pricePaise: 4900, stockQuantity: 40 },
  { name: 'Basmati Rice', localName: 'बासमती चावल', aliases: 'rice,chawal,tandul,arisi,biyyam,akki,ari', category: 'Staples', unit: 'kg', pricePaise: 9800, stockQuantity: 30 },
  { name: 'Refined Sugar', localName: 'चीनी / साखर', aliases: 'sugar,chini,sakhar,sarkkarai,chakkera,sakkare,panchasara', category: 'Staples', unit: 'kg', pricePaise: 4800, stockQuantity: 25 },
  { name: 'Fresh Toned Milk', localName: 'ताज़ा दूध', aliases: 'milk,doodh,dudh,paal,paalu,haalu', category: 'Dairy', unit: 'packet', pricePaise: 3400, stockQuantity: 30 },
  { name: 'Toor Dal', localName: 'तूर दाल', aliases: 'dal,daal,tur dal,toor dal,paruppu', category: 'Pulses', unit: 'kg', pricePaise: 16500, stockQuantity: 20 },
  { name: 'Haldi Turmeric Powder', localName: 'हल्दी मसाला', aliases: 'haldi,turmeric,manjal,pasupu,halad', category: 'Spices', unit: 'packet', pricePaise: 6200, stockQuantity: 24 },
  { name: 'Assam Tea Powder', localName: 'चाय पत्ती', aliases: 'tea,chai,chaha,tea powder', category: 'Beverages', unit: 'packet', pricePaise: 15000, stockQuantity: 18 },
  { name: 'Sunflower Cooking Oil', localName: 'सूरजमुखी तेल', aliases: 'oil,tel,ennai,cooking oil', category: 'Oils', unit: 'litre', pricePaise: 14500, stockQuantity: 22 },
];

let googleSignInConfigured = false;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

function friendlyErrorMessage(codeOrMessage?: string): string | null {
  switch (codeOrMessage) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/missing-password':
      return 'Enter your password.';
    case 'auth/weak-password':
      return 'Use a password with at least 6 characters.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Try signing in instead.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'Email or password is incorrect. Please try again.';
    case 'auth/user-not-found':
      return 'We could not find an account with this email.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Check your internet connection and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email. Sign in using the method you used before.';
    case statusCodes.SIGN_IN_CANCELLED:
      return 'Google sign-in was cancelled.';
    case statusCodes.IN_PROGRESS:
      return 'A Google sign-in is already in progress. Please try again.';
    case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
      return 'Google Play Services are not available on this device.';
    default:
      return null;
  }
}

function toFriendlyError(error: unknown, fallback: string): Error {
  const code = isErrorWithCode(error)
    ? error.code
    : typeof error === 'object' && error && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  return new Error(friendlyErrorMessage(code) || fallback);
}

function roleMismatchMessage(expectedRole: UserRole): string {
  return expectedRole === 'CUSTOMER'
    ? 'This account belongs to a shopkeeper. Please use BolKirana Dukaan for this account.'
    : 'This account belongs to a customer. Please use BolKirana Customer for this account.';
}

function ensureGoogleSignInConfigured(): void {
  if (Platform.OS === 'web') {
    throw new Error('Google sign-in is available in the Android app.');
  }
  if (!isGoogleSignInConfigured) {
    throw new Error('Google sign-in is not available in this build. Please use email and password.');
  }
  if (!googleSignInConfigured) {
    GoogleSignin.configure({
      webClientId: GOOGLE_WEB_CLIENT_ID,
      offlineAccess: false,
    });
    googleSignInConfigured = true;
  }
}

async function signOutGoogleQuietly(): Promise<void> {
  try {
    await GoogleSignin.signOut();
  } catch {
    // Google sign-out may fail when no Google session exists; Firebase sign-out is authoritative.
  }
}

async function signOutAll(): Promise<void> {
  const auth = getMobileAuth();
  if (auth) {
    try {
      await signOut(auth);
    } catch {
      // Keep clearing local auth state even if the network is unavailable.
    }
  }
  await signOutGoogleQuietly();
}

function profileFromData(user: FirebaseUser, data: DocumentData): MobileAuthProfile {
  const role: UserRole = data.role === 'SHOPKEEPER' ? 'SHOPKEEPER' : 'CUSTOMER';
  return {
    uid: user.uid,
    email: String(data.email || user.email || ''),
    displayName: String(data.displayName || data.name || user.displayName || 'User'),
    phone: String(data.phone || ''),
    role,
    storeId: String(data.storeId || data.preferredStoreId || ''),
    deliveryAddress: String(data.deliveryAddress || data.address || ''),
    preferredLanguage: String(data.preferredLanguage || 'HINGLISH'),
    photoURL: String(data.photoURL || user.photoURL || ''),
  };
}

async function readProfileForUser(
  user: FirebaseUser,
  expectedRole: UserRole
): Promise<MobileAuthProfile | null> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Account details are not available right now.');

  const snap = await withTimeout(
    getDoc(doc(db, 'users', user.uid)),
    12000,
    'BolKirana could not reach your account profile. Check your internet connection and try again.'
  );
  if (!snap.exists()) return null;

  const profile = profileFromData(user, snap.data());
  if (profile.role !== expectedRole) {
    await signOutAll();
    throw new Error(roleMismatchMessage(expectedRole));
  }
  return profile;
}

function validateProfileCompletion(params: ProfileCompletionParams, role: UserRole): void {
  if (!params.displayName.trim()) {
    throw new Error('Please enter the full name.');
  }
  if (!params.phone.trim()) {
    throw new Error('Please enter the phone number.');
  }
  if (role === 'SHOPKEEPER' && !params.storeName?.trim()) {
    throw new Error('Please enter the kirana store name.');
  }
}

async function createUserAndStoreProfile(params: ProfileRecordParams): Promise<MobileAuthProfile> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Account details are not available right now.');

  const nowIso = new Date().toISOString();
  const storeId = params.role === 'SHOPKEEPER' ? `store_${params.uid.slice(0, 10)}` : '';

  const profile: MobileAuthProfile = {
    uid: params.uid,
    email: params.email.trim().toLowerCase(),
    displayName: params.displayName.trim(),
    phone: params.phone.trim(),
    role: params.role,
    storeId,
    deliveryAddress: (params.deliveryAddress || '').trim(),
    preferredLanguage: 'HINGLISH',
    photoURL: (params.photoURL || '').trim(),
  };

  // Save the store, starter catalogue and user profile as one atomic operation.
  // A slow connection can no longer leave a store with only some starter products.
  const batch = writeBatch(db);

  if (params.role === 'SHOPKEEPER') {
    batch.set(doc(db, 'stores', storeId), {
      ownerId: params.uid,
      name: (params.storeName || `${params.displayName.trim()}'s Kirana`).trim(),
      ownerName: params.displayName.trim(),
      description: 'Neighbourhood kirana & fresh daily essentials',
      address: (params.storeAddress || 'Local Market Lane').trim(),
      phone: params.phone.trim(),
      upiId: (params.upiId || '').trim(),
      distanceText: '180 m',
      prepTimeMinutes: 15,
      rating: 4.8,
      pickupEnabled: true,
      deliveryEnabled: true,
      active: true,
      isOpen: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    for (const item of STARTER_PRODUCTS) {
      const stableProductId = `${storeId}_${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      batch.set(doc(db, 'products', stableProductId), {
        ownerId: params.uid,
        storeId,
        name: item.name,
        localName: item.localName,
        category: item.category,
        unit: item.unit,
        description: item.aliases,
        pricePaise: Math.round(item.pricePaise),
        stockQuantity: item.stockQuantity,
        reservedQuantity: 0,
        lowStockThreshold: 5,
        isAvailable: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  batch.set(doc(db, 'users', params.uid), {
    uid: profile.uid,
    role: profile.role,
    displayName: profile.displayName,
    email: profile.email,
    phone: profile.phone,
    deliveryAddress: profile.deliveryAddress,
    preferredLanguage: profile.preferredLanguage,
    photoURL: profile.photoURL,
    storeId,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  await withTimeout(
    batch.commit(),
    15000,
    'Your account was created, but saving the shop profile is taking too long. Check your connection and tap Create Account again to safely finish setup.'
  );

  return profile;
}

export async function registerMobileAccount(params: {
  email: string;
  password: string;
  displayName: string;
  phone: string;
  role: UserRole;
  deliveryAddress?: string;
  storeName?: string;
  storeAddress?: string;
  upiId?: string;
}): Promise<MobileAuthProfile> {
  const auth = getMobileAuth();
  if (!auth) throw new Error('Account service is not available right now.');

  const normalizedEmail = params.email.trim().toLowerCase();
  try {
    let firebaseUser = auth.currentUser;

    if (firebaseUser) {
      if ((firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail) {
        throw new Error('Another account is currently signed in. Sign out first, then create your Dukaan account.');
      }

      // If the previous attempt created the Firebase login but did not finish
      // the profile, resume setup instead of failing with email-already-in-use.
      const existingProfile = await readProfileForUser(firebaseUser, params.role);
      if (existingProfile) return existingProfile;
    } else {
      try {
        const credential = await withTimeout(
          createUserWithEmailAndPassword(auth, normalizedEmail, params.password),
          15000,
          'Creating your login is taking too long. Check your internet connection and try again.'
        );
        firebaseUser = credential.user;
      } catch (createError) {
        const code = typeof createError === 'object' && createError && 'code' in createError
          ? String((createError as { code?: unknown }).code || '')
          : '';
        if (code !== 'auth/email-already-in-use') throw createError;

        // A previous attempt may have created the Firebase login but failed before
        // saving the Dukaan profile. Re-authenticate with the supplied password and
        // resume the missing profile instead of trapping the user at "email in use".
        const resumed = await withTimeout(
          signInWithEmailAndPassword(auth, normalizedEmail, params.password),
          15000,
          'We found your login, but could not resume it yet. Check your internet connection and try again.'
        );
        firebaseUser = resumed.user;
      }
    }

    await withTimeout(
      updateProfile(firebaseUser, { displayName: params.displayName.trim() }),
      10000,
      'Your login was created, but updating your name is taking too long. Please retry account setup.'
    );

    return await createUserAndStoreProfile({
      uid: firebaseUser.uid,
      email: normalizedEmail,
      displayName: params.displayName,
      phone: params.phone,
      role: params.role,
      deliveryAddress: params.deliveryAddress,
      storeName: params.storeName,
      storeAddress: params.storeAddress,
      upiId: params.upiId,
      photoURL: firebaseUser.photoURL || '',
    });
  } catch (error) {
    // Do not sign out after a Firestore timeout: the Firebase login is retained
    // so the next Create Account attempt can safely resume the profile setup.
    if (error instanceof Error && (
      error.message.startsWith('This account') ||
      error.message.startsWith('Another account')
    )) {
      throw error;
    }
    throw toFriendlyError(error, 'We could not create your account. Check your connection and try again.');
  }
}

export async function loginMobileAccount(
  email: string,
  password: string,
  expectedRole: UserRole
): Promise<MobileAuthProfile> {
  const auth = getMobileAuth();
  if (!auth) throw new Error('Account service is not available right now.');

  try {
    const credential = await withTimeout(
      signInWithEmailAndPassword(auth, email.trim(), password),
      15000,
      'Sign-in is taking too long. Check your internet connection and try again.'
    );
    const profile = await readProfileForUser(credential.user, expectedRole);
    if (!profile) {
      throw new Error('Your login exists, but your Dukaan profile setup is unfinished. Choose Create Account and use the same email to finish setup.');
    }
    return profile;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('This account') ||
        error.message.startsWith('Your login exists') ||
        error.message.startsWith('BolKirana could not reach'))
    ) {
      throw error;
    }
    await signOutAll();
    throw toFriendlyError(error, 'Sign-in failed. Check your details and internet connection, then try again.');
  }
}

export async function loginMobileWithGoogle(expectedRole: UserRole): Promise<GoogleSignInResult> {
  const auth = getMobileAuth();
  if (!auth) throw new Error('Account service is not available right now.');

  ensureGoogleSignInConfigured();

  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) {
      throw new Error('Google sign-in was cancelled.');
    }

    const tokens = await GoogleSignin.getTokens();
    const credential = GoogleAuthProvider.credential(tokens.idToken, tokens.accessToken);
    const result = await signInWithCredential(auth, credential);
    const profile = await readProfileForUser(result.user, expectedRole);

    if (profile) {
      return { kind: 'profile', profile };
    }

    const googleUser = response.data.user;
    return {
      kind: 'profile_setup',
      draft: {
        uid: result.user.uid,
        email: String(googleUser.email || result.user.email || ''),
        displayName: String(googleUser.name || result.user.displayName || ''),
        photoURL: String(googleUser.photo || result.user.photoURL || ''),
        role: expectedRole,
      },
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('This account') || error.message.includes('Google sign-in'))
    ) {
      throw error;
    }
    await signOutAll();
    throw toFriendlyError(error, 'Google sign-in could not be completed. Please try again.');
  }
}

export async function completeGoogleProfile(
  draft: GoogleProfileDraft,
  params: ProfileCompletionParams
): Promise<MobileAuthProfile> {
  const auth = getMobileAuth();
  if (!auth) throw new Error('Account service is not available right now.');

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== draft.uid) {
    await signOutAll();
    throw new Error('Your sign-in session expired. Please sign in again.');
  }

  validateProfileCompletion(params, draft.role);

  try {
    const existing = await readProfileForUser(currentUser, draft.role);
    if (existing) return existing;

    await updateProfile(currentUser, {
      displayName: params.displayName.trim(),
      photoURL: draft.photoURL || null,
    });

    return await createUserAndStoreProfile({
      uid: draft.uid,
      email: draft.email,
      displayName: params.displayName,
      phone: params.phone,
      role: draft.role,
      deliveryAddress: params.deliveryAddress,
      storeName: params.storeName,
      storeAddress: params.storeAddress,
      upiId: params.upiId,
      photoURL: draft.photoURL,
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('This account')) throw error;
    throw toFriendlyError(error, 'We could not save your profile. Please try again.');
  }
}

export async function logoutMobileAccount(): Promise<void> {
  await signOutAll();
}

export function subscribeMobileAuth(
  expectedRole: UserRole,
  cb: (state: { ready: boolean; user: MobileAuthProfile | null; roleError: string }) => void
): () => void {
  const auth = getMobileAuth();
  const db = getMobileFirestore();
  if (!auth || !db) {
    cb({ ready: true, user: null, roleError: '' });
    return () => {};
  }

  let disposed = false;
  let initialResolved = false;
  const startupTimeout = setTimeout(() => {
    if (disposed || initialResolved) return;
    initialResolved = true;
    cb({
      ready: true,
      user: null,
      roleError: 'BolKirana is taking too long to restore your session. Check your internet connection and sign in again.',
    });
  }, 15000);

  const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
    if (disposed) return;

    if (!fbUser) {
      if (!initialResolved) {
        initialResolved = true;
        clearTimeout(startupTimeout);
      }
      cb({ ready: true, user: null, roleError: '' });
      return;
    }

    try {
      const snap = await withTimeout(
        getDoc(doc(db, 'users', fbUser.uid)),
        12000,
        'BolKirana could not load your profile. Check your internet connection and try signing in again.'
      );
      if (disposed) return;

      if (!snap.exists()) {
        if (!initialResolved) {
          initialResolved = true;
          clearTimeout(startupTimeout);
        }
        cb({
          ready: true,
          user: null,
          roleError: 'Your login is saved, but profile setup is unfinished. Choose Create Account and use the same email to finish setup.',
        });
        return;
      }

      const profile = profileFromData(fbUser, snap.data());
      if (profile.role !== expectedRole) {
        await signOutAll();
        if (disposed) return;
        if (!initialResolved) {
          initialResolved = true;
          clearTimeout(startupTimeout);
        }
        cb({
          ready: true,
          user: null,
          roleError: roleMismatchMessage(expectedRole),
        });
        return;
      }

      if (!initialResolved) {
        initialResolved = true;
        clearTimeout(startupTimeout);
      }
      cb({ ready: true, user: profile, roleError: '' });
    } catch (error) {
      if (disposed) return;
      if (!initialResolved) {
        initialResolved = true;
        clearTimeout(startupTimeout);
      }
      cb({
        ready: true,
        user: null,
        roleError: error instanceof Error
          ? error.message
          : 'BolKirana could not restore your account. Check your internet connection and try again.',
      });
    }
  });

  return () => {
    disposed = true;
    clearTimeout(startupTimeout);
    unsubscribe();
  };
}
