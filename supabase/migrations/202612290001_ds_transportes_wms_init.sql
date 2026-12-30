-- ==============================================================================
-- DS Transportes — WMS (ds-transportes-wms)
-- Schema Completo, Segurança, RLS, Antifraude Atômico, Soft Delete e Auditoria
-- ==============================================================================
-- Projeto 100% isolado: utilize em um projeto Supabase exclusivo (ds-transportes-wms).
-- IMPORTANTE após executar este script no SQL Editor / Supabase CLI:
--   No Dashboard do Supabase -> Settings -> API -> Exposed schemas:
--   Adicione `ds_transportes_wms` à lista de schemas expostos pela Data API.
--   Mantenha `ds_transportes_wms_internal` FORA dos schemas expostos.
-- ==============================================================================

BEGIN;

-- 1. Extensões necessárias
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Schemas dedicados e isolados
CREATE SCHEMA IF NOT EXISTS ds_transportes_wms;
CREATE SCHEMA IF NOT EXISTS ds_transportes_wms_internal;

-- Revogar acesso público padrão e restringir apenas a usuários autenticados
REVOKE ALL ON SCHEMA ds_transportes_wms FROM PUBLIC;
REVOKE ALL ON SCHEMA ds_transportes_wms FROM anon;
REVOKE ALL ON SCHEMA ds_transportes_wms_internal FROM PUBLIC;
REVOKE ALL ON SCHEMA ds_transportes_wms_internal FROM anon;
REVOKE ALL ON SCHEMA ds_transportes_wms_internal FROM authenticated;

GRANT USAGE ON SCHEMA ds_transportes_wms TO authenticated;
GRANT USAGE ON SCHEMA ds_transportes_wms TO service_role;
GRANT USAGE ON SCHEMA ds_transportes_wms_internal TO service_role;

-- 3. Tipos ENUM do domínio logístico
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'perfil_usuario' AND n.nspname = 'ds_transportes_wms') THEN
    CREATE TYPE ds_transportes_wms.perfil_usuario AS ENUM ('ADMIN', 'AUTORIZADO_GESTAO', 'CONFERENTE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'tipo_operacao' AND n.nspname = 'ds_transportes_wms') THEN
    CREATE TYPE ds_transportes_wms.tipo_operacao AS ENUM ('ENTRADA', 'SAIDA');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'status_sessao' AND n.nspname = 'ds_transportes_wms') THEN
    CREATE TYPE ds_transportes_wms.status_sessao AS ENUM ('ABERTA', 'EM_CONFERENCIA', 'FINALIZADA', 'FINALIZADA_COM_DIVERGENCIA');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'status_nf' AND n.nspname = 'ds_transportes_wms') THEN
    CREATE TYPE ds_transportes_wms.status_nf AS ENUM (
      'AGUARDANDO_INICIO',
      'EM_CONFERENCIA',
      'CONFERIDA',
      'DIVERGENTE',
      'ARMAZENADA',
      'AUTORIZADA_PARA_ENVIO',
      'ENVIADA'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'origem_dados_nf' AND n.nspname = 'ds_transportes_wms') THEN
    CREATE TYPE ds_transportes_wms.origem_dados_nf AS ENUM ('CONSULTA_SEFAZ', 'PENDENTE_CONSULTA', 'FALLBACK_MANUAL_CAMERA');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'categoria_auditoria' AND n.nspname = 'ds_transportes_wms') THEN
    CREATE TYPE ds_transportes_wms.categoria_auditoria AS ENUM ('USUARIOS', 'PRAZOS', 'BIPAGEM_ANTIFRAUDE', 'OPERACAO', 'ACESSO');
  END IF;
END $$;

-- 4. Sequência para código pessoal único de conferentes (ex.: CONF-4829)
CREATE SEQUENCE IF NOT EXISTS ds_transportes_wms_internal.seq_codigo_conferente
  START WITH 4800
  INCREMENT BY 1
  NO MAXVALUE
  CACHE 1;

-- 5. Tabelas Principais

-- 5.1 Usuários (NUNCA apagar fisicamente -> Soft Delete via ativo = false)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.usuarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  nome text NOT NULL CHECK (char_length(trim(nome)) >= 2),
  email text NOT NULL UNIQUE CHECK (email = lower(trim(email))),
  perfil ds_transportes_wms.perfil_usuario NOT NULL DEFAULT 'CONFERENTE',
  codigo_pessoal text UNIQUE,
  ativo boolean NOT NULL DEFAULT true,
  inativado_em timestamptz,
  inativado_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  ultimo_login_em timestamptz,
  criado_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_usuarios_auth_user_ativo
  ON ds_transportes_wms.usuarios (auth_user_id)
  WHERE ativo = true;

CREATE INDEX IF NOT EXISTS idx_usuarios_codigo_pessoal_ativo
  ON ds_transportes_wms.usuarios (codigo_pessoal)
  WHERE ativo = true AND codigo_pessoal IS NOT NULL;

-- 5.2 Sessões de Conferência (Entrada e Saída)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.sessoes_conferencia (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_sessao text NOT NULL UNIQUE,
  tipo_operacao ds_transportes_wms.tipo_operacao NOT NULL,
  motorista_nome text NOT NULL CHECK (char_length(trim(motorista_nome)) >= 2),
  placa_veiculo text NOT NULL CHECK (placa_veiculo ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  conferente_principal_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferente_principal_nome text NOT NULL,
  conferente_principal_codigo text NOT NULL,
  status ds_transportes_wms.status_sessao NOT NULL DEFAULT 'ABERTA',
  data_hora_abertura timestamptz NOT NULL DEFAULT now(),
  data_hora_inicio timestamptz,
  data_hora_fim timestamptz,
  observacoes_divergencia text,
  divergencia_confirmada_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  divergencia_confirmada_em timestamptz,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessoes_abertas
  ON ds_transportes_wms.sessoes_conferencia (tipo_operacao, status, data_hora_abertura DESC)
  WHERE ativo = true;

-- 5.3 Auxiliares da Sessão (vínculo por login ou código pessoal CONF-XXXX)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.sessoes_auxiliares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sessao_id uuid NOT NULL REFERENCES ds_transportes_wms.sessoes_conferencia(id) ON DELETE RESTRICT,
  usuario_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  nome_snapshot text NOT NULL,
  codigo_pessoal_snapshot text NOT NULL,
  adicionado_por uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  adicionado_em timestamptz NOT NULL DEFAULT now(),
  ativo boolean NOT NULL DEFAULT true,
  CONSTRAINT uq_sessao_auxiliar UNIQUE (sessao_id, usuario_id)
);

CREATE INDEX IF NOT EXISTS idx_sessoes_auxiliares_usuario
  ON ds_transportes_wms.sessoes_auxiliares (usuario_id, sessao_id)
  WHERE ativo = true;

-- 5.4 Notas Fiscais (Chave de 44 dígitos + dados destrinchados + status)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.notas_fiscais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chave_acesso char(44) NOT NULL UNIQUE CHECK (chave_acesso ~ '^[0-9]{44}$'),
  numero_nf text NOT NULL,
  serie text NOT NULL,
  uf_emitente char(2),
  aamm_emissao char(4),
  emitente_razao_social text NOT NULL,
  emitente_nome_fantasia text,
  emitente_cnpj text NOT NULL,
  destinatario_nome text NOT NULL,
  destinatario_documento text NOT NULL,
  destinatario_cidade text NOT NULL,
  destinatario_uf char(2) NOT NULL,
  origem_dados ds_transportes_wms.origem_dados_nf NOT NULL DEFAULT 'CONSULTA_SEFAZ',
  sessao_entrada_id uuid REFERENCES ds_transportes_wms.sessoes_conferencia(id) ON DELETE RESTRICT,
  sessao_saida_id uuid REFERENCES ds_transportes_wms.sessoes_conferencia(id) ON DELETE RESTRICT,
  quantidade_volumes_esperada integer NOT NULL DEFAULT 1 CHECK (quantidade_volumes_esperada >= 0),
  quantidade_volumes_conferida_entrada integer NOT NULL DEFAULT 0 CHECK (quantidade_volumes_conferida_entrada >= 0),
  quantidade_volumes_conferida_saida integer NOT NULL DEFAULT 0 CHECK (quantidade_volumes_conferida_saida >= 0),
  status ds_transportes_wms.status_nf NOT NULL DEFAULT 'AGUARDANDO_INICIO',
  divergencia_observacao text,
  recebido_adm_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  recebido_adm_em timestamptz,
  localizacao_armazem text,
  data_limite_entrega date,
  autorizada_envio_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  autorizada_envio_em timestamptz,
  enviada_em timestamptz,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_nf_status_ativo
  ON ds_transportes_wms.notas_fiscais (status, data_limite_entrega)
  WHERE ativo = true;

CREATE INDEX IF NOT EXISTS idx_nf_sessao_entrada
  ON ds_transportes_wms.notas_fiscais (sessao_entrada_id)
  WHERE sessao_entrada_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_nf_sessao_saida
  ON ds_transportes_wms.notas_fiscais (sessao_saida_id)
  WHERE sessao_saida_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_nf_destino_cidade_uf
  ON ds_transportes_wms.notas_fiscais (destinatario_uf, destinatario_cidade)
  WHERE ativo = true;

-- 5.5 Volumes da NF
CREATE TABLE IF NOT EXISTS ds_transportes_wms.volumes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nota_fiscal_id uuid NOT NULL REFERENCES ds_transportes_wms.notas_fiscais(id) ON DELETE RESTRICT,
  numero_sequencial integer NOT NULL CHECK (numero_sequencial >= 1),
  codigo_barras text NOT NULL UNIQUE,
  descricao_etiqueta text,
  conferido_entrada boolean NOT NULL DEFAULT false,
  conferido_entrada_em timestamptz,
  conferido_entrada_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferido_entrada_codigo text,
  conferido_saida boolean NOT NULL DEFAULT false,
  conferido_saida_em timestamptz,
  conferido_saida_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferido_saida_codigo text,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_volume_nf_seq UNIQUE (nota_fiscal_id, numero_sequencial)
);

CREATE INDEX IF NOT EXISTS idx_volumes_nf_id ON ds_transportes_wms.volumes (nota_fiscal_id);
CREATE INDEX IF NOT EXISTS idx_volumes_codigo_barras ON ds_transportes_wms.volumes (codigo_barras);

-- 5.6 Bipagens (Antifraude: UNIQUE por volume_id + tipo_operacao)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.bipagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sessao_id uuid NOT NULL REFERENCES ds_transportes_wms.sessoes_conferencia(id) ON DELETE RESTRICT,
  nota_fiscal_id uuid NOT NULL REFERENCES ds_transportes_wms.notas_fiscais(id) ON DELETE RESTRICT,
  volume_id uuid NOT NULL REFERENCES ds_transportes_wms.volumes(id) ON DELETE RESTRICT,
  codigo_barras_lido text NOT NULL,
  tipo_operacao ds_transportes_wms.tipo_operacao NOT NULL,
  conferente_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferente_nome_snapshot text NOT NULL,
  conferente_codigo_snapshot text NOT NULL,
  metodo_leitura text NOT NULL DEFAULT 'CAMERA' CHECK (metodo_leitura IN ('CAMERA', 'OCR_IMAGEM', 'TESTE_SIMULADO')),
  bipado_em timestamptz NOT NULL DEFAULT now(),
  estornado boolean NOT NULL DEFAULT false,
  -- Trava física antifraude contra duplicidade e concorrência simultânea
  CONSTRAINT uq_bipagem_volume_operacao UNIQUE (volume_id, tipo_operacao)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bipagens_volume_operacao_ativa
  ON ds_transportes_wms.bipagens (volume_id, tipo_operacao)
  WHERE estornado = false;

CREATE INDEX IF NOT EXISTS idx_bipagens_sessao_em
  ON ds_transportes_wms.bipagens (sessao_id, bipado_em DESC);

-- 5.7 Registro Permanente de Enviados (baixa automática de estoque com histórico íntegro)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.registros_enviados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nota_fiscal_id uuid NOT NULL UNIQUE REFERENCES ds_transportes_wms.notas_fiscais(id) ON DELETE RESTRICT,
  chave_acesso char(44) NOT NULL,
  numero_nf text NOT NULL,
  emitente_snapshot jsonb NOT NULL,
  destinatario_snapshot jsonb NOT NULL,
  cidade_uf_destino text NOT NULL,
  quantidade_volumes integer NOT NULL,
  motorista_entrada text NOT NULL,
  placa_entrada text NOT NULL,
  conferente_entrada_snapshot text NOT NULL,
  data_entrada timestamptz NOT NULL,
  localizacao_armazem text,
  data_armazenamento timestamptz,
  data_limite_entrega date,
  motorista_saida text NOT NULL,
  placa_saida text NOT NULL,
  conferente_saida_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferente_saida_snapshot text NOT NULL,
  autorizado_por_snapshot text NOT NULL,
  data_saida timestamptz NOT NULL DEFAULT now(),
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_enviados_data_saida
  ON ds_transportes_wms.registros_enviados (data_saida DESC);

CREATE INDEX IF NOT EXISTS idx_enviados_cidade_uf
  ON ds_transportes_wms.registros_enviados (cidade_uf_destino);

-- 5.8 Logs Imutáveis de Auditoria
CREATE TABLE IF NOT EXISTS ds_transportes_wms.auditoria_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria ds_transportes_wms.categoria_auditoria NOT NULL,
  acao text NOT NULL,
  tabela_afetada text,
  registro_id uuid,
  ator_id uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  ator_nome_snapshot text NOT NULL,
  ator_codigo_snapshot text,
  ator_perfil_snapshot text,
  detalhes text NOT NULL,
  dados_anteriores jsonb,
  dados_novos jsonb,
  ip_origem text,
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auditoria_categoria_data
  ON ds_transportes_wms.auditoria_logs (categoria, criado_em DESC);

-- 6. Funções Internas de Segurança e Contexto (Schema não exposto)

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.current_active_usuario()
RETURNS ds_transportes_wms.usuarios
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, pg_temp
AS $$
  SELECT u.*
  FROM ds_transportes_wms.usuarios u
  WHERE u.auth_user_id = (SELECT auth.uid())
    AND u.ativo = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND u.perfil IN ('ADMIN', 'AUTORIZADO_GESTAO')
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_session_member(p_sessao_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    JOIN ds_transportes_wms.sessoes_conferencia s ON s.id = p_sessao_id
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND (
        u.perfil IN ('ADMIN', 'AUTORIZADO_GESTAO')
        OR s.conferente_principal_id = u.id
        OR EXISTS (
          SELECT 1
          FROM ds_transportes_wms.sessoes_auxiliares a
          WHERE a.sessao_id = s.id
            AND a.usuario_id = u.id
            AND a.ativo = true
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.write_audit_log(
  p_categoria ds_transportes_wms.categoria_auditoria,
  p_acao text,
  p_tabela text,
  p_registro_id uuid,
  p_detalhes text,
  p_dados_anteriores jsonb DEFAULT NULL,
  p_dados_novos jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, pg_temp
AS $$
DECLARE
  v_ator ds_transportes_wms.usuarios;
BEGIN
  SELECT * INTO v_ator
  FROM ds_transportes_wms_internal.current_active_usuario();

  INSERT INTO ds_transportes_wms.auditoria_logs (
    categoria,
    acao,
    tabela_afetada,
    registro_id,
    ator_id,
    ator_nome_snapshot,
    ator_codigo_snapshot,
    ator_perfil_snapshot,
    detalhes,
    dados_anteriores,
    dados_novos
  ) VALUES (
    p_categoria,
    p_acao,
    p_tabela,
    p_registro_id,
    v_ator.id,
    COALESCE(v_ator.nome, 'SISTEMA / MIGRAÇÃO'),
    v_ator.codigo_pessoal,
    v_ator.perfil::text,
    p_detalhes,
    p_dados_anteriores,
    p_dados_novos
  );
END;
$$;

-- 7. Triggers de Integridade, Soft Delete, Código Pessoal e Auditoria Imutável

-- 7.1 Bloquear DELETE físico em tabelas operacionais e auditoria
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.prevent_physical_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ds_transportes_wms, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Exclusão física bloqueada na tabela %. Utilize exclusão lógica (ativo = false).', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.prevent_audit_tampering()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ds_transportes_wms, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Logs de auditoria são estritamente imutáveis (append-only).'
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_usuarios_no_delete
  BEFORE DELETE ON ds_transportes_wms.usuarios
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TRIGGER trg_sessoes_no_delete
  BEFORE DELETE ON ds_transportes_wms.sessoes_conferencia
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TRIGGER trg_notas_no_delete
  BEFORE DELETE ON ds_transportes_wms.notas_fiscais
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TRIGGER trg_volumes_no_delete
  BEFORE DELETE ON ds_transportes_wms.volumes
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TRIGGER trg_bipagens_no_delete
  BEFORE DELETE ON ds_transportes_wms.bipagens
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TRIGGER trg_enviados_no_delete
  BEFORE DELETE ON ds_transportes_wms.registros_enviados
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TRIGGER trg_auditoria_imutavel
  BEFORE UPDATE OR DELETE ON ds_transportes_wms.auditoria_logs
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_audit_tampering();

-- 7.2 Gerar código pessoal automático (CONF-XXXX) e atualizar timestamps
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.before_insert_usuario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_seq bigint;
BEGIN
  NEW.email := lower(trim(NEW.email));
  IF NEW.codigo_pessoal IS NULL OR trim(NEW.codigo_pessoal) = '' THEN
    v_seq := nextval('ds_transportes_wms_internal.seq_codigo_conferente');
    IF NEW.perfil = 'CONFERENTE' THEN
      NEW.codigo_pessoal := 'CONF-' || lpad(v_seq::text, 4, '0');
    ELSE
      NEW.codigo_pessoal := 'ADM-' || lpad(v_seq::text, 4, '0');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_usuarios_before_insert
  BEFORE INSERT ON ds_transportes_wms.usuarios
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.before_insert_usuario();

-- 7.3 Auditoria automática de contas (criação, edição, ativação/inativação)
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.audit_usuario_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM ds_transportes_wms_internal.write_audit_log(
      'USUARIOS',
      'CONTA_CRIADA',
      'usuarios',
      NEW.id,
      format('Conta criada para %s (%s) com código %s e perfil %s.', NEW.nome, NEW.email, NEW.codigo_pessoal, NEW.perfil),
      NULL,
      jsonb_build_object('nome', NEW.nome, 'email', NEW.email, 'perfil', NEW.perfil, 'codigo_pessoal', NEW.codigo_pessoal, 'ativo', NEW.ativo)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.ativo IS DISTINCT FROM NEW.ativo OR OLD.perfil IS DISTINCT FROM NEW.perfil OR OLD.nome IS DISTINCT FROM NEW.nome THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'USUARIOS',
        CASE
          WHEN OLD.ativo = true AND NEW.ativo = false THEN 'CONTA_INATIVADA'
          WHEN OLD.ativo = false AND NEW.ativo = true THEN 'CONTA_REATIVADA'
          ELSE 'CONTA_ALTERADA'
        END,
        'usuarios',
        NEW.id,
        format('Alteração cadastral em %s (%s).', NEW.nome, NEW.codigo_pessoal),
        jsonb_build_object('nome', OLD.nome, 'perfil', OLD.perfil, 'ativo', OLD.ativo),
        jsonb_build_object('nome', NEW.nome, 'perfil', NEW.perfil, 'ativo', NEW.ativo)
      );
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_usuarios_audit
  AFTER INSERT OR UPDATE ON ds_transportes_wms.usuarios
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.audit_usuario_changes();

-- 7.4 Auditoria automática de alterações de prazo de entrega
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.audit_nf_prazo_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
BEGIN
  NEW.atualizado_em := now();
  IF OLD.data_limite_entrega IS DISTINCT FROM NEW.data_limite_entrega THEN
    PERFORM ds_transportes_wms_internal.write_audit_log(
      'PRAZOS',
      CASE
        WHEN OLD.data_limite_entrega IS NULL THEN 'PRAZO_CADASTRADO'
        ELSE 'PRAZO_ALTERADO'
      END,
      'notas_fiscais',
      NEW.id,
      format('NF %s (%s): prazo alterado de %s para %s.', NEW.numero_nf, NEW.chave_acesso, COALESCE(OLD.data_limite_entrega::text, 'SEM PRAZO'), COALESCE(NEW.data_limite_entrega::text, 'SEM PRAZO')),
      jsonb_build_object('data_limite_entrega', OLD.data_limite_entrega, 'localizacao_armazem', OLD.localizacao_armazem),
      jsonb_build_object('data_limite_entrega', NEW.data_limite_entrega, 'localizacao_armazem', NEW.localizacao_armazem)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_nf_before_update_prazo
  BEFORE UPDATE ON ds_transportes_wms.notas_fiscais
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.audit_nf_prazo_changes();

-- 8. RPC Atômica Antifraude de Bipagem (Concorrência Segura)
CREATE OR REPLACE FUNCTION ds_transportes_wms.registrar_bipagem_atomica(
  p_sessao_id uuid,
  p_codigo_barras text,
  p_metodo_leitura text DEFAULT 'CAMERA'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_user ds_transportes_wms.usuarios;
  v_sessao ds_transportes_wms.sessoes_conferencia;
  v_volume ds_transportes_wms.volumes;
  v_nf ds_transportes_wms.notas_fiscais;
  v_codigo_limpo text := upper(trim(p_codigo_barras));
  v_conferidos integer;
  v_nf_completa boolean := false;
BEGIN
  -- 1. Validar usuário autenticado e ativo
  SELECT * INTO v_user FROM ds_transportes_wms_internal.current_active_usuario();
  IF v_user.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'message', 'Usuário inativo ou não autenticado.');
  END IF;

  -- 2. Validar sessão aberta e autorização do conferente/auxiliar
  SELECT * INTO v_sessao
  FROM ds_transportes_wms.sessoes_conferencia
  WHERE id = p_sessao_id AND ativo = true
  FOR UPDATE;

  IF v_sessao.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND', 'message', 'Sessão de conferência não encontrada.');
  END IF;

  IF NOT ds_transportes_wms_internal.is_session_member(p_sessao_id) THEN
    PERFORM ds_transportes_wms_internal.write_audit_log(
      'BIPAGEM_ANTIFRAUDE',
      'TENTATIVA_ACESSO_SESSAO_NAO_AUTORIZADA',
      'sessoes_conferencia',
      p_sessao_id,
      format('Tentativa de bipar na sessão %s sem vínculo de conferente/auxiliar.', v_sessao.codigo_sessao)
    );
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Você não faz parte desta conferência.');
  END IF;

  -- 3. Localizar volume e travar linha atomicamente (FOR UPDATE)
  SELECT v.* INTO v_volume
  FROM ds_transportes_wms.volumes v
  JOIN ds_transportes_wms.notas_fiscais nf ON nf.id = v.nota_fiscal_id
  WHERE v.codigo_barras = v_codigo_limpo
    AND v.ativo = true
    AND (
      (v_sessao.tipo_operacao = 'ENTRADA' AND nf.sessao_entrada_id = v_sessao.id)
      OR
      (v_sessao.tipo_operacao = 'SAIDA' AND nf.sessao_saida_id = v_sessao.id AND nf.status = 'AUTORIZADA_PARA_ENVIO')
    )
  FOR UPDATE OF v;

  IF v_volume.id IS NULL THEN
    PERFORM ds_transportes_wms_internal.write_audit_log(
      'BIPAGEM_ANTIFRAUDE',
      'TENTATIVA_BIP_INVALIDO',
      'bipagens',
      p_sessao_id,
      format('Código %s não pertence às NFs abertas na sessão %s (%s).', v_codigo_limpo, v_sessao.codigo_sessao, v_sessao.tipo_operacao),
      NULL,
      jsonb_build_object('codigo_barras', v_codigo_limpo, 'sessao', v_sessao.codigo_sessao)
    );
    RETURN jsonb_build_object('ok', false, 'code', 'VOLUME_NOT_IN_SESSION', 'message', 'Etiqueta não pertence às NFs desta conferência.');
  END IF;

  SELECT * INTO v_nf
  FROM ds_transportes_wms.notas_fiscais
  WHERE id = v_volume.nota_fiscal_id
  FOR UPDATE;

  -- 4. Inserir registro na tabela com trava UNIQUE (volume_id, tipo_operacao)
  BEGIN
    INSERT INTO ds_transportes_wms.bipagens (
      sessao_id,
      nota_fiscal_id,
      volume_id,
      codigo_barras_lido,
      tipo_operacao,
      conferente_id,
      conferente_nome_snapshot,
      conferente_codigo_snapshot,
      metodo_leitura
    ) VALUES (
      v_sessao.id,
      v_nf.id,
      v_volume.id,
      v_codigo_limpo,
      v_sessao.tipo_operacao,
      v_user.id,
      v_user.nome,
      COALESCE(v_user.codigo_pessoal, 'ADM'),
      p_metodo_leitura
    );
  EXCEPTION
    WHEN unique_violation THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'BIPAGEM_ANTIFRAUDE',
        'TENTATIVA_BIP_DUPLICADO',
        'bipagens',
        v_volume.id,
        format('Bipagem duplicada bloqueada: volume %s da NF %s já conferido em %s.', v_codigo_limpo, v_nf.numero_nf, v_sessao.tipo_operacao),
        NULL,
        jsonb_build_object('codigo_barras', v_codigo_limpo, 'nf', v_nf.numero_nf, 'operacao', v_sessao.tipo_operacao)
      );
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'DUPLICATE_SCAN',
        'message', format('ALERTA ANTIFRAUDE: Volume %s (NF %s) já foi bipado nesta operação!', v_codigo_limpo, v_nf.numero_nf)
      );
  END;

  -- 5. Atualizar progresso da NF e Volume
  IF v_sessao.tipo_operacao = 'ENTRADA' THEN
    UPDATE ds_transportes_wms.volumes
    SET conferido_entrada = true,
        conferido_entrada_em = now(),
        conferido_entrada_por = v_user.id,
        conferido_entrada_codigo = COALESCE(v_user.codigo_pessoal, 'ADM')
    WHERE id = v_volume.id;

    SELECT count(*)::int INTO v_conferidos
    FROM ds_transportes_wms.volumes
    WHERE nota_fiscal_id = v_nf.id AND conferido_entrada = true;

    v_nf_completa := (v_nf.quantidade_volumes_esperada > 0 AND v_conferidos >= v_nf.quantidade_volumes_esperada);

    UPDATE ds_transportes_wms.notas_fiscais
    SET quantidade_volumes_conferida_entrada = v_conferidos,
        status = CASE WHEN v_nf_completa THEN 'CONFERIDA' ELSE 'EM_CONFERENCIA' END
    WHERE id = v_nf.id;
  ELSE
    UPDATE ds_transportes_wms.volumes
    SET conferido_saida = true,
        conferido_saida_em = now(),
        conferido_saida_por = v_user.id,
        conferido_saida_codigo = COALESCE(v_user.codigo_pessoal, 'ADM')
    WHERE id = v_volume.id;

    SELECT count(*)::int INTO v_conferidos
    FROM ds_transportes_wms.volumes
    WHERE nota_fiscal_id = v_nf.id AND conferido_saida = true;

    v_nf_completa := (v_nf.quantidade_volumes_esperada > 0 AND v_conferidos >= v_nf.quantidade_volumes_esperada);

    IF v_nf_completa THEN
      UPDATE ds_transportes_wms.notas_fiscais
      SET quantidade_volumes_conferida_saida = v_conferidos,
          status = 'ENVIADA',
          enviada_em = now()
      WHERE id = v_nf.id;

      -- Baixa automática e registro permanente em registros_enviados
      INSERT INTO ds_transportes_wms.registros_enviados (
        nota_fiscal_id, chave_acesso, numero_nf, emitente_snapshot, destinatario_snapshot,
        cidade_uf_destino, quantidade_volumes, motorista_entrada, placa_entrada,
        conferente_entrada_snapshot, data_entrada, localizacao_armazem,
        data_armazenamento, data_limite_entrega, motorista_saida, placa_saida,
        conferente_saida_id, conferente_saida_snapshot, autorizado_por_snapshot, data_saida
      )
      SELECT
        v_nf.id,
        v_nf.chave_acesso,
        v_nf.numero_nf,
        jsonb_build_object('razao_social', v_nf.emitente_razao_social, 'nome_fantasia', v_nf.emitente_nome_fantasia, 'cnpj', v_nf.emitente_cnpj),
        jsonb_build_object('nome', v_nf.destinatario_nome, 'documento', v_nf.destinatario_documento, 'cidade', v_nf.destinatario_cidade, 'uf', v_nf.destinatario_uf),
        v_nf.destinatario_cidade || '/' || v_nf.destinatario_uf,
        v_conferidos,
        COALESCE(se.motorista_nome, '-'),
        COALESCE(se.placa_veiculo, '-'),
        COALESCE(se.conferente_principal_nome || ' (' || se.conferente_principal_codigo || ')', '-'),
        COALESCE(se.data_hora_inicio, v_nf.criado_em),
        v_nf.localizacao_armazem,
        v_nf.recebido_adm_em,
        v_nf.data_limite_entrega,
        v_sessao.motorista_nome,
        v_sessao.placa_veiculo,
        v_user.id,
        v_user.nome || ' (' || COALESCE(v_user.codigo_pessoal, 'ADM') || ')',
        COALESCE((SELECT u.nome FROM ds_transportes_wms.usuarios u WHERE u.id = v_nf.autorizada_envio_por), 'Escritório'),
        now()
      FROM ds_transportes_wms.notas_fiscais nf_ref
      LEFT JOIN ds_transportes_wms.sessoes_conferencia se ON se.id = nf_ref.sessao_entrada_id
      WHERE nf_ref.id = v_nf.id
      ON CONFLICT (nota_fiscal_id) DO NOTHING;

      -- Encerra sessão de saída automaticamente se todas as NFs dela foram enviadas
      IF NOT EXISTS (
        SELECT 1
        FROM ds_transportes_wms.notas_fiscais
        WHERE sessao_saida_id = v_sessao.id
          AND status <> 'ENVIADA'
      ) THEN
        UPDATE ds_transportes_wms.sessoes_conferencia
        SET status = 'FINALIZADA',
            data_hora_fim = now()
        WHERE id = v_sessao.id;
      END IF;
    ELSE
      UPDATE ds_transportes_wms.notas_fiscais
      SET quantidade_volumes_conferida_saida = v_conferidos
      WHERE id = v_nf.id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'nf_id', v_nf.id,
    'numero_nf', v_nf.numero_nf,
    'volume_seq', v_volume.numero_sequencial,
    'conferidos', v_conferidos,
    'esperados', v_nf.quantidade_volumes_esperada,
    'nf_completa', v_nf_completa,
    'conferente', v_user.nome,
    'codigo_pessoal', v_user.codigo_pessoal
  );
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.registrar_bipagem_atomica(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_bipagem_atomica(uuid, text, text) TO authenticated;

-- 8.1 RPC para vincular auxiliar sem expor listagem completa de usuários ao conferente
CREATE OR REPLACE FUNCTION ds_transportes_wms.vincular_auxiliar_sessao(
  p_sessao_id uuid,
  p_identificador text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_actor ds_transportes_wms.usuarios;
  v_target ds_transportes_wms.usuarios;
  v_clean text := upper(trim(p_identificador));
BEGIN
  SELECT * INTO v_actor FROM ds_transportes_wms_internal.current_active_usuario();
  IF v_actor.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Usuário inativo ou não autenticado.');
  END IF;

  IF NOT ds_transportes_wms_internal.is_session_member(p_sessao_id) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Apenas participantes da sessão podem adicionar auxiliares.');
  END IF;

  SELECT * INTO v_target
  FROM ds_transportes_wms.usuarios
  WHERE ativo = true
    AND (upper(codigo_pessoal) = v_clean OR lower(email) = lower(trim(p_identificador)))
  LIMIT 1;

  IF v_target.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Código pessoal ou login não encontrado ou usuário inativo.');
  END IF;

  INSERT INTO ds_transportes_wms.sessoes_auxiliares (
    sessao_id, usuario_id, nome_snapshot, codigo_pessoal_snapshot, adicionado_por
  ) VALUES (
    p_sessao_id, v_target.id, v_target.nome, COALESCE(v_target.codigo_pessoal, 'ADM'), v_actor.id
  )
  ON CONFLICT (sessao_id, usuario_id) DO NOTHING;

  PERFORM ds_transportes_wms_internal.write_audit_log(
    'OPERACAO',
    'AUXILIAR_VINCULADO',
    'sessoes_auxiliares',
    p_sessao_id,
    format('Auxiliar %s (%s) vinculado à sessão.', v_target.nome, COALESCE(v_target.codigo_pessoal, 'ADM'))
  );

  RETURN jsonb_build_object(
    'ok', true,
    'usuario_id', v_target.id,
    'nome', v_target.nome,
    'codigo_pessoal', v_target.codigo_pessoal
  );
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.vincular_auxiliar_sessao(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.vincular_auxiliar_sessao(uuid, text) TO authenticated;

-- 8.2 RPC de encerramento com confirmação explícita de divergência
CREATE OR REPLACE FUNCTION ds_transportes_wms.finalizar_sessao_conferencia(
  p_sessao_id uuid,
  p_confirmar_divergencia boolean DEFAULT false,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_actor ds_transportes_wms.usuarios;
  v_sessao ds_transportes_wms.sessoes_conferencia;
  v_faltantes integer;
BEGIN
  SELECT * INTO v_actor FROM ds_transportes_wms_internal.current_active_usuario();
  IF v_actor.id IS NULL OR NOT ds_transportes_wms_internal.is_session_member(p_sessao_id) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sem permissão para encerrar esta sessão.');
  END IF;

  SELECT * INTO v_sessao FROM ds_transportes_wms.sessoes_conferencia WHERE id = p_sessao_id FOR UPDATE;

  SELECT count(*)::int INTO v_faltantes
  FROM ds_transportes_wms.notas_fiscais
  WHERE sessao_entrada_id = p_sessao_id
    AND quantidade_volumes_conferida_entrada < quantidade_volumes_esperada;

  IF v_faltantes > 0 AND NOT p_confirmar_divergencia THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'DIVERGENCE_CONFIRMATION_REQUIRED',
      'faltantes', v_faltantes,
      'message', 'Existem NFs com volumes faltantes. Confirme explicitamente a divergência para encerrar.'
    );
  END IF;

  IF v_faltantes > 0 THEN
    UPDATE ds_transportes_wms.notas_fiscais
    SET status = 'DIVERGENTE',
        divergencia_observacao = COALESCE(NULLIF(trim(p_observacao), ''), 'Falta de volume confirmada no encerramento da descarga.')
    WHERE sessao_entrada_id = p_sessao_id
      AND quantidade_volumes_conferida_entrada < quantidade_volumes_esperada;

    UPDATE ds_transportes_wms.sessoes_conferencia
    SET status = 'FINALIZADA_COM_DIVERGENCIA',
        data_hora_fim = now(),
        observacoes_divergencia = p_observacao,
        divergencia_confirmada_por = v_actor.id,
        divergencia_confirmada_em = now()
    WHERE id = p_sessao_id;

    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'SESSAO_FINALIZADA_COM_DIVERGENCIA',
      'sessoes_conferencia',
      p_sessao_id,
      format('Sessão %s encerrada com divergência confirmada por %s (%s). Obs: %s', v_sessao.codigo_sessao, v_actor.nome, v_actor.codigo_pessoal, COALESCE(p_observacao, '-'))
    );
  ELSE
    UPDATE ds_transportes_wms.sessoes_conferencia
    SET status = 'FINALIZADA',
        data_hora_fim = now()
    WHERE id = p_sessao_id;

    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'SESSAO_FINALIZADA_CONFERIDA',
      'sessoes_conferencia',
      p_sessao_id,
      format('Sessão %s finalizada 100%% conferida.', v_sessao.codigo_sessao)
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'divergente', v_faltantes > 0);
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.finalizar_sessao_conferencia(uuid, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.finalizar_sessao_conferencia(uuid, boolean, text) TO authenticated;

-- 9. View segura (security_invoker = true) para Alertas de Prazo no Estoque Ativo
CREATE OR REPLACE VIEW ds_transportes_wms.v_estoque_alertas_prazo
WITH (security_invoker = true) AS
SELECT
  nf.*,
  CASE
    WHEN nf.data_limite_entrega IS NULL THEN NULL
    ELSE (nf.data_limite_entrega - CURRENT_DATE)
  END AS dias_restantes,
  CASE
    WHEN nf.data_limite_entrega IS NULL THEN 'SEM_PRAZO'
    WHEN (nf.data_limite_entrega - CURRENT_DATE) < 7 THEN 'VERMELHO'
    WHEN (nf.data_limite_entrega - CURRENT_DATE) <= 15 THEN 'AMARELO'
    ELSE 'VERDE'
  END AS cor_prazo
FROM ds_transportes_wms.notas_fiscais nf
WHERE nf.ativo = true
  AND nf.status IN ('CONFERIDA', 'DIVERGENTE', 'ARMAZENADA', 'AUTORIZADA_PARA_ENVIO');

-- 10. Row Level Security (RLS) em TODAS as tabelas
ALTER TABLE ds_transportes_wms.usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.sessoes_conferencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.sessoes_auxiliares ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.notas_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.volumes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.bipagens ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.registros_enviados ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.auditoria_logs ENABLE ROW LEVEL SECURITY;

-- 10.1 Políticas: usuarios
CREATE POLICY "usuarios_select_self_or_admin"
  ON ds_transportes_wms.usuarios
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR (auth_user_id = (SELECT auth.uid()) AND ativo = true)
  );

CREATE POLICY "usuarios_insert_admin_only"
  ON ds_transportes_wms.usuarios
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());

CREATE POLICY "usuarios_update_admin_only"
  ON ds_transportes_wms.usuarios
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin())
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());

-- 10.2 Políticas: sessoes_conferencia
CREATE POLICY "sessoes_select_active_users"
  ON ds_transportes_wms.sessoes_conferencia
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND (
      ds_transportes_wms_internal.is_active_admin()
      OR ds_transportes_wms_internal.is_session_member(id)
    )
  );

CREATE POLICY "sessoes_insert_active_users"
  ON ds_transportes_wms.sessoes_conferencia
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_active_user()
    AND conferente_principal_id = (ds_transportes_wms_internal.current_active_usuario()).id
  );

CREATE POLICY "sessoes_update_member_or_admin"
  ON ds_transportes_wms.sessoes_conferencia
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_session_member(id))
  WITH CHECK (ds_transportes_wms_internal.is_session_member(id));

-- 10.3 Políticas: sessoes_auxiliares
CREATE POLICY "auxiliares_select_member_or_admin"
  ON ds_transportes_wms.sessoes_auxiliares
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_session_member(sessao_id));

CREATE POLICY "auxiliares_insert_member_or_admin"
  ON ds_transportes_wms.sessoes_auxiliares
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_session_member(sessao_id));

-- 10.4 Políticas: notas_fiscais
-- Conferente NÃO vê histórico geral de enviados nem NFs administrativas que não estejam em conferência dele ou autorizadas para saída
CREATE POLICY "nf_select_scoped"
  ON ds_transportes_wms.notas_fiscais
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND (
      ds_transportes_wms_internal.is_active_admin()
      OR (
        ds_transportes_wms_internal.is_active_user()
        AND (
          status = 'AUTORIZADA_PARA_ENVIO'
          OR (sessao_entrada_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(sessao_entrada_id))
          OR (sessao_saida_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(sessao_saida_id))
        )
      )
    )
  );

CREATE POLICY "nf_insert_active_user"
  ON ds_transportes_wms.notas_fiscais
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_active_user());

CREATE POLICY "nf_update_scoped"
  ON ds_transportes_wms.notas_fiscais
  FOR UPDATE
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR (sessao_entrada_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(sessao_entrada_id))
    OR (sessao_saida_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(sessao_saida_id))
  )
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR (sessao_entrada_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(sessao_entrada_id))
    OR (sessao_saida_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(sessao_saida_id))
  );

-- 10.5 Políticas: volumes
CREATE POLICY "volumes_select_scoped"
  ON ds_transportes_wms.volumes
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND EXISTS (
      SELECT 1 FROM ds_transportes_wms.notas_fiscais nf
      WHERE nf.id = nota_fiscal_id
    )
  );

CREATE POLICY "volumes_insert_active_user"
  ON ds_transportes_wms.volumes
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_active_user());

CREATE POLICY "volumes_update_admin_only"
  ON ds_transportes_wms.volumes
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin())
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());

-- 10.6 Políticas: bipagens (inserção preferencial pela RPC atômica)
CREATE POLICY "bipagens_select_member_or_admin"
  ON ds_transportes_wms.bipagens
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_session_member(sessao_id));

-- 10.7 Políticas: registros_enviados (RESTRITO A ADMIN / AUTORIZADO_GESTAO)
CREATE POLICY "enviados_select_admin_only"
  ON ds_transportes_wms.registros_enviados
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin());

-- 10.8 Políticas: auditoria_logs (RESTRITO A ADMIN / AUTORIZADO_GESTAO)
CREATE POLICY "auditoria_select_admin_only"
  ON ds_transportes_wms.auditoria_logs
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin());

-- 11. Permissões explícitas de tabela (Data API) para authenticated
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA ds_transportes_wms TO authenticated;
GRANT SELECT ON ds_transportes_wms.v_estoque_alertas_prazo TO authenticated;

-- 12. Habilitar Realtime nas tabelas operacionais ao vivo
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.sessoes_conferencia;
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.notas_fiscais;
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.volumes;
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.bipagens;
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.auditoria_logs;
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

COMMIT;
