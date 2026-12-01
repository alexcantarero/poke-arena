import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ciudadYPais,
  combinarEventosOficiales,
  convertirEventoOficial,
  esIdEventoOficial,
  eventosParaTorneo,
  idTorneoOficial,
  parseFechaRangoEs,
} from "../src/lib/eventosOficiales.ts";
import { EVENTOS_EUROPA_2027 } from "../src/data/eventos-europa.ts";

test("EL CASO DEL 30/11: con fecha de hoy, tocan Birmingham, el EUIC y Johannesburgo; Stuttgart ya pasó", () => {
  const ids = eventosParaTorneo(EVENTOS_EUROPA_2027, "2026-11-30").map((e) => e.id);
  assert.deepEqual(ids, ["eu-2027-birmingham", "eu-2027-euic", "me-2027-johannesburg"]);
  // Con una ventana más larga entran los de primavera y el NAIC.
  assert.ok(eventosParaTorneo(EVENTOS_EUROPA_2027, "2026-11-30", 200).some((e) => e.id === "eu-2027-praga"));
  assert.ok(eventosParaTorneo(EVENTOS_EUROPA_2027, "2026-11-30", 220).some((e) => e.id === "ic-2027-chicago"));
  // El de hoy cuenta.
  assert.deepEqual(eventosParaTorneo([{ id: "x", date: "2026-11-30", tournamentKind: "regional", title: "X" }], "2026-11-30").map((e) => e.id), ["x"]);
});

test("el EUIC 2027 ya está confirmado (19–21 de febrero) y los ids de torneo son fijos", () => {
  const euic = EVENTOS_EUROPA_2027.find((e) => e.id === "eu-2027-euic")!;
  assert.equal(euic.date, "2027-02-19");
  assert.equal(euic.confirmar, undefined);
  assert.equal(idTorneoOficial("eu-2027-euic"), "of-eu-2027-euic");
  assert.deepEqual(ciudadYPais("Londres, Reino Unido"), { ciudad: "Londres", pais: "Reino Unido" });
});

test("v0.142 · parseFechaRangoEs: entiende todos los formatos de fecha de championships.pokemon.com", () => {
  assert.deepEqual(parseFechaRangoEs("30 y 31 de enero", 2027), { date: "2027-01-30", endDate: "2027-01-31" });
  assert.deepEqual(parseFechaRangoEs("Del 19 al 21 de febrero", 2027), { date: "2027-02-19", endDate: "2027-02-21" });
  // Otoño de la temporada 2027 cae en 2026.
  assert.deepEqual(parseFechaRangoEs("31 de octubre y 1 de noviembre", 2027), { date: "2026-10-31", endDate: "2026-11-01" });
  assert.deepEqual(parseFechaRangoEs("Del 20 al 22 de noviembre", 2027), { date: "2026-11-20", endDate: "2026-11-22" });
  // Cruce de mes y un solo día.
  assert.deepEqual(parseFechaRangoEs("Del 27 de febrero al 1 de marzo", 2026), { date: "2026-02-27", endDate: "2026-03-01" });
  assert.deepEqual(parseFechaRangoEs("20-22 de marzo", 2026), { date: "2026-03-20", endDate: "2026-03-22" });
  assert.deepEqual(parseFechaRangoEs("26 de abril", 2026), { date: "2026-04-26" });
  // El Mundial de agosto va en su año natural.
  assert.deepEqual(parseFechaRangoEs("Del 28 al 30 de agosto", 2027, true), { date: "2027-08-28", endDate: "2027-08-30" });
  assert.equal(parseFechaRangoEs("Por confirmar", 2027), null);
});

test("v0.142 · filtro oficial: Europa y cercanos para Regionales/Especiales; TODOS los Internacionales y Mundiales", () => {
  const opts = { minTemporada: 2027, soloProximos: true };

  // Regional de Europa -> entra con su ID histórico.
  const birm = convertirEventoOficial({
    eventName_s: "Campeonato Regional Pokémon de Birmingham 2027",
    uRL_s: "/es-la/events/regionals/2027/birmingham",
    displayDateRange_s: "30 y 31 de enero",
    type_s: "regional",
    region_s: "europe",
    year_s: "2027",
    eventLocation_s: "Birmingham, UK",
  }, opts);
  assert.equal(birm?.id, "eu-2027-birmingham");
  assert.equal(birm?.tournamentKind, "regional");
  assert.equal(birm?.location, "Birmingham, Reino Unido");

  // Especial cercano (Oriente Medio y Sudáfrica) -> entra como special.
  const jnb = convertirEventoOficial({
    eventName_s: "Campeonato Especial Pokémon de Johannesburgo 2027",
    uRL_s: "/es-la/events/regionals/2027/johannesburg",
    displayDateRange_s: "27 y 28 de febrero",
    type_s: "regional",
    region_s: "middleeast",
    year_s: "2027",
    eventLocation_s: "Johannesburg, Sudáfrica",
  }, opts);
  assert.equal(jnb?.id, "me-2027-johannesburg");
  assert.equal(jnb?.tournamentKind, "special");
  assert.equal(jnb?.title, "Special Event de Johannesburgo");
  assert.equal(jnb?.location, "Johannesburgo, Sudáfrica");

  // Internacional de Norteamérica -> ENTRA aunque no sea Europa.
  const naic = convertirEventoOficial({
    eventName_s: "Campeonato Internacional Pokémon de Norteamérica 2027",
    uRL_s: "/es-la/events/internationals/2027/chicago",
    displayDateRange_s: "Del 18 al 20 de junio",
    type_s: "international",
    region_s: "northamerica",
    year_s: "2027",
    eventLocation_s: "Chicago, Illinois",
  }, opts);
  assert.equal(naic?.id, "ic-2027-chicago");
  assert.equal(naic?.tournamentKind, "international");
  assert.equal(naic?.title, "Internacional de Norteamérica (NAIC)");

  // Mundial -> ENTRA aunque no sea Europa.
  const worlds = convertirEventoOficial({
    eventName_s: "Campeonato Mundial Pokémon 2027",
    uRL_s: "/es-la/events/worlds/2027/san-francisco",
    displayDateRange_s: "Del 20 al 22 de agosto",
    type_s: "world",
    region_s: "northamerica",
    year_s: "2027",
    eventLocation_s: "San Francisco, CA",
  }, opts);
  assert.equal(worlds?.id, "wc-2027-san-francisco");
  assert.equal(worlds?.tournamentKind, "worlds");
  assert.equal(worlds?.date, "2027-08-20");

  // Regional de Norteamérica / Latam / Oceanía y torneos online -> NO entran.
  assert.equal(convertirEventoOficial({
    eventName_s: "Campeonato Regional Pokémon de Las Vegas 2027",
    uRL_s: "/es-la/events/regionals/2027/las-vegas",
    displayDateRange_s: "Del 4 al 6 de diciembre",
    type_s: "regional",
    region_s: "northamerica",
    year_s: "2027",
  }, opts), null);

  assert.equal(convertirEventoOficial({
    eventName_s: "Finales regionales de UCS",
    uRL_s: "/es-la/events/online/2026/ucs-regional-finals",
    displayDateRange_s: "26 de abril",
    type_s: "online",
    region_s: "virtual",
    year_s: "2026",
  }, opts), null);

  // Pasados de temporadas anteriores no entran cuando soloProximos = false.
  assert.equal(convertirEventoOficial({
    eventName_s: "Campeonato Internacional Pokémon de Europa 2026",
    uRL_s: "/es-la/events/internationals/2026/london",
    displayDateRange_s: "Del 13 al 15 de febrero",
    type_s: "international",
    region_s: "europe",
    year_s: "2026",
  }, { minTemporada: 2027, soloProximos: false }), null);
});

test("v0.142 · combinarEventosOficiales prioriza la web oficial y reconoce todos los prefijos oficiales", () => {
  const combinado = combinarEventosOficiales(
    [
      {
        id: "eu-2027-birmingham",
        title: "Regional de Birmingham",
        date: "2027-01-30",
        endDate: "2027-01-31",
        tournamentKind: "regional",
        location: "Birmingham, Reino Unido",
        url: "https://championships.pokemon.com/es-la/events/regionals/2027/birmingham",
      },
      {
        id: "eu-2027-madrid",
        title: "Regional de Madrid",
        date: "2027-03-13",
        endDate: "2027-03-14",
        tournamentKind: "regional",
        location: "Madrid, España",
      },
    ],
    EVENTOS_EUROPA_2027,
  );
  assert.equal(combinado.filter((e) => e.id === "eu-2027-birmingham").length, 1);
  assert.ok(combinado.some((e) => e.id === "eu-2027-madrid"));
  assert.ok(esIdEventoOficial("eu-2027-birmingham"));
  assert.ok(esIdEventoOficial("me-2027-johannesburg"));
  assert.ok(esIdEventoOficial("ic-2027-chicago"));
  assert.ok(esIdEventoOficial("wc-2027-san-francisco"));
  assert.equal(esIdEventoOficial("tp-1234"), false);
});
