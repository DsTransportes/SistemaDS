import { formatDateBR, formatDateTimeBR } from "@/lib/nfe-parser";
import type {
  CteDocumento,
  EmpresaConfig,
  MdfeDocumento,
  MovimentacaoSaidaE6Rich,
  NotaFiscal,
  RegistroEnviado,
  SessaoConferencia,
} from "@/types/wms";

const DEFAULT_FALLBACK_LOGO = "/images/ds-transportes-logo.png";

async function loadLogoAsPngDataUrl(
  preferredUrl?: string | null
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof window === "undefined") return null;

  const tryLoad = async (src: string) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    const loaded = await new Promise<HTMLImageElement | null>((resolve) => {
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
    if (!loaded || !loaded.naturalWidth || !loaded.naturalHeight) {
      return null;
    }

    const canvas = document.createElement("canvas");
    canvas.width = loaded.naturalWidth;
    canvas.height = loaded.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(loaded, 0, 0);
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: loaded.naturalWidth,
      height: loaded.naturalHeight,
    };
  };

  if (preferredUrl) {
    const custom = await tryLoad(preferredUrl);
    if (custom) return custom;
  }
  return tryLoad(DEFAULT_FALLBACK_LOGO);
}

async function renderCompanyCenteredHeader(
  doc: import("jspdf").jsPDF,
  params: {
    empresa?: EmpresaConfig | null;
    titulo: string;
    subtitulo?: string;
  }
): Promise<number> {
  const pageWidth = doc.internal.pageSize.getWidth();
  const centerX = pageWidth / 2;
  const empresa = params.empresa;
  const nomeEmpresa = empresa?.nomeEmpresa?.trim() || "DS Transportes";
  const cnpj = empresa?.cnpj?.trim() ? `CNPJ: ${empresa.cnpj.trim()}` : null;
  const endereco = empresa?.enderecoCompleto?.trim() || null;
  const contato = empresa?.telefoneContato?.trim()
    ? `Contato: ${empresa.telefoneContato.trim()}`
    : null;
  const email = empresa?.emailInstitucional?.trim()
    ? `E-mail: ${empresa.emailInstitucional.trim()}`
    : null;

  let cursorY = 10;

  const logo = await loadLogoAsPngDataUrl(empresa?.logoUrl);
  if (logo) {
    const maxW = 36;
    const maxH = 15;
    const ratio = Math.min(maxW / logo.width, maxH / logo.height);
    const drawW = Math.max(8, logo.width * ratio);
    const drawH = Math.max(5, logo.height * ratio);
    doc.addImage(
      logo.dataUrl,
      "PNG",
      centerX - drawW / 2,
      cursorY,
      drawW,
      drawH
    );
    cursorY += drawH + 4;
  }

  doc.setTextColor(11, 28, 38);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(nomeEmpresa, centerX, cursorY, { align: "center" });
  cursorY += 4.8;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);

  if (cnpj) {
    doc.text(cnpj, centerX, cursorY, { align: "center" });
    cursorY += 4;
  }
  if (endereco) {
    const addrLines = doc.splitTextToSize(endereco, pageWidth - 32) as string[];
    doc.text(addrLines, centerX, cursorY, { align: "center" });
    cursorY += addrLines.length * 3.8;
  }
  const contactLine = [contato, email].filter(Boolean).join("   |   ");
  if (contactLine) {
    doc.text(contactLine, centerX, cursorY, { align: "center" });
    cursorY += 4.5;
  }

  doc.setDrawColor(226, 232, 240);
  doc.line(14, cursorY, pageWidth - 14, cursorY);
  cursorY += 5.5;

  doc.setTextColor(0, 122, 194);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(params.titulo, centerX, cursorY, { align: "center" });
  cursorY += 4.5;

  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  const emitidoEm = `Emitido em: ${formatDateTimeBR(new Date().toISOString())}`;
  doc.text(
    params.subtitulo ? `${params.subtitulo}   |   ${emitidoEm}` : emitidoEm,
    centerX,
    cursorY,
    { align: "center" }
  );
  cursorY += 4.5;

  return cursorY;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  if (/[;"\n\r,]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportEnviadosToCSV(
  rows: RegistroEnviado[],
  filenamePrefix = "ds-transportes-wms-enviados"
): void {
  const headers = [
    "NF",
    "Chave de Acesso (44 dígitos)",
    "Emitente",
    "Nome Fantasia",
    "CNPJ Emitente",
    "Destinatário",
    "Doc Destinatário",
    "Cidade/UF",
    "Volumes",
    "Motorista Entrada",
    "Placa Entrada",
    "Conferente Entrada",
    "Data Entrada",
    "Localização Galpão",
    "Prazo Entrega",
    "Motorista Saída",
    "Placa Saída",
    "Conferente Saída",
    "Autorizado Por",
    "Data Saída",
  ];

  const lines = [
    headers.map(escapeCsvCell).join(";"),
    ...rows.map((r) =>
      [
        r.numeroNf,
        `'${r.chaveAcesso}`,
        r.emitenteRazaoSocial,
        r.emitenteNomeFantasia ?? "",
        r.emitenteCnpj,
        r.destinatarioNome,
        r.destinatarioDocumento,
        r.cidadeUfDestino,
        r.quantidadeVolumes,
        r.motoristaEntrada,
        r.placaEntrada,
        r.conferenteEntradaSnapshot,
        formatDateTimeBR(r.dataEntrada),
        r.localizacaoArmazem ?? "",
        formatDateBR(r.dataLimiteEntrega),
        r.motoristaSaida,
        r.placaSaida,
        r.conferenteSaidaSnapshot,
        r.autorizadoPorSnapshot,
        formatDateTimeBR(r.dataSaida),
      ]
        .map(escapeCsvCell)
        .join(";")
    ),
  ];

  // BOM UTF-8 para abertura perfeita com acentos no Excel Brasil
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  triggerDownload(blob, `${filenamePrefix}.csv`);
}

// ============================================================================
// Gerador XLSX (Office Open XML) nativo e sem dependências vulneráveis
// ============================================================================
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(index: number): string {
  let n = index + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function buildMinimalXlsx(sheetName: string, matrix: (string | number)[][]): Uint8Array {
  const encoder = new TextEncoder();

  const rowsXml = matrix
    .map((row, rIdx) => {
      const cells = row
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`;
          if (typeof val === "number" && Number.isFinite(val)) {
            return `<c r="${ref}" t="n"><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(String(val ?? ""))}</t></is></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join("");

  const files: Array<{ name: string; content: Uint8Array }> = [
    {
      name: "[Content_Types].xml",
      content: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
          `</Types>`
      ),
    },
    {
      name: "_rels/.rels",
      content: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`
      ),
    },
    {
      name: "xl/workbook.xml",
      content: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
          `</workbook>`
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
          `</Relationships>`
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
          `<sheetData>${rowsXml}</sheetData>` +
          `</worksheet>`
      ),
    },
  ];

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = encoder.encode(f.name);
    const crc = crc32(f.content);
    const size = f.content.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, f.content);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + size;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

export function exportEnviadosToExcel(
  rows: RegistroEnviado[],
  filenamePrefix = "ds-transportes-wms-enviados"
): void {
  const matrix: (string | number)[][] = [
    [
      "NF",
      "Chave 44 Dígitos",
      "Emitente",
      "CNPJ Emitente",
      "Destinatário",
      "Cidade/UF",
      "Volumes",
      "Motorista Entrada",
      "Placa Entrada",
      "Conferente Entrada",
      "Data Entrada",
      "Armazenamento",
      "Prazo",
      "Motorista Saída",
      "Placa Saída",
      "Conferente Saída",
      "Autorizado Por",
      "Data Saída",
    ],
    ...rows.map((r) => [
      r.numeroNf,
      r.chaveAcesso,
      r.emitenteNomeFantasia
        ? `${r.emitenteNomeFantasia} (${r.emitenteRazaoSocial})`
        : r.emitenteRazaoSocial,
      r.emitenteCnpj,
      r.destinatarioNome,
      r.cidadeUfDestino,
      r.quantidadeVolumes,
      r.motoristaEntrada,
      r.placaEntrada,
      r.conferenteEntradaSnapshot,
      formatDateTimeBR(r.dataEntrada),
      r.localizacaoArmazem ?? "-",
      formatDateBR(r.dataLimiteEntrega),
      r.motoristaSaida,
      r.placaSaida,
      r.conferenteSaidaSnapshot,
      r.autorizadoPorSnapshot,
      formatDateTimeBR(r.dataSaida),
    ]),
  ];

  const bytes = buildMinimalXlsx("Enviados DS Transportes", matrix);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerDownload(blob, `${filenamePrefix}.xlsx`);
}

export async function exportEnviadosToPDF(
  rows: RegistroEnviado[],
  periodoLabel: string,
  filenamePrefix = "ds-transportes-wms-enviados",
  empresaConfig?: EmpresaConfig | null
): Promise<void> {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default;

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  const startY = await renderCompanyCenteredHeader(doc, {
    empresa: empresaConfig,
    titulo: "REGISTRO OFICIAL DE ENVIADOS (WMS)",
    subtitulo: `Período: ${periodoLabel}   |   NFs: ${rows.length}   |   Volumes: ${rows.reduce((a, b) => a + b.quantidadeVolumes, 0)}`,
  });

  autoTable(doc, {
    startY: startY + 1,
    head: [
      [
        "NF",
        "Emitente",
        "Destinatário / Cidade-UF",
        "Vols",
        "Entrada (Mot. / Placa)",
        "Box / Prazo",
        "Saída (Mot. / Placa)",
        "Conf. Saída",
        "Data Saída",
      ],
    ],
    body: rows.map((r) => [
      r.numeroNf,
      r.emitenteNomeFantasia || r.emitenteRazaoSocial,
      `${r.destinatarioNome}\n${r.cidadeUfDestino}`,
      String(r.quantidadeVolumes),
      `${r.motoristaEntrada}\n${r.placaEntrada}`,
      `${r.localizacaoArmazem || "—"}\n${formatDateBR(r.dataLimiteEntrega)}`,
      `${r.motoristaSaida}\n${r.placaSaida}`,
      r.conferenteSaidaSnapshot,
      formatDateTimeBR(r.dataSaida),
    ]),
    styles: { fontSize: 7.5, cellPadding: 2.2 },
    headStyles: { fillColor: [11, 28, 38], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [244, 247, 249] },
  });

  doc.save(`${filenamePrefix}.pdf`);
}

export async function exportConsultaMercadoriaToPDF(params: {
  empresaConfig?: EmpresaConfig | null;
  notasFiscais: NotaFiscal[];
  sessoes: SessaoConferencia[];
  registrosEnviados: RegistroEnviado[];
  cteDocumentos?: CteDocumento[];
  mdfeDocumentos?: MdfeDocumento[];
  searchQuery?: string;
}): Promise<void> {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default;

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const sessoesById = new Map(params.sessoes.map((s) => [s.id, s]));
  const enviadosByNfId = new Map(
    params.registrosEnviados.map((r) => [r.notaFiscalId, r])
  );
  const ctesById = new Map(
    (params.cteDocumentos ?? []).map((c) => [c.id, c])
  );
  const mdfesById = new Map(
    (params.mdfeDocumentos ?? []).map((m) => [m.id, m])
  );

  const subtitulo = params.searchQuery?.trim()
    ? `Filtro pesquisado: "${params.searchQuery.trim()}"   |   Registros: ${params.notasFiscais.length}`
    : `Registros listados: ${params.notasFiscais.length}`;

  const startY = await renderCompanyCenteredHeader(doc, {
    empresa: params.empresaConfig,
    titulo: "COMPROVANTE DE CONSULTA DE MERCADORIA",
    subtitulo,
  });

  autoTable(doc, {
    startY: startY + 1.5,
    head: [
      [
        "Empresa que enviou (Emitente)",
        "Código da NF",
        "Data",
        "Status da Mercadoria",
      ],
    ],
    body: params.notasFiscais.map((nf) => {
      const sesEnt = nf.sessaoEntradaId
        ? sessoesById.get(nf.sessaoEntradaId)
        : undefined;
      const sesSai = nf.sessaoSaidaId
        ? sessoesById.get(nf.sessaoSaidaId)
        : undefined;
      const regEnv = enviadosByNfId.get(nf.id);

      const emitenteNome = nf.emitenteNomeFantasia
        ? `${nf.emitenteRazaoSocial} (${nf.emitenteNomeFantasia})`
        : nf.emitenteRazaoSocial;
      const emitenteCell = `${emitenteNome}\nCNPJ: ${nf.emitenteCnpj}`;

      const cteDoc = nf.cteId ? ctesById.get(nf.cteId) : undefined;
      const mdfeDoc = nf.mdfeId ? mdfesById.get(nf.mdfeId) : undefined;
      const docTreeRefs = [
        cteDoc
          ? `CT-e: ${cteDoc.numero.replace(/^0+/, "") || cteDoc.numero}`
          : null,
        mdfeDoc
          ? `MDF-e: ${mdfeDoc.numero.replace(/^0+/, "") || mdfeDoc.numero}`
          : null,
      ]
        .filter(Boolean)
        .join(" | ");

      const nfCell = docTreeRefs
        ? `NF ${nf.numeroNf}\nChave: ${nf.chaveAcesso}\n${docTreeRefs}`
        : `NF ${nf.numeroNf}\nChave: ${nf.chaveAcesso}`;

      const dataEntradaStr = formatDateTimeBR(
        sesEnt?.dataHoraInicio || nf.criadoEm
      );
      const dataSaidaRaw = regEnv?.dataSaida || nf.enviadaEm || sesSai?.dataHoraFim;
      const hasExited =
        nf.status === "ENVIADA" ||
        Boolean(regEnv) ||
        Boolean(nf.enviadaEm) ||
        (nf.quantidadeVolumesEsperada > 0 &&
          nf.quantidadeVolumesConferidaSaida >= nf.quantidadeVolumesEsperada);

      const dataCell = hasExited && dataSaidaRaw
        ? `Entrada: ${dataEntradaStr}\nSaída: ${formatDateTimeBR(dataSaidaRaw)}`
        : `Entrada: ${dataEntradaStr}`;

      const statusCell = hasExited ? "Já saiu para entrega" : "Aguardando envio";

      return [emitenteCell, nfCell, dataCell, statusCell];
    }),
    styles: {
      fontSize: 8,
      cellPadding: 2.8,
      lineColor: [226, 232, 240],
      lineWidth: 0.25,
      valign: "middle",
    },
    headStyles: {
      fillColor: [11, 28, 38],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: { fillColor: [244, 247, 249] },
    columnStyles: {
      0: { cellWidth: 52 },
      1: { cellWidth: 62 },
      2: { cellWidth: 38 },
      3: { cellWidth: 30, fontStyle: "bold" },
    },
    didParseCell: (hookData) => {
      if (hookData.section === "body" && hookData.column.index === 3) {
        const text = String(hookData.cell.raw || "");
        if (text === "Já saiu para entrega") {
          hookData.cell.styles.textColor = [6, 95, 70];
        } else {
          hookData.cell.styles.textColor = [0, 122, 194];
        }
      }
    },
  });

  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`ds-transportes-consulta-mercadoria-${stamp}.pdf`);
}

export function exportMovimentacoesSaidaToCSV(
  rows: MovimentacaoSaidaE6Rich[],
  filenamePrefix = "ds-transportes-wms-auditoria-saidas-e6"
): void {
  const headers = [
    "Data/Hora Saída",
    "Código Lido",
    "Descrição Item",
    "Status",
    "NF Origem",
    "Chave NF Origem",
    "Data Entrada Origem",
    "Rota",
    "Cidade/UF",
    "Motorista",
    "Conferente Saída",
    "Carga/Veículo",
    "Motivo Estorno",
  ];

  const lines = [
    headers.map(escapeCsvCell).join(";"),
    ...rows.map((r) =>
      [
        formatDateTimeBR(r.dataHoraSaida),
        r.codigoItem,
        r.itemDescricao ?? "",
        r.estornada ? "OK (ESTORNADA)" : r.status,
        r.numeroNfOrigem ?? "",
        r.chaveNfeOrigem ? `'${r.chaveNfeOrigem}` : "",
        r.dataEntradaOrigem ? formatDateTimeBR(r.dataEntradaOrigem) : "",
        r.rotaNome ?? "",
        r.cidadeUf,
        r.motoristaNome ?? "",
        r.conferenteCodigo
          ? `${r.conferenteNome || ""} (${r.conferenteCodigo})`
          : r.conferenteNome ?? "",
        r.cargaVeiculo ?? "",
        r.estornoMotivo ?? "",
      ]
        .map(escapeCsvCell)
        .join(";")
    ),
  ];

  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  triggerDownload(blob, `${filenamePrefix}.csv`);
}

export function exportMovimentacoesSaidaToExcel(
  rows: MovimentacaoSaidaE6Rich[],
  filenamePrefix = "ds-transportes-wms-auditoria-saidas-e6"
): void {
  const matrix: (string | number)[][] = [
    [
      "Data/Hora Saída",
      "Código Lido",
      "Descrição",
      "Status",
      "NF Origem",
      "Chave NF Origem",
      "Entrada Origem",
      "Rota",
      "Cidade/UF",
      "Motorista",
      "Conferente",
      "Carga/Veículo",
      "Obs/Estorno",
    ],
    ...rows.map((r) => [
      formatDateTimeBR(r.dataHoraSaida),
      r.codigoItem,
      r.itemDescricao ?? "",
      r.estornada ? "OK (ESTORNADA)" : r.status,
      r.numeroNfOrigem ?? "",
      r.chaveNfeOrigem || "",
      r.dataEntradaOrigem ? formatDateTimeBR(r.dataEntradaOrigem) : "",
      r.rotaNome ?? "",
      r.cidadeUf,
      r.motoristaNome ?? "",
      r.conferenteCodigo
        ? `${r.conferenteNome || ""} (${r.conferenteCodigo})`
        : r.conferenteNome ?? "",
      r.cargaVeiculo ?? "",
      r.estornoMotivo ?? "",
    ]),
  ];

  const xlsxBytes = buildMinimalXlsx("Auditoria Saidas E6", matrix);
  const blob = new Blob([xlsxBytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  triggerDownload(blob, `${filenamePrefix}.xlsx`);
}

export async function exportMovimentacoesSaidaToPDF(
  rows: MovimentacaoSaidaE6Rich[],
  periodoLabel: string,
  empresaConfig?: EmpresaConfig | null,
  filenamePrefix = "ds-transportes-wms-auditoria-saidas-e6"
): Promise<void> {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default;

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const startY = await renderCompanyCenteredHeader(doc, {
    empresa: empresaConfig,
    titulo: "AUDITORIA DE SAÍDAS E RASTREIO FIFO (ETAPA E6)",
    subtitulo: `Período: ${periodoLabel}   |   Movimentações: ${rows.length}`,
  });

  autoTable(doc, {
    startY: startY + 1.5,
    head: [
      [
        "Data/Hora",
        "Código Lido",
        "Status",
        "NF / Origem",
        "Cidade/UF / Rota",
        "Motorista",
        "Conferente",
        "Carga/Veículo",
      ],
    ],
    body: rows.map((r) => [
      formatDateTimeBR(r.dataHoraSaida),
      r.itemDescricao ? `${r.codigoItem}\n${r.itemDescricao}` : r.codigoItem,
      r.estornada ? "OK\n(Estornada)" : r.status,
      r.numeroNfOrigem
        ? `NF ${r.numeroNfOrigem}\n${r.chaveNfeOrigem.slice(-12)}`
        : r.chaveNfeOrigem || "—",
      r.rotaNome ? `${r.cidadeUf}\n${r.rotaNome}` : r.cidadeUf || "—",
      r.motoristaNome || "—",
      r.conferenteCodigo
        ? `${r.conferenteNome || ""}\n(${r.conferenteCodigo})`
        : r.conferenteNome || "—",
      r.cargaVeiculo || "—",
    ]),
    styles: { fontSize: 7.5, cellPadding: 2.2, valign: "middle" },
    headStyles: { fillColor: [11, 28, 38], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [244, 247, 249] },
  });

  doc.save(`${filenamePrefix}.pdf`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
