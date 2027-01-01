import { NextResponse } from "next/server";
import { extractRequestIp } from "@/lib/supabase/api-helpers";
import {
  createWmsAdminClient,
  createWmsServerClient,
} from "@/lib/supabase/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      { ok: true, mode: "prototype" },
      { headers: NO_STORE_HEADERS }
    );
  }

  const ip = extractRequestIp(request);
  const supabase = await createWmsServerClient();

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const { data: usuario } = await supabase
        .from("usuarios")
        .select("id, nome, codigo_pessoal, role, perfil")
        .eq("auth_user_id", user.id)
        .maybeSingle();

      if (usuario) {
        const admin = createWmsAdminClient();
        await admin.from("audit_logs").insert({
          ator_id: usuario.id,
          acao: "LOGOUT",
          alvo_tipo: "auth",
          alvo_id: usuario.id,
          detalhes_json: {
            role: usuario.role || usuario.perfil,
            codigo_pessoal: usuario.codigo_pessoal,
          },
          ip_origem: ip,
        });
      }
    }
  } catch {
    // Segue com signOut garantindo limpeza da sessão
  }

  await supabase.auth.signOut();
  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
