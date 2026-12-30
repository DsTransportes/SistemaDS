"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Pencil,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserX,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR } from "@/lib/nfe-parser";
import { normalizeDriverNamePostel } from "@/lib/postel";
import type { PerfilUsuario, Usuario } from "@/types/wms";

export default function GestaoUsuariosPage() {
  const {
    state,
    currentUser,
    createUser,
    updateUser,
    resetUserPassword,
    toggleUserActive,
  } = useWms();

  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [perfil, setPerfil] = useState<PerfilUsuario>("CONFERENTE");
  const [senhaInicial, setSenhaInicial] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [editingUser, setEditingUser] = useState<Usuario | null>(null);
  const [editNome, setEditNome] = useState("");
  const [editPerfil, setEditPerfil] = useState<PerfilUsuario>("CONFERENTE");

  const [resetTarget, setResetTarget] = useState<Usuario | null>(null);
  const [newPass, setNewPass] = useState("");

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const res = await createUser({
      nome: normalizeDriverNamePostel(nome),
      email,
      perfil,
      senhaInicial,
    });
    if (!res.ok) {
      setFeedback({ type: "err", text: res.message || "Erro ao criar usuário." });
      return;
    }
    setFeedback({
      type: "ok",
      text: `Conta criada com sucesso! Código pessoal automático gerado: ${res.codigoPessoal}`,
    });
    setNome("");
    setEmail("");
    setSenhaInicial("");
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      title="Gestão de Conferentes & Acessos"
      subtitle="Área restrita: código pessoal automático (CONF-XXXX), reset de senha e exclusão lógica (Soft Delete)"
    >
      <div className="space-y-6">
        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
              feedback.type === "ok"
                ? "border-[#10B981]/40 bg-[#D1FAE5] text-[#065F46]"
                : "border-[#EF4444]/40 bg-[#FEE2E2] text-[#991B1B]"
            }`}
          >
            {feedback.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#EF4444]" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs">
          <div className="flex items-center gap-2 mb-4">
            <UserPlus className="h-5 w-5 text-[#0095EB]" />
            <h2 className="text-base font-bold text-[#0B1C26]">
              Cadastrar Novo Conferente ou Usuário de Gestão
            </h2>
          </div>

          <form
            onSubmit={(e) => void handleCreate(e)}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end"
          >
            <div>
              <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                Nome Completo *
              </label>
              <input
                type="text"
                required
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                onBlur={() => setNome((v) => normalizeDriverNamePostel(v))}
                placeholder="Ex.: Rafael Souza"
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                E-mail *
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="rafael@dstransportes.com.br"
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                Perfil
              </label>
              <select
                value={perfil}
                onChange={(e) => setPerfil(e.target.value as PerfilUsuario)}
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs"
              >
                <option value="CONFERENTE">CONFERENTE (Gera CONF-XXXX)</option>
                <option value="AUTORIZADO_GESTAO">AUTORIZADO_GESTAO</option>
                <option value="ADMIN">ADMIN</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#0B1C26] mb-1">
                Senha Inicial *
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={senhaInicial}
                onChange={(e) => setSenhaInicial(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-3 text-xs"
              />
            </div>

            <TactileButton
              type="submit"
              className="h-10 rounded-xl bg-[#0095EB] px-4 text-xs font-bold text-white hover:bg-[#007AC2]"
            >
              Criar Conta
            </TactileButton>
          </form>
        </section>

        <section className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
          <div className="border-b border-[#E2E8F0] bg-[#F4F7F9] px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0B1C26]">
              <ShieldCheck className="h-4 w-4 text-[#10B981]" />
              <span>
                Contas Cadastradas ({state.usuarios.length}) — Histórico imutável
                preservado por Soft Delete
              </span>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {state.usuarios.map((u) => (
              <div
                key={u.id}
                className={`p-4 flex flex-wrap items-center justify-between gap-3 ${
                  !u.ativo ? "bg-[#FEE2E2]/35" : ""
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono rounded-md bg-[#0B1C26] px-2 py-0.5 text-xs font-bold text-[#00B4D8]">
                      {u.codigoPessoal}
                    </span>
                    <span className="text-sm font-bold text-[#0B1C26]">
                      {u.nome}
                    </span>
                    <span className="rounded border border-[#E2E8F0] bg-[#F4F7F9] px-2 py-0.5 text-[11px] font-semibold text-[#0B1C26]">
                      {u.perfil}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold ${
                        u.ativo
                          ? "bg-[#D1FAE5] text-[#065F46]"
                          : "bg-[#FEE2E2] text-[#991B1B]"
                      }`}
                    >
                      {u.ativo ? (
                        <UserCheck className="h-3 w-3" />
                      ) : (
                        <UserX className="h-3 w-3" />
                      )}
                      {u.ativo ? "ATIVO" : "INATIVO (Bloqueado)"}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">
                    {u.email} • Último login: {formatDateTimeBR(u.ultimoLoginEm)}
                    {!u.ativo && u.inativadoEm && (
                      <span className="text-[#EF4444]">
                        {" "}
                        • Inativado em {formatDateTimeBR(u.inativadoEm)}
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <TactileButton
                    type="button"
                    onClick={() => {
                      setEditingUser(u);
                      setEditNome(u.nome);
                      setEditPerfil(u.perfil);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>Editar</span>
                  </TactileButton>

                  <TactileButton
                    type="button"
                    onClick={() => {
                      setResetTarget(u);
                      setNewPass("");
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9]"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-[#0095EB]" />
                    <span>Resetar Senha</span>
                  </TactileButton>

                  <TactileButton
                    type="button"
                    disabled={u.id === currentUser?.id}
                    onClick={async () => {
                      const r = await toggleUserActive(u.id);
                      if (!r.ok) {
                        setFeedback({ type: "err", text: r.message || "Erro" });
                      } else {
                        setFeedback({
                          type: "ok",
                          text: r.ativo
                            ? `Acesso reativado para ${u.nome}.`
                            : `Acesso inativado para ${u.nome} (${u.codigoPessoal}). Histórico preservado.`,
                        });
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold disabled:opacity-40 ${
                      u.ativo
                        ? "border border-[#EF4444]/40 bg-[#FEE2E2] text-[#991B1B]"
                        : "border border-[#10B981]/40 bg-[#D1FAE5] text-[#065F46]"
                    }`}
                  >
                    {u.ativo ? "Inativar Acesso" : "Reativar Acesso"}
                  </TactileButton>
                </div>
              </div>
            ))}
          </div>
        </section>

        {editingUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/70 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
              <h3 className="text-base font-bold text-[#0B1C26]">
                Editar Usuário • {editingUser.codigoPessoal}
              </h3>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                    Nome
                  </label>
                  <input
                    type="text"
                    value={editNome}
                    onChange={(e) => setEditNome(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[#E2E8F0] px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                    Perfil
                  </label>
                  <select
                    value={editPerfil}
                    onChange={(e) =>
                      setEditPerfil(e.target.value as PerfilUsuario)
                    }
                    className="h-10 w-full rounded-lg border border-[#E2E8F0] px-2.5 text-xs"
                  >
                    <option value="CONFERENTE">CONFERENTE</option>
                    <option value="AUTORIZADO_GESTAO">AUTORIZADO_GESTAO</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <TactileButton
                  type="button"
                  onClick={async () => {
                    const r = await updateUser({
                      userId: editingUser.id,
                      nome: normalizeDriverNamePostel(editNome),
                      perfil: editPerfil,
                    });
                    if (r.ok) {
                      setEditingUser(null);
                      setFeedback({
                        type: "ok",
                        text: "Cadastro atualizado e registrado no log de auditoria.",
                      });
                    }
                  }}
                  className="rounded-lg bg-[#0095EB] px-4 py-2 text-xs font-bold text-white"
                >
                  Salvar Alterações
                </TactileButton>
              </div>
            </div>
          </div>
        )}

        {resetTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/70 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
              <h3 className="text-base font-bold text-[#0B1C26]">
                Redefinir Senha • {resetTarget.nome}
              </h3>
              <div>
                <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                  Nova Senha Temporária (mínimo 6 caracteres)
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[#E2E8F0] px-3 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <TactileButton
                  type="button"
                  onClick={async () => {
                    const r = await resetUserPassword(resetTarget.id, newPass);
                    if (!r.ok) {
                      setFeedback({ type: "err", text: r.message || "Erro" });
                      return;
                    }
                    setResetTarget(null);
                    setFeedback({
                      type: "ok",
                      text: `Senha redefinida para ${resetTarget.nome} (${resetTarget.codigoPessoal}) com hash seguro e log de auditoria.`,
                    });
                  }}
                  className="rounded-lg bg-[#0095EB] px-4 py-2 text-xs font-bold text-white"
                >
                  Confirmar Nova Senha
                </TactileButton>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
