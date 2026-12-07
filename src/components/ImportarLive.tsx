"use client";

import { useEffect, useMemo, useState } from "react";
import { importarPartidasLive } from "@/actions";
import { adivinarArquetipo, leerRegistros, quienSoy, type ArqCatalogo } from "@/lib/registroLive";
import { pokeSlug } from "@/lib/pokemon";
import { tr, trf } from "@/lib/i18n";
import { useLang } from "@/components/LangProvider";

/* v0.140 — Pegar los registros de batalla del PTCG Live (botón de exportar al
   final de cada partida) y que salgan solas las victorias y derrotas, con el
   mazo del rival adivinado. Se guardan como una sesión del Live de hoy (con
   su rango del ladder), igual que apuntándolas a mano. Se analiza aquí, en el
   navegador: el registro no sale del dispositivo.
   v0.143 — y cada partida con el mazo del rival (corregible), para la matriz de
   emparejamientos. Al servidor solo va el resultado, el arquetipo del rival,
   si empezaste y una huella: ni el registro ni el nick del rival. */
export function ImportarLive({ deckId, catalogo, hoy }: { deckId: string; catalogo: ArqCatalogo[]; hoy: string }) {
  const lng = useLang();
  const [texto, setTexto] = useState("");
  const [yo, setYo] = useState<string | null>(null);
  const [corregidos, setCorregidos] = useState<Record<string, string>>({});
  const [fecha, setFecha] = useState(hoy);
  const ordenados = useMemo(() => [...catalogo].sort((a, b) => a.name.localeCompare(b.name)), [catalogo]);
  useEffect(() => { try { setYo(localStorage.getItem("arena-ptcgl-nick")); } catch { /* sin almacenamiento */ } }, []);
  const partidas = useMemo(() => leerRegistros(texto), [texto]);
  const nombres = useMemo(() => [...new Set(partidas.flatMap((p) => p.jugadores))], [partidas]);
  const soy = quienSoy(partidas, yo);
  const filas = partidas.map((p) => {
    const rival = soy ? p.jugadores.find((j) => j !== soy) ?? null : null;
    const adivinado = rival ? adivinarArquetipo(p.pokemon[rival] ?? [], catalogo, pokeSlug) : null;
    const elegido = corregidos[p.huella];
    const rivalId = elegido === "" ? null : elegido ?? adivinado?.id ?? null;
    return {
      h: p.huella,
      gane: soy && p.ganador ? p.ganador === soy : null,
      empece: soy && p.primero ? p.primero === soy : null,
      rivalId,
      adivinado: Boolean(adivinado) && elegido === undefined,
    };
  });
  const envio = JSON.stringify(filas.filter((f) => f.gane != null).map((f) => ({ r: f.gane ? "w" : "l", rival: f.rivalId, empece: f.empece, h: f.h })));
  const w = filas.filter((f) => f.gane === true).length, l = filas.filter((f) => f.gane === false).length;
  const elegir = (n: string) => { setYo(n); try { localStorage.setItem("arena-ptcgl-nick", n); } catch { /* nada */ } };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">{tr(lng, "v140.live.ayuda")}</p>
      <textarea className="input min-h-28 font-mono text-xs" value={texto} onChange={(e) => setTexto(e.target.value)} aria-label={tr(lng, "v140.live.titulo")} placeholder="Setup&#10;… drew 7 cards for the opening hand.&#10;…&#10;… wins." />
      {texto.trim() && partidas.length === 0 && <p className="text-sm text-loss">{tr(lng, "v140.live.nada")}</p>}
      {partidas.length > 0 && !soy && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{tr(lng, "v140.live.quienEres")}</span>
          {nombres.map((n) => <button key={n} type="button" className="btn btn-sm" onClick={() => elegir(n)}>{n}</button>)}
        </div>
      )}
      {soy && partidas.length > 0 && (
        <>
          <ul className="divide-y divide-line-soft rounded-lg border border-line-soft text-sm">
            {filas.map((f, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="mt-letra" data-r={f.gane === true ? "w" : f.gane === false ? "l" : "n"}>{f.gane === true ? "V" : f.gane === false ? "D" : "?"}</span>
                <select className="input min-w-0 flex-1 py-1 text-sm" value={f.rivalId ?? ""} aria-label={tr(lng, "v143.live.mazoRival")}
                  onChange={(e) => setCorregidos((c) => ({ ...c, [f.h]: e.target.value }))}>
                  <option value="">{tr(lng, "v140.live.mazoDesconocido")}</option>
                  {ordenados.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                {f.adivinado && <span className="text-xs text-muted">{tr(lng, "v143.live.adivinado")}</span>}
                {f.empece != null && <span className="text-xs text-muted">{tr(lng, f.empece ? "v140.live.empece" : "v140.live.empezo")}</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{tr(lng, "v143.live.matrizNota")}</p>
          <form action={importarPartidasLive} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="deckId" value={deckId} />
            <input type="hidden" name="back" value={`/mazos/${deckId}`} />
            <input type="hidden" name="partidas" value={envio} />
            <label className="flex items-center gap-1 text-sm">{tr(lng, "v143.live.fecha")}
              <input type="date" name="fecha" className="input py-1 text-base" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value || hoy)} />
            </label>
            <span className="text-sm">{trf(lng, "v140.live.resumen", { n: partidas.length, w, l, yo: soy })}</span>
            <button className="btn btn-brand btn-sm" type="submit" disabled={w + l === 0}>{tr(lng, "v140.live.guardar")}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setYo(null); try { localStorage.removeItem("arena-ptcgl-nick"); } catch { /* nada */ } }}>{tr(lng, "v140.live.noSoy")}</button>
          </form>
        </>
      )}
    </div>
  );
}
