import { useEffect, useState, type FormEvent } from 'react';
import { Copy, Download, LogOut, Moon, Shield, Sun, TrendingUp } from 'lucide-react';
import { api } from '../services/api';
import type { BlueprintDoc, HostingPlan, UserProfile } from '../types/pocket';

interface ProfileViewProps {
  user: UserProfile;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenAdmin: () => void;
  onOpenExness?: () => void;
  onLogout: () => Promise<void>;
}

export function ProfileView({
  user,
  isDark,
  onToggleTheme,
  onOpenAdmin,
  onOpenExness,
  onLogout,
}: ProfileViewProps) {
  const [plans, setPlans] = useState<HostingPlan[]>([]);
  const [blueprints, setBlueprints] = useState<BlueprintDoc[]>([]);
  const [activeBlueprint, setActiveBlueprint] = useState<BlueprintDoc | null>(null);
  const [avatarError, setAvatarError] = useState(false);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  // GitHub PAT connection
  const [ghStatus, setGhStatus] = useState<{ connected: boolean; username: string | null }>({
    connected: false,
    username: null,
  });
  const [ghUser, setGhUser] = useState('');
  const [ghToken, setGhToken] = useState('');
  const [ghMsg, setGhMsg] = useState<string | null>(null);

  useEffect(() => {
    api.getPlans().then(setPlans).catch(() => {});
    api.getBlueprints().then((docs) => {
      setBlueprints(docs);
      if (docs.length > 0) setActiveBlueprint(docs[0]);
    }).catch(() => {});
    api.getGitHubStatus().then(setGhStatus).catch(() => {});
  }, []);

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwErr(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setPwMsg('Password updated successfully.');
    } catch (err: any) {
      setPwErr(err?.message || 'Could not update password.');
    }
  };

  const handleGitHubConnect = async (e: FormEvent) => {
    e.preventDefault();
    setGhMsg(null);
    try {
      const res = await api.connectGitHub(ghUser, ghToken);
      setGhStatus({ connected: true, username: res.username });
      setGhToken('');
      setGhMsg(`Connected as @${res.username}. Token encrypted at rest.`);
    } catch (err: any) {
      setGhMsg(err?.message || 'Connection failed.');
    }
  };

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {!avatarError ? (
            <img
              src="/src/assets/images/developer_avatar_1798194935922.jpg"
              alt={user.displayName}
              referrerPolicy="no-referrer"
              onError={() => setAvatarError(true)}
              className="w-14 h-14 rounded-full object-cover border border-slate-300 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-full bg-blue-600/20 text-blue-600 dark:text-blue-300 flex items-center justify-center font-semibold text-lg shrink-0">
              {user.displayName.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {user.displayName}
            </h1>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 mt-0.5">
              <span>{user.email}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{user.plan} plan</span>
              {user.isSandbox && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Sandbox session</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
          </button>
          {onOpenExness && (
            <button
              type="button"
              onClick={onOpenExness}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Exness API</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Admin console</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-300 dark:border-red-900/70 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {/* Security & GitHub row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Account password
          </h2>
          {user.isSandbox ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              You are exploring inside a temporary isolated sandbox workspace. Register an email account on the sign-in screen to enable password management.
            </p>
          ) : (
            <form onSubmit={handlePasswordChange} className="space-y-3">
              {pwErr && <p className="text-xs text-red-600 dark:text-red-400">{pwErr}</p>}
              {pwMsg && <p className="text-xs text-emerald-600 dark:text-emerald-400">{pwMsg}</p>}
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                aria-label="Current password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (8+ chars)"
                aria-label="New password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                Update password
              </button>
            </form>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              GitHub connection
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {ghStatus.connected ? `Connected · @${ghStatus.username}` : 'Not connected'}
            </span>
          </div>
          <form onSubmit={handleGitHubConnect} className="space-y-3">
            {ghMsg && <p className="text-xs text-slate-600 dark:text-slate-300">{ghMsg}</p>}
            <input
              type="text"
              required
              value={ghUser}
              onChange={(e) => setGhUser(e.target.value)}
              placeholder="GitHub username"
              aria-label="GitHub username"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />
            <input
              type="password"
              required
              value={ghToken}
              onChange={(e) => setGhToken(e.target.value)}
              placeholder="Personal access token (encrypted at rest)"
              aria-label="GitHub personal access token"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
            >
              Save GitHub token
            </button>
          </form>
        </section>
      </div>

      {/* Resource plans comparison */}
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Hosting resource plans
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Resource limits are enforced server-side. Cloud compute requires connecting your own Docker/VPS provider.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {plans.map((plan) => (
            <div
              key={plan.id}
              className={`rounded-xl border p-6 space-y-4 bg-white dark:bg-[#0F172A] ${
                user.plan === plan.id
                  ? 'border-blue-500'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    {plan.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{plan.audience}</p>
                </div>
                <div className="text-right">
                  <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
                    {plan.monthlyPriceUsd === 0 ? '$0' : `$${plan.monthlyPriceUsd}`}
                  </div>
                  <div className="text-[11px] text-slate-500">per month</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-y-2 text-xs border-y border-slate-100 dark:border-slate-800 py-3 font-mono tabular-nums">
                <span className="text-slate-500">Max projects</span>
                <span className="text-right text-slate-900 dark:text-slate-100">{plan.maxProjects}</span>
                <span className="text-slate-500">RAM / server</span>
                <span className="text-right text-slate-900 dark:text-slate-100">{plan.maxMemoryMb} MB</span>
                <span className="text-slate-500">CPU / server</span>
                <span className="text-right text-slate-900 dark:text-slate-100">{plan.maxCpuPct}%</span>
                <span className="text-slate-500">Storage quota</span>
                <span className="text-right text-slate-900 dark:text-slate-100">{plan.maxStorageMb} MB</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{plan.uptimeNote}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Monorepo Blueprints: Android Kotlin + FastAPI + Docker + Postgres + Security */}
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Monorepo architecture blueprints
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inspect and download production configuration files for Android Kotlin, FastAPI control plane, Docker Compose, PostgreSQL, and security rules.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
            {blueprints.map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => setActiveBlueprint(doc)}
                className={`w-full text-left p-4 transition-colors cursor-pointer ${
                  activeBlueprint?.id === doc.id
                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="text-xs font-medium text-slate-900 dark:text-slate-100">{doc.title}</div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1 truncate">
                  {doc.path}
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8 flex flex-col">
            {activeBlueprint && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                  <div className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                    {activeBlueprint.path}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(activeBlueprint.content)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile(
                          activeBlueprint.path.split('/').pop() || `${activeBlueprint.id}.txt`,
                          activeBlueprint.content
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-blue-600 text-white text-xs cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" /> Download
                    </button>
                  </div>
                </div>
                <pre className="flex-1 bg-[#090E1A] text-slate-200 font-mono text-xs p-4 overflow-auto max-h-96 log-scroll leading-relaxed">
                  {activeBlueprint.content}
                </pre>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
