import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, type EnrichedProject } from '../services/api';
import type { MetricPoint } from '../types/pocket';
import { StatusText } from './StatusText';

interface MonitoringViewProps {
  projects: EnrichedProject[];
  isDark: boolean;
}

export function MonitoringView({ projects, isDark }: MonitoringViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [range, setRange] = useState<'5m' | '1h' | '24h' | '7d'>('1h');
  const [points, setPoints] = useState<MetricPoint[]>([]);
  const [liveRpm, setLiveRpm] = useState(0);
  const [healthStatus, setHealthStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      const running = projects.find((p) => p.status === 'running' && p.activeDeploymentId);
      const withDep = projects.find((p) => p.activeDeploymentId);
      setSelectedProjectId((running || withDep || projects[0]).id);
    }
  }, [projects, selectedProjectId]);

  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? null;
  const deploymentId = selectedProject?.activeDeploymentId ?? null;

  const loadMetrics = useCallback(async () => {
    if (!deploymentId) {
      setPoints([]);
      setLiveRpm(0);
      setHealthStatus(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api.getMetrics(deploymentId, range);
      setPoints(res.points);
      setLiveRpm(res.liveRpm);
      setHealthStatus(res.lastHealthStatus);
    } catch {
      // Keep prior chart state gracefully
    } finally {
      setLoading(false);
    }
  }, [deploymentId, range]);

  useEffect(() => {
    void loadMetrics();
    const timer = setInterval(() => void loadMetrics(), 5000);
    return () => clearInterval(timer);
  }, [loadMetrics]);

  const chartData = points.map((pt) => ({
    time: new Date(pt.timestamp).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
    cpuPct: pt.cpuPct ?? 0,
    memoryMb: pt.memoryMb ?? 0,
    requestsPerMin: pt.requestsPerMin,
    avgLatencyMs: pt.avgLatencyMs ?? 0,
  }));

  const latest = points[points.length - 1] ?? null;
  const axisColor = isDark ? '#94A3B8' : '#64748B';
  const gridColor = isDark ? '#1E293B' : '#E2E8F0';
  const tooltipBg = isDark ? '#0F172A' : '#FFFFFF';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Monitoring
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Real OS process telemetry sampled every 5 seconds from active server processes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            aria-label="Select project to monitor"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            {projects.length === 0 ? (
              <option value="">No projects</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.status})
                </option>
              ))
            )}
          </select>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            {(['5m', '1h', '24h', '7d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  range === r
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadMetrics()}
            aria-label="Refresh metrics"
            className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </div>

      {selectedProject && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-1.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Status &amp; health</div>
            <div className="flex items-center gap-2">
              <StatusText status={selectedProject.status} size="md" />
              {healthStatus && (
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  HTTP {healthStatus}
                </span>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">CPU usage</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {latest?.cpuPct !== null && latest?.cpuPct !== undefined ? `${latest.cpuPct.toFixed(1)}%` : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">RAM (RSS)</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {latest?.memoryMb !== null && latest?.memoryMb !== undefined ? `${latest.memoryMb.toFixed(1)} MB` : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-4 space-y-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">Requests / min</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              {liveRpm}
            </div>
          </div>
        </div>
      )}

      {chartData.length < 1 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F172A] p-12 text-center space-y-2">
          <h2 className="text-base font-medium text-slate-900 dark:text-slate-100">
            No live telemetry samples yet
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            {deploymentId
              ? 'Keep the selected server running for 5–10 seconds to collect real CPU, memory, and HTTP proxy samples. We never fabricate chart points.'
              : 'Deploy a server first to begin collecting real process resource metrics.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Memory usage (MB)
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {points.length} samples
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="time" stroke={axisColor} tick={{ fontSize: 11 }} />
                  <YAxis stroke={axisColor} tick={{ fontSize: 11 }} width={44} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: gridColor,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="memoryMb"
                    name="RAM (MB)"
                    stroke="#3B82F6"
                    fill="#3B82F6"
                    fillOpacity={0.18}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                CPU utilization (%)
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                /proc delta
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="time" stroke={axisColor} tick={{ fontSize: 11 }} />
                  <YAxis stroke={axisColor} tick={{ fontSize: 11 }} width={44} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: gridColor,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="cpuPct"
                    name="CPU (%)"
                    stroke="#10B981"
                    fill="#10B981"
                    fillOpacity={0.18}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                HTTP requests per minute &amp; response latency
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Per-PID network bytes unavailable without container cgroups/eBPF
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                  <XAxis dataKey="time" stroke={axisColor} tick={{ fontSize: 11 }} />
                  <YAxis stroke={axisColor} tick={{ fontSize: 11 }} width={44} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: gridColor,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="requestsPerMin"
                    name="Requests / min"
                    fill="#3B82F6"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
