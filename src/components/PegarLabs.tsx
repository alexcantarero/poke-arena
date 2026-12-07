"use client";

import { useMemo, useState, type ClipboardEvent } from "react";
import { guardarRondasPegadas } from "@/actions/torneos";
import { leerPegadoLabs, type RondaPegada } from "@/lib/pegarLabs";
import { adivinarArquetipo, type ArqCatalogo } from "@/lib/registroLive";
import { tr, trf } from "@/lib/i18n";
import { useLang } from "@/components/LangProvider";

/* v0.144 — Pegar las rondas desde tu página de jugador de Limitless Labs.
   Se copia la tabla en Labs y se pega aquí: el navegador lee el HTML del
   portapapeles (ahí van los Pokémon de cada mazo) y propone cada ronda con su
   resultado y el mazo del rival, que se puede corregir. Todo en el navegador;
   al servidor solo va ronda, resultado y arquetipo. Los nombres de los
   rivales no salen de aquí. */
export function PegarLabs({ tournamentId, catalogo, rondasYa, miMazo, miMazoNombre }: {
  tournamentId: string; catalogo: ArqCatalogo[]; rondasYa: number[]; miMazo: string | null; miMazoNombre: string | null;
}) {
  const lng = useLang();
  const [pegado, setPegado] = useState<{ html: string; texto: string }>({ html: "", texto: "" });
  const [elegidos, setElegidos] = useState<Record<number, string>>({});
  const [resultados, setResultados] = useState<Record<number, "w" | "l" | "t">>({});
  const ordenados = useMemo(() => [...catalogo].sort((a, b) => a.name.localeCompare(b.name)), [catalogo]);
  const ya = useMemo(() => new Set(rondasYa), [rondasYa]);
  const rondas: RondaPegada[] = useMemo(() => leerPegadoLabs(pegado.html, pegado.texto), [pegado]);

  const filas = rondas.map((r) => {
    const adivinado = r.slugs.length ? adivinarArquetipo(r.slugs, catalogo, (s) => s) : null;
    const arq = elegidos[r.ronda] !== undefined ? (elegidos[r.ronda] || null) : adivinado?.id ?? null;
    return { ...r, r: resultados[r.ronda] ?? r.r, arq, adivinado: Boolean(adivinado) && elegidos[r.ronda] === undefined, yaEsta: ya.has(r.ronda) };
  });
  const validas = filas.filter((f) => !f.yaEsta && f.r && (f.bye || f.arq));
  const envio = JSON.stringify(validas.map((f) => ({ ronda: f.ronda, r: f.r, bye: f.bye, arq: f.arq })));

  const alPegar = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const html = e.clipboardData.getData("text/html");
    const texto = e.clipboardData.getData("text/plain");
    if (html || texto) {
      e.preventDefault();
      setPegado({ html, texto });
      setElegidos({}); setResultados({});
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">{tr(lng, "v144.labs.ayuda")}</p>
      <textarea className="input min-h-20 text-base" onPaste={alPegar} aria-label={tr(lng, "v144.labs.titulo")}
        value={pegado.texto} onChange={(e) => setPegado({ html: "", texto: e.target.value })}
        placeholder={tr(lng, "v144.labs.placeholder")} />
      {(pegado.html || pegado.texto.trim()) && rondas.length === 0 && <p className="text-sm text-loss">{tr(lng, "v144.labs.nada")}</p>}
      {filas.length > 0 && (
        <>
          <ul className="divide-y divide-line-soft rounded-lg border border-line-soft text-sm">
            {filas.map((f) => (
              <li key={f.ronda} className="flex flex-wrap items-center gap-2 px-3 py-2" data-ya={f.yaEsta || undefined}>
                <b className="w-8 flex-none">R{f.ronda}</b>
                {f.bye ? <span className="flex-1">BYE</span> : (
                  <>
                    <select className="input w-20 flex-none py-1 text-base" value={f.r ?? ""} aria-label={tr(lng, "v144.labs.resultado")}
                      disabled={f.yaEsta} onChange={(e) => setResultados((x) => ({ ...x, [f.ronda]: e.target.value as "w" | "l" | "t" }))}>
                      <option value="" disabled>—</option>
                      <option value="w">{tr(lng, "v144.labs.v")}</option>
                      <option value="l">{tr(lng, "v144.labs.d")}</option>
                      <option value="t">{tr(lng, "v144.labs.e")}</option>
                    </select>
                    <select className="input min-w-0 flex-1 py-1 text-base" value={f.arq ?? ""} aria-label={tr(lng, "v143.live.mazoRival")}
                      disabled={f.yaEsta} onChange={(e) => setElegidos((x) => ({ ...x, [f.ronda]: e.target.value }))}>
                      <option value="">{tr(lng, "v140.live.mazoDesconocido")}</option>
                      {ordenados.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                  </>
                )}
                {f.yaEsta ? <span className="text-xs text-muted">{tr(lng, "v144.labs.yaEsta")}</span>
                  : f.adivinado ? <span className="text-xs text-muted">{tr(lng, "v143.live.adivinado")}</span> : null}
              </li>
            ))}
          </ul>
          <form action={guardarRondasPegadas} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tournamentId" value={tournamentId} />
            <input type="hidden" name="rondas" value={envio} />
            {miMazo && <input type="hidden" name="deckAId" value={miMazo} />}
            <span className="text-sm">{trf(lng, "v144.labs.resumen", { n: validas.length })}{miMazoNombre ? ` · ${trf(lng, "v144.labs.conMazo", { m: miMazoNombre })}` : ""}</span>
            <button className="btn btn-brand btn-sm" type="submit" disabled={!validas.length}>{tr(lng, "v144.labs.guardar")}</button>
          </form>
        </>
      )}
    </div>
  );
}
