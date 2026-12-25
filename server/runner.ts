import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type {
  Deployment,
  LogEntry,
  LogLevel,
  MetricPoint,
  Project,
  SystemCapabilities,
} from '../src/types/pocket';
import {
  calculateRestartBackoffMs,
  detectProjectConfig,
  isSafeArchivePath,
  redactSecrets,
} from '../src/utils/projectDetector';
import { resolveSafePath } from './security';
import { store, WORKSPACES_ROOT } from './store';

interface RunningProcessState {
  deploymentId: string;
  projectId: string;
  child: ChildProcess;
  port: number;
  intentionallyStopped: boolean;
  secretValues: string[];
  restartTimer: NodeJS.Timeout | null;
  prevCpuTicks: number | null;
  prevSampleTimeMs: number | null;
  requestTimestamps: number[];
  latencySamples: number[];
  errorCountWindow: number;
}

class DeploymentRunner extends EventEmitter {
  private active = new Map<string, RunningProcessState>(); // keyed by deploymentId
  private projectToDeployment = new Map<string, string>(); // keyed by projectId
  private metricsTimer: NodeJS.Timeout;
  private cachedPythonVersion: string | null | undefined = undefined;
  private cachedDockerAvailable: boolean | undefined = undefined;

  constructor() {
    super();
    this.setMaxListeners(100);
    // Collect real OS process metrics every 5 seconds for active processes only.
    this.metricsTimer = setInterval(() => {
      this.sampleAllMetrics();
    }, 5000);
  }

  public getCapabilities(): SystemCapabilities {
    if (this.cachedPythonVersion === undefined) {
      try {
        const res = spawnSync('python3', ['--version'], { encoding: 'utf8', timeout: 2000 });
        const output = `${res.stdout || ''} ${res.stderr || ''}`.trim();
        this.cachedPythonVersion = res.status === 0 && output ? output : null;
      } catch {
        this.cachedPythonVersion = null;
      }
    }
    if (this.cachedDockerAvailable === undefined) {
      try {
        const res = spawnSync('docker', ['--version'], { encoding: 'utf8', timeout: 1500 });
        this.cachedDockerAvailable = res.status === 0;
      } catch {
        this.cachedDockerAvailable = false;
      }
    }

    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
    const loadAvg = os.loadavg();
    const publicDomain = process.env.PUBLIC_DOMAIN?.trim() || null;

    const limitations: string[] = [
      'Docker is not installed in this container: deployments run as supervised local Node.js / Python child processes rather than isolated Docker containers.',
      'External packages (pip install / npm install for uploaded frameworks like FastAPI, Flask, Django, NestJS) are detected and configured for cloud Docker export; zero-dependency Node.js and Python HTTP servers run live immediately.',
      'PostgreSQL, Redis, and wildcard HTTPS domains require connecting an external cloud host configured via environment variables.',
    ];

    return {
      nodeVersion: process.version,
      pythonAvailable: Boolean(this.cachedPythonVersion),
      pythonVersion: this.cachedPythonVersion,
      dockerAvailable: Boolean(this.cachedDockerAvailable),
      platform: os.platform(),
      arch: os.arch(),
      totalMemoryMb: totalMemMb,
      freeMemoryMb: freeMemMb,
      cpuCount: os.cpus().length,
      loadAvg1m: Number.isFinite(loadAvg[0]) ? Number(loadAvg[0].toFixed(2)) : null,
      uptimeSeconds: Math.floor(os.uptime()),
      executionBackend: this.cachedDockerAvailable
        ? 'Docker Engine'
        : 'Supervised Local Process Sandbox (Non-Docker)',
      httpsDomainConfigured: Boolean(publicDomain),
      publicDomain,
      postgresConfigured: Boolean(process.env.DATABASE_URL?.trim()),
      redisConfigured: Boolean(process.env.REDIS_URL?.trim()),
      githubOAuthConfigured: Boolean(process.env.GITHUB_CLIENT_ID?.trim()),
      adminConfiguredViaEnv: Boolean(process.env.ADMIN_PASSCODE?.trim()),
      adminClaimed: Boolean(store.getAdminPasscodeHash()),
      limitations,
    };
  }

  public log(deploymentId: string, projectId: string, level: LogLevel, rawMessage: string, secrets: string[] = []): LogEntry {
    const cleanMsg = redactSecrets(rawMessage.replace(/\r?\n$/, ''), secrets);
    const entry = store.appendLog(deploymentId, projectId, level, cleanMsg);
    this.emit(`log:${deploymentId}`, entry);
    return entry;
  }

  public recordProxyHit(projectId: string, latencyMs: number, statusCode: number): void {
    const depId = this.projectToDeployment.get(projectId);
    if (!depId) return;
    const proc = this.active.get(depId);
    if (!proc) return;
    const now = Date.now();
    proc.requestTimestamps.push(now);
    proc.latencySamples.push(latencyMs);
    if (statusCode >= 500) {
      proc.errorCountWindow += 1;
    }
    const cutoff = now - 60_000;
    proc.requestTimestamps = proc.requestTimestamps.filter((t) => t >= cutoff);
    if (proc.latencySamples.length > 100) {
      proc.latencySamples = proc.latencySamples.slice(-100);
    }
  }

  public getAssignedPort(projectId: string): number | null {
    const depId = this.projectToDeployment.get(projectId);
    if (!depId) return null;
    const proc = this.active.get(depId);
    return proc ? proc.port : null;
  }

  public getLiveRpm(deploymentId: string): number {
    const proc = this.active.get(deploymentId);
    if (!proc) return 0;
    const cutoff = Date.now() - 60_000;
    proc.requestTimestamps = proc.requestTimestamps.filter((t) => t >= cutoff);
    return proc.requestTimestamps.length;
  }

  private async allocateFreePort(): Promise<number> {
    const used = new Set(Array.from(this.active.values()).map((a) => a.port));
    for (let attempt = 0; attempt < 40; attempt++) {
      const candidate = 4200 + Math.floor(Math.random() * 1200);
      if (used.has(candidate)) continue;
      const available = await new Promise<boolean>((resolve) => {
        const srv = net.createServer();
        srv.once('error', () => resolve(false));
        srv.once('listening', () => {
          srv.close(() => resolve(true));
        });
        srv.listen(candidate, '127.0.0.1');
      });
      if (available) return candidate;
    }
    throw new Error('No free local loopback ports available');
  }

  private parseSafeCommand(
    startupCommand: string,
    workspaceDir: string
  ): { bin: string; args: string[] } | { error: string } {
    const trimmed = startupCommand.trim();
    if (!trimmed) return { error: 'Startup command cannot be empty.' };
    if (/[;&|`$><\\]/.test(trimmed.replace(/\$PORT/g, ''))) {
      return {
        error:
          'Shell operators (;, &, |, `, $, >, <) are blocked for security. Specify a direct runtime command such as "node server.js" or "python3 server.py".',
      };
    }

    const parts = trimmed.split(/\s+/).filter(Boolean);
    const binRaw = parts[0];

    // Map "npm start" to "node server.js" or "node index.js" when package.json allows.
    if (binRaw === 'npm' && parts[1] === 'start') {
      const pkgPath = resolveSafePath(workspaceDir, 'package.json');
      if (pkgPath && fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          if (pkg?.scripts?.start && typeof pkg.scripts.start === 'string') {
            return this.parseSafeCommand(pkg.scripts.start, workspaceDir);
          }
        } catch {
          return { error: 'Invalid package.json in workspace.' };
        }
      }
      return { error: 'No start script found in package.json.' };
    }

    if (binRaw !== 'node' && binRaw !== 'python3' && binRaw !== 'python') {
      return {
        error: `Command "${binRaw}" requires Docker cloud hosting. This sandbox supports direct "node <file.js>" and "python3 <file.py>" processes.`,
      };
    }

    const resolvedBin = binRaw === 'python' ? 'python3' : binRaw;
    if (parts.length < 2) {
      return { error: `Specify an entrypoint file after "${binRaw}".` };
    }

    const scriptArg = parts[1];
    if (scriptArg.startsWith('-')) {
      return { error: `Inline interpreter flags like "${scriptArg}" are disabled for security. Run a script file inside the project directory.` };
    }

    const scriptPath = resolveSafePath(workspaceDir, scriptArg);
    if (!scriptPath || !fs.existsSync(scriptPath)) {
      return { error: `Entrypoint file "${scriptArg}" was not found inside the project workspace.` };
    }

    // Extra sanity: reject files outside workspace or directories.
    if (fs.statSync(scriptPath).isDirectory()) {
      return { error: `Entrypoint "${scriptArg}" is a directory, not an executable file.` };
    }

    return {
      bin: resolvedBin,
      args: [scriptArg, ...parts.slice(2)],
    };
  }

  public inspectAndExtractZip(projectId: string, zipBuffer: Buffer): {
    workspacePath: string;
    fileCount: number;
    totalBytes: number;
    detectedFiles: string[];
    detected: ReturnType<typeof detectProjectConfig>;
  } {
    const MAX_ENTRIES = 500;
    const MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB

    const zip = new AdmZip(zipBuffer);
    const entries = zip.getEntries();
    if (entries.length === 0) {
      throw new Error('The uploaded ZIP archive is empty.');
    }
    if (entries.length > MAX_ENTRIES) {
      throw new Error(`Archive exceeds maximum allowed file count (${MAX_ENTRIES}).`);
    }

    let totalBytes = 0;
    for (const entry of entries) {
      if (!isSafeArchivePath(entry.entryName)) {
        throw new Error(`Unsafe archive entry blocked (path traversal check): ${entry.entryName}`);
      }
      totalBytes += entry.header.size;
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('Extracted archive exceeds the 25 MB safety limit.');
      }
    }

    const projectDir = resolveSafePath(WORKSPACES_ROOT, projectId);
    if (!projectDir) throw new Error('Invalid project directory path.');
    fs.rmSync(projectDir, { recursive: true, force: true });
    fs.mkdirSync(projectDir, { recursive: true });

    const extractedFiles: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const target = resolveSafePath(projectDir, entry.entryName);
      if (!target) {
        throw new Error(`Blocked file outside workspace: ${entry.entryName}`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, entry.getData());
      extractedFiles.push(entry.entryName.replace(/\\/g, '/'));
    }

    let packageJson: Record<string, unknown> | null = null;
    const pkgEntry = extractedFiles.find((f) => f === 'package.json' || f.endsWith('/package.json'));
    if (pkgEntry) {
      const pkgPath = resolveSafePath(projectDir, pkgEntry);
      if (pkgPath && fs.existsSync(pkgPath)) {
        try {
          packageJson = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        } catch {
          packageJson = null;
        }
      }
    }

    const detected = detectProjectConfig(extractedFiles, packageJson as any);
    return {
      workspacePath: projectDir,
      fileCount: extractedFiles.length,
      totalBytes,
      detectedFiles: extractedFiles.slice(0, 50),
      detected,
    };
  }

  public async deployProject(project: Project, requestBaseUrl: string): Promise<Deployment> {
    // Stop any previous active deployment for this project cleanly.
    const existingDepId = this.projectToDeployment.get(project.id);
    if (existingDepId) {
      await this.stopDeployment(existingDepId, true);
    }

    const existingDeps = store.getDeploymentsForProject(project.id);
    const nextVersion = existingDeps.length > 0 ? Math.max(...existingDeps.map((d) => d.version)) + 1 : 1;

    const dep: Deployment = {
      id: `dep_${crypto.randomBytes(6).toString('hex')}`,
      projectId: project.id,
      userId: project.userId,
      version: nextVersion,
      status: 'starting',
      assignedPort: null,
      pid: null,
      publicUrl: `${requestBaseUrl}/proxy/${project.id}`,
      healthUrl: `${requestBaseUrl}/proxy/${project.id}${project.config.healthCheckPath.startsWith('/') ? '' : '/'}${project.config.healthCheckPath}`,
      docsUrl: project.config.framework === 'fastapi' ? `${requestBaseUrl}/proxy/${project.id}/docs` : null,
      restartCount: 0,
      startedAt: null,
      stoppedAt: null,
      lastHealthCheckAt: null,
      lastHealthStatus: null,
      lastError: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    store.createDeployment(dep);
    store.updateProject(project.id, (p) => {
      p.activeDeploymentId = dep.id;
      p.status = 'starting';
      p.lastRestartAt = new Date().toISOString();
    });

    // Launch asynchronously so the HTTP response returns the deployment immediately and SSE streams progress.
    void this.launchDeploymentProcess(project, dep, 0);
    return dep;
  }

  public async startDeployment(deploymentId: string): Promise<Deployment> {
    const dep = store.getDeploymentById(deploymentId);
    if (!dep) throw new Error('Deployment not found');
    const project = store.getProjectById(dep.projectId);
    if (!project) throw new Error('Project not found');
    if (this.active.has(deploymentId)) {
      return dep;
    }

    store.updateDeployment(deploymentId, (d) => {
      d.status = 'starting';
      d.lastError = null;
      d.stoppedAt = null;
      d.restartCount = 0;
    });
    store.updateProject(project.id, (p) => {
      p.status = 'starting';
      p.activeDeploymentId = deploymentId;
      p.lastRestartAt = new Date().toISOString();
    });

    void this.launchDeploymentProcess(project, dep, 0);
    return store.getDeploymentById(deploymentId)!;
  }

  private async launchDeploymentProcess(project: Project, dep: Deployment, attempt: number): Promise<void> {
    const envVars = store.getDecryptedEnvMap(project.id, 'production');
    const sensitiveKeyPattern = /(SECRET|TOKEN|KEY|PASS|PWD|CREDENTIAL|AUTH|PRIVATE|CERT|DATABASE_URL|REDIS_URL|API_)/i;
    const secretValues = Object.entries(envVars)
      .filter(([k]) => sensitiveKeyPattern.test(k))
      .map(([, v]) => v);

    if (attempt === 0) {
      this.log(dep.id, project.id, 'build', `Preparing deployment v${dep.version} for ${project.name}...`, secretValues);
    } else {
      this.log(dep.id, project.id, 'system', `Automatic crash recovery attempt #${attempt}...`, secretValues);
    }

    if (project.hostingMode === 'cloud-blueprint') {
      this.log(
        dep.id,
        project.id,
        'warn',
        'Docker Engine is not attached in this preview host. Deployment saved as a Cloud Blueprint — connect an external Docker/VPS host to build and run the container.',
        secretValues
      );
      store.updateDeployment(dep.id, (d) => {
        d.status = 'stopped';
        d.lastError = 'Docker host not configured in preview environment.';
      });
      store.updateProject(project.id, (p) => {
        p.status = 'stopped';
      });
      return;
    }

    if (project.hostingMode === 'phone') {
      this.log(
        dep.id,
        project.id,
        'warn',
        'Phone Hosting mode waits for the Android Foreground Service heartbeat (/api/phone/heartbeat). Remember that Android battery optimization and Wi-Fi changes prevent guaranteed 24/7 uptime.',
        secretValues
      );
      store.updateDeployment(dep.id, (d) => {
        d.status = 'warning';
        d.lastError = 'Awaiting Android device foreground service heartbeat.';
      });
      store.updateProject(project.id, (p) => {
        p.status = 'warning';
      });
      return;
    }

    const wsRoot = project.source.workspacePath || resolveSafePath(WORKSPACES_ROOT, project.id);
    if (!wsRoot || !fs.existsSync(wsRoot)) {
      const msg = 'Project workspace files are missing on disk. Re-upload your project or recreate from template.';
      this.log(dep.id, project.id, 'error', msg, secretValues);
      store.updateDeployment(dep.id, (d) => {
        d.status = 'failed';
        d.lastError = msg;
      });
      store.updateProject(project.id, (p) => {
        p.status = 'failed';
      });
      return;
    }

    const workDir = resolveSafePath(wsRoot, project.config.rootDirectory || '.');
    if (!workDir || !fs.existsSync(workDir)) {
      const msg = `Configured root directory "${project.config.rootDirectory}" does not exist inside workspace.`;
      this.log(dep.id, project.id, 'error', msg, secretValues);
      store.updateDeployment(dep.id, (d) => {
        d.status = 'failed';
        d.lastError = msg;
      });
      store.updateProject(project.id, (p) => {
        p.status = 'failed';
      });
      return;
    }

    const parsedCmd = this.parseSafeCommand(project.config.startupCommand, workDir);
    if ('error' in parsedCmd) {
      this.log(dep.id, project.id, 'error', parsedCmd.error, secretValues);
      store.updateDeployment(dep.id, (d) => {
        d.status = 'failed';
        d.lastError = parsedCmd.error;
      });
      store.updateProject(project.id, (p) => {
        p.status = 'failed';
      });
      return;
    }

    let port: number;
    try {
      port = await this.allocateFreePort();
    } catch (err: any) {
      const msg = err?.message || 'Failed to allocate loopback port.';
      this.log(dep.id, project.id, 'error', msg, secretValues);
      store.updateDeployment(dep.id, (d) => {
        d.status = 'failed';
        d.lastError = msg;
      });
      store.updateProject(project.id, (p) => {
        p.status = 'failed';
      });
      return;
    }

    this.log(dep.id, project.id, 'build', `Executing: ${parsedCmd.bin} ${parsedCmd.args.join(' ')} (port ${port})`, secretValues);

    // Strip control-plane secrets from spawned user process environment.
    const childEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: workDir,
      TMPDIR: os.tmpdir(),
      NODE_ENV: 'production',
      PYTHONUNBUFFERED: '1',
      ...envVars,
      PORT: String(port),
      HOST: '127.0.0.1',
    };

    const child = spawn(parsedCmd.bin, parsedCmd.args, {
      cwd: workDir,
      env: childEnv,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const procState: RunningProcessState = {
      deploymentId: dep.id,
      projectId: project.id,
      child,
      port,
      intentionallyStopped: false,
      secretValues,
      restartTimer: null,
      prevCpuTicks: null,
      prevSampleTimeMs: null,
      requestTimestamps: [],
      latencySamples: [],
      errorCountWindow: 0,
    };

    this.active.set(dep.id, procState);
    this.projectToDeployment.set(project.id, dep.id);

    store.updateDeployment(dep.id, (d) => {
      d.assignedPort = port;
      d.pid = child.pid ?? null;
      d.status = 'starting';
    });

    const handleStream = (chunk: Buffer, level: LogLevel) => {
      const lines = chunk.toString('utf8').split(/\r?\n/);
      for (const line of lines) {
        if (line.trim()) {
          this.log(dep.id, project.id, level, line, secretValues);
        }
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => handleStream(chunk, 'info'));
    child.stderr?.on('data', (chunk: Buffer) => handleStream(chunk, 'error'));

    child.on('error', (err) => {
      this.log(dep.id, project.id, 'error', `Process spawn error: ${err.message}`, secretValues);
    });

    child.on('exit', (code, signal) => {
      const wasActive = this.active.get(dep.id);
      if (!wasActive || wasActive.child !== child) return;

      this.active.delete(dep.id);
      if (this.projectToDeployment.get(project.id) === dep.id) {
        this.projectToDeployment.delete(project.id);
      }

      if (wasActive.intentionallyStopped) {
        this.log(dep.id, project.id, 'system', `Server stopped cleanly (signal=${signal || 'SIGTERM'}).`, secretValues);
        store.updateDeployment(dep.id, (d) => {
          d.status = 'stopped';
          d.pid = null;
          d.assignedPort = null;
          d.stoppedAt = new Date().toISOString();
        });
        store.updateProject(project.id, (p) => {
          p.status = 'stopped';
        });
        return;
      }

      const crashed = code !== 0;
      this.log(
        dep.id,
        project.id,
        crashed ? 'error' : 'warn',
        `Process exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'}).`,
        secretValues
      );

      const latestProject = store.getProjectById(project.id);
      const latestDep = store.getDeploymentById(dep.id);
      const policy = latestProject?.config.restartPolicy ?? 'never';
      const maxRetries = latestProject?.config.maxRetries ?? 3;
      const shouldRestart =
        (policy === 'always' || (policy === 'on-failure' && crashed)) &&
        attempt < maxRetries &&
        Boolean(latestProject) &&
        Boolean(latestDep);

      if (shouldRestart && latestProject && latestDep) {
        const nextAttempt = attempt + 1;
        const delayMs = calculateRestartBackoffMs(attempt);
        this.log(
          dep.id,
          project.id,
          'system',
          `Restart policy "${policy}" triggered. Retrying in ${(delayMs / 1000).toFixed(1)}s (${nextAttempt}/${maxRetries}).`,
          secretValues
        );
        store.updateDeployment(dep.id, (d) => {
          d.status = 'warning';
          d.pid = null;
          d.assignedPort = null;
          d.restartCount = nextAttempt;
          d.lastError = `Exited with code ${code}; scheduling restart ${nextAttempt}/${maxRetries}.`;
        });
        store.updateProject(project.id, (p) => {
          p.status = 'warning';
        });
        setTimeout(() => {
          const stillExists = store.getProjectById(project.id);
          const curDep = store.getDeploymentById(dep.id);
          if (stillExists && curDep && curDep.status !== 'stopped' && !this.active.has(dep.id)) {
            void this.launchDeploymentProcess(stillExists, curDep, nextAttempt);
          }
        }, delayMs);
      } else {
        const msg =
          attempt >= maxRetries && policy !== 'never'
            ? `Crash loop protection halted restarts after ${maxRetries} retries (last exit code=${code}).`
            : `Process stopped with exit code ${code}.`;
        this.log(dep.id, project.id, 'error', msg, secretValues);
        store.updateDeployment(dep.id, (d) => {
          d.status = crashed ? 'failed' : 'stopped';
          d.pid = null;
          d.assignedPort = null;
          d.stoppedAt = new Date().toISOString();
          d.lastError = msg;
        });
        store.updateProject(project.id, (p) => {
          p.status = crashed ? 'failed' : 'stopped';
        });
      }
    });

    // Real health check loop: only mark Running once HTTP 2xx succeeds.
    const healthPath = project.config.healthCheckPath.startsWith('/')
      ? project.config.healthCheckPath
      : `/${project.config.healthCheckPath}`;
    const targetUrl = `http://127.0.0.1:${port}${healthPath}`;
    let healthy = false;
    let lastStatus: number | null = null;

    for (let i = 0; i < 12; i++) {
      if (procState.intentionallyStopped || !this.active.has(dep.id)) return;
      await new Promise((r) => setTimeout(r, 400));
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1500);
        const res = await fetch(targetUrl, { signal: controller.signal });
        clearTimeout(timeout);
        lastStatus = res.status;
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        // Still booting
      }
    }

    if (!this.active.has(dep.id) || procState.intentionallyStopped) return;

    const now = new Date().toISOString();
    if (healthy) {
      this.log(dep.id, project.id, 'health', `Health check passed (HTTP ${lastStatus}) at ${healthPath}.`, secretValues);
      this.log(dep.id, project.id, 'system', `Server is running on port ${port}.`, secretValues);
      store.updateDeployment(dep.id, (d) => {
        d.status = 'running';
        d.startedAt = now;
        d.lastHealthCheckAt = now;
        d.lastHealthStatus = lastStatus;
        d.lastError = null;
      });
      store.updateProject(project.id, (p) => {
        p.status = 'running';
      });
    } else {
      const msg = `Health check failed at ${healthPath} (last HTTP status: ${lastStatus ?? 'unreachable'}).`;
      this.log(dep.id, project.id, 'error', msg, secretValues);
      store.updateDeployment(dep.id, (d) => {
        d.status = 'warning';
        d.lastHealthCheckAt = now;
        d.lastHealthStatus = lastStatus;
        d.lastError = msg;
      });
      store.updateProject(project.id, (p) => {
        p.status = 'warning';
      });
    }
  }

  public async stopDeployment(deploymentId: string, silent = false): Promise<Deployment | undefined> {
    const proc = this.active.get(deploymentId);
    const dep = store.getDeploymentById(deploymentId);
    if (!proc) {
      if (dep && dep.status !== 'stopped') {
        store.updateDeployment(deploymentId, (d) => {
          d.status = 'stopped';
          d.pid = null;
          d.assignedPort = null;
          d.stoppedAt = new Date().toISOString();
        });
        store.updateProject(dep.projectId, (p) => {
          if (p.activeDeploymentId === deploymentId) p.status = 'stopped';
        });
      }
      return store.getDeploymentById(deploymentId);
    }

    proc.intentionallyStopped = true;
    if (proc.restartTimer) clearTimeout(proc.restartTimer);
    if (!silent) {
      this.log(deploymentId, proc.projectId, 'system', 'Sending SIGTERM to stop server...', proc.secretValues);
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          proc.child.kill('SIGKILL');
        } catch {
          // Process may already have exited
        }
        resolve();
      }, 2500);

      proc.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });

      try {
        proc.child.kill('SIGTERM');
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });

    return store.getDeploymentById(deploymentId);
  }

  public async restartDeployment(deploymentId: string): Promise<Deployment> {
    const dep = store.getDeploymentById(deploymentId);
    if (!dep) throw new Error('Deployment not found');
    this.log(deploymentId, dep.projectId, 'system', 'Restart requested by user...');
    await this.stopDeployment(deploymentId, true);
    return this.startDeployment(deploymentId);
  }

  public async stopProject(projectId: string): Promise<void> {
    const activeDepId = this.projectToDeployment.get(projectId);
    if (activeDepId) {
      await this.stopDeployment(activeDepId);
    } else {
      store.updateProject(projectId, (p) => {
        p.status = 'stopped';
      });
    }
  }

  public getDirectorySizeMb(dirPath: string | undefined): number {
    if (!dirPath || !fs.existsSync(dirPath)) return 0;
    let totalBytes = 0;
    const walk = (current: string) => {
      try {
        const items = fs.readdirSync(current, { withFileTypes: true });
        for (const item of items) {
          if (item.name === 'node_modules') continue;
          const full = path.join(current, item.name);
          if (item.isDirectory()) walk(full);
          else if (item.isFile()) totalBytes += fs.statSync(full).size;
        }
      } catch {
        // Ignore unreadable entries
      }
    };
    walk(dirPath);
    return Number((totalBytes / (1024 * 1024)).toFixed(3));
  }

  private sampleProcessStats(proc: RunningProcessState): { cpuPct: number | null; memoryMb: number | null } {
    const pid = proc.child.pid;
    if (!pid) return { cpuPct: null, memoryMb: null };

    let memoryMb: number | null = null;
    let cpuPct: number | null = null;

    // Read real Linux /proc/<pid>/status & /proc/<pid>/stat
    try {
      const statusRaw = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const rssMatch = statusRaw.match(/VmRSS:\s+(\d+)\s+kB/);
      if (rssMatch) {
        memoryMb = Number((Number(rssMatch[1]) / 1024).toFixed(2));
      }
    } catch {
      memoryMb = null;
    }

    try {
      const statRaw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const afterComm = statRaw.slice(statRaw.lastIndexOf(')') + 2).split(' ');
      const utime = Number(afterComm[11]);
      const stime = Number(afterComm[12]);
      if (Number.isFinite(utime) && Number.isFinite(stime)) {
        const totalTicks = utime + stime;
        const nowMs = Date.now();
        if (proc.prevCpuTicks !== null && proc.prevSampleTimeMs !== null) {
          const dtSec = (nowMs - proc.prevSampleTimeMs) / 1000;
          if (dtSec > 0) {
            // Standard Linux USER_HZ is 100 ticks/sec.
            const deltaSec = (totalTicks - proc.prevCpuTicks) / 100;
            cpuPct = Number(Math.max(0, Math.min(400, (deltaSec / dtSec) * 100)).toFixed(2));
          }
        }
        proc.prevCpuTicks = totalTicks;
        proc.prevSampleTimeMs = nowMs;
      }
    } catch {
      cpuPct = null;
    }

    return { cpuPct, memoryMb };
  }

  private sampleAllMetrics(): void {
    for (const proc of this.active.values()) {
      const project = store.getProjectById(proc.projectId);
      const stats = this.sampleProcessStats(proc);
      const now = Date.now();
      proc.requestTimestamps = proc.requestTimestamps.filter((t) => t >= now - 60_000);
      const avgLatency =
        proc.latencySamples.length > 0
          ? Number(
              (
                proc.latencySamples.reduce((acc, v) => acc + v, 0) /
                proc.latencySamples.length
              ).toFixed(1)
            )
          : null;
      const point: MetricPoint = {
        timestamp: new Date(now).toISOString(),
        cpuPct: stats.cpuPct,
        memoryMb: stats.memoryMb,
        diskMb: this.getDirectorySizeMb(project?.source.workspacePath),
        networkRxKb: null, // Not exposed per-PID without root eBPF/iptables
        networkTxKb: null,
        requestsPerMin: proc.requestTimestamps.length,
        avgLatencyMs: avgLatency,
        errorCount: proc.errorCountWindow,
      };
      proc.errorCountWindow = 0;
      proc.latencySamples = [];
      store.appendMetric(proc.deploymentId, point);
      this.emit(`metric:${proc.deploymentId}`, point);
    }
  }

  public async checkDeploymentHealthNow(deploymentId: string): Promise<{ ok: boolean; status: number | null; latencyMs: number; body: string }> {
    const dep = store.getDeploymentById(deploymentId);
    if (!dep) throw new Error('Deployment not found');
    const project = store.getProjectById(dep.projectId);
    if (!project) throw new Error('Project not found');
    const port = this.getAssignedPort(project.id);
    if (!port) {
      return { ok: false, status: null, latencyMs: 0, body: 'Server is not currently running.' };
    }
    const healthPath = project.config.healthCheckPath.startsWith('/')
      ? project.config.healthCheckPath
      : `/${project.config.healthCheckPath}`;
    const start = Date.now();
    try {
      const res = await fetch(`http://127.0.0.1:${port}${healthPath}`);
      const body = await res.text();
      const latencyMs = Date.now() - start;
      const now = new Date().toISOString();
      store.updateDeployment(deploymentId, (d) => {
        d.lastHealthCheckAt = now;
        d.lastHealthStatus = res.status;
        if (res.ok && d.status === 'warning') d.status = 'running';
      });
      if (res.ok) {
        store.updateProject(project.id, (p) => {
          if (p.status === 'warning') p.status = 'running';
        });
      }
      this.recordProxyHit(project.id, latencyMs, res.status);
      return { ok: res.ok, status: res.status, latencyMs, body: body.slice(0, 4000) };
    } catch (err: any) {
      return { ok: false, status: null, latencyMs: Date.now() - start, body: err?.message || 'Health endpoint unreachable' };
    }
  }

  public async shutdownAll(): Promise<void> {
    clearInterval(this.metricsTimer);
    const ids = Array.from(this.active.keys());
    await Promise.all(ids.map((id) => this.stopDeployment(id, true)));
    store.persistNow();
  }
}

export const runner = new DeploymentRunner();
