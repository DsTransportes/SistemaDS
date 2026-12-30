"use client";

import React, { useState } from "react";
import { Lock, ShieldAlert, Trash2, X } from "lucide-react";
import { ShakeFeedback, TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR } from "@/lib/nfe-parser";
import { isMasterAdminUser } from "@/lib/security/permissions";
import type { ConferenciaCargaItem, Usuario } from "@/types/wms";

interface AdminRemovalAuthModalProps {
  item: ConferenciaCargaItem | null;
  currentUser: Usuario | null;
  onClose: () => void;
  onConfirm: (params: {
    itemId: string;
    motivo: string;
    adminEmail?: string;
    adminPassword?: string;
  }) => Promise<{ ok: boolean; message?: string }>;
}

export function AdminRemovalAuthModal({
  item,
  currentUser,
  onClose,
  onConfirm,
}: AdminRemovalAuthModalProps) {
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [motivo, setMotivo] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);

  if (!item) return null;

  const isCurrentUserAdmin = Boolean(
    currentUser &&
      currentUser.ativo &&
      !currentUser.excluido &&
      (currentUser.perfil === "ADMIN" || isMasterAdminUser(currentUser))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (motivo.trim().length < 3) {
      setErrorMsg("Informe um motivo claro para a remoção (mín. 3 caracteres).");
      setShakeKey((k) => k + 1);
      return;
    }

    if (!isCurrentUserAdmin && (!adminEmail.trim() || !adminPassword)) {
      setErrorMsg("Informe e-mail e senha de um usuário ADMIN ativo.");
      setShakeKey((k) => k + 1);
      return;
    }

    setLoading(true);
    try {
      const res = await onConfirm({
        itemId: item.id,
        motivo: motivo.trim(),
        adminEmail: isCurrentUserAdmin ? undefined : adminEmail.trim(),
        adminPassword: isCurrentUserAdmin ? undefined : adminPassword,
      });

      if (!res.ok) {
        setErrorMsg(res.message || "Falha na autenticação de autorização ADM.");
        setShakeKey((k) => k + 1);
        return;
      }

      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#EF4444]/35 bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEE2E2] text-[#EF4444]">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0B1C26]">
                {isCurrentUserAdmin
                  ? "Remover Item Bipado (Execução ADM)"
                  : "Solicitar Remoção — Autorização ADM Obrigatória"}
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Trava antifraude DS Transportes: toda exclusão é gravada em log
                imutável de auditoria.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100"
            aria-label="Fechar modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Resumo do item selecionado */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-3 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono font-bold text-[#0B1C26]">
              Código: {item.codigoBarras}
            </span>
            <span className="rounded-full bg-[#E6F4FD] px-2 py-0.5 font-mono text-[11px] font-bold text-[#007AC2]">
              NF {item.numeroNf}
            </span>
          </div>
          <p className="text-[#0B1C26] font-medium">{item.descricaoVolume}</p>
          <p className="text-[#64748B]">
            Bipado originalmente por <strong>{item.conferenteNome}</strong> (
            {item.conferenteCodigo}) em {formatDateTimeBR(item.bipadoEm)}
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {isCurrentUserAdmin ? (
            <div className="flex items-center gap-2 rounded-xl border border-[#10B981]/40 bg-[#D1FAE5]/70 px-3 py-2 text-xs font-semibold text-[#065F46]">
              <Lock className="h-4 w-4 shrink-0 text-[#10B981]" />
              <span>
                Você está logado como ADMIN ({currentUser?.nome}). Confirme o
                motivo abaixo para autorizar a remoção.
              </span>
            </div>
          ) : (
            <div className="rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7]/60 p-3 space-y-2.5">
              <p className="text-[11px] font-bold text-[#92400E] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                Autenticação direta de um usuário ADMIN ativo (a sessão atual
                do conferente não será encerrada):
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="text-[11px] font-semibold text-[#0B1C26]">
                    E-mail do ADMIN *
                  </label>
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="adm@dstransportes..."
                    className="mt-1 h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs outline-none focus:border-[#0095EB]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#0B1C26]">
                    Senha do ADMIN *
                  </label>
                  <input
                    type="password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="••••••"
                    className="mt-1 h-10 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 text-xs outline-none focus:border-[#0095EB]"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="text-xs font-semibold text-[#0B1C26]">
              Motivo obrigatório da remoção *
            </label>
            <textarea
              rows={2}
              required
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: Etiqueta bipada por engano pertencente a outro volume / nota."
              className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] p-2.5 text-xs outline-none focus:border-[#0095EB] focus:bg-white"
            />
          </div>

          {errorMsg && (
            <ShakeFeedback shakeKey={shakeKey}>
              <div className="rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] px-3 py-2 text-xs font-semibold text-[#991B1B]">
                {errorMsg}
              </div>
            </ShakeFeedback>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9]"
            >
              Cancelar
            </button>
            <TactileButton
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#EF4444] px-4 py-2 text-xs font-bold text-white shadow hover:bg-rose-600 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>
                {loading
                  ? "Autenticando ADM..."
                  : isCurrentUserAdmin
                  ? "Confirmar Remoção ADM"
                  : "Autenticar ADM e Remover"}
              </span>
            </TactileButton>
          </div>
        </form>
      </div>
    </div>
  );
}
