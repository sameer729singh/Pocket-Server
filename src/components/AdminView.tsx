import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Lock, Shield } from 'lucide-react';
import { api } from '../services/api';
import type { AdminOverview, HostingPlan, PlanTier, UserProfile } from '../types/pocket';
import { formatRelativeTime } from '../utils/projectDetector';

interface AdminViewProps {
  onUserUpdated: (user: UserProfile) => void;
}

export function AdminView({ onUserUpdated }: AdminViewProps) {
  const [status, setStatus] = useState<{
    isAdmin: boolean;
    envConfigured: boolean;
    claimed: boolean;
    needsFirstRunClaim: boolean;
  } | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadOverview = useCallback(async () => {
    const data = await api.getAdminOverview();
    setOverview(data);
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const st = await api.getAdminStatus();
      setStatus(st);
      if (st.isAdmin) {
        await loadOverview();
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to check admin status.');
    }
  }, [loadOverview]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleClaimOrUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = status?.needsFirstRunClaim
        ? await api.claimAdmin(passcode)
        : await api.unlockAdmin(passcode);
      setPasscode('');
      onUserUpdated(res.user);
      setNotice(status?.needsFirstRunClaim ? 'Admin passcode claimed and console unlocked.' : 'Admin console unlocked.');
      await refreshStatus();
    } catch (err: any) {
      setError(err?.message || 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePlanSave = async (tier: PlanTier, patch: Partial<HostingPlan>) => {
    try {
      await api.updatePlanLimits(tier, patch);
      await loadOverview();
      setNotice(`Updated ${tier} plan limits.`);
    } catch (err: any) {
      setError(err?.message || 'Could not update plan limits.');
    }
  };

  if (!status) {
    return <div className="h-56 rounded-xl bg-slate-200 dark:bg-slate-800/60 animate-pulse" />;
  }

  if (!status.isAdmin) {
    return (
      <div className="max-w-md mx-auto py-8 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-blue-600 dark:text-blue-400">
            <Shield className="w-5 h-5" aria-hidden="true" />
            <span className="text-sm font-medium">Protected admin access</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            {status.needsFirstRunClaim ? 'Set up admin passcode' : 'Unlock admin console'}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {status.needsFirstRunClaim
              ? 'No ADMIN_PASSCODE environment variable is configured yet. Claim the first-run admin passcode (8+ characters) to unlock platform management.'
              : 'Enter the server-configured administrator passcode to manage users, resource quotas, and error logs.'}
          </p>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleClaimOrUnlock} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Administrator passcode
            </label>
            <input
              id="admin-pass"
              type="password"
              required
              minLength={status.needsFirstRunClaim ? 8 : 1}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={status.needsFirstRunClaim ? 'Choose a strong passcode' : 'Enter passcode'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white py-2.5 text-sm font-medium cursor-pointer"
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>{busy ? 'Verifying...' : status.needsFirstRunClaim ? 'Claim admin access' : 'Unlock console'}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          Admin console
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Platform users, quota enforcement, recent runtime errors, and audit activity.
        </p>
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {overview && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4">
              <div className="text-xs text-slate-500">Registered users</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1">{overview.users.length}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4">
              <div className="text-xs text-slate-500">Total projects</div>
              <div className="text-2xl font-semibold font-mono tabular-nums mt-1">{overview.totalProjects}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4">
              <div className="text-xs text-slate-500">Running deployments</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
                {overview.activeDeployments}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4">
              <div className="text-xs text-slate-500">Failed deployments</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-red-600 dark:text-red-400 mt-1">
                {overview.failedDeployments}
              </div>
            </div>
          </div>

          {/* Users table */}
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Users</h2>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-3 px-4">Account</th>
                      <th className="py-3 px-4">Plan</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {overview.users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{u.displayName}</div>
                          <div className="text-slate-500 font-mono">{u.email}</div>
                        </td>
                        <td className="py-3 px-4 capitalize">{u.plan}</td>
                        <td className="py-3 px-4">{u.suspended ? 'Suspended' : 'Active'}</td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.setUserPlan(u.id, u.plan === 'free' ? 'pro' : 'free');
                              await loadOverview();
                            }}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Switch to {u.plan === 'free' ? 'Pro' : 'Free'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.setUserSuspended(u.id, !u.suspended);
                              await loadOverview();
                            }}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {u.suspended ? 'Restore' : 'Suspend'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Plan Quotas */}
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Plan limits</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {overview.plans.map((p) => (
                <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{p.name}</span>
                    <span className="font-mono text-slate-500">{p.id}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-slate-500">Max projects</span>
                      <input
                        type="number"
                        defaultValue={p.maxProjects}
                        onBlur={(e) => void handlePlanSave(p.id, { maxProjects: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-500">Max RAM (MB)</span>
                      <input
                        type="number"
                        defaultValue={p.maxMemoryMb}
                        onBlur={(e) => void handlePlanSave(p.id, { maxMemoryMb: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Audit events */}
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Audit log</h2>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {overview.auditEvents.length === 0 ? (
                <div className="p-6 text-slate-500">No audit events recorded.</div>
              ) : (
                overview.auditEvents.slice(0, 12).map((ev) => (
                  <div key={ev.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{ev.action}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-400">{ev.target} — {ev.details}</span>
                    </div>
                    <span className="font-mono text-slate-500">
                      {ev.actorEmail} · {formatRelativeTime(ev.timestamp)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
