"use client";

import React from "react";
import {
  FileSpreadsheet,
  Lock,
  PlusCircle,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR, formatPlate } from "@/lib/nfe-parser";
import { isMasterAdminUser } from "@/lib/security/permissions";
import type {
  ConferenciaCargaItem,
  SessaoConferencia,
  Usuario,
} from "@/types/wms";

interface ConferenciaCargaSheetProps {
  sessao: SessaoConferencia;
  items: ConferenciaCargaItem[];
  currentUser: Usuario | null;
  reopening?: boolean;
  onReopen?: () => Promise<void>;
  onRequestRemove: (item: ConferenciaCargaItem) => void;
}

export function ConferenciaCargaSheet({
  sessao,
  items,
  currentUser,
  reopening = false,
  onReopen,
  onRequestRemove,
}: ConferenciaCargaSheetProps) {
  const activeItems = items.filter((i) => !i.removido);
  const removedItems = items.filter((i) => i.removido);

  const isClosed =
    sessao.status === "FINALIZADA" ||
    sessao.status === "FINALIZADA_COM_DIVERGENCIA";

  const isAdminLogged = Boolean(
    currentUser &&
      currentUser.ativo &&
      (currentUser.perfil === "ADMIN" || isMasterAdminUser(currentUser))
  );

  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1C26] text-[#00B4D8]">
            <FileSpreadsheet className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#0B1C26]">
              Planilha de Conferência da Carga ({activeItems.length} item(ns))
            </h3>
            <p className="text-[11px] text-[#64748B] flex items-center gap-1">
              <Lock className="h-3 w-3 text-[#0095EB]" />
              Modo append-only: conferentes não excluem itens sem login e
              aprovação do ADM.
            </p>
          </div>
        </div>

        {isClosed && onReopen && (
          <TactileButton
            type="button"
            disabled={reopening}
            onClick={() => void onReopen()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0095EB] px-3.5 text-xs font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-50"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            <span>
              {reopening ? "Reabrindo..." : "Reabrir para Adicionar Produtos"}
            </span>
          </TactileButton>
        )}
      </div>

      {activeItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F4F7F9] p-5 text-center text-xs text-[#64748B]">
          Nenhum volume/produto registrado ainda na planilha desta descarga.
          Inicie a bipagem pela câmera acima.
        </div>
      ) : (
        <>
          {/* Tabela Desktop / Tablet */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-[#E2E8F0]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0B1C26] text-white">
                <tr>
                  <th className="px-3 py-2 font-bold">NF Vinculada</th>
                  <th className="px-3 py-2 font-bold">Código de Barras</th>
                  <th className="px-3 py-2 font-bold">Produto / Volume</th>
                  <th className="px-3 py-2 font-bold">Conferente</th>
                  <th className="px-3 py-2 font-bold">Caminhão / Motorista</th>
                  <th className="px-3 py-2 font-bold">Data / Hora Bip</th>
                  <th className="px-3 py-2 font-bold text-right">
                    Ação Antifraude
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {activeItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F4F7F9]/70">
                    <td className="px-3 py-2 font-mono font-bold text-[#0B1C26]">
                      NF {item.numeroNf}
                    </td>
                    <td className="px-3 py-2 font-mono font-semibold text-[#007AC2]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{item.codigoBarras}</span>
                        {item.adicionadoAposFechamento && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FEF3C7] px-1.5 py-0.5 font-sans text-[10px] font-bold text-[#92400E]">
                            <Sparkles className="h-2.5 w-2.5" />
                            Pós-reabertura
                          </span>
                        )}
                        {item.requerRevisao && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FEE2E2] px-1.5 py-0.5 font-sans text-[10px] font-bold text-[#991B1B]">
                            Revisão (Lote/Desc.)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-[#0B1C26]">
                      {item.descricaoVolume}
                    </td>
                    <td className="px-3 py-2 text-[#0B1C26]">
                      {item.conferenteNome}{" "}
                      <span className="font-mono font-semibold text-[#007AC2]">
                        ({item.conferenteCodigo})
                      </span>
                    </td>
                    <td className="px-3 py-2 text-[#64748B]">
                      <span className="font-mono font-bold text-[#0B1C26]">
                        {formatPlate(item.placaVeiculo)}
                      </span>{" "}
                      • {item.motoristaNome}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-[#64748B]">
                      {formatDateTimeBR(item.bipadoEm)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onRequestRemove(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#EF4444]/30 bg-[#FEE2E2]/50 px-2.5 py-1 text-[11px] font-bold text-[#991B1B] transition hover:bg-[#FEE2E2]"
                      >
                        <ShieldAlert className="h-3 w-3" />
                        <span>
                          {isAdminLogged
                            ? "Remover Item (ADM)"
                            : "Solicitar Remoção (Requer ADM)"}
                        </span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Cards Mobile */}
          <div className="space-y-2 md:hidden">
            {activeItems.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#007AC2]">
                    {item.codigoBarras}
                  </span>
                  <span className="rounded bg-[#0B1C26] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                    NF {item.numeroNf}
                  </span>
                </div>
                <p className="font-semibold text-[#0B1C26]">
                  {item.descricaoVolume}
                </p>
                {item.adicionadoAposFechamento && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                    <Sparkles className="h-2.5 w-2.5" />
                    Adicionado após reabertura
                  </span>
                )}
                {item.requerRevisao && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEE2E2] px-2 py-0.5 text-[10px] font-bold text-[#991B1B]">
                    Revisão (Lote/Descrição)
                  </span>
                )}
                <p className="text-[11px] text-[#64748B]">
                  Bipado por{" "}
                  <strong className="text-[#0B1C26]">
                    {item.conferenteNome} ({item.conferenteCodigo})
                  </strong>{" "}
                  em {formatDateTimeBR(item.bipadoEm)}
                </p>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[#64748B]">
                    {formatPlate(item.placaVeiculo)} • {item.motoristaNome}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRequestRemove(item)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#EF4444]/35 bg-white px-2.5 py-1 text-[11px] font-bold text-[#991B1B]"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>
                      {isAdminLogged
                        ? "Remover (ADM)"
                        : "Solicitar Remoção (Requer ADM)"}
                    </span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Histórico de estornos autorizados pelo ADM */}
      {removedItems.length > 0 && (
        <div className="rounded-xl border border-[#EF4444]/25 bg-[#FEE2E2]/35 p-3 space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
            Itens Estornados com Autorização ADM ({removedItems.length})
          </p>
          <div className="divide-y divide-[#EF4444]/15 text-xs">
            {removedItems.map((rem) => (
              <div
                key={rem.id}
                className="py-1.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-mono font-bold line-through text-[#991B1B]">
                    {rem.codigoBarras}
                  </span>{" "}
                  <span className="text-[#64748B]">(NF {rem.numeroNf})</span>
                  {rem.removidoMotivo && (
                    <p className="text-[11px] text-[#991B1B]">
                      Motivo: {rem.removidoMotivo}
                    </p>
                  )}
                </div>
                <span className="text-[11px] text-[#64748B]">
                  Autorizado por <strong>{rem.removidoPorAdmNome || "ADM"}</strong>{" "}
                  {rem.removidoEm ? `• ${formatDateTimeBR(rem.removidoEm)}` : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
