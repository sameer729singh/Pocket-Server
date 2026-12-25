import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  FolderKanban,
  LayoutDashboard,
  Moon,
  Plus,
  Rocket,
  Server,
  Shield,
  Sun,
  TrendingUp,
  User,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { CreateProjectModal } from './components/CreateProjectModal';
import { DashboardView } from './components/DashboardView';
import { DeploymentsView } from './components/DeploymentsView';
import { ExnessView } from './components/ExnessView';
import { MonitoringView } from './components/MonitoringView';
import { ProfileView } from './components/ProfileView';
import { ProjectDetailView } from './components/ProjectDetailView';
import { ProjectsView } from './components/ProjectsView';
import { AdminView } from './components/AdminView';
import {
  api,
  setAuthToken,
  type EnrichedDeployment,
  type EnrichedProject,
} from './services/api';
import type { DashboardSummary, SystemCapabilities, UserProfile } from './types/pocket';

type NavView = 'dashboard' | 'projects' | 'deployments' | 'monitoring' | 'exness' | 'profile' | 'admin';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isDark, setIsDark] = useState(true);
  const [nav, setNav] = useState<NavView>('dashboard');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [selectedProjectTab, setSelectedProjectTab] = useState<'overview' | 'logs' | 'api' | 'env'>('overview');

  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<'template' | 'zip' | 'github'>('template');

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [projects, setProjects] = useState<EnrichedProject[]>([]);
  const [deployments, setDeployments] = useState<EnrichedDeployment[]>([]);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [loading, setLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [autostartTriggered, setAutostartTriggered] = useState(false);

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  // Support ?autostart=1 to jump directly into an isolated sandbox workspace for fast preview/testing.
  useEffect(() => {
    if (user || autostartTriggered) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      setAutostartTriggered(true);
      api
        .launchSandbox()
        .then((res) => {
          setAuthToken(res.token);
          setUser(res.user);
        })
        .catch(() => {
          // Stay on login screen if sandbox launch fails
        });
    }
  }, [user, autostartTriggered]);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [dash, projList, depList] = await Promise.all([
        api.getDashboard(),
        api.getProjects(),
        api.getDeployments(),
      ]);
      setSummary(dash.summary);
      setCapabilities(dash.capabilities);
      setProjects(projList);
      setDeployments(depList);
      setGlobalError(null);
    } catch (err: any) {
      setGlobalError(err?.message || 'Unable to sync with control plane.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void refreshAll();
    const timer = setInterval(() => void refreshAll(), 5000);
    return () => clearInterval(timer);
  }, [user, refreshAll]);

  const handleAuthenticated = (token: string, profile: UserProfile) => {
    setAuthToken(token);
    setUser(profile);
    setNav('dashboard');
    setSelectedProjectId(null);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setSummary(null);
    setProjects([]);
    setDeployments([]);
    setSelectedProjectId(null);
  };

  const openProject = (projectId: string, tab: 'overview' | 'logs' | 'api' | 'env' = 'overview') => {
    setSelectedProjectId(projectId);
    setSelectedProjectTab(tab);
    setNav('projects');
  };

  const openCreateModal = (tab: 'template' | 'zip' | 'github' = 'template') => {
    setCreateTab(tab);
    setCreateOpen(true);
  };

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
      />
    );
  }

  const navItems: Array<{ id: NavView; label: string; mobileLabel: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard },
    { id: 'projects', label: 'Projects', mobileLabel: 'Projects', icon: FolderKanban },
    { id: 'deployments', label: 'Deployments', mobileLabel: 'Deploys', icon: Rocket },
    { id: 'monitoring', label: 'Monitoring', mobileLabel: 'Metrics', icon: Activity },
    { id: 'profile', label: 'Profile', mobileLabel: 'Profile', icon: User },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:sticky md:top-0 md:h-screen md:w-60 lg:w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A]">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
          <Server className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
          <span className="text-base font-semibold tracking-tight whitespace-nowrap">Pocket Server</span>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setNav(item.id);
                  if (item.id !== 'projects') setSelectedProjectId(null);
                  else setSelectedProjectId(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
            <button
              type="button"
              onClick={() => {
                setNav('exness');
                setSelectedProjectId(null);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                nav === 'exness'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Exness API</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNav('admin');
                setSelectedProjectId(null);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                nav === 'admin'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Admin</span>
            </button>
          </div>
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1">
          <div className="font-medium text-slate-700 dark:text-slate-300 truncate">{user.displayName}</div>
          <div className="truncate">{user.email}</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar (clean 3-zone) */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 lg:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur-sm flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Server className="w-5 h-5 text-blue-600 dark:text-blue-400 md:hidden shrink-0" aria-hidden="true" />
            <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 md:hidden">
              Pocket Server
            </span>
            <span className="hidden md:inline text-sm text-slate-500 dark:text-slate-400 truncate capitalize">
              {selectedProjectId ? 'Projects / Server details' : nav}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => openCreateModal('template')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New project</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-10">
          {globalError && (
            <div
              role="alert"
              className="mb-6 rounded-lg border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              {globalError}
            </div>
          )}

          {nav === 'dashboard' && (
            <DashboardView
              summary={summary}
              projects={projects}
              capabilities={capabilities}
              loading={loading}
              onNewProject={openCreateModal}
              onOpenProject={openProject}
              onStartAll={async () => {
                await api.startAll();
                await refreshAll();
              }}
              onStopAll={async () => {
                await api.stopAll();
                await refreshAll();
              }}
              onQuickDeploy={async (projectId) => {
                await api.deployProject(projectId);
                await refreshAll();
              }}
              onQuickStop={async (projectId) => {
                const proj = projects.find((p) => p.id === projectId);
                if (proj?.activeDeploymentId) {
                  await api.stopDeployment(proj.activeDeploymentId);
                }
                await refreshAll();
              }}
            />
          )}

          {nav === 'projects' && !selectedProjectId && (
            <ProjectsView
              projects={projects}
              loading={loading}
              onNewProject={() => openCreateModal('template')}
              onOpenProject={openProject}
              onDeploy={async (projectId) => {
                await api.deployProject(projectId);
                await refreshAll();
              }}
              onStop={async (projectId) => {
                const proj = projects.find((p) => p.id === projectId);
                if (proj?.activeDeploymentId) {
                  await api.stopDeployment(proj.activeDeploymentId);
                }
                await refreshAll();
              }}
              onRestart={async (deploymentId) => {
                await api.restartDeployment(deploymentId);
                await refreshAll();
              }}
              onDelete={async (projectId) => {
                await api.deleteProject(projectId);
                await refreshAll();
              }}
            />
          )}

          {nav === 'projects' && selectedProjectId && (
            <ProjectDetailView
              projectId={selectedProjectId}
              initialTab={selectedProjectTab}
              user={user}
              onBack={() => {
                setSelectedProjectId(null);
                void refreshAll();
              }}
              onDeleted={() => {
                setSelectedProjectId(null);
                void refreshAll();
              }}
              onProjectUpdated={() => void refreshAll()}
            />
          )}

          {nav === 'deployments' && (
            <DeploymentsView
              deployments={deployments}
              loading={loading}
              onStart={async (id) => {
                await api.startDeployment(id);
                await refreshAll();
              }}
              onStop={async (id) => {
                await api.stopDeployment(id);
                await refreshAll();
              }}
              onRestart={async (id) => {
                await api.restartDeployment(id);
                await refreshAll();
              }}
              onOpenLogs={(projectId) => openProject(projectId, 'logs')}
            />
          )}

          {nav === 'monitoring' && (
            <MonitoringView projects={projects} isDark={isDark} />
          )}

          {nav === 'exness' && <ExnessView />}

          {nav === 'profile' && (
            <ProfileView
              user={user}
              isDark={isDark}
              onToggleTheme={() => setIsDark((d) => !d)}
              onOpenAdmin={() => setNav('admin')}
              onOpenExness={() => setNav('exness')}
              onLogout={handleLogout}
            />
          )}

          {nav === 'admin' && (
            <AdminView onUserUpdated={(updated) => setUser(updated)} />
          )}
        </main>
      </div>

      {/* Mobile 5-tab bottom navigation */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-16 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-sm grid grid-cols-5"
        aria-label="Mobile navigation"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = nav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setNav(item.id);
                setSelectedProjectId(null);
              }}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span className="whitespace-nowrap">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>

      {createOpen && (
        <CreateProjectModal
          initialTab={createTab}
          onClose={() => setCreateOpen(false)}
          onCreatedAndDeploy={async (projectId, shouldDeploy) => {
            setCreateOpen(false);
            if (shouldDeploy) {
              await api.deployProject(projectId);
            }
            await refreshAll();
            openProject(projectId, shouldDeploy ? 'logs' : 'overview');
          }}
        />
      )}
    </div>
  );
}
