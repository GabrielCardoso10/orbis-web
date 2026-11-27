import { google } from "googleapis";

function cleanEnv(val?: string) {
  if (!val) return undefined;
  return val.trim().replace(/^["']|["']$/g, "").replace(/\\n/g, "\n");
}

const PROJECT_ID =
  cleanEnv(process.env.FIREBASE_PROJECT_ID) ||
  cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) ||
  "orbis-auth-e35e7";

const API_KEY = cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_API_KEY);

export async function verifyFirebaseToken(
  idToken: string
): Promise<{ uid: string; email?: string }> {
  if (!API_KEY) {
    throw new Error("NEXT_PUBLIC_FIREBASE_API_KEY ausente.");
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
      cache: "no-store",
    }
  );

  const data = await res.json();
  if (!res.ok || !data.users?.[0]?.localId) {
    throw new Error(
      data?.error?.message || "Token Firebase inválido ou expirado."
    );
  }

  return {
    uid: data.users[0].localId,
    email: data.users[0].email,
  };
}

async function getGoogleAccessToken(): Promise<string> {
  const email =
    cleanEnv(process.env.FIREBASE_ADMIN_CLIENT_EMAIL) ||
    cleanEnv(process.env.GOOGLE_CLIENT_EMAIL);
  const key =
    cleanEnv(process.env.FIREBASE_ADMIN_PRIVATE_KEY) ||
    cleanEnv(process.env.GOOGLE_PRIVATE_KEY);

  if (!email || !key) {
    throw new Error("Credenciais da Service Account ausentes na Vercel.");
  }

  const auth = new google.auth.JWT({
    email,
    key,
    scopes: [
      "https://www.googleapis.com/auth/datastore",
      "https://www.googleapis.com/auth/identitytoolkit",
    ],
  });

  const tokenRes = await auth.getAccessToken();
  if (!tokenRes.token) {
    throw new Error("Falha ao gerar access token da Service Account.");
  }
  return tokenRes.token;
}

function parseFirestoreFields(
  fields: Record<string, any> = {}
): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    if ("stringValue" in v) out[k] = v.stringValue;
    else if ("integerValue" in v) out[k] = Number(v.integerValue);
    else if ("doubleValue" in v) out[k] = Number(v.doubleValue);
    else if ("booleanValue" in v) out[k] = Boolean(v.booleanValue);
  }
  return out;
}

function toFirestoreFields(data: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "boolean") fields[k] = { booleanValue: v };
    else if (typeof v === "number") {
      fields[k] = Number.isInteger(v)
        ? { integerValue: String(v) }
        : { doubleValue: v };
    } else {
      fields[k] = { stringValue: String(v) };
    }
  }
  return fields;
}

export async function getFirestoreUserDoc(
  uid: string
): Promise<Record<string, any> | null> {
  const accessToken = await getGoogleAccessToken();
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });

  if (res.status === 404) return null;
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || "Erro ao ler usuário no Firestore.");
  }

  return { uid, ...parseFirestoreFields(data.fields) };
}

// Camada de compatibilidade para as rotas existentes (users, drive-folders, etc.)
export function getAdminAuth() {
  return {
    verifyIdToken: (token: string) => verifyFirebaseToken(token),

    createUser: async (params: {
      email: string;
      password: string;
      displayName?: string;
    }) => {
      const accessToken = await getGoogleAccessToken();
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(params),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data?.error?.message || "Erro ao criar usuário no Firebase Auth."
        );
      }
      return { uid: data.localId as string, email: data.email as string };
    },

    updateUser: async (
      uid: string,
      params: { displayName?: string; password?: string }
    ) => {
      const accessToken = await getGoogleAccessToken();
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ localId: uid, ...params }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data?.error?.message || "Erro ao atualizar usuário no Firebase Auth."
        );
      }
      return { uid };
    },

    deleteUser: async (uid: string) => {
      const accessToken = await getGoogleAccessToken();
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:delete`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ localId: uid }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(
          data?.error?.message || "Erro ao excluir usuário no Firebase Auth."
        );
      }
    },
  };
}

export function getAdminDb() {
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

  return {
    collection: (colName: string) => ({
      get: async () => {
        const accessToken = await getGoogleAccessToken();
        const res = await fetch(`${baseUrl}/${colName}?pageSize=200`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            data?.error?.message || `Erro ao listar coleção ${colName}.`
          );
        }
        const docs = (data.documents || []).map((d: any) => {
          const id = d.name.split("/").pop();
          const parsed = parseFirestoreFields(d.fields);
          return {
            id,
            exists: true,
            data: () => parsed,
          };
        });
        return { docs };
      },

      doc: (docId: string) => ({
        get: async () => {
          const accessToken = await getGoogleAccessToken();
          const res = await fetch(`${baseUrl}/${colName}/${docId}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
            cache: "no-store",
          });
          if (res.status === 404) {
            return { id: docId, exists: false, data: () => undefined };
          }
          const data = await res.json();
          if (!res.ok) {
            throw new Error(
              data?.error?.message || `Erro ao ler ${colName}/${docId}.`
            );
          }
          const parsed = parseFirestoreFields(data.fields);
          return {
            id: docId,
            exists: true,
            data: () => parsed,
          };
        },

        set: async (payload: Record<string, any>) => {
          const accessToken = await getGoogleAccessToken();
          const res = await fetch(`${baseUrl}/${colName}/${docId}`, {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ fields: toFirestoreFields(payload) }),
          });
          if (!res.ok) {
            const data = await res.json();
            throw new Error(
              data?.error?.message || `Erro ao salvar ${colName}/${docId}.`
            );
          }
        },

        update: async (payload: Record<string, any>) => {
          const keys = Object.keys(payload);
          if (keys.length === 0) return;
          const accessToken = await getGoogleAccessToken();
          const mask = keys
            .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
            .join("&");
          const res = await fetch(`${baseUrl}/${colName}/${docId}?${mask}`, {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ fields: toFirestoreFields(payload) }),
          });
          if (!res.ok) {
            const data = await res.json();
            throw new Error(
              data?.error?.message || `Erro ao atualizar ${colName}/${docId}.`
            );
          }
        },

        delete: async () => {
          const accessToken = await getGoogleAccessToken();
          const res = await fetch(`${baseUrl}/${colName}/${docId}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (!res.ok && res.status !== 404) {
            const data = await res.json();
            throw new Error(
              data?.error?.message || `Erro ao excluir ${colName}/${docId}.`
            );
          }
        },
      }),
    }),
  };
}