import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { archetypes, asistencias, matches, players, rondasPorOtro, tournamentResults, tournaments } from "@/db/schema";
import { enviarA } from "@/lib/pushDb";
import { textoRondaPorOtro } from "@/lib/rondaPorOtro";

/* =========================================================================
   v0.144 — Rondas apuntadas por otro del grupo (migración 0042). Todo con
   try/catch: sin la migración, nadie que no sea organizador puede apuntar
   rondas de otro (como hasta ahora) y no se rompe nada.
   ========================================================================= */

/** ¿Está la tabla? (sin ella, no se deja apuntar por otro: no habría cómo confirmarlo). */
export async function hayRondasPorOtro(): Promise<boolean> {
  try { await db.select({ m: rondasPorOtro.matchId }).from(rondasPorOtro).limit(1); return true; } catch { return false; }
}

/** ¿Está este jugador en el torneo? (dijo «iré», tiene resultado o tiene rondas). */
export async function estaEnTorneo(torneoId: string, playerId: string): Promise<boolean> {
  const [r] = await db.select({ id: tournamentResults.id }).from(tournamentResults)
    .where(and(eq(tournamentResults.tournamentId, torneoId), eq(tournamentResults.playerId, playerId))).limit(1);
  if (r) return true;
  const [m] = await db.select({ id: matches.id }).from(matches)
    .where(and(eq(matches.tournamentId, torneoId), eq(matches.playerAId, playerId), isNull(matches.playerBId))).limit(1);
  if (m) return true;
  try {
    const [a] = await db.select({ e: asistencias.estado }).from(asistencias)
      .where(and(eq(asistencias.playerId, playerId), eq(asistencias.item, `torneo:${torneoId}`))).limit(1);
    return a?.e === "si";
  } catch { return false; }
}

/** Se apunta y se avisa a su dueño. */
export async function registrarRondaPorOtro(matchId: string, playerId: string, apuntadaPor: string): Promise<void> {
  try {
    await db.insert(rondasPorOtro).values({ matchId, playerId, apuntadaPor, estado: "pendiente" })
      .onConflictDoUpdate({ target: rondasPorOtro.matchId, set: { apuntadaPor, estado: "pendiente", creadaAt: new Date(), resueltaAt: null } });
    const [m] = await db.select({ round: matches.round, r: matches.seriesResult, arq: matches.opponentArchetypeId, t: matches.tournamentId }).from(matches).where(eq(matches.id, matchId));
    const [q] = await db.select({ n: players.name }).from(players).where(eq(players.id, apuntadaPor));
    const [a] = m?.arq ? await db.select({ n: archetypes.name }).from(archetypes).where(eq(archetypes.id, m.arq)) : [];
    if (!m) return;
    const txt = textoRondaPorOtro(q?.n ?? "Alguien del grupo", m.round, (m.r as "a" | "b" | "tie" | null) ?? null, a?.n ?? null);
    await enviarA([playerId], { ...txt, url: "/avisos", etiqueta: `porotro-${m.round}` }, `porotro:${matchId}:${Date.now()}`);
  } catch { /* sin la migración 0042 */ }
}

/** Su dueño la toca (la guarda o la corrige): queda resuelta. */
export async function resolverRondaPorOtro(matchId: string, playerId: string, estado: "confirmada" | "corregida"): Promise<boolean> {
  try {
    const r = await db.update(rondasPorOtro).set({ estado, resueltaAt: new Date() })
      .where(and(eq(rondasPorOtro.matchId, matchId), eq(rondasPorOtro.playerId, playerId), eq(rondasPorOtro.estado, "pendiente")))
      .returning({ m: rondasPorOtro.matchId });
    return r.length > 0;
  } catch { return false; }
}

/** Las que tiene pendientes de confirmar (para el centro de avisos). */
export async function rondasPorConfirmar(playerId: string): Promise<Array<{ matchId: string; nombre: string; ronda: number; torneoId: string; torneo: string }>> {
  try {
    const filas = await db.select({
      matchId: rondasPorOtro.matchId, nombre: players.name, ronda: matches.round, torneoId: matches.tournamentId, torneo: tournaments.name,
    }).from(rondasPorOtro)
      .innerJoin(players, eq(players.id, rondasPorOtro.apuntadaPor))
      .innerJoin(matches, eq(matches.id, rondasPorOtro.matchId))
      .innerJoin(tournaments, eq(tournaments.id, matches.tournamentId))
      .where(and(eq(rondasPorOtro.playerId, playerId), eq(rondasPorOtro.estado, "pendiente")));
    return filas.map((f) => ({ ...f, torneoId: f.torneoId ?? "" }));
  } catch { return []; }
}

/** Sin respuesta en 3 días, se da por buena (cron). */
export async function autoConfirmarRondasPorOtro(): Promise<number> {
  try {
    const r = await db.update(rondasPorOtro).set({ estado: "confirmada", resueltaAt: new Date() })
      .where(sql`${rondasPorOtro.estado} = 'pendiente' AND ${rondasPorOtro.creadaAt} < now() - interval '3 days'`)
      .returning({ m: rondasPorOtro.matchId });
    return r.length;
  } catch { return 0; }
}
