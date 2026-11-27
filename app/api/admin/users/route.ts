import { NextRequest, NextResponse } from 'next/server';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from '@/lib/firebaseAdmin';

async function verifyAdmin(req: NextRequest) {
  const token = req.headers.get('authorization')?.split('Bearer ')[1];
  if (!token) return null;
  const decoded = await getAdminAuth().verifyIdToken(token);
  const doc = await getAdminDb().collection('users').doc(decoded.uid).get();
  if (!doc.exists || doc.data()?.role !== 'admin') return null;
  return decoded;
}

export async function GET(req: NextRequest) {
  const adminUser = await verifyAdmin(req);
  if (!adminUser) return NextResponse.json({ error: 'Acesso negado' }, { status: 403 });

  const snap = await getAdminDb().collection('users').get();
  const users = snap.docs.map((d: QueryDocumentSnapshot) => ({ uid: d.id, ...d.data() }));
  return NextResponse.json(users);
}

export async function POST(req: NextRequest) {
  const adminUser = await verifyAdmin(req);
  if (!adminUser) return NextResponse.json({ error: 'Acesso negado' }, { status: 403 });

  const { email, password, name, driveLabel, rootFolderId, uid } = await req.json();

  if (uid) {
    await getAdminDb().collection('users').doc(uid).update({
      name,
      driveLabel,
      rootFolderId,
    });
    return NextResponse.json({ ok: true });
  }

  const newUser = await getAdminAuth().createUser({
    email,
    password,
    displayName: name,
  });

  await getAdminDb().collection('users').doc(newUser.uid).set({
    email,
    name,
    role: 'user',
    driveLabel,
    rootFolderId,
    createdAt: new Date().toISOString(),
  });

  return NextResponse.json({ ok: true, uid: newUser.uid });
}