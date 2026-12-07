"use server";

/* Torneos: crear, estado, asistencia, resultados, rondas, drop, limpieza e importación.
   v0.47 — partido de `src/actions/index.ts`. */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { redirect } from "next/navigation";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { archetypes, events, games, matches, players, tournamentResults, tournaments } from "@/db/schema";
import { borrarTorneosAbandonados, cerrarTorneosTerminados } from "@/lib/limpiezaDb";
import { canManageLeague } from "@/lib/auth";
import { newId, todayISO } from "@/lib/format";
import { cpKindOf, seasonOfDate } from "@/lib/cp";
import { withFlash } from "@/lib/flash";
import { completarRondasOnline, importarDesdeLimitless, type ResumenRondasOnline } from "@/lib/importarLimitlessDb";
import { leerCausas, PREFIJO_NO_PRESENTADO } from "@/lib/causasDerrota";
import { guardarCausas } from "@/lib/causasDb";

import { bestOfDeRonda, familiaDe, maxRondasDe } from "@/lib/estructura";
import { currentPlayer } from "@/lib/data";
import { TOURNAMENT_STATUSES } from "@/lib/types";
import {
  str, int, maybeInt, isoDate, bool, timeOfDay, priceCents, deckOrArchetype, pick, refresh, requireActor, requireManager, owns, TOURNAMENT_KINDS, recalcTournamentCp, STATUS_FLOW, upsertResult, setDropped, syncTournamentRecord, confirmed,
  msj,
  type Actor,
} from "./_comun";
import { saveMatch } from "./partidas";
import { notificarResultadosTorneo } from "@/lib/discord";
import { guardarDireccion } from "@/lib/torneoDireccionDb";
import { buscarDuplicado } from "@/lib/duplicados";
import { after } from "next/server";
import { avisoRondaApuntada } from "@/lib/ligaAutoDb";
import { estaEnTorneo, hayRondasPorOtro, registrarRondaPorOtro, resolverRondaPorOtro } from "@/lib/rondasPorOtroDb";
import { MOTIVO_POR_OTRO, puedeApuntarPorOtro } from "@/lib/rondaPorOtro";
import { leerRondasParaGuardar } from "@/lib/pegarLabs";
import { ARCHETYPE_PREFIX } from "@/lib/types";

export async function saveTournament(fd: FormData) {
  const actor = await requireActor();
  const editing = str(fd, "id");

  // Editar la cabecera de un torneo recalcula los CP de todos los que fueron,
  // así que solo lo hace quien lo creó o un organizador.
  let current: typeof tournaments.$inferSelect | undefined;
  if (editing) {
    current = (await db.select().from(tournaments).where(eq(tournaments.id, editing)))[0];
    if (!current) return;
    if (current.createdBy !== actor.id && !canManageLeague(actor.role)) return;
  }

  const date = isoDate(fd, "date") ?? todayISO();
  const values = {
    name: str(fd, "name").slice(0, 120),
    kind: pick(fd, "kind", TOURNAMENT_KINDS, "store"),
    scope: str(fd, "scope") === "online" ? "online" : "onsite",
    format: str(fd, "format") || "standard",
    bestOf: int(fd, "bestOf", 3, 1, 5),
    // v0.57 — el formato del top cut; 0 o cualquier otra cosa = igual que el suizo.
    bestOfTop: ((v) => (v === 1 || v === 3 || v === 5 ? v : null))(int(fd, "bestOfTop", 0, 0, 5)) as number | null,
    date,
    endDate: isoDate(fd, "endDate", null),
    startTime: timeOfDay(fd, "startTime"),
    entryFeeCents: priceCents(fd, "entryFee"),
    venue: str(fd, "venue").slice(0, 120),
    city: str(fd, "city").slice(0, 80),
    country: fd.has("country") ? str(fd, "country").slice(0, 80) : (current?.country ?? ""),
    organizer: str(fd, "organizer").slice(0, 120),
    url: /^https?:\/\//i.test(str(fd, "url")) ? str(fd, "url").slice(0, 400) : "",
    playerCount: maybeInt(fd, "playerCount", 0, 100000),
    rounds: maybeInt(fd, "rounds", 0, 50),
    /* v0.45 — cuántas de esas rondas son de una segunda fase propia. Solo se
       guarda si deja al menos una ronda en la fase 1: «6 de fase 2» en un
       torneo de 5 no es un dato, es un error de tecleo. Misma regla que
       `formaDe`, para que la base nunca guarde algo que luego se ignora. */
    roundsPhase2: (() => {
      const f2 = maybeInt(fd, "roundsPhase2", 1, 30);
      const total = maybeInt(fd, "rounds", 0, 50);
      return f2 != null && total != null && f2 < total ? f2 : null;
    })(),
    topCut: maybeInt(fd, "topCut", 0, 512),
    /* v0.47 — los umbrales de paso. Solo tienen sentido con una segunda fase
       propia; sin ella se guardan vacíos, para no dejar en la base un dato que
       ninguna pantalla va a leer. */
    ...(() => {
      const conFase2 = Boolean(maybeInt(fd, "roundsPhase2", 1, 30));
      return {
        phase2Points: conFase2 ? maybeInt(fd, "phase2Points", 1, 150) : null,
        phase2Top: conFase2 ? maybeInt(fd, "phase2Top", 2, 512) : null,
        cutPoints: conFase2 ? maybeInt(fd, "cutPoints", 1, 150) : null,
      };
    })(),
    /* Sin temporada la deducimos de la fecha: julio abre la siguiente. Pero si
       el formulario ni siquiera trae el campo —el de editar no lo tiene— se
       respeta lo que ya hubiera: recalcularlo movía de temporada los CP de un
       torneo al que alguien le había puesto la suya a mano. */
    season: fd.has("season")
      ? (maybeInt(fd, "season", 2000, 2100) ?? seasonOfDate(date))
      : (current?.season ?? seasonOfDate(date)),
    division: pick(fd, "division", ["masters", "seniors", "juniors"] as const, "masters"),
    notes: str(fd, "notes").slice(0, 1000),
  };
  if (!values.name) return;

  // El estado solo se toca desde el formulario al crear. Después se cambia con
  // los botones del ciclo (`setTournamentStatus`), porque cerrar un torneo es
  // una decisión, no un campo más que se guarda sin darte cuenta.
  const status = editing ? undefined : pick(fd, "status", TOURNAMENT_STATUSES, "open");

  /* v0.135 — NO CREAR DUPLICADOS. Si ya hay un torneo ese día, de la misma
     familia y con la misma tienda en el nombre o la sede (ver `lib/duplicados`),
     no se crea otro: se abre el que había. Lo más habitual es que ya estuviera
     del calendario. Si de verdad es otro, «crearIgual» lo fuerza. */
  if (!editing && str(fd, "crearIgual") !== "1") {
    const delDia = await db.select({ id: tournaments.id, name: tournaments.name, date: tournaments.date, kind: tournaments.kind, venue: tournaments.venue, organizer: tournaments.organizer })
      .from(tournaments).where(eq(tournaments.date, values.date));
    const ya = buscarDuplicado({ id: "", name: values.name, date: values.date, kind: values.kind, venue: values.venue, organizer: values.organizer }, delDia);
    if (ya) {
      redirect(withFlash(`/torneos/${ya.id}`, "error", `Ya existía «${ya.name}» ese día: te lo abro en vez de crear otro igual. Si de verdad es otro torneo, créalo marcando «Es otro torneo distinto».`));
    }
  }

  const id = editing || newId("t");
  if (editing) {
    await db.update(tournaments).set(values).where(eq(tournaments.id, id));
  } else {
    await db.insert(tournaments).values({
      id, ...values, createdBy: actor.id, status: status ?? "open",
    });
  }
  // v0.124 — la dirección va en su tabla (ver `torneoDireccionDb`). Solo si el
  // formulario trae el campo: quien no lo pinte no la borra.
  if (fd.has("address")) await guardarDireccion(id, str(fd, "address"));

  /* Corregir la asistencia o el tipo cambia lo que vale cada puesto, así que
     los CP guardados se vuelven a calcular. */
  if (editing) {
    await recalcTournamentCp(id, {
      kind: cpKindOf(values),
      playerCount: values.playerCount,
      season: values.season ?? seasonOfDate(date) ?? undefined,
    });
  }

  refresh();
  redirect(withFlash(`/torneos/${id}`, "ok", editing ? "Torneo guardado." : "Torneo creado."));
}

/**
 * Poner (o corregir) la asistencia de un torneo desde su propia ficha.
 *
 * EL PROBLEMA QUE RESUELVE
 * ------------------------
 * Un torneo se crea días antes y nadie sabe cuánta gente irá hasta que se
 * cierra el registro. Después, con el evento ya jugado, hay que volver y
 * apuntarla — y el sitio donde estaba ese campo era el formulario de editar,
 * con otros veinte campos al lado. El resultado práctico era que no se
 * rellenaba nunca, y sin asistencia el kicker deja los tramos bajos a cero:
 * un 15.º puesto que valía 6 CP aparecía como 0.
 *
 * Esto es un campo y un botón en la ficha del torneo. Nada más.
 *
 * Y sí, **recalcula**: el mismo ayudante que usa el formulario de editar.
 * Los CP con el número puesto a mano se respetan.
 */
export async function setTournamentAttendance(fd: FormData) {
  const actor = await currentPlayer();
  if (!actor) redirect("/entrar");

  const id = str(fd, "id");
  if (!id) redirect(withFlash("/torneos", "error", await msj("x.fa59f602")));

  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, id));
  if (!t) redirect(withFlash("/torneos", "error", await msj("x.f7387bdd")));

  // La comprobación de permiso va aquí y no en la pantalla: una Server Action
  // es un endpoint público y esconder el formulario no protege nada.
  if (t.createdBy !== actor.id && !canManageLeague(actor.role)) {
    redirect(withFlash(`/torneos/${id}`, "error", await msj("x.c73afbc0")));
  }

  const playerCount = maybeInt(fd, "playerCount", 1, 100000);
  const rounds = fd.has("rounds") ? maybeInt(fd, "rounds", 1, 50) : t.rounds;
  const topCut = fd.has("topCut") ? maybeInt(fd, "topCut", 0, 512) : t.topCut;

  await db.update(tournaments)
    .set({ playerCount, rounds, topCut })
    .where(eq(tournaments.id, id));

  const cambiadas = await recalcTournamentCp(id, {
    kind: cpKindOf(t),
    playerCount,
    season: t.season ?? seasonOfDate(t.date) ?? undefined,
  });

  refresh();
  redirect(withFlash(
    `/torneos/${id}`,
    "ok",
    playerCount == null
      ? "Asistencia borrada."
      : cambiadas > 0
        ? `Asistencia: ${playerCount}. Se han recalculado los CP de ${cambiadas} resultado${cambiadas === 1 ? "" : "s"}.`
        : `Asistencia: ${playerCount}. Los CP no cambian con esa cifra.`,
  ));
}

export async function setTournamentStatus(fd: FormData) {
  const actor = await requireActor();
  const id = str(fd, "id");
  const status = pick(fd, "status", TOURNAMENT_STATUSES, "open");

  const tour = (await db.select().from(tournaments).where(eq(tournaments.id, id)))[0];
  if (!tour) return;
  if (tour.createdBy !== actor.id && !canManageLeague(actor.role)) return;
  if (!STATUS_FLOW[tour.status]?.includes(status)) return;

  // Y volver a borrador solo mientras no haya nada apuntado.
  if (status === "draft") {
    const [used] = await db.select({ n: sql<number>`count(*)::int` }).from(matches)
      .where(and(eq(matches.tournamentId, id), isNull(matches.playerBId)));
    if ((used?.n ?? 0) > 0) return;
  }

  await db.update(tournaments)
    .set({ status, closedAt: status === "closed" ? new Date() : null })
    .where(eq(tournaments.id, id));
  // v0.59 — al cerrarse, los resultados a Discord. Nunca falla: si no hay
  // webhook o Discord no responde, el torneo queda cerrado igual.
  if (status === "closed" && tour.status !== "closed") await notificarResultadosTorneo(id);

  refresh();
  const STATUS_MESSAGE: Record<string, string> = {
    draft: "Torneo vuelto a borrador.",
    open: tour.status === "draft" ? "Torneo empezado." : "Torneo reabierto.",
    closed: "Torneo cerrado.",
  };
  redirect(withFlash(`/torneos/${id}`, "ok", STATUS_MESSAGE[status] ?? "Torneo actualizado."));
}

/**
 * Borrar un torneo: la cabecera, los resultados de todos y las rondas.
 *
 * Pide escribir el nombre del torneo. Y borra las rondas a mano, antes que la
 * cabecera, porque `matches.tournamentId` es ON DELETE SET NULL: sin este
 * paso, las rondas se quedaban como partidas sin competición y sin torneo
 * —invisibles en las pantallas, pero vivas en las estadísticas de arquetipo—.
 * Los resultados sí se van en cascada solos.
 */
export async function deleteTournament(fd: FormData) {
  await requireManager();
  const id = str(fd, "id");
  const tour = (await db.select().from(tournaments).where(eq(tournaments.id, id)))[0];
  if (!tour || !confirmed(fd, tour.name)) return;

  // Solo las rondas: son las partidas del torneo contra rivales de fuera. Una
  // partida entre dos de la liga que además esté etiquetada a este torneo se
  // conserva, y simplemente se queda sin la etiqueta.
  await db.delete(matches).where(and(eq(matches.tournamentId, id), isNull(matches.playerBId)));
  await db.delete(tournaments).where(eq(tournaments.id, id));
  refresh();
  redirect(withFlash("/torneos", "ok", `Torneo «${tour.name}» borrado.`));
}

export async function saveTournamentResult(fd: FormData) {
  const actor = await requireActor();
  const tournamentId = str(fd, "tournamentId");
  if (!tournamentId) return;

  const targetId = str(fd, "playerId") || actor.id;
  if (!owns(actor, targetId)) return;

  const tour = (await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)))[0];
  if (!tour) return;

  await upsertResult(tournamentId, targetId, fd, cpKindOf(tour), tour.playerCount, tour.season);

  /* Con «de mis rondas», el récord lo pone el contador y no el formulario. Hay
     que recalcularlo aquí mismo: si no, lo guardado seguía siendo lo que
     tecleó alguien la última vez, y la pantalla enseñaba dos récords distintos
     —el de la cabecera de rondas y el de la lista de resultados— a diez
     centímetros uno del otro. */
  if (pick(fd, "recordMode", ["manual", "rounds"] as const, "manual") === "rounds") {
    await syncTournamentRecord(tournamentId, targetId);
  }

  refresh();
  redirect(withFlash(`/torneos/${tournamentId}`, "ok", await msj("x.b96014cb")));
}

/**
 * v0.16 — Borrar la participación de alguien en un torneo: su resultado Y
 * sus rondas.
 *
 * EL FALLO QUE ARREGLA: antes solo borraba la fila de `tournament_results`.
 * Las rondas seguían ahí (así que «no borraba nada», visto desde la ficha),
 * y con el resultado se iba también el mazo fijado del torneo, con lo que la
 * ronda siguiente volvía a pedir el arquetipo. Borrar a medias deja un estado
 * que no corresponde a nada: o estás en el torneo o no estás.
 *
 * Para borrar una sola ronda está el botón «Eliminar» de cada ronda.
 */
export async function deleteTournamentResult(fd: FormData) {
  const actor = await requireActor();
  const id = str(fd, "id");
  const row = (await db.select().from(tournamentResults).where(eq(tournamentResults.id, id)))[0];
  if (!row || !owns(actor, row.playerId)) return;
  await db.delete(matches).where(and(
    eq(matches.tournamentId, row.tournamentId),
    eq(matches.playerAId, row.playerId),
    isNull(matches.playerBId),
  ));
  await db.delete(tournamentResults).where(eq(tournamentResults.id, id));
  refresh();
  redirect(withFlash(`/torneos/${row.tournamentId}`, "ok", await msj("x.7eb9d646")));
}

/* ============================================================ v0.3.0 ==== */

/* ------------------------------------------------- rondas de un torneo -- */

/**
 * Registrar una ronda de un torneo de fuera, mientras se juega.
 *
 * Una ronda es una fila de `matches` con `tournamentId`, `round` y
 * `playerBId` nulo. No hay tabla nueva: ver la explicación en
 * `src/lib/stats.ts`, en la sección de rondas de torneo, que es donde está
 * el porqué.
 *
 * Dos maneras de rellenarla, porque el caso real es estar en el evento con
 * dos minutos antes de que salgan los emparejamientos:
 *
 *   · `mode=quick` — rival, su mazo, salí 1.º o 2.º, y gané/empaté/perdí.
 *     El resultado se guarda en `matches.seriesResult`. Cuatro toques.
 *   · `mode=games` — el desglose juego a juego. Es lo que alimenta la
 *     estadística de ventaja del primer turno, así que merece la pena cuando
 *     hay tiempo.
 *
 * Sin resultado la ronda se guarda abierta y se cierra luego: es justo lo que
 * pasa cuando apuntas el emparejamiento antes de empezar a jugar.
 */
/* v0.125 — El NÚCLEO de guardar una ronda, sin redirigir: devuelve qué pasó.
   Lo usan dos caminos: el formulario de siempre (`saveTournamentRound`, que
   redirige con el aviso) y la cola del modo torneo (`subirRondaDeCola`, que
   responde al navegador para que reintente o enseñe el fallo). La lógica es la
   misma línea por línea que antes; solo cambian las salidas. `silencioso` marca
   los rechazos que el formulario nunca avisó (un POST a mano, no un despiste). */
type ResultadoRonda =
  | { ok: true; round: number; id: string }
  | { ok: false; error: string; silencioso?: boolean };
const calla = (error: string): ResultadoRonda => ({ ok: false, error, silencioso: true });

async function guardarRondaNucleo(fd: FormData, actor: Actor, opciones: { sinAviso?: boolean } = {}): Promise<ResultadoRonda> {
  const tournamentId = str(fd, "tournamentId");
  if (!tournamentId) return calla("Falta el torneo.");
  const tour = (await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)))[0];
  if (!tour) return calla("Ese torneo ya no existe.");

  // De quién es la ronda. La propia siempre; la de otro solo un organizador.
  const playerId = str(fd, "playerId") || actor.id;
  /* v0.144 — o la de otro del grupo que esté en el mismo torneo, si tú también
     estás: se guarda y a su dueño le llega un aviso para confirmarla (ver
     `lib/rondaPorOtro.ts`). Sin la migración 0042, como antes. */
  const porOtro = !owns(actor, playerId);
  if (porOtro && !(await hayRondasPorOtro())) return calla("No puedes apuntar rondas de otra persona.");

  /* Solo un torneo abierto acepta rondas. Cerrado, porque es el sentido de
     cerrarlo —si se pudiera seguir escribiendo, «cerrado» sería un adorno—; y
     en borrador, porque la ficha ni siquiera enseña el formulario, así que una
     ronda ahí solo puede llegar por un POST a mano. */
  // v0.16: el organizador puede corregir rondas también con el torneo cerrado.
  if (tour.status !== "open" && !canManageLeague(actor.role)) return calla("El torneo no está en curso: no admite rondas.");

  const round = int(fd, "round", 1, 1, 50);

  /* v0.13 — el tope de rondas. Un League Challenge es solo suizo (§5.5.6.1,
     Variante #2): en uno de 5 rondas no existe la 6. En una Cup se admite el
     suizo más su eliminatoria, y en un Regional el suizo más el corte. El
     formulario ya no se enseña al llegar al tope, pero una Server Action es
     un endpoint público: la comprobación buena es esta. */
  const tope = maxRondasDe({
    kind: tour.kind, playerCount: tour.playerCount, rounds: tour.rounds, topCut: tour.topCut,
  });
  if (tope != null && round > tope) {
    return {
      ok: false,
      error: familiaDe(tour.kind) === "challenge"
        ? `Este Challenge tiene ${tope} rondas y no hay top cut: la ronda ${round} no existe.`
        : `Este torneo admite como mucho ${tope} rondas (suizo + top cut).`,
    };
  }

  // v0.57 — el formato de ESTA ronda: el del top cut si es del corte, el del suizo si no.
  const bestOf = bestOfDeRonda(tour, round);

  /* v0.15 — el rival puede ser alguien del grupo. Se comprueba que exista y
     que no seas tú; si llega algo raro, se ignora y la ronda se guarda con el
     nombre a secas, como siempre. */
  const rivalPick = str(fd, "opponentPlayerId");
  const rivalPlayer = rivalPick && rivalPick !== playerId
    ? (await db.select({ id: players.id, name: players.name }).from(players)
      .where(eq(players.id, rivalPick)))[0]
    : undefined;
  // v0.88 — el nombre ya no es obligatorio: sin él, «NPC {ronda}».
  const opponentName = (str(fd, "opponentName") || rivalPlayer?.name || `NPC ${round}`).slice(0, 60);

  // Quién salió primero en el JUEGO 1. Del resto se encarga `g{i}_first`, que
  // ahora se marca a mano juego por juego: en la mesa no siempre empieza quien
  // perdió el anterior (concesiones, penalizaciones, reinicios).
  const first = pick(fd, "g0_first", ["", "a", "b"] as const, "")
    || pick(fd, "first", ["", "a", "b"] as const, "");
  const mode = pick(fd, "mode", ["quick", "games"] as const, "quick");

  /* El mazo del torneo se elige UNA vez y no cambia entre rondas: en un suizo
     juegas el mismo mazo de la primera a la última. Vive en el resultado del
     torneo, no en la ronda, y desde aquí solo se rellena si aún no estaba. */
  const existingResult = (await db.select().from(tournamentResults).where(and(
    eq(tournamentResults.tournamentId, tournamentId),
    eq(tournamentResults.playerId, playerId),
  )))[0];

  /* El mazo propio también se puede fijar solo por arquetipo, sin lista de 60
     cartas: el selector ofrece las dos cosas en la misma lista —igual que ya
     pasaba con el mazo del rival— y `deckOrArchetype` deshace el prefijo
     "arch:" antes de que cualquiera de los dos ids toque una columna que no
     es la suya. */
  let deckAId: string | null = existingResult?.deckId ?? null;
  let archetypeAId: string | null = existingResult?.archetypeId ?? null;
  if (!deckAId && !archetypeAId) {
    const proposed = deckOrArchetype(fd, "deckAId");
    deckAId = proposed.deckId;
    archetypeAId = proposed.archetypeId;
  }

  // Los juegos: solo del 1 al bestOf, solo con ganador reconocible, y sin
  // pasarse de la mayoría —un 3-0 en un Bo3 no debe poder guardarse—. Es la
  // misma comprobación que en `saveMatch`, y por el mismo motivo.
  const need = Math.ceil(bestOf / 2);
  const rows: Array<{
    number: number; winner: string; first: string;
    prizesA: number | null; prizesB: number | null;
    penaltyA: boolean; penaltyB: boolean;
    mulligansA: number; mulligansB: number;
  }> = [];
  if (mode === "games") {
    let wonA = 0, wonB = 0;
    for (let i = 0; i < bestOf; i++) {
      const winner = str(fd, `g${i}_winner`);
      if (!["a", "b", "tie"].includes(winner)) continue;
      if (winner === "a") wonA++;
      if (winner === "b") wonB++;
      if (wonA > need || wonB > need) return calla("Marcador imposible para este formato.");
      rows.push({
        number: i + 1,
        winner,
        // Cada juego lleva el suyo. Era lo que pedía la lista: «marcar si salí
        // 1.º o 2.º por cada juego de la ronda», no solo en el primero.
        first: pick(fd, `g${i}_first`, ["", "a", "b"] as const, i === 0 ? first : ""),
        mulligansA: maybeInt(fd, `g${i}_mulligans_a`, 0, 99) ?? 0,
        mulligansB: maybeInt(fd, `g${i}_mulligans_b`, 0, 99) ?? 0,
        // v0.30 — premios y penalización, igual que en `saveMatch`.
        prizesA: maybeInt(fd, `g${i}_prizes_a`, 0, 6),
        prizesB: maybeInt(fd, `g${i}_prizes_b`, 0, 6),
        penaltyA: bool(fd, `g${i}_penalty_a`),
        penaltyB: bool(fd, `g${i}_penalty_b`),
      });
      /* Un juego empatado corta la ronda ahí mismo: en la mesa un empate sale
         del reloj, y del reloj no se juega un juego más. El cliente ya deja
         de mandar campos de juegos posteriores (`visibleGames` en
         RoundForm), pero esto es la comprobación de verdad — una
         Server Action es un endpoint público y no se fía de qué campos decide
         mandar el formulario. */
      if (winner === "tie") break;
    }
  }

  // El resultado declarado. Con desglose solo se guarda cuando hace falta para
  // desempatar: un 1–1 en un Bo3 es empate si se acabó el tiempo y una ronda a
  // medias si no, y los juegos apuntados son idénticos en los dos casos.
  const declared = pick(fd, "result", ["", "a", "b", "tie"] as const, "");
  let seriesResult: string | null = null;
  if (mode === "quick") {
    seriesResult = declared || null;
  } else {
    const wonA = rows.filter((r) => r.winner === "a").length;
    const wonB = rows.filter((r) => r.winner === "b").length;
    const hasTieGame = rows.some((r) => r.winner === "tie");
    const settled = wonA >= need || wonB >= need;
    seriesResult = settled
      ? null
      // Un juego marcado como empate decide la ronda él solo, sin necesidad de
      // marcar además «se acabó el tiempo»: es la misma situación, vista desde
      // el juego en vez de desde el reloj. Sin desglose de empate, se sigue
      // necesitando el checkbox para la ambigüedad de siempre (1-1 esperando
      // el tercer juego frente a 1-1 con el tiempo agotado).
      : hasTieGame
        ? (wonA > wonB ? "a" : wonB > wonA ? "b" : "tie")
        : (bool(fd, "timeCalled") ? (wonA > wonB ? "a" : wonB > wonA ? "b" : "tie") : null);
  }

  /* Qué llevaba el rival. El selector ofrece en la misma lista los mazos de
     la biblioteca compartida y los arquetipos sueltos: si eliges un mazo se
     guarda en `deckBId` —y con él la lista de 60 cartas, que es lo que
     distingue un mazo de un arquetipo—, y si eliges un arquetipo va a
     `opponentArchetypeId`. Las estadísticas miran primero el mazo y caen al
     arquetipo, así que las dos formas alimentan la matriz igual. */
  const rival = deckOrArchetype(fd, "opponentDeck");
  const rivalDeckId = rival.deckId ?? (str(fd, "deckBId") || null);
  const rivalArchId = rival.archetypeId
    ?? deckOrArchetype(fd, "opponentArchetypeId").archetypeId
    ?? deckOrArchetype(fd, "opponentArchetypeId").deckId;

  /* v0.114 — BYE (ronda libre con número impar): victoria sin rival, sin mazo
     y sin juegos. Se guarda contra «BYE» con `seriesResult = "a"`: el récord del
     torneo la cuenta como victoria (3 puntos), e `isPlayed` la deja fuera de
     las estadísticas de mazos y del Elo. */
  const esBye = str(fd, "bye") === "1";
  if (esBye) { rows.length = 0; seriesResult = "a"; }
  /* v0.123 — NO PRESENTADO: el rival no vino (ganas) o no fuiste tú (pierdes).
     Sin juegos ni mazo del rival; cuenta en el récord, no en el Elo. */
  const np = esBye ? "" : pick(fd, "np", ["", "rival", "yo"] as const, "");
  if (np) { rows.length = 0; seriesResult = np === "rival" ? "a" : "b"; }

  /* v0.88 — el resultado y el mazo del rival son obligatorios (salvo en un
     BYE). El formulario ya no deja enviar sin ellos, pero una Server Action es
     un endpoint público. */
  const hayResultado = esBye || Boolean(np) || (mode === "quick" ? Boolean(seriesResult)
    : rows.length > 0 && (seriesResult != null
      || rows.filter((r) => r.winner === "a").length >= need || rows.filter((r) => r.winner === "b").length >= need));
  if (!hayResultado) return { ok: false, error: "Falta el resultado de la ronda." };
  if (!esBye && !np && !rivalDeckId && !rivalArchId) return { ok: false, error: "Falta el mazo del rival: elige el mazo o, al menos, el arquetipo." };

  const values = {
    competitionId: null,
    tournamentId,
    round,
    date: tour.date,
    playerAId: playerId,
    playerBId: null,
    opponentName: esBye ? "BYE" : opponentName,
    opponentPlayerId: esBye ? null : (rivalPlayer?.id ?? null),
    deckAId,
    archetypeAId,
    deckBId: esBye || np ? null : rivalDeckId,
    opponentArchetypeId: esBye || np ? null : rivalArchId,
    bestOf,
    status: "done" as const,
    seriesResult,
    firstTurn: esBye || np ? "" : first,
    note: (np
      ? `${PREFIJO_NO_PRESENTADO}: ${np === "rival" ? (opponentName || "rival") : "yo"}${str(fd, "note") ? ` · ${str(fd, "note")}` : ""}`
      : str(fd, "note")).slice(0, 300),
    createdBy: actor.id,
  };

  /* Qué fila se toca. Si el formulario viene de editar, trae el id de la
     ronda: hay que ir por él y no por el número, porque el número es
     precisamente lo que se puede estar cambiando —editar la ronda 3 y escribir
     «4» insertaba una cuarta ronda nueva y dejaba la tercera intacta—.
     Si no viene id, se busca por (torneo, jugador, ronda), que es el índice
     único que impide duplicar de un doble toque en el móvil. */
  const editingId = str(fd, "matchId");
  const existing = editingId
    ? (await db.select().from(matches).where(eq(matches.id, editingId)))[0]
    : (await db.select().from(matches).where(and(
      eq(matches.tournamentId, tournamentId),
      eq(matches.playerAId, playerId),
      eq(matches.round, round),
      // Una ronda de torneo tiene el rival fuera de la liga. Sin este filtro,
      // una partida interna etiquetada a este torneo y con el mismo número de
      // ronda entraba aquí y se sobreescribía con playerBId nulo: el jugador B
      // desaparecía y sus juegos se borraban, sin deshacer y sin avisar.
      isNull(matches.playerBId),
    )))[0];

  // Una ronda que llega por id tiene que ser de este torneo, de este jugador, y
  // ser una ronda de verdad y no una partida interna.
  if (existing && (
    existing.tournamentId !== tournamentId
    || existing.playerAId !== playerId
    || existing.playerBId !== null
  )) return calla("Esa ronda no es de este torneo o de este jugador.");

  /* v0.15 — el drop. Con «No he acabado el torneo» guardado no se aceptan
     rondas NUEVAS; corregir las que ya estaban sí. La ficha ya no enseña el
     formulario, pero esto es la comprobación de verdad. */
  if (porOtro) {
    const permiso = puedeApuntarPorOtro({
      actor: actor.id, objetivo: playerId, abierto: tour.status === "open",
      actorEsta: await estaEnTorneo(tournamentId, actor.id), objetivoEsta: await estaEnTorneo(tournamentId, playerId),
      yaTieneRonda: Boolean(existing) || Boolean(editingId),
    });
    if (!permiso.ok) return { ok: false, error: MOTIVO_POR_OTRO[permiso.motivo] };
  }

  if (!existing && existingResult?.dropped) {
    return { ok: false, error: await msj("x.85f12362") };
  }

  const id = existing?.id ?? newId("m");
  if (existing) {
    /* Editar el número de ronda puede llevarla a un hueco que ya ocupa otra:
       editar la ronda 2 para ponerle un 1 cuando la 1 ya existe. Un UPDATE
       directo revienta contra `matches_tour_round_idx` a mitad de la
       sentencia, porque el índice es real y no se puede aplazar hasta el
       final de la transacción.

       Se resuelve como un intercambio, en tres pasos con un número de ronda
       centinela (-1) que ninguna ronda de verdad usa —siempre son >= 1—: la
       que estorba se aparta, la que se edita ocupa el hueco, y la que se
       apartó se queda con el número que la primera dejó libre. El resultado
       es que las dos rondas cambian de número entre sí, que es justo lo que
       alguien renumerando esperaría que pasara. */
    if (existing.round !== round) {
      const clash = (await db.select().from(matches).where(and(
        eq(matches.tournamentId, tournamentId),
        eq(matches.playerAId, playerId),
        eq(matches.round, round),
        isNull(matches.playerBId),
      )))[0];
      if (clash && clash.id !== id) {
        await db.update(matches).set({ round: -1 }).where(eq(matches.id, clash.id));
        await db.update(matches).set(values).where(eq(matches.id, id));
        await db.update(matches).set({ round: existing.round }).where(eq(matches.id, clash.id));
      } else {
        await db.update(matches).set(values).where(eq(matches.id, id));
      }
    } else {
      await db.update(matches).set(values).where(eq(matches.id, id));
    }
    await db.delete(games).where(eq(games.matchId, id));
  } else {
    /* El índice único puede saltar en una carrera: dos envíos a la vez con el
       mismo número. Que gane el último en vez de reventar con un 500.

       `targetWhere` no es opcional aquí: `matches_tour_round_idx` es un índice
       PARCIAL (solo donde `tournament_id` no es nulo), y PostgreSQL descarta
       los índices parciales al inferir el árbitro de un ON CONFLICT salvo que
       se repita el predicado. Sin esta línea el error no sería de carrera sino
       de planificación, y fallaría al apuntar CUALQUIER ronda nueva. */
    await db.insert(matches).values({ id, ...values })
      .onConflictDoUpdate({
        target: [matches.tournamentId, matches.playerAId, matches.round],
        targetWhere: sql`${matches.tournamentId} is not null`,
        set: values,
      });
  }
  if (rows.length) {
    await db.insert(games).values(rows.map((r) => ({ matchId: id, ...r, note: "" })));
  }
  // v0.123 — causas de la derrota (o del empate), solo si se tocaron.
  if (str(fd, "causasTocadas") === "1" && !esBye && !np) {
    await guardarCausas(id, playerId, leerCausas(str(fd, "causas")));
  }

  // Si el mazo (o el arquetipo) del torneo se acaba de elegir aquí, queda
  // fijado en el resultado: a partir de la ronda siguiente ya viene puesto y
  // bloqueado.
  const justLocked = !(existingResult?.deckId || existingResult?.archetypeId);
  await syncTournamentRecord(
    tournamentId, playerId,
    justLocked ? deckAId : null,
    justLocked ? archetypeAId : null,
  );
  // v0.144 — apuntada por otro: a su dueño, el aviso para confirmarla. Tocada por su dueño: resuelta.
  if (porOtro) await registrarRondaPorOtro(id, playerId, actor.id);
  else if (existing && actor.id === playerId) await resolverRondaPorOtro(id, playerId, "corregida");
  refresh();
  // v0.140 — «Ronda N: apunta tu resultado» a los del grupo en el torneo de hoy (después de responder).
  if (!opciones.sinAviso) {
    try { after(() => avisoRondaApuntada(tournamentId, round, playerId)); } catch { /* fuera de una petición */ }
  }
  return { ok: true, round, id };
}

export async function saveTournamentRound(fd: FormData) {
  const actor = await requireActor();
  const tournamentId = str(fd, "tournamentId");
  /* v0.108 — desde el modo directo, se vuelve al modo directo. */
  const destinoRonda = str(fd, "directo") === "1" ? `/torneos/${tournamentId}?directo=1` : `/torneos/${tournamentId}`;
  const r = await guardarRondaNucleo(fd, actor);
  const deOtro = Boolean(str(fd, "playerId")) && str(fd, "playerId") !== actor.id && !canManageLeague(actor.role);
  if (r.ok) return redirect(withFlash(destinoRonda, "ok", deOtro ? `Ronda ${r.round} apuntada. Le llega un aviso para confirmarla.` : `Ronda ${r.round} guardada.`));
  if (r.silencioso) return;
  redirect(withFlash(destinoRonda, "error", r.error));
}

/* v0.125 — MODO TORNEO: subir una ronda de la cola del móvil.

   El modo torneo guarda cada ronda en el teléfono y la sube cuando hay red,
   así que esta acción NO redirige: responde, y el navegador decide (quitarla
   de la cola, reintentar o enseñar el fallo). Solo rondas PROPIAS; en modo
   rápido o, desde la v0.128, juego a juego (premios, mulligans y etiquetas). Reenviar la misma ronda no la duplica (índice único por torneo,
   jugador y número), y además:

   · Si en el servidor ya hay una ronda con ese número que el móvil NO conocía
     al apuntarla, y dice otra cosa, no se pisa: se devuelve `conflicto` y la
     persona elige («usar la mía» reenvía con `forzar`).
   · Si dice lo mismo, es que la subida anterior llegó y se perdió la
     respuesta: se da por buena sin tocar nada. */
export type RespuestaCola =
  | { ok: true; yaEstaba?: boolean }
  | { ok: false; error: string; conflicto?: { resultado: string | null; rival: string } };

export async function subirRondaDeCola(fd: FormData): Promise<RespuestaCola> {
  const actor = await requireActor();
  fd.set("playerId", actor.id); // solo las propias, venga lo que venga
  // v0.128 — rápido, o juego a juego si trae el detalle (premios y mulligans).
  const conJuegos = str(fd, "mode") === "games";
  if (!conJuegos) fd.set("mode", "quick");
  fd.delete("matchId");
  const tournamentId = str(fd, "tournamentId");
  const round = int(fd, "round", 1, 1, 50);
  if (str(fd, "conocida") !== "1" && str(fd, "forzar") !== "1") {
    const [hay] = await db.select().from(matches).where(and(
      eq(matches.tournamentId, tournamentId), eq(matches.playerAId, actor.id), eq(matches.round, round), isNull(matches.playerBId),
    ));
    if (hay) {
      const rival = deckOrArchetype(fd, "opponentDeck");
      const np = str(fd, "np");
      /* El resultado, de un lado y del otro, contando juegos si los hay (una ronda
         apuntada juego a juego no siempre lleva el resultado escrito). */
      const porJuegos = (ganadores: string[]) => {
        const a = ganadores.filter((g) => g === "a").length, b = ganadores.filter((g) => g === "b").length;
        return a > b ? "a" : b > a ? "b" : "tie";
      };
      const esperado = str(fd, "bye") === "1" || np === "rival" ? "a" : np === "yo" ? "b"
        : conJuegos ? porJuegos([0, 1, 2, 3, 4].map((i) => str(fd, `g${i}_winner`)).filter(Boolean)) : str(fd, "result");
      const susJuegos = await db.select({ winner: games.winner }).from(games).where(eq(games.matchId, hay.id));
      const guardado = susJuegos.length ? porJuegos(susJuegos.map((g) => g.winner)) : hay.seriesResult;
      const igual = guardado === esperado
        && (hay.deckBId ?? null) === (str(fd, "bye") === "1" || np ? null : rival.deckId)
        && (hay.opponentArchetypeId ?? null) === (str(fd, "bye") === "1" || np ? null : rival.archetypeId);
      if (igual) return { ok: true, yaEstaba: true };
      return { ok: false, error: "En el servidor ya hay otra ronda con ese número.", conflicto: { resultado: hay.seriesResult, rival: hay.opponentName ?? "" } };
    }
  }
  const r = await guardarRondaNucleo(fd, actor);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}


/**
 * v0.15.1 — Drop desde la ronda, en vez de apuntar la siguiente.
 *
 * Pone `dropped` en el resultado del torneo (creándolo si aún no había) y
 * vuelve a la ficha: allí ya no sale el formulario de ronda, y
 * `saveTournamentRound` rechaza rondas nuevas. Corregir las apuntadas sigue
 * pudiéndose.
 */
export async function dropFromTournament(fd: FormData) {
  await setDropped(fd, true);
}

/** Deshacer el drop: vuelve a dejar apuntar rondas. */
export async function undoDrop(fd: FormData) {
  await setDropped(fd, false);
}

export async function deleteTournamentRound(fd: FormData) {
  const actor = await requireActor();
  const id = str(fd, "id");
  const row = (await db.select().from(matches).where(eq(matches.id, id)))[0];
  if (!row || !row.tournamentId) return;
  if (!owns(actor, row.playerAId)) return;

  // La misma puerta que al guardar: la ficha esconde el botón en un torneo
  // cerrado, pero esconder un botón no protege nada.
  const tour = (await db.select().from(tournaments).where(eq(tournaments.id, row.tournamentId)))[0];
  // v0.16: un organizador puede corregir también un torneo ya cerrado.
  if (!tour || (tour.status !== "open" && !canManageLeague(actor.role))) return;

  await db.delete(matches).where(eq(matches.id, id));
  await syncTournamentRecord(row.tournamentId, row.playerAId);
  refresh();
  redirect(withFlash(`/torneos/${row.tournamentId}`, "ok", await msj("x.77325517")));
}

/** Recalcular el récord a mano, por si alguien editó rondas sueltas. */
export async function refreshTournamentRecord(fd: FormData) {
  const actor = await requireActor();
  const tournamentId = str(fd, "tournamentId");
  const playerId = str(fd, "playerId") || actor.id;
  if (!tournamentId || !owns(actor, playerId)) return;
  const tour = (await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)))[0];
  if (tour?.status !== "open") return;
  await syncTournamentRecord(tournamentId, playerId);
  refresh();
}

/** v0.19 — Lo mismo que el cron diario, a mano. Solo organizadores. */
export async function limpiarTorneosAbandonados() {
  await requireManager();
  const borrados = await borrarTorneosAbandonados();
  // v0.45 — lo mismo que hace el cron cada noche: también cierra los que se
  // quedaron abiertos más de una semana con datos dentro.
  const cerrados = await cerrarTorneosTerminados();
  refresh();
  const partes = [
    borrados.length ? `${borrados.length} sin participación borrado(s)` : "",
    cerrados.length ? `${cerrados.length} en curso de hace más de una semana cerrado(s)` : "",
  ].filter(Boolean);
  redirect(withFlash("/ajustes", "ok", partes.length
    ? `${partes.join(" y ")}: ${[...borrados, ...cerrados].map((t) => t.name).join(", ").slice(0, 160)}.`
    : "No había nada que limpiar ni que cerrar."));
}

/* =========================================================================
   v0.36 — Importar de Limitless los torneos online que habéis jugado.

   Cómo funciona: se piden los torneos online recientes, se baja la
   clasificación de cada uno y se busca en ella a la gente de la liga por su
   nick. Los que incluyan a alguien se crean con su resultado dentro; los
   demás no se tocan.

   Tres cosas que son a propósito:

   · **De cada clasificación solo se queda lo vuestro.** `vuestrosEnElTorneo`
     descarta las demás filas antes de devolver nada. Son personas con nombre
     y apellidos que no se han dado de alta aquí (misma norma que la v0.12).
   · **Idempotente.** El id del torneo lleva dentro el de Limitless
     (`ltl-<id>`), así que reimportar cae sobre la misma fila. Y un resultado
     que ya se editó a mano no se pisa: manda lo tecleado.
   · **No borra nada.** Si un torneo importado no interesa, se borra a mano, o
     lo hace solo el cron de limpieza si nadie apuntó nada en tres días.
   ========================================================================= */

/**
 * v0.132 — Completar las RONDAS de los torneos online ya importados (resultado
 * y mazo rival de cada ronda, desde los emparejamientos de Limitless). Con
 * `tournamentId`, solo ese torneo; sin él, unos cuantos de los pendientes.
 */
export async function completarRondasLimitless(fd: FormData) {
  const actor = await requireManager();
  const torneoId = str(fd, "tournamentId") || null;
  const vuelta = torneoId ? `/torneos/${torneoId}` : "/ajustes#fuentes";
  let r: ResumenRondasOnline;
  try {
    r = await completarRondasOnline({ max: 12, actorId: actor.id, torneoId });
  } catch (e) {
    console.error("[rondas online]", e instanceof Error ? e.message : e);
    return redirect(withFlash(vuelta, "error", "No se han podido traer las rondas de Limitless. Prueba otra vez en un momento."));
  }
  refresh();
  redirect(withFlash(vuelta, "ok", torneoId
    ? `${r.rondas} ronda(s) nueva(s)${r.sinMazo ? ` (${r.sinMazo} sin mazo rival identificado)` : ""}. Si alguien sigue sin rondas, es que Limitless no tiene sus emparejamientos o no ha puesto su nick.`
    : `${r.torneos} torneo(s) revisados, ${r.rondas} ronda(s) nueva(s)${r.sinMazo ? ` (${r.sinMazo} sin mazo rival identificado)` : ""}. Quedan ${r.quedan} torneo(s) por completar${r.quedan ? ": vuelve a pulsar" : ""}.`));
}

export async function importarTorneosLimitless(fd: FormData) {
  const actor = await requireManager();
  // v0.122 — una VENTANA de días (antes: los 25–50 torneos más recientes de
  // toda la plataforma, unas horas). Ver `lib/importarLimitlessDb.ts`.
  const dias = Math.min(Math.max(1, Number(str(fd, "dias")) || 7), 30);
  const r = await importarDesdeLimitless({ dias, maxTorneos: dias > 7 ? 250 : 150, actorId: actor.id });
  if (!r.mirados && r.sinNick.length && !r.nuevos) {
    redirect(withFlash("/ajustes", "error", await msj("x.58ce5300")));
  }
  revalidatePath("/", "layout");
  const pendientes = r.sinNick.length ? ` Sin nick y por tanto sin buscar: ${r.sinNick.join(", ")}.` : "";
  redirect(withFlash("/ajustes", "ok",
    `${r.mirados} torneos online mirados (${dias} días): ${r.nuevos} nuevo(s), ${r.actualizados} ya conocido(s), ${r.resultados} resultado(s) nuevo(s), ${r.rondas} ronda(s) nueva(s)${r.rondasSinMazo ? ` (${r.rondasSinMazo} sin mazo rival identificado)` : ""}.${pendientes}`));
}

/**
 * v0.135 — FUSIONAR dos torneos que son el mismo (duplicados). Solo
 * organizadores. Se queda `conservar` y se le pasa todo lo de `quitar`:
 *   · los resultados (si alguien está en los dos, manda el del que se conserva);
 *   · las rondas (si una choca con otra del mismo jugador y número, se pierde
 *     la del que se quita: el que se conserva manda);
 *   · los «iré», los eventos del calendario y la dirección;
 *   · los datos que le falten (asistencia, rondas, corte, sede, ciudad, hora).
 * Después se borra el que sobra y se recalculan los CP.
 */
export async function fusionarTorneos(fd: FormData) {
  await requireManager();
  const keepId = str(fd, "conservar"), dropId = str(fd, "quitar");
  if (!keepId || !dropId || keepId === dropId) return;
  const [keep] = await db.select().from(tournaments).where(eq(tournaments.id, keepId));
  const [drop] = await db.select().from(tournaments).where(eq(tournaments.id, dropId));
  if (!keep || !drop) return redirect(withFlash("/torneos/duplicados", "error", "Uno de los dos torneos ya no existe."));

  // Resultados.
  const yaEstan = new Set((await db.select({ p: tournamentResults.playerId }).from(tournamentResults).where(eq(tournamentResults.tournamentId, keepId))).map((r) => r.p));
  const susResultados = await db.select({ id: tournamentResults.id, p: tournamentResults.playerId }).from(tournamentResults).where(eq(tournamentResults.tournamentId, dropId));
  for (const r of susResultados) {
    if (!yaEstan.has(r.p)) await db.update(tournamentResults).set({ tournamentId: keepId }).where(eq(tournamentResults.id, r.id));
  }
  // Rondas: las que no chocan pasan; las que chocan se borran (si no, al borrar el torneo se quedarían sueltas como amistosos).
  const ocupadas = new Set((await db.select({ p: matches.playerAId, r: matches.round }).from(matches).where(eq(matches.tournamentId, keepId))).map((m) => `${m.p}:${m.r}`));
  const susRondas = await db.select({ id: matches.id, p: matches.playerAId, r: matches.round }).from(matches).where(eq(matches.tournamentId, dropId));
  let perdidas = 0;
  for (const m of susRondas) {
    if (ocupadas.has(`${m.p}:${m.r}`)) { await db.delete(matches).where(eq(matches.id, m.id)); perdidas++; }
    else { await db.update(matches).set({ tournamentId: keepId }).where(eq(matches.id, m.id)); ocupadas.add(`${m.p}:${m.r}`); }
  }
  // «Iré», calendario y dirección: con try/catch, por si alguna tabla aún no está migrada.
  const intentos: Array<() => Promise<unknown>> = [
    () => db.execute(sql`UPDATE asistencias a SET item = ${"torneo:" + keepId} WHERE a.item = ${"torneo:" + dropId}
      AND NOT EXISTS (SELECT 1 FROM asistencias b WHERE b.player_id = a.player_id AND b.item = ${"torneo:" + keepId})`),
    () => db.execute(sql`DELETE FROM asistencias WHERE item = ${"torneo:" + dropId}`),
    () => db.update(events).set({ tournamentId: keepId }).where(eq(events.tournamentId, dropId)),
    () => db.execute(sql`UPDATE tournament_direcciones SET tournament_id = ${keepId} WHERE tournament_id = ${dropId}
      AND NOT EXISTS (SELECT 1 FROM tournament_direcciones WHERE tournament_id = ${keepId})`),
  ];
  for (const paso of intentos) { try { await paso(); } catch (e) { console.warn("[fusionar]", e instanceof Error ? e.message : e); } }
  // Lo que le falte al que se queda.
  const relleno: Partial<typeof tournaments.$inferInsert> = {};
  if (keep.playerCount == null && drop.playerCount != null) relleno.playerCount = drop.playerCount;
  if (keep.rounds == null && drop.rounds != null) relleno.rounds = drop.rounds;
  if (keep.topCut == null && drop.topCut != null) relleno.topCut = drop.topCut;
  if (!keep.venue && drop.venue) relleno.venue = drop.venue;
  if (!keep.city && drop.city) relleno.city = drop.city;
  if (!keep.startTime && drop.startTime) relleno.startTime = drop.startTime;
  if (!keep.url && drop.url) relleno.url = drop.url;
  if (Object.keys(relleno).length) await db.update(tournaments).set(relleno).where(eq(tournaments.id, keepId));
  await db.delete(tournaments).where(eq(tournaments.id, dropId));
  await recalcTournamentCp(keepId, { kind: cpKindOf(keep), playerCount: relleno.playerCount ?? keep.playerCount, season: keep.season ?? seasonOfDate(keep.date) ?? undefined });
  refresh();
  redirect(withFlash("/torneos/duplicados", "ok", `Fusionados en «${keep.name}».${perdidas ? ` ${perdidas} ronda(s) repetida(s) del otro se han descartado.` : ""}`));
}


/**
 * v0.143 — Mandar (o volver a mandar) a Discord el informe del grupo de un
 * torneo, con su imagen. Solo organizadores. El cron lo manda solo entre 2 y
 * 7 días después de un evento grande; esto es para adelantarlo o repetirlo.
 */
export async function enviarInformeGrupo(fd: FormData) {
  await requireManager();
  const torneoId = str(fd, "tournamentId");
  const vuelta = `/torneos/${torneoId}`;
  const { loadSnapshot } = await import("@/lib/data");
  const { datosInformeGrupo } = await import("@/lib/informeGrupoDb");
  const { embedInformeGrupo } = await import("@/lib/informeGrupo");
  const { notificarInformeGrupo, urlApp } = await import("@/lib/discord");
  const { guardarAjuste } = await import("@/lib/ajustesExtraDb");
  const d = datosInformeGrupo(await loadSnapshot(), torneoId);
  if (!d) return redirect(withFlash(vuelta, "error", "Nadie del grupo tiene resultado ni rondas en este torneo."));
  const app = urlApp();
  let png: ArrayBuffer | null = null;
  try {
    const { imagenInformeGrupo } = await import("@/lib/informeGrupoImagen");
    png = await imagenInformeGrupo(d, app).arrayBuffer();
  } catch { png = null; }
  const ok = await notificarInformeGrupo(embedInformeGrupo(d.torneo, d.informe, app), png, `informe-${torneoId}.png`);
  if (ok) await guardarAjuste(`informe_grupo:${torneoId}`, todayISO());
  redirect(withFlash(vuelta, ok ? "ok" : "error", ok ? "Informe del grupo enviado a Discord." : "No se ha podido enviar: revisa los webhooks de Discord en Ajustes."));
}

/**
 * v0.144 — Guardar de una vez las rondas pegadas desde Limitless Labs (o
 * escritas a mano en esa lista). Solo las propias. Las rondas que ya estaban
 * apuntadas NO se pisan; las que no tienen mazo del rival (y no son BYE) se
 * saltan, porque una ronda sin mazo enfrente no se puede guardar.
 */
export async function guardarRondasPegadas(fd: FormData) {
  const actor = await requireActor();
  const tournamentId = str(fd, "tournamentId");
  const vuelta = `/torneos/${tournamentId}`;
  const rondas = leerRondasParaGuardar(str(fd, "rondas"));
  if (!rondas.length) return redirect(withFlash(vuelta, "error", "No había ninguna ronda que guardar."));
  const ya = new Set((await db.select({ r: matches.round }).from(matches).where(and(
    eq(matches.tournamentId, tournamentId), eq(matches.playerAId, actor.id), isNull(matches.playerBId),
  ))).map((x) => x.r));
  const miMazo = str(fd, "deckAId");
  let guardadas = 0, saltadas = 0, sinMazo = 0;
  let error: string | null = null;
  for (const r of rondas) {
    if (ya.has(r.ronda)) { saltadas++; continue; }
    if (!r.bye && !r.arq) { sinMazo++; continue; }
    const f = new FormData();
    f.set("tournamentId", tournamentId);
    f.set("playerId", actor.id);
    f.set("round", String(r.ronda));
    f.set("mode", "quick");
    if (miMazo) f.set("deckAId", miMazo);
    if (r.bye) f.set("bye", "1");
    else {
      f.set("result", r.r === "w" ? "a" : r.r === "l" ? "b" : "tie");
      f.set("opponentDeck", `${ARCHETYPE_PREFIX}${r.arq}`);
    }
    const res = await guardarRondaNucleo(f, actor, { sinAviso: true });
    if (res.ok) guardadas++;
    else { error = res.error; break; }
  }
  refresh();
  const partes = [`${guardadas} ronda(s) guardada(s)`];
  if (saltadas) partes.push(`${saltadas} ya estaban apuntadas (no se han tocado)`);
  if (sinMazo) partes.push(`${sinMazo} sin mazo del rival (apúntalas a mano)`);
  redirect(withFlash(vuelta, error && !guardadas ? "error" : "ok", error ? `${partes.join(", ")}. Se paró en una: ${error}` : `${partes.join(", ")}.`));
}

/** v0.144 — Confirmar (o ir a corregir) una ronda que te apuntó otro del grupo. */
export async function confirmarRondaPorOtro(fd: FormData) {
  const actor = await requireActor();
  const matchId = str(fd, "matchId");
  const ok = await resolverRondaPorOtro(matchId, actor.id, "confirmada");
  refresh();
  redirect(withFlash("/avisos", ok ? "ok" : "error", ok ? "Ronda confirmada." : "Esa ronda ya estaba resuelta."));
}

/**
 * v0.145 — Importar desde Limitless Labs con un enlace. El del evento: a todos
 * los del grupo que salgan en su clasificación (por su nombre de Play!
 * Pokémon). El de la página de un jugador: a quien lo pega (o, si es
 * organizador, a quien elija). Para el evento hay que estar en el torneo o
 * ser organizador.
 */
export async function importarDesdeLabs(fd: FormData) {
  const actor = await requireActor();
  const tournamentId = str(fd, "tournamentId");
  const vuelta = `/torneos/${tournamentId}`;
  const url = str(fd, "url").slice(0, 300);
  const { enlaceLabs } = await import("@/lib/pegarLabs");
  const e = enlaceLabs(url);
  if (!e) return redirect(withFlash(vuelta, "error", "Pega un enlace de labs.limitlesstcg.com (el del evento o el de tu página de jugador)."));
  const { importarGrupoLabs, importarJugadorLabs } = await import("@/lib/labsDb");
  const manager = canManageLeague(actor.role);
  let r;
  if (e.jugador) {
    const pedido = str(fd, "playerId");
    const playerId = manager && pedido ? pedido : actor.id;
    r = await importarJugadorLabs(tournamentId, playerId, url, actor.id);
  } else {
    const { estaEnTorneo } = await import("@/lib/rondasPorOtroDb");
    if (!manager && !(await estaEnTorneo(tournamentId, actor.id))) {
      return redirect(withFlash(vuelta, "error", "Para importar a todo el grupo tienes que estar en este torneo (o ser organizador). Con el enlace de tu página de jugador te importas tú."));
    }
    r = await importarGrupoLabs(tournamentId, url, actor.id);
  }
  refresh();
  if (r.error) return redirect(withFlash(vuelta, "error", r.error));
  const partes = [`${r.jugadores} del grupo importado(s), ${r.rondas} ronda(s) nueva(s)`];
  if (r.sinMazo) partes.push(`${r.sinMazo} sin mazo rival reconocido`);
  if (r.noEncontrados.length) partes.push(`no salen en Labs: ${r.noEncontrados.join(", ")}`);
  if (r.ambiguos.length) partes.push(`varios con el mismo nombre (que peguen su enlace): ${r.ambiguos.join(", ")}`);
  if (r.sinNombre.length) partes.push(`sin nombre de Play! en su perfil: ${r.sinNombre.join(", ")}`);
  redirect(withFlash(vuelta, "ok", `${partes.join(". ")}.`));
}
