import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  isValidGitHubSlug,
  resolveSafePath,
  signSessionToken,
  validateExternalUrl,
  verifyPassword,
  verifySessionToken,
} from './security';

test('scrypt password hashing verifies matching password and rejects wrong password', () => {
  const hash = hashPassword('CorrectHorseBattery99');
  assert.equal(hash.includes('CorrectHorseBattery99'), false);
  assert.equal(verifyPassword('CorrectHorseBattery99', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
});

test('AES-256-GCM encrypt/decrypt roundtrips secret strings and detects tampering', () => {
  const ciphertext = encryptSecret('db_secret_value_12345');
  assert.equal(ciphertext.includes('db_secret_value_12345'), false);
  assert.equal(decryptSecret(ciphertext), 'db_secret_value_12345');
  const tampered = `${ciphertext.slice(0, -2)}AA`;
  assert.throws(() => decryptSecret(tampered));
});

test('signed session token verifies payload and rejects tampered signatures', () => {
  const token = signSessionToken('usr_123', 'dev@example.com', 300);
  const payload = verifySessionToken(token);
  assert.equal(payload?.sub, 'usr_123');
  assert.equal(payload?.email, 'dev@example.com');
  assert.equal(verifySessionToken(`${token}x`), null);
});

test('resolveSafePath confines resolved paths inside base directory', () => {
  const base = path.resolve('/tmp/pocket-test-base');
  assert.equal(resolveSafePath(base, 'app/server.js'), path.join(base, 'app/server.js'));
  assert.equal(resolveSafePath(base, '../escape.js'), null);
  assert.equal(resolveSafePath(base, '/etc/shadow'), null);
});

test('validateExternalUrl blocks loopback, metadata, and RFC1918 addresses', () => {
  assert.equal(validateExternalUrl('https://api.github.com/repos/a/b')?.hostname, 'api.github.com');
  assert.equal(validateExternalUrl('http://127.0.0.1:3000/api'), null);
  assert.equal(validateExternalUrl('http://localhost:8000'), null);
  assert.equal(validateExternalUrl('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(validateExternalUrl('http://10.0.0.1'), null);
  assert.equal(validateExternalUrl('file:///etc/passwd'), null);
});

test('isValidGitHubSlug parses valid owner/repo and rejects invalid inputs', () => {
  assert.deepEqual(isValidGitHubSlug('fastapi/fastapi'), { owner: 'fastapi', repo: 'fastapi' });
  assert.deepEqual(isValidGitHubSlug('https://github.com/expressjs/express.git'), {
    owner: 'expressjs',
    repo: 'express',
  });
  assert.equal(isValidGitHubSlug('../etc/passwd'), null);
  assert.equal(isValidGitHubSlug('not-a-repo'), null);
});
