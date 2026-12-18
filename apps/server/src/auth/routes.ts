import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eq, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { ServerConfig } from '../config.js';
import type { MetaDb } from '../db/meta-db.js';
import { metaSchema } from '../db/meta-schema.js';
import {
  generateSafeId,
  generateSessionToken,
  hashPassword,
  performDummyPasswordCheck,
  verifyPassword,
} from './crypto.js';
import { LoginRateLimiter } from './rate-limit.js';

export const SESSION_COOKIE_NAME = 'fm_session';
export const SHORT_SESSION_MAX_AGE_SEC = 24 * 60 * 60;
export const REMEMBER_SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

export interface AuthenticatedUser {
  id: string;
  username: string;
  sessionToken: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthenticatedUser | null;
  }
}

const setupBodySchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(8, 'Password must be at least 8 characters').max(256),
  rememberMe: z.boolean().optional().default(false),
});

const loginBodySchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(256),
  rememberMe: z.boolean().optional().default(false),
});

function extractSessionToken(req: FastifyRequest): string | null {
  const fromParsed = req.cookies?.[SESSION_COOKIE_NAME];
  if (fromParsed && typeof fromParsed === 'string') {
    return fromParsed;
  }
  const rawCookie = req.headers.cookie;
  if (!rawCookie || typeof rawCookie !== 'string') {
    return null;
  }
  const parsed = req.server.parseCookie(rawCookie);
  return parsed[SESSION_COOKIE_NAME] || null;
}

function setSessionCookie(
  req: FastifyRequest,
  reply: FastifyReply,
  token: string,
  rememberMe: boolean,
): number {
  const maxAgeSec = rememberMe ? REMEMBER_SESSION_MAX_AGE_SEC : SHORT_SESSION_MAX_AGE_SEC;
  const expiresAt = Date.now() + maxAgeSec * 1000;
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: req.protocol === 'https',
    maxAge: maxAgeSec,
    expires: new Date(expiresAt),
  });
  return expiresAt;
}

/**
 * Seeds the single personal account from `FM_ADMIN_USER` and `FM_ADMIN_PASS`
 * if both are configured and no user exists in `meta.db` yet.
 */
export function bootstrapAdminUser(metaDb: MetaDb, config: ServerConfig): void {
  if (!config.adminUser || !config.adminPass) {
    return;
  }
  const tx = metaDb.sqlite.transaction(() => {
    const existing = metaDb.db.select({ id: metaSchema.users.id }).from(metaSchema.users).limit(1).all();
    if (existing.length > 0) {
      return;
    }
    metaDb.db
      .insert(metaSchema.users)
      .values({
        id: generateSafeId('user'),
        username: config.adminUser!,
        passwordHash: hashPassword(config.adminPass!),
        createdAt: Date.now(),
      })
      .run();
  });
  tx.immediate();
}

/**
 * Resolves the authenticated session user from `req`'s session cookie,
 * returning `null` if missing, unknown, or expired.
 */
export function verifySessionRequest(
  req: FastifyRequest,
  metaDb: MetaDb,
): AuthenticatedUser | null {
  const token = extractSessionToken(req);
  if (!token) {
    return null;
  }

  const rows = metaDb.db
    .select({
      token: metaSchema.sessions.token,
      expiresAt: metaSchema.sessions.expiresAt,
      userId: metaSchema.users.id,
      username: metaSchema.users.username,
    })
    .from(metaSchema.sessions)
    .innerJoin(metaSchema.users, eq(metaSchema.sessions.userId, metaSchema.users.id))
    .where(eq(metaSchema.sessions.token, token))
    .limit(1)
    .all();

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];
  if (row.expiresAt <= Date.now()) {
    metaDb.db.delete(metaSchema.sessions).where(eq(metaSchema.sessions.token, token)).run();
    return null;
  }

  return {
    id: row.userId,
    username: row.username,
    sessionToken: row.token,
  };
}

/**
 * Creates a Fastify `onRequest` hook enforcing personal session auth
 * on all `/api/*` (except `/api/auth/*`) and `/ws/*` routes.
 */
export function createRequireAuthHook(metaDb: MetaDb) {
  return async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const rawPathname = req.url.split('?')[0];
    const pathname = path.posix.normalize(rawPathname);
    if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) {
      return;
    }

    const requiresAuth =
      pathname === '/api' ||
      pathname.startsWith('/api/') ||
      pathname === '/ws' ||
      pathname.startsWith('/ws/');
    if (!requiresAuth) {
      return;
    }

    const user = verifySessionRequest(req, metaDb);
    if (!user) {
      reply.code(401).send({ error: 'Authentication required' });
      return reply;
    }
    req.authUser = user;
  };
}

function createSessionInDb(metaDb: MetaDb, userId: string, rememberMe: boolean): string {
  const now = Date.now();
  const maxAgeSec = rememberMe ? REMEMBER_SESSION_MAX_AGE_SEC : SHORT_SESSION_MAX_AGE_SEC;
  const expiresAt = now + maxAgeSec * 1000;
  const token = generateSessionToken();

  metaDb.db.delete(metaSchema.sessions).where(lte(metaSchema.sessions.expiresAt, now)).run();
  metaDb.db
    .insert(metaSchema.sessions)
    .values({
      token,
      userId,
      expiresAt,
      createdAt: now,
    })
    .run();

  return token;
}

/**
 * Registers personal single-account auth routes and global `/api/*` + `/ws/*` auth guard.
 */
export function registerAuthRoutes(
  app: FastifyInstance,
  metaDb: MetaDb,
  config: ServerConfig,
): { rateLimiter: LoginRateLimiter } {
  bootstrapAdminUser(metaDb, config);

  const rateLimiter = new LoginRateLimiter();

  app.decorateRequest('authUser', null);
  app.addHook('onRequest', createRequireAuthHook(metaDb));

  app.get('/api/auth/status', async (req) => {
    const existingUsers = metaDb.db
      .select({ id: metaSchema.users.id })
      .from(metaSchema.users)
      .limit(1)
      .all();
    const needsSetup = existingUsers.length === 0;
    const authUser = verifySessionRequest(req, metaDb);

    return {
      needsSetup,
      authenticated: authUser !== null,
      username: authUser?.username ?? null,
      currency: config.currency,
      language: config.language,
    };
  });

  app.post('/api/auth/setup', async (req, reply) => {
    const existingBefore = metaDb.db
      .select({ id: metaSchema.users.id })
      .from(metaSchema.users)
      .limit(1)
      .all();
    if (existingBefore.length > 0) {
      return reply.code(403).send({
        error: 'Account already exists. Initial setup is permanently locked.',
      });
    }

    const parsed = setupBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid setup payload',
        issues: parsed.error.issues,
      });
    }

    const { username, password, rememberMe } = parsed.data;
    const passwordHash = hashPassword(password);
    const userId = generateSafeId('user');
    const now = Date.now();

    let createdToken: string | null = null;
    try {
      const tx = metaDb.sqlite.transaction(() => {
        const countCheck = metaDb.db
          .select({ id: metaSchema.users.id })
          .from(metaSchema.users)
          .limit(1)
          .all();
        if (countCheck.length > 0) {
          return false;
        }
        metaDb.db
          .insert(metaSchema.users)
          .values({
            id: userId,
            username,
            passwordHash,
            createdAt: now,
          })
          .run();
        createdToken = createSessionInDb(metaDb, userId, rememberMe);
        return true;
      });
      const inserted = tx.immediate();
      if (!inserted || !createdToken) {
        return reply.code(403).send({
          error: 'Account already exists. Initial setup is permanently locked.',
        });
      }
    } catch (err) {
      const sqliteCode =
        err && typeof err === 'object' && 'code' in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (typeof sqliteCode === 'string' && sqliteCode.startsWith('SQLITE_CONSTRAINT')) {
        return reply.code(403).send({
          error: 'Account already exists. Initial setup is permanently locked.',
        });
      }
      throw err;
    }

    const expiresAt = setSessionCookie(req, reply, createdToken, rememberMe);
    return reply.code(201).send({
      authenticated: true,
      username,
      expiresAt,
    });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const ip = req.ip || 'unknown';
    const limit = rateLimiter.isBlocked(ip);
    if (limit.blocked) {
      reply.header('Retry-After', String(limit.retryAfterSeconds));
      return reply.code(429).send({
        error: 'Too many failed login attempts. Please wait and try again.',
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    const parsed = loginBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid login payload',
      });
    }

    const { username, password, rememberMe } = parsed.data;
    const userRows = metaDb.db
      .select()
      .from(metaSchema.users)
      .where(eq(metaSchema.users.username, username))
      .limit(1)
      .all();

    if (userRows.length === 0) {
      performDummyPasswordCheck(password);
      rateLimiter.recordFailure(ip);
      return reply.code(401).send({ error: 'Invalid username or password.' });
    }

    const user = userRows[0];
    if (!verifyPassword(password, user.passwordHash)) {
      rateLimiter.recordFailure(ip);
      return reply.code(401).send({ error: 'Invalid username or password.' });
    }

    rateLimiter.reset(ip);
    const token = createSessionInDb(metaDb, user.id, rememberMe);
    const expiresAt = setSessionCookie(req, reply, token, rememberMe);

    return reply.code(200).send({
      authenticated: true,
      username: user.username,
      expiresAt,
    });
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = extractSessionToken(req);
    if (token) {
      metaDb.db.delete(metaSchema.sessions).where(eq(metaSchema.sessions.token, token)).run();
    }
    reply.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: req.protocol === 'https',
    });
    return reply.code(200).send({ ok: true, authenticated: false });
  });

  return { rateLimiter };
}
