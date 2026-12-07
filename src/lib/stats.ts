import type {
  Archetype, Deck, MatchFull, Outcome, PublicPlayer, Settings, Side, StandingRow,
} from "./types";

/* =========================================================================
   Motor de estadísticas. Funciones puras: entran partidas, salen números.
   Nada de esto toca la base de datos, así que es fácil de probar y de
   reutilizar (por ejemplo desde un script o desde un test).
   ========================================================================= */

/**
 * Los ajustes por defecto, para las funciones que se llaman sin configuración
 * (las pruebas, sobre todo).
 *
 * `eloScope` va tipado como `string` y no como `EloScope` a propósito. Este
 * objeto hace de sustituto de `Settings`, y allí la columna es `text`, o sea
 * `string`. Si aquí se pusiera el tipo estrecho, cualquier función que tome
 * `cfg = DEFAULT_SETTINGS` sin anotar el parámetro heredaría `EloScope` y
 * entonces pasarle `snap.config` —que trae `string`— dejaría de compilar. Es
 * exactamente lo que rompió el build de la v0.8.0 en `pairRound`.
 *
 * El estrechamiento se hace donde toca: en `asEloScope()`, al usarlo.
 */
export const DEFAULT_SETTINGS = {
  ptsWin: 3, ptsTie: 1, ptsLoss: 0, eloStart: 1000, eloK: 24,
  eloScope: "competitive" as string,
  eloSince: null as string | null,
};

/* =========================================================================
   Qué partidas mueven el Elo.

   `competitive` es el valor por defecto y merece una explicación, porque no
   es lo que decía la petición al pie de la letra.

   Lo que se pidió fue «que los amistosos no cuenten». En Arena una partida
   puede ser de tres clases: de una competición interna (una jornada de la
   liga), de un torneo de fuera, o suelta. La lectura literal —solo torneos—
   dejaría el ranking de la liga alimentado únicamente por los eventos a los
   que va cada uno por su cuenta, que son pocos y no los juegan todos: el Elo
   de la liga se quedaría plano y sin sentido.

   Así que `competitive` cuenta lo que se juega en serio —liga y torneos— y
   deja fuera lo que se pidió dejar fuera. `tournaments` está para quien
   quiera la versión estricta, y `all` para volver al comportamiento de antes.
   Se elige en Ajustes.

   El Elo se recalcula entero en cada carga a partir de las partidas, así que
   cambiar esto no migra nada: el ranking sale distinto en la siguiente
   pantalla y se puede volver atrás cuando se quiera.
   ========================================================================= */

export type EloScope = "all" | "competitive" | "tournaments";

export const ELO_SCOPES: Record<EloScope, { label: string; hint: string }> = {
  all: {
    label: "Todas las partidas",
    hint: "Liga, torneos y amistosos. Es como funcionaba hasta la v0.8.0.",
  },
  competitive: {
    label: "Liga y torneos",
    hint: "Los amistosos no mueven el Elo. Es lo recomendado.",
  },
  tournaments: {
    label: "Solo torneos",
    hint: "Ni la liga interna cuenta. Deja el ranking muy quieto si jugáis pocos torneos.",
  },
};

/**
 * De texto suelto a ámbito válido.
 *
 * La columna de la base es `text`, así que lo que llega aquí es un string
 * cualquiera. Cualquier valor que no reconozcamos cae en el recomendado en
 * vez de reventar: una fila vieja sin la columna, o alguien tocando la base a
 * mano, no puede dejar el ranking sin calcular.
 */
export function asEloScope(v: string | null | undefined): EloScope {
  return v === "all" || v === "tournaments" || v === "competitive" ? v : "competitive";
}

/** ¿Esta partida mueve el Elo con el ámbito elegido? */
export function countsForElo(m: MatchFull, scope: EloScope): boolean {
  if (scope === "all") return true;
  if (scope === "tournaments") return Boolean(m.tournamentId);
  return Boolean(m.tournamentId || m.competitionId);
}

/**
 * Resultado de una serie.
 *
 * Normalmente se cuenta a partir de los juegos. Si no hay juegos pero sí un
 * `seriesResult` apuntado a mano —el registro rápido de una ronda de torneo—
 * se usa ese, y el resultado sale marcado como `declared` para que la interfaz
 * no invente un marcador que nadie ha registrado.
 *
 * Los juegos siempre mandan sobre lo declarado: si alguien completa el
 * desglose después, el marcador pasa a contarse y `seriesResult` deja de
 * mirarse. Así no hay dos verdades.
 */
export function outcome(m: MatchFull): Outcome {
  if (m.games.length === 0) {
    const r = m.seriesResult;
    if (r === "a" || r === "b") return { ga: 0, gb: 0, ties: 0, winner: r, declared: true };
    if (r === "tie") return { ga: 0, gb: 0, ties: 0, winner: "tie", declared: true };
    return { ga: 0, gb: 0, ties: 0, winner: "tie", declared: false };
  }
  let ga = 0, gb = 0, ties = 0;
  for (const g of m.games) {
    if (g.winner === "a") ga++;
    else if (g.winner === "b") gb++;
    else ties++;
  }
  return { ga, gb, ties, winner: ga > gb ? "a" : gb > ga ? "b" : "tie", declared: false };
}

/**
 * Una partida cuenta cuando está cerrada y se sabe cómo acabó: o por sus
 * juegos, o porque el resultado está declarado. Los descansos BYE no son
 * partidas jugadas; la clasificación del suizo los virtualiza al calcularse.
 */
const esBye = (m: MatchFull) =>
  m.playerBId === null && /^\s*bye\s*$/i.test(m.opponentName ?? "");

export const isPlayed = (m: MatchFull) =>
  m.status === "done" && (m.games.length > 0 || m.seriesResult !== null) && !esBye(m);

/**
 * Una partida es "interna" cuando los dos jugadores están en la liga. Las que
 * se juegan contra alguien de fuera (playerBId nulo) cuentan para las
 * estadísticas de arquetipo y de metagame, pero no para el ranking ni para el
 * Elo: no habría contra quién compensar los puntos.
 */
export const isInternal = (m: MatchFull): boolean => m.playerBId !== null;

/**
 * v0.123 — Ganada o perdida porque alguien NO SE PRESENTÓ: sin juegos ni
 * mazos, con la nota «No presentado…» (ver `lib/causasDerrota.ts`, que no se
 * importa aquí: este módulo no importa nada). Cuenta para la clasificación,
 * no para el Elo.
 */
export const esNoPresentadoPartida = (m: Pick<MatchFull, "note">): boolean =>
  /^\s*no presentad[oa]\b/i.test(m.note ?? "");

export const sideOf = (m: MatchFull, playerId: string): Side | null =>
  m.playerAId === playerId ? "a" : m.playerBId === playerId ? "b" : null;
export const opponentOf = (m: MatchFull, playerId: string): string | null =>
  m.playerAId === playerId ? m.playerBId : m.playerBId === playerId ? m.playerAId : null;
export const deckOfIn = (m: MatchFull, playerId: string) =>
  m.playerAId === playerId ? m.deckAId : m.playerBId === playerId ? m.deckBId : null;

/**
 * v0.15.1 — El orden de un historial: lo más reciente arriba.
 *
 * Por fecha descendente y, el mismo día, por ronda descendente (R4, R3, R2,
 * R1). Antes se hacía `.reverse()` sobre el orden de la base, que con varias
 * partidas de la misma fecha no garantiza nada: salía R3, R2, R1, R4. Al
 * final, la de creación más reciente primero.
 */
export function porRecientes(
  a: Pick<MatchFull, "date" | "round" | "id"> & { createdAt?: Date | string | null },
  b: Pick<MatchFull, "date" | "round" | "id"> & { createdAt?: Date | string | null },
): number {
  return (b.date || "").localeCompare(a.date || "")
    || (b.round ?? 0) - (a.round ?? 0)
    || instante(b.createdAt) - instante(a.createdAt)
    || b.id.localeCompare(a.id);
}

function instante(v: Date | string | null | undefined): number {
  if (!v) return 0;
  const t = v instanceof Date ? v.getTime() : Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

function byDate(a: MatchFull, b: MatchFull) {
  return (a.date || "").localeCompare(b.date || "") || a.id.localeCompare(b.id);
}

/* ---------------------------------------------------------------- Elo ---- */

/**
 * Elo global de la liga, recalculado en orden cronológico sobre TODAS las
 * partidas jugadas. Se puntúa la serie completa, no cada juego: ganar 2-1
 * y ganar 2-0 valen lo mismo, igual que en los rankings oficiales.
 */
/* -------------------------------------------------------------------------
   v0.21 — Elo multievento.

   Antes solo contaban las partidas entre dos del grupo (liga y amistosos):
   las rondas de torneo no movían el Elo y la mayoría del grupo se quedaba
   en 1000. Ahora cuentan también las rondas de torneo, con un PESO según la
   importancia del evento, que multiplica la K:

     Liga interna 1 · League Challenge 1 · League Cup 1,25 · Regional y
     Special 1,5 · Internacional 1,75 · Mundial 2 · Online, tienda y otros
     0,75 · Amistoso 0,5 (solo si el ajuste de Elo los cuenta).

   Contra alguien de fuera no hay rating guardado: se toma como rival a uno
   de referencia con el Elo inicial de la liga (1000 por defecto) y solo se
   mueve el Elo de quien apuntó la ronda. Contra alguien del grupo
   (`opponentPlayerId`), se usa el Elo real del rival, pero igualmente solo se
   mueve el de quien la apuntó: el rival apunta su propia ronda y moverlo
   también contaría el mismo cruce dos veces.

   Los byes no cuentan (no hubo partida), ni las rondas sin resultado.
   ------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------
   v0.115 — Elo que premia los torneos, los buenos resultados y la constancia.

   El problema de antes (v0.21–v0.114): contra alguien de fuera el rival valía
   SIEMPRE 1000, así que el Elo de cada uno se estancaba donde su % de
   victorias era «lo esperado» contra un 1000 (~1070 con un 60 %), jugase 80
   rondas o 200. Un Regional o una racha online larga y buena apenas se notaban.

   Tres piezas nuevas:

   1. PESO (multiplica la K) y RIVAL DE REFERENCIA según el evento, con el
      rival más fuerte en el top cut:

        Evento        Peso   Rival   En top cut
        Online        0,5    1000    —
        Challenge     1      1000    —
        Tienda/otro   1      1000    —
        Cup           1,5    1100    1200
        Regional/SPE  2      1250    1400
        Internacional 2,5    1350    1500
        Mundial       3      1450    1600

   2. K PROVISIONAL: las primeras 20 partidas de cada jugador mueven el doble,
      para que quien llega encuentre su nivel en semanas y no en meses.

   3. BONUS POR RESULTADO, una vez por torneo y en su fecha, según el puesto
      (`BONUS_RESULTADO`). Lo online solo en torneos de 16 o más.

   v0.124 — el rival de referencia ya no se compara tal cual con tu Elo: la
   diferencia se recorta (ver ELO_DIF_FUERA), para que ganar y perder contra
   alguien de fuera pesen casi igual.

   Los bonus solo suman: el Elo del grupo sube con la actividad. Es a
   propósito (la constancia cuenta) y lo compensa la FORMA (`lib/forma.ts`),
   que baja con la inactividad. Las cifras viven aquí, con sus pruebas en
   `tests/eloV115.test.ts`: si con datos reales no convencen, se tocan aquí.
   ------------------------------------------------------------------------- */

export const ELO_PESOS: Record<string, number> = {
  league: 1,
  amistoso: 0.5,
  league_challenge: 1,
  league_cup: 1.5,
  regional: 2,
  special: 2,
  international: 2.5,
  worlds: 3,
  online: 0.5,
  store: 1,
  other: 1,
};

/** v0.115 — el rival de referencia de una ronda contra alguien de fuera. */
export const ELO_RIVAL: Record<string, { suizo: number; corte: number }> = {
  online: { suizo: 1000, corte: 1000 },
  league_challenge: { suizo: 1000, corte: 1000 },
  store: { suizo: 1000, corte: 1000 },
  other: { suizo: 1000, corte: 1000 },
  // v0.120 — la Cup baja un escalón (era 1100/1200) y los grandes suben: hay más nivel.
  league_cup: { suizo: 1050, corte: 1150 },
  regional: { suizo: 1300, corte: 1450 },
  special: { suizo: 1300, corte: 1450 },
  international: { suizo: 1400, corte: 1550 },
  worlds: { suizo: 1500, corte: 1650 },
};

/* v0.120 — Lo que se gana y lo que se pierde, por separado (multiplica la K):
   · Regional y superiores: las victorias valen más y las derrotas quitan
     menos — hay mucho nivel y perder ahí no dice tanto.
   · Cup: un escalón menos: las victorias algo menos y las derrotas algo más,
     sin castigar demasiado (un récord positivo sigue sumando).
   · Challenge, tienda y online: equilibrado. */
export const ELO_GANA_PIERDE: Record<string, { gana: number; pierde: number }> = {
  online: { gana: 1, pierde: 0.75 }, // v0.122: como entrenar; perder quita menos
  league_challenge: { gana: 1, pierde: 1 },
  store: { gana: 1, pierde: 1 },
  other: { gana: 1, pierde: 1 },
  league_cup: { gana: 1, pierde: 1 }, // v0.124: equilibrado, como la Challenge
  regional: { gana: 1.2, pierde: 0.6 },
  special: { gana: 1.2, pierde: 0.6 },
  international: { gana: 1.25, pierde: 0.55 },
  worlds: { gana: 1.3, pierde: 0.5 },
};

/* v0.124 — Contra alguien DE FUERA no se sabe su nivel, así que ganar y
   perder pesan casi igual. El rival de referencia del evento solo inclina la
   balanza: la diferencia con tu Elo se recorta a ±ELO_DIF_FUERA puntos (una
   expectativa del 45 al 55 %), y en el top cut el rival vale ELO_PLUS_CORTE más.

   El fallo que corrige (EL CASO DE LA CUP): con 1300 de Elo, el rival de una
   Cup valía 1050 fijo; una victoria daba ~6 puntos y una derrota quitaba ~32.
   Ahora da ~16 y quita ~20. Lo que da más y quita menos sigue siendo lo de
   ELO_GANA_PIERDE (Regionales y superiores) y los bonus por puesto. */
export const ELO_DIF_FUERA = 35;
export const ELO_PLUS_CORTE = 50;

/** v0.124 — la diferencia de Elo (rival − tú) que se usa contra un rival de fuera. */
export function difRivalFuera(referencia: number, propio: number, corte: boolean): number {
  const dif = Math.max(-ELO_DIF_FUERA, Math.min(ELO_DIF_FUERA, referencia - propio));
  return dif + (corte ? ELO_PLUS_CORTE : 0);
}

/* v0.120 — Bonus por pasar al DÍA 2 (o, si no lo hay o no se pasó, por
   acabar con récord positivo) en los eventos de dos fases y en las Cups. */
export const BONUS_DIA_DOS: Record<string, { diaDos: number; positivo: number }> = {
  league_cup: { diaDos: 0, positivo: 10 },
  regional: { diaDos: 60, positivo: 25 },
  special: { diaDos: 60, positivo: 25 },
  international: { diaDos: 80, positivo: 30 },
  worlds: { diaDos: 100, positivo: 40 },
};

/** v0.115 — bonus por puesto: [puesto máximo, puntos], de mejor a peor. */
export const BONUS_RESULTADO: Record<string, Array<[number, number]>> = {
  online: [[1, 20], [4, 10], [8, 6]], // v0.122: un gran resultado online vale como una Challenge
  league_challenge: [[1, 20], [4, 10]],
  store: [[1, 20], [4, 10]],
  other: [[1, 20], [4, 10]],
  league_cup: [[1, 60], [4, 40], [8, 25]], // v0.120: el top cut de una Cup, muy bueno
  regional: [[1, 150], [8, 90], [32, 60], [128, 35], [256, 20]],
  special: [[1, 150], [8, 90], [32, 60], [128, 35], [256, 20]],
  international: [[1, 200], [8, 120], [32, 80], [128, 45], [256, 25]],
  worlds: [[1, 300], [8, 180], [32, 120], [128, 70], [256, 40]],
};

/** Partidas con K doble al empezar. */
export const ELO_PROVISIONAL = 20;
/** Lo online solo da bonus con al menos este número de jugadores. */
export const ONLINE_MIN_BONUS = 16;

/** v0.115 — la clave de evento de un torneo (online manda sobre el tipo). */
export function claveEvento(tour?: { kind: string; scope?: string | null }): string {
  if (!tour) return "other";
  if (tour.scope === "online" || tour.kind === "online") return "online";
  if (tour.kind === "pokemon_challenge") return "league_challenge";
  if (tour.kind === "pokemon_cup") return "league_cup";
  return ELO_PESOS[tour.kind] != null && tour.kind !== "league" && tour.kind !== "amistoso" ? tour.kind : "other";
}

/** El peso de una partida según dónde se jugó. */
export function pesoElo(m: Pick<MatchFull, "competitionId" | "tournamentId">, tour?: { kind: string; scope?: string | null }): number {
  if (m.tournamentId) return ELO_PESOS[claveEvento(tour)] ?? ELO_PESOS.other;
  return m.competitionId ? ELO_PESOS.league : ELO_PESOS.amistoso;
}

/** v0.115 — el Elo del rival de fuera, según el evento y la fase de la ronda. */
export function rivalReferencia(tour: { kind: string; scope?: string | null } | undefined, corte: boolean): number {
  const r = ELO_RIVAL[claveEvento(tour)] ?? ELO_RIVAL.other;
  return corte ? r.corte : r.suizo;
}

/** v0.115 — el bonus de un puesto. 0 si no llega a ningún tramo. */
export function bonoResultado(
  tour: { kind: string; scope?: string | null; playerCount?: number | null } | undefined,
  placement: number | null | undefined,
): number {
  if (placement == null || placement < 1) return 0;
  const clave = claveEvento(tour);
  if (clave === "online" && (tour?.playerCount ?? 0) < ONLINE_MIN_BONUS) return 0;
  for (const [hasta, puntos] of BONUS_RESULTADO[clave] ?? []) if (placement <= hasta) return puntos;
  return 0;
}

/** v0.120 — El bonus total de un resultado: puesto + día 2 (o récord positivo). */
export function bonoTorneo(
  tour: { kind: string; scope?: string | null; playerCount?: number | null } | undefined,
  r: { placement: number | null | undefined; diaDos?: boolean | null; positivo?: boolean | null },
): number {
  const extra = BONUS_DIA_DOS[claveEvento(tour)];
  const porFase = !extra ? 0 : r.diaDos ? extra.diaDos : r.positivo ? extra.positivo : 0;
  return bonoResultado(tour, r.placement) + porFase;
}

/** Lo que `eloTable` necesita saber de cada torneo. */
export type TorneoElo = {
  kind: string;
  scope?: string | null;
  /** Rondas de suizo: una ronda con número mayor es del top cut. Nulo = no se sabe. */
  suizo?: number | null;
  playerCount?: number | null;
  /** Fecha del bonus (fin del torneo). Sin ella, no hay bonus. */
  fecha?: string | null;
  /** Puesto de cada jugador del grupo (y, v0.120, si pasó al día 2 o acabó en positivo). */
  puestos?: Array<{ playerId: string; placement: number | null; diaDos?: boolean | null; positivo?: boolean | null }>;
};

export function eloTable(
  allMatches: MatchFull[],
  players: PublicPlayer[],
  cfg: Pick<Settings, "eloStart" | "eloK"> & {
    eloScope?: string | null;
    /** ISO. Las partidas anteriores a este día no cuentan. */
    eloSince?: string | null;
  } = DEFAULT_SETTINGS,
  /** Tipo, modalidad, suizo y puestos de cada torneo (peso, rival y bonus). */
  torneos: Map<string, TorneoElo> = new Map(),
) {
  const rating: Record<string, number> = {};
  const history: Record<string, { date: string; value: number; i?: number; matchId?: string; delta?: number; tournamentId?: string; bonus?: boolean }[]> = {};
  /** v0.115 — fechas de las partidas que movieron el Elo de cada uno (para la Forma). */
  const actividad: Record<string, string[]> = {};
  const jugadas: Record<string, number> = {};
  const touch = (id: string) => {
    if (rating[id] == null) {
      rating[id] = cfg.eloStart;
      history[id] = [{ date: "", value: cfg.eloStart }];
      actividad[id] = [];
      jugadas[id] = 0;
    }
  };
  for (const p of players) touch(p.id);
  const kDe = (id: string, base: number) => base * ((jugadas[id] ?? 0) < ELO_PROVISIONAL ? 2 : 1);

  const scope = asEloScope(cfg.eloScope);
  const desde = cfg.eloSince || null;

  const elegibles = allMatches
    .filter(isPlayed)
    // v0.21: entre dos del grupo, o rondas de torneo (contra quien sea).
    .filter((m) => isInternal(m) || (m.tournamentId != null && !esBye(m)))
    .filter((m) => !esNoPresentadoPartida(m)) // v0.123: un no presentado no mueve el Elo
    .filter((m) => countsForElo(m, scope))
    /* La fecha de corte. Es lo que hace de «reset»: no se borra ninguna
       partida, simplemente se empieza a contar desde aquí. Quitar la fecha
       devuelve el Elo de antes tal cual, porque nunca se perdió nada. */
    .filter((m) => !desde || m.date >= desde)
    .sort(byDate);

  /* v0.115 — los bonus de torneo, como «sucesos» en su fecha, después de las
     partidas de ese día. Los torneos siempre cuentan para el Elo (en los
     tres ámbitos), así que no miran `scope`; sí la fecha de corte. */
  type Suceso = { fecha: string; orden: number; m?: MatchFull; bonus?: { playerId: string; puntos: number; tournamentId: string } };
  const sucesos: Suceso[] = elegibles.map((m, i) => ({ fecha: m.date, orden: i, m }));
  let extra = elegibles.length;
  for (const [tournamentId, t] of torneos) {
    if (!t.fecha || !t.puestos?.length || (desde && t.fecha < desde)) continue;
    for (const r of t.puestos) {
      const puntos = bonoTorneo(t, r);
      if (puntos > 0) sucesos.push({ fecha: t.fecha, orden: extra++, bonus: { playerId: r.playerId, puntos, tournamentId } });
    }
  }
  sucesos.sort((a, b) => a.fecha.localeCompare(b.fecha)
    || (a.m ? 0 : 1) - (b.m ? 0 : 1) || a.orden - b.orden);

  // v0.24: nº de orden de cada suceso que mueve el Elo (eje X de la gráfica).
  let orden = 0;
  for (const su of sucesos) {
    if (su.bonus) {
      const { playerId, puntos, tournamentId } = su.bonus;
      if (rating[playerId] == null) continue; // alguien que ya no está en la liga
      orden++;
      rating[playerId] += puntos;
      history[playerId].push({ date: su.fecha, value: rating[playerId], i: orden, delta: puntos, tournamentId, bonus: true });
      continue;
    }
    const m = su.m!;
    const o = outcome(m);
    // Una ronda sin juegos ni resultado declarado no es un empate: no se jugó.
    if (!m.games.length && !o.declared) continue;
    orden++;
    const scoreA = o.winner === "a" ? 1 : o.winner === "b" ? 0 : 0.5;
    const tour = m.tournamentId ? torneos.get(m.tournamentId) : undefined;
    const k = cfg.eloK * pesoElo(m, tour);
    touch(m.playerAId);

    if (m.playerBId) {
      // Partida interna: suma cero, salvo la K provisional de quien empieza
      // (cada lado se mueve con su K; con los dos ya asentados, suma cero).
      touch(m.playerBId);
      const expectedA = 1 / (1 + Math.pow(10, (rating[m.playerBId] - rating[m.playerAId]) / 400));
      const dA = kDe(m.playerAId, k) * (scoreA - expectedA);
      const dB = -kDe(m.playerBId, k) * (scoreA - expectedA);
      rating[m.playerAId] += dA;
      rating[m.playerBId] += dB;
      jugadas[m.playerAId]++; jugadas[m.playerBId]++;
      actividad[m.playerAId].push(m.date); actividad[m.playerBId].push(m.date);
      history[m.playerAId].push({ date: m.date, value: rating[m.playerAId], i: orden, matchId: m.id, delta: dA });
      history[m.playerBId].push({ date: m.date, value: rating[m.playerBId], i: orden, matchId: m.id, delta: dB });
    } else {
      // Ronda de torneo: solo se mueve quien la apuntó. Rival del grupo: su
      // Elo real; de fuera: el de referencia del evento y la fase (v0.115).
      const corte = tour?.suizo != null && tour.suizo > 0 && m.round > tour.suizo;
      /* v0.122 — online, el rival de fuera vale lo que TÚ: contra un 1000 fijo,
         con más de 1000 cada derrota quitaba mucho más de lo que daba cada
         victoria y jugar mucho online hundía el Elo. Así ganar y perder pesan
         igual (y perder, además, ×0,75): jugar online es entrenar y mantiene
         la forma, y con un récord decente suma poco a poco. */
      const esOnline = claveEvento(tour) === "online";
      /* v0.124 — y en lo presencial, lo mismo con un matiz: el rival de
         referencia del evento inclina la balanza, pero poco (ver ELO_DIF_FUERA). */
      const propio = rating[m.playerAId];
      const dif = m.opponentPlayerId && rating[m.opponentPlayerId] != null
        ? rating[m.opponentPlayerId] - propio
        : difRivalFuera(esOnline ? propio : rivalReferencia(tour, false), propio, corte);
      const expectedA = 1 / (1 + Math.pow(10, dif / 400));
      // v0.120 — ganar y perder pesan distinto según el evento (ver ELO_GANA_PIERDE).
      const gp = ELO_GANA_PIERDE[claveEvento(tour)] ?? ELO_GANA_PIERDE.other;
      const bruto = scoreA - expectedA;
      const delta = kDe(m.playerAId, k) * bruto * (bruto >= 0 ? gp.gana : gp.pierde);
      rating[m.playerAId] += delta;
      jugadas[m.playerAId]++;
      actividad[m.playerAId].push(m.date);
      history[m.playerAId].push({ date: m.date, value: rating[m.playerAId], i: orden, matchId: m.id, delta });
    }
  }
  const rounded: Record<string, number> = {};
  for (const k of Object.keys(rating)) rounded[k] = Math.round(rating[k]);
  return { rating: rounded, history, actividad, jugadas };
}

/* -------------------------------------------------------- Clasificación -- */

/**
 * Clasificación sobre un subconjunto de partidas.
 *
 * La resistencia sigue la regla de Play! Pokémon: media del porcentaje de
 * victorias de tus rivales, con un suelo del 25% por rival.
 */
export function standings(
  matches: MatchFull[],
  playerIds: string[],
  elo: Record<string, number> = {},
  cfg: Pick<Settings, "ptsWin" | "ptsTie" | "ptsLoss" | "eloStart"> = { ...DEFAULT_SETTINGS },
): StandingRow[] {
  /* v0.123 — en una LIGA, el BYE de quien descansa por ser impares cuenta como
     victoria: se juega contra un rival ficticio que no está en la tabla (el
     mismo truco que el Cinturón, `incluirDescansosEnClasificacion`). */
  const played = matches
    .map((m) => (m.competitionId && esBye(m) ? { ...m, playerBId: "__bye__" } : m))
    .filter(isPlayed).filter(isInternal).sort(byDate);
  const table = new Map<string, StandingRow & { opponents: string[]; seq: ("w" | "l" | "d")[]; archs: Set<string> }>();
  for (const id of playerIds) {
    table.set(id, {
      playerId: id, played: 0, wins: 0, ties: 0, losses: 0, gameWins: 0, gameLosses: 0,
      points: 0, winRate: null, gameWinRate: null, diff: 0, resistance: null,
      streak: { kind: "-", n: 0 }, elo: elo[id] ?? cfg.eloStart,
      opponents: [], seq: [], archs: new Set<string>(),
    });
  }

  for (const m of played) {
    const o = outcome(m);
    const sides: Array<[Side, string, number, number]> = [
      ["a", m.playerAId, o.ga, o.gb],
      ["b", m.playerBId as string, o.gb, o.ga],
    ];
    for (const [side, pid, gf, ga] of sides) {
      const row = table.get(pid);
      if (!row) continue;
      row.played++;
      row.gameWins += gf;
      row.gameLosses += ga;
      if (o.winner === "tie") { row.ties++; row.seq.push("d"); }
      else if (o.winner === side) { row.wins++; row.seq.push("w"); }
      else { row.losses++; row.seq.push("l"); }
      const opp = opponentOf(m, pid);
      if (opp) row.opponents.push(opp);
    }
  }

  const rows = [...table.values()];
  for (const r of rows) {
    r.points = r.wins * cfg.ptsWin + r.ties * cfg.ptsTie + r.losses * cfg.ptsLoss;
    r.winRate = r.played ? (r.wins + r.ties * 0.5) / r.played : null;
    r.gameWinRate = r.gameWins + r.gameLosses ? r.gameWins / (r.gameWins + r.gameLosses) : null;
    r.diff = r.gameWins - r.gameLosses;
    r.streak = streakOf(r.seq);
  }

  const floorWp = new Map<string, number>();
  for (const r of rows) {
    if (r.played) floorWp.set(r.playerId, Math.max(0.25, (r.wins + r.ties * 0.5) / r.played));
  }
  for (const r of rows) {
    const vals = r.opponents.map((o) => floorWp.get(o)).filter((v): v is number => v != null);
    r.resistance = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }

  rows.sort(
    (x, y) =>
      y.points - x.points ||
      (y.winRate ?? 0) - (x.winRate ?? 0) ||
      (y.resistance ?? 0) - (x.resistance ?? 0) ||
      y.diff - x.diff ||
      y.elo - x.elo,
  );
  return rows;
}

function streakOf(seq: ("w" | "l" | "d")[]): StandingRow["streak"] {
  if (!seq.length) return { kind: "-", n: 0 };
  const kind = seq[seq.length - 1];
  let n = 0;
  for (let i = seq.length - 1; i >= 0 && seq[i] === kind; i--) n++;
  return { kind, n };
}

export function longestWinStreak(matches: MatchFull[], playerId: string) {
  let best = 0, cur = 0;
  for (const m of matches.filter(isPlayed).sort(byDate)) {
    const side = sideOf(m, playerId);
    if (!side) continue;
    const o = outcome(m);
    if (o.winner === side) { cur++; best = Math.max(best, cur); }
    else if (o.winner !== "tie") cur = 0;
  }
  return best;
}

export type PlayerRecord = {
  played: number; wins: number; ties: number; losses: number;
  gameWins: number; gameLosses: number;
  winRate: number | null;
};

/**
 * El balance personal de alguien sobre las partidas que se le pasen.
 *
 * Existe aparte de `standings` porque responde a otra pregunta. La
 * clasificación es de la liga y deja fuera a los rivales de fuera —no habría
 * contra quién repartir los puntos ni el Elo—, pero cuando lo que miras es tu
 * propio perfil esas partidas son tan tuyas como las demás: las rondas de un
 * Challenge de tienda son media temporada. Así que aquí cuenta todo, y por eso
 * el filtro de ámbito del perfil puede pasarle el subconjunto que quiera.
 *
 * El empate vale media victoria, igual que en la clasificación y que en
 * Play! Pokémon, para que el porcentaje del perfil y el del ranking no digan
 * cosas distintas del mismo jugador.
 */
export function playerRecord(matches: MatchFull[], playerId: string): PlayerRecord {
  let wins = 0, ties = 0, losses = 0, gameWins = 0, gameLosses = 0;
  for (const m of matches.filter(isPlayed)) {
    const side = sideOf(m, playerId);
    if (!side) continue;
    const o = outcome(m);
    gameWins += side === "a" ? o.ga : o.gb;
    gameLosses += side === "a" ? o.gb : o.ga;
    if (o.winner === "tie") ties++;
    else if (o.winner === side) wins++;
    else losses++;
  }
  const played = wins + ties + losses;
  return {
    played, wins, ties, losses, gameWins, gameLosses,
    winRate: played ? (wins + ties * 0.5) / played : null,
  };
}

/* ----------------------------------------------------------- Arquetipos -- */


/**
 * El arquetipo de cada lado de una partida, resolviendo también a los rivales
 * de fuera de la liga —que no tienen mazo registrado, solo un arquetipo
 * anotado a mano. Es lo que permite que las partidas contra gente de fuera
 * alimenten la matriz de emparejamientos, que es justo donde más falta hacen
 * los datos.
 */
export function archetypesOfMatch(
  m: MatchFull,
  index: Map<string, Archetype | undefined>,
  archById?: Map<string, Archetype>,
): { a: Archetype | undefined; b: Archetype | undefined } {
  // El mazo con lista manda; sin él, se cae al arquetipo suelto que se haya
  // anotado. Mismo patrón en los dos lados: `archetypeAId` es al jugador lo
  // que `opponentArchetypeId` ya era al rival de fuera de la liga.
  let a = m.deckAId ? index.get(m.deckAId) : undefined;
  if (!a && m.archetypeAId) a = archById?.get(m.archetypeAId);
  let b = m.deckBId ? index.get(m.deckBId) : undefined;
  // v0.24: también para un rival del grupo que se apuntó solo con arquetipo.
  if (!b && m.opponentArchetypeId) b = archById?.get(m.opponentArchetypeId);

  /* v0.43 — si la SERIE no tiene mazo, se saca de sus JUEGOS.

     Desde el commit «V0.25.3» (9 de octubre) el formulario de partida dejó de
     pintar el selector de mazo de la serie, así que toda partida registrada
     desde entonces llegaba con el mazo solo en cada juego. Esta función solo
     miraba la serie, y esas partidas eran invisibles para «Mazos más
     jugados», el %V por arquetipo y el filtro de Resultados. Solo la matriz
     las veía, porque desde la v0.25 cuenta juego a juego.

     Con este respaldo vuelven a contar todas, sin migrar nada: el dato ya
     estaba guardado, solo no se leía. */
  if (!a) {
    const id = arquetipoPorJuegos(m.games, "a");
    if (id) a = archById?.get(id);
  }
  if (!b) {
    const id = arquetipoPorJuegos(m.games, "b");
    if (id) b = archById?.get(id);
  }
  return { a, b };
}

/**
 * El arquetipo con el que un lado jugó la serie, deducido de sus juegos.
 *
 * El más repetido. A igualdad, el del juego más temprano: en un 1-1 con dos
 * mazos distintos, el del juego 1 es con el que empezó la serie, que es la
 * mejor respuesta a «¿con qué jugó?» que dan los datos.
 *
 * `null` si ningún juego lo apuntó. Nunca se inventa.
 */
export function arquetipoPorJuegos(
  games: ReadonlyArray<{ number: number; archetypeAId?: string | null; archetypeBId?: string | null }>,
  lado: "a" | "b",
): string | null {
  const cuenta = new Map<string, { n: number; primero: number }>();
  for (const g of games) {
    const id = lado === "a" ? g.archetypeAId : g.archetypeBId;
    if (!id) continue;
    const c = cuenta.get(id);
    if (c) { c.n++; c.primero = Math.min(c.primero, g.number); }
    else cuenta.set(id, { n: 1, primero: g.number });
  }
  let mejor: string | null = null;
  let mejorC = { n: 0, primero: Infinity };
  for (const [id, c] of cuenta) {
    if (c.n > mejorC.n || (c.n === mejorC.n && c.primero < mejorC.primero)) {
      mejor = id; mejorC = c;
    }
  }
  return mejor;
}

export type ArchRow = {
  archetypeId: string;
  archetype: Archetype | undefined;
  played: number; wins: number; ties: number; losses: number;
  gameWins: number; gameLosses: number;
    firstPlayed: number; firstWins: number;
    secondPlayed: number; secondWins: number;
  winRate: number | null;
};

/** Índice deckId -> arquetipo, para no buscar en bucle. */
export function deckArchetypeIndex(decks: Deck[], archetypes: Archetype[]) {
  const byArch = new Map(archetypes.map((a) => [a.id, a]));
  const index = new Map<string, Archetype | undefined>();
  for (const d of decks) index.set(d.id, byArch.get(d.archetypeId));
  return index;
}

export function archetypeStats(
  matches: MatchFull[],
  index: Map<string, Archetype | undefined>,
  onlyPlayerId?: string,
  archById?: Map<string, Archetype>,
): ArchRow[] {
  const table = new Map<string, ArchRow>();
  const touch = (a: Archetype) => {
    let r = table.get(a.id);
    if (!r) {
      r = { archetypeId: a.id, archetype: a, played: 0, wins: 0, ties: 0, losses: 0, gameWins: 0, gameLosses: 0, winRate: null, firstPlayed: 0, firstWins: 0, secondPlayed: 0, secondWins: 0 };
      table.set(a.id, r);
    }
    return r;
  };

  /* v0.60 — POR JUEGOS (decisión de Ibai): cada juego suma al mazo con el que
     se jugó —el suyo si lo tiene guardado, el de la serie si no—. Antes la
     serie entera iba al mazo de la serie, y en la liga con «mazo distinto en
     cada juego» un 1-2 con Dragapult en el juego 1 y Dhelmise en el 3 se le
     apuntaba entero a uno solo. Ahora `played`, `wins`, `losses` y `ties` son
     JUEGOS, y el % es de juegos. Una partida sin juegos (un empate por tiempo
     apuntado en modo rápido, un resultado declarado) cuenta como una unidad:
     no hay juegos que repartir. */
  for (const m of matches.filter(isPlayed)) {
    const { a: archA, b: archB } = archetypesOfMatch(m, index, archById);
    const juegos = (m.games ?? []) as Array<{ winner: string; archetypeAId?: string | null; archetypeBId?: string | null }>;
    const unidades: Array<{ winner: string; archA?: Archetype; archB?: Archetype }> = juegos.length
      ? juegos.map((g) => ({
          winner: g.winner,
          archA: (g.archetypeAId && archById?.get(g.archetypeAId)) || archA,
          archB: (g.archetypeBId && archById?.get(g.archetypeBId)) || archB,
        }))
      : [{ winner: outcome(m).winner, archA, archB }];
    for (const u of unidades) {
      for (const [side, pid, arch] of [["a", m.playerAId, u.archA], ["b", m.playerBId, u.archB]] as const) {
        if (!arch) continue;
        // Al filtrar por jugador, el lado del rival de fuera no cuenta como suyo.
        if (onlyPlayerId && pid !== onlyPlayerId) continue;
        const r = touch(arch);
        r.played++;
        if (u.winner === "tie") r.ties++;
        else if (u.winner === side) { r.wins++; r.gameWins++; }
        else { r.losses++; r.gameLosses++; }
      }
    }
  }

  const rows = [...table.values()];
  for (const r of rows) r.winRate = r.played ? (r.wins + r.ties * 0.5) / r.played : null;
  return rows.sort((x, y) => y.played - x.played || (y.winRate ?? 0) - (x.winRate ?? 0));
}

/* ------------------------------------------- Matriz de emparejamientos --- */

export type Matrix = {
  ids: string[];
  cell: (rowId: string, colId: string) => { n: number; winRate: number; wins: number } | null;
};

export function matchupMatrix(
  matches: MatchFull[],
  index: Map<string, Archetype | undefined>,
  minGames = 1,
  archById?: Map<string, Archetype>,
  archetypeIdOf: (id: string) => string = (id) => id,
  /** v0.143 — cruces de fuera de `matches` (las partidas del PTCG Live): arquetipo propio, rival y resultado. Cuentan en las dos direcciones. */
  extra: ReadonlyArray<{ a: string; b: string; r: "w" | "l" | "d" }> = [],
): Matrix {
  const m = new Map<string, Map<string, { n: number; w: number; d: number }>>();
  const add = (x: string, y: string, r: "w" | "l" | "d") => {
    x = archetypeIdOf(x);
    y = archetypeIdOf(y);
    if (!m.has(x)) m.set(x, new Map());
    const row = m.get(x)!;
    const c = row.get(y) ?? { n: 0, w: 0, d: 0 };
    c.n++;
    if (r === "w") c.w++;
    else if (r === "d") c.d++;
    row.set(y, c);
  };
  for (const match of matches.filter(isPlayed)) {
    const { a: A, b: B } = archetypesOfMatch(match, index, archById);
    /* v0.25 — si los juegos llevan su propio mazo, la matriz cuenta JUEGO a
       juego (cada juego, con los arquetipos que se usaron en él; si a un lado
       le falta, el de la serie). Es lo fiel cuando en una serie se cambia de
       mazo. Sin mazos por juego, se cuenta la serie como siempre. */
    const g = (match.games ?? []) as Array<{ winner: string; archetypeAId?: string | null; archetypeBId?: string | null }>;
    if (g.some((x) => x.archetypeAId || x.archetypeBId)) {
      for (const juego of g) {
        const ja = (juego.archetypeAId && archById?.get(juego.archetypeAId)) || A;
        const jb = (juego.archetypeBId && archById?.get(juego.archetypeBId)) || B;
        if (!ja || !jb) continue;
        if (juego.winner === "tie") { add(ja.id, jb.id, "d"); add(jb.id, ja.id, "d"); }
        else if (juego.winner === "a") { add(ja.id, jb.id, "w"); add(jb.id, ja.id, "l"); }
        else if (juego.winner === "b") { add(ja.id, jb.id, "l"); add(jb.id, ja.id, "w"); }
      }
      continue;
    }
    if (!A || !B) continue;
    const o = outcome(match);
    if (o.winner === "tie") { add(A.id, B.id, "d"); add(B.id, A.id, "d"); }
    else if (o.winner === "a") { add(A.id, B.id, "w"); add(B.id, A.id, "l"); }
    else { add(A.id, B.id, "l"); add(B.id, A.id, "w"); }
  }
  for (const x of extra) {
    if (!x.a || !x.b) continue;
    if (x.r === "d") { add(x.a, x.b, "d"); add(x.b, x.a, "d"); }
    else if (x.r === "w") { add(x.a, x.b, "w"); add(x.b, x.a, "l"); }
    else { add(x.a, x.b, "l"); add(x.b, x.a, "w"); }
  }
  const totals = new Map<string, number>();
  for (const [k, row] of m) {
    let n = 0;
    for (const c of row.values()) n += c.n;
    if (n >= minGames) totals.set(k, n);
  }
  const ids = [...totals.keys()].sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0));
  return {
    ids,
    cell: (x, y) => {
      const c = m.get(x)?.get(y);
      return c && c.n ? { n: c.n, wins: c.w, winRate: (c.w + c.d * 0.5) / c.n } : null;
    },
  };
}

/* ------------------------------------------------------ Otros cortes ----- */

/** Ventaja de empezar, a nivel de juego individual. */
export function firstTurnStats(matches: MatchFull[]) {
  let n = 0, wins = 0;
  for (const m of matches.filter(isPlayed)) {
    for (const g of m.games) {
      if (!g.first || !g.winner || g.winner === "tie") continue;
      n++;
      if (g.first === g.winner) wins++;
    }
  }
  return { n, winRate: n ? wins / n : null };
}

/**
 * Ventaja de empezar, a nivel de SERIE.
 *
 * La de arriba mira juego a juego, que es lo correcto para medir el turno 1
 * en sí. Esta mira rondas completas: «salí primero en la ronda, ¿la gané?».
 * Es la pregunta que se hace uno en un suizo, y es la única que se puede
 * responder con las rondas apuntadas en modo rápido, que no tienen desglose.
 */
export function firstTurnSeriesStats(matches: MatchFull[]) {
  let n = 0, wins = 0;
  for (const m of matches.filter(isPlayed)) {
    const first = m.games.find((g) => g.number === 1)?.first || m.firstTurn;
    if (first !== "a" && first !== "b") continue;
    const o = outcome(m);
    if (o.winner === "tie") continue;
    n++;
    if (o.winner === first) wins++;
  }
  return { n, winRate: n ? wins / n : null };
}

/** Cómo terminan las series: Bo3 2–0, Bo3 2–1, Bo5 3–2… */
export function seriesShapes(matches: MatchFull[]) {
  const t = new Map<string, number>();
  for (const m of matches.filter(isPlayed)) {
    if (m.bestOf < 2) continue;
    const o = outcome(m);
    // Sin desglose no hay forma de serie que contar: un 2–0 y un 2–1 son lo
    // mismo aquí, y meterlos como «0–0» ensuciaría el reparto.
    if (o.declared) continue;
    const hi = Math.max(o.ga, o.gb), lo = Math.min(o.ga, o.gb);
    const k = `Bo${m.bestOf} ${hi}–${lo}`;
    t.set(k, (t.get(k) ?? 0) + 1);
  }
  return [...t.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => ({ key: k, n }));
}

export function activityByMonth(matches: MatchFull[]) {
  const t = new Map<string, number>();
  for (const m of matches.filter(isPlayed)) {
    const k = (m.date || "").slice(0, 7);
    if (k) t.set(k, (t.get(k) ?? 0) + 1);
  }
  return [...t.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => ({ key: k, n }));
}

export type H2HRow = {
  opponentId: string; played: number; wins: number; ties: number; losses: number;
  gameWins: number; gameLosses: number;
    firstPlayed: number; firstWins: number;
    secondPlayed: number; secondWins: number; winRate: number | null;
};

export function headToHead(matches: MatchFull[], playerId: string): H2HRow[] {
  const t = new Map<string, H2HRow>();
  for (const m of matches.filter(isPlayed).filter(isInternal)) {
    const side = sideOf(m, playerId);
    if (!side) continue;
    const opp = opponentOf(m, playerId);
    if (!opp) continue; // rival de fuera de la liga: no hay enfrentamiento directo que llevar
    const o = outcome(m);
    const r = t.get(opp) ?? {
      opponentId: opp, played: 0, wins: 0, ties: 0, losses: 0, gameWins: 0, gameLosses: 0, winRate: null, firstPlayed: 0, firstWins: 0, secondPlayed: 0, secondWins: 0,
    };
    r.played++;
    r.gameWins += side === "a" ? o.ga : o.gb;
    r.gameLosses += side === "a" ? o.gb : o.ga;
    if (o.winner === "tie") r.ties++;
    else if (o.winner === side) r.wins++;
    else r.losses++;
    t.set(opp, r);
  }
  const rows = [...t.values()];
  for (const r of rows) r.winRate = r.played ? (r.wins + r.ties * 0.5) / r.played : null;
  return rows.sort((a, b) => b.played - a.played);
}

/** Cruces de arquetipo desde el punto de vista de un jugador concreto. */
export function playerMatchups(
  matches: MatchFull[],
  playerId: string,
  index: Map<string, Archetype | undefined>,
  minN = 2,
  archById?: Map<string, Archetype>,
) {
  const t = new Map<string, { mine: Archetype; theirs: Archetype; n: number; w: number; d: number; winRate: number }>();
  for (const m of matches.filter(isPlayed)) {
    const side = sideOf(m, playerId);
    if (!side) continue;
    const { a: archA, b: archB } = archetypesOfMatch(m, index, archById);
    const mine = side === "a" ? archA : archB;
    const theirs = side === "a" ? archB : archA;
    if (!mine || !theirs) continue;
    const key = `${mine.id}|${theirs.id}`;
    const o = outcome(m);
    const r = t.get(key) ?? { mine, theirs, n: 0, w: 0, d: 0, winRate: 0 };
    r.n++;
    if (o.winner === "tie") r.d++;
    else if (o.winner === side) r.w++;
    t.set(key, r);
  }
  const rows = [...t.values()].filter((r) => r.n >= minN);
  for (const r of rows) r.winRate = (r.w + r.d * 0.5) / r.n;
  return rows.sort((a, b) => b.winRate - a.winRate || b.n - a.n);
}

/* ------------------------------------------------------ Emparejamientos -- */

/**
 * Genera los cruces de la siguiente ronda.
 * - liga: los enfrentamientos que aún no se han jugado
 * - suizo: se ordena por clasificación y se empareja de arriba abajo,
 *   saltando los cruces repetidos mientras sea posible
 * - eliminatoria: 1º contra último, 2º contra penúltimo
 */
export function pairRound(
  kind: string,
  playerIds: string[],
  playedMatches: MatchFull[],
  elo: Record<string, number> = {},
  /* Anotado y no inferido del valor por defecto: `pairRound` solo se lo pasa
     a `standings`, así que lo que necesita son estos cuatro campos y nada
     más. Sin la anotación, TypeScript deducía el tipo del objeto por defecto
     —con todos sus campos y sus tipos literales— y pasarle `snap.config`
     dejaba de compilar. */
  cfg: Pick<Settings, "ptsWin" | "ptsTie" | "ptsLoss" | "eloStart"> = DEFAULT_SETTINGS,
) {
  /* v0.44 — cuentan TODOS los cruces que ya existen, jugados o pendientes.

     Antes solo contaban los jugados (`filter(isPlayed)`), así que una jornada
     creada y sin jugar era invisible para el generador, y la siguiente
     proponía exactamente los mismos cruces: la J3 repetía la J2 entera. Un
     cruce pendiente ya está decidido; repetirlo es repetirlo. */
  const seen = new Set<string>();
  for (const m of playedMatches) {
    if (!m.playerBId) continue; // rival de fuera: no es un cruce de la liga
    seen.add(`${m.playerAId}|${m.playerBId}`);
    seen.add(`${m.playerBId}|${m.playerAId}`);
  }

  let order = [...playerIds];
  if (kind === "swiss" || kind === "bracket") {
    order = standings(playedMatches, playerIds, elo, cfg).map((r) => r.playerId);
  }
  if (kind === "bracket") {
    const seeded = [...order];
    order = [];
    for (let i = 0, j = seeded.length - 1; i < j; i++, j--) order.push(seeded[i], seeded[j]);
    if (seeded.length % 2) order.push(seeded[Math.floor(seeded.length / 2)]);
  }

  /* v0.44 — emparejar SIN repetir, siempre que se pueda.

     El algoritmo de antes era voraz: cogía al primero, le buscaba un rival
     libre y seguía; si se atascaba, caía en `k = 0` y repetía a propósito.
     Medido con doce jugadores: repetía DESDE LA JORNADA 4, y en una liga
     completa de 11 jornadas acumulaba 16 cruces repetidos, aunque existe una
     combinación sin ninguno. Una elección temprana dejaba sin salida a los
     últimos. (La prueba `tests/jornadas.test.ts` exige las 11 sin repetir.)

     Ahora se busca con vuelta atrás: si una elección deja a alguien sin rival
     libre, se deshace y se prueba la siguiente. Respeta el orden de
     preferencia (en el suizo, emparejar a los de récord parecido), así que
     el resultado es el mismo que antes cuando antes no había conflicto.

     Solo si NO existe ninguna jornada sin repeticiones (todos han jugado ya
     contra todos: empieza la segunda vuelta) se cae al método de antes, y la
     función dice cuántos cruces repite para que la pantalla lo avise. */
  const sinRepetir = emparejarSinRepetir(order, seen);
  if (sinRepetir) return { ...sinRepetir, repetidos: 0 };

  const pool = [...order];
  const pairs: Array<[string, string]> = [];
  let repetidos = 0;
  while (pool.length > 1) {
    const a = pool.shift()!;
    let k = pool.findIndex((b) => !seen.has(`${a}|${b}`));
    if (k < 0) { k = 0; repetidos++; }
    pairs.push([a, pool[k]]);
    pool.splice(k, 1);
  }
  return { pairs, bye: pool[0] ?? null, repetidos };
}

/** Tope de pasos de la búsqueda. Con 12 jugadores el peor caso son ~10.000;
    con 20, cientos de millones. El tope evita que una liga grande sin
    combinación posible deje la pantalla colgada: si se alcanza, se rinde y
    `pairRound` cae al método voraz, que siempre devuelve algo. */
const TOPE_BUSQUEDA = 200_000;

/**
 * Busca una jornada completa en la que nadie repita rival.
 *
 * Con número impar, alguien descansa: se prueba primero el ÚLTIMO del orden
 * (el de peor clasificación en el suizo, el mismo criterio que antes) y se
 * sube si con él no hay solución.
 *
 * `null` si no existe, o si la búsqueda supera el tope.
 */
export function emparejarSinRepetir(
  order: readonly string[],
  seen: ReadonlySet<string>,
): { pairs: Array<[string, string]>; bye: string | null } | null {
  let pasos = 0;

  const buscar = (pool: string[]): Array<[string, string]> | null => {
    if (++pasos > TOPE_BUSQUEDA) return null;
    if (pool.length === 0) return [];
    const [a, ...resto] = pool;
    for (let k = 0; k < resto.length; k++) {
      const b = resto[k];
      if (seen.has(`${a}|${b}`)) continue;
      const sub = buscar([...resto.slice(0, k), ...resto.slice(k + 1)]);
      if (sub) return [[a, b], ...sub];
      if (pasos > TOPE_BUSQUEDA) return null;
    }
    return null;
  };

  if (order.length % 2 === 0) {
    const pairs = buscar([...order]);
    return pairs ? { pairs, bye: null } : null;
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const pairs = buscar(order.filter((_, j) => j !== i));
    if (pairs) return { pairs, bye: order[i] };
    if (pasos > TOPE_BUSQUEDA) return null;
  }
  return null;
}


/* ==================================== rondas de torneo ====

   Un Challenge o una Cup son suizos de varias rondas, y lo que interesa es ir
   apuntándolas sobre la marcha: rival, mazo del rival, si has salido primero
   o segundo, y si ganaste, empataste o perdiste.

   Decisión de diseño: **no hay tabla de rondas**. Una ronda es una fila de
   `matches` con `tournamentId` puesto, `round` con el número y `playerBId`
   nulo (el rival es de fuera). Los juegos, si se desglosan, van en `games`
   como en cualquier otra partida.

   El motivo es que así no hay una sola línea de estadística nueva que
   escribir: la matriz de emparejamientos, el %V por arquetipo y la ventaja de
   empezar ya leen de `matches` + `games`, y el ranking y el Elo ya ignoran las
   partidas con `playerBId` nulo. Una tabla aparte habría obligado a duplicar
   los seis cálculos y a mantenerlos sincronizados para siempre.

   Y esto vive aquí, en el motor de estadísticas, y no en un módulo aparte
   porque necesita `outcome()`: un fichero suelto tendría que importarlo, y
   para que las pruebas de `node --experimental-strip-types` lo cargaran haría
   falta escribir la extensión `.ts` en el import. Ningún otro fichero de
   `src/` lo hace, y no quería ser el primero con algo que no puedo compilar
   aquí.
   ========================================================================= */

/** Lo que se ve de una ronda ya registrada. */
export type RoundView = {
  match: MatchFull;
  round: number;
  /** Desde el punto de vista del jugador, que siempre es el lado "a". */
  result: "w" | "l" | "d" | null;
  /** true si el resultado se apuntó sin desglosar los juegos. */
  declared: boolean;
  ga: number;
  gb: number;
  /** ¿Salí yo primero en el primer juego? null si no se apuntó. */
  firstGameOne: boolean | null;
};

/** El resultado de una ronda, mirándolo desde el lado "a". */
export function roundResult(m: MatchFull): "w" | "l" | "d" | null {
  const hasGames = m.games.length > 0;
  if (!hasGames && !m.seriesResult) return null;
  const o = outcome(m);
  if (!hasGames) {
    return o.winner === "a" ? "w" : o.winner === "b" ? "l" : "d";
  }
  // Con juegos, una serie sin mayoría todavía puede estar a medias: un 1–1 en
  // un Bo3 no es un empate hasta que se declara. El registro rápido lo marca
  // guardando `seriesResult`; si no está, la ronda sigue abierta.
  const need = Math.floor(m.bestOf / 2) + 1;
  if (o.ga >= need) return "w";
  if (o.gb >= need) return "l";
  if (m.seriesResult === "a") return "w";
  if (m.seriesResult === "b") return "l";
  if (m.seriesResult === "tie") return "d";
  if (m.games.length >= m.bestOf) {
    return o.ga > o.gb ? "w" : o.gb > o.ga ? "l" : "d";
  }
  return null;
}

export function toRoundView(m: MatchFull): RoundView {
  const o = outcome(m);
  const g1 = m.games.find((g) => g.number === 1);
  return {
    match: m,
    round: m.round,
    result: roundResult(m),
    declared: o.declared,
    ga: o.ga,
    gb: o.gb,
    // Los juegos mandan; `firstTurn` es el respaldo del registro rápido.
    firstGameOne:
      g1?.first === "a" ? true
      : g1?.first === "b" ? false
      : m.firstTurn === "a" ? true
      : m.firstTurn === "b" ? false
      : null,
  };
}

/** Las rondas de un jugador en un torneo, ordenadas. */
export function roundsOf(matches: MatchFull[], tournamentId: string, playerId: string): RoundView[] {
  return matches
    .filter((m) => m.tournamentId === tournamentId && m.playerAId === playerId && m.playerBId === null)
    .sort((a, b) => a.round - b.round || a.id.localeCompare(b.id))
    .map(toRoundView);
}

export type RoundRecord = {
  wins: number;
  losses: number;
  ties: number;
  /** Rondas registradas sin resultado todavía. */
  open: number;
  /** "3-1-1". */
  label: string;
  /** Puntuación de Play! Pokémon: 3 por victoria, 1 por empate. */
  points: number;
};

/** El récord del torneo se deriva de las rondas. Nunca se teclea. */
export function recordOf(rounds: RoundView[]): RoundRecord {
  const wins = rounds.filter((r) => r.result === "w").length;
  const losses = rounds.filter((r) => r.result === "l").length;
  const ties = rounds.filter((r) => r.result === "d").length;
  return {
    wins, losses, ties,
    open: rounds.filter((r) => r.result === null).length,
    label: `${wins}-${losses}-${ties}`,
    points: wins * 3 + ties,
  };
}

/**
 * Quién debería empezar el juego siguiente: el que perdió el anterior. Es la
 * regla real, y sirve para preseleccionar la casilla en el formulario sin
 * obligar a nadie a pensarlo.
 */
export function nextStarter(previousWinner: Side | "tie" | null): Side {
  return previousWinner === "a" ? "b" : "a";
}


/* ==================================================== cuota de metagame ====

   Qué se está jugando, no quién gana con ello — eso ya lo dice
   `archetypeStats`. Cada lado de cada partida cuenta por separado: si dos
   Dragapult se cruzan, suma dos, porque la pregunta es «cuánto se ve este
   mazo en mesa», no «cuántos jugadores distintos lo llevan».
   ========================================================================= */

export type MetaShareRow = {
  archetypeId: string;
  archetype: Archetype;
  n: number;
  /** De 0 a 1. Sobre el total de apariciones contadas, no sobre partidas. */
  share: number;
};

export function metaShare(
  matches: MatchFull[],
  index: Map<string, Archetype | undefined>,
  archById?: Map<string, Archetype>,
  /** Solo partidas desde esta fecha (inclusive), en ISO. Sin ella, todo el histórico. */
  sinceISO?: string,
): MetaShareRow[] {
  const table = new Map<string, { archetype: Archetype; n: number }>();
  let total = 0;
  for (const m of matches.filter(isPlayed)) {
    if (sinceISO && m.date < sinceISO) continue;
    const { a, b } = archetypesOfMatch(m, index, archById);
    for (const arch of [a, b]) {
      if (!arch) continue;
      total++;
      const row = table.get(arch.id);
      if (row) row.n++;
      else table.set(arch.id, { archetype: arch, n: 1 });
    }
  }
  return [...table.entries()]
    .map(([archetypeId, r]) => ({ archetypeId, archetype: r.archetype, n: r.n, share: total ? r.n / total : 0 }))
    .sort((x, y) => y.n - x.n);
}

/* ======================================= rendimiento por número de ronda ====

   ¿Flaqueas en las rondas tardías de un suizo largo, o remontas? Solo mira
   rondas de torneo —las que tienen tournamentId puesto—, porque son las
   únicas donde el número de ronda significa lo mismo entre un torneo y otro;
   la "jornada" de una liga interna es otra cosa.
   ========================================================================= */

export type RoundNumberRow = {
  round: number;
  played: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number | null;
};

export function performanceByRoundNumber(matches: MatchFull[], playerId: string): RoundNumberRow[] {
  const table = new Map<number, { wins: number; losses: number; ties: number }>();
  for (const m of matches) {
    if (!m.tournamentId || m.playerAId !== playerId) continue;
    const r = roundResult(m);
    if (r == null) continue;
    const row = table.get(m.round) ?? { wins: 0, losses: 0, ties: 0 };
    if (r === "w") row.wins++;
    else if (r === "l") row.losses++;
    else row.ties++;
    table.set(m.round, row);
  }
  return [...table.entries()]
    .map(([round, r]) => {
      const played = r.wins + r.losses + r.ties;
      return { round, played, ...r, winRate: played ? (r.wins + r.ties * 0.5) / played : null };
    })
    .sort((a, b) => a.round - b.round);
}


/**
 * Intervalo de Wilson para un % de victorias (95% de confianza).
 * Devuelve [centro, lower_bound, upper_bound].
 */
export function wilsonScore(wins: number, played: number): [number, number, number] {
  if (played === 0) return [0, 0, 0];
  const p = wins / played;
  const z = 1.96;
  const z2 = z * z;
  const den = 1 + z2 / played;
  const center = (p + z2 / (2 * played)) / den;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * played)) / played)) / den;
  return [center, Math.max(0, center - half), Math.min(1, center + half)];
}

/* ----------------------------------------------------- v0.60: la forma --- */

export type ResultadoForma = "w" | "l" | "t";

/**
 * Los últimos `n` resultados de un jugador, del MÁS ANTIGUO al más reciente
 * (para leerlos de izquierda a derecha, como en cualquier tabla de liga). Por
 * fecha y, a igual fecha, por cuándo se apuntó.
 */
export function formaReciente(matches: MatchFull[], playerId: string, n = 5): ResultadoForma[] {
  return matches
    .filter((m) => isPlayed(m) && (m.playerAId === playerId || m.playerBId === playerId))
    .sort((x, y) => y.date.localeCompare(x.date) || +new Date(y.createdAt) - +new Date(x.createdAt))
    .slice(0, n)
    .reverse()
    .map((m) => {
      const w = outcome(m).winner;
      const lado = m.playerAId === playerId ? "a" : "b";
      return w === "tie" ? "t" : w === lado ? "w" : "l";
    });
}
