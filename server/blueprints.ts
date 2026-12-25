import type { BlueprintDoc } from '../src/types/pocket';

export const BLUEPRINT_DOCS: BlueprintDoc[] = [
  {
    id: 'docker-compose',
    title: 'Docker Compose Stack (Control Plane + Postgres + Redis + Traefik)',
    category: 'infrastructure',
    path: 'infrastructure/docker-compose.yml',
    language: 'yaml',
    summary: 'Full self-hosted cloud architecture connecting FastAPI, PostgreSQL, Redis, and Traefik HTTPS routing.',
    content: `services:
  traefik:
    image: traefik:v3.2
    command:
      - "--providers.docker=true"
      - "--providers.docker.exposedbydefault=false"
      - "--entrypoints.web.address=:80"
      - "--entrypoints.websecure.address=:443"
      - "--certificatesresolvers.letsencrypt.acme.email=\${ACME_EMAIL}"
      - "--certificatesresolvers.letsencrypt.acme.storage=/letsencrypt/acme.json"
      - "--certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=web"
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - "/var/run/docker.sock:/var/run/docker.sock:ro"
      - "./letsencrypt:/letsencrypt"
    networks:
      - pocket-edge

  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: pocket_server
      POSTGRES_USER: \${POSTGRES_USER}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \${POSTGRES_USER}"]
      interval: 10s
      retries: 5
    networks:
      - pocket-internal

  redis:
    image: redis:7-alpine
    command: ["redis-server", "--appendonly", "yes", "--requirepass", "\${REDIS_PASSWORD}"]
    volumes:
      - redisdata:/data
    networks:
      - pocket-internal

  control-api:
    build: ../backend
    env_file: ../.env
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_started
    networks:
      - pocket-edge
      - pocket-internal

networks:
  pocket-edge:
  pocket-internal:
    internal: true

volumes:
  pgdata:
  redisdata:
`,
  },
  {
    id: 'fastapi-control-plane',
    title: 'FastAPI Control-Plane Skeleton',
    category: 'backend',
    path: 'backend/app/main.py',
    language: 'python',
    summary: 'Separated control-plane API with JWT auth, ownership checks, and worker queue dispatch.',
    content: `from fastapi import FastAPI, Depends, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
import os

app = FastAPI(title="Pocket Server Control API", version="1.0.0")

ALLOWED_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)

@app.get("/api/health")
def health():
    return {"status": "ok", "service": "pocket-control-api"}

# Mount routers for /api/auth, /api/projects, /api/deployments,
# /api/deployments/{id}/logs/stream (SSE), /api/github, and /api/phone.
# Never execute uploaded user code inside this process; dispatch build jobs
# over Redis to the isolated deployment-engine worker.
`,
  },
  {
    id: 'postgres-schema',
    title: 'PostgreSQL Relational Schema',
    category: 'infrastructure',
    path: 'infrastructure/postgres/schema.sql',
    language: 'sql',
    summary: 'Indexed tables for users, projects, deployments, encrypted env vars, metrics, logs, and GitHub tokens.',
    content: `CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  suspended BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  framework TEXT NOT NULL,
  hosting_type TEXT NOT NULL,
  startup_command TEXT NOT NULL,
  install_command TEXT NOT NULL DEFAULT '',
  health_check_path TEXT NOT NULL DEFAULT '/health',
  restart_policy TEXT NOT NULL DEFAULT 'on-failure',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_user_id ON projects(user_id);

CREATE TABLE deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  deployment_version INT NOT NULL,
  status TEXT NOT NULL,
  public_url TEXT,
  container_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_deployments_project_id ON deployments(project_id);

CREATE TABLE environment_variables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  environment TEXT NOT NULL DEFAULT 'production',
  key_name TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  UNIQUE(project_id, environment, key_name)
);

CREATE TABLE server_metrics (
  id BIGSERIAL PRIMARY KEY,
  deployment_id UUID NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  cpu NUMERIC(6,2),
  memory_mb NUMERIC(10,2),
  disk_mb NUMERIC(10,2),
  network_kb NUMERIC(12,2),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_metrics_deployment_time ON server_metrics(deployment_id, recorded_at DESC);

CREATE TABLE deployment_logs (
  id BIGSERIAL PRIMARY KEY,
  deployment_id UUID NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
  log_level TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_logs_deployment_time ON deployment_logs(deployment_id, created_at DESC);

CREATE TABLE github_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  encrypted_access_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    id: 'android-foreground-service',
    title: 'Android Phone Hosting Foreground Service (Kotlin)',
    category: 'android',
    path: 'android/app/src/main/java/dev/pocketserver/runtime/PhoneServerService.kt',
    language: 'kotlin',
    summary: 'Foreground service contract showing persistent notification, lifecycle control, and battery caveats.',
    content: `package dev.pocketserver.runtime

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.IBinder
import androidx.core.app.NotificationCompat

class PhoneServerService : Service() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopLocalRuntimeProcess()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                createChannel()
                startForeground(NOTIFICATION_ID, buildNotification("Local server starting..."))
                val port = intent.getIntExtra(EXTRA_PORT, 8000)
                // Start validated local runtime binary (e.g., bundled Python/Node) bound to LAN or 127.0.0.1.
                // Report honest status back to the Control API via /api/phone/heartbeat.
                startLocalRuntimeProcess(port)
            }
        }
        return START_STICKY
    }

    private fun startLocalRuntimeProcess(port: Int) { /* Supervised ProcessBuilder with memory/time limits */ }
    private fun stopLocalRuntimeProcess() { /* Graceful SIGTERM with timeout fallback */ }

    private fun createChannel() {
        val channel = NotificationChannel(CHANNEL_ID, "Pocket Server Runtime", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun buildNotification(text: String): Notification {
        val stopIntent = Intent(this, PhoneServerService::class.java).apply { action = ACTION_STOP }
        val stopPending = PendingIntent.getService(this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Pocket Server is active on this device")
            .setContentText(text)
            .setOngoing(true)
            .addAction(0, "Stop Server", stopPending)
            .build()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_ID = "pocket_server_runtime"
        const val NOTIFICATION_ID = 4001
        const val ACTION_START = "ACTION_START"
        const val ACTION_STOP = "ACTION_STOP"
        const val EXTRA_PORT = "EXTRA_PORT"
    }
}
`,
  },
  {
    id: 'security-checklist',
    title: 'Production Security & Isolation Guide',
    category: 'docs',
    path: 'docs/SECURITY.md',
    language: 'markdown',
    summary: 'Non-negotiable sandboxing, network isolation, ZIP extraction, and credential rules.',
    content: `# Pocket Server Security Architecture

1. Container Isolation (Cloud Mode)
   - Never mount /var/run/docker.sock into user containers.
   - Run containers as non-root users with read-only root filesystems where possible.
   - Enforce cgroup CPU, memory, PID, and disk quotas.
   - Block outbound traffic to cloud metadata endpoints (169.254.169.254) and internal RFC1918 control-plane networks.

2. Archive Upload Protection
   - Reject entries with "..", absolute paths, drive letters, or null bytes before writing to disk.
   - Cap compressed upload size, total extracted size, and file count to stop zip bombs.

3. Secret Management
   - Encrypt environment variables and GitHub tokens at rest using AES-256-GCM.
   - Redact secret values from stdout/stderr log streams before persisting or broadcasting over SSE.
   - Never embed database passwords, signing secrets, or API keys in client/Android source code.

4. Phone Hosting Honesty
   - Android OEM battery savers, Doze mode, Wi-Fi transitions, and carrier NAT prevent guaranteed 24/7 uptime.
   - Local LAN URLs (e.g., http://192.168.1.10:8000) are not publicly reachable without an explicit tunnel service.
`,
  },
  {
    id: 'exness-ed25519-signer',
    title: 'Exness Trading API Ed25519 Request Signer (Node.js)',
    category: 'backend',
    path: 'backend/exness-signer.mjs',
    language: 'javascript',
    summary: 'Zero-dependency Node.js Ed25519 signer reading EXNESS_API_KEY and EXNESS_SECRET_KEY strictly from env vars.',
    content: `import crypto from 'node:crypto';

const EMPTY_BODY_HASH = '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU';
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function importKey(secretKey) {
  if (secretKey.includes('BEGIN PRIVATE KEY')) {
    return crypto.createPrivateKey({ key: secretKey, format: 'pem' });
  }
  const seed = Buffer.from(secretKey.slice(0, 64), 'hex');
  return crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
}

export async function signedExnessRequest({ baseUrl, method, pathWithQuery, body, idempotencyKey = '' }) {
  const apiKey = process.env.EXNESS_API_KEY;
  const secretKey = process.env.EXNESS_SECRET_KEY;
  if (!apiKey || !secretKey) {
    throw new Error('Set EXNESS_API_KEY and EXNESS_SECRET_KEY in server environment secrets.');
  }
  const bodyBuf = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : Buffer.alloc(0);
  const bodyHash = bodyBuf.length === 0
    ? EMPTY_BODY_HASH
    : crypto.createHash('sha256').update(bodyBuf).digest('base64url');
  const timestamp = Date.now();
  const payloadBytes = Buffer.from(JSON.stringify({
    api_key: apiKey,
    idempotency_key: idempotencyKey,
    timestamp,
    sign_version: 1,
    method: method.toUpperCase(),
    path: pathWithQuery,
    body_hash: bodyHash,
  }), 'utf8');
  const signature = crypto.sign(null, payloadBytes, importKey(secretKey));

  const resp = await fetch(baseUrl.replace(/\\/+$/, '') + pathWithQuery, {
    method: method.toUpperCase(),
    headers: {
      'EXN-API-KEY': apiKey,
      'EXN-TIMESTAMP': String(timestamp),
      'EXN-SIGN-VERSION': '1',
      'EXN-DATA': payloadBytes.toString('base64url'),
      'EXN-SIGN': signature.toString('base64url'),
      'EXN-IDEMPOTENCY-KEY': idempotencyKey,
      Accept: 'application/json',
      ...(bodyBuf.length > 0 ? { 'Content-Type': 'application/json' } : {}),
    },
    body: bodyBuf.length > 0 ? bodyBuf : undefined,
  });
  return { status: resp.status, data: await resp.json() };
}
`,
  },
];
