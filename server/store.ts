import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditEvent,
  Deployment,
  HostingPlan,
  LogEntry,
  LogLevel,
  MetricPoint,
  PlanTier,
  Project,
  UserProfile,
} from '../src/types/pocket';
import { decryptSecret, encryptSecret, hashPassword, resolveSafePath } from './security';
import { STARTER_TEMPLATES } from './templates';

export interface StoredUser extends UserProfile {
  passwordHash: string;
}

export interface StoredEnvVar {
  projectId: string;
  environment: 'production' | 'staging' | 'development';
  key: string;
  encryptedValue: string;
  updatedAt: string;
}

export interface StoredGitHubConnection {
  userId: string;
  username: string;
  encryptedAccessToken: string;
  connectedAt: string;
}

export interface StoredExnessConnection {
  userId: string;
  encryptedApiKey: string;
  encryptedSecretKey: string;
  accountId: string;
  mainHost: string;
  altHost: string;
  updatedAt: string;
}

interface PersistedState {
  adminPasscodeHash: string | null;
  users: StoredUser[];
  projects: Project[];
  deployments: Deployment[];
  envVars: StoredEnvVar[];
  logs: LogEntry[];
  metrics: Record<string, MetricPoint[]>; // keyed by deploymentId
  githubConnections: StoredGitHubConnection[];
  exnessConnections: StoredExnessConnection[];
  plans: HostingPlan[];
  auditEvents: AuditEvent[];
}

export const DATA_ROOT = path.resolve(process.cwd(), '.pocket-server');
export const WORKSPACES_ROOT = path.join(DATA_ROOT, 'workspaces');
const STATE_FILE = path.join(DATA_ROOT, 'state.json');

const DEFAULT_PLANS: HostingPlan[] = [
  {
    id: 'free',
    name: 'Free Starter',
    audience: 'For learning and testing lightweight APIs',
    monthlyPriceUsd: 0,
    maxProjects: 3,
    maxCpuPct: 50,
    maxMemoryMb: 256,
    maxStorageMb: 250,
    deploymentsPerDay: 20,
    uptimeNote: 'Local sandbox or phone-hosted uptime only; no 24/7 cloud SLA.',
    features: [
      'Up to 3 backend projects',
      '256 MB RAM / 50% CPU limit per server',
      '250 MB workspace storage',
      'Live log streaming & health checks',
      'Encrypted environment variables',
    ],
  },
  {
    id: 'pro',
    name: 'Pro Infrastructure',
    audience: 'For external cloud hosts and growing apps',
    monthlyPriceUsd: 12,
    maxProjects: 15,
    maxCpuPct: 200,
    maxMemoryMb: 1024,
    maxStorageMb: 2048,
    deploymentsPerDay: 200,
    uptimeNote: 'Requires connecting a cloud VPS / Docker host for persistent uptime.',
    features: [
      'Up to 15 backend projects',
      '1,024 MB RAM / 200% CPU limit per server',
      '2 GB workspace storage',
      'Extended metric retention & API testing',
      'Custom HTTPS domain routing (when configured)',
    ],
  },
];

function createEmptyState(): PersistedState {
  return {
    adminPasscodeHash: null,
    users: [],
    projects: [],
    deployments: [],
    envVars: [],
    logs: [],
    metrics: {},
    githubConnections: [],
    exnessConnections: [],
    plans: DEFAULT_PLANS.map((p) => ({ ...p, features: [...p.features] })),
    auditEvents: [],
  };
}

class PocketStore {
  private state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor() {
    fs.mkdirSync(WORKSPACES_ROOT, { recursive: true });
    this.state = this.load();
    // Reset stale runtime statuses on boot because child PIDs do not survive server restart.
    let changed = false;
    for (const d of this.state.deployments) {
      if (d.status === 'running' || d.status === 'starting') {
        d.status = 'stopped';
        d.pid = null;
        d.assignedPort = null;
        d.stoppedAt = new Date().toISOString();
        changed = true;
      }
    }
    for (const p of this.state.projects) {
      if (p.status === 'running' || p.status === 'starting') {
        p.status = 'stopped';
        changed = true;
      }
    }
    if (!this.state.plans || this.state.plans.length === 0) {
      this.state.plans = DEFAULT_PLANS.map((p) => ({ ...p, features: [...p.features] }));
      changed = true;
    }
    if (changed) {
      this.persistNow();
    }
  }

  private load(): PersistedState {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        return {
          ...createEmptyState(),
          ...parsed,
          metrics: parsed.metrics ?? {},
          exnessConnections: parsed.exnessConnections ?? [],
          plans: parsed.plans?.length ? parsed.plans : DEFAULT_PLANS,
        };
      }
    } catch {
      // Corrupt or unreadable state file falls back to clean empty state.
    }
    return createEmptyState();
  }

  public schedulePersist(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.persistNow();
    }, 150);
  }

  public persistNow(): void {
    try {
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      const tmp = `${STATE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, STATE_FILE);
    } catch (err) {
      console.error('Failed to persist state:', err);
    }
  }

  public sanitizeUser(user: StoredUser): UserProfile {
    const { passwordHash: _ignored, ...safe } = user;
    return safe;
  }

  // Admin bootstrap passcode
  public getAdminPasscodeHash(): string | null {
    return this.state.adminPasscodeHash;
  }

  public setAdminPasscodeHash(hash: string): void {
    this.state.adminPasscodeHash = hash;
    this.persistNow();
  }

  // Users
  public getUsers(): StoredUser[] {
    return this.state.users;
  }

  public findUserByEmail(email: string): StoredUser | undefined {
    const norm = email.trim().toLowerCase();
    return this.state.users.find((u) => u.email.toLowerCase() === norm);
  }

  public findUserById(id: string): StoredUser | undefined {
    return this.state.users.find((u) => u.id === id);
  }

  public createUser(params: {
    email: string;
    password: string;
    displayName: string;
    isSandbox?: boolean;
  }): StoredUser {
    const user: StoredUser = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      email: params.email.trim().toLowerCase(),
      displayName: params.displayName.trim() || params.email.split('@')[0],
      passwordHash: hashPassword(params.password),
      plan: 'free',
      isAdmin: false,
      isSandbox: Boolean(params.isSandbox),
      suspended: false,
      emailVerified: Boolean(params.isSandbox),
      createdAt: new Date().toISOString(),
    };
    this.state.users.push(user);
    this.addAuditEvent(user.email, 'user.created', user.id, params.isSandbox ? 'Sandbox workspace created' : 'Account registered');
    this.persistNow();
    return user;
  }

  public updateUserPassword(userId: string, newPassword: string): void {
    const user = this.findUserById(userId);
    if (!user) return;
    user.passwordHash = hashPassword(newPassword);
    this.persistNow();
  }

  public setUserAdmin(userId: string, isAdmin: boolean): void {
    const user = this.findUserById(userId);
    if (!user) return;
    user.isAdmin = isAdmin;
    this.persistNow();
  }

  public setUserSuspended(userId: string, suspended: boolean, actorEmail: string): StoredUser | undefined {
    const user = this.findUserById(userId);
    if (!user) return undefined;
    user.suspended = suspended;
    this.addAuditEvent(actorEmail, suspended ? 'user.suspended' : 'user.unsuspended', user.email, `Account status updated`);
    this.persistNow();
    return user;
  }

  public setUserPlan(userId: string, plan: PlanTier, actorEmail: string): StoredUser | undefined {
    const user = this.findUserById(userId);
    if (!user) return undefined;
    user.plan = plan;
    this.addAuditEvent(actorEmail, 'user.plan_updated', user.email, `Plan changed to ${plan}`);
    this.persistNow();
    return user;
  }

  // Plans
  public getPlans(): HostingPlan[] {
    return this.state.plans;
  }

  public getPlan(tier: PlanTier): HostingPlan {
    return this.state.plans.find((p) => p.id === tier) ?? this.state.plans[0];
  }

  public updatePlan(tier: PlanTier, patch: Partial<HostingPlan>, actorEmail: string): HostingPlan | null {
    const plan = this.state.plans.find((p) => p.id === tier);
    if (!plan) return null;
    if (typeof patch.maxProjects === 'number') plan.maxProjects = Math.max(1, Math.min(200, Math.round(patch.maxProjects)));
    if (typeof patch.maxCpuPct === 'number') plan.maxCpuPct = Math.max(10, Math.min(800, Math.round(patch.maxCpuPct)));
    if (typeof patch.maxMemoryMb === 'number') plan.maxMemoryMb = Math.max(64, Math.min(16384, Math.round(patch.maxMemoryMb)));
    if (typeof patch.maxStorageMb === 'number') plan.maxStorageMb = Math.max(50, Math.min(50000, Math.round(patch.maxStorageMb)));
    if (typeof patch.deploymentsPerDay === 'number') plan.deploymentsPerDay = Math.max(1, Math.min(5000, Math.round(patch.deploymentsPerDay)));
    this.addAuditEvent(actorEmail, 'plan.updated', tier, `Updated resource quotas for ${plan.name}`);
    this.persistNow();
    return plan;
  }

  // Projects
  public getProjectsForUser(userId: string): Project[] {
    return this.state.projects
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public getAllProjects(): Project[] {
    return this.state.projects;
  }

  public getProjectById(id: string): Project | undefined {
    return this.state.projects.find((p) => p.id === id);
  }

  public createProject(project: Project): Project {
    this.state.projects.push(project);
    this.persistNow();
    return project;
  }

  public updateProject(id: string, updater: (p: Project) => void): Project | undefined {
    const project = this.getProjectById(id);
    if (!project) return undefined;
    updater(project);
    project.updatedAt = new Date().toISOString();
    this.schedulePersist();
    return project;
  }

  public deleteProject(id: string): boolean {
    const idx = this.state.projects.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.state.projects.splice(idx, 1);
    const removedDeploymentIds = new Set(
      this.state.deployments.filter((d) => d.projectId === id).map((d) => d.id)
    );
    this.state.deployments = this.state.deployments.filter((d) => d.projectId !== id);
    this.state.envVars = this.state.envVars.filter((e) => e.projectId !== id);
    this.state.logs = this.state.logs.filter((l) => l.projectId !== id);
    for (const did of removedDeploymentIds) {
      delete this.state.metrics[did];
    }
    const workspaceDir = resolveSafePath(WORKSPACES_ROOT, id);
    if (workspaceDir && fs.existsSync(workspaceDir)) {
      fs.rmSync(workspaceDir, { recursive: true, force: true });
    }
    this.persistNow();
    return true;
  }

  public writeTemplateWorkspace(projectId: string, templateId: string): {
    workspacePath: string;
    fileCount: number;
    totalBytes: number;
    detectedFiles: string[];
  } {
    const template = STARTER_TEMPLATES.find((t) => t.id === templateId);
    if (!template) {
      throw new Error(`Unknown template: ${templateId}`);
    }
    const projectDir = resolveSafePath(WORKSPACES_ROOT, projectId);
    if (!projectDir) throw new Error('Invalid project workspace path');
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.mkdirSync(projectDir, { recursive: true });
    let totalBytes = 0;
    const detectedFiles: string[] = [];
    for (const [relPath, content] of Object.entries(template.files)) {
      const target = resolveSafePath(projectDir, relPath);
      if (!target) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      totalBytes += Buffer.byteLength(content, 'utf8');
      detectedFiles.push(relPath);
    }
    return {
      workspacePath: projectDir,
      fileCount: detectedFiles.length,
      totalBytes,
      detectedFiles,
    };
  }

  // Deployments
  public getDeploymentsForProject(projectId: string): Deployment[] {
    return this.state.deployments
      .filter((d) => d.projectId === projectId)
      .sort((a, b) => b.version - a.version);
  }

  public getDeploymentsForUser(userId: string): Deployment[] {
    return this.state.deployments
      .filter((d) => d.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public getAllDeployments(): Deployment[] {
    return this.state.deployments;
  }

  public getDeploymentById(id: string): Deployment | undefined {
    return this.state.deployments.find((d) => d.id === id);
  }

  public createDeployment(deployment: Deployment): Deployment {
    this.state.deployments.push(deployment);
    this.persistNow();
    return deployment;
  }

  public updateDeployment(id: string, updater: (d: Deployment) => void): Deployment | undefined {
    const dep = this.getDeploymentById(id);
    if (!dep) return undefined;
    updater(dep);
    dep.updatedAt = new Date().toISOString();
    this.schedulePersist();
    return dep;
  }

  // Logs (bounded ring buffer per deployment: keep latest 400 entries)
  public appendLog(deploymentId: string, projectId: string, level: LogLevel, message: string): LogEntry {
    const entry: LogEntry = {
      id: `log_${crypto.randomBytes(6).toString('hex')}`,
      deploymentId,
      projectId,
      level,
      message,
      timestamp: new Date().toISOString(),
    };
    this.state.logs.push(entry);
    // Keep total log store bounded for performance.
    if (this.state.logs.length > 4000) {
      this.state.logs = this.state.logs.slice(-3000);
    }
    this.schedulePersist();
    return entry;
  }

  public getLogsForDeployment(deploymentId: string, limit = 250): LogEntry[] {
    return this.state.logs
      .filter((l) => l.deploymentId === deploymentId)
      .slice(-limit);
  }

  public clearLogsForDeployment(deploymentId: string): void {
    this.state.logs = this.state.logs.filter((l) => l.deploymentId !== deploymentId);
    this.persistNow();
  }

  public getRecentErrorLogs(limit = 40): LogEntry[] {
    return this.state.logs.filter((l) => l.level === 'error').slice(-limit).reverse();
  }

  // Metrics (real collected samples only; keep last 240 samples per deployment)
  public appendMetric(deploymentId: string, point: MetricPoint): void {
    if (!this.state.metrics[deploymentId]) {
      this.state.metrics[deploymentId] = [];
    }
    this.state.metrics[deploymentId].push(point);
    if (this.state.metrics[deploymentId].length > 240) {
      this.state.metrics[deploymentId] = this.state.metrics[deploymentId].slice(-240);
    }
    this.schedulePersist();
  }

  public getMetricsForDeployment(deploymentId: string): MetricPoint[] {
    return this.state.metrics[deploymentId] ?? [];
  }

  // Encrypted Environment Variables
  public getEnvVarsMeta(projectId: string) {
    return this.state.envVars
      .filter((v) => v.projectId === projectId)
      .map((v) => ({
        key: v.key,
        environment: v.environment,
        updatedAt: v.updatedAt,
        hasValue: true,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }

  public getDecryptedEnvMap(projectId: string, environment: 'production' | 'staging' | 'development' = 'production'): Record<string, string> {
    const out: Record<string, string> = {};
    for (const item of this.state.envVars) {
      if (item.projectId === projectId && item.environment === environment) {
        try {
          out[item.key] = decryptSecret(item.encryptedValue);
        } catch {
          // If encryption key changed across restarts, skip unreadable value safely.
        }
      }
    }
    return out;
  }

  public getDecryptedEnvValue(
    projectId: string,
    key: string,
    environment: 'production' | 'staging' | 'development' = 'production'
  ): string | null {
    const found = this.state.envVars.find(
      (v) => v.projectId === projectId && v.key === key && v.environment === environment
    );
    if (!found) return null;
    try {
      return decryptSecret(found.encryptedValue);
    } catch {
      return null;
    }
  }

  public upsertEnvVar(
    projectId: string,
    key: string,
    value: string,
    environment: 'production' | 'staging' | 'development' = 'production'
  ): void {
    const encryptedValue = encryptSecret(value);
    const existing = this.state.envVars.find(
      (v) => v.projectId === projectId && v.key === key && v.environment === environment
    );
    const now = new Date().toISOString();
    if (existing) {
      existing.encryptedValue = encryptedValue;
      existing.updatedAt = now;
    } else {
      this.state.envVars.push({
        projectId,
        environment,
        key,
        encryptedValue,
        updatedAt: now,
      });
    }
    this.persistNow();
  }

  public deleteEnvVar(
    projectId: string,
    key: string,
    environment?: 'production' | 'staging' | 'development'
  ): boolean {
    const before = this.state.envVars.length;
    this.state.envVars = this.state.envVars.filter(
      (v) =>
        !(
          v.projectId === projectId &&
          v.key === key &&
          (!environment || v.environment === environment)
        )
    );
    if (this.state.envVars.length !== before) {
      this.persistNow();
      return true;
    }
    return false;
  }

  // GitHub connections
  public saveGitHubConnection(userId: string, username: string, token: string): void {
    const existing = this.state.githubConnections.find((c) => c.userId === userId);
    const encryptedAccessToken = encryptSecret(token);
    const connectedAt = new Date().toISOString();
    if (existing) {
      existing.username = username;
      existing.encryptedAccessToken = encryptedAccessToken;
      existing.connectedAt = connectedAt;
    } else {
      this.state.githubConnections.push({ userId, username, encryptedAccessToken, connectedAt });
    }
    this.persistNow();
  }

  public getGitHubConnection(userId: string): { username: string; connectedAt: string; token: string | null } | null {
    const found = this.state.githubConnections.find((c) => c.userId === userId);
    if (!found) return null;
    try {
      return {
        username: found.username,
        connectedAt: found.connectedAt,
        token: decryptSecret(found.encryptedAccessToken),
      };
    } catch {
      return { username: found.username, connectedAt: found.connectedAt, token: null };
    }
  }

  // Exness encrypted per-user credentials (never returned raw to clients)
  public saveExnessConnection(
    userId: string,
    creds: {
      apiKey: string;
      secretKey: string;
      accountId: string;
      mainHost: string;
      altHost: string;
    }
  ): void {
    const encryptedApiKey = encryptSecret(creds.apiKey.trim());
    const encryptedSecretKey = encryptSecret(creds.secretKey.trim());
    const updatedAt = new Date().toISOString();
    const existing = this.state.exnessConnections.find((c) => c.userId === userId);
    if (existing) {
      existing.encryptedApiKey = encryptedApiKey;
      existing.encryptedSecretKey = encryptedSecretKey;
      existing.accountId = creds.accountId.trim();
      existing.mainHost = creds.mainHost.trim();
      existing.altHost = creds.altHost.trim();
      existing.updatedAt = updatedAt;
    } else {
      this.state.exnessConnections.push({
        userId,
        encryptedApiKey,
        encryptedSecretKey,
        accountId: creds.accountId.trim(),
        mainHost: creds.mainHost.trim(),
        altHost: creds.altHost.trim(),
        updatedAt,
      });
    }
    this.persistNow();
  }

  public getExnessConnection(userId: string): {
    apiKey: string;
    secretKey: string;
    accountId: string;
    mainHost: string;
    altHost: string;
    updatedAt: string;
  } | null {
    const found = this.state.exnessConnections.find((c) => c.userId === userId);
    if (!found) return null;
    try {
      return {
        apiKey: decryptSecret(found.encryptedApiKey),
        secretKey: decryptSecret(found.encryptedSecretKey),
        accountId: found.accountId,
        mainHost: found.mainHost,
        altHost: found.altHost,
        updatedAt: found.updatedAt,
      };
    } catch {
      return null;
    }
  }

  public deleteExnessConnection(userId: string): boolean {
    const before = this.state.exnessConnections.length;
    this.state.exnessConnections = this.state.exnessConnections.filter((c) => c.userId !== userId);
    if (this.state.exnessConnections.length !== before) {
      this.persistNow();
      return true;
    }
    return false;
  }

  // Audit
  public addAuditEvent(actorEmail: string, action: string, target: string, details: string): void {
    this.state.auditEvents.push({
      id: `aud_${crypto.randomBytes(5).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorEmail,
      action,
      target,
      details,
    });
    if (this.state.auditEvents.length > 200) {
      this.state.auditEvents = this.state.auditEvents.slice(-200);
    }
  }

  public getAuditEvents(limit = 50): AuditEvent[] {
    return this.state.auditEvents.slice(-limit).reverse();
  }

  // Seed two real runnable starter backends for fresh workspaces
  public seedStarterProjects(user: StoredUser): Project[] {
    const now = new Date().toISOString();
    const nodeId = `prj_${crypto.randomBytes(6).toString('hex')}`;
    const nodeWs = this.writeTemplateWorkspace(nodeId, 'node-api-starter');
    const nodeProject: Project = {
      id: nodeId,
      userId: user.id,
      name: 'orders-api-node',
      description: 'Zero-dependency Node.js HTTP JSON API ready to deploy, monitor, and crash-test.',
      hostingMode: 'sandbox',
      config: {
        language: 'node',
        framework: 'node-http',
        rootDirectory: '.',
        installCommand: '',
        startupCommand: 'node server.js',
        port: 3000,
        healthCheckPath: '/health',
        restartPolicy: 'on-failure',
        maxRetries: 3,
        memoryLimitMb: 256,
        cpuLimitPct: 50,
      },
      source: {
        type: 'template',
        templateId: 'node-api-starter',
        fileCount: nodeWs.fileCount,
        totalBytes: nodeWs.totalBytes,
        detectedFiles: nodeWs.detectedFiles,
        workspacePath: nodeWs.workspacePath,
      },
      activeDeploymentId: null,
      status: 'stopped',
      createdAt: now,
      updatedAt: now,
      lastRestartAt: null,
    };

    const pyId = `prj_${crypto.randomBytes(6).toString('hex')}`;
    const pyWs = this.writeTemplateWorkspace(pyId, 'python-api-starter');
    const pyProject: Project = {
      id: pyId,
      userId: user.id,
      name: 'telemetry-api-py',
      description: 'Zero-dependency Python 3.11 HTTP service with live health probe and JSON endpoints.',
      hostingMode: 'sandbox',
      config: {
        language: 'python',
        framework: 'python-http',
        rootDirectory: '.',
        installCommand: '',
        startupCommand: 'python3 server.py',
        port: 8000,
        healthCheckPath: '/health',
        restartPolicy: 'on-failure',
        maxRetries: 3,
        memoryLimitMb: 256,
        cpuLimitPct: 50,
      },
      source: {
        type: 'template',
        templateId: 'python-api-starter',
        fileCount: pyWs.fileCount,
        totalBytes: pyWs.totalBytes,
        detectedFiles: pyWs.detectedFiles,
        workspacePath: pyWs.workspacePath,
      },
      activeDeploymentId: null,
      status: 'stopped',
      createdAt: now,
      updatedAt: now,
      lastRestartAt: null,
    };

    this.state.projects.push(nodeProject, pyProject);
    this.upsertEnvVar(nodeId, 'APP_NAME', 'Orders API (Node.js)', 'production');
    this.upsertEnvVar(pyId, 'APP_NAME', 'Telemetry Service (Python)', 'production');
    this.persistNow();
    return [nodeProject, pyProject];
  }
}

export const store = new PocketStore();
