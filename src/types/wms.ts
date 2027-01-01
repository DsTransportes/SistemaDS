export type PerfilUsuario = "ADMIN" | "AUTORIZADO_GESTAO" | "CONFERENTE";

export type RoleUsuario = "ADM" | "ESCRITORIO" | "CONFERENTE";

export type PermissaoKey =
  | "conferenciaEntrada"
  | "conferenciaSaida"
  | "monitoramentoAoVivo"
  | "recebimentoPrazos"
  | "estoqueAutorizarEnvio"
  | "enviadosExportar"
  | "auditoriaVer"
  | "criarAcessosConferente";

export type PermissoesUsuario = Record<PermissaoKey, boolean>;

export type TipoOperacao = "ENTRADA" | "SAIDA";

export type StatusSessao =
  | "ABERTA"
  | "EM_CONFERENCIA"
  | "FINALIZADA"
  | "FINALIZADA_COM_DIVERGENCIA";

export type StatusNF =
  | "AGUARDANDO_INICIO"
  | "EM_CONFERENCIA"
  | "CONFERIDA"
  | "DIVERGENTE"
  | "ARMAZENADA"
  | "AUTORIZADA_PARA_ENVIO"
  | "ENVIADA";

export type OrigemDadosNF =
  | "XML_UPLOAD"
  | "PDF_FALLBACK"
  | "EXTERNAL_API"
  | "MOCK"
  | "PENDENTE_XML"
  | "CONSULTA_SEFAZ"
  | "PENDENTE_CONSULTA"
  | "FALLBACK_MANUAL_CAMERA";

export type StatusConsultaNF = "COMPLETA" | "RESUMIDA" | "PENDENTE_XML";

export type StatusNFItem = "PENDENTE" | "CONFERIDO" | "DIVERGENTE";

export interface NfeIntegrationStatus {
  xmlParserActive: boolean;
  externalApiActive: boolean;
  providerMode: "mock" | "xml_upload" | "external_api";
}

export type CorPrazo = "VERMELHO" | "AMARELO" | "VERDE" | "SEM_PRAZO";

export type CategoriaAuditoria =
  | "USUARIOS"
  | "PRAZOS"
  | "BIPAGEM_ANTIFRAUDE"
  | "OPERACAO"
  | "ACESSO";

export type MetodoLeitura = "CAMERA" | "OCR_IMAGEM" | "TESTE_SIMULADO";

export interface Usuario {
  id: string;
  nome: string;
  email: string;
  perfil: PerfilUsuario;
  role?: RoleUsuario;
  isMasterAdmin: boolean;
  permissoes: PermissoesUsuario;
  codigoPessoal: string; // Ex.: CONF-4829, ADM-0001
  ativo: boolean;
  passwordHash: string; // PBKDF2/SHA256 hash no protótipo; Supabase Auth em prod
  inativadoEm?: string | null;
  inativadoPor?: string | null;
  excluido?: boolean;
  excluidoEm?: string | null;
  excluidoPor?: string | null;
  ultimoLoginEm?: string | null;
  criadoPor?: string | null;
  criadoEm: string;
  createdAt?: string;
  atualizadoEm: string;
}

export interface AuxiliarSessao {
  usuarioId: string;
  nome: string;
  codigoPessoal: string;
  adicionadoEm: string;
  adicionadoPor: string;
}

export interface SessaoConferencia {
  id: string;
  codigoSessao: string;
  tipoOperacao: TipoOperacao;
  motoristaNome: string;
  placaVeiculo: string;
  conferentePrincipalId: string;
  conferentePrincipalNome: string;
  conferentePrincipalCodigo: string;
  auxiliares: AuxiliarSessao[];
  status: StatusSessao;
  dataHoraAbertura: string;
  dataHoraInicio?: string | null;
  dataHoraFim?: string | null;
  observacoesDivergencia?: string | null;
  divergenciaConfirmadaPor?: string | null;
  divergenciaConfirmadaEm?: string | null;
  fechadaEm?: string | null;
  reabertaCount?: number;
  reabertaPor?: string | null;
  reabertaEm?: string | null;
  ativo: boolean;
}

export interface VolumeNF {
  id: string;
  notaFiscalId: string;
  numeroSequencial: number;
  codigoBarras: string;
  descricaoEtiqueta?: string;
  conferidoEntrada: boolean;
  conferidoEntradaEm?: string | null;
  conferidoEntradaPorId?: string | null;
  conferidoEntradaPorNome?: string | null;
  conferidoEntradaCodigo?: string | null;
  conferidoSaida: boolean;
  conferidoSaidaEm?: string | null;
  conferidoSaidaPorId?: string | null;
  conferidoSaidaPorNome?: string | null;
  conferidoSaidaCodigo?: string | null;
  ativo: boolean;
}

export type MatchLayer =
  | "VOLUME_ETIQUETA"
  | "C_EAN"
  | "C_PROD"
  | "FALLBACK_LOTE_DESCRICAO"
  | "CONFIRMACAO_MANUAL";

export interface ParsedNFeItemInput {
  cProd: string;
  cEan: string;
  cEanTrib: string;
  xProd: string;
  uCom: string;
  qCom: number;
  lote?: string | null;
}

export interface NfItem {
  id: string;
  nfId: string;
  cProd: string;
  cEan: string;
  cEanTrib: string;
  xProd: string;
  uCom: string;
  qCom: number;
  qConferida: number;
  status: StatusNFItem;
  lote?: string | null;
  requerRevisao?: boolean;
  metodoMatch?: MatchLayer | null;
  conferidoEm?: string | null;
  conferidoPorId?: string | null;
  conferidoPor?: string | null;
  confirmadoManual: boolean;
  ativo: boolean;
}

export interface NotaFiscal {
  id: string;
  chaveAcesso: string; // 44 dígitos
  numeroNf: string;
  serie: string;
  ufEmitente: string;
  aammEmissao: string;
  emitenteRazaoSocial: string;
  emitenteNomeFantasia?: string | null;
  emitenteCnpj: string;
  destinatarioNome: string;
  destinatarioDocumento: string;
  destinatarioCidade: string;
  destinatarioUf: string;
  origemDados: OrigemDadosNF;
  statusConsulta?: StatusConsultaNF;
  dataEmissao?: string | null;
  transportadoraCnpj?: string | null;
  transportadoraNome?: string | null;
  dsTransportesConstaNaNota?: boolean | null;
  sessaoEntradaId?: string | null;
  sessaoSaidaId?: string | null;
  mdfeId?: string | null;
  cteId?: string | null;
  motoristaEntrada?: string | null;
  placaEntrada?: string | null;
  conferenteEntradaResumo?: string | null;
  quantidadeVolumesEsperada: number;
  quantidadeVolumesConferidaEntrada: number;
  quantidadeVolumesConferidaSaida: number;
  status: StatusNF;
  divergenciaObservacao?: string | null;
  recebidoAdmPor?: string | null;
  recebidoAdmEm?: string | null;
  localizacaoArmazem?: string | null; // Rua / Box opcional
  dataLimiteEntrega?: string | null; // YYYY-MM-DD
  autorizadaEnvioPor?: string | null;
  autorizadaEnvioEm?: string | null;
  enviadaEm?: string | null;
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
}

export interface Bipagem {
  id: string;
  sessaoId: string;
  notaFiscalId: string;
  numeroNf: string;
  volumeId: string;
  codigoBarrasLido: string;
  tipoOperacao: TipoOperacao;
  conferenteId: string;
  conferenteNome: string;
  conferenteCodigo: string;
  metodoLeitura: MetodoLeitura;
  bipadoEm: string;
  estornado: boolean;
}

export interface RegistroEnviado {
  id: string;
  notaFiscalId: string;
  chaveAcesso: string;
  numeroNf: string;
  emitenteRazaoSocial: string;
  emitenteNomeFantasia?: string | null;
  emitenteCnpj: string;
  destinatarioNome: string;
  destinatarioDocumento: string;
  cidadeUfDestino: string;
  quantidadeVolumes: number;
  motoristaEntrada: string;
  placaEntrada: string;
  conferenteEntradaSnapshot: string;
  dataEntrada: string;
  localizacaoArmazem?: string | null;
  dataArmazenamento?: string | null;
  dataLimiteEntrega?: string | null;
  motoristaSaida: string;
  placaSaida: string;
  conferenteSaidaId: string;
  conferenteSaidaSnapshot: string;
  autorizadoPorSnapshot: string;
  dataSaida: string;
}

export interface AuditoriaLog {
  id: string;
  categoria: CategoriaAuditoria;
  acao: string;
  tabelaAfetada: string;
  registroId?: string | null;
  atorId?: string | null;
  atorNome: string;
  atorCodigo?: string | null;
  atorPerfil?: string | null;
  detalhes: string;
  dadosAnteriores?: Record<string, unknown> | null;
  dadosNovos?: Record<string, unknown> | null;
  criadoEm: string;
}

export interface AuditLog {
  id: string;
  atorId?: string | null;
  acao: string;
  alvoTipo: string;
  alvoId?: string | null;
  detalhesJson: Record<string, unknown>;
  ipOrigem?: string | null;
  createdAt: string;
}

export interface NFeParsedData {
  chaveAcesso: string;
  validaDigito: boolean;
  ufEmitente: string;
  aammEmissao: string;
  emitenteCnpj: string;
  modelo: string;
  serie: string;
  numeroNf: string;
  emitenteRazaoSocial: string;
  emitenteNomeFantasia?: string | null;
  destinatarioNome: string;
  destinatarioDocumento: string;
  destinatarioCidade: string;
  destinatarioUf: string;
  quantidadeVolumesEsperada: number;
  codigosVolumes: string[];
  origemDados: OrigemDadosNF;
  statusConsulta?: StatusConsultaNF;
  dataEmissao?: string | null;
  transportadoraCnpj?: string | null;
  transportadoraNome?: string | null;
  dsTransportesConstaNaNota?: boolean | null;
  itens?: ParsedNFeItemInput[];
  nfExistenteId?: string | null;
  mdfeId?: string | null;
  cteId?: string | null;
  alertaFallbackPdf?: string | null;
}

export type OrigemDocumentoMdfe = "XML_UPLOAD" | "CAMERA_CHAVE";
export type OrigemDocumentoCte = "XML_UPLOAD" | "PDF_FALLBACK" | "CAMERA_CHAVE";

export interface MdfeDocumento {
  id: string;
  chave: string; // 44 dígitos
  numero: string;
  serie: string;
  cnpjEmitente: string;
  motoristaNome?: string | null;
  placa?: string | null;
  origemDados: OrigemDocumentoMdfe;
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
}

export interface CteDocumento {
  id: string;
  chave: string; // 44 dígitos
  numero: string;
  serie: string;
  cnpjTransportadora: string;
  remetente: string;
  destinatario: string;
  pesoTotal?: number | null;
  volumesTotal: number;
  mdfeId?: string | null;
  origemDados: OrigemDocumentoCte;
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
}

export interface DocumentoVinculado {
  id: string;
  documentoPaiTipo: "MDFE" | "CTE";
  documentoPaiId: string;
  chaveFilha: string; // 44 dígitos
  modeloFilho: "55" | "57";
  status: "AGUARDANDO_XML" | "VINCULADO";
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
}

export interface CteParsedData {
  chave: string;
  numero: string;
  serie: string;
  cnpjTransportadora: string;
  remetente: string;
  destinatario: string;
  pesoTotal: number | null;
  volumesTotal: number;
  chavesNfeVinculadas: string[];
  origemDados: OrigemDocumentoCte;
  dsTransportesConstaNaNota?: boolean | null;
  alertaFallbackPdf?: string | null;
}

export interface MdfeParsedData {
  chave: string;
  numero: string;
  serie: string;
  cnpjEmitente: string;
  motoristaNome?: string | null;
  placa?: string | null;
  chavesCteVinculadas: string[];
  chavesNfeVinculadas: string[];
  origemDados: OrigemDocumentoMdfe;
}

export interface PrazoInfo {
  cor: CorPrazo;
  diasRestantes: number | null;
  label: string;
}

export interface ScanCandidate {
  nfId: string;
  numeroNf: string;
  emitenteNome: string;
  targetType: "VOLUME" | "ITEM";
  targetId: string;
  codigoDetectado: string;
  descricao: string;
  progressoTexto: string;
  matchLayer: MatchLayer;
  requerRevisao?: boolean;
}

export interface ScanResult {
  ok: boolean;
  code:
    | "SCANNED"
    | "DUPLICATE_SCAN"
    | "AMBIGUOUS_MATCH"
    | "VOLUME_NOT_IN_SESSION"
    | "UNAUTHORIZED"
    | "SESSION_NOT_FOUND"
    | "INVALID_STATE";
  message: string;
  scanKind?: "VOLUME" | "ITEM_PRODUTO";
  matchLayer?: MatchLayer;
  requerRevisao?: boolean;
  candidates?: ScanCandidate[];
  notaFiscal?: NotaFiscal;
  volume?: VolumeNF;
  nfItem?: NfItem;
  nfCompleta?: boolean;
  bipagem?: Bipagem;
}

export interface EmpresaConfig {
  id: string;
  nomeEmpresa: string;
  cnpj: string;
  enderecoCompleto: string;
  telefoneContato: string;
  emailInstitucional: string;
  logoUrl?: string | null;
  logoStoragePath?: string | null;
  atualizadoPor?: string | null;
  atualizadoPorNome?: string | null;
  atualizadoEm: string;
}

export interface ConferenciaCargaItem {
  id: string;
  sessaoId: string;
  notaFiscalId: string;
  numeroNf: string;
  volumeId: string;
  bipagemId?: string | null;
  codigoBarras: string;
  descricaoVolume: string;
  nfItemId?: string | null;
  conferenteId: string;
  conferenteNome: string;
  conferenteCodigo: string;
  placaVeiculo: string;
  motoristaNome: string;
  metodoLeitura: MetodoLeitura;
  adicionadoAposFechamento: boolean;
  requerRevisao?: boolean;
  metodoMatch?: MatchLayer | null;
  bipadoEm: string;
  removido: boolean;
  removidoEm?: string | null;
  removidoPorAdmId?: string | null;
  removidoPorAdmNome?: string | null;
  removidoMotivo?: string | null;
}

export interface WmsStoreState {
  version: number;
  empresaConfig: EmpresaConfig;
  usuarios: Usuario[];
  sessoes: SessaoConferencia[];
  notasFiscais: NotaFiscal[];
  nfItens: NfItem[];
  volumes: VolumeNF[];
  bipagens: Bipagem[];
  conferenciaCargaItens: ConferenciaCargaItem[];
  mdfeDocumentos: MdfeDocumento[];
  cteDocumentos: CteDocumento[];
  documentosVinculados: DocumentoVinculado[];
  registrosEnviados: RegistroEnviado[];
  auditoriaLogs: AuditoriaLog[];
  auditLogs?: AuditLog[];
  alertasModalAckSessionId?: string | null;
  pendingE6ExceptionsCount?: number;
  e6Movimentacoes?: MovimentacaoSaidaE6[];
  e6Exceptions?: LogExcecaoSaidaE6[];
}

export interface MotoristaCadastro {
  id: string;
  nome: string;
  cpf?: string | null;
  cnh?: string | null;
  telefone?: string | null;
  placaVeiculo?: string | null;
  ativo: boolean;
}

export interface RotaExpedicao {
  id: string;
  codigo?: string | null;
  nome: string;
  cidadeUf: string;
  uf?: string | null;
  motoristaPadraoId?: string | null;
  placaVeiculo?: string | null;
  status: "PLANEJADA" | "AUTORIZADA" | "EM_EXPEDICAO" | "FINALIZADA" | "CANCELADA";
  ativo: boolean;
}

export interface MovimentacaoSaidaE6 {
  id: string;
  codigoItem: string;
  entradaId: string;
  chaveNfeOrigem: string;
  rotaId?: string | null;
  cidadeUf: string;
  motoristaId?: string | null;
  conferenteSaidaId: string;
  cargaVeiculo?: string | null;
  dataHoraSaida: string;
  status: "OK" | "ESTORNO";
  estornoDeId?: string | null;
  estornoMotivo?: string | null;
}

export interface MovimentacaoSaidaE6Rich extends MovimentacaoSaidaE6 {
  itemDescricao?: string | null;
  numeroNfOrigem?: string | null;
  emitenteOrigem?: string | null;
  destinatarioOrigem?: string | null;
  dataEntradaOrigem?: string | null;
  rotaNome?: string | null;
  rotaCodigo?: string | null;
  motoristaNome?: string | null;
  conferenteNome?: string | null;
  conferenteCodigo?: string | null;
  estornada?: boolean;
}

export interface LogExcecaoSaidaE6 {
  id: string;
  codigoItem: string;
  motivo: "SEM_ENTRADA" | "SALDO_ZERADO";
  rotaId?: string | null;
  cidadeUf?: string | null;
  motoristaId?: string | null;
  conferenteSaidaId: string;
  cargaVeiculo?: string | null;
  dataHoraBip: string;
  status:
    | "PENDENTE"
    | "EM_ANALISE"
    | "REGULARIZADO"
    | "RESOLVIDO"
    | "RESOLVIDA"
    | "DESCARTADO"
    | "CANCELADO";
  resolucaoTipo?: string | null;
  chaveNfeVinculada?: string | null;
  observacaoAdm?: string | null;
  resolvidoPorId?: string | null;
  resolvidoEm?: string | null;
}

export interface ExcecaoSaidaE6Rich extends LogExcecaoSaidaE6 {
  rotaNome?: string | null;
  rotaCodigo?: string | null;
  motoristaNome?: string | null;
  conferenteNome?: string | null;
  conferenteCodigo?: string | null;
  resolvidoPorNome?: string | null;
  resolvidoPorCodigo?: string | null;
}

export interface SaidaE6ScanResponse {
  status: "OK" | "EXCECAO";
  movimentacao_id?: string;
  entrada_id?: string;
  chave_nfe_origem?: string;
  saldo_restante?: number;
  carga_veiculo?: string | null;
  motivo?: "SEM_ENTRADA" | "SALDO_ZERADO";
  excecao_id?: string;
}

export interface SaidaE6EstornoResponse {
  status: "ESTORNADO";
  tipo: "OK" | "EXCECAO";
  estorno_id: string;
  original_id: string;
  entrada_id?: string;
  codigo_item: string;
  saldo_restante?: number;
}

export interface SaidaE6RegularizacaoResponse {
  status: "REGULARIZADO";
  resolucao_tipo: "VINCULADO_NF" | "AJUSTE_MANUAL";
  excecao_id: string;
  entrada_id?: string;
  movimentacao_id?: string;
  chave_nfe_vinculada?: string;
  numero_nf?: string;
  saldo_restante?: number;
  entrada_retroativa_criada?: boolean;
}
