# IMPLEMENTAR v0.143.0

Sobre la **v0.142.0**. **Con migración 0041** (una tabla nueva). Sin dependencias nuevas ni
variables de entorno nuevas.

## 1. Qué cambia

1. **Partidas del PTCG Live en la matriz.** `ImportarLive` manda cada partida (resultado, arquetipo
   del rival, si empezaste y una huella; ni el registro ni el nick del rival) a la acción nueva
   `importarPartidasLive`, que guarda la sesión del día como antes y cada partida en
   `live_partidas`. Estadísticas suma esas partidas a la matriz (`crucesLive` + `matchupMatrix(…, extra)`).
2. **Informe del grupo tras un evento grande** (`regional`, `special`, `international`, `worlds`):
   imagen 1080×1350 y embed de Discord. El cron lo manda solo entre 2 y 7 días después del último
   día del evento, una vez (`ajustes_extra`, clave `informe_grupo:<id>`), al canal de resultados
   (si no está, al de la liga o la agenda). La imagen va adjunta al mensaje (multipart), así que
   no hay ninguna ruta pública. Botón «Enviar a Discord» para organizadores en el torneo.
3. **Forma de la semana**, los lunes en el cron: embed al canal de la liga (o general) y un push a
   cada uno con la clave `forma:<fecha>` (no se repite). Queda apuntado en `ajustes_extra`
   (`forma_semanal`).

## 2. Migración

En Neon, **primero en la rama `dev`**, revisar y luego en `production`:

```bash
npm run db:migrar   # o pega drizzle/0041_v0_143_0.sql en el editor SQL de Neon
```

Es idempotente. Sin aplicarla, la app funciona: el Live guarda solo la sesión (como en la v0.142)
y la matriz no cambia.

## 3. Probar

1. **Mazos → un mazo tuyo → Importar del PTCG Live**: pega dos o tres registros. Cambia el mazo de
   un rival en la lista y guarda. El aviso dice cuántas entran en la matriz. Vuelve a pegar lo
   mismo: «Esas partidas ya estaban importadas».
2. **Estadísticas → Matriz**: aparece «Incluye N partidas del PTCG Live importadas». Con la fuente
   «PTCG Live», la matriz enseña solo esas.
3. **Un Regional pasado con dos o más del grupo**: en el torneo, tarjeta «Informe del grupo» →
   ver la imagen. Como organizador, «Enviar a Discord» (con `DISCORD_WEBHOOK_RESULTADOS` puesto).
4. **Cron** (lunes): la respuesta JSON trae `informes: { grupo, forma }`.

## 4. Lo que no se ha podido comprobar aquí

- `npm run build` y `tsc` completo: en este entorno no hay `node_modules` ni red para instalarlos.
  Pasan los 873 tests y los verificadores de codificación, acciones e i18n; `tsc` sin dependencias
  no da errores nuevos fuera de los de módulos sin resolver. **El script `aplicar` ejecuta
  `npm run verificar` y `npm run build`: si algo falla, para antes del commit.**
- La subida multipart al webhook sigue la documentación de Discord (`payload_json` + `files[0]` y
  `attachment://`); no se ha probado contra un webhook real. Si falla, se manda el texto sin imagen.

## Deshacer

`git revert` del commit. La tabla `live_partidas` puede quedarse (no la lee nada más) o borrarse
con `DROP TABLE IF EXISTS live_partidas;`.
