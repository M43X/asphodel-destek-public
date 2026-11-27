/*
 * ASPHODEL - asphodel-destek
 * Official ASPHODEL project. All rights reserved.
 * Designed By STA
 */

'use strict';

const crypto = require('node:crypto');

/** Imzali, kisa omurlu erisim baglantilari icin yardimci. */
class TokenManager {
  constructor(secret) {
    if (!secret) throw new Error('Token gizli anahtari tanimli degil.');
    this.secret = secret;
  }

  sign(payload, ttlSeconds = 900) {
    const body = {
      ...payload,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      nonce: crypto.randomBytes(8).toString('hex'),
    };
    const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
    const signature = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${signature}`;
  }

  verify(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const [encoded, signature] = token.split('.');
    if (!encoded || !signature) return null;
    const expected = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
      if (payload.iat && payload.iat > Math.floor(Date.now() / 1000) + 60) return null;
      return payload;
    } catch {
      return null;
    }
  }
}

module.exports = { TokenManager };
