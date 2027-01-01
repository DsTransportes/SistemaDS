-- ==============================================================================
-- Migration 0010: AppSec Hardening — RBAC (ADM/ESCRITORIO/CONFERENTE),
-- Trigger Auth Sync, Blindagem RLS (Zero anon/public) e Append-Only audit_logs
-- ==============================================================================
-- Aditiva e idempotente (ZERO DROP destrutivo).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Colunas RBAC (`role` e `created_at`) em `ds_transportes_wms.usuarios`
-- ------------------------------------------------------------------------------
ALTER TABLE ds_transportes_wms.usuarios
  ADD COLUMN IF NOT EXISTS role text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz;

UPDATE ds_transportes_wms.usuarios
SET
  role = CASE
    WHEN is_master_admin = true OR perfil = 'ADMIN' THEN 'ADM'
    WHEN perfil = 'AUTORIZADO_GESTAO' THEN 'ESCRITORIO'
    ELSE 'CONFERENTE'
  END,
  created_at = COALESCE(created_at, criado_em, now())
WHERE role IS NULL OR created_at IS NULL;

ALTER TABLE ds_transportes_wms.usuarios
  ALTER COLUMN role SET DEFAULT 'CONFERENTE',
  ALTER COLUMN role SET NOT NULL,
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'ds_transportes_wms.usuarios'::regclass
      AND c.conname = 'chk_usuarios_role_rbac'
  ) THEN
    ALTER TABLE ds_transportes_wms.usuarios
      ADD CONSTRAINT chk_usuarios_role_rbac
      CHECK (role IN ('ADM', 'ESCRITORIO', 'CONFERENTE'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_usuarios_role_ativo
  ON ds_transportes_wms.usuarios (role, ativo)
  WHERE excluido = false;

-- ------------------------------------------------------------------------------
-- 2. Tabela append-only `ds_transportes_wms.audit_logs`
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ds_transportes_wms.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ator_id uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  acao text NOT NULL CHECK (char_length(trim(acao)) >= 2),
  alvo_tipo text NOT NULL CHECK (char_length(trim(alvo_tipo)) >= 2),
  alvo_id uuid,
  detalhes_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_origem text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at_desc
  ON ds_transportes_wms.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_acao_created_at
  ON ds_transportes_wms.audit_logs (acao, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ator_created_at
  ON ds_transportes_wms.audit_logs (ator_id, created_at DESC)
  WHERE ator_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON ds_transportes_wms.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON ds_transportes_wms.audit_logs
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_audit_tampering();

-- ------------------------------------------------------------------------------
-- 3. Funções auxiliares de RBAC estritamente baseadas em banco/sessão
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.perfil_to_role(
  p_perfil ds_transportes_wms.perfil_usuario
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT CASE p_perfil::text
    WHEN 'ADMIN' THEN 'ADM'
    WHEN 'AUTORIZADO_GESTAO' THEN 'ESCRITORIO'
    ELSE 'CONFERENTE'
  END;
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.role_to_perfil(
  p_role text
)
RETURNS ds_transportes_wms.perfil_usuario
LANGUAGE sql
IMMUTABLE
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT CASE upper(trim(COALESCE(p_role, 'CONFERENTE')))
    WHEN 'ADM' THEN 'ADMIN'::ds_transportes_wms.perfil_usuario
    WHEN 'ADMIN' THEN 'ADMIN'::ds_transportes_wms.perfil_usuario
    WHEN 'ESCRITORIO' THEN 'AUTORIZADO_GESTAO'::ds_transportes_wms.perfil_usuario
    WHEN 'AUTORIZADO_GESTAO' THEN 'AUTORIZADO_GESTAO'::ds_transportes_wms.perfil_usuario
    ELSE 'CONFERENTE'::ds_transportes_wms.perfil_usuario
  END;
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.current_active_usuario()
RETURNS ds_transportes_wms.usuarios
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT u.*
  FROM ds_transportes_wms.usuarios u
  WHERE u.auth_user_id = (SELECT auth.uid())
    AND u.ativo = true
    AND u.excluido = false
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND u.excluido = false
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_role_adm()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND u.excluido = false
      AND (u.role = 'ADM' OR u.perfil = 'ADMIN')
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_role_escritorio_or_adm()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND u.excluido = false
      AND (u.role IN ('ADM', 'ESCRITORIO') OR u.perfil IN ('ADMIN', 'AUTORIZADO_GESTAO'))
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_master_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT ds_transportes_wms_internal.is_role_adm();
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT ds_transportes_wms_internal.is_role_escritorio_or_adm();
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.has_permission(p_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND u.excluido = false
      AND (
        u.role = 'ADM'
        OR u.perfil = 'ADMIN'
        OR (
          u.role = 'ESCRITORIO'
          AND p_perm <> 'criar_acessos_conferente'
          AND COALESCE((u.permissoes ->> p_perm)::boolean, false) = true
        )
        OR (
          u.role = 'CONFERENTE'
          AND p_perm IN ('conferencia_entrada', 'conferencia_saida')
          AND COALESCE((u.permissoes ->> p_perm)::boolean, false) = true
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_session_member(p_sessao_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.usuarios u
    JOIN ds_transportes_wms.sessoes_conferencia s ON s.id = p_sessao_id
    WHERE u.auth_user_id = (SELECT auth.uid())
      AND u.ativo = true
      AND u.excluido = false
      AND (
        u.role IN ('ADM', 'ESCRITORIO')
        OR u.perfil IN ('ADMIN', 'AUTORIZADO_GESTAO')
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

-- ------------------------------------------------------------------------------
-- 4. Escrita dupla segura de auditoria (`auditoria_logs` + `audit_logs`)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.extract_request_ip()
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_headers_raw text;
  v_headers jsonb;
  v_ip text;
BEGIN
  v_headers_raw := NULLIF(trim(COALESCE(current_setting('request.headers', true), '')), '');
  IF v_headers_raw IS NULL OR left(v_headers_raw, 1) <> '{' THEN
    RETURN NULL;
  END IF;
  v_headers := v_headers_raw::jsonb;
  v_ip := NULLIF(trim(split_part(COALESCE(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
  IF v_ip IS NULL THEN
    v_ip := NULLIF(trim(COALESCE(v_headers ->> 'x-real-ip', '')), '');
  END IF;
  RETURN left(v_ip, 80);
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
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
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_ator ds_transportes_wms.usuarios;
  v_ip text;
BEGIN
  SELECT * INTO v_ator
  FROM ds_transportes_wms_internal.current_active_usuario();

  v_ip := ds_transportes_wms_internal.extract_request_ip();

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
    dados_novos,
    ip_origem
  ) VALUES (
    p_categoria,
    p_acao,
    p_tabela,
    p_registro_id,
    v_ator.id,
    COALESCE(v_ator.nome, 'SISTEMA / SERVIDOR'),
    v_ator.codigo_pessoal,
    COALESCE(v_ator.role, v_ator.perfil::text),
    p_detalhes,
    p_dados_anteriores,
    p_dados_novos,
    v_ip
  );

  INSERT INTO ds_transportes_wms.audit_logs (
    ator_id,
    acao,
    alvo_tipo,
    alvo_id,
    detalhes_json,
    ip_origem,
    created_at
  ) VALUES (
    v_ator.id,
    p_acao,
    COALESCE(NULLIF(trim(p_tabela), ''), 'sistema'),
    p_registro_id,
    jsonb_strip_nulls(
      jsonb_build_object(
        'categoria', p_categoria::text,
        'detalhes', p_detalhes,
        'antes', p_dados_anteriores,
        'depois', p_dados_novos,
        'ator_codigo', v_ator.codigo_pessoal,
        'ator_role', COALESCE(v_ator.role, v_ator.perfil::text)
      )
    ),
    v_ip,
    now()
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Triggers de sincronização `usuarios` (`role` <-> `perfil`) e `auth.users`
-- ------------------------------------------------------------------------------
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
  NEW.created_at := COALESCE(NEW.created_at, NEW.criado_em, now());
  NEW.criado_em := NEW.created_at;

  IF NEW.role IS NOT NULL AND trim(NEW.role) <> '' THEN
    NEW.role := upper(trim(NEW.role));
    IF NEW.role NOT IN ('ADM', 'ESCRITORIO', 'CONFERENTE') THEN
      NEW.role := ds_transportes_wms_internal.perfil_to_role(NEW.perfil);
    END IF;
    NEW.perfil := ds_transportes_wms_internal.role_to_perfil(NEW.role);
  ELSE
    NEW.role := ds_transportes_wms_internal.perfil_to_role(NEW.perfil);
  END IF;

  IF auth.uid() IS NOT NULL AND NOT ds_transportes_wms_internal.is_role_adm() THEN
    RAISE EXCEPTION 'Somente usuários com papel ADM podem criar contas.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.codigo_pessoal IS NULL OR trim(NEW.codigo_pessoal) = '' THEN
    v_seq := nextval('ds_transportes_wms_internal.seq_codigo_conferente');
    IF NEW.role = 'CONFERENTE' THEN
      NEW.codigo_pessoal := 'CONF-' || lpad(v_seq::text, 4, '0');
    ELSE
      NEW.codigo_pessoal := 'ADM-' || lpad(v_seq::text, 4, '0');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.protect_master_and_delegation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_remaining_adm integer;
BEGIN
  -- Sincroniza bidirecionalmente role <-> perfil mantendo compatibilidade
  IF NEW.role IS DISTINCT FROM OLD.role AND NEW.perfil IS NOT DISTINCT FROM OLD.perfil THEN
    NEW.role := upper(trim(COALESCE(NEW.role, 'CONFERENTE')));
    NEW.perfil := ds_transportes_wms_internal.role_to_perfil(NEW.role);
  ELSIF NEW.perfil IS DISTINCT FROM OLD.perfil AND NEW.role IS NOT DISTINCT FROM OLD.role THEN
    NEW.role := ds_transportes_wms_internal.perfil_to_role(NEW.perfil);
  ELSE
    NEW.role := COALESCE(NULLIF(upper(trim(NEW.role)), ''), ds_transportes_wms_internal.perfil_to_role(NEW.perfil));
    NEW.perfil := ds_transportes_wms_internal.role_to_perfil(NEW.role);
  END IF;

  IF OLD.is_master_admin = true THEN
    IF NEW.ativo = false OR NEW.excluido = true OR NEW.is_master_admin = false OR NEW.role <> 'ADM' THEN
      RAISE EXCEPTION 'Conta ADM principal protegida não pode ser inativada ou rebaixada.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Impede deixar o sistema sem nenhum ADM ativo
  IF (OLD.role = 'ADM') AND (NEW.role <> 'ADM' OR NEW.ativo = false OR NEW.excluido = true) THEN
    SELECT count(*)::int INTO v_remaining_adm
    FROM ds_transportes_wms.usuarios u
    WHERE u.id <> OLD.id
      AND u.ativo = true
      AND u.excluido = false
      AND u.role = 'ADM';

    IF COALESCE(v_remaining_adm, 0) = 0 THEN
      RAISE EXCEPTION 'Não é possível remover ou inativar o último ADM ativo do sistema.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF auth.uid() IS NOT NULL AND NOT ds_transportes_wms_internal.is_role_adm() THEN
    RAISE EXCEPTION 'Somente usuários com papel ADM podem alterar usuários ou papéis.'
      USING ERRCODE = '42501';
  END IF;

  NEW.atualizado_em := now();
  RETURN NEW;
END;
$$;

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
      format('Conta criada para %s com código %s e papel %s.', NEW.nome, NEW.codigo_pessoal, NEW.role),
      NULL,
      jsonb_build_object(
        'nome', NEW.nome,
        'role', NEW.role,
        'perfil', NEW.perfil,
        'codigo_pessoal', NEW.codigo_pessoal,
        'ativo', NEW.ativo
      )
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.ativo IS DISTINCT FROM NEW.ativo
       OR OLD.role IS DISTINCT FROM NEW.role
       OR OLD.perfil IS DISTINCT FROM NEW.perfil
       OR OLD.nome IS DISTINCT FROM NEW.nome
       OR OLD.permissoes IS DISTINCT FROM NEW.permissoes THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'USUARIOS',
        CASE
          WHEN OLD.ativo = true AND NEW.ativo = false THEN 'CONTA_INATIVADA'
          WHEN OLD.ativo = false AND NEW.ativo = true THEN 'CONTA_REATIVADA'
          WHEN OLD.role IS DISTINCT FROM NEW.role OR OLD.perfil IS DISTINCT FROM NEW.perfil THEN 'PAPEL_ALTERADO'
          WHEN OLD.permissoes IS DISTINCT FROM NEW.permissoes AND OLD.nome = NEW.nome THEN 'PERMISSOES_ALTERADAS'
          ELSE 'CONTA_ALTERADA'
        END,
        'usuarios',
        NEW.id,
        format('Alteração cadastral/papel em %s (%s): papel %s -> %s, ativo %s -> %s.', NEW.nome, NEW.codigo_pessoal, OLD.role, NEW.role, OLD.ativo, NEW.ativo),
        jsonb_build_object('nome', OLD.nome, 'role', OLD.role, 'perfil', OLD.perfil, 'ativo', OLD.ativo),
        jsonb_build_object('nome', NEW.nome, 'role', NEW.role, 'perfil', NEW.perfil, 'ativo', NEW.ativo)
      );
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

-- Trigger automática em auth.users para sincronizar novos usuários no schema WMS
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.handle_auth_user_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_email text;
  v_nome text;
  v_app_role text;
  v_role text;
  v_perfil ds_transportes_wms.perfil_usuario;
BEGIN
  IF NEW.email IS NULL OR trim(NEW.email) = '' THEN
    RETURN NEW;
  END IF;

  v_email := lower(trim(NEW.email));
  v_nome := COALESCE(
    NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'nome', '')), ''),
    NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'name', '')), ''),
    NULLIF(trim(split_part(v_email, '@', 1)), ''),
    'Usuário WMS'
  );
  IF char_length(v_nome) < 2 THEN
    v_nome := v_nome || ' WMS';
  END IF;

  -- Papel autorizado vem EXCLUSIVAMENTE de raw_app_meta_data (nunca de user_meta_data editável pelo cliente)
  v_app_role := upper(trim(COALESCE(
    NEW.raw_app_meta_data ->> 'role',
    NEW.raw_app_meta_data ->> 'perfil',
    'CONFERENTE'
  )));
  v_role := CASE
    WHEN v_app_role IN ('ADM', 'ADMIN') THEN 'ADM'
    WHEN v_app_role IN ('ESCRITORIO', 'AUTORIZADO_GESTAO') THEN 'ESCRITORIO'
    ELSE 'CONFERENTE'
  END;
  v_perfil := ds_transportes_wms_internal.role_to_perfil(v_role);

  UPDATE ds_transportes_wms.usuarios u
  SET auth_user_id = NEW.id,
      atualizado_em = now()
  WHERE lower(u.email) = v_email
    AND u.auth_user_id IS NULL
    AND u.excluido = false;

  IF NOT FOUND THEN
    INSERT INTO ds_transportes_wms.usuarios (
      auth_user_id,
      nome,
      email,
      perfil,
      role,
      ativo,
      criado_em,
      created_at
    ) VALUES (
      NEW.id,
      v_nome,
      v_email,
      v_perfil,
      v_role,
      true,
      COALESCE(NEW.created_at, now()),
      COALESCE(NEW.created_at, now())
    )
    ON CONFLICT (auth_user_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auth_users_sync_wms_usuario ON auth.users;
CREATE TRIGGER trg_auth_users_sync_wms_usuario
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.handle_auth_user_created();

-- ------------------------------------------------------------------------------
-- 6. RPCs sensíveis: SECURITY DEFINER + search_path fixo + auth.uid() + ativo=true
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ds_transportes_wms.registrar_saida_e6(
  p_codigo_item text,
  p_rota_id uuid DEFAULT NULL,
  p_cidade_uf text DEFAULT NULL,
  p_motorista_id uuid DEFAULT NULL,
  p_conferente_id uuid DEFAULT NULL,
  p_carga_veiculo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_auth_uid uuid;
  v_claims_raw text := trim(COALESCE(current_setting('request.jwt.claims', true), ''));
  v_jwt_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    CASE
      WHEN left(v_claims_raw, 1) = '{' THEN NULLIF(v_claims_raw::jsonb ->> 'role', '')
      ELSE NULL
    END,
    ''
  );
  v_caller ds_transportes_wms.usuarios;
  v_conferente ds_transportes_wms.usuarios;
  v_conferente_id uuid;
  v_rota ds_transportes_wms.rotas;
  v_motorista ds_transportes_wms.motoristas;
  v_cidade_uf text := trim(COALESCE(p_cidade_uf, ''));
  v_carga_veiculo text := upper(trim(COALESCE(p_carga_veiculo, '')));

  v_code_raw text := upper(trim(regexp_replace(COALESCE(p_codigo_item, ''), '[[:cntrl:]]+', '', 'g')));
  v_code_norm text := ds_transportes_wms_internal.normalize_wms_code(v_code_raw);

  v_entrada ds_transportes_wms.entradas_estoque;
  v_saldo_restante integer;
  v_mov_id uuid;
  v_has_any_entry boolean := false;
  v_motivo text;
  v_excecao_id uuid;
BEGIN
  v_auth_uid := (SELECT auth.uid());

  IF v_auth_uid IS NOT NULL THEN
    SELECT * INTO v_caller FROM ds_transportes_wms_internal.current_active_usuario();
    IF v_caller.id IS NULL THEN
      RAISE EXCEPTION 'Usuário inativo, excluído ou não autenticado no DS Transportes WMS.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT (
      ds_transportes_wms_internal.is_role_escritorio_or_adm()
      OR ds_transportes_wms_internal.has_permission('conferencia_saida')
      OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
    ) THEN
      RAISE EXCEPTION 'Permissão negada: usuário sem acesso à conferência/saída E6.'
        USING ERRCODE = '42501';
    END IF;

    -- Deriva obrigatoriamente conferente_saida_id da sessão autenticada
    IF p_conferente_id IS NOT NULL AND p_conferente_id <> v_caller.id THEN
      RAISE EXCEPTION 'conferente_saida_id deve corresponder exatamente à sessão autenticada.'
        USING ERRCODE = '42501';
    END IF;

    v_conferente_id := v_caller.id;
  ELSIF v_jwt_role = 'service_role' THEN
    IF p_conferente_id IS NULL THEN
      RAISE EXCEPTION 'p_conferente_id é obrigatório para execução via service_role.'
        USING ERRCODE = '22023';
    END IF;
    v_conferente_id := p_conferente_id;
  ELSE
    RAISE EXCEPTION 'Acesso negado: execute esta RPC apenas com usuário autenticado válido.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_conferente
  FROM ds_transportes_wms.usuarios u
  WHERE u.id = v_conferente_id
    AND u.ativo = true
    AND u.excluido = false;

  IF v_conferente.id IS NULL THEN
    RAISE EXCEPTION 'Conferente de saída inválido ou inativo (ativo = false).'
      USING ERRCODE = '42501';
  END IF;

  IF v_code_raw = '' OR v_code_norm = '' THEN
    RAISE EXCEPTION 'Código do item inválido ou vazio.'
      USING ERRCODE = '22023';
  END IF;

  IF p_rota_id IS NOT NULL THEN
    SELECT * INTO v_rota
    FROM ds_transportes_wms.rotas r
    WHERE r.id = p_rota_id AND r.ativo = true;

    IF v_rota.id IS NULL THEN
      RAISE EXCEPTION 'Rota informada não encontrada ou inativa.'
        USING ERRCODE = '22023';
    END IF;

    IF v_cidade_uf = '' THEN
      v_cidade_uf := v_rota.cidade_uf;
    END IF;
    IF v_carga_veiculo = '' AND v_rota.placa_veiculo IS NOT NULL THEN
      v_carga_veiculo := upper(trim(v_rota.placa_veiculo));
    END IF;
  END IF;

  IF p_motorista_id IS NOT NULL THEN
    SELECT * INTO v_motorista
    FROM ds_transportes_wms.motoristas m
    WHERE m.id = p_motorista_id AND m.ativo = true;

    IF v_motorista.id IS NULL THEN
      RAISE EXCEPTION 'Motorista informado não encontrado ou inativo.'
        USING ERRCODE = '22023';
    END IF;

    IF v_carga_veiculo = '' AND v_motorista.placa_veiculo IS NOT NULL THEN
      v_carga_veiculo := upper(trim(v_motorista.placa_veiculo));
    END IF;
  END IF;

  SELECT e.*
  INTO v_entrada
  FROM ds_transportes_wms.entradas_estoque e
  WHERE e.ativo = true
    AND e.saldo_disponivel > 0
    AND (
      e.codigo_item_norm = v_code_norm
      OR e.codigo_alt_norm = v_code_norm
      OR upper(trim(e.codigo_item)) = v_code_raw
    )
  ORDER BY e.data_entrada ASC, e.criado_em ASC, e.id ASC
  LIMIT 1
  FOR UPDATE OF e SKIP LOCKED;

  IF v_entrada.id IS NOT NULL THEN
    UPDATE ds_transportes_wms.entradas_estoque
    SET saldo_disponivel = saldo_disponivel - 1,
        atualizado_em = now()
    WHERE id = v_entrada.id
    RETURNING saldo_disponivel INTO v_saldo_restante;

    IF v_entrada.nf_item_id IS NOT NULL THEN
      UPDATE ds_transportes_wms.nf_itens
      SET saldo_disponivel = v_saldo_restante
      WHERE id = v_entrada.nf_item_id;
    END IF;

    INSERT INTO ds_transportes_wms.movimentacoes_saida (
      codigo_item,
      entrada_id,
      chave_nfe_origem,
      rota_id,
      cidade_uf,
      motorista_id,
      conferente_saida_id,
      carga_veiculo,
      data_hora_saida,
      status
    ) VALUES (
      v_code_raw,
      v_entrada.id,
      v_entrada.chave_nfe_origem,
      p_rota_id,
      v_cidade_uf,
      p_motorista_id,
      v_conferente.id,
      NULLIF(v_carga_veiculo, ''),
      now(),
      'OK'
    )
    RETURNING id INTO v_mov_id;

    RETURN jsonb_build_object(
      'status', 'OK',
      'movimentacao_id', v_mov_id,
      'entrada_id', v_entrada.id,
      'chave_nfe_origem', v_entrada.chave_nfe_origem,
      'saldo_restante', v_saldo_restante,
      'carga_veiculo', NULLIF(v_carga_veiculo, '')
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM ds_transportes_wms.entradas_estoque e
    WHERE e.ativo = true
      AND (
        e.codigo_item_norm = v_code_norm
        OR e.codigo_alt_norm = v_code_norm
        OR upper(trim(e.codigo_item)) = v_code_raw
      )
  ) INTO v_has_any_entry;

  v_motivo := CASE WHEN v_has_any_entry THEN 'SALDO_ZERADO' ELSE 'SEM_ENTRADA' END;

  INSERT INTO ds_transportes_wms.log_excecoes_saida (
    codigo_item,
    motivo,
    rota_id,
    cidade_uf,
    motorista_id,
    conferente_saida_id,
    carga_veiculo,
    data_hora_bip,
    status
  ) VALUES (
    v_code_raw,
    v_motivo,
    p_rota_id,
    NULLIF(v_cidade_uf, ''),
    p_motorista_id,
    v_conferente.id,
    NULLIF(v_carga_veiculo, ''),
    now(),
    'PENDENTE'
  )
  RETURNING id INTO v_excecao_id;

  PERFORM ds_transportes_wms_internal.write_audit_log(
    'BIPAGEM_ANTIFRAUDE',
    'SAIDA_E6_EXCECAO_' || v_motivo,
    'log_excecoes_saida',
    v_excecao_id,
    format(
      'Exceção na saída E6 (%s): item %s bipado por %s (%s) — Cidade/UF: %s — Carga: %s.',
      v_motivo,
      v_code_raw,
      v_conferente.nome,
      COALESCE(v_conferente.codigo_pessoal, 'ADM'),
      COALESCE(NULLIF(v_cidade_uf, ''), 'Não informada'),
      COALESCE(NULLIF(v_carga_veiculo, ''), 'Não informada')
    ),
    NULL,
    jsonb_build_object(
      'excecao_id', v_excecao_id,
      'codigo_item', v_code_raw,
      'motivo', v_motivo,
      'rota_id', p_rota_id,
      'cidade_uf', NULLIF(v_cidade_uf, ''),
      'motorista_id', p_motorista_id,
      'conferente_saida_id', v_conferente.id,
      'carga_veiculo', NULLIF(v_carga_veiculo, '')
    )
  );

  RETURN jsonb_build_object(
    'status', 'EXCECAO',
    'motivo', v_motivo,
    'excecao_id', v_excecao_id,
    'carga_veiculo', NULLIF(v_carga_veiculo, '')
  );
END;
$$;

-- Estorno: ADM estorna qualquer bip; CONFERENTE/ESCRITORIO apenas o próprio bip
CREATE OR REPLACE FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(
  p_movimentacao_id uuid DEFAULT NULL,
  p_excecao_id uuid DEFAULT NULL,
  p_motivo text DEFAULT 'Estorno operacional no visor E6'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_auth_uid uuid;
  v_claims_raw text := trim(COALESCE(current_setting('request.jwt.claims', true), ''));
  v_jwt_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    CASE
      WHEN left(v_claims_raw, 1) = '{' THEN NULLIF(v_claims_raw::jsonb ->> 'role', '')
      ELSE NULL
    END,
    ''
  );
  v_caller ds_transportes_wms.usuarios;
  v_is_adm boolean := false;
  v_motivo text := COALESCE(NULLIF(trim(COALESCE(p_motivo, '')), ''), 'Estorno operacional no visor E6');

  v_mov ds_transportes_wms.movimentacoes_saida;
  v_estorno_id uuid;
  v_new_saldo integer;
  v_nf_item_id uuid;
  v_exc ds_transportes_wms.log_excecoes_saida;
  v_actor_id uuid;
  v_actor_nome text;
  v_actor_cod text;
BEGIN
  v_auth_uid := (SELECT auth.uid());

  IF v_auth_uid IS NOT NULL THEN
    SELECT * INTO v_caller FROM ds_transportes_wms_internal.current_active_usuario();
    IF v_caller.id IS NULL THEN
      RAISE EXCEPTION 'Usuário inativo, excluído ou não autenticado no DS Transportes WMS.'
        USING ERRCODE = '42501';
    END IF;

    v_is_adm := ds_transportes_wms_internal.is_role_adm();
    IF NOT (
      v_is_adm
      OR ds_transportes_wms_internal.is_role_escritorio_or_adm()
      OR ds_transportes_wms_internal.has_permission('conferencia_saida')
    ) THEN
      RAISE EXCEPTION 'Permissão negada: usuário sem acesso ao estorno da Etapa E6.'
        USING ERRCODE = '42501';
    END IF;
    v_actor_id := v_caller.id;
    v_actor_nome := v_caller.nome;
    v_actor_cod := COALESCE(v_caller.codigo_pessoal, 'ADM');
  ELSIF v_jwt_role = 'service_role' THEN
    v_is_adm := true;
  ELSE
    RAISE EXCEPTION 'Acesso negado: execute esta RPC apenas com usuário autenticado válido.'
      USING ERRCODE = '42501';
  END IF;

  IF (p_movimentacao_id IS NULL AND p_excecao_id IS NULL)
     OR (p_movimentacao_id IS NOT NULL AND p_excecao_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Informe exatamente um alvo para estorno (p_movimentacao_id OU p_excecao_id).'
      USING ERRCODE = '22023';
  END IF;

  IF p_movimentacao_id IS NOT NULL THEN
    SELECT * INTO v_mov
    FROM ds_transportes_wms.movimentacoes_saida
    WHERE id = p_movimentacao_id
      AND status = 'OK'
    FOR UPDATE;

    IF v_mov.id IS NULL THEN
      RAISE EXCEPTION 'Bip de saída não encontrado ou não elegível para estorno.'
        USING ERRCODE = '22023';
    END IF;

    IF NOT v_is_adm AND v_mov.conferente_saida_id <> v_caller.id THEN
      RAISE EXCEPTION 'Somente o operador que realizou o bip ou um ADM pode estorná-lo.'
        USING ERRCODE = '42501';
    END IF;

    IF EXISTS (
      SELECT 1 FROM ds_transportes_wms.movimentacoes_saida
      WHERE estorno_de_id = v_mov.id
    ) THEN
      RAISE EXCEPTION 'Este bip já foi estornado anteriormente.'
        USING ERRCODE = '23505';
    END IF;

    IF v_actor_id IS NULL THEN
      SELECT u.id, u.nome, COALESCE(u.codigo_pessoal, 'ADM')
      INTO v_actor_id, v_actor_nome, v_actor_cod
      FROM ds_transportes_wms.usuarios u
      WHERE u.id = v_mov.conferente_saida_id;
    END IF;

    UPDATE ds_transportes_wms.entradas_estoque
    SET saldo_disponivel = saldo_disponivel + 1,
        atualizado_em = now()
    WHERE id = v_mov.entrada_id
    RETURNING saldo_disponivel, nf_item_id INTO v_new_saldo, v_nf_item_id;

    IF v_nf_item_id IS NOT NULL THEN
      UPDATE ds_transportes_wms.nf_itens
      SET saldo_disponivel = v_new_saldo
      WHERE id = v_nf_item_id;
    END IF;

    INSERT INTO ds_transportes_wms.movimentacoes_saida (
      codigo_item,
      entrada_id,
      chave_nfe_origem,
      rota_id,
      cidade_uf,
      motorista_id,
      conferente_saida_id,
      carga_veiculo,
      data_hora_saida,
      status,
      estorno_de_id,
      estorno_motivo
    ) VALUES (
      v_mov.codigo_item,
      v_mov.entrada_id,
      v_mov.chave_nfe_origem,
      v_mov.rota_id,
      v_mov.cidade_uf,
      v_mov.motorista_id,
      v_actor_id,
      v_mov.carga_veiculo,
      now(),
      'ESTORNO',
      v_mov.id,
      v_motivo
    )
    RETURNING id INTO v_estorno_id;

    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'SAIDA_E6_ESTORNO',
      'movimentacoes_saida',
      v_estorno_id,
      format(
        'Estorno auditável E6: item %s (movimentação %s) estornado por %s (%s). Saldo restaurado para %s. Motivo: %s',
        v_mov.codigo_item,
        v_mov.id,
        COALESCE(v_actor_nome, 'SISTEMA'),
        COALESCE(v_actor_cod, 'SYS'),
        COALESCE(v_new_saldo::text, '?'),
        v_motivo
      ),
      jsonb_build_object(
        'movimentacao_original_id', v_mov.id,
        'entrada_id', v_mov.entrada_id,
        'codigo_item', v_mov.codigo_item,
        'chave_nfe_origem', v_mov.chave_nfe_origem,
        'saldo_antes', COALESCE(v_new_saldo, 1) - 1
      ),
      jsonb_build_object(
        'estorno_id', v_estorno_id,
        'status', 'ESTORNO',
        'saldo_depois', v_new_saldo,
        'motivo', v_motivo
      )
    );

    RETURN jsonb_build_object(
      'status', 'ESTORNADO',
      'tipo', 'OK',
      'estorno_id', v_estorno_id,
      'original_id', v_mov.id,
      'entrada_id', v_mov.entrada_id,
      'codigo_item', v_mov.codigo_item,
      'saldo_restante', v_new_saldo
    );
  END IF;

  SELECT * INTO v_exc
  FROM ds_transportes_wms.log_excecoes_saida
  WHERE id = p_excecao_id
  FOR UPDATE;

  IF v_exc.id IS NULL THEN
    RAISE EXCEPTION 'Registro de exceção não encontrado.'
      USING ERRCODE = '22023';
  END IF;

  IF v_exc.status <> 'PENDENTE' THEN
    RAISE EXCEPTION 'Exceção não pode mais ser estornada (status atual: %).', v_exc.status
      USING ERRCODE = '22023';
  END IF;

  IF NOT v_is_adm AND v_exc.conferente_saida_id <> v_caller.id THEN
    RAISE EXCEPTION 'Somente o operador que realizou o bip ou um ADM pode estornar esta exceção.'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor_id IS NULL THEN
    SELECT u.id, u.nome, COALESCE(u.codigo_pessoal, 'ADM')
    INTO v_actor_id, v_actor_nome, v_actor_cod
    FROM ds_transportes_wms.usuarios u
    WHERE u.id = v_exc.conferente_saida_id;
  END IF;

  UPDATE ds_transportes_wms.log_excecoes_saida
  SET status = 'CANCELADO',
      resolucao_tipo = 'ESTORNO_BIP',
      observacao_adm = v_motivo,
      resolvido_por_id = v_actor_id,
      resolvido_em = now()
  WHERE id = v_exc.id;

  PERFORM ds_transportes_wms_internal.write_audit_log(
    'OPERACAO',
    'SAIDA_E6_EXCECAO_ESTORNADA',
    'log_excecoes_saida',
    v_exc.id,
    format(
      'Exceção E6 (%s) do item %s cancelada via Desfazer último bip por %s (%s). Motivo: %s',
      v_exc.motivo,
      v_exc.codigo_item,
      COALESCE(v_actor_nome, 'SISTEMA'),
      COALESCE(v_actor_cod, 'SYS'),
      v_motivo
    ),
    jsonb_build_object('status', 'PENDENTE', 'motivo_excecao', v_exc.motivo),
    jsonb_build_object('status', 'CANCELADO', 'resolucao_tipo', 'ESTORNO_BIP', 'motivo_estorno', v_motivo)
  );

  RETURN jsonb_build_object(
    'status', 'ESTORNADO',
    'tipo', 'EXCECAO',
    'estorno_id', v_exc.id,
    'original_id', v_exc.id,
    'codigo_item', v_exc.codigo_item
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. Blindagem RLS total em TODAS as tabelas (ZERO anon / ZERO {public})
-- ------------------------------------------------------------------------------
REVOKE ALL ON SCHEMA ds_transportes_wms FROM PUBLIC, anon;
REVOKE ALL ON SCHEMA ds_transportes_wms_internal FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA ds_transportes_wms TO authenticated, service_role;
GRANT USAGE ON SCHEMA ds_transportes_wms_internal TO service_role;

REVOKE ALL ON ALL TABLES IN SCHEMA ds_transportes_wms FROM PUBLIC, anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ds_transportes_wms FROM PUBLIC, anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ds_transportes_wms_internal FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON
  ds_transportes_wms.usuarios,
  ds_transportes_wms.sessoes_conferencia,
  ds_transportes_wms.sessoes_auxiliares,
  ds_transportes_wms.notas_fiscais,
  ds_transportes_wms.nf_itens,
  ds_transportes_wms.volumes,
  ds_transportes_wms.bipagens,
  ds_transportes_wms.conferencia_carga_itens,
  ds_transportes_wms.empresa_config,
  ds_transportes_wms.mdfe_documentos,
  ds_transportes_wms.cte_documentos,
  ds_transportes_wms.documentos_vinculados,
  ds_transportes_wms.motoristas,
  ds_transportes_wms.rotas,
  ds_transportes_wms.entradas_estoque
TO authenticated;

GRANT SELECT ON
  ds_transportes_wms.registros_enviados,
  ds_transportes_wms.auditoria_logs,
  ds_transportes_wms.audit_logs,
  ds_transportes_wms.movimentacoes_saida,
  ds_transportes_wms.v_estoque_alertas_prazo
TO authenticated;

GRANT SELECT, UPDATE ON ds_transportes_wms.log_excecoes_saida TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA ds_transportes_wms TO service_role;

GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_bipagem_atomica(uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.vincular_auxiliar_sessao(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.finalizar_sessao_conferencia(uuid, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.iniciar_bipagem_fase_dois(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.reabrir_sessao_entrada(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.conferir_item_nf_entrada(uuid, text, uuid, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.bipar_entrada_inteligente(uuid, text, text, boolean, uuid, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.regularizar_excecao_saida_e6(uuid, text, uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.remover_item_conferencia_adm(uuid, uuid, text) TO service_role;

ALTER TABLE ds_transportes_wms.usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.sessoes_conferencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.sessoes_auxiliares ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.notas_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.nf_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.volumes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.bipagens ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.conferencia_carga_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.empresa_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.mdfe_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.cte_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.documentos_vinculados ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.motoristas ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.rotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.entradas_estoque ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.movimentacoes_saida ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.log_excecoes_saida ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.registros_enviados ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.auditoria_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.audit_logs ENABLE ROW LEVEL SECURITY;

-- Policies: usuarios (ADM vê/gerencia todos; ESCRITORIO/CONFERENTE veem apenas a própria linha ativa)
DROP POLICY IF EXISTS usuarios_select_self_or_admin ON ds_transportes_wms.usuarios;
CREATE POLICY usuarios_select_self_or_admin
  ON ds_transportes_wms.usuarios
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_role_adm()
    OR (auth_user_id = (SELECT auth.uid()) AND ativo = true AND excluido = false)
  );

DROP POLICY IF EXISTS usuarios_insert_admin_only ON ds_transportes_wms.usuarios;
CREATE POLICY usuarios_insert_admin_only
  ON ds_transportes_wms.usuarios
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_role_adm());

DROP POLICY IF EXISTS usuarios_update_admin_only ON ds_transportes_wms.usuarios;
CREATE POLICY usuarios_update_admin_only
  ON ds_transportes_wms.usuarios
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_adm())
  WITH CHECK (ds_transportes_wms_internal.is_role_adm());

-- Policies: empresa_config (leitura por ativo; alteração restrita a ADM)
DROP POLICY IF EXISTS empresa_config_select_authenticated ON ds_transportes_wms.empresa_config;
CREATE POLICY empresa_config_select_authenticated
  ON ds_transportes_wms.empresa_config
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS empresa_config_insert_admin_only ON ds_transportes_wms.empresa_config;
CREATE POLICY empresa_config_insert_admin_only
  ON ds_transportes_wms.empresa_config
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_role_adm());

DROP POLICY IF EXISTS empresa_config_update_admin_only ON ds_transportes_wms.empresa_config;
CREATE POLICY empresa_config_update_admin_only
  ON ds_transportes_wms.empresa_config
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_adm())
  WITH CHECK (ds_transportes_wms_internal.is_role_adm());

-- Policies: mdfe_documentos, cte_documentos, documentos_vinculados (corrigindo roles {public} -> TO authenticated)
DROP POLICY IF EXISTS mdfe_select_active_user ON ds_transportes_wms.mdfe_documentos;
CREATE POLICY mdfe_select_active_user
  ON ds_transportes_wms.mdfe_documentos
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND (
      ds_transportes_wms_internal.is_role_escritorio_or_adm()
      OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
    )
  );

DROP POLICY IF EXISTS mdfe_insert_active_user ON ds_transportes_wms.mdfe_documentos;
CREATE POLICY mdfe_insert_active_user
  ON ds_transportes_wms.mdfe_documentos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS mdfe_update_active_user ON ds_transportes_wms.mdfe_documentos;
CREATE POLICY mdfe_update_active_user
  ON ds_transportes_wms.mdfe_documentos
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_escritorio_or_adm())
  WITH CHECK (ds_transportes_wms_internal.is_role_escritorio_or_adm());

DROP POLICY IF EXISTS cte_select_active_user ON ds_transportes_wms.cte_documentos;
CREATE POLICY cte_select_active_user
  ON ds_transportes_wms.cte_documentos
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND (
      ds_transportes_wms_internal.is_role_escritorio_or_adm()
      OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
    )
  );

DROP POLICY IF EXISTS cte_insert_active_user ON ds_transportes_wms.cte_documentos;
CREATE POLICY cte_insert_active_user
  ON ds_transportes_wms.cte_documentos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS cte_update_active_user ON ds_transportes_wms.cte_documentos;
CREATE POLICY cte_update_active_user
  ON ds_transportes_wms.cte_documentos
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_escritorio_or_adm())
  WITH CHECK (ds_transportes_wms_internal.is_role_escritorio_or_adm());

DROP POLICY IF EXISTS doc_vinc_select_active_user ON ds_transportes_wms.documentos_vinculados;
CREATE POLICY doc_vinc_select_active_user
  ON ds_transportes_wms.documentos_vinculados
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND (
      ds_transportes_wms_internal.is_role_escritorio_or_adm()
      OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
    )
  );

DROP POLICY IF EXISTS doc_vinc_insert_active_user ON ds_transportes_wms.documentos_vinculados;
CREATE POLICY doc_vinc_insert_active_user
  ON ds_transportes_wms.documentos_vinculados
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS doc_vinc_update_active_user ON ds_transportes_wms.documentos_vinculados;
CREATE POLICY doc_vinc_update_active_user
  ON ds_transportes_wms.documentos_vinculados
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_escritorio_or_adm())
  WITH CHECK (ds_transportes_wms_internal.is_role_escritorio_or_adm());

-- Policies: notas_fiscais, nf_itens, volumes (conferente vê apenas sessões próprias / saídas autorizadas)
DROP POLICY IF EXISTS nf_insert_active_user ON ds_transportes_wms.notas_fiscais;
CREATE POLICY nf_insert_active_user
  ON ds_transportes_wms.notas_fiscais
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS nf_itens_select_scoped ON ds_transportes_wms.nf_itens;
CREATE POLICY nf_itens_select_scoped
  ON ds_transportes_wms.nf_itens
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND ds_transportes_wms_internal.is_active_user()
    AND EXISTS (
      SELECT 1 FROM ds_transportes_wms.notas_fiscais nf
      WHERE nf.id = nf_itens.nf_id
    )
  );

DROP POLICY IF EXISTS nf_itens_insert_active_user ON ds_transportes_wms.nf_itens;
CREATE POLICY nf_itens_insert_active_user
  ON ds_transportes_wms.nf_itens
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS volumes_insert_active_user ON ds_transportes_wms.volumes;
CREATE POLICY volumes_insert_active_user
  ON ds_transportes_wms.volumes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

-- Policies: motoristas (CPF/CNH/Telefone completos apenas para ADM e ESCRITORIO; CONFERENTE recebe projeção segura via API)
DROP POLICY IF EXISTS motoristas_select_active_user ON ds_transportes_wms.motoristas;
CREATE POLICY motoristas_select_active_user
  ON ds_transportes_wms.motoristas
  FOR SELECT
  TO authenticated
  USING (ativo = true AND ds_transportes_wms_internal.is_role_escritorio_or_adm());

-- Policies: log_excecoes_saida (EXCLUSIVO ADM e ESCRITORIO — CONFERENTE bloqueado!)
DROP POLICY IF EXISTS log_excecoes_saida_select_scoped ON ds_transportes_wms.log_excecoes_saida;
CREATE POLICY log_excecoes_saida_select_scoped
  ON ds_transportes_wms.log_excecoes_saida
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_escritorio_or_adm());

DROP POLICY IF EXISTS log_excecoes_saida_update_admin_only ON ds_transportes_wms.log_excecoes_saida;
CREATE POLICY log_excecoes_saida_update_admin_only
  ON ds_transportes_wms.log_excecoes_saida
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_role_escritorio_or_adm())
  WITH CHECK (ds_transportes_wms_internal.is_role_escritorio_or_adm());

-- Policies: movimentacoes_saida (ADM/ESCRITORIO veem todas; CONFERENTE vê apenas os próprios bips recentes)
DROP POLICY IF EXISTS movimentacoes_saida_select_scoped ON ds_transportes_wms.movimentacoes_saida;
CREATE POLICY movimentacoes_saida_select_scoped
  ON ds_transportes_wms.movimentacoes_saida
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR (
      ds_transportes_wms_internal.is_active_user()
      AND conferente_saida_id = (SELECT (ds_transportes_wms_internal.current_active_usuario()).id)
      AND data_hora_saida >= (now() - interval '24 hours')
    )
  );

-- Policies: registros_enviados, auditoria_logs, audit_logs (ADM e ESCRITORIO apenas; CONFERENTE bloqueado)
DROP POLICY IF EXISTS enviados_select_admin_only ON ds_transportes_wms.registros_enviados;
CREATE POLICY enviados_select_admin_only
  ON ds_transportes_wms.registros_enviados
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('enviados_exportar')
  );

DROP POLICY IF EXISTS auditoria_select_admin_only ON ds_transportes_wms.auditoria_logs;
CREATE POLICY auditoria_select_admin_only
  ON ds_transportes_wms.auditoria_logs
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('auditoria_ver')
  );

DROP POLICY IF EXISTS audit_logs_select_admin_only ON ds_transportes_wms.audit_logs;
CREATE POLICY audit_logs_select_admin_only
  ON ds_transportes_wms.audit_logs
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_role_escritorio_or_adm()
    OR ds_transportes_wms_internal.has_permission('auditoria_ver')
  );
