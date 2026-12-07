import "server-only";
import { unstable_cache } from "next/cache";
import { sesionVigente } from "@/lib/recuperacion";
import { leerLogros } from "@/lib/logros";
import { cache } from "react";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  archetypes, competitionPlayers, competitions, deckFavorites, decks, events, games, invites,
  competitionTeams, ladderEntries, leagueDecks, matches, playerOfficialCp, seasonResets, metaEntries, metaEvents, playerFavorites, players, settings, tournamentResults,
  tournaments, asistencias,
} from "@/db/schema";
import { ARCHETYPE_PREFIX } from "./types";
import { esEstado, type EstadoAsistencia } from "./asistencia";
import { seriesElo, type PuntoSerie } from "./ladderSeries";
import type {
  Archetype, DeckOption, Game, MatchFull, MetaEntry, MetaEvent, PublicPlayer, Settings, TournamentFull,
  TournamentResult,
} from "./types";
import { deckArchetypeIndex, eloTable, isPlayed, standings, type TorneoElo } from "./stats";
import { formaDe, type Forma } from "./forma";
import { formaDe as estructuraDe, pasaDiaDos, umbralesDe } from "./estructura";
import { todayISO } from "./format";
import { filasAPedir, planDeConsulta, TOPE_SIN_PAGINAR, type FiltroConsultable, type PlanDeConsulta } from "./matchQuery";
import { awardsCp, computeCp, cpKindOf, seasonOfDate, type CpResultInput, type CpTotals } from "./cp";
import { readSession } from "./auth";
import { columnasSegun, conReservaDeColumnas, type ModoColumnas } from "./esquemaDb";

export type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;

/**
 * Las columnas de `players` que pueden salir de servidor.
 *
 * Deliberadamente sin `email` ni `passwordHash`: el snapshot acaba como prop
 * de componentes cliente, y Next serializa esas props en el HTML. Si necesitas
 * el correo (login, panel de organizador), pídelo con un select explícito allí
 * donde haga falta, no lo metas aquí.
 */
export const PUBLIC_PLAYER_COLUMNS = {
  id: players.id,
  name: players.name,
  role: players.role,
  active: players.active,
  color: players.color,
  avatarKind: players.avatarKind,
  avatarValue: players.avatarValue,
  bio: players.bio,
  favoriteArchetypeId: players.favoriteArchetypeId,
  beltHolder: players.beltHolder,
  playerTag: players.playerTag,
  // v0.36: el nick de Limitless. Cada uno lo pone en su perfil y es su
  // nombre en una web pública, así que no hay nada que esconder.
  limitlessHandle: players.limitlessHandle,
  // El rango del ladder sí es público: el sentido es que se vea.
  ladderElo: players.ladderElo,
  ladderEloUpdatedAt: players.ladderEloUpdatedAt,
  ladderNote: players.ladderNote,
  // v0.17: el puesto en la clasificación oficial también es para verse.
  rankSpain: players.rankSpain,
  rankEurope: players.rankEurope,
  rankZoneUpdatedAt: players.rankZoneUpdatedAt,
  joined: players.joined,
  // v0.65: los logros secretos encontrados. Son para enseñarse en el perfil.
  logros: players.logros,
  profileTitle: players.profileTitle,
  lastSeenAt: players.lastSeenAt,
  createdAt: players.createdAt,
  // El `satisfies` es el candado: exige exactamente las claves de PublicPlayer,
  // ni una menos ni una más. Si alguien vuelve a añadir `email` aquí, deja de
  // compilar en vez de empezar a mandar correos al navegador en silencio.
} satisfies Record<keyof PublicPlayer, unknown>;

const DEFAULT_SETTINGS: Settings = {
  id: "default",
  name: "Liga Arena",
  season: "Temporada 1",
  cpSeason: 2027,
  ptsWin: 3, ptsTie: 1, ptsLoss: 0,
  eloStart: 1000, eloK: 24,
  eloScope: "competitive",
  eloSince: null,
  ladderSince: null,
  featuredRegionalId: null,
  ratingZone: "europe",
  registrationOpen: true,
  updatedAt: new Date(),
};

/**
 * La fila de ajustes, sola.
 *
 * v0.28. Existe para que el layout de `(app)` —que solo necesita el nombre de
 * la liga y la temporada— no tenga que cargar el snapshot entero. Va envuelta
 * en `cache()`, así que una pantalla que además pida el snapshot no hace dos
 * veces esta consulta: `loadSnapshot()` la reutiliza.
 */
export const loadConfig = cache(async (): Promise<Settings> => {
  const rows = await db.select().from(settings).where(eq(settings.id, "default"));
  return rows[0] ?? DEFAULT_SETTINGS;
});

/**
 * Solo los jugadores, por nombre. Misma proyección pública que el snapshot:
 * ni `email` ni `passwordHash` salen de aquí.
 */
export const loadPlayers = cache(async (): Promise<PublicPlayer[]> =>
  // v0.96 — si falta una columna nueva (migración sin aplicar), sin ella.
  conReservaDeColumnas<PublicPlayer>((modo) =>
    db.select(columnasSegun(PUBLIC_PLAYER_COLUMNS, modo)).from(players).orderBy(asc(players.name))));

/** Solo los arquetipos, por nombre. */
export const loadArchetypes = cache(async () =>
  db.select().from(archetypes).orderBy(asc(archetypes.name)));

/**
 * Carga toda la liga de una vez.
 *
 * Con un grupo privado son decenas de jugadores y, como mucho, unos miles de
 * partidas: cabe de sobra en memoria y evita tener una consulta distinta por
 * pantalla. Si algún día crece, este es el sitio por donde empezar a paginar.
 */
/**
 * v0.20 — RENDIMIENTO. Dos cambios que no se ven y se notan:
 *
 *  1. `cache()` de React: dentro de UNA petición, la primera llamada hace
 *     el trabajo y las demás reciben el mismo resultado. Antes el layout y la
 *     página llamaban a `loadSnapshot()` cada uno por su lado: dos cargas
 *     completas de la base por cada pantalla. No cachea ENTRE peticiones, así
 *     que nunca se ven datos viejos.
 *  2. Un solo viaje a la base en vez de tres en cadena. Las partidas y los
 *     torneos se cargan enteros, así que sus juegos y resultados también se
 *     pueden pedir enteros, a la vez, sin esperar a saber los ids (y sin un
 *     `IN (…)` con cientos de ids, que además era más lento).
 */
/* =========================================================================
   v0.85 — Caché ENTRE peticiones de las tablas grandes.

   Antes cada página leía de la base TODAS las partidas, juegos, torneos,
   mazos… en cada visita. Ahora esas lecturas se guardan en la caché de datos
   de Next (`unstable_cache`) con la etiqueta «datos»:
     · cualquier escritura que pasa por `refresh()` (todas las acciones) la
       invalida al momento (`revalidateTag("datos")`), así que nadie ve datos
       viejos después de guardar;
     · lo que escribe sin acción (el cron, la limpieza, las series online)
       también la invalida; y, por si acaso, caduca sola a los 60 segundos.
   La caché guarda JSON: las fechas vuelven como texto y `revivir` las
   convierte otra vez en Date (solo las de formato fecha-hora completo; las
   fechas «2026-10-30» de las columnas `date` siguen siendo texto).
   Jugadores, ajustes y arquetipos se siguen leyendo en vivo: son pequeños y
   los usa el layout en cada página.
   ========================================================================= */
export const TAG_DATOS = "datos";
export const TAG_META = "meta";
const FECHA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
export function revivir<T>(x: T): T {
  if (typeof x === "string") return (FECHA_HORA.test(x) ? new Date(x) : x) as T;
  if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) x[i] = revivir(x[i]); return x; }
  if (x && typeof x === "object" && !(x instanceof Date)) {
    for (const k of Object.keys(x)) (x as Record<string, unknown>)[k] = revivir((x as Record<string, unknown>)[k]);
  }
  return x;
}

const leerTablas = unstable_cache(async () => {
  const [deckRows, compRows, compPlayerRows, matchRows, eventRows, tourRows, favRows, playerFavRows, gameRows, resultRows] = await Promise.all([
    db.select().from(decks).orderBy(asc(decks.created)),
    db.select().from(competitions).orderBy(asc(competitions.start)),
    db.select().from(competitionPlayers),
    db.select().from(matches).orderBy(asc(matches.date)),
    db.select().from(events).orderBy(asc(events.date)),
    db.select().from(tournaments).orderBy(desc(tournaments.date)),
    db.select().from(deckFavorites),
    db.select().from(playerFavorites),
    // Todos los juegos y resultados: cuelgan de partidas y torneos con
    // ON DELETE CASCADE, así que no hay huérfanos que filtrar.
    db.select().from(games).orderBy(asc(games.number)) as Promise<Game[]>,
    db.select().from(tournamentResults) as Promise<TournamentResult[]>,
  ]);
  return { deckRows, compRows, compPlayerRows, matchRows, eventRows, tourRows, favRows, playerFavRows, gameRows, resultRows };
}, ["snapshot-tablas-v1"], { tags: [TAG_DATOS], revalidate: 60 });

export const loadSnapshot = cache(async () => {
  /* v0.108 — medir antes de optimizar a ciegas: si cargar el snapshot pasa de
     medio segundo, queda en el log de Vercel con su desglose (caché fría o no). */
  const t0 = Date.now();
  let tTablas = 0;
  const [config, playerRows, archRows, tablas] = await Promise.all([
    // v0.28: la misma función que usa el layout. `cache()` la deduplica, así
    // que pedir las dos cosas en una pantalla sigue siendo una sola consulta.
    loadConfig(),
    loadPlayers(),
    loadArchetypes(),
    leerTablas().then((x) => { tTablas = Date.now() - t0; return revivir(x); }),
  ]);
  const { deckRows, compRows, compPlayerRows, matchRows, eventRows, tourRows, favRows, playerFavRows, gameRows, resultRows } = tablas;

  const gamesByMatch = new Map<string, Game[]>();
  for (const g of gameRows) {
    const list = gamesByMatch.get(g.matchId);
    if (list) list.push(g);
    else gamesByMatch.set(g.matchId, [g]);
  }

  const resultsByTour = new Map<string, TournamentResult[]>();
  for (const r of resultRows) {
    const list = resultsByTour.get(r.tournamentId);
    if (list) list.push(r);
    else resultsByTour.set(r.tournamentId, [r]);
  }

  const matchesFull: MatchFull[] = matchRows.map((m) => ({ ...m, games: gamesByMatch.get(m.id) ?? [] }));
  const toursFull: TournamentFull[] = tourRows.map((t) => ({ ...t, results: resultsByTour.get(t.id) ?? [] }));

  const playersById = new Map(playerRows.map((p) => [p.id, p]));
  const archById = new Map(archRows.map((a) => [a.id, a]));
  const decksById = new Map(deckRows.map((d) => [d.id, d]));
  const compsById = new Map(compRows.map((c) => [c.id, c]));
  const toursById = new Map(toursFull.map((t) => [t.id, t]));
  const archIndex = deckArchetypeIndex(deckRows, archRows);

  const playersOfComp = new Map<string, string[]>();
  for (const cp of compPlayerRows) {
    const list = playersOfComp.get(cp.competitionId);
    if (list) list.push(cp.playerId);
    else playersOfComp.set(cp.competitionId, [cp.playerId]);
  }

  const resultsByPlayer = new Map<string, TournamentResult[]>();
  for (const r of resultRows) {
    const list = resultsByPlayer.get(r.playerId);
    if (list) list.push(r);
    else resultsByPlayer.set(r.playerId, [r]);
  }

  // Favoritos por jugador, para que los selectores enseñen primero lo de cada uno.
  const favoriteDecks = new Map<string, Set<string>>();
  for (const f of favRows) {
    const set = favoriteDecks.get(f.playerId);
    if (set) set.add(f.deckId);
    else favoriteDecks.set(f.playerId, new Set([f.deckId]));
  }

  // v0.17: a quién sigue cada uno.
  const favoritePlayers = new Map<string, Set<string>>();
  for (const f of playerFavRows) {
    const set = favoritePlayers.get(f.playerId);
    if (set) set.add(f.favoriteId);
    else favoritePlayers.set(f.playerId, new Set([f.favoriteId]));
  }

  // v0.21: el tipo de cada torneo da el peso de sus rondas en el Elo.
  //
  // v0.28: PEREZOSO. `eloTable()` recorre TODAS las partidas en orden
  // cronológico, y era con diferencia el trabajo de CPU más caro del snapshot.
  // Solo 6 de las 23 pantallas que llaman a `loadSnapshot()` leen `.elo`
  // (inicio, ranking, perfil, liga, ficha de liga y ficha de partida); las
  // otras 17 lo pagaban sin usarlo. El getter lo calcula la primera vez que
  // alguien lo pide y lo memoriza para el resto de la petición, así que desde
  // fuera `snap.elo` se sigue leyendo igual y ninguna pantalla cambia.
  //
  // Cuidado: no hagas `{ ...snap }` ni serialices el snapshot entero, porque
  // eso dispara el getter y pierdes el ahorro.
  /* v0.115 — además del tipo, el suizo (para saber qué ronda es de top cut),
     la asistencia y los puestos del grupo (para el bonus por resultado). */
  const tourWeights = new Map<string, TorneoElo>(toursFull.map((t) => {
    let suizo: number | null = null;
    try { suizo = estructuraDe(t).suizo; } catch { suizo = null; }
    return [t.id, {
      kind: t.kind, scope: t.scope, suizo, playerCount: t.playerCount,
      fecha: t.endDate ?? t.date,
      // v0.120 — día 2 (con la estructura oficial y la asistencia) y récord positivo.
      puestos: t.results.map((r) => {
        let diaDos: boolean | null = null;
        try {
          const u = t.playerCount ? umbralesDe(t.playerCount, t.kind) : null;
          diaDos = u ? pasaDiaDos(3 * r.wins + r.ties, u) : null;
        } catch { diaDos = null; }
        return { playerId: r.playerId, placement: r.placement, diaDos, positivo: r.wins > r.losses };
      }),
    }];
  }));
  let eloCache: ReturnType<typeof eloTable> | null = null;
  let formaCache: Record<string, Forma> | null = null;
  const total = Date.now() - t0;
  if (total > 500) console.warn(`[rendimiento] loadSnapshot ${total} ms (tablas ${tTablas} ms · ${matchRows.length} partidas · ${gameRows.length} juegos)`);

  return {
    config,
    players: playerRows,
    archetypes: archRows,
    decks: deckRows,
    competitions: compRows,
    matches: matchesFull,
    tournaments: toursFull,
    events: eventRows,
    playersById,
    archById,
    decksById,
    compsById,
    toursById,
    archIndex,
    playersOfComp,
    resultsByPlayer,
    favoriteDecks,
    favoritePlayers,
    get elo() {
      eloCache ??= eloTable(matchesFull, playerRows, config, tourWeights);
      return eloCache;
    },
    /** v0.115 — la Forma de cada uno (Elo con la actividad dentro). Perezosa, como el Elo. */
    get forma() {
      if (!formaCache) {
        eloCache ??= eloTable(matchesFull, playerRows, config, tourWeights);
        const hoy = todayISO();
        const out: Record<string, Forma> = {};
        // v0.131 — con el rango del ladder de cada uno: llegar a una etapa suma a la Forma.
        const ladder = new Map<string, number | null>(playerRows.map((p) => [p.id, p.ladderElo ?? null]));
        for (const id of Object.keys(eloCache.rating)) {
          out[id] = formaDe(eloCache.rating[id], eloCache.actividad[id] ?? [], hoy, ladder.get(id));
        }
        formaCache = out;
      }
      return formaCache;
    },
    activePlayerIds: playerRows.filter((p) => p.active).map((p) => p.id),
  };
});

/**
 * Los mazos que se le pueden ofrecer a alguien, en el orden en que los quiere.
 *
 * Favoritos primero, después los suyos, después los de la biblioteca de la
 * liga y al final los de otra gente. El orden importa más de lo que parece:
 * en el móvil, entre rondas, la diferencia entre acertar a la primera y tener
 * que buscar es la diferencia entre apuntar la ronda y no apuntarla.
 *
 * `includeOthers` en false deja fuera los mazos de otras personas, que es lo
 * que quieres al decir «con qué jugué yo» y lo que NO quieres al decir «qué
 * llevaba mi rival».
 */
export function deckOptions(
  snap: Snapshot,
  playerId: string | null | undefined,
  { includeOthers = true, includeRetired = false } = {},
): DeckOption[] {
  const favs = playerId ? snap.favoriteDecks.get(playerId) ?? new Set<string>() : new Set<string>();

  const rows = snap.decks
    .filter((d) => includeRetired || !d.retired)
    .map((d): DeckOption | null => {
      const mine = playerId != null && d.playerId === playerId;
      const shared = d.playerId == null;
      if (!mine && !shared && !includeOthers) return null;

      const group: DeckOption["group"] =
        favs.has(d.id) ? "fav" : mine ? "mine" : shared ? "shared" : "other";

      const arch = snap.archById.get(d.archetypeId);
      return {
        id: d.id,
        name: d.name,
        archetypeId: d.archetypeId,
        archetypeName: arch?.name ?? "",
        main: arch?.main ?? "",
        secondary: arch?.secondary ?? "",
        type: arch?.type ?? "colorless",
        group,
        ownerName: group === "other"
          ? snap.playersById.get(d.playerId as string)?.name ?? undefined
          : undefined,
        hasList: Boolean(d.list && d.list.trim()),
      };
    })
    .filter((x): x is DeckOption => x !== null);

  const rank: Record<DeckOption["group"], number> = { fav: 0, mine: 1, shared: 2, other: 3, arch: 4 };
  return rows.sort((a, b) => rank[a.group] - rank[b.group] || a.name.localeCompare(b.name, "es"));
}

/**
 * Los arquetipos como opciones de mazo, para cuando no hay lista que elegir.
 *
 * Un arquetipo no es un mazo, pero en un selector se comporta igual y ahorra
 * tener dos desplegables donde basta uno. Se distinguen por el `id`, que lleva
 * el prefijo `arch:`.
 */
export function archetypeOptions(snap: Snapshot): DeckOption[] {
  return snap.archetypes.map((a) => ({
    id: `${ARCHETYPE_PREFIX}${a.id}`,
    name: a.name,
    archetypeId: a.id,
    archetypeName: a.name,
    main: a.main,
    secondary: a.secondary,
    type: a.type,
    group: "shared" as const,
    hasList: false,
  }));
}

export function compPlayers(snap: Snapshot, compId: string) {
  const ids = snap.playersOfComp.get(compId);
  return ids?.length ? ids : snap.activePlayerIds;
}

/** Championship Points de un jugador en la temporada indicada. */
/** Lo único que necesita `playerCp`. v0.47: antes pedía el snapshot entero,
    y eso obligaba a cargar las 13 tablas en cualquier pantalla con CP. */
export type DatosCp = Pick<Snapshot, "config" | "resultsByPlayer" | "toursById">;

/**
 * v0.108 — Rendimiento: lo justo para `playerCp` de UNA persona, sin cargar
 * el snapshot entero (todas las partidas y juegos). Dos consultas pequeñas:
 * sus resultados y los torneos de esos resultados. Lo usa el calendario para
 * las estrellas de CP, que antes pedía `loadSnapshot()` solo para esto.
 */
export async function cargarDatosCpDe(playerId: string): Promise<DatosCp> {
  const [config, mios] = await Promise.all([
    loadConfig(),
    db.select().from(tournamentResults).where(eq(tournamentResults.playerId, playerId)) as Promise<TournamentResult[]>,
  ]);
  const ids = [...new Set(mios.map((r) => r.tournamentId))];
  const tours = ids.length ? await db.select().from(tournaments).where(inArray(tournaments.id, ids)) : [];
  return {
    config,
    resultsByPlayer: new Map([[playerId, mios]]),
    toursById: new Map(tours.map((t) => [t.id, { ...t, results: [] }] as const)),
  } as DatosCp;
}

export function playerCp(snap: DatosCp, playerId: string, season?: number): CpTotals {
  const target = season ?? snap.config.cpSeason;
  const rows: CpResultInput[] = (snap.resultsByPlayer.get(playerId) ?? [])
    .map((r) => {
      const t = snap.toursById.get(r.tournamentId);
      if (!t) return null;
      // Si al torneo se le olvidó la temporada, la deducimos de la fecha. Lo
      // que no hacemos es darlo por bueno para cualquier temporada: eso hacía
      // que el mismo resultado sumara en 2026 y en 2027 a la vez.
      if ((t.season ?? seasonOfDate(t.date)) !== target) return null;
      // v0.15: lo online no reparte CP, aunque se apuntara como Challenge.
      const kind = cpKindOf(t);
      if (!awardsCp(target, kind)) return null;
      return {
        id: r.id,
        kind,
        date: t.date,
        placement: r.placement,
        playerCount: t.playerCount,
        cpEarned: r.cpEarned,
        cpManual: r.cpManual,
        tournamentName: t.name,
      } satisfies CpResultInput;
    })
    .filter((x): x is CpResultInput => x !== null);
  return computeCp(target, rows);
}

export type CpOficial = {
  cp: number;
  sourceZone: string;
  updatedAt: Date;
};

export const loadCpOficial = cache(async (playerId: string, season: number): Promise<CpOficial | null> => {
  const rows = await db.select({
    cp: playerOfficialCp.cp,
    sourceZone: playerOfficialCp.sourceZone,
    updatedAt: playerOfficialCp.updatedAt,
  }).from(playerOfficialCp).where(and(
    eq(playerOfficialCp.playerId, playerId),
    eq(playerOfficialCp.season, season),
  )).limit(1);
  return rows[0] ?? null;
});

export const loadCpOficiales = cache(async (season: number): Promise<Map<string, CpOficial>> => {
  const rows = await db.select({
    playerId: playerOfficialCp.playerId,
    cp: playerOfficialCp.cp,
    sourceZone: playerOfficialCp.sourceZone,
    updatedAt: playerOfficialCp.updatedAt,
  }).from(playerOfficialCp).where(eq(playerOfficialCp.season, season));
  return new Map(rows.map(({ playerId, ...cp }) => [playerId, cp]));
});

/**
 * ¿Hay alguien dentro ahora mismo?
 *
 * Comprueba la cookie **y** que el jugador siga existiendo y activo. Es lo que
 * usan las pantallas de acceso para no rebotar en bucle: la cookie de alguien
 * a quien acaban de desactivar sigue estando bien firmada, así que sin esta
 * comprobación `/` mandaba a `/entrar` y `/entrar` devolvía a `/` sin parar.
 *
 * No borra la cookie: durante el pintado de una página no se pueden escribir
 * cookies en Next 15. La cookie caduca sola, y si esa persona vuelve a entrar
 * se sobrescribe; mientras tanto es inofensiva, porque aquí se comprueba
 * `active` contra la base de datos en cada petición.
 */
/** v0.20: también con `cache()` — layout y página lo pedían por separado. */
export const currentPlayer = cache(async (): Promise<PublicPlayer | null> => {
  const session = await readSession();
  if (!session) return null;
  // v0.96 — con reserva: el 4/11 una columna sin migrar tumbaba TODA la app aquí.
  const { playerId } = session;
  const consulta = (modo: ModoColumnas) =>
    db.select({ ...columnasSegun(PUBLIC_PLAYER_COLUMNS, modo), versionSesion: players.sessionVersion }).from(players)
      .where(eq(players.id, playerId));
  const rows = await conReservaDeColumnas<Awaited<ReturnType<typeof consulta>>[number]>(consulta);
  const fila = rows[0];
  if (!fila?.active) return null;
  /* v0.67 — una sesión emitida antes de cambiar o recuperar la contraseña ya
     no vale. La versión se separa aquí: no viaja con el jugador público. */
  const { versionSesion, ...me } = fila;
  if (!sesionVigente(session.version, versionSesion)) return null;
  return me;
});

/**
 * Los correos de todos, por id.
 *
 * Aparte del snapshot y a propósito: esto solo lo pide la pantalla de ajustes,
 * que ya es de organizadores. Así el correo no viaja en todas las páginas.
 */
export async function loadPlayerEmails(): Promise<Record<string, string>> {
  const rows = await db.select({ id: players.id, email: players.email }).from(players);
  return Object.fromEntries(rows.filter((r) => r.email).map((r) => [r.id, r.email as string]));
}

/* --------------------------------------------- metagame presencial --- */

/**
 * Lo importado de los Regionales, aparte del snapshot.
 *
 * Aparte a propósito, por lo mismo que los correos: esto solo lo miran Top
 * Decks y la pantalla de importación, y una clasificación de top 64 por
 * evento crece más deprisa que el resto de la liga. Meterlo en `loadSnapshot`
 * sería pagarlo en todas las páginas para usarlo en dos.
 */
/* v0.85 — en caché con la etiqueta «meta» (la invalidan las importaciones). */
const leerMetaIrl = unstable_cache(async (): Promise<{ events: MetaEvent[]; entries: MetaEntry[] }> => {
  const evs = await db.select().from(metaEvents).orderBy(desc(metaEvents.date));
  if (!evs.length) return { events: [], entries: [] };
  const rows = await db.select().from(metaEntries)
    .where(inArray(metaEntries.eventId, evs.map((e) => e.id)))
    .orderBy(asc(metaEntries.placement));
  return { events: evs, entries: rows };
}, ["meta-irl-v1"], { tags: [TAG_META], revalidate: 3600 });

export async function loadMetaIrl(): Promise<{ events: MetaEvent[]; entries: MetaEntry[] }> {
  return revivir(await leerMetaIrl());
}

/** Solo las cabeceras, para la lista de «lo que ya está importado». */
export async function loadMetaEvents(): Promise<Array<MetaEvent & { entries: number }>> {
  const evs = await db.select().from(metaEvents).orderBy(desc(metaEvents.date));
  if (!evs.length) return [];
  const counts = await db
    .select({ eventId: metaEntries.eventId, n: sql<number>`sum(${metaEntries.copies})::int` })
    .from(metaEntries)
    .groupBy(metaEntries.eventId);
  const byId = new Map(counts.map((c) => [c.eventId, c.n]));
  return evs.map((e) => ({ ...e, entries: byId.get(e.id) ?? 0 }));
}

/** Invitaciones vigentes. Solo se cargan cuando hacen falta (pantalla de ajustes). */
export async function loadInvites() {
  return db.select().from(invites).orderBy(desc(invites.createdAt));
}

/* ================================================================ v0.18 -- */

export type LeagueDeckRow = {
  playerId: string;
  slot: number;
  deckId: string | null;
  archetypeId: string | null;
  lockedAt: Date;
};

/**
 * Mazos de liga bloqueados de una competición, YA FILTRADOS por permisos:
 * un organizador recibe todos; cualquier otro, solo el suyo. El filtro va
 * aquí, en el servidor, y no en la pantalla: lo que se devuelve es lo único
 * que puede acabar en el HTML.
 */
export async function leagueDecksOf(
  competitionId: string,
  viewer: { id: string; manager: boolean } | null,
): Promise<LeagueDeckRow[]> {
  if (!viewer) return [];
  const where = viewer.manager
    ? eq(leagueDecks.competitionId, competitionId)
    : and(eq(leagueDecks.competitionId, competitionId), eq(leagueDecks.playerId, viewer.id));
  return db.select({
    playerId: leagueDecks.playerId,
    slot: leagueDecks.slot,
    deckId: leagueDecks.deckId,
    archetypeId: leagueDecks.archetypeId,
    lockedAt: leagueDecks.lockedAt,
  }).from(leagueDecks).where(where);
}

/** Quién ha entregado ya su mazo (sin decir cuál): eso sí lo puede ver todo el mundo. */
export async function leagueDeckSubmitters(competitionId: string): Promise<Set<string>> {
  const rows = await db.select({ playerId: leagueDecks.playerId }).from(leagueDecks)
    .where(eq(leagueDecks.competitionId, competitionId));
  return new Set(rows.map((r) => r.playerId));
}

/** Historial del ladder de una persona desde una fecha (el último reset), en orden. */
export async function ladderHistory(playerId: string, since: Date | null) {
  const where = since
    ? and(eq(ladderEntries.playerId, playerId), gte(ladderEntries.createdAt, since))
    : eq(ladderEntries.playerId, playerId);
  return db.select({ elo: ladderEntries.elo, at: ladderEntries.createdAt })
    .from(ladderEntries).where(where).orderBy(asc(ladderEntries.createdAt));
}

/* ================================================================ v0.19 -- */

/**
 * Todo lo que necesita la gráfica del ladder: cada cambio de rango de cada
 * uno y las fechas de los resets de temporada. Va aparte del snapshot (solo
 * lo usa el Ranking) y solo lleva id, número y fecha.
 */
export async function ladderChartData() {
  const [entries, resets] = await Promise.all([
    db.select({ playerId: ladderEntries.playerId, elo: ladderEntries.elo, at: ladderEntries.createdAt })
      .from(ladderEntries).orderBy(asc(ladderEntries.createdAt)),
    db.select({ at: seasonResets.at }).from(seasonResets).orderBy(asc(seasonResets.at)),
  ]);
  return { entries, resets: resets.map((r) => r.at) };
}

/* ================================================================ v0.22 -- */

/**
 * La gráfica de evolución del Elo de la liga, para todos a la vez: una serie
 * por jugador activo con historial, y la fecha de corte (`elo_since`) como
 * línea de reset. Misma forma que la del ladder (`SerieLadder`).
 */
export function eloChartData(snap: Snapshot) {
  const { series: por, fechas } = seriesElo(snap.elo.history);
  /* v0.108 — cada punto que es una ronda de torneo lleva el nombre y el tipo
     del torneo: la gráfica los marca para ver dónde subiste o bajaste por un
     Regional o una Cup. */
  const torneoDe = new Map<string, { torneo: string; tipo: string }>();
  for (const m of snap.matches) {
    if (!m.tournamentId) continue;
    const t = snap.toursById.get(m.tournamentId);
    if (t) torneoDe.set(m.id, { torneo: t.name, tipo: t.kind });
  }
  const conTorneo = (ps: PuntoSerie[]) =>
    ps.map((p) => {
      if (p.matchId && torneoDe.has(p.matchId)) return { ...p, ...torneoDe.get(p.matchId)! };
      // v0.115 — el bonus por resultado del torneo, marcado como el torneo.
      const t = p.tournamentId ? snap.toursById.get(p.tournamentId) : undefined;
      return t ? { ...p, torneo: t.name, tipo: t.kind } : p;
    });
  /* v0.126 — EL PUNTO DE HOY. La gráfica acababa en la última partida de cada
     uno, con su Elo: quien llevaba semanas sin jugar seguía viéndose arriba y
     parecía que la inactividad no restaba nada (sí restaba, pero solo en la
     Forma del ranking). Ahora cada línea termina hoy, en su FORMA: si no has
     jugado, la línea baja. La cifra de cada chip es también la Forma, la misma
     del ranking. */
  const hoy = todayISO();
  const xHoy = (fechas.length ? fechas[fechas.length - 1][0] : 0) + 1;
  const series = snap.players
    .filter((p) => p.active && por.has(p.id))
    .map((p, i) => {
      const f = snap.forma[p.id];
      const puntos = conTorneo(por.get(p.id)!);
      const resta = f ? f.penPocas + f.penInactividad - f.bonusLadder : 0;
      return {
        id: p.id,
        name: p.name,
        color: p.color || `var(--series-${(i % 7) + 1})`,
        actual: f?.forma ?? snap.elo.rating[p.id] ?? null,
        puntos: f
          ? [...puntos, { t: xHoy, elo: f.forma, hoy: true, ...(resta ? { delta: -resta } : {}),
            torneo: f.diasSinJugar ? `hoy · ${f.diasSinJugar} días sin jugar` : "hoy" }]
          : puntos,
      };
    });
  // Con el eje en nº de partida, el corte del Elo ya está fuera (las partidas
  // anteriores no cuentan): no hay línea de reset que pintar.
  return { series, resets: [] as number[], fechas: [...fechas, [xHoy, hoy] as [number, string]] };
}

/* ================================================================ v0.23 -- */

/** Equipos de una liga por equipos, por nombre. */
export async function teamsOf(competitionId: string) {
  return db.select().from(competitionTeams)
    .where(eq(competitionTeams.competitionId, competitionId))
    .orderBy(asc(competitionTeams.name));
}

/* ================================================================ v0.25 -- */

/** La liga «principal»: la de liga en curso, si no cualquiera en curso, si no la primera. */
export function mainCompetition(snap: Snapshot) {
  return snap.competitions.find((c) => c.status === "live" && c.kind === "league")
    ?? snap.competitions.find((c) => c.status === "live")
    ?? snap.competitions[0];
}

/**
 * v0.25 — Dónde está alguien: puesto en la clasificación de la liga principal
 * y puesto en el ranking global de Elo (entre los jugadores activos). `null`
 * si no aparece (no juega esa liga, o no está activo).
 */
export function posicionesDe(snap: Snapshot, playerId: string) {
  const comp = mainCompetition(snap);
  const played = snap.matches.filter(isPlayed);
  const scoped = comp ? played.filter((m) => m.competitionId === comp.id) : played;
  const tabla = standings(scoped, comp ? compPlayers(snap, comp.id) : snap.activePlayerIds, snap.elo.rating, snap.config);
  const iLiga = tabla.findIndex((r) => r.playerId === playerId);
  const porElo = [...snap.activePlayerIds].sort((a, b) => (snap.elo.rating[b] ?? 0) - (snap.elo.rating[a] ?? 0));
  const iElo = porElo.indexOf(playerId);
  return {
    comp,
    liga: iLiga >= 0 ? { pos: iLiga + 1, total: tabla.length } : null,
    elo: iElo >= 0 ? { pos: iElo + 1, total: porElo.length } : null,
    partidasTotales: played.length,
  };
}

/* =========================================================================
   v0.29 · Fase A del plan de rendimiento: Resultados paginado en la base.

   Antes, abrir Resultados cargaba el snapshot entero —todas las partidas y
   todos los juegos— para enseñar cuarenta tarjetas. El coste de la pantalla
   crecía con el historial, que es justo lo que hay que romper (ver
   `docs/13-plan-rendimiento.md`).

   Qué baja a SQL y qué no lo decide `src/lib/matchQuery.ts`, que es puro y
   tiene sus pruebas. Aquí solo se traduce ese plan a Drizzle.

   La regla que no hay que romper: el filtro de arquetipo se sigue aplicando
   con `applyMatchFilter`, el mismo que usa Estadísticas. Dos definiciones de
   «con qué se jugó» es exactamente el problema que `filters.ts` vino a
   resolver.
   ========================================================================= */

/** Una partida con sus juegos, tal y como la espera la pantalla. */
export type PaginaDePartidas = {
  filas: MatchFull[];
  /** Total que cumple el filtro. */
  total: number;
  /** `true` si `total` está recortado por el tope de seguridad. */
  totalRecortado: boolean;
  hayMas: boolean;
};

function condicionesDe(plan: PlanDeConsulta) {
  const s = plan.sql;
  const w = [];

  /* «Jugada» es la misma definición que `isPlayed`: resultado declarado o
     al menos un juego apuntado. El EXISTS no trae los juegos, solo mira. */
  w.push(sql`(${matches.status} = 'done' AND (${matches.seriesResult} IS NOT NULL
    OR EXISTS (SELECT 1 FROM ${games} g WHERE g.match_id = ${matches.id})))`);

  if (s.ambito === "league") w.push(sql`${matches.competitionId} IS NOT NULL`);
  if (s.ambito === "tournament") w.push(sql`${matches.tournamentId} IS NOT NULL`);
  if (s.ambito === "casual") {
    w.push(sql`${matches.competitionId} IS NULL AND ${matches.tournamentId} IS NULL`);
  }
  if (s.ambito === "onsite" || s.ambito === "online") {
    // Un torneo sin `scope` guardado es presencial: mismo criterio que
    // `applyMatchFilter`, donde el valor por defecto es `onsite`.
    w.push(sql`${matches.tournamentId} IS NOT NULL`);
    w.push(s.ambito === "onsite"
      ? sql`COALESCE(${tournaments.scope}, 'onsite') = 'onsite'`
      : sql`COALESCE(${tournaments.scope}, 'onsite') = 'online'`);
  }

  if (s.desde) w.push(gte(matches.date, s.desde));
  if (s.hasta) w.push(sql`${matches.date} <= ${s.hasta}`);
  if (s.torneoId) w.push(eq(matches.tournamentId, s.torneoId));
  if (s.competicionId) w.push(eq(matches.competitionId, s.competicionId));
  if (s.ronda) w.push(eq(matches.round, s.ronda));

  // v0.15.1: también cuenta haber sido el rival de una ronda de torneo.
  if (s.jugadorId) {
    w.push(sql`(${matches.playerAId} = ${s.jugadorId}
      OR ${matches.playerBId} = ${s.jugadorId}
      OR ${matches.opponentPlayerId} = ${s.jugadorId})`);
  }

  if (s.tipoTorneo) {
    w.push(sql`${matches.tournamentId} IS NOT NULL`);
    w.push(eq(tournaments.kind, s.tipoTorneo));
  }
  if (s.formato) {
    w.push(sql`${matches.tournamentId} IS NOT NULL`);
    w.push(eq(tournaments.format, s.formato));
  }
  if (s.tipoCompeticion) {
    w.push(sql`${matches.competitionId} IS NOT NULL`);
    w.push(eq(competitions.kind, s.tipoCompeticion));
  }

  return and(...w);
}

/**
 * Las partidas de una página de Resultados.
 *
 * El orden es el mismo que `porRecientes`: fecha, ronda, alta, id, todo
 * descendente. Tiene que coincidir, porque si la base ordenara distinto que
 * la memoria, pasar de página se saltaría filas o repetiría otras.
 */
export const loadMatchesPage = cache(async (
  filtro: FiltroConsultable,
  porPagina: number,
  pagina: number,
): Promise<PaginaDePartidas> => {
  const plan = planDeConsulta(filtro);
  const { limit, offset, recortaDespues } = filasAPedir(plan, porPagina, pagina);
  const where = condicionesDe(plan);

  const base = db.select({ m: matches }).from(matches);
  const conJoins = plan.sql.uneTorneos
    ? (plan.sql.uneCompeticiones
      ? base.leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
        .leftJoin(competitions, eq(matches.competitionId, competitions.id))
      : base.leftJoin(tournaments, eq(matches.tournamentId, tournaments.id)))
    : (plan.sql.uneCompeticiones
      ? base.leftJoin(competitions, eq(matches.competitionId, competitions.id))
      : base);

  const filas = await conJoins
    .where(where)
    .orderBy(desc(matches.date), desc(matches.round), desc(matches.createdAt), desc(matches.id))
    .limit(limit)
    .offset(offset);

  const ids = filas.map((r) => r.m.id);
  const juegos = ids.length
    ? await db.select().from(games).where(inArray(games.matchId, ids)).orderBy(asc(games.number))
    : [];

  const porPartida = new Map<string, Game[]>();
  for (const g of juegos as Game[]) {
    const lista = porPartida.get(g.matchId);
    if (lista) lista.push(g);
    else porPartida.set(g.matchId, [g]);
  }

  const completas: MatchFull[] = filas.map((r) => ({ ...r.m, games: porPartida.get(r.m.id) ?? [] }));

  if (plan.paginable) {
    // Se pidió una fila de más justo para esto, sin un COUNT aparte.
    const hayMas = completas.length > porPagina;
    return {
      filas: hayMas ? completas.slice(0, porPagina) : completas,
      total: offset + Math.min(completas.length, porPagina) + (hayMas ? 1 : 0),
      totalRecortado: hayMas,
      hayMas,
    };
  }

  // Sin paginar en la base: quien llama termina de filtrar y de cortar.
  return {
    filas: completas,
    total: completas.length,
    totalRecortado: recortaDespues && completas.length >= TOPE_SIN_PAGINAR,
    hayMas: false,
  };
});

/** Cuántas partidas jugadas hay en total, sin traerlas. Para la cabecera. */
export const contarPartidasJugadas = cache(async (): Promise<number> => {
  const filas = await db.select({ n: sql<number>`count(*)::int` }).from(matches)
    .where(sql`(${matches.status} = 'done' AND (${matches.seriesResult} IS NOT NULL
      OR EXISTS (SELECT 1 FROM ${games} g WHERE g.match_id = ${matches.id})))`);
  return filas[0]?.n ?? 0;
});

/**
 * El índice mazo → arquetipo, sin traerse las listas de 60 cartas.
 *
 * `deckArchetypeIndex()` solo mira `id` y `archetypeId`, pero la tabla
 * `decks` lleva además `list` y `list_json` con la lista entera. Pedir dos
 * columnas en vez de la fila completa es la diferencia entre unos kilobytes
 * y unos cuantos megas en cuanto haya mazos de verdad.
 */
export const loadDeckArchetypeIndex = cache(async (): Promise<Map<string, Archetype | undefined>> => {
  const [filas, archs] = await Promise.all([
    db.select({ id: decks.id, archetypeId: decks.archetypeId }).from(decks),
    loadArchetypes(),
  ]);
  const porId = new Map(archs.map((a) => [a.id, a]));
  return new Map(filas.map((d) => [d.id, porId.get(d.archetypeId)]));
});

/** Los torneos, sin sus resultados. Para selectores y para poner el nombre. */
export const loadTournamentHeads = cache(async () =>
  db.select().from(tournaments).orderBy(desc(tournaments.date)));

/** Las competiciones. Para selectores y para poner el nombre. */
export const loadCompetitionHeads = cache(async () =>
  db.select().from(competitions).orderBy(asc(competitions.start)));

/* =========================================================================
   v0.39 · Fase B del plan de rendimiento: consultas por pantalla.

   La Fase A quitó el snapshot de Resultados. Esto hace lo mismo con las
   pantallas que ya no necesitaban casi nada de él.

   Qué cambia de verdad: `loadSnapshot()` lee las tablas `matches` y `games`
   enteras, y son las dos únicas que crecen sin parar. Una pantalla que no
   las necesita y las carga igual tiene un coste que sube con el historial
   aunque la pantalla no cambie nunca. Eso es lo que se corta aquí.
   ========================================================================= */

/**
 * v0.106 — Mis marcas de «Iré / Quizá / No iré». Una consulta pequeña (solo las
 * mías). Sin la migración 0030 la tabla no existe: el calendario sale igual,
 * sin marcas, y `tabla` lo dice para enseñar el aviso.
 */
export async function cargarAsistencias(playerId: string): Promise<{ marcas: Map<string, EstadoAsistencia>; tabla: boolean }> {
  try {
    const filas = await db.select({ item: asistencias.item, estado: asistencias.estado }).from(asistencias)
      .where(eq(asistencias.playerId, playerId));
    const marcas = new Map<string, EstadoAsistencia>();
    for (const f of filas) if (esEstado(f.estado)) marcas.set(f.item, f.estado);
    return { marcas, tabla: true };
  } catch {
    return { marcas: new Map(), tabla: false };
  }
}

/**
 * v0.108 — Cuántos del grupo van (y cuántos «quizá») a cada evento o torneo.
 * SOLO recuentos: nunca quién. Una consulta agrupada; sin la tabla, vacío.
 */
export async function cargarAsistenciaGrupo(): Promise<Map<string, { si: number; quiza: number }>> {
  try {
    const filas = await db.select({ item: asistencias.item, estado: asistencias.estado, n: sql<number>`count(*)::int` })
      .from(asistencias).groupBy(asistencias.item, asistencias.estado);
    const out = new Map<string, { si: number; quiza: number }>();
    for (const f of filas) {
      if (f.estado !== "si" && f.estado !== "quiza") continue;
      const c = out.get(f.item) ?? { si: 0, quiza: 0 };
      c[f.estado as "si" | "quiza"] = Number(f.n) || 0;
      out.set(f.item, c);
    }
    return out;
  } catch {
    return new Map();
  }
}

/** Las jornadas y fechas señaladas de la liga. Tabla pequeña y estable. */
export const loadEvents = cache(async () =>
  db.select().from(events).orderBy(asc(events.date)));

/**
 * Solo las partidas que son rondas de un torneo.
 *
 * `/torneos` necesita las rondas para saber con qué mazo fue cada uno y
 * cuántas lleva apuntadas, pero no le hacen ninguna falta las jornadas de
 * liga ni los amistosos, que en una liga activa son la mayoría. Los juegos
 * tampoco: esa pantalla no baja al detalle de cada juego.
 */
export const loadTournamentMatches = cache(async (): Promise<MatchFull[]> => {
  /* v0.47 — con sus juegos: una ronda apuntada juego a juego no tiene el
     resultado de la serie escrito, y sin los juegos su récord saldría vacío.
     Solo los de estas partidas, no la tabla entera.
     v0.125 — las dos consultas A LA VEZ: antes los juegos esperaban a las
     partidas para pedir un `IN (…)` con miles de ids (dos viajes en cadena y
     una consulta enorme). Ahora la base resuelve el filtro con una subconsulta. */
  const [filas, juegos] = await Promise.all([
    db.select().from(matches)
      .where(sql`${matches.tournamentId} IS NOT NULL`)
      .orderBy(asc(matches.date), asc(matches.round)),
    db.select().from(games)
      .where(sql`${games.matchId} IN (SELECT ${matches.id} FROM ${matches} WHERE ${matches.tournamentId} IS NOT NULL)`)
      .orderBy(asc(games.number)),
  ]);
  const porPartida = new Map<string, Game[]>();
  for (const g of juegos as Game[]) {
    const l = porPartida.get(g.matchId);
    if (l) l.push(g); else porPartida.set(g.matchId, [g]);
  }
  return filas.map((m) => ({ ...m, games: porPartida.get(m.id) ?? [] }));
});

/**
 * v0.47 — Fase B: lo que necesita `/torneos`, sin el snapshot.
 *
 * La pantalla solo usa torneos con sus resultados, jugadores, el índice de
 * mazos y las RONDAS de torneo. El snapshot le traía además todas las
 * jornadas de liga, los amistosos y sus juegos —en una liga activa, la
 * mayoría de las partidas— para no enseñar ninguna.
 *
 * Devuelve las mismas formas que el snapshot (`TournamentFull`, los mismos
 * mapas), para que la pantalla no cambie su lógica y `playerCp` dé
 * exactamente las mismas cifras.
 */
export const loadTorneosPantalla = cache(async () => {
  const [config, players, tourRows, resultRows, archIndex, roundMatches] = await Promise.all([
    loadConfig(), loadPlayers(), loadTournamentHeads(),
    db.select().from(tournamentResults) as Promise<TournamentResult[]>,
    loadDeckArchetypeIndex(), loadTournamentMatches(),
  ]);
  const resultsByTour = new Map<string, TournamentResult[]>();
  const resultsByPlayer = new Map<string, TournamentResult[]>();
  for (const r of resultRows) {
    const t = resultsByTour.get(r.tournamentId); if (t) t.push(r); else resultsByTour.set(r.tournamentId, [r]);
    const q = resultsByPlayer.get(r.playerId); if (q) q.push(r); else resultsByPlayer.set(r.playerId, [r]);
  }
  const tournaments: TournamentFull[] = tourRows.map((t) => ({ ...t, results: resultsByTour.get(t.id) ?? [] }));
  return {
    config, players, tournaments, archIndex, matches: roundMatches, resultsByPlayer,
    playersById: new Map(players.map((p) => [p.id, p])),
    toursById: new Map(tournaments.map((t) => [t.id, t])),
  };
});

/**
 * v0.54 — mis partidas pendientes de resultado (jornadas de liga creadas y sin
 * jugar). Es la única «notificación» de la app: un número en el menú y la lista
 * arriba de Inicio. Consulta pequeña e indexable; nada del snapshot.
 */
export const cargarPendientesDe = cache(async (playerId: string) => {
  return db.select({
    id: matches.id, round: matches.round, bestOf: matches.bestOf, competitionId: matches.competitionId,
    playerAId: matches.playerAId, playerBId: matches.playerBId, opponentName: matches.opponentName,
  }).from(matches)
    .where(sql`${matches.status} = 'pending' AND (${matches.playerAId} = ${playerId} OR ${matches.playerBId} = ${playerId})`)
    .orderBy(asc(matches.round))
    .limit(20);
});

/**
 * v0.125 — Los dos datos de tutoriales en UNA consulta (el layout los pedía
 * por separado: dos viajes a la base en cada página para leer la misma fila).
 */
export const estadoTutoriales = cache(async (playerId: string): Promise<{ pendiente: boolean; vistos: string[] }> => {
  const r = await db.select({ visto: players.tutorialVistoAt, v: players.tutorialesVistos }).from(players).where(eq(players.id, playerId));
  return { pendiente: r.length > 0 && r[0].visto == null, vistos: (r[0]?.v ?? "").split(",").filter(Boolean) };
});

/** v0.60 — ¿le toca el tutorial de primera vez? Consulta aparte y mínima: el dato no viaja con el resto del jugador. */
export const tutorialPendiente = cache(async (playerId: string): Promise<boolean> => {
  const r = await db.select({ visto: players.tutorialVistoAt }).from(players).where(eq(players.id, playerId));
  return r.length > 0 && r[0].visto == null;
});

/** v0.61 — los tutoriales de página que ya vio. Aparte, como el general: no viaja con el jugador. */
export const tutorialesVistos = cache(async (playerId: string): Promise<string[]> => {
  const r = await db.select({ v: players.tutorialesVistos }).from(players).where(eq(players.id, playerId));
  return (r[0]?.v ?? "").split(",").filter(Boolean);
});

/**
 * v0.68 — Lo que alguien ha usado la web, para su Ball de uso (`lib/logros.ts`):
 * partidas jugadas (todas, sin filtro de ámbito), torneos en los que tiene
 * resultado y logros secretos encontrados. Una sola definición para el perfil
 * y el inicio, que antes podían dar Balls distintas (el perfil contaba solo
 * las partidas del ámbito elegido).
 */
export function usoDeJugador(snap: Snapshot, playerId: string) {
  const partidas = snap.matches.filter((m) => isPlayed(m) && (m.playerAId === playerId || m.playerBId === playerId)).length;
  const torneos = snap.tournaments.filter((t) => t.results.some((r) => r.playerId === playerId)).length;
  const logros = leerLogros(snap.playersById.get(playerId)?.logros).length;
  return { partidas, torneos, logros };
}

/**
 * v0.79 — Los emparejamientos importados (Trainer Hill). Si la tabla aún no
 * existe (no se ha lanzado la migración 0027), lista vacía: nada se rompe.
 */
const leerMatchupImports = unstable_cache(async () => {
  const { matchupImports } = await import("@/db/schema");
  return db.select().from(matchupImports);
}, ["matchup-imports-v1"], { tags: [TAG_META], revalidate: 3600 });

export async function loadMatchupImports() {
  try {
    return revivir(await leerMatchupImports());
  } catch {
    return [];
  }
}

/* =========================================================================
   v0.125 — MODO TORNEO: lo justo para apuntar rondas desde el móvil.

   Una sola tanda de consultas pequeñas, todas a la vez y ninguna sobre el
   historial entero: el torneo, MIS rondas (con sus juegos), mi resultado, los
   arquetipos, los nombres de los mazos y los mazos rivales más vistos en los
   torneos de los últimos 60 días (para ofrecerlos primero). Nada del
   snapshot: es la pantalla que se abre con mala cobertura.
   ========================================================================= */
export const loadModoTorneo = cache(async (torneoId: string, playerId: string) => {
  const hace60 = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const [tRows, rondas, juegos, resultados, archs, mazos, vistos, ultimo] = await Promise.all([
    db.select().from(tournaments).where(eq(tournaments.id, torneoId)),
    db.select().from(matches)
      .where(and(eq(matches.tournamentId, torneoId), eq(matches.playerAId, playerId), sql`${matches.playerBId} IS NULL`))
      .orderBy(asc(matches.round)),
    db.select().from(games)
      .where(sql`${games.matchId} IN (SELECT ${matches.id} FROM ${matches} WHERE ${matches.tournamentId} = ${torneoId} AND ${matches.playerAId} = ${playerId})`)
      .orderBy(asc(games.number)) as Promise<Game[]>,
    db.select().from(tournamentResults)
      .where(and(eq(tournamentResults.tournamentId, torneoId), eq(tournamentResults.playerId, playerId))) as Promise<TournamentResult[]>,
    loadArchetypes(),
    db.select({ id: decks.id, name: decks.name, archetypeId: decks.archetypeId, playerId: decks.playerId, retired: decks.retired }).from(decks),
    db.select({ a: matches.opponentArchetypeId, n: sql<number>`count(*)::int` }).from(matches)
      .where(sql`${matches.tournamentId} IS NOT NULL AND ${matches.opponentArchetypeId} IS NOT NULL AND ${matches.date} >= ${hace60}`)
      .groupBy(matches.opponentArchetypeId).orderBy(sql`count(*) desc`).limit(10),
    // v0.144 — el mazo de tu último torneo (otro que este), para traerlo ya elegido.
    db.select({ d: tournamentResults.deckId, a: tournamentResults.archetypeId }).from(tournamentResults)
      .innerJoin(tournaments, eq(tournaments.id, tournamentResults.tournamentId))
      .where(sql`${tournamentResults.playerId} = ${playerId} AND ${tournamentResults.tournamentId} <> ${torneoId} AND (${tournamentResults.deckId} IS NOT NULL OR ${tournamentResults.archetypeId} IS NOT NULL)`)
      .orderBy(sql`${tournaments.date} desc`).limit(1),
  ]);
  const porPartida = new Map<string, Game[]>();
  for (const g of juegos) {
    const l = porPartida.get(g.matchId);
    if (l) l.push(g); else porPartida.set(g.matchId, [g]);
  }
  const misRondas: MatchFull[] = rondas.map((m) => ({ ...m, games: porPartida.get(m.id) ?? [] }));
  return {
    torneo: tRows[0] ?? null,
    misRondas,
    miResultado: resultados[0] ?? null,
    arquetipos: archs,
    mazos,
    /** Ids de arquetipo rival, del más visto al menos. */
    masVistos: vistos.map((v) => v.a).filter((x): x is string => Boolean(x)),
    /** v0.144 — el mazo (id) o arquetipo (id) de tu último torneo. */
    ultimoMazo: ultimo[0] ? { deckId: ultimo[0].d ?? null, archetypeId: ultimo[0].a ?? null } : null,
  };
});

/* =========================================================================
   v0.131 — Para el centro de avisos: los torneos pasados (últimos 30 días) a
   los que este jugador dijo «iré» y en los que no tiene resultado. Una
   consulta pequeña; va en el layout, en la misma tanda que las demás.
   ========================================================================= */
export const torneosSinResultadoDe = cache(async (playerId: string): Promise<Array<{ id: string; nombre: string; fecha: string }>> => {
  try {
    const hoy = todayISO();
    const desde = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const filas = await db.select({ id: tournaments.id, nombre: tournaments.name, fecha: tournaments.date })
      .from(tournaments)
      .where(sql`${tournaments.date} < ${hoy} AND ${tournaments.date} >= ${desde}
        AND EXISTS (SELECT 1 FROM ${asistencias} WHERE ${asistencias.playerId} = ${playerId} AND ${asistencias.estado} = 'si'
          AND ${asistencias.item} = 'torneo:' || ${tournaments.id})
        AND NOT EXISTS (SELECT 1 FROM ${tournamentResults} WHERE ${tournamentResults.tournamentId} = ${tournaments.id} AND ${tournamentResults.playerId} = ${playerId})`)
      .orderBy(desc(tournaments.date))
      .limit(10);
    return filas;
  } catch {
    return []; // sin la tabla de asistencias (migración 0030), no hay aviso
  }
});

/* =========================================================================
   v0.136 — Para los avisos: los torneos a los que este jugador dijo «iré» en
   los próximos 3 días (hoy incluido), y el Regional (o mayor) importado más
   reciente si se jugó hace 4 días o menos. Consultas pequeñas, con try/catch.
   ========================================================================= */
export const torneosProximosDe = cache(async (playerId: string): Promise<Array<{ id: string; nombre: string; fecha: string }>> => {
  try {
    const hoy = todayISO();
    const hasta = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    return await db.select({ id: tournaments.id, nombre: tournaments.name, fecha: tournaments.date })
      .from(tournaments)
      .where(sql`${tournaments.date} >= ${hoy} AND ${tournaments.date} <= ${hasta}
        AND EXISTS (SELECT 1 FROM ${asistencias} WHERE ${asistencias.playerId} = ${playerId} AND ${asistencias.estado} = 'si'
          AND ${asistencias.item} = 'torneo:' || ${tournaments.id})`)
      .orderBy(asc(tournaments.date))
      .limit(3);
  } catch {
    return [];
  }
});

export const regionalReciente = cache(async (): Promise<{ nombre: string; fecha: string } | null> => {
  try {
    const desde = new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10);
    const [e] = await db.select({ nombre: metaEvents.name, fecha: metaEvents.date }).from(metaEvents)
      .where(sql`${metaEvents.date} >= ${desde} AND ${metaEvents.kind} IN ('regional', 'international', 'special', 'worlds')`)
      .orderBy(desc(metaEvents.date))
      .limit(1);
    return e ?? null;
  } catch {
    return null;
  }
});
