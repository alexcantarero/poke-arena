import { test } from "node:test";
import assert from "node:assert/strict";
import { ciudadYPais, eventosParaTorneo, idTorneoOficial } from "../src/lib/eventosOficiales.ts";
import { EVENTOS_EUROPA_2027 } from "../src/data/eventos-europa.ts";

test("EL CASO DEL 30/11: con fecha de hoy, tocan Birmingham y el EUIC; Stuttgart ya pasó", () => {
  const ids = eventosParaTorneo(EVENTOS_EUROPA_2027, "2026-11-30").map((e) => e.id);
  assert.deepEqual(ids, ["eu-2027-birmingham", "eu-2027-euic"]);
  // Con una ventana más larga entran los de primavera.
  assert.ok(eventosParaTorneo(EVENTOS_EUROPA_2027, "2026-11-30", 200).some((e) => e.id === "eu-2027-praga"));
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
