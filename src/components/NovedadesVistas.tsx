"use client";

import { useEffect } from "react";

/* v0.141 — Al abrir /novedades se apunta la versión vista (cookie), y el aviso
   «Novedades» desaparece de la campana. */
export function NovedadesVistas({ version }: { version: string }) {
  useEffect(() => {
    document.cookie = `arena-novedades=${encodeURIComponent(version)}; path=/; max-age=31536000; samesite=lax`;
  }, [version]);
  return null;
}
