import Link from "next/link";
import { archetypesOfMatch } from "@/lib/stats";
import { eloDeTorneo, resumenTorneo } from "@/lib/resumenTorneo";
import { CompartirResumen } from "@/components/CompartirResumen";
import { cargarDatosRecomendador } from "@/lib/recomendadorDatos";
import { probsCruce, tipoRecomendador } from "@/lib/recomendador";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tournaments } from "@/db/schema";
import { notFound } from "next/navigation";
import { canManageLeague } from "@/lib/auth";
import {
  archetypeOptions,
  currentPlayer,
  deckOptions,
  loadSnapshot,
} from "@/lib/data";
import { awardsCp, cpKindOf, effectiveCp, getSeason, tablaDePremios, tierFor } from "@/lib/cp";
import { fmtDateLong, todayISO } from "@/lib/format";
import { recordOf, roundsOf } from "@/lib/stats";
import { clasificacionDirecto, recordTexto } from "@/lib/enDirecto";
import { primerTurno, textoLado } from "@/lib/primerTurno";
import { TOURNAMENT_FORMATS, archetypeValue, asStatus } from "@/lib/types";
import { Avatar, Empty, Kpi, PageHead, TournamentEmblem } from "@/components/ui";
import { getLang } from "@/lib/lang";
import { tr, trf } from "@/lib/i18n";
import { AttendanceForm } from "@/components/AttendanceForm";
import { CaminoAlCorte } from "@/components/CaminoAlCorte";
import { TournamentLifecycle } from "@/components/TournamentLifecycle";
import { TournamentResultForm } from "@/components/TournamentResultForm";
import { RondasDelGrupo } from "@/components/RondasDelGrupo";
import { RoundForm } from "@/components/RoundForm";
import { bestOfDeRonda, etapaDeRonda, familiaDe, formaDe, maxRondasDe } from "@/lib/estructura";
import type { Pestana } from "@/components/CaminoAlCorte";
import { completarRondasLimitless, deleteTournament, deleteTournamentResult, deleteTournamentRound, undoDrop } from "@/actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/icons";
import { num } from "@/lib/format";
import { marcadoresDe } from "@/lib/marcador";
import { resultadoRapido } from "@/actions/partidas";
import { direccionDe } from "@/lib/torneoDireccionDb";
import { TIPOS_GRANDES } from "@/lib/informeGrupo";
import { datosInformeGrupo } from "@/lib/informeGrupoDb";
import { hayRondasPorOtro } from "@/lib/rondasPorOtroDb";
import { PegarLabs } from "@/components/PegarLabs";
import { enlaceLabsDe } from "@/lib/labsDb";
import { importarDesdeLabs } from "@/actions/torneos";

/* v0.145 — importar un evento de Labs trae una página por jugador (con pausa):
   hasta un minuto, como Ajustes. */
export const maxDuration = 60;
import { enviarInformeGrupo } from "@/actions/torneos";

/* =========================================================================
   La ficha del torneo, que es donde se hace el trabajo.

   El orden de la página es el orden en que pasan las cosas, no el orden en
   que están los datos en la base:

     1. En qué punto está y qué falta        (TournamentLifecycle)
     2. Rondas del grupo                     ← tú primero y abierto, los demás plegables.
                                               Desde la v0.13 cada cabecera lleva también
                                               el resultado final (puesto, CP, comentario):
                                               la lista «Resultados del grupo» ya no existe.
     3. Tu resultado final                   ← se rellena una vez, al acabar

   Las rondas van casi lo primero porque el caso real es estar de pie en la
   tienda con dos minutos entre rondas. Y el formulario de edición de la
   cabecera ya no está aquí —se fue a /torneos/[id]/editar—: colgando debajo
   de la información parecía parte de ella.
   ========================================================================= */

export default async function TournamentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ fase?: string; anadir?: string; directo?: string }>;
}) {
  const lng = await getLang(); // v0.49

  const { id } = await params;
  const q = await searchParams;
  const [snap, me, lang, direccion] = await Promise.all([loadSnapshot(), currentPlayer(), getLang(), direccionDe(id)]);
  const t = snap.toursById.get(id);
  if (!t) notFound();

  const season = t.season ?? snap.config.cpSeason;
  const table = getSeason(season);
  /** El tipo a efectos de CP: un torneo online no da puntos (v0.15). */
  const cpKind = cpKindOf(t);
  /* v0.89 — un borrador cuya fecha ya ha llegado se abre al entrar: pasa a «En
     curso» y acepta rondas (el cron y la limpieza lo hacen también para todos). */
  if (t.status === "draft" && t.date <= todayISO()) {
    await db.update(tournaments).set({ status: "open" }).where(eq(tournaments.id, t.id));
    t.status = "open";
  }
  const status = asStatus(t.status);
  const manager = me ? canManageLeague(me.role) : false;
  // Mover el estado y editar la cabecera: quien lo creó y los organizadores.
  const canManage = Boolean(me && (manager || t.createdBy === me.id));

  const myResult = me ? t.results.find((r) => r.playerId === me.id) : undefined;
  /* v0.90 — tu probabilidad en cada cruce posible, para enseñarla al elegir el
     mazo del rival en la ronda. Solo si el torneo admite rondas y tienes mazo. */
  const miLider = (() => {
    if (!myResult) return "";
    const a = (myResult.deckId ? snap.archIndex.get(myResult.deckId) : undefined) ?? (myResult.archetypeId ? snap.archById.get(myResult.archetypeId) : undefined);
    return a?.main ?? "";
  })();
  let probCruce: Record<string, { p: number; n: number }> = {};
  if (me && miLider && t.status !== "closed") {
    const datosRec = await cargarDatosRecomendador(snap).catch(() => null);
    if (datosRec) {
      const tipo = tipoRecomendador(t.kind);
      const fuentes = [datosRec.fuentes.online, datosRec.fuentes.regionales, datosRec.fuentes.cityleagues,
        ...datosRec.trainerHill, datosRec.ciphermaniac, ...datosRec.locales, datosRec.grupo[tipo]];
      const rivales = snap.archetypes.map((a) => a.main).filter(Boolean);
      probCruce = probsCruce(fuentes, tipo, miLider, rivales, (t.bestOf ?? 1) >= 3);
    }
  }
  const ordered = [...t.results].sort(
    (a, b) => (a.placement ?? 9e9) - (b.placement ?? 9e9),
  );
  /* Los CP se calculan aquí y NO se leen de la columna `cp_earned`.
     Esa columna es una caché que se rellena al guardar; si la asistencia se
     corrige por cualquier otro camino, se queda vieja y la ficha enseñaba una
     cifra distinta de la del perfil —que sí recalcula—. Con `effectiveCp` las
     dos pantallas no pueden discrepar nunca. */
  const cpDe = (r: {
    placement: number | null;
    cpEarned: number;
    cpManual: boolean;
  }) => effectiveCp(season, cpKind, r, t.playerCount);
  const totalCp = t.results.reduce((a, r) => a + cpDe(r), 0);
  // v0.131 — lo que da cada puesto con la asistencia apuntada (null si este tipo de torneo no da CP).
  const premios = tablaDePremios(season, cpKind, t.playerCount);

  // Mis rondas. El récord sale de ellas, nunca se teclea.
  const myRounds = me ? roundsOf(snap.matches, t.id, me.id) : [];
  const myRecord = recordOf(myRounds);
  // v0.15: contado desde tu lado (ver `lib/primerTurno.ts` para el fallo de antes).
  const firstTurn = primerTurno(myRounds);

  // Para «con qué jugué yo», los míos y los de la liga. Para «qué llevaba el
  // rival», todo lo que haya, porque el mazo de otra persona es exactamente lo
  // que te cruzas en una ronda.
  const myDecks = me ? deckOptions(snap, me.id, { includeOthers: false }) : [];
  const rivalDecks = me ? deckOptions(snap, me.id) : [];
  const archOptions = archetypeOptions(snap);
  /* v0.15 — el rival puede ser alguien del grupo. Se ofrecen las cuentas
     activas menos la tuya; con eso la ronda queda enlazada a su perfil y entra
     en el mapa de enfrentamientos directos. */
  // v0.63 — jugadores enteros (PublicPlayer: sin correo ni hash) para pintar
  // sus avatares en el panel de enfrentamiento de la ronda.
  const rivalPlayers = snap.players
    .filter((p) => p.active && p.id !== me?.id);
  /* El mazo fijado se resuelve aquí, contra la tabla entera: un mazo retirado
     no sale en los selectores pero sigue siendo el que se jugó. Y puede no
     haber mazo en absoluto: "bloquear el mismo mazo para todo el torneo"
     también funciona fijando solo el arquetipo, sin lista de 60 cartas. Las
     dos cosas viajan en el mismo valor —con el prefijo "arch:" cuando es solo
     arquetipo— porque así el mismo campo de formulario (`deckAId`) sirve para
     las dos, sin duplicar el picker ni la Server Action. */
  const lockValueOf = (r?: {
    deckId: string | null;
    archetypeId: string | null;
  }) => r?.deckId ?? (r?.archetypeId ? archetypeValue(r.archetypeId) : null);
  /* v0.144 — los mazos rivales más vistos en las rondas de torneo de los últimos
     60 días (del grupo): chips de un toque en el formulario de ronda. */
  const frecuentes = (() => {
    const desde = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
    const n = new Map<string, number>();
    for (const m of snap.matches) {
      if (!m.tournamentId || !m.opponentArchetypeId || String(m.date) < desde) continue;
      n.set(m.opponentArchetypeId, (n.get(m.opponentArchetypeId) ?? 0) + 1);
    }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id]) => archetypeValue(id));
  })();
  /* v0.144 — el mazo de tu último torneo (anterior a este): sale ya elegido. */
  const ultimoMazoDe = (pid: string): string | null => {
    const previos = snap.tournaments
      .filter((x) => x.id !== t.id && String(x.date) <= String(t.date))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    for (const x of previos) {
      const r = x.results.find((y) => y.playerId === pid && (y.deckId || y.archetypeId));
      if (r) return lockValueOf(r);
    }
    return null;
  };
  const lockLabelOf = (r?: {
    deckId: string | null;
    archetypeId: string | null;
  }) => {
    if (r?.deckId) return snap.decksById.get(r.deckId)?.name ?? null;
    if (r?.archetypeId) return snap.archById.get(r.archetypeId)?.name ?? null;
    return null;
  };

  /* La forma del torneo, para etiquetar rondas y poner el tope. Lo tecleado
     (rondas, corte) manda; la tabla del reglamento rellena lo que falte. */
  const forma = {
    kind: t.kind,
    playerCount: t.playerCount,
    rounds: t.rounds,
    roundsPhase2: t.roundsPhase2, // v0.45 — segunda fase propia
    topCut: t.topCut,
  };
  const familia = familiaDe(t.kind);
  const maxRonda = maxRondasDe(forma);
  const { fase1: rondasFase1, suizo: rondasSuizo, dosFases, faseManual } = formaDe(forma);

  /* v0.14 — la pestaña de fase (Día 1 / Día 2 / General, o Suizo / General)
     va por URL y filtra TAMBIÉN las rondas de cada jugador de abajo. Antes
     solo cambiaba la tarjeta de resumen y la lista enseñaba siempre todas.

     Sin `?fase=`, se abre en la fase en la que vas: en el Día 2 si ya has
     apuntado rondas de Día 2, en General si el torneo está cerrado. */
  const misRondasMax = myRounds.length ? Math.max(...myRounds.map((r) => r.round)) : 0;
  // v0.45 — de `formaDe`: hay segunda fase por la tabla oficial O porque se tecleó.
  const hayDia2 = dosFases;
  const faseUrl: Pestana | null =
    q.fase === "dia1" || q.fase === "general" || (q.fase === "dia2" && hayDia2) ? q.fase : null;
  const fase: Pestana = faseUrl
    ?? (t.status === "closed" ? "general"
      : hayDia2 && rondasFase1 != null && misRondasMax > rondasFase1 ? "dia2"
      : !hayDia2 && rondasSuizo != null && misRondasMax > rondasSuizo ? "general"
      : "dia1");
  const enFase = (round: number) =>
    fase === "general" || rondasFase1 == null
      ? true
      : fase === "dia1" ? round <= rondasFase1 : round > rondasFase1;

  // Jugadores del grupo con presencia en el torneo (por resultado o por rondas apuntadas, más tú si estás logueado)
  /* v0.144 — ¿puedo apuntarle rondas a otro? Si estoy en el torneo (resultado o
     rondas) y está la migración 0042. El servidor lo vuelve a comprobar. */
  const yoEstoy = Boolean(me) && (t.results.some((r) => r.playerId === me!.id)
    || snap.matches.some((m) => m.tournamentId === t.id && m.playerBId === null && m.playerAId === me!.id));
  // v0.145 — el enlace de Labs guardado para este torneo (si alguien ya lo importó).
  const enlaceLabs = TIPOS_GRANDES.has(t.kind) ? await enlaceLabsDe(t.id) : null;
  const porOtroDisponible = !manager && yoEstoy && status === "open" ? await hayRondasPorOtro() : false;
  const participantIds = new Set<string>();
  if (me) participantIds.add(me.id);
  for (const r of t.results) participantIds.add(r.playerId);
  for (const m of snap.matches) {
    if (m.tournamentId === t.id && m.playerBId === null) {
      participantIds.add(m.playerAId);
    }
  }

  /* v0.17 — «Añadir participante». Un organizador elige a alguien del grupo
     que todavía no sale aquí (`?anadir=<id>`) y su bloque aparece abierto con
     el panel «Gestionar a X»: ronda 1 y resultado final. No se guarda nada al
     elegir: la persona queda en el torneo en cuanto se le apunta la primera
     ronda o el resultado, con las mismas Server Actions de siempre (que ya
     comprueban que quien escribe es organizador). */
  const candidatos = manager && status !== "draft"
    ? snap.players
      .filter((p) => p.active && !participantIds.has(p.id))
      .sort((a, b) => a.name.localeCompare(b.name, "es"))
    : [];
  /* v0.131 — `anadir` puede traer el id (enlaces de antes) o el NOMBRE, que es
     lo que ahora se escribe: exacto primero y, si no, el único que empiece así. */
  const pedido = (q.anadir ?? "").trim().toLowerCase();
  const porNombre = pedido
    ? candidatos.find((p) => p.id === q.anadir || p.name.toLowerCase() === pedido)
      ?? (() => { const c = candidatos.filter((p) => p.name.toLowerCase().startsWith(pedido)); return c.length === 1 ? c[0] : undefined; })()
    : undefined;
  const anadido = manager && status !== "draft" && porNombre ? porNombre.id : null;
  if (anadido) participantIds.add(anadido);

  /* v0.16 — Panel de organizador en el bloque de cada jugador: apuntarle la
     siguiente ronda y editar su resultado final, como si fuera él. Las Server
     Actions ya aceptaban `playerId` de otro para un organizador; faltaba la
     pantalla. */
  const gestionDe = (
    pid: string,
    res: (typeof t.results)[number] | undefined,
    rondasHechas: number[],
    /* v0.144 — un compañero del torneo (no organizador): solo la ronda siguiente, y su dueño la confirma. */
    soloRonda = false,
  ) => {
    const nombre = snap.playersById.get(pid)?.name ?? tr(lng, "x.7d7b0705");
    const hechas = new Set(rondasHechas);
    let siguiente = 1;
    while (hechas.has(siguiente)) siguiente++;
    const tope = maxRonda != null && siguiente > maxRonda;
    const susDecks = deckOptions(snap, pid, { includeOthers: false });
    return (
      <details className="rounded-lg border border-info/40 bg-info-soft/40">
        <summary className="tap cursor-pointer justify-between px-3 text-sm font-semibold">
          <span className="flex items-center gap-2">
            <Icon name="edit" className="size-4 text-info" /> {soloRonda ? trf(lng, "v144.apuntarA", { n: nombre }) : `Gestionar a ${nombre}`}
          </span>
          <span className="text-[11px] font-normal text-muted">{tr(lng, soloRonda ? "v144.apuntarANota" : "x.4e9effbb")}</span>
        </summary>
        <div className="flex flex-col gap-4 border-t border-line-soft p-3">
          {res?.dropped ? (
            <p className="text-xs text-muted">
              <span className="chip chip-drop mr-1">{tr(lng, "x.39514a7a")}</span>
              {tr(lng, "x.8b6837f4")}
            </p>
          ) : tope ? (
            <p className="text-xs text-muted">{tr(lng, "x.7c7b437e")}</p>
          ) : (
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
                Apuntarle la ronda {siguiente}
              </h4>
              <RoundForm
                tournamentId={t.id}
                playerId={pid}
                round={siguiente}
                bestOf={bestOfDeRonda(t, siguiente) /* v0.57: según su fase */}
                tipoTorneo={t.kind}
                rivalDecks={deckOptions(snap, pid)}
                archetypeOptions={archOptions}
                myDecks={susDecks}
                lockedDeckId={lockValueOf(res)}
                deckSugerido={ultimoMazoDe(pid)}
                frecuentes={frecuentes}
                maxRound={maxRonda}
                jugador={snap.playersById.get(pid)}
                rivalPlayers={snap.players.filter((x) => x.active && x.id !== pid)}
              />
            </div>
          )}
          {!soloRonda && <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
              {tr(lng, "x.0d3ba4bb")}
            </h4>
            <TournamentResultForm
              season={season}
              tournament={t}
              result={res}
              deckOptions={susDecks}
              archetypeOptions={archOptions}
              roundRecord={rondasHechas.length ? recordOf(roundsOf(snap.matches, t.id, pid)) : null}
              playerId={pid}
              organizador
            />
          </div>}
        </div>
      </details>
    );
  };

  const participantes = Array.from(participantIds).map((pid) => {
    const p = snap.playersById.get(pid);
    const theirResult = t.results.find((r) => r.playerId === pid);
    const pRounds = roundsOf(snap.matches, t.id, pid);
    const pRecord = recordOf(pRounds);

    const arch = theirResult?.deckId
      ? snap.archIndex.get(theirResult.deckId)
      : theirResult?.archetypeId
        ? snap.archById.get(theirResult.archetypeId)
        : undefined;

    const roundArch =
      !arch && pRounds[0]?.match
        ? pRounds[0].match.archetypeAId
          ? snap.archById.get(pRounds[0].match.archetypeAId)
          : pRounds[0].match.deckAId
            ? snap.archIndex.get(pRounds[0].match.deckAId)
            : undefined
        : undefined;
    const finalArch = arch ?? roundArch;

    const mazoNombre = theirResult?.deckId
      ? (snap.decksById.get(theirResult.deckId)?.name ?? finalArch?.name)
      : finalArch?.name;

    const pRoundsEnFase = pRounds.filter((r) => enFase(r.round));
    const pRecordFase = recordOf(pRoundsEnFase);

    const wins = fase === "general"
      ? (pRounds.length ? pRecord.wins : (theirResult?.wins ?? 0))
      : pRecordFase.wins;
    const losses = fase === "general"
      ? (pRounds.length ? pRecord.losses : (theirResult?.losses ?? 0))
      : pRecordFase.losses;
    const ties = fase === "general"
      ? (pRounds.length ? pRecord.ties : (theirResult?.ties ?? 0))
      : pRecordFase.ties;

    // v0.16: el organizador corrige rondas de cualquiera, también con el torneo cerrado.
    const canEditPlayerRounds = Boolean(
      me && (manager || (pid === me.id && status !== "closed")),
    );
    const canEditResult = Boolean(me && theirResult && (pid === me.id || manager));
    const tier =
      theirResult?.placement != null
        ? tierFor(season, cpKind, theirResult.placement, t.playerCount)
        : null;

    return {
      id: pid,
      name: p?.name ?? "Alguien",
      perfilHref: p ? `/perfil/${pid}` : undefined,
      pendiente: pid === anadido,
      mazo: mazoNombre,
      main: finalArch?.main || undefined,
      secondary: finalArch?.secondary || undefined,
      avatar: p ? <Avatar player={p} size="sm" /> : undefined,
      cp: theirResult ? cpDe(theirResult) : 0,
      cpManual: theirResult?.cpManual ?? false,
      comentario: theirResult?.notes || undefined,
      premios: theirResult?.prizes || undefined,
      retirado: theirResult?.dropped ?? false,
      invitacion: Boolean(tier?.invite),
      acciones: canEditResult && theirResult ? (
        <form action={deleteTournamentResult}>
          <input type="hidden" name="id" value={theirResult.id} />
          {/* v0.16 — borra resultado Y rondas: ver `deleteTournamentResult`. */}
          <ConfirmButton
            message={`¿Borrar la participación de ${pid === me?.id ? "ti" : (p?.name ?? tr(lng, "x.7d7b0705"))} en este torneo? Se borran el resultado y las ${pRounds.length} ronda(s) apuntadas.`}
          >
            {pid === me?.id ? "Borrar mi participación" : tr(lng, "x.45f687c6")} (resultado y rondas)
          </ConfirmButton>
        </form>
      ) : undefined,
      gestion: manager && pid !== me?.id && status !== "draft"
        ? gestionDe(pid, theirResult, pRounds.map((x) => x.round))
        : !manager && me && pid !== me.id && status === "open" && yoEstoy && porOtroDisponible && !theirResult?.dropped
          ? gestionDe(pid, theirResult, pRounds.map((x) => x.round), true)
          : undefined,
      wins,
      losses,
      ties,
      puntos: wins * 3 + ties,
      // v0.16: el puesto final se enseña siempre que esté puesto (a la derecha).
      placement: theirResult?.placement ?? null,
      apuntadas: pRounds.length,
      rondas: pRoundsEnFase.map((r) => {
        const oppArch = r.match.opponentArchetypeId
          ? snap.archById.get(r.match.opponentArchetypeId)
          : r.match.deckBId
            ? snap.archIndex.get(r.match.deckBId)
            : undefined;

        let ganados = r.ga;
        let perdidos = r.gb;
        if (ganados === 0 && perdidos === 0) {
          if (r.result === "w") {
            ganados = 1;
            perdidos = 0;
          } else if (r.result === "l") {
            ganados = 0;
            perdidos = 1;
          } else if (r.result === "d") {
            ganados = 0;
            perdidos = 0;
          }
        }

        const primero =
          r.firstGameOne === true ? "a" : r.firstGameOne === false ? "b" : "";
        const etapa = etapaDeRonda(r.round, forma);
        const etiquetaEtapa =
          fase === "dia2" && etapa.etiqueta === "Día 2" ? null : etapa.etiqueta;

        return {
          round: r.round,
          rival: (r.match.opponentPlayerId && snap.playersById.get(r.match.opponentPlayerId)?.name)
            || r.match.opponentName || tr(lng, "x.5f01529e"),
          rivalHref: r.match.opponentPlayerId && snap.playersById.get(r.match.opponentPlayerId)
            ? `/perfil/${r.match.opponentPlayerId}`
            : undefined,
          rivalAvatar: r.match.opponentPlayerId && snap.playersById.get(r.match.opponentPlayerId)
            ? <Avatar player={snap.playersById.get(r.match.opponentPlayerId)} size="xs" />
            : undefined,
          mazoRival: oppArch?.name ?? undefined,
          main: oppArch?.main,
          secondary: oppArch?.secondary,
          ganados,
          perdidos,
          primero: primero as "a" | "b" | "",
          nota: r.match.note || undefined,
          etapa: etiquetaEtapa,
          corte: etapa.tipo === "corte",
          /* v0.57 — ronda ABIERTA (apuntada antes de jugar, sin resultado): el
             resultado rápido en la propia fila, con los marcadores del formato de
             esa ronda. Misma acción y mismos permisos que en la liga. */
          resultadoRapido: canEditPlayerRounds && r.match.games.length === 0 && r.match.seriesResult == null ? (
            <form action={resultadoRapido} className="flex flex-wrap items-center gap-1.5">
              <input type="hidden" name="partida" value={r.match.id} />
              <input type="hidden" name="volver" value={`/torneos/${t.id}`} />
              {marcadoresDe(r.match.bestOf).map(([a, b]) => (
                <button key={`${a}-${b}`} type="submit" name="marcador" value={`${a}-${b}`}
                  className={`min-h-10 min-w-12 rounded-lg border-2 border-line-soft bg-surface-2 px-2 font-display text-base font-extrabold tabular ${a > b ? "text-win hover:border-win" : "text-loss hover:border-loss"}`}>
                  {a}–{b}
                </button>
              ))}
              <button type="submit" name="marcador" value="empate"
                className="min-h-10 rounded-lg border-2 border-line-soft bg-surface-2 px-2 text-xs font-semibold text-muted hover:border-tie">
                {tr(lng, "rr.empateTiempo")}
              </button>
            </form>
          ) : undefined,
          editar: canEditPlayerRounds ? (
            <span className="flex items-center gap-0.5">
              <Link
                href={`/partidas/${r.match.id}`}
                className="btn btn-ghost btn-sm text-xs"
                title={tr(lng, "x.6cb43ad4")}
              >
                {tr(lng, "x.2b5f2343")}
              </Link>
              {/* v0.16 — borrar la ronda desde aquí mismo. */}
              <form action={deleteTournamentRound}>
                <input type="hidden" name="id" value={r.match.id} />
                <ConfirmButton
                  message={`¿Eliminar la ronda ${r.round}? No se puede deshacer.`}
                  className="btn btn-ghost btn-sm text-xs text-loss"
                  title={tr(lng, "x.250e4fa6")}
                >
                  {tr(lng, "x.54e140f9")}
                </ConfirmButton>
              </form>
            </span>
          ) : undefined,
        };
      }),
    };
  });

  /* v0.15.1 — la siguiente ronda es el primer HUECO, no «la última + 1».
     Con R1, R2 y R4 apuntadas se pedía la 5 y la ficha decía a la vez «te
     falta 1» y «tienes las 4»: la que falta es la 3. */
  const apuntadas = new Set(myRounds.map((r) => r.round));
  let nextRound = 1;
  while (apuntadas.has(nextRound)) nextRound++;
  const finished = t.rounds != null && t.rounds > 0 && nextRound > t.rounds;
  /* Con el tope alcanzado no hay formulario: en un Challenge de 5 rondas no
     existe la 6. La Server Action lo vuelve a comprobar, porque esconder el
     formulario no protege nada. */
  const topeAlcanzado = maxRonda != null && nextRound > maxRonda;

  const avisoFin = !finished ? null : familia === "challenge" ? (
    <p className="text-xs text-muted">
      Tienes las {t.rounds} rondas apuntadas. Un League Challenge es solo suizo,
      sin top cut (reglamento §5.5.6.1, Variante #2): ya no hay más rondas que
      apuntar. Falta tu puesto final, justo debajo.
    </p>
  ) : topeAlcanzado ? (
    <p className="text-xs text-muted">
      {tr(lng, "x.f3055cad")}
    </p>
  ) : t.topCut === 0 ? (
    /* v0.21: el torneo se marcó «Sin top cut» al crearlo o editarlo. */
    <p className="text-xs text-muted">
      Tienes las {t.rounds} rondas apuntadas y este torneo no tiene top cut: ya no hay
      más rondas que apuntar. Falta tu puesto final, justo debajo.
    </p>
  ) : (
    <p className="text-xs text-muted">
      Tienes las {t.rounds} rondas de suizo apuntadas. Si pasaste al top cut,
      sigue con la ronda {nextRound}
      {maxRonda ? ` (la última posible es la ${maxRonda})` : ""}.
    </p>
  );

  /* v0.15 — el drop. Con «No he acabado el torneo» guardado no hay más
     rondas que apuntar: en vez del formulario sale el aviso, y la Server
     Action rechaza una ronda nueva aunque llegue por un POST a mano. */
  const yoDrop = Boolean(myResult?.dropped);
  const avisoDrop = me ? (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-loss/40 bg-loss-soft px-3 py-2 text-xs text-ink-2">
      <span className="chip chip-drop flex-none">{tr(lng, "x.39514a7a")}</span>
      <span className="min-w-0 flex-1">
        {tr(lng, "x.bc94e87e")}
      </span>
      <form action={undoDrop}>
        <input type="hidden" name="tournamentId" value={t.id} />
        <input type="hidden" name="playerId" value={me.id} />
        <button type="submit" className="btn btn-ghost btn-sm">{tr(lng, "x.26060e2b")}</button>
      </form>
    </div>
  ) : null;

  const roundFormNode =
    me && status !== "closed" && status !== "draft" ? (
      yoDrop ? avisoDrop : (
      <div className="flex flex-col gap-2">
        {avisoFin}
        {/* v0.21: sin top cut y con el suizo completo, no hay ronda que añadir. */}
        {!topeAlcanzado && !(finished && t.topCut === 0) && <RoundForm
          tournamentId={t.id}
          playerId={me.id}
          round={nextRound}
          bestOf={bestOfDeRonda(t, nextRound) /* v0.57: según su fase */}
          tipoTorneo={t.kind}
          rivalDecks={rivalDecks}
          archetypeOptions={archOptions}
          myDecks={myDecks}
          lockedDeckId={lockValueOf(myResult)}
          deckSugerido={ultimoMazoDe(me.id)}
          frecuentes={frecuentes}
          maxRound={maxRonda}
          rivalPlayers={rivalPlayers}
          probCruce={probCruce}
          jugador={snap.playersById.get(me.id) /* el público, nunca `me`: lleva más campos */}
          directo={q.directo === "1" /* v0.108: al guardar, de vuelta al modo directo */}
        />}
        {/* v0.144 — todas las rondas de golpe, pegadas desde tu página de jugador de Limitless Labs. */}
        {status === "open" && (
          <details className="rounded-lg border border-line-soft">
            <summary className="tap cursor-pointer px-3 text-sm font-semibold">{tr(lng, "v144.labs.titulo")}</summary>
            <div className="border-t border-line-soft p-3">
              <PegarLabs tournamentId={t.id} rondasYa={myRounds.map((r) => r.round)}
                catalogo={snap.archetypes.map((a) => ({ id: a.id, name: a.name, main: a.main, secondary: a.secondary ?? null }))}
                miMazo={myResult?.deckId || myResult?.archetypeId ? null : ultimoMazoDe(me.id)}
                miMazoNombre={lockLabelOf(myResult) ?? (() => {
                  const s = ultimoMazoDe(me.id);
                  return s ? (snap.decksById.get(s)?.name ?? snap.archById.get(s.replace(/^arch:/, ""))?.name ?? null) : null;
                })()} />
            </div>
          </details>
        )}
      </div>
      )
    ) : undefined;

  const myTier =
    myResult?.placement != null
      ? tierFor(season, cpKind, myResult.placement, t.playerCount)
      : null;

  /* Lo que falta por hacer. Se deduce de los datos y no del estado: un torneo
     cerrado al que le falte la asistencia sigue teniendo los CP mal. */
  const steps = [
    {
      label: tr(lng, "x.9efa2de5"),
      done: t.playerCount != null && t.playerCount > 0,
      hint: awardsCp(season, cpKind)
        ? tr(lng, "x.68d79574")
        : tr(lng, "x.cebab08a"),
      href: `/torneos/${t.id}/editar`,
    },
    {
      label: tr(lng, "x.ef7b43bd"),
      done: myRounds.length > 0 || !me,
      hint: tr(lng, "x.eded955f"),
    },
    {
      label: tr(lng, "x.d3ccdee5"),
      done: Boolean(myResult?.deckId || myResult?.archetypeId) || !me,
      hint: tr(lng, "x.8aa605ca"),
    },
    {
      label: tr(lng, "x.6f00a543"),
      done: myResult?.placement != null || !me,
      hint: tr(lng, "x.803681b3"),
    },
  ];

  /* ===================================================================
     v0.108 — MODO DIRECTO (`?directo=1`): la pantalla del día del torneo.
     Solo lo que se mira entre ronda y ronda, con controles grandes:
       1. Tu récord y tus puntos, en grande, y qué ronda toca.
       2. El formulario de la ronda (el mismo de siempre, más grande).
       3. El camino al corte, siempre a la vista.
       4. Cómo va el grupo (ranking IRL), con enlace a cada perfil.
     Todo lo demás (resultado final, CP, gestión) sigue en la ficha normal.
     =================================================================== */
  if (q.directo === "1" && me && status === "open") {
    const tablaGrupo = clasificacionDirecto([...participantIds].map((pid) => ({
      playerId: pid,
      rondas: roundsOf(snap.matches, t.id, pid).map((r) => (r.result === "d" ? "t" : r.result)),
      dropped: Boolean(t.results.find((r) => r.playerId === pid)?.dropped),
    })));
    const yo = tablaGrupo.find((f) => f.playerId === me.id);
    return (
      <div className="modo-directo">
        <div className="mb-3 flex items-center gap-2">
          <span className="directo-punto" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-[0.16em] text-loss">{tr(lng, "dir.enDirecto")}</span>
          <Link href={`/torneos/${t.id}/modo`} className="btn btn-sm ml-auto">{tr(lng, "v125.abrir")}</Link>
          <Link href={`/torneos/${t.id}`} className="btn btn-ghost btn-sm">{tr(lng, "dir.salir")}</Link>
        </div>
        <h1 className="mb-3 flex items-center gap-2 font-display text-2xl font-black leading-tight">
          <TournamentEmblem kind={t.kind} scope={t.scope} size="sm" /> <span className="min-w-0">{t.name}</span>
        </h1>

        <section className="card mb-4 grid grid-cols-3 divide-x divide-line-soft text-center" aria-label={tr(lng, "dir.tuRecord")}>
          <div className="p-3">
            <p className="label">{tr(lng, "dir.record")}</p>
            <p className="font-display text-3xl font-black tabular">
              <span className="text-win">{myRecord.wins}</span>-<span className="text-loss">{myRecord.losses}</span>-<span className="text-tie">{myRecord.ties}</span>
            </p>
          </div>
          <div className="p-3">
            <p className="label">{tr(lng, "dir.puntos")}</p>
            <p className="font-display text-3xl font-black tabular">{myRecord.points}</p>
          </div>
          <div className="p-3">
            <p className="label">{tr(lng, "dir.toca")}</p>
            <p className="font-display text-3xl font-black tabular">{topeAlcanzado ? "—" : `R${nextRound}`}</p>
          </div>
        </section>

        {roundFormNode && (
          <section className="card mb-4 p-4" aria-labelledby="dir-ronda">
            <h2 id="dir-ronda" className="mb-3 font-display text-xl font-bold">{trf(lng, "dir.apuntarRonda", { n: nextRound })}</h2>
            {roundFormNode}
          </section>
        )}

        <CaminoAlCorte
          kind={t.kind}
          playerCount={t.playerCount}
          rondasTotales={t.rounds}
          topCut={t.topCut}
          rondasFase2={t.roundsPhase2}
          paso2Puntos={t.phase2Points}
          paso2Top={t.phase2Top}
          cortePuntos={t.cutPoints}
          storageKey={`torneo-${t.id}`}
          pestana={fase}
          hrefFase={`/torneos/${t.id}?directo=1&fase=`}
          rondas={myRounds.flatMap((m) =>
            m.result ? [{ round: m.round, result: m.result === "d" ? "t" : m.result }] : [],
          )}
        />

        <section className="card mb-4 overflow-hidden" aria-labelledby="dir-grupo">
          <div className="card-head">
            <h2 id="dir-grupo" className="text-lg font-bold">{tr(lng, "dir.grupo")}</h2>
            {yo && <span className="chip chip-brand">{trf(lng, "dir.vasPuesto", { n: yo.puesto, total: tablaGrupo.length })}</span>}
          </div>
          <ol className="divide-y divide-line-soft">
            {tablaGrupo.map((f) => {
              const p = snap.playersById.get(f.playerId);
              return (
                <li key={f.playerId}>
                  <Link href={`/perfil/${f.playerId}`}
                    className={`flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-surface-2 ${f.playerId === me.id ? "bg-brand-soft/40" : ""} ${f.dropped ? "opacity-60" : ""}`}>
                    <span className="w-6 flex-none text-center font-display text-base font-black tabular text-muted">{f.puesto}</span>
                    {p && <Avatar player={p} size="sm" />}
                    <span className="min-w-0 flex-1 truncate font-semibold">{p?.name ?? "?"}</span>
                    <span className="flex flex-none gap-0.5" aria-hidden="true">
                      {f.rondas.map((r, i) => (
                        <i key={i} className={`size-2.5 rounded-full ${r === "w" ? "bg-win" : r === "l" ? "bg-loss" : r === "t" ? "bg-tie" : "bg-surface-3"}`} />
                      ))}
                    </span>
                    <span className="flex-none font-mono text-sm tabular">{recordTexto(f)}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
        <Link href={`/torneos/${t.id}`} className="btn mb-6 w-full">{tr(lng, "dir.fichaCompleta")}</Link>
      </div>
    );
  }

  return (
    <>
      <PageHead
        title={t.name}
        icon={<TournamentEmblem kind={t.kind} scope={t.scope} size="lg" />}
        back={{ href: "/torneos", label: tr(lng, "x.f02a0f3c") }}
        sub={
          <>
            {table.events[t.kind]?.label ?? t.kind} · {fmtDateLong(t.date)}
            {t.startTime ? ` · ${t.startTime}` : ""} · Bo{t.bestOf} ·{" "}
            {TOURNAMENT_FORMATS[t.format as keyof typeof TOURNAMENT_FORMATS] ??
              t.format}
            {t.venue ? ` · ${t.venue}` : ""}
            {t.city ? `, ${t.city}` : ""}
            {t.entryFeeCents != null
              ? ` · ${t.entryFeeCents === 0 ? tr(lng, "v124.gratis") : `${num(t.entryFeeCents / 100, 2)} €`}`
              : ""}
            {/* v0.124 — la dirección, con el enlace al mapa (es lo que se busca el día del torneo). */}
            {direccion && (
              <span className="mt-0.5 block">
                {direccion}{" · "}
                <a className="font-semibold underline underline-offset-2" target="_blank" rel="noopener noreferrer"
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([t.venue, direccion].filter(Boolean).join(", "))}`}>
                  {tr(lng, "v124.comoLlegar")}
                </a>
              </span>
            )}
          </>
        }
        actions={
          /* En el móvil el «‹ Torneos» va encima del título (`back`); este
             botón ocupaba una fila entera debajo de la cabecera. */
          <>
            {/* v0.78 — el enlace a su web (Limitless, RK9…), arriba y a la vista. */}
            {t.url && (
              <a className="btn btn-brand btn-sm" href={t.url} target="_blank" rel="noopener noreferrer">
                <Icon name="share" className="size-4" /> {tr(lng, "v78.abrirWeb")}
              </a>
            )}
            {/* v0.108 — el modo directo, a un toque, mientras el torneo está en curso. */}
            {/* v0.132 — torneo online importado: traer (o completar) las rondas de todos desde Limitless. */}
            {manager && t.id.startsWith("ltl-") && (
              <form action={completarRondasLimitless}>
                <input type="hidden" name="tournamentId" value={t.id} />
                <button className="btn btn-sm" type="submit">{tr(lng, "v132.traerRondas")}</button>
              </form>
            )}
            {/* v0.129 — antes de jugarlo: qué te vas a cruzar y cómo te va contra cada mazo. */}
            {me && status !== "closed" && (
              <Link className="btn btn-sm" href={`/torneos/${t.id}/preparacion`}>{tr(lng, "v129.preparar")}</Link>
            )}
            {me && status === "open" && (
              <Link className="btn btn-brand btn-sm" href={`/torneos/${t.id}?directo=1`}>
                <span className="directo-punto" aria-hidden="true" /> {tr(lng, "dir.modo")}
              </Link>
            )}
            <Link className="btn btn-ghost btn-sm hidden md:inline-flex" href="/torneos">
              <Icon name="back" className="size-4" /> {tr(lng, "x.f02a0f3c")}
            </Link>
          </>
        }
      />

      {/* v0.126 — APUNTAR LA RONDA, lo primero y bien grande: el día del torneo
          es a lo que se viene a esta pantalla. Lleva al modo torneo (pulgar, y
          sin cobertura). El formulario completo sigue más abajo. */}
      {me && status === "open" && !myResult?.dropped && (
        <Link className="cta-ronda" href={`/torneos/${t.id}/modo`} prefetch>
          <span className="cta-ronda-num" aria-hidden="true">{topeAlcanzado ? "✓" : `R${nextRound}`}</span>
          <span className="cta-ronda-texto">
            <b>{topeAlcanzado ? tr(lng, "v126.ctaCorregir") : trf(lng, "v126.ctaApuntar", { n: nextRound })}</b>
            <span>{tr(lng, "v126.ctaSub")}</span>
          </span>
          <span className="cta-ronda-flecha" aria-hidden="true">›</span>
        </Link>
      )}

      {/* v0.131 — CP POR PUESTO: qué da cada posición con la gente que hay, hasta
          qué puesto se puntúa y cuánta gente falta para el tramo siguiente. */}
      {premios && status !== "closed" && (
        <section className="card mb-5 p-4" aria-labelledby="premios-cp">
          <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id="premios-cp" className="font-display text-lg font-bold">{tr(lng, "v131.premios")}</h2>
            <span className="text-sm text-muted">
              {premios.conAsistencia
                ? trf(lng, "v131.premiosCon", { n: t.playerCount ?? 0 })
                : tr(lng, "v131.premiosSin")}
            </span>
            {/* v0.133 — la calculadora se abre ya con este torneo: tipo, gente y tu récord. */}
            <Link className="btn btn-sm ml-auto"
              href={`/herramientas?h=suiza&tipo=${encodeURIComponent(cpKind)}&jug=${t.playerCount ?? 0}&v=${myRecord.wins}&d=${myRecord.losses}&e=${myRecord.ties}&t=${season}`}>
              {tr(lng, "v131.calculadora")}
            </Link>
          </div>
          <div className="premios-cp">
            {premios.filas.map((f) => (
              <div key={f.from} data-cobra={f.cobra}>
                <b className={f.cobra ? "text-win" : ""}>{f.cp}</b>
                <span>{f.from === f.to ? `${f.from}.º` : `${f.from}–${f.to}.º`}</span>
                {!f.cobra && <span>{trf(lng, "v131.desde", { n: f.minPlayers })}</span>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-sm">
            {premios.ultimoPuesto != null && premios.conAsistencia && (
              <b>{trf(lng, "v131.puntuaHasta", { n: premios.ultimoPuesto })} </b>
            )}
            {premios.siguiente && premios.conAsistencia && (
              <span className="text-muted">{trf(lng, "v131.faltanPara", { n: premios.siguiente.faltan, a: premios.siguiente.from, b: premios.siguiente.to, cp: premios.siguiente.cp })}</span>
            )}
          </p>
        </section>
      )}

      {/* v0.90 — el resumen de TU torneo cuando está cerrado, para compartir. */}
      {me && status === "closed" && myRounds.some((r) => r.result) && (() => {
        const rs = resumenTorneo(myRounds.filter((r) => r.result).map((r) => {
          const b = archetypesOfMatch(r.match, snap.archIndex, snap.archById).b;
          return { rival: b?.main ?? "", nombre: b?.name ?? r.match.opponentName ?? "?", r: r.result === "d" ? "t" : r.result! };
        }));
        const cpMio = myResult ? effectiveCp(season, cpKindOf(t), myResult, t.playerCount) : 0;
        const record = `${rs.w}-${rs.l}${rs.t ? `-${rs.t}` : ""}`;
        // v0.129 — el Elo que te llevaste: sus rondas más el bonus por puesto.
        const eloMio = me ? eloDeTorneo(snap.elo.history[me.id] ?? [], t.id, new Set(myRounds.map((r) => r.match.id))) : null;
        const eloTxt = eloMio && eloMio.total !== 0 ? `${eloMio.total > 0 ? "+" : "−"}${Math.abs(eloMio.total)} Elo` : "";
        const texto = `${t.name}: ${record}${myResult?.placement ? ` · ${myResult.placement}.º` : ""}${cpMio ? ` · +${cpMio} CP` : ""}${eloTxt ? ` · ${eloTxt}` : ""}`;
        return (
          <section className="card mb-5 p-4">
            <h2 className="mb-2 font-display text-lg font-bold">{tr(lng, "v90.resumen")}</h2>
            <div className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-1">
              <span className="font-display text-4xl font-black tabular">{record}</span>
              {myResult?.placement != null && <span className="font-display text-2xl font-extrabold text-brand-strong">{myResult.placement}.º</span>}
              {cpMio > 0 && <span className="font-display text-2xl font-extrabold text-win">+{cpMio} CP</span>}
              {eloTxt && <span className={`font-display text-2xl font-extrabold ${eloMio!.total > 0 ? "text-info" : "text-loss"}`}>{eloTxt}</span>}
            </div>
            <ul className="mb-3 text-sm">
              {rs.mejor && <li>{trf(lng, "v90.mejor", { m: rs.mejor.nombre, r: `${rs.mejor.w}-${rs.mejor.l}` })}</li>}
              {rs.peor && <li>{trf(lng, "v90.peor", { m: rs.peor.nombre, r: `${rs.peor.w}-${rs.peor.l}` })}</li>}
            </ul>
            <CompartirResumen url={`/torneos/${t.id}/resumen`} texto={texto} nombreFichero={`pokearena-${t.id}.png`} />
          </section>
        );
      })()}

      {/* v0.145 — importar el evento desde Limitless Labs con un enlace (todo el grupo, o solo tú). */}
      {me && status !== "draft" && TIPOS_GRANDES.has(t.kind) && (
        <section className="card mb-5 p-4">
          <h2 className="mb-1 font-display text-lg font-bold">{tr(lng, "v145.labs.titulo")}</h2>
          <p className="mb-3 text-sm text-muted">{tr(lng, "v145.labs.ayuda")}</p>
          <form action={importarDesdeLabs} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tournamentId" value={t.id} />
            <input className="input min-w-0 flex-1 text-base" type="url" name="url" required inputMode="url"
              defaultValue={enlaceLabs ?? ""} placeholder={tr(lng, "v145.labs.placeholder")} aria-label={tr(lng, "v145.labs.titulo")} />
            <button className="btn btn-brand btn-sm" type="submit">{tr(lng, "v145.labs.importar")}</button>
          </form>
          {enlaceLabs && <p className="mt-2 text-xs text-muted">{tr(lng, "v145.labs.auto")}</p>}
        </section>
      )}

      {/* v0.143 — el informe del grupo en un evento grande: todos los que fueron, en una imagen. */}
      {TIPOS_GRANDES.has(t.kind) && (() => {
        const inf = datosInformeGrupo(snap, t.id);
        if (!inf || inf.informe.jugadores.length < 1) return null;
        const tot = inf.informe.total;
        const texto = `${t.name}: el grupo ${tot.w}-${tot.l}${tot.t ? `-${tot.t}` : ""} entre ${inf.informe.jugadores.length}`;
        return (
          <section className="card mb-5 p-4">
            <h2 className="mb-1 font-display text-lg font-bold">{tr(lng, "v143.informe.titulo")}</h2>
            <p className="mb-3 text-sm text-muted">{trf(lng, "v143.informe.resumen", { n: inf.informe.jugadores.length, r: `${tot.w}-${tot.l}${tot.t ? `-${tot.t}` : ""}` })}</p>
            <CompartirResumen url={`/torneos/${t.id}/informe-grupo`} texto={texto} nombreFichero={`pokearena-grupo-${t.id}.png`} />
            {manager && (
              <form action={enviarInformeGrupo} className="mt-3">
                <input type="hidden" name="tournamentId" value={t.id} />
                <button className="btn btn-sm" type="submit">{tr(lng, "v143.informe.discord")}</button>
                <span className="ml-2 text-xs text-muted">{tr(lng, "v143.informe.auto")}</span>
              </form>
            )}
          </section>
        );
      })()}

      <TournamentLifecycle
        id={t.id}
        status={status}
        proximo={t.date > todayISO()}
        closedAt={t.closedAt}
        canManage={canManage}
        steps={steps}
        roundsDone={myRounds.length}
        totalRounds={t.rounds ?? null}
      />

      <div className="mb-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Kpi
          label={tr(lng, "x.b6398c21")}
          value={t.playerCount ?? "—"}
          note={t.rounds ? `${t.rounds} rondas` : tr(lng, "x.185e750e")}
        />
        <Kpi label={tr(lng, "x.76aec241")} value={t.results.length} note={tr(lng, "x.e02eef48")} />
        <Kpi
          label={tr(lng, "x.8ee6cbd0")}
          value={totalCp}
          note={
            awardsCp(season, cpKind)
              ? snap.config.season
              : tr(lng, "x.a804cac4")
          }
          highlight={totalCp > 0}
        />
        <Kpi
          label={tr(lng, "x.d0c411d8")}
          value={ordered[0]?.placement ?? "—"}
          note={
            ordered[0] ? (
              <Link href={`/perfil/${ordered[0].playerId}`} className="hover:text-info hover:underline">
                {snap.playersById.get(ordered[0].playerId)?.name ?? ""}
              </Link>
            ) : tr(lng, "x.645f84d2")
          }
        />
      </div>

      {myTier?.invite && (
        <p className="card mb-5 flex items-start gap-2.5 border-brand-line bg-brand-soft p-4 text-sm font-semibold text-brand">
          <Icon name="trophy" className="mt-0.5 size-5 flex-none" />
          {tr(lng, "x.6588914d")}
        </p>
      )}

      {/* La asistencia va lo primero cuando falta: es lo que desbloquea los
          CP de todo el mundo, y mientras no esté, el resto de la ficha miente
          por omisión. Cuando está puesta y nadie pierde puntos, no se pinta. */}
      <AttendanceForm
        tournamentId={t.id}
        season={season}
        kind={cpKind}
        playerCount={t.playerCount ?? null}
        rounds={t.rounds ?? null}
        topCut={t.topCut ?? null}
        results={t.results}
        nameOf={(id) => snap.playersById.get(id)?.name ?? "Alguien"}
        canEdit={canManage}
      />

      {/* Entre ronda y ronda, lo que se quiere saber es qué hace falta para
          entrar. Va antes que las rondas y no después: mientras el torneo está
          abierto es lo primero que se mira, y cuando ya está cerrado deja de
          enseñarse solo. */}
      {me && status !== "draft" && (
        <CaminoAlCorte
          plegado // v0.133 — en la ficha, plegado: los CP por puesto y la calculadora van arriba
          kind={t.kind}
          playerCount={t.playerCount}
          rondasTotales={t.rounds} // lo configurado a mano manda sobre la tabla
          topCut={t.topCut}
          rondasFase2={t.roundsPhase2}
          paso2Puntos={t.phase2Points}
          paso2Top={t.phase2Top}
          cortePuntos={t.cutPoints}
          storageKey={`torneo-${t.id}`} // para que recuerde el plegado por torneo
          pestana={fase}
          hrefFase={`/torneos/${t.id}?fase=`}
          rondas={myRounds.flatMap((m) =>
            m.result
              ? [{ round: m.round, result: m.result === "d" ? "t" : m.result }]
              : [],
          )}
        />
      )}

      {t.url && (
        <a
          className="btn mb-5 w-full sm:w-auto"
          href={t.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon name="share" className="size-4" /> {tr(lng, "x.dd558e00")}
        </a>
      )}

      {/* --------------------- 2. rondas del grupo --------------------------- */}
      {status === "draft" ? (
        me && (
          <div className="card mb-6">
            <Empty title={tr(lng, "x.108152c7")}>
              {tr(lng, "x.2ba8211b")}
            </Empty>
          </div>
        )
      ) : (
        <div className="mb-6">
          <RondasDelGrupo
            yoId={me?.id ?? ""}
            total={t.rounds ?? 0}
            asistencia={t.playerCount}
            filtro={
              fase === "general" ? null
                : fase === "dia1" ? (hayDia2 ? (faseManual ? "Solo rondas de la Fase 1" : tr(lng, "x.ff913ce3")) : tr(lng, "x.2d077b23"))
                : faseManual ? "Solo rondas de la Fase 2 y el top cut" : tr(lng, "x.ea902280")
            }
            jugadores={participantes}
            formulario={roundFormNode}
            abrir={anadido}
            textos={{ verPerfil: tr(lang, "tour.viewProfile"), pendiente: tr(lang, "tour.addPlayerPending") }}
          />

          {/* Aquí ya no puede ser borrador (estamos en la otra rama). */}
          {manager && (
            <details className="card mt-3" open={Boolean(q.anadir) && !anadido}>
              <summary className="tap cursor-pointer justify-between px-4 text-sm font-semibold">
                <span className="flex items-center gap-2">
                  <Icon name="plus" className="size-4 text-info" /> {tr(lang, "tour.addPlayer")}
                </span>
                <span className="text-[11px] font-normal text-muted">{tr(lang, "role.owner").toLowerCase()}</span>
              </summary>
              <div className="border-t border-line-soft p-4">
                {candidatos.length ? (
                  /* GET y no Server Action: elegir no escribe nada, solo
                     abre el bloque. Funciona sin JavaScript y el enlace se
                     puede compartir con otro organizador. */
                  <form method="get" action={`/torneos/${t.id}`} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    {fase !== "dia1" && <input type="hidden" name="fase" value={fase} />}
                    <label className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="label">{tr(lang, "tour.addPlayerPick")}</span>
                      {/* v0.131 — se ESCRIBE el nombre (con 38 jugadores, el desplegable era
                          eterno); la lista sugiere mientras se teclea. Sin JavaScript. */}
                      <input className="input" name="anadir" required list="candidatos-torneo" autoComplete="off"
                        defaultValue={anadido ? snap.playersById.get(anadido)?.name ?? "" : ""} placeholder={tr(lang, "v131.escribeNombre")} />
                      <datalist id="candidatos-torneo">
                        {candidatos.map((p) => <option key={p.id} value={p.name} />)}
                      </datalist>
                    </label>
                    <button className="btn btn-brand" type="submit">{tr(lang, "tour.addPlayerGo")}</button>
                  </form>
                ) : (
                  <p className="text-sm text-muted">{tr(lang, "tour.addPlayerNone")}</p>
                )}
                <p className="mt-2 text-xs text-muted">{tr(lang, "tour.addPlayerHint")}</p>
              </div>
            </details>
          )}

          {firstTurn.total >= 2 && (
            <p className="mt-2 px-1 text-xs text-muted">
              {tr(lng, "x.5957e91d")} <b className="text-ink-2">1.º</b>{" "}
              ganaste {textoLado(firstTurn.primero)} · saliendo{" "}
              <b className="text-ink-2">2.º</b> ganaste {textoLado(firstTurn.segundo)}.
            </p>
          )}
        </div>
      )}

      {/* ------------------------- 3. tu resultado --------------------------- */}
      {me && status !== "draft" && (
        <details className="card mb-6" open={!myResult?.placement}>
          <summary className="tap cursor-pointer justify-between px-4 font-display text-lg font-bold">
            {myResult?.placement
              ? tr(lng, "x.3c551519")
              : tr(lng, "x.25d39c04")}
            <span className="text-xs font-normal text-muted">
              {tr(lng, "x.cf972c9b")}
            </span>
          </summary>
          <div className="border-t border-line-soft p-4">
            <TournamentResultForm
              season={season}
              tournament={t}
              result={myResult}
              deckOptions={myDecks}
              archetypeOptions={archOptions}
              roundRecord={myRounds.length ? myRecord : null}
              deckSugerido={me ? ultimoMazoDe(me.id) : null}
            />
          </div>
        </details>
      )}

      {t.notes && (
        <div className="card mb-6 p-4">
          <h3 className="mb-1 font-bold">{tr(lng, "x.aa399cbf")}</h3>
          <p className="text-sm text-ink-2">{t.notes}</p>
        </div>
      )}

      {manager && (
        <details className="card border-loss/40">
          <summary className="tap cursor-pointer justify-start px-4 text-sm font-semibold text-loss">
            {tr(lng, "x.a2f3ded3")}
          </summary>
          <form
            action={deleteTournament}
            className="flex flex-col gap-3 border-t border-line-soft p-4"
          >
            <input type="hidden" name="id" value={t.id} />
            <p className="text-sm text-ink-2">
              Se van el torneo, los {t.results.length} resultado(s) del grupo y
              todas las rondas apuntadas. No hay deshacer. Escribe el nombre del
              torneo para confirmar:
            </p>
            <input
              className="input"
              name="confirm"
              required
              autoComplete="off"
              placeholder={t.name}
              aria-label={`Escribe «${t.name}» para confirmar`}
            />
            <button className="btn btn-danger" type="submit">
              Borrar «{t.name}»
            </button>
          </form>
        </details>
      )}
    </>
  );
}
