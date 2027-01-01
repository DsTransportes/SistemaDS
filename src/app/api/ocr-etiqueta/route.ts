import { NextResponse } from "next/server";
import { z } from "zod";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  ensureSupabaseApiContext,
  extractRequestIp,
} from "@/lib/supabase/api-helpers";

const ocrEtiquetaSchema = z.object({
  imageBase64: z
    .string()
    .max(5 * 1024 * 1024, "Imagem excede limite permitido.")
    .optional(),
  mode: z.enum(["NFE_44", "VOLUME"]).optional(),
  hintCode: z.string().max(160).optional(),
});

export async function POST(request: Request) {
  const ip = extractRequestIp(request);
  const rl = checkRateLimit(`ocr-etiqueta:${ip}`, 45);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Limite de requisições OCR excedido." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  if (process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase") {
    const guard = await ensureSupabaseApiContext(request, {
      rateLimitKey: "ocr-etiqueta-auth",
      rateLimitMax: 45,
    });
    if (!guard.ok) return guard.response;
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON inválido." },
      { status: 400 }
    );
  }

  const parsed = ocrEtiquetaSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: parsed.error.issues[0]?.message || "Parâmetros OCR inválidos.",
      },
      { status: 400 }
    );
  }

  const body = parsed.data;
  const ocrMode = process.env.DS_TRANSPORTES_WMS_OCR_MODE || "mock";
  const visionApiKey = process.env.DS_TRANSPORTES_WMS_OCR_PROVIDER_API_KEY;

  if (ocrMode === "google_vision" && visionApiKey && body.imageBase64) {
    try {
      const content = body.imageBase64.replace(/^data:image\/\w+;base64,/, "");
      const visionRes = await fetch(
        `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(
          visionApiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requests: [
              {
                image: { content },
                features: [{ type: "TEXT_DETECTION" }],
              },
            ],
          }),
          signal: AbortSignal.timeout(6000),
        }
      );

      if (visionRes.ok) {
        const visionJson = (await visionRes.json()) as {
          responses?: Array<{
            fullTextAnnotation?: { text?: string };
          }>;
        };
        const rawText = sanitizeBarcodeOrKeyPostel(
          visionJson.responses?.[0]?.fullTextAnnotation?.text || ""
        );
        const match44 = rawText.replace(/\D/g, "").match(/\d{44}/)?.[0];
        const matchVol = rawText
          .toUpperCase()
          .match(/(?:DS|VOL)-[A-Z0-9-]+/)?.[0];

        return NextResponse.json({
          ok: Boolean(match44 || matchVol),
          provider: "google_vision",
          extractedText: rawText,
          detectedCode:
            body.mode === "NFE_44" ? match44 || null : matchVol || null,
        });
      }
    } catch {
      // Fallback gracioso para resposta controlada abaixo
    }
  }

  const hint = sanitizeBarcodeOrKeyPostel(body.hintCode || "");
  return NextResponse.json({
    ok: true,
    provider: "mock",
    detectedCode: hint || null,
    message:
      "Endpoint /api/ocr-etiqueta ativo em modo mock (pronto para Google Cloud Vision via DS_TRANSPORTES_WMS_OCR_PROVIDER_API_KEY).",
  });
}
