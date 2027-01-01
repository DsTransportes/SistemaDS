"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  KeyRound,
  Lock,
  LogIn,
  RefreshCw,
  ShieldCheck,
  Truck,
  UserCheck,
  UserX,
} from "lucide-react";
import { useWms } from "@/components/providers/WmsProvider";
import { BrandLogo } from "@/components/ui/BrandLogo";
import {
  LaborIllusionProgress,
  runLaborIllusionSequence,
} from "@/components/ux/LaborIllusionProgress";
import { ShakeFeedback, TactileButton } from "@/components/ux/TactileButton";
import { DEMO_DEFAULT_PASSWORD_HINT } from "@/lib/mock/seed-data";
import {
  getDefaultLandingRoute,
  getUserRole,
  isAdmUser,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";

const LOGIN_STEPS = [
  "Verificando credenciais criptografadas...",
  "Validando status ativo e perfil de acesso...",
  "Carregando painel e alertas de prazo...",
];

function LoginBlockedAlert() {
  const searchParams = useSearchParams();
  if (searchParams.get("blocked") !== "1") return null;
  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3.5 text-xs font-semibold text-[#991B1B]">
      <AlertCircle className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />
      <span>
        Acesso bloqueado: esta conta está inativa (ativo = false) ou sem vínculo
        ativo no DS Transportes WMS.
      </span>
    </div>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const {
    ready,
    dataMode,
    needsBootstrap,
    state,
    currentUser,
    login,
    bootstrapFirstAdmin,
    resetDemoDatabase,
  } = useWms();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [bootNome, setBootNome] = useState("");
  const [bootEmail, setBootEmail] = useState("");
  const [bootPass, setBootPass] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [loginStepIdx, setLoginStepIdx] = useState(0);

  useEffect(() => {
    if (!ready || !currentUser) return;
    router.replace(getDefaultLandingRoute(currentUser));
  }, [ready, currentUser, router]);

  const executeLogin = async (targetEmail: string, targetPass: string) => {
    setErrorMsg(null);
    setSubmitting(true);
    setLoginStepIdx(0);
    try {
      await runLaborIllusionSequence(LOGIN_STEPS.length, setLoginStepIdx, 130);
      const res = await login(targetEmail, targetPass);
      if (!res.ok) {
        setErrorMsg(res.message);
        setErrorKey((k) => k + 1);
        return;
      }
      router.push(getDefaultLandingRoute(res.user));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeLogin(email, password);
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await bootstrapFirstAdmin({
        nome: bootNome,
        email: bootEmail,
        password: bootPass,
      });
      if (!res.ok) {
        setErrorMsg(res.message || "Falha ao inicializar administrador.");
        setErrorKey((k) => k + 1);
        return;
      }
      router.push("/admin/monitoramento");
    } finally {
      setSubmitting(false);
    }
  };

  const quickLogin = async (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword(DEMO_DEFAULT_PASSWORD_HINT);
    await executeLogin(demoEmail, DEMO_DEFAULT_PASSWORD_HINT);
  };

  return (
    <div className="min-h-screen bg-[#0B1C26] text-slate-100 flex flex-col justify-center px-4 py-8">
      <div className="mx-auto w-full max-w-4xl grid gap-6 lg:grid-cols-12 items-start">
        {/* Painel Institucional com Logo DS Transportes */}
        <div className="lg:col-span-5 space-y-5 rounded-2xl border border-white/10 bg-[#132A38] p-6 shadow-xl">
          <div className="rounded-2xl bg-white p-4 text-center shadow-sm">
            <div className="flex justify-center">
              <BrandLogo size="lg" framed={false} />
            </div>
            <p className="mt-2 text-[11px] font-bold uppercase tracking-widest text-[#007AC2]">
              Controle Logístico WMS • Uso Interno
            </p>
          </div>

          <p className="text-sm text-[#E6F4FD]/90 leading-relaxed">
            Plataforma PWA exclusiva da <strong>DS Transportes</strong> para
            conferência de carga por câmera, armazenagem, alertas de prazo e
            expedição com trilha antifraude.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-start gap-2.5 rounded-xl bg-[#0B1C26]/70 p-3 border border-white/10">
              <ShieldCheck className="h-4 w-4 text-[#10B981] shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white">
                  Barreira de Acesso & RLS
                </span>
                <p className="text-slate-300 mt-0.5">
                  Usuários inativos são bloqueados imediatamente. Conferentes
                  não acessam gestão, enviados nem auditoria.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl bg-[#0B1C26]/70 p-3 border border-white/10">
              <Truck className="h-4 w-4 text-[#00B4D8] shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-white">
                  Projeto Isolado ({dataMode === "supabase" ? "Supabase" : "Mock / Protótipo"})
                </span>
                <p className="text-slate-300 mt-0.5">
                  Identificador exclusivo{" "}
                  <code className="text-[#00B4D8] font-mono">
                    ds-transportes-wms
                  </code>
                  .
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Formulário de Autenticação */}
        <div className="lg:col-span-7 space-y-5">
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 text-[#0B1C26] shadow-2xl">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-[#0B1C26]">
                  Entrar no Sistema
                </h2>
                <p className="text-xs text-[#64748B]">
                  Autenticação obrigatória para acesso ao galpão ou escritório
                </p>
              </div>
              <Lock className="h-5 w-5 text-[#0095EB]" />
            </div>

            {!errorMsg && (
              <Suspense fallback={null}>
                <LoginBlockedAlert />
              </Suspense>
            )}

            {errorMsg && (
              <ShakeFeedback shakeKey={errorKey} className="mb-4">
                <div className="flex items-start gap-2.5 rounded-xl border border-[#EF4444]/40 bg-[#FEE2E2] p-3.5 text-xs font-semibold text-[#991B1B]">
                  <AlertCircle className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              </ShakeFeedback>
            )}

            {submitting && (
              <div className="mb-4">
                <LaborIllusionProgress
                  title="Autenticação Segura DS Transportes"
                  steps={LOGIN_STEPS}
                  currentStepIndex={loginStepIdx}
                />
              </div>
            )}

            {dataMode === "supabase" && needsBootstrap ? (
              <form
                onSubmit={(e) => void handleBootstrap(e)}
                className="space-y-4 rounded-xl border border-[#0095EB]/30 bg-[#E6F4FD]/40 p-4"
              >
                <div className="space-y-1">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-[#007AC2]">
                    Configuração Inicial (Banco Vazio)
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Cadastre o usuário{" "}
                    <strong className="text-[#0B1C26]">ADM</strong> inicial da
                    DS Transportes. Somente contas com papel ADM criam novos
                    acessos e definem permissões operacionais.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                    Nome do Administrador Master *
                  </label>
                  <input
                    type="text"
                    required
                    value={bootNome}
                    onChange={(e) => setBootNome(e.target.value)}
                    placeholder="Ex.: Diretoria DS Transportes"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-sm text-[#0B1C26] outline-none focus:border-[#0095EB]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                    E-mail do ADM *
                  </label>
                  <input
                    type="email"
                    required
                    value={bootEmail}
                    onChange={(e) => setBootEmail(e.target.value)}
                    placeholder="adm@dstransportes.com.br"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-sm text-[#0B1C26] outline-none focus:border-[#0095EB]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#0B1C26] mb-1">
                    Senha Master (mínimo 8 caracteres) *
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={bootPass}
                    onChange={(e) => setBootPass(e.target.value)}
                    placeholder="••••••••"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 text-sm text-[#0B1C26] outline-none focus:border-[#0095EB]"
                  />
                </div>

                <TactileButton
                  type="submit"
                  disabled={submitting}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    {submitting
                      ? "Criando Administrador..."
                      : "Criar Primeiro Administrador e Entrar"}
                  </span>
                </TactileButton>
              </form>
            ) : (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-[#0B1C26] mb-1.5">
                    E-mail Corporativo
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seu.nome@dstransportes.com.br"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3.5 text-sm text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white focus:ring-2 focus:ring-[#0095EB]/20"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-[#0B1C26] mb-1.5">
                    Senha
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-[#F4F7F9] px-3.5 text-sm text-[#0B1C26] outline-none focus:border-[#0095EB] focus:bg-white focus:ring-2 focus:ring-[#0095EB]/20"
                  />
                </div>

                <TactileButton
                  type="submit"
                  disabled={submitting || !ready}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0095EB] text-sm font-bold text-white shadow hover:bg-[#007AC2] disabled:opacity-60"
                >
                  <LogIn className="h-4 w-4" />
                  <span>{submitting ? "Validando acesso..." : "Acessar WMS"}</span>
                </TactileButton>
              </form>
            )}
          </div>

          {dataMode === "prototype" && (
            <div className="rounded-2xl border border-white/10 bg-[#132A38] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#00B4D8]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                    Acesso Rápido de Validação (Protótipo)
                  </h3>
                </div>
                <TactileButton
                  type="button"
                  onClick={() => void resetDemoDatabase()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B1C26] px-2.5 py-1 text-[11px] font-medium text-[#E6F4FD] hover:bg-[#0B1C26]/70"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Resetar Dados Demo</span>
                </TactileButton>
              </div>

              <p className="text-[11px] text-slate-300 mb-3">
                Senha padrão:{" "}
                <code className="text-[#00B4D8] font-mono">
                  {DEMO_DEFAULT_PASSWORD_HINT}
                </code>
                . Toque em um perfil para validar:
              </p>

              <div className="grid gap-2 sm:grid-cols-2">
                {state.usuarios
                  .filter((u) => !u.excluido)
                  .map((u) => (
                  <TactileButton
                    key={u.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => void quickLogin(u.email)}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 text-left transition ${
                      u.ativo
                        ? "border-white/10 bg-[#0B1C26]/80 hover:border-[#0095EB]"
                        : "border-[#EF4444]/40 bg-[#EF4444]/15 hover:bg-[#EF4444]/25"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {u.ativo ? (
                          <UserCheck className="h-3.5 w-3.5 text-[#10B981] shrink-0" />
                        ) : (
                          <UserX className="h-3.5 w-3.5 text-[#EF4444] shrink-0" />
                        )}
                        <span className="truncate text-xs font-semibold text-white">
                          {u.nome}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-300">
                        {u.email}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                        !u.ativo
                          ? "bg-[#EF4444] text-white"
                          : isAdmUser(u)
                          ? "bg-[#0095EB] text-white"
                          : isEscritorioOrAdm(u)
                          ? "bg-[#0095EB]/25 text-[#E6F4FD]"
                          : "bg-[#00B4D8]/20 text-[#00B4D8]"
                      }`}
                    >
                      {!u.ativo
                        ? "INATIVO"
                        : `${getUserRole(u)} • ${u.codigoPessoal}`}
                    </span>
                  </TactileButton>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
