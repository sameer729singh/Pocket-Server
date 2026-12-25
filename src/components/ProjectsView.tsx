import { useMemo, useState } from 'react';
import {
  Play,
  Plus,
  RotateCw,
  Search,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { EnrichedProject } from '../services/api';
import {
  formatRelativeTime,
  formatUptime,
  getFrameworkLabel,
  getHostingModeLabel,
} from '../utils/projectDetector';
import { StatusText } from './StatusText';

interface ProjectsViewProps {
  projects: EnrichedProject[];
  loading: boolean;
  onNewProject: () => void;
  onOpenProject: (projectId: string, tab?: 'overview' | 'logs' | 'api' | 'env') => void;
  onDeploy: (projectId: string) => Promise<void>;
  onStop: (projectId: string) => Promise<void>;
  onRestart: (deploymentId: string) => Promise<void>;
  onDelete: (projectId: string) => Promise<void>;
}

export function ProjectsView({
  projects,
  loading,
  onNewProject,
  onOpenProject,
  onDeploy,
  onStop,
  onRestart,
  onDelete,
}: ProjectsViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'stopped' | 'failed'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<EnrichedProject | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.config.language.toLowerCase().includes(q) ||
        p.config.framework.toLowerCase().includes(q)
      );
    });
  }, [projects, query, statusFilter]);

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Projects
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Manage runtimes, deployments, environment variables, and API endpoints.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewProject}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>New project</span>
        </button>
      </div>

      {/* Filter & search bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, language, or framework..."
            aria-label="Search projects"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] pl-9 pr-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start sm:self-auto">
          {(['all', 'running', 'stopped', 'failed'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === tab
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {loading && projects.length === 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 animate-pulse">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 rounded-xl bg-slate-200 dark:bg-slate-800/70" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] p-10 text-center space-y-3">
          <h3 className="text-base font-medium text-slate-900 dark:text-slate-100">
            {projects.length === 0 ? 'No projects created yet' : 'No matching projects'}
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {projects.length === 0
              ? 'Deploy a starter template, upload a ZIP project, or import from GitHub.'
              : 'Try clearing your search query or switching the status filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((project) => {
            const active =
              project.status === 'running' ||
              project.status === 'starting' ||
              project.status === 'warning';
            const isBusy = busyId === project.id;
            const dep = project.activeDeployment;
            return (
              <article
                key={project.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 flex flex-col justify-between gap-5"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.id, 'overview')}
                        className="text-base font-semibold text-slate-900 dark:text-slate-50 hover:text-blue-600 dark:hover:text-blue-400 transition-colors truncate block max-w-full cursor-pointer"
                      >
                        {project.name}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>{project.config.language === 'python' ? 'Python' : 'Node.js'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getFrameworkLabel(project.config.framework)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getHostingModeLabel(project.hostingMode)}</span>
                      </div>
                    </div>
                    <StatusText status={project.status} />
                  </div>

                  {project.description && (
                    <p className="text-sm text-slate-600 dark:text-slate-400 line-clamp-2">
                      {project.description}
                    </p>
                  )}

                  <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">RAM</div>
                      <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {project.latestMetric?.memoryMb !== null &&
                        project.latestMetric?.memoryMb !== undefined &&
                        project.status === 'running'
                          ? `${project.latestMetric.memoryMb.toFixed(1)} MB`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Uptime</div>
                      <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {project.status === 'running' && dep?.startedAt
                          ? formatUptime(dep.startedAt)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Storage</div>
                      <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {typeof project.storageMb === 'number'
                          ? `${project.storageMb.toFixed(2)} MB`
                          : '—'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Updated {formatRelativeTime(project.updatedAt)}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {active ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => runAction(project.id, () => onStop(project.id))}
                          aria-label={`Stop ${project.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Square className="w-3 h-3" aria-hidden="true" />
                          <span>Stop</span>
                        </button>
                        {dep && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => runAction(project.id, () => onRestart(dep.id))}
                            aria-label={`Restart ${project.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <RotateCw className="w-3 h-3" aria-hidden="true" />
                            <span>Restart</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runAction(project.id, () => onDeploy(project.id))}
                        aria-label={`Deploy ${project.name}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        <span>{isBusy ? 'Starting' : 'Deploy'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenProject(project.id, 'logs')}
                      aria-label={`Logs for ${project.name}`}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(project)}
                      aria-label={`Delete ${project.name}`}
                      className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-project-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4 shadow-xl">
            <h2 id="delete-project-title" className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              Delete {confirmDelete.name}?
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              This stops any running server process and permanently removes its workspace files, deployments, logs, and encrypted environment variables.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDelete.id;
                  setConfirmDelete(null);
                  await runAction(id, () => onDelete(id));
                }}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium cursor-pointer"
              >
                Delete project
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
