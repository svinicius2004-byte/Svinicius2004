import React, { useState } from 'react';
import {
  Cloud,
  CloudUpload,
  ExternalLink,
  FileSpreadsheet,
  History,
  Link2,
  RefreshCw,
  X,
} from 'lucide-react';
import { getBaseSourceHash } from '../services/cloudSync';
import type {
  DatasetKey,
  DatasetMetaDoc,
  SourceManifestItem,
  SyncLogItem,
} from '../types/operations';

const DATASET_LABELS: Record<DatasetKey, string> = {
  equipes: 'Equipes Operação VIVO MT-MS',
  incidentes: 'Incidentes — Tel Volumetria 2026',
  gmg: "GMG's Estacionário e Móvel",
};

export function SourcesCloudDrawer({
  open,
  onClose,
  manifest,
  cloudMetas,
  syncLogs,
  autoSync,
  isAuthenticated,
  syncingKey,
  localStatus,
  onToggleAutoSync,
  onSyncFromServerSource,
  onUploadFile,
  onSyncExternalUrl,
  onSignIn,
}: {
  open: boolean;
  onClose: () => void;
  manifest: Partial<Record<DatasetKey, SourceManifestItem>>;
  cloudMetas: Partial<Record<DatasetKey, DatasetMetaDoc>>;
  syncLogs: SyncLogItem[];
  autoSync: boolean;
  isAuthenticated: boolean;
  syncingKey: DatasetKey | 'all' | null;
  localStatus?: Partial<
    Record<DatasetKey, { rowCount: number; fileName: string; pendingCloudUpload?: boolean }>
  >;
  onToggleAutoSync: (next: boolean) => void;
  onSyncFromServerSource: (key: DatasetKey) => Promise<void>;
  onUploadFile: (key: DatasetKey, file: File) => Promise<void>;
  onSyncExternalUrl: (key: DatasetKey, url: string) => Promise<void>;
  onSignIn: () => Promise<void>;
}) {
  const [urlInputs, setUrlInputs] = useState<Partial<Record<DatasetKey, string>>>({});
  const [urlError, setUrlError] = useState<string | null>(null);

  if (!open) return null;

  const keys: DatasetKey[] = ['equipes', 'incidentes', 'gmg'];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Fontes de Dados &amp; Salvamento em Nuvem
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Todas as bases iniciam zeradas. Após a primeira importação, os dados são salvos automaticamente na nuvem.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Fechar painel"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {/* Cloud connection banner */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-start gap-3">
              <Cloud
                className={`mt-0.5 h-5 w-5 ${
                  isAuthenticated
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-blue-600 dark:text-blue-400'
                }`}
              />
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {isAuthenticated
                    ? 'Salvamento em Nuvem Sempre Ativado'
                    : 'Salvamento em Nuvem Ativo (Compartilhado no Servidor)'}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {isAuthenticated
                    ? 'As bases iniciam zeradas e, a partir da primeira importação ou edição, toda alteração é salva automaticamente na nuvem entre dispositivos.'
                    : 'As bases iniciam zeradas. Após a primeira planilha enviada, os dados já ficam salvos no servidor; conecte sua conta Google para sincronização permanente no Firestore.'}
                </p>
              </div>
            </div>

            {isAuthenticated ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Sempre ativado
              </span>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                Conectar Google
              </button>
            )}
          </div>

          {urlError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {urlError}
            </div>
          )}

          {/* 3 source cards */}
          <div className="space-y-4">
            <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Arquivos de Origem Monitorados
            </h3>

            {keys.map((key) => {
              const src = manifest[key];
              const cloud = cloudMetas[key];
              const localInfo = localStatus?.[key];
              const isCloudZeroed = !cloud || cloud.sourceHash === 'empty:zeroed' || cloud.rowCount === 0;
              const cloudActive = Boolean(cloud && !isCloudZeroed);
              const isOutOfSync =
                Boolean(src?.exists) &&
                Boolean(src?.hash) &&
                Boolean(cloud?.sourceHash) &&
                cloud?.sourceType === 'local_file' &&
                src?.hash !== getBaseSourceHash(cloud?.sourceHash);
              const externalUrlVal = urlInputs[key] ?? cloud?.externalUrl ?? '';
              const isBusy = syncingKey === key || syncingKey === 'all';
              const activeFileName =
                localInfo?.fileName || (cloudActive ? cloud?.sourceName : '') || (src?.exists ? src.fileName : '');
              const hasAnyRows = (localInfo?.rowCount ?? 0) > 0 || cloudActive;
              const canManualSync =
                Boolean(localInfo?.pendingCloudUpload && (localInfo?.rowCount ?? 0) > 0) ||
                Boolean(cloud?.externalUrl) ||
                Boolean(src?.exists);

              return (
                <div
                  key={key}
                  className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <FileSpreadsheet className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {DATASET_LABELS[key]}
                          </span>
                          {!hasAnyRows && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              Base zerada
                            </span>
                          )}
                          {isOutOfSync && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              Arquivo alterado
                            </span>
                          )}
                        </div>
                        {!hasAnyRows ? (
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Nenhuma planilha importada ainda. Envie um arquivo ou sincronize um link abaixo.
                          </p>
                        ) : (
                          <>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              Origem: {activeFileName || '—'} • Hash:{' '}
                              {(cloudActive ? cloud?.sourceHash : '')?.slice(0, 10) || 'local'}
                            </p>
                            {cloudActive && cloud ? (
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                Nuvem: {cloud.rowCount.toLocaleString('pt-BR')} registros •{' '}
                                {cloud.updatedAtMs
                                  ? new Date(cloud.updatedAtMs).toLocaleString('pt-BR')
                                  : 'Sincronizado'}
                              </p>
                            ) : (
                              localInfo &&
                              localInfo.rowCount > 0 && (
                                <p className="mt-0.5 text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                                  Importado ({localInfo.rowCount.toLocaleString('pt-BR')} registros) •{' '}
                                  {isAuthenticated
                                    ? 'Sincronizando com a nuvem...'
                                    : 'Salvo no servidor · conecte Google para nuvem permanente'}
                                </p>
                              )
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canManualSync && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSyncFromServerSource(key)}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
                            (isOutOfSync || localInfo?.pendingCloudUpload) && isAuthenticated
                              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-900/60'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                          {(isOutOfSync || localInfo?.pendingCloudUpload) && isAuthenticated
                            ? 'Salvar na Nuvem'
                            : cloud?.externalUrl
                              ? 'Atualizar Link'
                              : 'Recarregar Origem'}
                        </button>
                      )}

                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700">
                        <CloudUpload className="h-3.5 w-3.5" />
                        Enviar Planilha
                        <input
                          type="file"
                          accept=".csv,.xlsx,.xlsm,.xls"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) await onUploadFile(key, file);
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  {/* External CSV / public Google Sheets / public Drive link binder */}
                  <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <input
                      type="url"
                      value={externalUrlVal}
                      onChange={(e) =>
                        setUrlInputs((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      placeholder="Link CSV, Google Sheets ou Drive público para sincronização..."
                      className="min-w-0 flex-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-900"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !externalUrlVal.trim()}
                      onClick={async () => {
                        setUrlError(null);
                        try {
                          await onSyncExternalUrl(key, externalUrlVal.trim());
                        } catch (err) {
                          setUrlError(
                            err instanceof Error ? err.message : 'Erro ao sincronizar link externo.'
                          );
                        }
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Sincronizar Link
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Sync audit logs */}
          <div>
            <div className="mb-3 flex items-center gap-2">
              <History className="h-4 w-4 text-slate-500" />
              <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Histórico de Sincronização em Nuvem
              </h3>
            </div>

            {syncLogs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                {isAuthenticated
                  ? 'Nenhuma sincronização registrada ainda neste espaço de trabalho.'
                  : 'Conecte sua conta Google para visualizar o histórico salvo na nuvem.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {syncLogs.slice(0, 12).map((log) => (
                  <div key={log.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {log.summary}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        Base: {log.datasetKey.toUpperCase()} • {log.rowCount.toLocaleString('pt-BR')} linhas
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                      {new Date(log.createdAtMs).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
