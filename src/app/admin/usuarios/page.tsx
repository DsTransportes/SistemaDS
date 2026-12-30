"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Crown,
  KeyRound,
  Lock,
  Pencil,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { TactileButton } from "@/components/ux/TactileButton";
import { formatDateTimeBR } from "@/lib/nfe-parser";
import { normalizeDriverNamePostel } from "@/lib/postel";
import {
  canCreateAnyUsers,
  canManageUserTarget,
  getDefaultPermissionsForPerfil,
  hasPermission,
  isMasterAdminUser,
  MASTER_ADMIN_EMAIL,
  PERMISSION_DEFINITIONS,
} from "@/lib/security/permissions";
import type {
  PerfilUsuario,
  PermissaoKey,
  PermissoesUsuario,
  Usuario,
} from "@/types/wms";

export default function GestaoUsuariosPage() {
  const {
    state,
    currentUser,
    createUser,
    updateUser,
    resetUserPassword,
    toggleUserActive,
    deleteDeactivatedUser,
    purgeDeactivatedUsers,
  } = useWms();

  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [perfil, setPerfil] = useState<PerfilUsuario>("CONFERENTE");
  const [senhaInicial, setSenhaInicial] = useState("");
  const [permissoes, setPermissoes] = useState<PermissoesUsuario>(() =>
    getDefaultPermissionsForPerfil("CONFERENTE")
  );
  const [statusFilter, setStatusFilter] = useState<
    "TODOS" | "ATIVOS" | "INATIVOS"
  >("TODOS");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const [editingUser, setEditingUser] = useState<Usuario | null>(null);
  const [editNome, setEditNome] = useState("");
  const [editPerfil, setEditPerfil] = useState<PerfilUsuario>("CONFERENTE");
  const [editPermissoes, setEditPermissoes] = useState<PermissoesUsuario>(() =>
    getDefaultPermissionsForPerfil("CONFERENTE")
  );

  const [resetTarget, setResetTarget] = useState<Usuario | null>(null);
  const [newPass, setNewPass] = useState("");

  const isMaster = isMasterAdminUser(currentUser);
  const canCreateUsers = canCreateAnyUsers(currentUser);

  const visibleUsers = state.usuarios.filter((u) => !u.excluido);
  const activeCount = visibleUsers.filter((u) => u.ativo).length;
  const inactiveCount = visibleUsers.filter((u) => !u.ativo).length;
  const deletableInactiveCount = visibleUsers.filter(
    (u) =>
      !u.ativo &&
      !isMasterAdminUser(u) &&
      u.id !== currentUser?.id &&
      canManageUserTarget(currentUser, u)
  ).length;
  const filteredUsers = visibleUsers.filter((u) => {
    if (statusFilter === "ATIVOS") return u.ativo;
    if (statusFilter === "INATIVOS") return !u.ativo;
    return true;
  });

  const toggleCreatePermission = (key: PermissaoKey) => {
    setPermissoes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleEditPermission = (key: PermissaoKey) => {
    setEditPermissoes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const visibleDefs = isMaster
    ? PERMISSION_DEFINITIONS
    : PERMISSION_DEFINITIONS.filter((d) => d.allowDelegatedManagerGrant);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const effectivePerfil: PerfilUsuario = isMaster ? perfil : "CONFERENTE";
    const res = await createUser({
      nome: normalizeDriverNamePostel(nome),
      email,
      perfil: effectivePerfil,
      senhaInicial,
      permissoes,
    });
    if (!res.ok) {
      setFeedback({ type: "err", text: res.message || "Erro ao criar usuário." });
      return;
    }
    setFeedback({
      type: "ok",
      text: `Conta criada com sucesso (${effectivePerfil})! Código pessoal automático gerado: ${res.codigoPessoal}`,
    });
    setNome("");
    setEmail("");
    setSenhaInicial("");
    setPerfil("CONFERENTE");
    setPermissoes(getDefaultPermissionsForPerfil("CONFERENTE"));
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="criarAcessosConferente"
      title={
        isMaster
          ? "Gestão de Acessos & Permissões (ADM Master)"
          : "Cadastrar Conferentes (Delegação Autorizada)"
      }
      subtitle="Governança exclusiva dstransportescap8@yahoo.com: permissões granulares por atividade e código pessoal CONF-XXXX"
    >
      <div className="space-y-6">
        {/* Banner de Governança Master */}
        <div
          className={`rounded-2xl border p-4 text-xs flex flex-wrap items-center justify-between gap-3 ${
            isMaster
              ? "border-[#0095EB]/35 bg-[#E6F4FD] text-[#0B1C26]"
              : "border-[#F59E0B]/40 bg-[#FEF3C7] text-[#92400E]"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {isMaster ? (
              <Crown className="h-4 w-4 text-[#007AC2] shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[#D97706] shrink-0 mt-0.5" />
            )}
            <div>
              {isMaster ? (
                <>
                  <p className="font-bold text-[#0B1C26]">
                    Sessão ADM Master ativa ({MASTER_ADMIN_EMAIL})
                  </p>
                  <p className="text-[#475569] mt-0.5">
                    Somente você cria novos acessos de gerência/escritório,
                    define exatamente quais atividades cada usuário pode operar
                    e autoriza gerentes a criarem contas de conferentes.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-bold">
                    Delegação ativa pelo ADM Master ({MASTER_ADMIN_EMAIL})
                  </p>
                  <p className="mt-0.5">
                    Sua conta foi autorizada a cadastrar, editar e inativar{" "}
                    <strong>apenas contas de CONFERENTE</strong> (operações de
                    Entrada e Saída). Gerentes e permissões administrativas são
                    exclusivos do ADM Master.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>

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

        {canCreateUsers && (
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-[#0095EB]" />
              <h2 className="text-base font-bold text-[#0B1C26]">
                {isMaster
                  ? "Cadastrar Novo Acesso e Definir Permissões"
                  : "Cadastrar Novo Conferente"}
              </h2>
            </div>

            <form
              onSubmit={(e) => void handleCreate(e)}
              className="space-y-4"
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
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
                    value={isMaster ? perfil : "CONFERENTE"}
                    disabled={!isMaster}
                    onChange={(e) => {
                      const next = e.target.value as PerfilUsuario;
                      setPerfil(next);
                      setPermissoes(getDefaultPermissionsForPerfil(next));
                    }}
                    className="h-10 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 text-xs disabled:opacity-70"
                  >
                    <option value="CONFERENTE">CONFERENTE (Gera CONF-XXXX)</option>
                    {isMaster && (
                      <>
                        <option value="AUTORIZADO_GESTAO">
                          GERENTE / GESTÃO (AUTORIZADO_GESTAO)
                        </option>
                        <option value="ADMIN">ADMIN (Escritório)</option>
                      </>
                    )}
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
              </div>

              {/* Matriz de Permissões Granulares */}
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7F9]/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0B1C26]">
                    Permissões de Atividades deste Acesso
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    {isMaster
                      ? "Selecione exatamente o que esta conta poderá executar e se pode cadastrar conferentes."
                      : "Gerentes autorizados definem apenas Entrada/Saída para conferentes."}
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {visibleDefs.map((def) => {
                    const checked = Boolean(permissoes[def.key]);
                    const isDelegation = def.group === "DELEGACAO";
                    return (
                      <label
                        key={def.key}
                        className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition text-xs ${
                          isDelegation
                            ? checked
                              ? "border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]"
                              : "border-[#F59E0B]/40 bg-white hover:bg-[#FEF3C7]/40"
                            : checked
                            ? "border-[#0095EB] bg-[#E6F4FD]/60 text-[#0B1C26]"
                            : "border-[#E2E8F0] bg-white text-[#64748B]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCreatePermission(def.key)}
                          className="mt-0.5 h-4 w-4 rounded accent-[#0095EB]"
                        />
                        <div className="min-w-0">
                          <div className="font-bold leading-tight">
                            {def.label}
                          </div>
                          <div className="text-[10px] leading-snug opacity-80 mt-0.5">
                            {def.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </form>
          </section>
        )}

        <section className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
          <div className="border-b border-[#E2E8F0] bg-[#F4F7F9] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#0B1C26]">
              <ShieldCheck className="h-4 w-4 text-[#10B981]" />
              <span>
                Contas na Aba ({visibleUsers.length}) — Histórico logístico
                mantido íntegro
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-white p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setStatusFilter("TODOS")}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    statusFilter === "TODOS"
                      ? "bg-[#0B1C26] text-white"
                      : "text-[#64748B] hover:text-[#0B1C26]"
                  }`}
                >
                  Todos ({visibleUsers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("ATIVOS")}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    statusFilter === "ATIVOS"
                      ? "bg-[#10B981] text-white"
                      : "text-[#64748B] hover:text-[#0B1C26]"
                  }`}
                >
                  Ativos ({activeCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("INATIVOS")}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    statusFilter === "INATIVOS"
                      ? "bg-[#EF4444] text-white"
                      : "text-[#64748B] hover:text-[#0B1C26]"
                  }`}
                >
                  Desativados ({inactiveCount})
                </button>
              </div>

              {deletableInactiveCount > 0 && (
                <TactileButton
                  type="button"
                  onClick={async () => {
                    if (
                      typeof window !== "undefined" &&
                      !window.confirm(
                        `Excluir ${deletableInactiveCount} acesso(s) desativado(s) desta aba? O histórico de conferências anteriores continuará preservado.`
                      )
                    ) {
                      return;
                    }
                    const r = await purgeDeactivatedUsers();
                    if (!r.ok) {
                      setFeedback({
                        type: "err",
                        text: r.message || "Falha ao excluir desativados.",
                      });
                    } else {
                      setStatusFilter("ATIVOS");
                      setFeedback({
                        type: "ok",
                        text: `${r.count} acesso(s) desativado(s) removido(s) da visualização com histórico preservado.`,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] px-3 py-1.5 text-[11px] font-bold text-[#991B1B] hover:bg-[#FEE2E2]/80"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Excluir Desativados ({deletableInactiveCount})</span>
                </TactileButton>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {filteredUsers.length === 0 && (
              <div className="p-6 text-center text-xs text-[#64748B]">
                Nenhuma conta encontrada neste filtro.
              </div>
            )}
            {filteredUsers.map((u) => {
              const targetIsMaster = isMasterAdminUser(u);
              const canManageTarget = canManageUserTarget(currentUser, u);
              const activePerms = PERMISSION_DEFINITIONS.filter((def) =>
                Boolean(u.permissoes?.[def.key])
              );

              return (
                <div
                  key={u.id}
                  className={`p-4 flex flex-wrap items-center justify-between gap-3 ${
                    !u.ativo ? "bg-[#FEE2E2]/35" : ""
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono rounded-md bg-[#0B1C26] px-2 py-0.5 text-xs font-bold text-[#00B4D8]">
                        {u.codigoPessoal}
                      </span>
                      <span className="text-sm font-bold text-[#0B1C26]">
                        {u.nome}
                      </span>
                      {targetIsMaster ? (
                        <span className="inline-flex items-center gap-1 rounded border border-[#0095EB]/50 bg-[#0B1C26] px-2 py-0.5 text-[11px] font-extrabold text-[#00B4D8]">
                          <Crown className="h-3 w-3" />
                          ADM MASTER
                        </span>
                      ) : (
                        <span className="rounded border border-[#E2E8F0] bg-[#F4F7F9] px-2 py-0.5 text-[11px] font-semibold text-[#0B1C26]">
                          {u.perfil}
                        </span>
                      )}
                      {!targetIsMaster &&
                        hasPermission(u, "criarAcessosConferente") && (
                          <span className="rounded border border-[#F59E0B]/40 bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#92400E]">
                            PODE CRIAR CONFERENTES
                          </span>
                        )}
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

                    {!targetIsMaster && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {activePerms.length === 0 ? (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] text-[#64748B]">
                            Sem atividades liberadas
                          </span>
                        ) : (
                          activePerms.map((def) => (
                            <span
                              key={def.key}
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                def.group === "DELEGACAO"
                                  ? "bg-[#FEF3C7] text-[#92400E]"
                                  : "bg-[#E6F4FD] text-[#007AC2]"
                              }`}
                            >
                              {def.shortLabel}
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!canManageTarget ? (
                      <span className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-2.5 py-1.5 text-[11px] font-semibold text-[#64748B]">
                        <Lock className="h-3.5 w-3.5" />
                        {targetIsMaster
                          ? "Conta Protegida (ADM Master)"
                          : "Gerenciado apenas pelo ADM Master"}
                      </span>
                    ) : (
                      <>
                        <TactileButton
                          type="button"
                          onClick={() => {
                            setEditingUser(u);
                            setEditNome(u.nome);
                            setEditPerfil(u.perfil);
                            setEditPermissoes({
                              ...getDefaultPermissionsForPerfil(u.perfil),
                              ...u.permissoes,
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0B1C26] hover:bg-[#F4F7F9]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Editar & Permissões</span>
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

                        {!targetIsMaster && (
                          <>
                            <TactileButton
                              type="button"
                              disabled={u.id === currentUser?.id}
                              onClick={async () => {
                                const r = await toggleUserActive(u.id);
                                if (!r.ok) {
                                  setFeedback({
                                    type: "err",
                                    text: r.message || "Erro",
                                  });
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

                            {!u.ativo && u.id !== currentUser?.id && (
                              <TactileButton
                                type="button"
                                onClick={async () => {
                                  if (
                                    typeof window !== "undefined" &&
                                    !window.confirm(
                                      `Excluir o acesso desativado de ${u.nome} (${u.codigoPessoal}) desta aba? O histórico de conferências anteriores continuará preservado.`
                                    )
                                  ) {
                                    return;
                                  }
                                  const r = await deleteDeactivatedUser(u.id);
                                  if (!r.ok) {
                                    setFeedback({
                                      type: "err",
                                      text: r.message || "Erro ao excluir acesso.",
                                    });
                                  } else {
                                    setFeedback({
                                      type: "ok",
                                      text: `Acesso desativado de ${u.nome} (${u.codigoPessoal}) removido da aba. Histórico mantido íntegro.`,
                                    });
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-xl border border-[#EF4444] bg-[#EF4444] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Excluir Acesso</span>
                              </TactileButton>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {editingUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1C26]/70 p-4">
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#0B1C26]">
                  Editar Usuário & Permissões • {editingUser.codigoPessoal}
                </h3>
                {isMasterAdminUser(editingUser) && (
                  <span className="rounded bg-[#0B1C26] px-2 py-0.5 text-[10px] font-bold text-[#00B4D8]">
                    ADM MASTER PROTEGIDO
                  </span>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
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
                    disabled={!isMaster || isMasterAdminUser(editingUser)}
                    onChange={(e) => {
                      const next = e.target.value as PerfilUsuario;
                      setEditPerfil(next);
                      setEditPermissoes(getDefaultPermissionsForPerfil(next));
                    }}
                    className="h-10 w-full rounded-lg border border-[#E2E8F0] px-2.5 text-xs disabled:opacity-60"
                  >
                    <option value="CONFERENTE">CONFERENTE</option>
                    {isMaster && (
                      <>
                        <option value="AUTORIZADO_GESTAO">
                          GERENTE / GESTÃO (AUTORIZADO_GESTAO)
                        </option>
                        <option value="ADMIN">ADMIN</option>
                      </>
                    )}
                  </select>
                </div>
              </div>

              {!isMasterAdminUser(editingUser) && (
                <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-[#F4F7F9]/70 p-3.5">
                  <p className="text-xs font-bold text-[#0B1C26]">
                    Permissões Autorizadas
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {visibleDefs.map((def) => {
                      const checked = Boolean(editPermissoes[def.key]);
                      const isDelegation = def.group === "DELEGACAO";
                      return (
                        <label
                          key={def.key}
                          className={`flex items-start gap-2 rounded-xl border p-2.5 cursor-pointer text-xs ${
                            isDelegation
                              ? checked
                                ? "border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]"
                                : "border-[#F59E0B]/40 bg-white"
                              : checked
                              ? "border-[#0095EB] bg-[#E6F4FD]/60 text-[#0B1C26]"
                              : "border-[#E2E8F0] bg-white text-[#64748B]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEditPermission(def.key)}
                            className="mt-0.5 h-4 w-4 rounded accent-[#0095EB]"
                          />
                          <div>
                            <div className="font-bold leading-tight">
                              {def.label}
                            </div>
                            <div className="text-[10px] opacity-80 mt-0.5">
                              {def.description}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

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
                      perfil: isMasterAdminUser(editingUser)
                        ? "ADMIN"
                        : isMaster
                        ? editPerfil
                        : "CONFERENTE",
                      permissoes: isMasterAdminUser(editingUser)
                        ? undefined
                        : editPermissoes,
                    });
                    if (!r.ok) {
                      setFeedback({
                        type: "err",
                        text: r.message || "Falha ao atualizar usuário.",
                      });
                      return;
                    }
                    setEditingUser(null);
                    setFeedback({
                      type: "ok",
                      text: "Cadastro e permissões atualizados com registro no log de auditoria.",
                    });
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
