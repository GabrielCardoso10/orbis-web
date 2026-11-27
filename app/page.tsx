'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Tooltip,
  Filler,
  ChartOptions,
} from 'chart.js';
import { Line, Bar } from 'react-chartjs-2';
import {
  Thermometer,
  Droplets,
  Gauge,
  Wind,
  Sun,
  CloudRain,
  Sprout,
  Mountain,
  BatteryCharging,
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
  Plus,
  Dices,
  Eye,
  EyeOff,
  TrendingUp,
  TrendingDown,
  Minus,
  MapPin,
  BarChart3,
  LineChart,
  type LucideIcon,
} from 'lucide-react';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Filler);

/* -------------------------------------------------------------------------- */
/*  Tipos e constantes                                                        */
/* -------------------------------------------------------------------------- */

interface StationReading {
  timestamp: string;
  temperatura: number | null;
  umidade: number | null;
  temperaturaSolo: number | null;
  pluviometro: number | null;
  pressao: number | null;
  altitude: number | null;
  uv: number | null;
  bateria: number | null;
  velocidadeVento: number | null;
}

type SensorKey = keyof Omit<StationReading, 'timestamp'>;
type ParsedReading = StationReading & { date: Date };
type RangeKey = '24h' | '7d';

interface SensorMeta {
  label: string;
  unit: string;
  group: 'air' | 'soil' | 'system';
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
  altitude: { label: 'Altitude', unit: 'm', group: 'air', icon: Mountain, decimals: 0 },
  uv: { label: 'Índice UV', unit: '', group: 'air', icon: Sun, decimals: 1 },
  pluviometro: { label: 'Chuva', unit: 'mm/dia', group: 'air', icon: CloudRain, decimals: 1 },
  velocidadeVento: { label: 'Vento', unit: 'm/s', group: 'air', icon: Wind, decimals: 1 },
  temperaturaSolo: { label: 'Temp. Solo', unit: '°C', group: 'soil', icon: Sprout, decimals: 1 },
  bateria: { label: 'Bateria', unit: 'V', group: 'system', icon: BatteryCharging, decimals: 2 },
};

const SENSOR_KEYS = Object.keys(SENSORS) as SensorKey[];
const AIR_KEYS = SENSOR_KEYS.filter((k) => SENSORS[k].group === 'air');
const SOIL_AND_SYS_KEYS = SENSOR_KEYS.filter((k) => SENSORS[k].group === 'soil' || SENSORS[k].group === 'system');

const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const STALE_AFTER_MIN = 90;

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

/* -------------------------------------------------------------------------- */
/*  Identidade visual Orbis (roxo/violeta sobre preto)                         */
/* -------------------------------------------------------------------------- */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA] focus-visible:ring-offset-2 focus-visible:ring-offset-[#07050D]';
const SURFACE = 'bg-[#110D1B] border border-[#272038] rounded-2xl';
const FIELD = 'bg-[#07050D] border border-[#2E2646] text-white placeholder:text-gray-500 hover:border-[#4A3B78] transition';
const INPUT = `p-3 rounded-xl ${FIELD} ${FOCUS}`;
const BTN_PRIMARY = `rounded-xl bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] hover:from-[#9B73F8] hover:to-[#7C3AED] disabled:opacity-60 disabled:cursor-not-allowed font-semibold text-white shadow-lg shadow-[#7C3AED]/20 transition ${FOCUS}`;
const BTN_GHOST = `inline-flex items-center gap-2 rounded-xl bg-[#07050D] hover:bg-[#1A1429] border border-[#2E2646] hover:border-[#4A3B78] text-gray-200 disabled:opacity-50 transition ${FOCUS}`;
const LABEL = 'block text-xs font-medium text-gray-400 mb-1.5';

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

function parseTimestamp(ts: string): Date | null {
  if (!ts) return null;
  const clean = ts.trim();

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

  const d = new Date(clean.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toDateKey(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatDateKeyLabel(dateKey: string) {
  const [y, m, d] = dateKey.split('-');
  return y && m && d ? `${d}/${m}` : dateKey;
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

function timeAgo(date: Date) {
  const min = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (min < 1) return 'agora mesmo';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  return `há ${Math.floor(h / 24)} d`;
}

function extractSingleFolderId(input: string): string {
  const part = input.trim();
  if (!part) return '';
  const m = part.match(/folders\/([a-zA-Z0-9_-]+)/) ?? part.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : part;
}

function parseFolderList(input?: string): string[] {
  if (!input) return [];
  const unique = new Set<string>();
  for (const raw of input.split(/[\s,;]+/)) {
    const id = extractSingleFolderId(raw);
    if (id) unique.add(id);
  }
  return Array.from(unique);
}

function generatePassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

/* -------------------------------------------------------------------------- */
/*  Marca                                                                     */
/* -------------------------------------------------------------------------- */

function OrbisLogo({ className = 'h-10', priority = false }: { className?: string; priority?: boolean }) {
  return (
    <Image
      src="/orbis-logo.png"
      alt="Orbis"
      width={1085}
      height={297}
      priority={priority}
      className={`w-auto select-none ${className}`}
    />
  );
}

function OrbisMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <Image
      src="/orbis-icon-tile.png"
      alt="Orbis"
      width={424}
      height={401}
      className={`object-contain select-none ${className}`}
    />
  );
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
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch {
      setError('E-mail ou senha inválidos. Confira os dados e tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-[#07050D] p-4 overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 h-[480px] w-[720px] rounded-full bg-[#7C3AED]/20 blur-[120px]"
      />
      <form
        onSubmit={handleSubmit}
        className="relative w-full max-w-md bg-[#110D1B]/90 backdrop-blur border border-[#272038] rounded-3xl p-8 shadow-2xl shadow-black/60 space-y-7"
      >
        <div className="flex flex-col items-center text-center gap-4">
          <OrbisLogo className="h-14" priority />
          <div>
            <h1 className="text-lg font-semibold text-white tracking-tight">Agrometeorologia</h1>
            <p className="text-sm text-gray-400 mt-1">Entre para acompanhar suas estações em tempo real.</p>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-300">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label htmlFor="login-email" className={LABEL}>
              E-mail
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="seu@email.com"
              className={`w-full ${INPUT}`}
            />
          </div>

          <div>
            <label htmlFor="login-password" className={LABEL}>
              Senha
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={`w-full pr-12 ${INPUT}`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                className={`absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg text-gray-400 hover:text-white ${FOCUS}`}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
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
/*  Cartão de sensor                                                          */
/* -------------------------------------------------------------------------- */

function SensorCard({
  sensorKey,
  value,
  delta,
  active,
  loading,
  onSelect,
}: {
  sensorKey: SensorKey;
  value: number | null;
  delta: number | null;
  active: boolean;
  loading: boolean;
  onSelect: (k: SensorKey) => void;
}) {
  const item = SENSORS[sensorKey];
  const Icon = item.icon;
  const threshold = Math.pow(10, -item.decimals) / 2;
  const TrendIcon = delta == null || Math.abs(delta) < threshold ? Minus : delta > 0 ? TrendingUp : TrendingDown;

  return (
    <button
      type="button"
      onClick={() => onSelect(sensorKey)}
      aria-pressed={active}
      title={`Ver gráfico de ${item.label}`}
      className={`group p-3.5 rounded-2xl border text-left transition ${FOCUS} ${
        active
          ? 'bg-[#7C3AED]/15 border-[#8B5CF6] shadow-lg shadow-[#7C3AED]/15'
          : 'bg-[#110D1B] border-[#272038] hover:border-[#4A3B78] hover:bg-[#161024]'
      }`}
    >
      <div className="flex items-center justify-between mb-2">
        <span className={`text-xs font-medium truncate ${active ? 'text-[#C4B5FD]' : 'text-gray-400'}`}>{item.label}</span>
        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#A78BFA]' : 'text-gray-500 group-hover:text-gray-300'}`} />
      </div>
      {loading && value == null ? (
        <div className="h-7 w-20 rounded-md bg-[#272038] animate-pulse" />
      ) : (
        <div className="flex items-end justify-between gap-2">
          <span className="text-lg font-bold text-white tabular-nums">{formatValue(value, item)}</span>
          <TrendIcon
            aria-hidden
            className={`w-4 h-4 mb-0.5 shrink-0 ${
              TrendIcon === Minus ? 'text-gray-600' : active ? 'text-[#C4B5FD]' : 'text-gray-400'
            }`}
          />
        </div>
      )}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*  Dashboard principal                                                       */
/* -------------------------------------------------------------------------- */

function Dashboard({ data }: { data: ReturnType<typeof useStationData> }) {
  const { stations, selectedStation, setSelectedStation, readings, pdfs, loading, error, lastUpdate, refresh } = data;

  const [selectedSensor, setSelectedSensor] = useState<SensorKey>('temperatura');
  const [selectedDate, setSelectedDate] = useState('');
  const [range, setRange] = useState<RangeKey>('24h');
  const [chartType, setChartType] = useState<'line' | 'bar'>('line');
  const filterMode: RangeKey | 'day' = selectedDate ? 'day' : range;

  const handleSelectSensor = useCallback((key: SensorKey) => {
    setSelectedSensor(key);
    setChartType(key === 'pluviometro' ? 'bar' : 'line');
  }, []);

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
    const span = filterMode === '7d' || selectedSensor === 'pluviometro' ? 7 : 1;
    const cutoff = parsed[parsed.length - 1].date.getTime() - span * 24 * 60 * 60 * 1000;
    return parsed.filter((r) => r.date.getTime() >= cutoff);
  }, [parsed, filterMode, selectedDate, selectedSensor]);

  const meta = SENSORS[selectedSensor];
  const latestOverall = parsed.length ? parsed[parsed.length - 1] : null;
  const stale = latestOverall ? (Date.now() - latestOverall.date.getTime()) / 60000 > STALE_AFTER_MIN : false;

  const dailyRain = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of parsed) {
      const v = r.pluviometro;
      if (v == null || !Number.isFinite(v)) continue;
      const key = toDateKey(r.date);
      map.set(key, (map.get(key) ?? 0) + v);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, total]) => ({ dateKey, total }));
  }, [parsed]);

  const trends = useMemo(() => {
    const out = {} as Record<SensorKey, { value: number | null; delta: number | null }>;
    for (const key of SENSOR_KEYS) {
      if (key === 'pluviometro') {
        const lastDay = dailyRain.length ? dailyRain[dailyRain.length - 1] : null;
        const prevDay = dailyRain.length > 1 ? dailyRain[dailyRain.length - 2] : null;
        out[key] = {
          value: lastDay ? lastDay.total : null,
          delta: lastDay && prevDay ? lastDay.total - prevDay.total : null,
        };
        continue;
      }

      let value: number | null = null;
      let delta: number | null = null;
      for (let i = filtered.length - 1; i >= 0; i--) {
        const v = filtered[i][key];
        if (v == null || !Number.isFinite(v)) continue;
        if (value == null) {
          value = v;
        } else {
          delta = value - v;
          break;
        }
      }
      out[key] = { value, delta };
    }
    return out;
  }, [filtered, dailyRain]);

  const series = useMemo(() => {
    if (selectedSensor === 'pluviometro') {
      const visibleDays =
        filterMode === 'day'
          ? dailyRain.filter((d) => d.dateKey === selectedDate)
          : dailyRain.slice(-7);
      return visibleDays.map((d) => ({
        label: formatDateKeyLabel(d.dateKey),
        tooltipTitle: `${formatDateKeyLabel(d.dateKey)}/${d.dateKey.slice(0, 4)} (Acumulado diário)`,
        value: d.total as number | null,
      }));
    }

    const showDate = filterMode === '7d';
    return filtered.map((r) => {
      const val = r[selectedSensor];
      return {
        label: showDate
          ? r.date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
          : r.date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
        tooltipTitle: r.date.toLocaleString('pt-BR'),
        value: val != null && Number.isFinite(val) ? val : null,
      };
    });
  }, [selectedSensor, dailyRain, filterMode, selectedDate, filtered]);

  const values = useMemo(
    () => series.map((s) => s.value).filter((v): v is number => v != null && Number.isFinite(v)),
    [series]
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
    const labels = series.map((s) => s.label);
    const points = series.map((s) => s.value);

    return {
      labels,
      datasets: [
        {
          label: `${meta.label}${meta.unit ? ` (${meta.unit})` : ''}`,
          data: points,
          borderColor: '#8B5CF6',
          backgroundColor:
            chartType === 'bar'
              ? 'rgba(139, 92, 246, 0.72)'
              : (ctx: { chart: ChartJS }) => {
                  const { ctx: c, chartArea } = ctx.chart;
                  if (!chartArea) return 'rgba(124, 58, 237, 0.15)';
                  const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                  g.addColorStop(0, 'rgba(139, 92, 246, 0.38)');
                  g.addColorStop(1, 'rgba(139, 92, 246, 0)');
                  return g;
                },
          hoverBackgroundColor: '#A78BFA',
          borderRadius: chartType === 'bar' ? 8 : 0,
          maxBarThickness: 42,
          borderWidth: chartType === 'bar' ? 1 : 2,
          pointRadius: points.length > 80 ? 0 : 2.5,
          pointHoverRadius: 5,
          pointBackgroundColor: '#C4B5FD',
          pointBorderColor: '#07050D',
          tension: 0.3,
          fill: chartType === 'line',
          spanGaps: true,
        },
      ],
    };
  }, [series, meta, chartType]);

  const chartOptions = useMemo<ChartOptions<any>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#110D1B',
          borderColor: '#4A3B78',
          borderWidth: 1,
          padding: 10,
          titleColor: '#A78BFA',
          bodyColor: '#F9FAFB',
          displayColors: false,
          callbacks: {
            title: (items: any[]) => {
              const idx = items[0]?.dataIndex ?? 0;
              return series[idx]?.tooltipTitle ?? '';
            },
            label: (ctx: any) => `${meta.label}: ${formatValue(ctx.parsed.y, meta)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(167,139,250,0.06)' },
          ticks: { color: '#9CA3AF', maxTicksLimit: 10, maxRotation: 0 },
        },
        y: {
          beginAtZero: selectedSensor === 'pluviometro',
          grid: { color: 'rgba(167,139,250,0.06)' },
          ticks: { color: '#9CA3AF' },
        },
      },
    }),
    [series, meta, selectedSensor]
  );

  const stationName = stations.find((s) => s.id === selectedStation)?.name;
  const periodLabel =
    selectedSensor === 'pluviometro'
      ? filterMode === 'day'
        ? 'no dia selecionado (acumulado)'
        : 'nos últimos dias (acumulado diário)'
      : filterMode === 'day'
      ? 'no dia selecionado'
      : filterMode === '7d'
      ? 'nos últimos 7 dias'
      : 'nas últimas 24 horas';

  const segment = (on: boolean) =>
    `px-3 py-1.5 rounded-lg text-sm transition ${FOCUS} ${
      on ? 'bg-[#7C3AED] text-white font-medium shadow' : 'text-gray-300 hover:text-white hover:bg-white/5'
    }`;

  if (stations.length === 0 && !loading && !error) {
    return (
      <div className={`${SURFACE} p-10 text-center space-y-3`}>
        <div className="mx-auto w-14 h-14 rounded-2xl bg-[#7C3AED]/15 border border-[#7C3AED]/30 flex items-center justify-center">
          <MapPin className="w-6 h-6 text-[#A78BFA]" />
        </div>
        <h2 className="text-lg font-semibold text-white">Nenhuma estação disponível</h2>
        <p className="text-sm text-gray-400 max-w-md mx-auto">
          Sua conta ainda não tem estações vinculadas. Fale com o administrador da Orbis para liberar o acesso.
        </p>
        <button type="button" onClick={refresh} className={`${BTN_GHOST} px-4 py-2 text-sm`}>
          <RefreshCw className="w-4 h-4" />
          Verificar novamente
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Barra de controles */}
      <div className={`${SURFACE} p-4 flex flex-wrap items-end justify-between gap-4`}>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor="station-select" className="block text-xs font-medium text-gray-400 mb-1.5">
              Estação {stations.length > 1 ? `(${stations.length} disponíveis)` : ''}
            </label>
            <select
              id="station-select"
              value={selectedStation}
              onChange={(e) => setSelectedStation(e.target.value)}
              disabled={stations.length === 0}
              className={`px-3 py-2 rounded-xl text-sm min-w-[220px] ${FIELD} ${FOCUS}`}
            >
              {stations.length === 0 && <option value="">Carregando...</option>}
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-xs font-medium text-gray-400 mb-1.5">Período</span>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Período rápido" className="flex p-1 rounded-xl bg-[#07050D] border border-[#2E2646]">
                <button
                  type="button"
                  aria-pressed={filterMode === '24h'}
                  onClick={() => {
                    setRange('24h');
                    setSelectedDate('');
                  }}
                  className={segment(filterMode === '24h')}
                >
                  24 horas
                </button>
                <button
                  type="button"
                  aria-pressed={filterMode === '7d'}
                  onClick={() => {
                    setRange('7d');
                    setSelectedDate('');
                  }}
                  className={segment(filterMode === '7d')}
                >
                  7 dias
                </button>
              </div>
              <input
                id="date-filter"
                type="date"
                aria-label="Filtrar por dia"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className={`px-3 py-2 rounded-xl text-sm [color-scheme:dark] ${FIELD} ${FOCUS} ${
                  filterMode === 'day' ? '!border-[#8B5CF6]' : ''
                }`}
              />
              {filterMode === 'day' && (
                <button
                  type="button"
                  onClick={() => setSelectedDate('')}
                  className={`${BTN_GHOST} px-2.5 py-2 text-xs`}
                  aria-label="Limpar filtro de dia"
                >
                  <X className="w-3.5 h-3.5" />
                  Limpar dia
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="text-right text-xs leading-tight" aria-live="polite">
            {latestOverall && (
              <div className="flex items-center justify-end gap-1.5">
                <span
                  className={`h-2 w-2 rounded-full ${
                    stale ? 'bg-amber-400' : 'bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/70'
                  }`}
                />
                <span className={stale ? 'text-amber-300' : 'text-gray-200'}>
                  {stale ? 'Sem leituras recentes' : 'Estação ativa'}
                </span>
              </div>
            )}
            <span className="text-gray-500">
              {latestOverall ? `Última leitura ${timeAgo(latestOverall.date)}` : ''}
              {lastUpdate && !latestOverall
                ? `Atualizado às ${lastUpdate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                : ''}
            </span>
          </div>
          <button type="button" onClick={refresh} disabled={loading} className={`${BTN_GHOST} px-3.5 py-2 text-sm`}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#A78BFA]' : ''}`} />
            {loading ? 'Atualizando' : 'Atualizar'}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-sm text-red-300 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button type="button" onClick={refresh} className="shrink-0 underline underline-offset-2 hover:text-red-200">
            Tentar de novo
          </button>
        </div>
      )}

      {/* Cards de sensores — Atmosfera */}
      <section aria-labelledby="sec-air">
        <h2 id="sec-air" className="text-sm font-semibold text-gray-300 mb-3">
          Atmosfera e superfície
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {AIR_KEYS.map((key) => (
            <SensorCard
              key={key}
              sensorKey={key}
              value={trends[key].value}
              delta={trends[key].delta}
              active={selectedSensor === key}
              loading={loading}
              onSelect={handleSelectSensor}
            />
          ))}
        </div>
      </section>

      {/* Cards de sensores — Solo & Estação */}
      <section aria-labelledby="sec-soil">
        <h2 id="sec-soil" className="text-sm font-semibold text-gray-300 mb-3">
          Solo e estação
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {SOIL_AND_SYS_KEYS.map((key) => (
            <SensorCard
              key={key}
              sensorKey={key}
              value={trends[key].value}
              delta={trends[key].delta}
              active={selectedSensor === key}
              loading={loading}
              onSelect={handleSelectSensor}
            />
          ))}
        </div>
      </section>

      {/* Gráfico principal + estatísticas */}
      <section className={`${SURFACE} p-5 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-white">{meta.label}</h3>
            <p className="text-xs text-gray-400">
              {stationName ? `${stationName} · ` : ''}
              {series.length} {selectedSensor === 'pluviometro' ? 'dias' : 'leituras'} {periodLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div role="group" aria-label="Tipo de gráfico" className="flex p-1 rounded-xl bg-[#07050D] border border-[#272038]">
              <button
                type="button"
                aria-pressed={chartType === 'bar'}
                onClick={() => setChartType('bar')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg transition ${FOCUS} ${
                  chartType === 'bar' ? 'bg-[#7C3AED] text-white font-medium' : 'text-gray-400 hover:text-white'
                }`}
                title="Exibir em barras"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Barras
              </button>
              <button
                type="button"
                aria-pressed={chartType === 'line'}
                onClick={() => setChartType('line')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg transition ${FOCUS} ${
                  chartType === 'line' ? 'bg-[#7C3AED] text-white font-medium' : 'text-gray-400 hover:text-white'
                }`}
                title="Exibir em linha"
              >
                <LineChart className="w-3.5 h-3.5" />
                Linha
              </button>
            </div>

            {(
              [
                ['Mínima', stats.min],
                ['Média', stats.avg],
                ['Máxima', stats.max],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="px-3 py-1.5 rounded-xl bg-[#07050D] border border-[#272038]">
                <span className="text-gray-400 mr-1.5">{label}</span>
                <span className="font-semibold text-white tabular-nums">{formatValue(v, meta)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="h-72 sm:h-80 w-full">
          {values.length > 0 ? (
            chartType === 'bar' ? (
              <Bar data={chartData} options={chartOptions} />
            ) : (
              <Line data={chartData} options={chartOptions} />
            )
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-1 text-sm text-gray-400 border border-dashed border-[#272038] rounded-xl text-center px-4">
              {loading ? (
                <span className="animate-pulse">Carregando leituras da estação...</span>
              ) : (
                <>
                  <span>Sem leituras de {meta.label.toLowerCase()} {periodLabel}.</span>
                  <span className="text-xs text-gray-500">Experimente outro período ou outro sensor.</span>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Relatórios PDF */}
      {pdfs.length > 0 && (
        <section className={`${SURFACE} p-5 space-y-3`}>
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#A78BFA]" />
            Relatórios e boletins ({pdfs.length})
          </h3>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {pdfs.map((pdf) => (
              <a
                key={pdf.id}
                href={pdf.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                title={pdf.name}
                className={`flex items-center gap-3 p-3 rounded-xl bg-[#07050D] hover:bg-[#1A1429] border border-[#272038] hover:border-[#4A3B78] transition ${FOCUS}`}
              >
                <FileText className="w-5 h-5 text-[#A78BFA] shrink-0" />
                <span className="text-sm text-gray-200 truncate">{pdf.name}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Seletor visual de múltiplas estações (Admin)                              */
/* -------------------------------------------------------------------------- */

function StationFoldersEditor({
  stationIds,
  onChange,
  availableFolders,
  compact = false,
}: {
  stationIds: string[];
  onChange: (nextIds: string[]) => void;
  availableFolders: DriveFolder[];
  compact?: boolean;
}) {
  const [draft, setDraft] = useState('');

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of availableFolders) map.set(f.id, f.name);
    return map;
  }, [availableFolders]);

  function addFromInput() {
    const parsed = parseFolderList(draft);
    if (parsed.length === 0) return;
    const next = Array.from(new Set([...stationIds, ...parsed]));
    onChange(next);
    setDraft('');
  }

  function addById(id: string) {
    if (!id) return;
    if (!stationIds.includes(id)) {
      onChange([...stationIds, id]);
    }
  }

  function removeId(id: string) {
    onChange(stationIds.filter((item) => item !== id));
  }

  return (
    <div className="space-y-2.5">
      {/* Lista de estações já vinculadas em formato de chips */}
      {stationIds.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {stationIds.map((id, index) => {
            const friendlyName = folderNameMap.get(id);
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#7C3AED]/15 border border-[#7C3AED]/40 text-xs text-[#E9D5FF]"
                title={`ID: ${id}`}
              >
                <MapPin className="w-3 h-3 text-[#A78BFA] shrink-0" />
                <span className="font-medium">
                  {friendlyName || `Estação ${index + 1}`}
                </span>
                <span className="font-mono text-[10px] text-gray-400">
                  ({id.slice(0, 6)}…)
                </span>
                <button
                  type="button"
                  onClick={() => removeId(id)}
                  aria-label={`Remover estação ${friendlyName || id}`}
                  className="ml-0.5 p-0.5 rounded hover:bg-red-500/30 text-gray-300 hover:text-red-200 transition"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-gray-500">Nenhuma estação vinculada ainda.</p>
      )}

      {/* Barra para adicionar nova estação por URL/ID ou seletor */}
      <div className={`flex ${compact ? 'flex-col' : 'flex-col sm:flex-row'} gap-2`}>
        <div className="flex flex-1 gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addFromInput();
              }
            }}
            placeholder="Cole o ID ou link da pasta da estação..."
            className={`w-full ${compact ? `px-2.5 py-1.5 rounded-lg text-xs ${FIELD} ${FOCUS}` : INPUT}`}
          />
          <button
            type="button"
            onClick={addFromInput}
            disabled={!draft.trim()}
            className={`inline-flex items-center gap-1 shrink-0 ${
              compact ? 'px-2.5 py-1.5 rounded-lg text-xs' : 'px-3.5 py-2.5 text-xs'
            } bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-40 text-white font-medium transition ${FOCUS}`}
          >
            <Plus className="w-3.5 h-3.5" />
            Adicionar
          </button>
        </div>

        {availableFolders.length > 0 && (
          <select
            value=""
            aria-label="Escolher pasta do Drive"
            onChange={(e) => {
              if (e.target.value) addById(e.target.value);
            }}
            className={compact ? `px-2.5 py-1.5 rounded-lg text-xs ${FIELD} ${FOCUS}` : INPUT}
          >
            <option value="">+ Selecionar pasta compartilhada...</option>
            {availableFolders
              .filter((f) => !stationIds.includes(f.id))
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        )}
      </div>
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
  const [stationIds, setStationIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [editStationIds, setEditStationIds] = useState<string[]>([]);
  const [editPassword, setEditPassword] = useState('');

  const cellInput = `px-2 py-1 rounded-lg w-full text-white ${FIELD} ${FOCUS}`;

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  useEffect(() => {
    if (!feedback || feedback.type === 'err') return;
    const t = setTimeout(() => setFeedback(null), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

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
    if (stationIds.length === 0) {
      setFeedback({ type: 'err', text: 'Adicione pelo menos uma estação (pasta do Drive) para o cliente.' });
      return;
    }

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
          rootFolderId: stationIds.join(', '),
          role: 'client',
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Erro ao criar cliente.');

      setName('');
      setEmail('');
      setPassword('');
      setDriveLabel('');
      setStationIds([]);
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
    setEditStationIds(parseFolderList(u.rootFolderId));
    setEditPassword('');
  }

  async function saveEdit(uid: string) {
    if (editStationIds.length === 0) {
      setFeedback({ type: 'err', text: 'Mantenha pelo menos uma estação vinculada ao cliente.' });
      return;
    }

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
          rootFolderId: editStationIds.join(', '),
          ...(editPassword.trim().length >= 6 ? { password: editPassword.trim() } : {}),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error(data.error || 'Erro ao atualizar cliente.');

      setEditingUid(null);
      setFeedback({ type: 'ok', text: 'Cliente e estações atualizados.' });
      await fetchUsers();
      onUsersChanged();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'Erro ao salvar edição.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(u: AdminUser) {
    if (!confirm(`Excluir o acesso de ${u.name || u.email}? Essa ação não pode ser desfeita.`)) return;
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
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} aria-label="Fechar aviso" className={`p-1 rounded ${FOCUS}`}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Formulário novo cliente */}
      <form onSubmit={handleCreate} className={`${SURFACE} p-6 space-y-5`}>
        <h2 className="text-base font-semibold text-white flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-[#A78BFA]" />
          Cadastrar novo cliente
        </h2>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className={LABEL}>Nome do cliente</label>
            <input
              type="text"
              required
              placeholder="Ex: Maurício Bolzam"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`w-full ${INPUT}`}
            />
          </div>
          <div>
            <label className={LABEL}>E-mail de acesso</label>
            <input
              type="email"
              required
              placeholder="cliente@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`w-full ${INPUT}`}
            />
          </div>
          <div>
            <label className={LABEL}>Senha</label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                minLength={6}
                placeholder="Mín. 6 caracteres"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={`w-full ${INPUT}`}
              />
              <button
                type="button"
                onClick={() => setPassword(generatePassword())}
                title="Gerar senha aleatória"
                aria-label="Gerar senha aleatória"
                className={`${BTN_GHOST} px-3`}
              >
                <Dices className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div>
            <label className={LABEL}>Rótulo do painel</label>
            <input
              type="text"
              placeholder="Ex: Fazenda Santa Luzia"
              value={driveLabel}
              onChange={(e) => setDriveLabel(e.target.value)}
              className={`w-full ${INPUT}`}
            />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[#07050D]/70 border border-[#272038] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-gray-300">
              Estações vinculadas ({stationIds.length})
            </span>
            <span className="text-[11px] text-gray-500">
              Adicione quantas pastas/estações este cliente poderá visualizar
            </span>
          </div>
          <StationFoldersEditor
            stationIds={stationIds}
            onChange={setStationIds}
            availableFolders={folders}
          />
        </div>

        <button type="submit" disabled={saving} className={`px-5 py-2.5 text-sm ${BTN_PRIMARY}`}>
          {saving ? 'Salvando...' : 'Criar acesso'}
        </button>
      </form>

      {/* Lista de clientes */}
      <div className={`${SURFACE} p-6 space-y-4`}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <FolderKanban className="w-5 h-5 text-[#A78BFA]" />
            Usuários cadastrados ({users.length})
          </h2>
          {loading && <span className="text-xs text-gray-400 animate-pulse">Carregando...</span>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#272038] text-gray-400 text-xs">
                <th className="py-3 px-2 font-medium">Nome</th>
                <th className="py-3 px-2 font-medium">E-mail</th>
                <th className="py-3 px-2 font-medium">Painel</th>
                <th className="py-3 px-2 font-medium">Estações vinculadas</th>
                <th className="py-3 px-2 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#272038]/70">
              {users.length === 0 && !loading && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-gray-500">
                    Nenhum usuário cadastrado ainda.
                  </td>
                </tr>
              )}
              {users.map((u) => {
                const isEditing = editingUid === u.uid;
                const userStations = parseFolderList(u.rootFolderId);

                return (
                  <tr key={u.uid} className="hover:bg-[#7C3AED]/[0.05] transition align-top">
                    <td className="py-3.5 px-2 text-white font-medium">
                      {isEditing ? (
                        <input
                          aria-label="Nome"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className={cellInput}
                        />
                      ) : (
                        <>
                          {u.name}{' '}
                          {u.role === 'admin' && (
                            <span className="ml-1.5 px-2 py-0.5 text-[10px] rounded-full bg-[#7C3AED]/25 text-[#C4B5FD]">
                              Admin
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-3.5 px-2 text-gray-300">{u.email}</td>
                    <td className="py-3.5 px-2 text-gray-300">
                      {isEditing ? (
                        <input
                          aria-label="Rótulo do painel"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          className={cellInput}
                        />
                      ) : (
                        u.driveLabel || '--'
                      )}
                    </td>
                    <td className="py-3.5 px-2">
                      {isEditing ? (
                        <div className="space-y-2 min-w-[260px]">
                          <StationFoldersEditor
                            stationIds={editStationIds}
                            onChange={setEditStationIds}
                            availableFolders={folders}
                            compact
                          />
                          <input
                            aria-label="Nova senha"
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                            placeholder="Nova senha (opcional)"
                            className={cellInput}
                          />
                        </div>
                      ) : userStations.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {userStations.map((id, idx) => {
                            const label = folderNameMap.get(id);
                            return (
                              <span
                                key={id}
                                title={`ID: ${id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#7C3AED]/15 border border-[#7C3AED]/30 text-xs text-[#E9D5FF]"
                              >
                                <MapPin className="w-3 h-3 text-[#A78BFA]" />
                                {label || `Estação ${idx + 1}`}
                                <span className="font-mono text-[10px] text-gray-400">
                                  ({id.slice(0, 6)}…)
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="text-xs text-gray-500">--</span>
                      )}
                    </td>
                    <td className="py-3.5 px-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => saveEdit(u.uid)}
                              disabled={saving}
                              className={`p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 ${FOCUS}`}
                              title="Salvar"
                              aria-label="Salvar"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUid(null)}
                              className={`p-1.5 rounded-lg bg-gray-700/50 text-gray-300 hover:bg-gray-700 ${FOCUS}`}
                              title="Cancelar"
                              aria-label="Cancelar"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(u)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[#7C3AED]/20 text-xs text-gray-300 hover:text-white ${FOCUS}`}
                              title="Editar cliente e estações"
                              aria-label={`Editar ${u.name || u.email}`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Editar
                            </button>
                            {u.uid !== user.uid && (
                              <button
                                type="button"
                                onClick={() => handleDelete(u)}
                                className={`p-1.5 rounded-lg hover:bg-red-500/20 text-gray-400 hover:text-red-300 ${FOCUS}`}
                                title="Excluir"
                                aria-label={`Excluir ${u.name || u.email}`}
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
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[#07050D] text-gray-400 text-sm">
        <OrbisLogo className="h-12 animate-pulse" priority />
        <span>Carregando seu painel...</span>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  const isAdmin = profile?.role?.trim().toLowerCase() === 'admin';
  const tabClass = (on: boolean) =>
    `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${FOCUS} ${
      on ? 'bg-[#7C3AED] text-white shadow' : 'text-gray-400 hover:text-white'
    }`;

  return (
    <div className="min-h-screen bg-[#07050D] text-gray-100">
      <header className="border-b border-[#272038] bg-[#0D0915]/85 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <OrbisLogo className="h-8 hidden sm:block" priority />
            <OrbisMark className="h-9 w-9 sm:hidden" />
            <div className="hidden sm:block h-6 w-px bg-[#272038]" />
            <div className="min-w-0 leading-tight">
              <span className="block font-semibold text-white truncate">{stationData.driveName}</span>
              <span className="hidden sm:block text-xs text-gray-400">Telemetria agrometeorológica</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <nav aria-label="Seções" className="flex items-center bg-[#07050D] p-1 rounded-xl border border-[#272038] mr-1">
                <button
                  type="button"
                  aria-current={tab === 'dashboard' ? 'page' : undefined}
                  onClick={() => setTab('dashboard')}
                  className={tabClass(tab === 'dashboard')}
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  Painel
                </button>
                <button
                  type="button"
                  aria-current={tab === 'admin' ? 'page' : undefined}
                  onClick={() => setTab('admin')}
                  className={tabClass(tab === 'admin')}
                >
                  <Shield className="w-3.5 h-3.5" />
                  Admin
                </button>
              </nav>
            )}

            <button
              type="button"
              onClick={() => signOut(auth)}
              title={user.email ?? 'Sair'}
              className={`${BTN_GHOST} px-3 py-2 text-xs`}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sair</span>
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

      <footer className="max-w-7xl mx-auto px-4 sm:px-6 pb-8 text-center text-xs text-gray-600">
        Orbis Agrometeorologia · dados atualizados automaticamente a cada 5 minutos
      </footer>
    </div>
  );
}