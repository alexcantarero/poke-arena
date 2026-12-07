import { TarjetaAcceso } from "@/components/TarjetaAcceso";
import { limpiezaPerezosa } from "@/lib/limpiezaDb";
import { roundsOf } from "@/lib/stats";
import Link from "next/link";
import { ESTADO_VISIBLE, TOURNAMENT_STATUS, asStatus } from "@/lib/types";
import { loadArchetypes, loadCpOficial, loadTorneosPantalla, playerCp } from "@/lib/data";
import { apuntarResultadoLocal, apuntarResultadoPersonal } from "@/actions";
import { readSession } from "@/lib/auth";
import { awardsCp, cpKindOf, effectiveCp, eventKinds, getSeason, seasonOfDate } from "@/lib/cp";
import { byAgenda, fmtDate, relDays, todayISO } from "@/lib/format";
import { ArchTag, Avatar, Empty, Kpi, PageHead, SectionTitle, TournamentEmblem } from "@/components/ui";
import { agruparTorneos, estadoVisible, filtrarTorneos } from "@/lib/torneosLista";
import type { ReactNode } from "react";
import { Icon } from "@/components/icons";
import { canManageLeague } from "@/lib/auth";
import { AutoSubmitForm } from "@/components/AutoSubmitForm";
import { toneOf } from "@/lib/calendar";
import { urlDeObjeto } from "@/lib/objetos";
import { tr, trf } from "@/lib/i18n";
import { getLang } from "@/lib/lang";

export const metadata = { title: "Torneos" };

const SCOPE_LABEL: Record<string, string> = { onsite: "Presencial", online: "Online" };

export default async function TournamentsPage({
  searchParams,
}: {
  searchParams: Promise<{ jugador?: string; tipo?: string; estado?: string; desde?: string; hasta?: string; q?: string }>;
}) {
  const lng = await getLang(); // v0.49
  await limpiezaPerezosa(); // v0.78 — borra/cierra torneos aunque no corra el cron (v0.125: después de responder)

  /* v0.47 — Fase B: `snap` NO es el snapshot entero. Son torneos, resultados,
     jugadores y solo las rondas de torneo (`loadTorneosPantalla`), sin las
     jornadas de liga ni los amistosos, que aquí no se enseñan. */
  // v0.125 — los arquetipos (para apuntar resultados de Cup/Challenge), en la misma tanda y no antes.
  const [snap, session, sp, arquetiposLista] = await Promise.all([loadTorneosPantalla(), readSession(), searchParams, loadArchetypes()]);
  const season = snap.config.cpSeason;
  const table = getSeason(season);
  const tiposConCp = eventKinds(season).filter((tipo) => tipo.givesCp);
  const me = session ? snap.playersById.get(session.playerId) : undefined;
  const myCp = me ? playerCp(snap, me.id, season) : null;
  const myCpOficial = me ? await loadCpOficial(me.id, season) : null;

  /* v0.15 — los torneos de la zona de oct–nov que aún no están en la app. */

  const mine = me ? snap.tournaments.filter((t) => t.results.some((r) => r.playerId === me.id)) : [];
  const cpTotalGroup = snap.players.reduce((a, p) => a + playerCp(snap, p.id, season).total, 0);

  /* --- filtro por persona ---
     Cada uno va a torneos distintos, así que la lista completa mezcla cosas
     que no te tocan. Es un parámetro de la URL y no un estado de React para
     que el filtro se pueda compartir por WhatsApp y para que la vuelta atrás
     del navegador funcione. Lo pedía Alex. */
  const filterId = sp.jugador && snap.playersById.has(sp.jugador) ? sp.jugador : "all";
  const filterPlayer = filterId === "all" ? undefined : snap.playersById.get(filterId);

  /* v0.16 — filtros de fecha, tipo y estado, además de persona. Todo por URL
     (formulario GET): compartible y funciona sin JavaScript. */
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const tiposPresentes = [...new Set(snap.tournaments.map((t) => t.kind))];
  const fTipo = sp.tipo && tiposPresentes.includes(sp.tipo) ? sp.tipo : "";
  const fEstado = sp.estado && sp.estado in ESTADO_VISIBLE ? sp.estado : "";
  // v0.89 — buscador por nombre (la lupa).
  const fTexto = (sp.q ?? "").slice(0, 80);
  const fDesde = sp.desde && ISO.test(sp.desde) ? sp.desde : "";
  const fHasta = sp.hasta && ISO.test(sp.hasta) ? sp.hasta : "";
  const conFiltros = Boolean(filterPlayer || fTipo || fEstado || fDesde || fHasta);

  /* v0.41 — la URL de un chip: los filtros que ya hay, con uno cambiado.
     Sin esto, pulsar «Regional» borraría la persona y las fechas elegidas. */
  const urlFiltro = (cambio: Partial<Record<"estado" | "tipo" | "q", string>>) => {
    const q = new URLSearchParams();
    const actual: Record<string, string> = {
      jugador: filterId === "all" ? "" : filterId,
      tipo: fTipo, estado: fEstado, desde: fDesde, hasta: fHasta, q: fTexto,
      ...cambio,
    };
    for (const [k, v] of Object.entries(actual)) if (v) q.set(k, v);
    const t = q.toString();
    return t ? `/torneos?${t}` : "/torneos";
  };

  const filtered = filtrarTorneos(snap.tournaments, {
    dePersona: filterPlayer
      ? new Set(snap.tournaments
        .filter((t) => t.results.some((r) => r.playerId === filterId)
          || snap.matches.some((m) => m.tournamentId === t.id && m.playerAId === filterId))
        .map((t) => t.id))
      : null,
    tipo: fTipo, estado: fEstado, desde: fDesde, hasta: fHasta, hoy: todayISO(),
    texto: fTexto,
  });

  /* --- el orden ---
     La base los devuelve del más nuevo al más viejo, que para un histórico
     está bien pero para esta pantalla no: lo que se quiere ver arriba es el
     torneo que viene. Primero lo que está por jugar, del más cercano al más
     lejano; detrás lo ya jugado, del más reciente al más antiguo. */
  const today = todayISO();
  const ordenados = [...filtered].sort(byAgenda(today));
  // v0.16: tres grupos en orden estricto — hoy, próximos, pasados.
  const grupos = agruparTorneos(filtered, today);
  const proximos = grupos.hoy.length + grupos.proximos.length;

  // Solo se ofrece filtrar por quien de verdad ha ido a algo: una lista de
  // chips con gente que no tiene torneos es ruido.
  const playerOptions = snap.players
    .filter((p) => snap.tournaments.some((t) => t.results.some((r) => r.playerId === p.id))
      || snap.matches.some((m) => m.tournamentId && m.playerAId === p.id))
    .map((p) => ({ value: p.id, label: p.name }));

  return (
    <>
      <PageHead
        title={tr(lng, "x.f02a0f3c")}
        sub={tr(lng, "x.9a0b7d24")}
        actions={
          <Link className="btn btn-brand" href="/torneos/nuevo">
            <Icon name="plus" className="size-4" /> {tr(lng, "x.fca27f06")}
          </Link>
        }
      />
      {/* v0.120 — el Cinturón, aquí y no en el menú: es un torneo. */}
      <TarjetaAcceso href="/cinturon" titulo={tr(lng, "v120.cinturonTitulo")} texto={tr(lng, "v120.cinturonTexto")} accion={tr(lng, "v120.ver")} />

      {!table.confirmed && (
        <p className="mb-4 rounded-lg border border-brand-line bg-brand-soft px-3 py-2 text-sm text-ink-2">
          <b>Las cifras de CP de la temporada {season} son provisionales.</b>{" "}
          Play! Pokémon anunció que cambian pero aún no las ha publicado en un sitio consultable.
          Están en <code className="font-mono text-xs">src/lib/cp.ts</code>{tr(lng, "x.c849f3b9")}
        </p>
      )}

      <div className="mb-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <Kpi label={tr(lng, "x.f02a0f3c")} value={snap.tournaments.length} note={`${mine.length} tuyos`} />
        {me ? (
          <Link href={`/perfil/${me.id}#cp`} className="block rounded-xl transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-info"
            aria-label={`${tr(lng, "x.75c2f3d0")}: ${myCpOficial?.cp ?? myCp?.total ?? 0} · ${tr(lng, "v63.verEnPerfil")}`}>
            <Kpi label={tr(lng, "x.75c2f3d0")} value={myCpOficial?.cp ?? myCp?.total ?? 0}
              note={myCpOficial
                ? trf(lng, "v143.cpKpiNota", {
                  app: myCp?.total ?? 0,
                  zona: tr(lng, myCpOficial.sourceZone === "es" ? "zone.spain" : "zone.europe"),
                })
                : `${tr(lng, "v63.verEnPerfil")} →`}
              highlight />
          </Link>
        ) : (
          <Kpi label={tr(lng, "x.75c2f3d0")} value={0} note={snap.config.season} highlight />
        )}
        <Kpi label={tr(lng, "x.6296c540")} value={cpTotalGroup} note={tr(lng, "x.bb13ec73")} />
        <Kpi
          label={tr(lng, "x.af459507")}
          value={snap.tournaments.filter((t) => awardsCp(season, cpKindOf(t))).length}
          note={tr(lng, "x.cacdbb19")}
        />
      </div>

      {/* v0.63 — fuera «Tus huecos de Best Finish Limit»: ya está, entero, en el
          perfil. «Tus CP» lleva allí. */}

      {me && (
        <details className="card mb-5 p-4">
          <summary className="cursor-pointer text-sm font-bold">{tr(lng, "v143.personalTitulo")}</summary>
          <p className="mt-1 text-xs text-muted">{tr(lng, "v143.personalAyuda")}</p>
          <form action={apuntarResultadoPersonal} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <input type="hidden" name="temporada" value={season} />
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "v143.personalTipo")}</span>
              <select className="input" name="tipo" defaultValue={tiposConCp[0]?.value ?? ""} required>
                {tiposConCp.map((tipo) => <option key={tipo.value} value={tipo.value}>{tipo.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "v143.personalFecha")}</span>
              <input className="input" type="date" name="fecha" required defaultValue={todayISO()} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "v143.personalPuesto")}</span>
              <input className="input" type="number" name="puesto" min={1} max={100000} required inputMode="numeric" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "v143.personalJugadores")}</span>
              <input className="input" type="number" name="jugadores" min={2} max={2000} inputMode="numeric" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "v143.personalNombre")}</span>
              <input className="input" name="nombre" maxLength={120} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "v143.personalTienda")}</span>
              <input className="input" name="tienda" maxLength={120} />
            </label>
            <label className="col-span-2 flex flex-col gap-1 sm:col-span-1">
              <span className="label">{tr(lng, "v143.personalMazo")}</span>
              <input className="input" name="arquetipo" required list="arquetipos-personales" autoComplete="off" placeholder={tr(lng, "v133.escribeMazo")} />
              <datalist id="arquetipos-personales">
                {[...arquetiposLista].sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option key={a.id} value={a.name} />)}
              </datalist>
            </label>
            <label className="col-span-2 flex flex-col gap-1 sm:col-span-3">
              <span className="label">{tr(lng, "v143.personalCpManual")}</span>
              <input className="input max-w-48" type="number" name="cpOficial" min={0} max={5000} inputMode="numeric" />
              <span className="text-xs text-muted">{tr(lng, "v143.personalCpAyuda")}</span>
            </label>
            <button className="btn btn-brand col-span-2 sm:col-span-3" type="submit">{tr(lng, "v143.personalGuardar")}</button>
          </form>
        </details>
      )}

      {/* v0.85 — apuntar un resultado de Cup o Challenge visto en la tienda: puesto
          y mazo, sin nombres. Alimenta el meta local del recomendador. */}
      {me && (
        <details className="card mb-5 p-4">
          <summary className="cursor-pointer text-sm font-bold">{tr(lng, "loc.titulo")}</summary>
          <p className="mt-1 text-xs text-muted">{tr(lng, "loc.explica")}</p>
          <form action={apuntarResultadoLocal} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "loc.tipo")}</span>
              <select className="input" name="tipo" defaultValue="league_cup">
                <option value="league_cup">League Cup</option>
                <option value="league_challenge">League Challenge</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "loc.tienda")}</span>
              <input className="input" name="tienda" required maxLength={80} placeholder={tr(lng, "loc.tiendaEj")} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "loc.fecha")}</span>
              <input className="input" type="date" name="fecha" required defaultValue={todayISO()} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "loc.puesto")}</span>
              <input className="input" type="number" name="puesto" min={1} max={512} required inputMode="numeric" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">{tr(lng, "loc.jugadores")}</span>
              <input className="input" type="number" name="jugadores" min={2} max={2000} inputMode="numeric" />
            </label>
            <label className="col-span-2 flex flex-col gap-1 sm:col-span-1">
              <span className="label">{tr(lng, "loc.mazo")}</span>
              {/* v0.133 — se ESCRIBE el nombre (hay más de cien arquetipos); la lista sugiere al teclear. */}
              <input className="input" name="arquetipo" required list="arquetipos-locales" autoComplete="off" placeholder={tr(lng, "v133.escribeMazo")} />
              <datalist id="arquetipos-locales">
                {[...arquetiposLista].sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option key={a.id} value={a.name} />)}
              </datalist>
            </label>
            {/* v0.133 — el récord, si se sabe: rondas ganadas, perdidas y empatadas. */}
            <fieldset className="col-span-2 flex flex-col gap-1 sm:col-span-3">
              <legend className="label mb-1">{tr(lng, "v133.record")}</legend>
              <div className="grid grid-cols-3 gap-2">
                {([["v", "v133.ganadas"], ["d", "v133.perdidas"], ["e", "v133.empatadas"]] as const).map(([n, k]) => (
                  <input key={n} className="input text-center tabular" type="number" name={n} min={0} max={20} inputMode="numeric"
                    placeholder={tr(lng, k)} aria-label={tr(lng, k)} />
                ))}
              </div>
            </fieldset>
            {/* v0.135 — si es TUYO, además cuenta para tus CP, tu mejor resultado y tus medallas. */}
            <label className="col-span-2 flex items-start gap-2.5 rounded-lg border border-line-soft p-3 sm:col-span-3">
              <input type="checkbox" name="esMio" value="1" className="mt-0.5 size-5 flex-none" />
              <span className="text-sm"><b>{tr(lng, "v135.esMio")}</b><span className="block text-xs text-muted">{tr(lng, "v135.esMioAyuda")}</span></span>
            </label>
            <button className="btn btn-brand col-span-2 sm:col-span-3" type="submit">{tr(lng, "loc.guardar")}</button>
          </form>
        </details>
      )}

      {/* v0.135 — los torneos repetidos, para fusionarlos (organizadores). */}
      {me && canManageLeague(me.role) && (
        <p className="mb-3 text-right text-sm"><Link href="/torneos/duplicados" className="font-semibold text-info hover:underline">{tr(lng, "v135.dup.enlace")}</Link></p>
      )}
      <SectionTitle
        aside={proximos > 0
          ? `${proximos} por delante · ${filtered.length} de ${snap.tournaments.length}`
          : `${filtered.length} de ${snap.tournaments.length}`}
      >
        {filterPlayer ? `Torneos de ${filterPlayer.name}` : tr(lng, "x.5f64bc1d")}
      </SectionTitle>

      {/* v0.16 — filtros: persona, tipo, estado y fechas.

          v0.41 — rediseñados. Antes eran cinco controles del mismo tamaño en
          fila y un botón «Filtrar»: para ver los Regionales había que abrir
          un desplegable, elegir y pulsar otro botón. Ahora:

            · Lo que tiene pocas opciones (estado, tipo) son CHIPS: un toque y
              filtrado. Son enlaces, así que funcionan sin JavaScript y la URL
              se puede compartir. Los tipos llevan el mismo color que en el
              calendario, para que «Regional» se lea igual en las dos pantallas.
            · Lo que tiene muchas (persona) y las fechas se aplican solos al
              cambiar (`AutoSubmitForm`), sin botón. Sin JavaScript, ese
              componente ya enseña su propio botón de aplicar. */}
      <div className="card mb-4 flex flex-col gap-3 p-3 sm:p-4">
        {/* v0.89 — la lupa: buscar torneos por su nombre (todas las palabras,
            sin importar tildes ni mayúsculas). Formulario normal: va por URL,
            funciona sin JavaScript y se comparte. */}
        <form action="/torneos" role="search" className="relative">
          {filterId !== "all" && <input type="hidden" name="jugador" value={filterId} />}
          {fTipo && <input type="hidden" name="tipo" value={fTipo} />}
          {fEstado && <input type="hidden" name="estado" value={fEstado} />}
          {fDesde && <input type="hidden" name="desde" value={fDesde} />}
          {fHasta && <input type="hidden" name="hasta" value={fHasta} />}
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            type="search" name="q" defaultValue={fTexto} enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false}
            placeholder={tr(lng, "v89.buscar")} aria-label={tr(lng, "v89.buscar")}
            className="input w-full pl-9"
          />
        </form>
        {fTexto && (
          <p className="-mt-1 text-xs text-muted">
            {trf(lng, "v89.resultados", { n: filtered.length, q: fTexto })}{" "}
            <Link className="text-info underline" href={urlFiltro({ q: "" })} scroll={false}>{tr(lng, "v89.quitar")}</Link>
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <span className="label w-14 flex-none">{tr(lng, "x.87cf2a84")}</span>
          <div className="flex min-w-0 flex-wrap gap-1.5">
            {[["", tr(lng, "x.a4114a83")], ...Object.entries(ESTADO_VISIBLE).map(([k, v]) => [k, v.label])].map(([k, label]) => (
              <Link
                key={k || tr(lng, "x.a9010807")}
                href={urlFiltro({ estado: k })}
                scroll={false}
                aria-current={fEstado === k ? "true" : undefined}
                className={`chip flex-none ${fEstado === k ? "chip-brand" : ""}`}
              >
                {label}
              </Link>
            ))}
          </div>
        </div>

        {tiposPresentes.length > 1 && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <span className="label w-14 flex-none">{tr(lng, "x.6cc6198d")}</span>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              <Link
                href={urlFiltro({ tipo: "" })} scroll={false}
                aria-current={!fTipo ? "true" : undefined}
                className={`chip flex-none ${!fTipo ? "chip-brand" : ""}`}
              >
                {tr(lng, "x.a4114a83")}
              </Link>
              {tiposPresentes.map((k) => (
                <Link
                  key={k}
                  href={urlFiltro({ tipo: k })} scroll={false}
                  aria-current={fTipo === k ? "true" : undefined}
                  className={`chip flex-none items-center gap-1.5 ${fTipo === k ? "chip-brand" : ""}`}
                >
                  <i className="size-2 flex-none rounded-full" style={{ background: toneOf(k).color }} aria-hidden="true" />
                  {table.events[k]?.label ?? toneOf(k).label}
                </Link>
              ))}
            </div>
          </div>
        )}

        <AutoSubmitForm action="/torneos" className="filtro-fechas grid grid-cols-2 gap-2 border-t border-line-soft pt-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
          {/* Lo que ya está puesto con chips viaja oculto: si no, cambiar la
              persona borraría el estado y el tipo elegidos. */}
          {fEstado && <input type="hidden" name="estado" value={fEstado} />}
          {fTexto && <input type="hidden" name="q" value={fTexto} />}
          {fTipo && <input type="hidden" name="tipo" value={fTipo} />}
          <label className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
            <span className="label">{tr(lng, "x.05568bf8")}</span>
            <select className="input" name="jugador" defaultValue={filterId === "all" ? "" : filterId}>
              <option value="">{tr(lng, "x.8a3c3440")}</option>
              {playerOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="label">{tr(lng, "x.966c7c4c")}</span>
            <input className="input" type="date" name="desde" defaultValue={fDesde} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="label">{tr(lng, "x.ccdaad85")}</span>
            <input className="input" type="date" name="hasta" defaultValue={fHasta} />
          </label>
        </AutoSubmitForm>

        {conFiltros && (
          <Link href="/torneos" scroll={false} className="w-fit text-xs text-muted underline-offset-2 hover:underline">
            {tr(lng, "x.22d52f4a")}
          </Link>
        )}
      </div>

      {ordenados.length ? (
        <div className="flex flex-col gap-5">
          {([
            ["Hoy", tr(lng, "x.30315f64"), grupos.hoy],
            ["Próximos", tr(lng, "x.de4aba3d"), grupos.proximos],
            ["Pasados", tr(lng, "x.2764a725"), grupos.pasados],
          ] as const).filter(([, , lista]) => lista.length > 0).map(([titulo, nota, lista]) => (
          <section key={titulo}>
            <h3 className="mb-2 flex items-baseline justify-between gap-2 px-1">
              <span className={`font-display text-lg font-bold ${titulo === "Hoy" ? "text-brand" : ""}`}>
                {titulo === "Hoy" && <span className="mr-1.5 inline-block size-2 animate-pulse rounded-full bg-brand align-middle" />}
                {titulo} <span className="text-sm font-normal text-muted tabular">· {lista.length}</span>
              </span>
              <span className="text-[11px] text-muted">{nota}</span>
            </h3>
        <div className={`card divide-y divide-line-soft ${titulo === "Hoy" ? "border-brand-line" : ""}`}>
          {lista.map((t): ReactNode => {
            const results = t.results;
            const best = results.filter((r) => r.placement != null)
              .sort((a, b) => (a.placement ?? 9e9) - (b.placement ?? 9e9))[0];
            /* Calculado del tipo, el puesto y la asistencia de ahora, no
               leído de `cp_earned`. Esa columna es una caché y puede
               quedarse vieja; así la lista, la ficha y el perfil dicen
               siempre lo mismo. */
            const tSeason = t.season ?? seasonOfDate(t.date) ?? season;
            const cpDe = (r: typeof results[number]) => effectiveCp(tSeason, cpKindOf(t), r, t.playerCount);
            const cp = results.reduce((a, r) => a + cpDe(r), 0);
            // Con el filtro puesto interesa el resultado de esa persona, no el
            // mejor del grupo: es la pregunta que se está haciendo.
            const own = filterPlayer ? results.find((r) => r.playerId === filterPlayer.id) : undefined;
            const ownRounds = filterPlayer ? roundsOf(snap.matches, t.id, filterPlayer.id) : [];
            return (
              /* v0.17 — la fila ya no es un <a> entero: dentro van los avatares,
                 que llevan cada uno a su perfil, y un enlace no puede ir dentro
                 de otro. El nombre del torneo estira su zona de toque a toda la
                 fila (`after:inset-0`) y los avatares quedan por encima (`z-10`). */
              <div key={t.id}
                /* v0.22: franja de estado a la izquierda, como los «tiles» de Argo CD. */
                className="tile-status relative block px-4 py-3 transition-colors hover:bg-surface-2"
                style={{ ["--status" as string]: asStatus(t.status) === "open" ? "var(--info)"
                  : asStatus(t.status) === "draft" ? "var(--brand-line)" : "var(--line)" }}>
                <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  <span className="font-mono">{fmtDate(t.date)}</span>
                  {/* «en 3 días» / «hace 2 semanas»: con el orden de agenda es
                      lo que de verdad sitúa cada fila. */}
                  <span aria-hidden="true">·</span>
                  <span className={t.date >= today ? "font-semibold text-brand" : ""}>
                    {relDays(t.date)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{SCOPE_LABEL[t.scope] ?? t.scope}</span>
                  {t.city && <><span aria-hidden="true">·</span><span className="truncate">{t.city}</span></>}
                  <span className="flex-1" />
                  {/* El estado, lo primero: un borrador y un torneo en curso
                      se veían exactamente igual, y saber si a un torneo sin
                      puesto le falta jugarse o le falta rellenarse es justo
                      para lo que existe el ciclo. */}
                  {/* v0.88 — «En curso» solo si ya ha empezado; si no, «Próximo». */}
                  <span className={`chip chip-dot ${ESTADO_VISIBLE[estadoVisible(t, todayISO())].chip}`}>
                    {ESTADO_VISIBLE[estadoVisible(t, todayISO())].short}
                  </span>
                  <span className="chip">Bo{t.bestOf}</span>
                  {awardsCp(season, cpKindOf(t)) && <span className="chip chip-brand">CP</span>}
                </div>

                <div className="flex items-start gap-3">
                  <TournamentEmblem kind={t.kind} scope={t.scope} size="md" />
                  <span className="min-w-0 flex-1">
                    <Link href={`/torneos/${t.id}`}
                      className="block truncate font-semibold after:absolute after:inset-0 after:content-['']">
                      {t.name}
                    </Link>
                    <span className="block truncate text-xs text-muted">
                      {getSeason(t.season ?? season).events[t.kind]?.label ?? t.kind}
                      {t.playerCount ? ` · ${t.playerCount} jugadores` : ""}
                    </span>
                  </span>

                  <span className="flex flex-none items-center gap-2">
                    {results.slice(0, 3).map((r) => (
                      <Link key={r.id} href={`/perfil/${r.playerId}`} className="relative z-10 rounded-full"
                        title={snap.playersById.get(r.playerId)?.name}>
                        <Avatar player={snap.playersById.get(r.playerId)} size="sm" />
                      </Link>
                    ))}
                    {results.length > 3 && <span className="text-xs text-muted">+{results.length - 3}</span>}
                  </span>
                </div>

                {filterPlayer ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {own?.placement && (
                      <span className="chip">
                        {tr(lng, "x.7f57e400")} <b className="tabular">{own.placement}</b>
                        {t.playerCount ? <span className="text-muted">/{t.playerCount}</span> : null}
                      </span>
                    )}
                    {own && (own.wins || own.losses || own.ties) ? (
                      <span className="chip font-mono tabular">
                        {own.wins}–{own.losses}{own.ties ? `–${own.ties}` : ""}
                      </span>
                    ) : null}
                    {ownRounds.length > 0 && (
                      <span className="chip">{ownRounds.length} ronda(s) apuntada(s)</span>
                    )}
                    {own && cpDe(own) > 0 && <span className="chip chip-brand tabular">{cpDe(own)} CP</span>}
                    {own?.deckId && <ArchTag archetype={snap.archIndex.get(own.deckId)} />}
                    {own?.prizes && (
                      <span className="chip items-center gap-1">
                        {/* v0.64 — la Moneda Amuleto (premios) en vez de un emoji. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={urlDeObjeto("premios")} alt="" aria-hidden="true" width={16} height={16} className="objeto-sprite size-4" />
                        {own.prizes}
                      </span>
                    )}
                  </div>
                ) : (best || cp > 0) ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {best?.placement && (
                      <span className="chip">
                        {tr(lng, "x.a9247dfc")} <b className="tabular">{best.placement}</b>
                        {t.playerCount ? <span className="text-muted">/{t.playerCount}</span> : null}
                      </span>
                    )}
                    {cp > 0 && <span className="chip chip-brand tabular">{cp} CP</span>}
                    {best?.deckId && <ArchTag archetype={snap.archIndex.get(best.deckId)} />}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
          </section>
          ))}
        </div>
      ) : conFiltros ? (
        <div className="card">
          <Empty title={tr(lng, "x.fcaaef23")}>
            <Link className="underline" href="/torneos">{tr(lng, "x.b605ff08")}</Link> {tr(lng, "x.b2639653")}
          </Empty>
        </div>
      ) : filterPlayer ? (
        <div className="card">
          <Empty title={`${filterPlayer.name} no ha ido a ningún torneo todavía`}>
            {tr(lng, "x.f64e4290")}
          </Empty>
        </div>
      ) : (
        <div className="card">
          <Empty
            title={tr(lng, "x.743546c5")}
            action={<Link className="btn btn-brand" href="/torneos/nuevo">{tr(lng, "x.b0630859")}</Link>}
          >
            {tr(lng, "x.1afe85b3")}
          </Empty>
        </div>
      )}
    </>
  );
}
