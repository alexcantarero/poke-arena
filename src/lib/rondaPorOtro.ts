/* =========================================================================
   v0.144 — APUNTAR LA RONDA DE OTRO DEL GRUPO.

   Sin imports, para probarlo.

   En un Regional cada uno va a lo suyo y alguien siempre se olvida de
   apuntar. Ahora cualquiera que esté en el torneo puede apuntarle la ronda a
   otro que también esté: queda guardada al momento (cuenta para todo) y a su
   dueño le llega un aviso para confirmarla o corregirla. Si en 3 días no dice
   nada, se da por buena.

   Reglas: los dos tienen que estar en ese torneo; el torneo, en curso; y no
   se pisa nunca una ronda que el otro ya tenga apuntada.
   ========================================================================= */

export type PermisoPorOtro =
  | { ok: true }
  | { ok: false; motivo: "noEstas" | "noEsta" | "cerrado" | "yaApuntada" | "mismo" };

export function puedeApuntarPorOtro(e: {
  actor: string; objetivo: string; actorEsta: boolean; objetivoEsta: boolean; abierto: boolean; yaTieneRonda: boolean;
}): PermisoPorOtro {
  if (e.actor === e.objetivo) return { ok: false, motivo: "mismo" };
  if (!e.abierto) return { ok: false, motivo: "cerrado" };
  if (!e.actorEsta) return { ok: false, motivo: "noEstas" };
  if (!e.objetivoEsta) return { ok: false, motivo: "noEsta" };
  if (e.yaTieneRonda) return { ok: false, motivo: "yaApuntada" };
  return { ok: true };
}

export const MOTIVO_POR_OTRO: Record<Exclude<PermisoPorOtro, { ok: true }>["motivo"], string> = {
  mismo: "Esa ronda es tuya: apúntala normal.",
  cerrado: "El torneo no está en curso.",
  noEstas: "Para apuntarle rondas a otro tienes que estar tú también en este torneo.",
  noEsta: "Esa persona no está en este torneo.",
  yaApuntada: "Esa ronda ya la tiene apuntada: solo ella (o un organizador) puede cambiarla.",
};

/** El texto del aviso a su dueño. */
export function textoRondaPorOtro(quien: string, ronda: number, r: "a" | "b" | "tie" | null, mazo: string | null): { titulo: string; cuerpo: string } {
  const res = r === "a" ? "victoria" : r === "b" ? "derrota" : r === "tie" ? "empate" : "sin resultado";
  return {
    titulo: `${quien} te ha apuntado la ronda ${ronda}`,
    cuerpo: `${res[0].toUpperCase()}${res.slice(1)}${mazo ? ` contra ${mazo}` : ""}. Confírmala o corrígela.`,
  };
}
