/* =========================================================================
   v0.144 — PEGAR LAS RONDAS DESDE LIMITLESS LABS.

   Sin imports, para probarlo.

   La app NO entra en Labs (sus condiciones no permiten sacar datos de forma
   automática). Lo que se hace es lo que haría una persona: abres tu página
   de jugador del torneo en Labs, seleccionas la tabla de rondas, copias y
   pegas aquí. Al copiar desde el navegador, el portapapeles lleva también el
   HTML, y en él cada mazo es una imagen con el Pokémon en su texto
   alternativo (`<img alt="dragapult">`). De ahí salen, por ronda: el número,
   el resultado (W/L/T) y los Pokémon del mazo de enfrente. El nombre del
   rival se descarta: no se guarda nunca.

   Si solo llega texto (sin HTML), salen la ronda y el resultado, y el mazo se
   elige a mano.
   ========================================================================= */

export type RondaPegada = {
  ronda: number;
  r: "w" | "l" | "t" | null;
  bye: boolean;
  /** Pokémon del mazo del rival, como slugs («raging-bolt»). Vacío si no se ve. */
  slugs: string[];
};

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", apos: "'", nbsp: " " };

function textoDe(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTIDADES[e.toLowerCase()] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m))
    .replace(/\s+/g, " ")
    .trim();
}

/** Un texto alternativo de imagen como slug de Pokémon; null si no lo parece (banderas, iconos). */
export function slugDeAlt(alt: string): string | null {
  const s = alt.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[’'.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (s.length < 3 || /flag|bandera|icon|logo|avatar|country/.test(s)) return null;
  return s;
}

const RESULTADO: Record<string, "w" | "l" | "t"> = {
  w: "w", win: "w", won: "w", l: "l", loss: "l", lost: "l", t: "t", tie: "t", draw: "t", d: "t",
};

/** El resultado de una celda: «W», «L», «T» (o la palabra en inglés), sola. */
function resultadoDe(celda: string): "w" | "l" | "t" | null {
  const c = celda.trim().toLowerCase();
  return RESULTADO[c] ?? null;
}

function rondaDe(celda: string): number | null {
  const m = /^(?:r(?:ound|onda)?\s*)?(\d{1,2})$/i.exec(celda.trim());
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 30 ? n : null;
}

/**
 * v0.145 — Los Pokémon de las imágenes de un trozo de HTML. Si hay imágenes de
 * sprites (`…/pokemon/…png`), solo esas (fuera banderas y logos); si no, todas
 * las que tengan un texto alternativo con pinta de Pokémon.
 */
export function pokemonDeImgs(html: string): string[] {
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const alt = (tag: string) => /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const deSprite = imgs.filter((tag) => /\bsrc\s*=\s*["'][^"']*\/pokemon\//i.test(tag));
  const out: string[] = [];
  for (const tag of deSprite.length ? deSprite : imgs) {
    const m = alt(tag);
    const s = m ? slugDeAlt(m[1] ?? m[2] ?? "") : null;
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Desde el HTML del portapapeles: una ronda por fila de tabla con resultado. */
export function leerHtmlLabs(html: string): RondaPegada[] {
  const filas = html.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
  const out: RondaPegada[] = [];
  for (const fila of filas) {
    const celdas = (fila.match(/<t[dh]\b[\s\S]*?<\/t[dh]>/gi) ?? []).map(textoDe);
    if (!celdas.length) continue;
    const r = celdas.map(resultadoDe).find((x) => x != null) ?? null;
    const bye = celdas.some((c) => /^bye$/i.test(c));
    if (!r && !bye) continue; // cabeceras y filas que no son rondas
    const ronda = celdas.map(rondaDe).find((x) => x != null) ?? null;
    const slugs = pokemonDeImgs(fila);
    out.push({ ronda: ronda ?? 0, r: bye ? "w" : r, bye, slugs: bye ? [] : slugs });
  }
  return numerar(out);
}

/** Desde texto plano: líneas que empiezan por el número de ronda y acaban en W, L o T. */
export function leerTextoLabs(texto: string): RondaPegada[] {
  const out: RondaPegada[] = [];
  for (const linea of texto.replace(/\r/g, "").split("\n")) {
    const l = linea.trim();
    if (!l) continue;
    const partes = l.split(/\t+|\s{2,}/).map((x) => x.trim()).filter(Boolean);
    const ronda = rondaDe(partes[0] ?? "");
    const bye = /\bbye\b/i.test(l);
    const ultimo = /(?:^|\s)(W|L|T|Win|Loss|Tie|Draw)\s*$/i.exec(l);
    const r = ultimo ? resultadoDe(ultimo[1]) : null;
    if (ronda == null || (!r && !bye)) continue;
    out.push({ ronda, r: bye ? "w" : r, bye, slugs: [] });
  }
  return numerar(out);
}

/** Lo que se pegó: con HTML si lo hay (trae los mazos); si no sale nada, con el texto. */
export function leerPegadoLabs(html: string, texto: string): RondaPegada[] {
  const deHtml = html ? leerHtmlLabs(html) : [];
  return deHtml.length ? deHtml : leerTextoLabs(texto);
}

/** Las filas sin número toman el siguiente libre; luego, una por ronda (gana la última) y en orden. */
function numerar(rondas: RondaPegada[]): RondaPegada[] {
  let siguiente = 1;
  const porRonda = new Map<number, RondaPegada>();
  for (const r of rondas) {
    const n = r.ronda >= 1 ? r.ronda : siguiente;
    siguiente = n + 1;
    porRonda.set(n, { ...r, ronda: n });
  }
  return [...porRonda.values()].sort((a, b) => a.ronda - b.ronda);
}

/** Lo que va al servidor por cada ronda (el arquetipo ya elegido, o null). */
export type RondaParaGuardar = { ronda: number; r: "w" | "l" | "t"; bye: boolean; arq: string | null };

/** Lee y limpia la lista que manda el formulario. Como mucho 20 rondas. */
export function leerRondasParaGuardar(json: string): RondaParaGuardar[] {
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    const out: RondaParaGuardar[] = [];
    for (const x of v.slice(0, 20)) {
      if (!x || typeof x !== "object") continue;
      const o = x as Record<string, unknown>;
      const ronda = Number(o.ronda);
      const r = o.r === "w" || o.r === "l" || o.r === "t" ? o.r : null;
      if (!Number.isInteger(ronda) || ronda < 1 || ronda > 30 || !r) continue;
      if (out.some((y) => y.ronda === ronda)) continue;
      out.push({ ronda, r, bye: o.bye === true, arq: typeof o.arq === "string" && o.arq ? o.arq.slice(0, 80) : null });
    }
    return out.sort((a, b) => a.ronda - b.ronda);
  } catch {
    return [];
  }
}

/* =========================================================================
   v0.145 — LABS POR ENLACE: la app lee la página sola (ver `lib/labsDb.ts`).
   Aquí, lo que se saca del HTML. Rutas de Labs:
     https://labs.limitlesstcg.com/<evento>[/SR|/JR]/standings
     https://labs.limitlesstcg.com/<evento>[/SR|/JR]/player/<id>
   Sin división en la ruta = Masters.
   ========================================================================= */

export type EnlaceLabs = { evento: string; division: "" | "SR" | "JR"; jugador: string | null; base: string };

/** Entiende cualquier enlace de un evento de Labs; null si no lo es. */
export function enlaceLabs(url: string): EnlaceLabs | null {
  const m = /labs\.limitlesstcg\.com\/(\d{2,6})(?:\/(SR|JR))?(?:\/player\/(\d+))?/i.exec(url.trim());
  if (!m) return null;
  const division = (m[2]?.toUpperCase() ?? "") as "" | "SR" | "JR";
  const base = `https://labs.limitlesstcg.com/${m[1]}${division ? `/${division}` : ""}`;
  return { evento: m[1], division, jugador: m[3] ?? null, base };
}

export type JugadorLabs = {
  rondas: RondaPegada[];
  /** Los Pokémon de su mazo (cabecera de la página). */
  mazo: string[];
  puesto: number | null;
  record: { w: number; l: number; t: number } | null;
};

/** La página de un jugador: sus rondas, su mazo, su puesto y su récord. */
export function leerJugadorLabs(html: string): JugadorLabs {
  const i = html.search(/<table\b/i);
  const cabecera = i >= 0 ? html.slice(0, i) : "";
  const texto = textoDe(cabecera);
  const p = /(\d{1,4})\s*(?:st|nd|rd|th|º|\.º)?\s+place/i.exec(texto);
  const r = /\((\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\)/.exec(texto) ?? /\b(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\b/.exec(texto);
  return {
    rondas: i >= 0 ? leerHtmlLabs(html.slice(i)) : [],
    mazo: pokemonDeImgs(cabecera),
    puesto: p ? Number(p[1]) : null,
    record: r ? { w: Number(r[1]), l: Number(r[2]), t: Number(r[3]) } : null,
  };
}

export type FilaClasificacionLabs = {
  puesto: number; nombre: string; pais: string; id: string;
  record: { w: number; l: number; t: number } | null; mazo: string[];
};

/** La clasificación: una fila por jugador con enlace a su página. */
export function leerClasificacionLabs(html: string): FilaClasificacionLabs[] {
  const out: FilaClasificacionLabs[] = [];
  for (const fila of html.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []) {
    const enlace = /<a\b[^>]*href\s*=\s*["'][^"']*\/player\/(\d+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i.exec(fila);
    if (!enlace) continue;
    const celdas = (fila.match(/<t[dh]\b[\s\S]*?<\/t[dh]>/gi) ?? []).map(textoDe);
    const puesto = Number(celdas.find((c) => /^\d{1,4}$/.test(c)) ?? NaN);
    const rec = celdas.map((c) => /^(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})$/.exec(c)).find(Boolean);
    const bandera = /flags\/([A-Za-z]{2})\.png/.exec(fila) ?? /<img\b[^>]*\b(?:title|alt)\s*=\s*["']([A-Z]{2})["']/.exec(fila);
    out.push({
      puesto: Number.isFinite(puesto) ? puesto : out.length + 1,
      nombre: textoDe(enlace[2]),
      pais: bandera ? bandera[1].toUpperCase() : "",
      id: enlace[1],
      record: rec ? { w: Number(rec[1]), l: Number(rec[2]), t: Number(rec[3]) } : null,
      mazo: pokemonDeImgs(fila),
    });
  }
  return out;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").trim().split(/\s+/).filter(Boolean);

/**
 * ¿Quién de la clasificación es esta persona? Labs enseña «Nombre I.» (nombre e
 * inicial del primer apellido). Casa el nombre y la inicial; si hay varios,
 * se queda con los del país dado; si sigue habiendo más de uno, «ambiguo».
 */
export function casarJugadorLabs(oficial: string, filas: readonly FilaClasificacionLabs[], pais = "ES"): FilaClasificacionLabs | "ambiguo" | null {
  const o = norm(oficial);
  if (o.length < 2) return null;
  const candidatos = filas.filter((f) => {
    const n = norm(f.nombre);
    return n.length >= 2 && n[0] === o[0] && n[1][0] === o[1][0] && (n[1].length === 1 || n[1] === o[1]);
  });
  if (candidatos.length <= 1) return candidatos[0] ?? null;
  const delPais = candidatos.filter((f) => f.pais === pais);
  if (delPais.length === 1) return delPais[0];
  // Con el apellido entero (si Labs lo enseña) se desempata.
  const completos = candidatos.filter((f) => norm(f.nombre)[1] === o[1] && o[1].length > 1);
  return completos.length === 1 ? completos[0] : "ambiguo";
}
