# IMPLEMENTAR v0.141.0

Sobre la **v0.140.0** (y su migración 0040). **Sin migración.**

## 1. Aplicar

Descomprime `arena-v0.141.0.zip` en la raíz del repo y doble clic en **`aplicar-v0.141.bat`**. El
script borra además `src/data/torneos-zona-2026.ts` y `tests/torneosZona.test.ts`.

## 2. Probar

1. **Regionales**: Ajustes → «Sincronizar ahora los eventos de Europa». En Torneos aparecen en
   borrador el Regional de Birmingham y el Internacional de Europa (EUIC), y en el calendario
   enlazados a su torneo. Pulsar otra vez no duplica nada. Desde mañana, lo hace solo cada noche.
2. **Novedades**: tras desplegar, al entrar sale en la campana «Novedades de la v0.141» y lleva a
   `/novedades`. Al abrirla desaparece. Si tienes las notificaciones activadas, llega un push.
3. **Ajustes → Importar**: las dos tarjetas de Limitless dicen qué hizo el automático anoche (tras
   el primer cron con esta versión).
4. **Torneos**: ya no sale «Torneos de la zona · octubre y noviembre».

## Cómo avisar de las próximas versiones

En cada versión con cambios que se noten, añado una entrada arriba en `src/lib/actualizaciones.ts`.
Al desplegar, el push y el aviso salen solos.

## Deshacer

`git revert` del commit. No hay cambios de base de datos.
