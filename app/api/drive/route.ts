import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { verifyFirebaseToken, getFirestoreUserDoc } from "@/lib/firebaseAdmin";

export const dynamic = "force-dynamic";

const MONTH_MAP: Record<string, string> = {
  january: "01", jan: "01", janeiro: "01",
  february: "02", feb: "02", fevereiro: "02", fev: "02",
  march: "03", mar: "03", marco: "03", "março": "03",
  april: "04", apr: "04", abril: "04", abr: "04",
  may: "05", maio: "05", mai: "05",
  june: "06", jun: "06", junho: "06",
  july: "07", jul: "07", julho: "07",
  august: "08", aug: "08", agosto: "08", ago: "08",
  september: "09", sep: "09", sept: "09", setembro: "09", set: "09",
  october: "10", oct: "10", outubro: "10", out: "10",
  november: "11", nov: "11", novembro: "11",
  december: "12", dec: "12", dezembro: "12", dez: "12",
};

function normalizeOrbisDate(datePart: string, timePart: string): string {
  const m = datePart.match(/^(\d{1,2})\/([A-Za-zÀ-ÿ0-9]+)\/(\d{4})$/);
  if (!m) return `${datePart} ${timePart}`;

  const day = m[1].padStart(2, "0");
  const rawMonth = m[2].toLowerCase();
  const month = /^\d+$/.test(rawMonth)
    ? rawMonth.padStart(2, "0")
    : MONTH_MAP[rawMonth] || "01";
  const year = m[3];

  return `${day}/${month}/${year} ${timePart}`;
}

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
  if (!cleaned || /^nan$/i.test(cleaned) || cleaned === "-") return Number.NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

function parseReadingsFromText(raw: string) {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const readings = [];

  for (const line of lines) {
    const cols = line.includes(";")
      ? line.split(";").map((c) => c.trim())
      : line.includes(",")
      ? line.split(",").map((c) => c.trim())
      : line.split(/\s+/).map((c) => c.trim());

    if (/^(hora|time|data|date)/i.test(cols[0])) continue;

    // Formato Sonda Orbis:
    // 2 colunas de timestamp (HH:MM, DD/Month/YYYY) + 10 colunas de dados:
    // [estacao, temp, umid, t.solo, chuva, pressão, altitude, uv, bateria, vento] = 12 colunas no total
    const isOrbisLog =
      /^\d{1,2}:\d{2}(:\d{2})?$/.test(cols[0]) &&
      /^\d{1,2}\/[A-Za-zÀ-ÿ0-9]+\/\d{4}$/.test(cols[1]);

    if (isOrbisLog) {
      // Ignora qualquer linha que não tenha exatamente as 10 colunas de dados completas
      if (cols.length !== 12) continue;

      const stationCode = cols[2].toUpperCase();
      if (!/^[A-Za-z0-9_-]+$/.test(stationCode) || !Number.isNaN(Number(stationCode))) {
        continue;
      }

      const timestamp = normalizeOrbisDate(cols[1], cols[0]);

      // E26 não possui pluviômetro instalado (coluna 0.00 fixa ignorada)
      const rawChuva = parseNumber(cols[6]);
      const pluviometro =
        stationCode.startsWith("E26") && rawChuva === 0 ? Number.NaN : rawChuva;

      readings.push({
        timestamp,
        estacao: stationCode,
        temperatura: parseNumber(cols[3]),      // 2. temp
        umidade: parseNumber(cols[4]),          // 3. umid
        temperaturaSolo: parseNumber(cols[5]),  // 4. t.solo
        pluviometro,                            // 5. chuva
        pressao: parseNumber(cols[7]),          // 6. pressão
        altitude: parseNumber(cols[8]),         // 7. altitude
        uv: parseNumber(cols[9]),               // 8. uv
        bateria: parseNumber(cols[10]),         // 9. bateria
        velocidadeVento: parseNumber(cols[11]), // 10. vento
      });
      continue;
    }

    // Fallback CSV padrão (2 colunas de data/hora + 9 sensores = 11 colunas mínimas)
    const isTwoDateCols =
      /^\d{2}\/\d{2}\/\d{4}$|^\d{4}-\d{2}-\d{2}$/.test(cols[0]) &&
      /^\d{2}:\d{2}/.test(cols[1]);

    if (!isTwoDateCols || cols.length < 11) continue;

    const timestamp = `${cols[0]} ${cols[1]}`;
    readings.push({
      timestamp,
      temperatura: parseNumber(cols[2]),
      umidade: parseNumber(cols[3]),
      temperaturaSolo: parseNumber(cols[4]),
      pluviometro: parseNumber(cols[5]),
      pressao: parseNumber(cols[6]),
      altitude: parseNumber(cols[7]),
      uv: parseNumber(cols[8]),
      bateria: parseNumber(cols[9]),
      velocidadeVento: parseNumber(cols[10]),
    });
  }

  return readings;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.split("Bearer ")[1]
      : searchParams.get("token");

    if (!token) {
      return NextResponse.json({ error: "Token ausente." }, { status: 401 });
    }

    const decoded = await verifyFirebaseToken(token);
    const userData = await getFirestoreUserDoc(decoded.uid);

    if (!userData) {
      return NextResponse.json(
        { error: `Documento users/${decoded.uid} não encontrado no Firestore.` },
        { status: 404 }
      );
    }

    const action = searchParams.get("action") || "stations";
    const drive = getDriveClient();

    if (action === "stations") {
      const overrideFolderId =
        userData.role?.trim().toLowerCase() === "admin"
          ? searchParams.get("folderId")
          : null;

      const rawFolders = (overrideFolderId || userData.rootFolderId || "")
        .split(/[\s,;]+/)
        .map((id: string) => id.trim())
        .filter(Boolean);

      const stationMap = new Map<string, { id: string; name: string }>();
      let firstRootName = "";

      for (const rootFolderId of rawFolders) {
        let rootName = "";
        if (!rootFolderId.startsWith("0A")) {
          try {
            const rootMeta = await drive.files.get({
              fileId: rootFolderId,
              fields: "id, name",
              supportsAllDrives: true,
            });
            rootName = rootMeta.data.name || "";
            if (!firstRootName) firstRootName = rootName;
          } catch {
            // Ignora falha de metadado da pasta raiz
          }
        }

        const query = rootFolderId.startsWith("0A")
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
        const subStations = rootFolderId.startsWith("0A")
          ? allFolders.filter(
              (f) => !f.parents || !f.parents.some((p) => folderIds.has(p))
            )
          : allFolders;

        if (subStations.length > 0) {
          for (const st of subStations) {
            if (st.id && st.name) stationMap.set(st.id, { id: st.id, name: st.name });
          }
        } else if (!rootFolderId.startsWith("0A")) {
          stationMap.set(rootFolderId, {
            id: rootFolderId,
            name: rootName || userData.driveLabel || "Estação",
          });
        }
      }

      const driveName =
        userData.driveLabel || firstRootName || userData.name || "Orbis";

      return NextResponse.json({
        driveName,
        stations: Array.from(stationMap.values()).sort((a, b) =>
          a.name.localeCompare(b.name, "pt-BR")
        ),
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
          f.mimeType === "text/plain" ||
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