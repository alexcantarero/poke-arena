# IMPLEMENTAR v0.144.0

Sobre la **v0.142.0** (trae dentro la v0.143) o sobre la v0.143.0. **Dos migraciones**: 0041
(`live_partidas`, de la v0.143) y 0042 (`rondas_por_otro`). Sin dependencias ni variables de
entorno nuevas.

## 1. Qué cambia

De la **v0.143** (ver `IMPLEMENTAR-v0.143.0.md`): partidas del PTCG Live en la matriz, informe
del grupo tras un Regional en Discord y Forma de la semana los lunes.

De la **v0.144**, para apuntar torneos más rápido:

1. **Pegar desde Limitless Labs** (`lib/pegarLabs.ts`, `components/PegarLabs.tsx`, acción
   `guardarRondasPegadas`): en la ficha del torneo en curso, bajo el formulario de ronda.
   Se lee el HTML del portapapeles en el navegador (`<tr>` con resultado W/L/T y los
   `<img alt="pokémon">` del mazo). La app no hace ninguna petición a Labs.
2. **Ronda de otro del grupo** (`guardarRondaNucleo` acepta la de un compañero si los dos estáis
   en el torneo; `lib/rondaPorOtro.ts` con las reglas y `lib/rondasPorOtroDb.ts`). Aviso en
   `/avisos` con «Confirmar» o «Corregir», push al dueño y autoconfirmación a los 3 días en el
   cron. Sin la migración 0042, solo los organizadores apuntan rondas de otros, como antes.
3. **Mazo del último torneo** ya elegido (`RoundForm`, `TournamentResultForm`, `ModoTorneo`;
   `loadModoTorneo` trae `ultimoMazo`).
4. **Chips de los mazos rivales más vistos** en `RoundForm` (últimos 60 días).
5. **Botones en la notificación de ronda** (`Aviso.acciones` en `lib/webpush.ts`,
   `public/sw.js`): abren `/torneos/<id>/modo?ronda=N&r=w|l|t` y el modo torneo marca el
   resultado si N es la ronda que te toca.

## 2. Migraciones

En Neon, **primero en `dev`**, revisar, y luego en `production`:

```bash
npm run db:migrar   # aplica las que falten, 0041 y 0042 incluidas
```

o pega `drizzle/0041_v0_143_0.sql` y `drizzle/0042_v0_144_0.sql` en el editor SQL. Son
idempotentes.

## 3. Probar

1. **Labs**: en un torneo en curso, abre «Pegar las rondas desde Limitless Labs», pega la tabla de
   tu página de jugador. Comprueba resultados y mazos, corrige uno y guarda. Vuelve a pegar: las
   rondas salen como «ya apuntada».
2. **Ronda de otro**: con dos cuentas en el mismo torneo en curso, la cuenta A abre «Apuntar una
   ronda a B» en el bloque de B y guarda. B ve el aviso en la campana (y el push, si lo tiene):
   «Confirmar» lo quita; «Corregir» lleva al modo torneo.
3. **Mazo sugerido**: en un torneo nuevo, la primera ronda trae elegido el mazo del anterior.
4. **Notificación**: cuando alguien del grupo apunta una ronda de un torneo de hoy, la
   notificación trae Gané / Perdí / Empate (en Android y Chrome; en iPhone, Safari no enseña
   botones y se abre el modo torneo sin más).

## 4. Lo que no se ha podido comprobar aquí

- `npm run build` y `tsc` completo: en este entorno no hay `node_modules` ni red. Pasan los 879
  tests y los verificadores. El script `aplicar` ejecuta `verificar` y `build` y se para antes
  del commit si algo falla.
- El HTML real que copia Labs: el lector está escrito con lo que se vio en sus páginas de
  jugador (tabla con imágenes `alt`) y aguanta variaciones, pero si Labs cambia su tabla puede
  dejar de reconocer el mazo. El resultado y la ronda siguen saliendo del texto.

## Deshacer

`git revert` del commit. Las tablas nuevas pueden quedarse o borrarse con
`DROP TABLE IF EXISTS rondas_por_otro; DROP TABLE IF EXISTS live_partidas;`.
