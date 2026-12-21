import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AppError } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';

export function textResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export function errorResult(error: unknown): CallToolResult {
  const appError =
    error instanceof AppError ? error : new AppError('INTERNAL_ERROR', 'Erreur interne inattendue');
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            erreur: {
              code: appError.code,
              message: appError.message,
              ...(appError.details ? { details: appError.details } : {}),
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}

/** Enveloppe un handler d'outil MCP : succès en JSON texte, erreur en résultat isError (jamais d'exception). */
export function runTool<T>(
  handler: (args: T) => Promise<unknown>,
  logger?: Logger,
  toolName?: string,
): (args: T) => Promise<CallToolResult> {
  return async (args: T) => {
    try {
      return textResult(await handler(args));
    } catch (error) {
      const appError =
        error instanceof AppError
          ? error
          : new AppError('INTERNAL_ERROR', 'Erreur interne inattendue');
      logger?.error('Outil MCP en erreur', {
        tool: toolName,
        code: appError.code,
        error: appError.message,
      });
      return errorResult(error);
    }
  };
}
