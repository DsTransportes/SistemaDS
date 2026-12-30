import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";

const PUBLIC_PATHS = [
  "/login",
  "/manifest.webmanifest",
  "/sw.js",
  "/api/health",
  "/api/auth/",
];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Rate limiting básico em rotas de API sensíveis
  if (pathname.startsWith("/api/")) {
    const clientIp =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "local-client";
    const rl = checkRateLimit(`${clientIp}:${pathname}`);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: "Muitas requisições em sequência. Aguarde alguns segundos.",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        }
      );
    }
  }

  // Em modo Supabase ativo, exige cookie de sessão para carregar páginas protegidas
  // (Rotas /api/wms/* validam auth e retornam JSON 401/403 diretamente no Route Handler)
  const isSupabaseMode =
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase";
  const isPublic =
    PUBLIC_PATHS.some((p) => pathname.startsWith(p)) ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/images/") ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/api/");

  if (isSupabaseMode && !isPublic) {
    const hasSupabaseCookie = request.cookies
      .getAll()
      .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
    if (!hasSupabaseCookie) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  const response = NextResponse.next();
  response.headers.set("X-DS-WMS-App", "ds-transportes-wms");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
