import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { archetypes, matches, playerNombresOficiales, players, tournamentResults, tournaments } from "@/db/schema";
import { newId } from "@/lib/format";
import { guardarAjuste, leerAjuste } from "@/lib/ajustesExtraDb";
import { adivinarArquetipo, type ArqCatalogo } from "@/lib/registroLive";
import { estaEnTorneo } from "@/lib/rondasPorOtroDb";
import { casarJugadorLabs, enlaceLabs, leerClasificacionLabs, leerJugadorLabs, type JugadorLabs } from "@/lib/pegarLabs";

/* =========================================================================
   v0.145 — IMPORTAR UN EVENTO PRESENCIAL DESDE LIMITLESS LABS.

   Labs publica la clasificación y la página de cada jugador (rondas con el
   mazo de enfrente) de los Regionales, Specials e Internacionales. Con el
   enlace del evento, la app busca a los del grupo por su nombre en Play!
   Pokémon (Perfil → nombre oficial) y les guarda puesto, récord, mazo y
   rondas. Con el enlace de la página de un jugador, solo esa persona.

   Normas (CLAUDE.md §15): pocas peticiones (un botón o el cron, una vez por
   noche, con pausa entre jugadores), si Labs falla no se rompe nada, y de los
   rivales solo se guarda el mazo: nunca el nombre. Lo apuntado a mano manda:
   una ronda que ya existe no se toca.
   ========================================================================= */

const PAUSA_MS = 700;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** La página de Labs, o null si no responde. */
export async function pedirLabs(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: "text/html", "User-Agent": "PokeArena (liga privada de amigos)" },
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

async function catalogo(): Promise<ArqCatalogo[]> {
  const filas = await db.select({ id: archetypes.id, name: archetypes.name, main: archetypes.main, secondary: archetypes.secondary }).from(archetypes);
  return filas.map((a) => ({ id: a.id, name: a.name, main: a.main ?? "", secondary: a.secondary ?? null }));
}

export type ResumenLabs = { jugadores: number; rondas: number; sinMazo: number; noEncontrados: string[]; ambiguos: string[]; sinNombre: string[]; error?: string };

/** Guarda lo de un jugador en un torneo. Devuelve cuántas rondas nuevas. */
async function guardarJugador(torneoId: string, fecha: string, playerId: string, j: JugadorLabs, cat: ArqCatalogo[], creador: string | null) {
  const arq = (slugs: string[]) => (slugs.length ? adivinarArquetipo(slugs, cat, (s) => s) : null);
  const mio = arq(j.mazo);
  // El resultado: si no había, se crea; si había, solo se rellena lo que faltaba (lo apuntado a mano manda).
  const [ya] = await db.select().from(tournamentResults)
    .where(and(eq(tournamentResults.tournamentId, torneoId), eq(tournamentResults.playerId, playerId)));
  if (!ya) {
    await db.insert(tournamentResults).values({
      id: newId("tr"), tournamentId: torneoId, playerId,
      placement: j.puesto, wins: j.record?.w ?? 0, losses: j.record?.l ?? 0, ties: j.record?.t ?? 0,
      archetypeId: mio?.id ?? null, notes: "Importado de Limitless Labs",
    }).onConflictDoNothing({ target: [tournamentResults.tournamentId, tournamentResults.playerId] });
  } else {
    const cambios: Record<string, unknown> = {};
    if (ya.placement == null && j.puesto != null) cambios.placement = j.puesto;
    if (!ya.deckId && !ya.archetypeId && mio) cambios.archetypeId = mio.id;
    if (ya.wins + ya.losses + ya.ties === 0 && j.record) Object.assign(cambios, { wins: j.record.w, losses: j.record.l, ties: j.record.t });
    if (Object.keys(cambios).length) await db.update(tournamentResults).set(cambios).where(eq(tournamentResults.id, ya.id));
  }
  if (!j.rondas.length) return { rondas: 0, sinMazo: 0 };
  const filas = j.rondas.filter((r) => r.r).map((r) => {
    const rival = r.bye ? null : arq(r.slugs);
    return {
      id: newId("m"), competitionId: null, tournamentId: torneoId, round: r.ronda, date: fecha,
      playerAId: playerId, playerBId: null,
      opponentName: r.bye ? "BYE" : `Rival R${r.ronda}`, opponentPlayerId: null,
      deckAId: ya?.deckId ?? null, archetypeAId: ya?.archetypeId ?? mio?.id ?? null,
      deckBId: null, opponentArchetypeId: rival?.id ?? null,
      bestOf: 3, status: "done" as const,
      seriesResult: r.bye || r.r === "w" ? "a" : r.r === "l" ? "b" : "tie",
      firstTurn: "", note: "Importado de Limitless Labs", createdBy: creador,
    };
  });
  const ins = await db.insert(matches).values(filas)
    .onConflictDoNothing({ target: [matches.tournamentId, matches.playerAId, matches.round], where: sql`${matches.tournamentId} is not null` })
    .returning({ rival: matches.opponentArchetypeId, nombre: matches.opponentName });
  return { rondas: ins.length, sinMazo: ins.filter((m) => !m.rival && m.nombre !== "BYE").length };
}

/** La página de un jugador de Labs, para uno del grupo. */
export async function importarJugadorLabs(torneoId: string, playerId: string, url: string, creador: string | null): Promise<ResumenLabs> {
  const vacio: ResumenLabs = { jugadores: 0, rondas: 0, sinMazo: 0, noEncontrados: [], ambiguos: [], sinNombre: [] };
  const e = enlaceLabs(url);
  if (!e?.jugador) return { ...vacio, error: "Ese enlace no es de la página de un jugador de Limitless Labs." };
  const [t] = await db.select({ date: tournaments.date }).from(tournaments).where(eq(tournaments.id, torneoId));
  if (!t) return { ...vacio, error: "Ese torneo ya no existe." };
  const html = await pedirLabs(`${e.base}/player/${e.jugador}`);
  if (!html) return { ...vacio, error: "Limitless Labs no ha respondido. Prueba en un rato." };
  const j = leerJugadorLabs(html);
  if (!j.rondas.length && j.puesto == null) return { ...vacio, error: "No se ha reconocido nada en esa página de Labs." };
  const g = await guardarJugador(torneoId, String(t.date).slice(0, 10), playerId, j, await catalogo(), creador);
  return { ...vacio, jugadores: 1, ...g };
}

/** Todo el grupo: busca a cada uno por su nombre oficial en la clasificación del evento. */
export async function importarGrupoLabs(torneoId: string, url: string, creador: string | null): Promise<ResumenLabs> {
  const r: ResumenLabs = { jugadores: 0, rondas: 0, sinMazo: 0, noEncontrados: [], ambiguos: [], sinNombre: [] };
  const e = enlaceLabs(url);
  if (!e) return { ...r, error: "Ese enlace no es de un evento de Limitless Labs." };
  const [t] = await db.select({ date: tournaments.date }).from(tournaments).where(eq(tournaments.id, torneoId));
  if (!t) return { ...r, error: "Ese torneo ya no existe." };
  await guardarAjuste(`labs:${torneoId}`, e.base);
  const html = await pedirLabs(`${e.base}/standings`);
  if (!html) return { ...r, error: "Limitless Labs no ha respondido. Prueba en un rato." };
  const clasif = leerClasificacionLabs(html);
  if (!clasif.length) return { ...r, error: "No se ha reconocido la clasificación en Labs (¿todavía no está publicada?)." };
  let oficiales: Array<{ p: string; n: string }> = [];
  try { oficiales = await db.select({ p: playerNombresOficiales.playerId, n: playerNombresOficiales.nombre }).from(playerNombresOficiales); } catch { oficiales = []; }
  const nombreDe = new Map(oficiales.map((o) => [o.p, o.n]));
  /* Solo los que están en el torneo (dijeron «iré», o ya tienen resultado o
     rondas): con todo el grupo, un «David G.» de otra ciudad podría colarse
     como uno de los vuestros. Los demás, con el enlace de su página. */
  const todos = await db.select({ id: players.id, name: players.name }).from(players).where(eq(players.active, true));
  const grupo: typeof todos = [];
  for (const p of todos) if (await estaEnTorneo(torneoId, p.id)) grupo.push(p);
  if (!grupo.length) return { ...r, error: "Nadie del grupo está apuntado a este torneo: marcad «Iré» o importad cada uno con el enlace de su página de jugador." };
  const cat = await catalogo();
  const fecha = String(t.date).slice(0, 10);
  for (const p of grupo) {
    const oficial = nombreDe.get(p.id);
    if (!oficial) { r.sinNombre.push(p.name); continue; }
    const f = casarJugadorLabs(oficial, clasif);
    if (f === "ambiguo") { r.ambiguos.push(p.name); continue; }
    if (!f) { r.noEncontrados.push(p.name); continue; }
    await espera(PAUSA_MS);
    const pagina = await pedirLabs(`${e.base}/player/${f.id}`);
    const j: JugadorLabs = pagina ? leerJugadorLabs(pagina) : { rondas: [], mazo: f.mazo, puesto: f.puesto, record: f.record };
    // Lo de la clasificación completa lo que no traiga la página del jugador.
    const completo: JugadorLabs = { rondas: j.rondas, mazo: j.mazo.length ? j.mazo : f.mazo, puesto: j.puesto ?? f.puesto, record: j.record ?? f.record };
    const g = await guardarJugador(torneoId, fecha, p.id, completo, cat, creador);
    r.jugadores++; r.rondas += g.rondas; r.sinMazo += g.sinMazo;
  }
  return r;
}

/** El enlace de Labs guardado para un torneo (o null). */
export async function enlaceLabsDe(torneoId: string): Promise<string | null> {
  return leerAjuste(`labs:${torneoId}`);
}

/**
 * v0.145 — Cron: los eventos grandes con enlace de Labs que acabaron hace 1–7
 * días se vuelven a mirar cada noche (la clasificación y las rondas tardan en
 * estar completas). Como mucho `maximo` eventos por noche.
 */
export async function importarLabsPendientes(hoy: string, maximo = 2): Promise<number> {
  let hechos = 0;
  try {
    const desde = new Date(Date.parse(`${hoy}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    const cand = await db.select({ id: tournaments.id, fin: sql<string>`coalesce(${tournaments.endDate}, ${tournaments.date})` }).from(tournaments)
      .where(sql`${tournaments.kind} in ('regional','special','international','worlds') AND coalesce(${tournaments.endDate}, ${tournaments.date}) BETWEEN ${desde} AND ${hoy}`);
    for (const t of cand) {
      if (hechos >= maximo) break;
      if (String(t.fin).slice(0, 10) >= hoy) continue; // aún no ha acabado
      const url = await enlaceLabsDe(t.id);
      if (!url) continue;
      await importarGrupoLabs(t.id, url, null);
      hechos++;
    }
  } catch { /* mañana */ }
  return hechos;
}
