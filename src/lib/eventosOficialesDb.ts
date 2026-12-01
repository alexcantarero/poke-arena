import "server-only";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { events, players, tournaments } from "@/db/schema";
import { EVENTOS_EUROPA_2027, TEMPORADA_EVENTOS } from "@/data/eventos-europa";
import { seasonOfDate } from "@/lib/cp";
import { todayISO } from "@/lib/format";
import { buscarDuplicado } from "@/lib/duplicados";
import {
  ciudadYPais,
  combinarEventosOficiales,
  eventosParaTorneo,
  idTorneoOficial,
} from "@/lib/eventosOficiales";
import { fetchEventosOficiales } from "@/lib/sources/championships";

/* v0.141 / v0.142 — Lo que hace el cron (y el botón de Calendario) con los
   eventos oficiales: recoge de championships.pokemon.com los Regionales y
   Special Events de Europa y cercanos + todos los Internacionales y Mundiales
   (con `eventos-europa.ts` como respaldo), pone el calendario al día y crea
   en borrador el torneo de los próximos. Nunca borra ni pisa lo que alguien
   editó en el torneo: solo crea lo que falta. */
export type ResultadoSincronizacionOficial = {
  eventos: number;
  actualizados: number;
  torneos: number;
  total: number;
  fuente: "oficial" | "respaldo";
};

export async function sincronizarEventosOficiales(
  hoy = todayISO(),
): Promise<ResultadoSincronizacionOficial> {
  const minTemporada = Math.max(TEMPORADA_EVENTOS, seasonOfDate(hoy) ?? TEMPORADA_EVENTOS);
  const remoto = await fetchEventosOficiales(minTemporada);
  const lista = remoto.eventos.length
    ? combinarEventosOficiales(remoto.eventos, EVENTOS_EUROPA_2027)
    : EVENTOS_EUROPA_2027;
  const fuente: "oficial" | "respaldo" = remoto.ok && remoto.eventos.length ? "oficial" : "respaldo";

  let nuevosEv = 0;
  let actualizados = 0;
  let nuevosT = 0;

  const ids = lista.map((e) => e.id);
  const fechas = [...new Set(lista.map((e) => e.date))];
  const existentesEv = await db
    .select({ id: events.id, date: events.date, tournamentKind: events.tournamentKind })
    .from(events)
    .where(or(inArray(events.id, ids), inArray(events.date, fechas)));

  const porId = new Map(existentesEv.map((r) => [r.id, r]));
  const porFechaYTipo = new Map(existentesEv.map((r) => [`${r.date}|${r.tournamentKind}`, r]));
  const idRealPorEvento = new Map<string, string>();

  for (const e of lista) {
    const v = {
      title: e.title,
      date: e.date,
      endDate: e.endDate ?? null,
      kind: "tourney",
      tournamentKind: e.tournamentKind,
      location: e.location,
      url: e.url ?? "",
      competitionId: null,
      note: e.confirmar ? "Fecha por confirmar: las fuentes no coinciden." : "",
    };
    const ya = porId.get(e.id) ?? porFechaYTipo.get(`${e.date}|${e.tournamentKind}`);
    if (ya) {
      await db.update(events).set(v).where(eq(events.id, ya.id));
      idRealPorEvento.set(e.id, ya.id);
      actualizados++;
    } else {
      await db.insert(events).values({ id: e.id, ...v, tournamentId: null });
      idRealPorEvento.set(e.id, e.id);
      nuevosEv++;
    }
  }

  const proximos = eventosParaTorneo(lista, hoy);
  if (!proximos.length) {
    return { eventos: nuevosEv, actualizados, torneos: 0, total: lista.length, fuente };
  }

  const [dueno] = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.role, "owner"))
    .orderBy(asc(players.createdAt))
    .limit(1);

  const existentesT = await db
    .select({
      id: tournaments.id,
      name: tournaments.name,
      date: tournaments.date,
      kind: tournaments.kind,
      venue: tournaments.venue,
      city: tournaments.city,
      organizer: tournaments.organizer,
    })
    .from(tournaments)
    .where(inArray(tournaments.date, proximos.map((e) => e.date)));

  const comparables = existentesT.map((t) => ({
    ...t,
    venue: t.venue || t.city,
  }));

  for (const e of proximos) {
    const idT = idTorneoOficial(e.id);
    const { ciudad, pais } = ciudadYPais(e.location);
    const igual = existentesT.find((t) => t.id === idT)
      ?? buscarDuplicado({ id: idT, name: e.title, date: e.date, kind: e.tournamentKind, venue: ciudad }, comparables);
    let tid = igual?.id ?? null;
    if (!tid) {
      await db.insert(tournaments).values({
        id: idT,
        name: e.title,
        kind: e.tournamentKind,
        status: "draft",
        scope: "onsite",
        format: "standard",
        bestOf: 3,
        date: e.date,
        endDate: e.endDate ?? null,
        venue: ciudad,
        city: ciudad,
        country: pais,
        url: e.url ?? "",
        season: seasonOfDate(e.date),
        division: "masters",
        notes: "Creado solo a partir del calendario oficial.",
        createdBy: dueno?.id ?? null,
      }).onConflictDoNothing();
      tid = idT;
      nuevosT++;
    }
    const evId = idRealPorEvento.get(e.id) ?? e.id;
    await db.update(events).set({ tournamentId: tid }).where(and(eq(events.id, evId), isNull(events.tournamentId)));
  }

  return { eventos: nuevosEv, actualizados, torneos: nuevosT, total: lista.length, fuente };
}
