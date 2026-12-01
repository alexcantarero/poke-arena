# IMPLEMENTAR v0.142.0

Sobre la **v0.141.0**. **Sin migración.**

## 1. Qué cambia

1. **Sincronización oficial en vivo** (`src/lib/sources/championships.ts`, `src/lib/eventosOficiales.ts` y `src/lib/eventosOficialesDb.ts`):
   - Consulta `https://championships.pokemon.com/api/events.json?locale=es-la` (`upcoming` y `completed`).
   - Incluye todos los **Regionales y Special Events de Europa y cercanos** (`europe` y `middleeast`) y **todos los Campeonatos Internacionales y Mundiales** de la temporada actual en adelante.
   - Mantiene `src/data/eventos-europa.ts` como respaldo si la web oficial no responde y conserva los IDs previos (`eu-2027-*`) para no duplicar.
2. **Tipografías locales** (`src/app/fonts/` + `src/app/layout.tsx`): evita depender de Google Fonts en el build de Vercel.

## 2. Probar

1. En **Calendario** (como organizador), pulsa «Sincronizar eventos oficiales ahora (se hace solo cada noche)».
2. Comprueba que el mensaje indica origen `championships.pokemon.com`, aparecen los Regionales y Special Events de Europa y cercanos (p. ej. Birmingham, Johannesburgo, Lisboa, Praga, Utrecht, Bolonia) y **todos** los Internacionales (LAIC São Paulo, EUIC Londres, NAIC Chicago) sin duplicar ninguno.
3. En **Torneos**, comprueba que los próximos dentro de la ventana de 120 días se crean en borrador enlazados a su evento.

## Deshacer

`git revert` del commit. No hay cambios de base de datos.
