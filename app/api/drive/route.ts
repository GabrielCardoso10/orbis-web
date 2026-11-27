import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { verifyFirebaseToken, getFirestoreUserDoc } from "@/lib/firebaseAdmin";

export const dynamic = "force-dynamic";

function formatPrivateKey(key?: string) {
  if (!key) return undefined;
  return key.trim().replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");
}

function getDriveClient() {
  const email =
    process.env.GOOGLE_CLIENT_EMAIL?.trim() ||
    process.env.FIREBASE_ADMIN_CLIENT_EMAIL?.trim();
  const key = formatPrivateKey(
    process.env.GOOGLE_PRIVATE_KEY || process.env.FIREBASE_ADMIN_PRIVATE_KEY
  );

  if (!email || !key) {
    throw new Error(
      `Credenciais do Google Drive ausentes (email=${!!email}, key=${!!key}).`
    );
  }

  const auth = new google.auth.JWT({
    email,
    key,
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });

  return google.drive({ version: "v3", auth });
}

function parseNumber(val?: string): number {
  if (!val) return Number.NaN;
  const cleaned = val.trim().replace(",", ".");
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

function parseReadingsFromText(raw: string) {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const sep = lines[0].includes(";")
    ? ";"
    : lines[0].includes("\t")
    ? "\t"
    : ",";

  const firstCols = lines[0].split(sep).map((c) => c.trim().toLowerCase());
  const hasHeader = firstCols.some(
    (c) =>
      c.includes("data") ||
      c.includes("hora") ||
      c.includes("temp") ||
      c.includes("time")
  );

  const dataLines = hasHeader ? lines.slice(1) : lines;
  const readings = [];

  for (const line of dataLines) {
    const cols = line.split(sep).map((c) => c.trim());
    if (cols.length < 2) continue;

    const isTwoDateCols =
      /^\d{2}\/\d{2}\/\d{4}$|^\d{4}-\d{2}-\d{2}$/.test(cols[0]) &&
      /^\d{2}:\d{2}/.test(cols[1]);

    const timestamp = isTwoDateCols ? `${cols[0]} ${cols[1]}` : cols[0];
    const offset = isTwoDateCols ? 2 : 1;

    readings.push({
      timestamp,
      temperatura: parseNumber(cols[offset]),
      umidade: parseNumber(cols[offset + 1]),
      pressao: parseNumber(cols[offset + 2]),
      qualidadeAr: parseNumber(cols[offset + 3]),
      pluviometro: parseNumber(cols[offset + 4]),
      uv: parseNumber(cols[offset + 5]),
      velocidadeVento: parseNumber(cols[offset + 6]),
      temperaturaSolo: parseNumber(cols[offset + 7]),
      umidadeSolo: parseNumber(cols[offset + 8]),
    });
  }

  return readings;
}

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Token ausente." }, { status: 401 });
    }

    const token = authHeader.split("Bearer ")[1];
    const decoded = await verifyFirebaseToken(token);
    const userData = await getFirestoreUserDoc(decoded.uid);

    if (!userData) {
      return NextResponse.json(
        { error: `Documento users/${decoded.uid} não encontrado no Firestore.` },
        { status: 404 }
      );
    }

    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action") || "stations";

    const drive = getDriveClient();

    if (action === "stations") {
      const overrideFolderId =
        userData.role?.trim().toLowerCase() === "admin"
          ? searchParams.get("folderId")
          : null;
      const rootFolderId = (
        overrideFolderId ||
        userData.rootFolderId ||
        ""
      ).trim();

      let rootName = "";
      if (rootFolderId && !rootFolderId.startsWith("0A")) {
        try {
          const rootMeta = await drive.files.get({
            fileId: rootFolderId,
            fields: "id, name",
            supportsAllDrives: true,
          });
          rootName = rootMeta.data.name || "";
        } catch {
          // Ignora falha de metadado da pasta raiz
        }
      }

      const driveName =
        userData.driveLabel || rootName || userData.name || "Orbis";

      const query =
        !rootFolderId || rootFolderId.startsWith("0A")
          ? `mimeType = 'application/vnd.google-apps.folder' and trashed = false`
          : `'${rootFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;

      const foldersRes = await drive.files.list({
        q: query,
        fields: "files(id, name, parents)",
        orderBy: "name",
        pageSize: 100,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      const allFolders = foldersRes.data.files || [];
      const folderIds = new Set(allFolders.map((f) => f.id));
      let stations =
        !rootFolderId || rootFolderId.startsWith("0A")
          ? allFolders.filter(
              (f) => !f.parents || !f.parents.some((p) => folderIds.has(p))
            )
          : allFolders;

      // Fallback: se não houver subpastas dentro de rootFolderId, usa a própria pasta como estação única
      if (stations.length === 0 && rootFolderId && !rootFolderId.startsWith("0A")) {
        stations = [{ id: rootFolderId, name: rootName || driveName }];
      }

      return NextResponse.json({
        driveName,
        stations: stations.map(({ id, name }) => ({ id, name })),
      });
    }

    if (action === "content") {
      const folderId = (searchParams.get("folderId") || "").trim();
      if (!folderId) {
        return NextResponse.json(
          { error: "folderId é obrigatório." },
          { status: 400 }
        );
      }

      const filesRes = await drive.files.list({
        q: `'${folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`,
        fields: "files(id, name, mimeType, webViewLink, modifiedTime)",
        orderBy: "modifiedTime desc",
        pageSize: 50,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      const allFiles = filesRes.data.files || [];

      const pdfs = allFiles
        .filter(
          (f) =>
            f.mimeType === "application/pdf" ||
            f.name?.toLowerCase().endsWith(".pdf")
        )
        .map((f) => ({
          id: f.id!,
          name: f.name || "Relatório.pdf",
          webViewLink:
            f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        }));

      const dataFiles = allFiles.filter(
        (f) =>
          /\.(csv|txt|log|dat)$/i.test(f.name || "") ||
          f.mimeType === "application/vnd.google-apps.spreadsheet"
      );

      let readings: any[] = [];
      for (const file of dataFiles.slice(0, 5)) {
        if (!file.id) continue;

        let rawText = "";
        if (file.mimeType === "application/vnd.google-apps.spreadsheet") {
          const exportRes = await drive.files.export(
            { fileId: file.id, mimeType: "text/csv" },
            { responseType: "text" }
          );
          rawText = String(exportRes.data || "");
        } else {
          const contentRes = await drive.files.get(
            { fileId: file.id, alt: "media", supportsAllDrives: true },
            { responseType: "text" }
          );
          rawText = String(contentRes.data || "");
        }

        const parsed = parseReadingsFromText(rawText);
        readings = readings.concat(parsed);
      }

      return NextResponse.json({ readings, pdfs });
    }

    return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
  } catch (error: any) {
    console.error("[DRIVE ROUTE ERROR]:", error?.message || error);
    return NextResponse.json(
      { error: error?.message || "Erro interno ao acessar o Google Drive." },
      { status: 500 }
    );
  }
}