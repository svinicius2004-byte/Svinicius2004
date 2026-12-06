import React from 'react';
import { Filter, MapPin, Plus, Search, X } from 'lucide-react';
import {
  TEMPO_TEL_BUCKETS,
  type IncidentesFiltersState,
} from '../hooks/useIncidentesFilters';
import { MultiSelectFilter } from './MultiSelectFilter';

export function IncidentesSidebarFilters({
  filters,
}: {
  filters: IncidentesFiltersState;
}) {
  const {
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
    setPage,
    hasLegacySeveridade,
    hasLegacyAfetacao,
    options,
    allDiaHorarioOptions,
    activeFilterCount,
    clearAllFilters,
    commitLocalidadeChip,
    commitAlarmeChip,
  } = filters;

  const inputBaseClass =
    'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900';

  const labelClass =
    'mb-1 block truncate text-[11px] font-medium text-slate-500 dark:text-slate-400';

  return (
    <section
      aria-label="Filtros da análise de incidentes"
      className="border-t border-slate-200 px-3 pb-4 pt-3.5 dark:border-slate-800"
    >
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2">
          <Filter className="h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
          <h2 className="truncate font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
            Filtros da análise
          </h2>
          {activeFilterCount > 0 && (
            <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-teal-700 dark:text-teal-400">
              · {activeFilterCount}
            </span>
          )}
        </div>

        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="shrink-0 text-[11px] font-semibold text-teal-700 hover:underline dark:text-teal-400"
          >
            Limpar
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5 px-1">
        <div className="col-span-2">
          <label className={labelClass}>Data inicial</label>
          <input
            type="date"
            value={dataInicial}
            onChange={(e) => {
              setDataInicial(e.target.value);
              setPage(1);
            }}
            className={inputBaseClass}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Data final</label>
          <input
            type="date"
            value={dataFinal}
            onChange={(e) => {
              setDataFinal(e.target.value);
              setPage(1);
            }}
            className={inputBaseClass}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Mês / Ano</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.mesesAno}
            selected={selectedMonths}
            onChange={(next) => {
              setSelectedMonths(next);
              if (next.length !== 1) {
                setSelectedClosingDays([]);
              } else {
                setSelectedClosingDays((prev) =>
                  prev.filter((d) => d.startsWith(`${next[0]}-`))
                );
              }
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Município / Site</label>
          <div className="flex items-center gap-1">
            <div className="relative min-w-0 flex-1">
              <MapPin className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={localidadeQuery}
                onChange={(e) => {
                  setLocalidadeQuery(e.target.value);
                  setPage(1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitLocalidadeChip();
                  }
                }}
                placeholder="Município ou site..."
                className={`${inputBaseClass} pl-7`}
              />
            </div>
            <button
              type="button"
              title="Adicionar filtro de município/site"
              onClick={commitLocalidadeChip}
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-teal-600 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-400 dark:hover:bg-teal-950/60"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div>
          <label className={labelClass}>UF</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.ufs.map((u) => ({ value: u, label: u }))}
            selected={ufFilters}
            onChange={(next) => {
              setUfFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>DDD</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.ddds.map((d) => ({ value: d, label: d }))}
            selected={dddFilters}
            onChange={(next) => {
              setDddFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>CM</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.cms.map((c) => ({ value: c, label: c }))}
            selected={cmFilters}
            onChange={(next) => {
              setCmFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Área Operacional</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todas"
            options={options.areasCodigo.map((a) => ({ value: a, label: a }))}
            selected={areaCodigoFilters}
            onChange={(next) => {
              setAreaCodigoFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Site</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.siglas.map((s) => ({ value: s, label: s }))}
            selected={siglaFilters}
            onChange={(next) => {
              setSiglaFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Planta</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todas"
            options={options.tiposSite.map((t) => ({ value: t, label: t }))}
            selected={tipoSiteFilters}
            onChange={(next) => {
              setTipoSiteFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Nome do Site</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.areasNome.map((a) => ({ value: a, label: a }))}
            selected={areaNomeFilters}
            onChange={(next) => {
              setAreaNomeFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Tipo de TA</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.tiposFalha.map((f) => ({ value: f, label: f }))}
            selected={tipoFalhaFilters}
            onChange={(next) => {
              setTipoFalhaFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Tipo de Alarme</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.tiposAlarme.map((t) => ({ value: t, label: t }))}
            selected={tipoAlarmeFilters}
            onChange={(next) => {
              setTipoAlarmeFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Prioridade</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todas"
            options={options.prioridades.map((p) => ({ value: p, label: p }))}
            selected={prioridadeFilters}
            onChange={(next) => {
              setPrioridadeFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Status SLA</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={[
              { value: 'PRAZO', label: 'Dentro do prazo' },
              { value: 'FORA', label: 'Fora do prazo' },
              { value: 'SEM_CLASS', label: 'Sem classificação' },
            ]}
            selected={prazoFilters}
            onChange={(next) => {
              setPrazoFilters(next as Array<'PRAZO' | 'FORA' | 'SEM_CLASS'>);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Grupo Resp. Baixa</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.gruposResponsavel.map((g) => ({ value: g, label: g }))}
            selected={grupoResponsavelFilters}
            onChange={(next) => {
              setGrupoResponsavelFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Tipo de Pagamento</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.tiposPagamento.map((t) => ({ value: t, label: t }))}
            selected={tipoPagamentoFilters}
            onChange={(next) => {
              setTipoPagamentoFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div>
          <label className={labelClass}>Reincidente</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.reincidentes.map((r) => ({ value: r, label: r }))}
            selected={reincidenteFilters}
            onChange={(next) => {
              setReincidenteFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>CHECK REL. SITE</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={options.checkRelSites.map((c) => ({ value: c, label: c }))}
            selected={checkRelSiteFilters}
            onChange={(next) => {
              setCheckRelSiteFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Dia e horário (Criação)</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todos"
            options={allDiaHorarioOptions.map((opt) => ({
              value: opt.key,
              label: opt.label,
            }))}
            selected={diaHorarioFilters}
            onChange={(next) => {
              setDiaHorarioFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Tempo_Tel (HH:MM)</label>
          <MultiSelectFilter
            accent="teal"
            placeholder="Todas"
            options={TEMPO_TEL_BUCKETS.map((b) => ({ value: b.key, label: b.label }))}
            selected={tempoTelFilters}
            onChange={(next) => {
              setTempoTelFilters(next);
              setPage(1);
            }}
          />
        </div>

        <div className="col-span-2">
          <label className={labelClass}>Evento / Alarme contém</label>
          <div className="flex items-center gap-1">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={alarmeQuery}
                onChange={(e) => {
                  setAlarmeQuery(e.target.value);
                  setPage(1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitAlarmeChip();
                  }
                }}
                placeholder="Evento ou alarme..."
                className={`${inputBaseClass} pl-7`}
              />
            </div>
            <button
              type="button"
              title="Adicionar palavra-chave de alarme"
              onClick={commitAlarmeChip}
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-teal-600 hover:bg-teal-50 dark:border-slate-700 dark:bg-slate-800 dark:text-teal-400 dark:hover:bg-teal-950/60"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {hasLegacySeveridade && (
          <div className="col-span-2">
            <label className={labelClass}>Severidade</label>
            <MultiSelectFilter
              accent="teal"
              placeholder="Todas"
              options={options.severidades.map((s) => ({ value: s, label: s }))}
              selected={severidadeFilters}
              onChange={(next) => {
                setSeveridadeFilters(next);
                setPage(1);
              }}
            />
          </div>
        )}

        {hasLegacyAfetacao && (
          <div className="col-span-2">
            <label className={labelClass}>Tipo de afetação</label>
            <MultiSelectFilter
              accent="teal"
              placeholder="Todas"
              options={options.tiposAfetacao.map((t) => ({ value: t, label: t }))}
              selected={tipoAfetacaoFilters}
              onChange={(next) => {
                setTipoAfetacaoFilters(next);
                setPage(1);
              }}
            />
          </div>
        )}
      </div>

      {(localidadeChips.length > 0 ||
        alarmeChips.length > 0 ||
        alarmeExactFilters.length > 0 ||
        selectedClosingDays.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 px-1">
          {selectedClosingDays.map((day) => (
            <button
              key={`day_${day}`}
              type="button"
              onClick={() => {
                setSelectedClosingDays((prev) => prev.filter((d) => d !== day));
                setPage(1);
              }}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-800 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200"
            >
              <span className="truncate">
                Enc.: {day.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1')}
              </span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          ))}
          {localidadeChips.map((chip) => (
            <button
              key={`loc_${chip}`}
              type="button"
              onClick={() => {
                setLocalidadeChips((prev) => prev.filter((c) => c !== chip));
                setPage(1);
              }}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2 py-1 text-[11px] font-medium text-teal-800 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200"
            >
              <span className="truncate">Local: {chip}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          ))}
          {alarmeChips.map((chip) => (
            <button
              key={`alm_${chip}`}
              type="button"
              onClick={() => {
                setAlarmeChips((prev) => prev.filter((c) => c !== chip));
                setPage(1);
              }}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <span className="truncate">Alarme: {chip}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          ))}
          {alarmeExactFilters.map((exact) => (
            <button
              key={`exact_${exact}`}
              type="button"
              onClick={() => {
                setAlarmeExactFilters((prev) => prev.filter((item) => item !== exact));
                setPage(1);
              }}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <span className="truncate">Alarme exato: {exact}</span>
              <X className="h-3 w-3 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
