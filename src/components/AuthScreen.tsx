import { useState, type FormEvent } from 'react';
import { ArrowRight, Lock, Moon, Server, Sun } from 'lucide-react';
import { api } from '../services/api';
import type { UserProfile } from '../types/pocket';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

type AuthMode = 'login' | 'register' | 'forgot';

export function AuthScreen({ onAuthenticated, isDark, onToggleTheme }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [heroError, setHeroError] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setBusy(true);
    try {
      if (mode === 'forgot') {
        const res = await api.forgotPassword(email);
        setInfoMessage(res.message);
      } else if (mode === 'register') {
        const res = await api.register(email, password, displayName);
        onAuthenticated(res.token, res.user);
      } else {
        const res = await api.login(email, password);
        onAuthenticated(res.token, res.user);
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSandbox = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.launchSandbox();
      onAuthenticated(res.token, res.user);
    } catch (err: any) {
      setError(err?.message || 'Could not start sandbox workspace.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100 grid lg:grid-cols-12">
      {/* Left visual column */}
      <div className="hidden lg:flex lg:col-span-6 relative overflow-hidden bg-[#0F172A] border-r border-slate-200 dark:border-slate-800/80 flex-col justify-between p-12">
        {!heroError ? (
          <img
            src="/src/assets/images/pocket_server_hero_1798194934863.jpg"
            alt="Minimalist matte dark navy server modules representing Pocket Server hosting infrastructure"
            referrerPolicy="no-referrer"
            onError={() => setHeroError(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-85"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#0F172A] via-[#13203A] to-[#0B1120]" />
        )}
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#0B1120]/95 via-[#0B1120]/50 to-[#0B1120]/30"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-2.5 text-white">
          <Server className="w-5 h-5 text-blue-400" aria-hidden="true" />
          <span className="text-lg font-semibold tracking-tight whitespace-nowrap">Pocket Server</span>
        </div>

        <div className="relative z-10 max-w-md space-y-4">
          <h1
            className="text-4xl font-semibold tracking-tight text-white leading-tight"
            style={{ textWrap: 'balance' }}
          >
            Your Backend. Your Server. Your Control.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Upload, deploy, and monitor Python and Node.js backend services with live terminal logs, health-checked restarts, encrypted environment variables, and honest runtime transparency.
          </p>
          <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
            <span>Node.js &amp; Python 3</span>
            <span aria-hidden="true">·</span>
            <span>Live SSE Logs</span>
            <span aria-hidden="true">·</span>
            <span>AES-256-GCM Secrets</span>
          </div>
        </div>
      </div>

      {/* Right form column */}
      <div className="lg:col-span-6 flex flex-col justify-between p-6 sm:p-10 lg:p-16">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 lg:hidden">
            <Server className="w-5 h-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span className="text-base font-semibold tracking-tight">Pocket Server</span>
          </div>
          <div className="hidden lg:block" />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>

        <div className="w-full max-w-md mx-auto py-8 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {mode === 'login'
                ? 'Sign in to Pocket Server'
                : mode === 'register'
                  ? 'Create your workspace'
                  : 'Reset account password'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {mode === 'login'
                ? 'Manage your deployed backends, logs, and environment variables.'
                : mode === 'register'
                  ? 'Includes starter Node.js and Python 3 HTTP services ready to run.'
                  : 'Check password reset delivery options for your account email.'}
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setInfoMessage(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                setInfoMessage(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Create account
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="rounded-lg border border-amber-300 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-800 dark:text-amber-200"
            >
              {infoMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Aarav Patel"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="developer@example.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {mode !== 'forgot' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('forgot');
                        setError(null);
                      }}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2.5 text-sm font-medium text-white transition-colors cursor-pointer"
            >
              <span>
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                    ? 'Sign in'
                    : mode === 'register'
                      ? 'Create account'
                      : 'Request reset link'}
              </span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            {mode === 'forgot' && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setInfoMessage(null);
                }}
                className="w-full text-center text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                Back to sign in
              </button>
            )}
          </form>

          <div className="relative py-2">
            <div className="absolute inset-0 flex items-center" aria-hidden="true">
              <div className="w-full border-t border-slate-200 dark:border-slate-800" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-slate-50 dark:bg-[#0B1120] px-3 text-slate-500">or try immediately</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSandbox}
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors cursor-pointer"
          >
            <span>Launch Sandbox Workspace</span>
          </button>

          <p className="text-xs text-slate-500 dark:text-slate-400 flex items-start gap-2 leading-relaxed">
            <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Sessions use signed bearer tokens kept only in memory. Each workspace is isolated per account on the server.
            </span>
          </p>
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-500 flex items-center justify-between">
          <span>Pocket Server</span>
          <span>Local Sandbox &amp; Cloud Control Plane</span>
        </div>
      </div>
    </div>
  );
}
