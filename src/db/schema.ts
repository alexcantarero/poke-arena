import { sql } from "drizzle-orm";
import {
  pgTable, text, integer, boolean, timestamp, jsonb, date, serial, index, uniqueIndex, primaryKey, real,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/* -------------------------------------------------------------------------
   Esquema de la liga.

   Un espacio de trabajo (vuestra liga) con jugadores que tienen cuenta
   propia, competiciones internas, y torneos de fuera —oficiales, de tienda
   u online— con el resultado de cada uno.

   Dos ideas que conviene tener claras antes de leer:

   · `matches` es una serie completa y `games` cada juego de dentro. El
     marcador nunca se guarda: se cuenta. Por eso corregir una partida vieja
     deja todo coherente sin tocar nada más.
   · `competitions` son vuestras competiciones internas; `tournaments` son
     eventos de fuera a los que va alguien del grupo. Son cosas distintas y
     por eso son tablas distintas.
   ------------------------------------------------------------------------- */

/* ------------------------------------------------------------- la liga --- */

/** Configuración global. Una única fila, con id = "default". */
export const settings = pgTable("settings", {
  id: text("id").primaryKey().default("default"),
  name: text("name").notNull().default("Liga Arena"),
  season: text("season").notNull().default("Temporada 1"),
  /** Temporada de Play! Pokémon en curso, para los CP: 2027, 2028… */
  cpSeason: integer("cp_season").notNull().default(2027),
  ptsWin: integer("pts_win").notNull().default(3),
  ptsTie: integer("pts_tie").notNull().default(1),
  ptsLoss: integer("pts_loss").notNull().default(0),
  eloStart: integer("elo_start").notNull().default(1000),
  eloK: integer("elo_k").notNull().default(24),
  /**
   * Qué partidas mueven el Elo: `all` · `competitive` · `tournaments`.
   *
   * La petición era «que los amistosos no cuenten». En la app hay tres clases
   * de partida —competición interna, torneo de fuera y suelta— así que la
   * lectura literal («solo torneos») dejaría el ranking casi vacío en una liga
   * que juega sobre todo sus propias jornadas. Por eso el valor por defecto es
   * `competitive`: cuenta liga y torneos, y deja fuera los amistosos, que es
   * lo que se pedía. `tournaments` existe para quien quiera la versión
   * estricta.
   */
  eloScope: text("elo_scope").notNull().default("competitive"),
  /**
   * Fecha de corte del Elo: las partidas anteriores no cuentan.
   *
   * Es la forma de «resetear» el Elo sin borrar nada. El Elo no está
   * guardado en ninguna parte —se recalcula desde las partidas en cada
   * carga—, así que no hay un número que poner a cero: lo que se hace es
   * decirle desde cuándo mirar. Todos vuelven al Elo inicial y a partir de
   * ahí se construye de nuevo.
   *
   * Nula por defecto, que quiere decir «desde el principio». Y reversible:
   * se quita la fecha y vuelve todo, porque las partidas siguen ahí.
   */
  eloSince: date("elo_since"),
  /**
   * v0.25 — «El último Regional» de Inicio, elegido a mano por un organizador
   * (id de `meta_events`). Nulo = el más reciente, como antes.
   */
  featuredRegionalId: text("featured_regional_id"),
  /**
   * v0.18 — Inicio de la temporada del ladder: el último «reset global».
   * El historial anterior no se borra; la gráfica del líder empieza aquí.
   */
  ladderSince: timestamp("ladder_since", { withTimezone: true }),
  /** Zona de clasificación, para el panel de ruta al Mundial. */
  ratingZone: text("rating_zone").notNull().default("europe"),
  /** Si está abierta, cualquiera con el enlace de invitación puede darse de alta. */
  registrationOpen: boolean("registration_open").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ---------------------------------------------------------- jugadores --- */

/**
 * Un jugador ES una cuenta. No hay tabla de usuarios aparte porque la app
 * sirve a una sola liga; el día que sirva a varias, esta tabla se parte en
 * `users` + `league_members` y el resto del esquema no se entera.
 */
export const players = pgTable("players", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),

  /* --- credenciales --- */
  /** En minúsculas y sin espacios. Único. Nulo solo en jugadores heredados. */
  email: text("email"),
  /** scrypt: "salt:hash" en hexadecimal. Nunca la contraseña en claro. */
  passwordHash: text("password_hash"),

  /* --- papel dentro de la liga --- */
  /** owner · admin · player */
  role: text("role").notNull().default("player"),
  active: boolean("active").notNull().default(true),

  /* --- seguridad --- */
  loginAttempts: integer("login_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { mode: "date" }),
  sessionVersion: integer("session_version").notNull().default(1),

  /* --- perfil --- */
  color: text("color").notNull().default("#f0b429"),
  /** none · pokemon · image */
  avatarKind: text("avatar_kind").notNull().default("none"),
  /** Slug del Pokémon, o URL de la imagen, según avatarKind. */
  avatarValue: text("avatar_value").notNull().default(""),
  bio: text("bio").notNull().default(""),
  favoriteArchetypeId: text("favorite_archetype_id"),
  /** Nombre de jugador en Play! Pokémon, para casar resultados oficiales. */
  playerTag: text("player_tag"),
  /** Titular actual del Cinturón; se mantiene en la misma transacción que su estado. */
  beltHolder: boolean("belt_holder").notNull().default(false),
  /**
   * v0.36 — el nick con el que juega en play.limitlesstcg.com.
   *
   * Sirve para encontrarle en las clasificaciones publicadas y traerse su
   * resultado sin que lo teclee. Índice único (en minúsculas y solo para los
   * no nulos) en `drizzle/0017_v0_36_0.sql`: dos personas con el mismo nick
   * harían que un resultado se le asignara a quien saliera primero.
   *
   * NO es un dato público de la liga: va en `PUBLIC_PLAYER_COLUMNS` porque
   * cada uno lo pone en su perfil y es su nombre en una web pública, pero si
   * algún día deja de serlo, quitarlo de ahí es todo lo que hay que hacer.
   */
  limitlessHandle: text("limitless_handle"),

  /* --- ladder manual ---
     El rango que cada uno se pone a mano para picarse, de 1500 (Bronce) a
     2000 (Challenger). NO es el Elo de la liga: ese lo calcula stats.ts desde
     las partidas y no se puede tocar. Son dos números distintos a propósito. */
  ladderElo: integer("ladder_elo"),
  ladderEloUpdatedAt: timestamp("ladder_elo_updated_at", { withTimezone: true }),
  ladderNote: text("ladder_note").notNull().default(""),

  /* --- v0.17: puesto en la clasificación oficial de CP ---
     Lo pone cada uno a mano (o un organizador): Play! Pokémon no publica el
     ranking por API y pokemon.com prohíbe extraerlo. Nulo = sin apuntar. */
  rankSpain: integer("rank_spain"),
  rankEurope: integer("rank_europe"),
  rankZoneUpdatedAt: timestamp("rank_zone_updated_at", { withTimezone: true }),

  /** v0.60 — cuándo vio el tutorial de primera vez. Nulo = aún no: le sale al entrar (una vez por cuenta, no por navegador). */
  tutorialVistoAt: timestamp("tutorial_visto_at", { withTimezone: true }),
  /** v0.61 — los tutoriales de página ya vistos, por clave y separados por comas («inicio,ranking»). */
  tutorialesVistos: text("tutoriales_vistos").notNull().default(""),
  /** v0.65 — los logros secretos encontrados, por clave y separados por comas
      («psyduck,voltorb»). Públicos: el sentido es enseñarlos en el perfil. */
  logros: text("logros").notNull().default(""),
  /** v0.94 — título visible elegido por el jugador. */
  profileTitle: text("profile_title").notNull().default(""),

  joined: date("joined").notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("players_email_idx").on(t.email),
  uniqueIndex("players_belt_holder_idx").on(t.beltHolder).where(sql`${t.beltHolder}`),
]);

/**
 * Invitaciones. El token es la parte secreta del enlace
 * `/registro/<token>`; se genera aleatorio y no se puede adivinar.
 */
export const invites = pgTable("invites", {
  token: text("token").primaryKey(),
  /** Etiqueta libre para acordarse de a quién se le mandó. */
  label: text("label").notNull().default(""),
  /** Papel con el que entra quien la use. */
  role: text("role").notNull().default("player"),
  /** 0 = sin límite. */
  maxUses: integer("max_uses").notNull().default(1),
  uses: integer("uses").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revoked: boolean("revoked").notNull().default(false),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------- v0.67: recuperación --- */

/**
 * Enlaces para recuperar la contraseña. Los crea un organizador para una
 * persona concreta y valen una vez durante 24 horas (`lib/recuperacion.ts`).
 * Se guarda el HASH (SHA-256) del token, nunca el token: quien pudiera leer
 * esta tabla no podría usar un enlace pendiente.
 */
export const passwordResets = pgTable("password_resets", {
  tokenHash: text("token_hash").primaryKey(),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("password_resets_player_idx").on(t.playerId)]);

/* --------------------------------------------------------- arquetipos --- */

/** Arquetipo = Pokémon principal (+ secundario). Es la unidad de las estadísticas. */
export const archetypes = pgTable("archetypes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Slug del Pokémon principal, tal como lo nombra Limitless: "raging-bolt". */
  main: text("main").notNull().default(""),
  secondary: text("secondary").notNull().default(""),
  /** Tipo de energía, solo para colorear: grass, fire, water… */
  type: text("type").notNull().default("colorless"),
  limitlessId: text("limitless_id"),
  /**
   * v0.21 — Arquetipo principal del que este es una variante («Slowking /
   * Drapion» → «Slowking»). Nulo = es principal. Ver `lib/arquetipos.ts`.
   */
  parentId: text("parent_id").references((): AnyPgColumn => archetypes.id, { onDelete: "set null" }),
});

/**
 * Un mazo. Puede ser de alguien o de la liga entera.
 *
 * `playerId` nulo = mazo de la biblioteca compartida: no es de nadie, lo ve y
 * lo puede elegir cualquiera, y sirve tanto para decir «yo jugué esto» como
 * para decir «mi rival llevaba esto». Era el punto de la lista de Alex: «crear
 * mazos sin tener que asignarse a mi perfil… y sobre todo poner que lo usan
 * los rivales».
 *
 * Los mazos que ya existían conservan su dueño, así que nada cambia de sitio.
 * Para tener los tuyos a mano sin apropiártelos está `deck_favorites`.
 */
export const decks = pgTable("decks", {
  id: text("id").primaryKey(),
  /** Nulo = de la biblioteca compartida. */
  playerId: text("player_id").references(() => players.id, { onDelete: "cascade" }),
  archetypeId: text("archetype_id").notNull().references(() => archetypes.id),
  name: text("name").notNull(),
  list: text("list").notNull().default(""),
  /** La lista ya interpretada: { total, pokemon[], trainer[], energy[] }. */
  listJson: jsonb("list_json"),
  /** v0.59 — comentarios de la lista: por qué tal carta, qué cambiar, contra qué cuidado. */
  notes: text("notes").notNull().default(""),
  format: text("format").notNull().default("standard"),
  retired: boolean("retired").notNull().default(false),
  liveWins: integer("live_wins").notNull().default(0),
  liveLosses: integer("live_losses").notNull().default(0),
  created: date("created").notNull(),
  /** Quién lo metió. En un mazo compartido es lo único que dice de dónde salió. */
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
}, (t) => [index("decks_player_idx").on(t.playerId)]);

/**
 * Mazos marcados como favoritos por alguien.
 *
 * Es la lista corta que sale primero en los selectores. Un favorito no implica
 * propiedad: puedes marcar un mazo compartido sin que deje de ser de todos.
 */
export const deckFavorites = pgTable("deck_favorites", {
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("deck_fav_unique_idx").on(t.playerId, t.deckId),
  index("deck_fav_player_idx").on(t.playerId),
]);

/**
 * v0.17 — Jugadores que alguien sigue («favoritos»).
 *
 * Pensado para cuando la liga crezca: cada uno marca a quien quiere ver y el
 * Ranking se puede recortar a esa lista. Es de quien marca: nadie más ve a
 * quién sigues.
 */
export const playerFavorites = pgTable("player_favorites", {
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  favoriteId: text("favorite_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("player_fav_unique_idx").on(t.playerId, t.favoriteId),
  index("player_fav_player_idx").on(t.playerId),
]);

/* --------------------------------------------- competiciones internas --- */

export const competitions = pgTable("competitions", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** league · swiss · bracket · casual */
  kind: text("kind").notNull().default("league"),
  bestOf: integer("best_of").notNull().default(3),
  /** live · done */
  status: text("status").notNull().default("live"),
  start: date("start").notNull(),
  end: date("end"),
  rounds: integer("rounds").notNull().default(0),
  topCut: integer("top_cut").notNull().default(0),
  /** v0.23 — mazo_fijo · tres_mazos · equipos. Ver `lib/modalidades.ts`. */
  modality: text("modality").notNull().default("mazo_fijo"),
});

/**
 * v0.23 — Equipos de una liga «Duelo por equipos». `members` en orden: el
 * puesto 1 juega contra el puesto 1 del otro equipo, y así. Tabla aparte
 * (no columna en `competition_players`) porque `saveCompetition` borra y
 * rehace esas filas en cada edición.
 */
export const competitionTeams = pgTable("competition_teams", {
  id: text("id").primaryKey(),
  competitionId: text("competition_id").notNull().references(() => competitions.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  members: jsonb("members").$type<string[]>().notNull().default([]),
}, (t) => [index("competition_teams_comp_idx").on(t.competitionId)]);

export const competitionPlayers = pgTable("competition_players", {
  competitionId: text("competition_id").notNull().references(() => competitions.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  seed: integer("seed").notNull().default(0),
  dropped: boolean("dropped").notNull().default(false),
}, (t) => [index("cp_comp_idx").on(t.competitionId)]);

/* =========================================================================
   v0.116 — Liga por divisiones (migración 0033).

   Una TEMPORADA reúne varias divisiones; cada división es una competición
   normal (`competitions`, kind "league"), así que la clasificación, las
   jornadas, los resultados y los avisos de Discord ya existentes sirven tal
   cual. Aquí solo vive lo que no cabe en una competición: la inscripción
   (con lista de espera), el sorteo y a qué nivel va cada competición.
   ========================================================================= */
export const ligaTemporadas = pgTable("liga_temporadas", {
  id: text("id").primaryKey(),
  numero: integer("numero").notNull(),
  nombre: text("nombre").notNull(),
  /** inscripcion · en_curso · cerrada */
  estado: text("estado").notNull().default("inscripcion"),
  maxPorDivision: integer("max_por_division").notNull().default(6),
  bestOf: integer("best_of").notNull().default(3),
  /** Fecha de la primera jornada; las demás, una por semana. */
  inicio: date("inicio").notNull(),
  /** El sorteo: con la misma semilla sale el mismo reparto. Nula hasta sortear. */
  semilla: text("semilla"),
  creadaAt: timestamp("creada_at", { withTimezone: true }).notNull().defaultNow(),
  empezadaAt: timestamp("empezada_at", { withTimezone: true }),
  cerradaAt: timestamp("cerrada_at", { withTimezone: true }),
  campeonId: text("campeon_id").references(() => players.id, { onDelete: "set null" }),
});

export const ligaInscripciones = pgTable("liga_inscripciones", {
  temporadaId: text("temporada_id").notNull().references(() => ligaTemporadas.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  /** inscrito (entra en esta temporada) · espera (se apuntó con la liga ya empezada) */
  estado: text("estado").notNull().default("inscrito"),
  inscritaAt: timestamp("inscrita_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.temporadaId, t.playerId] })]);

export const ligaDivisiones = pgTable("liga_divisiones", {
  temporadaId: text("temporada_id").notNull().references(() => ligaTemporadas.id, { onDelete: "cascade" }),
  /** 1 = la de arriba. */
  nivel: integer("nivel").notNull(),
  competitionId: text("competition_id").notNull().references(() => competitions.id, { onDelete: "cascade" }),
  /** La clasificación final (ids, del 1.º al último), al cerrar la temporada. */
  ordenFinal: jsonb("orden_final").$type<string[]>(),
}, (t) => [primaryKey({ columns: [t.temporadaId, t.nivel] })]);

/** v0.117 — El post del foro de Discord de cada enfrentamiento de la liga
    (migración 0034). Tabla aparte, y no una columna en `matches`: así una
    base sin migrar no rompe la lectura de las partidas. */
export const discordHilos = pgTable("discord_hilos", {
  matchId: text("match_id").primaryKey().references(() => matches.id, { onDelete: "cascade" }),
  hiloId: text("hilo_id").notNull(),
  creadoAt: timestamp("creado_at", { withTimezone: true }).notNull().defaultNow(),
});

/** v0.123 — Causas de una derrota (o de un mal resultado), por partida y por
    jugador (migración 0035). Tabla aparte: sin migrar, las partidas se leen igual. */
export const matchCausas = pgTable("match_causas", {
  matchId: text("match_id").notNull().references(() => matches.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  causas: jsonb("causas").$type<string[]>().notNull(),
  creadoAt: timestamp("creado_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.matchId, t.playerId] })]);

/** v0.124 — La dirección postal de un torneo (migración 0036). Tabla aparte y
    no una columna de `tournaments`: sin migrar, los torneos se leen igual (una
    columna nueva sin migrar tumbaría todas las pantallas, como el 4/11). */
export const tournamentDirecciones = pgTable("tournament_direcciones", {
  tournamentId: text("tournament_id").primaryKey().references(() => tournaments.id, { onDelete: "cascade" }),
  direccion: text("direccion").notNull(),
});

/** v0.124 — El nombre de cada jugador en Play! Pokémon, para casar la
    clasificación oficial pegada (migración 0036). Tabla aparte, y fuera de
    `PublicPlayer`: es un nombre real y solo lo ven su dueño y los organizadores. */
export const playerNombresOficiales = pgTable("player_nombres_oficiales", {
  playerId: text("player_id").primaryKey().references(() => players.id, { onDelete: "cascade" }),
  nombre: text("nombre").notNull(),
});

/** v0.135 — Ajustes sueltos clave → valor (migración 0037). Tabla aparte, como las
    de la v0.124: sin migrar, la app funciona con los valores por defecto. */
export const ajustesExtra = pgTable("ajustes_extra", {
  clave: text("clave").primaryKey(),
  valor: text("valor").notNull().default(""),
});

/** v0.137 — Votos de dificultad de cada mazo (1 muy fácil … 5 muy difícil), uno por jugador (migración 0038). */
export const deckDificultad = pgTable("deck_dificultad", {
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  nivel: integer("nivel").notNull(),
}, (t) => [primaryKey({ columns: [t.deckId, t.playerId] })]);

/** v0.137 — Sesiones del PTCG Live: victorias y derrotas entre dos fechas, con el rango del ladder de esas fechas (migración 0038). */
export const liveSesiones = pgTable("live_sesiones", {
  id: text("id").primaryKey(),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  desde: date("desde").notNull(),
  hasta: date("hasta").notNull(),
  /** El rango del ladder representativo de esas fechas; null si no se sabía. */
  rango: integer("rango"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("live_sesiones_deck_idx").on(t.deckId)]);

/** v0.138 — Predicciones registradas del modelo de cruces, para medir su acierto después (migración 0039). */
export const predicciones = pgTable("predicciones", {
  matchId: text("match_id").primaryKey().references(() => matches.id, { onDelete: "cascade" }),
  fecha: date("fecha").notNull(),
  mazoA: text("mazo_a").notNull(),
  mazoB: text("mazo_b").notNull(),
  /** Probabilidad de que gane A, con los datos anteriores a `fecha`. */
  p: real("p").notNull(),
  /** Tamaño de muestra efectivo detrás. */
  nEf: real("n_ef").notNull().default(0),
  /** Lo que pasó para A: 1, 0 o 0,5. */
  resultado: real("resultado"),
  parametros: text("parametros").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** v0.140 — Suscripciones a notificaciones push, una por navegador (migración 0040). */
export const pushSuscripciones = pgTable("push_suscripciones", {
  endpoint: text("endpoint").primaryKey(),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("push_suscripciones_player_idx").on(t.playerId)]);

/** v0.140 — Avisos push ya enviados, para no repetir el mismo (clave única por aviso y persona). */
export const pushEnviados = pgTable("push_enviados", {
  clave: text("clave").primaryKey(),
  enviadoAt: timestamp("enviado_at", { withTimezone: true }).notNull().defaultNow(),
});

/** v0.140 — Confirmación de resultados de liga: quien apunta y el rival que confirma (migración 0040). */
export const confirmacionesLiga = pgTable("confirmaciones_liga", {
  matchId: text("match_id").primaryKey().references(() => matches.id, { onDelete: "cascade" }),
  reportadoPor: text("reportado_por").notNull().references(() => players.id, { onDelete: "cascade" }),
  rivalId: text("rival_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  reportadoAt: timestamp("reportado_at", { withTimezone: true }).notNull().defaultNow(),
  /** «pendiente», «confirmado» o «discutido». */
  estado: text("estado").notNull().default("pendiente"),
  resueltoAt: timestamp("resuelto_at", { withTimezone: true }),
});

/** v0.144 — Rondas de torneo apuntadas por otro del grupo, pendientes de que su dueño las confirme (migración 0042). */
export const rondasPorOtro = pgTable("rondas_por_otro", {
  matchId: text("match_id").primaryKey().references(() => matches.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  apuntadaPor: text("apuntada_por").notNull().references(() => players.id, { onDelete: "cascade" }),
  /** pendiente · confirmada · corregida */
  estado: text("estado").notNull().default("pendiente"),
  creadaAt: timestamp("creada_at", { withTimezone: true }).notNull().defaultNow(),
  resueltaAt: timestamp("resuelta_at", { withTimezone: true }),
}, (t) => [index("rondas_por_otro_player_idx").on(t.playerId, t.estado)]);

/** v0.143 — Cada partida importada del PTCG Live (migración 0041). Del rival, solo el arquetipo: nunca su nick. */
export const livePartidas = pgTable("live_partidas", {
  id: text("id").primaryKey(),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  sesionId: text("sesion_id").references(() => liveSesiones.id, { onDelete: "cascade" }),
  archetypeId: text("archetype_id").notNull(),
  rivalArchetypeId: text("rival_archetype_id"),
  /** w · l */
  resultado: text("resultado").notNull(),
  empece: boolean("empece"),
  fecha: date("fecha").notNull(),
  rango: integer("rango"),
  /** Huella del texto de la partida, para no contarla dos veces. */
  huella: text("huella").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("live_partidas_huella_idx").on(t.playerId, t.huella), index("live_partidas_fecha_idx").on(t.fecha)]);

/** v0.145.1 — CP oficiales importados por jugador y temporada. */
export const playerOfficialCp = pgTable("player_official_cp", {
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  cp: integer("cp").notNull(),
  sourceZone: text("source_zone").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.playerId, t.season] }),
  index("player_official_cp_season_idx").on(t.season),
]);

export const beltRegistrations = pgTable("belt_registrations", {
  eventId: text("event_id").notNull(),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.eventId, t.playerId] })]);

export const beltState = pgTable("belt_state", {
  id: text("id").primaryKey(),
  currentEventId: text("current_event_id").references(() => competitions.id, { onDelete: "set null" }),
  lastDefendedAt: timestamp("last_defended_at", { withTimezone: true }),
  vacantSince: timestamp("vacant_since", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const beltChallenges = pgTable("belt_challenges", {
  id: text("id").primaryKey(),
  challengerId: text("challenger_id").notNull().references(() => players.id),
  championId: text("champion_id").notNull().references(() => players.id),
  status: text("status").notNull().default("pending"),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  resultWinnerId: text("result_winner_id").references(() => players.id),
  resultReportedBy: text("result_reported_by").references(() => players.id),
  resultReportedAt: timestamp("result_reported_at", { withTimezone: true }),
  resultConfirmedBy: text("result_confirmed_by").references(() => players.id),
  resultConfirmedAt: timestamp("result_confirmed_at", { withTimezone: true }),
  resultDisputedBy: text("result_disputed_by").references(() => players.id),
  resultDisputedAt: timestamp("result_disputed_at", { withTimezone: true }),
}, (t) => [
  index("belt_challenges_status_requested_idx").on(t.status, t.requestedAt),
  uniqueIndex("belt_challenges_holder_open_idx").on(t.championId)
    .where(sql`${t.status} in ('pending', 'accepted', 'result_pending')`),
  uniqueIndex("belt_challenges_challenger_open_idx").on(t.challengerId)
    .where(sql`${t.status} in ('pending', 'accepted', 'result_pending')`),
]);

/**
 * v0.19 — Historial de resets de temporada del ladder. `settings.ladder_since`
 * solo guarda el último; esto guarda todos, para marcarlos en la gráfica.
 */
export const seasonResets = pgTable("season_resets", {
  id: text("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
});

/**
 * v0.18 — El mazo con el que cada uno juega una liga, declarado y BLOQUEADO.
 *
 * Tabla aparte y no columnas en `competition_players`: `saveCompetition`
 * borra y vuelve a crear esas filas cada vez que se edita la competición, y
 * con ellas se iría el mazo bloqueado.
 *
 * Privado: solo lo ven su dueño y los organizadores. Por eso NO entra en el
 * snapshot (que acaba serializado en el HTML): se pide con `leagueDecksOf`
 * y se filtra por permisos en el servidor.
 */
export const leagueDecks = pgTable("league_decks", {
  competitionId: text("competition_id").notNull().references(() => competitions.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  deckId: text("deck_id").references(() => decks.id, { onDelete: "set null" }),
  archetypeId: text("archetype_id").references(() => archetypes.id, { onDelete: "set null" }),
  lockedAt: timestamp("locked_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  /** v0.23 — 1 a 3. «Bo3 · hasta 3 mazos» usa varios; las demás, solo el 1. */
  slot: integer("slot").notNull().default(1),
}, (t) => [uniqueIndex("league_decks_slot_idx").on(t.competitionId, t.playerId, t.slot)]);

/* ------------------------------------------------------------ partidas --- */

/** Un enfrentamiento: la serie completa (Bo1, Bo3 o Bo5). */
export const matches = pgTable("matches", {
  id: text("id").primaryKey(),
  competitionId: text("competition_id").references(() => competitions.id, { onDelete: "set null" }),
  /** Si la partida se jugó dentro de un torneo de fuera, queda enlazada aquí. */
  tournamentId: text("tournament_id").references(() => tournaments.id, { onDelete: "set null" }),
  round: integer("round").notNull().default(0),
  date: date("date").notNull(),
  playerAId: text("player_a_id").notNull().references(() => players.id),
  /** Nulo cuando el rival es de fuera de la liga; entonces se usa opponentName. */
  playerBId: text("player_b_id").references(() => players.id),
  /** Rival externo: solo su nombre y su mazo, para las estadísticas de metagame. */
  opponentName: text("opponent_name"),
  /**
   * v0.15 — En una ronda de torneo, el rival cuando es alguien del grupo.
   *
   * `playerBId` se queda nulo a propósito: la ronda sigue siendo «tu» ronda
   * del torneo (índice único por torneo + jugador + ronda, récord y mazo
   * heredado), y no una partida interna que mueva Elo. Esta columna solo
   * enlaza al perfil y alimenta el mapa de enfrentamientos directos.
   * `opponentName` se sigue rellenando con su nombre.
   */
  opponentPlayerId: text("opponent_player_id").references(() => players.id, { onDelete: "set null" }),
  deckAId: text("deck_a_id").references(() => decks.id, { onDelete: "set null" }),
  deckBId: text("deck_b_id").references(() => decks.id, { onDelete: "set null" }),
  /**
   * Tu propio arquetipo, cuando lo que jugaste no tiene mazo registrado.
   *
   * Mismo patrón que `opponentArchetypeId`, pero para tu lado: "bloquear el
   * mismo mazo para todo el torneo" tenía que funcionar también eligiendo
   * solo el arquetipo, sin lista de 60 cartas. Mutuamente excluyente con
   * `deckAId` — o uno o el otro, nunca los dos.
   */
  archetypeAId: text("archetype_a_id").references(() => archetypes.id, { onDelete: "set null" }),
  /** Arquetipo del rival externo, que no tiene mazo registrado en la app. */
  opponentArchetypeId: text("opponent_archetype_id").references(() => archetypes.id, { onDelete: "set null" }),
  bestOf: integer("best_of").notNull().default(3),
  /** scheduled · done */
  status: text("status").notNull().default("done"),
  /**
   * Resultado de la serie declarado a mano: "a" · "b" · "tie" · null.
   *
   * Existe para el registro rápido de rondas de torneo, donde a veces solo se
   * sabe "esta ronda la gané" y no el desglose juego a juego. Si hay filas en
   * `games`, manda el desglose y esta columna se ignora: el marcador se sigue
   * contando, nunca se guarda.
   *
   * Y resuelve una ambigüedad que si no es irresoluble: un 1-1 esperando el
   * tercer juego y un 1-1 con el tiempo agotado tienen los mismos juegos
   * apuntados, pero uno es una ronda a medias y el otro un empate.
   */
  seriesResult: text("series_result"),
  /**
   * Quién salió primero en el primer juego: "a" · "b" · "".
   *
   * En una ronda de suizo el orden del primer juego lo decide la moneda y es
   * el dato que se recuerda ("salí primero y perdí igual"); del segundo y el
   * tercero ya lo decide el resultado anterior. Vive aquí y no solo en
   * `games.first` porque el registro rápido de una ronda apunta el resultado
   * de la serie sin desglosar juegos, y entonces no hay ninguna fila de
   * `games` donde meterlo.
   *
   * Si hay juegos, `games[0].first` es la fuente buena y esto es una copia.
   */
  firstTurn: text("first_turn").notNull().default(""),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** v0.54 — el rastro de correcciones: quién cambió el resultado por última vez, y cuándo. Nulo = nunca se corrigió. */
  updatedBy: text("updated_by").references(() => players.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
}, (t) => [
  index("matches_comp_idx").on(t.competitionId),
  index("matches_tour_idx").on(t.tournamentId),
  index("matches_a_idx").on(t.playerAId),
  index("matches_opp_player_idx").on(t.opponentPlayerId),
  index("matches_b_idx").on(t.playerBId),
  index("matches_date_idx").on(t.date),
  // Una ronda de un torneo es única por jugador: evita duplicar la ronda 3 de
  // un doble toque en el móvil. Parcial, porque las partidas de liga no llevan
  // torneo y comparten `round` sin problema.
  uniqueIndex("matches_tour_round_idx")
    .on(t.tournamentId, t.playerAId, t.round)
    .where(sql`${t.tournamentId} is not null`),
]);

/** Cada juego individual dentro de la serie. Aquí vive el detalle fino. */
export const games = pgTable("games", {
  id: serial("id").primaryKey(),
  matchId: text("match_id").notNull().references(() => matches.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  /** "a" · "b" · "tie" */
  winner: text("winner").notNull(),
  /** "a" · "b" · "" — quién empezó. Alimenta la ventaja del primer turno. */
  first: text("first").notNull().default(""),
  mulligansA: integer("mulligans_a").notNull().default(0),
  mulligansB: integer("mulligans_b").notNull().default(0),
  /** Premios que le quedaban al perdedor (0-6). */
  /**
   * v0.30 — premios que cogió cada uno en ESTE juego, 0–6. Nulo = no se
   * apuntó, que no es lo mismo que cero.
   *
   * Sustituyen a `prizes_left`, que era una sola columna (no distinguía
   * lados) y que nunca llegó a rellenarse: la acción la leía pero ningún
   * formulario la enviaba. La migración 0016 la borra si está vacía.
   */
  prizesA: integer("prizes_a"),
  prizesB: integer("prizes_b"),
  /**
   * v0.30 — ¿recibió este jugador una penalización de premios?
   *
   * Ojo al sentido: la penalización la SUFRE quien está marcado y BENEFICIA
   * al otro, cuyo objetivo baja de 6 a 4. No le da premios a nadie. Se
   * guarda el hecho en crudo y el objetivo se deriva en `lib/premios.ts`,
   * para que un cambio de reglamento no invalide lo ya guardado.
   */
  penaltyA: boolean("penalty_a").notNull().default(false),
  penaltyB: boolean("penalty_b").notNull().default(false),
  turns: integer("turns"),
  note: text("note").notNull().default(""),
  /** v0.25 — arquetipo de cada lado EN ESTE JUEGO (nulo = el de la serie). */
  archetypeAId: text("archetype_a_id").references(() => archetypes.id, { onDelete: "set null" }),
  archetypeBId: text("archetype_b_id").references(() => archetypes.id, { onDelete: "set null" }),
}, (t) => [index("games_match_idx").on(t.matchId)]);

/* ------------------------------------------------- torneos de fuera --- */

/**
 * Un torneo al que va alguien del grupo: oficial, de tienda u online.
 * Es solo la cabecera del evento; lo que hizo cada uno va en
 * `tournamentResults`, así que varios podéis compartir el mismo torneo.
 */
export const tournaments = pgTable("tournaments", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /**
   * league_challenge · league_cup · pokemon_challenge · pokemon_cup ·
   * regional · special · international · worlds · store · online · other
   *
   * Los tipos que dan Championship Points y su equivalencia están en
   * src/data/cp-<temporada>.json, no aquí.
   */
  kind: text("kind").notNull().default("store"),
  /**
   * En qué punto del ciclo está: `draft` · `open` · `closed`.
   *
   * Es lo que ordena el trabajo. Se crea la cabecera (borrador), se abre
   * cuando empieza el evento y se van apuntando rondas, y se cierra cuando ya
   * está el puesto final. Un torneo cerrado no acepta rondas nuevas: es la
   * diferencia entre «esto todavía se mueve» y «esto ya es historia», y sin
   * ella no se sabe si un torneo sin puesto es que acabó mal o que falta
   * rellenarlo.
   *
   * `open` por defecto para que los torneos que ya existían sigan
   * comportándose igual que antes.
   */
  status: text("status").notNull().default("open"),
  /** Cuándo se cerró, para poder decir «cerrado el 3 de marzo». */
  closedAt: timestamp("closed_at", { withTimezone: true }),
  /** onsite · online */
  scope: text("scope").notNull().default("onsite"),
  /** standard · expanded · glc · limited · other */
  format: text("format").notNull().default("standard"),
  /** Formato de serie del torneo: 1, 3 o 5. */
  bestOf: integer("best_of").notNull().default(3),
  /** v0.57 — formato del TOP CUT, si es distinto del suizo (lo típico en online: suizo Bo1, corte Bo3). Nulo = igual que el suizo. */
  bestOfTop: integer("best_of_top"),
  date: date("date").notNull(),
  endDate: date("end_date"),
  /** "HH:MM" en 24h, hora local del evento. Nulo si no se sabe. */
  startTime: text("start_time"),
  /** Precio de la entrada, en céntimos (500 = 5,00 €). Nulo si no se sabe o fue gratis sin anotar. */
  entryFeeCents: integer("entry_fee_cents"),
  /** Tienda, sede o plataforma online. */
  venue: text("venue").notNull().default(""),
  city: text("city").notNull().default(""),
  country: text("country").notNull().default(""),
  organizer: text("organizer").notNull().default(""),
  /** Enlace al torneo en RK9, Limitless o donde esté. */
  url: text("url").notNull().default(""),
  /** Cuánta gente hubo. Determina qué tramos de CP se reparten. */
  playerCount: integer("player_count"),
  rounds: integer("rounds"),
  /**
   * v0.45 — cuántas de las `rounds` son de una SEGUNDA fase suiza, cuando el
   * torneo la tiene y no sale de la tabla oficial (p. ej. un online de 8 + 3
   * rondas y top 8). `rounds` sigue siendo el TOTAL de rondas suizas, como
   * siempre: así el resto de la app no cambia. Nulo = sin segunda fase propia.
   */
  roundsPhase2: integer("rounds_phase2"),
  topCut: integer("top_cut"),
  /**
   * v0.47 — cómo se pasa de fase en una estructura propia: con estos puntos
   * o más, o el top N, lo que dé MÁS gente. Nulo = no se dijo. Solo se usan
   * con `rounds_phase2`: en un torneo oficial los pone el reglamento.
   */
  phase2Points: integer("phase2_points"),
  phase2Top: integer("phase2_top"),
  /** v0.47 — puntos para el top cut (o el top `top_cut`, lo que dé más). */
  cutPoints: integer("cut_points"),
  /** Temporada de Play! Pokémon a la que cuenta. */
  season: integer("season"),
  division: text("division").notNull().default("masters"),
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("tournaments_date_idx").on(t.date),
  index("tournaments_kind_idx").on(t.kind),
  index("tournaments_season_idx").on(t.season),
]);

/** Lo que hizo un jugador del grupo en un torneo. */
export const tournamentResults = pgTable("tournament_results", {
  id: text("id").primaryKey(),
  tournamentId: text("tournament_id").notNull().references(() => tournaments.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  /** Puesto final. Nulo si se retiró antes de que hubiera clasificación. */
  placement: integer("placement"),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  ties: integer("ties").notNull().default(0),
  /** Mazo registrado en la app, si lo hay. */
  deckId: text("deck_id").references(() => decks.id, { onDelete: "set null" }),
  /** Arquetipo, por si jugó algo que no tiene registrado como mazo. */
  archetypeId: text("archetype_id").references(() => archetypes.id, { onDelete: "set null" }),
  /**
   * Championship Points ganados. Se puede teclear a mano, o dejar que lo
   * calcule la app a partir del tipo de torneo y el puesto.
   */
  cpEarned: integer("cp_earned").notNull().default(0),
  /** true si el número lo puso una persona y no debe recalcularse. */
  cpManual: boolean("cp_manual").notNull().default(false),
  /** Premios, en texto libre: "3 sobres y un playmat". */
  prizes: text("prizes").notNull().default(""),
  notes: text("notes").notNull().default(""),
  dropped: boolean("dropped").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("tr_unique_idx").on(t.tournamentId, t.playerId),
  index("tr_player_idx").on(t.playerId),
]);

/* ------------------------------------------------------- ladder manual --- */

/**
 * Cada cambio de rango deja una fila aquí. `players.ladderElo` es el valor
 * actual; esto es el historial, y es lo que permite pintar la evolución.
 */
export const ladderEntries = pgTable("ladder_entries", {
  id: text("id").primaryKey(),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  elo: integer("elo").notNull(),
  note: text("note").notNull().default(""),
  /** Quién lo apuntó: uno mismo, o un organizador corrigiendo. */
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("ladder_player_idx").on(t.playerId)]);

/* ------------------------------------------------------------ eventos --- */

/** Calendario: jornadas, torneos previstos, fechas límite. */
export const events = pgTable("events", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  date: date("date").notNull(),
  /** Última jornada, para los eventos de dos o tres días. */
  endDate: date("end_date"),
  /** round · tourney · deadline · other */
  kind: text("kind").notNull().default("round"),
  /**
   * Tipo de evento de Play! Pokémon, cuando lo hay: `regional`,
   * `international`, `league_cup`… Es lo que decide el **color** en el
   * calendario y lo que se puede filtrar.
   *
   * Aparte de `kind` y no en su lugar: `kind` dice qué clase de cosa es para
   * la liga (una jornada, una fecha límite) y esto dice qué clase de torneo
   * es en el circuito. Una jornada de liga no es ninguno de los dos tipos de
   * torneo, y un Regional al que no va nadie del grupo no es una jornada.
   */
  tournamentKind: text("tournament_kind").notNull().default(""),
  /** "Frankfurt, Alemania". Texto libre: no hay tabla de ciudades. */
  location: text("location").notNull().default(""),
  /** Enlace a la página oficial del evento, si la hay. */
  url: text("url").notNull().default(""),
  competitionId: text("competition_id").references(() => competitions.id, { onDelete: "set null" }),
  tournamentId: text("tournament_id").references(() => tournaments.id, { onDelete: "set null" }),
  note: text("note").notNull().default(""),
});

/* ------------------------------------------- metagame presencial --- */

/*
   Lo que se jugó en un Regional, sin una sola persona dentro.

   POR QUÉ EXISTEN ESTAS DOS TABLAS
   --------------------------------
   La API de Limitless sirve su plataforma **online**. Los Regionales
   presenciales están en su web y en RK9, y de ahí no se saca nada
   automáticamente: RK9 prohíbe expresamente la extracción automatizada, y
   Limitless dejó los presenciales fuera de la API a propósito. Así que el
   metagame de papel entra a mano, pegando la clasificación una vez al mes.

   LO QUE NO SE GUARDA, Y POR QUÉ ESTÁ EN EL ESQUEMA Y NO EN UNA NORMA
   ------------------------------------------------------------------
   Una clasificación de Regional son entre ochocientas y dos mil personas con
   nombre y apellidos que no se han dado de alta en nada. Guardar eso sería
   tratar datos personales de gente ajena sin ninguna base para hacerlo.

   Por eso `meta_entries` **no tiene columna de nombre**. No es que no se
   rellene: es que no existe. El parser (`lib/sources/standings.ts`) tira el
   nombre antes de devolver la fila, y aquí no hay sitio donde ponerlo aunque
   alguien lo intentara. Una norma se olvida; una tabla sin columna, no.

   Lo que queda es el arquetipo por puesto, que es justamente lo que se quiere
   saber: qué cortó, qué ganó y en qué proporción.
*/

/** Un evento presencial del circuito cuyo metagame se ha importado. */
export const metaEvents = pgTable("meta_events", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  date: date("date").notNull(),
  /** regional · international · special · worlds · league_cup · other */
  kind: text("kind").notNull().default("regional"),
  /** "Lille, Francia". Texto libre, igual que en `events`. */
  location: text("location").notNull().default(""),
  format: text("format").notNull().default("standard"),
  division: text("division").notNull().default("masters"),
  /** Temporada de Play! Pokémon. Se deduce de la fecha si no se dice. */
  season: integer("season"),
  /** Asistencia total, si se sabe. Sirve para poner el corte en contexto. */
  playerCount: integer("player_count"),
  /** Tamaño del corte (8, 16, 32…). */
  topCut: integer("top_cut"),
  /**
   * Hasta qué puesto llega lo importado.
   *
   * No es lo mismo pegar el top 8 que los 1.200 de la clasificación entera, y
   * la diferencia cambia por completo cómo se leen los porcentajes. Se guarda
   * para que la pantalla pueda decir «esto es el top 32», en vez de dar a
   * entender que es el metagame del evento completo.
   */
  coverage: integer("coverage"),
  /** De dónde se copió. Se enseña como cita, no se llama nunca. */
  sourceUrl: text("source_url").notNull().default(""),
  sourceName: text("source_name").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Nombre + fecha + división es la identidad de un evento. Volver a importar
  // el mismo —porque al pegarlo la primera vez aún no estaba el top cut—
  // actualiza en vez de duplicar.
  //
  // La división está ahí porque el mismo Regional tiene Masters, Seniors y
  // Juniors, con el mismo nombre y la misma fecha y clasificaciones
  // distintas. Sin ella, importar Seniors pisaba Masters en silencio.
  uniqueIndex("meta_events_ident_idx").on(t.name, t.date, t.division),
  index("meta_events_date_idx").on(t.date),
  index("meta_events_kind_idx").on(t.kind),
]);

/**
 * Un puesto de la clasificación, o una línea de un resumen por mazos.
 *
 * Dos formas en una tabla, y se distinguen por `placement`:
 *
 * · Clasificación pegada → una fila por puesto, `placement` 1..N, `copies` 1.
 * · Resumen «mazo · cuántos» → `placement` nulo y `copies` con el número.
 *
 * Están juntas porque para contar cuota da igual: se suma `copies` en los dos
 * casos. Lo que solo tiene la primera forma es la conversión a top 8, que
 * necesita saber el puesto — y por eso el resumen no la calcula en vez de
 * inventársela.
 */
export const metaEntries = pgTable("meta_entries", {
  id: serial("id").primaryKey(),
  eventId: text("event_id").notNull().references(() => metaEvents.id, { onDelete: "cascade" }),
  /** Puesto final. Nulo en las filas de resumen. */
  placement: integer("placement"),
  /** Cuántas listas representa esta fila. 1 en una clasificación. */
  copies: integer("copies").notNull().default(1),
  /** El arquetipo de vuestro catálogo, si el nombre casó con alguno. */
  archetypeId: text("archetype_id").references(() => archetypes.id, { onDelete: "set null" }),
  /** El nombre tal y como venía en la fuente. Siempre se guarda. */
  archetypeName: text("archetype_name").notNull(),
  /** Slugs para los sprites, deducidos del nombre si no hubo arquetipo. */
  main: text("main").notNull().default(""),
  secondary: text("secondary").notNull().default(""),
  wins: integer("wins"),
  losses: integer("losses"),
  ties: integer("ties"),
}, (t) => [
  index("meta_entries_event_idx").on(t.eventId),
  // Un puesto no se repite dentro de un evento. Es lo que hace que volver a
  // pegar una clasificación corregida no deje dos primeros.
  uniqueIndex("meta_entries_place_idx")
    .on(t.eventId, t.placement)
    .where(sql`${t.placement} is not null`),
]);

/* ------------------------------------------------------------- tipos --- */

export type Player = typeof players.$inferSelect;
export type Invite = typeof invites.$inferSelect;
export type Archetype = typeof archetypes.$inferSelect;
export type Deck = typeof decks.$inferSelect;
export type DeckFavorite = typeof deckFavorites.$inferSelect;
export type Competition = typeof competitions.$inferSelect;
export type BeltState = typeof beltState.$inferSelect;
export type BeltChallenge = typeof beltChallenges.$inferSelect;
export type Match = typeof matches.$inferSelect;
export type Game = typeof games.$inferSelect;
export type Tournament = typeof tournaments.$inferSelect;
export type TournamentResult = typeof tournamentResults.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type LadderEntry = typeof ladderEntries.$inferSelect;
export type Settings = typeof settings.$inferSelect;
export type MetaEvent = typeof metaEvents.$inferSelect;
export type MetaEntry = typeof metaEntries.$inferSelect;

/* ------------------------------------------- v0.79: emparejamientos importados --- */

/**
 * Emparejamientos subidos a mano desde Trainer Hill (CSV «Export data»). Uno por
 * NIVEL de eventos (`majors`, `online` o `mixto`): subir otro del mismo nivel
 * sustituye al anterior. Las filas van ya limpias (sin espejos ni duplicados),
 * con V-D-E y el líder de cada mazo (`lib/trainerHill.ts`).
 */
export const matchupImports = pgTable("matchup_imports", {
  id: text("id").primaryKey(),
  fuente: text("fuente").notNull().default("trainerhill"),
  nivel: text("nivel").notNull(),
  nombre: text("nombre").notNull().default(""),
  filas: jsonb("filas").notNull(),
  partidas: integer("partidas").notNull().default(0),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * v0.95 — Lecturas de uso del plan gratuito, una por día y fuente.
 *
 *   · `neon`: la escribe el cron diario si hay NEON_API_KEY y NEON_PROJECT_ID
 *     (cómputo, tráfico y almacenamiento del periodo). Neon no guarda historia
 *     en el plan gratuito: sin esta tabla no habría con qué dibujar el mes.
 *   · `vercel`: la apunta a mano un organizador copiando el panel Usage de
 *     Vercel. El plan Hobby no tiene API de uso.
 *
 * `datos` son métricas sueltas (números); el día manda: apuntar dos veces el
 * mismo día sustituye la lectura. Ningún dato personal.
 */
export const usoLecturas = pgTable("uso_lecturas", {
  id: text("id").primaryKey(),
  fecha: date("fecha").notNull(),
  fuente: text("fuente").notNull(),
  datos: jsonb("datos").$type<Record<string, number | string | null>>().notNull().default({}),
  createdBy: text("created_by").references(() => players.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("uso_lecturas_dia_fuente_idx").on(t.fecha, t.fuente)]);

/**
 * v0.106 — «Iré / Quizá / No iré» de cada persona para cada evento o torneo
 * del calendario. `item` es `evento:<id>` o `torneo:<id>` (dos tablas, ids que
 * podrían chocar). Sin fila = sin marcar. Privado de cada uno.
 */
export const asistencias = pgTable("asistencias", {
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  item: text("item").notNull(),
  estado: text("estado").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.playerId, t.item] })]);
