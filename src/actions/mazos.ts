"use server";

/* Mazos, arquetipos, favoritos y el catálogo.
   v0.47 — partido de `src/actions/index.ts`. */

import { redirect } from "next/navigation";
import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { archetypes, deckFavorites, decks, ladderEntries, livePartidas, liveSesiones, matches, players, tournamentResults, tournaments } from "@/db/schema";
import { leerImportadas, partidasNuevas } from "@/lib/livePartidas";
import { nivelValido } from "@/lib/dificultad";
import { pesoLadder, rangoDelPeriodo } from "@/lib/ladderPeso";
import { huellasLive, votar } from "@/lib/mazosExtraDb";
import { creaCiclo } from "@/lib/arquetipos";
import { canManageLeague } from "@/lib/auth";
import { parseDeckList, suggestArchetype } from "@/lib/decklist";
import { newId, todayISO } from "@/lib/format";
import { pokeSlug } from "@/lib/pokemon";
import { withFlash } from "@/lib/flash";
import { fetchArchetypeCatalog } from "@/lib/sources/limitless";
import { energyTypesOf } from "@/lib/sources/pokeapi";
import type { FormState } from "@/lib/types";
import {
  str, int, isoDate, bool, pick, refresh, safeBack, requireActor, requireManager, ensureArchetype, canEditDeck,
  msj,
} from "./_comun";

/**
 * Crear arquetipos lo puede hacer cualquiera (hace falta al registrar una
 * partida). Editar uno que ya existe, no: cambia las estadísticas de todos.
 */
export async function saveArchetype(fd: FormData) {
  const actor = await requireActor();
  const editing = str(fd, "id");
  if (editing && !canManageLeague(actor.role)) return;

  const id = editing || newId("a");
  const main = pokeSlug(str(fd, "main"));
  const secondary = pokeSlug(str(fd, "secondary"));
  const values = {
    name: (str(fd, "name") || [main, secondary].filter(Boolean).join(" / ")).slice(0, 80),
    main, secondary,
    type: str(fd, "type") || "colorless",
  };
  if (!values.name) return;
  if (editing) await db.update(archetypes).set(values).where(eq(archetypes.id, id));
  else await db.insert(archetypes).values({ id, ...values });
  refresh();
}

export async function saveDeck(fd: FormData) {
  const actor = await requireActor();
  const editing = str(fd, "id");
  const list = String(fd.get("list") ?? "");
  const parsed = list.trim() ? parseDeckList(list) : null;

  // `scope` decide de quién es: "shared" lo deja sin dueño, en la biblioteca
  // de la liga, que es lo que hace falta para apuntar el mazo de un rival sin
  // tener que inventarle una cuenta.
  const scope = pick(fd, "scope", ["mine", "shared"] as const, "mine");

  // Al editar, el dueño lo dice la fila que ya está guardada, no el formulario:
  // si no, mandando el id de un mazo ajeno te lo apropiabas.
  let owner: string | null = scope === "shared" ? null : actor.id;
  if (editing) {
    const current = (await db.select().from(decks).where(eq(decks.id, editing)))[0];
    if (!current || !canEditDeck(actor, current)) return;
    // Mover un mazo entre «mío» y «de la liga» sí se permite, porque es una
    // decisión legítima; lo que no se permite es quedárselo de otra persona.
    if (scope === "shared") {
      owner = null;
    } else if (canManageLeague(actor.role)) {
      // Un organizador sí puede decir de quién es: el selector de jugador que
      // le enseña el formulario tiene que hacer algo.
      owner = str(fd, "playerId") || current.playerId || actor.id;
    } else {
      owner = current.playerId ?? actor.id;
    }
  } else if (scope === "mine" && canManageLeague(actor.role)) {
    owner = str(fd, "playerId") || actor.id;
  }

  let main = str(fd, "main");
  let secondary = str(fd, "secondary");
  if (!main && parsed) {
    const s = suggestArchetype(parsed);
    main = s.main;
    secondary = s.secondary;
  }

  const picked = str(fd, "archetypeId");
  const archetypeId = picked || (await ensureArchetype(main, secondary, str(fd, "type"), str(fd, "archetypeName")));

  const values = {
    playerId: owner,
    archetypeId,
    name: (str(fd, "name") || [main, secondary].filter(Boolean).join(" / ") || "Mazo").slice(0, 80),
    list,
    listJson: parsed,
    notes: str(fd, "notes").slice(0, 2000), // v0.59 — comentarios de la lista
    format: str(fd, "format") || "standard",
    retired: bool(fd, "retired"),
    liveWins: int(fd, "liveWins", 0, 0, 99999),
    liveLosses: int(fd, "liveLosses", 0, 0, 99999),
    created: isoDate(fd, "created") ?? todayISO(),
  };

  if (editing) {
    await db.update(decks).set(values).where(eq(decks.id, editing));
  } else {
    const nuevoId = newId("d");
    await db.insert(decks).values({ id: nuevoId, ...values, createdBy: actor.id });
    // v0.137 — la dificultad que le pone quien lo crea es su primer voto (luego vota todo el mundo).
    const dif = nivelValido(str(fd, "dificultad"));
    if (dif) await votar(nuevoId, actor.id, dif);
  }
  refresh();
  // Volver a donde estabas. Crear un mazo casi siempre es un desvío en mitad
  // de otra cosa —apuntando una ronda, rellenando un torneo—, y mandar a todo
  // el mundo a /mazos era perder el hilo.
  redirect(withFlash(safeBack(fd, "/mazos"), "ok", editing ? "Mazo guardado." : "Mazo creado."));
}

export async function deleteDeck(fd: FormData) {
  const actor = await requireActor();
  const id = str(fd, "id");
  const current = (await db.select().from(decks).where(eq(decks.id, id)))[0];
  if (!current || !canEditDeck(actor, current)) redirect("/mazos");

  /* Un mazo de la biblioteca lo puede estar usando gente que no eres tú, y las
     claves ajenas son ON DELETE SET NULL: borrarlo deja las rondas y los
     resultados de otros sin mazo, en silencio y sin deshacer. Si está en uso
     se retira en vez de borrarse — sigue en el historial de quien lo jugó y
     desaparece de los selectores, que es lo que se quería. */
  const [inResults] = await db.select({ n: sql<number>`count(*)::int` })
    .from(tournamentResults).where(eq(tournamentResults.deckId, id));
  const [inMatches] = await db.select({ n: sql<number>`count(*)::int` })
    .from(matches).where(or(eq(matches.deckAId, id), eq(matches.deckBId, id)));
  const uses = (inResults?.n ?? 0) + (inMatches?.n ?? 0);

  if (uses > 0) {
    await db.update(decks).set({ retired: true }).where(eq(decks.id, id));
  } else {
    await db.delete(decks).where(eq(decks.id, id));
  }
  refresh();
  // Retirar y borrar no son lo mismo, y el aviso lo dice: si el mazo estaba en
  // uso no ha desaparecido, y quien le dé a «borrar» tiene que enterarse.
  redirect(withFlash(
    "/mazos", "ok",
    uses > 0
      ? `«${current.name}» está en uso en ${uses} sitio(s): se ha retirado en vez de borrarse.`
      : `Mazo «${current.name}» borrado.`,
  ));
}

/**
 * Marcar o desmarcar un mazo como favorito.
 *
 * Un favorito no es propiedad: es solo lo que sale primero en los selectores.
 * Puedes marcar un mazo de la biblioteca compartida sin que deje de ser de
 * todos, que es justo para lo que sirve.
 */
export async function toggleDeckFavorite(fd: FormData) {
  const actor = await requireActor();
  const deckId = str(fd, "deckId");
  if (!deckId) return;

  const deck = (await db.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId)))[0];
  if (!deck) return;

  const existing = (await db.select().from(deckFavorites).where(and(
    eq(deckFavorites.playerId, actor.id),
    eq(deckFavorites.deckId, deckId),
  )))[0];

  if (existing) {
    await db.delete(deckFavorites).where(and(
      eq(deckFavorites.playerId, actor.id),
      eq(deckFavorites.deckId, deckId),
    ));
  } else {
    await db.insert(deckFavorites)
      .values({ playerId: actor.id, deckId })
      // Dos toques seguidos en el móvil no deben reventar con un 23505.
      .onConflictDoNothing();
  }
  refresh();
}

/* ------------------------------------------------ catálogo de arquetipos -- */

/**
 * Traer del metagame los arquetipos que falten, sin salir de la web.
 *
 * Es lo mismo que `npm run archetypes:sync`, pero desde Ajustes: para usar el
 * script hace falta tener el proyecto abierto en un ordenador con Node, y eso
 * en la práctica significa que no se hace nunca. El catálogo se quedaba viejo
 * y faltaban mazos —Grimmsnarl, sin ir más lejos—.
 *
 * Solo añade y solo pinta lo que está en incoloro. Nunca renombra nada que ya
 * exista: si le habéis puesto vuestro nombre a un arquetipo, ese se queda.
 */
export async function syncArchetypes(_prev: FormState, fd: FormData): Promise<FormState> {
  const actor = await requireManager();
  void actor;

  // Ojo con el nombre: `tournaments` a secas taparía la tabla importada arriba.
  const toScan = int(fd, "tournaments", 20, 5, 40);
  const minPlayers = int(fd, "minPlayers", 16, 0, 5000);

  let found;
  try {
    const res = await fetchArchetypeCatalog({
      tournaments: toScan,
      minPlayers,
      apiKey: process.env.LIMITLESS_API_KEY,
    });
    found = res.archetypes;
  } catch (e) {
    return {
      error: `No se ha podido hablar con Limitless: ${e instanceof Error ? e.message : "error de red"}.`,
    };
  }
  if (!found.length) return { error: await msj("x.f57b2245") };

  const existing = await db.select().from(archetypes);
  const byLimitlessId = new Set(existing.map((a) => a.limitlessId).filter(Boolean));
  const byPair = new Set(existing.map((a) => `${a.main}|${a.secondary}`));

  const nuevos = found.filter(
    (d) => !byLimitlessId.has(d.identifier) && !byPair.has(`${d.main}|${d.secondary}`),
  );
  /* Los que se quedaron en incoloro. Se acotan a 40 por pasada porque cada uno
     es una consulta a PokéAPI y esto corre dentro de una función serverless con
     límite de tiempo: más vale pintar cuarenta y volver a pulsar que quedarse
     a medias y no guardar nada. */
  const sinColor = existing.filter((a) => a.type === "colorless" && a.main).slice(0, 40);

  if (!nuevos.length && !sinColor.length) {
    return { ok: `El catálogo ya está al día: ${existing.length} arquetipos.` };
  }

  const types = await energyTypesOf([
    ...nuevos.map((d) => d.main),
    ...sinColor.map((a) => a.main),
  ]);

  if (nuevos.length) {
    // `onConflictDoNothing` porque el id se trunca a 60 caracteres y dos
    // identificadores largos podrían chocar: mejor saltarse uno que tirar el
    // insert entero con un 23505 y no añadir ninguno.
    await db.insert(archetypes).values(
      nuevos.map((d) => ({
        id: `lt-${d.identifier}`.slice(0, 60),
        name: d.name,
        main: d.main,
        secondary: d.secondary,
        type: types.get(d.main) ?? "colorless",
        limitlessId: d.identifier,
      })),
    ).onConflictDoNothing();
  }

  let pintados = 0;
  for (const a of sinColor) {
    const t = types.get(a.main);
    if (!t || t === "colorless") continue;
    await db.update(archetypes).set({ type: t }).where(eq(archetypes.id, a.id));
    pintados++;
  }

  refresh();
  const partes = [
    nuevos.length ? `${nuevos.length} arquetipo(s) nuevo(s)` : "",
    pintados ? `${pintados} con el color puesto` : "",
  ].filter(Boolean);
  return { ok: `Listo: ${partes.join(" y ")}.` };
}

/* ================================================================ v0.21 -- */

/**
 * Familias de arquetipos: guarda de una vez el padre de cada arquetipo
 * (campos `parent:<id>`). Solo organizadores. Rechaza ciclos en silencio
 * (deja ese arquetipo como estaba) y lo cuenta en el aviso.
 */
export async function saveArchetypeParents(fd: FormData) {
  await requireManager();
  const filas = await db.select({ id: archetypes.id, parentId: archetypes.parentId }).from(archetypes);
  const ids = new Set(filas.map((f) => f.id));
  const parentOf = new Map<string, string | null>(filas.map((f) => [f.id, f.parentId]));

  let cambios = 0, rechazados = 0;
  for (const [k, v] of fd.entries()) {
    if (typeof k !== "string" || !k.startsWith("parent:")) continue;
    const id = k.slice("parent:".length);
    if (!ids.has(id)) continue;
    const padre = typeof v === "string" && v && ids.has(v) ? v : null;
    if (padre === (parentOf.get(id) ?? null)) continue;
    if (padre && creaCiclo(id, padre, parentOf)) { rechazados++; continue; }
    parentOf.set(id, padre);
    await db.update(archetypes).set({ parentId: padre }).where(eq(archetypes.id, id));
    cambios++;
  }
  refresh();
  redirect(withFlash("/ajustes", rechazados ? "error" : "ok",
    `${cambios} arquetipo(s) actualizado(s)${rechazados ? `; ${rechazados} sin cambiar porque harían un círculo` : ""}.`));
}

/**
 * v0.137 — Votar la dificultad de un mazo (1 muy fácil … 5 muy difícil). Cada
 * uno su voto; volver a votar lo cambia y «0» lo quita. Cualquiera puede votar
 * cualquier mazo: la dificultad es la media de todos.
 */
export async function votarDificultad(fd: FormData) {
  const actor = await requireActor();
  const deckId = str(fd, "deckId");
  const nivel = nivelValido(str(fd, "nivel"));
  const [d] = await db.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId));
  if (!d) return;
  const ok = await votar(deckId, actor.id, nivel);
  refresh();
  redirect(withFlash(safeBack(fd, "/mazos"), ok ? "ok" : "error", ok ? (nivel ? "Voto guardado." : "Voto quitado.") : "No se ha podido guardar: falta la migración 0038."));
}

/**
 * v0.137 — Apuntar una sesión del PTCG Live: victorias y derrotas entre dos
 * fechas. Se guarda con el rango del ladder de esas fechas (la media de lo que
 * apuntaste en el ladder entre ellas; si nada, el último de antes; si nada, el
 * actual) y se suma al total del mazo, como hasta ahora.
 */
export async function anotarSesionLive(fd: FormData) {
  const actor = await requireActor();
  const deckId = str(fd, "deckId");
  const [d] = await db.select().from(decks).where(eq(decks.id, deckId));
  if (!d || !canEditDeck(actor, d)) return;
  const wins = int(fd, "wins", 0, 0, 9999), losses = int(fd, "losses", 0, 0, 9999);
  let desde = isoDate(fd, "desde") ?? todayISO(), hasta = isoDate(fd, "hasta") ?? todayISO();
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  if (wins + losses === 0) return redirect(withFlash(safeBack(fd, `/mazos/${deckId}`), "error", "Pon al menos una victoria o una derrota."));
  const quien = d.playerId ?? actor.id;
  const entradas = await db.select({ elo: ladderEntries.elo, creado: ladderEntries.createdAt }).from(ladderEntries).where(eq(ladderEntries.playerId, quien));
  const [p] = await db.select({ elo: players.ladderElo }).from(players).where(eq(players.id, quien));
  const rango = rangoDelPeriodo(entradas.map((e) => ({ elo: e.elo, fecha: e.creado.toISOString().slice(0, 10) })), desde, hasta, p?.elo ?? null);
  try {
    await db.insert(liveSesiones).values({ id: newId("ls"), deckId, playerId: quien, wins, losses, desde, hasta, rango });
  } catch (e) {
    console.warn("[live] sesión sin guardar (¿falta la migración 0038?)", e instanceof Error ? e.message : e);
    return redirect(withFlash(safeBack(fd, `/mazos/${deckId}`), "error", "No se ha podido guardar la sesión: falta la migración 0038."));
  }
  await db.update(decks).set({ liveWins: d.liveWins + wins, liveLosses: d.liveLosses + losses }).where(eq(decks.id, deckId));
  refresh();
  redirect(withFlash(safeBack(fd, `/mazos/${deckId}`), "ok",
    `Sesión guardada: ${wins}-${losses}${rango != null ? ` con ${rango} de ladder (peso ${pesoLadder(rango).toLocaleString("es-ES")})` : " (sin rango del ladder en esas fechas: peso 1)"}.`));
}

/**
 * v0.143 — Importar partidas del PTCG Live UNA A UNA: además de la sesión del
 * día (victorias y derrotas con su rango del ladder, como antes), cada partida
 * con el mazo del rival, para la matriz de emparejamientos. Del rival solo se
 * guarda el arquetipo, nunca su nick. Las partidas ya importadas (misma
 * huella) no se cuentan otra vez. Sin la migración 0041, se guarda solo la
 * sesión, como en la v0.141.
 */
export async function importarPartidasLive(fd: FormData) {
  const actor = await requireActor();
  const deckId = str(fd, "deckId");
  const volver = safeBack(fd, `/mazos/${deckId}`);
  const [d] = await db.select().from(decks).where(eq(decks.id, deckId));
  if (!d || !canEditDeck(actor, d)) return;
  const quien = d.playerId ?? actor.id;
  const hoy = isoDate(fd, "fecha") ?? todayISO();
  const ya = await huellasLive(quien);
  const nuevas = partidasNuevas(leerImportadas(str(fd, "partidas")), ya ?? new Set());
  if (!nuevas.length) return redirect(withFlash(volver, "error", "Esas partidas ya estaban importadas."));
  // Los arquetipos del rival tienen que existir: lo que no, se queda sin rival (y fuera de la matriz).
  const validos = new Set((await db.select({ id: archetypes.id }).from(archetypes)).map((a) => a.id));
  const wins = nuevas.filter((p) => p.r === "w").length, losses = nuevas.length - wins;
  const entradas = await db.select({ elo: ladderEntries.elo, creado: ladderEntries.createdAt }).from(ladderEntries).where(eq(ladderEntries.playerId, quien));
  const [p] = await db.select({ elo: players.ladderElo }).from(players).where(eq(players.id, quien));
  const rango = rangoDelPeriodo(entradas.map((e) => ({ elo: e.elo, fecha: e.creado.toISOString().slice(0, 10) })), hoy, hoy, p?.elo ?? null);
  const sesionId = newId("ls");
  try {
    await db.insert(liveSesiones).values({ id: sesionId, deckId, playerId: quien, wins, losses, desde: hoy, hasta: hoy, rango });
  } catch (e) {
    console.warn("[live] sesión sin guardar (¿falta la migración 0038?)", e instanceof Error ? e.message : e);
    return redirect(withFlash(volver, "error", "No se ha podido guardar la sesión: falta la migración 0038."));
  }
  let conCruce = 0;
  if (ya) {
    try {
      const filas = nuevas.map((x) => ({
        id: newId("lp"), playerId: quien, deckId, sesionId, archetypeId: d.archetypeId,
        rivalArchetypeId: x.rival && validos.has(x.rival) ? x.rival : null,
        resultado: x.r, empece: x.empece, fecha: hoy, rango, huella: x.h,
      }));
      await db.insert(livePartidas).values(filas).onConflictDoNothing();
      conCruce = filas.filter((x) => x.rivalArchetypeId).length;
    } catch (e) {
      console.warn("[live] partidas sin guardar (¿falta la migración 0041?)", e instanceof Error ? e.message : e);
    }
  }
  await db.update(decks).set({ liveWins: d.liveWins + wins, liveLosses: d.liveLosses + losses }).where(eq(decks.id, deckId));
  refresh();
  redirect(withFlash(volver, "ok",
    `Importadas ${nuevas.length} partida(s): ${wins}-${losses}${ya ? `, ${conCruce} con el mazo del rival para la matriz` : ""}.`));
}
