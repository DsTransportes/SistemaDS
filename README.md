# DS Transportes — Sistema de Controle Logístico (`ds-transportes-wms`)

Aplicação Web Responsiva em formato **PWA (Progressive Web App)** desenvolvida exclusivamente para a **DS Transportes** para controle logístico de entrada/descarga, armazenamento, alertas de prazo, expedição e auditoria antifraude.

> **Isolamento Total & URL Oficial (Conta `dstransportescap8@yahoo.com`):** Projeto estruturado de forma 100% independente com identificador, schema PostgreSQL (`ds_transportes_wms`), variáveis de ambiente (`*DS_TRANSPORTES_WMS*`), repositório GitHub (`DsTransportes/SistemaDS`), projeto Supabase (`ghijfbbbqyhnszkyjwqe`) e projeto Vercel dedicados (`https://ds-transportes-wms-ds-transportes.vercel.app`).

---

## 1. Identidade Visual e Experiência Nativa (UX/UI)

- **Paleta cromática baseada na logo DS Transportes:**
  - Primária (ações principais): `#0095EB` (hover `#007AC2`)
  - Secundária (autoridade / cabeçalhos): `#0B1C26` (superfície `#132A38`)
  - Análogas: `#E6F4FD` (destaque) e `#00B4D8` (progresso/sincronização)
  - Semânticas: `#10B981` / `#D1FAE5` (sucesso), `#F59E0B` / `#FEF3C7` (atenção 7–15d), `#EF4444` / `#FEE2E2` (crítico < 7d / divergência / duplicidade)
  - Neutros: fundo `#F4F7F9`, cards `#FFFFFF`, borda `#E2E8F0`, texto secundário `#64748B`.
- **Micro-interações e Gestos (`framer-motion`):**
  - **Swipeable Tabs:** abas deslizáveis com indicador animado (*Entrada / Em Andamento / Saída* no Conferente; *Resumo / Estoque / Alertas / Enviados / Auditoria* no ADM).
  - **Swipe-to-Back:** gesto da borda esquerda para a direita em dispositivos móveis preservando dados da conferência aberta.
  - **Tactile Feedback:** escala elástica ao toque, ripple em `#0095EB`, vibração (`navigator.vibrate`), check animado ao concluir NF e tremor horizontal (`shake`) em erro/duplicidade.
  - **Lei de Postel:** normalização tolerante de placas (`abc 1d23` → `ABC1D23`), nomes de motoristas (*Title Case*), limpeza de códigos/chaves e busca global ignorando acentos e pontuação.
  - **Labor Illusion & Skeletons:** feedback em micro-etapas na leitura de NF-e, OCR, fechamento, autorização e exportação.

---

## 2. Arquitetura, Câmera, NF-e e Segurança

- **Frontend PWA:** Next.js 16 (App Router + TypeScript) + Tailwind CSS v4 + Framer Motion + `@zxing/browser` (câmera traseira com foco contínuo e lanterna) + `tesseract.js` / `/api/ocr-etiqueta` (pronto para Google Cloud Vision) + Web Audio API.
- **Parser & Provedor NF-e (`src/lib/nfe/nf-data-provider.ts`):**
  - `validarChaveNFe`: validação de 44 dígitos e Módulo 11 antes de qualquer consulta externa.
  - `parseNFeXml`: parser de XML NF-e via `fast-xml-parser` (`emit`, `dest`, Cidade/UF e `qVol`).
  - Modos configuráveis via `.env`: `mock` (ativo no protótipo), `xml_upload` e `external_api` (com fallback automático `"Pendente de consulta"` caso falhe a API externa).
- **Banco, Autenticação e Antifraude (Supabase):**
  - Schema isolado `ds_transportes_wms` com **RLS** em todas as tabelas (`usuarios`, `sessoes_conferencia`, `sessoes_auxiliares`, `notas_fiscais`, `volumes`, `bipagens`, `registros_enviados`, `auditoria_logs`).
  - Restrição `UNIQUE (volume_id, tipo_operacao)` + RPC atômica `registrar_bipagem_atomica` (`SELECT ... FOR UPDATE`) para bloquear duplicidade e concorrência simultânea.
  - **Soft Delete obrigatório** (`ativo = false`) e **Auditoria imutável** (`BEFORE UPDATE OR DELETE`).

---

## 3. Estrutura de Pastas

```text
ds-transportes-wms/
├── public/
│   ├── icons/ (ds-logo.png, icon.svg)
│   ├── images/ds-transportes-logo.png
│   └── sw.js
├── supabase/
│   ├── migrations/202612290001_ds_transportes_wms_init.sql
│   └── seed.sql
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── auth/login/route.ts
│   │   │   ├── health/route.ts
│   │   │   ├── ocr-etiqueta/route.ts
│   │   │   └── wms/{nfe-lookup,scan,users}/route.ts
│   │   ├── admin/{alertas,auditoria,enviados,estoque,monitoramento,recebimento,usuarios}/page.tsx
│   │   ├── conferente/{page.tsx,entrada/nova/page.tsx,entrada/[id]/page.tsx,saida/page.tsx,saida/[id]/page.tsx}
│   │   └── login/page.tsx
│   ├── components/
│   │   ├── layout/AppShell.tsx
│   │   ├── modals/AdminAlertsModal.tsx
│   │   ├── providers/WmsProvider.tsx
│   │   ├── scanner/BarcodeCameraScanner.tsx
│   │   ├── ui/{BrandLogo.tsx,StatusBadge.tsx}
│   │   └── ux/{LaborIllusionProgress.tsx,SwipeableTabs.tsx,SwipeBackHandler.tsx,TactileButton.tsx}
│   ├── lib/
│   │   ├── nfe/nf-data-provider.ts
│   │   ├── security/{crypto.ts,rate-limit.ts,validation.ts}
│   │   ├── supabase/{client.ts,server.ts}
│   │   ├── mock/seed-data.ts
│   │   └── {audio.ts,export.ts,nfe-parser.ts,postel.ts,wms-engine.ts,wms-users.ts}
│   ├── proxy.ts
│   └── types/wms.ts
├── .env.example
└── package.json
```

---

## 4. Passo a Passo para Subir Localmente

1. Acesse a pasta do projeto e instale as dependências:
   ```powershell
   cd ds-transportes-wms
   npm install
   ```
2. Copie o modelo de variáveis de ambiente:
   ```powershell
   Copy-Item .env.example .env.local
   ```
3. Suba o ambiente local em modo protótipo (`mock` ativo por padrão):
   ```powershell
   npm run dev
   ```
4. Acesse **`http://localhost:3000`**. Senha padrão das contas de demonstração: **`Ds@2026!`**.

---

## 5. Variáveis de Ambiente (`.env.example`)

| Variável | Escopo | Descrição |
| --- | --- | --- |
| `NEXT_PUBLIC_DS_TRANSPORTES_WMS_APP_NAME` | Pública | Identificador isolado (`ds-transportes-wms`). |
| `NEXT_PUBLIC_SITE_URL` | Pública | URL oficial (`https://ds-transportes-wms-ds-transportes.vercel.app`). |
| `NEXT_PUBLIC_DS_TRANSPORTES_WMS_APP_URL` | Pública | URL da aplicação (`https://ds-transportes-wms-ds-transportes.vercel.app`). |
| `NEXT_PUBLIC_DS_TRANSPORTES_WMS_DATA_MODE` | Pública | `prototype` ou `supabase`. |
| `NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_URL` | Pública | URL do projeto Supabase `ds-transportes-wms`. |
| `NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_PUBLISHABLE_KEY` | Pública | Chave pública (`publishable`/`anon`). |
| `NEXT_PUBLIC_DS_TRANSPORTES_WMS_SUPABASE_SCHEMA` | Pública | Schema isolado (`ds_transportes_wms`). |
| `DS_TRANSPORTES_WMS_SUPABASE_SERVICE_ROLE_KEY` | **Servidor** | Chave secreta `service_role` (nunca expor no cliente). |
| `DS_TRANSPORTES_WMS_ADMIN_EMAILS` | **Servidor** | E-mails de gestão autorizados separados por vírgula. |
| `DS_TRANSPORTES_WMS_SECURITY_SECRET` | **Servidor** | Segredo interno (32+ bytes). |
| `DS_TRANSPORTES_WMS_RATE_LIMIT_MAX_PER_MIN` | **Servidor** | Limite por minuto em rotas sensíveis. |
| `DS_TRANSPORTES_WMS_NFE_PROVIDER_MODE` | **Servidor** | `mock`, `xml_upload` ou `external_api`. |
| `DS_TRANSPORTES_WMS_NFE_API_URL` / `..._API_KEY` | **Servidor** | Endpoint e chave da API externa de NF-e. |
| `DS_TRANSPORTES_WMS_OCR_MODE` / `..._OCR_PROVIDER_API_KEY` | **Servidor** | `mock` ou `google_vision` para `/api/ocr-etiqueta`. |

---

## 6. Guia Rápido de Handoff (GitHub, Supabase e Vercel)

1. **GitHub:** Em `ds-transportes-wms` → **Settings → General → Danger Zone → Transfer ownership** para a conta/organização oficial da DS Transportes; revise colaboradores.
2. **Supabase:** Crie/abra a Organization oficial da DS Transportes, adicione o novo responsável como **Owner**, transfira o projeto `ds-transportes-wms` (**Project Settings → General → Transfer project**), execute a migration SQL em `supabase/migrations/`, exponha apenas o schema `ds_transportes_wms` em **API → Exposed schemas** e rotacione a `service_role` key.
3. **Vercel:** Em **Project Settings → General → Transfer Project**, transfira o projeto `ds-transportes-wms` para o Team oficial da DS Transportes, atualize as Environment Variables (Production/Preview) incluindo `NEXT_PUBLIC_SITE_URL` (`https://ds-transportes-wms-ds-transportes.vercel.app`) com as chaves rotacionadas e associe o domínio HTTPS oficial para liberar câmera traseira e instalação PWA nos celulares.
