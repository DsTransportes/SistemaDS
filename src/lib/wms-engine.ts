import { parseNfeAccessKey } from "@/lib/nfe-parser";
import {
  normalizeCnpjPostel,
  normalizeDriverNamePostel,
  normalizePhonePostel,
  normalizePlatePostel,
  normalizeSingleLinePostel,
  sanitizeBarcodeOrKeyPostel,
} from "@/lib/postel";
import { verifyPasswordSecure } from "@/lib/security/crypto";
import {
  getMasterAdminEmail,
  hasAnyAdminPermission,
  hasPermission,
  isMasterAdminUser,
} from "@/lib/security/permissions";
import type {
  AuditoriaLog,
  AuxiliarSessao,
  Bipagem,
  ConferenciaCargaItem,
  EmpresaConfig,
  MetodoLeitura,
  NfItem,
  NFeParsedData,
  NotaFiscal,
  PerfilUsuario,
  RegistroEnviado,
  ScanResult,
  SessaoConferencia,
  StatusNF,
  Usuario,
  VolumeNF,
  WmsStoreState,
} from "@/types/wms";

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function nowISO(): string {
  return new Date().toISOString();
}

function makeSessionCode(tipo: "ENTRADA" | "SAIDA", existingCount: number): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const seq = String(existingCount + 1).padStart(3, "0");
  return `${tipo === "ENTRADA" ? "ENT" : "SAI"}-${y}${m}${day}-${seq}`;
}

export function isAdminRole(perfil?: PerfilUsuario | null): boolean {
  return perfil === "ADMIN" || perfil === "AUTORIZADO_GESTAO";
}

export function generateUniquePersonalCode(
  perfil: PerfilUsuario,
  existingUsers: Usuario[]
): string {
  const prefix = perfil === "CONFERENTE" ? "CONF" : "ADM";
  const used = new Set(existingUsers.map((u) => u.codigoPessoal.toUpperCase()));
  for (let i = 0; i < 200; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const candidate = `${prefix}-${num}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${prefix}-${String(Date.now()).slice(-4)}`;
}

export function appendAuditLog(
  state: WmsStoreState,
  entry: Omit<AuditoriaLog, "id" | "criadoEm">
): AuditoriaLog[] {
  const newLog: AuditoriaLog = {
    ...entry,
    id: makeId("aud"),
    criadoEm: nowISO(),
  };
  return [newLog, ...state.auditoriaLogs];
}

export async function authenticateUser(
  state: WmsStoreState,
  email: string,
  password: string
): Promise<
  | { ok: true; user: Usuario; nextState: WmsStoreState }
  | { ok: false; message: string; nextState: WmsStoreState }
> {
  const normalized = email.trim().toLowerCase();
  const user = state.usuarios.find(
    (u) => !u.excluido && u.email.toLowerCase() === normalized
  );

  if (!user) {
    return {
      ok: false,
      message: "E-mail ou senha inválidos.",
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "ACESSO",
          acao: "LOGIN_FALHA_DESCONHECIDO",
          tabelaAfetada: "usuarios",
          atorNome: normalized,
          detalhes: `Tentativa de login com e-mail não cadastrado: ${normalized}.`,
        }),
      },
    };
  }

  if (!user.ativo) {
    return {
      ok: false,
      message:
        "Acesso bloqueado: esta conta foi inativada pela gestão. Procure o escritório da DS Transportes.",
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "ACESSO",
          acao: "LOGIN_BLOQUEADO_USUARIO_INATIVO",
          tabelaAfetada: "usuarios",
          registroId: user.id,
          atorId: user.id,
          atorNome: user.nome,
          atorCodigo: user.codigoPessoal,
          atorPerfil: user.perfil,
          detalhes: `Tentativa de acesso bloqueada imediatamente para usuário inativo (${user.codigoPessoal}).`,
        }),
      },
    };
  }

  const valid = await verifyPasswordSecure(password, user.passwordHash);
  if (!valid) {
    return {
      ok: false,
      message: "E-mail ou senha inválidos.",
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "ACESSO",
          acao: "LOGIN_SENHA_INCORRETA",
          tabelaAfetada: "usuarios",
          registroId: user.id,
          atorId: user.id,
          atorNome: user.nome,
          atorCodigo: user.codigoPessoal,
          atorPerfil: user.perfil,
          detalhes: `Tentativa de login com senha incorreta para ${user.email}.`,
        }),
      },
    };
  }

  const ts = nowISO();
  const updatedUser: Usuario = { ...user, ultimoLoginEm: ts };
  const nextState: WmsStoreState = {
    ...state,
    usuarios: state.usuarios.map((u) => (u.id === user.id ? updatedUser : u)),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "ACESSO",
      acao: "LOGIN_SUCESSO",
      tabelaAfetada: "usuarios",
      registroId: user.id,
      atorId: user.id,
      atorNome: user.nome,
      atorCodigo: user.codigoPessoal,
      atorPerfil: user.perfil,
      detalhes: `Login autenticado (${user.perfil} / ${user.codigoPessoal}).`,
    }),
  };

  return { ok: true, user: updatedUser, nextState };
}

export function userCanAccessSession(
  user: Usuario,
  sessao: SessaoConferencia
): boolean {
  if (!user.ativo) return false;
  if (
    isMasterAdminUser(user) ||
    hasPermission(user, "monitoramentoAoVivo") ||
    hasPermission(user, "recebimentoPrazos") ||
    hasPermission(user, "estoqueAutorizarEnvio")
  ) {
    return true;
  }
  const requiredPerm =
    sessao.tipoOperacao === "ENTRADA"
      ? "conferenciaEntrada"
      : "conferenciaSaida";
  if (!hasPermission(user, requiredPerm)) return false;
  if (sessao.conferentePrincipalId === user.id) return true;
  return sessao.auxiliares.some((a) => a.usuarioId === user.id);
}

export function createEntrySession(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    motoristaNome: string;
    placaVeiculo: string;
    auxiliaresIds: string[];
    nfs: NFeParsedData[];
  }
): { ok: true; sessionId: string; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!actor.ativo || !hasPermission(actor, "conferenciaEntrada")) {
    return {
      ok: false,
      message: `Usuário sem permissão para Conferência de Entrada (solicite ao ADM ${getMasterAdminEmail()}).`,
    };
  }
  if (params.nfs.length === 0) {
    return { ok: false, message: "Leia ao menos uma NF-e de 44 dígitos para iniciar." };
  }

  // Verificar duplicidade de NF ativa/armazenada (permitindo vincular pré-cadastro AGUARDANDO_INICIO do XML)
  const preRegisteredByKey = new Map<string, NotaFiscal>();
  for (const nfItem of params.nfs) {
    const existing = state.notasFiscais.find((n) => n.chaveAcesso === nfItem.chaveAcesso);
    if (existing) {
      if (existing.status === "AGUARDANDO_INICIO") {
        preRegisteredByKey.set(nfItem.chaveAcesso, existing);
      } else {
        return {
          ok: false,
          message: `NF ${nfItem.numeroNf} (chave ${nfItem.chaveAcesso.slice(-8)}) já está registrada no sistema com status ${existing.status}.`,
        };
      }
    }
  }

  const ts = nowISO();
  const sessionId = makeId("ses-ent");
  const codigoSessao = makeSessionCode(
    "ENTRADA",
    state.sessoes.filter((s) => s.tipoOperacao === "ENTRADA").length
  );
  const plate = normalizePlatePostel(params.placaVeiculo);
  const driverClean = normalizeDriverNamePostel(params.motoristaNome);

  const auxiliares: AuxiliarSessao[] = params.auxiliaresIds
    .map((id) => state.usuarios.find((u) => u.id === id && u.ativo && !u.excluido))
    .filter((u): u is Usuario => Boolean(u && u.id !== actor.id))
    .map((u) => ({
      usuarioId: u.id,
      nome: u.nome,
      codigoPessoal: u.codigoPessoal,
      adicionadoEm: ts,
      adicionadoPor: actor.id,
    }));

  const newSessao: SessaoConferencia = {
    id: sessionId,
    codigoSessao,
    tipoOperacao: "ENTRADA",
    motoristaNome: driverClean,
    placaVeiculo: plate,
    conferentePrincipalId: actor.id,
    conferentePrincipalNome: actor.nome,
    conferentePrincipalCodigo: actor.codigoPessoal,
    auxiliares,
    status: "EM_CONFERENCIA",
    dataHoraAbertura: ts,
    dataHoraInicio: ts,
    dataHoraFim: null,
    ativo: true,
  };

  const newNfs: NotaFiscal[] = [];
  const linkedPreIds = new Set<string>();
  const newVolumes: VolumeNF[] = [];
  const newNfItens: NfItem[] = [];

  for (const parsed of params.nfs) {
    const preNf = preRegisteredByKey.get(parsed.chaveAcesso);
    if (preNf) {
      linkedPreIds.add(preNf.id);
      continue;
    }

    const nfId = makeId("nf");
    const derivedStatusConsulta =
      parsed.statusConsulta ??
      (parsed.origemDados === "PENDENTE_XML" || parsed.origemDados === "PENDENTE_CONSULTA"
        ? "PENDENTE_XML"
        : parsed.origemDados === "XML_UPLOAD" || parsed.origemDados === "EXTERNAL_API"
        ? "COMPLETA"
        : "RESUMIDA");

    newNfs.push({
      id: nfId,
      chaveAcesso: parsed.chaveAcesso,
      numeroNf: parsed.numeroNf,
      serie: parsed.serie,
      ufEmitente: parsed.ufEmitente,
      aammEmissao: parsed.aammEmissao,
      emitenteRazaoSocial: parsed.emitenteRazaoSocial,
      emitenteNomeFantasia: parsed.emitenteNomeFantasia ?? null,
      emitenteCnpj: parsed.emitenteCnpj,
      destinatarioNome: parsed.destinatarioNome,
      destinatarioDocumento: parsed.destinatarioDocumento,
      destinatarioCidade: parsed.destinatarioCidade,
      destinatarioUf: parsed.destinatarioUf,
      origemDados: parsed.origemDados,
      statusConsulta: derivedStatusConsulta,
      dataEmissao: parsed.dataEmissao ?? null,
      transportadoraCnpj: parsed.transportadoraCnpj ?? null,
      transportadoraNome: parsed.transportadoraNome ?? null,
      dsTransportesConstaNaNota: parsed.dsTransportesConstaNaNota ?? null,
      sessaoEntradaId: sessionId,
      motoristaEntrada: driverClean,
      placaEntrada: plate,
      conferenteEntradaResumo: `${actor.nome} (${actor.codigoPessoal})`,
      quantidadeVolumesEsperada: parsed.quantidadeVolumesEsperada,
      quantidadeVolumesConferidaEntrada: 0,
      quantidadeVolumesConferidaSaida: 0,
      status: "EM_CONFERENCIA",
      ativo: true,
      criadoEm: ts,
      atualizadoEm: ts,
    });

    for (const it of parsed.itens ?? []) {
      newNfItens.push({
        id: makeId("nfi"),
        nfId,
        cProd: it.cProd,
        cEan: it.cEan,
        cEanTrib: it.cEanTrib,
        xProd: it.xProd,
        uCom: it.uCom,
        qCom: it.qCom,
        qConferida: 0,
        status: "PENDENTE",
        confirmadoManual: false,
        ativo: true,
      });
    }

    parsed.codigosVolumes.forEach((barcode, idx) => {
      newVolumes.push({
        id: makeId("vol"),
        notaFiscalId: nfId,
        numeroSequencial: idx + 1,
        codigoBarras: barcode.toUpperCase(),
        descricaoEtiqueta: `Volume ${idx + 1}/${parsed.quantidadeVolumesEsperada} — NF ${parsed.numeroNf}`,
        conferidoEntrada: false,
        conferidoSaida: false,
        ativo: true,
      });
    });
  }

  const nextState: WmsStoreState = {
    ...state,
    sessoes: [newSessao, ...state.sessoes],
    notasFiscais: [
      ...newNfs,
      ...state.notasFiscais.map((n) =>
        linkedPreIds.has(n.id)
          ? {
              ...n,
              sessaoEntradaId: sessionId,
              motoristaEntrada: driverClean,
              placaEntrada: plate,
              conferenteEntradaResumo: `${actor.nome} (${actor.codigoPessoal})`,
              status: "EM_CONFERENCIA" as StatusNF,
              atualizadoEm: ts,
            }
          : n
      ),
    ],
    nfItens: [...state.nfItens, ...newNfItens],
    volumes: [...newVolumes, ...state.volumes],
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "CONFERENCIA_ENTRADA_INICIADA",
      tabelaAfetada: "sessoes_conferencia",
      registroId: sessionId,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `Sessão ${codigoSessao} iniciada (Placa ${plate}, Motorista ${driverClean}, ${params.nfs.length} NF(s)).`,
      dadosNovos: {
        codigoSessao,
        placa: plate,
        nfs: params.nfs.map((n) => n.numeroNf),
      },
    }),
  };

  return { ok: true, sessionId, nextState };
}

export function createOutboundSession(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    motoristaNome: string;
    placaVeiculo: string;
    auxiliaresIds: string[];
    notaFiscalIds: string[];
  }
): { ok: true; sessionId: string; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!actor.ativo || !hasPermission(actor, "conferenciaSaida")) {
    return {
      ok: false,
      message: `Usuário sem permissão para Conferência de Saída (solicite ao ADM ${getMasterAdminEmail()}).`,
    };
  }
  const targetNfs = state.notasFiscais.filter(
    (n) => params.notaFiscalIds.includes(n.id) && n.status === "AUTORIZADA_PARA_ENVIO"
  );
  if (targetNfs.length === 0) {
    return {
      ok: false,
      message: "Selecione ao menos uma NF com status AUTORIZADA_PARA_ENVIO.",
    };
  }

  const ts = nowISO();
  const sessionId = makeId("ses-sai");
  const codigoSessao = makeSessionCode(
    "SAIDA",
    state.sessoes.filter((s) => s.tipoOperacao === "SAIDA").length
  );
  const plate = normalizePlatePostel(params.placaVeiculo);
  const driverClean = normalizeDriverNamePostel(params.motoristaNome);

  const auxiliares: AuxiliarSessao[] = params.auxiliaresIds
    .map((id) => state.usuarios.find((u) => u.id === id && u.ativo && !u.excluido))
    .filter((u): u is Usuario => Boolean(u && u.id !== actor.id))
    .map((u) => ({
      usuarioId: u.id,
      nome: u.nome,
      codigoPessoal: u.codigoPessoal,
      adicionadoEm: ts,
      adicionadoPor: actor.id,
    }));

  const newSessao: SessaoConferencia = {
    id: sessionId,
    codigoSessao,
    tipoOperacao: "SAIDA",
    motoristaNome: driverClean,
    placaVeiculo: plate,
    conferentePrincipalId: actor.id,
    conferentePrincipalNome: actor.nome,
    conferentePrincipalCodigo: actor.codigoPessoal,
    auxiliares,
    status: "EM_CONFERENCIA",
    dataHoraAbertura: ts,
    dataHoraInicio: ts,
    dataHoraFim: null,
    ativo: true,
  };

  const nfIdSet = new Set(targetNfs.map((n) => n.id));
  const nextState: WmsStoreState = {
    ...state,
    sessoes: [newSessao, ...state.sessoes],
    notasFiscais: state.notasFiscais.map((n) =>
      nfIdSet.has(n.id) ? { ...n, sessaoSaidaId: sessionId, atualizadoEm: ts } : n
    ),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "CONFERENCIA_SAIDA_INICIADA",
      tabelaAfetada: "sessoes_conferencia",
      registroId: sessionId,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `Expedição ${codigoSessao} aberta (Placa ${plate}, Motorista ${driverClean}, ${targetNfs.length} NF(s)).`,
    }),
  };

  return { ok: true, sessionId, nextState };
}

export async function addAuxiliaryToSession(
  state: WmsStoreState,
  actor: Usuario,
  sessaoId: string,
  identificador: string,
  senhaOpcional?: string
): Promise<{ ok: true; nextState: WmsStoreState; added: AuxiliarSessao } | { ok: false; message: string }> {
  const sessao = state.sessoes.find((s) => s.id === sessaoId);
  if (!sessao) return { ok: false, message: "Sessão não encontrada." };
  if (!userCanAccessSession(actor, sessao)) {
    return { ok: false, message: "Sem permissão para alterar esta sessão." };
  }

  const clean = identificador.trim();
  const target = state.usuarios.find(
    (u) =>
      !u.excluido &&
      (u.codigoPessoal.toUpperCase() === clean.toUpperCase() ||
        u.email.toLowerCase() === clean.toLowerCase())
  );

  if (!target) {
    return { ok: false, message: "Conferente não encontrado pelo código ou e-mail informado." };
  }
  if (!target.ativo) {
    return {
      ok: false,
      message: `Usuário ${target.nome} (${target.codigoPessoal}) está INATIVO e bloqueado para operação.`,
    };
  }
  if (target.email.toLowerCase() === clean.toLowerCase() && senhaOpcional !== undefined) {
    const valid = await verifyPasswordSecure(senhaOpcional, target.passwordHash);
    if (!valid) {
      return { ok: false, message: "Senha do auxiliar inválida." };
    }
  }
  if (
    target.id === sessao.conferentePrincipalId ||
    sessao.auxiliares.some((a) => a.usuarioId === target.id)
  ) {
    return { ok: false, message: `${target.nome} já está vinculado nesta sessão.` };
  }

  const added: AuxiliarSessao = {
    usuarioId: target.id,
    nome: target.nome,
    codigoPessoal: target.codigoPessoal,
    adicionadoEm: nowISO(),
    adicionadoPor: actor.id,
  };

  const nextState: WmsStoreState = {
    ...state,
    sessoes: state.sessoes.map((s) =>
      s.id === sessaoId ? { ...s, auxiliares: [...s.auxiliares, added] } : s
    ),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "AUXILIAR_VINCULADO",
      tabelaAfetada: "sessoes_conferencia",
      registroId: sessaoId,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `Auxiliar ${target.nome} (${target.codigoPessoal}) adicionado à sessão ${sessao.codigoSessao}.`,
    }),
  };

  return { ok: true, nextState, added };
}

export function processAtomicScan(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    sessaoId: string;
    codigoBarras?: string;
    itemId?: string;
    confirmacaoManual?: boolean;
    metodoLeitura?: MetodoLeitura;
  }
): { result: ScanResult; nextState: WmsStoreState } {
  if (!actor.ativo) {
    return {
      result: {
        ok: false,
        code: "UNAUTHORIZED",
        message: "Conta inativa: bipagem bloqueada imediatamente.",
      },
      nextState: state,
    };
  }

  const sessao = state.sessoes.find((s) => s.id === params.sessaoId && s.ativo);
  if (!sessao) {
    return {
      result: {
        ok: false,
        code: "SESSION_NOT_FOUND",
        message: "Sessão de conferência não encontrada.",
      },
      nextState: state,
    };
  }

  if (!userCanAccessSession(actor, sessao)) {
    return {
      result: {
        ok: false,
        code: "UNAUTHORIZED",
        message: "Você não está vinculado a esta conferência.",
      },
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "BIPAGEM_ANTIFRAUDE",
          acao: "TENTATIVA_ACESSO_SESSAO_NAO_AUTORIZADA",
          tabelaAfetada: "sessoes_conferencia",
          registroId: sessao.id,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `Tentativa bloqueada de bipar na sessão ${sessao.codigoSessao} sem vínculo.`,
        }),
      },
    };
  }

  const requiredScanPerm =
    sessao.tipoOperacao === "ENTRADA"
      ? "conferenciaEntrada"
      : "conferenciaSaida";
  if (!hasPermission(actor, requiredScanPerm)) {
    return {
      result: {
        ok: false,
        code: "UNAUTHORIZED",
        message: `Conta sem permissão para bipagem de ${
          sessao.tipoOperacao === "ENTRADA" ? "Entrada" : "Saída"
        } (solicite ao ADM Master).`,
      },
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "BIPAGEM_ANTIFRAUDE",
          acao: "TENTATIVA_BIP_SEM_PERMISSAO",
          tabelaAfetada: "sessoes_conferencia",
          registroId: sessao.id,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `Tentativa bloqueada na sessão ${sessao.codigoSessao}: conta sem permissão ${requiredScanPerm}.`,
        }),
      },
    };
  }

  if (sessao.status !== "ABERTA" && sessao.status !== "EM_CONFERENCIA") {
    return {
      result: {
        ok: false,
        code: "INVALID_STATE",
        message:
          'Conferência está fechada. Clique em "Reabrir para Adicionar Produtos" para incluir itens.',
      },
      nextState: state,
    };
  }

  const barcodeClean = sanitizeBarcodeOrKeyPostel(params.codigoBarras ?? "").toUpperCase();
  const sessionNfs = state.notasFiscais.filter((nf) =>
    sessao.tipoOperacao === "ENTRADA"
      ? nf.sessaoEntradaId === sessao.id
      : nf.sessaoSaidaId === sessao.id && nf.status === "AUTORIZADA_PARA_ENVIO"
  );
  const sessionNfIds = new Set(sessionNfs.map((n) => n.id));
  const sessionNfItens = state.nfItens.filter(
    (it) => it.ativo && sessionNfIds.has(it.nfId)
  );

  // Fluxo A: Confirmação manual de item sem GTIN / etiqueta rasgada
  if (sessao.tipoOperacao === "ENTRADA" && params.confirmacaoManual && params.itemId) {
    const targetItem = sessionNfItens.find((i) => i.id === params.itemId);
    if (!targetItem) {
      return {
        result: {
          ok: false,
          code: "VOLUME_NOT_IN_SESSION",
          message: "Item não pertence a esta NF",
        },
        nextState: state,
      };
    }
    if (targetItem.qConferida >= targetItem.qCom) {
      return {
        result: {
          ok: false,
          code: "DUPLICATE_SCAN",
          message: `Produto ${targetItem.xProd} já está 100% conferido.`,
        },
        nextState: state,
      };
    }

    const nf = sessionNfs.find((n) => n.id === targetItem.nfId)!;
    const ts = nowISO();
    const updatedItem: NfItem = {
      ...targetItem,
      qConferida: targetItem.qCom,
      status: "CONFERIDO",
      conferidoEm: ts,
      conferidoPorId: actor.id,
      conferidoPor: actor.codigoPessoal,
      confirmadoManual: true,
    };

    const nextNfItens = state.nfItens.map((i) =>
      i.id === targetItem.id ? updatedItem : i
    );
    const allItemsDone = nextNfItens
      .filter((i) => i.nfId === nf.id && i.ativo)
      .every((i) => i.status === "CONFERIDO");

    const updatedNf: NotaFiscal = {
      ...nf,
      quantidadeVolumesConferidaEntrada: allItemsDone
        ? Math.max(nf.quantidadeVolumesConferidaEntrada, nf.quantidadeVolumesEsperada)
        : nf.quantidadeVolumesConferidaEntrada,
      status: allItemsDone
        ? nf.status === "ARMAZENADA" || nf.status === "AUTORIZADA_PARA_ENVIO" || nf.status === "ENVIADA"
          ? nf.status
          : "CONFERIDA"
        : "EM_CONFERENCIA",
      atualizadoEm: ts,
    };

    const addedAfterReopen = (sessao.reabertaCount ?? 0) > 0;
    const newCargaItem: ConferenciaCargaItem = {
      id: makeId("citem"),
      sessaoId: sessao.id,
      notaFiscalId: nf.id,
      numeroNf: nf.numeroNf,
      volumeId: "",
      nfItemId: targetItem.id,
      bipagemId: null,
      codigoBarras:
        targetItem.cEan !== "SEM GTIN" ? targetItem.cEan : targetItem.cProd || "MANUAL",
      descricaoVolume: `${targetItem.xProd} (${targetItem.qCom}/${targetItem.qCom} ${targetItem.uCom}) [confirmação manual]`,
      conferenteId: actor.id,
      conferenteNome: actor.nome,
      conferenteCodigo: actor.codigoPessoal,
      placaVeiculo: sessao.placaVeiculo,
      motoristaNome: sessao.motoristaNome,
      metodoLeitura: params.metodoLeitura ?? "CAMERA",
      adicionadoAposFechamento: addedAfterReopen,
      bipadoEm: ts,
      removido: false,
    };

    const nextState: WmsStoreState = {
      ...state,
      nfItens: nextNfItens,
      notasFiscais: state.notasFiscais.map((n) => (n.id === nf.id ? updatedNf : n)),
      conferenciaCargaItens: [newCargaItem, ...state.conferenciaCargaItens],
      auditoriaLogs: appendAuditLog(state, {
        categoria: "OPERACAO",
        acao: "ITEM_NF_CONFIRMACAO_MANUAL",
        tabelaAfetada: "nf_itens",
        registroId: targetItem.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `Produto ${targetItem.xProd} (${targetItem.cEan}) da NF ${nf.numeroNf} recebeu confirmação manual por ${actor.nome} (${actor.codigoPessoal}).`,
      }),
    };

    return {
      result: {
        ok: true,
        code: "SCANNED",
        scanKind: "ITEM_PRODUTO",
        message: `Confirmação manual registrada: ${targetItem.xProd} (${targetItem.qCom}/${targetItem.qCom}) — NF ${nf.numeroNf}.`,
        notaFiscal: updatedNf,
        nfItem: updatedItem,
        nfCompleta: allItemsDone,
        bipagem: { conferenteCodigo: actor.codigoPessoal } as Bipagem,
      },
      nextState,
    };
  }

  // Localiza volume pertencente às NFs abertas nesta sessão
  const volume = state.volumes.find(
    (v) => v.codigoBarras.toUpperCase() === barcodeClean && sessionNfIds.has(v.notaFiscalId)
  );

  // Fluxo B: Se não for etiqueta de volume na ENTRADA, tenta cruzar pelo c_ean / c_ean_trib em nf_itens
  if (!volume && sessao.tipoOperacao === "ENTRADA" && sessionNfItens.length > 0) {
    const validBarcode =
      barcodeClean !== "" && barcodeClean !== "SEM GTIN" && barcodeClean !== "SEMGTIN";
    const matchingPendingItem = validBarcode
      ? sessionNfItens.find(
          (i) =>
            (i.cEan.toUpperCase() === barcodeClean ||
              i.cEanTrib.toUpperCase() === barcodeClean) &&
            i.qConferida < i.qCom
        )
      : undefined;

    if (!matchingPendingItem) {
      const alreadyDoneItem = validBarcode
        ? sessionNfItens.find(
            (i) =>
              i.cEan.toUpperCase() === barcodeClean ||
              i.cEanTrib.toUpperCase() === barcodeClean
          )
        : undefined;

      if (alreadyDoneItem) {
        return {
          result: {
            ok: false,
            code: "DUPLICATE_SCAN",
            message: `ALERTA: Quantidade esperada do código ${barcodeClean} (${alreadyDoneItem.xProd}) já foi 100% conferida nesta NF!`,
          },
          nextState: {
            ...state,
            auditoriaLogs: appendAuditLog(state, {
              categoria: "BIPAGEM_ANTIFRAUDE",
              acao: "TENTATIVA_BIP_DUPLICADO",
              tabelaAfetada: "nf_itens",
              registroId: alreadyDoneItem.id,
              atorId: actor.id,
              atorNome: actor.nome,
              atorCodigo: actor.codigoPessoal,
              atorPerfil: actor.perfil,
              detalhes: `Bipagem excedente bloqueada para EAN ${barcodeClean} (${alreadyDoneItem.xProd}).`,
            }),
          },
        };
      }

      return {
        result: {
          ok: false,
          code: "VOLUME_NOT_IN_SESSION",
          message: "Item não pertence a esta NF",
        },
        nextState: {
          ...state,
          auditoriaLogs: appendAuditLog(state, {
            categoria: "BIPAGEM_ANTIFRAUDE",
            acao: "TENTATIVA_BIP_INVALIDO",
            tabelaAfetada: "nf_itens",
            registroId: sessao.id,
            atorId: actor.id,
            atorNome: actor.nome,
            atorCodigo: actor.codigoPessoal,
            atorPerfil: actor.perfil,
            detalhes: `Código ${barcodeClean} rejeitado na sessão ${sessao.codigoSessao}: Item não pertence a esta NF.`,
          }),
        },
      };
    }

    const nf = sessionNfs.find((n) => n.id === matchingPendingItem.nfId)!;
    const ts = nowISO();
    const nextQtd = Math.min(matchingPendingItem.qCom, matchingPendingItem.qConferida + 1);
    const updatedItem: NfItem = {
      ...matchingPendingItem,
      qConferida: nextQtd,
      status: nextQtd >= matchingPendingItem.qCom ? "CONFERIDO" : "PENDENTE",
      conferidoEm: ts,
      conferidoPorId: actor.id,
      conferidoPor: actor.codigoPessoal,
    };

    const nextNfItens = state.nfItens.map((i) =>
      i.id === matchingPendingItem.id ? updatedItem : i
    );
    const allItemsDone = nextNfItens
      .filter((i) => i.nfId === nf.id && i.ativo)
      .every((i) => i.status === "CONFERIDO");

    const updatedNf: NotaFiscal = {
      ...nf,
      quantidadeVolumesConferidaEntrada: allItemsDone
        ? Math.max(nf.quantidadeVolumesConferidaEntrada, nf.quantidadeVolumesEsperada)
        : nf.quantidadeVolumesConferidaEntrada,
      status: allItemsDone
        ? nf.status === "ARMAZENADA" || nf.status === "AUTORIZADA_PARA_ENVIO" || nf.status === "ENVIADA"
          ? nf.status
          : "CONFERIDA"
        : "EM_CONFERENCIA",
      atualizadoEm: ts,
    };

    const addedAfterReopen = (sessao.reabertaCount ?? 0) > 0;
    const newCargaItem: ConferenciaCargaItem = {
      id: makeId("citem"),
      sessaoId: sessao.id,
      notaFiscalId: nf.id,
      numeroNf: nf.numeroNf,
      volumeId: "",
      nfItemId: matchingPendingItem.id,
      bipagemId: null,
      codigoBarras: barcodeClean,
      descricaoVolume: `${matchingPendingItem.xProd} (${nextQtd}/${matchingPendingItem.qCom} ${matchingPendingItem.uCom})`,
      conferenteId: actor.id,
      conferenteNome: actor.nome,
      conferenteCodigo: actor.codigoPessoal,
      placaVeiculo: sessao.placaVeiculo,
      motoristaNome: sessao.motoristaNome,
      metodoLeitura: params.metodoLeitura ?? "CAMERA",
      adicionadoAposFechamento: addedAfterReopen,
      bipadoEm: ts,
      removido: false,
    };

    const nextState: WmsStoreState = {
      ...state,
      nfItens: nextNfItens,
      notasFiscais: state.notasFiscais.map((n) => (n.id === nf.id ? updatedNf : n)),
      conferenciaCargaItens: [newCargaItem, ...state.conferenciaCargaItens],
    };

    return {
      result: {
        ok: true,
        code: "SCANNED",
        scanKind: "ITEM_PRODUTO",
        message: allItemsDone
          ? `Produto ${matchingPendingItem.xProd} (${nextQtd}/${matchingPendingItem.qCom}) — NF ${nf.numeroNf} 100% conferida!`
          : `Produto ${matchingPendingItem.xProd} (${nextQtd}/${matchingPendingItem.qCom}) da NF ${nf.numeroNf} bipado.`,
        notaFiscal: updatedNf,
        nfItem: updatedItem,
        nfCompleta: allItemsDone,
        bipagem: { conferenteCodigo: actor.codigoPessoal } as Bipagem,
      },
      nextState,
    };
  }

  if (!volume) {
    return {
      result: {
        ok: false,
        code: "VOLUME_NOT_IN_SESSION",
        message: "Item não pertence a esta NF",
      },
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "BIPAGEM_ANTIFRAUDE",
          acao: "TENTATIVA_BIP_INVALIDO",
          tabelaAfetada: "bipagens",
          registroId: sessao.id,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `Código ${barcodeClean} rejeitado na sessão ${sessao.codigoSessao} (${sessao.tipoOperacao}): Item não pertence a esta NF.`,
          dadosNovos: { codigoBarras: barcodeClean, sessao: sessao.codigoSessao },
        }),
      },
    };
  }

  const nf = sessionNfs.find((n) => n.id === volume.notaFiscalId)!;

  // Trava atômica UNIQUE (volume_id + tipo_operacao)
  const existingScan = state.bipagens.find(
    (b) =>
      b.volumeId === volume.id &&
      b.tipoOperacao === sessao.tipoOperacao &&
      !b.estornado
  );

  if (existingScan) {
    return {
      result: {
        ok: false,
        code: "DUPLICATE_SCAN",
        message: `ANTIFRAUDE: Volume ${barcodeClean} (NF ${nf.numeroNf}) já foi bipado por ${existingScan.conferenteNome} (${existingScan.conferenteCodigo})!`,
        notaFiscal: nf,
        volume,
      },
      nextState: {
        ...state,
        auditoriaLogs: appendAuditLog(state, {
          categoria: "BIPAGEM_ANTIFRAUDE",
          acao: "TENTATIVA_BIP_DUPLICADO",
          tabelaAfetada: "bipagens",
          registroId: volume.id,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `Duplicidade bloqueada: volume ${barcodeClean} (NF ${nf.numeroNf}, ${sessao.tipoOperacao}) já conferido por ${existingScan.conferenteCodigo}.`,
          dadosNovos: {
            codigoBarras: barcodeClean,
            operacao: sessao.tipoOperacao,
            conferenteOriginal: existingScan.conferenteCodigo,
          },
        }),
      },
    };
  }

  const ts = nowISO();
  const newBipagem: Bipagem = {
    id: makeId("bip"),
    sessaoId: sessao.id,
    notaFiscalId: nf.id,
    numeroNf: nf.numeroNf,
    volumeId: volume.id,
    codigoBarrasLido: barcodeClean,
    tipoOperacao: sessao.tipoOperacao,
    conferenteId: actor.id,
    conferenteNome: actor.nome,
    conferenteCodigo: actor.codigoPessoal,
    metodoLeitura: params.metodoLeitura ?? "CAMERA",
    bipadoEm: ts,
    estornado: false,
  };

  let updatedVolume: VolumeNF = volume;
  let updatedNf: NotaFiscal = nf;
  let nfCompleta = false;
  let newEnviado: RegistroEnviado | null = null;

  const updatedVolumes = state.volumes.map((v) => {
    if (v.id !== volume.id) return v;
    if (sessao.tipoOperacao === "ENTRADA") {
      updatedVolume = {
        ...v,
        conferidoEntrada: true,
        conferidoEntradaEm: ts,
        conferidoEntradaPorId: actor.id,
        conferidoEntradaPorNome: actor.nome,
        conferidoEntradaCodigo: actor.codigoPessoal,
      };
    } else {
      updatedVolume = {
        ...v,
        conferidoSaida: true,
        conferidoSaidaEm: ts,
        conferidoSaidaPorId: actor.id,
        conferidoSaidaPorNome: actor.nome,
        conferidoSaidaCodigo: actor.codigoPessoal,
      };
    }
    return updatedVolume;
  });

  const nfVolumes = updatedVolumes.filter((v) => v.notaFiscalId === nf.id);
  const countDone = nfVolumes.filter((v) =>
    sessao.tipoOperacao === "ENTRADA" ? v.conferidoEntrada : v.conferidoSaida
  ).length;
  nfCompleta =
    nf.quantidadeVolumesEsperada > 0 && countDone >= nf.quantidadeVolumesEsperada;

  const updatedNfs = state.notasFiscais.map((item) => {
    if (item.id !== nf.id) return item;
    if (sessao.tipoOperacao === "ENTRADA") {
      const keepPostReceiptStatus =
        item.status === "ARMAZENADA" ||
        item.status === "AUTORIZADA_PARA_ENVIO" ||
        item.status === "ENVIADA";
      updatedNf = {
        ...item,
        quantidadeVolumesConferidaEntrada: countDone,
        status: keepPostReceiptStatus
          ? item.status
          : nfCompleta
          ? "CONFERIDA"
          : "EM_CONFERENCIA",
        divergenciaObservacao: nfCompleta ? null : item.divergenciaObservacao,
        atualizadoEm: ts,
      };
    } else {
      updatedNf = {
        ...item,
        quantidadeVolumesConferidaSaida: countDone,
        status: nfCompleta ? "ENVIADA" : "AUTORIZADA_PARA_ENVIO",
        enviadaEm: nfCompleta ? ts : item.enviadaEm,
        atualizadoEm: ts,
      };
    }
    return updatedNf;
  });

  if (sessao.tipoOperacao === "SAIDA" && nfCompleta) {
    newEnviado = {
      id: makeId("env"),
      notaFiscalId: nf.id,
      chaveAcesso: nf.chaveAcesso,
      numeroNf: nf.numeroNf,
      emitenteRazaoSocial: nf.emitenteRazaoSocial,
      emitenteNomeFantasia: nf.emitenteNomeFantasia,
      emitenteCnpj: nf.emitenteCnpj,
      destinatarioNome: nf.destinatarioNome,
      destinatarioDocumento: nf.destinatarioDocumento,
      cidadeUfDestino: `${nf.destinatarioCidade}/${nf.destinatarioUf}`,
      quantidadeVolumes: countDone,
      motoristaEntrada: nf.motoristaEntrada ?? "-",
      placaEntrada: nf.placaEntrada ?? "-",
      conferenteEntradaSnapshot: nf.conferenteEntradaResumo ?? "-",
      dataEntrada: nf.criadoEm,
      localizacaoArmazem: nf.localizacaoArmazem,
      dataArmazenamento: nf.recebidoAdmEm,
      dataLimiteEntrega: nf.dataLimiteEntrega,
      motoristaSaida: sessao.motoristaNome,
      placaSaida: sessao.placaVeiculo,
      conferenteSaidaId: actor.id,
      conferenteSaidaSnapshot: `${actor.nome} (${actor.codigoPessoal})`,
      autorizadoPorSnapshot: nf.autorizadaEnvioPor ?? "Escritório",
      dataSaida: ts,
    };
  }

  // Verificar se todas as NFs da sessão de SAÍDA foram finalizadas
  let updatedSessoes = state.sessoes;
  if (sessao.tipoOperacao === "SAIDA") {
    const allSessionNfsSent = updatedNfs
      .filter((n) => n.sessaoSaidaId === sessao.id)
      .every((n) => n.status === "ENVIADA");
    if (allSessionNfsSent) {
      updatedSessoes = state.sessoes.map((s) =>
        s.id === sessao.id
          ? { ...s, status: "FINALIZADA", dataHoraFim: ts }
          : s
      );
    }
  }

  let nextLogs = state.auditoriaLogs;
  const addedAfterReopen =
    sessao.tipoOperacao === "ENTRADA" && (sessao.reabertaCount ?? 0) > 0;

  let nextCargaItens = state.conferenciaCargaItens;
  if (sessao.tipoOperacao === "ENTRADA") {
    const newCargaItem: ConferenciaCargaItem = {
      id: makeId("citem"),
      sessaoId: sessao.id,
      notaFiscalId: nf.id,
      numeroNf: nf.numeroNf,
      volumeId: volume.id,
      bipagemId: newBipagem.id,
      codigoBarras: barcodeClean,
      descricaoVolume:
        volume.descricaoEtiqueta ||
        `Volume ${volume.numeroSequencial}/${nf.quantidadeVolumesEsperada} (NF ${nf.numeroNf})`,
      conferenteId: actor.id,
      conferenteNome: actor.nome,
      conferenteCodigo: actor.codigoPessoal,
      placaVeiculo: sessao.placaVeiculo,
      motoristaNome: sessao.motoristaNome,
      metodoLeitura: params.metodoLeitura ?? "CAMERA",
      adicionadoAposFechamento: addedAfterReopen,
      bipadoEm: ts,
      removido: false,
    };
    nextCargaItens = [newCargaItem, ...state.conferenciaCargaItens];

    if (addedAfterReopen) {
      nextLogs = appendAuditLog(
        { ...state, auditoriaLogs: nextLogs },
        {
          categoria: "OPERACAO",
          acao: "ITEM_ADICIONADO_APOS_FECHAMENTO",
          tabelaAfetada: "conferencia_carga_itens",
          registroId: volume.id,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `Produto/volume ${barcodeClean} adicionado após reabertura da sessão ${sessao.codigoSessao} (NF ${nf.numeroNf}).`,
          dadosNovos: {
            sessaoId: sessao.id,
            notaFiscalId: nf.id,
            numeroNf: nf.numeroNf,
            codigoBarras: barcodeClean,
          },
        }
      );
    }
  }

  if (newEnviado) {
    nextLogs = appendAuditLog(
      { ...state, auditoriaLogs: nextLogs },
      {
        categoria: "OPERACAO",
        acao: "NF_BAIXADA_ENVIADOS",
        tabelaAfetada: "registros_enviados",
        registroId: newEnviado.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `NF ${nf.numeroNf} baixada automaticamente para Enviados (${sessao.motoristaNome} / ${sessao.placaVeiculo}).`,
      }
    );
  }

  const nextState: WmsStoreState = {
    ...state,
    sessoes: updatedSessoes,
    notasFiscais: updatedNfs,
    volumes: updatedVolumes,
    bipagens: [newBipagem, ...state.bipagens],
    conferenciaCargaItens: nextCargaItens,
    registrosEnviados: newEnviado
      ? [newEnviado, ...state.registrosEnviados]
      : state.registrosEnviados,
    auditoriaLogs: nextLogs,
  };

  return {
    result: {
      ok: true,
      code: "SCANNED",
      message: nfCompleta
        ? `NF ${nf.numeroNf} 100% conferida (${countDone}/${nf.quantidadeVolumesEsperada})!`
        : `Volume ${volume.numeroSequencial}/${nf.quantidadeVolumesEsperada} da NF ${nf.numeroNf} bipado.`,
      notaFiscal: updatedNf,
      volume: updatedVolume,
      nfCompleta,
      bipagem: newBipagem,
    },
    nextState,
  };
}

export function finalizeEntrySession(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    sessaoId: string;
    confirmarDivergencia: boolean;
    observacao?: string;
  }
):
  | { ok: true; divergente: boolean; nextState: WmsStoreState }
  | { ok: false; requiresDivergenceConfirm?: boolean; missingNfs?: NotaFiscal[]; message: string } {
  const sessao = state.sessoes.find((s) => s.id === params.sessaoId);
  if (!sessao) return { ok: false, message: "Sessão não encontrada." };

  const sessionNfs = state.notasFiscais.filter(
    (n) => n.sessaoEntradaId === sessao.id
  );
  const missingNfs = sessionNfs.filter((n) => {
    const itemsOfNf = state.nfItens.filter((i) => i.nfId === n.id && i.ativo);
    if (itemsOfNf.length > 0) {
      return itemsOfNf.some((i) => i.status !== "CONFERIDO");
    }
    return n.quantidadeVolumesConferidaEntrada < n.quantidadeVolumesEsperada;
  });

  if (missingNfs.length > 0 && !params.confirmarDivergencia) {
    return {
      ok: false,
      requiresDivergenceConfirm: true,
      missingNfs,
      message:
        "Existem volumes pendentes nas notas fiscais. Confirme explicitamente a falta para encerrar com divergência.",
    };
  }

  const ts = nowISO();
  const hasDivergence = missingNfs.length > 0;
  const missingIds = new Set(missingNfs.map((n) => n.id));
  const obs =
    params.observacao?.trim() ||
    "Falta de volume confirmada explicitamente pelo conferente no encerramento.";

  const nextState: WmsStoreState = {
    ...state,
    sessoes: state.sessoes.map((s) =>
      s.id === sessao.id
        ? {
            ...s,
            status: hasDivergence ? "FINALIZADA_COM_DIVERGENCIA" : "FINALIZADA",
            dataHoraFim: ts,
            fechadaEm: ts,
            observacoesDivergencia: hasDivergence ? obs : null,
            divergenciaConfirmadaPor: hasDivergence ? actor.id : null,
            divergenciaConfirmadaEm: hasDivergence ? ts : null,
          }
        : s
    ),
    notasFiscais: state.notasFiscais.map((n) => {
      if (n.sessaoEntradaId !== sessao.id) return n;
      const keepPostReceiptStatus =
        n.status === "ARMAZENADA" ||
        n.status === "AUTORIZADA_PARA_ENVIO" ||
        n.status === "ENVIADA";
      if (missingIds.has(n.id)) {
        return {
          ...n,
          status: keepPostReceiptStatus ? n.status : "DIVERGENTE",
          divergenciaObservacao: obs,
          atualizadoEm: ts,
        };
      }
      return {
        ...n,
        status: keepPostReceiptStatus ? n.status : "CONFERIDA",
        divergenciaObservacao: null,
        atualizadoEm: ts,
      };
    }),
    nfItens: hasDivergence
      ? state.nfItens.map((i) => {
          const nfBelongs = missingIds.has(i.nfId);
          if (nfBelongs && i.status === "PENDENTE") {
            return { ...i, status: "DIVERGENTE" };
          }
          return i;
        })
      : state.nfItens,
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: hasDivergence
        ? "SESSAO_FINALIZADA_COM_DIVERGENCIA"
        : "SESSAO_FINALIZADA_CONFERIDA",
      tabelaAfetada: "sessoes_conferencia",
      registroId: sessao.id,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: hasDivergence
        ? `Sessão ${sessao.codigoSessao} finalizada com DIVERGÊNCIA (${missingNfs.map((m) => `NF ${m.numeroNf} ${m.quantidadeVolumesConferidaEntrada}/${m.quantidadeVolumesEsperada}`).join(", ")}). Obs: ${obs}`
        : `Sessão ${sessao.codigoSessao} encerrada 100% conferida.`,
    }),
  };

  return { ok: true, divergente: hasDivergence, nextState };
}

export function confirmAdminStorageAndDeadline(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    notaFiscalId: string;
    localizacaoArmazem?: string | null;
    dataLimiteEntrega?: string | null;
    motivo?: string;
  }
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!actor.ativo || !hasPermission(actor, "recebimentoPrazos")) {
    return {
      ok: false,
      message: `Ação restrita a usuários autorizados com permissão de Recebimento & Prazos.`,
    };
  }

  const nf = state.notasFiscais.find((n) => n.id === params.notaFiscalId);
  if (!nf) return { ok: false, message: "Nota Fiscal não encontrada." };

  const ts = nowISO();
  const prevDeadline = nf.dataLimiteEntrega ?? null;
  const newDeadline = params.dataLimiteEntrega ? params.dataLimiteEntrega : null;
  const isFirstReceive = nf.status === "CONFERIDA" || nf.status === "DIVERGENTE";

  const nextStatus =
    isFirstReceive ? "ARMAZENADA" : nf.status;

  let nextLogs = state.auditoriaLogs;
  if (prevDeadline !== newDeadline) {
    nextLogs = appendAuditLog(
      { ...state, auditoriaLogs: nextLogs },
      {
        categoria: "PRAZOS",
        acao: prevDeadline ? "PRAZO_ALTERADO" : "PRAZO_CADASTRADO",
        tabelaAfetada: "notas_fiscais",
        registroId: nf.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `NF ${nf.numeroNf}: prazo alterado de ${prevDeadline ?? "SEM PRAZO"} para ${newDeadline ?? "SEM PRAZO"}.${params.motivo ? ` Motivo: ${params.motivo}` : ""}`,
        dadosAnteriores: { dataLimiteEntrega: prevDeadline },
        dadosNovos: { dataLimiteEntrega: newDeadline },
      }
    );
  }

  if (isFirstReceive) {
    nextLogs = appendAuditLog(
      { ...state, auditoriaLogs: nextLogs },
      {
        categoria: "OPERACAO",
        acao: "RECEBIMENTO_ADM_CONFIRMADO",
        tabelaAfetada: "notas_fiscais",
        registroId: nf.id,
        atorId: actor.id,
        atorNome: actor.nome,
        atorCodigo: actor.codigoPessoal,
        atorPerfil: actor.perfil,
        detalhes: `NF ${nf.numeroNf} recebida pelo escritório e armazenada (${params.localizacaoArmazem || "Sem box informado"}).`,
      }
    );
  }

  const nextState: WmsStoreState = {
    ...state,
    notasFiscais: state.notasFiscais.map((item) =>
      item.id === nf.id
        ? {
            ...item,
            status: nextStatus,
            recebidoAdmPor: item.recebidoAdmPor ?? actor.nome,
            recebidoAdmEm: item.recebidoAdmEm ?? ts,
            localizacaoArmazem:
              params.localizacaoArmazem !== undefined
                ? params.localizacaoArmazem?.trim() || null
                : item.localizacaoArmazem,
            dataLimiteEntrega: newDeadline,
            atualizadoEm: ts,
          }
        : item
    ),
    auditoriaLogs: nextLogs,
  };

  return { ok: true, nextState };
}

export function authorizeNfsForDispatch(
  state: WmsStoreState,
  actor: Usuario,
  notaFiscalIds: string[]
): { ok: true; count: number; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!actor.ativo || !hasPermission(actor, "estoqueAutorizarEnvio")) {
    return {
      ok: false,
      message: "Sem permissão para autorizar envio de cargas.",
    };
  }

  const idSet = new Set(notaFiscalIds);
  const eligible = state.notasFiscais.filter(
    (n) => idSet.has(n.id) && (n.status === "ARMAZENADA" || n.status === "CONFERIDA")
  );
  if (eligible.length === 0) {
    return { ok: false, message: "Nenhuma NF elegível selecionada para autorização." };
  }

  const eligibleSet = new Set(eligible.map((n) => n.id));
  const ts = nowISO();

  const nextState: WmsStoreState = {
    ...state,
    notasFiscais: state.notasFiscais.map((n) =>
      eligibleSet.has(n.id)
        ? {
            ...n,
            status: "AUTORIZADA_PARA_ENVIO",
            autorizadaEnvioPor: `${actor.nome} (${actor.codigoPessoal})`,
            autorizadaEnvioEm: ts,
            atualizadoEm: ts,
          }
        : n
    ),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "ENVIO_AUTORIZADO",
      tabelaAfetada: "notas_fiscais",
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `${eligible.length} NF(s) autorizada(s) para envio: ${eligible.map((e) => e.numeroNf).join(", ")}.`,
    }),
  };

  return { ok: true, count: eligible.length, nextState };
}

export function createPendingNFVolumesForUnknownBarcode(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    sessaoId: string;
    notaFiscalId: string;
    codigoBarras: string;
  }
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  const sessao = state.sessoes.find((s) => s.id === params.sessaoId);
  if (
    !sessao ||
    (sessao.status !== "ABERTA" && sessao.status !== "EM_CONFERENCIA")
  ) {
    return {
      ok: false,
      message:
        'A conferência está fechada. Clique em "Reabrir para Adicionar Produtos" para incluir novos itens.',
    };
  }
  const nf = state.notasFiscais.find(
    (n) => n.id === params.notaFiscalId && n.sessaoEntradaId === params.sessaoId
  );
  if (!nf) return { ok: false, message: "NF não localizada nesta sessão." };

  const clean = params.codigoBarras.trim().toUpperCase();
  if (state.volumes.some((v) => v.codigoBarras.toUpperCase() === clean)) {
    return { ok: false, message: "Este código de barras já existe no sistema." };
  }

  const nfVolumes = state.volumes.filter((v) => v.notaFiscalId === nf.id);
  // Se ainda há volume pendente pré-criado sem bipagem na NF "Pendente de consulta", substitui o código fallback
  const unScannedFallback = nfVolumes.find((v) => !v.conferidoEntrada);
  let nextVolumes: VolumeNF[];
  let nextExpected = nf.quantidadeVolumesEsperada;

  if (unScannedFallback && nf.origemDados === "PENDENTE_CONSULTA") {
    nextVolumes = state.volumes.map((v) =>
      v.id === unScannedFallback.id ? { ...v, codigoBarras: clean } : v
    );
  } else {
    nextExpected += 1;
    const newVol: VolumeNF = {
      id: makeId("vol"),
      notaFiscalId: nf.id,
      numeroSequencial: nfVolumes.length + 1,
      codigoBarras: clean,
      descricaoEtiqueta: `Volume ${nfVolumes.length + 1} (Captura câmera) — NF ${nf.numeroNf}`,
      conferidoEntrada: false,
      conferidoSaida: false,
      ativo: true,
    };
    nextVolumes = [...state.volumes, newVol];
  }

  const intermediateState: WmsStoreState = {
    ...state,
    notasFiscais: state.notasFiscais.map((n) =>
      n.id === nf.id ? { ...n, quantidadeVolumesEsperada: nextExpected } : n
    ),
    volumes: nextVolumes,
  };

  const scanned = processAtomicScan(intermediateState, actor, {
    sessaoId: params.sessaoId,
    codigoBarras: clean,
    metodoLeitura: "CAMERA",
  });

  return { ok: true, nextState: scanned.nextState };
}

export function retrySefazLookupForPendingNf(
  state: WmsStoreState,
  actor: Usuario,
  notaFiscalId: string
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  const nf = state.notasFiscais.find((n) => n.id === notaFiscalId);
  if (!nf) return { ok: false, message: "NF não encontrada." };

  const parsed = parseNfeAccessKey(nf.chaveAcesso, { simulateLookupFailure: false });
  if (!parsed.ok) return { ok: false, message: parsed.error };

  const ts = nowISO();
  const nextState: WmsStoreState = {
    ...state,
    notasFiscais: state.notasFiscais.map((item) =>
      item.id === nf.id
        ? {
            ...item,
            emitenteRazaoSocial: parsed.data.emitenteRazaoSocial,
            emitenteNomeFantasia: parsed.data.emitenteNomeFantasia,
            destinatarioNome: parsed.data.destinatarioNome,
            destinatarioDocumento: parsed.data.destinatarioDocumento,
            destinatarioCidade: parsed.data.destinatarioCidade,
            destinatarioUf: parsed.data.destinatarioUf,
            origemDados: "CONSULTA_SEFAZ",
            atualizadoEm: ts,
          }
        : item
    ),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "CONSULTA_SEFAZ_ATUALIZADA",
      tabelaAfetada: "notas_fiscais",
      registroId: nf.id,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `Dados da NF ${nf.numeroNf} atualizados após reconsulta externa (antes Pendente de consulta).`,
    }),
  };

  return { ok: true, nextState };
}

export function updateEmpresaConfigState(
  state: WmsStoreState,
  actor: Usuario,
  input: {
    nomeEmpresa: string;
    cnpj: string;
    enderecoCompleto: string;
    telefoneContato: string;
    emailInstitucional: string;
    logoUrl?: string | null;
    logoStoragePath?: string | null;
  }
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  if (!actor.ativo || !hasAnyAdminPermission(actor)) {
    return {
      ok: false,
      message: "Acesso restrito a ADMIN ou gestor autorizado.",
    };
  }

  const nomeEmpresa = normalizeSingleLinePostel(input.nomeEmpresa);
  if (nomeEmpresa.length < 2) {
    return { ok: false, message: "Informe o nome / razão social da empresa." };
  }

  const cnpj = normalizeCnpjPostel(input.cnpj);
  const cnpjDigits = cnpj.replace(/\D/g, "");
  if (cnpj && (cnpjDigits.length !== 14 || /^(\d)\1{13}$/.test(cnpjDigits))) {
    return { ok: false, message: "CNPJ inválido. Informe os 14 dígitos." };
  }

  const enderecoCompleto = normalizeSingleLinePostel(input.enderecoCompleto);
  const telefoneContato = normalizePhonePostel(input.telefoneContato);
  const emailInstitucional = sanitizeBarcodeOrKeyPostel(
    input.emailInstitucional
  ).toLowerCase();

  const ts = nowISO();
  const prev = state.empresaConfig;
  const nextConfig: EmpresaConfig = {
    ...prev,
    nomeEmpresa,
    cnpj,
    enderecoCompleto,
    telefoneContato,
    emailInstitucional,
    logoUrl: input.logoUrl !== undefined ? input.logoUrl : prev.logoUrl,
    logoStoragePath:
      input.logoStoragePath !== undefined
        ? input.logoStoragePath
        : prev.logoStoragePath,
    atualizadoPor: actor.id,
    atualizadoPorNome: actor.nome,
    atualizadoEm: ts,
  };

  const nextState: WmsStoreState = {
    ...state,
    empresaConfig: nextConfig,
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "EMPRESA_CONFIG_ATUALIZADA",
      tabelaAfetada: "empresa_config",
      registroId: nextConfig.id,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `Dados da empresa atualizados (${nextConfig.nomeEmpresa}${nextConfig.cnpj ? ` — CNPJ ${nextConfig.cnpj}` : ""}).`,
      dadosAnteriores: {
        nomeEmpresa: prev.nomeEmpresa,
        cnpj: prev.cnpj,
        enderecoCompleto: prev.enderecoCompleto,
        telefoneContato: prev.telefoneContato,
        emailInstitucional: prev.emailInstitucional,
        logoUrl: prev.logoUrl ? "configurada" : "padrão",
      },
      dadosNovos: {
        nomeEmpresa: nextConfig.nomeEmpresa,
        cnpj: nextConfig.cnpj,
        enderecoCompleto: nextConfig.enderecoCompleto,
        telefoneContato: nextConfig.telefoneContato,
        emailInstitucional: nextConfig.emailInstitucional,
        logoUrl: nextConfig.logoUrl ? "configurada" : "padrão",
      },
    }),
  };

  return { ok: true, nextState };
}

export function reopenEntrySession(
  state: WmsStoreState,
  actor: Usuario,
  sessaoId: string
): { ok: true; nextState: WmsStoreState } | { ok: false; message: string } {
  const sessao = state.sessoes.find((s) => s.id === sessaoId && s.ativo);
  if (!sessao) {
    return { ok: false, message: "Sessão de conferência não encontrada." };
  }
  if (sessao.tipoOperacao !== "ENTRADA") {
    return {
      ok: false,
      message: "Reabertura para inclusão aplica-se apenas à Entrada.",
    };
  }
  if (
    !userCanAccessSession(actor, sessao) &&
    !hasAnyAdminPermission(actor)
  ) {
    return {
      ok: false,
      message: "Sem permissão para reabrir esta conferência.",
    };
  }
  if (sessao.status !== "FINALIZADA" && sessao.status !== "FINALIZADA_COM_DIVERGENCIA") {
    return {
      ok: false,
      message: "Esta conferência já está aberta para inclusão.",
    };
  }

  const ts = nowISO();
  const nextCount = (sessao.reabertaCount ?? 0) + 1;
  const prevStatus = sessao.status;

  const nextState: WmsStoreState = {
    ...state,
    sessoes: state.sessoes.map((s) =>
      s.id === sessao.id
        ? {
            ...s,
            status: "EM_CONFERENCIA",
            dataHoraFim: null,
            reabertaCount: nextCount,
            reabertaPor: actor.id,
            reabertaEm: ts,
          }
        : s
    ),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "OPERACAO",
      acao: "SESSAO_REABERTA_PARA_INCLUSAO",
      tabelaAfetada: "sessoes_conferencia",
      registroId: sessao.id,
      atorId: actor.id,
      atorNome: actor.nome,
      atorCodigo: actor.codigoPessoal,
      atorPerfil: actor.perfil,
      detalhes: `Sessão ${sessao.codigoSessao} reaberta por ${actor.nome} (${actor.codigoPessoal}) para adicionar produtos faltantes (modo append-only).`,
      dadosAnteriores: { status: prevStatus },
      dadosNovos: { status: "EM_CONFERENCIA", reabertaCount: nextCount },
    }),
  };

  return { ok: true, nextState };
}

export async function removeCargaItemWithAdminAuth(
  state: WmsStoreState,
  actor: Usuario,
  params: {
    itemId: string;
    motivo: string;
    adminEmail?: string;
    adminPassword?: string;
  }
): Promise<{ ok: true; nextState: WmsStoreState; message: string } | { ok: false; message: string }> {
  const motivo = normalizeSingleLinePostel(params.motivo);
  if (motivo.length < 3) {
    return {
      ok: false,
      message: "Informe um motivo válido (mínimo 3 caracteres) para a remoção.",
    };
  }

  const item = state.conferenciaCargaItens.find(
    (c) => c.id === params.itemId && !c.removido
  );
  if (!item) {
    return { ok: false, message: "Item da planilha não encontrado." };
  }

  let authorizingAdmin: Usuario | null = null;
  if (
    !params.adminEmail &&
    (actor.perfil === "ADMIN" || isMasterAdminUser(actor)) &&
    actor.ativo &&
    !actor.excluido
  ) {
    authorizingAdmin = actor;
  } else {
    const emailClean = (params.adminEmail ?? "").trim().toLowerCase();
    const passClean = params.adminPassword ?? "";
    if (!emailClean || !passClean) {
      return {
        ok: false,
        message: "Informe o e-mail e a senha de um usuário ADMIN ativo.",
      };
    }

    const candidate = state.usuarios.find(
      (u) =>
        u.email.toLowerCase() === emailClean &&
        u.ativo &&
        !u.excluido &&
        (u.perfil === "ADMIN" || isMasterAdminUser(u))
    );
    if (!candidate) {
      return {
        ok: false,
        message:
          "Usuário ADMIN ativo não encontrado com este e-mail.",
      };
    }

    const validPass = await verifyPasswordSecure(passClean, candidate.passwordHash);
    if (!validPass) {
      return {
        ok: false,
        message: "Senha de autorização do ADMIN incorreta.",
      };
    }
    authorizingAdmin = candidate;
  }

  const vol = state.volumes.find((v) => v.id === item.volumeId);
  const nf = state.notasFiscais.find((n) => n.id === item.notaFiscalId);
  const sessao = state.sessoes.find((s) => s.id === item.sessaoId);

  if (
    vol?.conferidoSaida ||
    nf?.status === "AUTORIZADA_PARA_ENVIO" ||
    nf?.status === "ENVIADA"
  ) {
    return {
      ok: false,
      message:
        "Não é possível remover item de NF já autorizada para envio ou expedida.",
    };
  }

  const ts = nowISO();
  const nextVolumes = item.volumeId
    ? state.volumes.map((v) =>
        v.id === item.volumeId
          ? {
              ...v,
              conferidoEntrada: false,
              conferidoEntradaEm: null,
              conferidoEntradaPorId: null,
              conferidoEntradaPorNome: null,
              conferidoEntradaCodigo: null,
            }
          : v
      )
    : state.volumes;

  const nextNfItens = item.nfItemId
    ? state.nfItens.map((it) => {
        if (it.id !== item.nfItemId) return it;
        const nextQ = Math.max(0, it.qConferida - 1);
        return {
          ...it,
          qConferida: nextQ,
          status: "PENDENTE" as NfItem["status"],
          confirmadoManual: nextQ <= 0 ? false : it.confirmadoManual,
        };
      })
    : state.nfItens;

  const countDone = nextVolumes.filter(
    (v) => v.notaFiscalId === item.notaFiscalId && v.conferidoEntrada
  ).length;
  const itemsOfNf = nextNfItens.filter(
    (it) => it.nfId === item.notaFiscalId && it.ativo
  );

  const nextNfs = state.notasFiscais.map((n) => {
    if (n.id !== item.notaFiscalId) return n;
    const isOpen =
      sessao?.status === "ABERTA" || sessao?.status === "EM_CONFERENCIA";
    const itemsComplete =
      itemsOfNf.length > 0 && itemsOfNf.every((it) => it.status === "CONFERIDO");
    const volsComplete =
      itemsOfNf.length === 0 && countDone >= n.quantidadeVolumesEsperada;
    const nextStatus: StatusNF =
      n.status === "ARMAZENADA"
        ? "ARMAZENADA"
        : isOpen
        ? "EM_CONFERENCIA"
        : itemsComplete || volsComplete
        ? "CONFERIDA"
        : "DIVERGENTE";
    return {
      ...n,
      quantidadeVolumesConferidaEntrada: countDone,
      status: nextStatus,
      atualizadoEm: ts,
    };
  });

  const nextState: WmsStoreState = {
    ...state,
    volumes: nextVolumes,
    nfItens: nextNfItens,
    notasFiscais: nextNfs,
    bipagens: state.bipagens.map((b) =>
      b.id === item.bipagemId ||
      (b.volumeId === item.volumeId && b.tipoOperacao === "ENTRADA")
        ? { ...b, estornado: true }
        : b
    ),
    conferenciaCargaItens: state.conferenciaCargaItens.map((c) =>
      c.id === item.id
        ? {
            ...c,
            removido: true,
            removidoEm: ts,
            removidoPorAdmId: authorizingAdmin.id,
            removidoPorAdmNome: authorizingAdmin.nome,
            removidoMotivo: motivo,
          }
        : c
    ),
    auditoriaLogs: appendAuditLog(state, {
      categoria: "BIPAGEM_ANTIFRAUDE",
      acao: "ITEM_REMOVIDO_COM_AUTH_ADM",
      tabelaAfetada: "conferencia_carga_itens",
      registroId: item.id,
      atorId: authorizingAdmin.id,
      atorNome: authorizingAdmin.nome,
      atorCodigo: authorizingAdmin.codigoPessoal,
      atorPerfil: authorizingAdmin.perfil,
      detalhes: `Item ${item.codigoBarras} (${item.descricaoVolume}) da NF ${item.numeroNf} removido com autorização ADM de ${authorizingAdmin.nome} (${authorizingAdmin.email}). Bipagem original de ${item.conferenteNome} (${item.conferenteCodigo}). Motivo: ${motivo}`,
      dadosAnteriores: {
        codigoBarras: item.codigoBarras,
        numeroNf: item.numeroNf,
        bipadoPor: item.conferenteNome,
        bipadoCodigo: item.conferenteCodigo,
        bipadoEm: item.bipadoEm,
      },
      dadosNovos: {
        autorizadoPorAdmId: authorizingAdmin.id,
        autorizadoPorAdmNome: authorizingAdmin.nome,
        autorizadoPorAdmEmail: authorizingAdmin.email,
        motivo,
        conferidosNfAtualizado: countDone,
      },
    }),
  };

  return {
    ok: true,
    nextState,
    message: `Item ${item.codigoBarras} removido da planilha com autorização do ADM ${authorizingAdmin.nome}.`,
  };
}

export function importXmlNfeBatchState(
  state: WmsStoreState,
  actor: Usuario,
  parsedNfs: NFeParsedData[]
): {
  ok: true;
  createdCount: number;
  updatedAndCrossedCount: number;
  crossedItemsTotal: number;
  nextState: WmsStoreState;
} {
  let nextNfs = [...state.notasFiscais];
  let nextNfItens = [...state.nfItens];
  const nextVolumes = [...state.volumes];
  let nextLogs = [...state.auditoriaLogs];
  const ts = nowISO();

  let createdCount = 0;
  let updatedAndCrossedCount = 0;
  let crossedItemsTotal = 0;

  for (const d of parsedNfs) {
    const existing = nextNfs.find((n) => n.chaveAcesso === d.chaveAcesso);
    if (existing) {
      updatedAndCrossedCount++;
      const nfId = existing.id;
      const existingVols = nextVolumes.filter((v) => v.notaFiscalId === nfId);
      const existingItems = nextNfItens.filter((i) => i.nfId === nfId && i.ativo);

      // Coletar códigos bipados anteriormente para cruzamento automático
      const scannedCodes = state.conferenciaCargaItens
        .filter((c) => c.notaFiscalId === nfId && !c.removido)
        .map((c) => ({
          code: c.codigoBarras.toUpperCase(),
          em: c.bipadoEm,
          porId: c.conferenteId,
          porCod: c.conferenteCodigo,
        }));

      if (scannedCodes.length === 0) {
        for (const v of existingVols) {
          if (v.conferidoEntrada) {
            scannedCodes.push({
              code: v.codigoBarras.toUpperCase(),
              em: v.conferidoEntradaEm ?? ts,
              porId: v.conferidoEntradaPorId ?? actor.id,
              porCod: v.conferidoEntradaCodigo ?? actor.codigoPessoal,
            });
          }
        }
      }

      if (existingItems.length === 0 && (d.itens?.length ?? 0) > 0) {
        const addedItems: NfItem[] = (d.itens ?? []).map((it) => {
          let qConf = 0;
          let confEm: string | null = null;
          let confPorId: string | null = null;
          let confPor: string | null = null;

          const validEans = new Set(
            [it.cEan.toUpperCase(), it.cEanTrib.toUpperCase()].filter(
              (e) => e !== "" && e !== "SEM GTIN"
            )
          );

          if (validEans.size > 0) {
            for (let idx = scannedCodes.length - 1; idx >= 0 && qConf < it.qCom; idx--) {
              if (validEans.has(scannedCodes[idx].code)) {
                qConf = Math.min(it.qCom, qConf + 1);
                confEm = scannedCodes[idx].em;
                confPorId = scannedCodes[idx].porId;
                confPor = scannedCodes[idx].porCod;
                crossedItemsTotal++;
                scannedCodes.splice(idx, 1);
              }
            }
          }

          return {
            id: makeId("nfi"),
            nfId,
            cProd: it.cProd,
            cEan: it.cEan,
            cEanTrib: it.cEanTrib,
            xProd: it.xProd,
            uCom: it.uCom,
            qCom: it.qCom,
            qConferida: qConf,
            status: qConf >= it.qCom ? "CONFERIDO" : "PENDENTE",
            conferidoEm: confEm,
            conferidoPorId: confPorId,
            conferidoPor: confPor,
            confirmadoManual: false,
            ativo: true,
          };
        });
        nextNfItens = [...nextNfItens, ...addedItems];
      }

      // Completar volumes se XML tiver mais volumes que fallback
      if (d.quantidadeVolumesEsperada > existingVols.length) {
        const existingBarcodes = new Set(
          existingVols.map((v) => v.codigoBarras.toUpperCase())
        );
        for (let i = existingVols.length; i < d.quantidadeVolumesEsperada; i++) {
          const seq = i + 1;
          let barcode = `DS-${d.numeroNf.slice(-6)}-${String(seq).padStart(2, "0")}`;
          if (existingBarcodes.has(barcode)) barcode = `${barcode}-X${seq}`;
          existingBarcodes.add(barcode);
          nextVolumes.push({
            id: makeId("vol"),
            notaFiscalId: nfId,
            numeroSequencial: seq,
            codigoBarras: barcode,
            descricaoEtiqueta: `Volume ${seq}/${d.quantidadeVolumesEsperada} — NF ${d.numeroNf}`,
            conferidoEntrada: false,
            conferidoSaida: false,
            ativo: true,
          });
        }
      }

      nextNfs = nextNfs.map((n) =>
        n.id === nfId
          ? {
              ...n,
              numeroNf: d.numeroNf,
              serie: d.serie,
              emitenteRazaoSocial: d.emitenteRazaoSocial,
              emitenteNomeFantasia: d.emitenteNomeFantasia ?? null,
              emitenteCnpj: d.emitenteCnpj,
              destinatarioNome: d.destinatarioNome,
              destinatarioDocumento: d.destinatarioDocumento,
              destinatarioCidade: d.destinatarioCidade,
              destinatarioUf: d.destinatarioUf,
              dataEmissao: d.dataEmissao ?? null,
              transportadoraCnpj: d.transportadoraCnpj ?? null,
              transportadoraNome: d.transportadoraNome ?? null,
              dsTransportesConstaNaNota: d.dsTransportesConstaNaNota ?? null,
              quantidadeVolumesEsperada: Math.max(
                n.quantidadeVolumesConferidaEntrada,
                d.quantidadeVolumesEsperada
              ),
              origemDados: "XML_UPLOAD",
              statusConsulta: "COMPLETA",
              atualizadoEm: ts,
            }
          : n
      );

      nextLogs = appendAuditLog(
        { ...state, auditoriaLogs: nextLogs },
        {
          categoria: "OPERACAO",
          acao: "XML_IMPORTADO_VINCULADO_NF_EXISTENTE",
          tabelaAfetada: "notas_fiscais",
          registroId: nfId,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `XML da NF ${d.numeroNf} vinculado à nota existente (${existing.origemDados} → XML_UPLOAD) com ${d.itens?.length ?? 0} item(ns).`,
        }
      );
    } else {
      createdCount++;
      const nfId = makeId("nf");
      const createdNf: NotaFiscal = {
        id: nfId,
        chaveAcesso: d.chaveAcesso,
        numeroNf: d.numeroNf,
        serie: d.serie,
        ufEmitente: d.ufEmitente,
        aammEmissao: d.aammEmissao,
        emitenteRazaoSocial: d.emitenteRazaoSocial,
        emitenteNomeFantasia: d.emitenteNomeFantasia ?? null,
        emitenteCnpj: d.emitenteCnpj,
        destinatarioNome: d.destinatarioNome,
        destinatarioDocumento: d.destinatarioDocumento,
        destinatarioCidade: d.destinatarioCidade,
        destinatarioUf: d.destinatarioUf,
        origemDados: "XML_UPLOAD",
        statusConsulta: "COMPLETA",
        dataEmissao: d.dataEmissao ?? null,
        transportadoraCnpj: d.transportadoraCnpj ?? null,
        transportadoraNome: d.transportadoraNome ?? null,
        dsTransportesConstaNaNota: d.dsTransportesConstaNaNota ?? null,
        sessaoEntradaId: null,
        quantidadeVolumesEsperada: d.quantidadeVolumesEsperada,
        quantidadeVolumesConferidaEntrada: 0,
        quantidadeVolumesConferidaSaida: 0,
        status: "AGUARDANDO_INICIO",
        ativo: true,
        criadoEm: ts,
        atualizadoEm: ts,
      };
      nextNfs = [createdNf, ...nextNfs];

      for (const it of d.itens ?? []) {
        nextNfItens.push({
          id: makeId("nfi"),
          nfId,
          cProd: it.cProd,
          cEan: it.cEan,
          cEanTrib: it.cEanTrib,
          xProd: it.xProd,
          uCom: it.uCom,
          qCom: it.qCom,
          qConferida: 0,
          status: "PENDENTE",
          confirmadoManual: false,
          ativo: true,
        });
      }

      d.codigosVolumes.forEach((barcode, idx) => {
        nextVolumes.push({
          id: makeId("vol"),
          notaFiscalId: nfId,
          numeroSequencial: idx + 1,
          codigoBarras: barcode.toUpperCase(),
          descricaoEtiqueta: `Volume ${idx + 1}/${d.quantidadeVolumesEsperada} — NF ${d.numeroNf}`,
          conferidoEntrada: false,
          conferidoSaida: false,
          ativo: true,
        });
      });

      nextLogs = appendAuditLog(
        { ...state, auditoriaLogs: nextLogs },
        {
          categoria: "OPERACAO",
          acao: "XML_IMPORTADO_PRE_CADASTRO",
          tabelaAfetada: "notas_fiscais",
          registroId: nfId,
          atorId: actor.id,
          atorNome: actor.nome,
          atorCodigo: actor.codigoPessoal,
          atorPerfil: actor.perfil,
          detalhes: `XML da NF ${d.numeroNf} importado (${d.itens?.length ?? 0} item(ns), ${d.quantidadeVolumesEsperada} vol(s)).`,
        }
      );
    }
  }

  return {
    ok: true,
    createdCount,
    updatedAndCrossedCount,
    crossedItemsTotal,
    nextState: {
      ...state,
      notasFiscais: nextNfs,
      nfItens: nextNfItens,
      volumes: nextVolumes,
      auditoriaLogs: nextLogs,
    },
  };
}
