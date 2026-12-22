import { z } from 'zod';

/**
 * Schémas de validation des réponses des 3 API PRIM utilisées.
 * Les champs optionnels ou volatils sont tolérants, la structure principale est stricte.
 */

// --- Info Trafic global (disruptions bulk) ---

const applicationPeriodSchema = z.object({
  begin: z.string().nullish(),
  end: z.string().nullish(),
});

export const disruptionsResponseSchema = z.object({
  disruptions: z.array(
    z.object({
      id: z.string(),
      title: z.string().optional(),
      message: z.string().optional(),
      severity: z.string(),
      cause: z.string().optional().catch(undefined),
      applicationPeriods: z
        .union([applicationPeriodSchema, z.array(applicationPeriodSchema)])
        .optional()
        .catch(undefined),
      lastUpdate: z.string().optional().catch(undefined),
    }),
  ),
  lines: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      shortName: z.string().optional(),
      mode: z.string().optional(),
      networkId: z.string().optional(),
      impactedObjects: z
        .array(
          z.object({
            type: z.string().optional(),
            id: z.string().optional(),
            name: z.string().optional(),
            disruptionIds: z.array(z.string()).default([]),
          }),
        )
        .default([]),
    }),
  ),
});

export type DisruptionsResponse = z.infer<typeof disruptionsResponseSchema>;

// --- Prochains passages (SIRI stop-monitoring) ---

/** SIRI encapsule les valeurs en chaîne, tableau, ou tableau d'objets { value } (réponse PRIM réelle). */
function firstSiriString(value: unknown): string | undefined {
  if (typeof value === 'string') return value.length > 0 ? value : undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = firstSiriString(item);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (value && typeof value === 'object' && 'value' in value) {
    return firstSiriString((value as { value?: unknown }).value);
  }
  return undefined;
}

const siriValueSchema = z.unknown().optional().transform(firstSiriString);

export type SiriValue = z.infer<typeof siriValueSchema>;

export function siriText(value: SiriValue): string | undefined {
  return value ?? undefined;
}

const monitoredVehicleJourneySchema = z.object({
  LineRef: siriValueSchema,
  PublishedLineName: siriValueSchema,
  DirectionName: siriValueSchema,
  DestinationDisplay: siriValueSchema,
  VehicleJourneyName: siriValueSchema,
  MonitoredCall: z
    .object({
      StopPointRef: siriValueSchema,
      StopPointName: siriValueSchema,
      DestinationDisplay: siriValueSchema,
      AimedArrivalTime: z.string().optional(),
      ExpectedArrivalTime: z.string().optional(),
      AimedDepartureTime: z.string().optional(),
      ExpectedDepartureTime: z.string().optional(),
      DepartureStatus: siriValueSchema,
      ArrivalStatus: siriValueSchema,
      DeparturePlatformName: siriValueSchema,
      ArrivalPlatformName: siriValueSchema,
    })
    .optional(),
});

const stopMonitoringDeliverySchema = z.object({
  MonitoredStopVisit: z
    .array(
      z.object({
        MonitoredVehicleJourney: monitoredVehicleJourneySchema.optional(),
      }),
    )
    .default([]),
});

export const stopMonitoringResponseSchema = z.object({
  Siri: z.object({
    ServiceDelivery: z.object({
      StopMonitoringDelivery: z.union([
        stopMonitoringDeliverySchema,
        z.array(stopMonitoringDeliverySchema),
      ]),
    }),
  }),
});

export type StopMonitoringResponse = z.infer<typeof stopMonitoringResponseSchema>;
export type MonitoredVehicleJourney = z.infer<typeof monitoredVehicleJourneySchema>;

export function monitoredVisits(response: StopMonitoringResponse): MonitoredVehicleJourney[] {
  const delivery = response.Siri.ServiceDelivery.StopMonitoringDelivery;
  const deliveries = Array.isArray(delivery) ? delivery : [delivery];
  return deliveries.flatMap((item) =>
    item.MonitoredStopVisit.flatMap((visit) =>
      visit.MonitoredVehicleJourney ? [visit.MonitoredVehicleJourney] : [],
    ),
  );
}

// --- Calculateur générique v2 (Navitia) ---

const navitiaNumberSchema = z
  .union([z.number(), z.string()])
  .transform((value) => Number(value))
  .refine(Number.isFinite, 'Nombre invalide');

export const coordSchema = z.object({
  lat: navitiaNumberSchema,
  lon: navitiaNumberSchema,
});

export type Coord = z.infer<typeof coordSchema>;

const embeddedPlaceSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  label: z.string().optional(),
  coord: coordSchema.optional().nullable(),
});

export type EmbeddedType = 'stop_area' | 'stop_point' | 'address' | 'poi';

const placeSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  quality: z.number().optional(),
  embedded_type: z.string(),
  stop_area: embeddedPlaceSchema.optional().nullable(),
  stop_point: embeddedPlaceSchema.optional().nullable(),
  address: embeddedPlaceSchema.optional().nullable(),
  poi: embeddedPlaceSchema.optional().nullable(),
});

export const placesResponseSchema = z.object({
  places: z.array(placeSchema).default([]),
});

export type PlacesResponse = z.infer<typeof placesResponseSchema>;
export type Place = z.infer<typeof placeSchema>;

const lineSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  code: z.string().optional().nullable(),
  physical_modes: z
    .array(z.object({ id: z.string().optional(), name: z.string().optional() }))
    .optional()
    .default([]),
  commercial_mode: z
    .object({ id: z.string().optional(), name: z.string().optional() })
    .optional()
    .nullable(),
});

export const ptObjectsResponseSchema = z.object({
  pt_objects: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        embedded_type: z.string(),
        line: lineSchema.optional().nullable(),
      }),
    )
    .default([]),
});

export type PtObjectsResponse = z.infer<typeof ptObjectsResponseSchema>;

const stopAreaSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  coord: coordSchema.optional().nullable(),
});

export const stopAreaResponseSchema = z.union([
  z.object({ stop_areas: z.array(stopAreaSchema).min(1) }),
  stopAreaSchema,
]);

export type StopAreaResponse = z.infer<typeof stopAreaResponseSchema>;

const sectionPlaceSchema = z.object({
  name: z.string().optional(),
});

const displayInformationsSchema = z.object({
  code: z.string().optional().nullable(),
  name: z.string().optional().nullable(),
  label: z.string().optional().nullable(),
  direction: z.string().optional().nullable(),
  network: z.string().optional().nullable(),
  physical_mode: z.string().optional().nullable(),
  commercial_mode: z.string().optional().nullable(),
  headsign: z.string().optional().nullable(),
});

const sectionSchema = z.object({
  type: z.string(),
  duration: z.number().optional().nullable(),
  mode: z.string().optional().nullable(),
  departure_date_time: z.string().optional().nullable(),
  arrival_date_time: z.string().optional().nullable(),
  from: sectionPlaceSchema.optional().nullable(),
  to: sectionPlaceSchema.optional().nullable(),
  display_informations: displayInformationsSchema.optional().nullable(),
  links: z
    .array(
      z.object({
        id: z.string().optional(),
        type: z.string().optional(),
        rel: z.string().optional(),
      }),
    )
    .optional()
    .default([]),
});

const journeySchema = z.object({
  duration: z.number(),
  departure_date_time: z.string().optional().nullable(),
  arrival_date_time: z.string().optional().nullable(),
  nb_transfers: z.number().optional().nullable(),
  status: z.string().optional().nullable(),
  sections: z.array(sectionSchema).default([]),
});

export const journeysResponseSchema = z.object({
  journeys: z.array(journeySchema).default([]),
});

export type JourneysResponse = z.infer<typeof journeysResponseSchema>;
export type Journey = z.infer<typeof journeySchema>;
export type JourneySection = z.infer<typeof sectionSchema>;

const stopDateTimeSchema = z.object({
  date_time: z.string(),
  base_date_time: z.string().optional().nullable(),
  data_freshness: z.string().optional().nullable(),
});

const stopScheduleSchema = z.object({
  display_informations: displayInformationsSchema.optional().nullable(),
  route: z
    .object({
      line: z
        .object({
          id: z.string(),
          code: z.string().optional().nullable(),
          name: z.string().optional().nullable(),
        })
        .optional()
        .nullable(),
    })
    .optional()
    .nullable(),
  additional_informations: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .nullable(),
  date_times: z.array(stopDateTimeSchema).default([]),
});

export const stopSchedulesResponseSchema = z.object({
  pagination: z
    .object({
      total_result: z.number().optional(),
      items_on_page: z.number().optional(),
      start_page: z.number().optional(),
    })
    .optional(),
  stop_schedules: z.array(stopScheduleSchema).default([]),
});

/** Arrêts desservis par une ligne (Navitia /lines/{id}/stop_areas). */
export const stopAreasResponseSchema = z.object({
  stop_areas: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        label: z.string().optional(),
        coord: coordSchema.optional().nullable(),
      }),
    )
    .default([]),
});

/** Référentiel ouvert des arrêts IDFM (data.iledefrance-mobilites.fr, dataset "arrets"). */
const odsId = z.union([z.string(), z.number()]).transform(String);

export const nearbyStopsResponseSchema = z.object({
  results: z
    .array(
      z.object({
        arrid: odsId.optional(),
        arrname: z.string(),
        arrtype: z.string().optional(),
        zdaid: odsId,
        arrgeopoint: z.object({ lat: z.number(), lon: z.number() }),
      }),
    )
    .default([]),
});

export type StopSchedulesResponse = z.infer<typeof stopSchedulesResponseSchema>;
export type StopSchedule = z.infer<typeof stopScheduleSchema>;

/** Référentiel ouvert des stations Vélib' Métropole (opendata.paris.fr). */
const odsFlag = z.union([z.string(), z.boolean()]).optional().nullable();

export const velibStationsResponseSchema = z.object({
  results: z
    .array(
      z.object({
        stationcode: odsId,
        name: z.string(),
        is_installed: odsFlag,
        is_renting: odsFlag,
        is_returning: odsFlag,
        capacity: z.number().optional().nullable(),
        numdocksavailable: z.number().optional().nullable(),
        numbikesavailable: z.number().optional().nullable(),
        mechanical: z.number().optional().nullable(),
        ebike: z.number().optional().nullable(),
        duedate: z.string().optional().nullable(),
        coordonnees_geo: z.object({ lon: z.number(), lat: z.number() }),
      }),
    )
    .default([]),
});

/** Corps d'erreur Navitia : { error: { id, message } } (ou variante à plat). */
export const upstreamErrorSchema = z.union([
  z.object({
    error: z.object({ id: z.string(), message: z.string().optional() }),
  }),
  z.object({ id: z.string(), message: z.string().optional() }),
]);

export function parseUpstreamError(body: unknown): { id?: string; message?: string } {
  const parsed = upstreamErrorSchema.safeParse(body);
  if (!parsed.success) return {};
  return 'error' in parsed.data ? parsed.data.error : parsed.data;
}
