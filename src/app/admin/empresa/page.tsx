"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CheckCircle2,
  Cpu,
  FileClock,
  ImagePlus,
  Mail,
  MapPin,
  Phone,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR } from "@/lib/nfe-parser";
import {
  normalizeCnpjPostel,
  normalizePhonePostel,
  normalizeSingleLinePostel,
} from "@/lib/postel";
import type { EmpresaConfig, NfeIntegrationStatus } from "@/types/wms";

const FALLBACK_LOGO = "/images/ds-transportes-logo.png";

const SAVE_STEPS = [
  "Aplicando Lei de Postel em CNPJ e telefone...",
  "Validando arquivo de logo e regras RLS...",
  "Persistindo no Supabase & gravando log de auditoria...",
  "Dados da empresa atualizados para os relatórios PDF!",
];

function EmpresaConfigForm({
  initialConfig,
  nfeStatus,
}: {
  initialConfig: EmpresaConfig;
  nfeStatus: NfeIntegrationStatus;
}) {
  const { updateEmpresaConfig } = useWms();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [nomeEmpresa, setNomeEmpresa] = useState(
    initialConfig.nomeEmpresa || "DS Transportes"
  );
  const [cnpj, setCnpj] = useState(initialConfig.cnpj || "");
  const [enderecoCompleto, setEnderecoCompleto] = useState(
    initialConfig.enderecoCompleto || ""
  );
  const [telefoneContato, setTelefoneContato] = useState(
    initialConfig.telefoneContato || ""
  );
  const [emailInstitucional, setEmailInstitucional] = useState(
    initialConfig.emailInstitucional || ""
  );

  const [selectedLogoFile, setSelectedLogoFile] = useState<File | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveStepIdx, setSaveStepIdx] = useState(0);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const activeLogoSrc = removeLogo
    ? FALLBACK_LOGO
    : previewObjectUrl || initialConfig.logoUrl || FALLBACK_LOGO;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setFeedback({
        ok: false,
        message: "Formato inválido. Selecione uma imagem PNG, JPG ou WebP.",
      });
      return;
    }

    if (file.size > 2 * 1024 * 1024) {
      setFeedback({
        ok: false,
        message: "A imagem da logo deve ter no máximo 2 MB.",
      });
      return;
    }

    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    const objUrl = URL.createObjectURL(file);
    setSelectedLogoFile(file);
    setPreviewObjectUrl(objUrl);
    setRemoveLogo(false);
    setFeedback(null);
  };

  const handleResetLogo = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    setPreviewObjectUrl(null);
    setSelectedLogoFile(null);
    setRemoveLogo(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const formattedNome = normalizeSingleLinePostel(nomeEmpresa);
    const formattedCnpj = normalizeCnpjPostel(cnpj);
    const formattedEndereco = normalizeSingleLinePostel(enderecoCompleto);
    const formattedPhone = normalizePhonePostel(telefoneContato);
    const cleanEmail = emailInstitucional.trim().toLowerCase();

    setNomeEmpresa(formattedNome);
    setCnpj(formattedCnpj);
    setEnderecoCompleto(formattedEndereco);
    setTelefoneContato(formattedPhone);
    setEmailInstitucional(cleanEmail);

    setSaving(true);
    try {
      await runLaborIllusionSequence(SAVE_STEPS.length, setSaveStepIdx, 130);
      const res = await updateEmpresaConfig({
        nomeEmpresa: formattedNome,
        cnpj: formattedCnpj,
        enderecoCompleto: formattedEndereco,
        telefoneContato: formattedPhone,
        emailInstitucional: cleanEmail,
        logoFile: selectedLogoFile,
        removeLogo,
      });

      if (!res.ok) {
        setFeedback({
          ok: false,
          message: res.message || "Erro ao salvar os dados da empresa.",
        });
        return;
      }

      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
      setPreviewObjectUrl(null);
      setSelectedLogoFile(null);
      setRemoveLogo(false);
      setFeedback({
        ok: true,
        message:
          "Dados institucionais salvos! Todos os novos PDFs já usarão este cabeçalho atualizado.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {saving && (
        <LaborIllusionProgress
          title="Salvando Dados da Empresa"
          steps={SAVE_STEPS}
          currentStepIndex={saveStepIdx}
        />
      )}

      {feedback && !saving && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.ok
              ? "border-[#10B981]/40 bg-[#D1FAE5] text-[#065F46]"
              : "border-[#EF4444]/40 bg-[#FEE2E2] text-[#991B1B]"
          }`}
        >
          <CheckCircle2
            className={`h-4 w-4 shrink-0 ${
              feedback.ok ? "text-[#10B981]" : "text-[#EF4444]"
            }`}
          />
          <span>{feedback.message}</span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Formulário */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="lg:col-span-7 rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E6F4FD] text-[#0095EB]">
                <Building2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[#0B1C26]">
                  Identidade Institucional & Cabeçalho PDF
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  Campos formatados automaticamente pela Lei de Postel
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E6F4FD] px-2.5 py-1 text-[10px] font-bold text-[#007AC2]">
              <ShieldCheck className="h-3 w-3" />
              RLS ADM
            </span>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#0B1C26]">
                Nome / Razão Social *
              </label>
              <input
                type="text"
                required
                value={nomeEmpresa}
                onChange={(e) => setNomeEmpresa(e.target.value)}
                onBlur={() =>
                  setNomeEmpresa(normalizeSingleLinePostel(nomeEmpresa))
                }
                placeholder="Ex.: DS Transportes e Logística Ltda"
                className="mt-1 h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-sm outline-none focus:border-[#0095EB] focus:bg-white"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#0B1C26]">
                CNPJ
              </label>
              <input
                type="text"
                value={cnpj}
                onChange={(e) => setCnpj(e.target.value)}
                onBlur={() => setCnpj(normalizeCnpjPostel(cnpj))}
                placeholder="Aceita com ou sem pontuação"
                className="mt-1 h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 font-mono text-sm outline-none focus:border-[#0095EB] focus:bg-white"
              />
              <p className="mt-1 text-[10px] text-[#64748B]">
                Ex.: 12345678000190 → 12.345.678/0001-90
              </p>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#0B1C26]">
                Telefone / Contato
              </label>
              <div className="relative mt-1">
                <Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={telefoneContato}
                  onChange={(e) => setTelefoneContato(e.target.value)}
                  onBlur={() =>
                    setTelefoneContato(normalizePhonePostel(telefoneContato))
                  }
                  placeholder="(11) 99999-9999"
                  className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] pl-9 pr-3 text-sm outline-none focus:border-[#0095EB] focus:bg-white"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#0B1C26]">
                Endereço Completo
              </label>
              <div className="relative mt-1">
                <MapPin className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={enderecoCompleto}
                  onChange={(e) => setEnderecoCompleto(e.target.value)}
                  onBlur={() =>
                    setEnderecoCompleto(
                      normalizeSingleLinePostel(enderecoCompleto)
                    )
                  }
                  placeholder="Rua, número, bairro, Cidade/UF e CEP"
                  className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] pl-9 pr-3 text-sm outline-none focus:border-[#0095EB] focus:bg-white"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#0B1C26]">
                E-mail Institucional
              </label>
              <div className="relative mt-1">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="email"
                  value={emailInstitucional}
                  onChange={(e) => setEmailInstitucional(e.target.value)}
                  placeholder="contato@dstransportes.com.br"
                  className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] pl-9 pr-3 text-sm outline-none focus:border-[#0095EB] focus:bg-white"
                />
              </div>
            </div>
          </div>

          {/* Upload da Logo */}
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImagePlus className="h-4 w-4 text-[#0095EB]" />
                <span className="text-xs font-bold text-[#0B1C26]">
                  Logo da Empresa (PNG, JPG ou WebP — máx. 2 MB)
                </span>
              </div>
              {(initialConfig.logoUrl || selectedLogoFile) && (
                <button
                  type="button"
                  onClick={handleResetLogo}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#64748B] hover:text-[#EF4444]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Usar logo padrão
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-16 w-28 items-center justify-center overflow-hidden rounded-xl border border-[#E2E8F0] bg-white p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeLogoSrc}
                  alt="Preview Logo DS Transportes"
                  className="max-h-full max-w-full object-contain"
                />
              </div>

              <div className="flex-1 min-w-[200px] space-y-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                  id="empresa-logo-upload"
                />
                <label
                  htmlFor="empresa-logo-upload"
                  className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#0095EB]/40 bg-white px-3.5 py-2 text-xs font-bold text-[#007AC2] shadow-2xs transition hover:bg-[#E6F4FD]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {selectedLogoFile
                      ? `Trocar imagem (${selectedLogoFile.name})`
                      : "Enviar nova logo"}
                  </span>
                </label>
                <p className="text-[11px] text-[#64748B]">
                  {selectedLogoFile
                    ? "Preview instantâneo pronto. Clique em Salvar para gravar no Storage."
                    : initialConfig.logoUrl
                    ? "Logo personalizada ativa no Supabase Storage."
                    : "Fallback ativo: logo padrão oficial da DS Transportes."}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <TactileButton
              type="submit"
              disabled={saving}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#0095EB] px-5 text-xs font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              <span>Salvar Dados da Empresa</span>
            </TactileButton>
          </div>
        </form>

        {/* Pré-visualização ao vivo do cabeçalho PDF */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#0B1C26]">
                <Sparkles className="h-4 w-4 text-[#0095EB]" />
                <span>Prévia do Cabeçalho no PDF</span>
              </div>
              <span className="rounded-full bg-[#F4F7F9] px-2 py-0.5 text-[10px] font-semibold text-[#64748B]">
                Tempo Real
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 text-center space-y-1.5">
              <div className="mx-auto flex h-14 w-32 items-center justify-center rounded-lg bg-white p-1.5 shadow-2xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeLogoSrc}
                  alt="Logo cabeçalho PDF"
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <p className="pt-1 text-base font-extrabold text-[#0B1C26]">
                {nomeEmpresa || "DS Transportes"}
              </p>
              <p className="text-[11px] font-medium text-[#334155]">
                {cnpj
                  ? `CNPJ: ${normalizeCnpjPostel(cnpj)}`
                  : "CNPJ não informado"}
              </p>
              <p className="text-[11px] text-[#64748B]">
                {enderecoCompleto || "Endereço da transportadora não informado"}
              </p>
              <p className="text-[11px] text-[#64748B]">
                {[
                  telefoneContato
                    ? `Contato: ${normalizePhonePostel(telefoneContato)}`
                    : null,
                  emailInstitucional ? `E-mail: ${emailInstitucional}` : null,
                ]
                  .filter(Boolean)
                  .join(" • ") || "Telefone e e-mail institucional"}
              </p>

              <div className="mt-3 border-t border-slate-200 pt-2.5">
                <p className="text-xs font-bold uppercase tracking-wide text-[#007AC2]">
                  Comprovante de Consulta de Mercadoria
                </p>
                <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
                  <div className="grid grid-cols-4 bg-[#0B1C26] px-2 py-1.5 text-[9px] font-bold text-white">
                    <span>Emitente</span>
                    <span>Código NF</span>
                    <span>Data</span>
                    <span>Status</span>
                  </div>
                  <div className="grid grid-cols-4 bg-white px-2 py-1.5 text-[9px] text-[#64748B]">
                    <span>Exemplo S.A.</span>
                    <span>000482911</span>
                    <span>30/12/2026</span>
                    <span className="font-semibold text-[#007AC2]">
                      Aguardando envio
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {initialConfig.atualizadoPorNome && (
              <p className="text-[11px] text-[#64748B]">
                Última atualização por{" "}
                <strong className="text-[#0B1C26]">
                  {initialConfig.atualizadoPorNome}
                </strong>{" "}
                em {formatDateTimeBR(initialConfig.atualizadoEm)}.
              </p>
            )}
          </div>

          {/* Card Discreto de Status das Integrações NF-e */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#0B1C26]">
                <Cpu className="h-4 w-4 text-[#0095EB]" />
                <span>Integrações NF-e (Motor Híbrido)</span>
              </div>
              <span className="rounded-full bg-[#E6F4FD] px-2 py-0.5 text-[10px] font-bold text-[#007AC2]">
                Híbrido
              </span>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 py-2">
                <span className="font-semibold text-[#0B1C26]">
                  Parser XML (Gratuito)
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2.5 py-0.5 text-[11px] font-bold text-[#065F46]">
                  🟢 Ativo
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 py-2">
                <span className="font-semibold text-[#0B1C26]">
                  API Consulta NF-e (Infosimples)
                </span>
                {nfeStatus.externalApiActive ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2.5 py-0.5 text-[11px] font-bold text-[#065F46]">
                    🟢 Ativa
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-bold text-[#92400E]">
                    🟡 Pendente de ativação (aguardando chave na Vercel)
                  </span>
                )}
              </div>
            </div>

            <p className="text-[11px] text-[#64748B]">
              Ordem automática de consulta: 1º XML já importado no banco → 2º
              API Infosimples (quando <code className="font-mono">NFE_API_KEY</code>{" "}
              estiver configurada) → 3º Fallback{" "}
              <code className="font-mono">PENDENTE_XML</code> sem travar a doca.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DadosEmpresaPage() {
  const { state } = useWms();
  const [nfeStatus, setNfeStatus] = useState<NfeIntegrationStatus>({
    xmlParserActive: true,
    externalApiActive: false,
    providerMode: "xml_upload",
  });

  useEffect(() => {
    let active = true;
    fetch("/api/nfe/consultar", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { ok?: boolean; status?: NfeIntegrationStatus } | null) => {
        if (active && json?.ok && json.status) {
          setNfeStatus(json.status);
        }
      })
      .catch(() => {
        // fallback silencioso
      });
    return () => {
      active = false;
    };
  }, []);

  const companyAuditLogs = useMemo(
    () =>
      state.auditoriaLogs
        .filter((l) => l.tabelaAfetada === "empresa_config")
        .slice(0, 6),
    [state.auditoriaLogs]
  );

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredRole="ADM"
      title="Dados da Empresa"
      subtitle="Configuração institucional centralizada para cabeçalho dos PDFs e identificação oficial"
    >
      <div className="space-y-5">
        <EmpresaConfigForm
          key={`${state.empresaConfig.id}-${state.empresaConfig.atualizadoEm}`}
          initialConfig={state.empresaConfig}
          nfeStatus={nfeStatus}
        />

        {companyAuditLogs.length > 0 && (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#0B1C26]">
              <FileClock className="h-4 w-4 text-[#0095EB]" />
              <span>Auditoria de Alterações da Empresa</span>
            </div>
            <div className="divide-y divide-slate-100">
              {companyAuditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#0B1C26]">
                      {log.detalhes}
                    </p>
                    <p className="text-[11px] text-[#64748B]">
                      Alterado por {log.atorNome} ({log.atorCodigo || "ADM"})
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    {formatDateTimeBR(log.criadoEm)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
