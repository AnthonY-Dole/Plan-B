import { describe, expect, it } from 'vitest';
import { setupApp } from '../helpers/setup.js';

const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

async function rpc(app: Awaited<ReturnType<typeof setupApp>>['app'], body: unknown) {
  return app.request('/mcp', {
    method: 'POST',
    headers: MCP_HEADERS,
    body: JSON.stringify(body),
  });
}

interface RpcResponse<T> {
  jsonrpc: string;
  id: number;
  result?: T;
  error?: { code: number; message: string };
}

describe('route MCP Streamable HTTP (/mcp, sans état)', () => {
  it('répond à initialize puis à tools/list et tools/call sur des requêtes séparées', async () => {
    const { app } = setupApp();

    const init = await rpc(app, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0.0' },
      },
    });
    expect(init.status).toBe(200);
    expect(init.headers.get('content-type')).toContain('application/json');
    expect(init.headers.get('mcp-session-id')).toBeNull();
    const initBody = (await init.json()) as RpcResponse<{
      serverInfo: { name: string };
      capabilities: { tools?: unknown };
    }>;
    expect(initBody.result?.serverInfo.name).toBe('planb');
    expect(initBody.result?.capabilities.tools).toBeDefined();

    const list = await rpc(app, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as RpcResponse<{ tools: Array<{ name: string }> }>;
    expect(listBody.result?.tools.map((tool) => tool.name)).toContain('prochains_passages');
    expect(listBody.result?.tools).toHaveLength(11);

    const call = await rpc(app, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'etat_ligne', arguments: { ligne: 'RER A' } },
    });
    expect(call.status).toBe(200);
    const callBody = (await call.json()) as RpcResponse<{
      content: Array<{ type: string; text: string }>;
      isError?: boolean;
    }>;
    expect(callBody.result?.isError).toBeFalsy();
    const payload = JSON.parse(callBody.result?.content[0]?.text ?? '{}') as { etat: string };
    expect(payload.etat).toBe('information');
  });

  it('renvoie une erreur d’outil structurée (isError) sans casser le serveur', async () => {
    const { app } = setupApp();
    const call = await rpc(app, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'etat_ligne', arguments: { ligne: 'M99' } },
    });
    expect(call.status).toBe(200);
    const body = (await call.json()) as RpcResponse<{
      content: Array<{ text: string }>;
      isError?: boolean;
    }>;
    expect(body.result?.isError).toBe(true);
    const payload = JSON.parse(body.result?.content[0]?.text ?? '{}') as {
      erreur: { code: string };
    };
    expect(payload.erreur.code).toBe('NOT_FOUND');
  });

  it('refuse GET (pas de flux SSE en mode sans état) et les Accept non conformes', async () => {
    const { app } = setupApp();
    const get = await app.request('/mcp', {
      headers: { accept: 'text/event-stream' },
    });
    expect(get.status).toBe(405);

    const badAccept = await app.request('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(badAccept.status).toBe(406);
  });

  it('accepte un chemin avec slash final', async () => {
    const { app } = setupApp();
    const response = await app.request('/mcp/', {
      method: 'POST',
      headers: MCP_HEADERS,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(response.status).toBe(200);
  });
});
