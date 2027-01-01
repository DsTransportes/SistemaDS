"use client";

import React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { SaidaE6Workspace } from "@/components/wms/SaidaE6Workspace";

export default function ConferenteSaidaE6Page() {
  return (
    <AppShell
      requiredArea="CONFERENTE"
      requiredPermission="conferenciaSaida"
      title="Etapa E6 • Saída Contínua (Sem NF)"
      subtitle="Autorização por Cidade/UF ou Rota com baixa FIFO instantânea"
    >
      <SaidaE6Workspace />
    </AppShell>
  );
}
