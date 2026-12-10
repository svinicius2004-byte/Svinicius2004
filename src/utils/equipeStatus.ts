import type { EquipeRecord } from '../types/operations';

export type EquipeStatusCategory =
  | 'ATIVO'
  | 'ATESTADO'
  | 'A_CONTRATAR'
  | 'REPOSICAO';

export const EQUIPE_STATUS_OPTIONS: {
  value: EquipeStatusCategory;
  label: string;
  shortLabel: string;
  isVacancy: boolean;
}[] = [
  { value: 'ATIVO', label: 'Ativo', shortLabel: 'Ativo', isVacancy: false },
  { value: 'ATESTADO', label: 'Atestado', shortLabel: 'Atestado', isVacancy: false },
  { value: 'A_CONTRATAR', label: 'A contratar', shortLabel: 'A contratar', isVacancy: true },
  { value: 'REPOSICAO', label: 'Reposição', shortLabel: 'Reposição', isVacancy: true },
];

export const DEFAULT_EQUIPE_STATUS_FILTERS: EquipeStatusCategory[] = [
  'ATIVO',
  'ATESTADO',
  'A_CONTRATAR',
  'REPOSICAO',
];

export function createEmptyEquipeStatusCounts(): Record<EquipeStatusCategory, number> {
  return {
    ATIVO: 0,
    ATESTADO: 0,
    A_CONTRATAR: 0,
    REPOSICAO: 0,
  };
}

export function normalizeEquipeMatchKey(raw: string | undefined): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripEquipeCmPrefix(normKey: string): string {
  return normKey
    .replace(/^(CM|BASE|POLO|FILIAL|REGIONAL|AREA|MACROAREA)\s+/, '')
    .trim();
}

export function classifyEquipeStatus(
  row: EquipeRecord
): EquipeStatusCategory | 'INATIVO' {
  const idFunc = normalizeEquipeMatchKey(row.idFunc || row.idTel);
  const func = normalizeEquipeMatchKey(row.funcionario || row.tecnico);
  const sit = normalizeEquipeMatchKey(row.situacao);
  const obs = normalizeEquipeMatchKey(row.obsVeiculo || row.obsSup || row.observacoes);
  const fields = `${idFunc} ${func} ${sit}`;
  const allFields = `${fields} ${obs}`;

  if (
    sit.includes('REPOSIC') ||
    func.includes('REPOSIC') ||
    fields.includes('VAGA REPOSIC')
  ) {
    return 'REPOSICAO';
  }

  if (
    fields.includes('CONTRATAR') ||
    fields.includes('NOVA POSICAO') ||
    fields.includes('VAGA') ||
    fields.includes('REPOR') ||
    fields.includes('EM ABERTO') ||
    allFields.includes('NOVO QUADRO') ||
    allFields.includes('AUMENTO DE QUADRO') ||
    allFields.includes('EXPANSAO')
  ) {
    return 'A_CONTRATAR';
  }

  if (sit.includes('INATIV') || sit.includes('DESLIGAD') || sit.includes('DEMITID')) {
    return 'INATIVO';
  }

  if (
    `${func} ${sit}`.includes('ATESTAD') ||
    `${func} ${sit}`.includes('AFASTAD') ||
    `${func} ${sit}`.includes('LICENC') ||
    `${func} ${sit}`.includes('FERIAS') ||
    `${func} ${sit}`.includes('INSS')
  ) {
    return 'ATESTADO';
  }

  return 'ATIVO';
}

export function isEquipeStatusIncluded(
  category: EquipeStatusCategory | 'INATIVO',
  selectedStatuses: EquipeStatusCategory[]
): boolean {
  if (category === 'INATIVO') return false;
  return selectedStatuses.includes(category);
}

export interface CmEquipeBucket {
  key: string;
  label: string;
  uf: string;
  ufCounts: Map<string, number>;
  labelCounts: Map<string, number>;
  ativoCount: number;
  atestadoCount: number;
  aContratarCount: number;
  reposicaoCount: number;
  // Counts strictly matching selectedStatuses
  selectedPersonnelCount: number;
  selectedVacancyCount: number;
  selectedTotalCount: number;
  cityMap: Map<string, { label: string; count: number }>;
}

export function buildCmEquipeIndex(
  equipes: EquipeRecord[],
  selectedUfSet: Set<string>,
  selectedStatuses: EquipeStatusCategory[] = DEFAULT_EQUIPE_STATUS_FILTERS
): {
  buckets: CmEquipeBucket[];
  resolveBucket: (cmName: string) => CmEquipeBucket | null;
} {
  const statusSet = new Set(selectedStatuses);
  const groups = new Map<string, CmEquipeBucket>();

  for (const eq of equipes) {
    const cmRaw = (eq.cm || eq.macroarea || '').trim();
    const cmNorm = normalizeEquipeMatchKey(cmRaw);
    if (!cmNorm || cmNorm === 'SEM CM' || cmNorm === 'NAO INFORMADO' || cmNorm === 'N A') {
      continue;
    }

    const uf = (eq.uf || '').trim().toUpperCase();
    if (selectedUfSet.size > 0 && uf && !selectedUfSet.has(uf)) {
      continue;
    }

    const category = classifyEquipeStatus(eq);
    if (category === 'INATIVO') continue;

    let bucket = groups.get(cmNorm);
    if (!bucket) {
      bucket = {
        key: cmNorm,
        label: cmRaw,
        uf,
        ufCounts: new Map(),
        labelCounts: new Map(),
        ativoCount: 0,
        atestadoCount: 0,
        aContratarCount: 0,
        reposicaoCount: 0,
        selectedPersonnelCount: 0,
        selectedVacancyCount: 0,
        selectedTotalCount: 0,
        cityMap: new Map(),
      };
      groups.set(cmNorm, bucket);
    }

    bucket.labelCounts.set(cmRaw, (bucket.labelCounts.get(cmRaw) || 0) + 1);
    if (uf) {
      bucket.ufCounts.set(uf, (bucket.ufCounts.get(uf) || 0) + 1);
    }

    if (category === 'ATIVO') bucket.ativoCount += 1;
    else if (category === 'ATESTADO') bucket.atestadoCount += 1;
    else if (category === 'A_CONTRATAR') bucket.aContratarCount += 1;
    else if (category === 'REPOSICAO') bucket.reposicaoCount += 1;

    if (statusSet.has(category)) {
      if (category === 'A_CONTRATAR' || category === 'REPOSICAO') {
        bucket.selectedVacancyCount += 1;
      } else {
        bucket.selectedPersonnelCount += 1;
      }
      bucket.selectedTotalCount += 1;

      const cityRaw = (eq.cidadeAtuacao || '').trim();
      const cityNorm = normalizeEquipeMatchKey(cityRaw);
      if (cityNorm) {
        const entry = bucket.cityMap.get(cityNorm) || { label: cityRaw, count: 0 };
        entry.count += 1;
        bucket.cityMap.set(cityNorm, entry);
      }
    }
  }

  const buckets = Array.from(groups.values()).map((b) => {
    const label =
      Array.from(b.labelCounts.entries()).sort((a, c) => c[1] - a[1])[0]?.[0] || b.label;
    const uf =
      Array.from(b.ufCounts.entries()).sort((a, c) => c[1] - a[1])[0]?.[0] || b.uf;
    return { ...b, label, uf };
  });

  const byKey = new Map<string, CmEquipeBucket>();
  const strippedIndex = new Map<string, CmEquipeBucket | null>();
  for (const b of buckets) {
    byKey.set(b.key, b);
    const stripped = stripEquipeCmPrefix(b.key);
    if (!stripped) continue;
    if (!strippedIndex.has(stripped)) {
      strippedIndex.set(stripped, b);
    } else {
      strippedIndex.set(stripped, null);
    }
  }

  const resolveBucket = (cmName: string): CmEquipeBucket | null => {
    const norm = normalizeEquipeMatchKey(cmName);
    if (!norm) return null;
    const direct = byKey.get(norm);
    if (direct) return direct;
    const stripped = stripEquipeCmPrefix(norm);
    if (!stripped) return null;
    return strippedIndex.get(stripped) || null;
  };

  return { buckets, resolveBucket };
}
