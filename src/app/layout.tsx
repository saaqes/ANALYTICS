import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ANALYTICS",
  description: "Análisis estadístico, IA y trading sobre la API oficial de Deriv",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "ANALYTICS", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#05070d",
};

// Solo la preferencia visual de tema se guarda en localStorage (nunca datos de trading).
const themeScript = `try{var t=localStorage.getItem('analytics-theme')||'dark';document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='dark'}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
