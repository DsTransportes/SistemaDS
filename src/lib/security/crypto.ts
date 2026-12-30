// Hash seguro para validação no protótipo usando Web Crypto API (PBKDF2 / SHA-256).
// Em produção com Supabase, toda autenticação e hash são gerenciados pelo Supabase Auth (GoTrue).

const DEMO_STATIC_SALT = "ds-transportes-wms-v1-salt";

export async function hashPasswordSecure(password: string, salt = DEMO_STATIC_SALT): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: encoder.encode(salt),
        iterations: 100_000,
        hash: "SHA-256",
      },
      keyMaterial,
      256
    );
    const hashArray = Array.from(new Uint8Array(derivedBits));
    return `pbkdf2_sha256$${salt}$${hashArray.map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  }

  // Fallback determinístico caso crypto.subtle esteja indisponível em contexto não-seguro
  let acc = 2166136261;
  const raw = `${salt}:${password}`;
  for (let i = 0; i < raw.length; i++) {
    acc ^= raw.charCodeAt(i);
    acc = Math.imul(acc, 16777619);
  }
  return `fnv1a$${salt}$${(acc >>> 0).toString(16)}`;
}

export async function verifyPasswordSecure(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, salt] = parts;
  const recomputed = await hashPasswordSecure(password, salt);
  return recomputed === storedHash;
}
