import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRestartBackoffMs,
  detectProjectConfig,
  formatBytes,
  isSafeArchivePath,
  isValidEnvKey,
  redactSecrets,
} from './projectDetector';

test('isSafeArchivePath blocks traversal, absolute paths, drive letters, and null bytes', () => {
  assert.equal(isSafeArchivePath('app/main.py'), true);
  assert.equal(isSafeArchivePath('requirements.txt'), true);
  assert.equal(isSafeArchivePath('../secret.env'), false);
  assert.equal(isSafeArchivePath('app/../../etc/passwd'), false);
  assert.equal(isSafeArchivePath('/etc/passwd'), false);
  assert.equal(isSafeArchivePath('C:\\Windows\\system32\\cmd.exe'), false);
  assert.equal(isSafeArchivePath('main.py\0.txt'), false);
});

test('detectProjectConfig identifies FastAPI, Flask, Django, Express, and zero-dep servers', () => {
  const fastapi = detectProjectConfig(['backend/requirements.txt', 'backend/main.py']);
  assert.equal(fastapi.language, 'python');
  assert.equal(fastapi.framework, 'fastapi');
  assert.equal(fastapi.rootDirectory, 'backend');
  assert.match(fastapi.startupCommand, /uvicorn/);

  const django = detectProjectConfig(['manage.py', 'requirements.txt', 'site/settings.py']);
  assert.equal(django.language, 'python');
  assert.equal(django.framework, 'django');

  const flask = detectProjectConfig(['app.py', 'requirements.txt']);
  assert.equal(flask.language, 'python');
  assert.equal(flask.framework, 'flask');
  assert.match(flask.startupCommand, /gunicorn/);

  const express = detectProjectConfig(['package.json', 'server.js'], {
    scripts: { start: 'node server.js' },
    dependencies: { express: '^4.21.2' },
  });
  assert.equal(express.language, 'node');
  assert.equal(express.framework, 'express');
  assert.equal(express.startupCommand, 'npm start');

  const pyHttp = detectProjectConfig(['server.py']);
  assert.equal(pyHttp.language, 'python');
  assert.equal(pyHttp.framework, 'python-http');
  assert.equal(pyHttp.startupCommand, 'python3 server.py');
});

test('calculateRestartBackoffMs scales exponentially and caps at maxMs', () => {
  assert.equal(calculateRestartBackoffMs(0, 1000, 10000), 1000);
  assert.equal(calculateRestartBackoffMs(1, 1000, 10000), 2000);
  assert.equal(calculateRestartBackoffMs(2, 1000, 10000), 4000);
  assert.equal(calculateRestartBackoffMs(5, 1000, 10000), 10000);
});

test('redactSecrets strips configured secrets from log lines', () => {
  const msg = 'Connecting with token=super_secret_abc123 and key=short';
  const cleaned = redactSecrets(msg, ['super_secret_abc123', 'abc']);
  assert.equal(cleaned.includes('super_secret_abc123'), false);
  assert.equal(cleaned.includes('[REDACTED]'), true);
});

test('formatBytes and isValidEnvKey format cleanly', () => {
  assert.equal(formatBytes(null), '—');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(isValidEnvKey('DATABASE_URL'), true);
  assert.equal(isValidEnvKey('PORT'), true);
  assert.equal(isValidEnvKey('invalid-key'), false);
  assert.equal(isValidEnvKey('123ABC'), false);
});
