import { test } from "node:test";
import assert from "node:assert/strict";
import { crucesLive, leerImportadas, liveAplica, partidasNuevas, type FiltroLive, type PartidaLiveGuardada } from "../src/lib/livePartidas.ts";
import { claveSemana, diasAntes, eloEn, embedFormaSemanal, rankingSemanal, textoPushForma } from "../src/lib/formaSemanal.ts";
import { embedInformeGrupo, informeGrupo, tocaInforme, type JugadorEvento } from "../src/lib/informeGrupo.ts";
import { huellaDe, leerRegistros } from "../src/lib/registroLive.ts";

const F: FiltroLive = { scope: "all", from: "", to: "", playerId: "", archetypeId: "", format: "", tournamentKind: "", competitionKind: "", tournamentId: "", competitionId: "", round: null };

test("huella: mismo texto, misma huella; distinto, distinta", () => {
  assert.equal(huellaDe("abc"), huellaDe("abc"));
  assert.notEqual(huellaDe("abc"), huellaDe("abd"));
  assert.match(huellaDe(""), /^[0-9a-f]{16}$/);
  const reg = "Setup\nA drew 7 cards for the opening hand.\nB drew 7 cards for the opening hand.\nA wins.";
  assert.equal(leerRegistros(reg)[0].huella, leerRegistros(reg)[0].huella);
});

test("partidasNuevas: fuera repetidas (en base y en el pegado) y basura", () => {
  const h1 = "0123456789abcdef", h2 = "fedcba9876543210";
  const r = partidasNuevas([
    { r: "w", rival: "arq1", empece: true, h: h1 },
    { r: "w", rival: "arq1", empece: true, h: h1 },
    { r: "l", rival: " ", empece: null, h: h2 },
    { r: "x" as "w", rival: null, empece: null, h: "aaaaaaaabbbbbbbb" },
    { r: "l", rival: null, empece: null, h: "no-hex" },
  ], new Set());
  assert.equal(r.length, 2);
  assert.equal(r[1].rival, null);
  assert.equal(partidasNuevas([{ r: "w", rival: null, empece: null, h: h1 }], new Set([h1])).length, 0);
  assert.deepEqual(leerImportadas("no es json"), []);
  assert.equal(leerImportadas(JSON.stringify([{ r: "w" }])).length, 1);
});

test("crucesLive: respeta filtros y solo con rival", () => {
  const p: PartidaLiveGuardada[] = [
    { playerId: "p1", fecha: "2026-11-10", archetypeId: "A", rivalArchetypeId: "B", resultado: "w", empece: true, rango: 1500 },
    { playerId: "p2", fecha: "2026-11-20", archetypeId: "A", rivalArchetypeId: null, resultado: "l", empece: null, rango: null },
    { playerId: "p2", fecha: "2026-11-25", archetypeId: "C", rivalArchetypeId: "A", resultado: "l", empece: false, rango: null },
  ];
  assert.equal(crucesLive(p, F).length, 2);
  assert.equal(crucesLive(p, { ...F, playerId: "p1" }).length, 1);
  assert.equal(crucesLive(p, { ...F, from: "2026-11-15" }).length, 1);
  assert.equal(crucesLive(p, { ...F, archetypeId: "B" }).length, 1);
  assert.equal(crucesLive(p, { ...F, tournamentId: "t1" }).length, 0);
  assert.equal(liveAplica({ ...F, scope: "league" }), false);
  assert.equal(liveAplica({ ...F, scope: "online", format: "standard" }), true);
  assert.equal(liveAplica({ ...F, format: "expanded" }), false);
});

test("forma semanal: Elo de un día y ranking por subida", () => {
  assert.equal(diasAntes("2026-12-07", 7), "2026-11-30");
  assert.equal(claveSemana("2026-12-07"), "forma:2026-12-07");
  const h = [{ date: "", value: 1500 }, { date: "2026-11-25", value: 1520 }, { date: "2026-12-03", value: 1560 }];
  assert.equal(eloEn(h, "2026-11-20"), 1500);
  assert.equal(eloEn(h, "2026-11-30"), 1520);
  assert.equal(eloEn(h, "2026-12-07"), 1560);
  const forma = (elo: number, fechas: string[], _hoy: string, rango: number | null) => elo + fechas.length + (rango ?? 0) / 100;
  const filas = rankingSemanal([
    { id: "a", nombre: "Ana", historial: h, actividad: ["2026-11-25", "2026-12-03"], rangoAhora: null, rangoAntes: null },
    { id: "b", nombre: "Bea", historial: [{ date: "", value: 1500 }], actividad: [], rangoAhora: 1700, rangoAntes: 1500 },
    { id: "c", nombre: "Carl", historial: [{ date: "", value: 1500 }], actividad: [], rangoAhora: null, rangoAntes: null },
  ], "2026-12-07", forma);
  assert.deepEqual(filas.map((f) => [f.id, f.delta, f.partidas]), [["a", 41, 1], ["b", 2, 0]]);
  const e = embedFormaSemanal(filas, "2026-12-07", "https://x");
  assert.ok(e && e.description.includes("Ana") && e.description.includes("+41"));
  assert.equal(embedFormaSemanal([], "2026-12-07", "https://x"), null);
  assert.match(textoPushForma(filas, "a")!.cuerpo, /más ha subido/);
  assert.match(textoPushForma(filas, "b")!.cuerpo, /2\.º de 2/);
  assert.match(textoPushForma(filas, "z")!.cuerpo, /no te has movido/);
});

test("informe del grupo: récords, cruces y destacados", () => {
  const j = (id: string, puesto: number | null, rondas: Array<["w" | "l" | "t", string | null]>, extra: Partial<JugadorEvento> = {}): JugadorEvento => ({
    id, nombre: id.toUpperCase(), mazo: "Dragapult", puesto, record: null, drop: false, diaDos: null, cp: 0,
    rondas: rondas.map(([r, rival]) => ({ r, rival })), ...extra,
  });
  const inf = informeGrupo([
    j("b", null, [["l", "Gardevoir"], ["w", "Raging Bolt"], ["l", "Gardevoir"]]),
    j("a", 12, [["w", "Raging Bolt"], ["w", "Raging Bolt"], ["w", "BYE"], ["w", "Gholdengo"], ["l", "Gardevoir"]], { diaDos: true }),
    j("c", null, []),
  ]);
  assert.deepEqual(inf.jugadores.map((x) => x.id), ["a", "b"]);
  assert.deepEqual([inf.total.w, inf.total.l], [5, 3]);
  assert.equal(inf.cruces[0].rival, "Raging Bolt");
  assert.equal(inf.destacados.cruceEstrella?.rival, "Raging Bolt");
  assert.equal(inf.destacados.bestiaNegra?.rival, "Gardevoir");
  assert.deepEqual(inf.destacados.racha, { nombre: "A", n: 4 });
  assert.deepEqual(inf.destacados.diaDos, ["A"]);
  assert.deepEqual(inf.mazos, [{ mazo: "Dragapult", n: 2 }]);
  // El récord apuntado manda sobre las rondas.
  assert.equal(informeGrupo([j("d", 3, [["w", null]], { record: { w: 6, l: 2, t: 1 } })]).jugadores[0].puntos, 19);
  const e = embedInformeGrupo({ id: "t1", nombre: "Regional X", fecha: "2026-11-29", jugadores: 900 }, inf, "https://x", "attachment://i.png");
  assert.ok(e.description.includes("**12.º** **A** 4-1") && e.image?.url === "attachment://i.png");
});

test("tocaInforme: eventos grandes, de 2 a 7 días después", () => {
  const t = { kind: "regional", date: "2026-11-28", endDate: "2026-11-29" };
  assert.equal(tocaInforme(t, "2026-11-30", 2), false);
  assert.equal(tocaInforme(t, "2026-12-01", 2), true);
  assert.equal(tocaInforme(t, "2026-12-06", 2), true);
  assert.equal(tocaInforme(t, "2026-12-07", 2), false);
  assert.equal(tocaInforme({ ...t, kind: "league_cup" }, "2026-12-01", 2), false);
  assert.equal(tocaInforme(t, "2026-12-01", 0), false);
});

test("matriz: los cruces del Live cuentan en las dos direcciones", async () => {
  const { matchupMatrix } = await import("../src/lib/stats.ts");
  const m = matchupMatrix([], new Map(), 1, undefined, (id) => id, [{ a: "A", b: "B", r: "w" }, { a: "A", b: "B", r: "l" }, { a: "A", b: "B", r: "w" }]);
  assert.deepEqual(m.ids.sort(), ["A", "B"]);
  assert.equal(m.cell("A", "B")?.wins, 2);
  assert.equal(m.cell("B", "A")?.wins, 1);
});
