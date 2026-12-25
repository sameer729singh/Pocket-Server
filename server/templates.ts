import type { FrameworkType, ProgrammingLanguage } from '../src/types/pocket';

export interface StarterTemplate {
  id: string;
  name: string;
  description: string;
  language: ProgrammingLanguage;
  framework: FrameworkType;
  startupCommand: string;
  installCommand: string;
  healthCheckPath: string;
  defaultPort: number;
  runnableLocally: boolean;
  files: Record<string, string>;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'node-api-starter',
    name: 'Node.js JSON API',
    description: 'Zero-dependency Node.js HTTP server with /health, /api/info, /api/echo, and /api/crash-test.',
    language: 'node',
    framework: 'node-http',
    startupCommand: 'node server.js',
    installCommand: '',
    healthCheckPath: '/health',
    defaultPort: 3000,
    runnableLocally: true,
    files: {
      'server.js': `const http = require('node:http');
const os = require('node:os');

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const appName = process.env.APP_NAME || 'Pocket Node API';
const startedAt = new Date().toISOString();
let requestCount = 0;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Powered-By': 'Pocket-Server',
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  requestCount += 1;
  const url = new URL(req.url || '/', \`http://\${host}:\${port}\`);
  console.log(\`[\${new Date().toISOString()}] \${req.method} \${url.pathname}\`);

  if (url.pathname === '/health') {
    return sendJson(res, 200, {
      status: 'healthy',
      service: appName,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  }

  if (url.pathname === '/' || url.pathname === '/api/info') {
    return sendJson(res, 200, {
      message: \`\${appName} is live\`,
      runtime: \`Node.js \${process.version}\`,
      startedAt,
      requestCount,
      memoryRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
      platform: os.platform(),
      endpoints: ['/health', '/api/info', '/api/echo', '/api/crash-test'],
    });
  }

  if (url.pathname === '/api/echo') {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      sendJson(res, 200, {
        method: req.method,
        query: Object.fromEntries(url.searchParams.entries()),
        body: raw || null,
        receivedAt: new Date().toISOString(),
      });
    });
    return;
  }

  if (url.pathname === '/api/crash-test') {
    sendJson(res, 503, { error: 'Intentional crash test triggered. Exiting process with code 1.' });
    setTimeout(() => process.exit(1), 150);
    return;
  }

  sendJson(res, 404, { error: 'Not Found', path: url.pathname });
});

server.listen(port, host, () => {
  console.log(\`Starting \${appName} on http://\${host}:\${port}\`);
});

process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down gracefully...');
  server.close(() => process.exit(0));
});
`,
      'package.json': JSON.stringify(
        {
          name: 'pocket-node-api',
          version: '1.0.0',
          private: true,
          scripts: { start: 'node server.js' },
        },
        null,
        2
      ),
    },
  },
  {
    id: 'python-api-starter',
    name: 'Python 3.11 HTTP Service',
    description: 'Zero-dependency Python 3 HTTP service with /health, /api/info, /api/items, and /api/crash-test.',
    language: 'python',
    framework: 'python-http',
    startupCommand: 'python3 server.py',
    installCommand: '',
    healthCheckPath: '/health',
    defaultPort: 8000,
    runnableLocally: true,
    files: {
      'server.py': `import json
import os
import signal
import sys
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

PORT = int(os.environ.get("PORT", "8000"))
HOST = os.environ.get("HOST", "127.0.0.1")
SERVICE_NAME = os.environ.get("APP_NAME", "Pocket Python Service")
STARTED_AT = time.time()
ITEMS = [
    {"id": 1, "name": "Sensor Reading A", "status": "ok"},
    {"id": 2, "name": "Sensor Reading B", "status": "ok"},
]

class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        ts = datetime.now(timezone.utc).isoformat()
        sys.stdout.write(f"[{ts}] {self.command} {self.path} - {args[1] if len(args) > 1 else ''}\\n")
        sys.stdout.flush()

    def send_json(self, code, payload):
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            return self.send_json(200, {
                "status": "healthy",
                "service": SERVICE_NAME,
                "pythonVersion": sys.version.split()[0],
                "uptimeSeconds": int(time.time() - STARTED_AT),
            })
        if parsed.path in ("/", "/api/info"):
            return self.send_json(200, {
                "message": f"{SERVICE_NAME} is running",
                "runtime": f"Python {sys.version.split()[0]}",
                "endpoints": ["/health", "/api/info", "/api/items", "/api/crash-test"],
            })
        if parsed.path == "/api/items":
            qs = parse_qs(parsed.query)
            return self.send_json(200, {"items": ITEMS, "filter": qs})
        if parsed.path == "/api/crash-test":
            self.send_json(503, {"error": "Intentional crash test triggered."})
            os._exit(1)
        return self.send_json(404, {"error": "Not found", "path": parsed.path})

if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    def handle_term(signum, frame):
        sys.stdout.write("Received SIGTERM, stopping Python service...\\n")
        sys.stdout.flush()
        os._exit(0)
    signal.signal(signal.SIGTERM, handle_term)
    sys.stdout.write(f"Starting {SERVICE_NAME} on http://{HOST}:{PORT}\\n")
    sys.stdout.flush()
    server.serve_forever()
`,
    },
  },
  {
    id: 'fastapi-blueprint',
    name: 'FastAPI Blueprint',
    description: 'FastAPI starter with Pydantic validation, /health, and /docs for Docker cloud deployment.',
    language: 'python',
    framework: 'fastapi',
    startupCommand: 'uvicorn main:app --host 0.0.0.0 --port $PORT',
    installCommand: 'pip install -r requirements.txt',
    healthCheckPath: '/health',
    defaultPort: 8000,
    runnableLocally: false,
    files: {
      'main.py': `from fastapi import FastAPI
import os
import time

app = FastAPI(title=os.getenv("APP_NAME", "Pocket FastAPI App"))
STARTED_AT = time.time()

@app.get("/health")
def health():
    return {"status": "healthy", "uptime_seconds": int(time.time() - STARTED_AT)}

@app.get("/")
def root():
    return {"message": "FastAPI is running on Pocket Server"}
`,
      'requirements.txt': `fastapi>=0.115.0\nuvicorn[standard]>=0.30.0\n`,
      'Dockerfile': `FROM python:3.11-slim\nRUN useradd -m appuser\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt\nCOPY . .\nUSER appuser\nEXPOSE 8000\nCMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port \${PORT:-8000}"]\n`,
    },
  },
  {
    id: 'flask-blueprint',
    name: 'Flask + Gunicorn Blueprint',
    description: 'Production Flask template ready for Docker container builds.',
    language: 'python',
    framework: 'flask',
    startupCommand: 'gunicorn app:app --bind 0.0.0.0:$PORT',
    installCommand: 'pip install -r requirements.txt',
    healthCheckPath: '/health',
    defaultPort: 5000,
    runnableLocally: false,
    files: {
      'app.py': `from flask import Flask, jsonify
import os

app = Flask(__name__)

@app.get("/health")
def health():
    return jsonify({"status": "healthy", "service": os.getenv("APP_NAME", "Flask Service")})

@app.get("/")
def index():
    return jsonify({"message": "Flask is running on Pocket Server"})
`,
      'requirements.txt': `flask>=3.0.0\ngunicorn>=22.0.0\n`,
      'Dockerfile': `FROM python:3.11-slim\nRUN useradd -m appuser\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt\nCOPY . .\nUSER appuser\nEXPOSE 5000\nCMD ["sh", "-c", "gunicorn app:app --bind 0.0.0.0:\${PORT:-5000}"]\n`,
    },
  },
  {
    id: 'express-blueprint',
    name: 'Express.js Blueprint',
    description: 'Express 4 REST API scaffold with Dockerfile for isolated cloud hosting.',
    language: 'node',
    framework: 'express',
    startupCommand: 'npm start',
    installCommand: 'npm install',
    healthCheckPath: '/health',
    defaultPort: 3000,
    runnableLocally: false,
    files: {
      'server.js': `const express = require('express');
const app = express();
const port = Number(process.env.PORT || 3000);

app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', uptimeSeconds: Math.floor(process.uptime()) });
});

app.get('/', (req, res) => {
  res.json({ message: 'Express API is running on Pocket Server' });
});

app.listen(port, '0.0.0.0', () => {
  console.log(\`Express listening on port \${port}\`);
});
`,
      'package.json': JSON.stringify(
        {
          name: 'pocket-express-api',
          version: '1.0.0',
          scripts: { start: 'node server.js' },
          dependencies: { express: '^4.21.2' },
        },
        null,
        2
      ),
      'Dockerfile': `FROM node:22-slim\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci --omit=dev\nCOPY . .\nUSER node\nEXPOSE 3000\nCMD ["npm", "start"]\n`,
    },
  },
];
