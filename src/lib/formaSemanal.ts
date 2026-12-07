/* =========================================================================
   v0.143 — EL RANKING DE FORMA DE LA SEMANA: quién ha subido más.

   Sin imports, para probarlo (la Forma de un día entra por parámetro).

   Para cada jugador activo: su Forma de hoy y la de hace 7 días, calculadas
   igual (el Elo de ese día, las partidas hasta ese día y el rango del ladder
   que tenía entonces). La diferencia es lo que ha subido o bajado. Se ordena
   de más a menos; los que no se han movido (0) no salen.

   Ojo: la Forma baja sola con la inactividad (−15 cada 3 días). Quien no
   juega en toda la semana sale abajo: es justo lo que se quiere contar.
   ========================================================================= */

export type PuntoHistorial = { date: string; value: number };

export type JugadorSemana = {
  id: string;
  nombre: string;
  historial: readonly PuntoHistorial[];
  /** Fechas de las partidas que movieron su Elo. */
  actividad: readonly string[];
  rangoAhora: number | null;
  rangoAntes: number | null;
};

export type FilaSemana = { id: string; nombre: string; antes: number; ahora: number; delta: number; partidas: number };

/** La Forma de un día: (Elo, fechas jugadas hasta ese día, el día, rango del ladder) → número. */
export type CalcularForma = (elo: number, fechas: string[], hoy: string, rango: number | null) => number;

const DIA = 86_400_000;

/** El día `n` días antes de `iso` (AAAA-MM-DD). */
export function diasAntes(iso: string, n: number): string {
  return new Date(Date.parse(`${iso.slice(0, 10)}T12:00:00Z`) - n * DIA).toISOString().slice(0, 10);
}

/** El Elo que tenía alguien al final de `fecha`: el último punto del historial hasta ese día (el inicial no tiene fecha). */
export function eloEn(historial: readonly PuntoHistorial[], fecha: string): number | null {
  let v: number | null = null;
  for (const h of historial) {
    if (!h.date || h.date.slice(0, 10) <= fecha) v = h.value;
  }
  return v;
}

/** La semana de un lunes, para la clave de los avisos (una vez por semana). */
export function claveSemana(hoy: string): string {
  return `forma:${hoy.slice(0, 10)}`;
}

export function rankingSemanal(jugadores: readonly JugadorSemana[], hoy: string, forma: CalcularForma): FilaSemana[] {
  const antesDia = diasAntes(hoy, 7);
  const filas: FilaSemana[] = [];
  for (const j of jugadores) {
    const eloHoy = eloEn(j.historial, hoy), eloAntes = eloEn(j.historial, antesDia);
    if (eloHoy == null || eloAntes == null) continue;
    const hasta = (d: string) => j.actividad.filter((f) => f && f.slice(0, 10) <= d).map((f) => f.slice(0, 10));
    const ahora = forma(eloHoy, hasta(hoy), hoy, j.rangoAhora);
    const antes = forma(eloAntes, hasta(antesDia), antesDia, j.rangoAntes);
    const partidas = j.actividad.filter((f) => f && f.slice(0, 10) > antesDia && f.slice(0, 10) <= hoy).length;
    const delta = Math.round(ahora - antes);
    if (delta === 0 && partidas === 0) continue;
    filas.push({ id: j.id, nombre: j.nombre, antes: Math.round(antes), ahora: Math.round(ahora), delta, partidas });
  }
  return filas.sort((a, b) => b.delta - a.delta || b.partidas - a.partidas || a.nombre.localeCompare(b.nombre));
}

const signo = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");
const MEDALLA = ["🥇", "🥈", "🥉"];

/** El mensaje de Discord (un embed), o null si nadie se ha movido. */
export function embedFormaSemanal(filas: readonly FilaSemana[], hoy: string, app: string) {
  if (!filas.length) return null;
  const suben = filas.filter((f) => f.delta > 0).slice(0, 5);
  const lineas = suben.map((f, i) =>
    `${MEDALLA[i] ?? `**${i + 1}.**`} **${f.nombre}** ${signo(f.delta)} (${f.antes} → ${f.ahora})${f.partidas ? ` · ${f.partidas} partida${f.partidas === 1 ? "" : "s"}` : ""}`);
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  const jugadas = filas.reduce((s, f) => s + f.partidas, 0);
  if (jugadas) {
    const masActivo = [...filas].sort((a, b) => b.partidas - a.partidas)[0];
    fields.push({ name: "Más activo", value: `${masActivo.nombre} · ${masActivo.partidas} partida${masActivo.partidas === 1 ? "" : "s"}`, inline: true });
  }
  return {
    title: "📈 Forma de la semana",
    url: `${app}/ranking`,
    color: 0xfbb040,
    description: lineas.length ? lineas.join("\n") : "Nadie ha subido esta semana. ¡A jugar!",
    fields,
    footer: { text: `Semana del ${diasAntes(hoy, 7)} al ${diasAntes(hoy, 1)} · la Forma es el Elo con la actividad dentro` },
  };
}

/** El texto del push de cada uno: su cambio y quién ha subido más. */
export function textoPushForma(filas: readonly FilaSemana[], id: string): { titulo: string; cuerpo: string } | null {
  const lider = filas.find((f) => f.delta > 0) ?? null;
  const yo = filas.find((f) => f.id === id) ?? null;
  if (!lider && !yo) return null;
  const titulo = lider ? `📈 ${lider.nombre} ha subido ${signo(lider.delta)} esta semana` : "📈 La forma de la semana";
  const puesto = yo ? filas.indexOf(yo) + 1 : 0;
  const cuerpo = yo
    ? (yo.id === lider?.id ? `¡Eres quien más ha subido! ${yo.antes} → ${yo.ahora}.` : `Tú: ${signo(yo.delta)} (${yo.antes} → ${yo.ahora}), ${puesto}.º de ${filas.length}.`)
    : "Esta semana no te has movido. Mira el ranking.";
  return { titulo, cuerpo };
}
