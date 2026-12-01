import { tr, trf, type Lang } from "@/lib/i18n";

/* v0.141 — «Automático: anoche, 3 torneos y 12 rondas». Lo que hizo el cron la
   última vez, para que se vea que no hace falta pulsar los botones. */
export type CronUltimo = {
  fecha: string;
  limitless?: { mirados: number; nuevos: number; resultados: number; rondas: number } | null;
  rondasOnline?: { torneos: number; rondas: number; quedan: number } | null;
  series?: { creados?: number; retirados?: number } | null;
  oficiales?: { eventos: number; torneos: number } | null;
};

export function leerCron(json: string | null): CronUltimo | null {
  if (!json) return null;
  try { const c = JSON.parse(json) as CronUltimo; return c && typeof c.fecha === "string" ? c : null; } catch { return null; }
}

export function EstadoCron({ c, que, lng }: { c: CronUltimo | null; que: "limitless" | "series"; lng: Lang }) {
  if (!c) return <p className="mb-2 text-xs text-muted">{tr(lng, "v141.cron.nunca")}</p>;
  const cuando = new Date(c.fecha).toLocaleString(lng === "en" ? "en-GB" : "es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
  const texto = que === "limitless"
    ? trf(lng, "v141.cron.limitless", {
        t: c.limitless?.nuevos ?? 0, r: c.limitless?.resultados ?? 0,
        n: (c.limitless?.rondas ?? 0) + (c.rondasOnline?.rondas ?? 0), q: c.rondasOnline?.quedan ?? 0,
      })
    : trf(lng, "v141.cron.series", { c: c.series?.creados ?? 0 });
  return <p className="mb-2 rounded-lg bg-surface-2 px-3 py-1.5 text-xs text-ink-2">✓ {trf(lng, "v141.cron.cuando", { f: cuando })} {texto}</p>;
}
