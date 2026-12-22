import { z } from 'zod';
import { AppError } from './lib/errors.js';
import type { LogLevel } from './lib/logger.js';

const envSchema = z.object({
  PRIM_API_KEY: z.string().trim().min(1, 'PRIM_API_KEY est requise'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PRIM_BASE_URL: z
    .string()
    .trim()
    .url('PRIM_BASE_URL doit être une URL valide')
    .default('https://prim.iledefrance-mobilites.fr/marketplace'),
  PRIM_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(8000),
  CACHE_TTL_MS: z.coerce.number().int().min(0).max(86_400_000).default(30000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  HOME_PLACE: z.string().trim().optional(),
  WORK_PLACE: z.string().trim().optional(),
});

export interface Config {
  primApiKey: string;
  port: number;
  primBaseUrl: string;
  primTimeoutMs: number;
  cacheTtlMs: number;
  logLevel: LogLevel;
  /** Favoris optionnels : utilisables comme "domicile" / "travail" dans les outils. */
  homePlace?: string;
  workPlace?: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new AppError('CONFIG_ERROR', `Configuration invalide — ${issues}`);
  }
  const data = parsed.data;
  return {
    primApiKey: data.PRIM_API_KEY,
    port: data.PORT,
    // Slash final retiré pour construire les URLs proprement.
    primBaseUrl: data.PRIM_BASE_URL.replace(/\/+$/, ''),
    primTimeoutMs: data.PRIM_TIMEOUT_MS,
    cacheTtlMs: data.CACHE_TTL_MS,
    logLevel: data.LOG_LEVEL,
    ...(data.HOME_PLACE ? { homePlace: data.HOME_PLACE } : {}),
    ...(data.WORK_PLACE ? { workPlace: data.WORK_PLACE } : {}),
  };
}
