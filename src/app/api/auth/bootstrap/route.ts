import { NextResponse } from "next/server";
import { z } from "zod";
import {
  normalizeDriverNamePostel,
  sanitizeBarcodeOrKeyPostel,
} from "@/lib/postel";
import {
  FULL_MASTER_PERMISSIONS,
  mapClientPermissionsToDb,
} from "@/lib/security/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { extractRequestIp } from "@/lib/supabase/api-helpers";
import {
  createWmsAdminClient,
  createWmsServerClient,
  getAuthorizedAdminEmails,
} from "@/lib/supabase/server";

const bootstrapSchema = z.object({
  nome: z
    .string()
    .transform((v) => normalizeDriverNamePostel(v))
    .pipe(z.string().min(2, "Informe o nome do administrador.")),
  email: z
    .string()
    .transform((v) => sanitizeBarcodeOrKeyPostel(v).toLowerCase())
    .pipe(z.string().email("E-mail inválido.")),
  password: z
    .string()
    .min(8, "A senha inicial deve ter ao menos 8 caracteres."),
});

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export async function GET() {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      { needsBootstrap: false, mode: "prototype" },
      { headers: NO_STORE_HEADERS }
    );
  }

  try {
    const admin = createWmsAdminClient();
    const { count, error } = await admin
      .from("usuarios")
      .select("id", { count: "exact", head: true });

    if (error) {
      return NextResponse.json(
        { needsBootstrap: false, error: error.message },
        { headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { needsBootstrap: (count ?? 0) === 0 },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { needsBootstrap: false },
      { headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      { ok: false, message: "Disponível apenas no modo Supabase." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const ip = extractRequestIp(request);
  const rl = checkRateLimit(`auth-bootstrap:${ip}`, 10);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Muitas tentativas." },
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
      { ok: false, message: "Payload inválido." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = bootstrapSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        message: parsed.error.issues[0]?.message || "Dados inválidos.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const admin = createWmsAdminClient();
  const { count, error: countErr } = await admin
    .from("usuarios")
    .select("id", { count: "exact", head: true });

  if (countErr) {
    return NextResponse.json(
      { ok: false, message: countErr.message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if ((count ?? 0) > 0) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Sistema já inicializado. Solicite ao ADM o cadastro de novos acessos.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const configuredMasterEmail =
    process.env.DS_TRANSPORTES_WMS_MASTER_ADMIN_EMAIL?.trim().toLowerCase() || "";
  const allowedAdmins = getAuthorizedAdminEmails();

  if (
    configuredMasterEmail &&
    parsed.data.email.toLowerCase() !== configuredMasterEmail
  ) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "E-mail não autorizado para inicialização da conta ADM principal.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (
    allowedAdmins.length > 0 &&
    !allowedAdmins.includes(parsed.data.email.toLowerCase())
  ) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Este e-mail não está na lista DS_TRANSPORTES_WMS_ADMIN_EMAILS configurada no servidor.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { data: createdAuth, error: authErr } =
    await admin.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: {
        nome: parsed.data.nome,
      },
      app_metadata: {
        role: "ADM",
        perfil: "ADMIN",
        managed_by_wms_api: true,
      },
    });

  if (authErr || !createdAuth.user) {
    return NextResponse.json(
      {
        ok: false,
        message: authErr?.message || "Erro ao criar usuário Auth.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Trigger trg_auth_users_sync_wms_usuario pode já ter inserido a linha base;
  // upsert garante integridade e define role ADM + permissões completas.
  const { data: adminRow, error: upsertErr } = await admin
    .from("usuarios")
    .upsert(
      {
        auth_user_id: createdAuth.user.id,
        nome: parsed.data.nome,
        email: parsed.data.email,
        perfil: "ADMIN",
        role: "ADM",
        is_master_admin: true,
        permissoes: mapClientPermissionsToDb(FULL_MASTER_PERMISSIONS),
        codigo_pessoal: "ADM-0001",
        ativo: true,
        excluido: false,
      },
      { onConflict: "auth_user_id" }
    )
    .select("id, nome, codigo_pessoal")
    .single();

  if (upsertErr || !adminRow) {
    return NextResponse.json(
      {
        ok: false,
        message: upsertErr?.message || "Erro ao gravar perfil ADM inicial.",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  await Promise.all([
    admin.from("audit_logs").insert({
      ator_id: adminRow.id,
      acao: "CONTA_CRIADA",
      alvo_tipo: "usuarios",
      alvo_id: adminRow.id,
      detalhes_json: {
        origem: "bootstrap_inicial",
        role: "ADM",
        codigo_pessoal: adminRow.codigo_pessoal,
      },
      ip_origem: ip,
    }),
    admin.from("auditoria_logs").insert({
      categoria: "USUARIOS",
      acao: "CONTA_CRIADA",
      tabela_afetada: "usuarios",
      registro_id: adminRow.id,
      ator_id: adminRow.id,
      ator_nome_snapshot: adminRow.nome,
      ator_codigo_snapshot: adminRow.codigo_pessoal,
      ator_perfil_snapshot: "ADM",
      detalhes: `Conta ADM inicial (${adminRow.codigo_pessoal}) criada via bootstrap seguro.`,
      ip_origem: ip,
    }),
  ]);

  const serverSupabase = await createWmsServerClient();
  await serverSupabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  return NextResponse.json(
    { ok: true },
    { status: 201, headers: NO_STORE_HEADERS }
  );
}
