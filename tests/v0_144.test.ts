import { test } from "node:test";
import assert from "node:assert/strict";
import { leerHtmlLabs, leerPegadoLabs, leerRondasParaGuardar, leerTextoLabs, slugDeAlt } from "../src/lib/pegarLabs.ts";
import { puedeApuntarPorOtro, textoRondaPorOtro } from "../src/lib/rondaPorOtro.ts";
import { avisosDe } from "../src/lib/avisos.ts";
import { adivinarArquetipo } from "../src/lib/registroLive.ts";

const HTML = `<table><thead><tr><th>Round</th><th>Opponent</th><th>Deck</th><th>Result</th></tr></thead><tbody>
<tr><td>1</td><td><img alt="ES" src="f.png"> Juan P&eacute;rez</td><td><img class="pokemon" alt="dragapult"><img class="pokemon" alt="dusknoir"></td><td>W</td></tr>
<tr><td>2</td><td>Ana &amp; Co</td><td><img alt='raging-bolt'><img alt="ogerpon"></td><td>L</td></tr>
<tr><td>3</td><td>BYE</td><td></td><td></td></tr>
<tr><td>4</td><td>Pepe</td><td><img alt="Gardevoir"></td><td>T</td></tr>
</tbody></table>`;

test("Labs: del HTML copiado salen ronda, resultado y Pokémon del rival", () => {
  const r = leerHtmlLabs(HTML);
  assert.deepEqual(r.map((x) => [x.ronda, x.r, x.bye, x.slugs]), [
    [1, "w", false, ["dragapult", "dusknoir"]],
    [2, "l", false, ["raging-bolt", "ogerpon"]],
    [3, "w", true, []],
    [4, "t", false, ["gardevoir"]],
  ]);
  // El nombre del rival no sale por ningún lado.
  assert.ok(!JSON.stringify(r).includes("Juan"));
});

test("Labs: los Pokémon casan con el catálogo de arquetipos", () => {
  const cat = [
    { id: "a1", name: "Dragapult Dusknoir", main: "dragapult", secondary: "dusknoir" },
    { id: "a2", name: "Dragapult Pidgeot", main: "dragapult", secondary: "pidgeot" },
    { id: "a3", name: "Raging Bolt Ogerpon", main: "raging-bolt", secondary: "ogerpon" },
  ];
  const r = leerHtmlLabs(HTML);
  assert.equal(adivinarArquetipo(r[0].slugs, cat, (s) => s)?.id, "a1");
  assert.equal(adivinarArquetipo(r[1].slugs, cat, (s) => s)?.id, "a3");
});

test("Labs: texto plano y filas sin número", () => {
  assert.deepEqual(leerTextoLabs("Round\tOpponent\tResult\n1\tJuan\tW\n2\tAna\tLoss\n3\tBYE\n"), [
    { ronda: 1, r: "w", bye: false, slugs: [] }, { ronda: 2, r: "l", bye: false, slugs: [] }, { ronda: 3, r: "w", bye: true, slugs: [] },
  ]);
  const sinNumero = leerHtmlLabs("<tr><td>Rival</td><td>W</td></tr><tr><td>Otro</td><td>L</td></tr>");
  assert.deepEqual(sinNumero.map((x) => x.ronda), [1, 2]);
  assert.deepEqual(leerPegadoLabs("", "no es nada"), []);
  assert.equal(leerPegadoLabs("<p>hola</p>", "1  Juan  W").length, 1); // sin filas en el HTML: el texto
  assert.equal(slugDeAlt("ES"), null);
  assert.equal(slugDeAlt("Flag of Spain"), null);
  assert.equal(slugDeAlt("Farfetch’d"), "farfetchd");
});

test("rondas para guardar: limpia y ordena", () => {
  const r = leerRondasParaGuardar(JSON.stringify([
    { ronda: 2, r: "l", arq: "x" }, { ronda: 1, r: "w", bye: true }, { ronda: 2, r: "w" }, { ronda: 40, r: "w" }, { ronda: 3, r: "?" }, "basura",
  ]));
  assert.deepEqual(r, [{ ronda: 1, r: "w", bye: true, arq: null }, { ronda: 2, r: "l", bye: false, arq: "x" }]);
  assert.deepEqual(leerRondasParaGuardar("{"), []);
});

test("apuntar por otro: reglas", () => {
  const base = { actor: "a", objetivo: "b", actorEsta: true, objetivoEsta: true, abierto: true, yaTieneRonda: false };
  assert.deepEqual(puedeApuntarPorOtro(base), { ok: true });
  assert.deepEqual(puedeApuntarPorOtro({ ...base, objetivo: "a" }), { ok: false, motivo: "mismo" });
  assert.deepEqual(puedeApuntarPorOtro({ ...base, abierto: false }), { ok: false, motivo: "cerrado" });
  assert.deepEqual(puedeApuntarPorOtro({ ...base, actorEsta: false }), { ok: false, motivo: "noEstas" });
  assert.deepEqual(puedeApuntarPorOtro({ ...base, objetivoEsta: false }), { ok: false, motivo: "noEsta" });
  assert.deepEqual(puedeApuntarPorOtro({ ...base, yaTieneRonda: true }), { ok: false, motivo: "yaApuntada" });
  assert.equal(textoRondaPorOtro("Alex", 3, "a", "Gardevoir").cuerpo, "Victoria contra Gardevoir. Confírmala o corrígela.");
  assert.equal(textoRondaPorOtro("Alex", 3, null, null).titulo, "Alex te ha apuntado la ronda 3");
});

test("avisos: las rondas que te apuntó otro", () => {
  const a = avisosDe({
    playerId: "p", torneosSinResultado: [], pendientesLiga: 0, resetLadder: false, ladderToca: false, inscripcion: null, faltaNick: false,
    rondasPorConfirmar: [{ matchId: "m1", nombre: "Alex", ronda: 4, torneoId: "t1", torneo: "Regional" }],
  });
  assert.deepEqual(a.map((x) => [x.id, x.tipo, x.href, x.n]), [["rondaOtro:m1", "rondaOtro", "/torneos/t1/modo", 4]]);
});

test("v0.145 Labs por enlace: enlaces, página de jugador, clasificación y casar nombres", async () => {
  const { enlaceLabs, leerJugadorLabs, leerClasificacionLabs, casarJugadorLabs, pokemonDeImgs } = await import("../src/lib/pegarLabs.ts");
  assert.deepEqual(enlaceLabs("https://labs.limitlesstcg.com/0049/SR/player/3133?x=1"), { evento: "0049", division: "SR", jugador: "3133", base: "https://labs.limitlesstcg.com/0049/SR" });
  assert.equal(enlaceLabs("https://labs.limitlesstcg.com/0049/standings?c=ES")?.base, "https://labs.limitlesstcg.com/0049");
  assert.equal(enlaceLabs("https://example.com"), null);
  assert.deepEqual(pokemonDeImgs(`<img alt="Limitless Logo" src="/logo.png"><img alt="PL" src="https://r2.limitlesstcg.net/flags/PL.png"><img alt="charizard" src="https://r2.limitlesstcg.net/pokemon/gen9/charizard.png">`), ["charizard"]);
  const jugador = `<header><img alt="Limitless Logo" src="/l.png"><h1>Maurycy W.</h1><img alt="PL" src="https://r2.limitlesstcg.net/flags/PL.png">
    <img alt="charizard" src="https://r2.limitlesstcg.net/pokemon/gen9/charizard.png"><img alt="pidgeot" src="https://r2.limitlesstcg.net/pokemon/gen9/pidgeot.png">
    <div>2nd place (11-3-1)</div></header>
    <table><tr><th>Round</th><th></th><th>Opponent</th><th></th><th>Deck</th><th>Record</th></tr>
    <tr><td>15</td><td>Loss</td><td><a href="/0049/SR/player/3288">Omar C.</a></td><td><img alt="FR" src="https://r2.limitlesstcg.net/flags/FR.png"></td><td><img alt="dragapult" src="https://r2.limitlesstcg.net/pokemon/gen9/dragapult.png"></td><td>12 - 2 - 1</td></tr>
    <tr><td>14</td><td>Win</td><td><a href="/0049/SR/player/3188">Luka S.</a></td><td></td><td><img alt="dusknoir" src="https://r2.limitlesstcg.net/pokemon/gen9/dusknoir.png"></td><td>9 - 1 - 4</td></tr>
    </table>`;
  const j = leerJugadorLabs(jugador);
  assert.deepEqual(j.mazo, ["charizard", "pidgeot"]);
  assert.equal(j.puesto, 2);
  assert.deepEqual(j.record, { w: 11, l: 3, t: 1 });
  assert.deepEqual(j.rondas.map((x) => [x.ronda, x.r, x.slugs]), [[14, "w", ["dusknoir"]], [15, "l", ["dragapult"]]]);
  const clasif = leerClasificacionLabs(`<table>
    <tr><th>#</th><th>Name</th></tr>
    <tr><td>2</td><td><a href="https://labs.limitlesstcg.com/0049/SR/player/3133">Maurycy W.</a></td><td><a href="?c=PL"><img src="https://r2.limitlesstcg.net/flags/PL.png" title="PL"></a></td><td>34</td><td>11 - 3 - 1</td><td><img alt="charizard" src="https://r2.limitlesstcg.net/pokemon/gen9/charizard.png"></td></tr>
    <tr><td>40</td><td><a href="/0049/player/11">Ibai M.</a></td><td><img src="https://r2.limitlesstcg.net/flags/ES.png" title="ES"></td><td>21</td><td>7 - 2 - 0</td></tr>
    <tr><td>41</td><td><a href="/0049/player/12">Ibai M.</a></td><td><img src="https://r2.limitlesstcg.net/flags/FR.png" title="FR"></td><td>21</td><td>7 - 2 - 0</td></tr>
    <tr><td>90</td><td><a href="/0049/player/13">Ana G.</a></td><td><img src="https://r2.limitlesstcg.net/flags/ES.png"></td></tr>
    <tr><td>91</td><td><a href="/0049/player/14">Ana G.</a></td><td><img src="https://r2.limitlesstcg.net/flags/ES.png"></td></tr>
  </table>`);
  assert.deepEqual(clasif[0], { puesto: 2, nombre: "Maurycy W.", pais: "PL", id: "3133", record: { w: 11, l: 3, t: 1 }, mazo: ["charizard"] });
  const ibai = casarJugadorLabs("Ibai Montero García", clasif);
  assert.ok(ibai && ibai !== "ambiguo" && ibai.id === "11");
  assert.equal(casarJugadorLabs("Ana Gómez", clasif), "ambiguo");
  assert.equal(casarJugadorLabs("Pedro López", clasif), null);
  assert.equal(casarJugadorLabs("Ibai", clasif), null);
});
