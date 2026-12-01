/* =========================================================================
   Respaldo local de eventos oficiales de la temporada 2027 (Play! Pokémon).

   DE DÓNDE SALEN
   ---------------
   Desde la v0.142.0 la sincronización consulta directamente el calendario
   oficial de Play! Pokémon:
     https://championships.pokemon.com/es-la/events/regionals
     (JSON público: /api/events.json?locale=es-la)

   Este fichero se mantiene como **respaldo** por si la web oficial no
   responde algún día (el cron nocturno o el botón de Calendario siguen
   funcionando sin borrar nada) y para conservar los `id` históricos (`eu-2027-*`)
   sin duplicar filas ya guardadas.

   Criterio (v0.142):
   · Regionales y Special Events de Europa y cercanos (Oriente Medio / Sudáfrica).
   · TODOS los Campeonatos Internacionales y Mundiales.
   ========================================================================= */

import type { EventoOficial } from "@/lib/eventosOficiales";

export type { EventoOficial };

/** Temporada base del respaldo (Play! Pokémon 2027: julio 2026 – junio 2027). */
export const TEMPORADA_EVENTOS = 2027;

export const EVENTOS_EUROPA_2027: EventoOficial[] = [
  {
    id: "eu-2027-frankfurt",
    title: "Regional de Frankfurt",
    date: "2026-09-26",
    endDate: "2026-09-27",
    tournamentKind: "regional",
    location: "Frankfurt, Alemania",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/frankfurt",
  },
  {
    id: "eu-2027-nice",
    title: "Regional de Niza",
    date: "2026-10-17",
    endDate: "2026-10-18",
    tournamentKind: "regional",
    location: "Niza, Francia",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/nice",
  },
  {
    id: "eu-2027-gdansk",
    title: "Regional de Gdansk",
    date: "2026-10-31",
    endDate: "2026-11-01",
    tournamentKind: "regional",
    location: "Gdansk, Polonia",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/gdansk",
  },
  {
    id: "ic-2027-sao-paulo",
    title: "Internacional de Latinoamérica (LAIC)",
    date: "2026-11-20",
    endDate: "2026-11-22",
    tournamentKind: "international",
    location: "São Paulo, Brasil",
    url: "https://championships.pokemon.com/es-la/events/internationals/2027/sao-paulo",
  },
  {
    id: "eu-2027-stuttgart",
    title: "Regional de Stuttgart",
    date: "2026-11-28",
    endDate: "2026-11-29",
    tournamentKind: "regional",
    location: "Stuttgart, Alemania",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/stuttgart",
  },
  {
    id: "eu-2027-birmingham",
    title: "Regional de Birmingham",
    date: "2027-01-30",
    endDate: "2027-01-31",
    tournamentKind: "regional",
    location: "Birmingham, Reino Unido",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/birmingham",
  },
  {
    id: "eu-2027-euic",
    title: "Internacional de Europa (EUIC)",
    date: "2027-02-19",
    endDate: "2027-02-21",
    tournamentKind: "international",
    location: "Londres, Reino Unido",
    url: "https://championships.pokemon.com/es-la/events/internationals/2027/london",
  },
  {
    id: "me-2027-johannesburg",
    title: "Special Event de Johannesburgo",
    date: "2027-02-27",
    endDate: "2027-02-28",
    tournamentKind: "special",
    location: "Johannesburgo, Sudáfrica",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/johannesburg",
  },
  {
    id: "eu-2027-lisboa",
    title: "Special Event de Lisboa",
    date: "2027-04-10",
    endDate: "2027-04-11",
    tournamentKind: "special",
    location: "Lisboa, Portugal",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/lisbon",
  },
  {
    id: "eu-2027-praga",
    title: "Regional de Praga",
    date: "2027-05-08",
    endDate: "2027-05-09",
    tournamentKind: "regional",
    location: "Praga, Chequia",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/prague",
  },
  {
    id: "eu-2027-utrecht",
    title: "Regional de Utrecht",
    date: "2027-05-22",
    endDate: "2027-05-23",
    tournamentKind: "regional",
    location: "Utrecht, Países Bajos",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/utrecht",
  },
  {
    id: "eu-2027-bolonia",
    title: "Special Event de Bolonia",
    date: "2027-06-05",
    endDate: "2027-06-06",
    tournamentKind: "special",
    location: "Bolonia, Italia",
    url: "https://championships.pokemon.com/es-la/events/regionals/2027/bologna",
  },
  {
    id: "ic-2027-chicago",
    title: "Internacional de Norteamérica (NAIC)",
    date: "2027-06-18",
    endDate: "2027-06-20",
    tournamentKind: "international",
    location: "Chicago, Illinois",
    url: "https://championships.pokemon.com/es-la/events/internationals/2027/chicago",
  },
];
