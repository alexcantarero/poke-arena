/* =========================================================================
   v0.142 — Fuente oficial: https://championships.pokemon.com/es-la/events/regionals

   Consulta el endpoint JSON público del propio calendario oficial
   (`/api/events.json?locale=es-la`) para recoger:
     · Regionales y Special Events de Europa y cercanos (Oriente Medio y Sudáfrica).
     · TODOS los Campeonatos Internacionales y Mundiales (de cualquier región).

   Si la web oficial no responde, el llamador conserva la lista de respaldo
   (`src/data/eventos-europa.ts`) sin romper el cron ni borrar nada.
   ========================================================================= */

import "server-only";
import {
  convertirEventoOficial,
  type ChampionshipsApiItem,
  type EventoOficial,
} from "@/lib/eventosOficiales";

const ENDPOINT = "https://championships.pokemon.com/api/events.json";

async function pedirLista(status: "upcoming" | "completed"): Promise<ChampionshipsApiItem[] | null> {
  try {
    const res = await fetch(`${ENDPOINT}?locale=es-la&status=${status}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: ChampionshipsApiItem[] };
    return Array.isArray(data?.items) ? data.items : null;
  } catch (err) {
    console.warn(`No se pudo consultar championships.pokemon.com (${status}).`, err);
    return null;
  }
}

/**
 * Descarga los eventos oficiales de `championships.pokemon.com` (`upcoming` y `completed`)
 * para la temporada `minTemporada` en adelante.
 */
export async function fetchEventosOficiales(
  minTemporada: number,
): Promise<{ eventos: EventoOficial[]; ok: boolean }> {
  const [proximos, completados] = await Promise.all([
    pedirLista("upcoming"),
    pedirLista("completed"),
  ]);

  if (!proximos && !completados) {
    return { eventos: [], ok: false };
  }

  const porId = new Map<string, EventoOficial>();
  for (const item of completados ?? []) {
    const ev = convertirEventoOficial(item, { minTemporada, soloProximos: false });
    if (ev) porId.set(ev.id, ev);
  }
  for (const item of proximos ?? []) {
    const ev = convertirEventoOficial(item, { minTemporada, soloProximos: true });
    if (ev) porId.set(ev.id, ev);
  }

  const eventos = [...porId.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  return { eventos, ok: Boolean(proximos) };
}
