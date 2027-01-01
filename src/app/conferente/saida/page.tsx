"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  MapPin,
  PackageCheck,
  Play,
  Square,
  UserPlus,
  X,
  Zap,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import {
  useWms,
  type AuxiliaryCandidate,
} from "@/components/providers/WmsProvider";
import { NfStatusBadge } from "@/components/ui/StatusBadge";
import { ShakeFeedback, TactileButton } from "@/components/ux/TactileButton";
import { getDocumentoFiscalInfo } from "@/lib/nfe-parser";
import {
  normalizeDriverNamePostel,
  normalizePlatePostel,
} from "@/lib/postel";
import { aberturaSessaoSchema } from "@/lib/security/validation";

export default function ConferenciaSaidaIndexPage() {
  const router = useRouter();
  const { state, resolveAuxiliaryCandidate, openOutboundSession } = useWms();

  const authorizedNfs = useMemo(
    () =>
      state.notasFiscais.filter(
        (n) => n.ativo && n.status === "AUTORIZADA_PARA_ENVIO"
      ),
    [state.notasFiscais]
  );

  const cities = useMemo(
    () =>
      Array.from(
        new Set(
          authorizedNfs.map((n) => `${n.destinatarioCidade}/${n.destinatarioUf}`)
        )
      ).sort(),
    [authorizedNfs]
  );

  const [cityFilter, setCityFilter] = useState("TODAS");
  const [selectedNfIds, setSelectedNfIds] = useState<string[]>([]);
  const [motoristaNome, setMotoristaNome] = useState("");
  const [placaVeiculo, setPlacaVeiculo] = useState("");
  const [auxInput, setAuxInput] = useState("");
  const [auxiliares, setAuxiliares] = useState<AuxiliaryCandidate[]>([]);
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredNfs = useMemo(
    () =>
      authorizedNfs.filter((n) =>
        cityFilter === "TODAS"
          ? true
          : `${n.destinatarioCidade}/${n.destinatarioUf}` === cityFilter
      ),
    [authorizedNfs, cityFilter]
  );

  const toggleNf = (id: string) => {
    setSelectedNfIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleAddAux = async () => {
    setErrorMsg(null);
    const clean = auxInput.trim();
    if (!clean) return;
    const res = await resolveAuxiliaryCandidate(clean);
    if (!res.ok) {
      setErrorMsg(res.message);
      return;
    }
    if (!auxiliares.some((a) => a.id === res.usuario.id)) {
      setAuxiliares((p) => [...p, res.usuario]);
    }
    setAuxInput("");
  };

  const handleStartOutbound = async () => {
    setErrorMsg(null);
    const validated = aberturaSessaoSchema.safeParse({
      motoristaNome,
      placaVeiculo,
    });
    if (!validated.success) {
      setErrorMsg(validated.error.issues[0]?.message || "Dados inválidos.");
      return;
    }
    if (selectedNfIds.length === 0) {
      setErrorMsg("Selecione ao menos uma NF autorizada para iniciar a saída.");
      return;
    }
    setStarting(true);
    try {
      const res = await openOutboundSession({
        motoristaNome: validated.data.motoristaNome,
        placaVeiculo: validated.data.placaVeiculo,
        auxiliaresIds: auxiliares.map((a) => a.id),
        notaFiscalIds: selectedNfIds,
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      router.push(`/conferente/saida/${res.sessionId}`);
    } finally {
      setStarting(false);
    }
  };

  return (
    <AppShell
      requiredArea="CONFERENTE"
      requiredPermission="conferenciaSaida"
      title="Conferência de Saída / Despacho"
      subtitle="Selecione cargas autorizadas pelo escritório e informe motorista e placa de saída"
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-[#0095EB]/30 bg-gradient-to-r from-[#0B1C26] to-[#132A38] p-4 text-white shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-[#00B4D8]">
              <Zap className="h-3.5 w-3.5" />
              Modo E6 • Alta Velocidade
            </span>
            <p className="text-sm font-bold">
              Leitura Contínua por Cidade/UF ou Rota (sem trava por NF)
            </p>
            <p className="text-xs text-slate-300">
              Baixa automática FIFO na câmera com estorno auditável em 1 toque.
            </p>
          </div>
          <Link
            href="/conferente/saida/e6"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0095EB] px-4 text-xs font-bold text-white shadow hover:bg-[#007AC2] transition"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>Abrir Operação E6</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {errorMsg && (
          <ShakeFeedback shakeKey={errorMsg}>
            <div className="flex items-center gap-2 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3 text-xs font-semibold text-[#991B1B]">
              <AlertTriangle className="h-4 w-4 text-[#EF4444] shrink-0" />
              <span>{errorMsg}</span>
            </div>
          </ShakeFeedback>
        )}

        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
          <h2 className="text-sm font-bold text-[#0B1C26]">
            1. Veículo e Motorista de Saída (Digitação Mínima)
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                Nome do Motorista de Saída *
              </label>
              <input
                type="text"
                value={motoristaNome}
                onChange={(e) => setMotoristaNome(e.target.value)}
                onBlur={() =>
                  setMotoristaNome((v) => normalizeDriverNamePostel(v))
                }
                placeholder="Ex.: Cláudio Roberto Nunes"
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-sm outline-none focus:border-[#0095EB] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                Placa do Veículo de Saída *
              </label>
              <input
                type="text"
                maxLength={10}
                value={placaVeiculo}
                onChange={(e) => setPlacaVeiculo(e.target.value)}
                onBlur={() => setPlacaVeiculo((v) => normalizePlatePostel(v))}
                placeholder="Ex.: rto-5g11 ou RTO5G11"
                className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 font-mono text-sm uppercase outline-none focus:border-[#0095EB] focus:bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <input
              type="text"
              value={auxInput}
              onChange={(e) => setAuxInput(e.target.value)}
              placeholder="Auxiliar opcional (CONF-XXXX)"
              className="h-10 flex-1 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs"
            />
            <TactileButton
              type="button"
              onClick={() => void handleAddAux()}
              className="inline-flex h-10 items-center gap-1 rounded-xl bg-[#0B1C26] px-3 text-xs font-bold text-white"
            >
              <UserPlus className="h-3.5 w-3.5 text-[#00B4D8]" />
              <span>Adicionar</span>
            </TactileButton>
          </div>
          {auxiliares.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {auxiliares.map((u) => (
                <span
                  key={u.id}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#E6F4FD] px-2.5 py-1 text-xs font-semibold text-[#0B1C26]"
                >
                  {u.nome} ({u.codigoPessoal})
                  <button
                    type="button"
                    onClick={() =>
                      setAuxiliares((p) => p.filter((x) => x.id !== u.id))
                    }
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0B1C26]">
              2. Cargas Autorizadas para Envio ({filteredNfs.length})
            </h2>
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="h-9 rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs font-medium"
            >
              <option value="TODAS">Todas as Cidades/UF</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {filteredNfs.length === 0 ? (
            <div className="rounded-xl bg-[#F4F7F9] p-6 text-center text-xs text-[#64748B]">
              Nenhuma NF autorizada para envio neste filtro.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredNfs.map((nf) => {
                const selected = selectedNfIds.includes(nf.id);
                return (
                  <TactileButton
                    key={nf.id}
                    type="button"
                    onClick={() => toggleNf(nf.id)}
                    className={`w-full rounded-xl border p-3.5 text-left transition ${
                      selected
                        ? "border-[#0095EB] bg-[#E6F4FD]"
                        : "border-[#E2E8F0] bg-[#F4F7F9] hover:bg-[#E6F4FD]/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {selected ? (
                          <CheckSquare className="h-5 w-5 text-[#0095EB] shrink-0 mt-0.5" />
                        ) : (
                          <Square className="h-5 w-5 text-[#64748B] shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE" && (
                              <span className="rounded bg-[#7C3AED] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                                CT-e
                              </span>
                            )}
                            <span className="font-mono text-sm font-bold text-[#0B1C26]">
                              {getDocumentoFiscalInfo(nf.chaveAcesso).tipo === "CTE"
                                ? `CT-e ${nf.numeroNf}`
                                : `NF ${nf.numeroNf}`}
                            </span>
                            <NfStatusBadge status={nf.status} />
                          </div>
                          <p className="mt-1 text-xs font-medium text-[#0B1C26]">
                            {nf.destinatarioNome}
                          </p>
                          <p className="mt-0.5 flex items-center gap-1 text-xs font-bold text-[#007AC2]">
                            <MapPin className="h-3.5 w-3.5" />
                            {nf.destinatarioCidade}/{nf.destinatarioUf}
                            {nf.localizacaoArmazem && (
                              <span className="font-normal text-[#64748B]">
                                • {nf.localizacaoArmazem}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 font-mono text-xs font-bold text-[#0B1C26] border border-[#E2E8F0]">
                        <PackageCheck className="h-3.5 w-3.5 text-[#0095EB]" />
                        {nf.quantidadeVolumesEsperada} vol(s)
                      </span>
                    </div>
                  </TactileButton>
                );
              })}
            </div>
          )}

          <TactileButton
            type="button"
            disabled={selectedNfIds.length === 0 || starting}
            onClick={() => void handleStartOutbound()}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>
              Iniciar Bipagem de Saída ({selectedNfIds.length} NF(s) selecionada(s))
            </span>
          </TactileButton>
        </section>
      </div>
    </AppShell>
  );
}
