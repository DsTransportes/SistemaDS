import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { perfilToRole } from "@/lib/security/permissions";
import { checkRateLimit } from "@/lib/security/rate-limit";

const PUBLIC_PATHS = [
  "/login",
  "/manifest.webmanifest",
  "/sw.js",
  "/api/health",
  "/api/auth/",
];

const SENSITIVE_API_RATE_LIMITS: Array<{ prefix: string; max: number }> = [
  { prefix: "/api/auth/login", max: 20 },
  { prefix: "/api/auth/bootstrap", max: 10 },
  { prefix: "/api/wms/users", max: 40 },
  { prefix: "/api/nfe/consultar", max: 45 },
  { prefix: "/api/wms/nfe-lookup", max: 45 },
];

function clearSupabaseAuthCookies(
  request: NextRequest,
  response: NextResponse
): void {
  request.cookies
    .getAll()
    .filter((c) => c.name.startsWith("sb-"))
    .forEach((c) => {
      response.cookies.set({
        name: c.name,
        value: "",
        path: "/",
        maxAge: 0,
      });
    });
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    const clientIp =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "local-client";
    const sensitiveRule = SENSITIVE_API_RATE_LIMITS.find((rule) =>
      pathname.startsWith(rule.prefix)
    );
    const maxReq = sensitiveRule ? sensitiveRule.max : 120;
    const rl = checkRateLimit(`${clientIp}:${pathname}`, maxReq);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: "Muitas requisições em sequência. Aguarde alguns segundos.",
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rl.retryAfterSeconds),
            "Cache-Control": "no-store",
          },
        }
      );
    }
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const isSupabaseMode =
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase";
  const isPublic =
    PUBLIC_PATHS.some((p) => pathname.startsWith(p)) ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/images/") ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/api/");

  if (isSupabaseMode && !isPublic) {
    const url = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
    const key =
      process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !key) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      return NextResponse.redirect(loginUrl);
    }

    const supabase = createServerClient(url, key, {
      db: {
        schema:
          process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_SCHEMA ||
          "ds_transportes_wms",
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: { name: string; value: string; options: CookieOptions }[]
        ) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    });

    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      const redirectRes = NextResponse.redirect(loginUrl);
      clearSupabaseAuthCookies(request, redirectRes);
      redirectRes.headers.set("Cache-Control", "no-store");
      return redirectRes;
    }

    const { data: usuario } = await supabase
      .from("usuarios")
      .select("id, role, perfil, is_master_admin, ativo, excluido")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    if (!usuario || !usuario.ativo || usuario.excluido) {
      await supabase.auth.signOut().catch(() => {});
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("blocked", "1");
      const redirectRes = NextResponse.redirect(loginUrl);
      clearSupabaseAuthCookies(request, redirectRes);
      redirectRes.headers.set("Cache-Control", "no-store");
      return redirectRes;
    }

    const role = usuario.is_master_admin
      ? "ADM"
      : perfilToRole(
          typeof usuario.role === "string"
            ? usuario.role
            : (usuario.perfil as "ADMIN" | "AUTORIZADO_GESTAO" | "CONFERENTE")
        );

    if (
      (pathname.startsWith("/admin/usuarios") ||
        pathname.startsWith("/admin/empresa")) &&
      role !== "ADM"
    ) {
      const fallbackPath = role === "ESCRITORIO" ? "/admin/estoque" : "/conferente";
      return NextResponse.redirect(new URL(fallbackPath, request.url));
    }

    if (
      pathname.startsWith("/admin") &&
      role !== "ADM" &&
      role !== "ESCRITORIO"
    ) {
      return NextResponse.redirect(new URL("/conferente", request.url));
    }

    response.headers.set("Cache-Control", "no-store, private");
  }

  response.headers.set("X-DS-WMS-App", "ds-transportes-wms");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
