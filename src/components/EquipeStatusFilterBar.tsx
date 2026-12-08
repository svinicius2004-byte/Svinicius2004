import React from 'react';
import { Check, UserPlus, Users } from 'lucide-react';
import {
  DEFAULT_EQUIPE_STATUS_FILTERS,
  EQUIPE_STATUS_OPTIONS,
  type EquipeStatusCategory,
} from '../utils/equipeStatus';

export function EquipeStatusFilterBar({
  selected,
  onChange,
  compact = false,
  counts,
}: {
  selected: EquipeStatusCategory[];
  onChange: (next: EquipeStatusCategory[]) => void;
  compact?: boolean;
  counts?: Partial<Record<EquipeStatusCategory, number>>;
}) {
  const allSelected = selected.length === EQUIPE_STATUS_OPTIONS.length;

  const toggleStatus = (value: EquipeStatusCategory) => {
    if (selected.includes(value)) {
      onChange(selected.filter((s) => s !== value));
    } else {
      const next = EQUIPE_STATUS_OPTIONS.map((o) => o.value).filter(
        (v) => v === value || selected.includes(v)
      );
      onChange(next);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
        Status equipes:
      </span>

      {EQUIPE_STATUS_OPTIONS.map((opt) => {
        const active = selected.includes(opt.value);
        const count = counts?.[opt.value];
        const activeClass = opt.isVacancy
          ? 'border-violet-700 bg-violet-700 text-white shadow-xs dark:border-violet-600 dark:bg-violet-600'
          : 'border-blue-700 bg-blue-700 text-white shadow-xs dark:border-blue-600 dark:bg-blue-600';
        const inactiveClass = opt.isVacancy
          ? 'border-slate-200 bg-white text-slate-600 hover:border-violet-300 hover:text-violet-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-violet-600 dark:hover:text-violet-300'
          : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-blue-600 dark:hover:text-blue-300';

        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => toggleStatus(opt.value)}
            title={
              opt.isVacancy
                ? `${opt.label} (vaga em aberto · caixa roxa)`
                : `${opt.label} (efetivo · caixa azul)`
            }
            className={`inline-flex items-center gap-1 rounded-md border font-medium whitespace-nowrap transition-colors ${
              compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-[11px]'
            } ${active ? activeClass : inactiveClass}`}
          >
            {active ? (
              <Check className="h-3 w-3 shrink-0 stroke-[2.5]" />
            ) : opt.isVacancy ? (
              <UserPlus className="h-3 w-3 shrink-0 text-violet-600 dark:text-violet-400" />
            ) : (
              <Users className="h-3 w-3 shrink-0 text-blue-600 dark:text-blue-400" />
            )}
            <span>{opt.label}</span>
            {typeof count === 'number' && (
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  active ? 'opacity-90' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}

      {!allSelected && (
        <button
          type="button"
          onClick={() => onChange(DEFAULT_EQUIPE_STATUS_FILTERS)}
          className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:underline dark:text-slate-400 dark:hover:text-slate-100"
        >
          Todos
        </button>
      )}
    </div>
  );
}
