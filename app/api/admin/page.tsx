"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";

interface ClientUser {
  uid: string;
  name: string;
  email: string;
  role: string;
  rootFolderId: string;
}

interface DriveFolder {
  id: string;
  name: string;
}

export default function AdminDashboard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<ClientUser[]>([]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rootFolderId, setRootFolderId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editFolderId, setEditFolderId] = useState("");

  async function getToken() {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new Error("Sessão expirada.");
    return currentUser.getIdToken();
  }

  async function safeJson(res: Response) {
    const text = await res.text();
    if (!text) return {};
    return JSON.parse(text);
  }

  async function loadData() {
    try {
      const token = await getToken();
      const headers = { Authorization: `Bearer ${token}` };

      const [usersRes, foldersRes] = await Promise.all([
        fetch("/api/admin/users", { headers }),
        fetch("/api/admin/drive-folders", { headers }),
      ]);

      const usersData = await safeJson(usersRes);
      const foldersData = await safeJson(foldersRes);

      if (usersData.users) setUsers(usersData.users);
      if (foldersData.folders) setFolders(foldersData.folders);
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err.message });
    }
  }

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        router.push("/");
        return;
      }
      const snap = await getDoc(doc(db, "users", firebaseUser.uid));
      if (!snap.exists() || snap.data()?.role?.trim().toLowerCase() !== "admin") {
        router.push("/");
        return;
      }
      await loadData();
      setLoading(false);
    });
    return () => unsub();
  }, [router]);

  function extractFolderId(input: string) {
    const match = input.match(/folders\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : input.trim();
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name,
          email,
          password,
          rootFolderId: extractFolderId(rootFolderId),
          role: "client",
        }),
      });

      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || "Erro ao criar cliente.");

      setName("");
      setEmail("");
      setPassword("");
      setRootFolderId("");
      setStatusMsg({ type: "ok", text: `Cliente "${data.name}" cadastrado com sucesso.` });
      await loadData();
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(uid: string) {
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          uid,
          name: editName,
          rootFolderId: extractFolderId(editFolderId),
        }),
      });

      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar cliente.");

      setEditingUid(null);
      setStatusMsg({ type: "ok", text: "Acesso ao Drive atualizado." });
      await loadData();
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err.message });
    }
  }

  async function handleDelete(user: ClientUser) {
    if (!confirm(`Excluir permanentemente o acesso de "${user.name}" (${user.email})?`)) return;

    try {
      const token = await getToken();
      const res = await fetch(`/api/admin/users?uid=${user.uid}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || "Erro ao excluir cliente.");

      setStatusMsg({ type: "ok", text: `Cliente "${user.name}" removido.` });
      await loadData();
    } catch (err: any) {
      setStatusMsg({ type: "err", text: err.message });
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        Carregando painel administrativo...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-5xl mx-auto space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-emerald-400">ORBIS — Gestão de Clientes & Estações</h1>
            <p className="text-sm text-slate-400">
              Cadastre clientes e vincule cada conta à sua pasta raiz no Google Drive.
            </p>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => router.push("/")}
              className="px-3 py-2 text-sm rounded-lg bg-slate-800 hover:bg-slate-700 transition cursor-pointer"
            >
              Ver Dashboard
            </button>
            <button
              type="button"
              onClick={() => loadData()}
              className="px-3 py-2 text-sm rounded-lg bg-slate-800 hover:bg-slate-700 transition cursor-pointer"
            >
              Atualizar Pastas
            </button>
            <button
              type="button"
              onClick={() => signOut(auth).then(() => router.push("/"))}
              className="px-3 py-2 text-sm rounded-lg bg-red-950/60 text-red-300 border border-red-800/50 hover:bg-red-900/60 transition cursor-pointer"
            >
              Sair
            </button>
          </div>
        </header>

        {statusMsg && (
          <div
            className={`p-3 rounded-lg text-sm border ${
              statusMsg.type === "ok"
                ? "bg-emerald-950/60 border-emerald-700 text-emerald-200"
                : "bg-red-950/60 border-red-700 text-red-200"
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        <section className="bg-slate-900/80 border border-slate-800 rounded-xl p-6">
          <h2 className="text-lg font-semibold mb-4">Adicionar Novo Cliente</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nome do Cliente / Fazenda</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Fazenda Santa Clara"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">E-mail de Acesso</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="cliente@fazenda.com.br"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Senha Inicial (mín. 6 caracteres)</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Pasta do Google Drive (selecione ou cole o link/ID)
              </label>
              {folders.length > 0 ? (
                <select
                  required
                  value={rootFolderId}
                  onChange={(e) => setRootFolderId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-emerald-500 outline-none"
                >
                  <option value="">-- Selecione uma pasta compartilhada --</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.id.slice(0, 8)}...)
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={rootFolderId}
                  onChange={(e) => setRootFolderId(e.target.value)}
                  placeholder="Cole o ID ou link da pasta do Drive"
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm focus:border-emerald-500 outline-none"
                />
              )}
            </div>

            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-medium text-sm text-white transition cursor-pointer"
              >
                {submitting ? "Cadastrando..." : "Criar Acesso do Cliente"}
              </button>
            </div>
          </form>
        </section>

        <section className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Clientes Cadastrados ({users.length})</h2>
            <span className="text-xs text-slate-400">
              {folders.length} pasta(s) detectada(s) no Google Drive
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/60 text-slate-400 text-xs uppercase">
                <tr>
                  <th className="px-5 py-3">Cliente</th>
                  <th className="px-5 py-3">Perfil</th>
                  <th className="px-5 py-3">Pasta Vinculada (Drive)</th>
                  <th className="px-5 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {users.map((u) => {
                  const matchedFolder = folders.find((f) => f.id === u.rootFolderId);
                  const isEditing = editingUid === u.uid;

                  return (
                    <tr key={u.uid} className="hover:bg-slate-800/30">
                      <td className="px-5 py-4">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-sm"
                          />
                        ) : (
                          <>
                            <div className="font-medium text-slate-100">{u.name}</div>
                            <div className="text-xs text-slate-400">{u.email}</div>
                          </>
                        )}
                      </td>

                      <td className="px-5 py-4">
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium ${
                            u.role?.trim().toLowerCase() === "admin"
                              ? "bg-purple-950 text-purple-300 border border-purple-800"
                              : "bg-emerald-950 text-emerald-300 border border-emerald-800"
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>

                      <td className="px-5 py-4">
                        {isEditing ? (
                          folders.length > 0 ? (
                            <select
                              value={editFolderId}
                              onChange={(e) => setEditFolderId(e.target.value)}
                              className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-sm"
                            >
                              <option value="">-- Selecione --</option>
                              {folders.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={editFolderId}
                              onChange={(e) => setEditFolderId(e.target.value)}
                              className="px-2 py-1 rounded bg-slate-950 border border-slate-700 text-sm"
                            />
                          )
                        ) : u.rootFolderId ? (
                          <div>
                            <div className="text-slate-200">
                              {matchedFolder ? matchedFolder.name : "Pasta personalizada"}
                            </div>
                            <div className="text-xs font-mono text-slate-500">{u.rootFolderId}</div>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">Nenhuma pasta vinculada</span>
                        )}
                      </td>

                      <td className="px-5 py-4 text-right space-x-2">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(u.uid)}
                              className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium cursor-pointer"
                            >
                              Salvar
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUid(null)}
                              className="px-3 py-1 rounded bg-slate-700 hover:bg-slate-600 text-xs cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUid(u.uid);
                                setEditName(u.name);
                                setEditFolderId(u.rootFolderId || "");
                              }}
                              className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs cursor-pointer"
                            >
                              Editar Drive
                            </button>
                            {u.role?.trim().toLowerCase() !== "admin" && (
                              <button
                                type="button"
                                onClick={() => handleDelete(u)}
                                className="px-3 py-1 rounded bg-red-950/70 hover:bg-red-900 text-red-300 text-xs cursor-pointer"
                              >
                                Excluir
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}