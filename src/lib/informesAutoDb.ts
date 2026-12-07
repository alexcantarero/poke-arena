import "server-only";
import { db } from "@/db";
import { ladderEntries, pushSuscripciones } from "@/db/schema";
import type { loadSnapshot } from "@/lib/data";
import { guardarAjuste, leerAjuste } from "@/lib/ajustesExtraDb";
import { notificarFormaSemanal, notificarInformeGrupo, urlApp } from "@/lib/discord";
import { formaDe } from "@/lib/forma";
import { claveSemana, diasAntes, embedFormaSemanal, rankingSemanal, textoPushForma, type JugadorSemana } from "@/lib/formaSemanal";
import { embedInformeGrupo } from "@/lib/informeGrupo";
import { torneosConInforme } from "@/lib/informeGrupoDb";
import { enviarA } from "@/lib/pushDb";

/* =========================================================================
   v0.143 — Lo que el cron publica solo: el informe del grupo tras cada
   evento grande y, los lunes, el ranking de Forma de la semana. Cada cosa
   sale UNA vez (queda apuntada en `ajustes_extra`) y nada rompe el cron.
   ========================================================================= */

type Snap = Awaited<ReturnType<typeof loadSnapshot>>;

/** Los informes del grupo que tocan hoy y no se han mandado. Devuelve cuántos salieron. */
export async function informesGrupoDelDia(snap: Snap, hoy: string, maximo = 2): Promise<number> {
  let enviados = 0;
  try {
    const app = urlApp();
    for (const d of torneosConInforme(snap, hoy)) {
      if (enviados >= maximo) break;
      const clave = `informe_grupo:${d.torneo.id}`;
      if (await leerAjuste(clave)) continue;
      // Se apunta ANTES de mandar: mejor un informe perdido que dos repetidos.
      if (!(await guardarAjuste(clave, hoy))) continue;
      let png: ArrayBuffer | null = null;
      try {
        const { imagenInformeGrupo } = await import("@/lib/informeGrupoImagen");
        png = await imagenInformeGrupo(d, app).arrayBuffer();
      } catch (e) {
        console.warn("[informe] imagen sin generar", e instanceof Error ? e.message : e);
      }
      if (await notificarInformeGrupo(embedInformeGrupo(d.torneo, d.informe, app), png, `informe-${d.torneo.id}.png`)) enviados++;
    }
  } catch { /* sin datos o sin migración 0037: mañana */ }
  return enviados;
}

/** El ranking de Forma de la semana (los lunes): a Discord y un push a cada uno. */
export async function formaSemanalDelLunes(snap: Snap, hoy: string): Promise<{ discord: boolean; push: number; jugadores: number }> {
  const out = { discord: false, push: 0, jugadores: 0 };
  try {
    if ((await leerAjuste("forma_semanal")) === hoy) return out;
    const antes = diasAntes(hoy, 7);
    // El rango del ladder de hace una semana: lo último apuntado hasta ese día; si no había nada, el de ahora (no cuenta como subida).
    let entradas: Array<{ p: string; elo: number; creado: Date }> = [];
    try { entradas = await db.select({ p: ladderEntries.playerId, elo: ladderEntries.elo, creado: ladderEntries.createdAt }).from(ladderEntries); } catch { entradas = []; }
    const rangoAntes = (id: string, ahora: number | null) => {
      const previas = entradas.filter((e) => e.p === id && e.creado.toISOString().slice(0, 10) <= antes).sort((a, b) => a.creado.getTime() - b.creado.getTime());
      return previas.length ? previas[previas.length - 1].elo : ahora;
    };
    const elo = snap.elo;
    const jugadores: JugadorSemana[] = snap.players.filter((p) => p.active).map((p) => ({
      id: p.id, nombre: p.name,
      historial: elo.history[p.id] ?? [],
      actividad: elo.actividad[p.id] ?? [],
      rangoAhora: p.ladderElo ?? null,
      rangoAntes: rangoAntes(p.id, p.ladderElo ?? null),
    }));
    const filas = rankingSemanal(jugadores, hoy, (e, fechas, dia, rango) => formaDe(e, fechas, dia, rango).forma);
    out.jugadores = filas.length;
    if (!(await guardarAjuste("forma_semanal", hoy))) return out;
    const embed = embedFormaSemanal(filas, hoy, urlApp());
    if (embed) out.discord = await notificarFormaSemanal(embed);
    if (filas.length) {
      const subs: Array<{ p: string }> = await db.select({ p: pushSuscripciones.playerId }).from(pushSuscripciones).catch(() => []);
      for (const id of Array.from(new Set<string>(subs.map((s) => s.p)))) {
        const txt = textoPushForma(filas, id);
        if (txt) out.push += await enviarA([id], { titulo: txt.titulo, cuerpo: txt.cuerpo, url: "/ranking", etiqueta: "forma" }, claveSemana(hoy));
      }
    }
  } catch { /* nada rompe el cron */ }
  return out;
}
