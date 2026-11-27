import * as admin from "firebase-admin";

function cleanEnv(val?: string) {
  if (!val) return undefined;
  return val.trim().replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");
}

function getOrInitApp() {
  if (admin.apps.length > 0) {
    return admin.app();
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
      `Variáveis do Firebase Admin ausentes na Vercel (clientEmail=${!!clientEmail}, privateKey=${!!privateKey}).`
    );
  }

  return admin.initializeApp({
    credential: admin.credential.cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

export function getAdminAuth() {
  return getOrInitApp().auth();
}

export function getAdminDb() {
  return getOrInitApp().firestore();
}