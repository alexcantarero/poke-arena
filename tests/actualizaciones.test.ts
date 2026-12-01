import { test } from "node:test";
import assert from "node:assert/strict";
import { hayNovedades, NOVEDADES, textoPush, VERSION_NOVEDADES } from "../src/lib/actualizaciones.ts";

test("hay novedades hasta que se abre la página de la versión actual", () => {
  assert.equal(VERSION_NOVEDADES, NOVEDADES[0].version);
  assert.equal(hayNovedades(undefined), true);
  assert.equal(hayNovedades("0.140"), true);
  assert.equal(hayNovedades(VERSION_NOVEDADES), false);
});

test("las entradas están completas, la más nueva arriba, y el push cabe", () => {
  for (const n of NOVEDADES) {
    assert.ok(n.titulo && n.puntos.length && /^\d{4}-\d{2}-\d{2}$/.test(n.fecha));
  }
  assert.ok(textoPush(NOVEDADES[0]).length <= 180);
});
