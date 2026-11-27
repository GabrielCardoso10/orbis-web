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
  temperatura: number | null;
  umidade: number | null;
  pressao: number | null;
  qualidadeAr: number | null;
  pluviometro: number | null;
  uv: number | null;
  velocidadeVento: number | null;
  temperaturaSolo: number | null;
  umidadeSolo: number | null;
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

const MONTH_NAMES: Record<string, string> = {
  january: '01', jan: '01', janeiro: '01',
  february: '02', feb: '02', fevereiro: '02', fev: '02',
  march: '03', mar: '03', marco: '03', 'março': '03',
  april: '04', apr: '04', abril: '04', abr: '04',
  may: '05', maio: '05', mai: '05',
  june: '06', jun: '06', junho: '06',
  july: '07', jul: '07', julho: '07',
  august: '08', aug: '08', agosto: '08', ago: '08',
  september: '09', sep: '09', sept: '09', setembro: '09', set: '09',
  october: '10', oct: '10', outubro: '10', out: '10',
  november: '11', nov: '11', novembro: '11',
  december: '12', dec: '12', dezembro: '12', dez: '12',
};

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

/**
 * Aceita:
 * - "dd/mm/aaaa hh:mm[:ss]"
 * - "dd/Month/aaaa hh:mm[:ss]" (ex: "27/November/2026 16:52")
 * - "hh:mm[:ss] dd/Month/aaaa" (ex: "16:52 27/November/2026")
 * - "aaaa-mm-dd hh:mm[:ss]"
 */
function parseTimestamp(ts: string): Date | null {
  if (!ts) return null;
  const clean = ts.trim();

  // Caso 1: dd/mm/aaaa hh:mm[:ss] ou dd/Month/aaaa hh:mm[:ss]
  const dmy = clean.match(/^(\d{1,2})\/([A-Za-zÀ-ÿ0-9]+)\/(\d{4})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const rawMonth = dmy[2].toLowerCase();
    const month = /^\d+$/.test(rawMonth) ? rawMonth.padStart(2, '0') : MONTH_NAMES[rawMonth];
    if (!month) return null;
    const time = dmy[4] ? (dmy[4].length === 4 ? `0${dmy[4]}:00` : dmy[4].length === 5 ? `${dmy[4]}:00` : dmy[4]) : '00:00:00';
    const d = new Date(`${dmy[3]}-${month}-${day}T${time}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Caso 2: hh:mm[:ss] dd/Month/aaaa
  const hmdmy = clean.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2})\/([A-Za-zÀ-ÿ0-9]+)\/(\d{4})/);
  if (hmdmy) {
    const day = hmdmy[2].padStart(2, '0');
    const rawMonth = hmdmy[3].toLowerCase();
    const month = /^\d+$/.test(rawMonth) ? rawMonth.padStart(2, '0') : MONTH_NAMES[rawMonth];
    if (!month) return null;
    const rawTime = hmdmy[1];
    const time = rawTime.length === 4 ? `0${rawTime}:00` : rawTime.length === 5 ? `${rawTime}:00` : rawTime;
    const d = new Date(`${hmdmy[4]}-${month}-${day}T${time}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Caso 3: ISO
  const d = new Date(clean.replace(' ', 'T'));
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

      if (list.length > 0) {
        setSelectedStation((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0].id));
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
    const timer = setInterval(() => loadContent(selectedStation), REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [selectedStation, loadContent]);

  const refresh = useCallback(() => {
    if (selectedStation) loadContent(selectedStation);
    else loadStations();
  }, [selectedStation, loadContent, loadStations]);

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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch {
      setError('E-mail ou senha inválidos. Verifique suas credenciais.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#121212] p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-[#1E1E1E] border border-gray-800 rounded-2xl p-8 shadow-2xl space-y-6"
      >
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-12 h-12 rounded-2xl bg-[#01B4E4]/15 border border-[#01B4E4]/30 flex items-center justify-center">
            <Sprout className="w-6 h-6 text-[#4FC3F7]" />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Orbis Agrometeorologia</h1>
          <p className="text-sm text-gray-400">Acesse o painel de monitoramento das estações</p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-300">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-gray-400 mb-1.5">
              E-mail
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="seu@email.com"
              className={`w-full ${INPUT}`}
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-gray-400 mb-1.5">
              Senha
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={`w-full ${INPUT}`}
            />
          </div>
        </div>

        <button type="submit" disabled={submitting} className={`w-full py-3 ${BTN_PRIMARY}`}>
          {submitting ? 'Entrando...' : 'Entrar'}
        </button>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Dashboard principal                                                       */
/* -------------------------------------------------------------------------- */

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
    () => filtered.map((r) => r[selectedSensor]).filter((v): v is number => v != null && Number.isFinite(v)),
    [filtered, selectedSensor]
  );

  const stats = useMemo(() => {
    if (!values.length) return { min: null, max: null, avg: null };
    let min = values[0];
    let max = values[0];
    let sum = 0;
    for (const v of values) {
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    return { min, max, avg: sum / values.length };
  }, [values]);

  const chartData = useMemo(() => {
    const labels = filtered.map((r) =>
      r.date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    );
    const points = filtered.map((r) => {
      const val = r[selectedSensor];
      return val != null && Number.isFinite(val) ? val : null;
    });

    return {
      labels,
      datasets: [
        {
          label: `${meta.label}${meta.unit ? ` (${meta.unit})` : ''}`,
          data: points,
          borderColor: '#01B4E4',
          backgroundColor: 'rgba(1, 180, 228, 0.14)',
          borderWidth: 2,
          pointRadius: points.length > 80 ? 0 : 2.5,
          pointHoverRadius: 5,
          tension: 0.3,
          fill: true,
          spanGaps: true,
        },
      ],
    };
  }, [filtered, selectedSensor, meta]);

  const chartOptions = useMemo<ChartOptions<'line'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1E1E1E',
          borderColor: '#374151',
          borderWidth: 1,
          titleColor: '#9CA3AF',
          bodyColor: '#F9FAFB',
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex ?? 0;
              const item = filtered[idx];
              return item ? item.date.toLocaleString('pt-BR') : '';
            },
            label: (ctx) => `${meta.label}: ${formatValue(ctx.parsed.y, meta)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(255,255,255,0.05)' },
          ticks: { color: '#9CA3AF', maxTicksLimit: 10 },
        },
        y: {
          grid: { color: 'rgba(255,255,255,0.05)' },
          ticks: { color: '#9CA3AF' },
        },
      },
    }),
    [filtered, meta]
  );

  return (
    <div className="space-y-6">
      {/* Barra de controles */}
      <div className="bg-[#1E1E1E] border border-gray-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="station-select" className="block text-[11px] uppercase tracking-wider text-gray-400 mb-1">
              Estação
            </label>
            <select
              id="station-select"
              value={selectedStation}
              onChange={(e) => setSelectedStation(e.target.value)}
              disabled={stations.length === 0}
              className="px-3 py-2 rounded-xl bg-[#121212] border border-gray-700 text-sm text-white min-w-[200px]"
            >
              {stations.length === 0 && <option value="">Nenhuma estação disponível</option>}
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="date-filter" className="block text-[11px] uppercase tracking-wider text-gray-400 mb-1">
              Período
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className={`px-3 py-2 rounded-xl text-sm border transition ${
                  filterMode === '24h'
                    ? 'bg-[#01B4E4]/15 border-[#01B4E4] text-[#4FC3F7] font-medium'
                    : 'bg-[#121212] border-gray-700 text-gray-300 hover:border-gray-600'
                }`}
              >
                Últimas 24h
              </button>
              <input
                id="date-filter"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#121212] border border-gray-700 text-sm text-white"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {lastUpdate && (
            <span className="text-xs text-gray-400">
              Atualizado às {lastUpdate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#121212] hover:bg-gray-800 border border-gray-700 text-sm text-gray-200 disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#4FC3F7]' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-sm text-red-300">{error}</div>
      )}

      {/* Cards de sensores — Atmosfera */}
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Atmosfera & Superfície
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          {AIR_KEYS.map((key) => {
            const item = SENSORS[key];
            const Icon = item.icon;
            const active = selectedSensor === key;
            const val = latest ? latest[key] : null;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedSensor(key)}
                className={`p-3.5 rounded-2xl border text-left transition ${
                  active
                    ? 'bg-[#01B4E4]/15 border-[#01B4E4] shadow-lg shadow-[#01B4E4]/10'
                    : 'bg-[#1E1E1E] border-gray-800 hover:border-gray-700'
                }`}
              >
                <div className="flex items-center justify-between text-gray-400 mb-2">
                  <span className="text-xs font-medium truncate">{item.label}</span>
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#4FC3F7]' : 'text-gray-500'}`} />
                </div>
                <div className="text-lg font-bold text-white tabular-nums">
                  {formatValue(val, item)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cards de sensores — Solo */}
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-3">Solo</h2>
        <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {SOIL_KEYS.map((key) => {
            const item = SENSORS[key];
            const Icon = item.icon;
            const active = selectedSensor === key;
            const val = latest ? latest[key] : null;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedSensor(key)}
                className={`p-3.5 rounded-2xl border text-left transition ${
                  active
                    ? 'bg-[#01B4E4]/15 border-[#01B4E4] shadow-lg shadow-[#01B4E4]/10'
                    : 'bg-[#1E1E1E] border-gray-800 hover:border-gray-700'
                }`}
              >
                <div className="flex items-center justify-between text-gray-400 mb-2">
                  <span className="text-xs font-medium truncate">{item.label}</span>
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#4FC3F7]' : 'text-gray-500'}`} />
                </div>
                <div className="text-lg font-bold text-white tabular-nums">
                  {formatValue(val, item)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Gráfico principal + estatísticas */}
      <div className="bg-[#1E1E1E] border border-gray-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-white">
              Série Temporal — {meta.label}
            </h3>
            <p className="text-xs text-gray-400">
              {filtered.length} leituras registradas no período selecionado
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs">
            <div className="px-3 py-1.5 rounded-xl bg-[#121212] border border-gray-800">
              <span className="text-gray-400 mr-1.5">Mín:</span>
              <span className="font-semibold text-white">{formatValue(stats.min, meta)}</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-[#121212] border border-gray-800">
              <span className="text-gray-400 mr-1.5">Méd:</span>
              <span className="font-semibold text-white">{formatValue(stats.avg, meta)}</span>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-[#121212] border border-gray-800">
              <span className="text-gray-400 mr-1.5">Máx:</span>
              <span className="font-semibold text-white">{formatValue(stats.max, meta)}</span>
            </div>
          </div>
        </div>

        <div className="h-80 w-full">
          {values.length > 0 ? (
            <Line data={chartData} options={chartOptions} />
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-gray-500 border border-dashed border-gray-800 rounded-xl">
              {loading
                ? 'Carregando leituras da estação...'
                : 'Nenhuma leitura válida disponível para este sensor no período.'}
            </div>
          )}
        </div>
      </div>

      {/* Relatórios PDF */}
      {pdfs.length > 0 && (
        <div className="bg-[#1E1E1E] border border-gray-800 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#4FC3F7]" />
            Relatórios & Boletins ({pdfs.length})
          </h3>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {pdfs.map((pdf) => (
              <a
                key={pdf.id}
                href={pdf.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-3 p-3 rounded-xl bg-[#121212] hover:bg-gray-800/80 border border-gray-800 hover:border-gray-700 transition"
              >
                <FileText className="w-5 h-5 text-red-400 shrink-0" />
                <span className="text-sm text-gray-200 truncate">{pdf.name}</span>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Painel Administrativo                                                     */
/* -------------------------------------------------------------------------- */

function AdminPanel({ user, onUsersChanged }: { user: User; onUsersChanged: () => void }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [driveLabel, setDriveLabel] = useState('');
  const [rootFolderId, setRootFolderId] = useState('');
  const [saving, setSaving] = useState(false);

  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [editFolder, setEditFolder] = useState('');
  const [editPassword, setEditPassword] = useState('');

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(user, '/api/admin/users');
      const data = await safeJson(res);
      if (res.ok && Array.isArray(data.users)) setUsers(data.users);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const fetchFolders = useCallback(async () => {
    try {
      const res = await authFetch(user, '/api/admin/drive-folders');
      const data = await safeJson(res);
      if (res.ok && Array.isArray(data.folders)) setFolders(data.folders);
    } catch {
      // Rota opcional
    }
  }, [user]);

  useEffect(() => {
    fetchUsers();
    fetchFolders();
  }, [fetchUsers, fetchFolders]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(user, '/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          password,
          driveLabel: driveLabel.trim() || name.trim(),
          rootFolderId: extractFolderId(rootFolderId),
          role: 'client',
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Erro ao criar cliente.');

      setName('');
      setEmail('');
      setPassword('');
      setDriveLabel('');
      setRootFolderId('');
      setFeedback({ type: 'ok', text: 'Cliente cadastrado com sucesso.' });
      await fetchUsers();
      onUsersChanged();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Falha ao cadastrar cliente.' });
    } finally {
      setSaving(false);
    }
  }

  function startEdit(u: AdminUser) {
    setEditingUid(u.uid);
    setEditName(u.name || '');
    setEditLabel(u.driveLabel || '');
    setEditFolder(u.rootFolderId || '');
    setEditPassword('');
  }

  async function saveEdit(uid: string) {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch(user, '/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid,
          name: editName.trim(),
          driveLabel: editLabel.trim(),
          rootFolderId: extractFolderId(editFolder),
          ...(editPassword.trim().length >= 6 ? { password: editPassword.trim() } : {}),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Erro ao atualizar cliente.');

      setEditingUid(null);
      setFeedback({ type: 'ok', text: 'Cliente atualizado.' });
      await fetchUsers();
      onUsersChanged();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Erro ao salvar edição.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(u: AdminUser) {
    if (!confirm(`Excluir o acesso de ${u.name || u.email}?`)) return;
    setFeedback(null);
    try {
      const res = await authFetch(user, `/api/admin/users?uid=${encodeURIComponent(u.uid)}`, {
        method: 'DELETE',
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Erro ao excluir cliente.');

      setFeedback({ type: 'ok', text: 'Cliente removido.' });
      await fetchUsers();
      onUsersChanged();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Falha ao excluir.' });
    }
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Formulário novo cliente */}
      <form
        onSubmit={handleCreate}
        className="bg-[#1E1E1E] border border-gray-800 rounded-2xl p-6 space-y-4"
      >
        <h2 className="text-base font-semibold text-white flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-[#4FC3F7]" />
          Cadastrar Novo Cliente
        </h2>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <input
            type="text"
            required
            placeholder="Nome do cliente"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={INPUT}
          />
          <input
            type="email"
            required
            placeholder="E-mail de acesso"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT}
          />
          <div className="flex gap-2">
            <input
              type="text"
              required
              minLength={6}
              placeholder="Senha (mín. 6 caracteres)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`w-full ${INPUT}`}
            />
            <button
              type="button"
              onClick={() => setPassword(generatePassword())}
              title="Gerar senha aleatória"
              className="px-3 rounded-xl bg-[#121212] hover:bg-gray-800 border border-gray-700 text-gray-300"
            >
              <Dices className="w-4 h-4" />
            </button>
          </div>
          <input
            type="text"
            placeholder="Rótulo do painel (ex: Fazenda Santa Luzia)"
            value={driveLabel}
            onChange={(e) => setDriveLabel(e.target.value)}
            className={INPUT}
          />
          <input
            type="text"
            required
            placeholder="ID ou URL da pasta no Google Drive"
            value={rootFolderId}
            onChange={(e) => setRootFolderId(e.target.value)}
            className={INPUT}
          />
          {folders.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) setRootFolderId(e.target.value);
              }}
              className={INPUT}
            >
              <option value="">Selecionar pasta compartilhada...</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <button type="submit" disabled={saving} className={`px-5 py-2.5 text-sm ${BTN_PRIMARY}`}>
          {saving ? 'Salvando...' : 'Criar Acesso'}
        </button>
      </form>

      {/* Lista de clientes */}
      <div className="bg-[#1E1E1E] border border-gray-800 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <FolderKanban className="w-5 h-5 text-[#4FC3F7]" />
            Usuários Cadastrados ({users.length})
          </h2>
          {loading && <span className="text-xs text-gray-400">Carregando...</span>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-gray-800 text-gray-400 text-xs uppercase">
                <th className="py-3 px-2">Nome</th>
                <th className="py-3 px-2">E-mail</th>
                <th className="py-3 px-2">Painel</th>
                <th className="py-3 px-2">Pasta Drive (ID)</th>
                <th className="py-3 px-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/70">
              {users.map((u) => {
                const isEditing = editingUid === u.uid;
                return (
                  <tr key={u.uid} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-2 text-white font-medium">
                      {isEditing ? (
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="px-2 py-1 rounded bg-[#121212] border border-gray-700 text-white w-full"
                        />
                      ) : (
                        <>
                          {u.name}{' '}
                          {u.role === 'admin' && (
                            <span className="ml-1.5 px-2 py-0.5 text-[10px] rounded-full bg-[#01B4E4]/20 text-[#4FC3F7]">
                              ADMIN
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-3 px-2 text-gray-300">{u.email}</td>
                    <td className="py-3 px-2 text-gray-300">
                      {isEditing ? (
                        <input
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          className="px-2 py-1 rounded bg-[#121212] border border-gray-700 text-white w-full"
                        />
                      ) : (
                        u.driveLabel || '--'
                      )}
                    </td>
                    <td className="py-3 px-2 font-mono text-xs text-gray-400">
                      {isEditing ? (
                        <div className="space-y-1">
                          <input
                            value={editFolder}
                            onChange={(e) => setEditFolder(e.target.value)}
                            placeholder="ID da pasta"
                            className="px-2 py-1 rounded bg-[#121212] border border-gray-700 text-white w-full"
                          />
                          <input
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                            placeholder="Nova senha (opcional)"
                            className="px-2 py-1 rounded bg-[#121212] border border-gray-700 text-white w-full"
                          />
                        </div>
                      ) : (
                        u.rootFolderId || '--'
                      )}
                    </td>
                    <td className="py-3 px-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => saveEdit(u.uid)}
                              disabled={saving}
                              className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                              title="Salvar"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUid(null)}
                              className="p-1.5 rounded-lg bg-gray-700/50 text-gray-300 hover:bg-gray-700"
                              title="Cancelar"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(u)}
                              className="p-1.5 rounded-lg hover:bg-gray-800 text-gray-400 hover:text-white"
                              title="Editar"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            {u.uid !== user.uid && (
                              <button
                                type="button"
                                onClick={() => handleDelete(u)}
                                className="p-1.5 rounded-lg hover:bg-red-500/20 text-gray-400 hover:text-red-300"
                                title="Excluir"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Aplicação raiz                                                            */
/* -------------------------------------------------------------------------- */

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [tab, setTab] = useState<'dashboard' | 'admin'>('dashboard');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
          setProfile(snap.exists() ? (snap.data() as UserProfile) : {});
        } catch {
          setProfile({});
        }
      } else {
        setProfile(null);
        setTab('dashboard');
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const stationData = useStationData(user);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#121212] text-gray-400 text-sm">
        Inicializando Orbis...
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  const isAdmin = profile?.role?.trim().toLowerCase() === 'admin';

  return (
    <div className="min-h-screen bg-[#121212] text-gray-100">
      <header className="border-b border-gray-800 bg-[#1E1E1E]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#01B4E4]/15 border border-[#01B4E4]/30 flex items-center justify-center">
              <Sprout className="w-5 h-5 text-[#4FC3F7]" />
            </div>
            <div>
              <span className="font-bold text-white tracking-tight">{stationData.driveName}</span>
              <span className="hidden sm:inline text-xs text-gray-400 ml-2">
                Telemetria Agrometeorológica
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <nav className="flex items-center bg-[#121212] p-1 rounded-xl border border-gray-800 mr-2">
                <button
                  type="button"
                  onClick={() => setTab('dashboard')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    tab === 'dashboard'
                      ? 'bg-[#01B4E4] text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  Painel
                </button>
                <button
                  type="button"
                  onClick={() => setTab('admin')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    tab === 'admin'
                      ? 'bg-[#01B4E4] text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  Admin
                </button>
              </nav>
            )}

            <button
              type="button"
              onClick={() => signOut(auth)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#121212] hover:bg-gray-800 border border-gray-800 text-xs text-gray-300 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {tab === 'admin' && isAdmin ? (
          <AdminPanel user={user} onUsersChanged={stationData.reloadStations} />
        ) : (
          <Dashboard data={stationData} />
        )}
      </main>
    </div>
  );
}