if (typeof window !== "undefined") {
  throw new Error(
    "server.ts é exclusivo de código server-side (Route Handlers / Server Actions)."
  );
}

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export async function createWmsServerClient() {
  const url = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !key) {
    throw new Error(
      "Variáveis Supabase não configuradas para o cliente servidor."
    );
  }

  const cookieStore = await cookies();

  return createServerClient(url, key, {
    db: {
      schema:
        process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_SCHEMA ||
        "ds_transportes_wms",
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(
        cookiesToSet: { name: string; value: string; options: CookieOptions }[]
      ) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Chamada em Server Component sem mutação de cookies
        }
      },
    },
  });
}

/**
 * Cliente administrativo EXCLUSIVO do servidor (Route Handlers / Server Actions).
 * NUNCA importar este arquivo em Client Components ("use client").
 */
export function createWmsAdminClient() {
  const url = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
  const serviceKey = process.env.DS_TRANSPORTES_WMS_SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "DS_TRANSPORTES_WMS_SUPABASE_SERVICE_ROLE_KEY não configurada no servidor."
    );
  }

  return createClient(url, serviceKey, {
    db: {
      schema:
        process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_SCHEMA ||
        "ds_transportes_wms",
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function getAuthorizedAdminEmails(): string[] {
  const raw = process.env.DS_TRANSPORTES_WMS_ADMIN_EMAILS || "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}
