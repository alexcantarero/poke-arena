import { NOVEDADES, VERSION_NOVEDADES } from "@/lib/actualizaciones";
import { NovedadesVistas } from "@/components/NovedadesVistas";
import { tr } from "@/lib/i18n";
import { getLang } from "@/lib/lang";

export const metadata = { title: "Novedades" };

/* v0.141 — Qué hay de nuevo en cada actualización (`lib/novedades.ts`). */
export default async function NovedadesPage() {
  const lng = await getLang();
  return (
    <>
      <NovedadesVistas version={VERSION_NOVEDADES} />
      <h1 className="mb-1 font-display text-2xl font-black">{tr(lng, "v141.novedades")}</h1>
      <p className="mb-4 text-sm text-muted">{tr(lng, "v141.novedadesSub")}</p>
      <ol className="flex flex-col gap-4">
        {NOVEDADES.map((n) => (
          <li key={n.version} className="card p-4">
            <p className="label">v{n.version} · {n.fecha}</p>
            <h2 className="mb-2 font-display text-xl font-bold">{n.titulo}</h2>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-2">
              {n.puntos.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </li>
        ))}
      </ol>
    </>
  );
}
