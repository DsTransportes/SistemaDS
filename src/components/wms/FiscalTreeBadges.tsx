"use client";

import React from "react";
import { FileWarning, GitBranch, Layers, Truck } from "lucide-react";
import type { CteTreeBranch, MdfeTreeGroup } from "@/lib/nfe/tree-linking";
import { formatPlate } from "@/lib/nfe-parser";

export function formatShortDocNumber(numero: string): string {
  return numero.replace(/^0+/, "") || numero;
}

export function PdfFallbackBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      title="Importado via PDF — confirme se precisar de lista completa de itens"
      className="inline-flex items-center gap-1 rounded-md border border-[#F59E0B]/40 bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]"
    >
      <FileWarning className="h-3 w-3 shrink-0 text-[#D97706]" />
      <span>
        {compact
          ? "PDF_FALLBACK"
          : "Importado via PDF — confirme se precisar de lista completa de itens"}
      </span>
    </span>
  );
}

export function MdfeGroupHeader({
  group,
  isExpanded,
  onToggle,
}: {
  group: MdfeTreeGroup;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const shortNum = formatShortDocNumber(group.mdfe.numero);
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0B1C26]/20 bg-[#0B1C26] px-3.5 py-2.5 text-left text-xs text-white transition hover:bg-[#132A38]"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1 rounded-md bg-[#0095EB] px-2 py-0.5 font-mono text-[10px] font-black text-white">
          <Truck className="h-3 w-3" />
          <span>MDF-e {shortNum}</span>
        </span>
        <span className="font-semibold text-[#E6F4FD] truncate">
          {group.ctes.length > 0 && `${group.ctes.length} CT-e(s) • `}
          {group.totalNfsVinculadas} NF(s) vinculada(s) ({group.xmlRecebidosCount}/
          {group.totalNfsVinculadas} XML recebidos)
        </span>
        {group.mdfe.placa && (
          <span className="rounded bg-[#132A38] px-2 py-0.5 font-mono text-[10px] font-bold text-[#00B4D8] border border-white/10">
            {formatPlate(group.mdfe.placa)}
          </span>
        )}
        {group.mdfe.motoristaNome && (
          <span className="text-[11px] text-slate-300 truncate">
            {group.mdfe.motoristaNome}
          </span>
        )}
      </div>

      <span className="text-[11px] font-bold text-[#00B4D8] shrink-0">
        {isExpanded ? "Recolher viagem ▲" : "Expandir viagem ▼"}
      </span>
    </button>
  );
}

export function CteGroupHeader({
  branch,
  isExpanded,
  onToggle,
}: {
  branch: CteTreeBranch;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const shortNum = formatShortDocNumber(branch.cte.numero);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#7C3AED]/30 bg-[#F5F3FF] px-3.5 py-2.5 text-xs">
      <button
        type="button"
        onClick={onToggle}
        className="flex flex-1 flex-wrap items-center justify-between gap-2 text-left min-w-0"
      >
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md bg-[#7C3AED] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
              <GitBranch className="h-3 w-3" />
              <span>CT-e {shortNum}</span>
            </span>
            <span className="font-bold text-[#0B1C26]">
              CT-e {shortNum} — {branch.totalVinculadasEsperadas} NF(s) vinculada(s) (
              {branch.xmlRecebidosCount}/{branch.totalVinculadasEsperadas} XML recebidos)
            </span>
            {branch.cte.origemDados === "PDF_FALLBACK" && (
              <PdfFallbackBadge compact />
            )}
          </div>
          <p className="text-[11px] text-[#475569] truncate">
            {branch.cte.remetente} → {branch.cte.destinatario} • Vol(s) CT-e:{" "}
            <strong>{branch.cte.volumesTotal}</strong>
            {branch.cte.pesoTotal !== null &&
              branch.cte.pesoTotal !== undefined &&
              ` • Peso: ${branch.cte.pesoTotal} kg`}
          </p>
        </div>

        <span className="inline-flex items-center gap-1 rounded-lg border border-[#7C3AED]/25 bg-white px-2.5 py-1 text-[11px] font-bold text-[#6D28D9] shrink-0">
          <Layers className="h-3 w-3" />
          <span>{isExpanded ? "Recolher CT-e" : "Ver NFs"}</span>
        </span>
      </button>
    </div>
  );
}

export function AwaitingXmlChips({
  chaves,
  label = "Chave(s) vinculada(s) aguardando XML da NF-e:",
}: {
  chaves: string[];
  label?: string;
}) {
  if (chaves.length === 0) return null;
  return (
    <div className="rounded-lg border border-dashed border-[#F59E0B]/60 bg-[#FEF3C7]/45 px-3 py-2 text-[11px] text-[#92400E] space-y-1">
      <p className="font-bold">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {chaves.map((ch) => {
          const modelo = ch.slice(20, 22);
          const num = ch.slice(25, 34).replace(/^0+/, "") || ch.slice(25, 34);
          return (
            <span
              key={ch}
              title={ch}
              className="inline-flex items-center gap-1 rounded-md border border-[#F59E0B]/40 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-[#92400E]"
            >
              <span>
                {modelo === "57" ? "CT-e" : "NF"} {num}
              </span>
              <span className="text-[#64748B]">(...{ch.slice(-6)})</span>
              <span className="rounded bg-[#FEF3C7] px-1 text-[9px] font-bold">
                AGUARDANDO_XML
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
