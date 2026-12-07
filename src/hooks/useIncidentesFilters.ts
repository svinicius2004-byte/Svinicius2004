import { useEffect, useMemo, useRef, useState } from 'react';
import type { IncidenteRecord } from '../types/operations';
import { parseBrDateTime } from '../utils/parsers';
import { HEATMAP_DAYS, HEATMAP_SLOTS, type GeoRecorteTab } from '../components/VolumetriaCharts';

export function toggleItem<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export const EMPTY_VALUE = 'Sem classificação';

export const TEMPO_TEL_BUCKETS = [
  { key: '00-01', label: '00:00–<01:00', min: 0, max: 1 },
  { key: '01-02', label: '01:00–<02:00', min: 1, max: 2 },
  { key: '02-04', label: '02:00–<04:00', min: 2, max: 4 },
  { key: '04-08', label: '04:00–<08:00', min: 4, max: 8 },
  { key: '08-24', label: '08:00–<24:00', min: 8, max: 24 },
  { key: '24-72', label: '24:00–<72:00', min: 24, max: 72 },
  { key: '72+', label: '≥72:00', min: 72, max: Number.POSITIVE_INFINITY },
] as const;

function formatDateBr(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function extractClosingDate(row: IncidenteRecord): Date | null {
  return parseBrDateTime(row.dataEncerramento) || parseBrDateTime(row.dataBaixa);
}

function extractClosingMonthKey(row: IncidenteRecord, closedDate?: Date | null): string | null {
  const resolvedDate = closedDate !== undefined ? closedDate : extractClosingDate(row);
  if (resolvedDate) {
    return `${resolvedDate.getFullYear()}-${String(resolvedDate.getMonth() + 1).padStart(2, '0')}`;
  }
  const monthYear = (row.dataBaixa || '').trim().match(/^(\d{2})\/(\d{4})$/);
  if (monthYear) {
    const mm = Number.parseInt(monthYear[1], 10);
    if (mm >= 1 && mm <= 12) {
      return `${monthYear[2]}-${monthYear[1]}`;
    }
  }
  return null;
}

function formatDayKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function getDaySlotKey(d: Date): string {
  const dayMap = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;
  const dayLabel = dayMap[d.getDay()];
  const h = d.getHours();
  const slotIdx = Math.min(5, Math.floor(h / 4));
  return `${dayLabel}|${HEATMAP_SLOTS[slotIdx]}`;
}

function getTempoTelBucketKey(row: IncidenteRecord): string | null {
  const hours =
    row.tempoTelDias > 0
      ? row.tempoTelDias * 24
      : row.duracaoMinutos > 0
        ? row.duracaoMinutos / 60
        : row.duracao
          ? 0
          : null;
  if (hours === null || !Number.isFinite(hours) || hours < 0) return null;
  for (const b of TEMPO_TEL_BUCKETS) {
    if (hours >= b.min && hours < b.max) return b.key;
  }
  return '72+';
}

export function classifyPrazo(raw: string): 'PRAZO' | 'FORA' | 'SEM_CLASS' {
  const up = (raw || '').trim().toUpperCase();
  if (up === 'PRAZO' || up === 'DENTRO' || up === 'NO PRAZO' || up === 'DENTRO DO PRAZO') {
    return 'PRAZO';
  }
  if (up === 'FORA' || up === 'FORA DO PRAZO') {
    return 'FORA';
  }
  return 'SEM_CLASS';
}

export function normalizeSevCode(sev: string): string {
  const clean = (sev || '').trim();
  return clean || EMPTY_VALUE;
}

export function formatPriorityBadge(prio: string): string {
  const clean = (prio || '').trim();
  if (!clean) return 'P?';
  return /^P/i.test(clean) ? clean.toUpperCase() : `P${clean}`;
}

export type ParsedRow = {
  row: IncidenteRecord;
  index: number;
  date: Date | null;
  dayStartMs: number | null;
  closingDate: Date | null;
  closingDayKey: string | null;
  monthKey: string | null;
  daySlotKey: string | null;
  tempoTelBucket: string | null;
  prazoClass: 'PRAZO' | 'FORA' | 'SEM_CLASS';
};

export type ExcludeDimension =
  | 'month'
  | 'closingDay'
  | 'prazo'
  | 'tipoSite'
  | 'tempoTel'
  | 'alarmeBar'
  | 'tipoAlarme'
  | 'tipoFalha'
  | 'tipoAfetacao'
  | 'diaHorario'
  | 'geoRecorte'
  | 'uf'
  | 'localidade'
  | 'severidade'
  | 'prioridade'
  | 'cm'
  | 'checkRelSite'
  | 'grupoResponsavel'
  | 'tipoPagamento'
  | 'reincidente';

export function useIncidentesFilters(rows: IncidenteRecord[], resetKey: string) {
  const [dataInicial, setDataInicial] = useState('');
  const [dataFinal, setDataFinal] = useState('');
  const [localidadeQuery, setLocalidadeQuery] = useState('');
  const [localidadeChips, setLocalidadeChips] = useState<string[]>([]);
  const [ufFilters, setUfFilters] = useState<string[]>(['MT']);
  const [cmFilters, setCmFilters] = useState<string[]>([]);
  const [areaCodigoFilters, setAreaCodigoFilters] = useState<string[]>([]);
  const [areaNomeFilters, setAreaNomeFilters] = useState<string[]>([]);
  const [siglaFilters, setSiglaFilters] = useState<string[]>([]);
  const [dddFilters, setDddFilters] = useState<string[]>([]);
  const [diaHorarioFilters, setDiaHorarioFilters] = useState<string[]>([]);
  const [alarmeQuery, setAlarmeQuery] = useState('');
  const [alarmeChips, setAlarmeChips] = useState<string[]>([]);
  const [alarmeExactFilters, setAlarmeExactFilters] = useState<string[]>([]);
  const [tipoAlarmeFilters, setTipoAlarmeFilters] = useState<string[]>([]);
  const [tipoAfetacaoFilters, setTipoAfetacaoFilters] = useState<string[]>([]);
  const [prioridadeFilters, setPrioridadeFilters] = useState<string[]>([]);
  const [severidadeFilters, setSeveridadeFilters] = useState<string[]>([]);
  const [tipoFalhaFilters, setTipoFalhaFilters] = useState<string[]>([]);
  const [tipoSiteFilters, setTipoSiteFilters] = useState<string[]>([]);
  const [grupoResponsavelFilters, setGrupoResponsavelFilters] = useState<string[]>([]);
  const [tipoPagamentoFilters, setTipoPagamentoFilters] = useState<string[]>([]);
  const [reincidenteFilters, setReincidenteFilters] = useState<string[]>([]);
  const [checkRelSiteFilters, setCheckRelSiteFilters] = useState<string[]>([]);
  const [tempoTelFilters, setTempoTelFilters] = useState<string[]>([]);
  const [prazoFilters, setPrazoFilters] = useState<Array<'PRAZO' | 'FORA' | 'SEM_CLASS'>>([]);
  const [selectedMonths, setSelectedMonths] = useState<string[]>([]);
  const [selectedClosingDays, setSelectedClosingDays] = useState<string[]>([]);
  const [geoTab, setGeoTab] = useState<GeoRecorteTab>('siglas');
  const [page, setPage] = useState(1);

  const resetFiltersState = (defaultUfs: string[]) => {
    setDataInicial('');
    setDataFinal('');
    setLocalidadeQuery('');
    setLocalidadeChips([]);
    setUfFilters(defaultUfs);
    setCmFilters([]);
    setAreaCodigoFilters([]);
    setAreaNomeFilters([]);
    setSiglaFilters([]);
    setDddFilters([]);
    setDiaHorarioFilters([]);
    setAlarmeQuery('');
    setAlarmeChips([]);
    setAlarmeExactFilters([]);
    setTipoAlarmeFilters([]);
    setTipoAfetacaoFilters([]);
    setPrioridadeFilters([]);
    setSeveridadeFilters([]);
    setTipoFalhaFilters([]);
    setTipoSiteFilters([]);
    setGrupoResponsavelFilters([]);
    setTipoPagamentoFilters([]);
    setReincidenteFilters([]);
    setCheckRelSiteFilters([]);
    setTempoTelFilters([]);
    setPrazoFilters([]);
    setSelectedMonths([]);
    setSelectedClosingDays([]);
    setPage(1);
  };

  const clearAllFilters = () => {
    resetFiltersState([]);
  };

  const prevResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      resetFiltersState(['MT']);
    }
  }, [resetKey]);

  const hasLegacySeveridade = useMemo(
    () => rows.some((r) => Boolean((r.severidade || '').trim())),
    [rows]
  );
  const hasLegacyAfetacao = useMemo(
    () => rows.some((r) => Boolean((r.tipoAfetacao || '').trim())),
    [rows]
  );

  const parsedRows = useMemo<ParsedRow[]>(() => {
    return rows.map((row, index) => {
      const date = parseBrDateTime(row.dataCriacao || row.dataAbertura || '');
      const dayStartMs = date
        ? new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
        : null;
      const closingDate = extractClosingDate(row);
      const closingDayKey = closingDate ? formatDayKey(closingDate) : null;
      const monthKey = extractClosingMonthKey(row, closingDate);
      const daySlotKey = date ? getDaySlotKey(date) : null;
      return {
        row,
        index,
        date,
        dayStartMs,
        closingDate,
        closingDayKey,
        monthKey,
        daySlotKey,
        tempoTelBucket: getTempoTelBucketKey(row),
        prazoClass: classifyPrazo(row.prazo),
      };
    });
  }, [rows]);

  const dateRangeLabel = useMemo(() => {
    let minMs = Number.POSITIVE_INFINITY;
    let maxMs = Number.NEGATIVE_INFINITY;
    for (const p of parsedRows) {
      if (!p.date) continue;
      const t = p.date.getTime();
      if (t < minMs) minMs = t;
      if (t > maxMs) maxMs = t;
    }
    if (!Number.isFinite(minMs) || !Number.isFinite(maxMs)) return 'Sem datas registradas';
    return `${formatDateBr(new Date(minMs))} — ${formatDateBr(new Date(maxMs))}`;
  }, [parsedRows]);

  const options = useMemo(() => {
    const uniqSorted = (getter: (r: IncidenteRecord) => string) =>
      Array.from(new Set(rows.map(getter).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'pt-BR')
      );
    const tipoSiteSet = Array.from(
      new Set(rows.map((r) => r.planta || r.tipoSite || EMPTY_VALUE))
    ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

    const monthShortNames = [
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

    const mesesAno = Array.from(
      new Set(parsedRows.map((p) => p.monthKey).filter((k): k is string => Boolean(k)))
    )
      .sort((a, b) => a.localeCompare(b))
      .map((key) => {
        const [yyyy, mm] = key.split('-');
        const mIdx = Number.parseInt(mm, 10) - 1;
        const shortName = monthShortNames[mIdx] || '';
        return {
          value: key,
          label: shortName ? `${mm}/${yyyy} · ${shortName}` : `${mm}/${yyyy}`,
        };
      });

    return {
      mesesAno,
      ufs: uniqSorted((r) => r.uf),
      cms: uniqSorted((r) => r.cm || ''),
      areasCodigo: uniqSorted((r) => r.areaCodigo),
      areasNome: uniqSorted((r) => r.areaNome),
      siglas: uniqSorted((r) => r.sigla),
      ddds: uniqSorted((r) => r.ddd),
      tiposAlarme: uniqSorted((r) => r.tipoAlarme),
      tiposAfetacao: uniqSorted((r) => r.tipoAfetacao),
      prioridades: uniqSorted((r) => r.prioridade),
      severidades: uniqSorted((r) => r.severidade),
      tiposFalha: uniqSorted((r) => r.tipoFalha),
      tiposSite: tipoSiteSet,
      gruposResponsavel: uniqSorted((r) => r.grupoResponsavel || ''),
      tiposPagamento: uniqSorted((r) => r.tipoPagamento || ''),
      reincidentes: uniqSorted((r) => r.reincidente || ''),
      checkRelSites: uniqSorted((r) => r.checkRelSite || ''),
    };
  }, [rows, parsedRows]);

  const allDiaHorarioOptions = useMemo(() => {
    const out: { key: string; label: string }[] = [];
    for (const d of HEATMAP_DAYS) {
      for (const s of HEATMAP_SLOTS) {
        out.push({ key: `${d}|${s}`, label: `${d} · ${s}` });
      }
    }
    return out;
  }, []);

  const dataInicialMs = useMemo(() => {
    if (!dataInicial) return null;
    const [y, m, d] = dataInicial.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  }, [dataInicial]);

  const dataFinalMs = useMemo(() => {
    if (!dataFinal) return null;
    const [y, m, d] = dataFinal.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
  }, [dataFinal]);

  const matchesFilter = useMemo(() => {
    const locQ = localidadeQuery.trim().toLowerCase();
    const locChipsNorm = localidadeChips.map((c) => c.toLowerCase());
    const almQ = alarmeQuery.trim().toLowerCase();
    const almChipsNorm = alarmeChips.map((c) => c.toLowerCase());

    return (item: ParsedRow, exclude?: ExcludeDimension) => {
      const { row } = item;

      if (dataInicialMs !== null && (item.dayStartMs === null || item.dayStartMs < dataInicialMs)) {
        return false;
      }
      if (dataFinalMs !== null && (item.dayStartMs === null || item.dayStartMs > dataFinalMs)) {
        return false;
      }

      if (exclude !== 'localidade') {
        if (locQ) {
          const hay =
            `${row.localidadeNome} ${row.areaCodigo} ${row.areaNome} ${row.sigla} ${row.cm || ''}`.toLowerCase();
          if (!hay.includes(locQ)) return false;
        }
        if (locChipsNorm.length > 0) {
          const hay =
            `${row.localidadeNome} ${row.areaCodigo} ${row.areaNome} ${row.sigla} ${row.cm || ''}`.toLowerCase();
          if (!locChipsNorm.some((chip) => hay.includes(chip))) return false;
        }
      }

      if (exclude !== 'uf' && ufFilters.length > 0 && !ufFilters.includes(row.uf)) return false;
      if (
        exclude !== 'cm' &&
        !(exclude === 'geoRecorte' && geoTab === 'areas' && !hasLegacySeveridade && options.cms.length > 0) &&
        cmFilters.length > 0 &&
        !cmFilters.includes(row.cm || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        !(exclude === 'geoRecorte' && geoTab === 'areas' && (hasLegacySeveridade || options.cms.length === 0)) &&
        areaCodigoFilters.length > 0 &&
        !areaCodigoFilters.includes(row.areaCodigo || EMPTY_VALUE)
      ) {
        return false;
      }
      if (areaNomeFilters.length > 0 && !areaNomeFilters.includes(row.areaNome || EMPTY_VALUE)) {
        return false;
      }
      if (
        !(exclude === 'geoRecorte' && geoTab === 'siglas') &&
        siglaFilters.length > 0 &&
        !siglaFilters.includes(row.sigla || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        !(exclude === 'geoRecorte' && geoTab === 'ddd') &&
        dddFilters.length > 0 &&
        !dddFilters.includes(row.ddd || EMPTY_VALUE)
      ) {
        return false;
      }

      if (
        exclude !== 'diaHorario' &&
        diaHorarioFilters.length > 0 &&
        (!item.daySlotKey || !diaHorarioFilters.includes(item.daySlotKey))
      ) {
        return false;
      }

      if (almQ) {
        const hay =
          `${row.alarme} ${row.tipoAlarme} ${row.sequencia} ${row.grupoResponsavel || ''} ${row.checkRelSite || ''}`.toLowerCase();
        if (!hay.includes(almQ)) return false;
      }
      if (almChipsNorm.length > 0) {
        const hay =
          `${row.alarme} ${row.tipoAlarme} ${row.sequencia} ${row.grupoResponsavel || ''} ${row.checkRelSite || ''}`.toLowerCase();
        if (!almChipsNorm.some((chip) => hay.includes(chip))) return false;
      }
      if (exclude !== 'alarmeBar' && alarmeExactFilters.length > 0) {
        const desc = row.alarme.replace(/\s+/g, ' ').trim() || EMPTY_VALUE;
        if (!alarmeExactFilters.includes(desc)) return false;
      }

      if (
        exclude !== 'tipoAlarme' &&
        tipoAlarmeFilters.length > 0 &&
        !tipoAlarmeFilters.includes(row.tipoAlarme || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'tipoAfetacao' &&
        tipoAfetacaoFilters.length > 0 &&
        !tipoAfetacaoFilters.includes(row.tipoAfetacao || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'prioridade' &&
        prioridadeFilters.length > 0 &&
        !prioridadeFilters.includes(row.prioridade || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'severidade' &&
        severidadeFilters.length > 0 &&
        !severidadeFilters.includes(normalizeSevCode(row.severidade))
      ) {
        return false;
      }
      if (
        exclude !== 'tipoFalha' &&
        tipoFalhaFilters.length > 0 &&
        !tipoFalhaFilters.includes(row.tipoFalha || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'tipoSite' &&
        tipoSiteFilters.length > 0 &&
        !tipoSiteFilters.includes(row.planta || row.tipoSite || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'grupoResponsavel' &&
        grupoResponsavelFilters.length > 0 &&
        !grupoResponsavelFilters.includes(row.grupoResponsavel || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'tipoPagamento' &&
        tipoPagamentoFilters.length > 0 &&
        !tipoPagamentoFilters.includes(row.tipoPagamento || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'reincidente' &&
        reincidenteFilters.length > 0 &&
        !reincidenteFilters.includes(row.reincidente || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'checkRelSite' &&
        checkRelSiteFilters.length > 0 &&
        !checkRelSiteFilters.includes(row.checkRelSite || EMPTY_VALUE)
      ) {
        return false;
      }
      if (
        exclude !== 'tempoTel' &&
        tempoTelFilters.length > 0 &&
        (!item.tempoTelBucket || !tempoTelFilters.includes(item.tempoTelBucket))
      ) {
        return false;
      }
      if (exclude !== 'prazo' && prazoFilters.length > 0 && !prazoFilters.includes(item.prazoClass)) {
        return false;
      }
      if (
        exclude !== 'month' &&
        selectedMonths.length > 0 &&
        (!item.monthKey || !selectedMonths.includes(item.monthKey))
      ) {
        return false;
      }
      if (
        exclude !== 'month' &&
        exclude !== 'closingDay' &&
        selectedClosingDays.length > 0 &&
        (!item.closingDayKey || !selectedClosingDays.includes(item.closingDayKey))
      ) {
        return false;
      }

      return true;
    };
  }, [
    dataInicialMs,
    dataFinalMs,
    localidadeQuery,
    localidadeChips,
    ufFilters,
    cmFilters,
    areaCodigoFilters,
    areaNomeFilters,
    siglaFilters,
    dddFilters,
    diaHorarioFilters,
    alarmeQuery,
    alarmeChips,
    alarmeExactFilters,
    tipoAlarmeFilters,
    tipoAfetacaoFilters,
    prioridadeFilters,
    severidadeFilters,
    tipoFalhaFilters,
    tipoSiteFilters,
    grupoResponsavelFilters,
    tipoPagamentoFilters,
    reincidenteFilters,
    checkRelSiteFilters,
    tempoTelFilters,
    prazoFilters,
    selectedMonths,
    selectedClosingDays,
    geoTab,
    hasLegacySeveridade,
    options.cms.length,
  ]);

  const filteredItems = useMemo(
    () => parsedRows.filter((item) => matchesFilter(item)),
    [parsedRows, matchesFilter]
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (dataInicial) count++;
    if (dataFinal) count++;
    if (localidadeQuery.trim()) count++;
    count += localidadeChips.length;
    count += ufFilters.length;
    count += cmFilters.length;
    count += areaCodigoFilters.length;
    count += areaNomeFilters.length;
    count += siglaFilters.length;
    count += dddFilters.length;
    count += diaHorarioFilters.length;
    if (alarmeQuery.trim()) count++;
    count += alarmeChips.length;
    count += alarmeExactFilters.length;
    count += tipoAlarmeFilters.length;
    count += tipoAfetacaoFilters.length;
    count += prioridadeFilters.length;
    count += severidadeFilters.length;
    count += tipoFalhaFilters.length;
    count += tipoSiteFilters.length;
    count += grupoResponsavelFilters.length;
    count += tipoPagamentoFilters.length;
    count += reincidenteFilters.length;
    count += checkRelSiteFilters.length;
    count += tempoTelFilters.length;
    count += prazoFilters.length;
    count += selectedMonths.length;
    count += selectedClosingDays.length;
    return count;
  }, [
    dataInicial,
    dataFinal,
    localidadeQuery,
    localidadeChips,
    ufFilters,
    cmFilters,
    areaCodigoFilters,
    areaNomeFilters,
    siglaFilters,
    dddFilters,
    diaHorarioFilters,
    alarmeQuery,
    alarmeChips,
    alarmeExactFilters,
    tipoAlarmeFilters,
    tipoAfetacaoFilters,
    prioridadeFilters,
    severidadeFilters,
    tipoFalhaFilters,
    tipoSiteFilters,
    grupoResponsavelFilters,
    tipoPagamentoFilters,
    reincidenteFilters,
    checkRelSiteFilters,
    tempoTelFilters,
    prazoFilters,
    selectedMonths,
    selectedClosingDays,
  ]);

  const commitLocalidadeChip = () => {
    const trimmed = localidadeQuery.trim();
    if (!trimmed) return;
    if (!localidadeChips.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      setLocalidadeChips((prev) => [...prev, trimmed]);
    }
    setLocalidadeQuery('');
    setPage(1);
  };

  const commitAlarmeChip = () => {
    const trimmed = alarmeQuery.trim();
    if (!trimmed) return;
    if (!alarmeChips.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      setAlarmeChips((prev) => [...prev, trimmed]);
    }
    setAlarmeQuery('');
    setPage(1);
  };

  return {
    dataInicial,
    setDataInicial,
    dataFinal,
    setDataFinal,
    localidadeQuery,
    setLocalidadeQuery,
    localidadeChips,
    setLocalidadeChips,
    ufFilters,
    setUfFilters,
    cmFilters,
    setCmFilters,
    areaCodigoFilters,
    setAreaCodigoFilters,
    areaNomeFilters,
    setAreaNomeFilters,
    siglaFilters,
    setSiglaFilters,
    dddFilters,
    setDddFilters,
    diaHorarioFilters,
    setDiaHorarioFilters,
    alarmeQuery,
    setAlarmeQuery,
    alarmeChips,
    setAlarmeChips,
    alarmeExactFilters,
    setAlarmeExactFilters,
    tipoAlarmeFilters,
    setTipoAlarmeFilters,
    tipoAfetacaoFilters,
    setTipoAfetacaoFilters,
    prioridadeFilters,
    setPrioridadeFilters,
    severidadeFilters,
    setSeveridadeFilters,
    tipoFalhaFilters,
    setTipoFalhaFilters,
    tipoSiteFilters,
    setTipoSiteFilters,
    grupoResponsavelFilters,
    setGrupoResponsavelFilters,
    tipoPagamentoFilters,
    setTipoPagamentoFilters,
    reincidenteFilters,
    setReincidenteFilters,
    checkRelSiteFilters,
    setCheckRelSiteFilters,
    tempoTelFilters,
    setTempoTelFilters,
    prazoFilters,
    setPrazoFilters,
    selectedMonths,
    setSelectedMonths,
    selectedClosingDays,
    setSelectedClosingDays,
    geoTab,
    setGeoTab,
    page,
    setPage,
    hasLegacySeveridade,
    hasLegacyAfetacao,
    parsedRows,
    dateRangeLabel,
    options,
    allDiaHorarioOptions,
    matchesFilter,
    filteredItems,
    activeFilterCount,
    clearAllFilters,
    commitLocalidadeChip,
    commitAlarmeChip,
  };
}

export type IncidentesFiltersState = ReturnType<typeof useIncidentesFilters>;
