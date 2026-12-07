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
    version: "0.145.1",
    fecha: "2026-12-07",
    titulo: "CP oficiales: importación y comparación completas",
    puntos: [
      "La clasificación oficial importada se guarda por jugador y temporada, y se compara con los CP calculados por PokeArena.",
      "La aplicación ya incluye la tabla que faltaba y avisa cuando la cifra oficial y la calculada no coinciden.",
    ],
  },
  {
    version: "0.145",
    fecha: "2026-12-02",
    titulo: "Los Regionales se importan solos desde Limitless Labs",
    puntos: [
      "En la ficha de un Regional, pega el enlace del evento en Labs: puesto, récord, mazo y todas las rondas de los del grupo que fuisteis, de golpe.",
      "Para que te encuentre, pon tu nombre de Play! Pokémon en tu perfil y marca «Iré» en el torneo. Si no, pega el enlace de tu página de jugador.",
      "Pegar rondas desde Labs, apuntar la ronda de un compañero, tu mazo ya elegido y los botones Gané / Perdí en la notificación (v0.144).",
    ],
  },
  {
    version: "0.144",
    fecha: "2026-12-02",
    titulo: "Apuntar torneos mucho más rápido",
    puntos: [
      "Pega tu tabla de rondas de Limitless Labs en el torneo y se apuntan todas de golpe, con el mazo de cada rival.",
      "Apúntale la ronda a un compañero que esté en el mismo torneo: a él le llega un aviso para confirmarla.",
      "Tu mazo del último torneo sale ya elegido, y los mazos rivales más vistos están a un toque.",
      "En la notificación «Ronda N: apunta tu resultado», los botones Gané / Perdí / Empate te dejan el resultado marcado.",
    ],
  },
  {
    version: "0.143",
    fecha: "2026-12-02",
    titulo: "Tus partidas del Live en la matriz, informe del grupo y forma de la semana",
    puntos: [
      "Al pegar registros del PTCG Live, cada partida entra en la matriz de emparejamientos con el mazo del rival (puedes corregirlo). Del rival solo se guarda su mazo.",
      "Tras un Regional, el informe de todo el grupo en una imagen: récords, mazos, cruces, mejor cruce y bestia negra. Sale solo en Discord y se puede compartir desde el torneo.",
      "Cada lunes, el ranking de quién ha subido más de Forma esta semana, en Discord y en una notificación con tu cambio.",
    ],
  },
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
