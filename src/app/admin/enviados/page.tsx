"use client";

import React, { useMemo, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Search,
  Send,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { TactileButton } from "@/components/ux/TactileButton";
import {
  exportEnviadosToCSV,
  exportEnviadosToExcel,
  exportEnviadosToPDF,
} from "@/lib/export";
import { formatDateBR, formatDateTimeBR, formatPlate } from "@/lib/nfe-parser";
import { matchesPostelSearch } from "@/lib/postel";
import { maskCnpj } from "@/lib/security/masking";

const EXPORT_STEPS = [
  "Consolidando histórico de entrada e saída...",
  "Formatando cabeçalho institucional DS Transportes...",
  "Gerando arquivo para download...",
];

export default function RegistroEnviadosPage() {
  const { state } = useWms();

  const [dataInicial, setDataInicial] = useState("");
  const [dataFinal, setDataFinal] = useState("");
  const [cidadeFilter, setCidadeFilter] = useState("TODAS");
  const [searchText, setSearchText] = useState("");
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportStepIdx, setExportStepIdx] = useState(0);

  const cities = useMemo(
    () =>
      Array.from(
        new Set(state.registrosEnviados.map((r) => r.cidadeUfDestino))
      ).sort(),
    [state.registrosEnviados]
  );

  const filtered = useMemo(() => {
    return state.registrosEnviados.filter((r) => {
      const dateStr = r.dataSaida.slice(0, 10);
      if (dataInicial && dateStr < dataInicial) return false;
      if (dataFinal && dateStr > dataFinal) return false;
      if (cidadeFilter !== "TODAS" && r.cidadeUfDestino !== cidadeFilter)
        return false;

      if (!searchText.trim()) return true;
      const hay = [
        r.numeroNf,
        r.chaveAcesso,
        r.emitenteRazaoSocial,
        r.emitenteNomeFantasia || "",
        r.emitenteCnpj,
        r.destinatarioNome,
        r.cidadeUfDestino,
        r.motoristaEntrada,
        r.placaEntrada,
        r.motoristaSaida,
        r.placaSaida,
        r.conferenteEntradaSnapshot,
        r.conferenteSaidaSnapshot,
      ].join(" ");
      return matchesPostelSearch(hay, searchText);
    });
  }, [
    state.registrosEnviados,
    dataInicial,
    dataFinal,
    cidadeFilter,
    searchText,
  ]);

  const periodoLabel =
    dataInicial || dataFinal
      ? `${dataInicial ? formatDateBR(dataInicial) : "Início"} até ${
          dataFinal ? formatDateBR(dataFinal) : "Hoje"
        }`
      : "Todo o histórico";

  const runExport = async (kind: "CSV" | "EXCEL" | "PDF") => {
    setExporting(kind);
    try {
      await runLaborIllusionSequence(EXPORT_STEPS.length, setExportStepIdx, 140);
      if (kind === "CSV") exportEnviadosToCSV(filtered);
      else if (kind === "EXCEL") exportEnviadosToExcel(filtered);
      else
        await exportEnviadosToPDF(
          filtered,
          periodoLabel,
          "ds-transportes-wms-enviados",
          state.empresaConfig
        );
    } finally {
      setExporting(null);
    }
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="enviadosExportar"
      title="Registro Permanente de Enviados"
      subtitle="Histórico definitivo de expedições com filtros por período e exportação CSV, Excel e PDF"
    >
      <div className="space-y-4">
        {exporting && (
          <LaborIllusionProgress
            title={`Exportando Relatório (${exporting})`}
            steps={EXPORT_STEPS}
            currentStepIndex={exportStepIdx}
          />
        )}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-[#0B1C26]">
              <Filter className="h-4 w-4 text-[#0095EB]" />
              <span>Filtros por Período & Destino</span>
            </div>

            <div className="flex flex-wrap gap-2">
              <TactileButton
                type="button"
                disabled={filtered.length === 0 || Boolean(exporting)}
                onClick={() => void runExport("CSV")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9] disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5 text-[#0095EB]" />
                <span>CSV</span>
              </TactileButton>

              <TactileButton
                type="button"
                disabled={filtered.length === 0 || Boolean(exporting)}
                onClick={() => void runExport("EXCEL")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5] px-3 text-xs font-semibold text-[#065F46] hover:bg-[#D1FAE5]/80 disabled:opacity-45"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#10B981]" />
                <span>Excel (.xlsx)</span>
              </TactileButton>

              <TactileButton
                type="button"
                disabled={filtered.length === 0 || Boolean(exporting)}
                onClick={() => void runExport("PDF")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0095EB] px-3.5 text-xs font-bold text-white hover:bg-[#007AC2] disabled:opacity-45"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Exportar PDF</span>
              </TactileButton>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Data Inicial (Saída)
              </label>
              <input
                type="date"
                value={dataInicial}
                onChange={(e) => setDataInicial(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Data Final (Saída)
              </label>
              <input
                type="date"
                value={dataFinal}
                onChange={(e) => setDataFinal(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Cidade / UF Destino
              </label>
              <select
                value={cidadeFilter}
                onChange={(e) => setCidadeFilter(e.target.value)}
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs"
              >
                <option value="TODAS">Todas Cidades/UF</option>
                {cities.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                Busca Opcional (Lei de Postel)
              </label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0095EB]" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="NF, CNPJ, placa, motorista..."
                  className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] pl-8 pr-3 text-xs"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
          <div className="border-b border-[#E2E8F0] bg-[#F4F7F9] px-4 py-2.5 flex items-center justify-between text-xs text-[#64748B]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B1C26]">
              <Send className="h-3.5 w-3.5 text-[#10B981]" />
              {filtered.length} registro(s) encontrado(s) ({periodoLabel})
            </span>
            <span className="font-mono font-bold text-[#007AC2]">
              {filtered.reduce((acc, r) => acc + r.quantidadeVolumes, 0)} vol(s)
              expedidos
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {filtered.map((r) => (
              <div key={r.id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#D1FAE5] px-2 py-0.5 font-mono font-bold text-[#065F46]">
                      NF {r.numeroNf}
                    </span>
                    <span className="font-bold text-[#0B1C26]">
                      {r.destinatarioNome}
                    </span>
                    <span className="rounded bg-[#E6F4FD] px-2 py-0.5 font-semibold text-[#007AC2]">
                      {r.cidadeUfDestino}
                    </span>
                  </div>
                  <span className="font-mono font-bold text-[#0B1C26]">
                    {r.quantidadeVolumes} vol(s) • Saída:{" "}
                    {formatDateTimeBR(r.dataSaida)}
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-3 rounded-xl bg-[#F4F7F9] p-3 border border-[#E2E8F0] text-[11px]">
                  <div>
                    <div className="font-bold uppercase text-[#64748B]">
                      Entrada & Armazenagem
                    </div>
                    <p className="mt-0.5 text-[#0B1C26]">
                      Mot.: {r.motoristaEntrada} ({formatPlate(r.placaEntrada)})
                    </p>
                    <p className="text-[#64748B]">
                      Conf.: {r.conferenteEntradaSnapshot}
                    </p>
                    <p className="text-[#64748B]">
                      Box: {r.localizacaoArmazem || "—"} • Prazo:{" "}
                      {formatDateBR(r.dataLimiteEntrega)}
                    </p>
                  </div>

                  <div>
                    <div className="font-bold uppercase text-[#64748B]">
                      Emitente / Chave
                    </div>
                    <p className="mt-0.5 font-semibold text-[#0B1C26]">
                      {r.emitenteNomeFantasia || r.emitenteRazaoSocial}
                    </p>
                    <p className="font-mono text-[#64748B]">
                      {maskCnpj(r.emitenteCnpj)}
                    </p>
                    <p className="font-mono text-[10px] text-[#64748B] truncate">
                      {r.chaveAcesso}
                    </p>
                  </div>

                  <div>
                    <div className="font-bold uppercase text-[#64748B]">
                      Saída & Responsáveis
                    </div>
                    <p className="mt-0.5 font-semibold text-[#0B1C26]">
                      Mot.: {r.motoristaSaida} ({formatPlate(r.placaSaida)})
                    </p>
                    <p className="text-[#0B1C26]">
                      Conf. Saída: {r.conferenteSaidaSnapshot}
                    </p>
                    <p className="text-[#64748B]">
                      Autorizado por: {r.autorizadoPorSnapshot}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {filtered.length === 0 && (
            <p className="p-8 text-center text-xs text-[#64748B]">
              Nenhum registro de saída encontrado para o período informado.
            </p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
