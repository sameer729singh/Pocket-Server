import { useEffect, useState, type FormEvent } from 'react';
import { GitBranch, Upload, X } from 'lucide-react';
import { api, type TemplateMeta } from '../services/api';
import type {
  DetectedProjectConfig,
  FrameworkType,
  HostingMode,
  ProgrammingLanguage,
  RestartPolicy,
} from '../types/pocket';
import { formatBytes, getFrameworkLabel } from '../utils/projectDetector';

interface CreateProjectModalProps {
  initialTab?: 'template' | 'zip' | 'github';
  onClose: () => void;
  onCreatedAndDeploy: (projectId: string, shouldDeploy: boolean) => Promise<void>;
}

export function CreateProjectModal({
  initialTab = 'template',
  onClose,
  onCreatedAndDeploy,
}: CreateProjectModalProps) {
  const [sourceTab, setSourceTab] = useState<'template' | 'zip' | 'github'>(initialTab);
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('node-api-starter');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [hostingMode, setHostingMode] = useState<HostingMode>('sandbox');
  const [language, setLanguage] = useState<ProgrammingLanguage>('node');
  const [framework, setFramework] = useState<FrameworkType>('node-http');
  const [rootDirectory, setRootDirectory] = useState('.');
  const [installCommand, setInstallCommand] = useState('');
  const [startupCommand, setStartupCommand] = useState('node server.js');
  const [port, setPort] = useState(3000);
  const [healthCheckPath, setHealthCheckPath] = useState('/health');
  const [restartPolicy, setRestartPolicy] = useState<RestartPolicy>('on-failure');
  const [deployImmediately, setDeployImmediately] = useState(true);

  // ZIP upload state
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [zipInspection, setZipInspection] = useState<{
    filename: string;
    fileCount: number;
    totalBytes: number;
    detected: DetectedProjectConfig;
  } | null>(null);

  // GitHub state
  const [githubRepo, setGithubRepo] = useState('');
  const [githubBranch, setGithubBranch] = useState('');
  const [githubNotes, setGithubNotes] = useState<string[]>([]);

  const [busy, setBusy] = useState(false);
  const [inspectBusy, setInspectBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getTemplates()
      .then((list) => {
        setTemplates(list);
      })
      .catch(() => {
        // Non-blocking
      });
  }, []);

  const applyTemplate = (tpl: TemplateMeta) => {
    setSelectedTemplateId(tpl.id);
    setLanguage(tpl.language);
    setFramework(tpl.framework as FrameworkType);
    setStartupCommand(tpl.startupCommand);
    setInstallCommand(tpl.installCommand);
    setPort(tpl.defaultPort);
    setHealthCheckPath(tpl.healthCheckPath);
    setHostingMode(tpl.runnableLocally ? 'sandbox' : 'cloud-blueprint');
    if (!name.trim()) {
      setName(tpl.id.replace(/-starter|-blueprint/, ''));
    }
    setDescription(tpl.description);
  };

  const handleInspectZip = async (file: File) => {
    setError(null);
    setZipFile(file);
    setInspectBusy(true);
    try {
      const res = await api.inspectZip(file);
      setZipInspection(res);
      setLanguage(res.detected.language);
      setFramework(res.detected.framework);
      setRootDirectory(res.detected.rootDirectory);
      setInstallCommand(res.detected.installCommand);
      setStartupCommand(res.detected.startupCommand);
      setPort(res.detected.defaultPort);
      setHealthCheckPath(res.detected.healthCheckPath);
      if (!name.trim()) {
        setName(file.name.replace(/\.zip$/i, '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40));
      }
    } catch (err: any) {
      setError(err?.message || 'Could not inspect ZIP file.');
      setZipInspection(null);
    } finally {
      setInspectBusy(false);
    }
  };

  const handleInspectGitHub = async () => {
    if (!githubRepo.trim()) {
      setError('Enter a GitHub repository such as owner/repo.');
      return;
    }
    setError(null);
    setInspectBusy(true);
    setGithubNotes([]);
    try {
      const res = await api.inspectGitHubRepo(githubRepo.trim(), githubBranch.trim() || undefined);
      setGithubRepo(res.fullName);
      setGithubBranch(res.branch);
      setLanguage(res.detected.language);
      setFramework(res.detected.framework);
      setRootDirectory(res.detected.rootDirectory);
      setInstallCommand(res.detected.installCommand);
      setStartupCommand(res.detected.startupCommand);
      setPort(res.detected.defaultPort);
      setHealthCheckPath(res.detected.healthCheckPath);
      setHostingMode('cloud-blueprint');
      setGithubNotes([
        `Detected ${res.rootFiles.length} root entries on branch "${res.branch}".`,
        ...res.detected.notes,
        'Repository cloning runs on your connected Docker cloud host.',
      ]);
      if (!name.trim()) {
        setName(res.fullName.split('/')[1] || 'github-service');
      }
      if (res.description) setDescription(res.description);
    } catch (err: any) {
      setError(err?.message || 'GitHub inspection failed.');
    } finally {
      setInspectBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError('Project name must be at least 2 characters.');
      return;
    }
    if (sourceTab === 'zip' && !zipFile) {
      setError('Choose a .zip project archive to upload.');
      return;
    }
    setBusy(true);
    try {
      const project = await api.createProject({
        name: name.trim(),
        description: description.trim(),
        hostingMode,
        language,
        framework,
        rootDirectory,
        installCommand,
        startupCommand,
        port,
        healthCheckPath,
        restartPolicy,
        sourceType: sourceTab,
        templateId: sourceTab === 'template' ? selectedTemplateId : undefined,
        githubRepo: sourceTab === 'github' ? githubRepo.trim() : undefined,
        githubBranch: sourceTab === 'github' ? githubBranch.trim() || 'main' : undefined,
      });

      if (sourceTab === 'zip' && zipFile) {
        await api.uploadProjectZip(project.id, zipFile);
      }

      await onCreatedAndDeploy(project.id, deployImmediately && hostingMode === 'sandbox');
    } catch (err: any) {
      setError(err?.message || 'Could not create project.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-project-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
          <div>
            <h2 id="create-project-title" className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              Create backend project
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Configure your runtime, source code, and execution mode.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create project dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          {/* Source selector tabs */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'template', label: 'Starter template' },
                { id: 'zip', label: 'Upload ZIP' },
                { id: 'github', label: 'GitHub import' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSourceTab(t.id);
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  sourceTab === t.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {/* Source-specific section */}
          {sourceTab === 'template' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {templates.map((tpl) => {
                const selected = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className={`text-left rounded-lg border p-3.5 transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {tpl.name}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {tpl.runnableLocally ? 'Runs live' : 'Blueprint'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {tpl.description}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {sourceTab === 'zip' && (
            <div className="space-y-3">
              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 p-6 text-center cursor-pointer hover:border-blue-500 transition-colors">
                <Upload className="w-5 h-5 text-slate-500" aria-hidden="true" />
                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {zipFile ? zipFile.name : 'Select a .zip backend archive (max 10 MB)'}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Files are scanned for path traversal and auto-detected before extraction.
                </span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleInspectZip(file);
                  }}
                />
              </label>
              {inspectBusy && (
                <p className="text-xs text-slate-500 dark:text-slate-400">Inspecting archive contents...</p>
              )}
              {zipInspection && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 text-xs space-y-1">
                  <div className="font-medium text-slate-800 dark:text-slate-200">
                    Detected {zipInspection.detected.language === 'python' ? 'Python' : 'Node.js'} ·{' '}
                    {getFrameworkLabel(zipInspection.detected.framework)} ({zipInspection.fileCount} files ·{' '}
                    {formatBytes(zipInspection.totalBytes)})
                  </div>
                  {zipInspection.detected.notes.map((n) => (
                    <div key={n} className="text-slate-500 dark:text-slate-400">
                      {n}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {sourceTab === 'github' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label htmlFor="gh-repo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Repository (owner/repo or URL)
                  </label>
                  <input
                    id="gh-repo"
                    type="text"
                    value={githubRepo}
                    onChange={(e) => setGithubRepo(e.target.value)}
                    placeholder="fastapi/fastapi"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="gh-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Branch (optional)
                  </label>
                  <input
                    id="gh-branch"
                    type="text"
                    value={githubBranch}
                    onChange={(e) => setGithubBranch(e.target.value)}
                    placeholder="main"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={inspectBusy}
                onClick={handleInspectGitHub}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{inspectBusy ? 'Inspecting repository...' : 'Inspect repository'}</span>
              </button>
              {githubNotes.length > 0 && (
                <ul className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5 text-xs text-slate-600 dark:text-slate-400 space-y-1 list-disc pl-6">
                  {githubNotes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Core project details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="prj-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Project name
              </label>
              <input
                id="prj-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="billing-api"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="prj-mode" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Execution mode
              </label>
              <select
                id="prj-mode"
                value={hostingMode}
                onChange={(e) => setHostingMode(e.target.value as HostingMode)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="sandbox">Local Sandbox (runs live here)</option>
                <option value="phone">Phone Hosting (Android Foreground Service)</option>
                <option value="cloud-blueprint">Cloud Blueprint (requires external Docker host)</option>
              </select>
            </div>
          </div>

          {hostingMode === 'phone' && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              Phone hosting uses an Android Foreground Service with a persistent notification. Battery optimization, Wi-Fi disconnects, and carrier NAT prevent guaranteed 24/7 uptime. Use an external tunnel service for public internet access.
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label htmlFor="prj-lang" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Language
              </label>
              <select
                id="prj-lang"
                value={language}
                onChange={(e) => setLanguage(e.target.value as ProgrammingLanguage)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="node">Node.js</option>
                <option value="python">Python</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="prj-fw" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Framework
              </label>
              <select
                id="prj-fw"
                value={framework}
                onChange={(e) => setFramework(e.target.value as FrameworkType)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="node-http">Node HTTP</option>
                <option value="express">Express.js</option>
                <option value="fastify">Fastify</option>
                <option value="nestjs">NestJS</option>
                <option value="python-http">Python HTTP</option>
                <option value="fastapi">FastAPI</option>
                <option value="flask">Flask</option>
                <option value="django">Django</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="prj-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                App port
              </label>
              <input
                id="prj-port"
                type="number"
                min={1024}
                max={65535}
                value={port}
                onChange={(e) => setPort(Number(e.target.value) || 3000)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="prj-restart" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Restart policy
              </label>
              <select
                id="prj-restart"
                value={restartPolicy}
                onChange={(e) => setRestartPolicy(e.target.value as RestartPolicy)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="on-failure">On failure</option>
                <option value="always">Always</option>
                <option value="never">Never</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="prj-start" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Startup command
              </label>
              <input
                id="prj-start"
                type="text"
                required
                value={startupCommand}
                onChange={(e) => setStartupCommand(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="prj-health" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Health check path
              </label>
              <input
                id="prj-health"
                type="text"
                value={healthCheckPath}
                onChange={(e) => setHealthCheckPath(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="prj-root" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Root directory
              </label>
              <input
                id="prj-root"
                type="text"
                value={rootDirectory}
                onChange={(e) => setRootDirectory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="prj-install" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Install command (cloud builds)
              </label>
              <input
                id="prj-install"
                type="text"
                value={installCommand}
                onChange={(e) => setInstallCommand(e.target.value)}
                placeholder="pip install -r requirements.txt"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {hostingMode === 'sandbox' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={deployImmediately}
                onChange={(e) => setDeployImmediately(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              <span>Start and run health check immediately after creation</span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              {busy ? 'Creating...' : deployImmediately && hostingMode === 'sandbox' ? 'Create & deploy' : 'Create project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
