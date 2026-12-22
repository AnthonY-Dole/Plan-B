import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { createMcpServer } from '../../src/mcp/server.js';
import { jsonResponse } from '../helpers/fake-prim.js';
import { setupService } from '../helpers/setup.js';

async function connectClient(overrides: Parameters<typeof setupService>[0] = {}) {
  const { service } = setupService(overrides);
  const server = createMcpServer(service);
  const client = new Client({ name: 'planb-tests', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

function parseResult(result: CallToolResult): unknown {
  const content = result.content[0] as { type: string; text: string };
  return JSON.parse(content.text);
}

async function callTool(client: Client, name: string, args: Record<string, unknown>) {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

describe('outils MCP (client ↔ serveur en mémoire)', () => {
  it('expose les 11 outils documentés avec un schéma d’entrée', async () => {
    const { client, close } = await connectClient();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'arrets_ligne',
      'brief_trajet',
      'departs_proches',
      'derniers_departs',
      'etat_ligne',
      'etat_trafic',
      'horaires',
      'itineraire',
      'prochains_passages',
      'rechercher_lieu',
      'velib_proches',
    ]);
    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(80);
      expect(tool.inputSchema.type).toBe('object');
    }
    await close();
  });

  it('rechercher_lieu', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'rechercher_lieu', {
      q: 'Châtelet',
      type: 'arret',
      limite: 2,
    });
    expect(result.isError).toBeFalsy();
    const data = parseResult(result) as { resultats: Array<{ nom: string; type: string }> };
    expect(data.resultats).toHaveLength(2);
    expect(data.resultats[0]).toMatchObject({ nom: 'Châtelet', type: 'arret' });
    await close();
  });

  it('etat_trafic', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'etat_trafic', {});
    const data = parseResult(result) as {
      filtres: { mode: string[] };
      resume: Record<string, number>;
    };
    expect(data.filtres.mode).toEqual(['metro', 'rer']);
    expect(data.resume).toEqual({ bloquee: 1, perturbee: 1, information: 1 });
    await close();
  });

  it('etat_ligne', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'etat_ligne', { ligne: 'RER B' });
    const data = parseResult(result) as { etat: string; perturbations: unknown[] };
    expect(data.etat).toBe('bloquee');
    expect(data.perturbations).toHaveLength(1);
    await close();
  });

  it('prochains_passages', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'prochains_passages', {
      station: 'Châtelet',
      ligne: 'M1',
      direction: 'La Défense',
      limite: 5,
    });
    const data = parseResult(result) as {
      passages: Array<{ direction: string; retardMinutes: number }>;
    };
    expect(data.passages).toHaveLength(1);
    expect(data.passages[0]).toMatchObject({ direction: 'La Défense', retardMinutes: 2 });
    await close();
  });

  it('horaires', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'horaires', {
      station: 'Châtelet',
      ligne: 'M1',
      duree: 60,
      limite: 3,
    });
    const data = parseResult(result) as { horaires: Array<{ ligne: { code: string } }> };
    expect(data.horaires).toHaveLength(3);
    expect(data.horaires.every((h) => h.ligne.code === 'M1')).toBe(true);
    await close();
  });

  it('itineraire', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'itineraire', {
      depart: 'Châtelet',
      arrivee: 'La Défense',
      heure: '08:30',
      limite: 1,
    });
    const data = parseResult(result) as { itineraires: Array<{ dureeMinutes: number }> };
    expect(data.itineraires).toHaveLength(1);
    expect(data.itineraires[0]?.dureeMinutes).toBe(25);
    await close();
  });

  it('retourne isError:true avec un code métier pour une ligne inconnue (sans lever d’exception)', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'etat_ligne', { ligne: 'M99' });
    expect(result.isError).toBe(true);
    const data = parseResult(result) as { erreur: { code: string; message: string } };
    expect(data.erreur.code).toBe('NOT_FOUND');
    expect(data.erreur.message).toContain('M99');
    await close();
  });

  it('retourne isError:true pour NO_JOURNEY et pour une erreur PRIM', async () => {
    const { client, close } = await connectClient({
      '/v2/navitia/journeys': () => jsonResponse({ error: { id: 'no_solution' } }, 400),
      '/disruptions_bulk/disruptions/v2': () => jsonResponse({}, 429),
    });
    const trajet = await callTool(client, 'itineraire', {
      depart: 'Châtelet',
      arrivee: 'La Défense',
    });
    expect(trajet.isError).toBe(true);
    expect((parseResult(trajet) as { erreur: { code: string } }).erreur.code).toBe('NO_JOURNEY');

    const trafic = await callTool(client, 'etat_trafic', {});
    expect(trafic.isError).toBe(true);
    expect((parseResult(trafic) as { erreur: { code: string } }).erreur.code).toBe(
      'UPSTREAM_RATE_LIMITED',
    );
    await close();
  });

  it('derniers_departs', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'derniers_departs', {
      station: 'Châtelet',
      ligne: 'M1',
      date: '2026-01-15T11:00:01',
    });
    const data = parseResult(result) as {
      derniersDeparts: Array<{ heure: string; direction: string }>;
    };
    expect(data.derniersDeparts.map((d) => d.heure)).toEqual([
      '2026-01-15T11:09:00+01:00',
      '2026-01-15T11:07:00+01:00',
    ]);
    await close();
  });

  it('arrets_ligne', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'arrets_ligne', { ligne: 'M1' });
    const data = parseResult(result) as { arrets: Array<{ nom: string }> };
    expect(data.arrets.map((a) => a.nom)).toEqual(['Argentine', 'Châtelet']);
    await close();
  });

  it('departs_proches', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'departs_proches', {
      lat: 48.8584,
      lon: 2.347,
      rayon: 300,
      limite: 3,
    });
    const data = parseResult(result) as {
      arrets: Array<{ id: string }>;
      passages: Array<{ arret: { nom: string } }>;
    };
    expect(data.arrets[0]?.id).toBe('stop_area:IDFM:42587');
    expect(data.passages).toHaveLength(3);
    await close();
  });

  it('brief_trajet', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'brief_trajet', {
      depart: 'Châtelet',
      arrivee: 'La Défense',
    });
    const data = parseResult(result) as {
      itineraire: { dureeMinutes: number; alertes: unknown[] };
      alertes: unknown[];
    };
    expect(data.itineraire.dureeMinutes).toBe(25);
    expect(data.alertes).toHaveLength(1);
    await close();
  });

  it('velib_proches', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'velib_proches', {
      lat: 48.8584,
      lon: 2.347,
      rayon: 300,
      besoin: 'velos',
    });
    const data = parseResult(result) as {
      stations: Array<{ id: string; velosDisponibles: number }>;
    };
    expect(data.stations).toHaveLength(1);
    expect(data.stations[0]).toMatchObject({ id: '1021', velosDisponibles: 18 });
    await close();
  });

  it('brief_trajet avec velib:true', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'brief_trajet', {
      depart: 'Châtelet',
      arrivee: 'La Défense',
      velib: true,
    });
    const data = parseResult(result) as {
      velib: { disponible: boolean; stationDepart?: { id: string } };
    };
    expect(data.velib).toMatchObject({ disponible: true, stationDepart: { id: '1021' } });
    await close();
  });

  it('applique la validation zod du SDK sur les arguments (isError:true)', async () => {
    const { client, close } = await connectClient();
    const result = await callTool(client, 'prochains_passages', {});
    expect(result.isError).toBe(true);
    await close();
  });
});
