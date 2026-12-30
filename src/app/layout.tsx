import type { Metadata, Viewport } from "next";
import { WmsProvider } from "@/components/providers/WmsProvider";
import { PwaRegistrar } from "@/components/pwa/PwaRegistrar";
import { getOfficialSiteUrl } from "@/lib/site-url";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(getOfficialSiteUrl()),
  alternates: {
    canonical: "/",
  },
  robots: {
    index: false,
    follow: false,
  },
  title: "DS Transportes — Controle Logístico WMS",
  description:
    "Protótipo funcional PWA para conferência de entrada, armazenamento, prazos e expedição da DS Transportes.",
  applicationName: "DS Transportes WMS",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "DS WMS",
  },
  icons: {
    icon: "/icons/ds-logo.png",
    apple: "/icons/ds-logo.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#0B1C26",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen bg-[#F4F7F9] text-[#0B1C26] antialiased">
        <WmsProvider>
          <PwaRegistrar />
          {children}
        </WmsProvider>
      </body>
    </html>
  );
}
