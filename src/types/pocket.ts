export type ProgrammingLanguage = 'python' | 'node';

export type FrameworkType =
  | 'fastapi'
  | 'flask'
  | 'django'
  | 'express'
  | 'fastify'
  | 'nestjs'
  | 'python-http'
  | 'node-http';

export type HostingMode = 'sandbox' | 'phone' | 'cloud-blueprint';

export type ServerStatus = 'running' | 'starting' | 'warning' | 'failed' | 'stopped';

export type RestartPolicy = 'never' | 'on-failure' | 'always';

export type LogLevel = 'info' | 'warn' | 'error' | 'build' | 'health' | 'system';

export type PlanTier = 'free' | 'pro';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  plan: PlanTier;
  isAdmin: boolean;
  isSandbox: boolean;
  suspended: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface ProjectConfig {
  language: ProgrammingLanguage;
  framework: FrameworkType;
  rootDirectory: string;
  installCommand: string;
  startupCommand: string;
  port: number;
  healthCheckPath: string;
  restartPolicy: RestartPolicy;
  maxRetries: number;
  memoryLimitMb: number;
  cpuLimitPct: number;
}

export interface ProjectSource {
  type: 'template' | 'zip' | 'github';
  templateId?: string;
  filename?: string;
  githubRepo?: string;
  githubBranch?: string;
  fileCount: number;
  totalBytes: number;
  detectedFiles: string[];
  workspacePath?: string;
}

export interface Project {
  id: string;
  userId: string;
  name: string;
  description: string;
  hostingMode: HostingMode;
  config: ProjectConfig;
  source: ProjectSource;
  activeDeploymentId: string | null;
  status: ServerStatus;
  createdAt: string;
  updatedAt: string;
  lastRestartAt: string | null;
  githubBranch?: string;
  phoneDeviceInfo?: {
    deviceName: string;
    localIp: string;
    lastHeartbeat: string;
    batteryOptimizationDisabled: boolean;
    networkType: string;
  } | null;
}

export interface Deployment {
  id: string;
  projectId: string;
  userId: string;
  version: number;
  status: ServerStatus;
  assignedPort: number | null;
  pid: number | null;
  publicUrl: string | null;
  healthUrl: string | null;
  docsUrl: string | null;
  restartCount: number;
  startedAt: string | null;
  stoppedAt: string | null;
  lastHealthCheckAt: string | null;
  lastHealthStatus: number | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LogEntry {
  id: string;
  deploymentId: string;
  projectId: string;
  level: LogLevel;
  message: string;
  timestamp: string;
}

export interface MetricPoint {
  timestamp: string;
  cpuPct: number | null;
  memoryMb: number | null;
  diskMb: number | null;
  networkRxKb: number | null;
  networkTxKb: number | null;
  requestsPerMin: number;
  avgLatencyMs: number | null;
  errorCount: number;
}

export interface EnvVarMeta {
  key: string;
  environment: 'production' | 'staging' | 'development';
  updatedAt: string;
  hasValue: boolean;
}

export interface HostingPlan {
  id: PlanTier;
  name: string;
  audience: string;
  monthlyPriceUsd: number | null;
  maxProjects: number;
  maxCpuPct: number;
  maxMemoryMb: number;
  maxStorageMb: number;
  deploymentsPerDay: number;
  uptimeNote: string;
  features: string[];
}

export interface SystemCapabilities {
  nodeVersion: string;
  pythonAvailable: boolean;
  pythonVersion: string | null;
  dockerAvailable: boolean;
  platform: string;
  arch: string;
  totalMemoryMb: number;
  freeMemoryMb: number;
  cpuCount: number;
  loadAvg1m: number | null;
  uptimeSeconds: number;
  executionBackend: string;
  httpsDomainConfigured: boolean;
  publicDomain: string | null;
  postgresConfigured: boolean;
  redisConfigured: boolean;
  githubOAuthConfigured: boolean;
  adminConfiguredViaEnv: boolean;
  adminClaimed: boolean;
  limitations: string[];
}

export interface DashboardSummary {
  totalProjects: number;
  runningServers: number;
  startingServers: number;
  stoppedServers: number;
  failedDeployments: number;
  totalCpuPct: number | null;
  totalRamMb: number;
  totalStorageMb: number;
  totalRequestsPerMin: number;
  hostTotalMemoryMb: number;
  hostFreeMemoryMb: number;
  hostCpuCount: number;
  avgUptimeSeconds: number;
}

export interface ApiTestResult {
  url: string;
  method: string;
  statusCode: number;
  statusText: string;
  latencyMs: number;
  headers: Record<string, string>;
  body: string;
  timestamp: string;
}

export interface BlueprintDoc {
  id: string;
  title: string;
  category: 'android' | 'backend' | 'infrastructure' | 'docs';
  path: string;
  language: string;
  summary: string;
  content: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actorEmail: string;
  action: string;
  target: string;
  details: string;
}

export interface AdminOverview {
  users: UserProfile[];
  totalProjects: number;
  activeDeployments: number;
  failedDeployments: number;
  plans: HostingPlan[];
  recentErrors: LogEntry[];
  auditEvents: AuditEvent[];
  capabilities: SystemCapabilities;
}

export interface DetectedProjectConfig {
  language: ProgrammingLanguage;
  framework: FrameworkType;
  rootDirectory: string;
  installCommand: string;
  startupCommand: string;
  defaultPort: number;
  healthCheckPath: string;
  detectedFiles: string[];
  notes: string[];
}

export interface ExnessErrorDetail {
  status: number;
  code: number | null;
  errorName: string | null;
  message: string;
}

export interface ExnessStatus {
  configured: boolean;
  source: 'vault' | 'env' | 'none';
  maskedApiKey: string | null;
  publicKeyHint: string | null;
  accountId: string | null;
  mainHost: string;
  altHost: string;
  updatedAt: string | null;
  cachedAccessPoint: {
    url: string;
    discoveredAt: string;
    hostUsed: string;
  } | null;
}

export interface ExnessApiResponse {
  ok: boolean;
  status?: number;
  latencyMs?: number;
  endpoint?: string;
  accessPoint?: string;
  hostUsed?: string;
  idempotencyKey?: string;
  data?: unknown;
  cached?: {
    url: string;
    discoveredAt: string;
    hostUsed: string;
  } | null;
  error?: string;
  exnessError?: ExnessErrorDetail | null;
}

