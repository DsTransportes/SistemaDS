import { createBrowserClient } from "@supabase/ssr";

export function isSupabaseConfigured(): boolean {
  const mode = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE;
  const url = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_PUBLISHABLE_KEY;

  return (
    mode === "supabase" &&
    Boolean(url && !url.includes("SEU-PROJETO-DS-TRANSPORTES-WMS")) &&
    Boolean(key && !key.includes("COLE_AQUI"))
  );
}

export function createWmsBrowserClient() {
  const url = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error(
      "Variáveis Supabase da DS Transportes WMS não configuradas (NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL / PUBLISHABLE_KEY)."
    );
  }

  return createBrowserClient(url, key, {
    db: {
      schema:
        process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_SCHEMA ||
        "ds_transportes_wms",
    },
  });
}
