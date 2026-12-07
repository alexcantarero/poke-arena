import { readSession } from "@/lib/auth";
import { loadSnapshot } from "@/lib/data";
import { urlApp } from "@/lib/discord";
import { datosInformeGrupo } from "@/lib/informeGrupoDb";
import { imagenInformeGrupo } from "@/lib/informeGrupoImagen";

/* v0.142 — La imagen del informe del grupo de un torneo (la misma que va a
   Discord). Solo con sesión. */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sesion = await readSession();
  if (!sesion) return new Response("Sin sesión", { status: 401 });
  const { id } = await params;
  const d = datosInformeGrupo(await loadSnapshot(), id);
  if (!d) return new Response("No encontrado", { status: 404 });
  return imagenInformeGrupo(d, urlApp());
}
