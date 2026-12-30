import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { sanitizeBarcodeOrKeyPostel } from "@/lib/postel";

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`ocr-etiqueta:${ip}`, 45);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Limite de requisições OCR excedido." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  let body: {
    imageBase64?: string;
    mode?: "NFE_44" | "VOLUME";
    hintCode?: string;
  } = {};

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON inválido." },
      { status: 400 }
    );
  }

  const ocrMode = process.env.DS_TRANSPORTES_WMS_OCR_MODE || "mock";
  const visionApiKey = process.env.DS_TRANSPORTES_WMS_OCR_PROVIDER_API_KEY;

  // Modo produção Google Cloud Vision quando configurado e com imagem base64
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

  // Modo mock desacoplado do protótipo (quando chamado diretamente pela API)
  const hint = sanitizeBarcodeOrKeyPostel(body.hintCode || "");
  return NextResponse.json({
    ok: true,
    provider: "mock",
    detectedCode: hint || null,
    message:
      "Endpoint /api/ocr-etiqueta ativo em modo mock (pronto para Google Cloud Vision via DS_TRANSPORTES_WMS_OCR_PROVIDER_API_KEY).",
  });
}
