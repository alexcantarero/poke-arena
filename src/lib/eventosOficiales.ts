/* =========================================================================
   v0.141 / v0.142 — LOS EVENTOS OFICIALES (Regionales y Especiales de Europa
   y cercanos + todos los Internacionales y Mundiales), AUTOMÁTICOS:
   recogidos desde `championships.pokemon.com` en el calendario Y como torneo
   en borrador para los próximos.

   Sin imports de servidor ni BD, para poder probar toda la lógica en tests.
   ========================================================================= */

export type EventoOficial = {
  /** Fijo y estable: es lo que hace que sincronizar dos veces no duplique. */
  id: string;
  title: string;
  /** ISO. Primer día. */
  date: string;
  /** ISO. Último día, si dura más de uno. */
  endDate?: string;
  /** Tipo de Play! Pokémon: decide el color en el calendario y los CP. */
  tournamentKind: "regional" | "international" | "special" | "worlds";
  location: string;
  url?: string;
  /** Las fuentes no coinciden en la fecha: se enseña un aviso. */
  confirmar?: boolean;
};

export type EventoOficialMin = { id: string; date: string; tournamentKind: string; title: string };

/** Estructura de cada fila en `https://championships.pokemon.com/api/events.json?locale=es-la`. */
export type ChampionshipsApiItem = {
  eventName_s?: string | null;
  uRL_s?: string | null;
  displayDateRange_s?: string | null;
  type_s?: string | null;
  region_s?: string | null;
  year_s?: string | null;
  eventLocation_s?: string | null;
};

const BASE_OFICIAL = "https://championships.pokemon.com";

/** Regiones de Regionales/Especiales incluidas: Europa y cercanos (EMEA: Oriente Medio y Sudáfrica). */
export const REGIONES_REGIONAL_INCLUIDAS = new Set(["europe", "middleeast"]);

/**
 * IDs históricos de la v0.114–v0.141 para no duplicar las filas que ya existen
 * en la base de datos al sincronizar desde `championships.pokemon.com`.
 */
const IDS_LEGADO_POR_RUTA: Record<string, string> = {
  "regionals/2027/frankfurt": "eu-2027-frankfurt",
  "regionals/2027/nice": "eu-2027-nice",
  "regionals/2027/gdansk": "eu-2027-gdansk",
  "regionals/2027/stuttgart": "eu-2027-stuttgart",
  "regionals/2027/birmingham": "eu-2027-birmingham",
  "internationals/2027/london": "eu-2027-euic",
  "regionals/2027/lisbon": "eu-2027-lisboa",
  "regionals/2027/prague": "eu-2027-praga",
  "regionals/2027/utrecht": "eu-2027-utrecht",
  "regionals/2027/bologna": "eu-2027-bolonia",
};

const MESES_ES: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

const SIGLA_IC: Record<string, string> = {
  europa: "EUIC",
  europe: "EUIC",
  norteamerica: "NAIC",
  "north america": "NAIC",
  latinoamerica: "LAIC",
  "latin america": "LAIC",
  oceania: "OCIC",
};

const TRADUCCION_UBICACION: Array<[RegExp, string]> = [
  [/,\s*UK$/i, ", Reino Unido"],
  [/,\s*United Kingdom$/i, ", Reino Unido"],
  [/,\s*Germany$/i, ", Alemania"],
  [/,\s*France$/i, ", Francia"],
  [/,\s*Poland$/i, ", Polonia"],
  [/,\s*Czechia$/i, ", Chequia"],
  [/,\s*Czech Republic$/i, ", Chequia"],
  [/,\s*Netherlands$/i, ", Países Bajos"],
  [/,\s*Italy$/i, ", Italia"],
  [/,\s*Spain$/i, ", España"],
  [/,\s*Portugal$/i, ", Portugal"],
  [/,\s*Austria$/i, ", Austria"],
  [/,\s*Sweden$/i, ", Suecia"],
  [/,\s*Switzerland$/i, ", Suiza"],
  [/,\s*Belgium$/i, ", Bélgica"],
  [/,\s*Brazil$/i, ", Brasil"],
  [/,\s*South Africa$/i, ", Sudáfrica"],
  [/,\s*Australia$/i, ", Australia"],
  [/^London,/i, "Londres,"],
  [/^Lisbon,/i, "Lisboa,"],
  [/^Prague,/i, "Praga,"],
  [/^Bologna,/i, "Bolonia,"],
  [/^Nice,/i, "Niza,"],
  [/^Gdańsk,/i, "Gdansk,"],
  [/^Johannesburg,/i, "Johannesburgo,"],
];

const pad2 = (n: number) => String(n).padStart(2, "0");

function norm(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

/** Extrae `(tipoRuta, temporada, slug)` de `/es-la/events/regionals/2027/birmingham`. */
export function claveRutaOficial(urlRaw: string | null | undefined): {
  clave: string;
  grupo: string;
  temporada: number | null;
  slug: string;
} | null {
  if (!urlRaw) return null;
  const m = urlRaw.match(/\/events\/(regionals|internationals|worlds)\/(\d{4})\/([a-z0-9-]+)\/?/i);
  if (!m) return null;
  const grupo = m[1].toLowerCase();
  const temporada = Number(m[2]);
  const slug = m[3].toLowerCase();
  return { clave: `${grupo}/${temporada}/${slug}`, grupo, temporada, slug };
}

/** Año natural para un mes dentro de la temporada `temporada` (Play! Pokémon: jul–dic = año anterior). */
function anioDeMesEnTemporada(mes: number, temporada: number, esMundial: boolean): number {
  if (esMundial) return temporada;
  return mes >= 7 ? temporada - 1 : temporada;
}

/**
 * Parsea rangos de fechas en español de `championships.pokemon.com`:
 * - `"30 y 31 de enero"`
 * - `"Del 19 al 21 de febrero"`
 * - `"31 de octubre y 1 de noviembre"`
 * - `"Del 27 de febrero al 1 de marzo"`
 * - `"20-22 de marzo"`
 * - `"26 de abril"`
 */
export function parseFechaRangoEs(
  texto: string | null | undefined,
  temporada: number,
  esMundial = false,
): { date: string; endDate?: string } | null {
  if (!texto || !Number.isFinite(temporada)) return null;
  const limpio = texto.trim().toLowerCase().replace(/\s+/g, " ");

  // 1) Dos meses distintos: "31 de octubre y 1 de noviembre" / "del 27 de febrero al 1 de marzo"
  const mDosMeses = limpio.match(
    /^(?:del\s+)?(\d{1,2})\s+de\s+([a-záéíóúü]+)\s*(?:al|y|–|-)\s*(\d{1,2})\s+de\s+([a-záéíóúü]+)$/,
  );
  if (mDosMeses) {
    const d1 = Number(mDosMeses[1]), mes1 = MESES_ES[mDosMeses[2]];
    const d2 = Number(mDosMeses[3]), mes2 = MESES_ES[mDosMeses[4]];
    if (!mes1 || !mes2 || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) return null;
    const y1 = anioDeMesEnTemporada(mes1, temporada, esMundial);
    const y2 = anioDeMesEnTemporada(mes2, temporada, esMundial);
    return {
      date: `${y1}-${pad2(mes1)}-${pad2(d1)}`,
      endDate: `${y2}-${pad2(mes2)}-${pad2(d2)}`,
    };
  }

  // 2) Rango en el mismo mes: "30 y 31 de enero" / "del 19 al 21 de febrero" / "20-22 de marzo"
  const mMismoMes = limpio.match(
    /^(?:del\s+)?(\d{1,2})\s*(?:al|y|–|-)\s*(\d{1,2})\s+de\s+([a-záéíóúü]+)$/,
  );
  if (mMismoMes) {
    const d1 = Number(mMismoMes[1]), d2 = Number(mMismoMes[2]), mes = MESES_ES[mMismoMes[3]];
    if (!mes || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) return null;
    const y = anioDeMesEnTemporada(mes, temporada, esMundial);
    const date = `${y}-${pad2(mes)}-${pad2(d1)}`;
    const endDate = `${y}-${pad2(mes)}-${pad2(d2)}`;
    return d1 === d2 ? { date } : { date, endDate };
  }

  // 3) Día único: "26 de abril"
  const mUnDia = limpio.match(/^(\d{1,2})\s+de\s+([a-záéíóúü]+)$/);
  if (mUnDia) {
    const d = Number(mUnDia[1]), mes = MESES_ES[mUnDia[2]];
    if (!mes || d < 1 || d > 31) return null;
    const y = anioDeMesEnTemporada(mes, temporada, esMundial);
    return { date: `${y}-${pad2(mes)}-${pad2(d)}` };
  }

  return null;
}

/** Decide si un evento oficial entra según el criterio: Europa y cercanos para Regionales/Especiales, y TODOS los Internacionales y Mundiales. */
export function esEventoIncluido(
  item: ChampionshipsApiItem,
  { minTemporada, soloProximos = false }: { minTemporada: number; soloProximos?: boolean },
): boolean {
  const tipo = (item.type_s ?? "").toLowerCase();
  if (tipo !== "regional" && tipo !== "international" && tipo !== "world") return false;

  const ruta = claveRutaOficial(item.uRL_s);
  const temporada = ruta?.temporada ?? (item.year_s ? Number(item.year_s) : NaN);
  if (!soloProximos && Number.isFinite(temporada) && temporada < minTemporada) return false;
  // Un Mundial de agosto del año N-1 (ej. Mundial 2026) no pertenece a la temporada >= 2027 si ya pasó.
  if (!soloProximos && tipo === "world" && Number.isFinite(temporada) && temporada < minTemporada) return false;

  if (tipo === "international" || tipo === "world") return true;
  const region = (item.region_s ?? "").toLowerCase();
  return REGIONES_REGIONAL_INCLUIDAS.has(region);
}

function tipoTorneo(item: ChampionshipsApiItem): EventoOficial["tournamentKind"] {
  const tipo = (item.type_s ?? "").toLowerCase();
  if (tipo === "world") return "worlds";
  if (tipo === "international") return "international";
  const nombre = norm(item.eventName_s ?? "");
  return /\b(especial|special)\b/.test(nombre) ? "special" : "regional";
}

function tituloLimpio(item: ChampionshipsApiItem, kind: EventoOficial["tournamentKind"], temporada: number): string {
  const raw = (item.eventName_s ?? "").trim();
  if (!raw) return "Evento oficial";
  if (kind === "worlds") {
    return `Mundial ${temporada}`;
  }
  if (kind === "international") {
    const m = raw.match(/Internacional\s+Pokémon\s+de\s+(.+?)(?:\s+\d{4})?$/i)
      ?? raw.match(/(.+?)\s+International\s+Championships/i);
    const zona = (m?.[1] ?? raw).trim();
    const sigla = SIGLA_IC[norm(zona)];
    return sigla ? `Internacional de ${zona} (${sigla})` : `Internacional de ${zona}`;
  }
  const prefijo = kind === "special" ? "Special Event de" : "Regional de";
  const m = raw.match(/(?:Regional|Especial|Special)\s+Pokémon\s+de\s+(.+?)(?:\s+\d{4})?$/i)
    ?? raw.match(/\d{4}\s+(.+?)\s+Pokémon\s+(?:Regional|Special)/i);
  const ciudad = (m?.[1] ?? raw)
    .replace(/^Fráncfort$/i, "Frankfurt")
    .trim();
  return `${prefijo} ${ciudad}`;
}

function ubicacionLimpia(raw: string | null | undefined, titulo: string): string {
  let loc = (raw ?? "").trim();
  if (!loc) return titulo.replace(/^(Regional|Special Event|Internacional) de /, "").trim();
  for (const [patron, reemplazo] of TRADUCCION_UBICACION) {
    loc = loc.replace(patron, reemplazo);
  }
  return loc;
}

function idOficialDeItem(
  item: ChampionshipsApiItem,
  temporada: number,
  ruta: ReturnType<typeof claveRutaOficial>,
): string {
  if (ruta && IDS_LEGADO_POR_RUTA[ruta.clave]) return IDS_LEGADO_POR_RUTA[ruta.clave];
  const slug = ruta?.slug
    ?? norm(item.eventName_s ?? "evento").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const tipo = (item.type_s ?? "").toLowerCase();
  if (tipo === "world") return `wc-${temporada}-${slug}`;
  if (tipo === "international") return `ic-${temporada}-${slug}`;
  const region = (item.region_s ?? "").toLowerCase();
  const pref = region === "middleeast" ? "me" : region === "europe" ? "eu" : region.slice(0, 2) || "of";
  return `${pref}-${temporada}-${slug}`;
}

/** Convierte una fila de la API de `championships.pokemon.com` en `EventoOficial`, o `null` si no aplica o le falta fecha. */
export function convertirEventoOficial(
  item: ChampionshipsApiItem,
  opciones: { minTemporada: number; soloProximos?: boolean },
): EventoOficial | null {
  if (!esEventoIncluido(item, opciones)) return null;
  const ruta = claveRutaOficial(item.uRL_s);
  const temporada = ruta?.temporada ?? (item.year_s ? Number(item.year_s) : NaN);
  if (!Number.isFinite(temporada)) return null;

  const kind = tipoTorneo(item);
  const fechas = parseFechaRangoEs(item.displayDateRange_s, temporada, kind === "worlds");
  if (!fechas) return null;

  const id = idOficialDeItem(item, temporada, ruta);
  const title = tituloLimpio(item, kind, temporada);
  const location = ubicacionLimpia(item.eventLocation_s, title);
  const url = item.uRL_s
    ? (item.uRL_s.startsWith("http") ? item.uRL_s : `${BASE_OFICIAL}${item.uRL_s}`)
    : undefined;

  return {
    id,
    title,
    date: fechas.date,
    ...(fechas.endDate ? { endDate: fechas.endDate } : {}),
    tournamentKind: kind,
    location,
    ...(url ? { url } : {}),
  };
}

/**
 * Une los eventos recogidos de la web oficial con la lista de respaldo local.
 * Los remotos mandan si comparten `id` o `(fecha + tipo)`.
 */
export function combinarEventosOficiales(
  remotos: readonly EventoOficial[],
  respaldo: readonly EventoOficial[],
): EventoOficial[] {
  const porId = new Map<string, EventoOficial>();
  const claveFechaTipo = (e: EventoOficial) => `${e.date}|${e.tournamentKind}`;
  const clavesRemotas = new Set(remotos.map(claveFechaTipo));

  for (const e of respaldo) {
    if (!clavesRemotas.has(claveFechaTipo(e))) porId.set(e.id, e);
  }
  for (const e of remotos) {
    porId.set(e.id, e);
  }
  return [...porId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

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

/** Dice si un id de evento pertenece al circuito oficial (Europa, cercanos, Internacionales o Mundiales). */
export const esIdEventoOficial = (id: string) => /^(eu|me|ic|wc)-\d{4}-/.test(id);
