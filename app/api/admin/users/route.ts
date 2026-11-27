import { NextRequest, NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";

async function verifyAdmin(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;

  const token = authHeader.split("Bearer ")[1];
  const decoded = await getAdminAuth().verifyIdToken(token);
  const userDoc = await getAdminDb().collection("users").doc(decoded.uid).get();

  if (!userDoc.exists || userDoc.data()?.role?.trim().toLowerCase() !== "admin") {
    return null;
  }
  return decoded;
}

export async function GET(req: NextRequest) {
  try {
    const admin = await verifyAdmin(req);
    if (!admin) return NextResponse.json({ error: "Acesso negado." }, { status: 403 });

    const snapshot = await getAdminDb().collection("users").get();
    const users = snapshot.docs.map((doc) => ({
      uid: doc.id,
      ...doc.data(),
    }));

    return NextResponse.json({ users });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await verifyAdmin(req);
    if (!admin) return NextResponse.json({ error: "Acesso negado." }, { status: 403 });

    const { name, email, password, rootFolderId, role = "client" } = await req.json();

    if (!name || !email || !password || !rootFolderId) {
      return NextResponse.json(
        { error: "Preencha nome, e-mail, senha e pasta do Google Drive." },
        { status: 400 }
      );
    }

    const userRecord = await getAdminAuth().createUser({
      email: email.trim(),
      password,
      displayName: name.trim(),
    });

    const userData = {
      name: name.trim(),
      email: email.trim(),
      role,
      rootFolderId: rootFolderId.trim(),
      createdAt: new Date().toISOString(),
    };

    await getAdminDb().collection("users").doc(userRecord.uid).set(userData);

    return NextResponse.json({ uid: userRecord.uid, ...userData }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await verifyAdmin(req);
    if (!admin) return NextResponse.json({ error: "Acesso negado." }, { status: 403 });

    const { uid, name, rootFolderId, password } = await req.json();
    if (!uid) return NextResponse.json({ error: "UID obrigatório." }, { status: 400 });

    const authUpdates: Record<string, string> = {};
    if (name) authUpdates.displayName = name.trim();
    if (password && password.length >= 6) authUpdates.password = password;

    if (Object.keys(authUpdates).length > 0) {
      await getAdminAuth().updateUser(uid, authUpdates);
    }

    const dbUpdates: Record<string, string> = {};
    if (name) dbUpdates.name = name.trim();
    if (rootFolderId !== undefined) dbUpdates.rootFolderId = rootFolderId.trim();

    await getAdminDb().collection("users").doc(uid).update(dbUpdates);

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await verifyAdmin(req);
    if (!admin) return NextResponse.json({ error: "Acesso negado." }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const uid = searchParams.get("uid");

    if (!uid) return NextResponse.json({ error: "UID não informado." }, { status: 400 });
    if (uid === admin.uid) {
      return NextResponse.json({ error: "Você não pode excluir sua própria conta." }, { status: 400 });
    }

    await getAdminAuth().deleteUser(uid);
    await getAdminDb().collection("users").doc(uid).delete();

    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}