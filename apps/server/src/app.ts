import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { loadConfig, type ServerConfig } from './config.js';
import { registerAuthRoutes } from './auth/routes.js';
import { openMetaDb, type MetaDb } from './db/meta-db.js';
import { InvalidIdError } from './db/paths.js';
import { closeSaveDbHandles } from './db/save-db.js';
import { registerAcademyRoutes } from './routes/academy.js';
import { registerBoardRoutes } from './routes/board.js';
import { registerCupsEuropeRoutes } from './routes/cups-europe.js';
import { registerDynamicsRoutes } from './routes/dynamics.js';
import { registerFinanceRoutes } from './routes/finances.js';
import { registerGameRoutes } from './routes/game.js';
import { registerHolidayRoutes } from './routes/holiday.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerPackRoutes } from './routes/packs.js';
import { registerSaveRoutes } from './routes/saves.js';
import { registerScoutingRoutes } from './routes/scouting.js';
import { registerStaffRoutes } from './routes/staff.js';
import { registerTrainingMedicalRoutes } from './routes/training-medical.js';
import { registerTransferRoutes } from './routes/transfers.js';
import { registerMatchWsRoutes } from './ws/match-ws.js';
import type { DnsLookupFn } from './packs/remote-fetch.js';

export interface BuildAppDeps {
  remoteFetchFn?: typeof fetch;
  remoteLookupFn?: DnsLookupFn;
}

declare module 'fastify' {
  interface FastifyInstance {
    fmConfig: ServerConfig;
    metaDb: MetaDb;
  }
}

function isApiOrWsPath(urlPath: string): boolean {
  const pathname = path.posix.normalize(urlPath);
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/')
  );
}

/**
 * Builds and configures the Fastify server instance with personal auth,
 * login rate limiting, real-world pack ingestion, per-save SQLite management,
 * Milestone 1 game REST routes, live match WebSocket host, and optional SPA static hosting.
 */
export async function buildApp(
  configOverrides: Partial<ServerConfig> = {},
  deps: BuildAppDeps = {},
): Promise<FastifyInstance> {
  const config = loadConfig(configOverrides);
  const metaDb = openMetaDb(config.dataDir);

  const app = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: 50 * 1024 * 1024,
    logger: false,
  });

  app.decorate('fmConfig', config);
  app.decorate('metaDb', metaDb);

  app.addHook('onClose', async () => {
    closeSaveDbHandles();
    metaDb.close();
  });

  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: 50 * 1024 * 1024,
      files: 1,
    },
  });
  await app.register(fastifyWebsocket);

  app.addContentTypeParser('text/csv', { parseAs: 'string' }, (_req, body, done) => {
    done(null, body);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof InvalidIdError) {
      return reply.code(400).send({ error: err.message, code: 'INVALID_ID' });
    }
    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    return reply.code(statusCode).send({ error: message });
  });

  app.get('/healthz', async () => ({
    ok: true,
    currency: config.currency,
    language: config.language,
  }));

  registerAuthRoutes(app, metaDb, config);
  const { matchHub } = registerMatchWsRoutes(app, metaDb, config);
  registerPackRoutes(app, metaDb, config, {
    remoteFetchFn: deps.remoteFetchFn,
    remoteLookupFn: deps.remoteLookupFn,
  });
  registerSaveRoutes(app, metaDb, config, {
    onSaveMutated: (saveId) => matchHub.evictSave(saveId),
  });
  registerGameRoutes(app, metaDb, config);
  registerTransferRoutes(app, metaDb, config);
  registerFinanceRoutes(app, metaDb, config, {
    onSaveMutated: (saveId) => matchHub.evictSave(saveId),
  });
  registerStaffRoutes(app, metaDb, config);
  registerScoutingRoutes(app, metaDb, config);
  registerTrainingMedicalRoutes(app, metaDb, config);
  registerAcademyRoutes(app, metaDb, config);
  registerDynamicsRoutes(app, metaDb, config);
  registerMediaRoutes(app, metaDb, config);
  registerBoardRoutes(app, metaDb, config);
  registerJobRoutes(app, metaDb, config, {
    onSaveMutated: (saveId) => matchHub.evictSave(saveId),
  });
  registerCupsEuropeRoutes(app, metaDb, config);
  registerHolidayRoutes(app, metaDb, config, {
    onSaveMutated: (saveId) => matchHub.evictSave(saveId),
  });

  const webDistDir = config.webDistDir;
  if (webDistDir && fs.existsSync(webDistDir) && fs.statSync(webDistDir).isDirectory()) {
    const hasIndexHtml = fs.existsSync(path.join(webDistDir, 'index.html'));

    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      allowedPath: (pathName) => !isApiOrWsPath(pathName),
    });

    app.setNotFoundHandler((req, reply) => {
      const pathname = req.url.split('?')[0];
      if (
        hasIndexHtml &&
        (req.method === 'GET' || req.method === 'HEAD') &&
        !isApiOrWsPath(pathname)
      ) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  return app;
}
