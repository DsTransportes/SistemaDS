import {
  mapDbPermissionsToClient,
  perfilToRole,
  roleToPerfil,
} from "@/lib/security/permissions";
import type {
  AuditLog,
  AuditoriaLog,
  AuxiliarSessao,
  Bipagem,
  ConferenciaCargaItem,
  CteDocumento,
  DocumentoVinculado,
  EmpresaConfig,
  MdfeDocumento,
  NfItem,
  NotaFiscal,
  PerfilUsuario,
  RegistroEnviado,
  SessaoConferencia,
  StatusConsultaNF,
  StatusNFItem,
  Usuario,
  VolumeNF,
} from "@/types/wms";

export const DEFAULT_EMPRESA_CONFIG: EmpresaConfig = {
  id: "empresa-default",
  nomeEmpresa: "DS Transportes",
  cnpj: "",
  enderecoCompleto: "",
  telefoneContato: "",
  emailInstitucional: "dstransportescap8@yahoo.com",
  logoUrl: null,
  logoStoragePath: null,
  atualizadoPor: null,
  atualizadoPorNome: null,
  atualizadoEm: new Date(0).toISOString(),
};

export function mapEmpresaConfigRow(
  row?: Record<string, unknown> | null
): EmpresaConfig {
  if (!row) return DEFAULT_EMPRESA_CONFIG;
  return {
    id: String(row.id ?? "empresa-default"),
    nomeEmpresa: String(row.nome_empresa ?? "DS Transportes"),
    cnpj: String(row.cnpj ?? ""),
    enderecoCompleto: String(row.endereco_completo ?? ""),
    telefoneContato: String(row.telefone_contato ?? ""),
    emailInstitucional: String(row.email_institucional ?? ""),
    logoUrl: row.logo_url ? String(row.logo_url) : null,
    logoStoragePath: row.logo_storage_path
      ? String(row.logo_storage_path)
      : null,
    atualizadoPor: row.atualizado_por ? String(row.atualizado_por) : null,
    atualizadoPorNome: row.atualizado_por_nome
      ? String(row.atualizado_por_nome)
      : null,
    atualizadoEm: String(row.atualizado_em ?? new Date().toISOString()),
  };
}

export function mapUsuarioRow(row: Record<string, unknown>): Usuario {
  const email = String(row.email ?? "").trim().toLowerCase();
  const rawRole = typeof row.role === "string" ? row.role : undefined;
  const role = Boolean(row.is_master_admin)
    ? "ADM"
    : perfilToRole(rawRole ?? (row.perfil as PerfilUsuario));
  const perfil: PerfilUsuario = roleToPerfil(role);
  const isAdm = role === "ADM";

  return {
    id: String(row.id),
    nome: String(row.nome ?? ""),
    email,
    perfil,
    role,
    isMasterAdmin: isAdm,
    permissoes: mapDbPermissionsToClient(row.permissoes, perfil, role),
    codigoPessoal: String(row.codigo_pessoal ?? ""),
    ativo: Boolean(row.ativo),
    passwordHash: "supabase_managed",
    inativadoEm: row.inativado_em ? String(row.inativado_em) : null,
    inativadoPor: row.inativado_por ? String(row.inativado_por) : null,
    excluido: Boolean(row.excluido),
    excluidoEm: row.excluido_em ? String(row.excluido_em) : null,
    excluidoPor: row.excluido_por ? String(row.excluido_por) : null,
    ultimoLoginEm: row.ultimo_login_em ? String(row.ultimo_login_em) : null,
    criadoPor: row.criado_por ? String(row.criado_por) : null,
    createdAt: String(row.created_at ?? row.criado_em ?? new Date().toISOString()),
    criadoEm: String(row.criado_em ?? row.created_at ?? new Date().toISOString()),
    atualizadoEm: String(row.atualizado_em ?? new Date().toISOString()),
  };
}

export function mapSessaoRow(
  row: Record<string, unknown>,
  auxRows: Record<string, unknown>[]
): SessaoConferencia {
  const auxiliares: AuxiliarSessao[] = auxRows
    .filter((a) => String(a.sessao_id) === String(row.id) && a.ativo !== false)
    .map((a) => ({
      usuarioId: String(a.usuario_id),
      nome: String(a.nome_snapshot ?? ""),
      codigoPessoal: String(a.codigo_pessoal_snapshot ?? ""),
      adicionadoEm: String(a.adicionado_em ?? ""),
      adicionadoPor: String(a.adicionado_por ?? ""),
    }));

  return {
    id: String(row.id),
    codigoSessao: String(row.codigo_sessao),
    tipoOperacao: row.tipo_operacao as SessaoConferencia["tipoOperacao"],
    motoristaNome: String(row.motorista_nome ?? ""),
    placaVeiculo: String(row.placa_veiculo ?? ""),
    conferentePrincipalId: String(row.conferente_principal_id),
    conferentePrincipalNome: String(row.conferente_principal_nome ?? ""),
    conferentePrincipalCodigo: String(row.conferente_principal_codigo ?? ""),
    auxiliares,
    status: row.status as SessaoConferencia["status"],
    dataHoraAbertura: String(row.data_hora_abertura ?? ""),
    dataHoraInicio: row.data_hora_inicio ? String(row.data_hora_inicio) : null,
    dataHoraFim: row.data_hora_fim ? String(row.data_hora_fim) : null,
    observacoesDivergencia: row.observacoes_divergencia
      ? String(row.observacoes_divergencia)
      : null,
    divergenciaConfirmadaPor: row.divergencia_confirmada_por
      ? String(row.divergencia_confirmada_por)
      : null,
    divergenciaConfirmadaEm: row.divergencia_confirmada_em
      ? String(row.divergencia_confirmada_em)
      : null,
    fechadaEm: row.fechada_em ? String(row.fechada_em) : null,
    reabertaCount: Number(row.reaberta_count ?? 0),
    reabertaPor: row.reaberta_por ? String(row.reaberta_por) : null,
    reabertaEm: row.reaberta_em ? String(row.reaberta_em) : null,
    ativo: row.ativo !== false,
  };
}

export function mapNotaFiscalRow(
  row: Record<string, unknown>,
  sessoesById: Map<string, SessaoConferencia>,
  usersById: Map<string, Usuario>
): NotaFiscal {
  const sessaoEnt = row.sessao_entrada_id
    ? sessoesById.get(String(row.sessao_entrada_id))
    : undefined;
  const recUser = row.recebido_adm_por
    ? usersById.get(String(row.recebido_adm_por))
    : undefined;
  const authUser = row.autorizada_envio_por
    ? usersById.get(String(row.autorizada_envio_por))
    : undefined;

  return {
    id: String(row.id),
    chaveAcesso: String(row.chave_acesso),
    numeroNf: String(row.numero_nf),
    serie: String(row.serie),
    ufEmitente: String(row.uf_emitente ?? ""),
    aammEmissao: String(row.aamm_emissao ?? ""),
    emitenteRazaoSocial: String(row.emitente_razao_social ?? ""),
    emitenteNomeFantasia: row.emitente_nome_fantasia
      ? String(row.emitente_nome_fantasia)
      : null,
    emitenteCnpj: String(row.emitente_cnpj ?? ""),
    destinatarioNome: String(row.destinatario_nome ?? ""),
    destinatarioDocumento: String(row.destinatario_documento ?? ""),
    destinatarioCidade: String(row.destinatario_cidade ?? ""),
    destinatarioUf: String(row.destinatario_uf ?? ""),
    origemDados: row.origem_dados as NotaFiscal["origemDados"],
    statusConsulta: (row.status_consulta as StatusConsultaNF) ?? "COMPLETA",
    dataEmissao: row.data_emissao ? String(row.data_emissao) : null,
    transportadoraCnpj: row.transportadora_cnpj
      ? String(row.transportadora_cnpj)
      : null,
    transportadoraNome: row.transportadora_nome
      ? String(row.transportadora_nome)
      : null,
    dsTransportesConstaNaNota:
      typeof row.ds_transportes_consta_na_nota === "boolean"
        ? row.ds_transportes_consta_na_nota
        : null,
    sessaoEntradaId: row.sessao_entrada_id ? String(row.sessao_entrada_id) : null,
    sessaoSaidaId: row.sessao_saida_id ? String(row.sessao_saida_id) : null,
    mdfeId: row.mdfe_id ? String(row.mdfe_id) : null,
    cteId: row.cte_id ? String(row.cte_id) : null,
    motoristaEntrada: sessaoEnt?.motoristaNome ?? null,
    placaEntrada: sessaoEnt?.placaVeiculo ?? null,
    conferenteEntradaResumo: sessaoEnt
      ? `${sessaoEnt.conferentePrincipalNome} (${sessaoEnt.conferentePrincipalCodigo})`
      : null,
    quantidadeVolumesEsperada: Number(row.quantidade_volumes_esperada ?? 0),
    quantidadeVolumesConferidaEntrada: Number(
      row.quantidade_volumes_conferida_entrada ?? 0
    ),
    quantidadeVolumesConferidaSaida: Number(
      row.quantidade_volumes_conferida_saida ?? 0
    ),
    status: row.status as NotaFiscal["status"],
    divergenciaObservacao: row.divergencia_observacao
      ? String(row.divergencia_observacao)
      : null,
    recebidoAdmPor: recUser
      ? recUser.nome
      : row.recebido_adm_por
      ? String(row.recebido_adm_por)
      : null,
    recebidoAdmEm: row.recebido_adm_em ? String(row.recebido_adm_em) : null,
    localizacaoArmazem: row.localizacao_armazem
      ? String(row.localizacao_armazem)
      : null,
    dataLimiteEntrega: row.data_limite_entrega
      ? String(row.data_limite_entrega)
      : null,
    autorizadaEnvioPor: authUser
      ? `${authUser.nome} (${authUser.codigoPessoal})`
      : row.autorizada_envio_por
      ? String(row.autorizada_envio_por)
      : null,
    autorizadaEnvioEm: row.autorizada_envio_em
      ? String(row.autorizada_envio_em)
      : null,
    enviadaEm: row.enviada_em ? String(row.enviada_em) : null,
    ativo: row.ativo !== false,
    criadoEm: String(row.criado_em ?? ""),
    atualizadoEm: String(row.atualizado_em ?? ""),
  };
}

export function mapVolumeRow(
  row: Record<string, unknown>,
  usersById: Map<string, Usuario>
): VolumeNF {
  const entUser = row.conferido_entrada_por
    ? usersById.get(String(row.conferido_entrada_por))
    : undefined;
  const saiUser = row.conferido_saida_por
    ? usersById.get(String(row.conferido_saida_por))
    : undefined;

  return {
    id: String(row.id),
    notaFiscalId: String(row.nota_fiscal_id),
    numeroSequencial: Number(row.numero_sequencial ?? 1),
    codigoBarras: String(row.codigo_barras ?? ""),
    descricaoEtiqueta: row.descricao_etiqueta
      ? String(row.descricao_etiqueta)
      : undefined,
    conferidoEntrada: Boolean(row.conferido_entrada),
    conferidoEntradaEm: row.conferido_entrada_em
      ? String(row.conferido_entrada_em)
      : null,
    conferidoEntradaPorId: row.conferido_entrada_por
      ? String(row.conferido_entrada_por)
      : null,
    conferidoEntradaPorNome: entUser?.nome ?? null,
    conferidoEntradaCodigo: row.conferido_entrada_codigo
      ? String(row.conferido_entrada_codigo)
      : null,
    conferidoSaida: Boolean(row.conferido_saida),
    conferidoSaidaEm: row.conferido_saida_em
      ? String(row.conferido_saida_em)
      : null,
    conferidoSaidaPorId: row.conferido_saida_por
      ? String(row.conferido_saida_por)
      : null,
    conferidoSaidaPorNome: saiUser?.nome ?? null,
    conferidoSaidaCodigo: row.conferido_saida_codigo
      ? String(row.conferido_saida_codigo)
      : null,
    ativo: row.ativo !== false,
  };
}

export function mapBipagemRow(
  row: Record<string, unknown>,
  nfsById: Map<string, NotaFiscal>
): Bipagem {
  const nf = nfsById.get(String(row.nota_fiscal_id));
  return {
    id: String(row.id),
    sessaoId: String(row.sessao_id),
    notaFiscalId: String(row.nota_fiscal_id),
    numeroNf: nf?.numeroNf ?? "-",
    volumeId: String(row.volume_id),
    codigoBarrasLido: String(row.codigo_barras_lido ?? ""),
    tipoOperacao: row.tipo_operacao as Bipagem["tipoOperacao"],
    conferenteId: String(row.conferente_id),
    conferenteNome: String(row.conferente_nome_snapshot ?? ""),
    conferenteCodigo: String(row.conferente_codigo_snapshot ?? ""),
    metodoLeitura: (row.metodo_leitura as Bipagem["metodoLeitura"]) || "CAMERA",
    bipadoEm: String(row.bipado_em ?? ""),
    estornado: Boolean(row.estornado),
  };
}

export function mapEnviadoRow(row: Record<string, unknown>): RegistroEnviado {
  const emit = (row.emitente_snapshot ?? {}) as Record<string, unknown>;
  const dest = (row.destinatario_snapshot ?? {}) as Record<string, unknown>;

  return {
    id: String(row.id),
    notaFiscalId: String(row.nota_fiscal_id),
    chaveAcesso: String(row.chave_acesso),
    numeroNf: String(row.numero_nf),
    emitenteRazaoSocial: String(emit.razao_social ?? ""),
    emitenteNomeFantasia: emit.nome_fantasia ? String(emit.nome_fantasia) : null,
    emitenteCnpj: String(emit.cnpj ?? ""),
    destinatarioNome: String(dest.nome ?? ""),
    destinatarioDocumento: String(dest.documento ?? ""),
    cidadeUfDestino: String(row.cidade_uf_destino ?? ""),
    quantidadeVolumes: Number(row.quantidade_volumes ?? 0),
    motoristaEntrada: String(row.motorista_entrada ?? ""),
    placaEntrada: String(row.placa_entrada ?? ""),
    conferenteEntradaSnapshot: String(row.conferente_entrada_snapshot ?? ""),
    dataEntrada: String(row.data_entrada ?? ""),
    localizacaoArmazem: row.localizacao_armazem
      ? String(row.localizacao_armazem)
      : null,
    dataArmazenamento: row.data_armazenamento
      ? String(row.data_armazenamento)
      : null,
    dataLimiteEntrega: row.data_limite_entrega
      ? String(row.data_limite_entrega)
      : null,
    motoristaSaida: String(row.motorista_saida ?? ""),
    placaSaida: String(row.placa_saida ?? ""),
    conferenteSaidaId: String(row.conferente_saida_id),
    conferenteSaidaSnapshot: String(row.conferente_saida_snapshot ?? ""),
    autorizadoPorSnapshot: String(row.autorizado_por_snapshot ?? ""),
    dataSaida: String(row.data_saida ?? ""),
  };
}

export function mapAuditoriaRow(row: Record<string, unknown>): AuditoriaLog {
  return {
    id: String(row.id),
    categoria: row.categoria as AuditoriaLog["categoria"],
    acao: String(row.acao ?? ""),
    tabelaAfetada: String(row.tabela_afetada ?? ""),
    registroId: row.registro_id ? String(row.registro_id) : null,
    atorId: row.ator_id ? String(row.ator_id) : null,
    atorNome: String(row.ator_nome_snapshot ?? ""),
    atorCodigo: row.ator_codigo_snapshot
      ? String(row.ator_codigo_snapshot)
      : null,
    atorPerfil: row.ator_perfil_snapshot
      ? String(row.ator_perfil_snapshot)
      : null,
    detalhes: String(row.detalhes ?? ""),
    dadosAnteriores:
      (row.dados_anteriores as Record<string, unknown> | null) ?? null,
    dadosNovos: (row.dados_novos as Record<string, unknown> | null) ?? null,
    criadoEm: String(row.criado_em ?? ""),
  };
}

export function mapNfItemRow(row: Record<string, unknown>): NfItem {
  return {
    id: String(row.id),
    nfId: String(row.nf_id),
    cProd: String(row.c_prod ?? ""),
    cEan: String(row.c_ean ?? "SEM GTIN"),
    cEanTrib: String(row.c_ean_trib ?? "SEM GTIN"),
    xProd: String(row.x_prod ?? ""),
    uCom: String(row.u_com ?? "UN"),
    qCom: Number(row.q_com ?? 1),
    qConferida: Number(row.q_conferida ?? 0),
    status: (row.status as StatusNFItem) ?? "PENDENTE",
    lote: row.lote ? String(row.lote) : null,
    requerRevisao: Boolean(row.requer_revisao),
    metodoMatch: row.metodo_match
      ? (String(row.metodo_match) as NfItem["metodoMatch"])
      : null,
    conferidoEm: row.conferido_em ? String(row.conferido_em) : null,
    conferidoPorId: row.conferido_por_id ? String(row.conferido_por_id) : null,
    conferidoPor: row.conferido_por ? String(row.conferido_por) : null,
    confirmadoManual: Boolean(row.confirmado_manual),
    ativo: row.ativo !== false,
  };
}

export function mapConferenciaCargaItemRow(
  row: Record<string, unknown>
): ConferenciaCargaItem {
  return {
    id: String(row.id),
    sessaoId: String(row.sessao_id),
    notaFiscalId: String(row.nota_fiscal_id),
    numeroNf: String(row.numero_nf ?? ""),
    volumeId: row.volume_id ? String(row.volume_id) : "",
    nfItemId: row.nf_item_id ? String(row.nf_item_id) : null,
    bipagemId: row.bipagem_id ? String(row.bipagem_id) : null,
    codigoBarras: String(row.codigo_barras ?? ""),
    descricaoVolume: String(row.descricao_volume ?? ""),
    conferenteId: String(row.conferente_id),
    conferenteNome: String(row.conferente_nome ?? ""),
    conferenteCodigo: String(row.conferente_codigo ?? ""),
    placaVeiculo: String(row.placa_veiculo ?? ""),
    motoristaNome: String(row.motorista_nome ?? ""),
    metodoLeitura: (row.metodo_leitura as ConferenciaCargaItem["metodoLeitura"]) ?? "CAMERA",
    adicionadoAposFechamento: Boolean(row.adicionado_apos_fechamento),
    requerRevisao: Boolean(row.requer_revisao),
    metodoMatch: row.metodo_match
      ? (String(row.metodo_match) as ConferenciaCargaItem["metodoMatch"])
      : null,
    bipadoEm: String(row.bipado_em ?? ""),
    removido: Boolean(row.removido),
    removidoEm: row.removido_em ? String(row.removido_em) : null,
    removidoPorAdmId: row.removido_por_adm_id
      ? String(row.removido_por_adm_id)
      : null,
    removidoPorAdmNome: row.removido_por_adm_nome
      ? String(row.removido_por_adm_nome)
      : null,
    removidoMotivo: row.removido_motivo ? String(row.removido_motivo) : null,
  };
}

export function mapMdfeDocumentoRow(
  row: Record<string, unknown>
): MdfeDocumento {
  return {
    id: String(row.id),
    chave: String(row.chave ?? ""),
    numero: String(row.numero ?? ""),
    serie: String(row.serie ?? ""),
    cnpjEmitente: String(row.cnpj_emitente ?? ""),
    motoristaNome: row.motorista_nome ? String(row.motorista_nome) : null,
    placa: row.placa ? String(row.placa) : null,
    origemDados:
      (String(row.origem_dados ?? "XML_UPLOAD") as MdfeDocumento["origemDados"]) ||
      "XML_UPLOAD",
    ativo: row.ativo !== false,
    criadoEm: String(row.criado_em ?? ""),
    atualizadoEm: String(row.atualizado_em ?? ""),
  };
}

export function mapCteDocumentoRow(row: Record<string, unknown>): CteDocumento {
  return {
    id: String(row.id),
    chave: String(row.chave ?? ""),
    numero: String(row.numero ?? ""),
    serie: String(row.serie ?? ""),
    cnpjTransportadora: String(row.cnpj_transportadora ?? ""),
    remetente: String(row.remetente ?? ""),
    destinatario: String(row.destinatario ?? ""),
    pesoTotal:
      row.peso_total !== null && row.peso_total !== undefined
        ? Number(row.peso_total)
        : null,
    volumesTotal: Number(row.volumes_total ?? 0),
    mdfeId: row.mdfe_id ? String(row.mdfe_id) : null,
    origemDados:
      (String(row.origem_dados ?? "XML_UPLOAD") as CteDocumento["origemDados"]) ||
      "XML_UPLOAD",
    ativo: row.ativo !== false,
    criadoEm: String(row.criado_em ?? ""),
    atualizadoEm: String(row.atualizado_em ?? ""),
  };
}

export function mapDocumentoVinculadoRow(
  row: Record<string, unknown>
): DocumentoVinculado {
  return {
    id: String(row.id),
    documentoPaiTipo:
      String(row.documento_pai_tipo ?? "CTE") === "MDFE" ? "MDFE" : "CTE",
    documentoPaiId: String(row.documento_pai_id ?? ""),
    chaveFilha: String(row.chave_filha ?? ""),
    modeloFilho: String(row.modelo_filho ?? "55") === "57" ? "57" : "55",
    status:
      String(row.status ?? "AGUARDANDO_XML") === "VINCULADO"
        ? "VINCULADO"
        : "AGUARDANDO_XML",
    ativo: row.ativo !== false,
    criadoEm: String(row.criado_em ?? ""),
    atualizadoEm: String(row.atualizado_em ?? ""),
  };
}

export function mapAuditLogRow(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    atorId: row.ator_id ? String(row.ator_id) : null,
    acao: String(row.acao ?? ""),
    alvoTipo: String(row.alvo_tipo ?? "sistema"),
    alvoId: row.alvo_id ? String(row.alvo_id) : null,
    detalhesJson:
      row.detalhes_json && typeof row.detalhes_json === "object"
        ? (row.detalhes_json as Record<string, unknown>)
        : {},
    ipOrigem: row.ip_origem ? String(row.ip_origem) : null,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  };
}
