import "server-only";
import { ImageResponse } from "next/og";
import type { DatosInforme } from "@/lib/informeGrupoDb";

/* =========================================================================
   v0.143 — La imagen del informe del grupo (1080×1350, vertical): para el
   canal de resultados de Discord (se sube como adjunto, sin ruta pública) y
   para verla o descargarla desde el torneo con sesión. Colores de la marca:
   azul #1a3760 y naranja #fbb040.
   ========================================================================= */

const AZUL = "#1a3760", NARANJA = "#fbb040", TEXTO = "#f1f4fa", SUAVE = "#b4c0d6";
const COLOR = { w: "#5fd39a", l: "#f2797e", t: "#c3cbe0" } as const;
const rec = (x: { w: number; l: number; t: number }) => `${x.w}-${x.l}${x.t ? `-${x.t}` : ""}`;

export function imagenInformeGrupo({ torneo, informe }: DatosInforme, app: string): ImageResponse {
  const filas = informe.jugadores.slice(0, 8);
  const cruces = informe.cruces.slice(0, 6);
  const d = informe.destacados;
  const pct = informe.total.pct == null ? null : Math.round(informe.total.pct * 100);
  const Destacado = ({ k, v, c }: { k: string; v: string; c: string }) => (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "16px 20px", borderRadius: 18, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)" }}>
      <div style={{ display: "flex", fontSize: 20, color: SUAVE, letterSpacing: 2 }}>{k}</div>
      <div style={{ display: "flex", fontSize: 28, fontWeight: 800, color: c, marginTop: 4 }}>{v.slice(0, 30)}</div>
    </div>
  );
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", padding: 64,
        background: `linear-gradient(165deg, ${AZUL} 0%, #0f1f3a 60%, #3a2a08 100%)`, color: TEXTO, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 26, color: NARANJA, fontWeight: 800, letterSpacing: 4 }}>POKEARENA TCG · INFORME DEL GRUPO</div>
        <div style={{ display: "flex", fontSize: 56, fontWeight: 900, marginTop: 14, lineHeight: 1.08 }}>{torneo.nombre.slice(0, 44)}</div>
        <div style={{ display: "flex", fontSize: 26, color: SUAVE, marginTop: 8 }}>
          {torneo.fin && torneo.fin !== torneo.fecha ? `${torneo.fecha} – ${torneo.fin}` : torneo.fecha}{torneo.jugadores ? ` · ${torneo.jugadores} jugadores` : ""}
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 28, marginTop: 26 }}>
          <div style={{ display: "flex", fontSize: 96, fontWeight: 900, lineHeight: 1 }}>{rec(informe.total)}</div>
          {pct != null ? <div style={{ display: "flex", fontSize: 44, fontWeight: 800, color: pct >= 50 ? COLOR.w : COLOR.l, marginBottom: 8 }}>{pct}%</div> : null}
          <div style={{ display: "flex", fontSize: 28, color: SUAVE, marginBottom: 12 }}>{informe.jugadores.length} del grupo</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", marginTop: 26 }}>
          {filas.map((j) => (
            <div key={j.id} style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 28, padding: "10px 0", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
              <div style={{ display: "flex", width: 82, color: NARANJA, fontWeight: 800 }}>{j.puesto ? `${j.puesto}.º` : "—"}</div>
              <div style={{ display: "flex", width: 260, fontWeight: 800 }}>{j.nombre.slice(0, 16)}</div>
              <div style={{ display: "flex", width: 120, fontWeight: 800, color: j.w > j.l ? COLOR.w : j.w < j.l ? COLOR.l : TEXTO }}>{rec(j)}</div>
              <div style={{ display: "flex", flex: 1, color: SUAVE }}>{(j.mazo ?? "—").slice(0, 24)}</div>
              {j.diaDos ? <div style={{ display: "flex", fontSize: 22, fontWeight: 800, color: AZUL, background: NARANJA, padding: "2px 10px", borderRadius: 8 }}>DÍA 2</div> : null}
            </div>
          ))}
        </div>

        {cruces.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 24 }}>
            <div style={{ display: "flex", fontSize: 22, color: SUAVE, letterSpacing: 2 }}>CRUCES DEL GRUPO</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              {cruces.map((c) => (
                <div key={c.rival} style={{ display: "flex", gap: 10, fontSize: 24, padding: "8px 14px", borderRadius: 12, background: "rgba(255,255,255,0.06)" }}>
                  <div style={{ display: "flex" }}>{c.rival.slice(0, 22)}</div>
                  <div style={{ display: "flex", fontWeight: 800, color: c.w > c.l ? COLOR.w : c.w < c.l ? COLOR.l : TEXTO }}>{rec(c)}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div style={{ display: "flex", gap: 14, marginTop: 24 }}>
          {d.cruceEstrella ? <Destacado k="MEJOR CRUCE" v={`${d.cruceEstrella.rival} ${rec(d.cruceEstrella)}`} c={COLOR.w} /> : null}
          {d.bestiaNegra ? <Destacado k="BESTIA NEGRA" v={`${d.bestiaNegra.rival} ${rec(d.bestiaNegra)}`} c={COLOR.l} /> : null}
          {d.racha ? <Destacado k="MEJOR RACHA" v={`${d.racha.nombre} · ${d.racha.n}`} c={NARANJA} /> : null}
        </div>

        <div style={{ display: "flex", marginTop: "auto", fontSize: 22, color: SUAVE }}>{app.replace(/^https?:\/\//, "")}</div>
      </div>
    ),
    { width: 1080, height: 1350 },
  );
}
