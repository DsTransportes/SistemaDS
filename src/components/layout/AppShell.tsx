"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  BellRing,
  Boxes,
  Building2,
  ChevronLeft,
  FileClock,
  Home,
  LogOut,
  Menu,
  PackageCheck,
  PackagePlus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Users,
  X,
  Zap,
} from "lucide-react";
import { AdminAlertsModal } from "@/components/modals/AdminAlertsModal";
import { useWms } from "@/components/providers/WmsProvider";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { SwipeBackHandler } from "@/components/ux/SwipeBackHandler";
import { TactileButton, triggerHapticTap } from "@/components/ux/TactileButton";
import { SkeletonCard } from "@/components/ux/LaborIllusionProgress";
import { computePrazoInfo } from "@/lib/nfe-parser";
import {
  getDefaultLandingRoute,
  getUserRole,
  hasAnyAdminPermission,
  hasAnyWarehousePermission,
  hasPermission,
  isAdmUser,
  isEscritorioOrAdm,
} from "@/lib/security/permissions";
import type { PermissaoKey, RoleUsuario } from "@/types/wms";

interface AppShellProps {
  children: React.ReactNode;
  requiredArea: "ADMIN" | "CONFERENTE";
  requiredRole?: RoleUsuario | RoleUsuario[];
  requiredPermission?: PermissaoKey;
  title: string;
  subtitle?: string;
}

export function AppShell({
  children,
  requiredArea,
  requiredRole,
  requiredPermission,
  title,
  subtitle,
}: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const {
    ready,
    dataMode,
    state,
    currentUser,
    logout,
    setShowLoginAlertsModal,
  } = useWms();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  const isMaster = isAdmUser(currentUser);
  const currentRole = getUserRole(currentUser);
  const userHasAdminAccess =
    isEscritorioOrAdm(currentUser) || hasAnyAdminPermission(currentUser);
  const userHasWarehouseAccess = hasAnyWarehousePermission(currentUser);
  const hasRequiredRole = requiredRole
    ? Boolean(
        currentRole &&
          (Array.isArray(requiredRole)
            ? requiredRole.includes(currentRole)
            : currentRole === requiredRole)
      )
    : true;
  const hasRequiredPermission = requiredPermission
    ? hasPermission(currentUser, requiredPermission)
    : true;
  const areaAuthorized =
    requiredArea === "ADMIN" ? userHasAdminAccess : userHasWarehouseAccess;
  const isAuthorized = Boolean(
    currentUser && areaAuthorized && hasRequiredRole && hasRequiredPermission
  );

  useEffect(() => {
    if (!ready) return;
    if (!currentUser) {
      router.replace("/login");
      return;
    }
    if (!areaAuthorized || !hasRequiredRole || !hasRequiredPermission) {
      const fallback = getDefaultLandingRoute(currentUser);
      if (fallback !== pathname) {
        router.replace(fallback);
      } else {
        router.replace("/login");
      }
    }
  }, [
    ready,
    currentUser,
    areaAuthorized,
    hasRequiredRole,
    hasRequiredPermission,
    pathname,
    router,
  ]);

  if (!ready || !isAuthorized || !currentUser) {
    return (
      <div className="min-h-screen bg-[#0B1C26] p-6 flex flex-col items-center justify-center gap-6">
        <BrandLogo size="lg" />
        <div className="w-full max-w-md space-y-3">
          <SkeletonCard lines={2} />
          <p className="text-center text-xs font-medium text-[#E6F4FD]">
            {ready && currentUser && (!areaAuthorized || !hasRequiredPermission)
              ? "Acesso restrito às permissões concedidas pelo ADM Master. Redirecionando..."
              : "Validando credenciais e barreiras de segurança..."}
          </p>
        </div>
      </div>
    );
  }

  const activeSessionsCount = state.sessoes.filter(
    (s) => s.status === "EM_CONFERENCIA" || s.status === "ABERTA"
  ).length;
  const pendingReceivingCount = state.notasFiscais.filter(
    (n) => n.status === "CONFERIDA" || n.status === "DIVERGENTE"
  ).length;
  const urgentAlertsCount = state.notasFiscais.filter((n) => {
    if (
      !["CONFERIDA", "DIVERGENTE", "ARMAZENADA", "AUTORIZADA_PARA_ENVIO"].includes(
        n.status
      )
    )
      return false;
    const p = computePrazoInfo(n.dataLimiteEntrega);
    return p.cor === "VERMELHO" || p.cor === "AMARELO" || p.cor === "SEM_PRAZO";
  }).length;

  const pendingE6Count =
    dataMode === "supabase"
      ? state.pendingE6ExceptionsCount ?? 0
      : (state.e6Exceptions ?? []).filter((e) => e.status === "PENDENTE").length;

  const adminNav: Array<{
    href: string;
    label: string;
    shortLabel: string;
    icon: typeof Activity;
    perm?: PermissaoKey;
    admOnly?: boolean;
    roles?: RoleUsuario[];
    badge?: number;
    badgeTone?: string;
  }> = [
    {
      href: "/admin/monitoramento",
      label: "Monitoramento ao Vivo",
      shortLabel: "Resumo",
      icon: Activity,
      perm: "monitoramentoAoVivo",
      badge: activeSessionsCount || undefined,
      badgeTone: "bg-[#0095EB] text-white",
    },
    {
      href: "/admin/estoque",
      label: "Estoque & Rastreio",
      shortLabel: "Estoque",
      icon: Boxes,
      perm: "estoqueAutorizarEnvio",
    },
    {
      href: "/admin/saida-e6",
      label: "Saída Rápida E6 (Sem NF)",
      shortLabel: "Saída E6",
      icon: Zap,
      perm: "estoqueAutorizarEnvio",
    },
    {
      href: "/admin/excecoes-e6",
      label: "Exceções E6",
      shortLabel: "Exceções E6",
      icon: ShieldAlert,
      roles: ["ADM", "ESCRITORIO"],
      badge: pendingE6Count > 0 ? pendingE6Count : undefined,
      badgeTone: "bg-[#EF4444] text-white",
    },
    {
      href: "/admin/alertas",
      label: "Alertas de Prazo",
      shortLabel: "Alertas",
      icon: BellRing,
      perm: "recebimentoPrazos",
      badge: urgentAlertsCount || undefined,
      badgeTone: "bg-[#EF4444] text-white",
    },
    {
      href: "/admin/recebimento",
      label: "Recebimento & Prazos",
      shortLabel: "Receber",
      icon: ArchiveRestore,
      perm: "recebimentoPrazos",
      badge: pendingReceivingCount || undefined,
      badgeTone: "bg-[#00B4D8] text-[#0B1C26]",
    },
    {
      href: "/admin/enviados",
      label: "Enviados & Exportar",
      shortLabel: "Enviados",
      icon: Send,
      perm: "enviadosExportar",
    },
    {
      href: "/admin/usuarios",
      label: "Acessos & Permissões (ADM)",
      shortLabel: "Acessos",
      icon: Users,
      admOnly: true,
      perm: "criarAcessosConferente",
    },
    {
      href: "/admin/auditoria",
      label: "Logs de Auditoria",
      shortLabel: "Auditoria",
      icon: FileClock,
      perm: "auditoriaVer",
    },
    {
      href: "/admin/empresa",
      label: "Dados da Empresa",
      shortLabel: "Empresa",
      icon: Building2,
      admOnly: true,
    },
  ];

  const visibleAdminNav = adminNav.filter((item) => {
    if (item.admOnly && !isMaster) return false;
    if (item.roles && (!currentRole || !item.roles.includes(currentRole))) {
      return false;
    }
    return item.perm ? hasPermission(currentUser, item.perm) : userHasAdminAccess;
  });
  const firstAdminRoute = visibleAdminNav[0]?.href ?? "/admin/monitoramento";
  const canViewAlertsHeader =
    hasPermission(currentUser, "recebimentoPrazos") ||
    hasPermission(currentUser, "estoqueAutorizarEnvio");

  // Layout Mobile-First PWA para o Galpão (CONFERENTE)
  if (requiredArea === "CONFERENTE") {
    const isSubRoute = pathname !== "/conferente";
    const navItems = [
      {
        href: "/conferente",
        label: "Início",
        icon: Home,
        active: pathname === "/conferente",
        visible: true,
      },
      {
        href: "/conferente/entrada/nova",
        label: "Entrada",
        icon: PackagePlus,
        active: pathname.startsWith("/conferente/entrada"),
        visible: hasPermission(currentUser, "conferenciaEntrada"),
      },
      {
        href: "/conferente/saida",
        label: "Saída",
        icon: PackageCheck,
        active: pathname.startsWith("/conferente/saida"),
        visible: hasPermission(currentUser, "conferenciaSaida"),
      },
    ].filter((item) => item.visible);

    const gridColsClass =
      navItems.length === 1
        ? "grid-cols-1"
        : navItems.length === 2
        ? "grid-cols-2"
        : "grid-cols-3";

    return (
      <div className="flex min-h-screen flex-col bg-[#F4F7F9] pb-20">
        <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B1C26] px-4 py-2.5 text-white shadow-sm">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {isSubRoute && (
                <TactileButton
                  type="button"
                  onClick={() => router.back()}
                  aria-label="Voltar"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#132A38] text-[#E6F4FD] hover:bg-[#0095EB] hover:text-white"
                >
                  <ChevronLeft className="h-5 w-5" />
                </TactileButton>
              )}
              <Link
                href="/conferente"
                className="flex flex-col items-start gap-1 min-w-0"
              >
                <BrandLogo size="sm" />
                <div className="flex items-center gap-1.5 text-[11px] max-w-full">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
                  <span className="truncate font-bold text-white">
                    {currentUser.nome}
                  </span>
                  <span className="text-slate-500">•</span>
                  <span className="shrink-0 font-mono font-bold text-[#00B4D8]">
                    {currentUser.codigoPessoal}
                  </span>
                </div>
              </Link>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {userHasAdminAccess && (
                <Link
                  href={firstAdminRoute}
                  className="rounded-xl border border-[#0095EB]/40 bg-[#132A38] px-2.5 py-1.5 text-xs font-semibold text-[#E6F4FD] hover:bg-[#0095EB] hover:text-white transition"
                >
                  Painel ADM
                </Link>
              )}
              <TactileButton
                type="button"
                onClick={async () => {
                  await logout();
                  router.push("/login");
                }}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/15 bg-[#132A38] px-2.5 text-xs font-medium text-slate-200 hover:bg-white/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sair</span>
              </TactileButton>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-3xl flex-1 px-3 py-4 sm:px-5">
          <SwipeBackHandler fallbackHref="/conferente">
            <div className="mb-4">
              <h1 className="text-lg sm:text-xl font-bold text-[#0B1C26]">
                {title}
              </h1>
              {subtitle && (
                <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
            {children}
          </SwipeBackHandler>
        </main>

        {/* Bottom Navigation com animação elástica ao toque */}
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E2E8F0] bg-white/95 backdrop-blur-md shadow-[0_-4px_16px_rgba(11,28,38,0.08)]">
          <div className={`mx-auto grid max-w-3xl ${gridColsClass}`}>
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => triggerHapticTap(12)}
                  className={`relative flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-semibold transition-colors ${
                    item.active
                      ? "text-[#0095EB]"
                      : "text-[#64748B] hover:text-[#0B1C26]"
                  }`}
                >
                  {item.active && (
                    <motion.span
                      layoutId="conferente-bottom-pill"
                      transition={{ type: "spring", stiffness: 450, damping: 32 }}
                      className="absolute top-0 h-0.5 w-12 rounded-full bg-[#0095EB]"
                    />
                  )}
                  <motion.div whileTap={{ scale: 0.85 }}>
                    <Icon className="h-5 w-5" />
                  </motion.div>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    );
  }

  // Layout Desktop + Responsivo para Escritório (ADMIN / AUTORIZADO_GESTAO)
  return (
    <div className="flex min-h-screen bg-[#F4F7F9]">
      <AdminAlertsModal />

      {/* Sidebar Desktop #0B1C26 */}
      <aside className="hidden lg:flex lg:w-72 lg:flex-col lg:border-r lg:border-white/10 lg:bg-[#0B1C26] lg:text-white">
        <div className="border-b border-white/10 px-5 py-4 space-y-3">
          <BrandLogo size="md" subtitle="Escritório & Gestão" />
          <div className="rounded-xl border border-[#0095EB]/30 bg-[#132A38] px-3 py-2 text-left">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#00B4D8]">
                Acesso Conectado
              </span>
              {isMaster && (
                <span className="rounded bg-[#0095EB]/30 px-1.5 py-0.5 text-[9px] font-extrabold text-[#E6F4FD]">
                  ADM MASTER
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-sm font-bold text-white">
              {currentUser.nome}
            </p>
            <p className="truncate text-[11px] font-mono text-slate-300">
              {currentUser.codigoPessoal} • {currentUser.email}
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {visibleAdminNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => triggerHapticTap(10)}
                className={`relative flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  active
                    ? "bg-[#0095EB] text-white font-bold shadow-[0_4px_14px_rgba(0,149,235,0.35)]"
                    : "text-slate-300 hover:bg-[#132A38] hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      active ? "bg-[#0B1C26] text-[#E6F4FD]" : item.badgeTone
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}

          {userHasWarehouseAccess && (
            <div className="pt-4 mt-4 border-t border-white/10">
              <Link
                href="/conferente"
                className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-[#E6F4FD] bg-[#132A38]/80 hover:bg-[#132A38] transition"
              >
                <Truck className="h-4 w-4 text-[#00B4D8]" />
                <span>Alternar p/ Visão Galpão (PWA)</span>
              </Link>
            </div>
          )}
        </nav>

        <div className="border-t border-white/10 p-4 space-y-3">
          <div className="rounded-xl bg-[#132A38] p-3 text-xs border border-white/10">
            <div className="flex items-center justify-between gap-1.5 font-semibold text-[#10B981]">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {dataMode === "supabase" ? "Supabase RLS Ativo" : "Protótipo Isolado"}
                </span>
              </span>
              {isMaster && (
                <span className="rounded bg-[#0095EB]/25 px-1.5 py-0.5 text-[10px] font-extrabold text-[#00B4D8]">
                  ADM MASTER
                </span>
              )}
            </div>
            <p className="mt-1 font-semibold text-white truncate">
              {currentUser.nome}
            </p>
            <p className="text-[11px] text-slate-300 font-mono">
              {currentUser.perfil} • {currentUser.codigoPessoal}
            </p>
          </div>

          <TactileButton
            type="button"
            onClick={async () => {
              await logout();
              router.push("/login");
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#132A38] py-2.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" />
            <span>Encerrar Sessão</span>
          </TactileButton>
        </div>
      </aside>

      {/* Conteúdo Principal */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <TactileButton
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className="rounded-xl border border-[#E2E8F0] p-2 text-[#0B1C26] lg:hidden"
                aria-label="Abrir menu"
              >
                {mobileMenuOpen ? (
                  <X className="h-5 w-5" />
                ) : (
                  <Menu className="h-5 w-5" />
                )}
              </TactileButton>

              <div className="flex flex-col items-start min-w-0 lg:hidden">
                <BrandLogo size="sm" framed={false} />
                <div className="mt-1 flex items-center gap-1.5 max-w-[180px]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" />
                  <span className="truncate text-[11px] font-bold text-[#0B1C26]">
                    {currentUser.nome}
                  </span>
                </div>
              </div>

              <div className="min-w-0">
                <h1 className="truncate text-base sm:text-xl font-bold text-[#0B1C26]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="truncate text-xs text-[#64748B]">{subtitle}</p>
                )}
              </div>
            </div>

            {canViewAlertsHeader && (
              <TactileButton
                type="button"
                onClick={() => setShowLoginAlertsModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#EF4444]/30 bg-[#FEE2E2] px-3 py-1.5 text-xs font-bold text-[#991B1B] hover:bg-[#FEE2E2]/80"
              >
                <AlertTriangle className="h-3.5 w-3.5 text-[#EF4444]" />
                <span className="hidden sm:inline">Alertas</span>
                <span className="rounded-full bg-[#EF4444] px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {urgentAlertsCount}
                </span>
              </TactileButton>
            )}
          </div>

          {/* Barra horizontal deslizável entre abas ADM no mobile/tablet */}
          <div className="flex items-center gap-1 overflow-x-auto border-t border-[#E2E8F0] bg-[#F4F7F9] px-3 py-1.5 lg:hidden">
            {visibleAdminNav.slice(0, 6).map((item) => {
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => triggerHapticTap(10)}
                  className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-[#E6F4FD] text-[#007AC2] ring-1 ring-[#0095EB]/30"
                      : "text-[#64748B]"
                  }`}
                >
                  <span>{item.shortLabel}</span>
                  {item.badge !== undefined && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                        item.badgeTone || "bg-[#EF4444] text-white"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </header>

        {/* Menu Mobile Drawer ADM */}
        {mobileMenuOpen && (
          <div className="border-b border-white/10 bg-[#0B1C26] p-3 text-white lg:hidden">
            <div className="grid grid-cols-1 gap-1">
              {visibleAdminNav.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium ${
                      active
                        ? "bg-[#0095EB] text-white font-bold"
                        : "text-slate-200 hover:bg-[#132A38]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </span>
                    {item.badge !== undefined && (
                      <span className="rounded-full bg-[#132A38] px-2 py-0.5 text-xs">
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
              {userHasWarehouseAccess && (
                <Link
                  href="/conferente"
                  onClick={() => setMobileMenuOpen(false)}
                  className="mt-1 flex items-center gap-2 rounded-xl bg-[#132A38] px-3 py-2 text-xs font-semibold text-[#E6F4FD]"
                >
                  <Truck className="h-4 w-4 text-[#00B4D8]" />
                  <span>Alternar p/ Visão Galpão (PWA)</span>
                </Link>
              )}
              <button
                type="button"
                onClick={async () => {
                  setMobileMenuOpen(false);
                  await logout();
                  router.push("/login");
                }}
                className="mt-2 flex items-center gap-2 rounded-xl bg-[#132A38] px-3 py-2 text-xs font-semibold text-[#EF4444]"
              >
                <LogOut className="h-4 w-4" />
                Sair ({currentUser.nome})
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6">
          <SwipeBackHandler fallbackHref={firstAdminRoute}>
            {children}
          </SwipeBackHandler>
        </main>
      </div>
    </div>
  );
}
