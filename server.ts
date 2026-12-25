import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type {
  ApiTestResult,
  DashboardSummary,
  HostingMode,
  LogEntry,
  PlanTier,
  Project,
  RestartPolicy,
} from './src/types/pocket';
import { detectProjectConfig, isValidEnvKey } from './src/utils/projectDetector';
import { BLUEPRINT_DOCS } from './server/blueprints';
import {
  clearAccessPointCache,
  discoverAccessPoint,
  ensureAccessPoint,
  exnessSignedFetch,
  extractExnessPublicKeyHex,
  generateIdempotencyKey,
  getCachedAccessPoint,
  importExnessPrivateKey,
  isAllowedExnessUrl,
  normalizeExnessHost,
  validateAccountId,
  validateIdempotencyKey,
  type ExnessCredentials,
} from './server/exness';
import { runner } from './server/runner';
import {
  hashPassword,
  isValidGitHubSlug,
  resolveSafePath,
  signSessionToken,
  timingSafeEqualsString,
  verifyPassword,
  verifySessionToken,
} from './server/security';
import { store, type StoredUser, WORKSPACES_ROOT } from './server/store';
import { STARTER_TEMPLATES } from './server/templates';

interface AuthenticatedRequest extends Request {
  user?: StoredUser;
}

const PORT = Number(process.env.PORT || 3000);
const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Baseline safe security headers compatible with AI Studio iframe hosting.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Simple in-memory rate limiter for auth & mutations.
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
    }
    next();
  };
}

function getBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured.startsWith('http') && !configured.includes('MY_APP_URL')) {
    return configured.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0] || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0] || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
  const user = store.findUserById(payload.sub);
  if (!user) {
    return res.status(401).json({ error: 'Account not found.' });
  }
  if (user.suspended) {
    return res.status(403).json({ error: 'This account has been suspended by an administrator.' });
  }
  req.user = user;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user?.isAdmin) {
    return res.status(403).json({ error: 'Administrator verification required.' });
  }
  next();
}

function ensureOwnsProject(req: AuthenticatedRequest, res: Response, projectId: string): Project | null {
  const project = store.getProjectById(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return null;
  }
  if (project.userId !== req.user!.id && !req.user!.isAdmin) {
    res.status(403).json({ error: 'You do not have permission to access this project.' });
    return null;
  }
  return project;
}

// Multipart upload config: memory storage capped at 10 MB compressed ZIP.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok =
      file.originalname.toLowerCase().endsWith('.zip') ||
      file.mimetype === 'application/zip' ||
      file.mimetype === 'application/x-zip-compressed' ||
      file.mimetype === 'application/octet-stream';
    if (!ok) return cb(new Error('Only .zip project archives are accepted.'));
    cb(null, true);
  },
});

// ========================
// SYSTEM & PUBLIC METADATA
// ========================

app.get('/api/system/capabilities', (_req, res) => {
  res.json(runner.getCapabilities());
});

app.get('/api/templates', (_req, res) => {
  res.json(
    STARTER_TEMPLATES.map(({ files: _files, ...meta }) => ({
      ...meta,
      fileList: Object.keys(_files),
    }))
  );
});

app.get('/api/plans', (_req, res) => {
  res.json(store.getPlans());
});

// ========================
// AUTHENTICATION
// ========================

app.post('/api/auth/register', rateLimit(15, 60_000), (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const displayName = String(req.body?.displayName ?? '').trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
  }
  if (store.findUserByEmail(email)) {
    return res.status(409).json({ error: 'An account with this email already exists.' });
  }

  const user = store.createUser({ email, password, displayName });
  store.seedStarterProjects(user);
  const token = signSessionToken(user.id, user.email);
  res.status(201).json({ token, user: store.sanitizeUser(user) });
});

app.post('/api/auth/login', rateLimit(20, 60_000), (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const user = store.findUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (user.suspended) {
    return res.status(403).json({ error: 'This account has been suspended.' });
  }

  const token = signSessionToken(user.id, user.email);
  res.json({ token, user: store.sanitizeUser(user) });
});

app.post('/api/auth/sandbox', rateLimit(20, 60_000), (_req, res) => {
  const idSuffix = crypto.randomBytes(4).toString('hex');
  const randomPassword = crypto.randomBytes(24).toString('base64url');
  const user = store.createUser({
    email: `sandbox-${idSuffix}@pocketserver.local`,
    password: randomPassword,
    displayName: 'Sandbox Developer',
    isSandbox: true,
  });
  store.seedStarterProjects(user);
  const token = signSessionToken(user.id, user.email);
  res.status(201).json({ token, user: store.sanitizeUser(user) });
});

app.post('/api/auth/logout', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', rateLimit(10, 60_000), (req, res) => {
  const email = String(req.body?.email ?? '').trim();
  if (!email) {
    return res.status(400).json({ error: 'Please provide your email address.' });
  }
  res.json({
    ok: false,
    message:
      'Outbound SMTP email delivery is not configured in this preview environment. Configure an email provider in your deployed FastAPI backend to send password reset and verification links.',
  });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: store.sanitizeUser(req.user!) });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  if (req.user!.isSandbox) {
    return res.status(400).json({ error: 'Password changes are only available for registered email accounts.' });
  }
  if (!verifyPassword(currentPassword, req.user!.passwordHash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  }
  store.updateUserPassword(req.user!.id, newPassword);
  res.json({ ok: true });
});

app.post('/api/auth/refresh', requireAuth, (req: AuthenticatedRequest, res) => {
  const token = signSessionToken(req.user!.id, req.user!.email);
  res.json({ token, user: store.sanitizeUser(req.user!) });
});

// ========================
// DASHBOARD SUMMARY
// ========================

app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
  const projects = store.getProjectsForUser(req.user!.id);
  let runningServers = 0;
  let startingServers = 0;
  let stoppedServers = 0;
  let failedDeployments = 0;
  let totalCpu: number | null = null;
  let totalRamMb = 0;
  let totalStorageMb = 0;
  let totalRpm = 0;
  let uptimeSum = 0;
  let uptimeCount = 0;

  for (const p of projects) {
    totalStorageMb += runner.getDirectorySizeMb(p.source.workspacePath);
    if (p.status === 'running') runningServers += 1;
    else if (p.status === 'starting' || p.status === 'warning') startingServers += 1;
    else if (p.status === 'failed') failedDeployments += 1;
    else stoppedServers += 1;

    if (p.activeDeploymentId) {
      const dep = store.getDeploymentById(p.activeDeploymentId);
      if (dep?.startedAt && p.status === 'running') {
        uptimeSum += Math.max(0, Math.floor((Date.now() - Date.parse(dep.startedAt)) / 1000));
        uptimeCount += 1;
      }
      totalRpm += runner.getLiveRpm(p.activeDeploymentId);
      const metrics = store.getMetricsForDeployment(p.activeDeploymentId);
      const latest = metrics[metrics.length - 1];
      if (latest && p.status === 'running') {
        if (latest.memoryMb !== null) totalRamMb += latest.memoryMb;
        if (latest.cpuPct !== null) totalCpu = (totalCpu ?? 0) + latest.cpuPct;
      }
    }
  }

  const summary: DashboardSummary = {
    totalProjects: projects.length,
    runningServers,
    startingServers,
    stoppedServers,
    failedDeployments,
    totalCpuPct: totalCpu !== null ? Number(totalCpu.toFixed(2)) : null,
    totalRamMb: Number(totalRamMb.toFixed(2)),
    totalStorageMb: Number(totalStorageMb.toFixed(3)),
    totalRequestsPerMin: totalRpm,
    hostTotalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
    hostFreeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
    hostCpuCount: os.cpus().length,
    avgUptimeSeconds: uptimeCount > 0 ? Math.round(uptimeSum / uptimeCount) : 0,
  };

  res.json({ summary, projects, capabilities: runner.getCapabilities() });
});

// ========================
// PROJECTS & UPLOADS
// ========================

app.get('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
  const projects = store.getProjectsForUser(req.user!.id);
  const enriched = projects.map((p) => {
    const dep = p.activeDeploymentId ? store.getDeploymentById(p.activeDeploymentId) ?? null : null;
    const metrics = dep ? store.getMetricsForDeployment(dep.id) : [];
    const latestMetric = metrics[metrics.length - 1] ?? null;
    return {
      ...p,
      activeDeployment: dep,
      latestMetric,
      storageMb: runner.getDirectorySizeMb(p.source.workspacePath),
      liveRpm: dep ? runner.getLiveRpm(dep.id) : 0,
    };
  });
  res.json(enriched);
});

app.get('/api/projects/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  const deployments = store.getDeploymentsForProject(project.id);
  const envVars = store.getEnvVarsMeta(project.id);
  res.json({
    project,
    deployments,
    envVars,
    storageMb: runner.getDirectorySizeMb(project.source.workspacePath),
  });
});

app.post('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
  const plan = store.getPlan(req.user!.plan);
  const existing = store.getProjectsForUser(req.user!.id);
  if (existing.length >= plan.maxProjects && !req.user!.isAdmin) {
    return res.status(403).json({
      error: `Your ${plan.name} plan allows up to ${plan.maxProjects} projects. Delete an unused project or upgrade in Profile.`,
    });
  }

  const name = String(req.body?.name ?? '').trim();
  if (!name || name.length < 2 || name.length > 60) {
    return res.status(400).json({ error: 'Project name must be between 2 and 60 characters.' });
  }

  const description = String(req.body?.description ?? '').trim().slice(0, 240);
  const hostingModeRaw = String(req.body?.hostingMode ?? 'sandbox');
  const hostingMode: HostingMode =
    hostingModeRaw === 'phone' || hostingModeRaw === 'cloud-blueprint' ? hostingModeRaw : 'sandbox';
  const templateId = req.body?.templateId ? String(req.body.templateId) : undefined;
  const restartPolicyRaw = String(req.body?.restartPolicy ?? 'on-failure');
  const restartPolicy: RestartPolicy =
    restartPolicyRaw === 'never' || restartPolicyRaw === 'always' ? restartPolicyRaw : 'on-failure';

  const projectId = `prj_${crypto.randomBytes(6).toString('hex')}`;
  let fileCount = 0;
  let totalBytes = 0;
  let detectedFiles: string[] = [];
  let workspacePath: string | undefined;

  const tpl = templateId ? STARTER_TEMPLATES.find((t) => t.id === templateId) : undefined;
  if (tpl) {
    const ws = store.writeTemplateWorkspace(projectId, tpl.id);
    fileCount = ws.fileCount;
    totalBytes = ws.totalBytes;
    detectedFiles = ws.detectedFiles;
    workspacePath = ws.workspacePath;
  }

  const now = new Date().toISOString();
  const project: Project = {
    id: projectId,
    userId: req.user!.id,
    name,
    description,
    hostingMode,
    config: {
      language: req.body?.language === 'python' ? 'python' : tpl?.language ?? 'node',
      framework: req.body?.framework ?? tpl?.framework ?? 'node-http',
      rootDirectory: String(req.body?.rootDirectory ?? '.').trim() || '.',
      installCommand: String(req.body?.installCommand ?? tpl?.installCommand ?? '').trim(),
      startupCommand: String(req.body?.startupCommand ?? tpl?.startupCommand ?? 'node server.js').trim(),
      port: Math.max(1024, Math.min(65535, Number(req.body?.port ?? tpl?.defaultPort ?? 3000) || 3000)),
      healthCheckPath: String(req.body?.healthCheckPath ?? tpl?.healthCheckPath ?? '/health').trim() || '/health',
      restartPolicy,
      maxRetries: Math.max(0, Math.min(10, Number(req.body?.maxRetries ?? 3) || 3)),
      memoryLimitMb: Math.min(plan.maxMemoryMb, Math.max(64, Number(req.body?.memoryLimitMb ?? 256) || 256)),
      cpuLimitPct: Math.min(plan.maxCpuPct, Math.max(10, Number(req.body?.cpuLimitPct ?? 50) || 50)),
    },
    source: {
      type: tpl ? 'template' : req.body?.sourceType === 'github' ? 'github' : 'zip',
      templateId: tpl?.id,
      githubRepo: req.body?.githubRepo ? String(req.body.githubRepo).trim() : undefined,
      githubBranch: req.body?.githubBranch ? String(req.body.githubBranch).trim() : undefined,
      fileCount,
      totalBytes,
      detectedFiles,
      workspacePath,
    },
    activeDeploymentId: null,
    status: 'stopped',
    createdAt: now,
    updatedAt: now,
    lastRestartAt: null,
  };

  store.createProject(project);
  store.addAuditEvent(req.user!.email, 'project.created', project.name, `${project.config.language} / ${project.config.framework}`);
  res.status(201).json(project);
});

app.patch('/api/projects/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  const updated = store.updateProject(project.id, (p) => {
    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      p.name = req.body.name.trim().slice(0, 60);
    }
    if (typeof req.body?.description === 'string') {
      p.description = req.body.description.trim().slice(0, 240);
    }
    if (req.body?.config && typeof req.body.config === 'object') {
      const c = req.body.config;
      if (typeof c.rootDirectory === 'string') p.config.rootDirectory = c.rootDirectory.trim() || '.';
      if (typeof c.installCommand === 'string') p.config.installCommand = c.installCommand.trim();
      if (typeof c.startupCommand === 'string') p.config.startupCommand = c.startupCommand.trim();
      if (typeof c.healthCheckPath === 'string') p.config.healthCheckPath = c.healthCheckPath.trim() || '/health';
      if (typeof c.port === 'number') p.config.port = Math.max(1024, Math.min(65535, Math.round(c.port)));
      if (c.restartPolicy === 'never' || c.restartPolicy === 'on-failure' || c.restartPolicy === 'always') {
        p.config.restartPolicy = c.restartPolicy;
      }
      if (typeof c.maxRetries === 'number') p.config.maxRetries = Math.max(0, Math.min(10, Math.round(c.maxRetries)));
    }
    if (req.body?.hostingMode === 'sandbox' || req.body?.hostingMode === 'phone' || req.body?.hostingMode === 'cloud-blueprint') {
      p.hostingMode = req.body.hostingMode;
    }
  });
  res.json(updated);
});

app.delete('/api/projects/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  await runner.stopProject(project.id);
  store.deleteProject(project.id);
  store.addAuditEvent(req.user!.email, 'project.deleted', project.name, project.id);
  res.json({ ok: true });
});

// Upload & safely inspect/extract a ZIP into a project workspace
app.post('/api/projects/:id/upload', requireAuth, upload.single('archive'), (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  if (!req.file?.buffer) {
    return res.status(400).json({ error: 'Attach a .zip archive file using the "archive" field.' });
  }
  try {
    const extracted = runner.inspectAndExtractZip(project.id, req.file.buffer);
    const updated = store.updateProject(project.id, (p) => {
      p.source = {
        type: 'zip',
        filename: req.file!.originalname,
        fileCount: extracted.fileCount,
        totalBytes: extracted.totalBytes,
        detectedFiles: extracted.detectedFiles,
        workspacePath: extracted.workspacePath,
      };
      p.config.language = extracted.detected.language;
      p.config.framework = extracted.detected.framework;
      p.config.rootDirectory = extracted.detected.rootDirectory;
      p.config.installCommand = extracted.detected.installCommand;
      p.config.startupCommand = extracted.detected.startupCommand;
      p.config.port = extracted.detected.defaultPort;
      p.config.healthCheckPath = extracted.detected.healthCheckPath;
    });
    res.json({ project: updated, detected: extracted.detected });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to inspect ZIP archive.' });
  }
});

// Standalone ZIP inspector before project creation
app.post('/api/uploads/inspect', requireAuth, upload.single('archive'), (req: AuthenticatedRequest, res) => {
  if (!req.file?.buffer) {
    return res.status(400).json({ error: 'Please select a .zip project file to inspect.' });
  }
  try {
    const tempId = `tmp_${crypto.randomBytes(6).toString('hex')}`;
    const extracted = runner.inspectAndExtractZip(tempId, req.file.buffer);
    // Clean up temporary extraction immediately
    const tempPath = resolveSafePath(WORKSPACES_ROOT, tempId);
    if (tempPath && fs.existsSync(tempPath)) fs.rmSync(tempPath, { recursive: true, force: true });
    res.json({
      filename: req.file.originalname,
      fileCount: extracted.fileCount,
      totalBytes: extracted.totalBytes,
      detected: extracted.detected,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Invalid ZIP archive.' });
  }
});

// ========================
// DEPLOYMENTS & LIFECYCLE
// ========================

app.post('/api/projects/:id/deploy', requireAuth, async (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  try {
    const deployment = await runner.deployProject(project, getBaseUrl(req));
    store.addAuditEvent(req.user!.email, 'deployment.created', project.name, `v${deployment.version}`);
    res.status(202).json(deployment);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Deployment failed to start.' });
  }
});

app.get('/api/projects/:id/deployments', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  res.json(store.getDeploymentsForProject(project.id));
});

app.get('/api/deployments', requireAuth, (req: AuthenticatedRequest, res) => {
  const deployments = store.getDeploymentsForUser(req.user!.id);
  const enriched = deployments.map((d) => {
    const project = store.getProjectById(d.projectId);
    return {
      ...d,
      projectName: project?.name ?? 'Deleted project',
      language: project?.config.language ?? null,
      framework: project?.config.framework ?? null,
      hostingMode: project?.hostingMode ?? null,
    };
  });
  res.json(enriched);
});

app.get('/api/deployments/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  res.json(dep);
});

app.post('/api/deployments/:id/start', requireAuth, async (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  try {
    const updated = await runner.startDeployment(dep.id);
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to start server.' });
  }
});

app.post('/api/deployments/:id/stop', requireAuth, async (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  const updated = await runner.stopDeployment(dep.id);
  res.json(updated);
});

app.post('/api/deployments/:id/restart', requireAuth, async (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  try {
    const updated = await runner.restartDeployment(dep.id);
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to restart server.' });
  }
});

app.post('/api/projects/actions/start-all', requireAuth, async (req: AuthenticatedRequest, res) => {
  const projects = store.getProjectsForUser(req.user!.id).filter((p) => p.hostingMode === 'sandbox');
  const results = [];
  for (const p of projects) {
    if (p.status !== 'running') {
      const dep = await runner.deployProject(p, getBaseUrl(req));
      results.push(dep.id);
    }
  }
  res.json({ startedCount: results.length, deploymentIds: results });
});

app.post('/api/projects/actions/stop-all', requireAuth, async (req: AuthenticatedRequest, res) => {
  const projects = store.getProjectsForUser(req.user!.id);
  for (const p of projects) {
    await runner.stopProject(p.id);
  }
  res.json({ ok: true, stoppedCount: projects.length });
});

// ========================
// LOGS & LIVE SSE STREAM
// ========================

app.get('/api/deployments/:id/logs', requireAuth, (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  res.json(store.getLogsForDeployment(dep.id, 300));
});

app.delete('/api/deployments/:id/logs', requireAuth, (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  store.clearLogsForDeployment(dep.id);
  res.json({ ok: true });
});

app.get('/api/deployments/:id/logs/stream', requireAuth, (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const initial = store.getLogsForDeployment(dep.id, 150);
  res.write(`event: snapshot\ndata: ${JSON.stringify(initial)}\n\n`);

  const onLog = (entry: LogEntry) => {
    res.write(`event: log\ndata: ${JSON.stringify(entry)}\n\n`);
  };
  runner.on(`log:${dep.id}`, onLog);

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat\n\n`);
  }, 15_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    runner.off(`log:${dep.id}`, onLog);
    res.end();
  });
});

// ========================
// MONITORING & HEALTH
// ========================

app.get('/api/deployments/:id/metrics', requireAuth, (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  const range = String(req.query.range ?? '1h');
  const now = Date.now();
  const windowMs =
    range === '5m'
      ? 5 * 60_000
      : range === '24h'
        ? 24 * 60 * 60_000
        : range === '7d'
          ? 7 * 24 * 60 * 60_000
          : 60 * 60_000;
  const points = store
    .getMetricsForDeployment(dep.id)
    .filter((pt) => Date.parse(pt.timestamp) >= now - windowMs);
  res.json({
    deploymentId: dep.id,
    range,
    points,
    liveRpm: runner.getLiveRpm(dep.id),
    lastHealthStatus: dep.lastHealthStatus,
    lastHealthCheckAt: dep.lastHealthCheckAt,
  });
});

app.get('/api/deployments/:id/health', requireAuth, async (req: AuthenticatedRequest, res) => {
  const dep = store.getDeploymentById(String(req.params.id));
  if (!dep) return res.status(404).json({ error: 'Deployment not found.' });
  if (dep.userId !== req.user!.id && !req.user!.isAdmin) return res.status(403).json({ error: 'Forbidden.' });
  const result = await runner.checkDeploymentHealthNow(dep.id);
  res.json(result);
});

// ========================
// ENVIRONMENT VARIABLES (ENCRYPTED)
// ========================

app.get('/api/projects/:id/environment', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  res.json(store.getEnvVarsMeta(project.id));
});

app.post('/api/projects/:id/environment', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  const key = String(req.body?.key ?? '').trim().toUpperCase();
  const value = String(req.body?.value ?? '');
  const envRaw = String(req.body?.environment ?? 'production');
  const environment: 'production' | 'staging' | 'development' =
    envRaw === 'staging' || envRaw === 'development' ? envRaw : 'production';

  if (!isValidEnvKey(key)) {
    return res.status(400).json({ error: 'Variable name must use uppercase letters, numbers, and underscores (starting with a letter or underscore).' });
  }
  store.upsertEnvVar(project.id, key, value, environment);
  store.addAuditEvent(req.user!.email, 'env.updated', project.name, `Updated ${key} (${environment})`);
  res.status(201).json(store.getEnvVarsMeta(project.id));
});

app.post('/api/projects/:id/environment/:key/reveal', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  const key = String(req.params.key).trim().toUpperCase();
  const envRaw = String(req.body?.environment ?? 'production');
  const environment: 'production' | 'staging' | 'development' =
    envRaw === 'staging' || envRaw === 'development' ? envRaw : 'production';

  // Non-sandbox accounts must re-confirm their password before revealing encrypted secrets.
  if (!req.user!.isSandbox) {
    const password = String(req.body?.password ?? '');
    if (!verifyPassword(password, req.user!.passwordHash)) {
      return res.status(401).json({ error: 'Password verification failed.' });
    }
  }
  const value = store.getDecryptedEnvValue(project.id, key, environment);
  if (value === null) return res.status(404).json({ error: 'Environment variable not found.' });
  res.json({ key, environment, value });
});

app.delete('/api/projects/:id/environment/:key', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  const key = String(req.params.key).trim().toUpperCase();
  const environment = req.query.environment ? String(req.query.environment) : undefined;
  const deleted = store.deleteEnvVar(
    project.id,
    key,
    environment === 'staging' || environment === 'development' || environment === 'production'
      ? environment
      : undefined
  );
  if (!deleted) return res.status(404).json({ error: 'Variable not found.' });
  res.json({ ok: true, items: store.getEnvVarsMeta(project.id) });
});

// ========================
// GITHUB INTEGRATION (PUBLIC INSPECTION)
// ========================

app.post('/api/github/inspect', requireAuth, rateLimit(15, 60_000), async (req: AuthenticatedRequest, res) => {
  const slug = isValidGitHubSlug(String(req.body?.repo ?? ''));
  if (!slug) {
    return res.status(400).json({ error: 'Enter a valid GitHub repository (e.g. owner/repo or https://github.com/owner/repo).' });
  }
  const conn = store.getGitHubConnection(req.user!.id);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'PocketServer-ControlPlane',
  };
  if (conn?.token) {
    headers.Authorization = `Bearer ${conn.token}`;
  }

  try {
    const repoResp = await fetch(`https://api.github.com/repos/${encodeURIComponent(slug.owner)}/${encodeURIComponent(slug.repo)}`, { headers });
    if (!repoResp.ok) {
      return res.status(repoResp.status === 404 ? 404 : 502).json({
        error:
          repoResp.status === 404
            ? `Repository "${slug.owner}/${slug.repo}" was not found or is private.`
            : `GitHub API returned HTTP ${repoResp.status}.`,
      });
    }
    const repoMeta = (await repoResp.json()) as {
      full_name: string;
      description: string | null;
      default_branch: string;
      private: boolean;
      language: string | null;
    };

    const branch = String(req.body?.branch ?? '').trim() || repoMeta.default_branch;
    const contentsResp = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(slug.owner)}/${encodeURIComponent(slug.repo)}/contents?ref=${encodeURIComponent(branch)}`,
      { headers }
    );
    let fileNames: string[] = [];
    if (contentsResp.ok) {
      const items = (await contentsResp.json()) as Array<{ name: string; type: string }>;
      if (Array.isArray(items)) {
        fileNames = items.map((i) => i.name);
      }
    }

    const detected = detectProjectConfig(fileNames);
    res.json({
      fullName: repoMeta.full_name,
      description: repoMeta.description,
      defaultBranch: repoMeta.default_branch,
      branch,
      isPrivate: repoMeta.private,
      primaryLanguage: repoMeta.language,
      rootFiles: fileNames,
      detected,
    });
  } catch (err: any) {
    res.status(502).json({
      error: `Unable to reach api.github.com from this container (${err?.message || 'network unavailable'}). You can still upload a ZIP archive or register the repo as a Cloud Blueprint.`,
    });
  }
});

app.post('/api/github/connect', requireAuth, (req: AuthenticatedRequest, res) => {
  const username = String(req.body?.username ?? '').trim();
  const token = String(req.body?.accessToken ?? '').trim();
  if (!username || !token) {
    return res.status(400).json({ error: 'GitHub username and personal access token are required.' });
  }
  store.saveGitHubConnection(req.user!.id, username, token);
  res.json({ ok: true, username, connectedAt: new Date().toISOString() });
});

app.get('/api/github/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const conn = store.getGitHubConnection(req.user!.id);
  res.json({
    connected: Boolean(conn),
    username: conn?.username ?? null,
    connectedAt: conn?.connectedAt ?? null,
  });
});

// ========================
// PHONE HOSTING ENDPOINTS
// ========================

app.post('/api/phone/register', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.body?.projectId ?? ''));
  if (!project) return;
  const deviceName = String(req.body?.deviceName ?? 'Android Device').trim().slice(0, 60);
  const localIp = String(req.body?.localIp ?? '192.168.1.x').trim().slice(0, 45);
  const updated = store.updateProject(project.id, (p) => {
    p.hostingMode = 'phone';
    p.phoneDeviceInfo = {
      deviceName,
      localIp,
      lastHeartbeat: new Date().toISOString(),
      batteryOptimizationDisabled: Boolean(req.body?.batteryOptimizationDisabled),
      networkType: String(req.body?.networkType ?? 'Wi-Fi').slice(0, 30),
    };
  });
  res.json(updated);
});

app.post('/api/phone/heartbeat', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.body?.projectId ?? ''));
  if (!project) return;
  const status = req.body?.running ? 'running' : 'stopped';
  const updated = store.updateProject(project.id, (p) => {
    p.status = status;
    p.phoneDeviceInfo = {
      deviceName: String(req.body?.deviceName ?? p.phoneDeviceInfo?.deviceName ?? 'Android Device'),
      localIp: String(req.body?.localIp ?? p.phoneDeviceInfo?.localIp ?? '192.168.1.x'),
      lastHeartbeat: new Date().toISOString(),
      batteryOptimizationDisabled: Boolean(req.body?.batteryOptimizationDisabled),
      networkType: String(req.body?.networkType ?? 'Wi-Fi'),
    };
  });
  res.json({ ok: true, project: updated });
});

// ========================
// SAFE INTERNAL API TESTER & LIVE PROXY
// ========================

app.post('/api/projects/:id/test-api', requireAuth, async (req: AuthenticatedRequest, res) => {
  const project = ensureOwnsProject(req, res, String(req.params.id));
  if (!project) return;
  const port = runner.getAssignedPort(project.id);
  if (!port) {
    return res.status(409).json({ error: 'Server is not running. Start or deploy it before testing the API.' });
  }
  const methodRaw = String(req.body?.method ?? 'GET').toUpperCase();
  const allowedMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  const method = allowedMethods.includes(methodRaw) ? methodRaw : 'GET';
  const reqPathRaw = String(req.body?.path ?? '/health').trim();
  const reqPath = reqPathRaw.startsWith('/') ? reqPathRaw : `/${reqPathRaw}`;
  const targetUrl = `http://127.0.0.1:${port}${reqPath}`;
  const start = Date.now();
  try {
    const fetchInit: RequestInit = { method };
    if (method !== 'GET' && method !== 'DELETE' && typeof req.body?.body === 'string' && req.body.body.trim()) {
      fetchInit.body = req.body.body;
      fetchInit.headers = { 'Content-Type': 'application/json' };
    }
    const resp = await fetch(targetUrl, fetchInit);
    const body = await resp.text();
    const latencyMs = Date.now() - start;
    runner.recordProxyHit(project.id, latencyMs, resp.status);
    const headers: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const result: ApiTestResult = {
      url: `${getBaseUrl(req)}/proxy/${project.id}${reqPath}`,
      method,
      statusCode: resp.status,
      statusText: resp.statusText,
      latencyMs,
      headers,
      body: body.slice(0, 8000),
      timestamp: new Date().toISOString(),
    };
    res.json(result);
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Failed to reach running server process.' });
  }
});

// Live HTTP proxy gateway forwarding /proxy/:projectId/* to running loopback process.
app.use('/proxy/:projectId', async (req, res) => {
  const projectId = String(req.params.projectId);
  if (!/^prj_[a-f0-9]+$/.test(projectId)) {
    return res.status(400).json({ error: 'Invalid project identifier.' });
  }
  const project = store.getProjectById(projectId);
  if (!project) {
    return res.status(404).json({ error: 'Pocket Server project not found.' });
  }
  const port = runner.getAssignedPort(projectId);
  if (!port) {
    return res.status(503).json({
      error: `Server "${project.name}" is currently ${project.status}. Start it from Pocket Server to serve traffic.`,
    });
  }
  const forwardPath = req.url && req.url.startsWith('/') ? req.url : `/${req.url || ''}`;
  const targetUrl = `http://127.0.0.1:${port}${forwardPath}`;
  const start = Date.now();
  try {
    const method = req.method.toUpperCase();
    const init: RequestInit = { method };
    if (method !== 'GET' && method !== 'HEAD' && req.body && Object.keys(req.body).length > 0) {
      init.body = JSON.stringify(req.body);
      init.headers = { 'Content-Type': 'application/json' };
    }
    const upstream = await fetch(targetUrl, init);
    const bodyText = await upstream.text();
    const latencyMs = Date.now() - start;
    runner.recordProxyHit(projectId, latencyMs, upstream.status);
    res.status(upstream.status);
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    res.send(bodyText);
  } catch (err: any) {
    runner.recordProxyHit(projectId, Date.now() - start, 502);
    res.status(502).json({ error: err?.message || 'Upstream backend unreachable.' });
  }
});

// ========================
// EXNESS TRADING API (ED25519 SIGNED PROXY)
// ========================

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 12) return '••••••';
  return `${trimmed.slice(0, 8)}...${trimmed.slice(-4)}`;
}

function maskPublicKey(pubHex: string | null): string | null {
  if (!pubHex || pubHex.length < 16) return null;
  return `${pubHex.slice(0, 8)}...${pubHex.slice(-6)}`;
}

function resolveExnessCredentials(userId: string): {
  source: 'vault' | 'env' | 'none';
  creds: ExnessCredentials | null;
  updatedAt: string | null;
} {
  const vaulted = store.getExnessConnection(userId);
  if (vaulted && vaulted.apiKey && vaulted.secretKey && vaulted.accountId) {
    return {
      source: 'vault',
      creds: {
        apiKey: vaulted.apiKey,
        secretKey: vaulted.secretKey,
        accountId: vaulted.accountId,
        mainHost: normalizeExnessHost(vaulted.mainHost) || 'api.exness.com',
        altHost: normalizeExnessHost(vaulted.altHost) || 'api.exness-api.com',
      },
      updatedAt: vaulted.updatedAt,
    };
  }
  const envKey = process.env.EXNESS_API_KEY?.trim() || '';
  const envSecret = process.env.EXNESS_SECRET_KEY?.trim() || '';
  const envAccount = process.env.EXNESS_ACCOUNT_ID?.trim() || '';
  if (envKey && envSecret && envAccount) {
    return {
      source: 'env',
      creds: {
        apiKey: envKey,
        secretKey: envSecret,
        accountId: envAccount,
        mainHost: normalizeExnessHost(process.env.EXNESS_MAIN_HOST || '') || 'api.exness.com',
        altHost: normalizeExnessHost(process.env.EXNESS_ALT_HOST || '') || 'api.exness-api.com',
      },
      updatedAt: null,
    };
  }
  return { source: 'none', creds: null, updatedAt: null };
}

function requireExnessCreds(req: AuthenticatedRequest, res: Response): ExnessCredentials | null {
  const resolved = resolveExnessCredentials(req.user!.id);
  if (!resolved.creds) {
    res.status(400).json({
      error: 'Exness API credentials are not configured. Set server environment secrets or save credentials in the encrypted vault.',
    });
    return null;
  }
  return resolved.creds;
}

function isValidInstrumentSymbol(symbol: string): boolean {
  return /^[A-Za-z0-9._-]{1,16}$/.test(symbol.trim());
}

const VALID_TIMEFRAMES = new Set([
  'S1', 'S5', 'S15', 'M1', 'M3', 'M5', 'M10', 'M15', 'M30', 'H1', 'H2', 'H4', 'D1', 'W1', 'MN',
]);
const VALID_PRICE_TYPES = new Set(['bid', 'ask', 'both']);

async function forwardExnessAccessPoint(
  res: Response,
  creds: ExnessCredentials,
  method: 'GET' | 'POST' | 'DELETE',
  pathWithQuery: string,
  options?: { body?: unknown; idempotencyKey?: string }
) {
  try {
    const baseUrl = await ensureAccessPoint(creds);
    const result = await exnessSignedFetch({
      creds,
      baseUrl,
      method,
      pathWithQuery,
      body: options?.body,
      idempotencyKey: options?.idempotencyKey ?? '',
    });
    if (!result.ok) {
      return res.status(result.status >= 400 && result.status < 600 ? result.status : 502).json({
        ok: false,
        status: result.status,
        latencyMs: result.latencyMs,
        endpoint: pathWithQuery,
        error: result.error?.message || 'Exness API request failed.',
        exnessError: result.error ?? null,
      });
    }
    return res.status(result.status).json({
      ok: true,
      status: result.status,
      latencyMs: result.latencyMs,
      endpoint: pathWithQuery,
      accessPoint: baseUrl,
      idempotencyKey: options?.idempotencyKey || undefined,
      data: result.data,
    });
  } catch (err: any) {
    return res.status(502).json({
      ok: false,
      error: err?.message || 'Unable to reach Exness Access Point.',
      endpoint: pathWithQuery,
    });
  }
}

app.get('/api/exness/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const resolved = resolveExnessCredentials(req.user!.id);
  const cached = resolved.creds ? getCachedAccessPoint(resolved.creds.accountId) : null;
  let publicKeyHint: string | null = null;
  if (resolved.creds) {
    publicKeyHint = maskPublicKey(extractExnessPublicKeyHex(resolved.creds.secretKey));
  }
  res.json({
    configured: Boolean(resolved.creds),
    source: resolved.source,
    maskedApiKey: resolved.creds ? maskApiKey(resolved.creds.apiKey) : null,
    publicKeyHint,
    accountId: resolved.creds?.accountId ?? null,
    mainHost: resolved.creds?.mainHost ?? 'api.exness.com',
    altHost: resolved.creds?.altHost ?? 'api.exness-api.com',
    updatedAt: resolved.updatedAt,
    cachedAccessPoint: cached,
  });
});

app.post('/api/exness/config', requireAuth, rateLimit(15, 60_000), (req: AuthenticatedRequest, res) => {
  const existing = store.getExnessConnection(req.user!.id);
  const rawApiKey = String(req.body?.apiKey ?? '').trim();
  const rawSecretKey = String(req.body?.secretKey ?? '').trim();
  const accountId = String(req.body?.accountId ?? existing?.accountId ?? '').trim();
  const mainHost = normalizeExnessHost(String(req.body?.mainHost ?? existing?.mainHost ?? 'api.exness.com'));
  const altHost = normalizeExnessHost(String(req.body?.altHost ?? existing?.altHost ?? 'api.exness-api.com'));

  const apiKey = rawApiKey || existing?.apiKey || '';
  const secretKey = rawSecretKey || existing?.secretKey || '';

  if (!apiKey || apiKey.length < 10) {
    return res.status(400).json({ error: 'Provide a valid Exness API key.' });
  }
  if (!secretKey) {
    return res.status(400).json({ error: 'Provide the Exness Ed25519 signing key.' });
  }
  if (!validateAccountId(accountId)) {
    return res.status(400).json({ error: 'Account ID must be an unsigned decimal integer (1–20 digits).' });
  }
  if (!isAllowedExnessUrl(`https://${mainHost}`) || !isAllowedExnessUrl(`https://${altHost}`)) {
    return res.status(400).json({
      error: 'DNS hostnames must be official *.exness.com or *.exness-api.com HTTPS hosts.',
    });
  }

  try {
    importExnessPrivateKey(secretKey);
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid Ed25519 signing key format.' });
  }

  if (existing && existing.accountId !== accountId) {
    clearAccessPointCache(existing.accountId);
  }
  clearAccessPointCache(accountId);

  store.saveExnessConnection(req.user!.id, {
    apiKey,
    secretKey,
    accountId,
    mainHost,
    altHost,
  });
  store.addAuditEvent(req.user!.email, 'exness.config_updated', `account:${accountId}`, `Hosts: ${mainHost}, ${altHost}`);

  res.status(201).json({
    ok: true,
    configured: true,
    source: 'vault',
    maskedApiKey: maskApiKey(apiKey),
    publicKeyHint: maskPublicKey(extractExnessPublicKeyHex(secretKey)),
    accountId,
    mainHost,
    altHost,
    updatedAt: new Date().toISOString(),
  });
});

app.delete('/api/exness/config', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = store.getExnessConnection(req.user!.id);
  if (existing) clearAccessPointCache(existing.accountId);
  const removed = store.deleteExnessConnection(req.user!.id);
  if (removed) {
    store.addAuditEvent(req.user!.email, 'exness.config_removed', req.user!.email, 'Vaulted Exness credentials deleted');
  }
  res.json({ ok: true, removed });
});

app.post('/api/exness/discover', requireAuth, rateLimit(15, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  try {
    const result = await discoverAccessPoint(creds);
    if (!result.ok) {
      return res.status(result.status >= 400 && result.status < 600 ? result.status : 502).json({
        ok: false,
        status: result.status,
        latencyMs: result.latencyMs,
        error: result.error?.message || 'Access Point discovery failed.',
        exnessError: result.error ?? null,
      });
    }
    res.json({
      ok: true,
      accessPoint: result.accessPoint,
      hostUsed: result.hostUsed,
      status: result.status,
      latencyMs: result.latencyMs,
      cached: getCachedAccessPoint(creds.accountId),
      data: result.raw ?? null,
    });
  } catch (err: any) {
    res.status(502).json({ ok: false, error: err?.message || 'Discovery error.' });
  }
});

app.get('/api/exness/account', requireAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  await forwardExnessAccessPoint(res, creds, 'GET', `/v1/configuration/accounts/${encodeURIComponent(creds.accountId)}/account`);
});

app.get('/api/exness/snapshot', requireAuth, rateLimit(120, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  await forwardExnessAccessPoint(res, creds, 'GET', `/v1/trading/accounts/${encodeURIComponent(creds.accountId)}/snapshot`);
});

app.get('/api/exness/instruments', requireAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  await forwardExnessAccessPoint(res, creds, 'GET', `/v1/configuration/accounts/${encodeURIComponent(creds.accountId)}/instruments`);
});

app.get('/api/exness/instruments/:instrument/conditions', requireAuth, rateLimit(120, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  const instrument = String(req.params.instrument ?? '').trim();
  if (!isValidInstrumentSymbol(instrument)) {
    return res.status(400).json({ error: 'Invalid instrument symbol.' });
  }
  await forwardExnessAccessPoint(
    res,
    creds,
    'GET',
    `/v1/configuration/accounts/${encodeURIComponent(creds.accountId)}/instruments/${encodeURIComponent(instrument)}/conditions`
  );
});

app.get('/api/exness/limits', requireAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  await forwardExnessAccessPoint(res, creds, 'GET', `/v1/configuration/accounts/${encodeURIComponent(creds.accountId)}/limits`);
});

app.get('/api/exness/candles', requireAuth, rateLimit(120, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  const instrument = String(req.query.instrument ?? '').trim();
  const timeframe = String(req.query.timeframe ?? 'H1').trim().toUpperCase();
  const from = String(req.query.from ?? '').trim();
  const to = String(req.query.to ?? '').trim();
  const count = String(req.query.count ?? '').trim();
  const priceType = String(req.query.price_type ?? 'bid').trim().toLowerCase();

  if (!isValidInstrumentSymbol(instrument)) {
    return res.status(400).json({ error: 'Provide a valid instrument symbol (e.g. EURUSD or XAUUSD).' });
  }
  if (!VALID_TIMEFRAMES.has(timeframe)) {
    return res.status(400).json({ error: `Invalid timeframe "${timeframe}".` });
  }
  if (!from || Number.isNaN(Date.parse(from))) {
    return res.status(400).json({ error: 'Provide a valid ISO-8601 "from" timestamp.' });
  }
  if (!VALID_PRICE_TYPES.has(priceType)) {
    return res.status(400).json({ error: 'price_type must be bid, ask, or both.' });
  }
  if (to && count) {
    return res.status(400).json({ error: 'Provide either "to" or "count", not both.' });
  }

  const qs = new URLSearchParams({ instrument, timeframe, from, price_type: priceType });
  if (to) {
    if (Number.isNaN(Date.parse(to))) {
      return res.status(400).json({ error: 'Invalid ISO-8601 "to" timestamp.' });
    }
    qs.set('to', to);
  } else if (count) {
    const parsedCount = Number(count);
    if (!Number.isInteger(parsedCount) || parsedCount === 0) {
      return res.status(400).json({ error: 'count must be a non-zero integer.' });
    }
    qs.set('count', String(parsedCount));
  } else {
    qs.set('count', '50');
  }

  await forwardExnessAccessPoint(
    res,
    creds,
    'GET',
    `/v1/market-data/accounts/${encodeURIComponent(creds.accountId)}/candles?${qs.toString()}`
  );
});

app.get('/api/exness/history/orders', requireAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  const qs = new URLSearchParams();
  for (const key of ['from', 'to', 'limit', 'cursor', 'instrument', 'order_state']) {
    const val = String(req.query[key] ?? '').trim();
    if (val) qs.set(key, val);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  await forwardExnessAccessPoint(res, creds, 'GET', `/v1/history/accounts/${encodeURIComponent(creds.accountId)}/orders${suffix}`);
});

app.get('/api/exness/history/deals', requireAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  const qs = new URLSearchParams();
  for (const key of ['from', 'to', 'limit', 'cursor', 'instrument', 'deal_type']) {
    const val = String(req.query[key] ?? '').trim();
    if (val) qs.set(key, val);
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  await forwardExnessAccessPoint(res, creds, 'GET', `/v1/history/accounts/${encodeURIComponent(creds.accountId)}/deals${suffix}`);
});

app.post('/api/exness/positions', requireAuth, rateLimit(15, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  if (req.body?.confirmed !== true) {
    return res.status(400).json({ error: 'Explicit trade confirmation is required before sending an order.' });
  }
  const instrument = String(req.body?.instrument ?? '').trim();
  const side = String(req.body?.side ?? '').trim().toLowerCase();
  const volume = String(req.body?.volume ?? '').trim();

  if (!isValidInstrumentSymbol(instrument)) {
    return res.status(400).json({ error: 'Invalid instrument symbol.' });
  }
  if (side !== 'buy' && side !== 'sell') {
    return res.status(400).json({ error: 'Side must be "buy" or "sell".' });
  }
  if (!/^\d+(\.\d+)?$/.test(volume) || Number(volume) <= 0) {
    return res.status(400).json({ error: 'Volume must be a positive decimal string (e.g. "0.01").' });
  }

  const payload: Record<string, string> = { instrument, side, volume };
  for (const field of ['price', 'deviation', 'stop_loss_price', 'take_profit_price']) {
    const val = req.body?.[field];
    if (val !== undefined && String(val).trim() !== '') {
      const str = String(val).trim();
      if (!/^\d+(\.\d+)?$/.test(str)) {
        return res.status(400).json({ error: `Invalid decimal value for ${field}.` });
      }
      payload[field] = str;
    }
  }
  if (typeof req.body?.comment === 'string' && req.body.comment.trim()) {
    payload.comment = req.body.comment.trim().slice(0, 64);
  }

  const providedKey = String(req.body?.idempotencyKey ?? '').trim();
  const idempotencyKey = providedKey || generateIdempotencyKey('ps_open');
  if (!validateIdempotencyKey(idempotencyKey)) {
    return res.status(400).json({ error: 'Idempotency key must be 5–128 characters matching [A-Za-z0-9._~-].' });
  }

  store.addAuditEvent(req.user!.email, 'exness.position_open_requested', `${instrument} ${side} ${volume}`, `account:${creds.accountId}`);
  await forwardExnessAccessPoint(
    res,
    creds,
    'POST',
    `/v1/trading/accounts/${encodeURIComponent(creds.accountId)}/positions`,
    { body: payload, idempotencyKey }
  );
});

app.delete('/api/exness/positions/:positionId', requireAuth, rateLimit(15, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  const confirmed = req.query.confirmed === 'true' || req.body?.confirmed === true;
  if (!confirmed) {
    return res.status(400).json({ error: 'Explicit close confirmation is required.' });
  }
  const positionId = String(req.params.positionId ?? '').trim();
  if (!/^[0-9]{1,20}$/.test(positionId)) {
    return res.status(400).json({ error: 'Position ID must be an unsigned integer string.' });
  }
  const qs = new URLSearchParams();
  for (const field of ['volume', 'price', 'deviation', 'close_by_position_id']) {
    const val = String(req.query[field] ?? req.body?.[field] ?? '').trim();
    if (val) qs.set(field, val);
  }
  const providedKey = String(req.query.idempotencyKey ?? req.body?.idempotencyKey ?? '').trim();
  const idempotencyKey = providedKey || generateIdempotencyKey('ps_close');
  if (!validateIdempotencyKey(idempotencyKey)) {
    return res.status(400).json({ error: 'Idempotency key must be 5–128 characters matching [A-Za-z0-9._~-].' });
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  store.addAuditEvent(req.user!.email, 'exness.position_close_requested', `position:${positionId}`, `account:${creds.accountId}`);
  await forwardExnessAccessPoint(
    res,
    creds,
    'DELETE',
    `/v1/trading/accounts/${encodeURIComponent(creds.accountId)}/positions/${encodeURIComponent(positionId)}${suffix}`,
    { idempotencyKey }
  );
});

app.get('/api/exness/operations/:operationId', requireAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
  const creds = requireExnessCreds(req, res);
  if (!creds) return;
  const operationId = String(req.params.operationId ?? '').trim();
  if (!/^[A-Za-z0-9._~-]{1,128}$/.test(operationId)) {
    return res.status(400).json({ error: 'Invalid operation ID.' });
  }
  await forwardExnessAccessPoint(
    res,
    creds,
    'GET',
    `/v1/trading/accounts/${encodeURIComponent(creds.accountId)}/operations/${encodeURIComponent(operationId)}`
  );
});

// ========================
// ADMIN PANEL (WITH FIRST-RUN BOOTSTRAP CLAIM)
// ========================

app.get('/api/admin/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const claimed = Boolean(store.getAdminPasscodeHash());
  res.json({
    isAdmin: Boolean(req.user!.isAdmin),
    envConfigured,
    claimed,
    needsFirstRunClaim: !envConfigured && !claimed,
  });
});

app.post('/api/admin/claim', requireAuth, rateLimit(10, 60_000), (req: AuthenticatedRequest, res) => {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode) {
    return res.status(409).json({
      error: 'An administrator passcode is configured via environment variables. Use Admin Unlock instead.',
    });
  }
  if (store.getAdminPasscodeHash()) {
    return res.status(409).json({ error: 'Administrator passcode has already been claimed.' });
  }
  const passcode = String(req.body?.passcode ?? '');
  if (passcode.length < 8) {
    return res.status(400).json({ error: 'Choose an admin passcode of at least 8 characters.' });
  }
  store.setAdminPasscodeHash(hashPassword(passcode));
  store.setUserAdmin(req.user!.id, true);
  store.addAuditEvent(req.user!.email, 'admin.claimed', req.user!.email, 'Initial administrator passcode claimed');
  res.json({ ok: true, user: store.sanitizeUser(store.findUserById(req.user!.id)!) });
});

app.post('/api/admin/unlock', requireAuth, rateLimit(10, 60_000), (req: AuthenticatedRequest, res) => {
  const passcode = String(req.body?.passcode ?? '');
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  let valid = false;

  if (envPasscode) {
    valid = timingSafeEqualsString(passcode, envPasscode);
  } else {
    const storedHash = store.getAdminPasscodeHash();
    if (!storedHash) {
      return res.status(409).json({ error: 'Admin passcode not initialized yet. Claim it first.' });
    }
    valid = verifyPassword(passcode, storedHash);
  }

  if (!valid) {
    return res.status(401).json({ error: 'Invalid administrator passcode.' });
  }

  store.setUserAdmin(req.user!.id, true);
  store.addAuditEvent(req.user!.email, 'admin.unlocked', req.user!.email, 'Admin console unlocked');
  res.json({ ok: true, user: store.sanitizeUser(store.findUserById(req.user!.id)!) });
});

app.get('/api/admin/overview', requireAuth, requireAdmin, (_req, res) => {
  const allUsers = store.getUsers().map((u) => store.sanitizeUser(u));
  const allProjects = store.getAllProjects();
  const allDeployments = store.getAllDeployments();
  res.json({
    users: allUsers,
    totalProjects: allProjects.length,
    activeDeployments: allDeployments.filter((d) => d.status === 'running').length,
    failedDeployments: allDeployments.filter((d) => d.status === 'failed').length,
    plans: store.getPlans(),
    recentErrors: store.getRecentErrorLogs(30),
    auditEvents: store.getAuditEvents(50),
    capabilities: runner.getCapabilities(),
  });
});

app.post('/api/admin/users/:id/suspend', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const updated = store.setUserSuspended(String(req.params.id), Boolean(req.body?.suspended), req.user!.email);
  if (!updated) return res.status(404).json({ error: 'User not found.' });
  res.json(store.sanitizeUser(updated));
});

app.post('/api/admin/users/:id/plan', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const plan: PlanTier = req.body?.plan === 'pro' ? 'pro' : 'free';
  const updated = store.setUserPlan(String(req.params.id), plan, req.user!.email);
  if (!updated) return res.status(404).json({ error: 'User not found.' });
  res.json(store.sanitizeUser(updated));
});

app.put('/api/admin/plans/:tier', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const tier: PlanTier = req.params.tier === 'pro' ? 'pro' : 'free';
  const updated = store.updatePlan(tier, req.body ?? {}, req.user!.email);
  if (!updated) return res.status(404).json({ error: 'Plan not found.' });
  res.json(updated);
});

// ========================
// MONOREPO BLUEPRINTS
// ========================

app.get('/api/blueprints', (_req, res) => {
  res.json(BLUEPRINT_DOCS);
});

app.get('/api/templates/:id/download', (req, res) => {
  const tpl = STARTER_TEMPLATES.find((t) => t.id === req.params.id);
  if (!tpl) return res.status(404).json({ error: 'Template not found.' });
  res.json({
    id: tpl.id,
    name: tpl.name,
    files: tpl.files,
  });
});

// Error handler for multer & JSON parsing errors
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Uploaded ZIP file exceeds the 10 MB limit.' });
  }
  if (err instanceof Error && err.message) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: 'Internal server error.' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pocket Server control plane listening on http://localhost:${PORT}`);
  });

  const gracefulShutdown = async () => {
    await runner.shutdownAll();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => void gracefulShutdown());
  process.on('SIGINT', () => void gracefulShutdown());
}

void startServer();
