# IMPLEMENTAR v0.145.0

Sobre la **v0.142.0**, **v0.143.0** o **v0.144.0** (el paquete lleva todo lo de la 0.143 y la
0.144). Migraciones: **0041 y 0042** si vienes de la 0.142 (ver `IMPLEMENTAR-v0.144.0.md`); la
0.145 no añade ninguna. Sin dependencias ni variables nuevas.

## 1. Qué cambia

1. **CLAUDE.md §15**: se quita la prohibición de RK9.gg y pokemon.com. Quedan normas de uso
   responsable. (AGENTS.md no tenía esa regla: no cambia.)
2. **Importar desde Limitless Labs con un enlace** (`lib/labsDb.ts`, acción `importarDesdeLabs`,
   tarjeta en la ficha de Regionales, Specials, Internacionales y Mundiales):
   - Enlace del **evento** (`labs.limitlesstcg.com/<evento>[/SR|/JR]/…`): lee `…/standings`,
     casa a cada uno del grupo que esté en el torneo por su nombre de Play! Pokémon y lee su
     página (`…/player/<id>`, con 0,7 s de pausa entre jugadores). Guarda el enlace en
     `ajustes_extra` (`labs:<torneo>`).
   - Enlace de **un jugador**: solo quien lo pega (un organizador puede usarlo para otro con
     `playerId`).
   - Se crea el resultado si no había (si había, solo se rellena lo vacío) y las rondas con
     `onConflictDoNothing`: lo apuntado a mano manda. De los rivales, solo el mazo.
   - Cron: los eventos grandes con enlace guardado que acabaron hace 1–7 días se vuelven a
     mirar (2 por noche). JSON del cron: `labs`.
   - La ficha del torneo exporta `maxDuration = 60` para que la importación tenga tiempo.

## 2. Probar

1. Tu perfil: pon tu **nombre de Play! Pokémon** tal cual lo tienes en el torneo.
2. En un Regional pasado al que dijisteis «Iré», pega el enlace de la clasificación de Labs
   (p. ej. `https://labs.limitlesstcg.com/0049/standings`) y pulsa Importar. El aviso dice
   cuántos se han importado y quién no aparece o está repetido.
3. Pega el enlace de tu página de jugador en Labs: se importa solo lo tuyo.

## 3. Lo que no se ha podido comprobar aquí

- **El HTML real de Labs**: el lector está hecho con lo que se ve en sus páginas (tabla de
  clasificación con enlace `/player/<id>`, bandera y sprites; página de jugador con
  «2nd place (11-3-1)» y la tabla de rondas Win/Loss/Tie). No he podido descargar el HTML
  crudo desde aquí. Si Labs pinta la tabla con JavaScript, la importación dirá «No se ha
  reconocido la clasificación»: el camino de pegar la tabla (v0.144) sigue funcionando.
- `npm run build` y `tsc` completo (sin `node_modules` en este entorno): pasan los 880 tests y
  los verificadores; el script `aplicar` ejecuta `verificar` y `build` antes del commit.

## Deshacer

`git revert` del commit. No hay cambios de base de datos en la 0.145.
