import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { loginSchema } from "@/lib/security/validation";
import { createWmsServerClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`auth-login:${ip}`, 25);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Limite de tentativas excedido. Aguarde." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "Payload JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Credenciais inválidas.",
      },
      { status: 400 }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({
      ok: true,
      mode: "prototype",
      message: "Modo protótipo ativo; autenticação tratada na sessão segura local.",
    });
  }

  const supabase = await createWmsServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return NextResponse.json(
      { ok: false, message: "E-mail ou senha inválidos." },
      { status: 401 }
    );
  }

  const { data: usuario } = await supabase
    .from("usuarios")
    .select("id, nome, email, perfil, codigo_pessoal, ativo, excluido")
    .eq("auth_user_id", data.user.id)
    .maybeSingle();

  if (!usuario || !usuario.ativo || usuario.excluido) {
    await supabase.auth.signOut();
    return NextResponse.json(
      {
        ok: false,
        message: "Acesso bloqueado: usuário inativo ou sem vínculo WMS.",
      },
      { status: 403 }
    );
  }

  return NextResponse.json({ ok: true, usuario });
}
