/* =========================================================================
   v0.143 — LAS PARTIDAS DEL PTCG LIVE, UNA A UNA, EN LA MATRIZ.

   Sin imports, para probarlo.

   Hasta la v0.141, al importar registros del Live solo se guardaban las
   victorias y derrotas de la sesión. Ahora se guarda también cada partida:
   tu arquetipo, el del rival (el adivinado o el que corrijas), el resultado,
   si empezaste y el rango del ladder de ese día. Del rival NO se guarda el
   nick: solo su mazo.

   Con eso la matriz de emparejamientos de Estadísticas suma las partidas
   online (cada partida, en las dos direcciones, como una de la liga contra
   un rival de fuera).
   ========================================================================= */

export type PartidaLiveGuardada = {
  playerId: string;
  fecha: string;
  /** Tu arquetipo (el del mazo con el que importaste). */
  archetypeId: string;
  /** El del rival; null si no se supo. Sin él no entra en la matriz. */
  rivalArchetypeId: string | null;
  resultado: "w" | "l";
  empece: boolean | null;
  rango: number | null;
};

/** Lo que llega del navegador al importar: una fila por partida. */
export type PartidaImportada = { r: "w" | "l"; rival: string | null; empece: boolean | null; h: string };

/**
 * Las partidas que todavía no están guardadas: fuera las de huella ya vista
 * (en la base o repetidas en el mismo pegado) y las que no tienen resultado o
 * huella válida.
 */
export function partidasNuevas(partidas: readonly PartidaImportada[], yaGuardadas: ReadonlySet<string>): PartidaImportada[] {
  const vistas = new Set(yaGuardadas);
  const out: PartidaImportada[] = [];
  for (const p of partidas) {
    if (!p || (p.r !== "w" && p.r !== "l")) continue;
    const h = typeof p.h === "string" ? p.h.trim() : "";
    if (!/^[0-9a-f]{8,64}$/.test(h) || vistas.has(h)) continue;
    vistas.add(h);
    out.push({
      r: p.r,
      rival: typeof p.rival === "string" && p.rival.trim() ? p.rival.trim().slice(0, 80) : null,
      empece: typeof p.empece === "boolean" ? p.empece : null,
      h,
    });
  }
  return out;
}

/** Lee el JSON que manda el formulario; lo que no es una lista válida, lista vacía. Como mucho 200 partidas. */
export function leerImportadas(json: string): PartidaImportada[] {
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    return v.slice(0, 200).filter((x): x is PartidaImportada => Boolean(x) && typeof x === "object");
  } catch {
    return [];
  }
}

/** El filtro de la página que puede aplicarse a una partida del Live (lo demás la deja fuera). */
export type FiltroLive = {
  scope: string; from: string; to: string; playerId: string; archetypeId: string; format: string;
  tournamentKind: string; competitionKind: string; tournamentId: string; competitionId: string; round: number | null;
};

/**
 * ¿Entran las partidas del Live con estos filtros? Solo si se mira todo u
 * «Online», sin torneo, competición ni ronda concretos (el Live no es nada de
 * eso), y en Estándar (el ladder lo es).
 */
export function liveAplica(f: FiltroLive): boolean {
  if (f.scope !== "all" && f.scope !== "online") return false;
  if (f.tournamentKind || f.competitionKind || f.tournamentId || f.competitionId || f.round != null) return false;
  if (f.format && f.format !== "standard") return false;
  return true;
}

/** Los cruces del Live para la matriz, con los filtros de fecha, jugador y arquetipo. */
export function crucesLive(partidas: readonly PartidaLiveGuardada[], f: FiltroLive): Array<{ a: string; b: string; r: "w" | "l" }> {
  if (!liveAplica(f)) return [];
  return partidas
    .filter((p) => p.rivalArchetypeId
      && (!f.from || p.fecha >= f.from) && (!f.to || p.fecha <= f.to)
      && (!f.playerId || p.playerId === f.playerId)
      && (!f.archetypeId || p.archetypeId === f.archetypeId || p.rivalArchetypeId === f.archetypeId))
    .map((p) => ({ a: p.archetypeId, b: p.rivalArchetypeId as string, r: p.resultado }));
}

/** Cuántas partidas del Live hay en la matriz y de cuántas se sabe el mazo del rival. */
export function cuentaLive(partidas: readonly PartidaLiveGuardada[]): { total: number; conRival: number } {
  return { total: partidas.length, conRival: partidas.filter((p) => p.rivalArchetypeId).length };
}
