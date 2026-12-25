// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
import { timingSafeEqual } from 'node:crypto';

/**
 * Decides which browser requests may reach the session. Listening on loopback is not
 * enough: any page open in the same browser can send requests to 127.0.0.1.
 */
export function sessionGate(secret, port) {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('Expected a 32-byte session secret');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid browser port');
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const cookieName = `qsys_web_${port}=`;

  function secretMatches(candidate) {
    if (typeof candidate !== 'string' || candidate.length !== secret.length
        || Buffer.byteLength(candidate) !== secret.length) return false;
    return timingSafeEqual(Buffer.from(candidate), Buffer.from(secret));
  }

  function authorized(request) {
    const cookie = request.headers.cookie?.split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName));
    return secretMatches(cookie?.slice(cookieName.length));
  }

  function sameOrigin(request) {
    return request.headers.origin === `http://${request.headers.host}`;
  }

  return {
    cookie: `${cookieName}${secret}; Path=/; HttpOnly; SameSite=Strict`,
    authorized,
    sameOrigin,
    // Browsers omit Origin on ordinary GET requests, so it is only checked when present.
    accepts: request => hosts.has(request.headers.host) && (!request.headers.origin || sameOrigin(request)),
    opensSession: request => sameOrigin(request)
      && secretMatches(request.headers.authorization?.replace(/^Bearer /, '')),
    opensDesktop: request => hosts.has(request.headers.host) && sameOrigin(request) && authorized(request),
  };
}
