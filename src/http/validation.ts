import type { z } from 'zod';
import { AppError } from '../lib/errors.js';

/** Valide une entrée (query REST, paramètre de route ou arguments MCP) et lève une AppError 400. */
export function parseInput<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      champ: issue.path.join('.') || '(racine)',
      message: issue.message,
    }));
    throw new AppError('VALIDATION_ERROR', 'Paramètres invalides.', { issues });
  }
  return result.data;
}
