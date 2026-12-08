import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  Database,
  LogIn,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sun,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { AnaliseIaTab } from './components/AnaliseIaTab';
import { EquipesTab } from './components/EquipesTab';
import { GmgTab } from './components/GmgTab';
import { IncidentesAnaliseTab } from './components/IncidentesAnaliseTab';
import { IncidentesSidebarFilters } from './components/IncidentesSidebarFilters';
import { IncidentesSlaTab } from './components/IncidentesSlaTab';
import { IncidentesTab } from './components/IncidentesTab';
import { SourcesCloudDrawer } from './components/SourcesCloudDrawer';
import { auth, signInWithGoogle, signOutUser, testConnection } from './firebase';
import { useIncidentesFilters } from './hooks/useIncidentesFilters';
import {
  ensureUserWorkspace,
  getBaseSourceHash,
  getLegacyPersonalWorkspaceId,
  isOperatorAdminEmail,
  loadDatasetRowsFromCloud,
  makeEditedSourceHash,
  readDatasetMetaFromCloud,
  saveDatasetToCloud,
  SHARED_WORKSPACE_ID,
  subscribeWorkspaceCloudState,
  updateDatasetRowInCloud,
  updateWorkspaceAutoSync,
} from './services/cloudSync';
import {
  clearCachedDataset,
  getCachedDataset,
  LOCAL_ACTIVE_SCOPE,
  setCachedDataset,
} from './services/datasetCache';
import type {
  DatasetKey,
  DatasetMetaDoc,
  DatasetRowMap,
  EquipeRecord,
  GmgRecord,
  IncidenteRecord,
  SourceManifestItem,
  SourceType,
  SyncLogItem,
} from './types/operations';
import { base64ToUint8Array, parseDatasetBytes } from './utils/parsers';

interface LocalDatasetState<K extends DatasetKey> {
  headers: string[];
  rows: DatasetRowMap[K][];
  hash: string;
  fileName: string;
  sourceType?: SourceType;
  externalUrl?: string;
  savedAtMs?: number;
  pendingCloudUpload?: boolean;
}

type AllDatasetsState = {
  equipes: LocalDatasetState<'equipes'>;
  incidentes: LocalDatasetState<'incidentes'>;
  gmg: LocalDatasetState<'gmg'>;
};

const EMPTY_DATASETS: AllDatasetsState = {
  equipes: { headers: [], rows: [], hash: '', fileName: '' },
  incidentes: { headers: [], rows: [], hash: '', fileName: '' },
  gmg: { headers: [], rows: [], hash: '', fileName: '' },
};

const LEGACY_CLEARED_EQUIPES_HASH =
  '605e29090bfa72c989e3300a9e550275b9799c5ec0adf10af3aff5710e983d07';

const LEGACY_BUNDLED_GMG_HASHES = new Set([
  '92e8dd0b018f2bedac50a62cc661426456ad12f646bf350be09b37d116e92fd7',
  '337307bf8e7cb929715de832e00c8ad8c4776a1b2e4711992c2957738b11183e',
]);

type AppTabKey = DatasetKey | 'incidentes_analise' | 'incidentes_sla' | 'analise_ia';

const TABS: {
  key: AppTabKey;
  label: string;
  shortDesc: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    key: 'equipes',
    label: 'Equipes',
    shortDesc: 'Efetivo, veículos, GMG e Genesys',
    icon: Users,
  },
  {
    key: 'incidentes',
    label: 'Incidentes',
    shortDesc: 'SLA, volumetria e prazos TEL',
    icon: AlertTriangle,
  },
  {
    key: 'incidentes_analise',
    label: 'Incidentes análise',
    shortDesc: 'Eventos abertos por horário',
    icon: BarChart3,
  },
  {
    key: 'incidentes_sla',
    label: 'Incidentes SLA',
    shortDesc: 'Horário × Perda SLA × CM × Alarme',
    icon: ShieldAlert,
  },
  {
    key: 'gmg',
    label: "GMG's",
    shortDesc: 'Geradores, alarmística e OS',
    icon: Zap,
  },
  {
    key: 'analise_ia',
    label: 'Análise IA',
    shortDesc: 'Diagnóstico de falhas e solução',
    icon: Cpu,
  },
];

function extractCloudErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      return parsed.error;
    }
  } catch {
    // Plain string error
  }
  return raw;
}

function isQuotaExceededError(err: unknown): boolean {
  const msg = extractCloudErrorText(err).toLowerCase();
  return (
    msg.includes('quota limit exceeded') ||
    msg.includes('quota exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('free daily read units')
  );
}

function formatCloudErrorMessage(err: unknown, fallback: string): string {
  if (isQuotaExceededError(err)) {
    return 'Cota diária gratuita de leituras na nuvem atingida neste projeto Firebase. Os dados locais continuam ativos; a sincronização em nuvem será retomada após a renovação diária da cota.';
  }
  const extracted = extractCloudErrorText(err);
  return extracted || fallback;
}

async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function persistLatestToServer<K extends DatasetKey>(
  key: K,
  payload: {
    fileName: string;
    hash: string;
    sourceType: SourceType;
    externalUrl?: string;
    headers: string[];
    rows: DatasetRowMap[K][];
    savedAtMs: number;
  }
): Promise<void> {
  try {
    await fetch(`/api/sources/latest/${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: payload.fileName,
        hash: payload.hash,
        sourceType: payload.sourceType,
        externalUrl: payload.externalUrl || '',
        headers: payload.headers,
        rows: payload.rows,
        savedAtMs: payload.savedAtMs,
      }),
    });
  } catch (err) {
    console.warn(`Could not persist latest snapshot on server (${key}):`, err);
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTabKey>('equipes');
  const [datasets, setDatasets] = useState<AllDatasetsState>(EMPTY_DATASETS);
  const [manifest, setManifest] = useState<Partial<Record<DatasetKey, SourceManifestItem>>>({});
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('vco_theme') === 'dark';
  });
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const localTimeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Horário local';
    } catch {
      return 'Horário local';
    }
  }, []);

  const formatters = useMemo(
    () => ({
      dateLong: new Intl.DateTimeFormat('pt-BR', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }),
      dateShort: new Intl.DateTimeFormat('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }),
      time: new Intl.DateTimeFormat('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }),
    }),
    []
  );

  const localDateLong = formatters.dateLong.format(now);
  const localDateShort = formatters.dateShort.format(now);
  const localTimeText = formatters.time.format(now);

  // Auth & Cloud State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [workspaceName, setWorkspaceName] = useState('Operação VIVO MT-MS / VCO');
  const [autoSync, setAutoSync] = useState(true);
  const [cloudMetas, setCloudMetas] = useState<Partial<Record<DatasetKey, DatasetMetaDoc>>>({});
  const [cloudMetasLoaded, setCloudMetasLoaded] = useState(false);
  const [syncLogs, setSyncLogs] = useState<SyncLogItem[]>([]);
  const [syncingKey, setSyncingKey] = useState<DatasetKey | 'all' | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  const hydratedCloudSigRef = useRef<Partial<Record<DatasetKey, string>>>({});
  const reconcilingKeysRef = useRef<Set<DatasetKey>>(new Set());
  const reconcileFailedKeysRef = useRef<Set<DatasetKey>>(new Set());
  const quotaBlockedRef = useRef(false);
  const workspaceOwnerIdRef = useRef<string | null>(null);
  const autoSyncRef = useRef(true);
  autoSyncRef.current = true;
  const userRef = useRef(user);
  userRef.current = user;
  const workspaceIdRef = useRef(workspaceId);
  workspaceIdRef.current = workspaceId;
  const datasetsRef = useRef(datasets);
  datasetsRef.current = datasets;
  const cloudMetasRef = useRef(cloudMetas);
  cloudMetasRef.current = cloudMetas;
  const manifestRef = useRef(manifest);
  manifestRef.current = manifest;

  const cloudMetasLoadedRef = useRef(cloudMetasLoaded);
  cloudMetasLoadedRef.current = cloudMetasLoaded;

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('vco_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('vco_theme', 'light');
    }
  }, [darkMode]);

  const fetchSingleSourceFromServer = useCallback(async <K extends DatasetKey>(key: K) => {
    const res = await fetch(`/api/sources/file/${key}`);
    if (!res.ok) {
      throw new Error(`Falha ao carregar arquivo fonte de ${key}`);
    }
    const json = (await res.json()) as {
      key: K;
      fileName: string;
      hash: string;
      mtimeMs?: number;
      contentBase64: string;
    };
    const bytes = base64ToUint8Array(json.contentBase64);
    const parsed = parseDatasetBytes(key, bytes);
    return {
      headers: parsed.headers,
      rows: parsed.rows,
      hash: json.hash,
      fileName: json.fileName,
      sourceType: 'local_file',
      savedAtMs: json.mtimeMs || 0,
    } satisfies LocalDatasetState<K>;
  }, []);

  const loadAllLocalSources = useCallback(async () => {
    setLoadingLocal(true);
    try {
      const [manifestRes, latestRes, eq, inc, gmg, cEq, cInc, cGmg] = await Promise.all([
        fetch('/api/sources/manifest').then((r) => r.json()),
        fetch('/api/sources/latest')
          .then((r) => (r.ok ? r.json() : { latest: {} }))
          .catch(() => ({ latest: {} })),
        fetchSingleSourceFromServer('equipes'),
        fetchSingleSourceFromServer('incidentes'),
        fetchSingleSourceFromServer('gmg'),
        getCachedDataset(LOCAL_ACTIVE_SCOPE, 'equipes'),
        getCachedDataset(LOCAL_ACTIVE_SCOPE, 'incidentes'),
        getCachedDataset(LOCAL_ACTIVE_SCOPE, 'gmg'),
      ]);
      const manifestSources = manifestRes?.sources as
        | Partial<Record<DatasetKey, SourceManifestItem>>
        | undefined;
      if (manifestSources) {
        setManifest(manifestSources);
      }

      const serverLatestMap = (latestRes?.latest || {}) as Partial<
        Record<
          DatasetKey,
          {
            key: DatasetKey;
            fileName: string;
            hash: string;
            sourceType: SourceType;
            externalUrl?: string;
            headers: string[];
            rows: unknown[];
            rowCount: number;
            savedAtMs: number;
          }
        >
      >;

      const pickRestoredOrServer = <K extends DatasetKey>(
        key: K,
        serverState: LocalDatasetState<K>,
        cached: Awaited<ReturnType<typeof getCachedDataset<K>>>
      ): LocalDatasetState<K> => {
        const bundledMtime = manifestSources?.[key]?.mtimeMs || serverState.savedAtMs || 0;
        const latestSnap = serverLatestMap[key];
        const validServerLatest =
          latestSnap &&
          Array.isArray(latestSnap.rows) &&
          latestSnap.rows.length > 0 &&
          latestSnap.hash !== LEGACY_CLEARED_EQUIPES_HASH &&
          latestSnap.savedAtMs >= bundledMtime
            ? ({
                headers: latestSnap.headers?.length ? latestSnap.headers : serverState.headers,
                rows: latestSnap.rows as DatasetRowMap[K][],
                hash: latestSnap.hash,
                fileName: latestSnap.fileName || serverState.fileName,
                sourceType: latestSnap.sourceType || 'upload',
                externalUrl: latestSnap.externalUrl || '',
                savedAtMs: latestSnap.savedAtMs,
                pendingCloudUpload: latestSnap.sourceType !== 'local_file',
              } satisfies LocalDatasetState<K>)
            : null;

        let validCached: LocalDatasetState<K> | null = null;
        if (cached && Array.isArray(cached.rows) && cached.rows.length > 0) {
          if (
            (key === 'equipes' &&
              getBaseSourceHash(cached.sourceHash) === LEGACY_CLEARED_EQUIPES_HASH) ||
            (key === 'gmg' && LEGACY_BUNDLED_GMG_HASHES.has(getBaseSourceHash(cached.sourceHash)))
          ) {
            void clearCachedDataset(LOCAL_ACTIVE_SCOPE, key);
          } else {
            const isUserImportOrUrl =
              cached.sourceType === 'upload' || cached.sourceType === 'external_url';
            const isPendingUpload = Boolean(cached.pendingCloudUpload);
            const isEditedSameServerFile =
              cached.sourceHash.includes(':edited:') &&
              getBaseSourceHash(cached.sourceHash) === serverState.hash;

            if (isUserImportOrUrl || isPendingUpload || isEditedSameServerFile) {
              validCached = {
                headers: cached.headers?.length ? cached.headers : serverState.headers,
                rows: cached.rows,
                hash: cached.sourceHash,
                fileName: cached.fileName || serverState.fileName,
                sourceType: cached.sourceType || 'upload',
                externalUrl: cached.externalUrl,
                savedAtMs: cached.cachedAt || 0,
                pendingCloudUpload: Boolean(cached.pendingCloudUpload),
              };
            }
          }
        }

        if (validServerLatest && validCached) {
          if ((validCached.savedAtMs || 0) > (validServerLatest.savedAtMs || 0)) {
            void persistLatestToServer(key, {
              fileName: validCached.fileName,
              hash: validCached.hash,
              sourceType: validCached.sourceType || 'upload',
              externalUrl: validCached.externalUrl,
              headers: validCached.headers,
              rows: validCached.rows,
              savedAtMs: validCached.savedAtMs || Date.now(),
            });
            return validCached;
          }
          void setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
            sourceHash: validServerLatest.hash,
            sourceType: validServerLatest.sourceType,
            externalUrl: validServerLatest.externalUrl,
            pendingCloudUpload: Boolean(validServerLatest.pendingCloudUpload),
            rowCount: validServerLatest.rows.length,
            fileName: validServerLatest.fileName,
            headers: validServerLatest.headers,
            rows: validServerLatest.rows,
            cachedAt: validServerLatest.savedAtMs || Date.now(),
          });
          return validServerLatest;
        }

        if (validServerLatest) {
          void setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
            sourceHash: validServerLatest.hash,
            sourceType: validServerLatest.sourceType,
            externalUrl: validServerLatest.externalUrl,
            pendingCloudUpload: Boolean(validServerLatest.pendingCloudUpload),
            rowCount: validServerLatest.rows.length,
            fileName: validServerLatest.fileName,
            headers: validServerLatest.headers,
            rows: validServerLatest.rows,
            cachedAt: validServerLatest.savedAtMs || Date.now(),
          });
          return validServerLatest;
        }

        if (validCached) {
          void persistLatestToServer(key, {
            fileName: validCached.fileName,
            hash: validCached.hash,
            sourceType: validCached.sourceType || 'upload',
            externalUrl: validCached.externalUrl,
            headers: validCached.headers,
            rows: validCached.rows,
            savedAtMs: validCached.savedAtMs || Date.now(),
          });
          return validCached;
        }

        return serverState;
      };

      setDatasets({
        equipes: pickRestoredOrServer('equipes', eq, cEq),
        incidentes: pickRestoredOrServer('incidentes', inc, cInc),
        gmg: pickRestoredOrServer('gmg', gmg, cGmg),
      });
    } catch (err) {
      showToast(
        'err',
        err instanceof Error ? err.message : 'Erro ao carregar arquivos de origem.'
      );
    } finally {
      setLoadingLocal(false);
    }
  }, [fetchSingleSourceFromServer, showToast]);

  // Boot connection test & initial file load
  useEffect(() => {
    testConnection();
    loadAllLocalSources();
  }, [loadAllLocalSources]);

  // Real-time Server-Sent Events watcher for disk changes and cross-device uploads
  useEffect(() => {
    const es = new EventSource('/api/sources/stream');
    es.addEventListener('manifest', async (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as {
          type: string;
          changedKeys: DatasetKey[];
          hash?: string;
          savedAtMs?: number;
          sources: Partial<Record<DatasetKey, SourceManifestItem>>;
        };
        if (data.sources) {
          setManifest(data.sources);
        }

        if (data.type === 'latest_updated' && Array.isArray(data.changedKeys)) {
          const res = await fetch('/api/sources/latest');
          if (!res.ok) return;
          const latestJson = (await res.json()) as {
            latest?: Partial<
              Record<
                DatasetKey,
                {
                  fileName: string;
                  hash: string;
                  sourceType: SourceType;
                  externalUrl?: string;
                  headers: string[];
                  rows: unknown[];
                  savedAtMs: number;
                }
              >
            >;
          };
          for (const key of data.changedKeys) {
            const snap = latestJson.latest?.[key];
            const current = datasetsRef.current[key];
            if (
              !snap ||
              !Array.isArray(snap.rows) ||
              snap.rows.length === 0 ||
              snap.hash === current.hash ||
              (snap.savedAtMs || 0) <= (current.savedAtMs || 0)
            ) {
              continue;
            }
            setDatasets((prev) => ({
              ...prev,
              [key]: {
                headers: snap.headers?.length ? snap.headers : prev[key].headers,
                rows: snap.rows as DatasetRowMap[typeof key][],
                hash: snap.hash,
                fileName: snap.fileName,
                sourceType: snap.sourceType || 'upload',
                externalUrl: snap.externalUrl || '',
                savedAtMs: snap.savedAtMs,
                pendingCloudUpload: false,
              },
            }));
            await setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
              sourceHash: snap.hash,
              sourceType: snap.sourceType || 'upload',
              externalUrl: snap.externalUrl || '',
              pendingCloudUpload: false,
              rowCount: snap.rows.length,
              fileName: snap.fileName,
              headers: snap.headers,
              rows: snap.rows as DatasetRowMap[typeof key][],
              cachedAt: snap.savedAtMs || Date.now(),
            });
            showToast('ok', `Base ${key.toUpperCase()} atualizada com o envio mais recente.`);
          }
          return;
        }

        if (data.type === 'sources_changed' && Array.isArray(data.changedKeys)) {
          const savedToCloudKeys: DatasetKey[] = [];
          const localOnlyKeys: DatasetKey[] = [];

          for (const key of data.changedKeys) {
            if (datasetsRef.current[key].sourceType === 'upload') {
              continue;
            }
            const updated = await fetchSingleSourceFromServer(key);
            const nowMs = Date.now();
            setDatasets((prev) => ({
              ...prev,
              [key]: { ...updated, savedAtMs: nowMs, pendingCloudUpload: false },
            }));
            await setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
              sourceHash: updated.hash,
              sourceType: 'local_file',
              pendingCloudUpload: false,
              rowCount: updated.rows.length,
              fileName: updated.fileName,
              headers: updated.headers,
              rows: updated.rows,
              cachedAt: nowMs,
            });

            const activeUser = userRef.current;
            const wsId = workspaceIdRef.current;
            const ownerId = workspaceOwnerIdRef.current || activeUser?.uid || '';
            if (activeUser && activeUser.emailVerified && wsId && autoSyncRef.current) {
              try {
                await saveDatasetToCloud({
                  workspaceId: wsId,
                  ownerId,
                  datasetKey: key,
                  rows: updated.rows,
                  headers: updated.headers,
                  sourceName: updated.fileName,
                  sourceType: 'local_file',
                  sourceHash: updated.hash,
                  action: 'auto_sync',
                  summary: `Atualização automática detectada no arquivo ${updated.fileName}`,
                  knownMeta: cloudMetasLoadedRef.current
                    ? (cloudMetasRef.current[key] ?? null)
                    : undefined,
                });
                savedToCloudKeys.push(key);
              } catch (saveErr) {
                console.error(`SSE cloud save error (${key}):`, saveErr);
                showToast(
                  'err',
                  `Arquivo ${key.toUpperCase()} alterado, mas houve falha ao salvar na nuvem: ${
                    saveErr instanceof Error ? saveErr.message : 'erro inesperado'
                  }`
                );
              }
            } else {
              localOnlyKeys.push(key);
            }
          }

          if (savedToCloudKeys.length > 0) {
            showToast(
              'ok',
              `Arquivo alterado (${savedToCloudKeys.join(', ')}) atualizado e salvo na nuvem.`
            );
          } else if (localOnlyKeys.length > 0) {
            showToast(
              'ok',
              `Arquivo de origem alterado (${localOnlyKeys.join(', ')}). Painel atualizado localmente.`
            );
          }
        }
      } catch (err) {
        console.error('SSE manifest handler error:', err);
      }
    });

    return () => {
      es.close();
    };
  }, [fetchSingleSourceFromServer, showToast]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      hydratedCloudSigRef.current = {};
      reconcilingKeysRef.current.clear();
      reconcileFailedKeysRef.current.clear();
      quotaBlockedRef.current = false;
      setCloudMetasLoaded(false);

      if (!nextUser || !nextUser.emailVerified) {
        setWorkspaceId(null);
        workspaceOwnerIdRef.current = null;
        setCloudMetas({});
        setSyncLogs([]);
        return;
      }

      try {
        const ws = await ensureUserWorkspace(nextUser);
        setWorkspaceId(ws.id);
        workspaceOwnerIdRef.current = ws.ownerId;
        setWorkspaceName(ws.name);
        setAutoSync(true);
      } catch (err) {
        console.error('ensureUserWorkspace error:', err);
        if (isQuotaExceededError(err)) {
          quotaBlockedRef.current = true;
        }
        showToast(
          'err',
          formatCloudErrorMessage(err, 'Não foi possível inicializar o workspace em nuvem.')
        );
      }
    });

    return () => unsub();
  }, [showToast]);

  // Firestore real-time listeners (strictly gated on authReady + verified user)
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !workspaceId) return;

    const unsub = subscribeWorkspaceCloudState(
      workspaceId,
      user.uid,
      user.email,
      (ws) => {
        if (ws) {
          workspaceOwnerIdRef.current = ws.ownerId;
          setWorkspaceName(ws.name);
          setAutoSync(true);
        }
      },
      (metas) => {
        setCloudMetas(metas);
        setCloudMetasLoaded(true);
      },
      (logs) => {
        setSyncLogs(logs);
      }
    );

    return () => unsub();
  }, [authReady, user, workspaceId]);

  // Reconcile local/server active sources vs Cloud Firestore state in real time across devices
  useEffect(() => {
    if (
      loadingLocal ||
      !authReady ||
      !user ||
      !user.emailVerified ||
      !workspaceId ||
      !cloudMetasLoaded
    ) {
      return;
    }

    const keys: DatasetKey[] = ['equipes', 'incidentes', 'gmg'];
    const effectiveOwnerId = workspaceOwnerIdRef.current || user.uid;

    const reconcile = async () => {
      for (const key of keys) {
        if (quotaBlockedRef.current) {
          break;
        }
        if (reconcilingKeysRef.current.has(key) || reconcileFailedKeysRef.current.has(key)) {
          continue;
        }

        const localData = datasetsRef.current[key];
        if (!localData.hash) continue;

        const cloudMeta = cloudMetas[key];
        const cloudSig = cloudMeta
          ? `${cloudMeta.sourceHash}|${cloudMeta.updatedAtMs || 0}`
          : 'none';
        if (hydratedCloudSigRef.current[key] === cloudSig && !localData.pendingCloudUpload) {
          continue;
        }

        reconcilingKeysRef.current.add(key);

        try {
          const localSavedAt = localData.savedAtMs || 0;
          const cloudUpdatedAt = cloudMeta?.updatedAtMs || 0;
          const bundledMtime = manifestRef.current[key]?.mtimeMs || 0;

          if (!cloudMeta) {
            // Check legacy per-user workspace once when shared workspace does not have this key yet
            let sourceRows = localData.rows;
            let sourceHeaders = localData.headers;
            let sourceName = localData.fileName;
            let sourceType: SourceType = localData.sourceType || 'local_file';
            let sourceHash = localData.hash;
            let externalUrl = localData.externalUrl || '';

            if (
              isOperatorAdminEmail(user.email) &&
              workspaceId === SHARED_WORKSPACE_ID &&
              sourceType === 'local_file'
            ) {
              const legacyWsId = getLegacyPersonalWorkspaceId(user.uid);
              if (legacyWsId !== workspaceId) {
                try {
                  const legacyMeta = await readDatasetMetaFromCloud(legacyWsId, key);
                  if (
                    legacyMeta &&
                    (legacyMeta.sourceType === 'upload' ||
                      legacyMeta.sourceType === 'external_url' ||
                      legacyMeta.sourceHash.includes(':edited:'))
                  ) {
                    const legacyRows = await loadDatasetRowsFromCloud(
                      legacyWsId,
                      user.uid,
                      key,
                      legacyMeta.chunkCount
                    );
                    if (legacyMeta.rowCount === 0 || legacyRows.length > 0) {
                      sourceRows = legacyRows as typeof localData.rows;
                      sourceHeaders = legacyMeta.headers?.length
                        ? legacyMeta.headers
                        : sourceHeaders;
                      sourceName = legacyMeta.sourceName || sourceName;
                      sourceType = legacyMeta.sourceType;
                      sourceHash = legacyMeta.sourceHash;
                      externalUrl = legacyMeta.externalUrl || '';
                    }
                  }
                } catch {
                  // Ignore if legacy workspace does not exist
                }
              }
            }

            setSyncingKey(key);
            await saveDatasetToCloud({
              workspaceId,
              ownerId: effectiveOwnerId,
              datasetKey: key,
              rows: sourceRows,
              headers: sourceHeaders,
              sourceName,
              sourceType,
              sourceHash,
              externalUrl,
              action: sourceType === 'upload' ? 'manual_upload' : 'auto_sync',
              summary: `Carga em nuvem compartilhada: ${sourceName}`,
              knownMeta: null,
            });
            const nowMs = Date.now();
            setDatasets((prev) => ({
              ...prev,
              [key]: {
                headers: sourceHeaders,
                rows: sourceRows,
                hash: sourceHash,
                fileName: sourceName,
                sourceType,
                externalUrl,
                savedAtMs: nowMs,
                pendingCloudUpload: false,
              },
            }));
            const syncedEntry = {
              sourceHash,
              sourceType,
              externalUrl,
              pendingCloudUpload: false,
              rowCount: sourceRows.length,
              fileName: sourceName,
              headers: sourceHeaders,
              rows: sourceRows,
              cachedAt: nowMs,
            };
            await Promise.all([
              setCachedDataset(workspaceId, key, syncedEntry),
              setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedEntry),
            ]);
            if (sourceType !== 'local_file') {
              void persistLatestToServer(key, {
                fileName: sourceName,
                hash: sourceHash,
                sourceType,
                externalUrl,
                headers: sourceHeaders,
                rows: sourceRows,
                savedAtMs: nowMs,
              });
            }
            hydratedCloudSigRef.current[key] = cloudSig;
          } else if (
            ((key === ('equipes' as DatasetKey) &&
              getBaseSourceHash(cloudMeta.sourceHash) === LEGACY_CLEARED_EQUIPES_HASH) ||
              (key === ('gmg' as DatasetKey) &&
                LEGACY_BUNDLED_GMG_HASHES.has(getBaseSourceHash(cloudMeta.sourceHash)))) &&
            localData.sourceType !== 'upload' &&
            localData.sourceType !== 'external_url'
          ) {
            setSyncingKey(key);
            await saveDatasetToCloud({
              workspaceId,
              ownerId: effectiveOwnerId,
              datasetKey: key,
              rows: localData.rows,
              headers: localData.headers,
              sourceName: localData.fileName,
              sourceType: 'local_file',
              sourceHash: localData.hash,
              action: 'auto_sync',
              summary: `Base original limpa: ${localData.fileName}`,
              knownMeta: cloudMeta,
            });
            const nowMs = Date.now();
            await Promise.all([
              setCachedDataset(workspaceId, key, {
                sourceHash: localData.hash,
                sourceType: 'local_file',
                pendingCloudUpload: false,
                rowCount: localData.rows.length,
                fileName: localData.fileName,
                headers: localData.headers,
                rows: localData.rows,
                cachedAt: nowMs,
              }),
              setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
                sourceHash: localData.hash,
                sourceType: 'local_file',
                pendingCloudUpload: false,
                rowCount: localData.rows.length,
                fileName: localData.fileName,
                headers: localData.headers,
                rows: localData.rows,
                cachedAt: nowMs,
              }),
            ]);
            hydratedCloudSigRef.current[key] = cloudSig;
          } else if (
            (localData.pendingCloudUpload &&
              (localSavedAt >= cloudUpdatedAt || cloudUpdatedAt === 0)) ||
            (localData.sourceType !== 'local_file' &&
              cloudMeta.sourceHash !== localData.hash &&
              localSavedAt > cloudUpdatedAt + 2000)
          ) {
            setSyncingKey(key);
            const uploadSourceType: SourceType = localData.sourceType || 'upload';
            await saveDatasetToCloud({
              workspaceId,
              ownerId: effectiveOwnerId,
              datasetKey: key,
              rows: localData.rows,
              headers: localData.headers,
              sourceName: localData.fileName,
              sourceType: uploadSourceType,
              sourceHash: localData.hash,
              externalUrl: localData.externalUrl || '',
              action: uploadSourceType === 'external_url' ? 'url_sync' : 'manual_upload',
              summary: `Planilha salva na nuvem: ${localData.fileName}`,
              knownMeta: cloudMeta,
            });
            const nowMs = Date.now();
            const syncedEntry = {
              sourceHash: localData.hash,
              sourceType: uploadSourceType,
              externalUrl: localData.externalUrl,
              pendingCloudUpload: false,
              rowCount: localData.rows.length,
              fileName: localData.fileName,
              headers: localData.headers,
              rows: localData.rows,
              cachedAt: nowMs,
            };
            await Promise.all([
              setCachedDataset(workspaceId, key, syncedEntry),
              setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedEntry),
            ]);
            setDatasets((prev) => ({
              ...prev,
              [key]: { ...prev[key], savedAtMs: nowMs, pendingCloudUpload: false },
            }));
            hydratedCloudSigRef.current[key] = cloudSig;
          } else if (
            cloudMeta.sourceType === 'local_file' &&
            localData.sourceType !== 'upload' &&
            localData.sourceType !== 'external_url' &&
            getBaseSourceHash(cloudMeta.sourceHash) !== localData.hash &&
            bundledMtime > cloudUpdatedAt
          ) {
            setSyncingKey(key);
            await saveDatasetToCloud({
              workspaceId,
              ownerId: effectiveOwnerId,
              datasetKey: key,
              rows: localData.rows,
              headers: localData.headers,
              sourceName: localData.fileName,
              sourceType: 'local_file',
              sourceHash: localData.hash,
              action: 'auto_sync',
              summary: `Arquivo alterado sincronizado na nuvem: ${localData.fileName}`,
              knownMeta: cloudMeta,
            });
            await setCachedDataset(workspaceId, key, {
              sourceHash: localData.hash,
              sourceType: 'local_file',
              pendingCloudUpload: false,
              rowCount: localData.rows.length,
              fileName: localData.fileName,
              headers: localData.headers,
              rows: localData.rows,
              cachedAt: Date.now(),
            });
            hydratedCloudSigRef.current[key] = cloudSig;
          } else if (
            cloudMeta.sourceHash === localData.hash &&
            cloudMeta.rowCount === localData.rows.length
          ) {
            setDatasets((prev) =>
              prev[key].pendingCloudUpload
                ? { ...prev, [key]: { ...prev[key], pendingCloudUpload: false } }
                : prev
            );
            void setCachedDataset(workspaceId, key, {
              sourceHash: cloudMeta.sourceHash,
              sourceType: cloudMeta.sourceType,
              externalUrl: cloudMeta.externalUrl,
              pendingCloudUpload: false,
              rowCount: localData.rows.length,
              fileName: localData.fileName,
              headers: localData.headers,
              rows: localData.rows,
              cachedAt: cloudUpdatedAt || Date.now(),
            });
            if (cloudMeta.sourceType !== 'local_file') {
              void persistLatestToServer(key, {
                fileName: cloudMeta.sourceName || localData.fileName,
                hash: cloudMeta.sourceHash,
                sourceType: cloudMeta.sourceType,
                externalUrl: cloudMeta.externalUrl,
                headers: localData.headers,
                rows: localData.rows,
                savedAtMs: cloudUpdatedAt || Date.now(),
              });
            }
            hydratedCloudSigRef.current[key] = cloudSig;
          } else {
            // Cloud Firestore has a newer/different dataset: pull and propagate to local & server latest snapshot
            const cached = await getCachedDataset(workspaceId, key);
            if (
              cached &&
              cached.sourceHash === cloudMeta.sourceHash &&
              cached.rowCount === cloudMeta.rowCount &&
              (cloudMeta.rowCount === 0 || cached.rows.length > 0)
            ) {
              const resolvedHeaders = cloudMeta.headers || cached.headers || localData.headers;
              const resolvedName = cloudMeta.sourceName || cached.fileName;
              const savedAtMs = cloudUpdatedAt || Date.now();
              setDatasets((prev) => ({
                ...prev,
                [key]: {
                  headers: resolvedHeaders || prev[key].headers,
                  rows: cached.rows,
                  hash: cloudMeta.sourceHash,
                  fileName: resolvedName,
                  sourceType: cloudMeta.sourceType,
                  externalUrl: cloudMeta.externalUrl,
                  savedAtMs,
                  pendingCloudUpload: false,
                },
              }));
              void setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
                sourceHash: cloudMeta.sourceHash,
                sourceType: cloudMeta.sourceType,
                externalUrl: cloudMeta.externalUrl,
                pendingCloudUpload: false,
                rowCount: cached.rows.length,
                fileName: resolvedName,
                headers: resolvedHeaders,
                rows: cached.rows,
                cachedAt: savedAtMs,
              });
              if (cloudMeta.sourceType !== 'local_file' || cloudMeta.sourceHash.includes(':edited:')) {
                void persistLatestToServer(key, {
                  fileName: resolvedName,
                  hash: cloudMeta.sourceHash,
                  sourceType: cloudMeta.sourceType,
                  externalUrl: cloudMeta.externalUrl,
                  headers: resolvedHeaders,
                  rows: cached.rows,
                  savedAtMs,
                });
              }
            } else {
              const cloudRows = await loadDatasetRowsFromCloud(
                workspaceId,
                effectiveOwnerId,
                key,
                cloudMeta.chunkCount
              );
              if (cloudMeta.rowCount === 0 || cloudRows.length > 0) {
                const resolvedHeaders = cloudMeta.headers || localData.headers;
                const savedAtMs = cloudUpdatedAt || Date.now();
                setDatasets((prev) => ({
                  ...prev,
                  [key]: {
                    headers: resolvedHeaders || prev[key].headers,
                    rows: cloudRows,
                    hash: cloudMeta.sourceHash,
                    fileName: cloudMeta.sourceName,
                    sourceType: cloudMeta.sourceType,
                    externalUrl: cloudMeta.externalUrl,
                    savedAtMs,
                    pendingCloudUpload: false,
                  },
                }));
                const cachePayload = {
                  sourceHash: cloudMeta.sourceHash,
                  sourceType: cloudMeta.sourceType,
                  externalUrl: cloudMeta.externalUrl,
                  pendingCloudUpload: false,
                  rowCount: cloudRows.length,
                  fileName: cloudMeta.sourceName,
                  headers: resolvedHeaders,
                  rows: cloudRows,
                  cachedAt: savedAtMs,
                };
                await Promise.all([
                  setCachedDataset(workspaceId, key, cachePayload),
                  setCachedDataset(LOCAL_ACTIVE_SCOPE, key, cachePayload),
                ]);
                if (cloudMeta.sourceType !== 'local_file' || cloudMeta.sourceHash.includes(':edited:')) {
                  void persistLatestToServer(key, {
                    fileName: cloudMeta.sourceName,
                    hash: cloudMeta.sourceHash,
                    sourceType: cloudMeta.sourceType,
                    externalUrl: cloudMeta.externalUrl,
                    headers: resolvedHeaders,
                    rows: cloudRows,
                    savedAtMs,
                  });
                }
              }
            }
            hydratedCloudSigRef.current[key] = cloudSig;
          }
        } catch (err) {
          console.error(`Reconcile error (${key}):`, err);
          reconcileFailedKeysRef.current.add(key);
          if (isQuotaExceededError(err)) {
            quotaBlockedRef.current = true;
            showToast('err', formatCloudErrorMessage(err, 'Limite diário de leituras atingido.'));
            break;
          }
          showToast(
            'err',
            `Falha ao sincronizar ${key.toUpperCase()} com a nuvem: ${formatCloudErrorMessage(
              err,
              'erro inesperado'
            )}`
          );
        } finally {
          reconcilingKeysRef.current.delete(key);
          setSyncingKey((prev) => (prev === key ? null : prev));
        }
      }
    };

    reconcile();
  }, [
    loadingLocal,
    authReady,
    user,
    workspaceId,
    cloudMetasLoaded,
    cloudMetas,
    showToast,
  ]);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
      showToast('ok', 'Conta Google conectada. Salvamento em nuvem ativado.');
    } catch (err) {
      showToast(
        'err',
        err instanceof Error ? err.message : 'Não foi possível concluir o login Google.'
      );
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    showToast('ok', 'Sessão encerrada.');
  };

  const handleSyncExternalUrl = useCallback(
    async (key: DatasetKey, url: string, silentIfUnchanged = false) => {
      setSyncingKey(key);
      try {
        const res = await fetch('/api/sources/fetch-external', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || 'Falha ao baixar planilha do link informado.');
        }

        const bytes = base64ToUint8Array(json.contentBase64);
        const parsed = parseDatasetBytes(key, bytes);
        if (parsed.rows.length === 0) {
          throw new Error('O link informado não retornou linhas válidas para esta guia.');
        }

        const activeUser = userRef.current;
        const isAuthenticatedCloud = Boolean(activeUser && activeUser.emailVerified);
        const currentMeta = cloudMetasRef.current[key];
        const localUnchanged = json.hash === datasetsRef.current[key].hash;
        const cloudUnchanged =
          !isAuthenticatedCloud ||
          (currentMeta?.sourceType === 'external_url' &&
            currentMeta?.externalUrl === url &&
            currentMeta?.sourceHash === json.hash);

        if (localUnchanged && cloudUnchanged) {
          if (!silentIfUnchanged) {
            showToast('ok', `Base ${key.toUpperCase()} já está atualizada com a origem externa.`);
          }
          return;
        }

        const nowMs = Date.now();
        setDatasets((prev) => ({
          ...prev,
          [key]: {
            headers: parsed.headers,
            rows: parsed.rows,
            hash: json.hash,
            fileName: json.fileName,
            sourceType: 'external_url',
            externalUrl: url,
            savedAtMs: nowMs,
            pendingCloudUpload: true,
          },
        }));

        await Promise.all([
          setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
            sourceHash: json.hash,
            sourceType: 'external_url',
            externalUrl: url,
            pendingCloudUpload: true,
            rowCount: parsed.rows.length,
            fileName: json.fileName,
            headers: parsed.headers,
            rows: parsed.rows,
            cachedAt: nowMs,
          }),
          persistLatestToServer(key, {
            fileName: json.fileName,
            hash: json.hash,
            sourceType: 'external_url',
            externalUrl: url,
            headers: parsed.headers,
            rows: parsed.rows,
            savedAtMs: nowMs,
          }),
        ]);

        if (isAuthenticatedCloud && activeUser) {
          const ws = workspaceIdRef.current
            ? { id: workspaceIdRef.current, ownerId: workspaceOwnerIdRef.current || activeUser.uid }
            : await ensureUserWorkspace(activeUser);
          if (!workspaceIdRef.current) setWorkspaceId(ws.id);
          workspaceOwnerIdRef.current = ws.ownerId;
          await saveDatasetToCloud({
            workspaceId: ws.id,
            ownerId: ws.ownerId || activeUser.uid,
            datasetKey: key,
            rows: parsed.rows,
            headers: parsed.headers,
            sourceName: json.fileName,
            sourceType: 'external_url',
            sourceHash: json.hash,
            externalUrl: url,
            action: 'url_sync',
            summary: `Sincronizado via link externo (${parsed.rows.length} linhas)`,
            knownMeta: cloudMetasLoadedRef.current
              ? (cloudMetasRef.current[key] ?? null)
              : undefined,
          });
          const syncedEntry = {
            sourceHash: json.hash,
            sourceType: 'external_url' as const,
            externalUrl: url,
            pendingCloudUpload: false,
            rowCount: parsed.rows.length,
            fileName: json.fileName,
            headers: parsed.headers,
            rows: parsed.rows,
            cachedAt: nowMs,
          };
          await Promise.all([
            setCachedDataset(ws.id, key, syncedEntry),
            setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedEntry),
          ]);
          setDatasets((prev) => ({
            ...prev,
            [key]: { ...prev[key], pendingCloudUpload: false },
          }));
          showToast(
            'ok',
            `Dados sincronizados e salvos na nuvem (${parsed.rows.length} registros).`
          );
        } else {
          showToast(
            'ok',
            `Dados sincronizados e disponibilizados no servidor (${parsed.rows.length} registros). Conecte o Google para backup no Firestore.`
          );
        }
      } finally {
        setSyncingKey(null);
      }
    },
    [showToast]
  );

  // Automatic periodic polling for datasets bound to public external URLs (Google Sheets/Drive public links)
  useEffect(() => {
    const interval = setInterval(() => {
      const keys: DatasetKey[] = ['equipes', 'incidentes', 'gmg'];
      keys.forEach((key) => {
        const meta = cloudMetasRef.current[key];
        if (meta?.sourceType === 'external_url' && meta.externalUrl) {
          handleSyncExternalUrl(key, meta.externalUrl, true).catch((err) => {
            console.error(`External URL poll error (${key}):`, err);
          });
        }
      });
    }, 30000);
    return () => clearInterval(interval);
  }, [handleSyncExternalUrl]);

  const handleSyncFromServerSource = useCallback(
    async (key: DatasetKey, forceServerReload = false) => {
      quotaBlockedRef.current = false;
      reconcileFailedKeysRef.current.delete(key);
      const cloudMeta = cloudMetasRef.current[key];
      const currentDataset = datasetsRef.current[key];
      const activeUser = userRef.current;
      const isAuthenticatedCloud = Boolean(activeUser && activeUser.emailVerified);

      if (!forceServerReload && currentDataset.pendingCloudUpload) {
        if (isAuthenticatedCloud && activeUser) {
          setSyncingKey(key);
          try {
            const ws = workspaceIdRef.current
              ? {
                  id: workspaceIdRef.current,
                  ownerId: workspaceOwnerIdRef.current || activeUser.uid,
                }
              : await ensureUserWorkspace(activeUser);
            if (!workspaceIdRef.current) setWorkspaceId(ws.id);
            workspaceOwnerIdRef.current = ws.ownerId;
            const uploadSourceType: SourceType = currentDataset.sourceType || 'upload';
            await saveDatasetToCloud({
              workspaceId: ws.id,
              ownerId: ws.ownerId || activeUser.uid,
              datasetKey: key,
              rows: currentDataset.rows,
              headers: currentDataset.headers,
              sourceName: currentDataset.fileName,
              sourceType: uploadSourceType,
              sourceHash: currentDataset.hash,
              externalUrl: currentDataset.externalUrl || '',
              action: uploadSourceType === 'external_url' ? 'url_sync' : 'manual_upload',
              summary: `Sincronização de planilha pendente: ${currentDataset.fileName}`,
              knownMeta: cloudMetasLoadedRef.current
                ? (cloudMetasRef.current[key] ?? null)
                : undefined,
            });
            const nowMs = Date.now();
            const syncedEntry = {
              sourceHash: currentDataset.hash,
              sourceType: uploadSourceType,
              externalUrl: currentDataset.externalUrl,
              pendingCloudUpload: false,
              rowCount: currentDataset.rows.length,
              fileName: currentDataset.fileName,
              headers: currentDataset.headers,
              rows: currentDataset.rows,
              cachedAt: nowMs,
            };
            await Promise.all([
              setCachedDataset(ws.id, key, syncedEntry),
              setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedEntry),
              persistLatestToServer(key, {
                fileName: currentDataset.fileName,
                hash: currentDataset.hash,
                sourceType: uploadSourceType,
                externalUrl: currentDataset.externalUrl,
                headers: currentDataset.headers,
                rows: currentDataset.rows,
                savedAtMs: nowMs,
              }),
            ]);
            setDatasets((prev) => ({
              ...prev,
              [key]: { ...prev[key], savedAtMs: nowMs, pendingCloudUpload: false },
            }));
            showToast('ok', `Planilha importada (${key.toUpperCase()}) salva na nuvem.`);
          } catch (err) {
            showToast('err', formatCloudErrorMessage(err, 'Erro ao enviar planilha para a nuvem.'));
          } finally {
            setSyncingKey(null);
          }
        } else {
          showToast(
            'ok',
            `Dados importados (${currentDataset.fileName}) já estão disponíveis no servidor. Conecte o Google para salvar no Firestore.`
          );
        }
        return;
      }

      if (!forceServerReload && currentDataset.sourceType === 'upload') {
        showToast(
          'ok',
          `Planilha importada (${currentDataset.fileName}) já está ativa e salva.`
        );
        return;
      }

      if (cloudMeta?.sourceType === 'external_url' && cloudMeta.externalUrl && !forceServerReload) {
        await handleSyncExternalUrl(key, cloudMeta.externalUrl, false);
        return;
      }

      setSyncingKey(key);
      try {
        const updated = await fetchSingleSourceFromServer(key);
        const nowMs = Date.now();
        const localMatches = updated.hash === datasetsRef.current[key].hash;
        const cloudMatches =
          !isAuthenticatedCloud ||
          (Boolean(cloudMeta) &&
            cloudMeta?.sourceType === 'local_file' &&
            getBaseSourceHash(cloudMeta?.sourceHash) === updated.hash);

        if (localMatches && cloudMatches) {
          showToast(
            'ok',
            isAuthenticatedCloud
              ? `Base ${key.toUpperCase()} já está salva na nuvem com a versão mais recente.`
              : `Base ${key.toUpperCase()} já está na versão mais recente do arquivo de origem.`
          );
          return;
        }

        setDatasets((prev) => ({
          ...prev,
          [key]: { ...updated, savedAtMs: nowMs, pendingCloudUpload: false },
        }));
        await Promise.all([
          setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
            sourceHash: updated.hash,
            sourceType: 'local_file',
            pendingCloudUpload: false,
            rowCount: updated.rows.length,
            fileName: updated.fileName,
            headers: updated.headers,
            rows: updated.rows,
            cachedAt: nowMs,
          }),
          persistLatestToServer(key, {
            fileName: updated.fileName,
            hash: updated.hash,
            sourceType: 'local_file',
            headers: updated.headers,
            rows: updated.rows,
            savedAtMs: nowMs,
          }),
        ]);

        if (isAuthenticatedCloud && activeUser) {
          const ws = workspaceIdRef.current
            ? {
                id: workspaceIdRef.current,
                ownerId: workspaceOwnerIdRef.current || activeUser.uid,
              }
            : await ensureUserWorkspace(activeUser);
          if (!workspaceIdRef.current) setWorkspaceId(ws.id);
          workspaceOwnerIdRef.current = ws.ownerId;
          await saveDatasetToCloud({
            workspaceId: ws.id,
            ownerId: ws.ownerId || activeUser.uid,
            datasetKey: key,
            rows: updated.rows,
            headers: updated.headers,
            sourceName: updated.fileName,
            sourceType: 'local_file',
            sourceHash: updated.hash,
            action: 'auto_sync',
            summary: `Arquivo atualizado salvo na nuvem (${updated.fileName})`,
            knownMeta: cloudMetasLoadedRef.current
              ? (cloudMetasRef.current[key] ?? null)
              : undefined,
          });
          await setCachedDataset(ws.id, key, {
            sourceHash: updated.hash,
            sourceType: 'local_file',
            pendingCloudUpload: false,
            rowCount: updated.rows.length,
            fileName: updated.fileName,
            headers: updated.headers,
            rows: updated.rows,
            cachedAt: nowMs,
          });
          showToast('ok', `Base ${key.toUpperCase()} atualizada e salva na nuvem.`);
        } else {
          showToast(
            'ok',
            `Base ${key.toUpperCase()} recarregada no servidor. Conecte o Google para salvar no Firestore.`
          );
        }
      } catch (err) {
        showToast('err', formatCloudErrorMessage(err, 'Erro ao recarregar e salvar base.'));
      } finally {
        setSyncingKey(null);
      }
    },
    [fetchSingleSourceFromServer, handleSyncExternalUrl, showToast]
  );

  const handleToggleAutoSync = async (_next: boolean) => {
    setAutoSync(true);
    if (workspaceId && user && user.emailVerified) {
      try {
        await updateWorkspaceAutoSync(workspaceId, workspaceName, true);
      } catch (err) {
        showToast(
          'err',
          formatCloudErrorMessage(err, 'Erro ao atualizar configuração de sincronização.')
        );
      }
    }
  };

  const handleUploadFile = async (key: DatasetKey, file: File) => {
    setSyncingKey(key);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const hash = await computeBytesSha256Hex(bytes);
      const parsed = parseDatasetBytes(key, bytes);

      if (parsed.rows.length === 0) {
        throw new Error(
          'Nenhum registro válido foi encontrado na planilha enviada. Verifique as colunas esperadas.'
        );
      }

      const nowMs = Date.now();
      const isAuthenticatedCloud = Boolean(user && user.emailVerified);

      // Persist immediately in browser IndexedDB AND shared server latest snapshot
      await Promise.all([
        setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
          sourceHash: hash,
          sourceType: 'upload',
          pendingCloudUpload: true,
          rowCount: parsed.rows.length,
          fileName: file.name,
          headers: parsed.headers,
          rows: parsed.rows,
          cachedAt: nowMs,
        }),
        persistLatestToServer(key, {
          fileName: file.name,
          hash,
          sourceType: 'upload',
          headers: parsed.headers,
          rows: parsed.rows,
          savedAtMs: nowMs,
        }),
      ]);

      setDatasets((prev) => ({
        ...prev,
        [key]: {
          headers: parsed.headers,
          rows: parsed.rows,
          hash,
          fileName: file.name,
          sourceType: 'upload',
          savedAtMs: nowMs,
          pendingCloudUpload: true,
        },
      }));

      if (isAuthenticatedCloud && user) {
        reconcileFailedKeysRef.current.delete(key);
        try {
          const ws = workspaceId
            ? { id: workspaceId, ownerId: workspaceOwnerIdRef.current || user.uid }
            : await ensureUserWorkspace(user);
          if (!workspaceId) setWorkspaceId(ws.id);
          workspaceOwnerIdRef.current = ws.ownerId;
          await saveDatasetToCloud({
            workspaceId: ws.id,
            ownerId: ws.ownerId || user.uid,
            datasetKey: key,
            rows: parsed.rows,
            headers: parsed.headers,
            sourceName: file.name,
            sourceType: 'upload',
            sourceHash: hash,
            action: 'manual_upload',
            summary: `Planilha importada: ${file.name} (${parsed.rows.length} registros)`,
            knownMeta: cloudMetasLoadedRef.current
              ? (cloudMetasRef.current[key] ?? null)
              : undefined,
          });
          const syncedCacheEntry = {
            sourceHash: hash,
            sourceType: 'upload' as const,
            pendingCloudUpload: false,
            rowCount: parsed.rows.length,
            fileName: file.name,
            headers: parsed.headers,
            rows: parsed.rows,
            cachedAt: nowMs,
          };
          await Promise.all([
            setCachedDataset(ws.id, key, syncedCacheEntry),
            setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedCacheEntry),
          ]);
          setDatasets((prev) => ({
            ...prev,
            [key]: { ...prev[key], pendingCloudUpload: false },
          }));
          showToast(
            'ok',
            `${file.name} importado (${parsed.rows.length.toLocaleString('pt-BR')} linhas) e salvo na nuvem para todos os dispositivos.`
          );
        } catch (cloudErr) {
          showToast(
            'err',
            `${file.name} salvo no navegador e no servidor, mas houve falha ao enviar ao Firestore agora: ${formatCloudErrorMessage(
              cloudErr,
              'erro inesperado'
            )}`
          );
        }
      } else {
        showToast(
          'ok',
          `${file.name} importado e disponibilizado para todos os dispositivos (${parsed.rows.length.toLocaleString(
            'pt-BR'
          )} linhas). Conecte o Google para backup permanente.`
        );
      }
    } catch (err) {
      showToast('err', formatCloudErrorMessage(err, 'Falha ao importar planilha.'));
    } finally {
      setSyncingKey(null);
    }
  };

  const handleSaveRow = async <K extends DatasetKey>(
    key: K,
    index: number,
    updatedRow: DatasetRowMap[K],
    summary: string
  ) => {
    const current = datasets[key];
    const nextRows = [...current.rows] as DatasetRowMap[K][];
    nextRows[index] = updatedRow;
    const optimisticHash = makeEditedSourceHash(current.hash || 'edited');
    const resolvedSourceType: SourceType =
      current.sourceType || cloudMetas[key]?.sourceType || 'local_file';
    const nowMs = Date.now();

    setDatasets((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        rows: nextRows,
        hash: optimisticHash,
        savedAtMs: nowMs,
        pendingCloudUpload: !(user && user.emailVerified),
      },
    }));

    await Promise.all([
      setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
        sourceHash: optimisticHash,
        sourceType: resolvedSourceType,
        externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
        pendingCloudUpload: true,
        rowCount: nextRows.length,
        fileName: current.fileName || `${key}.csv`,
        headers: current.headers,
        rows: nextRows,
        cachedAt: nowMs,
      }),
      persistLatestToServer(key, {
        fileName: current.fileName || `${key}.csv`,
        hash: optimisticHash,
        sourceType: resolvedSourceType,
        externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
        headers: current.headers,
        rows: nextRows,
        savedAtMs: nowMs,
      }),
    ]);

    if (user && user.emailVerified) {
      try {
        const ws = workspaceId
          ? { id: workspaceId, ownerId: workspaceOwnerIdRef.current || user.uid }
          : await ensureUserWorkspace(user);
        if (!workspaceId) setWorkspaceId(ws.id);
        workspaceOwnerIdRef.current = ws.ownerId;
        const nextHash = await updateDatasetRowInCloud({
          workspaceId: ws.id,
          ownerId: ws.ownerId || user.uid,
          datasetKey: key,
          allRows: nextRows,
          rowIndex: index,
          summary,
          action: 'row_edit',
          fallbackHeaders: current.headers,
          fallbackSourceName: current.fileName || `${key}.csv`,
          fallbackSourceType: resolvedSourceType,
          fallbackSourceHash: current.hash || 'edited',
          fallbackExternalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
        });
        setDatasets((prev) => ({
          ...prev,
          [key]: { ...prev[key], hash: nextHash, savedAtMs: nowMs, pendingCloudUpload: false },
        }));
        const syncedEntry = {
          sourceHash: nextHash,
          sourceType: resolvedSourceType,
          externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
          pendingCloudUpload: false,
          rowCount: nextRows.length,
          fileName: current.fileName || `${key}.csv`,
          headers: current.headers,
          rows: nextRows,
          cachedAt: nowMs,
        };
        await Promise.all([
          setCachedDataset(ws.id, key, syncedEntry),
          setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedEntry),
          persistLatestToServer(key, {
            fileName: current.fileName || `${key}.csv`,
            hash: nextHash,
            sourceType: resolvedSourceType,
            externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
            headers: current.headers,
            rows: nextRows,
            savedAtMs: nowMs,
          }),
        ]);
        showToast('ok', 'Alteração salva na nuvem.');
      } catch (err) {
        showToast(
          'err',
          `Alteração salva localmente; falha ao enviar à nuvem: ${formatCloudErrorMessage(
            err,
            'erro inesperado'
          )}`
        );
        throw err;
      }
    } else {
      showToast('ok', 'Alteração salva no servidor (conecte Google para backup no Firestore).');
    }
  };

  const handleAddRow = async <K extends DatasetKey>(
    key: K,
    createdRow: DatasetRowMap[K],
    summary: string
  ) => {
    const current = datasets[key];
    const nextRows = [createdRow, ...current.rows] as DatasetRowMap[K][];
    const nextHash = makeEditedSourceHash(current.hash || 'edited');
    const resolvedSourceType: SourceType =
      current.sourceType || cloudMetas[key]?.sourceType || 'local_file';
    const nowMs = Date.now();

    setDatasets((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        rows: nextRows,
        hash: nextHash,
        savedAtMs: nowMs,
        pendingCloudUpload: !(user && user.emailVerified),
      },
    }));

    await Promise.all([
      setCachedDataset(LOCAL_ACTIVE_SCOPE, key, {
        sourceHash: nextHash,
        sourceType: resolvedSourceType,
        externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
        pendingCloudUpload: true,
        rowCount: nextRows.length,
        fileName: current.fileName || `${key}.csv`,
        headers: current.headers,
        rows: nextRows,
        cachedAt: nowMs,
      }),
      persistLatestToServer(key, {
        fileName: current.fileName || `${key}.csv`,
        hash: nextHash,
        sourceType: resolvedSourceType,
        externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
        headers: current.headers,
        rows: nextRows,
        savedAtMs: nowMs,
      }),
    ]);

    if (user && user.emailVerified) {
      try {
        const ws = workspaceId
          ? { id: workspaceId, ownerId: workspaceOwnerIdRef.current || user.uid }
          : await ensureUserWorkspace(user);
        if (!workspaceId) setWorkspaceId(ws.id);
        workspaceOwnerIdRef.current = ws.ownerId;
        await saveDatasetToCloud({
          workspaceId: ws.id,
          ownerId: ws.ownerId || user.uid,
          datasetKey: key,
          rows: nextRows,
          headers: current.headers,
          sourceName: current.fileName || `${key}.csv`,
          sourceType: resolvedSourceType,
          sourceHash: nextHash,
          externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
          action: 'row_add',
          summary,
          knownMeta: cloudMetasLoadedRef.current
            ? (cloudMetasRef.current[key] ?? null)
            : undefined,
        });
        setDatasets((prev) => ({
          ...prev,
          [key]: { ...prev[key], hash: nextHash, savedAtMs: nowMs, pendingCloudUpload: false },
        }));
        const syncedEntry = {
          sourceHash: nextHash,
          sourceType: resolvedSourceType,
          externalUrl: current.externalUrl || cloudMetas[key]?.externalUrl || '',
          pendingCloudUpload: false,
          rowCount: nextRows.length,
          fileName: current.fileName || `${key}.csv`,
          headers: current.headers,
          rows: nextRows,
          cachedAt: nowMs,
        };
        await Promise.all([
          setCachedDataset(ws.id, key, syncedEntry),
          setCachedDataset(LOCAL_ACTIVE_SCOPE, key, syncedEntry),
        ]);
        showToast('ok', 'Novo registro salvo na nuvem.');
      } catch (err) {
        showToast(
          'err',
          `Registro salvo localmente; falha ao enviar à nuvem: ${formatCloudErrorMessage(
            err,
            'erro inesperado'
          )}`
        );
        throw err;
      }
    } else {
      showToast('ok', 'Registro adicionado e salvo no servidor.');
    }
  };

  const activeTabInfo = useMemo(
    () => TABS.find((t) => t.key === activeTab) || TABS[0],
    [activeTab]
  );

  const activeDatasetKey: DatasetKey | null =
    activeTab === 'analise_ia'
      ? null
      : activeTab === 'incidentes_analise' || activeTab === 'incidentes_sla'
        ? 'incidentes'
        : activeTab;
  const activeCloudMeta = activeDatasetKey ? cloudMetas[activeDatasetKey] : undefined;
  const activeSourceManifest = activeDatasetKey ? manifest[activeDatasetKey] : undefined;
  const hasPendingSourceUpdate =
    Boolean(activeSourceManifest?.hash) &&
    Boolean(activeCloudMeta?.sourceHash) &&
    activeCloudMeta?.sourceType === 'local_file' &&
    activeSourceManifest?.hash !== getBaseSourceHash(activeCloudMeta?.sourceHash);

  const incidentesFilters = useIncidentesFilters(
    datasets.incidentes.rows as IncidenteRecord[],
    getBaseSourceHash(datasets.incidentes.hash) || 'incidentes'
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen dark:border-slate-800 dark:bg-slate-900">
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-slate-200 px-5 dark:border-slate-800">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600 text-xs font-bold text-white">
            V
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              VCO Ops Cloud
            </h1>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              Operação VIVO MT-MS
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <nav className="space-y-1 p-3">
            <p className="px-2.5 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Guias Operacionais
            </p>
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              const count =
                tab.key === 'analise_ia' ||
                tab.key === 'incidentes_analise' ||
                tab.key === 'incidentes_sla'
                  ? null
                  : datasets[tab.key].rows.length;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{tab.label}</div>
                      <div className="truncate text-[11px] opacity-75">{tab.shortDesc}</div>
                    </div>
                  </div>
                  {count !== null && (
                    <span className="ml-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {activeTab === 'incidentes' && (
            <IncidentesSidebarFilters filters={incidentesFilters} />
          )}
        </div>

        {/* Sidebar Cloud & Source Sync Footer */}
        <div className="shrink-0 space-y-3 border-t border-slate-200 p-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-2">
              <Database className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Fontes &amp; Nuvem
            </span>
            <span className="text-[11px] text-slate-400">Gerir</span>
          </button>

          {user ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {user.displayName || user.email}
                </p>
                <p className="truncate text-[11px] text-emerald-600 dark:text-emerald-400">
                  Nuvem conectada
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                title="Sair"
                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <LogIn className="h-3.5 w-3.5" />
              Conectar Google Cloud
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex w-80 max-w-[85vw] flex-col bg-white dark:bg-slate-900">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <span className="font-display text-sm font-semibold">VCO Ops Cloud</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1 text-slate-500"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <div className="space-y-1 p-3">
                <p className="px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Guias Operacionais
                </p>
                {TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.key;
                  const count =
                    tab.key === 'analise_ia' ||
                    tab.key === 'incidentes_analise' ||
                    tab.key === 'incidentes_sla'
                      ? null
                      : datasets[tab.key].rows.length;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setActiveTab(tab.key);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-xs font-semibold ${
                        active
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        {tab.label}
                      </span>
                      {count !== null && (
                        <span className="font-mono tabular-nums text-slate-400">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {activeTab === 'incidentes' && (
                <IncidentesSidebarFilters filters={incidentesFilters} />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {gmpQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm dark:bg-amber-950/90 dark:border-amber-800 dark:text-amber-100">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800 dark:text-amber-200 dark:hover:text-white"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-slate-800"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h2 className="truncate font-display text-sm font-semibold text-slate-900 sm:text-base dark:text-slate-100">
                {activeTabInfo.label}
              </h2>
              <p className="hidden truncate text-[11px] text-slate-500 sm:block dark:text-slate-400">
                {activeDatasetKey
                  ? `Fonte: ${datasets[activeDatasetKey].fileName || activeSourceManifest?.fileName || 'Carregando...'}`
                  : 'Diagnóstico técnico de campo · Incidentes e GMGs'}
              </p>
              <time
                dateTime={now.toISOString()}
                title={`Horário local (${localTimeZone})`}
                className="block truncate font-mono text-[11px] tabular-nums text-slate-500 sm:hidden dark:text-slate-400"
              >
                {localDateShort} · {localTimeText}
              </time>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <time
              dateTime={now.toISOString()}
              title={`Horário local (${localTimeZone})`}
              className="hidden items-center gap-1.5 whitespace-nowrap border-r border-slate-200 pr-3 font-mono text-xs tabular-nums text-slate-600 sm:inline-flex dark:border-slate-700 dark:text-slate-300"
            >
              <Clock className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
              <span className="capitalize">{localDateLong}</span>
              <span className="text-slate-300 dark:text-slate-600">·</span>
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                {localTimeText}
              </span>
            </time>
            {activeDatasetKey && hasPendingSourceUpdate && (
              <button
                type="button"
                onClick={() => handleSyncFromServerSource(activeDatasetKey, true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-100 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-300"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Aplicar Atualização da Origem
              </button>
            )}

            {activeDatasetKey && (
              <button
                type="button"
                onClick={() => handleSyncFromServerSource(activeDatasetKey)}
                disabled={syncingKey !== null}
                title={
                  datasets[activeDatasetKey].pendingCloudUpload
                    ? 'Enviar dados importados/editados para a nuvem'
                    : 'Sincronizar base atual'
                }
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
                  datasets[activeDatasetKey].pendingCloudUpload && user
                    ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-900/60'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    syncingKey === activeDatasetKey ? 'animate-spin text-blue-600' : ''
                  }`}
                />
                <span className="hidden sm:inline">
                  {datasets[activeDatasetKey].pendingCloudUpload && user
                    ? 'Enviar para Nuvem'
                    : 'Sincronizar'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {user ? (
                <Cloud className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Cloud className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              )}
              <span className="hidden md:inline">
                {user ? 'Nuvem Ativa' : 'Nuvem Compartilhada'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Alternar tema"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Horizontal Tab Strip */}
        <div className="border-b border-slate-200 bg-white px-4 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="-mb-px flex gap-5 overflow-x-auto">
            {TABS.map((tab) => {
              const active = activeTab === tab.key;
              const count =
                tab.key === 'analise_ia' ||
                tab.key === 'incidentes_analise' ||
                tab.key === 'incidentes_sla'
                  ? null
                  : datasets[tab.key].rows.length;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 py-3 text-xs font-medium transition-colors ${
                    active
                      ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                      : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{tab.label}</span>
                  {count !== null && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {count.toLocaleString('pt-BR')}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Workspace Canvas */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {loadingLocal ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-slate-900">
              <RefreshCw className="h-6 w-6 animate-spin text-blue-600" />
              <p className="mt-3 text-xs font-medium text-slate-600 dark:text-slate-300">
                Processando planilhas operacionais de origem...
              </p>
            </div>
          ) : (
            <>
              {activeTab === 'equipes' && (
                <EquipesTab
                  key={getBaseSourceHash(datasets.equipes.hash) || 'equipes'}
                  rows={datasets.equipes.rows as EquipeRecord[]}
                  onSaveRow={(idx, row, summary) =>
                    handleSaveRow('equipes', idx, row, summary)
                  }
                  onAddRow={(row, summary) => handleAddRow('equipes', row, summary)}
                  onUploadFile={(file) => handleUploadFile('equipes', file)}
                />
              )}
              {activeTab === 'incidentes' && (
                <IncidentesTab
                  key={getBaseSourceHash(datasets.incidentes.hash) || 'incidentes'}
                  filters={incidentesFilters}
                  equipes={datasets.equipes.rows as EquipeRecord[]}
                  onSaveRow={(idx, row, summary) =>
                    handleSaveRow('incidentes', idx, row, summary)
                  }
                  onUploadFile={(file) => handleUploadFile('incidentes', file)}
                  onOpenMobileFilters={() => setMobileMenuOpen(true)}
                />
              )}
              {activeTab === 'incidentes_analise' && (
                <IncidentesAnaliseTab
                  key={`analise_${getBaseSourceHash(datasets.incidentes.hash) || 'incidentes'}`}
                  rows={datasets.incidentes.rows as IncidenteRecord[]}
                  equipes={datasets.equipes.rows as EquipeRecord[]}
                  onUploadFile={(file) => handleUploadFile('incidentes', file)}
                />
              )}
              {activeTab === 'incidentes_sla' && (
                <IncidentesSlaTab
                  key={`sla_${getBaseSourceHash(datasets.incidentes.hash) || 'incidentes'}`}
                  rows={datasets.incidentes.rows as IncidenteRecord[]}
                  equipes={datasets.equipes.rows as EquipeRecord[]}
                  onUploadFile={(file) => handleUploadFile('incidentes', file)}
                />
              )}
              {activeTab === 'gmg' && (
                <GmgTab
                  key={getBaseSourceHash(datasets.gmg.hash) || 'gmg'}
                  rows={datasets.gmg.rows as GmgRecord[]}
                  onSaveRow={(idx, row, summary) => handleSaveRow('gmg', idx, row, summary)}
                  onUploadFile={(file) => handleUploadFile('gmg', file)}
                />
              )}
              {activeTab === 'analise_ia' && (
                <AnaliseIaTab
                  incidentes={datasets.incidentes.rows as IncidenteRecord[]}
                  gmgs={datasets.gmg.rows as GmgRecord[]}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Sources & Cloud Sync Drawer */}
      <SourcesCloudDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        manifest={manifest}
        cloudMetas={cloudMetas}
        syncLogs={syncLogs}
        autoSync={autoSync}
        isAuthenticated={Boolean(user && user.emailVerified)}
        syncingKey={syncingKey}
        onToggleAutoSync={handleToggleAutoSync}
        onSyncFromServerSource={(key) => handleSyncFromServerSource(key, true)}
        onUploadFile={handleUploadFile}
        onSyncExternalUrl={(key, url) => handleSyncExternalUrl(key, url, false)}
        onSignIn={handleSignIn}
      />

      {/* Feedback Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 shadow-lg dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          {toast.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
