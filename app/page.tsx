'use client';

import Link from "next/link";
import React, { useState, useEffect, useMemo } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Filler,
  Legend,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import {
  Thermometer,
  Droplets,
  Gauge,
  Wind,
  Sun,
  CloudRain,
  Sprout,
  LogOut,
  Shield,
  LayoutDashboard,
  RefreshCw,
  FileText,
  UserPlus,
  FolderKanban,
} from 'lucide-react';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler, Legend);

interface StationReading {
  timestamp: string;
  temperatura: number;
  umidade: number;
  pressao: number;
  qualidadeAr: number;
  pluviometro: number;
  uv: number;
  velocidadeVento: number;
  temperaturaSolo: number;
  umidadeSolo: number;
}

const SENSORS: Record<
  keyof Omit<StationReading, 'timestamp'>,
  { label: string; unit: string; group: 'air' | 'soil'; icon: any }
> = {
  temperatura: { label: 'Temp. Ar', unit: '°C', group: 'air', icon: Thermometer },
  umidade: { label: 'Umidade Ar', unit: '%', group: 'air', icon: Droplets },
  pressao: { label: 'Pressão', unit: 'mbar', group: 'air', icon: Gauge },
  qualidadeAr: { label: 'Qual. Ar', unit: 'ppm', group: 'air', icon: Wind },
  uv: { label: 'Índice UV', unit: '', group: 'air', icon: Sun },
  pluviometro: { label: 'Chuva', unit: 'mm/h', group: 'air', icon: CloudRain },
  velocidadeVento: { label: 'Vento', unit: 'm/s', group: 'air', icon: Wind },
  temperaturaSolo: { label: 'Temp. Solo', unit: '°C', group: 'soil', icon: Sprout },
  umidadeSolo: { label: 'Umi. Solo', unit: '%', group: 'soil', icon: Droplets },
};

export default function OrbisApp() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Login states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  // Navigation: 'dashboard' | 'admin'
  const [tab, setTab] = useState<'dashboard' | 'admin'>('dashboard');

  // Drive & Dashboard states
  const [driveName, setDriveName] = useState('Orbis');
  const [stations, setStations] = useState<{ id: string; name: string }[]>([]);
  const [selectedStation, setSelectedStation] = useState('');
  const [readings, setReadings] = useState<StationReading[]>([]);
  const [pdfs, setPdfs] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  // Filters & Chart
  const [selectedSensor, setSelectedSensor] = useState<keyof Omit<StationReading, 'timestamp'>>('temperatura');
  const [filterMode, setFilterMode] = useState<'24h' | 'day'>('24h');
  const [selectedDate, setSelectedDate] = useState('');
  const [compareDays, setCompareDays] = useState<number | null>(null);

  // Admin states
  const [usersList, setUsersList] = useState<any[]>([]);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newDriveLabel, setNewDriveLabel] = useState('');
  const [newFolderId, setNewFolderId] = useState('');
  const [adminMsg, setAdminMsg] = useState('');

  // 1. Verifica sessão persistente (Login único)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
        if (snap.exists()) {
          setProfile(snap.data());
        }
        await fetchStations(firebaseUser);
      } else {
        setProfile(null);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err: any) {
      setLoginError('E-mail ou senha inválidos.');
    }
  }

  async function fetchStations(currentUser: User) {
    setLoadingData(true);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/drive?action=stations', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.stations) {
        setDriveName(data.driveName || 'Orbis');
        setStations(data.stations);
        if (data.stations.length > 0) {
          setSelectedStation(data.stations[0].id);
          await fetchStationContent(currentUser, data.stations[0].id);
        }
      }
    } finally {
      setLoadingData(false);
    }
  }

  async function fetchStationContent(currentUser: User, folderId: string) {
    setLoadingData(true);
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/drive?action=content&folderId=${folderId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      setReadings(data.readings || []);
      setPdfs(data.pdfs || []);
    } finally {
      setLoadingData(false);
    }
  }

  async function loadAdminUsers() {
    if (!user) return;
    const token = await user.getIdToken();
    const res = await fetch('/api/admin/users', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setUsersList(await res.json());
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setAdminMsg('Criando conta...');
    const token = await user.getIdToken();
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: newName,
        email: newEmail,
        password: newPassword,
        driveLabel: newDriveLabel,
        rootFolderId: newFolderId,
      }),
    });
    if (res.ok) {
      setAdminMsg('Usuário criado e Drive vinculado com sucesso!');
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewDriveLabel('');
      setNewFolderId('');
      loadAdminUsers();
    } else {
      const err = await res.json();
      setAdminMsg('Erro: ' + (err.error || 'Falha ao criar'));
    }
  }

  async function handleUpdateUserDrive(uid: string, name: string, driveLabel: string, rootFolderId: string) {
    if (!user) return;
    const token = await user.getIdToken();
    await fetch('/api/admin/users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ uid, name, driveLabel, rootFolderId }),
    });
    setAdminMsg('Drive atualizado!');
    loadAdminUsers();
  }

  // Parse data helper
  const parseTs = (ts: string) => {
    if (ts.includes('/')) {
      const [d, h] = ts.split(' ');
      const [dia, mes, ano] = d.split('/');
      return new Date(`${ano}-${mes}-${dia}T${h || '00:00:00'}`);
    }
    return new Date(ts.replace(' ', 'T'));
  };

  const filteredReadings = useMemo(() => {
    if (!readings.length) return [];
    if (filterMode === 'day' && selectedDate) {
      const br = selectedDate.split('-').reverse().join('/');
      return readings.filter((r) => r.timestamp.startsWith(selectedDate) || r.timestamp.startsWith(br));
    }
    const last = parseTs(readings[readings.length - 1].timestamp);
    const cutoff = new Date(last.getTime() - 24 * 60 * 60 * 1000);
    return readings.filter((r) => parseTs(r.timestamp) >= cutoff);
  }, [readings, filterMode, selectedDate]);

  // --- TELA DE CARREGAMENTO ---
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#121212] text-white flex items-center justify-center">
        <p className="text-lg animate-pulse">Carregando Orbis...</p>
      </div>
    );
  }

  // --- TELA DE LOGIN ÚNICO ---
  if (!user) {
    return (
      <div className="min-h-screen bg-[#0D253F] text-white flex items-center justify-center p-6">
        <form onSubmit={handleLogin} className="w-full max-w-sm bg-[#1E1E1E] p-8 rounded-2xl shadow-xl space-y-5">
          <div className="text-center">
            <h1 className="text-3xl font-bold tracking-widest text-[#4FC3F7]">ORBIS</h1>
            <p className="text-xs text-gray-400 mt-1">Monitoramento Ambiental & Telemetria</p>
          </div>
          {loginError && <p className="text-red-400 text-sm text-center">{loginError}</p>}
          <div>
            <label className="text-xs text-gray-400">E-mail de acesso</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full mt-1 p-3 rounded-xl bg-[#121212] border border-gray-700 text-white"
              placeholder="seu@email.com"
            />
          </div>
          <div>
            <label className="text-xs text-gray-400">Senha</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full mt-1 p-3 rounded-xl bg-[#121212] border border-gray-700 text-white"
              placeholder="••••••••"
            />
          </div>
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-[#01B4E4] hover:bg-[#0299c2] font-semibold text-white transition"
          >
            Entrar
          </button>
          <p className="text-[11px] text-center text-gray-500">
            Sua sessão permanecerá conectada automaticamente neste dispositivo.
          </p>
        </form>
      </div>
    );
  }

  const latest = filteredReadings.length ? filteredReadings[filteredReadings.length - 1] : null;
  const sensorInfo = SENSORS[selectedSensor];
  const values = filteredReadings.map((r) => r[selectedSensor]);

  return (
    <div className="min-h-screen bg-[#121212] text-white pb-16">
      {/* HEADER */}
      <header className="bg-[#1A3656] px-6 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20 shadow-md">
        <div>
          <span className="font-bold text-xl tracking-wider">ORBIS</span>
          <span className="ml-3 text-xs bg-white/15 px-2.5 py-1 rounded-full">{driveName}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setTab('dashboard')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm ${
              tab === 'dashboard' ? 'bg-[#4FC3F7] text-black font-semibold' : 'bg-white/10'
            }`}
          >
            <LayoutDashboard size={16} /> Painel
          </button>

          {profile?.role === 'admin' && (
            <button
              onClick={() => {
                setTab('admin');
                loadAdminUsers();
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm ${
                tab === 'admin' ? 'bg-[#4FC3F7] text-black font-semibold' : 'bg-white/10'
              }`}
            >
              <Shield size={16} /> Admin
            </button>
          )}

          <button
            onClick={() => signOut(auth)}
            className="p-2 rounded-xl bg-red-500/20 text-red-300 hover:bg-red-500/30"
            title="Sair"
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* ABA ADMIN */}
      {tab === 'admin' && profile?.role === 'admin' ? (
        <main className="max-w-4xl mx-auto p-6 space-y-8">
          <div className="bg-[#1E1E1E] p-6 rounded-2xl space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-[#4FC3F7]">
              <UserPlus size={20} /> Criar Conta de Usuário e Vincular Drive
            </h2>
            {adminMsg && <p className="text-sm text-emerald-400">{adminMsg}</p>}
            <form onSubmit={handleCreateUser} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <input
                required
                placeholder="Nome do Usuário / Cliente"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="p-3 rounded-xl bg-[#121212] border border-gray-700"
              />
              <input
                required
                type="email"
                placeholder="E-mail de login"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="p-3 rounded-xl bg-[#121212] border border-gray-700"
              />
              <input
                required
                type="text"
                placeholder="Senha inicial (mín. 6 caracteres)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="p-3 rounded-xl bg-[#121212] border border-gray-700"
              />
              <input
                required
                placeholder="Nome do Drive (ex: Fazenda Santa Luzia)"
                value={newDriveLabel}
                onChange={(e) => setNewDriveLabel(e.target.value)}
                className="p-3 rounded-xl bg-[#121212] border border-gray-700"
              />
              <input
                required
                placeholder="ID da Pasta Raiz do Google Drive"
                value={newFolderId}
                onChange={(e) => setNewFolderId(e.target.value)}
                className="p-3 rounded-xl bg-[#121212] border border-gray-700 md:col-span-2"
              />
              <button
                type="submit"
                className="md:col-span-2 py-3 rounded-xl bg-[#01B4E4] font-semibold hover:bg-[#0299c2]"
              >
                Criar Usuário e Liberar Drive
              </button>
            </form>
          </div>

          <div className="bg-[#1E1E1E] p-6 rounded-2xl space-y-4">
            <h2 className="text-lg font-semibold flex items-center gap-2 text-[#4FC3F7]">
              <FolderKanban size={20} /> Usuários & Drives Vinculados
            </h2>
            <div className="space-y-3">
              {usersList.map((u) => (
                <div
                  key={u.uid}
                  className="p-4 rounded-xl bg-[#121212] border border-gray-800 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-semibold">
                      {u.name} <span className="text-xs text-gray-400">({u.email})</span>
                    </p>
                    <p className="text-xs text-[#4FC3F7] mt-1">
                      Drive: {u.driveLabel} • ID: {u.rootFolderId}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      const novoId = prompt('Novo ID da Pasta Raiz do Google Drive:', u.rootFolderId);
                      const novoLabel = prompt('Nome do Drive:', u.driveLabel);
                      if (novoId && novoLabel) {
                        handleUpdateUserDrive(u.uid, u.name, novoLabel, novoId);
                      }
                    }}
                    className="px-3 py-1.5 text-xs rounded-lg bg-white/10 hover:bg-white/20"
                  >
                    Trocar Drive
                  </button>
                </div>
              ))}
            </div>
          </div>
        </main>
      ) : (
        /* ABA DASHBOARD ORBIS */
        <main className="max-w-5xl mx-auto p-4 md:p-6">
          {/* CONTROLES DE ESTAÇÃO E DATA */}
          <div className="flex flex-wrap items-center justify-center gap-3 mb-6">
            <select
              value={selectedStation}
              onChange={(e) => {
                setSelectedStation(e.target.value);
                if (user) fetchStationContent(user, e.target.value);
              }}
              className="p-2.5 rounded-xl bg-[#1E1E1E] border border-gray-700 text-sm"
            >
              {stations.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>

            <button
              onClick={() => setFilterMode('24h')}
              className={`px-4 py-2 rounded-xl text-sm ${
                filterMode === '24h' ? 'bg-[#4FC3F7] text-black font-semibold' : 'bg-[#1E1E1E]'
              }`}
            >
              Últimas 24h
            </button>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setFilterMode('day');
              }}
              className="p-2 rounded-xl bg-[#1E1E1E] border border-gray-700 text-sm"
            />

            <button
              onClick={() => user && selectedStation && fetchStationContent(user, selectedStation)}
              className="p-2.5 rounded-xl bg-[#1E1E1E] hover:bg-white/10"
              title="Atualizar dados"
            >
              <RefreshCw size={16} className={loadingData ? 'animate-spin' : ''} />
            </button>
          </div>

          {/* LISTA DE PDFS SE HOUVER NA PASTA */}
          {pdfs.length > 0 && (
            <div className="mb-6 bg-[#1E1E1E] p-4 rounded-2xl">
              <h3 className="text-sm font-semibold text-[#4FC3F7] mb-3 flex items-center gap-2">
                <FileText size={16} /> Documentos & Relatórios PDF nesta pasta
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {pdfs.map((pdf) => (
                  <a
                    key={pdf.id}
                    href={pdf.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="p-3 rounded-xl bg-[#121212] hover:bg-white/5 text-sm flex items-center justify-between"
                  >
                    <span className="truncate">{pdf.name}</span>
                    <span className="text-xs text-[#4FC3F7] ml-2">Abrir</span>
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* SEÇÃO AR, CHUVA E LUZ */}
          <h2 className="text-base font-semibold border-l-4 border-[#4FC3F7] pl-3 mb-3">Ar, Chuva e Luz</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-6">
            {(Object.keys(SENSORS) as Array<keyof typeof SENSORS>)
              .filter((k) => SENSORS[k].group === 'air')
              .map((key) => {
                const info = SENSORS[key];
                const Icon = info.icon;
                const isSel = selectedSensor === key;
                return (
                  <button
                    key={key}
                    onClick={() => setSelectedSensor(key)}
                    className={`p-4 rounded-2xl text-left border-2 transition ${
                      isSel ? 'border-[#4FC3F7] bg-[#4FC3F7]/15' : 'border-transparent bg-[#1E1E1E]'
                    }`}
                  >
                    <Icon size={20} className={isSel ? 'text-[#4FC3F7]' : 'text-gray-400'} />
                    <div className="text-xl font-bold mt-2">
                      {latest ? `${latest[key].toFixed(1)}${info.unit}` : '--'}
                    </div>
                    <div className="text-xs text-gray-400">{info.label}</div>
                  </button>
                );
              })}
          </div>

          {/* SEÇÃO SOLO */}
          <h2 className="text-base font-semibold border-l-4 border-[#4FC3F7] pl-3 mb-3">Solo</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-8">
            {(Object.keys(SENSORS) as Array<keyof typeof SENSORS>)
              .filter((k) => SENSORS[k].group === 'soil')
              .map((key) => {
                const info = SENSORS[key];
                const Icon = info.icon;
                const isSel = selectedSensor === key;
                return (
                  <button
                    key={key}
                    onClick={() => setSelectedSensor(key)}
                    className={`p-4 rounded-2xl text-left border-2 transition ${
                      isSel ? 'border-[#4FC3F7] bg-[#4FC3F7]/15' : 'border-transparent bg-[#1E1E1E]'
                    }`}
                  >
                    <Icon size={20} className={isSel ? 'text-[#4FC3F7]' : 'text-gray-400'} />
                    <div className="text-xl font-bold mt-2">
                      {latest ? `${latest[key].toFixed(1)}${info.unit}` : '--'}
                    </div>
                    <div className="text-xs text-gray-400">{info.label}</div>
                  </button>
                );
              })}
          </div>

          {/* GRÁFICO HISTÓRICO */}
          <div className="bg-[#1E1E1E] p-5 rounded-2xl h-80 mb-6">
            <h3 className="text-sm font-semibold text-gray-400 mb-3">Histórico de {sensorInfo.label}</h3>
            <div className="h-64">
              <Line
                data={{
                  labels: filteredReadings.map((r) => r.timestamp.slice(5, 16)),
                  datasets: [
                    {
                      label: `${sensorInfo.label} (${sensorInfo.unit})`,
                      data: values,
                      borderColor: '#4FC3F7',
                      backgroundColor: 'rgba(79, 195, 247, 0.15)',
                      fill: true,
                      tension: 0.35,
                      pointRadius: 1.5,
                    },
                  ],
                }}
                options={{ responsive: true, maintainAspectRatio: false }}
              />
            </div>
          </div>

          {/* ESTATÍSTICAS */}
          {values.length > 0 && (
            <div className="bg-[#1E1E1E] rounded-2xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-white/5 text-left">
                  <tr>
                    <th className="p-3">Métrica</th>
                    <th className="p-3">Valor no Período</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-t border-white/5">
                    <td className="p-3">Mínima Registrada</td>
                    <td className="p-3 font-semibold">
                      {Math.min(...values).toFixed(1)}
                      {sensorInfo.unit}
                    </td>
                  </tr>
                  <tr className="border-t border-white/5">
                    <td className="p-3">Média do Período</td>
                    <td className="p-3 font-semibold">
                      {(values.reduce((a, b) => a + b, 0) / values.length).toFixed(1)}
                      {sensorInfo.unit}
                    </td>
                  </tr>
                  <tr className="border-t border-white/5">
                    <td className="p-3">Máxima Registrada</td>
                    <td className="p-3 font-semibold">
                      {Math.max(...values).toFixed(1)}
                      {sensorInfo.unit}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </main>
      )}
    </div>
  );
}