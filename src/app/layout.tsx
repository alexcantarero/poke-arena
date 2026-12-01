import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { getLang } from "@/lib/lang";
import { tr } from "@/lib/i18n";
import { LangProvider } from "@/components/LangProvider";
import { estacionDe } from "@/lib/estacion";
import { CapturaInstalacion } from "@/components/Instalacion";
import { ServiceWorker } from "@/components/ServiceWorker";

/* v0.20 / v0.141 — tipografías con `next/font/local`: se sirven desde el propio
   dominio con `size-adjust` automático, sin bloqueo al primer pintado y sin
   depender de Google Fonts en el build de Vercel (evita fallos de `next/font/google`
   cuando la API devuelve URLs sin extensión). */
const saira = localFont({
  src: [
    { path: "./fonts/saira-condensed-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/saira-condensed-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/saira-condensed-700.woff2", weight: "700", style: "normal" },
    { path: "./fonts/saira-condensed-800.woff2", weight: "800", style: "normal" },
  ],
  display: "swap",
  variable: "--font-saira",
});
const plexSans = localFont({
  src: "./fonts/ibm-plex-sans-latin.woff2",
  weight: "400 700",
  style: "normal",
  display: "swap",
  variable: "--font-plex-sans",
});
const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-mono-600.woff2", weight: "600", style: "normal" },
  ],
  display: "swap",
  variable: "--font-plex-mono",
});

export const metadata: Metadata = {
  // v0.135 — la URL buena, para los enlaces canónicos y las vistas previas (APP_URL en Vercel).
  ...((process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL) ? { metadataBase: new URL(process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL!) } : {}),
  title: { default: "PokeArena TCG", template: "%s · PokeArena TCG" },
  description: "Liga de Pokémon TCG: ranking, resultados, torneos y estadísticas.",
  applicationName: "PokeArena TCG",
  manifest: "/manifest.webmanifest",
  /* v0.50 — el logo de la app en la pestaña del navegador y en el iPhone. El SVG
     para los navegadores que lo aceptan; el PNG de 32 px para los que no; y el
     de 180 px para «Añadir a pantalla de inicio», porque iOS ignora los SVG ahí.
     Los tres salen de `public/icon.svg`, el mismo dibujo de la cabecera. */
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "PokeArena" },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Sin maximumScale: bloquear el zoom rompe la accesibilidad en móvil. Quien
  // necesite ampliar tiene que poder. Lo que se evita es que el navegador
  // amplíe SOLO, y eso se arregla con el tamaño de los campos (globals.css),
  // no capando el gesto.
  viewportFit: "cover",
  /* Cuando sale el teclado, que se encoja el contenido en vez de que el
     navegador desplace toda la ventana. Sin esto, al escribir en un campo de
     abajo la cabecera fija se va hacia arriba y desaparece. */
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eff2f8" },
    { media: "(prefers-color-scheme: dark)", color: "#080e1c" },
  ],
};

/**
 * Decide el tema ANTES de pintar, para que no haya un fogonazo blanco al
 * cargar en oscuro. Se ejecuta síncrono en el <head>; por eso va como string
 * y no como componente.
 */
const THEME_SCRIPT = `
(function(){
  try{
    var saved = localStorage.getItem("arena-theme");
    var dark = saved ? saved === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }catch(e){
    document.documentElement.dataset.theme = "light";
  }
  /* v0.22: preferencia de animaciones (Ajustes). Antes de pintar, como el tema. */
  try{
    var mo = localStorage.getItem("arena-motion");
    document.documentElement.dataset.motion = mo === "on" || mo === "off" ? mo : "auto";
  }catch(e){}
})();
`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // v0.17: el idioma elegido, para lectores de pantalla y para el traductor del navegador.
  const lang = await getLang();
  // v0.22: estación y fecha señalada de hoy en Madrid → acentos y partículas.
  const hoy = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date());
  const estacion = estacionDe(hoy);
  return (
    /* v0.18 — `translate="no"` + la meta `notranslate`: el navegador (Chrome,
       Safari, Edge) ya no traduce las páginas por su cuenta. El único cambio
       de idioma es el botón ES/EN de la app; antes, con la cookie en inglés,
       Chrome «ayudaba» traduciendo a máquina todo lo que aún está en español. */
    <html lang={lang} translate="no" data-season={estacion.id} data-evento={estacion.evento ?? undefined}
      className={`notranslate ${saira.variable} ${plexSans.variable} ${plexMono.variable}`}
      suppressHydrationWarning>
      <head>
        <meta name="google" content="notranslate" />
        {/* v0.20: los sprites vienen de este CDN; abrir la conexión antes ahorra
            un viaje en la primera imagen de cada pantalla. */}
        <link rel="preconnect" href="https://r2.limitlesstcg.net" />
        <link rel="dns-prefetch" href="https://r2.limitlesstcg.net" />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {/* v0.49 — el idioma para los componentes de cliente, en TODA la app:
            también en entrar y registrarse, que están fuera del layout (app). */}
        <LangProvider lang={lang}>
        {/* v0.70 — pantalla de bienvenida al abrir la app INSTALADA (en el
            navegador no se ve: ver `.splash` en globals.css). Sin JavaScript:
            se desvanece sola. El icono es el de la app, no un sprite. */}
        <div className="splash" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" width={96} height={96} className="splash-icono" />
          <span className="splash-nombre">{tr(lang, "inst.nombreApp")}</span>
        </div>
        <CapturaInstalacion />
        {children}
        {/* v0.35 — registra el service worker después de cargar, y solo en
            producción. Ver `src/components/ServiceWorker.tsx`. */}
        <ServiceWorker buildId={process.env.NEXT_PUBLIC_BUILD_ID ?? "dev"} />
        </LangProvider>
      </body>
    </html>
  );
}
