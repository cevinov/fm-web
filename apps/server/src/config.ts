import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PORT = 7779;
export const DEFAULT_CURRENCY = 'USD' as const;
export const DEFAULT_LANGUAGE = 'EN' as const;

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(MODULE_DIR, '../../../data');
const DEFAULT_WEB_DIST_DIR = path.resolve(MODULE_DIR, '../../web/dist');

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  webDistDir: string | null;
  adminUser?: string;
  adminPass?: string;
  currency: typeof DEFAULT_CURRENCY;
  language: typeof DEFAULT_LANGUAGE;
  trustProxy: boolean;
}

function parseTrustProxyEnv(raw: string | undefined): boolean {
  if (raw === undefined || raw.trim() === '') return true;
  const normalized = raw.trim().toLowerCase();
  return normalized !== 'false' && normalized !== '0' && normalized !== 'no';
}

/**
 * Loads server configuration from environment variables with optional overrides.
 * Supports both `FM_*` (Docker/production) and legacy unprefixed env vars.
 * Defaults to port 7779, USD currency, and EN language.
 */
export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const portRaw = process.env.FM_PORT ?? process.env.PORT;
  const parsedPort = portRaw !== undefined ? Number.parseInt(portRaw, 10) : Number.NaN;
  const port =
    overrides.port !== undefined
      ? overrides.port
      : Number.isFinite(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
        ? parsedPort
        : DEFAULT_PORT;

  const envDataDir = process.env.FM_DATA_DIR?.trim() || process.env.DATA_DIR?.trim();
  const dataDir = path.resolve(overrides.dataDir ?? (envDataDir || DEFAULT_DATA_DIR));

  const envWebDistDir =
    process.env.FM_WEB_DIST_DIR?.trim() || process.env.WEB_DIST_DIR?.trim();
  let webDistDir: string | null;
  if (overrides.webDistDir === null) {
    webDistDir = null;
  } else if (overrides.webDistDir !== undefined) {
    webDistDir = path.resolve(overrides.webDistDir);
  } else if (envWebDistDir) {
    webDistDir = path.resolve(envWebDistDir);
  } else {
    webDistDir = DEFAULT_WEB_DIST_DIR;
  }

  const adminUser = overrides.adminUser ?? (process.env.FM_ADMIN_USER?.trim() || undefined);
  const adminPass = overrides.adminPass ?? (process.env.FM_ADMIN_PASS || undefined);
  const envHost = process.env.FM_HOST?.trim() || process.env.HOST?.trim();
  const envTrustProxy = process.env.FM_TRUST_PROXY ?? process.env.TRUST_PROXY;

  return {
    port,
    host: overrides.host ?? (envHost || '0.0.0.0'),
    dataDir,
    webDistDir,
    adminUser,
    adminPass,
    currency: DEFAULT_CURRENCY,
    language: DEFAULT_LANGUAGE,
    trustProxy: overrides.trustProxy ?? parseTrustProxyEnv(envTrustProxy),
  };
}
