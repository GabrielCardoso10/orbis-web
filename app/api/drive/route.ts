import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";

function getDriveClient() {
  const auth = new google.auth.JWT({
    email: process.env.GOOGLE_CLIENT_EMAIL,
    key: process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });

  return google.drive({ version: "v3", auth });
}

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Token ausente." }, { status: 401 });
    }

    const token = authHeader.split("Bearer ")[1];
    const decoded = await getAdminAuth().verifyIdToken(token);
    const userDoc = await getAdminDb().collection("users").doc(decoded.uid).get();

    if (!userDoc.exists) {
      console.error(`[DRIVE 404] Documento users/${decoded.uid} não existe no Firestore.`);
      return NextResponse.json(
        { error: `Documento users/${decoded.uid} não encontrado no Firestore.` },
        { status: 404 }
      );
    }

    const userData = userDoc.data() || {};
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "stations";

    const overrideFolderId =
      userData.role?.trim().toLowerCase() === "admin" ? searchParams.get("folderId") : null;
    const rootFolderId = (overrideFolderId || userData.rootFolderId || "").trim();

    if (!rootFolderId) {
      return NextResponse.json(
        { stations: [], driveName: userData.name || "Orbis", message: "Nenhuma pasta vinculada." },
        { status: 200 }
      );
    }

    const drive = getDriveClient();

    if (action === "stations") {
      try {
        const rootMeta = await drive.files.get({
          fileId: rootFolderId,
          fields: "id, name",
          supportsAllDrives: true,
        });

        const foldersRes = await drive.files.list({
          q: `'${rootFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
          fields: "files(id, name)",
          orderBy: "name",
          pageSize: 100,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        });

        return NextResponse.json({
          driveName: rootMeta.data.name || userData.name || "Orbis",
          stations: foldersRes.data.files || [],
        });
      } catch (driveErr: any) {
        console.error(
          `[DRIVE API ERROR] rootFolderId="${rootFolderId}" \vert{} status=${driveErr?.code} | msg=${driveErr?.message}` ); return NextResponse.json( { stations: [], driveName: userData.name || "Orbis", error: `Pasta "${rootFolderId}" não acessível no Drive (${driveErr?.message}).`, }, { status: 200 } ); } }  if (action === "files") { const stationId = searchParams.get("stationId"); if (!stationId) { return NextResponse.json({ error: "stationId é obrigatório." }, { status: 400 }); }  const filesRes = await drive.files.list({ q: `'${stationId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name, modifiedTime, size)",
        orderBy: "modifiedTime desc",
        pageSize: 50,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      return NextResponse.json({ files: filesRes.data.files || [] });
    }

    if (action === "read") {
      const fileId = searchParams.get("fileId");
      if (!fileId) {
        return NextResponse.json({ error: "fileId é obrigatório." }, { status: 400 });
      }

      const fileRes = await drive.files.get(
        { fileId, alt: "media", supportsAllDrives: true },
        { responseType: "text" }
      );

      return NextResponse.json({ content: String(fileRes.data || "") });
    }

    return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  } catch (error: any) {
    console.error("[DRIVE FATAL ERROR]:", error?.message || error);
    return NextResponse.json(
      { error: error?.message || "Erro interno ao acessar o Google Drive." },
      { status: 500 }
    );
  }
}