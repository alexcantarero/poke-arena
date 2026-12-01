/* =========================================================================
   v0.141 — LOS EVENTOS OFICIALES (Regionales, Specials, Internacional),
   AUTOMÁTICOS: en el calendario Y como torneo, sin pulsar nada.

   Sin imports, para probarlo. Hasta ahora la lista de `data/eventos-europa.ts`
   solo entraba en el calendario, y solo si alguien pulsaba «Importar eventos
   de Europa» en Ajustes; los torneos había que crearlos a mano (de ahí que
   «no se han auto creado los regionales»). Ahora el cron, cada noche:
     · pone cada evento de la lista en el calendario (lo actualiza si cambió);
     · y, para los que caen en los próximos `ventana` días, crea su TORNEO en
       borrador (id fijo `of-<evento>`, así nunca se duplica), enlazado con su
       evento, para poder decir «iré», prepararlo y apuntar rondas.
   Si ya había un torneo igual (creado a mano o pegado), se enlaza ese.
   ========================================================================= */

export type EventoOficialMin = { id: string; date: string; tournamentKind: string; title: string };

/** Los eventos de la lista que tienen que tener ya su torneo: los que aún no han pasado y caen en la ventana. */
export function eventosParaTorneo<T extends EventoOficialMin>(lista: readonly T[], hoy: string, ventana = 120): T[] {
  const hasta = new Date(Date.parse(`${hoy}T12:00:00Z`) + ventana * 86_400_000).toISOString().slice(0, 10);
  return lista.filter((e) => e.date >= hoy && e.date <= hasta);
}

export const idTorneoOficial = (eventoId: string) => `of-${eventoId}`;

/** «Frankfurt, Alemania» → ciudad «Frankfurt», país «Alemania». */
export function ciudadYPais(location: string): { ciudad: string; pais: string } {
  const [ciudad, ...resto] = location.split(",").map((s) => s.trim());
  return { ciudad: ciudad ?? "", pais: resto.join(", ") };
}
