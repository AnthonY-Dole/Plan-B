import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Context } from 'hono';
import { AppError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { createMcpServer } from '../mcp/server.js';
import type { TransportService } from '../services/transport.service.js';

/**
 * Handler Streamable HTTP MCP en mode sans état : un serveur et un transport
 * sont créés par requête, ce qui permet de redémarrer sans perdre de session.
 */
export function createMcpHandler(
  service: TransportService,
  logger?: Logger,
): (c: Context) => Promise<Response> {
  return async (c) => {
    // Serveur sans état et sans flux SSE : seules les requêtes POST JSON-RPC sont acceptées.
    if (c.req.method !== 'POST') {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: 'Method Not Allowed : utilisez POST sur /mcp.' },
        },
        405,
        { Allow: 'POST' },
      );
    }
    const server = createMcpServer(service, logger);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(c.req.raw);
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger?.error('Erreur transport MCP', {
        error: error instanceof Error ? error.message : 'unknown',
      });
      throw new AppError('INTERNAL_ERROR', 'Erreur interne du serveur MCP.');
    } finally {
      // Réponse JSON déjà constituée : on peut libérer le transport immédiatement.
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  };
}
