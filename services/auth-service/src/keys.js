/**
 * Token signing keys (ES256).
 * Production: private key injected from AWS Secrets Manager / Azure Key Vault.
 * Development: an ephemeral key pair is generated at startup (tokens become
 * invalid on restart - acceptable locally, refused in production).
 */
import { importPKCS8, generateKeyPair, exportJWK, calculateJwkThumbprint } from 'jose';
import { isProduction } from '@caretrading/shared';

/**
 * @param {string} [privateKeyPem]
 * @param {import('pino').Logger} [logger]
 * @returns {Promise<{ privateKey: CryptoKey, kid: string, jwks: { keys: object[] } }>}
 */
export async function loadSigningKeys(privateKeyPem, logger) {
  let privateKey;
  if (privateKeyPem) {
    privateKey = await importPKCS8(privateKeyPem, 'ES256', { extractable: true });
  } else {
    if (isProduction()) throw new Error('JWT_PRIVATE_KEY is required in production');
    logger?.warn('JWT_PRIVATE_KEY not set - using an EPHEMERAL development key');
    ({ privateKey } = await generateKeyPair('ES256', { extractable: true }));
  }
  // Derive the public JWK by dropping the private component "d".
  const { d: _d, ...publicJwk } = await exportJWK(privateKey);
  const kid = await calculateJwkThumbprint(publicJwk);
  return { privateKey, kid, jwks: { keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }] } };
}
