import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  CloudUpload,
  Cpu,
  Download,
  Edit3,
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
import { exportRowsToCsv } from '../utils/parsers';
import { HorizontalRankedBars } from './AnalyticsCharts';
import { FailureAnalysisResultPanel } from './FailureAnalysisResultPanel';
import { MultiSelectFilter } from './MultiSelectFilter';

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

export function GmgTab({
  rows,
  onSaveRow,
  onUploadFile,
}: {
  rows: GmgRecord[];
  onSaveRow: (index: number, updated: GmgRecord, summary: string) => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [funcFilters, setFuncFilters] = useState<string[]>([]);
  const [alarmFilters, setAlarmFilters] = useState<string[]>([]);
  const [tipoFilters, setTipoFilters] = useState<string[]>([]);
  const [ufFilters, setUfFilters] = useState<string[]>([]);
  const [cmFilters, setCmFilters] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ index: number; draft: GmgRecord } | null>(null);
  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<{
    result: FailureAnalysisResult;
    analyzedAt: string;
  } | null>(null);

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

  const filteredWithIndex = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        if (
          funcFilters.length > 0 &&
          !funcFilters.includes(classifyFuncStatus(getStatusGmg(row)))
        ) {
          return false;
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
        if (cmFilters.length > 0 && !cmFilters.includes(rowCm)) return false;
        if (!q) return true;
        return (
          row.cod.toLowerCase().includes(q) ||
          row.tipo.toLowerCase().includes(q) ||
          row.site.toLowerCase().includes(q) ||
          row.sigla.toLowerCase().includes(q) ||
          (row.cmSigla || '').toLowerCase().includes(q) ||
          rowCm.toLowerCase().includes(q) ||
          row.municipio.toLowerCase().includes(q) ||
          row.endereco.toLowerCase().includes(q) ||
          row.fabricante.toLowerCase().includes(q) ||
          row.falha.toLowerCase().includes(q) ||
          row.tecnico.toLowerCase().includes(q) ||
          row.numOs.toLowerCase().includes(q) ||
          getObsLabel(row).toLowerCase().includes(q)
        );
      });
  }, [rows, search, funcFilters, alarmFilters, tipoFilters, ufFilters, cmFilters]);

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
    };
  }, [filteredWithIndex]);

  const statusFuncChart = useMemo(() => {
    const map = new Map<string, number>();
    filteredWithIndex.forEach(({ row }) => {
      const label = getStatusGmg(row) || 'Sem status';
      map.set(label, (map.get(label) || 0) + 1);
    });
    return Array.from(map.entries())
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
      .sort((a, b) => b.value - a.value);
  }, [filteredWithIndex]);

  const cmBreakdownChart = useMemo(() => {
    const map = new Map<string, number>();
    filteredWithIndex.forEach(({ row }) => {
      const label = getCmLabel(row) || 'Sem CM';
      map.set(label, (map.get(label) || 0) + 1);
    });
    return Array.from(map.entries())
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 12);
  }, [filteredWithIndex]);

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
      `Alarmística: ${getStatusAlarmistica(g) || 'Pendente'}`,
    ]
      .filter(Boolean)
      .join(' · '),
    alarmType: getStatusAlarmistica(g) || 'Supervisão GMG / USCA',
    alarmDescription: [
      g.observacaoGeral ? `Observação: ${g.observacaoGeral}` : '',
      g.obsAtualFunc ? `Obs. Funcionamento: ${g.obsAtualFunc}` : '',
      g.obsAtualAlarmistica ? `Obs. Alarmística: ${g.obsAtualAlarmistica}` : '',
      g.horimetro ? `Horímetro: ${g.horimetro}` : '',
      g.mesAnoBateria ? `Bateria: ${g.mesAnoBateria}` : '',
      g.sensorOleoAgua ? `Sensor Óleo/Água: ${g.sensorOleoAgua}` : '',
      g.parametrizacaoUsca ? `USCA: ${g.parametrizacaoUsca}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    affectation: g.statusGeral || 'Backup de energia do site',
    severity: g.numOs ? `OS ${g.numOs}` : g.falha || '',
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

  return (
    <div className="space-y-6">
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
            {metrics.distinctCms} CMs atendidos · estacionários e móveis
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

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Alarmística</span>
            <BellRing className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.alarmClassified > 0 ? `${metrics.alarmOkPct}%` : `${metrics.alarmOk}`}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {metrics.alarmOk} OK · {metrics.alarmNok} NOK · {metrics.alarmPendente} sem leitura
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Falhas &amp; Testes de Carga</span>
            <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.comFalha.toLocaleString('pt-BR')}
          </p>
          <p className="mt-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
            {metrics.comFalha === 1 ? 'falha apontada' : 'falhas apontadas'} ·{' '}
            {metrics.comExecucao} com cronograma/execução
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <HorizontalRankedBars
          title="Status do GMG"
          subtitle="Situação operacional cadastrada na base"
          items={statusFuncChart}
          totalValue={filteredWithIndex.length}
        />
        <HorizontalRankedBars
          title="GMGs por Centro de Manutenção (CM)"
          subtitle="Clique em um ou mais CMs para filtrar os geradores"
          items={cmBreakdownChart}
          totalValue={filteredWithIndex.length}
          selectedLabels={cmFilters}
          onSelect={(label) => setCmFilters((prev) => toggleItem(prev, label))}
          onClear={() => setCmFilters([])}
        />
      </div>

      {/* Table Section */}
      <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar COD, Site, Sigla, Município, Técnico..."
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
              />
            </div>

            <MultiSelectFilter
              variant="toolbar"
              accent="blue"
              prefix="Status"
              placeholder="Todos"
              options={[
                { value: 'OK', label: 'OK' },
                { value: 'NOK', label: 'NOK' },
                { value: 'INATIVO', label: 'Desativado / Furtado' },
                { value: 'PENDENTE', label: 'Sem Status' },
              ]}
              selected={funcFilters}
              onChange={setFuncFilters}
              className="min-w-[145px]"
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
              prefix="Alarmística"
              placeholder="Todos"
              options={[
                { value: 'OK', label: 'OK' },
                { value: 'NOK', label: 'NOK' },
                { value: 'PENDENTE', label: 'Sem Status' },
              ]}
              selected={alarmFilters}
              onChange={setAlarmFilters}
              className="min-w-[155px]"
            />

            <MultiSelectFilter
              variant="toolbar"
              accent="blue"
              prefix="UF"
              placeholder="Todos"
              options={ufs.map((u) => ({ value: u, label: u }))}
              selected={ufFilters}
              onChange={setUfFilters}
              className="min-w-[120px]"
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

            {(funcFilters.length > 0 ||
              alarmFilters.length > 0 ||
              tipoFilters.length > 0 ||
              ufFilters.length > 0 ||
              cmFilters.length > 0 ||
              search) && (
              <button
                type="button"
                onClick={() => {
                  setFuncFilters([]);
                  setAlarmFilters([]);
                  setTipoFilters([]);
                  setUfFilters([]);
                  setCmFilters([]);
                  setSearch('');
                }}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Limpar filtros
              </button>
            )}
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
                exportRowsToCsv(
                  'gmgs-vco-export.csv',
                  filteredWithIndex.map(({ row }) => ({
                    COD: row.cod,
                    TIPO: row.tipo,
                    UF: row.ufTel || row.uf,
                    Site: row.site,
                    SIGLA: row.sigla,
                    'CM SIGLA': row.cmSigla || '',
                    CM: getCmLabel(row),
                    'Município': row.municipio,
                    'Endereço': row.endereco,
                    KVA: row.kva,
                    'Capacidade Tanque (l)': row.capacidadeTanque,
                    'FABRICANTE DO GERADOR?': row.fabricante,
                    'Grade Proteção': row.gradeProtecao,
                    'Ano Ativação': row.anoAtivacao,
                    'data ativação': row.dataAtivacao,
                    'STATUS GMG': getStatusGmg(row),
                    FALHA: row.falha,
                    'OBSERVAÇÃO': getObsLabel(row),
                    'HORÍMETRO': row.horimetro,
                    'MÊS/ANO BATERIA GMG': row.mesAnoBateria,
                    'ESTADO DO SENSOR DE ÓLEO/ÁGUA': row.sensorOleoAgua,
                    'PARAMETRIZAÇÃO DA USCA': row.parametrizacaoUsca,
                    'PROG. USCA SEGUNDA': row.progUscaSeg,
                    'PROG. USCA TERÇA': row.progUscaTer,
                    'PROG. USCA QUARTA': row.progUscaQua,
                    'PROG. USCA QUINTA': row.progUscaQui,
                    'PROG. USCA SEXTA': row.progUscaSex,
                    'HISTÓRICO DE PARTIDAS DO GMG NOS ÚLTIMOS 30 DIAS': row.historicoPartidas30d,
                    'STATUS ALARMISTICA': getStatusAlarmistica(row),
                    'AUTON. BB': row.autonBb,
                    'TEMPO DESLOC. TEC': row.tempoDeslocTec,
                    'CRONOGRAMA TESTES CARGA': row.cronogramaTestesCarga,
                    'DATA EXECUÇÃO': row.dataExecucao,
                    TECNICO: row.tecnico,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              Exportar CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="px-4 py-3">COD / Tipo</th>
                <th className="px-4 py-3">Site / Sigla</th>
                <th className="px-4 py-3">UF / CM / Município</th>
                <th className="px-4 py-3">Status GMG</th>
                <th className="px-4 py-3">Falha / Alarmística</th>
                <th className="px-4 py-3">Horímetro / USCA</th>
                <th className="px-4 py-3">Cronograma / Técnico</th>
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
                filteredWithIndex.map(({ row, index }) => {
                  const statusGmg = getStatusGmg(row);
                  const statusAlarm = getStatusAlarmistica(row);
                  const funcKind = classifyFuncStatus(statusGmg);
                  const alarmKind = classifyAlarmStatus(statusAlarm);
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
                          {row.tipo || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.site || '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.sigla || '—'}
                          {row.kva ? ` · ${row.kva} kVA` : ''}
                          {row.fabricante ? ` · ${row.fabricante}` : ''}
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
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-medium ${
                              alarmKind === 'OK'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : alarmKind === 'NOK'
                                  ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {statusAlarm || 'Sem leitura'}
                          </span>
                          {row.falha && (
                            <span className="max-w-[160px] truncate text-[11px] font-medium text-red-600 dark:text-red-400">
                              {row.falha}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                        <div>{row.horimetro ? `${row.horimetro} h` : '—'}</div>
                        {(row.parametrizacaoUsca || row.mesAnoBateria) && (
                          <div className="text-slate-400">
                            {[row.parametrizacaoUsca, row.mesAnoBateria]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                        <div className="max-w-[170px] truncate font-medium text-slate-700 dark:text-slate-200">
                          {row.tecnico || '—'}
                        </div>
                        {(row.dataExecucao || row.cronogramaTestesCarga) && (
                          <div className="font-mono text-slate-400 tabular-nums">
                            {row.dataExecucao || row.cronogramaTestesCarga}
                          </div>
                        )}
                      </td>
                      <td className="max-w-[240px] px-4 py-2.5">
                        <p className="line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                          {obs || '—'}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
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
                          }}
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
                  {editing.draft.sigla || '—'} · CM{' '}
                  {editing.draft.cmSigla
                    ? `${editing.draft.cmSigla} (${getCmLabel(editing.draft) || '—'})`
                    : getCmLabel(editing.draft) || '—'}{' '}
                  · {editing.draft.municipio} ({editing.draft.uf})
                  {editing.draft.endereco ? ` · ${editing.draft.endereco}` : ''}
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
                <span className="text-slate-500">Tanque / Grade</span>
                <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.capacidadeTanque || '—'} L / {editing.draft.gradeProtecao || '—'}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Horímetro / Bateria</span>
                <p className="font-mono font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.horimetro || '—'} / {editing.draft.mesAnoBateria || '—'}
                </p>
              </div>
              <div>
                <span className="text-slate-500">Fabricante / Ativação</span>
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {editing.draft.fabricante || '—'}
                  {editing.draft.anoAtivacao ? ` (${editing.draft.anoAtivacao})` : ''}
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
                  STATUS ALARMÍSTICA
                </span>
                <select
                  value={getStatusAlarmistica(editing.draft)}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: {
                        ...editing.draft,
                        statusAlarmistica: e.target.value,
                        statusAtualAlarmistica: e.target.value,
                      },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="">Pendente</option>
                  <option value="OK">OK</option>
                  <option value="NOK">NOK</option>
                </select>
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  FALHA
                </span>
                <input
                  type="text"
                  value={editing.draft.falha}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, falha: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  TÉCNICO
                </span>
                <input
                  type="text"
                  value={editing.draft.tecnico}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, tecnico: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  HORÍMETRO
                </span>
                <input
                  type="text"
                  value={editing.draft.horimetro}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, horimetro: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  MÊS/ANO BATERIA GMG
                </span>
                <input
                  type="text"
                  value={editing.draft.mesAnoBateria}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, mesAnoBateria: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  PARAMETRIZAÇÃO DA USCA
                </span>
                <input
                  type="text"
                  value={editing.draft.parametrizacaoUsca}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, parametrizacaoUsca: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  ESTADO DO SENSOR DE ÓLEO/ÁGUA
                </span>
                <input
                  type="text"
                  value={editing.draft.sensorOleoAgua}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, sensorOleoAgua: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  CRONOGRAMA TESTES CARGA
                </span>
                <input
                  type="text"
                  value={editing.draft.cronogramaTestesCarga}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, cronogramaTestesCarga: e.target.value },
                    })
                  }
                  className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </label>

              <label className="text-xs">
                <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">
                  DATA EXECUÇÃO
                </span>
                <input
                  type="text"
                  value={editing.draft.dataExecucao}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      draft: { ...editing.draft, dataExecucao: e.target.value },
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
