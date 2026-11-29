import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
} from 'firebase/auth';
import { collection, doc, getDoc, setDoc, addDoc } from 'firebase/firestore';
import { getMobileAuth, getMobileFirestore } from './firebaseClient';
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
}

const STARTER_PRODUCTS = [
  { name: 'Chakki Fresh Atta', localName: 'गेहूँ आटा', aliases: 'atta,aata,flour,wheat,godhumai', category: 'Staples', unit: 'kg', pricePaise: 4900, stockQuantity: 40 },
  { name: 'Basmati Rice', localName: 'बासमती चावल', aliases: 'rice,chawal,tandul,arisi,biyyam,akki,ari', category: 'Staples', unit: 'kg', pricePaise: 9800, stockQuantity: 30 },
  { name: 'Refined Sugar', localName: 'चीनी / साखर', aliases: 'sugar,chini,sakhar,sarkkarai,chakkera,sakkare,panchasara', category: 'Staples', unit: 'kg', pricePaise: 4800, stockQuantity: 25 },
  { name: 'Fresh Toned Milk', localName: 'ताज़ा दूध', aliases: 'milk,doodh,dudh,paal,paalu,haalu', category: 'Dairy', unit: 'packet', pricePaise: 3400, stockQuantity: 30 },
  { name: 'Toor Dal', localName: 'तूर दाल', aliases: 'dal,daal,tur dal,toor dal,paruppu', category: 'Pulses', unit: 'kg', pricePaise: 16500, stockQuantity: 20 },
  { name: 'Haldi Turmeric Powder', localName: 'हल्दी मसाला', aliases: 'haldi,turmeric,manjal,pasupu', category: 'Spices', unit: 'packet', pricePaise: 6200, stockQuantity: 24 },
  { name: 'Assam Tea Powder', localName: 'चाय पत्ती', aliases: 'tea,chai,chaha,tea powder', category: 'Beverages', unit: 'packet', pricePaise: 15000, stockQuantity: 18 },
  { name: 'Sunflower Cooking Oil', localName: 'खाद्य तेल', aliases: 'oil,tel,ennai,cooking oil', category: 'Oils', unit: 'litre', pricePaise: 14500, stockQuantity: 22 },
];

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
  const db = getMobileFirestore();
  if (!auth || !db) throw new Error('Firebase is not configured for this build.');

  const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
  await updateProfile(cred.user, { displayName: params.displayName.trim() });
  const uid = cred.user.uid;
  const nowIso = new Date().toISOString();
  let storeId = '';

  if (params.role === 'SHOPKEEPER') {
    storeId = `store_${uid.slice(0, 10)}`;
    await setDoc(doc(db, 'stores', storeId), {
      ownerId: uid,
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
      await addDoc(collection(db, 'products'), {
        ownerId: uid,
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

  const profile: MobileAuthProfile = {
    uid,
    email: params.email.trim().toLowerCase(),
    displayName: params.displayName.trim(),
    phone: params.phone.trim(),
    role: params.role,
    storeId,
    deliveryAddress: (params.deliveryAddress || '').trim(),
    preferredLanguage: 'HINGLISH',
  };

  await setDoc(doc(db, 'users', uid), {
    uid,
    role: profile.role,
    displayName: profile.displayName,
    email: profile.email,
    phone: profile.phone,
    deliveryAddress: profile.deliveryAddress,
    preferredLanguage: profile.preferredLanguage,
    storeId,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  return profile;
}

export async function loginMobileAccount(
  email: string,
  password: string,
  expectedRole: UserRole
): Promise<MobileAuthProfile> {
  const auth = getMobileAuth();
  const db = getMobileFirestore();
  if (!auth || !db) throw new Error('Firebase is not configured for this build.');

  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const snap = await getDoc(doc(db, 'users', cred.user.uid));
  if (!snap.exists()) {
    await signOut(auth);
    throw new Error('User profile not found. Please register a new account.');
  }

  const data = snap.data();
  const actualRole = (data.role === 'SHOPKEEPER' ? 'SHOPKEEPER' : 'CUSTOMER') as UserRole;
  if (actualRole !== expectedRole) {
    await signOut(auth);
    throw new Error(
      expectedRole === 'CUSTOMER'
        ? 'This account is registered as a Shopkeeper. Please sign in using the BolKirana Dukaan app.'
        : 'This account is registered as a Customer. Please sign in using the BolKirana Customer app.'
    );
  }

  return {
    uid: cred.user.uid,
    email: String(data.email || cred.user.email || ''),
    displayName: String(data.displayName || cred.user.displayName || 'User'),
    phone: String(data.phone || ''),
    role: actualRole,
    storeId: String(data.storeId || ''),
    deliveryAddress: String(data.deliveryAddress || ''),
    preferredLanguage: String(data.preferredLanguage || 'HINGLISH'),
  };
}

export async function logoutMobileAccount(): Promise<void> {
  const auth = getMobileAuth();
  if (auth) await signOut(auth);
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

  return onAuthStateChanged(auth, async (fbUser) => {
    if (!fbUser) {
      cb({ ready: true, user: null, roleError: '' });
      return;
    }
    try {
      const snap = await getDoc(doc(db, 'users', fbUser.uid));
      if (!snap.exists()) {
        await signOut(auth);
        cb({ ready: true, user: null, roleError: '' });
        return;
      }
      const data = snap.data();
      const actualRole = (data.role === 'SHOPKEEPER' ? 'SHOPKEEPER' : 'CUSTOMER') as UserRole;
      if (actualRole !== expectedRole) {
        await signOut(auth);
        cb({
          ready: true,
          user: null,
          roleError:
            expectedRole === 'CUSTOMER'
              ? 'Shopkeeper accounts must sign in using the BolKirana Dukaan app.'
              : 'Customer accounts must sign in using the BolKirana Customer app.',
        });
        return;
      }
      cb({
        ready: true,
        user: {
          uid: fbUser.uid,
          email: String(data.email || fbUser.email || ''),
          displayName: String(data.displayName || fbUser.displayName || 'User'),
          phone: String(data.phone || ''),
          role: actualRole,
          storeId: String(data.storeId || ''),
          deliveryAddress: String(data.deliveryAddress || ''),
          preferredLanguage: String(data.preferredLanguage || 'HINGLISH'),
        },
        roleError: '',
      });
    } catch {
      cb({ ready: true, user: null, roleError: '' });
    }
  });
}
