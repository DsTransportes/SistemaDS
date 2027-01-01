import type { NextConfig } from "next";

function resolveSupabaseOrigins(): {
  httpOrigin: string | null;
  wsOrigin: string | null;
} {
  const raw = process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL;
  if (!raw) return { httpOrigin: null, wsOrigin: null };
  try {
    const parsed = new URL(raw);
    const httpOrigin = parsed.origin;
    const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    const wsOrigin = `${wsProtocol}//${parsed.host}`;
    return { httpOrigin, wsOrigin };
  } catch {
    return { httpOrigin: null, wsOrigin: null };
  }
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  async headers() {
    const { httpOrigin, wsOrigin } = resolveSupabaseOrigins();

    const imgSources = [
      "'self'",
      "data:",
      "blob:",
      httpOrigin,
      "https://*.supabase.co",
    ]
      .filter(Boolean)
      .join(" ");

    const connectSources = [
      "'self'",
      httpOrigin,
      wsOrigin,
      "https://*.supabase.co",
      "wss://*.supabase.co",
      "https://cdn.jsdelivr.net",
    ]
      .filter(Boolean)
      .join(" ");

    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: https://cdn.jsdelivr.net",
      "style-src 'self' 'unsafe-inline'",
      `img-src ${imgSources}`,
      "font-src 'self' data:",
      `connect-src ${connectSources}`,
      "worker-src 'self' blob:",
      "media-src 'self' blob:",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ");

    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
      {
        source: "/api/(.*)",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, private",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
