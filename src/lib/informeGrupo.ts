/* =========================================================================
   v0.143 — EL INFORME DEL GRUPO TRAS UN REGIONAL.

   Sin imports, para probarlo.

   Junta lo de todos los del grupo que fueron a un evento grande (Regional,
   Special, Internacional o Mundial): récord y puesto de cada uno, con qué
   mazo, los cruces de todo el grupo contra cada mazo de enfrente y lo mejor
   y lo peor del fin de semana. Lo «peor» es un mazo (la bestia negra), nunca
   una persona.
   ========================================================================= */

export type ResultadoRonda = "w" | "l" | "t";

export type JugadorEvento = {
  id: string;
  nombre: string;
  mazo: string | null;
  puesto: number | null;
  /** Récord del resultado apuntado; si no lo hay, sale de las rondas. */
  record: { w: number; l: number; t: number } | null;
  drop: boolean;
  diaDos: boolean | null;
  cp: number;
  /** Las rondas apuntadas, en orden, con el mazo de enfrente (null si no se sabe; "BYE" para el bye). */
  rondas: Array<{ r: ResultadoRonda; rival: string | null }>;
};

export type CruceGrupo = { rival: string; w: number; l: number; t: number };

export type FilaInforme = JugadorEvento & { w: number; l: number; t: number; puntos: number; racha: number };

export type Informe = {
  jugadores: FilaInforme[];
  total: { w: number; l: number; t: number; pct: number | null };
  cruces: CruceGrupo[];
  mazos: Array<{ mazo: string; n: number }>;
  destacados: {
    mejor: FilaInforme | null;
    racha: { nombre: string; n: number } | null;
    cruceEstrella: CruceGrupo | null;
    bestiaNegra: CruceGrupo | null;
    diaDos: string[];
  };
};

/** Tipos de torneo que dan pie al informe del grupo. */
export const TIPOS_GRANDES = new Set(["regional", "special", "international", "worlds"]);

/** ¿Toca mandar el informe hoy? Al día siguiente de acabar como pronto (que dé tiempo a apuntar), y como mucho una semana después. */
export function tocaInforme(t: { kind: string; date: string; endDate: string | null }, hoy: string, conDatos: number): boolean {
  if (!TIPOS_GRANDES.has(t.kind) || conDatos < 1) return false;
  const fin = (t.endDate ?? t.date).slice(0, 10);
  const dias = Math.round((Date.parse(`${hoy}T12:00:00Z`) - Date.parse(`${fin}T12:00:00Z`)) / 86_400_000);
  return dias >= 2 && dias <= 7;
}

function rachaMax(rondas: ReadonlyArray<{ r: ResultadoRonda }>): number {
  let mejor = 0, actual = 0;
  for (const x of rondas) { actual = x.r === "w" ? actual + 1 : 0; mejor = Math.max(mejor, actual); }
  return mejor;
}

const saldo = (c: CruceGrupo) => (c.w + c.t * 0.5) / (c.w + c.l + c.t);

export function informeGrupo(entrada: readonly JugadorEvento[]): Informe {
  const jugadores: FilaInforme[] = entrada.map((j) => {
    const deRondas = {
      w: j.rondas.filter((x) => x.r === "w").length,
      l: j.rondas.filter((x) => x.r === "l").length,
      t: j.rondas.filter((x) => x.r === "t").length,
    };
    const r = j.record && j.record.w + j.record.l + j.record.t > 0 ? j.record : deRondas;
    return { ...j, w: r.w, l: r.l, t: r.t, puntos: 3 * r.w + r.t, racha: rachaMax(j.rondas) };
  }).filter((j) => j.w + j.l + j.t > 0 || j.puesto != null);

  jugadores.sort((a, b) =>
    (a.puesto ?? Infinity) - (b.puesto ?? Infinity) || b.puntos - a.puntos || a.nombre.localeCompare(b.nombre));

  const w = jugadores.reduce((s, j) => s + j.w, 0), l = jugadores.reduce((s, j) => s + j.l, 0), t = jugadores.reduce((s, j) => s + j.t, 0);

  const porRival = new Map<string, CruceGrupo>();
  for (const j of jugadores) {
    for (const x of j.rondas) {
      if (!x.rival || x.rival === "BYE") continue;
      const c = porRival.get(x.rival) ?? { rival: x.rival, w: 0, l: 0, t: 0 };
      c[x.r]++;
      porRival.set(x.rival, c);
    }
  }
  const cruces = [...porRival.values()].sort((a, b) => (b.w + b.l + b.t) - (a.w + a.l + a.t) || saldo(b) - saldo(a) || a.rival.localeCompare(b.rival));

  const porMazo = new Map<string, number>();
  for (const j of jugadores) if (j.mazo) porMazo.set(j.mazo, (porMazo.get(j.mazo) ?? 0) + 1);
  const mazos = [...porMazo.entries()].map(([mazo, n]) => ({ mazo, n })).sort((a, b) => b.n - a.n || a.mazo.localeCompare(b.mazo));

  // Con dos o más partidas contra él si las hay; si no, con una.
  const candidatos = cruces.some((c) => c.w + c.l + c.t >= 2) ? cruces.filter((c) => c.w + c.l + c.t >= 2) : cruces;
  const cruceEstrella = [...candidatos].filter((c) => c.w > 0).sort((a, b) => saldo(b) - saldo(a) || b.w - a.w)[0] ?? null;
  const bestia = [...candidatos].filter((c) => c.l > 0).sort((a, b) => saldo(a) - saldo(b) || b.l - a.l)[0] ?? null;
  const conRacha = [...jugadores].sort((a, b) => b.racha - a.racha)[0];

  return {
    jugadores,
    total: { w, l, t, pct: w + l + t ? (w + t * 0.5) / (w + l + t) : null },
    cruces,
    mazos,
    destacados: {
      mejor: jugadores[0] ?? null,
      racha: conRacha && conRacha.racha >= 3 ? { nombre: conRacha.nombre, n: conRacha.racha } : null,
      cruceEstrella,
      bestiaNegra: bestia && bestia.rival !== cruceEstrella?.rival ? bestia : null,
      diaDos: jugadores.filter((j) => j.diaDos).map((j) => j.nombre),
    },
  };
}

const rec = (x: { w: number; l: number; t: number }) => `${x.w}-${x.l}${x.t ? `-${x.t}` : ""}`;

/** El mensaje de Discord que acompaña a la imagen. */
export function embedInformeGrupo(
  torneo: { id: string; nombre: string; fecha: string; jugadores: number | null },
  inf: Informe, app: string, imagen?: string,
) {
  const lineas = inf.jugadores.slice(0, 12).map((j) =>
    `${j.puesto ? `**${j.puesto}.º** ` : ""}**${j.nombre}** ${rec(j)}${j.mazo ? ` · ${j.mazo}` : ""}${j.drop ? " · drop" : ""}${j.diaDos ? " · Día 2 ✅" : ""}`);
  const d = inf.destacados;
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  if (d.cruceEstrella) fields.push({ name: "⭐ Mejor cruce", value: `${d.cruceEstrella.rival} · ${rec(d.cruceEstrella)}`, inline: true });
  if (d.bestiaNegra) fields.push({ name: "💀 Bestia negra", value: `${d.bestiaNegra.rival} · ${rec(d.bestiaNegra)}`, inline: true });
  if (d.racha) fields.push({ name: "🔥 Mejor racha", value: `${d.racha.nombre} · ${d.racha.n} seguidas`, inline: true });
  return {
    title: `🏆 El grupo en ${torneo.nombre}`,
    url: `${app}/torneos/${torneo.id}`,
    color: 0xfbb040,
    description: [`${inf.jugadores.length} del grupo · ${rec(inf.total)} entre todos${inf.total.pct != null ? ` (${Math.round(inf.total.pct * 100)}%)` : ""}`, "", ...lineas].join("\n"),
    fields,
    ...(imagen ? { image: { url: imagen } } : {}),
    footer: { text: `${torneo.fecha}${torneo.jugadores ? ` · ${torneo.jugadores} jugadores` : ""}` },
  };
}
