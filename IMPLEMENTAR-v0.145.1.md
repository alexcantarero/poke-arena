# IMPLEMENTAR v0.145.1

Corrección de la v0.143 incluida en el paquete v0.145.0. No modifica los datos existentes ni
añade dependencias. Añade la migración idempotente `0043_v0_145_1.sql`.

## Qué corrige

- La importación de la clasificación oficial ya puede guardar CP por jugador y temporada.
- Las pantallas de perfil, ranking y torneos pueden leer esos CP y compararlos con los que
  calcula PokeArena.
- Se completan las traducciones ES/EN que utilizaban esas pantallas.
- El test de esquema deja de atribuir `player_official_cp` a la migración 0041 (que crea
  `live_partidas`) y comprueba las migraciones 0041, 0042 y 0043 por separado.

La tabla almacena `player_id`, `season`, `cp`, `source_zone` (`es` o `eu`) y `updated_at`.
Al borrar un jugador, sus CP oficiales se borran en cascada. La clave primaria es
`(player_id, season)`.

## Migración

Revisar `drizzle/0043_v0_145_1.sql` antes de aplicarla. Primero en la rama **dev** de Neon; tras
revisar el resultado, una persona aplica el SQL revisado en production. No ejecutar `db:push`
contra production.

La migración se añade a `npm run db:migrar`, que aplica todas las migraciones de la lista contra
la base indicada por `.env.local`. No he ejecutado ese comando ni he consultado la base de datos.

## Verificación

Ejecutar `npm run verificar` y `npm run build`. La importación y comparación de CP se puede
comprobar pegando una clasificación oficial para una temporada y verificando los valores en
Ranking, Perfil y Torneos.

## Deshacer

Revertir el commit de esta versión. La tabla puede quedarse sin afectar a los datos anteriores;
si se decide eliminarla, revisar y ejecutar manualmente
`DROP TABLE IF EXISTS player_official_cp;` en cada entorno autorizado.
