import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { events, players, tournaments } from "@/db/schema";
import { EVENTOS_EUROPA_2027 } from "@/data/eventos-europa";
import { seasonOfDate } from "@/lib/cp";
import { todayISO } from "@/lib/format";
import { buscarDuplicado } from "@/lib/duplicados";
import { ciudadYPais, eventosParaTorneo, idTorneoOficial } from "@/lib/eventosOficiales";

/* v0.141 — Lo que hace el cron (y el botón de Ajustes) con los eventos
   oficiales: calendario al día y torneo en borrador para los próximos.
   Ver `lib/eventosOficiales.ts`. Nunca borra ni pisa lo que alguien editó
   en el torneo: solo crea lo que falta. */
export async function sincronizarEventosOficiales(hoy = todayISO()): Promise<{ eventos: number; torneos: number }> {
  let nuevosEv = 0, nuevosT = 0;
  const ya = new Set((await db.select({ id: events.id }).from(events)
    .where(inArray(events.id, EVENTOS_EUROPA_2027.map((e) => e.id)))).map((r) => r.id));
  for (const e of EVENTOS_EUROPA_2027) {
    const v = {
      title: e.title, date: e.date, endDate: e.endDate ?? null, kind: "tourney", tournamentKind: e.tournamentKind,
      location: e.location, url: e.url ?? "", competitionId: null,
      note: e.confirmar ? "Fecha por confirmar: las fuentes no coinciden." : "",
    };
    if (ya.has(e.id)) await db.update(events).set(v).where(eq(events.id, e.id));
    else { await db.insert(events).values({ id: e.id, ...v, tournamentId: null }); nuevosEv++; }
  }
  const proximos = eventosParaTorneo(EVENTOS_EUROPA_2027, hoy);
  if (!proximos.length) return { eventos: nuevosEv, torneos: 0 };
  const [dueno] = await db.select({ id: players.id }).from(players).where(eq(players.role, "owner")).orderBy(asc(players.createdAt)).limit(1);
  const existentes = await db.select({ id: tournaments.id, name: tournaments.name, date: tournaments.date, kind: tournaments.kind, venue: tournaments.venue, organizer: tournaments.organizer })
    .from(tournaments).where(inArray(tournaments.date, proximos.map((e) => e.date)));
  for (const e of proximos) {
    const idT = idTorneoOficial(e.id);
    const { ciudad, pais } = ciudadYPais(e.location);
    const igual = existentes.find((t) => t.id === idT)
      ?? buscarDuplicado({ id: idT, name: e.title, date: e.date, kind: e.tournamentKind, venue: ciudad }, existentes);
    let tid = igual?.id ?? null;
    if (!tid) {
      await db.insert(tournaments).values({
        id: idT, name: e.title, kind: e.tournamentKind, status: "draft", scope: "onsite", format: "standard", bestOf: 3,
        date: e.date, endDate: e.endDate ?? null, venue: ciudad, city: ciudad, country: pais, url: e.url ?? "",
        season: seasonOfDate(e.date), division: "masters", notes: "Creado solo a partir del calendario oficial.", createdBy: dueno?.id ?? null,
      }).onConflictDoNothing();
      tid = idT; nuevosT++;
    }
    await db.update(events).set({ tournamentId: tid }).where(and(eq(events.id, e.id), isNull(events.tournamentId)));
  }
  return { eventos: nuevosEv, torneos: nuevosT };
}
