import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildSignedExnessHeaders,
  computeExnessBodyHash,
  EMPTY_BODY_HASH,
  isAllowedExnessUrl,
  normalizeExnessHost,
  validateAccountId,
  validateIdempotencyKey,
} from './exness';

test('computeExnessBodyHash matches official empty-body SHA-256 base64url constant', () => {
  assert.equal(computeExnessBodyHash(''), EMPTY_BODY_HASH);
  assert.equal(computeExnessBodyHash(Buffer.alloc(0)), EMPTY_BODY_HASH);
});

test('buildSignedExnessHeaders produces verifiable Ed25519 signature over EXN-DATA bytes', () => {
  // Generate a fresh ephemeral test Ed25519 keypair (never real credentials).
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pkcs8Pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const { headers, payload, payloadBytes } = buildSignedExnessHeaders({
    apiKey: 'exnsk-test-key-id',
    secretKey: pkcs8Pem,
    method: 'get',
    pathWithQuery: '/v1/trading/access-point?account_id=21000216242',
    idempotencyKey: '',
    timestampMs: 1700000000000,
  });

  assert.equal(payload.method, 'GET');
  assert.equal(payload.sign_version, 1);
  assert.equal(payload.body_hash, EMPTY_BODY_HASH);
  assert.equal(headers['EXN-API-KEY'], 'exnsk-test-key-id');
  assert.equal(headers['EXN-TIMESTAMP'], '1700000000000');
  assert.equal(headers['EXN-SIGN-VERSION'], '1');
  assert.equal(headers['EXN-IDEMPOTENCY-KEY'], '');

  const decodedData = Buffer.from(headers['EXN-DATA'], 'base64url');
  assert.deepEqual(decodedData, payloadBytes);

  const sig = Buffer.from(headers['EXN-SIGN'], 'base64url');
  assert.equal(crypto.verify(null, decodedData, publicKey, sig), true);
});

test('128-hex Exness seed format extracts seed and produces verifiable Ed25519 signature', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pkcs8Der = privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer;
  const rawSeed = pkcs8Der.subarray(pkcs8Der.length - 32);
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const rawPub = spkiDer.subarray(spkiDer.length - 32);
  const combinedHex = Buffer.concat([rawSeed, rawPub]).toString('hex');
  assert.equal(combinedHex.length, 128);

  const { headers } = buildSignedExnessHeaders({
    apiKey: 'exnsk-hex-test',
    secretKey: combinedHex,
    method: 'POST',
    pathWithQuery: '/v1/trading/accounts/12345/positions',
    bodyBytes: JSON.stringify({ instrument: 'EURUSD', side: 'buy', volume: '0.01' }),
    idempotencyKey: 'ps_test_key_001',
    timestampMs: 1700000001234,
  });

  const decodedData = Buffer.from(headers['EXN-DATA'], 'base64url');
  const sig = Buffer.from(headers['EXN-SIGN'], 'base64url');
  assert.equal(crypto.verify(null, decodedData, publicKey, sig), true);
});

test('host normalization and SSRF allowlist accept only official Exness HTTPS hosts', () => {
  assert.equal(normalizeExnessHost('Mainapi.exness.com'), 'api.exness.com');
  assert.equal(normalizeExnessHost('Alternativeapi.exness-api.com'), 'api.exness-api.com');
  assert.equal(isAllowedExnessUrl('https://api.exness.com/v1/trading/access-point')?.hostname, 'api.exness.com');
  assert.equal(isAllowedExnessUrl('https://ap1.exness.com/v1/configuration/accounts/1/account')?.hostname, 'ap1.exness.com');
  assert.equal(isAllowedExnessUrl('http://api.exness.com/v1/test'), null);
  assert.equal(isAllowedExnessUrl('https://evil.com/api.exness.com'), null);
  assert.equal(isAllowedExnessUrl('https://127.0.0.1/v1/test'), null);
});

test('account ID and idempotency key validators match Exness OpenAPI rules', () => {
  assert.equal(validateAccountId('21000216242'), true);
  assert.equal(validateAccountId('abc123'), false);
  assert.equal(validateIdempotencyKey('ps_1700000_abcd'), true);
  assert.equal(validateIdempotencyKey('abc'), false);
  assert.equal(validateIdempotencyKey('bad key with spaces'), false);
});
