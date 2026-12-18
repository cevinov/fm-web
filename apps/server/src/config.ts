import path from 'node:path';

export const DEFAULT_PORT = 7779;
export const DEFAULT_CURRENCY = 'USD' as const;
export const DEFAULT_LANGUAGE = 'EN' as const;

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  adminUser?: string;
  adminPass?: string;
  currency: typeof DEFAULT_CURRENCY;
  language: typeof DEFAULT_LANGUAGE;
  trustProxy: boolean;
}

/**
 * Loads server configuration from environment variables with optional overrides.
 * Defaults to port 7779, USD currency, and EN language.
 */
export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const portRaw = process.env.PORT;
  const parsedPort = portRaw !== undefined ? Number.parseInt(portRaw, 10) : Number.NaN;
  const port =
    overrides.port !== undefined
      ? overrides.port
      : Number.isFinite(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
        ? parsedPort
        : DEFAULT_PORT;

  const dataDir = path.resolve(
    overrides.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data'),
  );

  const adminUser = overrides.adminUser ?? (process.env.FM_ADMIN_USER?.trim() || undefined);
  const adminPass = overrides.adminPass ?? (process.env.FM_ADMIN_PASS || undefined);

  return {
    port,
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    dataDir,
    adminUser,
    adminPass,
    currency: DEFAULT_CURRENCY,
    language: DEFAULT_LANGUAGE,
    trustProxy: overrides.trustProxy ?? true,
  };
}
