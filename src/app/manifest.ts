import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/ds-transportes-wms",
    name: "DS Transportes — Controle Logístico WMS",
    short_name: "DS WMS",
    description:
      "Sistema interno exclusivo da DS Transportes para conferência de entrada, armazenamento, prazos e expedição.",
    start_url: "/login",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0B1C26",
    theme_color: "#0B1C26",
    lang: "pt-BR",
    icons: [
      {
        src: "/icons/ds-logo.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
