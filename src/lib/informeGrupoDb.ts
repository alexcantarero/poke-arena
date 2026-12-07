import "server-only";
import type { loadSnapshot } from "@/lib/data";
import { archetypesOfMatch, roundsOf } from "@/lib/stats";
import { cpKindOf, effectiveCp, seasonOfDate } from "@/lib/cp";
import { pasaDiaDos, umbralesDe } from "@/lib/estructura";
import { informeGrupo, tocaInforme, TIPOS_GRANDES, type Informe, type JugadorEvento } from "@/lib/informeGrupo";

/* =========================================================================
   v0.143 — Los datos del informe del grupo de un torneo, sacados del
   snapshot: quién del grupo fue (con resultado o con rondas apuntadas), su
   récord, su mazo, sus rondas con el mazo de enfrente, CP y Día 2.
   ========================================================================= */

type Snap = Awaited<ReturnType<typeof loadSnapshot>>;

export type DatosInforme = {
  torneo: { id: string; nombre: string; fecha: string; fin: string | null; jugadores: number | null; kind: string };
  informe: Informe;
};

export function datosInformeGrupo(snap: Snap, torneoId: string): DatosInforme | null {
  const t = snap.toursById.get(torneoId);
  if (!t) return null;
  const conRondas = new Set(snap.matches.filter((m) => m.tournamentId === t.id && m.playerBId === null).map((m) => m.playerAId));
  const ids = new Set<string>([...t.results.map((r) => r.playerId), ...conRondas]);
  const temporada = t.season ?? seasonOfDate(t.date) ?? snap.config.cpSeason;
  let umbrales: ReturnType<typeof umbralesDe> | null = null;
  try { umbrales = t.playerCount ? umbralesDe(t.playerCount, t.kind) : null; } catch { umbrales = null; }

  const entrada: JugadorEvento[] = [];
  for (const id of ids) {
    const p = snap.playersById.get(id);
    if (!p) continue;
    const res = t.results.find((r) => r.playerId === id) ?? null;
    const rondas = roundsOf(snap.matches, t.id, id).filter((r) => r.result);
    const arqDeRonda = rondas.map((r) => archetypesOfMatch(r.match, snap.archIndex, snap.archById).a).find(Boolean) ?? null;
    const deck = res?.deckId ? snap.decksById.get(res.deckId) : undefined;
    const mazo = (res?.archetypeId && snap.archById.get(res.archetypeId)?.name)
      || (deck && snap.archById.get(deck.archetypeId)?.name) || arqDeRonda?.name || null;
    const record = res ? { w: res.wins, l: res.losses, t: res.ties } : null;
    const pts = record ? 3 * record.w + record.t : 0;
    let diaDos: boolean | null = null;
    try { diaDos = umbrales && record ? pasaDiaDos(pts, umbrales) : null; } catch { diaDos = null; }
    entrada.push({
      id, nombre: p.name, mazo, puesto: res?.placement ?? null, record, drop: Boolean(res?.dropped), diaDos,
      cp: res ? effectiveCp(temporada, cpKindOf(t), res, t.playerCount) : 0,
      rondas: rondas.map((r) => {
        const bye = r.match.opponentName === "BYE";
        const b = archetypesOfMatch(r.match, snap.archIndex, snap.archById).b;
        return { r: r.result === "d" ? "t" as const : r.result as "w" | "l", rival: bye ? "BYE" : b?.name ?? null };
      }),
    });
  }
  const informe = informeGrupo(entrada);
  if (!informe.jugadores.length) return null;
  return {
    torneo: { id: t.id, nombre: t.name, fecha: String(t.date).slice(0, 10), fin: t.endDate ? String(t.endDate).slice(0, 10) : null, jugadores: t.playerCount ?? null, kind: t.kind },
    informe,
  };
}

/** Los torneos grandes a los que les toca hoy su informe (acabaron hace 2–7 días y alguien del grupo fue). */
export function torneosConInforme(snap: Snap, hoy: string): DatosInforme[] {
  const out: DatosInforme[] = [];
  for (const t of snap.tournaments) {
    if (!TIPOS_GRANDES.has(t.kind)) continue;
    const d = datosInformeGrupo(snap, t.id);
    if (d && tocaInforme({ kind: t.kind, date: String(t.date).slice(0, 10), endDate: t.endDate ? String(t.endDate).slice(0, 10) : null }, hoy, d.informe.jugadores.length)) out.push(d);
  }
  return out;
}
