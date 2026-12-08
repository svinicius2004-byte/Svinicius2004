import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudUpload,
  Download,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { classifyPrazo, EMPTY_VALUE, toggleItem } from '../hooks/useIncidentesFilters';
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

type DateFilterMode = 'month' | 'days' | 'period';
type SlaScopeMode = 'ALL' | 'FORA' | 'PRAZO';
type MatrixMetricMode = 'count' | 'pct';

interface ParsedSlaRow {
  row: IncidenteRecord;
  index: number;
  createdAt: Date | null;
  monthKey: string | null;
  dayKey: string | null;
  dayMs: number | null;
  hour: number | null;
  cm: string;
  tipoAlarme: string;
  uf: string;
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

function formatPctBr(value: number): string {
  return `${value.toFixed(1).replace('.', ',')}%`;
}

export function IncidentesSlaTab({
  rows,
  equipes = [],
  onUploadFile,
}: {
  rows: IncidenteRecord[];
  equipes?: EquipeRecord[];
  onUploadFile: (file: File) => Promise<void>;
}) {
  const parsedRows = useMemo<ParsedSlaRow[]>(() => {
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
        cm: (row.cm || '').trim() || EMPTY_VALUE,
        tipoAlarme: (row.tipoAlarme || '').trim() || EMPTY_VALUE,
        uf: (row.uf || '').trim() || EMPTY_VALUE,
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
        if (item.uf && item.uf !== EMPTY_VALUE) ufsSet.add(item.uf);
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
    rows.some((r) => (r.uf || '').trim() === 'MT') ? ['MT'] : []
  );
  const [cmFilters, setCmFilters] = useState<string[]>([]);
  const [tipoAlarmeFilters, setTipoAlarmeFilters] = useState<string[]>([]);
  const [equipeStatusFilters, setEquipeStatusFilters] = useState<EquipeStatusCategory[]>(
    DEFAULT_EQUIPE_STATUS_FILTERS
  );
  const [slaScope, setSlaScope] = useState<SlaScopeMode>('ALL');
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [matrixMetric, setMatrixMetric] = useState<MatrixMetricMode>('count');
  const [hoveredCell, setHoveredCell] = useState<{
    cm: string;
    hour: number;
    total: number;
    fora: number;
    dentro: number;
    pct: number;
    topAlarme: string;
  } | null>(null);
  const [page, setPage] = useState(1);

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
    return parsedRows.filter((item) => ufFilters.includes(item.uf));
  }, [parsedRows, ufFilters]);

  const availableCms = useMemo(() => {
    const set = new Set<string>();
    for (const item of ufFilteredRows) {
      if (item.cm && item.cm !== EMPTY_VALUE) set.add(item.cm);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [ufFilteredRows]);

  useEffect(() => {
    setCmFilters((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((c) => availableCms.includes(c) || c === EMPTY_VALUE);
      return next.length === prev.length ? prev : next;
    });
  }, [availableCms]);

  const availableTiposAlarme = useMemo(() => {
    const set = new Set<string>();
    for (const item of ufFilteredRows) {
      if (item.tipoAlarme) set.add(item.tipoAlarme);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [ufFilteredRows]);

  useEffect(() => {
    setTipoAlarmeFilters((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.filter((t) => availableTiposAlarme.includes(t));
      return next.length === prev.length ? prev : next;
    });
  }, [availableTiposAlarme]);

  // Date-filtered slice before CM / TipoAlarme / SLA scope filters (for day calendar counts)
  const dateFilteredRows = useMemo(() => {
    const startMs = filterMode === 'period' ? parseIsoDayMs(periodStart) : null;
    const endMs = filterMode === 'period' ? parseIsoDayMs(periodEnd) : null;
    const selectedDaySet = new Set(selectedDays);

    return ufFilteredRows.filter((item) => {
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
  }, [ufFilteredRows, filterMode, selectedMonth, selectedDays, periodStart, periodEnd]);

  // Period + UF + CM + TipoAlarme filtered rows (keeps all SLA statuses so breach % is exact)
  const dimensionFilteredRows = useMemo(() => {
    return dateFilteredRows.filter((item) => {
      if (cmFilters.length > 0 && !cmFilters.includes(item.cm)) return false;
      if (tipoAlarmeFilters.length > 0 && !tipoAlarmeFilters.includes(item.tipoAlarme)) return false;
      return true;
    });
  }, [dateFilteredRows, cmFilters, tipoAlarmeFilters]);

  // Apply SLA scope (ALL | FORA | PRAZO) without hour filter (feeds the 24h chart)
  const scopedRowsNoHour = useMemo(() => {
    if (slaScope === 'ALL') return dimensionFilteredRows;
    return dimensionFilteredRows.filter((item) => item.prazoClass === slaScope);
  }, [dimensionFilteredRows, slaScope]);

  // Apply hour filter on top (feeds matrix, alarm breakdown, cross-table, and detail rows)
  const detailRows = useMemo(() => {
    const base =
      selectedHour === null
        ? scopedRowsNoHour
        : scopedRowsNoHour.filter((item) => item.hour === selectedHour);
    return [...base].sort((a, b) => {
      const ta = a.createdAt?.getTime() || 0;
      const tb = b.createdAt?.getTime() || 0;
      return tb - ta;
    });
  }, [scopedRowsNoHour, selectedHour]);

  // Also keep full SLA status for the selected hour (used for accurate loss % inside alarm/CM cards)
  const dimensionRowsWithHour = useMemo(() => {
    if (selectedHour === null) return dimensionFilteredRows;
    return dimensionFilteredRows.filter((item) => item.hour === selectedHour);
  }, [dimensionFilteredRows, selectedHour]);

  // Calendar grid for "Por dias"
  const dayCountsForCalendar = useMemo(() => {
    const map = new Map<string, { total: number; fora: number }>();
    for (const item of ufFilteredRows) {
      if (!item.dayKey) continue;
      if (cmFilters.length > 0 && !cmFilters.includes(item.cm)) continue;
      if (tipoAlarmeFilters.length > 0 && !tipoAlarmeFilters.includes(item.tipoAlarme)) continue;
      const cur = map.get(item.dayKey) || { total: 0, fora: 0 };
      cur.total += 1;
      if (item.prazoClass === 'FORA') cur.fora += 1;
      map.set(item.dayKey, cur);
    }
    return map;
  }, [ufFilteredRows, cmFilters, tipoAlarmeFilters]);

  const daysInBrowseMonth = useMemo(() => {
    if (!browseMonthForDays) return [];
    const [yStr, mStr] = browseMonthForDays.split('-');
    const y = Number.parseInt(yStr, 10);
    const m = Number.parseInt(mStr, 10);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return [];
    const totalDays = new Date(y, m, 0).getDate();
    const list: {
      dayKey: string;
      dayNum: string;
      count: number;
      fora: number;
      totalCount: number;
    }[] = [];
    for (let d = 1; d <= totalDays; d++) {
      const dd = String(d).padStart(2, '0');
      const key = `${yStr}-${mStr}-${dd}`;
      const info = dayCountsForCalendar.get(key);
      list.push({
        dayKey: key,
        dayNum: dd,
        count: info?.total || 0,
        fora: info?.fora || 0,
        totalCount: dayCountsAll.get(key) || 0,
      });
    }
    return list;
  }, [browseMonthForDays, dayCountsForCalendar, dayCountsAll]);

  // 24-hour aggregation (Horário de Abertura x Perda de SLA x CM x Tipo de Alarme)
  const hourlyStats = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}h`,
      rangeLabel: `${String(hour).padStart(2, '0')}:00 – ${String(hour).padStart(2, '0')}:59`,
      total: 0,
      dentro: 0,
      fora: 0,
      semClass: 0,
      lossCmMap: new Map<string, number>(),
      lossAlarmeMap: new Map<string, number>(),
    }));

    for (const item of dimensionFilteredRows) {
      if (item.hour === null || item.hour < 0 || item.hour > 23) continue;
      if (slaScope === 'FORA' && item.prazoClass !== 'FORA') continue;
      if (slaScope === 'PRAZO' && item.prazoClass !== 'PRAZO') continue;
      const b = buckets[item.hour];
      b.total += 1;
      if (item.prazoClass === 'PRAZO') b.dentro += 1;
      else if (item.prazoClass === 'FORA') {
        b.fora += 1;
        b.lossCmMap.set(item.cm, (b.lossCmMap.get(item.cm) || 0) + 1);
        b.lossAlarmeMap.set(item.tipoAlarme, (b.lossAlarmeMap.get(item.tipoAlarme) || 0) + 1);
      } else {
        b.semClass += 1;
      }
    }

    const totalEvents = buckets.reduce((acc, b) => acc + b.total, 0);
    const totalFora = buckets.reduce((acc, b) => acc + b.fora, 0);
    const totalDentro = buckets.reduce((acc, b) => acc + b.dentro, 0);
    const classified = totalFora + totalDentro;
    const lossRateOverall = classified > 0 ? (totalFora / classified) * 100 : 0;

    const maxBarTotal = Math.max(0, ...buckets.map((b) => b.total));
    const maxForaHourCount = Math.max(0, ...buckets.map((b) => b.fora));
    const criticalBuckets = buckets.filter((b) => b.fora === maxForaHourCount && maxForaHourCount > 0);

    const enriched = buckets.map((b) => {
      const hourClassified = b.dentro + b.fora;
      const lossPct = hourClassified > 0 ? (b.fora / hourClassified) * 100 : 0;
      const topLossCm = Array.from(b.lossCmMap.entries()).sort((a, b2) => b2[1] - a[1])[0];
      const topLossAlarme = Array.from(b.lossAlarmeMap.entries()).sort((a, b2) => b2[1] - a[1])[0];
      return {
        hour: b.hour,
        label: b.label,
        rangeLabel: b.rangeLabel,
        total: b.total,
        dentro: b.dentro,
        fora: b.fora,
        semClass: b.semClass,
        classified: hourClassified,
        lossPct,
        isCritical: maxForaHourCount > 0 && b.fora === maxForaHourCount,
        topLossCm: topLossCm ? { name: topLossCm[0], count: topLossCm[1] } : null,
        topLossAlarme: topLossAlarme ? { name: topLossAlarme[0], count: topLossAlarme[1] } : null,
      };
    });

    return {
      buckets: enriched,
      totalEvents,
      totalFora,
      totalDentro,
      totalSemClass: totalEvents - classified,
      classified,
      lossRateOverall,
      maxBarTotal,
      maxForaHourCount,
      criticalLabel:
        criticalBuckets.length > 0
          ? criticalBuckets.length === 1
            ? criticalBuckets[0].rangeLabel
            : criticalBuckets.map((b) => b.label).join(', ')
          : '—',
      criticalHourLossPct:
        criticalBuckets.length > 0
          ? criticalBuckets[0].dentro + criticalBuckets[0].fora > 0
            ? (criticalBuckets[0].fora / (criticalBuckets[0].dentro + criticalBuckets[0].fora)) * 100
            : 0
          : 0,
    };
  }, [dimensionFilteredRows, slaScope]);

  // Matrix: CM x Horário de Abertura (00h..23h)
  const cmHourMatrix = useMemo(() => {
    interface CmAccum {
      cm: string;
      total: number;
      fora: number;
      dentro: number;
      cells: {
        total: number;
        fora: number;
        dentro: number;
        alarmeLossMap: Map<string, number>;
      }[];
    }

    const map = new Map<string, CmAccum>();
    for (const item of dimensionFilteredRows) {
      if (slaScope === 'FORA' && item.prazoClass !== 'FORA') continue;
      if (slaScope === 'PRAZO' && item.prazoClass !== 'PRAZO') continue;
      if (item.hour === null || item.hour < 0 || item.hour > 23) continue;

      let acc = map.get(item.cm);
      if (!acc) {
        acc = {
          cm: item.cm,
          total: 0,
          fora: 0,
          dentro: 0,
          cells: Array.from({ length: 24 }, () => ({
            total: 0,
            fora: 0,
            dentro: 0,
            alarmeLossMap: new Map<string, number>(),
          })),
        };
        map.set(item.cm, acc);
      }

      acc.total += 1;
      const cell = acc.cells[item.hour];
      cell.total += 1;
      if (item.prazoClass === 'FORA') {
        acc.fora += 1;
        cell.fora += 1;
        cell.alarmeLossMap.set(
          item.tipoAlarme,
          (cell.alarmeLossMap.get(item.tipoAlarme) || 0) + 1
        );
      } else if (item.prazoClass === 'PRAZO') {
        acc.dentro += 1;
        cell.dentro += 1;
      }
    }

    let maxCellFora = 0;
    const rowsList = Array.from(map.values())
      .map((acc) => {
        const classified = acc.fora + acc.dentro;
        const lossPct = classified > 0 ? (acc.fora / classified) * 100 : 0;
        const cells = acc.cells.map((c) => {
          if (c.fora > maxCellFora) maxCellFora = c.fora;
          const cClass = c.fora + c.dentro;
          const topAlarme =
            Array.from(c.alarmeLossMap.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
          return {
            total: c.total,
            fora: c.fora,
            dentro: c.dentro,
            pct: cClass > 0 ? (c.fora / cClass) * 100 : 0,
            topAlarme,
          };
        });
        return {
          cm: acc.cm,
          total: acc.total,
          fora: acc.fora,
          dentro: acc.dentro,
          lossPct,
          cells,
        };
      })
      .sort((a, b) => b.fora - a.fora || b.lossPct - a.lossPct || b.total - a.total);

    return {
      rows: rowsList,
      maxCellFora: Math.max(1, maxCellFora),
    };
  }, [dimensionFilteredRows, slaScope]);

  // Tipo de Alarme x Perda de SLA (respects selectedHour too)
  const alarmeStats = useMemo(() => {
    interface AlmAccum {
      name: string;
      total: number;
      fora: number;
      dentro: number;
      lossHourMap: Map<number, number>;
    }
    const map = new Map<string, AlmAccum>();
    for (const item of dimensionRowsWithHour) {
      if (slaScope === 'FORA' && item.prazoClass !== 'FORA') continue;
      if (slaScope === 'PRAZO' && item.prazoClass !== 'PRAZO') continue;
      let acc = map.get(item.tipoAlarme);
      if (!acc) {
        acc = {
          name: item.tipoAlarme,
          total: 0,
          fora: 0,
          dentro: 0,
          lossHourMap: new Map<number, number>(),
        };
        map.set(item.tipoAlarme, acc);
      }
      acc.total += 1;
      if (item.prazoClass === 'FORA') {
        acc.fora += 1;
        if (item.hour !== null) {
          acc.lossHourMap.set(item.hour, (acc.lossHourMap.get(item.hour) || 0) + 1);
        }
      } else if (item.prazoClass === 'PRAZO') {
        acc.dentro += 1;
      }
    }

    return Array.from(map.values())
      .map((acc) => {
        const classified = acc.fora + acc.dentro;
        const lossPct = classified > 0 ? (acc.fora / classified) * 100 : 0;
        const peakLossHour = Array.from(acc.lossHourMap.entries()).sort((a, b) => b[1] - a[1])[0];
        return {
          name: acc.name,
          total: acc.total,
          fora: acc.fora,
          dentro: acc.dentro,
          lossPct,
          peakHourLabel:
            peakLossHour !== undefined
              ? `${String(peakLossHour[0]).padStart(2, '0')}h (${peakLossHour[1]})`
              : '—',
        };
      })
      .sort((a, b) => b.fora - a.fora || b.total - a.total);
  }, [dimensionRowsWithHour, slaScope]);

  // Direct Cross-Table: CM x Tipo de Alarme x Horário Pico de Perda
  const cmAlarmeCrossRows = useMemo(() => {
    interface CrossAccum {
      cm: string;
      tipoAlarme: string;
      total: number;
      fora: number;
      dentro: number;
      sumHora: number;
      lossHourMap: Map<number, number>;
    }
    const map = new Map<string, CrossAccum>();
    for (const item of dimensionRowsWithHour) {
      if (slaScope === 'FORA' && item.prazoClass !== 'FORA') continue;
      if (slaScope === 'PRAZO' && item.prazoClass !== 'PRAZO') continue;
      const key = `${item.cm}|||${item.tipoAlarme}`;
      let acc = map.get(key);
      if (!acc) {
        acc = {
          cm: item.cm,
          tipoAlarme: item.tipoAlarme,
          total: 0,
          fora: 0,
          dentro: 0,
          sumHora: 0,
          lossHourMap: new Map<number, number>(),
        };
        map.set(key, acc);
      }
      acc.total += 1;
      acc.sumHora += item.row.hora || 0;
      if (item.prazoClass === 'FORA') {
        acc.fora += 1;
        if (item.hour !== null) {
          acc.lossHourMap.set(item.hour, (acc.lossHourMap.get(item.hour) || 0) + 1);
        }
      } else if (item.prazoClass === 'PRAZO') {
        acc.dentro += 1;
      }
    }

    return Array.from(map.values())
      .map((acc) => {
        const classified = acc.fora + acc.dentro;
        const lossPct = classified > 0 ? (acc.fora / classified) * 100 : 0;
        const peakHour = Array.from(acc.lossHourMap.entries()).sort((a, b) => b[1] - a[1])[0];
        return {
          key: `${acc.cm}|||${acc.tipoAlarme}`,
          cm: acc.cm,
          tipoAlarme: acc.tipoAlarme,
          total: acc.total,
          fora: acc.fora,
          dentro: acc.dentro,
          lossPct,
          avgHora: acc.total > 0 ? acc.sumHora / acc.total : 0,
          peakHourLabel:
            peakHour !== undefined
              ? `${String(peakHour[0]).padStart(2, '0')}h (${peakHour[1]})`
              : '—',
        };
      })
      .sort((a, b) => b.fora - a.fora || b.lossPct - a.lossPct || b.total - a.total);
  }, [dimensionRowsWithHour, slaScope]);

  const topCriticalCross = cmAlarmeCrossRows[0] || null;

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

  const cmEquipeStats = useMemo(() => {
    const selectedUfSet = new Set(ufFilters.map((u) => u.trim().toUpperCase()));
    const { resolveBucket } = buildCmEquipeIndex(
      equipes,
      selectedUfSet,
      equipeStatusFilters
    );

    const cmAgg = new Map<
      string,
      { cm: string; uf: string; total: number; fora: number; dentro: number }
    >();

    for (const item of dimensionRowsWithHour) {
      if (slaScope === 'FORA' && item.prazoClass !== 'FORA') continue;
      if (slaScope === 'PRAZO' && item.prazoClass !== 'PRAZO') continue;
      const cmRaw = item.cm;
      if (!cmRaw || cmRaw === EMPTY_VALUE) continue;
      let cur = cmAgg.get(cmRaw);
      if (!cur) {
        cur = {
          cm: cmRaw,
          uf: item.uf !== EMPTY_VALUE ? item.uf : '',
          total: 0,
          fora: 0,
          dentro: 0,
        };
        cmAgg.set(cmRaw, cur);
      }
      cur.total += 1;
      if (item.prazoClass === 'FORA') cur.fora += 1;
      else if (item.prazoClass === 'PRAZO') cur.dentro += 1;
    }

    const byCmName = new Map<
      string,
      {
        cm: string;
        uf: string;
        total: number;
        fora: number;
        dentro: number;
        lossPct: number;
        ativo: number;
        atestado: number;
        aContratar: number;
        novaVaga: number;
        personnel: number;
        vacancies: number;
        selectedTotal: number;
        hasEquipeBase: boolean;
        foraPerTech: number | null;
        eventsPerTech: number | null;
      }
    >();

    const rowsList = Array.from(cmAgg.values())
      .map((acc) => {
        const bucket = resolveBucket(acc.cm);
        const personnel = bucket?.selectedPersonnelCount || 0;
        const vacancies = bucket?.selectedVacancyCount || 0;
        const selectedTotal = bucket?.selectedTotalCount || 0;
        const classified = acc.fora + acc.dentro;
        const lossPct = classified > 0 ? (acc.fora / classified) * 100 : 0;

        const rowObj = {
          cm: acc.cm,
          uf: acc.uf || bucket?.uf || '',
          total: acc.total,
          fora: acc.fora,
          dentro: acc.dentro,
          lossPct,
          ativo: bucket?.ativoCount || 0,
          atestado: bucket?.atestadoCount || 0,
          aContratar: bucket?.aContratarCount || 0,
          novaVaga: bucket?.novaVagaCount || 0,
          personnel,
          vacancies,
          selectedTotal,
          hasEquipeBase: Boolean(bucket),
          foraPerTech: selectedTotal > 0 ? acc.fora / selectedTotal : null,
          eventsPerTech: selectedTotal > 0 ? acc.total / selectedTotal : null,
        };
        byCmName.set(acc.cm, rowObj);
        return rowObj;
      })
      .sort(
        (a, b) =>
          b.fora - a.fora ||
          (b.foraPerTech ?? -1) - (a.foraPerTech ?? -1) ||
          b.total - a.total
      );

    // Also resolve for matrix rows in case slaScope/hour differs
    const getTeamInfoForCm = (cmName: string) => {
      const existing = byCmName.get(cmName);
      if (existing) return existing;
      const bucket = resolveBucket(cmName);
      if (!bucket) return null;
      return {
        cm: cmName,
        uf: bucket.uf,
        total: 0,
        fora: 0,
        dentro: 0,
        lossPct: 0,
        ativo: bucket.ativoCount,
        atestado: bucket.atestadoCount,
        aContratar: bucket.aContratarCount,
        novaVaga: bucket.novaVagaCount,
        personnel: bucket.selectedPersonnelCount,
        vacancies: bucket.selectedVacancyCount,
        selectedTotal: bucket.selectedTotalCount,
        hasEquipeBase: true,
        foraPerTech: null,
        eventsPerTech: null,
      };
    };

    const maxTeamCapacity = Math.max(1, ...rowsList.map((r) => r.selectedTotal));
    const totalPersonnel = rowsList.reduce((acc, r) => acc + r.personnel, 0);
    const totalVacancies = rowsList.reduce((acc, r) => acc + r.vacancies, 0);
    const matchedFora = rowsList.reduce((acc, r) => (r.selectedTotal > 0 ? acc + r.fora : acc), 0);
    const matchedSelectedTotal = rowsList.reduce(
      (acc, r) => (r.selectedTotal > 0 ? acc + r.selectedTotal : acc),
      0
    );

    return {
      rows: rowsList,
      maxTeamCapacity,
      totalPersonnel,
      totalVacancies,
      overallForaPerTech: matchedSelectedTotal > 0 ? matchedFora / matchedSelectedTotal : null,
      getTeamInfoForCm,
    };
  }, [equipes, ufFilters, equipeStatusFilters, dimensionRowsWithHour, slaScope]);

  const locationBubbles = useMemo(() => {
    const map = new Map<string, { uf: string; localidade: string; count: number }>();
    for (const item of detailRows) {
      const uf = (item.row.uf || '').trim();
      const localidade = (item.row.localidadeNome || '').trim();
      if (!localidade) continue;
      const key = `${uf}|${localidade}`;
      const cur = map.get(key) || { uf, localidade, count: 0 };
      cur.count += 1;
      map.set(key, cur);
    }
    return Array.from(map.entries()).map(([key, val]) => ({ key, ...val }));
  }, [detailRows]);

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

  const totalPages = Math.max(1, Math.ceil(detailRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedDetailRows = useMemo(
    () => detailRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [detailRows, safePage]
  );

  // Chart geometry (24h Stacked Bar + Loss% Line)
  const width = 940;
  const height = 300;
  const padL = 48;
  const padR = 44;
  const padT = 28;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const rawMax = Math.max(4, hourlyStats.maxBarTotal);
  const stepBase = rawMax > 400 ? 100 : rawMax > 120 ? 25 : rawMax > 30 ? 5 : 1;
  const yStep = Math.max(1, Math.ceil(rawMax / 4 / stepBase) * stepBase);
  const yTop = Math.max(4, yStep * 4);
  const yTicks = [0, yStep, yStep * 2, yStep * 3, yTop];

  const lossLinePoints = hourlyStats.buckets
    .map((b, idx) => {
      const slotW = plotW / 24;
      const cx = padL + idx * slotW + slotW / 2;
      const cy = padT + plotH - (Math.min(100, b.lossPct) / 100) * plotH;
      return { cx, cy, lossPct: b.lossPct, classified: b.classified };
    });

  const lossPolyline = lossLinePoints
    .filter((p) => p.classified > 0)
    .map((p) => `${p.cx.toFixed(1)},${p.cy.toFixed(1)}`)
    .join(' ');

  const activeHover = hoveredHour !== null ? hourlyStats.buckets[hoveredHour] : null;
  const currentMonthIdx = availableMonths.indexOf(selectedMonth);

  const hasDrilldownFilters =
    cmFilters.length > 0 ||
    tipoAlarmeFilters.length > 0 ||
    slaScope !== 'ALL' ||
    selectedHour !== null;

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
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Correlação Operacional · Data de Criação
          </p>
          <h1 className="mt-0.5 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px] dark:text-slate-100">
            Incidentes SLA · Horário × CM × Alarme
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-slate-500 dark:text-slate-400">
            Correlação entre horário de abertura, perda de SLA, CM responsável e tipo de alarme
            para priorização operacional.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 text-xs font-medium tabular-nums text-slate-600 dark:text-slate-300">
            <Calendar className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
            <span>{activePeriodSummary}</span>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium whitespace-nowrap text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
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
                'incidentes-sla-cm-alarme-horario.csv',
                cmAlarmeCrossRows.map((r) => ({
                  CM: r.cm,
                  Tipo_de_Alarme: r.tipoAlarme,
                  Horario_Pico_Perda: r.peakHourLabel,
                  Total_Abertos: r.total,
                  Dentro_Prazo: r.dentro,
                  Perda_SLA_Fora: r.fora,
                  Perda_SLA_Pct: `${r.lossPct.toFixed(1).replace('.', ',')}%`,
                  Tempo_Medio_Horas: r.avgHora.toFixed(1).replace('.', ','),
                }))
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium whitespace-nowrap text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar Matriz SLA CSV
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Filter Mode + SLA Status Mode */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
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

            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => {
                  setSlaScope('ALL');
                  setPage(1);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  slaScope === 'ALL'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Todos os eventos
              </button>
              <button
                type="button"
                onClick={() => {
                  setSlaScope('FORA');
                  setPage(1);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  slaScope === 'FORA'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400'
                }`}
              >
                Perda de SLA
              </button>
              <button
                type="button"
                onClick={() => {
                  setSlaScope('PRAZO');
                  setPage(1);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  slaScope === 'PRAZO'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400'
                }`}
              >
                Dentro do prazo
              </button>
            </div>
          </div>

          {/* UF, CM & Tipo de Alarme Multi-Select Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                UF:
              </span>
              <div className="w-24">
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
                Tipo de Alarme:
              </span>
              <div className="w-48">
                <MultiSelectFilter
                  accent="teal"
                  variant="toolbar"
                  align="right"
                  placeholder="Todos"
                  options={availableTiposAlarme.map((t) => ({ value: t, label: t }))}
                  selected={tipoAlarmeFilters}
                  onChange={(next) => {
                    setTipoAlarmeFilters(next);
                    setSelectedHour(null);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            {hasDrilldownFilters && (
              <button
                type="button"
                onClick={() => {
                  setCmFilters([]);
                  setTipoAlarmeFilters([]);
                  setSlaScope('ALL');
                  setSelectedHour(null);
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-3 w-3" />
                Limpar filtros
              </button>
            )}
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

        {/* Dynamic Date Controls */}
        <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          {filterMode === 'month' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <label
                htmlFor="sla-month-select"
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
                  id="sla-month-select"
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
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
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
                    htmlFor="sla-days-month"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    Calendário do mês:
                  </label>
                  <select
                    id="sla-days-month"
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
                      className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium whitespace-nowrap text-teal-700 hover:bg-teal-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-300 dark:hover:bg-teal-950/60"
                    >
                      Adicionar dia
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3">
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
                    Marcar dias com eventos
                  </button>
                  {selectedDays.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDays([]);
                        setSelectedHour(null);
                        setPage(1);
                      }}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      Limpar dias ({selectedDays.length})
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {daysInBrowseMonth.map((d) => {
                  const selected = selectedDays.includes(d.dayKey);
                  return (
                    <button
                      key={d.dayKey}
                      type="button"
                      onClick={() => toggleDay(d.dayKey)}
                      title={`${formatDayBr(d.dayKey)} · ${d.count} eventos (${d.fora} fora do prazo)`}
                      className={`flex h-9 min-w-[40px] flex-col items-center justify-center rounded-md border px-1.5 text-[11px] tabular-nums transition-colors ${
                        selected
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : d.fora > 0
                            ? 'border-red-200 bg-white text-slate-800 hover:border-teal-400 hover:bg-teal-50/40 dark:border-red-900/60 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-teal-600'
                            : d.count > 0
                              ? 'border-slate-200 bg-white text-slate-700 hover:border-teal-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200'
                              : 'border-slate-100 bg-slate-50/70 text-slate-400 hover:border-slate-200 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-600'
                      }`}
                    >
                      <span className="font-mono font-semibold leading-none">{d.dayNum}</span>
                      <span
                        className={`mt-0.5 font-mono text-[9px] leading-none ${
                          selected
                            ? 'text-teal-100'
                            : d.fora > 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {d.count > 0 ? d.count : '—'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {filterMode === 'period' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="sla-period-start"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    De:
                  </label>
                  <input
                    id="sla-period-start"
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
                    htmlFor="sla-period-end"
                    className="text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    Até:
                  </label>
                  <input
                    id="sla-period-end"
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
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Últimos 7 dias
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset(15)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Últimos 15 dias
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset(30)}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Últimos 30 dias
                </button>
                <button
                  type="button"
                  onClick={() => applyPeriodPreset('all')}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-teal-700 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-300 dark:hover:bg-teal-950/60"
                >
                  Todo o período
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 4 Tabular KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Eventos no recorte
            </span>
          </div>
          <p className="mt-3 font-display text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {hourlyStats.totalEvents.toLocaleString('pt-BR')}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {hourlyStats.classified.toLocaleString('pt-BR')} classificados
            {hourlyStats.totalSemClass > 0
              ? ` · ${hourlyStats.totalSemClass.toLocaleString('pt-BR')} sem prazo`
              : ''}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Perda de SLA (Fora)
            </span>
          </div>
          <p className="mt-3 font-display text-3xl font-bold tracking-tight tabular-nums text-red-600 dark:text-red-400">
            {hourlyStats.totalFora.toLocaleString('pt-BR')}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {formatPctBr(hourlyStats.lossRateOverall)} de perda ·{' '}
            {hourlyStats.totalDentro.toLocaleString('pt-BR')} dentro do prazo
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Horário crítico de perda
            </span>
          </div>
          <p className="mt-3 font-display text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
            {hourlyStats.criticalLabel}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {hourlyStats.maxForaHourCount.toLocaleString('pt-BR')} perdas ·{' '}
            {formatPctBr(hourlyStats.criticalHourLossPct)} na faixa
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              CM × Alarme mais crítico
            </span>
          </div>
          <p
            className="mt-3 truncate font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100"
            title={
              topCriticalCross
                ? `${topCriticalCross.cm} · ${topCriticalCross.tipoAlarme}`
                : undefined
            }
          >
            {topCriticalCross ? topCriticalCross.cm : '—'}
          </p>
          <p
            className="mt-1 truncate text-xs tabular-nums text-slate-500 dark:text-slate-400"
            title={topCriticalCross?.tipoAlarme}
          >
            {topCriticalCross
              ? `${topCriticalCross.tipoAlarme} · ${topCriticalCross.fora} fora (${formatPctBr(topCriticalCross.lossPct)})`
              : 'Sem perdas de SLA no recorte'}
          </p>
        </div>
      </div>

      {/* Chart 1: Horário de Abertura x Perda de SLA (Stacked 24h + % Perda Line) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Horário de abertura (00h às 23h) × Desempenho SLA
            </p>
            <h2 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Volume dentro/fora do prazo e taxa de perda de SLA por horário
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-red-600" />
              Perda de SLA (Fora)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
              Dentro do prazo
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-amber-500" />
              % Perda SLA
            </span>
            {selectedHour !== null && (
              <button
                type="button"
                onClick={() => {
                  setSelectedHour(null);
                  setPage(1);
                }}
                className="rounded-md bg-blue-50 px-2.5 py-1 font-semibold whitespace-nowrap text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300"
              >
                Hora {String(selectedHour).padStart(2, '0')}h · Limpar filtro
              </button>
            )}
          </div>
        </div>

        {hourlyStats.totalEvents === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 py-14 text-center dark:border-slate-800">
            <ShieldAlert className="h-7 w-7 text-slate-300 dark:text-slate-600" />
            <p className="mt-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              Nenhum incidente encontrado para os filtros aplicados
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Ajuste o período, a UF, o CM, o tipo de alarme ou o filtro de SLA para analisar a
              correlação.
            </p>
          </div>
        ) : (
          <div className="relative w-full">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="h-[300px] w-full overflow-visible select-none"
              onMouseLeave={() => setHoveredHour(null)}
            >
              {/* Left Y grid lines & counts */}
              {yTicks.map((tick, i) => {
                const y = padT + plotH - (tick / yTop) * plotH;
                const pctTick = i * 25;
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
                    <text
                      x={width - padR + 8}
                      y={y + 3.5}
                      textAnchor="start"
                      className="fill-amber-600/80 font-mono text-[10px] tabular-nums dark:fill-amber-400/80"
                    >
                      {pctTick}%
                    </text>
                  </g>
                );
              })}

              {/* 24 Stacked Bars */}
              {hourlyStats.buckets.map((b, idx) => {
                const slotW = plotW / 24;
                const barW = Math.max(14, slotW * 0.64);
                const x = padL + idx * slotW + (slotW - barW) / 2;

                const totalH = b.total > 0 ? Math.max(3, (b.total / yTop) * plotH) : 0;
                const foraH = b.fora > 0 ? Math.max(2, (b.fora / yTop) * plotH) : 0;
                const dentroH = b.dentro > 0 ? Math.max(2, (b.dentro / yTop) * plotH) : 0;
                const semClassH = Math.max(0, totalH - foraH - dentroH);

                const baseY = padT + plotH;
                const dentroY = baseY - dentroH;
                const semClassY = dentroY - semClassH;
                const foraY = semClassY - foraH;
                const topY = baseY - totalH;

                const isSelected = selectedHour === b.hour;
                const isHovered = hoveredHour === b.hour;
                const dimmed = selectedHour !== null && !isSelected;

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
                        className="fill-slate-100/80 dark:fill-slate-800/60"
                      />
                    )}

                    {/* Dentro do prazo (bottom emerald) */}
                    {dentroH > 0 && (
                      <rect
                        x={x}
                        y={dentroY}
                        width={barW}
                        height={dentroH}
                        rx={foraH === 0 && semClassH === 0 ? 3 : 0}
                        fill="#10b981"
                        opacity={dimmed ? 0.35 : 0.9}
                      />
                    )}

                    {/* Sem classificação (middle subtle slate) */}
                    {semClassH > 0 && (
                      <rect
                        x={x}
                        y={semClassY}
                        width={barW}
                        height={semClassH}
                        fill="#94a3b8"
                        opacity={dimmed ? 0.3 : 0.65}
                      />
                    )}

                    {/* Perda de SLA (top crimson) */}
                    {foraH > 0 && (
                      <rect
                        x={x}
                        y={foraY}
                        width={barW}
                        height={foraH}
                        rx={2.5}
                        fill={isSelected ? '#b91c1c' : '#dc2626'}
                        opacity={dimmed ? 0.42 : 1}
                      />
                    )}

                    {isSelected && (
                      <rect
                        x={x - 1}
                        y={topY - 1}
                        width={barW + 2}
                        height={Math.max(4, totalH + 2)}
                        rx={3.5}
                        fill="none"
                        stroke="#2563eb"
                        strokeWidth={1.8}
                      />
                    )}

                    {/* Loss count label above bar when fora > 0 */}
                    {b.fora > 0 && (
                      <text
                        x={x + barW / 2}
                        y={Math.max(12, topY - 5)}
                        textAnchor="middle"
                        className={`font-mono text-[9.5px] font-bold tabular-nums ${
                          isSelected
                            ? 'fill-blue-700 dark:fill-blue-300'
                            : 'fill-red-600 dark:fill-red-400'
                        }`}
                      >
                        {b.fora}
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

              {/* Loss % Polyline Overlay */}
              {slaScope === 'ALL' && lossPolyline && (
                <>
                  <polyline
                    fill="none"
                    stroke="#d97706"
                    strokeWidth={1.8}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={lossPolyline}
                    className="pointer-events-none"
                  />
                  {lossLinePoints.map(
                    (pt, idx) =>
                      pt.classified > 0 && (
                        <circle
                          key={`dot_${idx}`}
                          cx={pt.cx}
                          cy={pt.cy}
                          r={hoveredHour === idx || selectedHour === idx ? 4 : 2.5}
                          fill="#f59e0b"
                          stroke="#ffffff"
                          strokeWidth={1}
                          className="pointer-events-none"
                        />
                      )
                  )}
                </>
              )}
            </svg>

            {activeHover && (
              <div
                className="pointer-events-none absolute top-2 z-10 min-w-[220px] -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white shadow-lg dark:bg-slate-950"
                style={{
                  left: `${Math.min(
                    84,
                    Math.max(
                      16,
                      ((padL + ((activeHover.hour + 0.5) * plotW) / 24) / width) * 100
                    )
                  )}%`,
                }}
              >
                <div className="flex items-center justify-between gap-3 font-semibold">
                  <span>{activeHover.rangeLabel}</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    {formatPctBr(activeHover.lossPct)} perda
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-3 font-mono text-[11px] tabular-nums">
                  <span className="text-red-300">Fora: {activeHover.fora}</span>
                  <span className="text-emerald-300">Prazo: {activeHover.dentro}</span>
                  <span className="text-slate-300">Total: {activeHover.total}</span>
                </div>
                {activeHover.topLossCm && (
                  <div className="mt-1 truncate text-[11px] text-slate-300">
                    CM líder em perda: {activeHover.topLossCm.name} ({activeHover.topLossCm.count})
                  </div>
                )}
                {activeHover.topLossAlarme && (
                  <div className="truncate text-[11px] text-slate-300">
                    Alarme líder: {activeHover.topLossAlarme.name} ({activeHover.topLossAlarme.count})
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <p className="mt-2 text-[11px] text-slate-400 dark:text-slate-500">
          Os números em vermelho acima das barras indicam perdas de SLA; clique em uma barra para
          filtrar a matriz CM × Alarme e a lista abaixo.
        </p>
      </div>

      {/* 2-Column Correlation Section: CM x Horário Matrix (7 cols) + Tipo de Alarme x Perda SLA (5 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Matriz CM x Horário de Abertura */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:col-span-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                CM × Horário de abertura
              </p>
              <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Mapa de perda de SLA por CM e hora
              </h3>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setMatrixMetric('count')}
                className={`rounded px-2 py-1 font-medium whitespace-nowrap transition-colors ${
                  matrixMetric === 'count'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Qtd. Perdas
              </button>
              <button
                type="button"
                onClick={() => setMatrixMetric('pct')}
                className={`rounded px-2 py-1 font-medium whitespace-nowrap transition-colors ${
                  matrixMetric === 'pct'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                % Perda SLA
              </button>
            </div>
          </div>

          {cmHourMatrix.rows.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Sem dados de CM para exibir neste recorte.
            </p>
          ) : (
            <>
              <div className="max-h-[420px] overflow-auto">
                <table className="w-full min-w-[630px] border-collapse text-[10px]">
                  <thead className="sticky top-0 z-10 bg-white dark:bg-slate-900">
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="py-1.5 pr-2 text-left text-[11px] font-semibold">CM</th>
                      {Array.from({ length: 24 }, (_, h) => (
                        <th
                          key={h}
                          onClick={() => {
                            setSelectedHour((prev) => (prev === h ? null : h));
                            setPage(1);
                          }}
                          title={`Filtrar hora ${String(h).padStart(2, '0')}h`}
                          className={`cursor-pointer px-0.5 py-1.5 text-center font-mono font-semibold tabular-nums ${
                            selectedHour === h
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {String(h).padStart(2, '0')}
                        </th>
                      ))}
                      <th className="py-1.5 pl-2 text-right font-semibold">Fora</th>
                      <th className="py-1.5 pl-2 text-right font-semibold">% Perda</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {cmHourMatrix.rows.map((cmRow) => {
                      const cmActive = cmFilters.includes(cmRow.cm);
                      const teamInfo = cmEquipeStats.getTeamInfoForCm(cmRow.cm);
                      return (
                        <tr
                          key={cmRow.cm}
                          className={
                            cmActive
                              ? 'bg-blue-50/50 dark:bg-blue-950/20'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                          }
                        >
                          <td className="max-w-[175px] py-1 pr-2">
                            <div className="flex items-center justify-between gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setCmFilters((prev) => toggleItem(prev, cmRow.cm));
                                  setPage(1);
                                }}
                                title={`Filtrar CM: ${cmRow.cm}`}
                                className={`min-w-0 flex-1 truncate text-left text-[11px] font-medium ${
                                  cmActive
                                    ? 'font-semibold text-blue-700 dark:text-blue-300'
                                    : 'text-slate-700 hover:text-slate-900 dark:text-slate-200'
                                }`}
                              >
                                {cmRow.cm}
                              </button>
                              {teamInfo && (teamInfo.personnel > 0 || teamInfo.vacancies > 0) && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[9px] font-bold tabular-nums">
                                  {teamInfo.personnel > 0 && (
                                    <span
                                      className="rounded bg-blue-700 px-1 py-0.5 leading-none text-white"
                                      title={`Ativos/Atestado: ${teamInfo.personnel}`}
                                    >
                                      {teamInfo.personnel}
                                    </span>
                                  )}
                                  {teamInfo.vacancies > 0 && (
                                    <span
                                      className="rounded bg-violet-700 px-1 py-0.5 leading-none text-white"
                                      title={`Vagas: ${teamInfo.vacancies}`}
                                    >
                                      +{teamInfo.vacancies}
                                    </span>
                                  )}
                                </span>
                              )}
                            </div>
                          </td>

                          {cmRow.cells.map((cell, hour) => {
                            const hasHourHighlight = selectedHour === hour;
                            const intensity =
                              matrixMetric === 'count'
                                ? cell.fora > 0
                                  ? Math.max(0.18, cell.fora / cmHourMatrix.maxCellFora)
                                  : 0
                                : cell.fora > 0
                                  ? Math.max(0.18, cell.pct / 100)
                                  : 0;

                            const cellDisplay =
                              matrixMetric === 'count'
                                ? cell.fora > 0
                                  ? String(cell.fora)
                                  : ''
                                : cell.fora > 0
                                  ? `${Math.round(cell.pct)}`
                                  : '';

                            return (
                              <td key={hour} className="p-[1px]">
                                <button
                                  type="button"
                                  onMouseEnter={() =>
                                    setHoveredCell({
                                      cm: cmRow.cm,
                                      hour,
                                      total: cell.total,
                                      fora: cell.fora,
                                      dentro: cell.dentro,
                                      pct: cell.pct,
                                      topAlarme: cell.topAlarme,
                                    })
                                  }
                                  onMouseLeave={() => setHoveredCell(null)}
                                  onClick={() => {
                                    if (!cmFilters.includes(cmRow.cm)) {
                                      setCmFilters([cmRow.cm]);
                                    }
                                    setSelectedHour((prev) => (prev === hour ? null : hour));
                                    setPage(1);
                                  }}
                                  style={
                                    intensity > 0
                                      ? {
                                          backgroundColor: `rgba(220, 38, 38, ${Math.min(
                                            0.92,
                                            intensity
                                          ).toFixed(2)})`,
                                        }
                                      : undefined
                                  }
                                  className={`flex h-6 w-full min-w-[18px] items-center justify-center rounded-[3px] font-mono text-[9px] tabular-nums transition-opacity ${
                                    intensity > 0.45
                                      ? 'font-bold text-white'
                                      : intensity > 0
                                        ? 'font-semibold text-red-900 dark:text-red-100'
                                        : cell.total > 0
                                          ? 'bg-emerald-50/70 text-emerald-700/70 dark:bg-emerald-950/30 dark:text-emerald-400/70'
                                          : 'bg-slate-50 text-transparent dark:bg-slate-800/40'
                                  } ${
                                    hasHourHighlight
                                      ? 'ring-1 ring-blue-600 dark:ring-blue-400'
                                      : ''
                                  }`}
                                >
                                  {cellDisplay}
                                </button>
                              </td>
                            );
                          })}

                          <td className="py-1 pl-2 text-right font-mono text-[11px] font-bold tabular-nums text-red-600 dark:text-red-400">
                            {cmRow.fora.toLocaleString('pt-BR')}
                          </td>
                          <td className="py-1 pl-2 text-right font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            {formatPctBr(cmRow.lossPct)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 flex min-h-[20px] flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                {hoveredCell ? (
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {hoveredCell.cm} · {String(hoveredCell.hour).padStart(2, '0')}h: {hoveredCell.fora}{' '}
                    perdas de {hoveredCell.total} ({formatPctBr(hoveredCell.pct)})
                    {hoveredCell.topAlarme ? ` · Alarme: ${hoveredCell.topAlarme}` : ''}
                  </span>
                ) : (
                  <span>
                    Clique em um CM ou célula (CM × Hora) para filtrar todo o painel.
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        {/* Right: Tipo de Alarme x Perda de SLA */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:col-span-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Tipo de Alarme × Perda de SLA
                {selectedHour !== null ? ` · ${String(selectedHour).padStart(2, '0')}h` : ''}
              </p>
              <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Alarmes com maior perda de SLA
              </h3>
            </div>
            {tipoAlarmeFilters.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTipoAlarmeFilters([]);
                  setPage(1);
                }}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Limpar ({tipoAlarmeFilters.length})
              </button>
            )}
          </div>

          {alarmeStats.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Sem tipos de alarme para exibir neste recorte.
            </p>
          ) : (
            <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
              {alarmeStats.slice(0, 15).map((item) => {
                const maxFora = Math.max(1, alarmeStats[0]?.fora || 1);
                const foraBarPct = item.fora > 0 ? Math.max(4, (item.fora / maxFora) * 100) : 0;
                const active = tipoAlarmeFilters.includes(item.name);

                return (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => {
                      setTipoAlarmeFilters((prev) => toggleItem(prev, item.name));
                      setPage(1);
                    }}
                    className={`block w-full rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                        : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50/70 dark:border-slate-800 dark:hover:border-slate-700 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className="truncate font-semibold text-slate-800 dark:text-slate-100"
                        title={item.name}
                      >
                        {item.name}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-red-600 dark:text-red-400">
                        {item.fora} fora{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          / {item.total} ({formatPctBr(item.lossPct)})
                        </span>
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-red-600"
                          style={{ width: `${foraBarPct}%` }}
                        />
                      </div>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                        Pico perda: {item.peakHourLabel}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Equipes x Perda de SLA por CM (Blue active boxes vs Violet vacancy boxes) */}
      {equipes.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Capacidade de Equipes × Perda de SLA por CM
                {selectedHour !== null ? ` · ${String(selectedHour).padStart(2, '0')}h` : ''}
              </p>
              <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Equipes por status e impacto na perda de SLA
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                <span className="h-2.5 w-2.5 rounded-xs bg-blue-700" />
                {cmEquipeStats.totalPersonnel} ativos/atestado
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums text-violet-700 dark:text-violet-400">
                <span className="h-2.5 w-2.5 rounded-xs bg-violet-700" />
                {cmEquipeStats.totalVacancies} vagas
              </span>
              {cmEquipeStats.overallForaPerTech !== null && (
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Média:{' '}
                  <strong className="text-red-600 dark:text-red-400">
                    {cmEquipeStats.overallForaPerTech.toFixed(2).replace('.', ',')} perdas/téc.
                  </strong>
                </span>
              )}
            </div>
          </div>

          <div className="mb-4 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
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

          {cmEquipeStats.rows.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum CM encontrado para os filtros aplicados.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {cmEquipeStats.rows.map((r) => {
                const isSelected = cmFilters.includes(r.cm);
                const persPct =
                  cmEquipeStats.maxTeamCapacity > 0
                    ? (r.personnel / cmEquipeStats.maxTeamCapacity) * 100
                    : 0;
                const vacPct =
                  cmEquipeStats.maxTeamCapacity > 0
                    ? (r.vacancies / cmEquipeStats.maxTeamCapacity) * 100
                    : 0;

                return (
                  <button
                    key={`sla_team_${r.cm}`}
                    type="button"
                    onClick={() => {
                      setCmFilters((prev) => toggleItem(prev, r.cm));
                      setPage(1);
                    }}
                    className={`rounded-lg border p-3 text-left transition-colors ${
                      isSelected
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
                        {r.personnel > 0 && (
                          <span className="rounded bg-blue-700 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-white">
                            {r.personnel}
                          </span>
                        )}
                        {r.vacancies > 0 && (
                          <span className="rounded bg-violet-700 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-white">
                            +{r.vacancies}
                          </span>
                        )}
                        {!r.hasEquipeBase && (
                          <span className="text-[10px] text-slate-400">Sem base</span>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      {persPct > 0 && (
                        <div className="h-full bg-blue-700" style={{ width: `${persPct}%` }} />
                      )}
                      {vacPct > 0 && (
                        <div className="h-full bg-violet-700" style={{ width: `${vacPct}%` }} />
                      )}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] tabular-nums">
                      <span className="font-mono font-semibold text-red-600 dark:text-red-400">
                        {r.fora} fora / {r.total} ({formatPctBr(r.lossPct)})
                      </span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
                        {r.foraPerTech !== null
                          ? `${r.foraPerTech.toFixed(2).replace('.', ',')} perdas/téc.`
                          : '—'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Geographic Map synced with SLA & Team Status filters */}
      <BrazilGoogleMapCard
        localities={locationBubbles}
        equipes={equipes}
        selectedUfs={ufFilters}
        selectedLocalidades={[]}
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
        onSelectLocalidade={() => {}}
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
          setSelectedHour(null);
          setPage(1);
        }}
      />

      {/* Cross-Correlation Summary Table: CM x Tipo de Alarme x Horário Pico */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Combinações críticas
              {selectedHour !== null ? ` · ${String(selectedHour).padStart(2, '0')}h` : ''}
            </p>
            <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Cruzamento CM × Tipo de Alarme × Perda de SLA
            </h3>
          </div>
          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            Top {Math.min(20, cmAlarmeCrossRows.length)} de {cmAlarmeCrossRows.length} pares
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2 pr-3">CM</th>
                <th className="py-2 pr-3">Tipo de Alarme</th>
                <th className="py-2 pr-3 text-right">Horário pico perda</th>
                <th className="py-2 pr-3 text-right">Total</th>
                <th className="py-2 pr-3 text-right">Dentro</th>
                <th className="py-2 pr-3 text-right">Perda SLA</th>
                <th className="py-2 pr-3 text-right">% Perda</th>
                <th className="py-2 text-right">Média (h)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {cmAlarmeCrossRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Nenhuma combinação CM × Tipo de Alarme encontrada para os filtros atuais.
                  </td>
                </tr>
              ) : (
                cmAlarmeCrossRows.slice(0, 20).map((r) => {
                  const activePair =
                    cmFilters.includes(r.cm) && tipoAlarmeFilters.includes(r.tipoAlarme);
                  return (
                    <tr
                      key={r.key}
                      onClick={() => {
                        setCmFilters([r.cm]);
                        setTipoAlarmeFilters([r.tipoAlarme]);
                        setPage(1);
                      }}
                      title="Clique para filtrar este CM e Tipo de Alarme"
                      className={`cursor-pointer transition-colors ${
                        activePair
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2 pr-3 font-medium text-slate-800 dark:text-slate-200">
                        {r.cm}
                      </td>
                      <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                        {r.tipoAlarme}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {r.peakHourLabel}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {r.total.toLocaleString('pt-BR')}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {r.dentro.toLocaleString('pt-BR')}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                        {r.fora.toLocaleString('pt-BR')}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                        {formatPctBr(r.lossPct)}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {r.avgHora.toFixed(1).replace('.', ',')}h
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Operational Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Detalhamento operacional
            </p>
            <h3 className="mt-0.5 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Eventos no recorte
              {selectedHour !== null ? ` · ${String(selectedHour).padStart(2, '0')}h` : ''}{' '}
              <span className="font-mono text-xs font-normal tabular-nums text-slate-500 dark:text-slate-400">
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

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2 pr-2.5">Evento</th>
                <th className="py-2 pr-2.5">Abertura</th>
                <th className="py-2 pr-2.5">Hora</th>
                <th className="py-2 pr-2.5">CM</th>
                <th className="py-2 pr-2.5">UF / Município</th>
                <th className="py-2 pr-2.5">Site</th>
                <th className="py-2 pr-2.5">Tipo de Alarme</th>
                <th className="py-2 pr-2.5">Grupo Resp.</th>
                <th className="py-2 pr-2.5 text-right">Duração</th>
                <th className="py-2 text-right">Status SLA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {pagedDetailRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    Nenhum evento para exibir com os filtros selecionados.
                  </td>
                </tr>
              ) : (
                pagedDetailRows.map(({ row, index, hour, cm, tipoAlarme, prazoClass }) => (
                  <tr
                    key={`${row.id}_${index}`}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-2 pr-2.5 font-mono font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                      {row.sequencia || '—'}
                    </td>
                    <td className="py-2 pr-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {row.dataCriacao || row.dataAbertura || '—'}
                    </td>
                    <td className="py-2 pr-2.5 font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                      {hour !== null ? `${String(hour).padStart(2, '0')}h` : '—'}
                    </td>
                    <td className="max-w-[140px] truncate py-2 pr-2.5 text-slate-700 dark:text-slate-200" title={cm}>
                      {cm}
                    </td>
                    <td className="max-w-[150px] truncate py-2 pr-2.5 text-slate-700 dark:text-slate-200">
                      {row.uf || '—'} · {row.localidadeNome || '—'}
                    </td>
                    <td className="py-2 pr-2.5 font-mono text-slate-600 dark:text-slate-300">
                      {row.sigla || '—'}
                    </td>
                    <td className="max-w-[180px] truncate py-2 pr-2.5 text-slate-600 dark:text-slate-300" title={tipoAlarme}>
                      {tipoAlarme}
                    </td>
                    <td className="max-w-[160px] truncate py-2 pr-2.5 text-slate-600 dark:text-slate-300" title={row.grupoResponsavel || undefined}>
                      {row.grupoResponsavel || '—'}
                    </td>
                    <td className="py-2 pr-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {row.duracao || (row.hora ? `${row.hora}h` : '—')}
                    </td>
                    <td className="py-2 text-right font-semibold">
                      {prazoClass === 'PRAZO' ? (
                        <span className="text-emerald-600 dark:text-emerald-400">Dentro</span>
                      ) : prazoClass === 'FORA' ? (
                        <span className="text-red-600 dark:text-red-400">Fora (Perda)</span>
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
  );
}
