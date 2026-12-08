import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudUpload,
  Download,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type { EquipeRecord, IncidenteRecord } from '../types/operations';
import { exportRowsToCsv, parseBrDateTime } from '../utils/parsers';
import {
  buildCmEquipeIndex,
  classifyEquipeStatus,
  DEFAULT_EQUIPE_STATUS_FILTERS,
  normalizeEquipeMatchKey,
  type EquipeStatusCategory,
} from '../utils/equipeStatus';
import { BrazilGoogleMapCard } from './BrazilGoogleMapCard';
import { EquipeStatusFilterBar } from './EquipeStatusFilterBar';
import { MultiSelectFilter } from './MultiSelectFilter';
import { classifyPrazo, EMPTY_VALUE, toggleItem } from '../hooks/useIncidentesFilters';

type DateFilterMode = 'month' | 'days' | 'period';

interface ParsedCreationRow {
  row: IncidenteRecord;
  index: number;
  createdAt: Date | null;
  monthKey: string | null; // YYYY-MM
  dayKey: string | null; // YYYY-MM-DD
  dayMs: number | null;
  hour: number | null; // 0..23
  prazoClass: 'PRAZO' | 'FORA' | 'SEM_CLASS';
}

const MONTH_SHORT_NAMES = [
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

const PAGE_SIZE = 25;

function toMonthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function toDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatMonthLabel(monthKey: string): string {
  const [yyyy, mm] = monthKey.split('-');
  const idx = Number.parseInt(mm, 10) - 1;
  const shortName = MONTH_SHORT_NAMES[idx] || '';
  return shortName ? `${mm}/${yyyy} · ${shortName}` : `${mm}/${yyyy}`;
}

function formatDayBr(dayKey: string): string {
  const m = dayKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : dayKey;
}

function shiftDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return toDayKey(dt);
}

function parseIsoDayMs(dayKey: string): number | null {
  if (!dayKey) return null;
  const [y, m, d] = dayKey.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return new Date(y, m - 1, d).getTime();
}

function formatAvgPtBr(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 100) return Math.round(value).toLocaleString('pt-BR');
  return value.toFixed(1).replace('.', ',');
}

function formatAxisTickPtBr(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString('pt-BR');
  return value.toFixed(2).replace(/0$/, '').replace('.', ',');
}

export function IncidentesAnaliseTab({
  rows,
  equipes = [],
  onUploadFile,
}: {
  rows: IncidenteRecord[];
  equipes?: EquipeRecord[];
  onUploadFile: (file: File) => Promise<void>;
}) {
  const parsedRows = useMemo<ParsedCreationRow[]>(() => {
    return rows.map((row, index) => {
      const createdAt = parseBrDateTime(row.dataCriacao || row.dataAbertura || '');
      const monthKey = createdAt ? toMonthKey(createdAt) : null;
      const dayKey = createdAt ? toDayKey(createdAt) : null;
      const dayMs = createdAt
        ? new Date(createdAt.getFullYear(), createdAt.getMonth(), createdAt.getDate()).getTime()
        : null;
      const hour = createdAt ? createdAt.getHours() : null;
      return {
        row,
        index,
        createdAt,
        monthKey,
        dayKey,
        dayMs,
        hour,
        prazoClass: classifyPrazo(row.prazo),
      };
    });
  }, [rows]);

  const { availableUfs, availableMonths, availableDays, dayCountsAll, minDayKey, maxDayKey } =
    useMemo(() => {
      const ufsSet = new Set<string>();
      const monthsSet = new Set<string>();
      const daysSet = new Set<string>();
      const dayCounts = new Map<string, number>();

      for (const item of parsedRows) {
        if (item.row.uf) ufsSet.add(item.row.uf);
        if (item.monthKey) monthsSet.add(item.monthKey);
        if (item.dayKey) {
          daysSet.add(item.dayKey);
          dayCounts.set(item.dayKey, (dayCounts.get(item.dayKey) || 0) + 1);
        }
      }

      const sortedUfs = Array.from(ufsSet).sort((a, b) => a.localeCompare(b, 'pt-BR'));
      const sortedMonths = Array.from(monthsSet).sort((a, b) => a.localeCompare(b));
      const sortedDays = Array.from(daysSet).sort((a, b) => a.localeCompare(b));

      return {
        availableUfs: sortedUfs,
        availableMonths: sortedMonths,
        availableDays: sortedDays,
        dayCountsAll: dayCounts,
        minDayKey: sortedDays[0] || '',
        maxDayKey: sortedDays[sortedDays.length - 1] || '',
      };
    }, [parsedRows]);

  const [filterMode, setFilterMode] = useState<DateFilterMode>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>('');
  const [browseMonthForDays, setBrowseMonthForDays] = useState<string>('');
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [dayInput, setDayInput] = useState<string>('');
  const [periodStart, setPeriodStart] = useState<string>('');
  const [periodEnd, setPeriodEnd] = useState<string>('');
  const [ufFilters, setUfFilters] = useState<string[]>(() =>
    rows.some((r) => r.uf === 'MT') ? ['MT'] : []
  );
  const [cmFilters, setCmFilters] = useState<string[]>([]);
  const [municipioFilters, setMunicipioFilters] = useState<string[]>([]);
  const [equipeStatusFilters, setEquipeStatusFilters] = useState<EquipeStatusCategory[]>(
    DEFAULT_EQUIPE_STATUS_FILTERS
  );
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [hoveredAvgHour, setHoveredAvgHour] = useState<number | null>(null);
  const [page, setPage] = useState(1);

  // Sync defaults when dataset loads or changes
  useEffect(() => {
    const latestMonth = availableMonths[availableMonths.length - 1] || '';
    const latestDay = availableDays[availableDays.length - 1] || '';

    setSelectedMonth((prev) =>
      prev === 'ALL' || (prev && availableMonths.includes(prev)) ? prev : latestMonth || 'ALL'
    );
    setBrowseMonthForDays((prev) =>
      prev && availableMonths.includes(prev) ? prev : latestMonth
    );
    setSelectedDays((prev) => {
      const valid = prev.filter((d) => availableDays.includes(d));
      if (valid.length > 0) return valid;
      return latestDay ? [latestDay] : [];
    });
    setDayInput(latestDay);
    setPeriodStart(minDayKey);
    setPeriodEnd(maxDayKey);
    setUfFilters((prev) => {
      if (prev.length > 0 && prev.some((u) => availableUfs.includes(u))) {
        return prev.filter((u) => availableUfs.includes(u));
      }
      return availableUfs.includes('MT') ? ['MT'] : [];
    });
    setSelectedHour(null);
    setPage(1);
  }, [availableMonths, availableDays, availableUfs, minDayKey, maxDayKey]);

  const ufFilteredRows = useMemo(() => {
    if (ufFilters.length === 0) return parsedRows;
    return parsedRows.filter((item) => ufFilters.includes(item.row.uf));
  }, [parsedRows, ufFilters]);

  const availableCms = useMemo(() => {
    const set = new Set<string>();
    for (const item of ufFilteredRows) {
      const cm = (item.row.cm || '').trim();
      if (cm) set.add(cm);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [ufFilteredRows]);

  useEffect(() => {
    setCmFilters((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((c) => availableCms.includes(c));
      return next.length === prev.length ? prev : next;
    });
  }, [availableCms]);

  const cmFilteredRows = useMemo(() => {
    if (cmFilters.length === 0) return ufFilteredRows;
    return ufFilteredRows.filter((item) => cmFilters.includes((item.row.cm || '').trim()));
  }, [ufFilteredRows, cmFilters]);

  const availableMunicipios = useMemo(() => {
    const set = new Set<string>();
    for (const item of cmFilteredRows) {
      const mun = (item.row.localidadeNome || '').trim();
      if (mun) set.add(mun);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [cmFilteredRows]);

  useEffect(() => {
    setMunicipioFilters((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((m) => availableMunicipios.includes(m));
      return next.length === prev.length ? prev : next;
    });
  }, [availableMunicipios]);

  const locationFilteredRows = useMemo(() => {
    if (municipioFilters.length === 0) return cmFilteredRows;
    return cmFilteredRows.filter((item) =>
      municipioFilters.includes((item.row.localidadeNome || '').trim())
    );
  }, [cmFilteredRows, municipioFilters]);

  // Day counts respecting active UF, CM and Município filters for the "Por dias" calendar grid
  const dayCountsForCalendar = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of locationFilteredRows) {
      if (item.dayKey) {
        map.set(item.dayKey, (map.get(item.dayKey) || 0) + 1);
      }
    }
    return map;
  }, [locationFilteredRows]);

  const daysInBrowseMonth = useMemo(() => {
    if (!browseMonthForDays) return [];
    const [yStr, mStr] = browseMonthForDays.split('-');
    const y = Number.parseInt(yStr, 10);
    const m = Number.parseInt(mStr, 10);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return [];
    const totalDays = new Date(y, m, 0).getDate();
    const list: { dayKey: string; dayNum: string; count: number; totalCount: number }[] = [];
    for (let d = 1; d <= totalDays; d++) {
      const dd = String(d).padStart(2, '0');
      const key = `${yStr}-${mStr}-${dd}`;
      list.push({
        dayKey: key,
        dayNum: dd,
        count: dayCountsForCalendar.get(key) || 0,
        totalCount: dayCountsAll.get(key) || 0,
      });
    }
    return list;
  }, [browseMonthForDays, dayCountsForCalendar, dayCountsAll]);

  const periodFilteredRows = useMemo(() => {
    const startMs = filterMode === 'period' ? parseIsoDayMs(periodStart) : null;
    const endMs = filterMode === 'period' ? parseIsoDayMs(periodEnd) : null;
    const selectedDaySet = new Set(selectedDays);

    return locationFilteredRows.filter((item) => {
      if (!item.createdAt) return false;
      if (filterMode === 'month') {
        if (selectedMonth && selectedMonth !== 'ALL') {
          return item.monthKey === selectedMonth;
        }
        return true;
      }
      if (filterMode === 'days') {
        if (selectedDaySet.size === 0) return false;
        return Boolean(item.dayKey && selectedDaySet.has(item.dayKey));
      }
      if (startMs !== null && (item.dayMs === null || item.dayMs < startMs)) return false;
      if (endMs !== null && (item.dayMs === null || item.dayMs > endMs)) return false;
      return true;
    });
  }, [locationFilteredRows, filterMode, selectedMonth, selectedDays, periodStart, periodEnd]);

  // 24-hour aggregation (00h..23h)
  const hourlyStats = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}h`,
      rangeLabel: `${String(hour).padStart(2, '0')}:00 – ${String(hour).padStart(2, '0')}:59`,
      count: 0,
      dentroPrazo: 0,
      foraPrazo: 0,
      topTaMap: new Map<string, number>(),
    }));

    const activeDaySet = new Set<string>();
    for (const item of periodFilteredRows) {
      if (item.hour === null || item.hour < 0 || item.hour > 23) continue;
      const b = buckets[item.hour];
      b.count += 1;
      if (item.prazoClass === 'PRAZO') b.dentroPrazo += 1;
      else if (item.prazoClass === 'FORA') b.foraPrazo += 1;
      const ta = item.row.tipoFalha || EMPTY_VALUE;
      b.topTaMap.set(ta, (b.topTaMap.get(ta) || 0) + 1);
      if (item.dayKey) activeDaySet.add(item.dayKey);
    }

    const total = buckets.reduce((acc, b) => acc + b.count, 0);
    const maxCount = Math.max(0, ...buckets.map((b) => b.count));
    const minCount = total > 0 ? Math.min(...buckets.map((b) => b.count)) : 0;
    const peakBuckets = buckets.filter((b) => b.count === maxCount && maxCount > 0);
    const quietBuckets = buckets.filter((b) => b.count === minCount);
    const avgPerHour = total / 24;
    const activeDaysCount = activeDaySet.size;
    const avgPerDay = activeDaysCount > 0 ? total / activeDaysCount : 0;

    // Number of calendar days in the active filter period for daily hourly average
    let periodDaysCount = activeDaysCount;
    if (filterMode === 'days') {
      periodDaysCount = selectedDays.length;
    } else if (filterMode === 'period') {
      const sMs = parseIsoDayMs(periodStart);
      const eMs = parseIsoDayMs(periodEnd);
      if (sMs !== null && eMs !== null && eMs >= sMs) {
        periodDaysCount = Math.max(activeDaysCount, Math.round((eMs - sMs) / 86_400_000) + 1);
      }
    } else if (filterMode === 'month') {
      if (selectedMonth && selectedMonth !== 'ALL') {
        const [yStr, mStr] = selectedMonth.split('-');
        const y = Number.parseInt(yStr, 10);
        const m = Number.parseInt(mStr, 10);
        if (Number.isFinite(y) && Number.isFinite(m)) {
          const lastDay = new Date(y, m, 0).getDate();
          const monthStartKey = `${yStr}-${mStr}-01`;
          const monthEndKey = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
          const clampedStart =
            minDayKey && minDayKey > monthStartKey ? minDayKey : monthStartKey;
          const clampedEnd = maxDayKey && maxDayKey < monthEndKey ? maxDayKey : monthEndKey;
          const sMs = parseIsoDayMs(clampedStart);
          const eMs = parseIsoDayMs(clampedEnd);
          if (sMs !== null && eMs !== null && eMs >= sMs) {
            periodDaysCount = Math.max(activeDaysCount, Math.round((eMs - sMs) / 86_400_000) + 1);
          }
        }
      } else if (minDayKey && maxDayKey) {
        const sMs = parseIsoDayMs(minDayKey);
        const eMs = parseIsoDayMs(maxDayKey);
        if (sMs !== null && eMs !== null && eMs >= sMs) {
          periodDaysCount = Math.max(activeDaysCount, Math.round((eMs - sMs) / 86_400_000) + 1);
        }
      }
    }

    const enriched = buckets.map((b) => {
      const topTa = Array.from(b.topTaMap.entries()).sort((a, b2) => b2[1] - a[1])[0];
      const avgHourPerDay = periodDaysCount > 0 ? b.count / periodDaysCount : 0;
      return {
        hour: b.hour,
        label: b.label,
        rangeLabel: b.rangeLabel,
        count: b.count,
        avgPerDay: avgHourPerDay,
        dentroPrazo: b.dentroPrazo,
        foraPrazo: b.foraPrazo,
        pct: total > 0 ? (b.count / total) * 100 : 0,
        isPeak: maxCount > 0 && b.count === maxCount,
        topTa: topTa ? { name: topTa[0], count: topTa[1] } : null,
      };
    });

    const maxAvgPerDay = periodDaysCount > 0 ? maxCount / periodDaysCount : 0;
    const avgHourlyPerDayOverall = periodDaysCount > 0 ? avgPerHour / periodDaysCount : 0;

    return {
      buckets: enriched,
      total,
      maxCount,
      minCount,
      peakLabel:
        peakBuckets.length > 0
          ? peakBuckets.length === 1
            ? peakBuckets[0].rangeLabel
            : `${peakBuckets.map((b) => b.label).join(', ')}`
          : '—',
      quietLabel:
        total > 0 && quietBuckets.length > 0
          ? quietBuckets.length <= 2
            ? quietBuckets.map((b) => b.rangeLabel).join(', ')
            : `${quietBuckets.length} faixas (${minCount})`
          : '—',
      avgPerHour,
      activeDaysCount,
      avgPerDay,
      periodDaysCount,
      maxAvgPerDay,
      avgHourlyPerDayOverall,
    };
  }, [
    periodFilteredRows,
    filterMode,
    selectedMonth,
    selectedDays,
    periodStart,
    periodEnd,
    minDayKey,
    maxDayKey,
  ]);

  const activePeriodSummary = useMemo(() => {
    if (filterMode === 'month') {
      return selectedMonth === 'ALL' || !selectedMonth
        ? 'Todos os meses'
        : `Mês inteiro · ${formatMonthLabel(selectedMonth)}`;
    }
    if (filterMode === 'days') {
      if (selectedDays.length === 0) return 'Nenhum dia selecionado';
      if (selectedDays.length === 1) return `Dia ${formatDayBr(selectedDays[0])}`;
      return `${selectedDays.length} dias selecionados`;
    }
    if (periodStart && periodEnd) {
      return `${formatDayBr(periodStart)} — ${formatDayBr(periodEnd)}`;
    }
    if (periodStart) return `A partir de ${formatDayBr(periodStart)}`;
    if (periodEnd) return `Até ${formatDayBr(periodEnd)}`;
    return 'Todo o período';
  }, [filterMode, selectedMonth, selectedDays, periodStart, periodEnd]);

  // Rows filtered additionally by clicked hour bar (if any)
  const detailRows = useMemo(() => {
    const base =
      selectedHour === null
        ? periodFilteredRows
        : periodFilteredRows.filter((item) => item.hour === selectedHour);
    return [...base].sort((a, b) => {
      const ta = a.createdAt?.getTime() || 0;
      const tb = b.createdAt?.getTime() || 0;
      return tb - ta;
    });
  }, [periodFilteredRows, selectedHour]);

  const locationBubbles = useMemo(() => {
    const startMs = filterMode === 'period' ? parseIsoDayMs(periodStart) : null;
    const endMs = filterMode === 'period' ? parseIsoDayMs(periodEnd) : null;
    const selectedDaySet = new Set(selectedDays);
    const map = new Map<string, { uf: string; localidade: string; count: number }>();

    for (const item of cmFilteredRows) {
      if (!item.createdAt) continue;
      if (filterMode === 'month') {
        if (selectedMonth && selectedMonth !== 'ALL' && item.monthKey !== selectedMonth) continue;
      } else if (filterMode === 'days') {
        if (selectedDaySet.size === 0 || !item.dayKey || !selectedDaySet.has(item.dayKey)) continue;
      } else {
        if (startMs !== null && (item.dayMs === null || item.dayMs < startMs)) continue;
        if (endMs !== null && (item.dayMs === null || item.dayMs > endMs)) continue;
      }
      if (selectedHour !== null && item.hour !== selectedHour) continue;

      const uf = (item.row.uf || '').trim();
      const localidade = (item.row.localidadeNome || '').trim();
      if (!localidade) continue;
      const key = `${uf}|${localidade}`;
      const cur = map.get(key) || { uf, localidade, count: 0 };
      cur.count += 1;
      map.set(key, cur);
    }

    return Array.from(map.entries()).map(([key, val]) => ({ key, ...val }));
  }, [cmFilteredRows, filterMode, selectedMonth, selectedDays, periodStart, periodEnd, selectedHour]);

  const topTiposTa = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of detailRows) {
      const key = item.row.tipoFalha || EMPTY_VALUE;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name, count }));
  }, [detailRows]);

  const topTiposAlarme = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of detailRows) {
      const key = item.row.tipoAlarme || EMPTY_VALUE;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name, count }));
  }, [detailRows]);

  const equipeStatusCounts = useMemo(() => {
    const selectedUfSet = new Set(ufFilters.map((u) => u.trim().toUpperCase()));
    const counts: Record<EquipeStatusCategory, number> = {
      ATIVO: 0,
      ATESTADO: 0,
      A_CONTRATAR: 0,
      NOVA_VAGA: 0,
    };
    for (const eq of equipes) {
      const uf = (eq.uf || '').trim().toUpperCase();
      if (selectedUfSet.size > 0 && uf && !selectedUfSet.has(uf)) continue;
      const cat = classifyEquipeStatus(eq);
      if (cat !== 'INATIVO') counts[cat] += 1;
    }
    return counts;
  }, [equipes, ufFilters]);

  // Base de técnicos por CM (Equipes) cruzada com eventos registrados por CM no recorte
  const cmTechStats = useMemo(() => {
    const selectedUfSet = new Set(ufFilters.map((u) => u.trim().toUpperCase()));
    const { resolveBucket } = buildCmEquipeIndex(
      equipes,
      selectedUfSet,
      equipeStatusFilters
    );

    interface EventCmBucket {
      key: string;
      label: string;
      ufCounts: Map<string, number>;
      eventsCount: number;
    }

    const eventByCm = new Map<string, EventCmBucket>();
    for (const item of detailRows) {
      const cmRaw = (item.row.cm || '').trim();
      if (!cmRaw) continue;
      const cmNorm = normalizeEquipeMatchKey(cmRaw);
      if (!cmNorm) continue;

      let cur = eventByCm.get(cmNorm);
      if (!cur) {
        cur = {
          key: cmNorm,
          label: cmRaw,
          ufCounts: new Map(),
          eventsCount: 0,
        };
        eventByCm.set(cmNorm, cur);
      }
      cur.eventsCount += 1;
      const uf = (item.row.uf || '').trim().toUpperCase();
      if (uf) cur.ufCounts.set(uf, (cur.ufCounts.get(uf) || 0) + 1);
    }

    for (const cmFilter of cmFilters) {
      const cmNorm = normalizeEquipeMatchKey(cmFilter);
      if (cmNorm && !eventByCm.has(cmNorm)) {
        eventByCm.set(cmNorm, {
          key: cmNorm,
          label: cmFilter,
          ufCounts: new Map(),
          eventsCount: 0,
        });
      }
    }

    const rowsList = Array.from(eventByCm.values())
      .map((ev) => {
        const tech = resolveBucket(ev.label);
        const ativo = tech?.ativoCount || 0;
        const atestado = tech?.atestadoCount || 0;
        const aContratar = tech?.aContratarCount || 0;
        const novaVaga = tech?.novaVagaCount || 0;
        const selectedPersonnel = tech?.selectedPersonnelCount || 0;
        const selectedVacancies = tech?.selectedVacancyCount || 0;
        const selectedTotal = tech?.selectedTotalCount || 0;

        const primaryUf =
          Array.from(ev.ufCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
          tech?.uf ||
          '';

        const eventsPerTech = selectedTotal > 0 ? ev.eventsCount / selectedTotal : null;
        const eventsPerPersonnel =
          selectedPersonnel > 0 ? ev.eventsCount / selectedPersonnel : null;
        const eventsPerTechPerDay =
          selectedTotal > 0 && hourlyStats.periodDaysCount > 0
            ? ev.eventsCount / selectedTotal / hourlyStats.periodDaysCount
            : null;

        return {
          key: ev.key,
          cm: ev.label,
          uf: primaryUf,
          eventsCount: ev.eventsCount,
          ativo,
          atestado,
          aContratar,
          novaVaga,
          selectedPersonnel,
          selectedVacancies,
          selectedTotal,
          hasEquipeBase: Boolean(tech),
          eventsPerTech,
          eventsPerPersonnel,
          eventsPerTechPerDay,
        };
      })
      .sort((a, b) => {
        const aVal = a.eventsPerTech ?? -1;
        const bVal = b.eventsPerTech ?? -1;
        if (bVal !== aVal) return bVal - aVal;
        return b.eventsCount - a.eventsCount || a.cm.localeCompare(b.cm, 'pt-BR');
      });

    let matchedEvents = 0;
    let matchedTechs = 0;
    let matchedPersonnel = 0;
    let matchedVacancies = 0;
    let matchedCmCount = 0;
    let maxEventsPerTech = 0;
    let maxTeamCapacity = 0;

    for (const r of rowsList) {
      if (r.selectedTotal > maxTeamCapacity) {
        maxTeamCapacity = r.selectedTotal;
      }
      if (r.selectedTotal > 0) {
        matchedEvents += r.eventsCount;
        matchedTechs += r.selectedTotal;
        matchedPersonnel += r.selectedPersonnel;
        matchedVacancies += r.selectedVacancies;
        matchedCmCount += 1;
        if (r.eventsPerTech !== null && r.eventsPerTech > maxEventsPerTech) {
          maxEventsPerTech = r.eventsPerTech;
        }
      }
    }

    const overallEventsPerTech = matchedTechs > 0 ? matchedEvents / matchedTechs : null;
    const overallEventsPerPersonnel =
      matchedPersonnel > 0 ? matchedEvents / matchedPersonnel : null;
    const overallEventsPerTechPerDay =
      matchedTechs > 0 && hourlyStats.periodDaysCount > 0
        ? matchedEvents / matchedTechs / hourlyStats.periodDaysCount
        : null;

    return {
      rows: rowsList,
      matchedEvents,
      matchedTechs,
      matchedPersonnel,
      matchedVacancies,
      matchedCmCount,
      maxEventsPerTech,
      maxTeamCapacity: Math.max(1, maxTeamCapacity),
      overallEventsPerTech,
      overallEventsPerPersonnel,
      overallEventsPerTechPerDay,
    };
  }, [equipes, ufFilters, equipeStatusFilters, detailRows, cmFilters, hourlyStats.periodDaysCount]);

  const totalPages = Math.max(1, Math.ceil(detailRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDetailRows = useMemo(
    () => detailRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [detailRows, safePage]
  );

  // Bar Chart geometry
  const width = 920;
  const height = 290;
  const padL = 48;
  const padR = 18;
  const padT = 26;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const rawMax = Math.max(4, hourlyStats.maxCount);
  const stepBase = rawMax > 400 ? 100 : rawMax > 120 ? 25 : rawMax > 30 ? 5 : 1;
  const yStep = Math.max(1, Math.ceil(rawMax / 4 / stepBase) * stepBase);
  const yTop = Math.max(4, yStep * 4);
  const yTicks = [0, yStep, yStep * 2, yStep * 3, yTop];
  const avgLineY = padT + plotH - (Math.min(yTop, hourlyStats.avgPerHour) / yTop) * plotH;

  const avgStepCandidates = [0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 250, 500];
  const avgYStep =
    hourlyStats.maxAvgPerDay <= 0
      ? 1
      : avgStepCandidates.find((s) => s * 4 >= hourlyStats.maxAvgPerDay) ??
        Math.ceil(Math.max(1, hourlyStats.maxAvgPerDay) / 4 / 100) * 100;
  const avgYTop = Math.max(1, avgYStep * 4);
  const avgYTicks = [0, avgYStep, avgYStep * 2, avgYStep * 3, avgYTop];
  const avgOverallLineY =
    padT + plotH - (Math.min(avgYTop, hourlyStats.avgHourlyPerDayOverall) / avgYTop) * plotH;

  const activeHover = hoveredHour !== null ? hourlyStats.buckets[hoveredHour] : null;
  const activeAvgHover = hoveredAvgHour !== null ? hourlyStats.buckets[hoveredAvgHour] : null;

  const currentMonthIdx = availableMonths.indexOf(selectedMonth);

  const toggleDay = (dayKey: string) => {
    setSelectedDays((prev) =>
      prev.includes(dayKey)
        ? prev.filter((d) => d !== dayKey)
        : [...prev, dayKey].sort((a, b) => a.localeCompare(b))
    );
    setSelectedHour(null);
    setPage(1);
  };

  const applyPeriodPreset = (daysCount: number | 'all') => {
    if (daysCount === 'all' || !maxDayKey) {
      setPeriodStart(minDayKey);
      setPeriodEnd(maxDayKey);
    } else {
      const candidateStart = shiftDayKey(maxDayKey, -(daysCount - 1));
      setPeriodStart(minDayKey && candidateStart < minDayKey ? minDayKey : candidateStart);
      setPeriodEnd(maxDayKey);
    }
    setSelectedHour(null);
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
            Análise Horária · Data de Criação
          </p>
          <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px] dark:text-slate-100">
            Incidentes análise
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Quantidade de eventos abertos por faixa horária (00h–23h) com filtro por mês inteiro,
            dias específicos ou período.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium tabular-nums text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
            <Calendar className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
            <span>{activePeriodSummary}</span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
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
              exportRowsToCsv(
                'incidentes-abertos-por-horario.csv',
                hourlyStats.buckets.map((b) => ({
                  Faixa_Horaria: b.rangeLabel,
                  Hora: b.label,
                  Eventos_Abertos: b.count,
                  Media_Entrantes_Por_Dia: b.avgPerDay.toFixed(2).replace('.', ','),
                  Dias_No_Periodo: hourlyStats.periodDaysCount,
                  Participacao_Pct: `${b.pct.toFixed(1).replace('.', ',')}%`,
                  Dentro_Prazo: b.dentroPrazo,
                  Fora_Prazo: b.foraPrazo,
                  Principal_Tipo_TA: b.topTa?.name || '',
                }))
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar Horários CSV
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Mode Segmented Control */}
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => {
                setFilterMode('month');
                setSelectedHour(null);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                filterMode === 'month'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Calendar className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              Mês inteiro
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterMode('days');
                setSelectedHour(null);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                filterMode === 'days'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              Por dias
            </button>

            <button
              type="button"
              onClick={() => {
                setFilterMode('period');
                setSelectedHour(null);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                filterMode === 'period'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <CalendarRange className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
              Seleção de período
            </button>
          </div>

          {/* UF, CM & Município Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                UF:
              </span>
              <div className="w-28">
                <MultiSelectFilter
                  accent="teal"
                  variant="toolbar"
                  placeholder="Todas"
                  options={availableUfs.map((uf) => ({ value: uf, label: uf }))}
                  selected={ufFilters}
                  onChange={(next) => {
                    setUfFilters(next);
                    setSelectedHour(null);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                CM:
              </span>
              <div className="w-40">
                <MultiSelectFilter
                  accent="teal"
                  variant="toolbar"
                  placeholder="Todos"
                  options={availableCms.map((cm) => ({ value: cm, label: cm }))}
                  selected={cmFilters}
                  onChange={(next) => {
                    setCmFilters(next);
                    setSelectedHour(null);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Município:
              </span>
              <div className="w-48">
                <MultiSelectFilter
                  accent="teal"
                  variant="toolbar"
                  align="right"
                  placeholder="Todos"
                  options={availableMunicipios.map((mun) => ({ value: mun, label: mun }))}
                  selected={municipioFilters}
                  onChange={(next) => {
                    setMunicipioFilters(next);
                    setSelectedHour(null);
                    setPage(1);
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Equipe Status Filter Row */}
        {equipes.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <EquipeStatusFilterBar
              compact
              selected={equipeStatusFilters}
              onChange={(next) => {
                setEquipeStatusFilters(next);
                setPage(1);
              }}
              counts={equipeStatusCounts}
            />
          </div>
        )}

        {/* Dynamic Filter Controls per Mode */}
        <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          {filterMode === 'month' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="analise-month-select"
                className="text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Mês de referência:
              </label>

              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentMonthIdx <= 0}
                  onClick={() => {
                    if (currentMonthIdx > 0) {
                      setSelectedMonth(availableMonths[currentMonthIdx - 1]);
                      setSelectedHour(null);
                      setPage(1);
                    }
                  }}
                  title="Mês anterior"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <select
                  id="analise-month-select"
                  value={selectedMonth}
                  onChange={(e) => {
                    setSelectedMonth(e.target.value);
                    setSelectedHour(null);
                    setPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="ALL">Todos os meses disponíveis</option>
                  {availableMonths.map((mk) => (
                    <option key={mk} value={mk}>
                      {formatMonthLabel(mk)}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={
                    currentMonthIdx === -1 || currentMonthIdx >= availableMonths.length - 1
                  }
                  onClick={() => {
                    if (
                      currentMonthIdx >= 0 &&
                      currentMonthIdx < availableMonths.length - 1
                    ) {
                      setSelectedMonth(availableMonths[currentMonthIdx + 1]);
                      setSelectedHour(null);
                      setPage(1);
                    }
                  }}
                  title="Próximo mês"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {availableMonths.length > 1 && (
                <div className="flex flex-wrap items-center gap-1">
                  {availableMonths.slice(-6).map((mk) => {
                    const active = selectedMonth === mk;
                    return (
                      <button
                        key={mk}
                        type="button"
                        onClick={() => {
                          setSelectedMonth(mk);
                          setSelectedHour(null);
                          setPage(1);
                        }}
                        className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'bg-teal-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                      >
                        {formatMonthLabel(mk)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {filterMode === 'days' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="analise-days-month"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    Calendário do mês:
                  </label>
                  <select
                    id="analise-days-month"
                    value={browseMonthForDays}
                    onChange={(e) => setBrowseMonthForDays(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {availableMonths.map((mk) => (
                      <option key={mk} value={mk}>
                        {formatMonthLabel(mk)}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={dayInput}
                      min={minDayKey || undefined}
                      max={maxDayKey || undefined}
                      onChange={(e) => setDayInput(e.target.value)}
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={!dayInput}
                      onClick={() => {
                        if (!dayInput) return;
                        if (!selectedDays.includes(dayInput)) {
                          toggleDay(dayInput);
                        }
                        const mk = dayInput.slice(0, 7);
                        if (availableMonths.includes(mk)) {
                          setBrowseMonthForDays(mk);
                        }
                      }}
                      className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-300 dark:hover:bg-teal-950/60"
                    >
                      Adicionar dia
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const monthActiveDays = daysInBrowseMonth
                        .filter((d) => d.count > 0)
                        .map((d) => d.dayKey);
                      setSelectedDays((prev) =>
                        Array.from(new Set([...prev, ...monthActiveDays])).sort((a, b) =>
                          a.localeCompare(b)
                        )
                      );
                      setSelectedHour(null);
                      setPage(1);
                    }}
                    className="text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                  >
                    Marcar dias com eventos do mês
                  </button>
                  {selectedDays.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDays([]);
                        setSelectedHour(null);
                        setPage(1);
                      }}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      Limpar dias ({selectedDays.length})
                    </button>
                  )}
                </div>
              </div>

              {/* Clickable day grid for the browsed month */}
              {daysInBrowseMonth.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {daysInBrowseMonth.map((d) => {
                    const isSelected = selectedDays.includes(d.dayKey);
                    const hasEvents = d.count > 0;
                    return (
                      <button
                        key={d.dayKey}
                        type="button"
                        onClick={() => toggleDay(d.dayKey)}
                        title={`${formatDayBr(d.dayKey)}: ${d.count.toLocaleString('pt-BR')} eventos abertos`}
                        className={`flex h-8 w-9 flex-col items-center justify-center rounded-md border text-[11px] font-mono tabular-nums transition-colors ${
                          isSelected
                            ? 'border-teal-600 bg-teal-600 font-bold text-white'
                            : hasEvents
                              ? 'border-slate-200 bg-white font-semibold text-slate-800 hover:border-teal-400 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-teal-600 dark:hover:bg-teal-950/40'
                              : 'border-slate-100 bg-slate-50 text-slate-400 hover:border-slate-300 dark:border-slate-800/80 dark:bg-slate-900 dark:text-slate-600'
                        }`}
                      >
                        <span>{d.dayNum}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Selected day chips */}
              {selectedDays.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Dias ativos:
                  </span>
                  {selectedDays.slice(0, 12).map((day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleDay(day)}
                      className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-teal-800 hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200"
                    >
                      <span>{formatDayBr(day)}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                  {selectedDays.length > 12 && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      +{selectedDays.length - 12} dias
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {filterMode === 'period' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="analise-period-start"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    De:
                  </label>
                  <input
                    id="analise-period-start"
                    type="date"
                    value={periodStart}
                    min={minDayKey || undefined}
                    max={periodEnd || maxDayKey || undefined}
                    onChange={(e) => {
                      setPeriodStart(e.target.value);
                      setSelectedHour(null);
                      setPage(1);
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="analise-period-end"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    Até:
                  </label>
                  <input
                    id="analise-period-end"
                    type="date"
                    value={periodEnd}
                    min={periodStart || minDayKey || undefined}
                    max={maxDayKey || undefined}
                    onChange={(e) => {
                      setPeriodEnd(e.target.value);
                      setSelectedHour(null);
                      setPage(1);
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPeriodPreset(7)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Últimos 7 dias
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset(15)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Últimos 15 dias
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset(30)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Últimos 30 dias
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset('all')}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-teal-700 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-300 dark:hover:bg-teal-950/60"
                >
                  Todo o período
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 5 KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400">
              <BarChart3 className="h-4 w-4" />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Eventos abertos
            </span>
          </div>
          <p className="mt-3 font-display text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {hourlyStats.total.toLocaleString('pt-BR')}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {hourlyStats.activeDaysCount.toLocaleString('pt-BR')}{' '}
            {hourlyStats.activeDaysCount === 1 ? 'dia com aberturas' : 'dias com aberturas'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400">
              <TrendingUp className="h-4 w-4" />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Horário de pico
            </span>
          </div>
          <p className="mt-3 font-display text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {hourlyStats.peakLabel}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {hourlyStats.maxCount.toLocaleString('pt-BR')} eventos ·{' '}
            {hourlyStats.total > 0
              ? `${((hourlyStats.maxCount / hourlyStats.total) * 100).toFixed(1).replace('.', ',')}%`
              : '0,0%'}{' '}
            do recorte
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <TrendingDown className="h-4 w-4" />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Menor volume horário
            </span>
          </div>
          <p className="mt-3 font-display text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {hourlyStats.quietLabel}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {hourlyStats.minCount.toLocaleString('pt-BR')} eventos nesta faixa
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400">
              <Clock className="h-4 w-4" />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Média por faixa / dia
            </span>
          </div>
          <p className="mt-3 font-display text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {hourlyStats.avgPerHour.toFixed(1).replace('.', ',')}
            <span className="ml-1 text-sm font-medium text-slate-400 dark:text-slate-500">
              / hora
            </span>
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {hourlyStats.avgPerDay.toFixed(1).replace('.', ',')} eventos / dia ativo
          </p>
        </div>

        <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Users className="h-4 w-4" />
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Média eventos / técnico
            </span>
          </div>
          <p className="mt-3 font-display text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {cmTechStats.overallEventsPerTech !== null
              ? formatAvgPtBr(cmTechStats.overallEventsPerTech)
              : '—'}
            <span className="ml-1 text-sm font-medium text-slate-400 dark:text-slate-500">
              / téc.
            </span>
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {cmTechStats.matchedTechs > 0 ? (
              <>
                <span className="font-medium text-blue-700 dark:text-blue-400">
                  {cmTechStats.matchedPersonnel.toLocaleString('pt-BR')} ativos
                </span>
                {cmTechStats.matchedVacancies > 0 && (
                  <>
                    {' + '}
                    <span className="font-medium text-violet-700 dark:text-violet-400">
                      {cmTechStats.matchedVacancies.toLocaleString('pt-BR')} vagas
                    </span>
                  </>
                )}
                {' · '}
                {cmTechStats.matchedCmCount}{' '}
                {cmTechStats.matchedCmCount === 1 ? 'CM' : 'CMs'}
                {cmTechStats.overallEventsPerTechPerDay !== null
                  ? ` · ${cmTechStats.overallEventsPerTechPerDay.toFixed(2).replace('.', ',')}/dia`
                  : ''}
              </>
            ) : (
              'Sem equipes no filtro selecionado'
            )}
          </p>
        </div>
      </div>

      {/* Primary Bar Chart: Eventos abertos por horário (00h–23h) */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Distribuição horária (00h às 23h)
            </p>
            <h2 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Quantidade de eventos abertos por horário
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-teal-500" />
              Volume horário
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
              Pico do recorte
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t border-dashed border-slate-400 dark:border-slate-500" />
              Média ({hourlyStats.avgPerHour.toFixed(1).replace('.', ',')})
            </span>
            {selectedHour !== null && (
              <button
                type="button"
                onClick={() => {
                  setSelectedHour(null);
                  setPage(1);
                }}
                className="rounded-md bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300"
              >
                Hora {String(selectedHour).padStart(2, '0')}h · Limpar filtro
              </button>
            )}
          </div>
        </div>

        {hourlyStats.total === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 py-16 text-center dark:border-slate-800">
            <Clock className="h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Nenhum evento aberto encontrado para os filtros selecionados
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Ajuste o mês, os dias selecionados, o período, a UF, o CM ou o município para
              visualizar o gráfico.
            </p>
          </div>
        ) : (
          <div className="relative w-full">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="h-[290px] w-full overflow-visible select-none"
              onMouseLeave={() => setHoveredHour(null)}
            >
              {/* Horizontal grid lines + Y ticks */}
              {yTicks.map((tick) => {
                const y = padT + plotH - (tick / yTop) * plotH;
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      x2={width - padR}
                      y1={y}
                      y2={y}
                      className="stroke-slate-200/80 dark:stroke-slate-800"
                      strokeWidth={1}
                    />
                    <text
                      x={padL - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      className="fill-slate-400 font-mono text-[11px] tabular-nums dark:fill-slate-500"
                    >
                      {tick.toLocaleString('pt-BR')}
                    </text>
                  </g>
                );
              })}

              {/* Average dashed reference line */}
              {hourlyStats.avgPerHour > 0 && (
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={avgLineY}
                  y2={avgLineY}
                  strokeDasharray="4 4"
                  strokeWidth={1.2}
                  className="stroke-slate-400/80 dark:stroke-slate-500/80"
                />
              )}

              {/* 24 Hour Bars */}
              {hourlyStats.buckets.map((b, idx) => {
                const slotW = plotW / 24;
                const barW = Math.max(14, slotW * 0.66);
                const x = padL + idx * slotW + (slotW - barW) / 2;
                const barH = b.count > 0 ? Math.max(3, (b.count / yTop) * plotH) : 0;
                const y = padT + plotH - barH;
                const isSelected = selectedHour === b.hour;
                const isHovered = hoveredHour === b.hour;
                const dimmed = selectedHour !== null && !isSelected;

                let fill = b.isPeak ? '#f59e0b' : '#14b8a6';
                if (isSelected) fill = '#2563eb';
                else if (isHovered && !b.isPeak) fill = '#0d9488';

                return (
                  <g
                    key={b.hour}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredHour(b.hour)}
                    onClick={() => {
                      setSelectedHour((prev) => (prev === b.hour ? null : b.hour));
                      setPage(1);
                    }}
                  >
                    {/* Invisible full-height hover/click target */}
                    <rect
                      x={padL + idx * slotW}
                      y={padT}
                      width={slotW}
                      height={plotH + 24}
                      fill="transparent"
                    />

                    {/* Subtle track backdrop on hover/select */}
                    {(isHovered || isSelected) && (
                      <rect
                        x={x - 2}
                        y={padT}
                        width={barW + 4}
                        height={plotH}
                        rx={4}
                        className="fill-slate-100/70 dark:fill-slate-800/60"
                      />
                    )}

                    {barH > 0 && (
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={3.5}
                        fill={fill}
                        opacity={dimmed ? 0.38 : 1}
                        className="transition-opacity"
                      />
                    )}

                    {/* Value label above bar */}
                    {b.count > 0 && (
                      <text
                        x={x + barW / 2}
                        y={Math.max(12, y - 5)}
                        textAnchor="middle"
                        className={`font-mono text-[10px] font-semibold tabular-nums ${
                          isSelected
                            ? 'fill-blue-700 dark:fill-blue-300'
                            : b.isPeak
                              ? 'fill-amber-600 dark:fill-amber-400'
                              : 'fill-slate-600 dark:fill-slate-300'
                        }`}
                      >
                        {b.count.toLocaleString('pt-BR')}
                      </text>
                    )}

                    {/* X-axis hour label */}
                    <text
                      x={x + barW / 2}
                      y={height - 10}
                      textAnchor="middle"
                      className={`font-mono text-[10.5px] tabular-nums ${
                        isSelected
                          ? 'fill-blue-700 font-bold dark:fill-blue-300'
                          : isHovered
                            ? 'fill-slate-900 font-semibold dark:fill-white'
                            : 'fill-slate-500 dark:fill-slate-400'
                      }`}
                    >
                      {b.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Hover Tooltip */}
            {activeHover && (
              <div
                className="pointer-events-none absolute top-2 z-10 min-w-[180px] -translate-x-1/2 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs text-white shadow-lg dark:border-slate-700 dark:bg-slate-950"
                style={{
                  left: `${Math.min(
                    88,
                    Math.max(
                      12,
                      ((padL + ((activeHover.hour + 0.5) * plotW) / 24) / width) * 100
                    )
                  )}%`,
                }}
              >
                <div className="flex items-center justify-between gap-3 font-semibold">
                  <span>{activeHover.rangeLabel}</span>
                  <span className="font-mono tabular-nums text-teal-300">
                    {activeHover.pct.toFixed(1).replace('.', ',')}%
                  </span>
                </div>
                <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-100">
                  {activeHover.count.toLocaleString('pt-BR')}{' '}
                  {activeHover.count === 1 ? 'evento aberto' : 'eventos abertos'}
                </div>
                {activeHover.topTa && (
                  <div className="mt-1 truncate text-[11px] text-slate-300">
                    Principal TA: {activeHover.topTa.name} ({activeHover.topTa.count})
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
          Clique em qualquer barra de horário para filtrar o detalhamento abaixo.
        </p>
      </div>

      {/* Second Bar Chart: Média de entrantes por horário por dia */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Média diária por faixa horária (00h às 23h) · {hourlyStats.periodDaysCount}{' '}
              {hourlyStats.periodDaysCount === 1 ? 'dia no período' : 'dias no período'}
            </p>
            <h2 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Média de entrantes por horário por dia
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-indigo-500" />
              Média / dia
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-500" />
              Pico médio
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0 w-4 border-t border-dashed border-slate-400 dark:border-slate-500" />
              Média geral ({formatAvgPtBr(hourlyStats.avgHourlyPerDayOverall)}/dia)
            </span>
            {selectedHour !== null && (
              <button
                type="button"
                onClick={() => {
                  setSelectedHour(null);
                  setPage(1);
                }}
                className="rounded-md bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300"
              >
                Hora {String(selectedHour).padStart(2, '0')}h · Limpar filtro
              </button>
            )}
          </div>
        </div>

        {hourlyStats.total === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 py-14 text-center dark:border-slate-800">
            <Clock className="h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Nenhum evento aberto encontrado para calcular a média diária
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Ajuste o mês, os dias selecionados, o período, a UF, o CM ou o município.
            </p>
          </div>
        ) : (
          <div className="relative w-full">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="h-[270px] w-full overflow-visible select-none"
              onMouseLeave={() => setHoveredAvgHour(null)}
            >
              {/* Horizontal grid lines + Y ticks */}
              {avgYTicks.map((tick) => {
                const y = padT + plotH - (tick / avgYTop) * plotH;
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      x2={width - padR}
                      y1={y}
                      y2={y}
                      className="stroke-slate-200/80 dark:stroke-slate-800"
                      strokeWidth={1}
                    />
                    <text
                      x={padL - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      className="fill-slate-400 font-mono text-[11px] tabular-nums dark:fill-slate-500"
                    >
                      {formatAxisTickPtBr(tick)}
                    </text>
                  </g>
                );
              })}

              {/* Overall daily-average dashed reference line */}
              {hourlyStats.avgHourlyPerDayOverall > 0 && (
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={avgOverallLineY}
                  y2={avgOverallLineY}
                  strokeDasharray="4 4"
                  strokeWidth={1.2}
                  className="stroke-slate-400/80 dark:stroke-slate-500/80"
                />
              )}

              {/* 24 Hour Average Bars */}
              {hourlyStats.buckets.map((b, idx) => {
                const slotW = plotW / 24;
                const barW = Math.max(14, slotW * 0.66);
                const x = padL + idx * slotW + (slotW - barW) / 2;
                const barH = b.avgPerDay > 0 ? Math.max(3, (b.avgPerDay / avgYTop) * plotH) : 0;
                const y = padT + plotH - barH;
                const isSelected = selectedHour === b.hour;
                const isHovered = hoveredAvgHour === b.hour;
                const dimmed = selectedHour !== null && !isSelected;

                let fill = b.isPeak ? '#f59e0b' : '#6366f1';
                if (isSelected) fill = '#2563eb';
                else if (isHovered && !b.isPeak) fill = '#4f46e5';

                return (
                  <g
                    key={b.hour}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredAvgHour(b.hour)}
                    onClick={() => {
                      setSelectedHour((prev) => (prev === b.hour ? null : b.hour));
                      setPage(1);
                    }}
                  >
                    <rect
                      x={padL + idx * slotW}
                      y={padT}
                      width={slotW}
                      height={plotH + 24}
                      fill="transparent"
                    />

                    {(isHovered || isSelected) && (
                      <rect
                        x={x - 2}
                        y={padT}
                        width={barW + 4}
                        height={plotH}
                        rx={4}
                        className="fill-slate-100/70 dark:fill-slate-800/60"
                      />
                    )}

                    {barH > 0 && (
                      <rect
                        x={x}
                        y={y}
                        width={barW}
                        height={barH}
                        rx={3.5}
                        fill={fill}
                        opacity={dimmed ? 0.38 : 1}
                        className="transition-opacity"
                      />
                    )}

                    {b.avgPerDay > 0 && (
                      <text
                        x={x + barW / 2}
                        y={Math.max(12, y - 5)}
                        textAnchor="middle"
                        className={`font-mono text-[9.5px] font-semibold tabular-nums ${
                          isSelected
                            ? 'fill-blue-700 dark:fill-blue-300'
                            : b.isPeak
                              ? 'fill-amber-600 dark:fill-amber-400'
                              : 'fill-slate-600 dark:fill-slate-300'
                        }`}
                      >
                        {formatAvgPtBr(b.avgPerDay)}
                      </text>
                    )}

                    <text
                      x={x + barW / 2}
                      y={height - 10}
                      textAnchor="middle"
                      className={`font-mono text-[10.5px] tabular-nums ${
                        isSelected
                          ? 'fill-blue-700 font-bold dark:fill-blue-300'
                          : isHovered
                            ? 'fill-slate-900 font-semibold dark:fill-white'
                            : 'fill-slate-500 dark:fill-slate-400'
                      }`}
                    >
                      {b.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            {activeAvgHover && (
              <div
                className="pointer-events-none absolute top-2 z-10 min-w-[195px] -translate-x-1/2 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs text-white shadow-lg dark:border-slate-700 dark:bg-slate-950"
                style={{
                  left: `${Math.min(
                    88,
                    Math.max(
                      12,
                      ((padL + ((activeAvgHover.hour + 0.5) * plotW) / 24) / width) * 100
                    )
                  )}%`,
                }}
              >
                <div className="flex items-center justify-between gap-3 font-semibold">
                  <span>{activeAvgHover.rangeLabel}</span>
                  <span className="font-mono tabular-nums text-indigo-300">
                    {activeAvgHover.pct.toFixed(1).replace('.', ',')}%
                  </span>
                </div>
                <div className="mt-0.5 font-mono font-bold tabular-nums text-slate-100">
                  {formatAvgPtBr(activeAvgHover.avgPerDay)} entrantes / dia
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-slate-300">
                  Total: {activeAvgHover.count.toLocaleString('pt-BR')} em{' '}
                  {hourlyStats.periodDaysCount}{' '}
                  {hourlyStats.periodDaysCount === 1 ? 'dia' : 'dias'}
                </div>
                {activeAvgHover.topTa && (
                  <div className="mt-0.5 truncate text-[11px] text-slate-300">
                    Principal TA: {activeAvgHover.topTa.name} ({activeAvgHover.topTa.count})
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
          Cálculo: total de eventos abertos na faixa horária dividido pelos{' '}
          {hourlyStats.periodDaysCount}{' '}
          {hourlyStats.periodDaysCount === 1 ? 'dia' : 'dias'} do período filtrado.
        </p>
      </div>

      {/* Média de Eventos por Técnico por CM */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
              Capacidade operacional · Base de Equipes × Eventos por CM
              {selectedHour !== null ? ` · ${String(selectedHour).padStart(2, '0')}h` : ''}
            </p>
            <h2 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Média de eventos por técnico por CM
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
            {cmTechStats.overallEventsPerTech !== null && (
              <span className="font-mono text-[11px] tabular-nums">
                Média geral:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {formatAvgPtBr(cmTechStats.overallEventsPerTech)} ev./téc.
                </strong>
                {cmTechStats.overallEventsPerPersonnel !== null &&
                  cmTechStats.matchedVacancies > 0 && (
                    <span className="text-slate-400 dark:text-slate-500">
                      {' '}
                      ({formatAvgPtBr(cmTechStats.overallEventsPerPersonnel)} sem vagas)
                    </span>
                  )}
              </span>
            )}

            <button
              type="button"
              disabled={cmTechStats.rows.length === 0}
              onClick={() =>
                exportRowsToCsv(
                  'incidentes-media-eventos-por-tecnico-cm.csv',
                  cmTechStats.rows.map((r) => ({
                    CM: r.cm,
                    UF: r.uf,
                    Eventos_Registrados: r.eventsCount,
                    Ativos: r.ativo,
                    Atestado: r.atestado,
                    A_Contratar: r.aContratar,
                    Nova_Vaga: r.novaVaga,
                    Efetivo_Filtrado_Azul: r.selectedPersonnel,
                    Vagas_Filtradas_Roxo: r.selectedVacancies,
                    Total_Equipe_Filtro: r.selectedTotal,
                    Media_Eventos_Por_Tecnico:
                      r.eventsPerTech !== null ? r.eventsPerTech.toFixed(2).replace('.', ',') : '',
                    Media_Eventos_Por_Efetivo:
                      r.eventsPerPersonnel !== null
                        ? r.eventsPerPersonnel.toFixed(2).replace('.', ',')
                        : '',
                    Media_Eventos_Por_Tecnico_Dia:
                      r.eventsPerTechPerDay !== null
                        ? r.eventsPerTechPerDay.toFixed(2).replace('.', ',')
                        : '',
                    Dias_No_Periodo: hourlyStats.periodDaysCount,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CM / Técnico CSV
            </button>
          </div>
        </div>

        {equipes.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
            <EquipeStatusFilterBar
              compact
              selected={equipeStatusFilters}
              onChange={(next) => {
                setEquipeStatusFilters(next);
                setPage(1);
              }}
              counts={equipeStatusCounts}
            />
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-blue-700" />
                Ativos / Atestado
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-violet-700" />
                Vagas (A contratar / Nova vaga)
              </span>
            </div>
          </div>
        )}

        {cmTechStats.rows.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhum evento com CM identificado para os filtros selecionados.
          </p>
        ) : (
          <div className="space-y-4">
            {/* Visual Team Status Bars by CM: Blue for active/atestado vs Violet for vacancies */}
            {cmTechStats.rows.some((r) => r.selectedTotal > 0) && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {cmTechStats.rows
                  .filter((r) => r.selectedTotal > 0)
                  .map((r) => {
                    const isCmSelected = cmFilters.includes(r.cm);
                    const persPct =
                      cmTechStats.maxTeamCapacity > 0
                        ? (r.selectedPersonnel / cmTechStats.maxTeamCapacity) * 100
                        : 0;
                    const vacPct =
                      cmTechStats.maxTeamCapacity > 0
                        ? (r.selectedVacancies / cmTechStats.maxTeamCapacity) * 100
                        : 0;

                    return (
                      <button
                        key={`chart_${r.key}`}
                        type="button"
                        onClick={() => {
                          if (availableCms.includes(r.cm)) {
                            setCmFilters((prev) => toggleItem(prev, r.cm));
                            setPage(1);
                          }
                        }}
                        className={`rounded-lg border p-3 text-left transition-colors ${
                          isCmSelected
                            ? 'border-blue-500 bg-blue-50/60 dark:border-blue-500 dark:bg-blue-950/30'
                            : 'border-slate-200/80 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {r.cm}
                            {r.uf ? ` · ${r.uf}` : ''}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {r.selectedPersonnel > 0 && (
                              <span
                                className="rounded bg-blue-700 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-white"
                                title={`Efetivo (${r.ativo} ativos + ${r.atestado} atestado)`}
                              >
                                {r.selectedPersonnel}
                              </span>
                            )}
                            {r.selectedVacancies > 0 && (
                              <span
                                className="rounded bg-violet-700 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-white"
                                title={`Vagas (${r.aContratar} a contratar + ${r.novaVaga} nova vaga)`}
                              >
                                +{r.selectedVacancies}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          {persPct > 0 && (
                            <div
                              className="h-full bg-blue-700"
                              style={{ width: `${persPct}%` }}
                            />
                          )}
                          {vacPct > 0 && (
                            <div
                              className="h-full bg-violet-700"
                              style={{ width: `${vacPct}%` }}
                            />
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                          <span>{r.eventsCount.toLocaleString('pt-BR')} eventos</span>
                          <span className="font-mono font-bold text-blue-700 dark:text-blue-300">
                            {r.eventsPerTech !== null
                              ? `${formatAvgPtBr(r.eventsPerTech)} ev./téc.`
                              : '—'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2 pr-3">CM</th>
                    <th className="py-2 pr-3 text-right">Eventos</th>
                    <th className="py-2 pr-3 text-right">Ativos / Atest.</th>
                    <th className="py-2 pr-3 text-right">Vagas</th>
                    <th className="py-2 pr-3 text-right">Total Filtro</th>
                    <th className="py-2 pr-3 text-right">Eventos / Técnico</th>
                    <th className="py-2 pr-3 text-right">Média / Téc. / Dia</th>
                    <th className="w-[150px] py-2 text-right">Carga relativa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {cmTechStats.rows.map((r) => {
                    const isCmSelected = cmFilters.includes(r.cm);
                    const barPct =
                      r.eventsPerTech !== null && cmTechStats.maxEventsPerTech > 0
                        ? Math.max(4, Math.round((r.eventsPerTech / cmTechStats.maxEventsPerTech) * 100))
                        : 0;

                    return (
                      <tr
                        key={r.key}
                        onClick={() => {
                          if (availableCms.includes(r.cm)) {
                            setCmFilters((prev) => toggleItem(prev, r.cm));
                            setPage(1);
                          }
                        }}
                        title={
                          availableCms.includes(r.cm)
                            ? `Clique para filtrar o CM ${r.cm}`
                            : undefined
                        }
                        className={`transition-colors ${
                          availableCms.includes(r.cm) ? 'cursor-pointer' : ''
                        } ${
                          isCmSelected
                            ? 'bg-blue-50/70 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-2 pr-3 font-medium text-slate-800 dark:text-slate-200">
                          <span>{r.cm}</span>
                          {r.uf && (
                            <span className="ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                              · {r.uf}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                          {r.eventsCount.toLocaleString('pt-BR')}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums">
                          {r.selectedPersonnel > 0 ? (
                            <span className="inline-flex items-center rounded bg-blue-700 px-1.5 py-0.5 text-[11px] font-bold text-white">
                              {r.selectedPersonnel}
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums">
                          {r.selectedVacancies > 0 ? (
                            <span className="inline-flex items-center rounded bg-violet-700 px-1.5 py-0.5 text-[11px] font-bold text-white">
                              +{r.selectedVacancies}
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                          {r.hasEquipeBase ? r.selectedTotal : <span className="text-slate-400">Sem base</span>}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono font-bold tabular-nums text-blue-700 dark:text-blue-300">
                          {r.eventsPerTech !== null ? formatAvgPtBr(r.eventsPerTech) : '—'}
                        </td>
                        <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {r.eventsPerTechPerDay !== null
                            ? r.eventsPerTechPerDay.toFixed(2).replace('.', ',')
                            : '—'}
                        </td>
                        <td className="py-2">
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              {barPct > 0 && (
                                <div
                                  className="h-full rounded-full bg-blue-600"
                                  style={{ width: `${barPct}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <p className="mt-2.5 text-[11px] text-slate-400 dark:text-slate-500">
          Cálculo: eventos registrados no CM dentro do recorte divididos pelo total de equipes
          selecionadas no filtro de status; caixas azuis indicam ativos/atestado e caixas roxas
          indicam vagas (a contratar / nova vaga).
        </p>
      </div>

      {/* Geographic Map synced with all Incidentes análise filters */}
      <BrazilGoogleMapCard
        localities={locationBubbles}
        equipes={equipes}
        selectedUfs={ufFilters}
        selectedLocalidades={municipioFilters}
        selectedCms={cmFilters}
        selectedEquipeStatuses={equipeStatusFilters}
        onChangeEquipeStatuses={(next) => {
          setEquipeStatusFilters(next);
          setPage(1);
        }}
        onSelectUf={(uf) => {
          setUfFilters((prev) => toggleItem(prev, uf));
          setSelectedHour(null);
          setPage(1);
        }}
        onSelectLocalidade={(loc) => {
          const targetNorm = normalizeEquipeMatchKey(loc);
          const canonical =
            availableMunicipios.find((m) => normalizeEquipeMatchKey(m) === targetNorm) || loc;
          setMunicipioFilters((prev) => toggleItem(prev, canonical));
          setSelectedHour(null);
          setPage(1);
        }}
        onSelectCm={(cm) => {
          const targetNorm = normalizeEquipeMatchKey(cm);
          const canonical = availableCms.find((c) => normalizeEquipeMatchKey(c) === targetNorm);
          if (!canonical) return;
          setCmFilters((prev) => toggleItem(prev, canonical));
          setSelectedHour(null);
          setPage(1);
        }}
        onClearLocation={() => {
          setUfFilters([]);
          setCmFilters([]);
          setMunicipioFilters([]);
          setSelectedHour(null);
          setPage(1);
        }}
      />

      {/* Breakdown & Events Opened Detail */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[205px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)]">
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-slate-800 dark:bg-slate-900">
          <p className="text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-slate-400">
            Principais causas no recorte
          </p>
          <h3 className="mt-0.5 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {selectedHour !== null
              ? `Tipos de TA (${String(selectedHour).padStart(2, '0')}h)`
              : 'Tipos de TA no período'}
          </h3>

          {topTiposTa.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              Sem ocorrências para exibir.
            </p>
          ) : (
            <div className="mt-3.5 space-y-2">
              {topTiposTa.map((item) => {
                const maxTa = topTiposTa[0].count || 1;
                const widthPct = Math.max(4, Math.round((item.count / maxTa) * 100));
                return (
                  <div key={item.name} className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5 text-[11px]">
                      <span className="truncate font-medium text-slate-700 dark:text-slate-200" title={item.name}>
                        {item.name}
                      </span>
                      <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {item.count.toLocaleString('pt-BR')}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-teal-500"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-slate-800">
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {selectedHour !== null
                ? `Tipo de Alarme (${String(selectedHour).padStart(2, '0')}h)`
                : 'Tipo de Alarme no período'}
            </h4>
            {topTiposAlarme.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Sem ocorrências para exibir.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {topTiposAlarme.map((item) => {
                  const maxAlm = topTiposAlarme[0].count || 1;
                  const widthPct = Math.max(4, Math.round((item.count / maxAlm) * 100));
                  return (
                    <div key={item.name} className="space-y-1">
                      <div className="flex items-center justify-between gap-1.5 text-[11px]">
                        <span
                          className="truncate font-medium text-slate-700 dark:text-slate-200"
                          title={item.name}
                        >
                          {item.name}
                        </span>
                        <span className="shrink-0 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {item.count.toLocaleString('pt-BR')}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-indigo-500"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                Detalhamento operacional
              </p>
              <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Eventos abertos{' '}
                {selectedHour !== null
                  ? `às ${String(selectedHour).padStart(2, '0')}h`
                  : 'no recorte'}
                <span className="ml-2 font-mono text-xs font-normal tabular-nums text-slate-500 dark:text-slate-400">
                  ({detailRows.length.toLocaleString('pt-BR')})
                </span>
              </h3>
            </div>

            {selectedHour !== null && (
              <button
                type="button"
                onClick={() => {
                  setSelectedHour(null);
                  setPage(1);
                }}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Mostrar todas as horas
              </button>
            )}
          </div>

          <div className="overflow-x-auto lg:overflow-x-visible">
            <table className="w-full border-collapse text-left text-[11px] xl:text-xs lg:table-fixed">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-[0.04em] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="w-[9%] truncate py-2 pr-2" title="Evento">
                    Evento
                  </th>
                  <th className="w-[15%] truncate py-2 pr-2" title="Abertura">
                    Abertura
                  </th>
                  <th className="w-[4%] truncate py-2 pr-1.5" title="UF">
                    UF
                  </th>
                  <th className="w-[11%] truncate py-2 pr-2" title="Município">
                    Município
                  </th>
                  <th className="w-[7%] truncate py-2 pr-2" title="Site">
                    Site
                  </th>
                  <th className="w-[11%] truncate py-2 pr-2" title="Tipo de TA">
                    Tipo de TA
                  </th>
                  <th className="w-[19%] truncate py-2 pr-2" title="Tipo de Alarme">
                    Tipo de Alarme
                  </th>
                  <th className="w-[16%] truncate py-2 pr-2" title="Grupo Resp. Baixa">
                    Grupo Resp. Baixa
                  </th>
                  <th className="w-[8%] truncate py-2 text-right" title="Status SLA">
                    Status SLA
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {pagedDetailRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                    >
                      Nenhum evento aberto para exibir.
                    </td>
                  </tr>
                ) : (
                  pagedDetailRows.map(({ row, index, prazoClass }) => (
                    <tr
                      key={`${row.id}_${index}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td
                        className="truncate py-2 pr-2 font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200"
                        title={row.sequencia || undefined}
                      >
                        {row.sequencia || '—'}
                      </td>
                      <td
                        className="truncate py-2 pr-2 font-mono tabular-nums text-slate-600 dark:text-slate-300"
                        title={(row.dataCriacao || row.dataAbertura) || undefined}
                      >
                        {row.dataCriacao || row.dataAbertura || '—'}
                      </td>
                      <td className="truncate py-2 pr-1.5 font-medium text-slate-700 dark:text-slate-200">
                        {row.uf || '—'}
                      </td>
                      <td
                        className="truncate py-2 pr-2 text-slate-700 dark:text-slate-200"
                        title={row.localidadeNome || undefined}
                      >
                        {row.localidadeNome || '—'}
                      </td>
                      <td
                        className="truncate py-2 pr-2 font-mono text-slate-600 dark:text-slate-300"
                        title={row.sigla || undefined}
                      >
                        {row.sigla || '—'}
                      </td>
                      <td
                        className="truncate py-2 pr-2 text-slate-600 dark:text-slate-300"
                        title={row.tipoFalha || undefined}
                      >
                        {row.tipoFalha || '—'}
                      </td>
                      <td
                        className="truncate py-2 pr-2 text-slate-600 dark:text-slate-300"
                        title={row.tipoAlarme || undefined}
                      >
                        {row.tipoAlarme || '—'}
                      </td>
                      <td
                        className="truncate py-2 pr-2 text-slate-600 dark:text-slate-300"
                        title={row.grupoResponsavel || undefined}
                      >
                        {row.grupoResponsavel || '—'}
                      </td>
                      <td className="truncate py-2 text-right font-medium">
                        {prazoClass === 'PRAZO' ? (
                          <span className="text-emerald-600 dark:text-emerald-400">Dentro</span>
                        ) : prazoClass === 'FORA' ? (
                          <span className="text-red-600 dark:text-red-400">Fora</span>
                        ) : (
                          <span className="text-slate-400">S/C</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <span className="tabular-nums">
                Página {safePage} de {totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 px-2 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 px-2 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Próxima
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
