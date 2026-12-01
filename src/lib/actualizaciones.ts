/* =========================================================================
   v0.141 — ACTUALIZACIONES: qué trae cada actualización, para avisar a la gente.

   Sin imports, para probarlo. Con cada versión que cambie algo que se nota, se
   añade una entrada ARRIBA. Al desplegar:
     · a quien tenga las notificaciones activadas le llega un push con el
       título (una vez por versión: `lib/novedadesDb.ts`);
     · en la app sale el aviso «Novedades» hasta que abre `/novedades`.
   Solo lo que importa a quien usa la app; los arreglos internos, no.
   ========================================================================= */

export type Novedad = { version: string; fecha: string; titulo: string; puntos: string[] };

export const NOVEDADES: Novedad[] = [
  {
    version: "0.142",
    fecha: "2026-12-01",
    titulo: "Eventos oficiales directos de Play! Pokémon",
    puntos: [
      "Regionales y Special Events de Europa y cercanos (Oriente Medio y Sudáfrica), más TODOS los Internacionales y Mundiales, recogidos automáticamente desde championships.pokemon.com.",
      "El cron nocturno y el botón del Calendario actualizan fechas, enlaces y torneos en borrador sin duplicar los que ya existían.",
    ],
  },
  {
    version: "0.141",
    fecha: "2026-11-30",
    titulo: "Notificaciones, la app en el móvil y la liga que funciona sola",
    puntos: [
      "Instala PokeArena en el móvil (Ajustes → La app en el móvil) y activa las notificaciones: «mañana es la Cup», «ronda 4: apunta tu resultado», tu partida de liga y los resultados por confirmar.",
      "La liga se empareja sola cuando acaba cada jornada, y el rival confirma el resultado que apuntas desde Avisos.",
      "Modo torneo: apunta cada ronda en tres toques, también sin cobertura; con premios, mulligans y por qué perdiste, si quieres más detalle.",
      "Preparación de torneo: qué te vas a cruzar y cómo te va contra cada mazo. Y la imagen para compartir de cada torneo y de tu temporada.",
      "Tus rivales: cómo te va contra cada uno del grupo y qué juega últimamente (solo lo ves tú).",
      "Herramientas → Premios: simulador para practicar el prize check, con cronómetro.",
      "Mazos: versiones de cada arquetipo comparadas, dificultad votada por todos y sesiones del PTCG Live ponderadas por tu ladder (o pegando el registro de batalla del juego).",
      "Los torneos online de Limitless entran solos con todas sus rondas, y los Regionales e Internacionales de Europa aparecen solos en el calendario y en Torneos.",
    ],
  },
];

export const VERSION_NOVEDADES = NOVEDADES[0]?.version ?? "";

/** ¿Hay novedades sin ver? `vista` es la última versión que abrió (cookie). */
export function hayNovedades(vista: string | null | undefined): boolean {
  return Boolean(VERSION_NOVEDADES) && vista !== VERSION_NOVEDADES;
}

/** El cuerpo del push: el título y el primer punto, recortado. */
export function textoPush(n: Novedad): string {
  const t = `${n.titulo}. ${n.puntos[0] ?? ""}`;
  return t.length > 180 ? `${t.slice(0, 177)}…` : t;
}
