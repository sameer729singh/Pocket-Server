import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Play,
  Plus,
  RotateCw,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import { api } from '../services/api';
import type {
  ApiTestResult,
  Deployment,
  EnvVarMeta,
  LogEntry,
  Project,
  RestartPolicy,
  UserProfile,
} from '../types/pocket';
import {
  formatRelativeTime,
  formatUptime,
  getFrameworkLabel,
  getHostingModeLabel,
} from '../utils/projectDetector';
import { StatusText } from './StatusText';

interface ProjectDetailViewProps {
  projectId: string;
  initialTab?: 'overview' | 'logs' | 'api' | 'env';
  user: UserProfile;
  onBack: () => void;
  onDeleted: () => void;
  onProjectUpdated: () => void;
}

export function ProjectDetailView({
  projectId,
  initialTab = 'overview',
  user,
  onBack,
  onDeleted,
  onProjectUpdated,
}: ProjectDetailViewProps) {
  const [tab, setTab] = useState<'overview' | 'logs' | 'api' | 'env'>(initialTab);
  const [project, setProject] = useState<Project | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [envVars, setEnvVars] = useState<EnvVarMeta[]>([]);
  const [storageMb, setStorageMb] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Settings form
  const [startupCommand, setStartupCommand] = useState('');
  const [healthCheckPath, setHealthCheckPath] = useState('/health');
  const [restartPolicy, setRestartPolicy] = useState<RestartPolicy>('on-failure');

  // Logs state
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logSearch, setLogSearch] = useState('');
  const [logLevel, setLogLevel] = useState<'all' | LogEntry['level']>('all');
  const [streamStatus, setStreamStatus] = useState<'idle' | 'connected' | 'error'>('idle');
  const logEndRef = useRef<HTMLDivElement | null>(null);

  // API tester state
  const [apiMethod, setApiMethod] = useState<'GET' | 'POST' | 'PUT' | 'DELETE'>('GET');
  const [apiPath, setApiPath] = useState('/health');
  const [apiBody, setApiBody] = useState('');
  const [apiResult, setApiResult] = useState<ApiTestResult | null>(null);

  // Env vars state
  const [envKey, setEnvKey] = useState('');
  const [envValue, setEnvValue] = useState('');
  const [envScope, setEnvScope] = useState<'production' | 'staging' | 'development'>('production');
  const [revealedMap, setRevealedMap] = useState<Record<string, string>>({});
  const [revealPrompt, setRevealPrompt] = useState<{ key: string; environment: 'production' | 'staging' | 'development' } | null>(null);
  const [revealPassword, setRevealPassword] = useState('');

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  const loadDetail = useCallback(async () => {
    try {
      const res = await api.getProjectDetail(projectId);
      setProject(res.project);
      setDeployments(res.deployments);
      setEnvVars(res.envVars);
      setStorageMb(res.storageMb);
      setStartupCommand(res.project.config.startupCommand);
      setHealthCheckPath(res.project.config.healthCheckPath);
      setRestartPolicy(res.project.config.restartPolicy);
      setError(null);
    } catch (err: any) {
      setError(err?.message || 'Could not load project details.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setLoading(true);
    void loadDetail();
    const interval = setInterval(() => void loadDetail(), 4000);
    return () => clearInterval(interval);
  }, [loadDetail]);

  const activeDep = useMemo(() => {
    if (!project) return null;
    if (project.activeDeploymentId) {
      const match = deployments.find((d) => d.id === project.activeDeploymentId);
      if (match) return match;
    }
    return deployments[0] ?? null;
  }, [project, deployments]);

  // Live SSE log stream whenever viewing logs tab (or whenever active deployment changes)
  useEffect(() => {
    if (!activeDep) {
      setLogs([]);
      setStreamStatus('idle');
      return;
    }
    setStreamStatus('connected');
    const controller = api.streamLogs(
      activeDep.id,
      (snapshot) => {
        setLogs(snapshot);
        setStreamStatus('connected');
      },
      (entry) => {
        setLogs((prev) => [...prev.slice(-399), entry]);
      },
      () => {
        setStreamStatus('error');
      }
    );
    return () => {
      controller.abort();
    };
  }, [activeDep?.id]);

  useEffect(() => {
    if (tab === 'logs') {
      logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs.length, tab]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (logLevel !== 'all' && l.level !== logLevel) return false;
      if (!q) return true;
      return l.message.toLowerCase().includes(q) || l.level.toLowerCase().includes(q);
    });
  }, [logs, logSearch, logLevel]);

  const handleLifecycle = async (action: 'deploy' | 'start' | 'stop' | 'restart') => {
    if (!project) return;
    setBusy(action);
    setError(null);
    try {
      if (action === 'deploy') await api.deployProject(project.id);
      else if (action === 'start' && activeDep) await api.startDeployment(activeDep.id);
      else if (action === 'stop' && activeDep) await api.stopDeployment(activeDep.id);
      else if (action === 'restart' && activeDep) await api.restartDeployment(activeDep.id);
      await loadDetail();
      onProjectUpdated();
      flash(
        action === 'stop'
          ? 'Stop signal sent.'
          : action === 'restart'
            ? 'Server restart triggered.'
            : 'Deployment started.'
      );
    } catch (err: any) {
      setError(err?.message || `Action "${action}" failed.`);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setBusy('settings');
    try {
      await api.updateProject(project.id, {
        config: {
          startupCommand,
          healthCheckPath,
          restartPolicy,
        },
      });
      await loadDetail();
      flash('Server configuration saved.');
    } catch (err: any) {
      setError(err?.message || 'Could not save settings.');
    } finally {
      setBusy(null);
    }
  };

  const handleTestApi = async (overridePath?: string) => {
    if (!project) return;
    setBusy('test');
    setError(null);
    try {
      const targetPath = overridePath ?? apiPath;
      const res = await api.testApi(project.id, apiMethod, targetPath, apiBody || undefined);
      setApiResult(res);
      if (targetPath === '/api/crash-test') {
        flash('Crash test sent — check Logs tab to watch auto-recovery.');
      }
    } catch (err: any) {
      setError(err?.message || 'API test failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(`${label} copied.`);
    } catch {
      flash('Copy failed — select text manually.');
    }
  };

  const handleDownloadLogs = () => {
    const content = logs
      .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    const blob = new Blob([content || 'No logs recorded yet.\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project?.name || 'pocket-server'}-logs.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddEnv = async (e: FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setBusy('env');
    setError(null);
    try {
      const updated = await api.upsertEnvVar(project.id, envKey, envValue, envScope);
      setEnvVars(updated);
      setEnvKey('');
      setEnvValue('');
      flash('Encrypted environment variable saved.');
    } catch (err: any) {
      setError(err?.message || 'Could not save variable.');
    } finally {
      setBusy(null);
    }
  };

  const handleRevealEnv = async (
    key: string,
    environment: 'production' | 'staging' | 'development',
    password = ''
  ) => {
    if (!project) return;
    const mapKey = `${environment}:${key}`;
    if (revealedMap[mapKey] !== undefined) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[mapKey];
        return next;
      });
      return;
    }
    if (!user.isSandbox && !password) {
      setRevealPrompt({ key, environment });
      setRevealPassword('');
      return;
    }
    try {
      const res = await api.revealEnvVar(project.id, key, environment, password);
      setRevealedMap((prev) => ({ ...prev, [mapKey]: res.value }));
      setRevealPrompt(null);
      setRevealPassword('');
    } catch (err: any) {
      setError(err?.message || 'Could not reveal variable.');
    }
  };

  if (loading && !project) {
    return <div className="h-72 rounded-xl bg-slate-200 dark:bg-slate-800/60 animate-pulse" />;
  }

  if (!project) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back to projects
        </button>
        <div className="rounded-xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-6 text-sm text-red-700 dark:text-red-300">
          {error || 'Project not found.'}
        </div>
      </div>
    );
  }

  const isRunningOrPending =
    project.status === 'running' || project.status === 'starting' || project.status === 'warning';

  const baseUrl = activeDep?.publicUrl || `${window.location.origin}/proxy/${project.id}`;
  const healthUrl = `${baseUrl}${project.config.healthCheckPath.startsWith('/') ? '' : '/'}${project.config.healthCheckPath}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 self-start cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>All projects</span>
        </button>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                {project.name}
              </h1>
              <StatusText status={project.status} size="md" />
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>{project.config.language === 'python' ? 'Python' : 'Node.js'}</span>
              <span aria-hidden="true">·</span>
              <span>{getFrameworkLabel(project.config.framework)}</span>
              <span aria-hidden="true">·</span>
              <span>{getHostingModeLabel(project.hostingMode)}</span>
              {activeDep?.assignedPort && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">port {activeDep.assignedPort}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isRunningOrPending ? (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => handleLifecycle('stop')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Stop server</span>
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => handleLifecycle('restart')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Restart</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleLifecycle('deploy')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{busy === 'deploy' ? 'Deploying...' : 'Deploy server'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => handleLifecycle('deploy')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <span>Redeploy</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              aria-label={`Delete ${project.name}`}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-300 dark:border-red-900/70 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      </div>

      {toast && (
        <div role="status" className="rounded-lg border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {toast}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Segmented tabs */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(
          [
            { id: 'overview', label: 'Controls & Settings' },
            { id: 'logs', label: 'Terminal Logs' },
            { id: 'api', label: 'API & Tester' },
            { id: 'env', label: `Environment (${envVars.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW & SETTINGS */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Uptime</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                  {project.status === 'running' && activeDep?.startedAt
                    ? formatUptime(activeDep.startedAt)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Health</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                  {activeDep?.lastHealthStatus ? `HTTP ${activeDep.lastHealthStatus}` : '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Restarts</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                  {activeDep?.restartCount ?? 0} / {project.config.maxRetries}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Storage</div>
                <div className="mt-1 font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100">
                  {storageMb.toFixed(2)} MB
                </div>
              </div>
            </div>

            <form
              onSubmit={handleSaveSettings}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4"
            >
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Runtime configuration
              </h2>
              <div className="space-y-1.5">
                <label htmlFor="cfg-start" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Startup command
                </label>
                <input
                  id="cfg-start"
                  type="text"
                  value={startupCommand}
                  onChange={(e) => setStartupCommand(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="cfg-health" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Health check path
                  </label>
                  <input
                    id="cfg-health"
                    type="text"
                    value={healthCheckPath}
                    onChange={(e) => setHealthCheckPath(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="cfg-policy" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Auto-restart policy
                  </label>
                  <select
                    id="cfg-policy"
                    value={restartPolicy}
                    onChange={(e) => setRestartPolicy(e.target.value as RestartPolicy)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="on-failure">Restart on failure</option>
                    <option value="always">Always restart</option>
                    <option value="never">Never restart</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {project.source.type === 'template' && project.status === 'running' ? (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => handleTestApi('/api/crash-test')}
                    className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                  >
                    Trigger crash recovery test
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  disabled={busy === 'settings'}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  {busy === 'settings' ? 'Saving...' : 'Save settings'}
                </button>
              </div>
            </form>
          </div>

          <div className="lg:col-span-5 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Deployment history
              </h2>
              {deployments.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No deployments yet. Click Deploy server to start your first run.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {deployments.slice(0, 6).map((d) => (
                    <li key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          v{d.version} · {d.id}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">
                          {formatRelativeTime(d.createdAt)}
                        </div>
                      </div>
                      <StatusText status={d.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {activeDep?.lastError && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 p-5 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                <div className="font-semibold">Latest runtime message</div>
                <p className="leading-relaxed">{activeDep.lastError}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LIVE TERMINAL LOGS */}
      {tab === 'logs' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter logs..."
                aria-label="Filter terminal logs"
                className="flex-1 min-w-[160px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              />
              <select
                value={logLevel}
                onChange={(e) => setLogLevel(e.target.value as 'all' | LogEntry['level'])}
                aria-label="Filter log severity"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-3 pr-7 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all">All levels</option>
                <option value="info">Info</option>
                <option value="build">Build</option>
                <option value="health">Health</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
                <option value="system">System</option>
              </select>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                {streamStatus === 'connected'
                  ? 'Live stream'
                  : streamStatus === 'error'
                    ? 'Disconnected'
                    : 'Waiting'}
              </span>
              <button
                type="button"
                onClick={handleDownloadLogs}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download</span>
              </button>
              <button
                type="button"
                disabled={!activeDep}
                onClick={async () => {
                  if (!activeDep) return;
                  await api.clearLogs(activeDep.id);
                  setLogs([]);
                }}
                className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="bg-[#090E1A] text-slate-200 font-mono text-xs leading-relaxed p-4 h-[420px] overflow-y-auto log-scroll">
            {filteredLogs.length === 0 ? (
              <div className="text-slate-500 py-8 text-center">
                {activeDep
                  ? 'No log entries match your filter yet.'
                  : 'Deploy this project to stream live build, startup, health check, and runtime logs.'}
              </div>
            ) : (
              filteredLogs.map((l) => {
                const time = new Date(l.timestamp).toLocaleTimeString([], {
                  hour12: false,
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                });
                const levelColor =
                  l.level === 'error'
                    ? 'text-red-400'
                    : l.level === 'warn'
                      ? 'text-amber-400'
                      : l.level === 'health'
                        ? 'text-emerald-400'
                        : l.level === 'build' || l.level === 'system'
                          ? 'text-blue-400'
                          : 'text-slate-400';
                return (
                  <div key={l.id} className="flex gap-3 py-0.5 break-all">
                    <span className="text-slate-500 shrink-0 tabular-nums">[{time}]</span>
                    <span className={`${levelColor} shrink-0 uppercase w-12`}>{l.level}</span>
                    <span className="text-slate-200">{l.message}</span>
                  </div>
                );
              })
            )}
            <div ref={logEndRef} />
          </div>
        </div>
      )}

      {/* TAB 3: API INFORMATION & LIVE TESTER */}
      {tab === 'api' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              API endpoints
            </h2>
            <div className="space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Gateway base URL</div>
                  <div className="font-mono text-slate-900 dark:text-slate-100 break-all mt-0.5">{baseUrl}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(baseUrl, 'Base URL')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                  </button>
                  <a
                    href={baseUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Open
                  </a>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Health check URL</div>
                  <div className="font-mono text-slate-900 dark:text-slate-100 break-all mt-0.5">{healthUrl}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(healthUrl, 'Health URL')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 self-start sm:self-auto cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live API tester
            </h2>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={apiMethod}
                onChange={(e) => setApiMethod(e.target.value as 'GET' | 'POST' | 'PUT' | 'DELETE')}
                aria-label="HTTP method"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PUT">PUT</option>
                <option value="DELETE">DELETE</option>
              </select>
              <input
                type="text"
                value={apiPath}
                onChange={(e) => setApiPath(e.target.value)}
                placeholder="/health"
                aria-label="Request path"
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                disabled={busy === 'test'}
                onClick={() => handleTestApi()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{busy === 'test' ? 'Sending...' : 'Test API'}</span>
              </button>
            </div>

            {apiMethod !== 'GET' && apiMethod !== 'DELETE' && (
              <textarea
                rows={3}
                value={apiBody}
                onChange={(e) => setApiBody(e.target.value)}
                placeholder='{"hello":"pocket-server"}'
                aria-label="JSON request body"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            )}

            {apiResult && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-[#090E1A] text-slate-200 p-4 space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between gap-2 text-slate-400">
                  <span
                    className={
                      apiResult.statusCode >= 200 && apiResult.statusCode < 300
                        ? 'text-emerald-400 font-semibold'
                        : 'text-red-400 font-semibold'
                    }
                  >
                    HTTP {apiResult.statusCode} {apiResult.statusText}
                  </span>
                  <span className="tabular-nums">{apiResult.latencyMs} ms</span>
                </div>
                <pre className="overflow-x-auto max-h-72 text-slate-200 whitespace-pre-wrap break-all">
                  {apiResult.body}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ENCRYPTED ENVIRONMENT VARIABLES */}
      {tab === 'env' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddEnv}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Add encrypted variable
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">AES-256-GCM at rest</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={envKey}
                onChange={(e) => setEnvKey(e.target.value.toUpperCase())}
                placeholder="API_TOKEN"
                aria-label="Variable key"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <input
                type="password"
                required
                value={envValue}
                onChange={(e) => setEnvValue(e.target.value)}
                placeholder="Secret value"
                aria-label="Variable value"
                className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <select
                value={envScope}
                onChange={(e) => setEnvScope(e.target.value as 'production' | 'staging' | 'development')}
                aria-label="Environment scope"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="production">Production</option>
                <option value="staging">Staging</option>
                <option value="development">Development</option>
              </select>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy === 'env'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save variable</span>
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {envVars.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No environment variables configured yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {envVars.map((v) => {
                  const mapKey = `${v.environment}:${v.key}`;
                  const revealed = revealedMap[mapKey];
                  return (
                    <li key={mapKey} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {v.key}
                          <span className="ml-2 text-slate-500 dark:text-slate-400 font-sans font-normal">
                            · {v.environment}
                          </span>
                        </div>
                        <div className="font-mono text-slate-500 dark:text-slate-400 mt-0.5 break-all">
                          {revealed !== undefined ? revealed : '••••••••••••'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRevealEnv(v.key, v.environment)}
                          aria-label={`${revealed !== undefined ? 'Hide' : 'Reveal'} ${v.key}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {revealed !== undefined ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" /> Hide
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" /> Reveal
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await api.deleteEnvVar(project.id, v.key, v.environment);
                            setEnvVars(res.items);
                            flash(`${v.key} removed.`);
                          }}
                          aria-label={`Delete ${v.key}`}
                          className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Password confirmation for revealing secrets on non-sandbox accounts */}
      {revealPrompt && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await handleRevealEnv(revealPrompt.key, revealPrompt.environment, revealPassword);
            }}
            className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Confirm password to reveal {revealPrompt.key}
            </h3>
            <input
              type="password"
              required
              value={revealPassword}
              onChange={(e) => setRevealPassword(e.target.value)}
              placeholder="Account password"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevealPrompt(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium cursor-pointer"
              >
                Reveal value
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm delete dialog */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              Delete {project.name}?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              This stops the running server and deletes all workspace files, logs, and encrypted secrets.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteProject(project.id);
                  onDeleted();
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
