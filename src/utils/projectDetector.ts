import type {
  DetectedProjectConfig,
  FrameworkType,
  ProgrammingLanguage,
  ServerStatus,
} from '../types/pocket';

const PYTHON_MARKERS = ['requirements.txt', 'pyproject.toml', 'manage.py', 'main.py', 'app.py'];
const NODE_MARKERS = ['package.json', 'package-lock.json', 'server.js', 'index.js', 'app.js'];

/**
 * Normalizes archive/project paths and blocks directory traversal,
 * absolute paths, Windows drive letters, and null bytes.
 */
export function isSafeArchivePath(entryName: string): boolean {
  if (!entryName || typeof entryName !== 'string') return false;
  if (entryName.includes('\0')) return false;
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return true;
  return segments.every((seg) => seg !== '..' && seg !== '.');
}

/**
 * Detects language, framework, root directory, and sensible startup/install commands
 * from a list of archive/repository file paths and optional parsed package.json.
 */
export function detectProjectConfig(
  rawFiles: string[],
  packageJson?: {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  } | null
): DetectedProjectConfig {
  const cleanFiles = rawFiles
    .map((f) => f.replace(/\\/g, '/').replace(/^\.?\//, ''))
    .filter((f) => f && !f.startsWith('node_modules/') && !f.startsWith('.git/'));

  const findRoot = (markers: string[]): { root: string; matched: string[] } => {
    const matched = cleanFiles.filter((f) => {
      const base = f.split('/').pop() ?? f;
      return markers.includes(base);
    });
    if (matched.length === 0) return { root: '.', matched: [] };
    matched.sort((a, b) => a.split('/').length - b.split('/').length);
    const top = matched[0];
    const lastSlash = top.lastIndexOf('/');
    const root = lastSlash === -1 ? '.' : top.slice(0, lastSlash);
    return { root, matched };
  };

  const nodeMatch = findRoot(NODE_MARKERS);
  const pyMatch = findRoot(PYTHON_MARKERS);

  const hasPackageJson = cleanFiles.some((f) => f.endsWith('package.json'));
  const hasRequirements = cleanFiles.some(
    (f) => f.endsWith('requirements.txt') || f.endsWith('pyproject.toml')
  );

  let language: ProgrammingLanguage = 'node';
  if (hasRequirements && !hasPackageJson) {
    language = 'python';
  } else if (pyMatch.matched.length > 0 && nodeMatch.matched.length === 0) {
    language = 'python';
  } else if (hasPackageJson) {
    language = 'node';
  } else if (cleanFiles.some((f) => f.endsWith('.py'))) {
    language = 'python';
  }

  const notes: string[] = [];

  if (language === 'python') {
    const filesLower = cleanFiles.map((f) => f.toLowerCase());
    const hasManagePy = filesLower.some((f) => f.endsWith('manage.py'));
    const hasMainPy = filesLower.some((f) => f.endsWith('main.py'));
    const hasAppPy = filesLower.some((f) => f.endsWith('app.py'));
    const hasServerPy = filesLower.some((f) => f.endsWith('server.py'));

    let framework: FrameworkType = 'python-http';
    let startupCommand = hasServerPy
      ? 'python3 server.py'
      : hasMainPy
        ? 'python3 main.py'
        : hasAppPy
          ? 'python3 app.py'
          : 'python3 server.py';
    let installCommand = hasRequirements ? 'pip install -r requirements.txt' : '';
    let healthCheckPath = '/health';

    if (hasManagePy) {
      framework = 'django';
      startupCommand = 'python3 manage.py runserver 0.0.0.0:$PORT';
      notes.push('Detected Django via manage.py. In Docker cloud mode, use Gunicorn or Uvicorn for production.');
    } else if (filesLower.some((f) => f.includes('fastapi'))) {
      framework = 'fastapi';
      startupCommand = hasMainPy
        ? 'uvicorn main:app --host 0.0.0.0 --port $PORT'
        : 'uvicorn app.main:app --host 0.0.0.0 --port $PORT';
      notes.push('FastAPI startup uses Uvicorn bound to $PORT. Ensure dependencies are installed on your cloud host.');
    } else if (filesLower.some((f) => f.includes('flask'))) {
      framework = 'flask';
      startupCommand = 'gunicorn app:app --bind 0.0.0.0:$PORT';
      notes.push('Flask startup defaults to Gunicorn. Adjust module path if your Flask instance is not named app.');
    } else if (hasMainPy && hasRequirements) {
      framework = 'fastapi';
      startupCommand = 'uvicorn main:app --host 0.0.0.0 --port $PORT';
    } else if (hasAppPy && hasRequirements) {
      framework = 'flask';
      startupCommand = 'gunicorn app:app --bind 0.0.0.0:$PORT';
    } else if (hasServerPy) {
      framework = 'python-http';
      installCommand = '';
      notes.push('Zero-dependency Python HTTP server detected — runs directly in this environment without pip installs.');
    }

    return {
      language,
      framework,
      rootDirectory: pyMatch.root,
      installCommand,
      startupCommand,
      defaultPort: 8000,
      healthCheckPath,
      detectedFiles: pyMatch.matched.slice(0, 12),
      notes,
    };
  }

  // Node.js detection
  const deps = {
    ...(packageJson?.dependencies ?? {}),
    ...(packageJson?.devDependencies ?? {}),
  };
  let framework: FrameworkType = 'node-http';
  if ('@nestjs/core' in deps) framework = 'nestjs';
  else if ('fastify' in deps) framework = 'fastify';
  else if ('express' in deps) framework = 'express';

  const hasServerJs = cleanFiles.some((f) => f.endsWith('server.js'));
  const hasIndexJs = cleanFiles.some((f) => f.endsWith('index.js'));
  const hasStartScript = Boolean(packageJson?.scripts?.start);

  const startupCommand = hasStartScript
    ? 'npm start'
    : hasServerJs
      ? 'node server.js'
      : hasIndexJs
        ? 'node index.js'
        : 'node server.js';

  if (framework === 'node-http' && hasServerJs) {
    notes.push('Zero-dependency Node.js HTTP server detected — runs directly inside the local sandbox.');
  } else if (Object.keys(deps).length > 0) {
    notes.push(`Detected ${Object.keys(deps).length} npm dependencies. Cloud Docker builds run npm ci automatically.`);
  }

  return {
    language: 'node',
    framework,
    rootDirectory: nodeMatch.root,
    installCommand: hasPackageJson ? 'npm install' : '',
    startupCommand,
    defaultPort: 3000,
    healthCheckPath: '/health',
    detectedFiles: nodeMatch.matched.slice(0, 12),
    notes,
  };
}

/**
 * Exponential backoff delay for crash recovery, capped to prevent runaway retry loops.
 */
export function calculateRestartBackoffMs(
  attempt: number,
  baseMs = 1500,
  maxMs = 30000
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, Math.round(baseMs * Math.pow(2, safeAttempt)));
}

/**
 * Replaces any configured secret value inside log text with [REDACTED].
 */
export function redactSecrets(text: string, secretValues: string[]): string {
  if (!text) return '';
  let result = text;
  const nonEmpty = secretValues.filter((v) => typeof v === 'string' && v.length >= 4);
  nonEmpty.sort((a, b) => b.length - a.length);
  for (const secret of nonEmpty) {
    if (result.includes(secret)) {
      result = result.split(secret).join('[REDACTED]');
    }
  }
  return result;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatUptime(startedAt: string | null | undefined, nowMs = Date.now()): string {
  if (!startedAt) return '—';
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs) || startMs > nowMs) return '—';
  const diffSec = Math.floor((nowMs - startMs) / 1000);
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ${diffSec % 60}s`;
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hrs < 24) return `${hrs}h ${mins}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

export function formatRelativeTime(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return 'Never';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  const diff = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diff < 10) return 'Just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function getStatusMeta(status: ServerStatus): {
  label: string;
  dotClass: string;
  textClass: string;
  surfaceClass: string;
} {
  switch (status) {
    case 'running':
      return {
        label: 'Running',
        dotClass: 'bg-emerald-500',
        textClass: 'text-emerald-600 dark:text-emerald-400',
        surfaceClass: 'bg-emerald-500/10',
      };
    case 'starting':
      return {
        label: 'Starting',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-600 dark:text-amber-400',
        surfaceClass: 'bg-amber-500/10',
      };
    case 'warning':
      return {
        label: 'Warning',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-600 dark:text-amber-400',
        surfaceClass: 'bg-amber-500/10',
      };
    case 'failed':
      return {
        label: 'Failed',
        dotClass: 'bg-red-500',
        textClass: 'text-red-600 dark:text-red-400',
        surfaceClass: 'bg-red-500/10',
      };
    case 'stopped':
    default:
      return {
        label: 'Stopped',
        dotClass: 'bg-slate-400 dark:bg-slate-500',
        textClass: 'text-slate-600 dark:text-slate-400',
        surfaceClass: 'bg-slate-500/10',
      };
  }
}

export function getFrameworkLabel(framework: FrameworkType): string {
  switch (framework) {
    case 'fastapi':
      return 'FastAPI';
    case 'flask':
      return 'Flask';
    case 'django':
      return 'Django';
    case 'express':
      return 'Express.js';
    case 'fastify':
      return 'Fastify';
    case 'nestjs':
      return 'NestJS';
    case 'python-http':
      return 'Python HTTP';
    case 'node-http':
      return 'Node.js HTTP';
  }
}

export function getHostingModeLabel(mode: 'sandbox' | 'phone' | 'cloud-blueprint'): string {
  switch (mode) {
    case 'sandbox':
      return 'Local Sandbox';
    case 'phone':
      return 'Phone Hosting';
    case 'cloud-blueprint':
      return 'Cloud Blueprint';
  }
}

export function isValidEnvKey(key: string): boolean {
  return /^[A-Z_][A-Z0-9_]{0,63}$/.test(key);
}
