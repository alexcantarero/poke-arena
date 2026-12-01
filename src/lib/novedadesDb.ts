import "server-only";
import { db } from "@/db";
import { pushSuscripciones } from "@/db/schema";
import { guardarAjuste, leerAjuste } from "@/lib/ajustesExtraDb";
import { enviarA } from "@/lib/pushDb";
import { NOVEDADES, textoPush, VERSION_NOVEDADES } from "@/lib/actualizaciones";

/* v0.141 — Al desplegar una versión con novedades, un push a todos los que
   tengan las notificaciones activadas. Se lanza tras responder a la primera
   visita después del despliegue (`after()` en el layout) y queda apuntado en
   `ajustes_extra`, así que sale una vez; si dos visitas llegan a la vez, la
   clave por persona de `enviarA` evita el doble envío. */
export async function avisarNovedades(): Promise<void> {
  const g = globalThis as typeof globalThis & { __arenaNovedades?: string };
  if (!VERSION_NOVEDADES || g.__arenaNovedades === VERSION_NOVEDADES) return;
  g.__arenaNovedades = VERSION_NOVEDADES;
  try {
    if ((await leerAjuste("novedades_push")) === VERSION_NOVEDADES) return;
    if (!(await guardarAjuste("novedades_push", VERSION_NOVEDADES))) return;
    const filas: Array<{ p: string }> = await db.select({ p: pushSuscripciones.playerId }).from(pushSuscripciones);
    const quienes = Array.from(new Set<string>(filas.map((x) => x.p)));
    const n = NOVEDADES[0];
    await enviarA(quienes, { titulo: `Novedades en PokeArena`, cuerpo: textoPush(n), url: "/novedades", etiqueta: "novedades" }, `novedades:${n.version}`);
  } catch { /* sin push o sin migración: el aviso de la app sigue saliendo */ }
}
