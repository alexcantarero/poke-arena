"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { subirRondaDeCola } from "@/actions";
import {
  CLAVE_COLA, aFormulario, aplicarRespuesta, encolar, falloEnJuegos, forzar, listaParaGuardar, parseCola, porSubir, quitar, recordCon,
  resultadoDeJuegos, siguienteRonda,
  type EspecialCola, type JuegoCola, type ResultadoCola, type RondaEnCola,
} from "@/lib/colaRondas";
import { CAUSAS_DERROTA } from "@/lib/causasDerrota";
import { tr, trf } from "@/lib/i18n";
import { useLang } from "@/components/LangProvider";

/* =========================================================================
   v0.125 — MODO TORNEO: apuntar la ronda con el pulgar, con o sin cobertura.

   · Tres botones grandes (gané / empate / perdí), el mazo del rival a un toque
     (los más vistos primero, y un buscador) y, si quieres, quién empezó.
   · «Guardar» NO espera a la red: la ronda entra en la cola del teléfono
     (`lib/colaRondas.ts`) y el récord cambia al momento. Sube sola cuando hay
     conexión: al guardar, al volver la red y al volver a la pantalla.
   · Si en el servidor había otra ronda con ese número que este móvil no
     conocía, no se pisa: se pregunta.
   · La pantalla se guarda a sí misma para poder abrirse sin conexión (su HTML
     y los ficheros que usa, en la caché del service worker). Es la única de
     la app que lo hace, y se borra al cerrar sesión.

   Los sprites vienen de otro dominio y sin red no cargan: aquí todo va con
   texto a propósito.
   ========================================================================= */

/** `color`: el de su tipo de energía; `sprite`: URL del Pokémon principal (vacíos si no hay). */
export type OpcionMazo = { valor: string; nombre: string; color: string; sprite: string };
export type RondaVista = {
  ronda: number; r: "w" | "l" | "t" | null; rival: string; mazoRival: string;
  /** v0.128 — lo guardado, para abrir «Corregir» con sus datos. */
  rivalValor: string; primero: "" | "a" | "b"; especial: EspecialCola; juegos: JuegoCola[];
};

/** v0.128 — un juego mientras se edita: el ganador puede estar aún sin elegir. */
type JuegoForm = { g: ResultadoCola | ""; pa: number | null; pb: number | null; ma: number; mb: number };
const JUEGO_VACIO: JuegoForm = { g: "", pa: null, pb: null, ma: 0, mb: 0 };
const DE_LETRA: Record<string, ResultadoCola> = { w: "a", l: "b", t: "tie" };

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const LETRA: Record<ResultadoCola, "w" | "l" | "t"> = { a: "w", b: "l", tie: "t" };

export function ModoTorneo({
  torneoId, playerId, abierto, dropped, tope, rondas, mazoFijado, arquetipos, misMazos, frecuentes, buildId, bestOfPorRonda,
  mazoSugerido = "",
}: {
  /** v0.144 — el mazo de tu último torneo: sale ya elegido si este aún no tiene. */
  mazoSugerido?: string;
  /** v0.128 — el formato (1, 3 o 5) de cada ronda; la ronda 1 es el índice 0. */
  bestOfPorRonda: number[];
  torneoId: string; playerId: string; abierto: boolean; dropped: boolean; tope: number | null;
  rondas: RondaVista[]; mazoFijado: string; arquetipos: OpcionMazo[]; misMazos: OpcionMazo[]; frecuentes: string[]; buildId: string;
}) {
  const lng = useLang();
  const router = useRouter();
  const clave = CLAVE_COLA(torneoId, playerId);

  const [cola, setCola] = useState<RondaEnCola[]>([]);
  const [cargada, setCargada] = useState(false);
  const [enLinea, setEnLinea] = useState(true);
  const [subiendo, setSubiendo] = useState(false);
  const [guardadaOffline, setGuardadaOffline] = useState<"no" | "si" | "sinSoporte">("no");
  const colaRef = useRef<RondaEnCola[]>([]);
  const ocupado = useRef(false);
  /** Rondas que ESTE móvil ya ha subido en esta sesión: corregirlas antes de que la página se refresque no es un choque. */
  const subidas = useRef(new Set<number>());

  // --- el formulario de la ronda
  const [editando, setEditando] = useState<number | null>(null);
  const [resultado, setResultado] = useState<ResultadoCola | "">("");
  const [rival, setRival] = useState("");
  const [primero, setPrimero] = useState<"" | "a" | "b">("");
  const [oponente, setOponente] = useState("");
  const [especial, setEspecial] = useState<EspecialCola>("");
  const [miMazo, setMiMazo] = useState(mazoFijado ? "" : mazoSugerido);
  /* v0.128 — el detalle opcional: premios y mulligans de cada juego, y etiquetas.
     `detalle` apagado = modo rápido de siempre. `causas` null = sin tocar. */
  const [detalle, setDetalle] = useState(false);
  const [juegos, setJuegos] = useState<JuegoForm[]>([JUEGO_VACIO]);
  const [causas, setCausas] = useState<string[] | null>(null);

  const persistir = useCallback((c: RondaEnCola[]) => {
    colaRef.current = c;
    setCola(c);
    try {
      if (c.length) localStorage.setItem(clave, JSON.stringify(c));
      else localStorage.removeItem(clave);
    } catch { /* sin almacenamiento: la cola vive mientras la pantalla esté abierta */ }
  }, [clave]);

  /* Subir lo pendiente, de una en una y en orden. Si no hay red, la llamada
     falla y la ronda se queda en la cola tal cual: se reintenta más tarde. */
  const subir = useCallback(async () => {
    if (ocupado.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const pendientes = porSubir(colaRef.current);
    if (!pendientes.length) return;
    ocupado.current = true;
    setSubiendo(true);
    let algoSubio = false;
    try {
      for (const r of pendientes) {
        const fd = new FormData();
        for (const [k, v] of Object.entries(aFormulario(r))) fd.set(k, v);
        let resp;
        try { resp = await subirRondaDeCola(fd); } catch { break; } // sin red o servidor caído: más tarde
        if (!resp) break;
        // Entre tanto pudo cambiar la cola (otra ronda apuntada): se aplica sobre la actual.
        const actual = colaRef.current.find((x) => x.ronda === r.ronda);
        if (actual && actual.creado === r.creado) persistir(aplicarRespuesta(colaRef.current, r.ronda, resp));
        if (resp.ok) { algoSubio = true; subidas.current.add(r.ronda); }
      }
    } finally {
      ocupado.current = false;
      setSubiendo(false);
    }
    if (algoSubio) router.refresh();
  }, [persistir, router]);

  // Al abrir: la cola guardada, el estado de la red y el primer intento de subida.
  useEffect(() => {
    let guardada: string | null = null;
    try { guardada = localStorage.getItem(clave); } catch { guardada = null; }
    const c = parseCola(guardada, torneoId);
    colaRef.current = c;
    setCola(c);
    setCargada(true);
    setEnLinea(navigator.onLine !== false);
    const alVolver = () => { setEnLinea(true); void subir(); };
    const alCaer = () => setEnLinea(false);
    const alMirar = () => { if (document.visibilityState === "visible") void subir(); };
    window.addEventListener("online", alVolver);
    window.addEventListener("offline", alCaer);
    document.addEventListener("visibilitychange", alMirar);
    void subir();
    return () => {
      window.removeEventListener("online", alVolver);
      window.removeEventListener("offline", alCaer);
      document.removeEventListener("visibilitychange", alMirar);
    };
  }, [clave, torneoId, subir]);

  /* Guardarse para abrir sin conexión: el HTML de esta pantalla y los ficheros
     con hash que ha cargado, en la caché del service worker de este despliegue. */
  useEffect(() => {
    if (typeof caches === "undefined" || !("serviceWorker" in navigator)) { setGuardadaOffline("sinSoporte"); return; }
    if (navigator.onLine === false) return;
    let vivo = true;
    (async () => {
      try {
        const cache = await caches.open(`pokearena-${buildId || "dev"}`);
        const ruta = window.location.pathname;
        const pagina = await fetch(ruta, { credentials: "same-origin", cache: "no-store" });
        if (!pagina.ok || pagina.redirected) return;
        await cache.put(ruta, pagina.clone());
        const urls = new Set<string>();
        for (const e of performance.getEntriesByType("resource")) urls.add(e.name);
        document.querySelectorAll<HTMLScriptElement>("script[src]").forEach((s) => urls.add(s.src));
        document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet][href]").forEach((l) => urls.add(l.href));
        await Promise.all([...urls]
          .filter((u) => { try { const x = new URL(u); return x.origin === window.location.origin && x.pathname.startsWith("/_next/static/"); } catch { return false; } })
          .map(async (u) => { if (!(await cache.match(u))) await cache.add(u).catch(() => undefined); }));
        if (vivo) setGuardadaOffline("si");
      } catch { /* sin caché no hay modo sin conexión, pero apuntar con red funciona igual */ }
    })();
    return () => { vivo = false; };
    // `rondas.length`: al subir una ronda la página trae datos nuevos, y esa es la copia que conviene guardar.
  }, [buildId, rondas.length]);

  // --- lo que se enseña
  const servidor = useMemo(() => rondas.map((r) => ({ ronda: r.ronda, r: r.r })), [rondas]);
  const record = recordCon(servidor, cola);
  const toca = siguienteRonda(servidor, cola, tope);
  const rondaForm = editando ?? toca;
  const pendientes = cola.filter((r) => r.estado !== "conflicto").length;
  const nombreDe = useMemo(() => new Map([...arquetipos, ...misMazos].map((o) => [o.valor, o.nombre])), [arquetipos, misMazos]);


  /* v0.144 — desde la notificación «Ronda N: apunta tu resultado» con los
     botones Gané / Perdí / Empate: llega `?ronda=N&r=w|l|t` y, si N es la
     ronda que te toca, el resultado viene ya marcado (falta el mazo del rival:
     un toque en los más vistos). */
  const resultadoDeAviso = useRef(false);
  useEffect(() => {
    if (resultadoDeAviso.current || toca == null) return;
    resultadoDeAviso.current = true;
    try {
      const q = new URLSearchParams(window.location.search);
      const r = q.get("r"), n = Number(q.get("ronda"));
      if (n === toca && (r === "w" || r === "l" || r === "t")) setResultado(r === "w" ? "a" : r === "l" ? "b" : "tie");
    } catch { /* sin URL */ }
  }, [toca]);

  const limpiar = () => {
    setEditando(null); setResultado(""); setRival(""); setPrimero(""); setOponente(""); setEspecial("");
    setDetalle(false); setJuegos([JUEGO_VACIO]); setCausas(null);
  };

  /* v0.128 — el detalle. En un Bo1 hay un solo juego y su ganador ES el
     resultado elegido arriba. En un Bo3/Bo5 se apunta el ganador de cada juego
     y el resultado de arriba se pone solo con lo que digan los juegos. */
  const bestOf = rondaForm != null ? bestOfPorRonda[rondaForm - 1] ?? bestOfPorRonda[bestOfPorRonda.length - 1] ?? 1 : 1;
  const unJuego = bestOf === 1;
  const conDetalle = detalle && !especial;
  const juegosFinales: JuegoForm[] = !conDetalle ? [] : unJuego ? [{ ...juegos[0], g: resultado }] : juegos;
  const falloJuegos = conDetalle ? falloEnJuegos(juegosFinales, bestOf) : null;
  const cambiaJuego = (i: number, parcial: Partial<JuegoForm>) => {
    const nuevos = juegos.map((j, k) => (k === i ? { ...j, ...parcial } : j));
    setJuegos(nuevos);
    // En un Bo3/Bo5 el resultado de arriba sigue a los juegos.
    if (!unJuego && nuevos.every((j) => j.g)) { const res = resultadoDeJuegos(nuevos); if (res) setResultado(res); }
  };
  const noCuadra = conDetalle && !unJuego && !falloJuegos && resultadoDeJuegos(juegosFinales) !== resultado;
  const perdida = !especial && (resultado === "b" || resultado === "tie");

  const puedeGuardar = rondaForm != null && !falloJuegos && !noCuadra
    && listaParaGuardar({ resultado, rival, especial, miMazo, mazoFijado: Boolean(mazoFijado) });

  const guardar = () => {
    if (rondaForm == null || !puedeGuardar) return;
    const res: ResultadoCola = especial === "bye" || especial === "np-rival" ? "a" : especial === "np-yo" ? "b" : (resultado as ResultadoCola);
    const nueva: RondaEnCola = {
      torneoId, ronda: rondaForm, resultado: res,
      rival: especial ? "" : rival, rivalNombre: especial ? "" : nombreDe.get(rival) ?? "",
      oponente: oponente.trim().slice(0, 60), primero: especial ? "" : primero, especial,
      miMazo: mazoFijado ? "" : miMazo,
      // Corregir una ronda que ya estaba en el servidor no es un choque.
      conocida: rondas.some((r) => r.ronda === rondaForm) || subidas.current.has(rondaForm),
      creado: Date.now(), estado: "pendiente", detalle: "", forzar: false,
      juegos: juegosFinales as JuegoCola[], // `puedeGuardar` ya ha comprobado que todos tienen ganador
      // Las etiquetas son de una derrota o un empate; si al final se ganó, no viajan.
      causas: perdida ? causas : null,
    };
    persistir(encolar(colaRef.current, nueva));
    limpiar();
    void subir();
  };

  const editar = (ronda: number) => {
    const enCola = cola.find((r) => r.ronda === ronda);
    // v0.128 — si no está en la cola, se abre con lo que hay en el servidor: corregir no es volver a teclearlo todo.
    const srv = enCola ? undefined : rondas.find((r) => r.ronda === ronda);
    const esp = enCola?.especial ?? srv?.especial ?? "";
    const js = enCola?.juegos ?? srv?.juegos ?? [];
    setEditando(ronda);
    setResultado(esp ? "" : enCola ? enCola.resultado : srv?.r ? DE_LETRA[srv.r] : "");
    setRival(enCola?.rival ?? srv?.rivalValor ?? ""); setPrimero(enCola?.primero ?? srv?.primero ?? "");
    setOponente(enCola?.oponente ?? (srv && !/^(NPC|Rival R)\s?\d+$|^BYE$/.test(srv.rival) ? srv.rival : ""));
    setEspecial(esp);
    setDetalle(js.length > 0); setJuegos(js.length ? js : [JUEGO_VACIO]); setCausas(enCola?.causas ?? null);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Todas las rondas, del servidor y de la cola, en una lista.
  const filas = useMemo(() => {
    const m = new Map<number, { ronda: number; r: "w" | "l" | "t" | null; texto: string; cola: RondaEnCola | null }>();
    for (const r of rondas) m.set(r.ronda, { ronda: r.ronda, r: r.r, texto: [r.mazoRival, r.rival].filter(Boolean).join(" · "), cola: null });
    for (const c of cola) {
      const texto = c.especial === "bye" ? tr(lng, "v125.bye") : c.especial ? tr(lng, c.especial === "np-rival" ? "v125.npRival" : "v125.npYo")
        : [c.rivalNombre, c.oponente].filter(Boolean).join(" · ");
      m.set(c.ronda, { ronda: c.ronda, r: LETRA[c.resultado], texto, cola: c });
    }
    return [...m.values()].sort((a, b) => b.ronda - a.ronda);
  }, [rondas, cola, lng]);

  const RES: Array<{ v: ResultadoCola; clave: string; tono: string; signo: string }> = [
    { v: "a", clave: "v126.victoria", tono: "win", signo: "▲" },
    { v: "tie", clave: "v126.empate", tono: "tie", signo: "◆" },
    { v: "b", clave: "v126.derrota", tono: "loss", signo: "▼" },
  ];

  /* v0.126 — qué falta para poder guardar, dicho con palabras en la barra de abajo. */
  const faltan: string[] = [];
  if (!mazoFijado && !miMazo) faltan.push(tr(lng, "v126.faltaMiMazo"));
  if (!especial && !resultado) faltan.push(tr(lng, "v126.faltaResultado"));
  if (!especial && !rival) faltan.push(tr(lng, "v126.faltaRival"));
  if (falloJuegos) faltan.push(tr(lng, `v128.fallo.${falloJuegos}`));
  else if (noCuadra) faltan.push(tr(lng, "v128.noCuadra"));
  const resumen = especial
    ? tr(lng, especial === "bye" ? "v125.bye" : especial === "np-rival" ? "v125.npRival" : "v125.npYo")
    : [resultado ? tr(lng, RES.find((o) => o.v === resultado)!.clave) : "",
      nombreDe.get(rival) ?? rondas.find((r) => r.ronda === rondaForm && r.rivalValor === rival)?.mazoRival ?? "",
      conDetalle ? tr(lng, "v128.conDetalle") : ""].filter(Boolean).join(" · ");
  let paso = 0;
  const num = () => String(++paso).padStart(2, "0");

  return (
    <>
      {/* ------------------------------------------------ HUD: récord y estado */}
      <section className="mt-hud" aria-label={tr(lng, "dir.tuRecord")}>
        <div>
          <p className="mt-hud-rotulo">{tr(lng, "dir.record")}</p>
          <p className="mt-hud-cifra">
            <span className="text-win">{record.w}</span><i>-</i><span className="text-loss">{record.l}</span><i>-</i><span className="text-tie">{record.t}</span>
          </p>
        </div>
        <div>
          <p className="mt-hud-rotulo">{tr(lng, "dir.puntos")}</p>
          <p className="mt-hud-cifra">{record.puntos}</p>
        </div>
        <div>
          <p className="mt-hud-rotulo">{tr(lng, "dir.toca")}</p>
          <p className="mt-hud-cifra mt-hud-toca">{toca == null ? "—" : `R${toca}`}</p>
        </div>
      </section>

      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs" role="status" aria-live="polite">
        <span className="mt-led" data-on={enLinea}>{tr(lng, enLinea ? "v125.conRed" : "v125.sinRed")}</span>
        {cargada && pendientes > 0 && (
          <span className="chip chip-brand">{subiendo ? tr(lng, "v125.subiendo") : trf(lng, "v125.porSubir", { n: pendientes })}</span>
        )}
        {cargada && cola.length === 0 && rondas.length > 0 && <span className="text-muted">{tr(lng, "v125.todoSubido")}</span>}
        {pendientes > 0 && enLinea && !subiendo && (
          <button type="button" className="btn btn-sm ml-auto" onClick={() => void subir()}>{tr(lng, "v125.subirAhora")}</button>
        )}
      </div>

      {/* ------------------------------------------------ apuntar la ronda */}
      {!abierto || dropped ? (
        <p className="mt-panel mb-4 text-sm text-muted">{tr(lng, dropped ? "v125.dropped" : "v125.cerrado")}</p>
      ) : rondaForm == null ? (
        <p className="mt-panel mb-4 text-sm text-muted">{trf(lng, "v125.completo", { n: tope ?? 0 })}</p>
      ) : (
        <section className="mt-panel mb-4" aria-labelledby="mt-ronda">
          <div className="mb-4 flex items-center gap-2">
            <h2 id="mt-ronda" className="mt-ronda-titulo">
              <span>{tr(lng, editando != null ? "v126.corrigiendo" : "v126.ronda")}</span> <b>{rondaForm}</b>
            </h2>
            {editando != null && <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={limpiar}>{tr(lng, "v125.cancelar")}</button>}
          </div>

          {!mazoFijado && (
            <div className="mt-paso" data-hecho={Boolean(miMazo)}>
              <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, "v125.miMazo")}</p>
              {/* v0.135 — se escribe y filtra (con cien mazos, un desplegable en el móvil no se puede usar). */}
              <ListaMazos opciones={[...misMazos, ...arquetipos]} valor={miMazo} alElegir={setMiMazo}
                sugeridas={misMazos.map((m) => m.valor)} rotuloSugeridas={tr(lng, "v125.misMazos")} />
              <p className="mt-1.5 text-xs text-muted">{tr(lng, "v125.miMazoAyuda")}</p>
            </div>
          )}
          {mazoFijado && <p className="mb-4 text-xs text-muted">{tr(lng, "v125.juegasCon")} <b className="text-ink-2">{mazoFijado}</b></p>}

          {!especial && (
            <>
              <div className="mt-paso" data-hecho={Boolean(resultado)}>
                <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, "v125.resultado")}</p>
                <div className="grid grid-cols-3 gap-2">
                  {RES.map((o) => (
                    <button key={o.v} type="button" className="mt-res" data-tono={o.tono} aria-pressed={resultado === o.v}
                      onClick={() => setResultado(o.v)}>
                      <span className="mt-res-signo" aria-hidden="true">{o.signo}</span>
                      {tr(lng, o.clave)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-paso" data-hecho={Boolean(rival)}>
                <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, "v125.mazoRival")}</p>
                {/* v0.135 — lista de texto que se filtra al escribir, sin iconos: en el móvil es lo que se puede usar. */}
                <ListaMazos opciones={arquetipos} valor={rival} alElegir={setRival}
                  sugeridas={frecuentes} rotuloSugeridas={tr(lng, "v135.masVistos")} />
              </div>

              {/* v0.135 — el nombre del rival, a la vista (antes iba escondido en «Más»). */}
              <div className="mt-paso" data-opcional="true" data-hecho={Boolean(oponente.trim())}>
                <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, "v135.nombreRival")}<em>{tr(lng, "v126.opcional")}</em></p>
                <input className="input" value={oponente} maxLength={60} autoComplete="off" enterKeyHint="done"
                  onChange={(e) => setOponente(e.target.value)} placeholder={tr(lng, "v135.nombreRivalEj")} aria-label={tr(lng, "v135.nombreRival")} />
              </div>

              <div className="mt-paso" data-hecho={Boolean(primero)} data-opcional="true">
                <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, "v125.quienEmpezo")}<em>{tr(lng, "v126.opcional")}</em></p>
                <div className="seg w-full">
                  {([["a", "v125.yo"], ["b", "v125.elRival"], ["", "v125.noSe"]] as const).map(([v, k]) => (
                    <button key={v || "ns"} type="button" data-on={primero === v} onClick={() => setPrimero(v)}>{tr(lng, k)}</button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* v0.128 — DETALLE OPCIONAL: premios y mulligans de cada juego. */}
          {!especial && (
            <div className="mt-paso" data-opcional="true" data-hecho={conDetalle && !falloJuegos}>
              <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, "v128.detalle")}<em>{tr(lng, "v126.opcional")}</em></p>
              {!detalle ? (
                <button type="button" className="mt-anadir" onClick={() => setDetalle(true)}>
                  <b>＋</b> {tr(lng, unJuego ? "v128.anadir" : "v128.anadirJuegos")}
                </button>
              ) : (
                <div className="flex flex-col gap-3">
                  {(unJuego ? juegos.slice(0, 1) : juegos).map((j, i) => (
                    <div key={i} className="mt-juego">
                      {!unJuego && (
                        <>
                          <p className="mt-juego-titulo">{trf(lng, "v128.juego", { n: i + 1 })}</p>
                          <div className="seg mb-3 w-full" role="group" aria-label={trf(lng, "v128.ganadorJuego", { n: i + 1 })}>
                            {([["a", "v128.ganeJuego"], ["b", "v128.perdiJuego"], ["tie", "v128.empateJuego"]] as const).map(([v, k]) => (
                              <button key={v} type="button" data-on={j.g === v} onClick={() => cambiaJuego(i, { g: v })}>{tr(lng, k)}</button>
                            ))}
                          </div>
                        </>
                      )}
                      {([["pa", "v128.premiosYo"], ["pb", "v128.premiosRival"]] as const).map(([campo, k]) => (
                        <div key={campo} className="mb-2.5">
                          <p className="mt-mini">{tr(lng, k)}</p>
                          <div className="mt-premios" role="group" aria-label={tr(lng, k)}>
                            {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                              <button key={n} type="button" aria-pressed={j[campo] === n}
                                onClick={() => { const v = j[campo] === n ? null : n; cambiaJuego(i, campo === "pa" ? { pa: v } : { pb: v }); }}>{n}</button>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className="grid grid-cols-2 gap-2">
                        {([["ma", "v128.mullYo"], ["mb", "v128.mullRival"]] as const).map(([campo, k]) => (
                          <div key={campo}>
                            <p className="mt-mini">{tr(lng, k)}</p>
                            <div className="mt-contador">
                              <button type="button" aria-label={`− ${tr(lng, k)}`} disabled={j[campo] === 0}
                                onClick={() => { const v = Math.max(0, j[campo] - 1); cambiaJuego(i, campo === "ma" ? { ma: v } : { mb: v }); }}>−</button>
                              <output aria-live="polite">{j[campo]}</output>
                              <button type="button" aria-label={`+ ${tr(lng, k)}`} disabled={j[campo] === 10}
                                onClick={() => { const v = Math.min(10, j[campo] + 1); cambiaJuego(i, campo === "ma" ? { ma: v } : { mb: v }); }}>+</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    {!unJuego && juegos.length < bestOf && (
                      <button type="button" className="btn btn-sm" onClick={() => setJuegos([...juegos, JUEGO_VACIO])}>
                        ＋ {trf(lng, "v128.juego", { n: juegos.length + 1 })}
                      </button>
                    )}
                    {!unJuego && juegos.length > 1 && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setJuegos(juegos.slice(0, -1))}>
                        {tr(lng, "v128.quitarJuego")}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => { setDetalle(false); setJuegos([JUEGO_VACIO]); }}>
                      {tr(lng, "v128.quitarDetalle")}
                    </button>
                  </div>
                  {!unJuego && <p className="text-xs text-muted">{tr(lng, "v128.juegosAyuda")}</p>}
                </div>
              )}
            </div>
          )}

          {/* v0.128 — ETIQUETAS de la derrota o el empate (las mismas de la ficha y de Estadísticas).
              v0.135 — con los PREMIOS al lado: cuántos cogió cada uno en un Bo1 (escribe en el detalle). */}
          {perdida && (
            <div className="mt-paso" data-opcional="true" data-hecho={Boolean(causas?.length)}>
              <p className="mt-paso-titulo"><span>{num()}</span>{tr(lng, resultado === "tie" ? "v123.causasEmpateYo" : "v123.causasYo")}</p>
              {unJuego ? (
                <div className="mb-3 grid gap-2 sm:grid-cols-2">
                  {([["pa", "v128.premiosYo"], ["pb", "v128.premiosRival"]] as const).map(([campo, k]) => (
                    <div key={campo}>
                      <p className="mt-mini">{tr(lng, k)}</p>
                      <div className="mt-premios" role="group" aria-label={tr(lng, k)}>
                        {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                          <button key={n} type="button" aria-pressed={detalle && juegos[0][campo] === n}
                            onClick={() => { const v = detalle && juegos[0][campo] === n ? null : n; setDetalle(true); cambiaJuego(0, campo === "pa" ? { pa: v } : { pb: v }); }}>{n}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : !detalle && (
                <button type="button" className="btn btn-sm mb-3" onClick={() => setDetalle(true)}>{tr(lng, "v135.premiosBo3")}</button>
              )}
              <div className="flex flex-wrap gap-1.5">
                {CAUSAS_DERROTA.map((c) => {
                  const on = (causas ?? []).includes(c);
                  return (
                    <button key={c} type="button" className={`chip mt-chip ${on ? "chip-brand" : ""}`} aria-pressed={on}
                      onClick={() => setCausas(on ? (causas ?? []).filter((x) => x !== c) : [...(causas ?? []), c])}>
                      {tr(lng, `v123.causa.${c}`)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <details className="mt-mas" open={Boolean(especial) || undefined}>
            <summary className="tap cursor-pointer justify-start px-3 text-sm font-semibold text-muted">{tr(lng, "v135.mas")}</summary>
            <div className="flex flex-col gap-3 border-t border-line-soft p-3">
              <div>
                <p className="label mb-1.5">{tr(lng, "v123.rondaEspecial")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {([["bye", "v125.bye"], ["np-rival", "v125.npRival"], ["np-yo", "v125.npYo"]] as const).map(([v, k]) => (
                    <button key={v} type="button" className={`chip mt-chip ${especial === v ? "chip-brand" : ""}`} aria-pressed={especial === v}
                      onClick={() => setEspecial(especial === v ? "" : v)}>{tr(lng, k)}</button>
                  ))}
                </div>
              </div>
            </div>
          </details>
        </section>
      )}

      {/* ------------------------------------------------ mis rondas */}
      {filas.length > 0 && (
        <section className="mt-panel mb-4 !p-0" aria-labelledby="mt-lista">
          <h2 id="mt-lista" className="mt-paso-titulo px-4 pt-4">{tr(lng, "v125.misRondas")}</h2>
          <ol className="divide-y divide-line-soft">
            {filas.map((f) => (
              <li key={f.ronda} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
                <span className="w-9 flex-none font-display text-lg font-black tabular">R{f.ronda}</span>
                <span className="mt-letra" data-r={f.r ?? "n"}>{f.r === "w" ? "V" : f.r === "l" ? "D" : f.r === "t" ? "E" : "—"}</span>
                <span className="min-w-0 flex-1 truncate text-sm">{f.texto || "—"}</span>
                {f.cola == null ? (
                  <span className="text-xs font-semibold text-win">{tr(lng, "v125.subida")}</span>
                ) : f.cola.estado === "pendiente" ? (
                  <span className="chip chip-brand text-[11px]">{tr(lng, "v125.enElMovil")}</span>
                ) : (
                  <span className="chip chip-loss text-[11px]">{tr(lng, f.cola.estado === "conflicto" ? "v125.choca" : "v125.rechazada")}</span>
                )}
                {abierto && !dropped && (f.cola == null || f.cola.estado !== "conflicto") && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => editar(f.ronda)}>{tr(lng, "v125.corregir")}</button>
                )}
                {f.cola && f.cola.estado !== "pendiente" && (
                  <div className="flex w-full flex-wrap items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 text-loss">
                      {f.cola.estado === "conflicto" ? trf(lng, "v125.chocaDetalle", { d: f.cola.detalle }) : f.cola.detalle}
                    </span>
                    {f.cola.estado === "conflicto" && (
                      <button type="button" className="btn btn-sm" onClick={() => { persistir(forzar(colaRef.current, f.ronda)); void subir(); }}>
                        {tr(lng, "v125.usarLaMia")}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => persistir(quitar(colaRef.current, f.ronda))}>
                      {tr(lng, "v125.descartar")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      <p className="mb-3 text-center text-xs text-muted">
        {tr(lng, guardadaOffline === "si" ? "v125.offlineLista" : guardadaOffline === "sinSoporte" ? "v125.offlineNo" : "v125.offlinePreparando")}
      </p>

      {/* ------------------------------------------------ la barra de guardar, SIEMPRE a la vista y al alcance del pulgar */}
      {abierto && !dropped && rondaForm != null && (
        <div className="mt-barra" data-lista={puedeGuardar}>
          <p className="mt-barra-estado" role="status" aria-live="polite">
            {puedeGuardar
              ? <><b>R{rondaForm}</b> · {resumen}</>
              : <>{tr(lng, "v126.falta")} {faltan.join(" · ")}</>}
          </p>
          <button type="button" className="mt-guardar" disabled={!puedeGuardar} onClick={guardar}>
            {trf(lng, "v125.guardar", { n: rondaForm })}
          </button>
          <p className="mt-barra-nota">{tr(lng, enLinea ? "v125.notaConRed" : "v125.notaSinRed")}</p>
        </div>
      )}
    </>
  );
}

/* =========================================================================
   v0.135 — ELEGIR UN MAZO ESCRIBIENDO. Una caja de texto y, debajo, una lista
   de nombres (sin sprites) que se filtra al teclear: sin teclear, las
   sugeridas (los mazos más vistos, o los tuyos). Tocar uno lo elige. Pensado
   para el móvil: nada de desplegables de cien filas ni hojas que tapa el
   teclado. El borde de color de cada fila es el de su tipo de energía.
   ========================================================================= */
function ListaMazos({ opciones, valor, alElegir, sugeridas, rotuloSugeridas }: {
  opciones: OpcionMazo[]; valor: string; alElegir: (v: string) => void; sugeridas: string[]; rotuloSugeridas: string;
}) {
  const lng = useLang();
  const [q, setQ] = useState("");
  const [abierta, setAbierta] = useState(false);
  const caja = useRef<HTMLInputElement>(null);
  const elegida = opciones.find((o) => o.valor === valor);
  const filas = useMemo(() => {
    const n = sinAcentos(q);
    if (n) {
      const empiezan = opciones.filter((o) => sinAcentos(o.nombre).startsWith(n));
      const contienen = opciones.filter((o) => !sinAcentos(o.nombre).startsWith(n) && sinAcentos(o.nombre).includes(n));
      const vistos = new Set<string>();
      return [...empiezan, ...contienen].filter((o) => (vistos.has(o.valor) ? false : (vistos.add(o.valor), true))).slice(0, 40);
    }
    const porValor = new Map(opciones.map((o) => [o.valor, o]));
    const sug = sugeridas.map((v) => porValor.get(v)).filter((x): x is OpcionMazo => Boolean(x)).slice(0, 8);
    return sug.length ? sug : opciones.slice(0, 8);
  }, [q, opciones, sugeridas]);
  const elegir = (v: string) => { alElegir(v); setQ(""); setAbierta(false); caja.current?.blur(); };

  if (elegida && !abierta) {
    return (
      <div className="mt-elegida" style={elegida.color ? ({ "--tipo": elegida.color } as CSSProperties) : undefined}>
        <span className="min-w-0 flex-1 truncate font-semibold">✓ {elegida.nombre}</span>
        <button type="button" className="btn btn-ghost btn-sm flex-none" onClick={() => { setAbierta(true); setTimeout(() => caja.current?.focus(), 0); }}>
          {tr(lng, "v135.cambiar")}
        </button>
      </div>
    );
  }
  return (
    <div>
      <input ref={caja} className="input" type="search" inputMode="search" enterKeyHint="search" autoComplete="off" autoCorrect="off"
        autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true"
        value={q} onChange={(e) => { setQ(e.target.value); setAbierta(true); }}
        onFocus={(e) => { setAbierta(true); const el = e.currentTarget; setTimeout(() => el.scrollIntoView({ block: "start", behavior: "smooth" }), 250); }}
        onKeyDown={(e) => { if (e.key === "Enter" && filas[0]) { e.preventDefault(); elegir(filas[0].valor); } }}
        placeholder={tr(lng, "v125.buscarMazo")} aria-label={tr(lng, "v125.buscarMazo")} />
      {!q && <p className="mt-2 mb-1 text-xs text-muted">{rotuloSugeridas}</p>}
      <ul className="mt-lista" role="listbox">
        {filas.map((o) => (
          <li key={o.valor}>
            <button type="button" role="option" aria-selected={o.valor === valor} onClick={() => elegir(o.valor)}
              style={o.color ? ({ "--tipo": o.color } as CSSProperties) : undefined}>
              {o.nombre}
            </button>
          </li>
        ))}
        {filas.length === 0 && <li className="px-3 py-3 text-sm text-muted">{tr(lng, "v125.sinMazos")}</li>}
      </ul>
      {elegida && <button type="button" className="btn btn-ghost btn-sm mt-1" onClick={() => setAbierta(false)}>{tr(lng, "v125.cancelar")}</button>}
    </div>
  );
}
