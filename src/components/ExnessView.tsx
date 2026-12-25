import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  CandlestickChart,
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../services/api';
import type { ExnessApiResponse, ExnessStatus } from '../types/pocket';

type ExnessTab = 'account' | 'market' | 'history' | 'trade';

const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1', 'W1', 'MN'];

function defaultFromIso(): string {
  return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19) + 'Z';
}

export function ExnessView() {
  const [status, setStatus] = useState<ExnessStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [tab, setTab] = useState<ExnessTab>('account');

  // Encrypted vault form (never populated with secret values)
  const [apiKey, setApiKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [accountId, setAccountId] = useState('');
  const [mainHost, setMainHost] = useState('api.exness.com');
  const [altHost, setAltHost] = useState('api.exness-api.com');
  const [savingConfig, setSavingConfig] = useState(false);
  const [configMessage, setConfigMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Last API response preview
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lastResponse, setLastResponse] = useState<ExnessApiResponse | null>(null);
  const [lastLabel, setLastLabel] = useState<string>('');

  // Market data inputs
  const [instrument, setInstrument] = useState('EURUSD');
  const [timeframe, setTimeframe] = useState('H1');
  const [priceType, setPriceType] = useState('bid');
  const [candleFrom, setCandleFrom] = useState(defaultFromIso);
  const [candleCount, setCandleCount] = useState('25');

  // History inputs
  const [histFrom, setHistFrom] = useState(defaultFromIso);
  const [histTo, setHistTo] = useState('');
  const [histInstrument, setHistInstrument] = useState('');
  const [histLimit, setHistLimit] = useState('50');
  const [histCursor, setHistCursor] = useState('');

  // Trade inputs
  const [openInstrument, setOpenInstrument] = useState('EURUSD');
  const [openSide, setOpenSide] = useState<'buy' | 'sell'>('buy');
  const [openVolume, setOpenVolume] = useState('0.01');
  const [openSl, setOpenSl] = useState('');
  const [openTp, setOpenTp] = useState('');
  const [openPrice, setOpenPrice] = useState('');
  const [openComment, setOpenComment] = useState('');
  const [openConfirmed, setOpenConfirmed] = useState(false);

  const [closePositionId, setClosePositionId] = useState('');
  const [closeVolume, setCloseVolume] = useState('');
  const [closeConfirmed, setCloseConfirmed] = useState(false);

  const [operationId, setOperationId] = useState('');

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const s = await api.getExnessStatus();
      setStatus(s);
      if (s.accountId) setAccountId((prev) => prev || s.accountId || '');
      if (s.mainHost) setMainHost(s.mainHost);
      if (s.altHost) setAltHost(s.altHost);
    } catch (err: any) {
      setConfigMessage({ type: 'err', text: err?.message || 'Unable to load Exness connection status.' });
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const runAction = async (label: string, action: () => Promise<ExnessApiResponse>) => {
    setBusyAction(label);
    try {
      const res = await action();
      setLastLabel(label);
      setLastResponse(res);
      if (label === 'Discover Access Point' && res.ok) {
        await loadStatus();
      }
      if (res.ok && res.data && typeof res.data === 'object' && 'operation_id' in res.data) {
        const opId = String((res.data as { operation_id?: unknown }).operation_id ?? '');
        if (opId) setOperationId(opId);
      }
    } catch (err: any) {
      setLastLabel(label);
      setLastResponse({ ok: false, error: err?.message || 'Request failed.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setConfigMessage(null);
    try {
      const res = await api.saveExnessConfig({
        apiKey: apiKey.trim() || undefined,
        secretKey: secretKey.trim() || undefined,
        accountId: accountId.trim(),
        mainHost: mainHost.trim(),
        altHost: altHost.trim(),
      });
      setStatus({
        configured: res.configured,
        source: res.source,
        maskedApiKey: res.maskedApiKey,
        publicKeyHint: res.publicKeyHint,
        accountId: res.accountId,
        mainHost: res.mainHost,
        altHost: res.altHost,
        updatedAt: res.updatedAt,
        cachedAccessPoint: null,
      });
      setApiKey('');
      setSecretKey('');
      setConfigMessage({
        type: 'ok',
        text: `Credentials encrypted with AES-256-GCM and stored server-side for account #${res.accountId}.`,
      });
    } catch (err: any) {
      setConfigMessage({ type: 'err', text: err?.message || 'Failed to save Exness credentials.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDeleteConfig = async () => {
    setConfigMessage(null);
    try {
      await api.deleteExnessConfig();
      await loadStatus();
      setConfigMessage({ type: 'ok', text: 'Vaulted Exness credentials removed.' });
    } catch (err: any) {
      setConfigMessage({ type: 'err', text: err?.message || 'Failed to delete vaulted credentials.' });
    }
  };

  const handleOpenPosition = async (e: FormEvent) => {
    e.preventDefault();
    await runAction('Open position', () =>
      api.exnessOpenPosition({
        instrument: openInstrument.trim(),
        side: openSide,
        volume: openVolume.trim(),
        price: openPrice.trim() || undefined,
        stop_loss_price: openSl.trim() || undefined,
        take_profit_price: openTp.trim() || undefined,
        comment: openComment.trim() || undefined,
        confirmed: openConfirmed,
      })
    );
    setOpenConfirmed(false);
  };

  const handleClosePosition = async (e: FormEvent) => {
    e.preventDefault();
    await runAction('Close position', () =>
      api.exnessClosePosition(closePositionId.trim(), {
        volume: closeVolume.trim() || undefined,
        confirmed: closeConfirmed,
      })
    );
    setCloseConfirmed(false);
  };

  const buildHistoryParams = () => {
    const p: Record<string, string> = {};
    if (histFrom.trim()) p.from = histFrom.trim();
    if (histTo.trim()) p.to = histTo.trim();
    if (histInstrument.trim()) p.instrument = histInstrument.trim();
    if (histLimit.trim()) p.limit = histLimit.trim();
    if (histCursor.trim()) p.cursor = histCursor.trim();
    return p;
  };

  const isConfigured = Boolean(status?.configured);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Exness Trading API
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Server-side Ed25519 request signing with automatic Access Point discovery and failover.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="/exness-terminal.html"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open WebTerminal</span>
          </a>
          <a
            href="/exness-test.html"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Open HTML test page</span>
          </a>
          <a
            href="/exness-test.html"
            download="exness-test.html"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download HTML</span>
          </a>
          <button
            type="button"
            disabled={!isConfigured || busyAction !== null}
            onClick={() => void runAction('Discover Access Point', () => api.exnessDiscover())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'Discover Access Point' ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Discover Access Point</span>
          </button>
        </div>
      </div>

      {/* Security reminder */}
      <div
        role="note"
        className="rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/25 p-4 flex items-start gap-3"
      >
        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="text-xs leading-relaxed text-amber-900 dark:text-amber-200 space-y-1">
          <p className="font-semibold">Security action required if you pasted a live key in chat</p>
          <p>
            Keys shared in chat messages should be revoked and replaced immediately in Exness Personal Area under Key Management. Configure your replacement key in server Secrets (<span className="font-mono">EXNESS_API_KEY</span>, <span className="font-mono">EXNESS_SECRET_KEY</span>, <span className="font-mono">EXNESS_ACCOUNT_ID</span>) or save it below into the AES-256-GCM encrypted vault. Secret keys are never returned to the browser.
          </p>
        </div>
      </div>

      {/* Connection status + encrypted vault setup */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Connection status</span>
            </h2>
            <span
              className={`text-xs font-medium ${
                isConfigured
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {statusLoading
                ? 'Checking...'
                : isConfigured
                  ? status?.source === 'env'
                    ? 'Environment Secrets'
                    : 'Encrypted Vault'
                  : 'Not configured'}
            </span>
          </div>

          <dl className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Account ID</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {status?.accountId ? `#${status.accountId}` : '—'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">API key</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100 truncate">
                {status?.maskedApiKey ?? '—'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Ed25519 pubkey</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100 truncate">
                {status?.publicKeyHint ?? (isConfigured ? 'PEM key' : '—')}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Main Gateway</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100">{status?.mainHost ?? 'api.exness.com'}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Alt Gateway</dt>
              <dd className="font-mono text-slate-900 dark:text-slate-100">{status?.altHost ?? 'api.exness-api.com'}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Access Point</dt>
              <dd className="font-mono text-right text-slate-900 dark:text-slate-100 truncate max-w-[200px]">
                {status?.cachedAccessPoint?.url ?? 'Not discovered yet'}
              </dd>
            </div>
          </dl>

          {status?.source === 'vault' && (
            <button
              type="button"
              onClick={() => void handleDeleteConfig()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-900/70 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Remove vaulted keys</span>
            </button>
          )}
        </section>

        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <span>Configure encrypted credentials</span>
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              HTTPS · official Exness hosts only
            </span>
          </div>

          {configMessage && (
            <div
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs ${
                configMessage.type === 'ok'
                  ? 'border-emerald-300 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
              }`}
            >
              {configMessage.text}
            </div>
          )}

          <form onSubmit={handleSaveConfig} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400">Account ID (digits)</span>
              <input
                type="text"
                required
                inputMode="numeric"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="e.g. 21000216242"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-slate-600 dark:text-slate-400">Main Gateway host</span>
              <input
                type="text"
                required
                value={mainHost}
                onChange={(e) => setMainHost(e.target.value)}
                placeholder="api.exness.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </label>

            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="text-slate-600 dark:text-slate-400">Alternative Gateway host</span>
              <input
                type="text"
                required
                value={altHost}
                onChange={(e) => setAltHost(e.target.value)}
                placeholder="api.exness-api.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </label>

            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="text-slate-600 dark:text-slate-400">
                API key {status?.source === 'vault' ? '(leave blank to keep current)' : ''}
              </span>
              <input
                type="password"
                required={status?.source !== 'vault'}
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="exnsk-..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </label>

            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="text-slate-600 dark:text-slate-400">
                Ed25519 signing key (128-hex or PKCS#8 PEM) {status?.source === 'vault' ? '(leave blank to keep current)' : ''}
              </span>
              <input
                type="password"
                required={status?.source !== 'vault'}
                autoComplete="off"
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value)}
                placeholder="128-character hex signing key or PEM"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
              />
            </label>

            <div className="sm:col-span-2 pt-1 flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={savingConfig}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {savingConfig ? 'Validating & encrypting...' : 'Save encrypted credentials'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Console tabs */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
        <div
          role="tablist"
          aria-label="Exness API sections"
          className="flex items-center gap-1 px-3 pt-3 border-b border-slate-200 dark:border-slate-800 overflow-x-auto"
        >
          {(
            [
              { id: 'account', label: 'Account & Snapshot' },
              { id: 'market', label: 'Market Data' },
              { id: 'history', label: 'History' },
              { id: 'trade', label: 'Trade & Operations' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                tab === item.id
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-5">
          {tab === 'account' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verify your Ed25519 signature, account configuration, active positions, and cluster rate limits against your discovered Access Point.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() => void runAction('Account details', () => api.exnessAccount())}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  Load account details
                </button>
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() => void runAction('Trading snapshot', () => api.exnessSnapshot())}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  Load trading snapshot
                </button>
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() => void runAction('Rate limits', () => api.exnessLimits())}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  Load API limits
                </button>
              </div>
            </div>
          )}

          {tab === 'market' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() => void runAction('Instruments list', () => api.exnessInstruments())}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  List instruments
                </button>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Instrument</span>
                  <input
                    type="text"
                    value={instrument}
                    onChange={(e) => setInstrument(e.target.value.toUpperCase())}
                    className="block w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </label>
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null || !instrument.trim()}
                  onClick={() =>
                    void runAction(`Conditions: ${instrument}`, () =>
                      api.exnessInstrumentConditions(instrument.trim())
                    )
                  }
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  Load conditions
                </button>
              </div>

              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <CandlestickChart className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Candle history</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Timeframe</span>
                    <select
                      value={timeframe}
                      onChange={(e) => setTimeframe(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3 pr-7 py-2 text-xs font-mono"
                    >
                      {TIMEFRAMES.map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Price type</span>
                    <select
                      value={priceType}
                      onChange={(e) => setPriceType(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3 pr-7 py-2 text-xs font-mono"
                    >
                      <option value="bid">bid</option>
                      <option value="ask">ask</option>
                      <option value="both">both</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-xs col-span-2">
                    <span className="text-slate-500 dark:text-slate-400">From (ISO-8601)</span>
                    <input
                      type="text"
                      value={candleFrom}
                      onChange={(e) => setCandleFrom(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Count</span>
                    <input
                      type="number"
                      value={candleCount}
                      onChange={(e) => setCandleCount(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() =>
                    void runAction(`Candles: ${instrument} ${timeframe}`, () =>
                      api.exnessCandles({
                        instrument: instrument.trim(),
                        timeframe,
                        price_type: priceType,
                        from: candleFrom.trim(),
                        count: candleCount.trim() || '25',
                      })
                    )
                  }
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                >
                  Fetch candles
                </button>
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <label className="space-y-1 text-xs sm:col-span-2">
                  <span className="text-slate-500 dark:text-slate-400">From (ISO-8601)</span>
                  <input
                    type="text"
                    value={histFrom}
                    onChange={(e) => setHistFrom(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs sm:col-span-2">
                  <span className="text-slate-500 dark:text-slate-400">To (optional)</span>
                  <input
                    type="text"
                    value={histTo}
                    onChange={(e) => setHistTo(e.target.value)}
                    placeholder="2026-12-25T00:00:00Z"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Limit</span>
                  <input
                    type="number"
                    value={histLimit}
                    onChange={(e) => setHistLimit(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-xs sm:col-span-2">
                  <span className="text-slate-500 dark:text-slate-400">Instrument filter (optional)</span>
                  <input
                    type="text"
                    value={histInstrument}
                    onChange={(e) => setHistInstrument(e.target.value.toUpperCase())}
                    placeholder="EURUSD"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs sm:col-span-3">
                  <span className="text-slate-500 dark:text-slate-400">Cursor (optional pagination)</span>
                  <input
                    type="text"
                    value={histCursor}
                    onChange={(e) => setHistCursor(e.target.value)}
                    placeholder="Opaque cursor from previous response"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() =>
                    void runAction('Orders history', () => api.exnessOrdersHistory(buildHistoryParams()))
                  }
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  Load orders history
                </button>
                <button
                  type="button"
                  disabled={!isConfigured || busyAction !== null}
                  onClick={() =>
                    void runAction('Deals history', () => api.exnessDealsHistory(buildHistoryParams()))
                  }
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium cursor-pointer"
                >
                  Load deals history
                </button>
              </div>
            </div>
          )}

          {tab === 'trade' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleOpenPosition} className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <ArrowDownUp className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open market position</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500">Instrument</span>
                    <input
                      type="text"
                      required
                      value={openInstrument}
                      onChange={(e) => setOpenInstrument(e.target.value.toUpperCase())}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500">Side</span>
                    <select
                      value={openSide}
                      onChange={(e) => setOpenSide(e.target.value === 'sell' ? 'sell' : 'buy')}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-2.5 pr-7 py-2 text-xs font-mono"
                    >
                      <option value="buy">buy</option>
                      <option value="sell">sell</option>
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500">Volume</span>
                    <input
                      type="text"
                      required
                      value={openVolume}
                      onChange={(e) => setOpenVolume(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono tabular-nums"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500">Price (opt)</span>
                    <input
                      type="text"
                      value={openPrice}
                      onChange={(e) => setOpenPrice(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500">SL (opt)</span>
                    <input
                      type="text"
                      value={openSl}
                      onChange={(e) => setOpenSl(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                    />
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="text-slate-500">TP (opt)</span>
                    <input
                      type="text"
                      value={openTp}
                      onChange={(e) => setOpenTp(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                    />
                  </label>
                </div>
                <label className="space-y-1 text-xs block">
                  <span className="text-slate-500">Comment (optional)</span>
                  <input
                    type="text"
                    maxLength={64}
                    value={openComment}
                    onChange={(e) => setOpenComment(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
                  />
                </label>
                <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={openConfirmed}
                    onChange={(e) => setOpenConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>I confirm sending this live order with a generated idempotency key.</span>
                </label>
                <button
                  type="submit"
                  disabled={!isConfigured || !openConfirmed || busyAction !== null}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                >
                  Submit open position (202 ACK)
                </button>
              </form>

              <div className="space-y-4">
                <form onSubmit={handleClosePosition} className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Close position
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-500">Position ID</span>
                      <input
                        type="text"
                        required
                        inputMode="numeric"
                        value={closePositionId}
                        onChange={(e) => setClosePositionId(e.target.value)}
                        placeholder="e.g. 12345678"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="text-slate-500">Partial volume (opt)</span>
                      <input
                        type="text"
                        value={closeVolume}
                        onChange={(e) => setCloseVolume(e.target.value)}
                        placeholder="Full close if empty"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                      />
                    </label>
                  </div>
                  <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={closeConfirmed}
                      onChange={(e) => setCloseConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>I confirm closing this live position.</span>
                  </label>
                  <button
                    type="submit"
                    disabled={!isConfigured || !closeConfirmed || busyAction !== null}
                    className="px-3.5 py-2 rounded-lg border border-red-300 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 text-xs font-medium cursor-pointer"
                  >
                    Close position
                  </button>
                </form>

                <div className="space-y-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Poll operation status (24h retention)
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={operationId}
                      onChange={(e) => setOperationId(e.target.value)}
                      placeholder="operation_id from 202 ACK"
                      aria-label="Operation ID"
                      className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={!isConfigured || !operationId.trim() || busyAction !== null}
                      onClick={() =>
                        void runAction('Operation status', () =>
                          api.exnessOperationStatus(operationId.trim())
                        )
                      }
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium whitespace-nowrap cursor-pointer"
                    >
                      Check status
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Live response panel */}
          {lastResponse && (
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                  {lastResponse.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-500" aria-hidden="true" />
                  )}
                  <span>{lastLabel}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                  {lastResponse.status !== undefined && <span>HTTP {lastResponse.status}</span>}
                  {lastResponse.latencyMs !== undefined && <span>{lastResponse.latencyMs} ms</span>}
                  {lastResponse.exnessError?.code !== null &&
                    lastResponse.exnessError?.code !== undefined && (
                      <span>code {lastResponse.exnessError.code}</span>
                    )}
                  {lastResponse.exnessError?.errorName && (
                    <span className="text-red-500">{lastResponse.exnessError.errorName}</span>
                  )}
                </div>
              </div>
              {lastResponse.error && (
                <p className="text-xs text-red-600 dark:text-red-400">{lastResponse.error}</p>
              )}
              <pre className="rounded-lg bg-[#090E1A] text-slate-200 font-mono text-xs p-4 overflow-auto max-h-80 leading-relaxed">
                {JSON.stringify(
                  lastResponse.data ?? lastResponse.exnessError ?? { message: lastResponse.error },
                  null,
                  2
                )}
              </pre>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
