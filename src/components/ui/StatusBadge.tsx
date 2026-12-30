import React from "react";
import type { CorPrazo, StatusNF, StatusSessao } from "@/types/wms";

export function NfStatusBadge({ status }: { status: StatusNF }) {
  const map: Record<StatusNF, { label: string; cls: string }> = {
    AGUARDANDO_INICIO: {
      label: "Aguardando Início",
      cls: "bg-slate-100 text-[#64748B] border-slate-200",
    },
    EM_CONFERENCIA: {
      label: "Em conferência no galpão",
      cls: "bg-[#E6F4FD] text-[#007AC2] border-[#0095EB]/30",
    },
    CONFERIDA: {
      label: "Conferida (Aguard. ADM)",
      cls: "bg-[#D1FAE5] text-[#065F46] border-[#10B981]/40",
    },
    DIVERGENTE: {
      label: "Divergente (Falta)",
      cls: "bg-[#FEE2E2] text-[#991B1B] border-[#EF4444]/40",
    },
    ARMAZENADA: {
      label: "Armazenada em Estoque",
      cls: "bg-[#E6F4FD] text-[#0B1C26] border-[#0095EB]/40",
    },
    AUTORIZADA_PARA_ENVIO: {
      label: "Autorizada p/ Envio",
      cls: "bg-[#132A38] text-[#00B4D8] border-[#0095EB]/40",
    },
    ENVIADA: {
      label: "Enviada (Baixada)",
      cls: "bg-[#D1FAE5] text-[#065F46] border-[#10B981]/50",
    },
  };

  const cfg = map[status];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
}

export function PrazoBadge({
  cor,
  label,
}: {
  cor: CorPrazo;
  label: string;
}) {
  const map: Record<CorPrazo, string> = {
    VERMELHO: "bg-[#FEE2E2] text-[#991B1B] border-[#EF4444]/40",
    AMARELO: "bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40",
    VERDE: "bg-[#D1FAE5] text-[#065F46] border-[#10B981]/40",
    SEM_PRAZO: "bg-slate-100 text-[#64748B] border-slate-300",
  };
  const dot: Record<CorPrazo, string> = {
    VERMELHO: "bg-[#EF4444]",
    AMARELO: "bg-[#F59E0B]",
    VERDE: "bg-[#10B981]",
    SEM_PRAZO: "bg-[#64748B]",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold ${map[cor]}`}
    >
      <span className={`h-2 w-2 rounded-full ${dot[cor]}`} />
      <span>{label}</span>
    </span>
  );
}

export function SessaoStatusBadge({ status }: { status: StatusSessao }) {
  const map: Record<StatusSessao, { label: string; cls: string }> = {
    ABERTA: {
      label: "Aberta",
      cls: "bg-slate-100 text-[#64748B] border-slate-200",
    },
    EM_CONFERENCIA: {
      label: "Ao Vivo no Galpão",
      cls: "bg-[#E6F4FD] text-[#007AC2] border-[#0095EB]/40",
    },
    FINALIZADA: {
      label: "Finalizada",
      cls: "bg-[#D1FAE5] text-[#065F46] border-[#10B981]/40",
    },
    FINALIZADA_COM_DIVERGENCIA: {
      label: "Finalizada c/ Divergência",
      cls: "bg-[#FEE2E2] text-[#991B1B] border-[#EF4444]/40",
    },
  };
  const cfg = map[status];
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
}
