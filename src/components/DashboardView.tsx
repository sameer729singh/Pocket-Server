import { useState } from 'react';
import {
  ArrowUpRight,
  GitBranch,
  Play,
  Plus,
  Square,
  Terminal,
  Upload,
} from 'lucide-react';
import type { DashboardSummary, Project, SystemCapabilities } from '../types/pocket';
import {
  formatRelativeTime,
  formatUptime,
  getFrameworkLabel,
  getHostingModeLabel,
} from '../utils/projectDetector';
import { StatusText } from './StatusText';

interface DashboardViewProps {
  summary: DashboardSummary | null;
  projects: Project[];
  capabilities: SystemCapabilities | null;
  loading: boolean;
  onNewProject: (initialTab?: 'template' | 'zip' | 'github') => void;
  onOpenProject: (projectId: string, initialTab?: 'overview' | 'logs' | 'api' | 'env') => void;
  onStartAll: () => Promise<void>;
  onStopAll: () => Promise<void>;
  onQuickDeploy: (projectId: string) => Promise<void>;
  onQuickStop: (projectId: string) => Promise<void>;
}

export function DashboardView({
  summary,
  projects,
  capabilities,
  loading,
  onNewProject,
  onOpenProject,
  onStartAll,
  onStopAll,
  onQuickDeploy,
  onQuickStop,
}: DashboardViewProps) {
  const [bulkBusy, setBulkBusy] = useState<'start' | 'stop' | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const handleStartAll = async () => {
    setBulkBusy('start');
    try {
      await onStartAll();
    } finally {
      setBulkBusy(null);
    }
  };

  const handleStopAll = async () => {
    setBulkBusy('stop');
    try {
      await onStopAll();
    } finally {
      setBulkBusy(null);
    }
  };

  const handleRowAction = async (project: Project) => {
    setRowBusyId(project.id);
    try {
      if (project.status === 'running' || project.status === 'starting' || project.status === 'warning') {
        await onQuickStop(project.id);
      } else {
        await onQuickDeploy(project.id);
      }
    } finally {
      setRowBusyId(null);
    }
  };

  if (loading && !summary) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800/70" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-slate-200 dark:bg-slate-800/70" />
      </div>
    );
  }

  const statItems = [
    {
      label: 'Total projects',
      value: String(summary?.totalProjects ?? 0),
      detail: `${summary?.startingServers ?? 0} starting or warning`,
    },
    {
      label: 'Running servers',
      value: String(summary?.runningServers ?? 0),
      detail: `${summary?.stoppedServers ?? 0} stopped · ${summary?.failedDeployments ?? 0} failed`,
      tone: (summary?.runningServers ?? 0) > 0 ? 'text-emerald-600 dark:text-emerald-400' : undefined,
    },
    {
      label: 'Active CPU usage',
      value: summary?.totalCpuPct !== null && summary?.totalCpuPct !== undefined ? `${summary.totalCpuPct.toFixed(1)}%` : '—',
      detail: `${summary?.hostCpuCount ?? '—'} host vCPU available`,
    },
    {
      label: 'Active RAM usage',
      value: `${(summary?.totalRamMb ?? 0).toFixed(1)} MB`,
      detail: `${summary ? Math.round(summary.hostFreeMemoryMb).toLocaleString() : '—'} MB host free`,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Page header & primary action strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Dashboard
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Real-time control plane for your deployed backend services and host resources.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNewProject('zip')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            <span>Upload ZIP</span>
          </button>
          <button
            type="button"
            onClick={() => onNewProject('github')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <GitBranch className="w-4 h-4" aria-hidden="true" />
            <span>Import GitHub</span>
          </button>
        </div>
      </div>

      {/* Primary KPI row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statItems.map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-2"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {item.label}
            </div>
            <div
              className={`text-2xl font-semibold tracking-tight font-mono tabular-nums ${
                item.tone ?? 'text-slate-900 dark:text-slate-50'
              }`}
            >
              {item.value}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {item.detail}
            </div>
          </div>
        ))}
      </div>

      {/* Secondary live metrics row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm border-y border-slate-200 dark:border-slate-800 py-4">
        <div className="flex items-center justify-between md:justify-start md:gap-4">
          <span className="text-slate-500 dark:text-slate-400">Workspace storage</span>
          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
            {(summary?.totalStorageMb ?? 0).toFixed(2)} MB
          </span>
        </div>
        <div className="flex items-center justify-between md:justify-start md:gap-4">
          <span className="text-slate-500 dark:text-slate-400">Traffic (live proxy)</span>
          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
            {summary?.totalRequestsPerMin ?? 0} req/min
          </span>
        </div>
        <div className="flex items-center justify-between md:justify-start md:gap-4">
          <span className="text-slate-500 dark:text-slate-400">Avg. running uptime</span>
          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
            {summary && summary.avgUptimeSeconds > 0
              ? formatUptime(new Date(Date.now() - summary.avgUptimeSeconds * 1000).toISOString())
              : '—'}
          </span>
        </div>
      </div>

      {/* Servers section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Your backend servers
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy !== null || projects.length === 0}
              onClick={handleStartAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{bulkBusy === 'start' ? 'Starting...' : 'Start all'}</span>
            </button>
            <button
              type="button"
              disabled={bulkBusy !== null || projects.length === 0}
              onClick={handleStopAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{bulkBusy === 'stop' ? 'Stopping...' : 'Stop all'}</span>
            </button>
          </div>
        </div>

        {projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] p-10 text-center space-y-3">
            <h3 className="text-base font-medium text-slate-900 dark:text-slate-100">
              No backend projects yet
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Create your first backend from a runnable Node.js or Python starter template, upload a ZIP project, or inspect a GitHub repository.
            </p>
            <button
              type="button"
              onClick={() => onNewProject('template')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Create first project</span>
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">Project</th>
                    <th className="py-3 px-4">Runtime</th>
                    <th className="py-3 px-4">Mode</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Last restart</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {projects.map((project) => {
                    const isActive =
                      project.status === 'running' ||
                      project.status === 'starting' ||
                      project.status === 'warning';
                    const isBusy = rowBusyId === project.id;
                    return (
                      <tr
                        key={project.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => onOpenProject(project.id, 'overview')}
                            className="text-left group cursor-pointer"
                          >
                            <div className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 flex items-center gap-1">
                              <span>{project.name}</span>
                              <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                              {project.description || `${project.source.fileCount} files`}
                            </div>
                          </button>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {project.config.language === 'python' ? 'Python' : 'Node.js'}
                          <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                          {getFrameworkLabel(project.config.framework)}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {getHostingModeLabel(project.hostingMode)}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusText status={project.status} />
                        </td>
                        <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatRelativeTime(project.lastRestartAt)}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenProject(project.id, 'logs')}
                              aria-label={`View logs for ${project.name}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Logs</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRowAction(project)}
                              aria-label={`${isActive ? 'Stop' : 'Deploy'} ${project.name}`}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-60 cursor-pointer ${
                                isActive
                                  ? 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  : 'bg-blue-600 hover:bg-blue-700 text-white'
                              }`}
                            >
                              {isActive ? (
                                <>
                                  <Square className="w-3 h-3" aria-hidden="true" />
                                  <span>{isBusy ? 'Stopping' : 'Stop'}</span>
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3" aria-hidden="true" />
                                  <span>{isBusy ? 'Starting' : 'Deploy'}</span>
                                </>
                              )}
                            </button>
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
      </section>

      {/* Honest Host Capabilities & Execution Boundary */}
      {capabilities && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Execution environment
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {capabilities.executionBackend}
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>Node {capabilities.nodeVersion}</span>
              <span aria-hidden="true">·</span>
              <span>{capabilities.pythonVersion || 'Python unavailable'}</span>
              <span aria-hidden="true">·</span>
              <span>Docker: {capabilities.dockerAvailable ? 'Available' : 'Not installed'}</span>
            </div>
          </div>
          <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed list-disc pl-4">
            {capabilities.limitations.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
