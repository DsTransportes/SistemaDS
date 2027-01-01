"use client";

import React, { useMemo, useState } from "react";
import { FileClock, Lock, Search } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useWms } from "@/components/providers/WmsProvider";
import { formatDateTimeBR } from "@/lib/nfe-parser";
import { matchesPostelSearch } from "@/lib/postel";
import type { CategoriaAuditoria } from "@/types/wms";

export default function LogsAuditoriaPage() {
  const { state } = useWms();
  const [categoria, setCategoria] = useState<"TODAS" | CategoriaAuditoria>(
    "TODAS"
  );
  const [query, setQuery] = useState("");

  const combinedLogs = useMemo(() => {
    const base = [...state.auditoriaLogs];
    const usersById = new Map(state.usuarios.map((u) => [u.id, u]));
    const extraSecurityEvents = (state.auditLogs ?? [])
      .filter((al) => al.acao === "LOGOUT")
      .map((al) => {
        const actor = al.atorId ? usersById.get(al.atorId) : undefined;
        return {
          id: `audit-${al.id}`,
          categoria: "ACESSO" as CategoriaAuditoria,
          acao: al.acao,
          tabelaAfetada: al.alvoTipo,
          registroId: al.alvoId,
          atorId: al.atorId ?? "sistema",
          atorNome: actor?.nome ?? "Operador Autenticado",
          atorCodigo: actor?.codigoPessoal ?? null,
          atorPerfil: actor?.perfil ?? "CONFERENTE",
          detalhes: `Encerramento seguro de sessão (${al.ipOrigem || "local"}).`,
          dadosAnteriores: null,
          dadosNovos: al.detalhesJson,
          criadoEm: al.createdAt,
        };
      });
    return [...base, ...extraSecurityEvents].sort((a, b) =>
      b.criadoEm.localeCompare(a.criadoEm)
    );
  }, [state.auditoriaLogs, state.auditLogs, state.usuarios]);

  const filtered = useMemo(() => {
    return combinedLogs.filter((log) => {
      if (categoria !== "TODAS" && log.categoria !== categoria) return false;
      if (!query.trim()) return true;
      const hay = [
        log.acao,
        log.detalhes,
        log.atorNome,
        log.atorCodigo || "",
        log.categoria,
      ].join(" ");
      return matchesPostelSearch(hay, query);
    });
  }, [combinedLogs, categoria, query]);

  const badgeByCategory: Record<CategoriaAuditoria, string> = {
    USUARIOS: "bg-[#E6F4FD] text-[#007AC2] border-[#0095EB]/30",
    PRAZOS: "bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/40",
    BIPAGEM_ANTIFRAUDE: "bg-[#FEE2E2] text-[#991B1B] border-[#EF4444]/40",
    OPERACAO: "bg-[#D1FAE5] text-[#065F46] border-[#10B981]/40",
    ACESSO: "bg-slate-200 text-[#0B1C26] border-slate-300",
  };

  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="auditoriaVer"
      title="Logs Imutáveis de Auditoria"
      subtitle="Registro append-only de contas, prazos de entrega, acessos e tentativas de bip inválido/duplicado"
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                "TODAS",
                "USUARIOS",
                "PRAZOS",
                "BIPAGEM_ANTIFRAUDE",
                "OPERACAO",
                "ACESSO",
              ] as const
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoria(cat)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  categoria === cat
                    ? "bg-[#0095EB] text-white shadow-2xs"
                    : "border border-[#E2E8F0] bg-[#F4F7F9] text-[#0B1C26] hover:bg-[#E6F4FD]"
                }`}
              >
                {cat === "TODAS" ? "Todos" : cat.replace("_", " ")}
              </button>
            ))}
          </div>

          <div className="relative min-w-[240px] flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0095EB]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar ação, usuário, CONF-XXXX ou NF..."
              className="h-9 w-full rounded-lg border border-[#E2E8F0] bg-[#F4F7F9] pl-8 pr-3 text-xs"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-2xs overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F4F7F9] px-4 py-2.5 text-xs text-[#64748B]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B1C26]">
              <FileClock className="h-4 w-4 text-[#0095EB]" />
              {filtered.length} evento(s) registrado(s)
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#10B981]">
              <Lock className="h-3.5 w-3.5" />
              Protegido contra alteração/exclusão
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {filtered.map((log) => (
              <div key={log.id} className="p-4 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                        badgeByCategory[log.categoria]
                      }`}
                    >
                      {log.categoria}
                    </span>
                    <span className="font-mono font-bold text-[#0B1C26]">
                      {log.acao}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    {formatDateTimeBR(log.criadoEm)}
                  </span>
                </div>

                <p className="text-[#0B1C26]">{log.detalhes}</p>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748B]">
                  <span>
                    Autor: <strong className="text-[#0B1C26]">{log.atorNome}</strong>{" "}
                    {log.atorCodigo && (
                      <span className="font-mono text-[#007AC2]">
                        ({log.atorCodigo})
                      </span>
                    )}
                  </span>
                  {log.dadosAnteriores && (
                    <span className="font-mono rounded bg-[#F4F7F9] px-1.5 py-0.5">
                      Antes: {JSON.stringify(log.dadosAnteriores)}
                    </span>
                  )}
                  {log.dadosNovos && (
                    <span className="font-mono rounded bg-[#E6F4FD] px-1.5 py-0.5 text-[#007AC2]">
                      Depois: {JSON.stringify(log.dadosNovos)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
