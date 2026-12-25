import type {
  AdminOverview,
  ApiTestResult,
  BlueprintDoc,
  DashboardSummary,
  Deployment,
  DetectedProjectConfig,
  EnvVarMeta,
  ExnessApiResponse,
  ExnessStatus,
  HostingPlan,
  LogEntry,
  MetricPoint,
  PlanTier,
  Project,
  SystemCapabilities,
  UserProfile,
} from '../types/pocket';

let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export interface EnrichedProject extends Project {
  activeDeployment?: Deployment | null;
  latestMetric?: MetricPoint | null;
  storageMb?: number;
  liveRpm?: number;
}

export interface EnrichedDeployment extends Deployment {
  projectName: string;
  language: string | null;
  framework: string | null;
  hostingMode: string | null;
}

export interface TemplateMeta {
  id: string;
  name: string;
  description: string;
  language: 'python' | 'node';
  framework: string;
  startupCommand: string;
  installCommand: string;
  healthCheckPath: string;
  defaultPort: number;
  runnableLocally: boolean;
  fileList: string[];
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(path, { ...options, headers });
  const contentType = resp.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await resp.json() : await resp.text();
  if (!resp.ok) {
    const message = typeof data === 'object' && data && 'error' in data ? String((data as any).error) : `Request failed (HTTP ${resp.status})`;
    throw new Error(message);
  }
  return data as T;
}

async function requestExness(path: string, options: RequestInit = {}): Promise<ExnessApiResponse> {
  const headers = new Headers(options.headers);
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(path, { ...options, headers });
  const contentType = resp.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await resp.json() : { error: await resp.text() };
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      ...(typeof data === 'object' && data ? data : { error: `Request failed (HTTP ${resp.status})` }),
    } as ExnessApiResponse;
  }
  return data as ExnessApiResponse;
}

export const api = {
  // System
  getCapabilities: () => request<SystemCapabilities>('/api/system/capabilities'),
  getTemplates: () => request<TemplateMeta[]>('/api/templates'),
  getPlans: () => request<HostingPlan[]>('/api/plans'),
  getBlueprints: () => request<BlueprintDoc[]>('/api/blueprints'),
  downloadTemplate: (id: string) =>
    request<{ id: string; name: string; files: Record<string, string> }>(`/api/templates/${encodeURIComponent(id)}/download`),

  // Auth
  register: (email: string, password: string, displayName: string) =>
    request<{ token: string; user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, displayName }),
    }),
  login: (email: string, password: string) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  launchSandbox: () =>
    request<{ token: string; user: UserProfile }>('/api/auth/sandbox', { method: 'POST' }),
  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  me: () => request<{ user: UserProfile }>('/api/auth/me'),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // Dashboard
  getDashboard: () =>
    request<{ summary: DashboardSummary; projects: Project[]; capabilities: SystemCapabilities }>('/api/dashboard'),

  // Projects
  getProjects: () => request<EnrichedProject[]>('/api/projects'),
  getProjectDetail: (id: string) =>
    request<{ project: Project; deployments: Deployment[]; envVars: EnvVarMeta[]; storageMb: number }>(
      `/api/projects/${encodeURIComponent(id)}`
    ),
  createProject: (payload: Record<string, unknown>) =>
    request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  updateProject: (id: string, payload: Record<string, unknown>) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  inspectZip: (file: File) => {
    const form = new FormData();
    form.append('archive', file);
    return request<{ filename: string; fileCount: number; totalBytes: number; detected: DetectedProjectConfig }>(
      '/api/uploads/inspect',
      { method: 'POST', body: form }
    );
  },
  uploadProjectZip: (projectId: string, file: File) => {
    const form = new FormData();
    form.append('archive', file);
    return request<{ project: Project; detected: DetectedProjectConfig }>(
      `/api/projects/${encodeURIComponent(projectId)}/upload`,
      { method: 'POST', body: form }
    );
  },
  startAll: () =>
    request<{ startedCount: number; deploymentIds: string[] }>('/api/projects/actions/start-all', {
      method: 'POST',
    }),
  stopAll: () =>
    request<{ ok: boolean; stoppedCount: number }>('/api/projects/actions/stop-all', {
      method: 'POST',
    }),

  // Deployments
  deployProject: (projectId: string) =>
    request<Deployment>(`/api/projects/${encodeURIComponent(projectId)}/deploy`, { method: 'POST' }),
  getDeployments: () => request<EnrichedDeployment[]>('/api/deployments'),
  startDeployment: (id: string) =>
    request<Deployment>(`/api/deployments/${encodeURIComponent(id)}/start`, { method: 'POST' }),
  stopDeployment: (id: string) =>
    request<Deployment>(`/api/deployments/${encodeURIComponent(id)}/stop`, { method: 'POST' }),
  restartDeployment: (id: string) =>
    request<Deployment>(`/api/deployments/${encodeURIComponent(id)}/restart`, { method: 'POST' }),
  checkHealth: (id: string) =>
    request<{ ok: boolean; status: number | null; latencyMs: number; body: string }>(
      `/api/deployments/${encodeURIComponent(id)}/health`
    ),

  // Logs
  getLogs: (deploymentId: string) =>
    request<LogEntry[]>(`/api/deployments/${encodeURIComponent(deploymentId)}/logs`),
  clearLogs: (deploymentId: string) =>
    request<{ ok: boolean }>(`/api/deployments/${encodeURIComponent(deploymentId)}/logs`, {
      method: 'DELETE',
    }),

  // Stream SSE logs using fetch + Bearer header so tokens never appear in URLs.
  streamLogs: (
    deploymentId: string,
    onSnapshot: (logs: LogEntry[]) => void,
    onLog: (log: LogEntry) => void,
    onError: (err: string) => void
  ): AbortController => {
    const controller = new AbortController();
    const run = async () => {
      try {
        const headers: Record<string, string> = {};
        if (inMemoryToken) headers.Authorization = `Bearer ${inMemoryToken}`;
        const resp = await fetch(`/api/deployments/${encodeURIComponent(deploymentId)}/logs/stream`, {
          headers,
          signal: controller.signal,
        });
        if (!resp.ok || !resp.body) {
          onError(`Log stream unavailable (HTTP ${resp.status})`);
          return;
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              const jsonStr = line.slice(5).trim();
              try {
                const parsed = JSON.parse(jsonStr);
                if (currentEvent === 'snapshot' && Array.isArray(parsed)) {
                  onSnapshot(parsed as LogEntry[]);
                } else if (currentEvent === 'log') {
                  onLog(parsed as LogEntry);
                }
              } catch {
                // Ignore malformed SSE frame
              }
            }
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          onError(err?.message || 'Log stream disconnected.');
        }
      }
    };
    void run();
    return controller;
  },

  // Metrics
  getMetrics: (deploymentId: string, range: '5m' | '1h' | '24h' | '7d' = '1h') =>
    request<{
      deploymentId: string;
      range: string;
      points: MetricPoint[];
      liveRpm: number;
      lastHealthStatus: number | null;
      lastHealthCheckAt: string | null;
    }>(`/api/deployments/${encodeURIComponent(deploymentId)}/metrics?range=${range}`),

  // Env vars
  getEnvVars: (projectId: string) =>
    request<EnvVarMeta[]>(`/api/projects/${encodeURIComponent(projectId)}/environment`),
  upsertEnvVar: (projectId: string, key: string, value: string, environment: 'production' | 'staging' | 'development') =>
    request<EnvVarMeta[]>(`/api/projects/${encodeURIComponent(projectId)}/environment`, {
      method: 'POST',
      body: JSON.stringify({ key, value, environment }),
    }),
  revealEnvVar: (projectId: string, key: string, environment: 'production' | 'staging' | 'development', password: string) =>
    request<{ key: string; environment: string; value: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/environment/${encodeURIComponent(key)}/reveal`,
      { method: 'POST', body: JSON.stringify({ environment, password }) }
    ),
  deleteEnvVar: (projectId: string, key: string, environment: string) =>
    request<{ ok: boolean; items: EnvVarMeta[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/environment/${encodeURIComponent(key)}?environment=${encodeURIComponent(environment)}`,
      { method: 'DELETE' }
    ),

  // API Tester
  testApi: (projectId: string, method: string, path: string, body?: string) =>
    request<ApiTestResult>(`/api/projects/${encodeURIComponent(projectId)}/test-api`, {
      method: 'POST',
      body: JSON.stringify({ method, path, body }),
    }),

  // GitHub
  getGitHubStatus: () =>
    request<{ connected: boolean; username: string | null; connectedAt: string | null }>('/api/github/status'),
  connectGitHub: (username: string, accessToken: string) =>
    request<{ ok: boolean; username: string; connectedAt: string }>('/api/github/connect', {
      method: 'POST',
      body: JSON.stringify({ username, accessToken }),
    }),
  inspectGitHubRepo: (repo: string, branch?: string) =>
    request<{
      fullName: string;
      description: string | null;
      defaultBranch: string;
      branch: string;
      isPrivate: boolean;
      primaryLanguage: string | null;
      rootFiles: string[];
      detected: DetectedProjectConfig;
    }>('/api/github/inspect', { method: 'POST', body: JSON.stringify({ repo, branch }) }),

  // Admin
  getAdminStatus: () =>
    request<{ isAdmin: boolean; envConfigured: boolean; claimed: boolean; needsFirstRunClaim: boolean }>(
      '/api/admin/status'
    ),
  claimAdmin: (passcode: string) =>
    request<{ ok: boolean; user: UserProfile }>('/api/admin/claim', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  unlockAdmin: (passcode: string) =>
    request<{ ok: boolean; user: UserProfile }>('/api/admin/unlock', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  getAdminOverview: () => request<AdminOverview>('/api/admin/overview'),
  setUserSuspended: (userId: string, suspended: boolean) =>
    request<UserProfile>(`/api/admin/users/${encodeURIComponent(userId)}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ suspended }),
    }),
  setUserPlan: (userId: string, plan: PlanTier) =>
    request<UserProfile>(`/api/admin/users/${encodeURIComponent(userId)}/plan`, {
      method: 'POST',
      body: JSON.stringify({ plan }),
    }),
  updatePlanLimits: (tier: PlanTier, patch: Partial<HostingPlan>) =>
    request<HostingPlan>(`/api/admin/plans/${encodeURIComponent(tier)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  // Exness Trading API (Ed25519 signed server proxy)
  getExnessStatus: () => request<ExnessStatus>('/api/exness/status'),
  saveExnessConfig: (payload: {
    apiKey?: string;
    secretKey?: string;
    accountId: string;
    mainHost: string;
    altHost: string;
  }) =>
    request<ExnessStatus & { ok: boolean }>('/api/exness/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteExnessConfig: () =>
    request<{ ok: boolean; removed: boolean }>('/api/exness/config', { method: 'DELETE' }),
  exnessDiscover: () => requestExness('/api/exness/discover', { method: 'POST' }),
  exnessAccount: () => requestExness('/api/exness/account'),
  exnessSnapshot: () => requestExness('/api/exness/snapshot'),
  exnessLimits: () => requestExness('/api/exness/limits'),
  exnessInstruments: () => requestExness('/api/exness/instruments'),
  exnessInstrumentConditions: (instrument: string) =>
    requestExness(`/api/exness/instruments/${encodeURIComponent(instrument)}/conditions`),
  exnessCandles: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params);
    return requestExness(`/api/exness/candles?${qs.toString()}`);
  },
  exnessOrdersHistory: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params);
    return requestExness(`/api/exness/history/orders${qs.toString() ? `?${qs.toString()}` : ''}`);
  },
  exnessDealsHistory: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params);
    return requestExness(`/api/exness/history/deals${qs.toString() ? `?${qs.toString()}` : ''}`);
  },
  exnessOpenPosition: (payload: {
    instrument: string;
    side: 'buy' | 'sell';
    volume: string;
    price?: string;
    deviation?: string;
    stop_loss_price?: string;
    take_profit_price?: string;
    comment?: string;
    idempotencyKey?: string;
    confirmed: boolean;
  }) =>
    requestExness('/api/exness/positions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exnessClosePosition: (
    positionId: string,
    payload: {
      volume?: string;
      price?: string;
      deviation?: string;
      close_by_position_id?: string;
      idempotencyKey?: string;
      confirmed: boolean;
    }
  ) => {
    const qs = new URLSearchParams({ confirmed: payload.confirmed ? 'true' : 'false' });
    if (payload.volume) qs.set('volume', payload.volume);
    if (payload.price) qs.set('price', payload.price);
    if (payload.deviation) qs.set('deviation', payload.deviation);
    if (payload.close_by_position_id) qs.set('close_by_position_id', payload.close_by_position_id);
    if (payload.idempotencyKey) qs.set('idempotencyKey', payload.idempotencyKey);
    return requestExness(`/api/exness/positions/${encodeURIComponent(positionId)}?${qs.toString()}`, {
      method: 'DELETE',
    });
  },
  exnessOperationStatus: (operationId: string) =>
    requestExness(`/api/exness/operations/${encodeURIComponent(operationId)}`),
};
