import { useState } from 'react';
import { Play, RotateCw, Square, Terminal } from 'lucide-react';
import type { EnrichedDeployment } from '../services/api';
import { formatRelativeTime } from '../utils/projectDetector';
import { StatusText } from './StatusText';

interface DeploymentsViewProps {
  deployments: EnrichedDeployment[];
  loading: boolean;
  onStart: (deploymentId: string) => Promise<void>;
  onStop: (deploymentId: string) => Promise<void>;
  onRestart: (deploymentId: string) => Promise<void>;
  onOpenLogs: (projectId: string) => void;
}

export function DeploymentsView({
  deployments,
  loading,
  onStart,
  onStop,
  onRestart,
  onOpenLogs,
}: DeploymentsViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const act = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          Deployments
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Versioned deployment history, port assignments, health results, and crash-recovery restarts.
        </p>
      </div>

      {loading && deployments.length === 0 ? (
        <div className="h-64 rounded-xl bg-slate-200 dark:bg-slate-800/60 animate-pulse" />
      ) : deployments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] p-10 text-center space-y-2">
          <h2 className="text-base font-medium text-slate-900 dark:text-slate-100">
            No deployments recorded yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Deploy a project from the Dashboard or Projects view to see version history and live runtime status.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Project</th>
                  <th className="py-3 px-4">Version</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Port</th>
                  <th className="py-3 px-4">Health</th>
                  <th className="py-3 px-4">Restarts</th>
                  <th className="py-3 px-4">Created</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {deployments.map((d) => {
                  const active = d.status === 'running' || d.status === 'starting' || d.status === 'warning';
                  const isBusy = busyId === d.id;
                  return (
                    <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {d.projectName}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{d.id}</div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                        v{d.version}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={d.status} />
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                        {d.assignedPort ?? '—'}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                        {d.lastHealthStatus ? `HTTP ${d.lastHealthStatus}` : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                        {d.restartCount}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatRelativeTime(d.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenLogs(d.projectId)}
                            aria-label={`View logs for ${d.projectName} v${d.version}`}
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          {active ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => act(d.id, () => onStop(d.id))}
                                aria-label={`Stop ${d.projectName} v${d.version}`}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => act(d.id, () => onRestart(d.id))}
                                aria-label={`Restart ${d.projectName} v${d.version}`}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => act(d.id, () => onStart(d.id))}
                              aria-label={`Start ${d.projectName} v${d.version}`}
                              className="p-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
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
    </div>
  );
}
