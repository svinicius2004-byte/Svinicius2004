import React, { useCallback, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Cpu,
  Download,
  Edit3,
  FileSpreadsheet,
  Maximize2,
  Minimize2,
  Search,
  X,
  Zap,
} from 'lucide-react';
import { analyzeFieldFailure } from '../services/aiAnalysis';
import type {
  FailureAnalysisRequest,
  FailureAnalysisResult,
  GmgRecord,
} from '../types/operations';
import { exportRowsToCsv, exportRowsToExcel, parseBrDateTime } from '../utils/parsers';
import { HorizontalRankedBars } from './AnalyticsCharts';
import { FailureAnalysisResultPanel } from './FailureAnalysisResultPanel';
import { MultiSelectFilter } from './MultiSelectFilter';

type GmgSubView = 'fleet' | 'batteries';
type BatteryValidityKey = 'VENCIDO' | 'A_VENCER' | 'VALIDO' | 'SEM_PRAZO';
type BatteryStageKey = 'PENDENTE' | 'EM_EXECUCAO' | 'SUBSTITUIDA';

const MONTH_SHORT_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

function toggleItem<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function getStatusGmg(row: GmgRecord): string {
  return (row.statusAtualFunc || row.statusGmg || '').trim();
}

function getStatusAlarmistica(row: GmgRecord): string {
  return (row.statusAtualAlarmistica || row.statusAlarmistica || '').trim();
}

function getCmLabel(row: GmgRecord): string {
  return (row.cmTel || row.cmCidade || row.cmCadastrado || '').trim();
}

function getObsLabel(row: GmgRecord): string {
  return (row.obsAtualFunc || row.observacaoGeral || '').trim();
}

function classifyFuncStatus(val: string): 'OK' | 'NOK' | 'INATIVO' | 'PENDENTE' {
  const s = (val || '').trim().toUpperCase();
  if (s === 'OK') return 'OK';
  if (s === 'NOK') return 'NOK';
  if (s.includes('DESATIV') || s.includes('FURTAD') || s.includes('RETIRAD')) return 'INATIVO';
  return 'PENDENTE';
}

function classifyAlarmStatus(val: string): 'OK' | 'NOK' | 'PENDENTE' {
  const s = (val || '').trim().toUpperCase();
  if (s === 'OK') return 'OK';
  if (s === 'NOK') return 'NOK';
  return 'PENDENTE';
}

function normalizeTextUpper(val: string | undefined): string {
  return (val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
}

function classifyBatteryValidity(row: GmgRecord): BatteryValidityKey {
  const norm = normalizeTextUpper(row.prazoValidadeBateria);
  if (norm.includes('VENCIDO') || norm.includes('EXPIRAD')) return 'VENCIDO';
  if (norm.includes('A VENCER') || norm.includes('PROXIMO')) return 'A_VENCER';
  if (norm.includes('VALIDO')) return 'VALIDO';
  return 'SEM_PRAZO';
}

function formatBatteryValidityLabel(key: BatteryValidityKey): string {
  if (key === 'VENCIDO') return 'Vencido';
  if (key === 'A_VENCER') return 'A vencer';
  if (key === 'VALIDO') return 'Válido';
  return 'Sem prazo';
}

function classifyBatteryStage(row: GmgRecord): BatteryStageKey {
  if ((row.dataTroca || '').trim()) return 'SUBSTITUIDA';
  const obsNorm = normalizeTextUpper(getObsLabel(row));
  if (
    (row.osSubstituicao || '').trim() ||
    (row.solicitacaoCompra || '').trim() ||
    obsNorm.includes('ENTREGUE') ||
    obsNorm.includes('SUBSTITUID')
  ) {
    return 'EM_EXECUCAO';
  }
  return 'PENDENTE';
}

function formatMonthKeyLabel(monthKey: string): string {
  if (monthKey === 'SEM_PREVISAO') return 'Sem previsão';
  const [yyyy, mm] = monthKey.split('-');
  const idx = Number.parseInt(mm, 10) - 1;
  const shortName = MONTH_SHORT_PT[idx] || '';
  return shortName ? `${mm}/${yyyy} · ${shortName}` : `${mm}/${yyyy}`;
}

interface BatteryMeta {
  validity: BatteryValidityKey;
  stage: BatteryStageKey;
  qty: number;
  targetDate: Date | null;
  targetDateStr: string;
  isEstimatedDate: boolean;
  monthKey: string;
  daysToDeadline: number | null;
  isApproachingDeadline: boolean;
}

function computeBatteryMeta(row: GmgRecord, todayMidnightMs: number): BatteryMeta {
  const validity = classifyBatteryValidity(row);
  const stage = classifyBatteryStage(row);
  const qtyParsed = Number.parseInt((row.qtdeBaterias || '').trim(), 10);
  const qty = Number.isFinite(qtyParsed) && qtyParsed > 0 ? qtyParsed : 1;

  const novaStr = (row.novaPrevisaoTroca || '').trim();
  const prevStr = (row.previsaoTroca || '').trim();
  let targetDateStr = novaStr || prevStr;
  let targetDate = targetDateStr ? parseBrDateTime(targetDateStr) : null;
  let isEstimatedDate = false;

  if (!targetDate && (row.dataInstalacaoBateria || '').trim()) {
    const inst = parseBrDateTime(row.dataInstalacaoBateria || '');
    if (inst) {
      const est = new Date(inst.getFullYear() + 2, inst.getMonth(), inst.getDate());
      targetDate = est;
      targetDateStr = `${String(est.getDate()).padStart(2, '0')}/${String(est.getMonth() + 1).padStart(2, '0')}/${est.getFullYear()}`;
      isEstimatedDate = true;
    }
  }

  const monthKey = targetDate
    ? `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}`
    : 'SEM_PREVISAO';

  const daysToDeadline = targetDate
    ? Math.round(
        (new Date(
          targetDate.getFullYear(),
          targetDate.getMonth(),
          targetDate.getDate()
        ).getTime() -
          todayMidnightMs) /
          86_400_000
      )
    : null;

  const isApproachingDeadline =
    stage !== 'SUBSTITUIDA' &&
    (validity === 'VENCIDO' ||
      validity === 'A_VENCER' ||
      (daysToDeadline !== null && daysToDeadline <= 90));

  return {
    validity,
    stage,
    qty,
    targetDate,
    targetDateStr,
    isEstimatedDate,
    monthKey,
    daysToDeadline,
    isApproachingDeadline,
  };
}

export function GmgTab({
  rows,
  onSaveRow,
  onUploadFile,
}: {
  rows: GmgRecord[];
  onSaveRow: (index: number, updated: GmgRecord, summary: string) => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
}) {
  const [subView, setSubView] = useState<GmgSubView>('fleet');
  const [search, setSearch] = useState('');
  const [funcFilters, setFuncFilters] = useState<string[]>([]);
  const [rawStatusGmgFilters, setRawStatusGmgFilters] = useState<string[]>([]);
  const [alarmFilters, setAlarmFilters] = useState<string[]>([]);
  const [tipoFilters, setTipoFilters] = useState<string[]>([]);
  const [ufFilters, setUfFilters] = useState<string[]>([]);
  const [cmFilters, setCmFilters] = useState<string[]>([]);

  // Starter Battery tracking filters
  const [batteryValidityFilters, setBatteryValidityFilters] = useState<BatteryValidityKey[]>([]);
  const [batteryStageFilters, setBatteryStageFilters] = useState<BatteryStageKey[]>([]);
  const [batteryModelFilters, setBatteryModelFilters] = useState<string[]>([]);
  const [selectedBatteryMonth, setSelectedBatteryMonth] = useState<string>('ALL');
  const [nearDeadlineOnly, setNearDeadlineOnly] = useState<boolean>(false);
  const [alertExpanded, setAlertExpanded] = useState<boolean>(true);
  const [alertShowAll, setAlertShowAll] = useState<boolean>(false);
  const [alertDismissed, setAlertDismissed] = useState<boolean>(false);

  const [editing, setEditing] = useState<{ index: number; draft: GmgRecord } | null>(null);
  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<{
    result: FailureAnalysisResult;
    analyzedAt: string;
  } | null>(null);

  const todayMidnightMs = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }, []);

  const hasBatteryColumns = useMemo(
    () =>
      rows.some((r) =>
        Boolean(
          r.prazoValidadeBateria ||
            r.modeloBateria ||
            r.previsaoTroca ||
            r.dataInstalacaoBateria
        )
      ),
    [rows]
  );

  const ufs = useMemo(
    () => Array.from(new Set(rows.map((r) => r.ufTel || r.uf).filter(Boolean))).sort(),
    [rows]
  );

  const cms = useMemo(
    () => Array.from(new Set(rows.map((r) => getCmLabel(r)).filter(Boolean))).sort(),
    [rows]
  );

  const tipos = useMemo(
    () => Array.from(new Set(rows.map((r) => r.tipo).filter(Boolean))).sort(),
    [rows]
  );

  const batteryModels = useMemo(
    () =>
      Array.from(
        new Set(rows.map((r) => (r.modeloBateria || '').trim()).filter(Boolean))
      ).sort(),
    [rows]
  );

  const enrichedRows = useMemo(
    () =>
      rows.map((row, index) => ({
        row,
        index,
        battery: computeBatteryMeta(row, todayMidnightMs),
      })),
    [rows, todayMidnightMs]
  );

  const matchesGmgFilters = useCallback(
    (
      { row, battery }: (typeof enrichedRows)[number],
      omit?: 'rawStatus' | 'cm'
    ) => {
      const q = search.trim().toLowerCase();
      if (
        funcFilters.length > 0 &&
        !funcFilters.includes(classifyFuncStatus(getStatusGmg(row)))
      ) {
        return false;
      }
      if (omit !== 'rawStatus' && rawStatusGmgFilters.length > 0) {
        const rawStatus = getStatusGmg(row) || 'Sem status';
        if (!rawStatusGmgFilters.includes(rawStatus)) {
          return false;
        }
      }
      if (
        alarmFilters.length > 0 &&
        !alarmFilters.includes(classifyAlarmStatus(getStatusAlarmistica(row)))
      ) {
        return false;
      }
      if (tipoFilters.length > 0 && !tipoFilters.includes(row.tipo || 'Sem tipo')) {
        return false;
      }
      const rowUf = row.ufTel || row.uf;
      const rowCm = getCmLabel(row) || 'Sem CM';
      if (ufFilters.length > 0 && !ufFilters.includes(rowUf)) return false;
      if (omit !== 'cm' && cmFilters.length > 0 && !cmFilters.includes(rowCm)) {
        return false;
      }

      if (
        batteryValidityFilters.length > 0 &&
        !batteryValidityFilters.includes(battery.validity)
      ) {
        return false;
      }
      if (
        batteryStageFilters.length > 0 &&
        !batteryStageFilters.includes(battery.stage)
      ) {
        return false;
      }
      if (
        batteryModelFilters.length > 0 &&
        !batteryModelFilters.includes((row.modeloBateria || '').trim() || 'Sem modelo')
      ) {
        return false;
      }
      if (nearDeadlineOnly && !battery.isApproachingDeadline) {
        return false;
      }

      if (!q) return true;
      return (
        row.cod.toLowerCase().includes(q) ||
        row.tipo.toLowerCase().includes(q) ||
        row.site.toLowerCase().includes(q) ||
        row.sigla.toLowerCase().includes(q) ||
        (row.ativo || '').toLowerCase().includes(q) ||
        (row.denominacaoAtivo || '').toLowerCase().includes(q) ||
        (row.cmSigla || '').toLowerCase().includes(q) ||
        rowCm.toLowerCase().includes(q) ||
        row.municipio.toLowerCase().includes(q) ||
        row.endereco.toLowerCase().includes(q) ||
        row.fabricante.toLowerCase().includes(q) ||
        (row.modeloBateria || '').toLowerCase().includes(q) ||
        (row.solicitacaoCompra || '').toLowerCase().includes(q) ||
        (row.osSubstituicao || '').toLowerCase().includes(q) ||
        row.falha.toLowerCase().includes(q) ||
        row.tecnico.toLowerCase().includes(q) ||
        row.numOs.toLowerCase().includes(q) ||
        getObsLabel(row).toLowerCase().includes(q)
      );
    },
    [
      search,
      funcFilters,
      rawStatusGmgFilters,
      alarmFilters,
      tipoFilters,
      ufFilters,
      cmFilters,
      batteryValidityFilters,
      batteryStageFilters,
      batteryModelFilters,
      nearDeadlineOnly,
    ]
  );

  const filteredWithIndex = useMemo(
    () => enrichedRows.filter((entry) => matchesGmgFilters(entry)),
    [enrichedRows, matchesGmgFilters]
  );

  const metrics = useMemo(() => {
    const total = filteredWithIndex.length;
    const funcOk = filteredWithIndex.filter(
      ({ row }) => classifyFuncStatus(getStatusGmg(row)) === 'OK'
    ).length;
    const funcNok = filteredWithIndex.filter(
      ({ row }) => classifyFuncStatus(getStatusGmg(row)) === 'NOK'
    ).length;
    const alarmOk = filteredWithIndex.filter(
      ({ row }) => classifyAlarmStatus(getStatusAlarmistica(row)) === 'OK'
    ).length;
    const alarmNok = filteredWithIndex.filter(
      ({ row }) => classifyAlarmStatus(getStatusAlarmistica(row)) === 'NOK'
    ).length;
    const alarmPendente = Math.max(0, total - alarmOk - alarmNok);
    const alarmClassified = alarmOk + alarmNok;
    const comFalha = filteredWithIndex.filter(({ row }) => Boolean(row.falha.trim())).length;
    const comExecucao = filteredWithIndex.filter(({ row }) =>
      Boolean(row.dataExecucao.trim() || row.cronogramaTestesCarga.trim())
    ).length;
    const distinctCms = new Set(
      filteredWithIndex.map(({ row }) => getCmLabel(row)).filter(Boolean)
    ).size;

    let totalBateriasUnidades = 0;
    let batVencidas = 0;
    let batAVencer = 0;
    let batValidas = 0;
    let batSubstituidas = 0;
    let batEmExecucao = 0;
    let batProximas = 0;

    for (const { battery } of filteredWithIndex) {
      totalBateriasUnidades += battery.qty;
      if (battery.validity === 'VENCIDO') batVencidas += 1;
      else if (battery.validity === 'A_VENCER') batAVencer += 1;
      else if (battery.validity === 'VALIDO') batValidas += 1;

      if (battery.stage === 'SUBSTITUIDA') batSubstituidas += 1;
      else if (battery.stage === 'EM_EXECUCAO') batEmExecucao += 1;

      if (battery.isApproachingDeadline) batProximas += 1;
    }

    return {
      total,
      funcOk,
      funcNok,
      funcOkPct: total > 0 ? Math.round((funcOk / total) * 100) : 0,
      alarmOk,
      alarmNok,
      alarmPendente,
      alarmClassified,
      alarmOkPct: alarmClassified > 0 ? Math.round((alarmOk / alarmClassified) * 100) : 0,
      comFalha,
      comExecucao,
      distinctCms,
      totalBateriasUnidades,
      batVencidas,
      batAVencer,
      batValidas,
      batSubstituidas,
      batEmExecucao,
      batProximas,
      batAlertCount: batVencidas + batAVencer,
    };
  }, [filteredWithIndex]);

  // In-screen battery alert summary across all active (non-replaced) GMG rows
  const batteryAlertSummary = useMemo(() => {
    const sortUrgency = (
      a: (typeof enrichedRows)[number],
      b: (typeof enrichedRows)[number]
    ) => {
      const da = a.battery.daysToDeadline ?? Number.MAX_SAFE_INTEGER;
      const db = b.battery.daysToDeadline ?? Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      return (a.row.site || '').localeCompare(b.row.site || '', 'pt-BR');
    };

    const vencidos = enrichedRows
      .filter(({ battery }) => battery.stage !== 'SUBSTITUIDA' && battery.validity === 'VENCIDO')
      .sort(sortUrgency);

    const aVencer = enrichedRows
      .filter(({ battery }) => battery.stage !== 'SUBSTITUIDA' && battery.validity === 'A_VENCER')
      .sort(sortUrgency);

    const vencidosUnits = vencidos.reduce((sum, item) => sum + item.battery.qty, 0);
    const aVencerUnits = aVencer.reduce((sum, item) => sum + item.battery.qty, 0);
    const semScOsVencidos = vencidos.filter((i) => i.battery.stage === 'PENDENTE').length;
    const semScOsAVencer = aVencer.filter((i) => i.battery.stage === 'PENDENTE').length;

    return {
      vencidos,
      aVencer,
      vencidosUnits,
      aVencerUnits,
      semScOsVencidos,
      semScOsAVencer,
      semScOsTotal: semScOsVencidos + semScOsAVencer,
      total: vencidos.length + aVencer.length,
    };
  }, [enrichedRows]);

  const globalBatteryAlertCount = batteryAlertSummary.total;

  // Monthly grouping for Baterias de Partida view
  const monthlySchedule = useMemo(() => {
    interface MonthBucket {
      monthKey: string;
      label: string;
      totalSites: number;
      totalUnits: number;
      vencido: number;
      aVencer: number;
      valido: number;
      substituidas: number;
      semOs: number;
    }
    const map = new Map<string, MonthBucket>();

    for (const { battery } of filteredWithIndex) {
      const key = battery.monthKey;
      let acc = map.get(key);
      if (!acc) {
        acc = {
          monthKey: key,
          label: formatMonthKeyLabel(key),
          totalSites: 0,
          totalUnits: 0,
          vencido: 0,
          aVencer: 0,
          valido: 0,
          substituidas: 0,
          semOs: 0,
        };
        map.set(key, acc);
      }
      acc.totalSites += 1;
      acc.totalUnits += battery.qty;
      if (battery.validity === 'VENCIDO') acc.vencido += 1;
      else if (battery.validity === 'A_VENCER') acc.aVencer += 1;
      else if (battery.validity === 'VALIDO') acc.valido += 1;

      if (battery.stage === 'SUBSTITUIDA') acc.substituidas += 1;
      else if (battery.stage === 'PENDENTE') acc.semOs += 1;
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.monthKey === 'SEM_PREVISAO') return 1;
      if (b.monthKey === 'SEM_PREVISAO') return -1;
      return a.monthKey.localeCompare(b.monthKey);
    });
  }, [filteredWithIndex]);

  const monthlyBatteryRows = useMemo(() => {
    const base =
      selectedBatteryMonth === 'ALL'
        ? filteredWithIndex
        : filteredWithIndex.filter(({ battery }) => battery.monthKey === selectedBatteryMonth);

    const priorityWeight = (b: BatteryMeta) => {
      if (b.stage === 'SUBSTITUIDA') return 4;
      if (b.validity === 'VENCIDO') return 0;
      if (b.validity === 'A_VENCER') return 1;
      if (b.validity === 'VALIDO') return 2;
      return 3;
    };

    return [...base].sort((a, b) => {
      const pw = priorityWeight(a.battery) - priorityWeight(b.battery);
      if (pw !== 0) return pw;
      const da = a.battery.targetDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const db = b.battery.targetDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      return (a.row.site || '').localeCompare(b.row.site || '', 'pt-BR');
    });
  }, [filteredWithIndex, selectedBatteryMonth]);

  const statusFuncChartData = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    enrichedRows.forEach((entry) => {
      if (!matchesGmgFilters(entry, 'rawStatus')) return;
      const label = getStatusGmg(entry.row) || 'Sem status';
      map.set(label, (map.get(label) || 0) + 1);
      total += 1;
    });
    return {
      total,
      items: Array.from(map.entries())
        .map(([label, value]) => {
          const cls = classifyFuncStatus(label);
          return {
            label,
            value,
            colorClass:
              cls === 'OK'
                ? 'bg-emerald-600'
                : cls === 'NOK'
                  ? 'bg-red-600'
                  : 'bg-amber-500',
          };
        })
        .sort((a, b) => b.value - a.value),
    };
  }, [enrichedRows, matchesGmgFilters]);

  const cmBreakdownChartData = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    enrichedRows.forEach((entry) => {
      if (!matchesGmgFilters(entry, 'cm')) return;
      const label = getCmLabel(entry.row) || 'Sem CM';
      map.set(label, (map.get(label) || 0) + 1);
      total += 1;
    });
    return {
      total,
      items: Array.from(map.entries())
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 12),
    };
  }, [enrichedRows, matchesGmgFilters]);

  const hasAnyFilters =
    funcFilters.length > 0 ||
    rawStatusGmgFilters.length > 0 ||
    alarmFilters.length > 0 ||
    tipoFilters.length > 0 ||
    ufFilters.length > 0 ||
    cmFilters.length > 0 ||
    batteryValidityFilters.length > 0 ||
    batteryStageFilters.length > 0 ||
    batteryModelFilters.length > 0 ||
    nearDeadlineOnly ||
    selectedBatteryMonth !== 'ALL' ||
    Boolean(search);

  const clearAllGmgFilters = () => {
    setFuncFilters([]);
    setRawStatusGmgFilters([]);
    setAlarmFilters([]);
    setTipoFilters([]);
    setUfFilters([]);
    setCmFilters([]);
    setBatteryValidityFilters([]);
    setBatteryStageFilters([]);
    setBatteryModelFilters([]);
    setNearDeadlineOnly(false);
    setSelectedBatteryMonth('ALL');
    setSearch('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await onSaveRow(
        editing.index,
        editing.draft,
        `GMG ${editing.draft.cod} (${editing.draft.site}) atualizado`
      );
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  const buildGmgAnalysisRequest = (g: GmgRecord): FailureAnalysisRequest => ({
    contextType: 'gmg',
    equipmentType: `GMG ${g.tipo || 'Gerador'} ${g.kva ? `${g.kva} kVA` : ''} ${g.fabricante ? `(${g.fabricante})` : ''}`.trim(),
    failureType: [
      g.falha,
      `Status GMG: ${getStatusGmg(g) || 'Pendente'}`,
      g.prazoValidadeBateria ? `Bateria: ${g.prazoValidadeBateria}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    alarmType: getStatusAlarmistica(g) || 'Supervisão GMG / Bateria de Partida',
    alarmDescription: [
      g.denominacaoAtivo ? `Ativo: ${g.denominacaoAtivo}` : '',
      g.observacaoGeral ? `Observação: ${g.observacaoGeral}` : '',
      g.obsAtualFunc ? `Obs. Funcionamento: ${g.obsAtualFunc}` : '',
      g.modeloBateria
        ? `Bateria de Partida: ${g.modeloBateria} · ${g.capacidadeBateria || '?'}Ah · ${g.tensaoBateria || '?'}V (Qtd ${g.qtdeBaterias || '1'})`
        : '',
      g.dataInstalacaoBateria ? `Instalação Bat.: ${g.dataInstalacaoBateria}` : '',
      g.prazoValidadeBateria ? `Validade Bat.: ${g.prazoValidadeBateria}` : '',
      g.horimetro ? `Horímetro: ${g.horimetro}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    affectation: g.statusGeral || 'Backup de energia do site',
    severity: g.osSubstituicao
      ? `OS ${g.osSubstituicao}`
      : g.numOs
        ? `OS ${g.numOs}`
        : g.falha || '',
    siteInfo: [g.cod, g.site, getCmLabel(g), g.municipio, g.ufTel || g.uf]
      .filter(Boolean)
      .join(' · '),
    fieldNotes: g.acaoAtualFunc || g.observacaoGeral || '',
  });

  const runGmgAnalysis = async (g: GmgRecord) => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await analyzeFieldFailure(buildGmgAnalysisRequest(g));
      setAiResult({ result: res.analysis, analyzedAt: res.analyzedAt });
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Falha ao consultar análise técnica por IA.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const openEditor = (index: number, row: GmgRecord) => {
    setEditing({
      index,
      draft: {
        ...row,
        statusGmg: getStatusGmg(row),
        statusAtualFunc: getStatusGmg(row),
        statusAlarmistica: getStatusAlarmistica(row),
        statusAtualAlarmistica: getStatusAlarmistica(row),
        observacaoGeral: getObsLabel(row),
      },
    });
    setAiResult(null);
    setAiError(null);
  };

  const buildGmgExportRows = (targetRows: typeof filteredWithIndex) =>
    targetRows.map(({ row, battery }) => ({
      COD: row.cod,
      TIPO: row.tipo,
      UF: row.ufTel || row.uf,
      Site: row.site,
      SIGLA: row.sigla,
      'CM SIGLA': row.cmSigla || '',
      CM: getCmLabel(row),
      'Município': row.municipio,
      'Endereço': row.endereco,
      Ativo: row.ativo || '',
      'Denominação Ativo': row.denominacaoAtivo || '',
      'STATUS GMG': getStatusGmg(row),
      'Capacidade Nominal GMG (KVA)': row.kva,
      'Data Instalação Bateria de Partida': row.dataInstalacaoBateria || '',
      'MODELO BATERIA': row.modeloBateria || '',
      'Capacidade Bateria (Ah)': row.capacidadeBateria || '',
      'Tensão Banco Baterias (V)': row.tensaoBateria || '',
      'Data Fabricação Bateria': row.dataFabricacaoBateria || '',
      'Prazo de validade': row.prazoValidadeBateria || formatBatteryValidityLabel(battery.validity),
      'Dias até Limite': battery.daysToDeadline !== null ? battery.daysToDeadline : '',
      'Qtde de Baterias': row.qtdeBaterias || '',
      'Solicitação de compra': row.solicitacaoCompra || '',
      'Previsão de Troca': row.previsaoTroca || '',
      'NOVA PREVISÃO': row.novaPrevisaoTroca || '',
      'Mês Previsão': battery.monthKey === 'SEM_PREVISAO' ? '' : battery.monthKey,
      'OS DA SUBSTITUIÇÃO': row.osSubstituicao || row.numOs || '',
      'DATA DA TROCA': row.dataTroca || '',
      'Observação': getObsLabel(row),
    }));

  const exportFullGmgCsv = (targetRows: typeof filteredWithIndex, fileName: string) => {
    exportRowsToCsv(fileName, buildGmgExportRows(targetRows));
  };

  const exportFullGmgExcel = (
    targetRows: typeof filteredWithIndex,
    fileName: string,
    sheetName: string
  ) => {
    exportRowsToExcel(fileName, [{ name: sheetName, rows: buildGmgExportRows(targetRows) }]);
  };

  const exportBatteryAlertExcel = () => {
    const allAlerts = [...batteryAlertSummary.vencidos, ...batteryAlertSummary.aVencer];
    exportRowsToExcel('alerta-baterias-partida-gmgs.xlsx', [
      { name: 'Todos Alertas', rows: buildGmgExportRows(allAlerts) },
      { name: 'Vencidos', rows: buildGmgExportRows(batteryAlertSummary.vencidos) },
      { name: 'A Vencer', rows: buildGmgExportRows(batteryAlertSummary.aVencer) },
    ]);
  };

  return (
    <div className="space-y-6">
      {/* Top Sub-View Bar + Upload / Export Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setSubView('fleet')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              subView === 'fleet'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Zap className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            Parque de GMGs
          </button>

          <button
            type="button"
            onClick={() => setSubView('batteries')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              subView === 'batteries'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <BatteryCharging className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            Baterias de Partida · Vencimento por Mês
            {globalBatteryAlertCount > 0 && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                {globalBatteryAlertCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
            <CloudUpload className="h-3.5 w-3.5" />
            Importar Planilha
            <input
              type="file"
              accept=".csv,.xlsx,.xlsm,.xls"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) await onUploadFile(file);
              }}
            />
          </label>

          <button
            type="button"
            onClick={() =>
              exportFullGmgExcel(
                subView === 'batteries' ? monthlyBatteryRows : filteredWithIndex,
                subView === 'batteries'
                  ? 'gmgs-baterias-vencimento-mensal.xlsx'
                  : 'gmgs-vco-export.xlsx',
                subView === 'batteries' ? 'Baterias Partida' : 'GMGs'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Exportar Excel
          </button>

          <button
            type="button"
            onClick={() =>
              exportFullGmgCsv(
                subView === 'batteries' ? monthlyBatteryRows : filteredWithIndex,
                subView === 'batteries'
                  ? 'gmgs-baterias-vencimento-mensal.csv'
                  : 'gmgs-vco-export.csv'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar CSV
          </button>
        </div>
      </div>

      {/* In-Screen Starter Battery Alert (Vencidos & A Vencer) */}
      {hasBatteryColumns && batteryAlertSummary.total > 0 && (
        alertDismissed ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/50 px-4 py-2 text-xs dark:border-amber-900/60 dark:bg-amber-950/20">
            <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="font-medium">
                Alerta de Baterias de Partida oculto ·{' '}
                <span className="font-mono tabular-nums text-red-700 dark:text-red-300">
                  {batteryAlertSummary.vencidos.length} vencidas
                </span>{' '}
                ·{' '}
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  {batteryAlertSummary.aVencer.length} a vencer
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setAlertDismissed(false);
                setAlertExpanded(true);
              }}
              className="whitespace-nowrap font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Reexibir alerta em tela
            </button>
          </div>
        ) : (
          <section
            aria-label="Alerta em tela de Baterias de Partida Vencidas e A Vencer"
            className={`rounded-lg border ${
              batteryAlertSummary.vencidos.length > 0
                ? 'border-red-200 bg-red-50/40 dark:border-red-900/60 dark:bg-red-950/20'
                : 'border-amber-200 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertTriangle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    batteryAlertSummary.vencidos.length > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Alerta de Baterias de Partida · Vencidas e A Vencer
                  </h2>
                  <p className="mt-0.5 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    <span className="font-semibold text-red-700 dark:text-red-300">
                      {batteryAlertSummary.vencidos.length}{' '}
                      {batteryAlertSummary.vencidos.length === 1 ? 'site vencido' : 'sites vencidos'}
                    </span>{' '}
                    ({batteryAlertSummary.vencidosUnits} bat.) ·{' '}
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
                      {batteryAlertSummary.aVencer.length}{' '}
                      {batteryAlertSummary.aVencer.length === 1 ? 'site a vencer' : 'sites a vencer'}
                    </span>{' '}
                    ({batteryAlertSummary.aVencerUnits} bat.)
                    {batteryAlertSummary.semScOsTotal > 0 && (
                      <> · {batteryAlertSummary.semScOsTotal} sem SC/OS registrada</>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {batteryAlertSummary.vencidos.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubView('batteries');
                      setBatteryValidityFilters(['VENCIDO']);
                      setNearDeadlineOnly(false);
                      setSelectedBatteryMonth('ALL');
                    }}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      subView === 'batteries' &&
                      batteryValidityFilters.length === 1 &&
                      batteryValidityFilters[0] === 'VENCIDO'
                        ? 'border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-600'
                        : 'border-red-200 bg-white text-red-700 hover:bg-red-50 dark:border-red-900/70 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/40'
                    }`}
                  >
                    Filtrar Vencidos
                    <span className="font-mono tabular-nums">
                      ({batteryAlertSummary.vencidos.length})
                    </span>
                  </button>
                )}

                {batteryAlertSummary.aVencer.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubView('batteries');
                      setBatteryValidityFilters(['A_VENCER']);
                      setNearDeadlineOnly(false);
                      setSelectedBatteryMonth('ALL');
                    }}
                    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      subView === 'batteries' &&
                      batteryValidityFilters.length === 1 &&
                      batteryValidityFilters[0] === 'A_VENCER'
                        ? 'border-amber-600 bg-amber-600 text-white dark:border-amber-500 dark:bg-amber-600'
                        : 'border-amber-200 bg-white text-amber-700 hover:bg-amber-50 dark:border-amber-900/70 dark:bg-slate-900 dark:text-amber-300 dark:hover:bg-amber-950/40'
                    }`}
                  >
                    Filtrar A Vencer
                    <span className="font-mono tabular-nums">
                      ({batteryAlertSummary.aVencer.length})
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSubView('batteries');
                    setBatteryValidityFilters(['VENCIDO', 'A_VENCER']);
                    setNearDeadlineOnly(false);
                    setSelectedBatteryMonth('ALL');
                  }}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    subView === 'batteries' &&
                    batteryValidityFilters.length === 2 &&
                    batteryValidityFilters.includes('VENCIDO') &&
                    batteryValidityFilters.includes('A_VENCER')
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  Ver Cronograma
                </button>

                <button
                  type="button"
                  onClick={exportBatteryAlertExcel}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 bg-white px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/70 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Exportar Excel
                </button>

                {alertExpanded &&
                  (batteryAlertSummary.vencidos.length > 4 ||
                    batteryAlertSummary.aVencer.length > 4) && (
                    <button
                      type="button"
                      onClick={() => setAlertShowAll((prev) => !prev)}
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        alertShowAll
                          ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-600'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {alertShowAll ? (
                        <>
                          <Minimize2 className="h-3.5 w-3.5" />
                          Compactar
                        </>
                      ) : (
                        <>
                          <Maximize2 className="h-3.5 w-3.5" />
                          Mostrar todos
                        </>
                      )}
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() => setAlertExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {alertExpanded ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      Recolher
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      Listar sites
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setAlertDismissed(true)}
                  title="Ocultar alerta nesta sessão"
                  aria-label="Ocultar alerta"
                  className="rounded-md p-1 text-slate-500 hover:bg-white/80 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {alertExpanded && (
              <div className="grid grid-cols-1 divide-y divide-slate-200/80 border-t border-slate-200/80 bg-white/85 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900/80 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                {/* Vencidos List */}
                <div className="p-3.5">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.06em] text-red-700 dark:text-red-300">
                    <span>Vencidos · Prioridade Imediata</span>
                    <span className="font-mono tabular-nums">
                      {batteryAlertSummary.vencidos.length}{' '}
                      {batteryAlertSummary.vencidos.length === 1 ? 'site' : 'sites'} ·{' '}
                      {batteryAlertSummary.semScOsVencidos} sem SC/OS
                    </span>
                  </div>
                  {batteryAlertSummary.vencidos.length === 0 ? (
                    <p className="py-3 text-xs text-slate-500 dark:text-slate-400">
                      Nenhuma bateria vencida em aberto.
                    </p>
                  ) : (
                    <div
                      className={`divide-y divide-slate-100 pr-1 dark:divide-slate-800/80 ${
                        alertShowAll ? '' : 'max-h-52 overflow-y-auto'
                      }`}
                    >
                      {batteryAlertSummary.vencidos.map(({ row, index, battery }) => {
                        const cmName = getCmLabel(row) || 'Sem CM';
                        const scOs =
                          row.osSubstituicao || row.numOs
                            ? `OS ${row.osSubstituicao || row.numOs}`
                            : row.solicitacaoCompra
                              ? `SC ${row.solicitacaoCompra}`
                              : 'Sem SC/OS';
                        return (
                          <button
                            key={row.id}
                            type="button"
                            onClick={() => openEditor(index, row)}
                            className="flex w-full items-center justify-between gap-3 py-2 text-left transition-colors hover:bg-red-50/60 dark:hover:bg-red-950/30"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {row.site || '—'}{' '}
                                <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                  · {row.cod}
                                </span>
                              </div>
                              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {row.cmSigla ? `${row.cmSigla} (${cmName})` : cmName} ·{' '}
                                {row.municipio || '—'} · {row.modeloBateria || 'Bat. Partida'} (
                                {battery.qty} un.)
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                              <div className="font-semibold text-red-600 dark:text-red-400">
                                {battery.daysToDeadline !== null
                                  ? battery.daysToDeadline < 0
                                    ? `Vencido há ${Math.abs(battery.daysToDeadline)}d`
                                    : battery.daysToDeadline === 0
                                      ? 'Vence hoje'
                                      : `${battery.targetDateStr}`
                                  : battery.targetDateStr || 'Vencido'}
                              </div>
                              <div
                                className={
                                  battery.stage === 'PENDENTE'
                                    ? 'text-red-700 dark:text-red-300'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {battery.targetDateStr ? `${battery.targetDateStr} · ` : ''}
                                {scOs}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {!alertShowAll && batteryAlertSummary.vencidos.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setAlertShowAll(true)}
                      className="mt-2 w-full rounded-md border border-dashed border-red-200 py-1.5 text-center text-[11px] font-medium text-red-700 transition-colors hover:bg-red-50/70 dark:border-red-900/70 dark:text-red-300 dark:hover:bg-red-950/30"
                    >
                      Mostrar todos os {batteryAlertSummary.vencidos.length} sites vencidos
                    </button>
                  )}
                </div>

                {/* A Vencer List */}
                <div className="p-3.5">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.06em] text-amber-700 dark:text-amber-300">
                    <span>A Vencer · Troca Programada</span>
                    <span className="font-mono tabular-nums">
                      {batteryAlertSummary.aVencer.length}{' '}
                      {batteryAlertSummary.aVencer.length === 1 ? 'site' : 'sites'} ·{' '}
                      {batteryAlertSummary.semScOsAVencer} sem SC/OS
                    </span>
                  </div>
                  {batteryAlertSummary.aVencer.length === 0 ? (
                    <p className="py-3 text-xs text-slate-500 dark:text-slate-400">
                      Nenhuma bateria classificada como a vencer.
                    </p>
                  ) : (
                    <div
                      className={`divide-y divide-slate-100 pr-1 dark:divide-slate-800/80 ${
                        alertShowAll ? '' : 'max-h-52 overflow-y-auto'
                      }`}
                    >
                      {batteryAlertSummary.aVencer.map(({ row, index, battery }) => {
                        const cmName = getCmLabel(row) || 'Sem CM';
                        const scOs =
                          row.osSubstituicao || row.numOs
                            ? `OS ${row.osSubstituicao || row.numOs}`
                            : row.solicitacaoCompra
                              ? `SC ${row.solicitacaoCompra}`
                              : 'Sem SC/OS';
                        return (
                          <button
                            key={row.id}
                            type="button"
                            onClick={() => openEditor(index, row)}
                            className="flex w-full items-center justify-between gap-3 py-2 text-left transition-colors hover:bg-amber-50/60 dark:hover:bg-amber-950/30"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {row.site || '—'}{' '}
                                <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                                  · {row.cod}
                                </span>
                              </div>
                              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {row.cmSigla ? `${row.cmSigla} (${cmName})` : cmName} ·{' '}
                                {row.municipio || '—'} · {row.modeloBateria || 'Bat. Partida'} (
                                {battery.qty} un.)
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                              <div className="font-semibold text-amber-700 dark:text-amber-300">
                                {battery.daysToDeadline !== null
                                  ? battery.daysToDeadline < 0
                                    ? `Limite há ${Math.abs(battery.daysToDeadline)}d`
                                    : battery.daysToDeadline === 0
                                      ? 'Vence hoje'
                                      : `Faltam ${battery.daysToDeadline}d`
                                  : 'A vencer'}
                              </div>
                              <div
                                className={
                                  battery.stage === 'PENDENTE'
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {battery.targetDateStr ? `${battery.targetDateStr} · ` : ''}
                                {scOs}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {!alertShowAll && batteryAlertSummary.aVencer.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setAlertShowAll(true)}
                      className="mt-2 w-full rounded-md border border-dashed border-amber-200 py-1.5 text-center text-[11px] font-medium text-amber-700 transition-colors hover:bg-amber-50/70 dark:border-amber-900/70 dark:text-amber-300 dark:hover:bg-amber-950/30"
                    >
                      Mostrar todos os {batteryAlertSummary.aVencer.length} sites a vencer
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )
      )}

      {subView === 'fleet' ? (
        <>
          {/* KPI Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Parque de GMGs</span>
                <Zap className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {metrics.total.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {metrics.distinctCms} CMs atendidos · {metrics.totalBateriasUnidades} baterias
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Status GMG OK</span>
                <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {metrics.funcOkPct}%
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {metrics.funcOk} OK · {metrics.funcNok} NOK
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setSubView('batteries');
                setBatteryValidityFilters(['VENCIDO', 'A_VENCER']);
              }}
              className="rounded-lg border border-slate-200 bg-white p-5 text-left transition-colors hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-700"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Baterias · Vencidas / A Vencer</span>
                <BatteryCharging className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {metrics.batAlertCount.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-red-600 dark:text-red-400">
                  {metrics.batVencidas} vencidas
                </span>{' '}
                ·{' '}
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  {metrics.batAVencer} a vencer
                </span>{' '}
                · {metrics.batValidas} válidas
              </p>
            </button>

            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>
                  {hasBatteryColumns ? 'Trocas & OS Baterias' : 'Falhas & Testes de Carga'}
                </span>
                <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {hasBatteryColumns
                  ? metrics.batSubstituidas.toLocaleString('pt-BR')
                  : metrics.comFalha.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {hasBatteryColumns
                  ? `${metrics.batSubstituidas} trocadas · ${metrics.batEmExecucao} com OS / entregue`
                  : `${metrics.comFalha} falhas · ${metrics.comExecucao} com execução`}
              </p>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <HorizontalRankedBars
              title="Status do GMG"
              subtitle="Clique em um ou mais status para filtrar os geradores"
              items={statusFuncChartData.items}
              totalValue={statusFuncChartData.total}
              selectedLabels={rawStatusGmgFilters}
              onSelect={(label) =>
                setRawStatusGmgFilters((prev) => toggleItem(prev, label))
              }
              onClear={() => setRawStatusGmgFilters([])}
              maxListHeightClass="max-h-[280px]"
            />
            <HorizontalRankedBars
              title="GMGs por Centro de Manutenção (CM)"
              subtitle="Clique em um ou mais CMs para filtrar os geradores"
              items={cmBreakdownChartData.items}
              totalValue={cmBreakdownChartData.total}
              selectedLabels={cmFilters}
              onSelect={(label) => setCmFilters((prev) => toggleItem(prev, label))}
              onClear={() => setCmFilters([])}
            />
          </div>

          {/* Fleet Table Section */}
          <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
              <div className="flex flex-1 flex-wrap items-center gap-2.5">
                <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar COD, Ativo, Site, Modelo, OS, SC..."
                    className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
                  />
                </div>

                <MultiSelectFilter
                  variant="toolbar"
                  accent="blue"
                  prefix="Validade Bat."
                  placeholder="Todas"
                  options={[
                    { value: 'VENCIDO', label: 'Vencido' },
                    { value: 'A_VENCER', label: 'A vencer' },
                    { value: 'VALIDO', label: 'Válido' },
                    { value: 'SEM_PRAZO', label: 'Sem prazo' },
                  ]}
                  selected={batteryValidityFilters}
                  onChange={(next) => setBatteryValidityFilters(next as BatteryValidityKey[])}
                  className="min-w-[160px]"
                />

                <MultiSelectFilter
                  variant="toolbar"
                  accent="blue"
                  prefix="Status GMG"
                  placeholder="Todos"
                  options={[
                    { value: 'OK', label: 'OK' },
                    { value: 'NOK', label: 'NOK' },
                    { value: 'INATIVO', label: 'Desativado / Furtado' },
                    { value: 'PENDENTE', label: 'Sem Status' },
                  ]}
                  selected={funcFilters}
                  onChange={setFuncFilters}
                  className="min-w-[150px]"
                />

                <MultiSelectFilter
                  variant="toolbar"
                  accent="blue"
                  prefix="Tipo"
                  placeholder="Todos"
                  options={tipos.map((t) => ({ value: t, label: t }))}
                  selected={tipoFilters}
                  onChange={setTipoFilters}
                  className="min-w-[130px]"
                />

                <MultiSelectFilter
                  variant="toolbar"
                  accent="blue"
                  prefix="UF"
                  placeholder="Todos"
                  options={ufs.map((u) => ({ value: u, label: u }))}
                  selected={ufFilters}
                  onChange={setUfFilters}
                  className="min-w-[115px]"
                />

                <MultiSelectFilter
                  variant="toolbar"
                  accent="blue"
                  prefix="CM"
                  placeholder="Todos"
                  options={cms.map((c) => ({ value: c, label: c }))}
                  selected={cmFilters}
                  onChange={setCmFilters}
                  className="min-w-[155px]"
                />

                {hasAnyFilters && (
                  <button
                    type="button"
                    onClick={clearAllGmgFilters}
                    className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={filteredWithIndex.length === 0}
                onClick={() =>
                  exportFullGmgExcel(
                    filteredWithIndex,
                    'gmgs-filtrados.xlsx',
                    'GMGs'
                  )
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Exportar Excel
                <span className="font-mono tabular-nums">
                  ({filteredWithIndex.length})
                </span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <th className="px-4 py-3">COD / Ativo</th>
                    <th className="px-4 py-3">Site / Denominação</th>
                    <th className="px-4 py-3">UF / CM / Município</th>
                    <th className="px-4 py-3">Status GMG</th>
                    <th className="px-4 py-3">Bateria de Partida</th>
                    <th className="px-4 py-3">Validade / Previsão</th>
                    <th className="px-4 py-3">SC / OS / Data Troca</th>
                    <th className="px-4 py-3">Observação</th>
                    <th className="px-4 py-3 text-right">Inspecionar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredWithIndex.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        Nenhum GMG encontrado para os filtros aplicados.
                      </td>
                    </tr>
                  ) : (
                    filteredWithIndex.map(({ row, index, battery }) => {
                      const statusGmg = getStatusGmg(row);
                      const funcKind = classifyFuncStatus(statusGmg);
                      const cmName = getCmLabel(row);
                      const obs = row.acaoAtualFunc || getObsLabel(row);

                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="whitespace-nowrap px-4 py-2.5">
                            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {row.cod || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {row.ativo || row.tipo || '—'}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {row.site || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {row.denominacaoAtivo ||
                                [row.sigla, row.kva ? `${row.kva} kVA` : '', row.fabricante]
                                  .filter(Boolean)
                                  .join(' · ') ||
                                '—'}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-mono text-[11px] font-medium text-slate-700 dark:text-slate-200">
                              {row.ufTel || row.uf || '—'} ·{' '}
                              {row.cmSigla ? `${row.cmSigla} (${cmName || '—'})` : cmName || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {row.municipio || '—'}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5">
                            <span
                              className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-medium ${
                                funcKind === 'OK'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : funcKind === 'NOK'
                                    ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {statusGmg || 'Pendente'}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-[11px] text-slate-700 dark:text-slate-200">
                            <div className="font-mono font-semibold">
                              {row.modeloBateria || row.mesAnoBateria || '—'}
                            </div>
                            {(row.capacidadeBateria || row.tensaoBateria || row.qtdeBaterias) && (
                              <div className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                                {[
                                  row.capacidadeBateria ? `${row.capacidadeBateria}Ah` : '',
                                  row.tensaoBateria ? `${row.tensaoBateria}V` : '',
                                  row.qtdeBaterias ? `${row.qtdeBaterias}x` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5">
                            <span
                              className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${
                                battery.validity === 'VENCIDO'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : battery.validity === 'A_VENCER'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                    : battery.validity === 'VALIDO'
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {row.prazoValidadeBateria ||
                                formatBatteryValidityLabel(battery.validity)}
                            </span>
                            {battery.targetDateStr && (
                              <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                                Prev.: {battery.targetDateStr}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            <div>
                              {row.solicitacaoCompra ? `SC ${row.solicitacaoCompra}` : '—'}
                              {row.osSubstituicao || row.numOs
                                ? ` · OS ${row.osSubstituicao || row.numOs}`
                                : ''}
                            </div>
                            {row.dataTroca && (
                              <div className="text-emerald-600 dark:text-emerald-400">
                                Troca: {row.dataTroca}
                              </div>
                            )}
                          </td>
                          <td className="max-w-[230px] px-4 py-2.5">
                            <p className="line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                              {obs || '—'}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => openEditor(index, row)}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Editar
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Dedicated Screen: Baterias de Partida · Vencimento por Mês */
        <>
          {/* Battery KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Baterias Monitoradas</span>
                <BatteryCharging className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {metrics.totalBateriasUnidades.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {metrics.total} sites GMG · {metrics.distinctCms} CMs
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setBatteryValidityFilters((prev) =>
                  prev.length === 1 && prev[0] === 'VENCIDO' ? [] : ['VENCIDO']
                );
                setNearDeadlineOnly(false);
              }}
              className={`rounded-lg border p-5 text-left transition-colors ${
                batteryValidityFilters.length === 1 && batteryValidityFilters[0] === 'VENCIDO'
                  ? 'border-red-500 bg-red-50/40 dark:border-red-600 dark:bg-red-950/20'
                  : 'border-slate-200 bg-white hover:border-red-300 dark:border-slate-800 dark:bg-slate-900'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Prazo Vencido</span>
                <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
                {metrics.batVencidas.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                Clique para isolar vencidas
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setNearDeadlineOnly((prev) => !prev);
              }}
              className={`rounded-lg border p-5 text-left transition-colors ${
                nearDeadlineOnly
                  ? 'border-amber-500 bg-amber-50/40 dark:border-amber-600 dark:bg-amber-950/20'
                  : 'border-slate-200 bg-white hover:border-amber-300 dark:border-slate-800 dark:bg-slate-900'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Próx. Data Limite / A Vencer</span>
                <CalendarClock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                {metrics.batProximas.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {metrics.batAVencer} a vencer · janela ≤ 90 dias pendente
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setBatteryStageFilters((prev) =>
                  prev.length === 1 && prev[0] === 'SUBSTITUIDA' ? [] : ['SUBSTITUIDA']
                );
              }}
              className={`rounded-lg border p-5 text-left transition-colors ${
                batteryStageFilters.length === 1 && batteryStageFilters[0] === 'SUBSTITUIDA'
                  ? 'border-emerald-500 bg-emerald-50/40 dark:border-emerald-600 dark:bg-emerald-950/20'
                  : 'border-slate-200 bg-white hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900'
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Substituídas / Válidas</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {metrics.batSubstituidas.toLocaleString('pt-BR')}
              </p>
              <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {metrics.batValidas} válidas · {metrics.batEmExecucao} com OS / entrega
              </p>
            </button>
          </div>

          {/* Dedicated Battery Filters */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar site, COD, modelo bateria, SC, OS..."
                  className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <MultiSelectFilter
                variant="toolbar"
                accent="blue"
                prefix="Validade"
                placeholder="Todas"
                options={[
                  { value: 'VENCIDO', label: 'Vencido' },
                  { value: 'A_VENCER', label: 'A vencer' },
                  { value: 'VALIDO', label: 'Válido' },
                  { value: 'SEM_PRAZO', label: 'Sem prazo' },
                ]}
                selected={batteryValidityFilters}
                onChange={(next) => setBatteryValidityFilters(next as BatteryValidityKey[])}
                className="min-w-[155px]"
              />

              <MultiSelectFilter
                variant="toolbar"
                accent="blue"
                prefix="Tratativa"
                placeholder="Todas"
                options={[
                  { value: 'PENDENTE', label: 'Sem SC / OS' },
                  { value: 'EM_EXECUCAO', label: 'Com OS / Entregue' },
                  { value: 'SUBSTITUIDA', label: 'Já substituída' },
                ]}
                selected={batteryStageFilters}
                onChange={(next) => setBatteryStageFilters(next as BatteryStageKey[])}
                className="min-w-[170px]"
              />

              <MultiSelectFilter
                variant="toolbar"
                accent="blue"
                prefix="Modelo"
                placeholder="Todos"
                options={batteryModels.map((m) => ({ value: m, label: m }))}
                selected={batteryModelFilters}
                onChange={setBatteryModelFilters}
                className="min-w-[140px]"
              />

              <MultiSelectFilter
                variant="toolbar"
                accent="blue"
                prefix="CM"
                placeholder="Todos"
                options={cms.map((c) => ({ value: c, label: c }))}
                selected={cmFilters}
                onChange={setCmFilters}
                className="min-w-[150px]"
              />

              <button
                type="button"
                onClick={() => setNearDeadlineOnly((prev) => !prev)}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  nearDeadlineOnly
                    ? 'border-amber-500 bg-amber-50 text-amber-800 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                Vencimento próximo / em atraso
              </button>

              {hasAnyFilters && (
                <button
                  type="button"
                  onClick={clearAllGmgFilters}
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          </div>

          {/* Monthly Expiration Cards Grid */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                  Cronograma por mês · Previsão / Nova Previsão de Troca
                </p>
                <h2 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Sites por mês de vencimento da bateria de partida
                </h2>
              </div>
              {selectedBatteryMonth !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSelectedBatteryMonth('ALL')}
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Ver todos os meses
                </button>
              )}
            </div>

            {monthlySchedule.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum site encontrado para os filtros de bateria selecionados.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                <button
                  type="button"
                  onClick={() => setSelectedBatteryMonth('ALL')}
                  className={`rounded-lg border p-3 text-left transition-colors ${
                    selectedBatteryMonth === 'ALL'
                      ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                      : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <span>Todos os meses</span>
                    <Calendar className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  </div>
                  <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {filteredWithIndex.length}
                    <span className="ml-1 text-xs font-normal text-slate-500">sites</span>
                  </p>
                  <p className="mt-1 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {metrics.batVencidas} venc. · {metrics.batAVencer} a vencer
                  </p>
                </button>

                {monthlySchedule.map((m) => {
                  const selected = selectedBatteryMonth === m.monthKey;
                  const hasUrgency = m.vencido > 0 || m.aVencer > 0;
                  const total = Math.max(1, m.totalSites);
                  const vencPct = Math.round((m.vencido / total) * 100);
                  const avPct = Math.round((m.aVencer / total) * 100);
                  const valPct = Math.max(0, 100 - vencPct - avPct);

                  return (
                    <button
                      key={m.monthKey}
                      type="button"
                      onClick={() =>
                        setSelectedBatteryMonth((prev) =>
                          prev === m.monthKey ? 'ALL' : m.monthKey
                        )
                      }
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                          : hasUrgency
                            ? 'border-amber-200 bg-white hover:border-amber-400 dark:border-amber-900/60 dark:bg-slate-950 dark:hover:border-amber-700'
                            : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {m.label}
                        </span>
                        {m.vencido > 0 ? (
                          <span className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-700 dark:bg-red-950/70 dark:text-red-300">
                            {m.vencido} venc.
                          </span>
                        ) : m.aVencer > 0 ? (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-700 dark:bg-amber-950/70 dark:text-amber-300">
                            {m.aVencer} a vencer
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                            Em dia
                          </span>
                        )}
                      </div>

                      <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {m.totalSites}
                        <span className="ml-1 text-xs font-normal text-slate-500">
                          {m.totalSites === 1 ? 'site' : 'sites'} ({m.totalUnits} bat.)
                        </span>
                      </p>

                      <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        {vencPct > 0 && (
                          <div className="bg-red-600" style={{ width: `${vencPct}%` }} />
                        )}
                        {avPct > 0 && (
                          <div className="bg-amber-500" style={{ width: `${avPct}%` }} />
                        )}
                        {valPct > 0 && (
                          <div className="bg-emerald-500" style={{ width: `${valPct}%` }} />
                        )}
                      </div>

                      <p className="mt-1.5 text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                        {m.substituidas} trocadas · {m.semOs} sem OS
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Monthly Sites Detail Table */}
          <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Acompanhamento de Baterias de Partida{' '}
                  {selectedBatteryMonth !== 'ALL'
                    ? `· ${formatMonthKeyLabel(selectedBatteryMonth)}`
                    : '· Todos os meses'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {monthlyBatteryRows.length.toLocaleString('pt-BR')} sites ordenados por urgência e
                  data limite de troca
                </p>
              </div>
              <button
                type="button"
                disabled={monthlyBatteryRows.length === 0}
                onClick={() =>
                  exportFullGmgExcel(
                    monthlyBatteryRows,
                    selectedBatteryMonth !== 'ALL'
                      ? `baterias-partida-${selectedBatteryMonth}.xlsx`
                      : 'baterias-partida-gmgs.xlsx',
                    'Baterias Partida'
                  )
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Exportar Excel
                <span className="font-mono tabular-nums">
                  ({monthlyBatteryRows.length})
                </span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    <th className="px-4 py-3">Site / COD / Ativo</th>
                    <th className="px-4 py-3">UF / CM / Município</th>
                    <th className="px-4 py-3">Modelo / Cap. / Qtde</th>
                    <th className="px-4 py-3">Instalação / Fabr.</th>
                    <th className="px-4 py-3">Prazo Validade</th>
                    <th className="px-4 py-3">Previsão / Nova Prev.</th>
                    <th className="px-4 py-3">SC / OS / Data Troca</th>
                    <th className="px-4 py-3">Observação</th>
                    <th className="px-4 py-3 text-right">Editar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {monthlyBatteryRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        Nenhum site encontrado para este mês e filtros.
                      </td>
                    </tr>
                  ) : (
                    monthlyBatteryRows.map(({ row, index, battery }) => {
                      const cmName = getCmLabel(row);
                      const obs = getObsLabel(row);
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {row.site || '—'}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {row.cod}
                              {row.ativo ? ` · ${row.ativo}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-mono text-[11px] font-medium text-slate-700 dark:text-slate-200">
                              {row.ufTel || row.uf || '—'} ·{' '}
                              {row.cmSigla ? `${row.cmSigla} (${cmName || '—'})` : cmName || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {row.municipio || '—'}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-200">
                            <div className="font-semibold">{row.modeloBateria || '—'}</div>
                            <div className="text-slate-500 dark:text-slate-400">
                              {row.capacidadeBateria ? `${row.capacidadeBateria}Ah` : '—'} ·{' '}
                              {row.tensaoBateria ? `${row.tensaoBateria}V` : '—'} · {battery.qty} un.
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            <div>Inst: {row.dataInstalacaoBateria || '—'}</div>
                            <div className="text-slate-400">
                              Fab: {row.dataFabricacaoBateria || '—'}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5">
                            <span
                              className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${
                                battery.validity === 'VENCIDO'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : battery.validity === 'A_VENCER'
                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                    : battery.validity === 'VALIDO'
                                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {row.prazoValidadeBateria ||
                                formatBatteryValidityLabel(battery.validity)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums">
                            <div className="font-semibold text-slate-800 dark:text-slate-200">
                              {row.novaPrevisaoTroca || row.previsaoTroca || battery.targetDateStr || '—'}
                              {battery.isEstimatedDate && (
                                <span className="ml-1 text-[10px] font-normal text-slate-400">
                                  (est.)
                                </span>
                              )}
                            </div>
                            {battery.stage === 'SUBSTITUIDA' ? (
                              <div className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                                Substituída
                              </div>
                            ) : battery.daysToDeadline !== null ? (
                              <div
                                className={`text-[10.5px] ${
                                  battery.daysToDeadline < 0
                                    ? 'font-semibold text-red-600 dark:text-red-400'
                                    : battery.daysToDeadline <= 90
                                      ? 'font-semibold text-amber-600 dark:text-amber-400'
                                      : 'text-slate-400'
                                }`}
                              >
                                {battery.daysToDeadline < 0
                                  ? `Limite há ${Math.abs(battery.daysToDeadline)}d`
                                  : battery.daysToDeadline === 0
                                    ? 'Vence hoje'
                                    : `Faltam ${battery.daysToDeadline}d`}
                              </div>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            <div>SC: {row.solicitacaoCompra || '—'}</div>
                            <div>OS: {row.osSubstituicao || row.numOs || '—'}</div>
                            {row.dataTroca && (
                              <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                                Troca: {row.dataTroca}
                              </div>
                            )}
                          </td>
                          <td className="max-w-[220px] px-4 py-2.5">
                            <p className="line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                              {obs || '—'}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => openEditor(index, row)}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Editar
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* GMG Inspector & Editor Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
          <form
            onSubmit={handleSave}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  GMG {editing.draft.cod} — {editing.draft.site}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {editing.draft.ativo || editing.draft.sigla || '—'} · CM{' '}
                  {editing.draft.cmSigla
                    ? `${editing.draft.cmSigla} (${getCmLabel(editing.draft) || '—'})`
                    : getCmLabel(editing.draft) || '—'}{' '}
                  · {editing.draft.municipio} ({editing.draft.uf})
                  {editing.draft.denominacaoAtivo ? ` · ${editing.draft.denominacaoAtivo}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950">
              <div>
                <span className="text-slate-500">Tipo / KVA</span>
                <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.tipo || '—'} / {editing.draft.kva || '—'}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Modelo Bateria</span>
                <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.modeloBateria || '—'}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Banco (Ah / V / Qtd)</span>
                <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.capacidadeBateria || '—'}Ah / {editing.draft.tensaoBateria || '—'}V
                  / {editing.draft.qtdeBaterias || '1'}x
                </p>
              </div>
              <div>
                <span className="text-slate-500">Instalação / Fabr.</span>
                <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.dataInstalacaoBateria || '—'} /{' '}
                  {editing.draft.dataFabricacaoBateria || '—'}
                </p>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  STATUS GMG
                </span>
                <select
                  value={getStatusGmg(editing.draft)}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: {
                        ...editing.draft,
                        statusGmg: e.target.value,
                        statusAtualFunc: e.target.value,
                      },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Pendente</option>
                  <option value="OK">OK</option>
                  <option value="NOK">NOK</option>
                  <option value="Desativado">Desativado</option>
                  <option value="Rota desativada">Rota desativada</option>
                  <option value="Furtado">Furtado</option>
                </select>
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  PRAZO DE VALIDADE (BATERIA)
                </span>
                <select
                  value={editing.draft.prazoValidadeBateria || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, prazoValidadeBateria: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Não informado</option>
                  <option value="VÁLIDO">VÁLIDO</option>
                  <option value="A VENCER">A VENCER</option>
                  <option value="VENCIDO">VENCIDO</option>
                </select>
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  MODELO DA BATERIA
                </span>
                <input
                  type="text"
                  value={editing.draft.modeloBateria || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, modeloBateria: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  QTDE DE BATERIAS
                </span>
                <input
                  type="text"
                  value={editing.draft.qtdeBaterias || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, qtdeBaterias: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  PREVISÃO DE TROCA (DD/MM/AAAA)
                </span>
                <input
                  type="text"
                  value={editing.draft.previsaoTroca || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, previsaoTroca: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  NOVA PREVISÃO (DD/MM/AAAA)
                </span>
                <input
                  type="text"
                  value={editing.draft.novaPrevisaoTroca || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, novaPrevisaoTroca: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  SOLICITAÇÃO DE COMPRA (SC)
                </span>
                <input
                  type="text"
                  value={editing.draft.solicitacaoCompra || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, solicitacaoCompra: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  OS DA SUBSTITUIÇÃO
                </span>
                <input
                  type="text"
                  value={editing.draft.osSubstituicao || editing.draft.numOs || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: {
                        ...editing.draft,
                        osSubstituicao: e.target.value,
                        numOs: e.target.value,
                      },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  DATA DA TROCA (DD/MM/AAAA)
                </span>
                <input
                  type="text"
                  value={editing.draft.dataTroca || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, dataTroca: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  DATA INSTALAÇÃO BATERIA
                </span>
                <input
                  type="text"
                  value={editing.draft.dataInstalacaoBateria || ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, dataInstalacaoBateria: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs sm:col-span-2">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  OBSERVAÇÃO
                </span>
                <textarea
                  rows={3}
                  value={editing.draft.observacaoGeral}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: {
                        ...editing.draft,
                        observacaoGeral: e.target.value,
                        obsAtualFunc: e.target.value,
                      },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>

            {/* AI Failure Diagnosis for GMG */}
            <div className="mt-5 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span className="font-display text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Diagnóstico e Solução de Campo por IA
                  </span>
                </div>
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() => runGmgAnalysis(editing.draft)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                >
                  <Cpu className="h-3.5 w-3.5" />
                  {aiLoading ? 'Analisando GMG...' : 'Analisar Falha / Sugerir Tratativa'}
                </button>
              </div>

              {(aiLoading || aiError || aiResult) && (
                <FailureAnalysisResultPanel
                  compact
                  request={buildGmgAnalysisRequest(editing.draft)}
                  result={aiResult?.result || null}
                  loading={aiLoading}
                  error={aiError}
                  analyzedAt={aiResult?.analyzedAt}
                  onRetry={() => runGmgAnalysis(editing.draft)}
                  applyLabel="Aplicar na Observação"
                  onApplyText={(summary) =>
                    setEditing((prev) =>
                      prev
                        ? {
                            ...prev,
                            draft: {
                              ...prev.draft,
                              observacaoGeral: summary,
                              obsAtualFunc: summary,
                              acaoAtualFunc: summary,
                            },
                          }
                        : prev
                    )
                  }
                />
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-md border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Salvando...' : 'Salvar na Nuvem'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
