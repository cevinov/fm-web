import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import { loadConfig, type ServerConfig } from './config.js';
import { registerAuthRoutes } from './auth/routes.js';
import { openMetaDb, type MetaDb } from './db/meta-db.js';
import { InvalidIdError } from './db/paths.js';
import { closeSaveDbHandles } from './db/save-db.js';
import { registerGameRoutes } from './routes/game.js';
import { registerPackRoutes } from './routes/packs.js';
import { registerSaveRoutes } from './routes/saves.js';

declare module 'fastify' {
  interface FastifyInstance {
    fmConfig: ServerConfig;
    metaDb: MetaDb;
  }
}

/**
 * Builds and configures the Fastify server instance with personal auth,
 * login rate limiting, real-world pack ingestion, per-save SQLite management,
 * and Milestone 1 game REST routes.
 */
export async function buildApp(
  configOverrides: Partial<ServerConfig> = {},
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
  registerPackRoutes(app, metaDb, config);
  registerSaveRoutes(app, metaDb, config);
  registerGameRoutes(app, metaDb, config);

  return app;
}
