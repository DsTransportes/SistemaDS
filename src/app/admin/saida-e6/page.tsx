"use client";

import React from "react";
import { AppShell } from "@/components/layout/AppShell";
import { SaidaE6Workspace } from "@/components/wms/SaidaE6Workspace";

export default function AdminSaidaE6Page() {
  return (
    <AppShell
      requiredArea="ADMIN"
      requiredPermission="estoqueAutorizarEnvio"
      title="Etapa E6 • Saída por Cidade/UF (Escritório)"
      subtitle="Operação contínua sem trava por NF, FIFO automático e triagem de exceções"
    >
      <SaidaE6Workspace showAdminExceptionsQueue />
    </AppShell>
  );
}
