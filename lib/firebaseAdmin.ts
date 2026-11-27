import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function cleanEnv(val?: string) {
  if (!val) return undefined;
  return val.trim().replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");
}

function getOrInitApp() {
  if (getApps().length > 0) {
    return getApp();
  }

  const projectId =
    cleanEnv(process.env.FIREBASE_PROJECT_ID) ||
    cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) ||
    "orbis-auth-e35e7";

  const clientEmail =
    cleanEnv(process.env.FIREBASE_ADMIN_CLIENT_EMAIL) ||
    cleanEnv(process.env.GOOGLE_CLIENT_EMAIL);

  const privateKey =
    cleanEnv(process.env.FIREBASE_ADMIN_PRIVATE_KEY) ||
    cleanEnv(process.env.GOOGLE_PRIVATE_KEY);

  if (!clientEmail || !privateKey) {
    throw new Error(
      `Credenciais Firebase Admin ausentes (clientEmail=${!!clientEmail}, privateKey=${!!privateKey}).`
    );
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

export function getAdminAuth() {
  return getAuth(getOrInitApp());
}

export function getAdminDb() {
  return getFirestore(getOrInitApp());
}