import type {
  CteDocumento,
  CteParsedData,
  DocumentoVinculado,
  MdfeDocumento,
  MdfeParsedData,
  NotaFiscal,
} from "@/types/wms";

export interface CteTreeBranch {
  cte: CteDocumento;
  notasFiscais: NotaFiscal[];
  vinculos: DocumentoVinculado[];
  totalVinculadasEsperadas: number;
  xmlRecebidosCount: number;
  aguardandoXmlChaves: string[];
}

export interface MdfeTreeGroup {
  mdfe: MdfeDocumento;
  ctes: CteTreeBranch[];
  notasDiretas: NotaFiscal[];
  vinculos: DocumentoVinculado[];
  totalNfsVinculadas: number;
  xmlRecebidosCount: number;
  aguardandoXmlChaves: string[];
}

export interface DocumentTreeViewModel {
  mdfeGroups: MdfeTreeGroup[];
  standaloneCtes: CteTreeBranch[];
  standaloneNfs: NotaFiscal[];
  cteById: Map<string, CteDocumento>;
  mdfeById: Map<string, MdfeDocumento>;
}

function isXmlReceivedOrigin(nf: NotaFiscal): boolean {
  return (
    nf.origemDados !== "PENDENTE_XML" &&
    nf.origemDados !== "PENDENTE_CONSULTA" &&
    nf.statusConsulta !== "PENDENTE_XML"
  );
}

/**
 * Agrupa hierarquicamente MDF-e (58) -> CT-e (57) -> NF-e (55) + chaves AGUARDANDO_XML.
 * Usado de forma consistente na Entrada (Etapa 1), Recebimento e Estoque & Rastreio.
 */
export function buildDocumentTreeGroups(params: {
  notasFiscais: NotaFiscal[];
  mdfeDocumentos?: MdfeDocumento[];
  cteDocumentos?: CteDocumento[];
  documentosVinculados?: DocumentoVinculado[];
}): DocumentTreeViewModel {
  const mdfes = (params.mdfeDocumentos ?? []).filter((m) => m.ativo !== false);
  const ctes = (params.cteDocumentos ?? []).filter((c) => c.ativo !== false);
  const vinculos = (params.documentosVinculados ?? []).filter(
    (v) => v.ativo !== false
  );
  const nfs = params.notasFiscais.filter((n) => n.ativo !== false);

  const mdfeById = new Map(mdfes.map((m) => [m.id, m]));
  const cteById = new Map(ctes.map((c) => [c.id, c]));

  const cteVinculosByParent = new Map<string, DocumentoVinculado[]>();
  const mdfeVinculosByParent = new Map<string, DocumentoVinculado[]>();
  for (const v of vinculos) {
    if (v.documentoPaiTipo === "CTE") {
      const list = cteVinculosByParent.get(v.documentoPaiId) ?? [];
      list.push(v);
      cteVinculosByParent.set(v.documentoPaiId, list);
    } else {
      const list = mdfeVinculosByParent.get(v.documentoPaiId) ?? [];
      list.push(v);
      mdfeVinculosByParent.set(v.documentoPaiId, list);
    }
  }

  const nfByChave = new Map(nfs.map((n) => [n.chaveAcesso, n]));

  function buildCteBranch(cte: CteDocumento): CteTreeBranch {
    const cteVinc = cteVinculosByParent.get(cte.id) ?? [];
    const linkedChaves = new Set(
      cteVinc.filter((v) => v.modeloFilho === "55").map((v) => v.chaveFilha)
    );

    const branchNfs = nfs.filter(
      (n) => n.cteId === cte.id || linkedChaves.has(n.chaveAcesso)
    );
    const branchNfsUnique = Array.from(
      new Map(branchNfs.map((n) => [n.id, n])).values()
    );

    const aguardandoXmlChaves = cteVinc
      .filter((v) => {
        if (v.modeloFilho !== "55") return false;
        const foundNf = nfByChave.get(v.chaveFilha);
        if (!foundNf) return true;
        return !isXmlReceivedOrigin(foundNf);
      })
      .map((v) => v.chaveFilha);

    const totalVinculadasEsperadas = Math.max(
      branchNfsUnique.length +
        cteVinc.filter((v) => v.modeloFilho === "55" && !nfByChave.has(v.chaveFilha))
          .length,
      branchNfsUnique.length
    );

    const xmlRecebidosCount = branchNfsUnique.filter(isXmlReceivedOrigin).length;

    return {
      cte,
      notasFiscais: branchNfsUnique,
      vinculos: cteVinc,
      totalVinculadasEsperadas,
      xmlRecebidosCount,
      aguardandoXmlChaves,
    };
  }

  const usedNfIds = new Set<string>();
  const usedCteIds = new Set<string>();

  const mdfeGroups: MdfeTreeGroup[] = [];
  for (const mdfe of mdfes) {
    const mdfeVinc = mdfeVinculosByParent.get(mdfe.id) ?? [];
    const mdfeChildCteKeys = new Set(
      mdfeVinc.filter((v) => v.modeloFilho === "57").map((v) => v.chaveFilha)
    );
    const mdfeChildNfKeys = new Set(
      mdfeVinc.filter((v) => v.modeloFilho === "55").map((v) => v.chaveFilha)
    );

    const ctesDoMdfe = ctes.filter(
      (c) => c.mdfeId === mdfe.id || mdfeChildCteKeys.has(c.chave)
    );
    const cteBranches: CteTreeBranch[] = [];
    for (const c of ctesDoMdfe) {
      const branch = buildCteBranch(c);
      if (
        branch.notasFiscais.length > 0 ||
        branch.vinculos.length > 0 ||
        nfs.length === 0
      ) {
        cteBranches.push(branch);
        usedCteIds.add(c.id);
        for (const nf of branch.notasFiscais) usedNfIds.add(nf.id);
      }
    }

    const notasDiretas = nfs.filter(
      (n) =>
        !usedNfIds.has(n.id) &&
        (n.mdfeId === mdfe.id || mdfeChildNfKeys.has(n.chaveAcesso))
    );
    for (const nf of notasDiretas) usedNfIds.add(nf.id);

    const aguardandoXmlChaves = mdfeVinc
      .filter((v) => {
        if (v.modeloFilho === "57") {
          return !ctes.some((c) => c.chave === v.chaveFilha);
        }
        const foundNf = nfByChave.get(v.chaveFilha);
        if (!foundNf) return true;
        return !isXmlReceivedOrigin(foundNf);
      })
      .map((v) => v.chaveFilha);

    const totalNfsVinculadas =
      cteBranches.reduce((acc, b) => acc + b.totalVinculadasEsperadas, 0) +
      notasDiretas.length +
      mdfeVinc.filter((v) => v.modeloFilho === "55" && !nfByChave.has(v.chaveFilha))
        .length;

    const xmlRecebidosCount =
      cteBranches.reduce((acc, b) => acc + b.xmlRecebidosCount, 0) +
      notasDiretas.filter(isXmlReceivedOrigin).length;

    if (
      cteBranches.length > 0 ||
      notasDiretas.length > 0 ||
      mdfeVinc.length > 0
    ) {
      mdfeGroups.push({
        mdfe,
        ctes: cteBranches,
        notasDiretas,
        vinculos: mdfeVinc,
        totalNfsVinculadas,
        xmlRecebidosCount,
        aguardandoXmlChaves,
      });
    }
  }

  const standaloneCtes: CteTreeBranch[] = [];
  for (const c of ctes) {
    if (usedCteIds.has(c.id)) continue;
    const branch = buildCteBranch(c);
    if (branch.notasFiscais.length > 0 || branch.vinculos.length > 0) {
      standaloneCtes.push(branch);
      usedCteIds.add(c.id);
      for (const nf of branch.notasFiscais) usedNfIds.add(nf.id);
    }
  }

  const standaloneNfs = nfs.filter((n) => !usedNfIds.has(n.id));

  return {
    mdfeGroups,
    standaloneCtes,
    standaloneNfs,
    cteById,
    mdfeById,
  };
}

/**
 * Helpers puros para protótipo (localStorage) mantendo upsert pela chave de 44 dígitos
 * e preenchimento automático de cteId / mdfeId + AGUARDANDO_XML -> VINCULADO.
 */
export function upsertMdfeTreePrototype(params: {
  mdfeDocumentos: MdfeDocumento[];
  cteDocumentos: CteDocumento[];
  notasFiscais: NotaFiscal[];
  documentosVinculados: DocumentoVinculado[];
  parsed: MdfeParsedData;
  makeId: (prefix: string) => string;
  nowISO: string;
}): {
  mdfe: MdfeDocumento;
  mdfeDocumentos: MdfeDocumento[];
  cteDocumentos: CteDocumento[];
  notasFiscais: NotaFiscal[];
  documentosVinculados: DocumentoVinculado[];
} {
  const { parsed, makeId, nowISO } = params;
  const existing = params.mdfeDocumentos.find((m) => m.chave === parsed.chave);
  const mdfeId = existing?.id ?? makeId("mdfe");

  const nextMdfe: MdfeDocumento = existing
    ? {
        ...existing,
        numero: parsed.numero || existing.numero,
        serie: parsed.serie || existing.serie,
        cnpjEmitente: parsed.cnpjEmitente || existing.cnpjEmitente,
        motoristaNome: parsed.motoristaNome ?? existing.motoristaNome,
        placa: parsed.placa ?? existing.placa,
        origemDados: parsed.origemDados,
        atualizadoEm: nowISO,
      }
    : {
        id: mdfeId,
        chave: parsed.chave,
        numero: parsed.numero,
        serie: parsed.serie,
        cnpjEmitente: parsed.cnpjEmitente,
        motoristaNome: parsed.motoristaNome ?? null,
        placa: parsed.placa ?? null,
        origemDados: parsed.origemDados,
        ativo: true,
        criadoEm: nowISO,
        atualizadoEm: nowISO,
      };

  const mdfeDocumentos = existing
    ? params.mdfeDocumentos.map((m) => (m.id === mdfeId ? nextMdfe : m))
    : [nextMdfe, ...params.mdfeDocumentos];

  const cteKeySet = new Set(parsed.chavesCteVinculadas);
  const nfKeySet = new Set(parsed.chavesNfeVinculadas);

  const cteDocumentos = params.cteDocumentos.map((c) =>
    cteKeySet.has(c.chave) ? { ...c, mdfeId, atualizadoEm: nowISO } : c
  );

  const linkedCteIds = new Set(
    cteDocumentos.filter((c) => c.mdfeId === mdfeId).map((c) => c.id)
  );

  const notasFiscais = params.notasFiscais.map((n) =>
    nfKeySet.has(n.chaveAcesso) || (n.cteId && linkedCteIds.has(n.cteId))
      ? { ...n, mdfeId, atualizadoEm: nowISO }
      : n
  );

  let nextVinculos = [...params.documentosVinculados];
  const upsertVinculo = (chaveFilha: string, modeloFilho: "55" | "57") => {
    const alreadyExists =
      modeloFilho === "57"
        ? cteDocumentos.some((c) => c.chave === chaveFilha)
        : notasFiscais.some((n) => n.chaveAcesso === chaveFilha);
    const status: DocumentoVinculado["status"] = alreadyExists
      ? "VINCULADO"
      : "AGUARDANDO_XML";
    const idx = nextVinculos.findIndex(
      (v) =>
        v.documentoPaiTipo === "MDFE" &&
        v.documentoPaiId === mdfeId &&
        v.chaveFilha === chaveFilha
    );
    if (idx >= 0) {
      nextVinculos[idx] = {
        ...nextVinculos[idx],
        status,
        atualizadoEm: nowISO,
      };
    } else {
      nextVinculos = [
        {
          id: makeId("dvinc"),
          documentoPaiTipo: "MDFE",
          documentoPaiId: mdfeId,
          chaveFilha,
          modeloFilho,
          status,
          ativo: true,
          criadoEm: nowISO,
          atualizadoEm: nowISO,
        },
        ...nextVinculos,
      ];
    }
  };

  for (const ck of parsed.chavesCteVinculadas) upsertVinculo(ck, "57");
  for (const nk of parsed.chavesNfeVinculadas) upsertVinculo(nk, "55");

  return {
    mdfe: nextMdfe,
    mdfeDocumentos,
    cteDocumentos,
    notasFiscais,
    documentosVinculados: nextVinculos,
  };
}

export function upsertCteTreePrototype(params: {
  mdfeDocumentos: MdfeDocumento[];
  cteDocumentos: CteDocumento[];
  notasFiscais: NotaFiscal[];
  documentosVinculados: DocumentoVinculado[];
  parsed: CteParsedData;
  makeId: (prefix: string) => string;
  nowISO: string;
}): {
  cte: CteDocumento;
  mdfeId: string | null;
  cteDocumentos: CteDocumento[];
  notasFiscais: NotaFiscal[];
  documentosVinculados: DocumentoVinculado[];
} {
  const { parsed, makeId, nowISO } = params;
  const existing = params.cteDocumentos.find((c) => c.chave === parsed.chave);
  const cteId = existing?.id ?? makeId("cte");

  // Verifica se algum MDF-e já referenciava este CT-e
  const parentMdfeVinc = params.documentosVinculados.find(
    (v) =>
      v.documentoPaiTipo === "MDFE" &&
      v.modeloFilho === "57" &&
      v.chaveFilha === parsed.chave &&
      v.ativo
  );
  const resolvedMdfeId = parentMdfeVinc?.documentoPaiId ?? existing?.mdfeId ?? null;

  const nextCte: CteDocumento = existing
    ? {
        ...existing,
        numero: parsed.numero || existing.numero,
        serie: parsed.serie || existing.serie,
        cnpjTransportadora: parsed.cnpjTransportadora || existing.cnpjTransportadora,
        remetente: parsed.remetente || existing.remetente,
        destinatario: parsed.destinatario || existing.destinatario,
        pesoTotal: parsed.pesoTotal ?? existing.pesoTotal,
        volumesTotal: Math.max(parsed.volumesTotal, existing.volumesTotal),
        mdfeId: resolvedMdfeId,
        origemDados:
          parsed.origemDados === "XML_UPLOAD" || existing.origemDados !== "XML_UPLOAD"
            ? parsed.origemDados
            : existing.origemDados,
        atualizadoEm: nowISO,
      }
    : {
        id: cteId,
        chave: parsed.chave,
        numero: parsed.numero,
        serie: parsed.serie,
        cnpjTransportadora: parsed.cnpjTransportadora,
        remetente: parsed.remetente,
        destinatario: parsed.destinatario,
        pesoTotal: parsed.pesoTotal,
        volumesTotal: parsed.volumesTotal,
        mdfeId: resolvedMdfeId,
        origemDados: parsed.origemDados,
        ativo: true,
        criadoEm: nowISO,
        atualizadoEm: nowISO,
      };

  const cteDocumentos = existing
    ? params.cteDocumentos.map((c) => (c.id === cteId ? nextCte : c))
    : [nextCte, ...params.cteDocumentos];

  const nfKeySet = new Set(parsed.chavesNfeVinculadas);
  const notasFiscais = params.notasFiscais.map((n) =>
    nfKeySet.has(n.chaveAcesso)
      ? {
          ...n,
          cteId,
          mdfeId: n.mdfeId ?? resolvedMdfeId ?? null,
          atualizadoEm: nowISO,
        }
      : n
  );

  let nextVinculos = params.documentosVinculados.map((v) =>
    v.documentoPaiTipo === "MDFE" &&
    v.modeloFilho === "57" &&
    v.chaveFilha === parsed.chave
      ? { ...v, status: "VINCULADO" as const, atualizadoEm: nowISO }
      : v
  );

  for (const nk of parsed.chavesNfeVinculadas) {
    const nfExists = notasFiscais.some((n) => n.chaveAcesso === nk);
    const status: DocumentoVinculado["status"] = nfExists
      ? "VINCULADO"
      : "AGUARDANDO_XML";
    const idx = nextVinculos.findIndex(
      (v) =>
        v.documentoPaiTipo === "CTE" &&
        v.documentoPaiId === cteId &&
        v.chaveFilha === nk
    );
    if (idx >= 0) {
      nextVinculos[idx] = {
        ...nextVinculos[idx],
        status,
        atualizadoEm: nowISO,
      };
    } else {
      nextVinculos = [
        {
          id: makeId("dvinc"),
          documentoPaiTipo: "CTE",
          documentoPaiId: cteId,
          chaveFilha: nk,
          modeloFilho: "55",
          status,
          ativo: true,
          criadoEm: nowISO,
          atualizadoEm: nowISO,
        },
        ...nextVinculos,
      ];
    }
  }

  return {
    cte: nextCte,
    mdfeId: resolvedMdfeId,
    cteDocumentos,
    notasFiscais,
    documentosVinculados: nextVinculos,
  };
}

export function resolveNfTreeLinksPrototype(params: {
  chaveAcesso: string;
  cteDocumentos: CteDocumento[];
  documentosVinculados: DocumentoVinculado[];
  nowISO: string;
}): {
  cteId: string | null;
  mdfeId: string | null;
  documentosVinculados: DocumentoVinculado[];
} {
  const { chaveAcesso, cteDocumentos, documentosVinculados, nowISO } = params;
  const cteVinc = documentosVinculados.find(
    (v) =>
      v.documentoPaiTipo === "CTE" &&
      v.modeloFilho === "55" &&
      v.chaveFilha === chaveAcesso &&
      v.ativo
  );
  const mdfeVinc = documentosVinculados.find(
    (v) =>
      v.documentoPaiTipo === "MDFE" &&
      v.modeloFilho === "55" &&
      v.chaveFilha === chaveAcesso &&
      v.ativo
  );

  const cteId = cteVinc?.documentoPaiId ?? null;
  const cteDoc = cteId ? cteDocumentos.find((c) => c.id === cteId) : undefined;
  const mdfeId = mdfeVinc?.documentoPaiId ?? cteDoc?.mdfeId ?? null;

  const updatedVinculos = documentosVinculados.map((v) =>
    v.chaveFilha === chaveAcesso && v.modeloFilho === "55"
      ? { ...v, status: "VINCULADO" as const, atualizadoEm: nowISO }
      : v
  );

  return { cteId, mdfeId, documentosVinculados: updatedVinculos };
}
