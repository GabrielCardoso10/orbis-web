import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function initFirebaseAdmin() {
  if (getApps().length > 0) {
    return getApps()[0];
  }

  const rawKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY || '';
  const cleanedKey = rawKey
    .replace(/^["']|["']$/g, '') // remove aspas extras no início/fim
    .replace(/\\n/g, '\n');       // converte \n literal em quebra de linha real

  return initializeApp({
    credential: cert({
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
      privateKey: cleanedKey,
    }),
  });
}

export function getAdminAuth() {
  return getAuth(initFirebaseAdmin());
}

export function getAdminDb() {
  return getFirestore(initFirebaseAdmin());
}