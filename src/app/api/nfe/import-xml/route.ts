import { NextResponse } from "next/server";
import { z } from "zod";
import { parseUnifiedFiscalDocument } from "@/lib/nfe/fiscal-document-parser";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  hasAnyAdminPermission,
  hasPermission,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";

const importXmlJsonSchema = z.object({
  companyCnpj: z.string().trim().max(30).optional().nullable(),
  files: z
    .array(
      z
        .object({
          name: z.string().trim().max(180).optional(),
          content: z.string().max(10 * 1024 * 1024).optional(),
          base64Pdf: z.string().max(14 * 1024 * 1024).optional(),
        })
        .refine(
          (f) => Boolean(f.content || f.base64Pdf),
          "Cada arquivo precisa de content XML ou base64Pdf."
        )
    )
    .min(1, "Selecione ao menos um arquivo .xml ou .pdf fiscal.")
    .max(30, "Máximo de 30 arquivos por lote."),
});
import {
  ensureSupabaseApiContext,
} from "@/lib/supabase/api-helpers";
import {
  upsertCteTreeInSupabase,
  upsertMdfeTreeInSupabase,
  upsertNfDocumentInSupabase,
} from "@/lib/supabase/tree-persistence";
import type { CteParsedData, MdfeParsedData, NFeParsedData } from "@/types/wms";

export interface XmlImportResultItem {
  fileName: string;
  ok: boolean;
  docType?: "NFE" | "CTE" | "MDFE";
  sourceType?: "XML" | "PDF_FALLBACK";
  action?: "CREATED" | "UPDATED_CROSS_MATCHED" | "PARSED_ONLY" | "TREE_LINKED";
  numeroNf?: string;
  chaveAcesso?: string;
  itensCount?: number;
  crossedItemsCount?: number;
  linkedCount?: number;
  dsTransportesConstaNaNota?: boolean | null;
  isScannedPdf?: boolean;
  data?: NFeParsedData;
  cteData?: CteParsedData;
  mdfeData?: MdfeParsedData;
  error?: string;
}

interface RawUploadInput {
  name: string;
  xmlText: string | null;
  pdfBuffer: Uint8Array | null;
}

export async function POST(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`nfe-import-xml:${ip}`, 40);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Rate limit excedido no upload de documentos." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const contentType = request.headers.get("content-type") || "";
  const rawFiles: RawUploadInput[] = [];
  let companyCnpjFromClient: string | null = null;

  async function extractEntry(entry: File): Promise<RawUploadInput> {
    const ab = await entry.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const lower = entry.name.toLowerCase();
    const isPdf =
      lower.endsWith(".pdf") ||
      (bytes.length >= 4 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46);

    if (isPdf) {
      return { name: entry.name, xmlText: null, pdfBuffer: bytes };
    }
    return {
      name: entry.name,
      xmlText: new TextDecoder("utf-8").decode(bytes),
      pdfBuffer: null,
    };
  }

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { ok: false, message: "Formulário multipart inválido." },
        { status: 400 }
      );
    }

    const cnpjField = formData.get("companyCnpj");
    if (typeof cnpjField === "string") {
      companyCnpjFromClient = cnpjField;
    }

    for (const entry of formData.getAll("files")) {
      if (entry instanceof File && entry.size > 0) {
        if (entry.size > 10 * 1024 * 1024) {
          return NextResponse.json(
            {
              ok: false,
              message: `Arquivo ${entry.name} excede o limite de 10 MB.`,
            },
            { status: 400 }
          );
        }
        rawFiles.push(await extractEntry(entry));
      }
    }
    const single = formData.get("file");
    if (single instanceof File && single.size > 0 && rawFiles.length === 0) {
      rawFiles.push(await extractEntry(single));
    }
  } else {
    let rawJson: unknown;
    try {
      rawJson = await request.json();
    } catch {
      return NextResponse.json(
        { ok: false, message: "JSON inválido." },
        { status: 400 }
      );
    }
    const parsedJson = importXmlJsonSchema.safeParse(rawJson);
    if (!parsedJson.success) {
      return NextResponse.json(
        {
          ok: false,
          message: parsedJson.error.issues[0]?.message || "Payload inválido.",
        },
        { status: 400 }
      );
    }
    companyCnpjFromClient = parsedJson.data.companyCnpj ?? null;
    for (const f of parsedJson.data.files) {
      if (f.base64Pdf) {
        const bin = Uint8Array.from(Buffer.from(f.base64Pdf, "base64"));
        rawFiles.push({
          name: f.name || "documento.pdf",
          xmlText: null,
          pdfBuffer: bin,
        });
      } else if (f.content) {
        rawFiles.push({
          name: f.name || "nf-e.xml",
          xmlText: f.content,
          pdfBuffer: null,
        });
      }
    }
  }

  if (rawFiles.length === 0) {
    return NextResponse.json(
      { ok: false, message: "Selecione ao menos um arquivo .xml ou .pdf fiscal." },
      { status: 400 }
    );
  }

  const isSupabaseMode =
    process.env.NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE === "supabase";

  let companyCnpj = companyCnpjFromClient;
  let supabaseGuard:
    | Awaited<ReturnType<typeof ensureSupabaseApiContext>>
    | null = null;

  if (isSupabaseMode) {
    supabaseGuard = await ensureSupabaseApiContext(request, {
      rateLimitKey: "nfe-import-xml-db",
      rateLimitMax: 40,
    });
    if (!supabaseGuard.ok) return supabaseGuard.response;

    const { ctx, admin } = supabaseGuard;
    if (
      !isEscritorioOrAdm(ctx.currentUser) &&
      !hasPermission(ctx.currentUser, "recebimentoPrazos") &&
      !hasPermission(ctx.currentUser, "conferenciaEntrada") &&
      !hasAnyAdminPermission(ctx.currentUser)
    ) {
      return NextResponse.json(
        {
          ok: false,
          message: "Sem permissão para importar documentos XML/PDF.",
        },
        { status: 403 }
      );
    }

    const { data: empresaRow } = await admin
      .from("empresa_config")
      .select("cnpj")
      .limit(1)
      .maybeSingle();
    if (empresaRow?.cnpj) {
      companyCnpj = String(empresaRow.cnpj);
    }
  }

  // Parse de todos os arquivos primeiro (detectando XML MDF-e/CT-e/NF-e ou PDF Digital fallback)
  const parsedBatch = await Promise.all(
    rawFiles.map(async (raw) => ({
      raw,
      parsed: await parseUnifiedFiscalDocument({
        fileName: raw.name,
        xmlText: raw.xmlText,
        pdfBuffer: raw.pdfBuffer,
        companyCnpj,
      }),
    }))
  );

  // Ordenar top-down na árvore quando houver lote misto: MDF-e (58) -> CT-e (57) -> NF-e (55)
  const rankDocType = (res: (typeof parsedBatch)[number]["parsed"]) => {
    if (!res.ok) return 99;
    if (res.docType === "MDFE") return 1;
    if (res.docType === "CTE") return 2;
    return 3;
  };
  const orderedBatch = [...parsedBatch].sort(
    (a, b) => rankDocType(a.parsed) - rankDocType(b.parsed)
  );

  if (!isSupabaseMode) {
    const results: XmlImportResultItem[] = orderedBatch.map(({ raw, parsed }) => {
      if (!parsed.ok) {
        return {
          fileName: raw.name,
          ok: false,
          isScannedPdf: parsed.isScannedPdf,
          error: parsed.error,
        };
      }
      if (parsed.docType === "MDFE") {
        return {
          fileName: raw.name,
          ok: true,
          docType: "MDFE",
          sourceType: parsed.sourceType,
          action: "PARSED_ONLY",
          numeroNf: parsed.mdfe.numero,
          chaveAcesso: parsed.mdfe.chave,
          mdfeData: parsed.mdfe,
        };
      }
      if (parsed.docType === "CTE") {
        return {
          fileName: raw.name,
          ok: true,
          docType: "CTE",
          sourceType: parsed.sourceType,
          action: "PARSED_ONLY",
          numeroNf: parsed.cte.numero,
          chaveAcesso: parsed.cte.chave,
          dsTransportesConstaNaNota: parsed.cte.dsTransportesConstaNaNota,
          cteData: parsed.cte,
        };
      }
      return {
        fileName: raw.name,
        ok: true,
        docType: "NFE",
        sourceType: parsed.sourceType,
        action: "PARSED_ONLY",
        numeroNf: parsed.nfe.numeroNf,
        chaveAcesso: parsed.nfe.chaveAcesso,
        itensCount: parsed.nfe.itens?.length ?? 0,
        dsTransportesConstaNaNota: parsed.nfe.dsTransportesConstaNaNota,
        data: parsed.nfe,
      };
    });

    return NextResponse.json({
      ok: results.some((r) => r.ok),
      mode: "prototype",
      results,
    });
  }

  const { ctx, admin } = supabaseGuard as Extract<
    typeof supabaseGuard,
    { ok: true }
  >;

  const results: XmlImportResultItem[] = [];

  for (const { raw, parsed } of orderedBatch) {
    if (!parsed.ok) {
      results.push({
        fileName: raw.name,
        ok: false,
        isScannedPdf: parsed.isScannedPdf,
        error: parsed.error,
      });
      continue;
    }

    if (parsed.docType === "MDFE") {
      const res = await upsertMdfeTreeInSupabase({
        admin,
        actor: ctx.currentUser,
        parsed: parsed.mdfe,
      });
      if (!res.ok) {
        results.push({ fileName: raw.name, ok: false, error: res.error });
        continue;
      }
      results.push({
        fileName: raw.name,
        ok: true,
        docType: "MDFE",
        sourceType: parsed.sourceType,
        action: "TREE_LINKED",
        numeroNf: parsed.mdfe.numero,
        chaveAcesso: parsed.mdfe.chave,
        linkedCount: res.linkedCount,
        mdfeData: parsed.mdfe,
      });
      continue;
    }

    if (parsed.docType === "CTE") {
      const res = await upsertCteTreeInSupabase({
        admin,
        actor: ctx.currentUser,
        parsed: parsed.cte,
      });
      if (!res.ok) {
        results.push({ fileName: raw.name, ok: false, error: res.error });
        continue;
      }
      results.push({
        fileName: raw.name,
        ok: true,
        docType: "CTE",
        sourceType: parsed.sourceType,
        action: "TREE_LINKED",
        numeroNf: parsed.cte.numero,
        chaveAcesso: parsed.cte.chave,
        linkedCount: res.linkedCount,
        dsTransportesConstaNaNota: parsed.cte.dsTransportesConstaNaNota,
        cteData: parsed.cte,
      });
      continue;
    }

    const res = await upsertNfDocumentInSupabase({
      admin,
      actor: ctx.currentUser,
      d: parsed.nfe,
    });

    if (!res.ok) {
      results.push({ fileName: raw.name, ok: false, error: res.error });
      continue;
    }

    results.push({
      fileName: raw.name,
      ok: true,
      docType: "NFE",
      sourceType: parsed.sourceType,
      action: res.action,
      numeroNf: parsed.nfe.numeroNf,
      chaveAcesso: parsed.nfe.chaveAcesso,
      itensCount: parsed.nfe.itens?.length ?? 0,
      crossedItemsCount: res.crossedItemsCount,
      dsTransportesConstaNaNota: parsed.nfe.dsTransportesConstaNaNota,
      data: {
        ...parsed.nfe,
        nfExistenteId: res.nfId,
        cteId: res.cteId,
        mdfeId: res.mdfeId,
      },
    });
  }

  return NextResponse.json({
    ok: results.some((r) => r.ok),
    mode: "supabase",
    results,
  });
}
