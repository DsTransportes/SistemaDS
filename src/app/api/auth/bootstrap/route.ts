import { NextResponse } from "next/server";
import { z } from "zod";
import { normalizeDriverNamePostel, sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import {
  FULL_MASTER_PERMISSIONS,
  getMasterAdminEmail,
  isMasterAdminEmail,
  mapClientPermissionsToDb,
} from "@/lib/security/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";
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
  password: z.string().min(8, "A senha inicial deve ter ao menos 8 caracteres."),
});

export async function GET() {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json({ needsBootstrap: false, mode: "prototype" });
  }

  try {
    const admin = createWmsAdminClient();
    const { count, error } = await admin
      .from("usuarios")
      .select("id", { count: "exact", head: true });

    if (error) {
      return NextResponse.json({ needsBootstrap: false, error: error.message });
    }
    return NextResponse.json({ needsBootstrap: (count ?? 0) === 0 });
  } catch {
    return NextResponse.json({ needsBootstrap: false });
  }
}

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE !== "supabase") {
    return NextResponse.json(
      { ok: false, message: "Disponível apenas no modo Supabase." },
      { status: 400 }
    );
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`auth-bootstrap:${ip}`, 10);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Muitas tentativas." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "Payload inválido." },
      { status: 400 }
    );
  }

  const parsed = bootstrapSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message || "Dados inválidos." },
      { status: 400 }
    );
  }

  const admin = createWmsAdminClient();
  const { count, error: countErr } = await admin
    .from("usuarios")
    .select("id", { count: "exact", head: true });

  if (countErr) {
    return NextResponse.json(
      { ok: false, message: countErr.message },
      { status: 500 }
    );
  }

  // Trava permanente: só executa se o banco tiver 0 usuários cadastrados
  if ((count ?? 0) > 0) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Sistema já inicializado. Solicite ao ADMIN o cadastro de novos acessos.",
      },
      { status: 403 }
    );
  }

  const masterEmail = getMasterAdminEmail();
  if (!isMasterAdminEmail(parsed.data.email)) {
    return NextResponse.json(
      {
        ok: false,
        message: `Somente o e-mail master (${masterEmail}) pode inicializar a conta Administradora principal.`,
      },
      { status: 403 }
    );
  }

  const allowedAdmins = getAuthorizedAdminEmails();
  if (
    allowedAdmins.length > 0 &&
    !allowedAdmins.includes(parsed.data.email.toLowerCase())
  ) {
    return NextResponse.json(
      {
        ok: false,
        message:
          "Este e-mail não está na lista DS_TRANSPORTES_WMS_ADMIN_EMAILS configurada.",
      },
      { status: 403 }
    );
  }

  const { data: createdAuth, error: authErr } =
    await admin.auth.admin.createUser({
      email: parsed.data.email,
      password: parsed.data.password,
      email_confirm: true,
      app_metadata: { perfil: "ADMIN" },
    });

  if (authErr || !createdAuth.user) {
    return NextResponse.json(
      { ok: false, message: authErr?.message || "Erro ao criar usuário Auth." },
      { status: 400 }
    );
  }

  const { error: insertErr } = await admin.from("usuarios").insert({
    auth_user_id: createdAuth.user.id,
    nome: parsed.data.nome,
    email: parsed.data.email,
    perfil: "ADMIN",
    is_master_admin: true,
    permissoes: mapClientPermissionsToDb(FULL_MASTER_PERMISSIONS),
    codigo_pessoal: "ADM-0001",
    ativo: true,
  });

  if (insertErr) {
    return NextResponse.json(
      { ok: false, message: insertErr.message },
      { status: 400 }
    );
  }

  const serverSupabase = await createWmsServerClient();
  await serverSupabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}
