'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Filler,
  ChartOptions,
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import {
  Thermometer,
  Droplets,
  Gauge,
  Wind,
  Haze,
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
  Pencil,
  Trash2,
  Check,
  X,
  Dices,
  type LucideIcon,
} from 'lucide-react';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Filler);

/* -------------------------------------------------------------------------- */
/*  Tipos e constantes                                                        */
/* -------------------------------------------------------------------------- */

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

type SensorKey = keyof Omit<StationReading, 'timestamp'>;
type ParsedReading = StationReading & { date: Date };

interface SensorMeta {
  label: string;
  unit: string;
  group: 'air' | 'soil';
  icon: LucideIcon;
  decimals: number;
}

interface Station {
  id: string;
  name: string;
}

interface PdfFile {
  id: string;
  name: string;
  webViewLink: string;
}

interface UserProfile {
  role?: string;
  name?: string;
}

interface AdminUser {
  uid: string;
  name: string;
  email: string;
  role?: string;
  driveLabel?: string;
  rootFolderId?: string;
}

interface DriveFolder {
  id: string;
  name: string;
}

const SENSORS: Record<SensorKey, SensorMeta> = {
  temperatura: { label: 'Temp. Ar', unit: '°C', group: 'air', icon: Thermometer, decimals: 1 },
  umidade: { label: 'Umidade Ar', unit: '%', group: 'air', icon: Droplets, decimals: 1 },
  pressao: { label: 'Pressão', unit: 'mbar', group: 'air', icon: Gauge, decimals: 1 },
  qualidadeAr: { label: 'Qual. Ar', unit: 'ppm', group: 'air', icon: Haze, decimals: 0 },
  uv: { label: 'Índice UV', unit: '', group: 'air', icon: Sun, decimals: 1 },
  pluviometro: { label: 'Chuva', unit: 'mm/h', group: 'air', icon: CloudRain, decimals: 1 },
  velocidadeVento: { label: 'Vento', unit: 'm/s', group: 'air', icon: Wind, decimals: 1 },
  temperaturaSolo: { label: 'Temp. Solo', unit: '°C', group: 'soil', icon: Sprout, decimals: 1 },
  umidadeSolo: { label: 'Umid. Solo', unit: '%', group: 'soil', icon: Droplets, decimals: 1 },
};

const SENSOR_KEYS = Object.keys(SENSORS) as SensorKey[];
const AIR_KEYS = SENSOR_KEYS.filter((k) => SENSORS[k].group === 'air');
const SOIL_KEYS = SENSOR_KEYS.filter((k) => SENSORS[k].group === 'soil');

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

/* Classes reutilizáveis */
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4FC3F7]';
const INPUT = `p-3 rounded-xl bg-[#121212] border border-gray-700 text-white placeholder:text-gray-500 ${FOCUS}`;
const BTN_PRIMARY = `rounded-xl bg-[#01B4E4] hover:bg-[#0299c2] disabled:opacity-60 disabled:cursor-not-allowed font-semibold text-white transition ${FOCUS}`;

/* -------------------------------------------------------------------------- */
/*  Utilitários                                                               */
/* -------------------------------------------------------------------------- */

async function authFetch(
  user: User,
  url: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {}
) {
  const token = await user.getIdToken();
  return fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
}

async function safeJson(res: Response) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

/** Aceita "dd/mm/aaaa hh:mm[:ss]" e "aaaa-mm-dd hh:mm[:ss]". Retorna null se inválido. */
function parseTimestamp(ts: string): Date | null {
  const m = ts.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/);
  const d = m ? new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] ?? '00:00:00'}`) : new Date(ts.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** aaaa-mm-dd no fuso local (compatível com <input type="date">). */
function toDateKey(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatValue(value: number | null | undefined, meta: SensorMeta, withUnit = true) {
  if (value == null || !Number.isFinite(value)) return '--';
  const num = value.toLocaleString('pt-BR', {
    minimumFractionDigits: meta.decimals,
    maximumFractionDigits: meta.decimals,
  });
  if (!withUnit || !meta.unit) return num;
  const attached = meta.unit === '%' || meta.unit.startsWith('°');
  return `${num}${attached ? '' : ' '}${meta.unit}`;
}

/** Aceita o ID puro ou a URL completa da pasta do Google Drive. */
function extractFolderId(input: string) {
  const value = input.trim();
  const m = value.match(/folders\/([a-zA-Z0-9_-]+)/) ?? value.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : value;
}

function generatePassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/* -------------------------------------------------------------------------- */
/*  Hook de dados da estação                                                  */
/* -------------------------------------------------------------------------- */

function useStationData(user: User | null) {
  const [driveName, setDriveName] = useState('Orbis');
  const [stations, setStations] = useState<Station[]>([]);
  const [selectedStation, setSelectedStation] = useState('');
  const [readings, setReadings] = useState<StationReading[]>([]);
  const [pdfs, setPdfs] = useState<PdfFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const requestId = useRef(0);

  const loadContent = useCallback(
    async (folderId: string) => {
      if (!user || !folderId) return;
      const id = ++requestId.current;
      setLoading(true);
      setError('');
      try {
        const res = await authFetch(user, `/api/drive?action=content&folderId=${encodeURIComponent(folderId)}`);
        const data = await safeJson(res);
        if (!res.ok) throw new Error(data.error || String(res.status));
        if (id !== requestId.current) return;
        setReadings(Array.isArray(data.readings) ? data.readings : []);
        setPdfs(Array.isArray(data.pdfs) ? data.pdfs : []);
        setLastUpdate(new Date());
      } catch {
        if (id === requestId.current) setError('Não foi possível carregar os dados desta estação. Tente atualizar.');
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [user]
  );

  const loadStations = useCallback(async () => {
    if (!user) {
      setStations([]);
      setSelectedStation('');
      setReadings([]);
      setPdfs([]);
      setError('');
      setLastUpdate(null);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const res = await authFetch(user, '/api/drive?action=stations');
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || String(res.status));

      const list: Station[] = Array.isArray(data.stations) ? data.stations : [];
      setDriveName(data.driveName || 'Orbis');
      setStations(list);

      if (list.length) {
        setSelectedStation((prev) => (list.some((s) => s.id === prev) ? prev : list[0].id));
      } else {
        setSelectedStation('');
        setReadings([]);
        setPdfs([]);
        setLoading(false);
      }
    } catch {
      setError('Não foi possível carregar as estações.');
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadStations();
  }, [loadStations]);

  useEffect(() => {
    if (selectedStation) loadContent(selectedStation);
  }, [selectedStation, loadContent]);

  useEffect(() => {
    if (!selectedStation) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') loadContent(selectedStation);
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(t);
  }, [selectedStation, loadContent]);

  const refresh = useCallback(() => {
    if (selectedStation) return loadContent(selectedStation);
    return loadStations();
  }, [loadContent, loadStations, selectedStation]);

  return {
    driveName,
    stations,
    selectedStation,
    setSelectedStation,
    readings,
    pdfs,
    loading,
    error,
    lastUpdate,
    refresh,
    reloadStations: loadStations,
  };
}

/* -------------------------------------------------------------------------- */
/*  Tela de login                                                             */
/* -------------------------------------------------------------------------- */

function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err: any) {
      const code: string = err?.code ?? '';
      if (code === 'auth/too-many-requests') setError('Muitas tentativas. Aguarde alguns minutos e tente de novo.');
      else if (code === 'auth/network-request-failed') setError('Sem conexão. Verifique sua internet.');
      else setError('E-mail ou senha inválidos.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0D253F] text-white flex items-center justify-center p-6">
      <form onSubmit={handleLogin} className="w-full max-w-sm bg-[#1E1E1E] p-8 rounded-2xl shadow-xl space-y-5">
        <div className="text-center">
          <h1 className="text-3xl font-bold tracking-widest text-[#4FC3F7]">ORBIS</h1>
          <p className="text-xs text-gray-400 mt-1">Monitoramento ambiental e telemetria</p>
        </div>

        {error && (
          <p role="alert" className="text-red-400 text-sm text-center">
            {error}
          </p>
        )}

        <div>
          <label htmlFor="email" className="text-xs text-gray-400">
            E-mail de acesso
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`w-full mt-1 ${INPUT}`}
            placeholder="seu@email.com"
          />
        </div>

        <div>
          <label htmlFor="password" className="text-xs text-gray-400">
            Senha
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`w-full mt-1 ${INPUT}`}
            placeholder="••••••••"
          />
        </div>

        <button type="submit" disabled={submitting} className={`w-full py-3 ${BTN_PRIMARY}`}>
          {submitting ? 'Entrando...' : 'Entrar'}
        </button>

        <p className="text-[11px] text-center text-gray-400">Sua sessão permanece conectada neste dispositivo.</p>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Painel                                                                    */
/* -------------------------------------------------------------------------- */

function SensorCard({
  sensorKey,
  latest,
  selected,
  onSelect,
}: {
  sensorKey: SensorKey;
  latest: ParsedReading | null;
  selected: boolean;
  onSelect: (k: SensorKey) => void;
}) {
  const meta = SENSORS[sensorKey];
  const Icon = meta.icon;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(sensorKey)}
      className={`p-4 rounded-2xl text-left border-2 transition ${FOCUS} ${
        selected ? 'border-[#4FC3F7] bg-[#4FC3F7]/15' : 'border-transparent bg-[#1E1E1E] hover:bg-[#262626]'
      }`}
    >
      <Icon size={20} className={selected ? 'text-[#4FC3F7]' : 'text-gray-400'} aria-hidden />
      <div className="text-xl font-bold mt-2">{latest ? formatValue(latest[sensorKey], meta) : '--'}</div>
      <div className="text-xs text-gray-400">{meta.label}</div>
    </button>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-base font-semibold border-l-4 border-[#4FC3F7] pl-3 mb-3">{children}</h2>;
}

function Dashboard({ data }: { data: ReturnType<typeof useStationData> }) {
  const { stations, selectedStation, setSelectedStation, readings, pdfs, loading, error, lastUpdate, refresh } = data;

  const [selectedSensor, setSelectedSensor] = useState<SensorKey>('temperatura');
  const [selectedDate, setSelectedDate] = useState('');
  const filterMode: '24h' | 'day' = selectedDate ? 'day' : '24h';

  const parsed = useMemo<ParsedReading[]>(() => {
    const out: ParsedReading[] = [];
    for (const r of readings) {
      const date = parseTimestamp(r.timestamp);
      if (date) out.push({ ...r, date });
    }
    return out.sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [readings]);

  const filtered = useMemo(() => {
    if (!parsed.length) return [];
    if (filterMode === 'day') return parsed.filter((r) => toDateKey(r.date) === selectedDate);
    const cutoff = parsed[parsed.length - 1].date.getTime() - 24 * 60 * 60 * 1000;
    return parsed.filter((r) => r.date.getTime() >= cutoff);
  }, [parsed, filterMode, selectedDate]);

  const meta = SENSORS[selectedSensor];
  const latest = filtered.length ? filtered[filtered.length - 1] : null;

  const values = useMemo(
    () => filtered.map((r) => r[selectedSensor]).filter((v) => Number.isFinite(v)),
    [filtered, selectedSensor]
  );

  const stats = useMemo(() => {
    if (!values.length) return null;
    const min = values.reduce((a, b) => (b < a ? b : a), values[0]);
    const max = values.reduce((a, b) => (b > a ? b : a), values[0]);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return { min, max, avg };
  }, [values]);

  const chartData = useMemo(() => {
    const labels = filtered.map((r) =>
      filterMode === 'day'
        ? r.date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : r.date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    );
    return {
      labels,
      datasets: [
        {
          label: `${meta.label}${meta.unit ? ` (${meta.unit})` : ''}`,
          data: filtered.map((r) => r[selectedSensor]),
          borderColor: '#4FC3F7',
          backgroundColor: 'rgba(79, 195, 247, 0.15)',
          fill: true,
          tension: 0.35,
          pointRadius: filtered.length > 120 ? 0 : 2,
          pointHoverRadius: 4,
          spanGaps: true,
        },
      ],
    };
  }, [filtered, filterMode, meta, selectedSensor]);

  const chartOptions = useMemo<ChartOptions<'line'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: { label: (ctx) => ` ${formatValue(ctx.parsed.y, meta)}` },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#9CA3AF', maxTicksLimit: 8, maxRotation: 0 } },
        y: { grid: { color: 'rgba(255,255,255,0.06)' }, ticks: { color: '#9CA3AF' } },
      },
    }),
    [meta]
  );

  const periodLabel = filterMode === 'day' ? selectedDate.split('-').reverse().join('/') : 'últimas 24h';

  return (
    <main className="max-w-5xl mx-auto p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-center gap-3 mb-2">
        <select
          aria-label="Estação"
          value={selectedStation}
          onChange={(e) => setSelectedStation(e.target.value)}
          disabled={!stations.length}
          className={`p-2.5 rounded-xl bg-[#1E1E1E] border border-gray-700 text-sm ${FOCUS}`}
        >
          {stations.length === 0 && <option value="">Nenhuma estação</option>}
          {stations.map((st) => (
            <option key={st.id} value={st.id}>
              {st.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          aria-pressed={filterMode === '24h'}
          onClick={() => setSelectedDate('')}
          className={`px-4 py-2 rounded-xl text-sm ${FOCUS} ${
            filterMode === '24h' ? 'bg-[#4FC3F7] text-black font-semibold' : 'bg-[#1E1E1E] hover:bg-[#262626]'
          }`}
        >
          Últimas 24h
        </button>

        <input
          type="date"
          aria-label="Escolher dia"
          value={selectedDate}
          max={toDateKey(new Date())}
          onChange={(e) => setSelectedDate(e.target.value)}
          className={`p-2 rounded-xl border text-sm ${FOCUS} ${
            filterMode === 'day' ? 'bg-[#4FC3F7]/15 border-[#4FC3F7]' : 'bg-[#1E1E1E] border-gray-700'
          }`}
        />

        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className={`p-2.5 rounded-xl bg-[#1E1E1E] hover:bg-white/10 disabled:opacity-50 ${FOCUS}`}
          title="Atualizar dados"
          aria-label="Atualizar dados"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <p className="text-center text-xs text-gray-400 mb-6" aria-live="polite">
        {lastUpdate ? `Atualizado às ${lastUpdate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ' '}
        {latest && ` · Última leitura: ${latest.date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`}
      </p>

      {error && (
        <div role="alert" className="mb-6 p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-sm text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={refresh} className={`px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 ${FOCUS}`}>
            Tentar de novo
          </button>
        </div>
      )}

      {pdfs.length > 0 && (
        <section className="mb-6 bg-[#1E1E1E] p-4 rounded-2xl">
          <h3 className="text-sm font-semibold text-[#4FC3F7] mb-3 flex items-center gap-2">
            <FileText size={16} aria-hidden /> Relatórios em PDF nesta pasta
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {pdfs.map((pdf) => (
              <a
                key={pdf.id}
                href={pdf.webViewLink}
                target="_blank"
                rel="noreferrer"
                className={`p-3 rounded-xl bg-[#121212] hover:bg-white/5 text-sm flex items-center justify-between ${FOCUS}`}
              >
                <span className="truncate">{pdf.name}</span>
                <span className="text-xs text-[#4FC3F7] ml-2 shrink-0">Abrir</span>
              </a>
            ))}
          </div>
        </section>
      )}

      <SectionTitle>Ar, chuva e luz</SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-6">
        {AIR_KEYS.map((key) => (
          <SensorCard key={key} sensorKey={key} latest={latest} selected={selectedSensor === key} onSelect={setSelectedSensor} />
        ))}
      </div>

      <SectionTitle>Solo</SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-8">
        {SOIL_KEYS.map((key) => (
          <SensorCard key={key} sensorKey={key} latest={latest} selected={selectedSensor === key} onSelect={setSelectedSensor} />
        ))}
      </div>

      <section className="bg-[#1E1E1E] p-5 rounded-2xl mb-6">
        <h3 className="text-sm font-semibold text-gray-400 mb-3">
          Histórico de {meta.label} · {periodLabel}
        </h3>
        <div className="h-64">
          {filtered.length > 0 ? (
            <Line data={chartData} options={chartOptions} />
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-gray-400 text-center">
              {loading
                ? 'Carregando leituras...'
                : filterMode === 'day'
                ? 'Não há leituras neste dia. Escolha outra data ou volte para as últimas 24h.'
                : 'Ainda não há leituras para esta estação.'}
            </div>
          )}
        </div>
      </section>

      {stats && (
        <section className="bg-[#1E1E1E] rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <caption className="sr-only">Estatísticas de {meta.label} no período</caption>
            <thead className="bg-white/5 text-left">
              <tr>
                <th scope="col" className="p-3">Métrica</th>
                <th scope="col" className="p-3">Valor no período</th>
              </tr>
            </thead>
            <tbody>
              {[
                ['Mínima registrada', stats.min],
                ['Média do período', stats.avg],
                ['Máxima registrada', stats.max],
              ].map(([label, value]) => (
                <tr key={label as string} className="border-t border-white/5">
                  <th scope="row" className="p-3 font-normal text-left">{label}</th>
                  <td className="p-3 font-semibold">{formatValue(value as number, meta)}</td>
                </tr>
              ))}
              <tr className="border-t border-white/5">
                <th scope="row" className="p-3 font-normal text-left">Leituras no período</th>
                <td className="p-3 font-semibold">{values.length}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

/* -------------------------------------------------------------------------- */
/*  Admin                                                                     */
/* -------------------------------------------------------------------------- */

const EMPTY_FORM = { name: '', email: '', password: '', driveLabel: '', rootFolderId: '' };

function AdminPanel({ user, onDriveUpdated }: { user: User; onDriveUpdated?: () => Promise<void> }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: '', driveLabel: '', rootFolderId: '' });

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const [usersRes, foldersRes] = await Promise.all([
        authFetch(user, '/api/admin/users'),
        authFetch(user, '/api/admin/drive-folders').catch(() => null),
      ]);

      const usersData = await safeJson(usersRes);
      if (!usersRes.ok) {
        setMsg({ type: 'error', text: usersData.error || 'Não foi possível carregar os usuários.' });
        setUsers([]);
      } else {
        const list = Array.isArray(usersData)
          ? usersData
          : Array.isArray(usersData.users)
          ? usersData.users
          : [];
        setUsers(list);
      }

      if (foldersRes && foldersRes.ok) {
        const foldersData = await safeJson(foldersRes);
        const folderList = Array.isArray(foldersData)
          ? foldersData
          : Array.isArray(foldersData.folders)
          ? foldersData.folders
          : [];
        setFolders(folderList);
      }
    } catch {
      setMsg({ type: 'error', text: 'Não foi possível carregar os usuários.' });
      setUsers([]);
    } finally {
      setLoadingUsers(false);
    }
  }, [user]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const setField = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (form.password.length < 6) {
      setMsg({ type: 'error', text: 'A senha precisa ter pelo menos 6 caracteres.' });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await authFetch(user, '/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          name: form.name.trim(),
          email: form.email.trim(),
          driveLabel: form.driveLabel.trim() || form.name.trim(),
          rootFolderId: extractFolderId(form.rootFolderId),
        }),
      });
      const data = await safeJson(res);
      if (res.ok) {
        setMsg({ type: 'ok', text: 'Usuário criado e Drive vinculado.' });
        setForm(EMPTY_FORM);
        loadUsers();
      } else {
        setMsg({ type: 'error', text: `Erro: ${data.error || 'falha ao criar o usuário'}` });
      }
    } catch {
      setMsg({ type: 'error', text: 'Erro de conexão ao criar o usuário.' });
    } finally {
      setSaving(false);
    }
  }

  function startEdit(u: AdminUser) {
    setEditingUid(u.uid);
    setDraft({
      name: u.name || '',
      driveLabel: u.driveLabel || u.name || '',
      rootFolderId: u.rootFolderId || '',
    });
  }

  async function saveEdit(u: AdminUser) {
    const rootFolderId = extractFolderId(draft.rootFolderId);
    if (!rootFolderId) {
      setMsg({ type: 'error', text: 'Informe o ID ou selecione a pasta do Drive.' });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await authFetch(user, '/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: u.uid,
          name: draft.name.trim() || u.name,
          driveLabel: draft.driveLabel.trim() || draft.name.trim() || u.name,
          rootFolderId,
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Falha ao atualizar');

      setMsg({ type: 'ok', text: 'Drive atualizado com sucesso.' });
      setEditingUid(null);
      await loadUsers();
      if (u.uid === user.uid && onDriveUpdated) {
        await onDriveUpdated();
      }
    } catch (err: any) {
      setMsg({ type: 'error', text: err.message || 'Não foi possível atualizar o Drive.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteUser(u: AdminUser) {
    if (!confirm(`Excluir permanentemente o cliente "${u.name}" (${u.email})?`)) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await authFetch(user, `/api/admin/users?uid=${encodeURIComponent(u.uid)}`, {
        method: 'DELETE',
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Falha ao excluir cliente');

      setMsg({ type: 'ok', text: `Cliente "${u.name}" excluído.` });
      await loadUsers();
    } catch (err: any) {
      setMsg({ type: 'error', text: err.message || 'Erro ao excluir cliente.' });
    } finally {
      setSaving(false);
    }
  }

  const safeUsers = Array.isArray(users) ? users : [];

  return (
    <main className="max-w-4xl mx-auto p-6 space-y-8">
      {msg && (
        <p
          role={msg.type === 'error' ? 'alert' : 'status'}
          className={`text-sm p-3 rounded-xl ${msg.type === 'ok' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-300'}`}
        >
          {msg.text}
        </p>
      )}

      <section className="bg-[#1E1E1E] p-6 rounded-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold flex items-center gap-2 text-[#4FC3F7]">
            <UserPlus size={20} aria-hidden /> Criar conta e vincular Drive
          </h2>
          <button
            type="button"
            onClick={loadUsers}
            className={`px-3 py-1.5 text-xs rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1.5 ${FOCUS}`}
          >
            <RefreshCw size={12} className={loadingUsers ? 'animate-spin' : ''} /> Atualizar Pastas
          </button>
        </div>

        <form onSubmit={handleCreateUser} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input required aria-label="Nome do cliente" placeholder="Nome do cliente" value={form.name} onChange={setField('name')} className={INPUT} />
          <input required type="email" aria-label="E-mail de login" placeholder="E-mail de login" value={form.email} onChange={setField('email')} className={INPUT} />

          <div className="flex gap-2">
            <input
              required
              type="text"
              aria-label="Senha inicial"
              autoComplete="off"
              placeholder="Senha inicial (mín. 6 caracteres)"
              value={form.password}
              onChange={setField('password')}
              className={`${INPUT} flex-1 min-w-0`}
            />
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, password: generatePassword() }))}
              className={`px-3 rounded-xl bg-white/10 hover:bg-white/20 ${FOCUS}`}
              title="Gerar senha"
              aria-label="Gerar senha"
            >
              <Dices size={18} />
            </button>
          </div>

          <input required aria-label="Nome do Drive" placeholder="Nome do Drive (ex: Fazenda Santa Luzia)" value={form.driveLabel} onChange={setField('driveLabel')} className={INPUT} />

          {folders.length > 0 && (
            <select
              aria-label="Selecionar pasta compartilhada do Drive"
              value={folders.some((f) => f.id === form.rootFolderId) ? form.rootFolderId : ''}
              onChange={(e) => {
                const folder = folders.find((f) => f.id === e.target.value);
                setForm((prev) => ({
                  ...prev,
                  rootFolderId: e.target.value,
                  driveLabel: prev.driveLabel || folder?.name || '',
                }));
              }}
              className={`${INPUT} md:col-span-2`}
            >
              <option value="">-- Escolher pasta detectada no Google Drive (ou cole o ID abaixo) --</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.id})
                </option>
              ))}
            </select>
          )}

          <input
            required
            aria-label="Pasta raiz do Google Drive"
            placeholder="ID ou link da pasta raiz do Google Drive"
            value={form.rootFolderId}
            onChange={setField('rootFolderId')}
            className={`${INPUT} md:col-span-2`}
          />

          <button type="submit" disabled={saving} className={`md:col-span-2 py-3 ${BTN_PRIMARY}`}>
            {saving ? 'Criando...' : 'Criar usuário e liberar Drive'}
          </button>
        </form>
      </section>

      <section className="bg-[#1E1E1E] p-6 rounded-2xl space-y-4">
        <h2 className="text-lg font-semibold flex items-center gap-2 text-[#4FC3F7]">
          <FolderKanban size={20} aria-hidden /> Usuários e Drives vinculados ({safeUsers.length})
        </h2>

        {loadingUsers && <p className="text-sm text-gray-400 animate-pulse">Carregando usuários...</p>}
        {!loadingUsers && safeUsers.length === 0 && <p className="text-sm text-gray-400">Nenhum usuário cadastrado ainda.</p>}

        <ul className="space-y-3">
          {safeUsers.map((u) => {
            const editing = editingUid === u.uid;
            const matchedFolder = folders.find((f) => f.id === u.rootFolderId);

            return (
              <li key={u.uid} className="p-4 rounded-xl bg-[#121212] border border-gray-800 space-y-3">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold flex items-center gap-2">
                      <span>{u.name}</span>
                      <span className="text-xs text-gray-400 font-normal">({u.email})</span>
                      {u.role?.trim().toLowerCase() === 'admin' && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#4FC3F7]/20 text-[#4FC3F7]">
                          Admin
                        </span>
                      )}
                    </p>
                    {!editing && (
                      <p className="text-xs text-[#4FC3F7] mt-1 break-all">
                        Drive: {u.driveLabel || matchedFolder?.name || 'Sem rótulo'} · ID: {u.rootFolderId || 'Não vinculado'}
                      </p>
                    )}
                  </div>

                  {!editing && (
                    <div className="flex items-center gap-2 self-start md:self-auto">
                      <button
                        type="button"
                        onClick={() => startEdit(u)}
                        className={`px-3 py-1.5 text-xs rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1.5 ${FOCUS}`}
                      >
                        <Pencil size={12} aria-hidden /> Trocar Drive
                      </button>

                      {u.role?.trim().toLowerCase() !== 'admin' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(u)}
                          className={`px-3 py-1.5 text-xs rounded-lg bg-red-500/15 text-red-300 hover:bg-red-500/25 flex items-center gap-1.5 ${FOCUS}`}
                        >
                          <Trash2 size={12} aria-hidden /> Excluir
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {editing && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                      aria-label="Nome do cliente"
                      placeholder="Nome do cliente"
                      value={draft.name}
                      onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                      className={INPUT}
                    />
                    <input
                      aria-label="Nome do Drive"
                      placeholder="Rótulo do Drive"
                      value={draft.driveLabel}
                      onChange={(e) => setDraft((d) => ({ ...d, driveLabel: e.target.value }))}
                      className={INPUT}
                    />
                    {folders.length > 0 && (
                      <select
                        aria-label="Selecionar pasta do Drive"
                        value={folders.some((f) => f.id === draft.rootFolderId) ? draft.rootFolderId : ''}
                        onChange={(e) => {
                          const folder = folders.find((f) => f.id === e.target.value);
                          setDraft((d) => ({
                            ...d,
                            rootFolderId: e.target.value,
                            driveLabel: folder?.name || d.driveLabel,
                          }));
                        }}
                        className={`${INPUT} md:col-span-2`}
                      >
                        <option value="">-- Selecionar pasta detectada no Google Drive --</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name} ({f.id})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      aria-label="ID ou link da pasta raiz"
                      placeholder="ID ou link da pasta raiz"
                      value={draft.rootFolderId}
                      onChange={(e) => setDraft((d) => ({ ...d, rootFolderId: e.target.value }))}
                      className={`${INPUT} md:col-span-2`}
                    />
                    <div className="md:col-span-2 flex gap-2 justify-end">
                      <button
                        type="button"
                        onClick={() => setEditingUid(null)}
                        className={`px-3 py-1.5 text-xs rounded-lg bg-white/10 hover:bg-white/20 flex items-center gap-1.5 ${FOCUS}`}
                      >
                        <X size={12} aria-hidden /> Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveEdit(u)}
                        className={`px-3 py-1.5 text-xs flex items-center gap-1.5 ${BTN_PRIMARY}`}
                      >
                        <Check size={12} aria-hidden /> Salvar
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

/* -------------------------------------------------------------------------- */
/*  App                                                                       */
/* -------------------------------------------------------------------------- */

export default function OrbisApp() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [tab, setTab] = useState<'dashboard' | 'admin'>('dashboard');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
          setProfile(snap.exists() ? (snap.data() as UserProfile) : null);
        } catch {
          setProfile(null);
        }
      } else {
        setProfile(null);
        setTab('dashboard');
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const data = useStationData(user);
  const isAdmin = profile?.role?.trim().toLowerCase() === 'admin';

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#121212] text-white flex items-center justify-center">
        <p className="text-lg animate-pulse">Carregando Orbis...</p>
      </div>
    );
  }

  if (!user) return <LoginScreen />;

  return (
    <div className="min-h-screen bg-[#121212] text-white pb-16">
      <header className="bg-[#1A3656] px-6 py-4 flex flex-wrap items-center justify-between gap-4 sticky top-0 z-20 shadow-md">
        <div>
          <span className="font-bold text-xl tracking-wider">ORBIS</span>
          <span className="ml-3 text-xs bg-white/15 px-2.5 py-1 rounded-full">{data.driveName}</span>
        </div>

        <nav className="flex items-center gap-2" aria-label="Navegação principal">
          <button
            type="button"
            aria-current={tab === 'dashboard' ? 'page' : undefined}
            onClick={() => setTab('dashboard')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm ${FOCUS} ${
              tab === 'dashboard' ? 'bg-[#4FC3F7] text-black font-semibold' : 'bg-white/10 hover:bg-white/15'
            }`}
          >
            <LayoutDashboard size={16} aria-hidden /> Painel
          </button>

          {isAdmin && (
            <button
              type="button"
              aria-current={tab === 'admin' ? 'page' : undefined}
              onClick={() => setTab('admin')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm ${FOCUS} ${
                tab === 'admin' ? 'bg-[#4FC3F7] text-black font-semibold' : 'bg-white/10 hover:bg-white/15'
              }`}
            >
              <Shield size={16} aria-hidden /> Admin
            </button>
          )}

          <button
            type="button"
            onClick={() => signOut(auth)}
            className={`p-2 rounded-xl bg-red-500/20 text-red-300 hover:bg-red-500/30 ${FOCUS}`}
            title="Sair"
            aria-label="Sair"
          >
            <LogOut size={16} />
          </button>
        </nav>
      </header>

      {tab === 'admin' && isAdmin ? (
        <AdminPanel user={user} onDriveUpdated={data.reloadStations} />
      ) : (
        <Dashboard data={data} />
      )}
    </div>
  );
}