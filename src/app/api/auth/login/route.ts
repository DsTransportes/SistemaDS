import { NextResponse } from "next/server";
import { maskEmail } from "@/lib/security/masking";
import { perfilToRole, roleToPerfil } from "@/lib/security/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { loginSchema } from "@/lib/security/validation";
import { extractRequestIp } from "@/lib/supabase/api-helpers";
import {
  createWmsAdminClient,
  createWmsServerClient,
} from "@/lib/supabase/server";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function POST(request: Request) {
  const ip = extractRequestIp(request);
  const rl = checkRateLimit(`auth-login:${ip}`, 20);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Limite de tentativas excedido. Aguarde." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "Payload JSON inválido." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Credenciais inválidas.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      {
        ok: true,
        mode: "prototype",
        message: "Modo protótipo ativo; autenticação tratada na sessão segura local.",
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const supabase = await createWmsServerClient();
  const admin = createWmsAdminClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    const maskedEmail = maskEmail(parsed.data.email);
    await Promise.all([
      admin.from("audit_logs").insert({
        ator_id: null,
        acao: "LOGIN_FALHA",
        alvo_tipo: "auth",
        alvo_id: null,
        detalhes_json: {
          email_mascarado: maskedEmail,
          motivo: "credenciais_invalidas",
        },
        ip_origem: ip,
      }),
      admin.from("auditoria_logs").insert({
        categoria: "ACESSO",
        acao: "LOGIN_FALHA",
        tabela_afetada: "usuarios",
        registro_id: null,
        ator_id: null,
        ator_nome_snapshot: maskedEmail,
        ator_codigo_snapshot: null,
        ator_perfil_snapshot: "ANON",
        detalhes: `Tentativa de login rejeitada para ${maskedEmail}.`,
        ip_origem: ip,
      }),
    ]);

    return NextResponse.json(
      { ok: false, message: "E-mail ou senha inválidos." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const { data: usuario } = await supabase
    .from("usuarios")
    .select(
      "id, nome, email, perfil, role, is_master_admin, codigo_pessoal, ativo, excluido"
    )
    .eq("auth_user_id", data.user.id)
    .maybeSingle();

  if (!usuario || !usuario.ativo || usuario.excluido) {
    await supabase.auth.signOut();
    const maskedEmail = maskEmail(parsed.data.email);
    await Promise.all([
      admin.from("audit_logs").insert({
        ator_id: usuario?.id ?? null,
        acao: "LOGIN_BLOQUEADO_INATIVO",
        alvo_tipo: "usuarios",
        alvo_id: usuario?.id ?? null,
        detalhes_json: {
          email_mascarado: maskedEmail,
          ativo: Boolean(usuario?.ativo),
          excluido: Boolean(usuario?.excluido),
        },
        ip_origem: ip,
      }),
      admin.from("auditoria_logs").insert({
        categoria: "ACESSO",
        acao: "LOGIN_BLOQUEADO_INATIVO",
        tabela_afetada: "usuarios",
        registro_id: usuario?.id ?? null,
        ator_id: usuario?.id ?? null,
        ator_nome_snapshot: usuario?.nome || maskedEmail,
        ator_codigo_snapshot: usuario?.codigo_pessoal || null,
        ator_perfil_snapshot: usuario?.role || usuario?.perfil || "INATIVO",
        detalhes: `Tentativa de acesso bloqueada para conta inativa (${maskedEmail}).`,
        ip_origem: ip,
      }),
    ]);

    return NextResponse.json(
      {
        ok: false,
        blocked: true,
        message:
          "Acesso bloqueado: esta conta está inativa (ativo = false) ou sem vínculo ativo no DS Transportes WMS.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const role = usuario.is_master_admin
    ? "ADM"
    : perfilToRole(
        typeof usuario.role === "string"
          ? usuario.role
          : (usuario.perfil as "ADMIN" | "AUTORIZADO_GESTAO" | "CONFERENTE")
      );
  const perfil = roleToPerfil(role);

  await Promise.all([
    admin
      .from("usuarios")
      .update({ ultimo_login_em: new Date().toISOString() })
      .eq("id", usuario.id),
    admin.from("audit_logs").insert({
      ator_id: usuario.id,
      acao: "LOGIN_SUCESSO",
      alvo_tipo: "auth",
      alvo_id: usuario.id,
      detalhes_json: {
        role,
        codigo_pessoal: usuario.codigo_pessoal,
      },
      ip_origem: ip,
    }),
    admin.from("auditoria_logs").insert({
      categoria: "ACESSO",
      acao: "LOGIN_SUCESSO",
      tabela_afetada: "usuarios",
      registro_id: usuario.id,
      ator_id: usuario.id,
      ator_nome_snapshot: usuario.nome,
      ator_codigo_snapshot: usuario.codigo_pessoal,
      ator_perfil_snapshot: role,
      detalhes: `Login realizado com sucesso (${role} · ${usuario.codigo_pessoal}).`,
      ip_origem: ip,
    }),
  ]);

  return NextResponse.json(
    {
      ok: true,
      usuario: {
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        perfil,
        role,
        codigo_pessoal: usuario.codigo_pessoal,
        ativo: usuario.ativo,
      },
    },
    { headers: NO_STORE_HEADERS }
  );
}
