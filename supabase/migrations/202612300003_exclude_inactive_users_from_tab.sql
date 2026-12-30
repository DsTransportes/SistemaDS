-- ==============================================================================
-- Migration: Exclusão lógica da aba de acessos desativados (mantendo histórico íntegro)
-- ==============================================================================

ALTER TABLE ds_transportes_wms.usuarios
  ADD COLUMN IF NOT EXISTS excluido boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS excluido_em timestamptz,
  ADD COLUMN IF NOT EXISTS excluido_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT;

-- Permite recadastrar no futuro o e-mail de uma conta que já foi excluída da lista,
-- preservando a linha antiga na base para auditoria e histórico de conferências.
DO $$
DECLARE
  v_constraint text;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'ds_transportes_wms.usuarios'::regclass
    AND contype = 'u'
    AND array_length(conkey, 1) = 1
    AND conkey[1] = (
      SELECT attnum
      FROM pg_attribute
      WHERE attrelid = 'ds_transportes_wms.usuarios'::regclass
        AND attname = 'email'
    );
  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE ds_transportes_wms.usuarios DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_usuarios_email_not_excluded
  ON ds_transportes_wms.usuarios (email)
  WHERE excluido = false;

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
    AND u.excluido = false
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
      AND u.excluido = false
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_master_admin()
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
      AND u.excluido = false
      AND (
        u.is_master_admin = true
        OR lower(u.email) = 'dstransportescap8@yahoo.com'
      )
  );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.has_permission(p_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT
    ds_transportes_wms_internal.is_master_admin()
    OR EXISTS (
      SELECT 1
      FROM ds_transportes_wms.usuarios u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.ativo = true
        AND u.excluido = false
        AND COALESCE((u.permissoes ->> p_perm)::boolean, false) = true
    );
$$;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
  SELECT
    ds_transportes_wms_internal.is_master_admin()
    OR EXISTS (
      SELECT 1
      FROM ds_transportes_wms.usuarios u
      WHERE u.auth_user_id = (SELECT auth.uid())
        AND u.ativo = true
        AND u.excluido = false
        AND (
          COALESCE((u.permissoes ->> 'monitoramento_ao_vivo')::boolean, false)
          OR COALESCE((u.permissoes ->> 'recebimento_prazos')::boolean, false)
          OR COALESCE((u.permissoes ->> 'estoque_autorizar_envio')::boolean, false)
          OR COALESCE((u.permissoes ->> 'enviados_exportar')::boolean, false)
          OR COALESCE((u.permissoes ->> 'auditoria_ver')::boolean, false)
          OR COALESCE((u.permissoes ->> 'criar_acessos_conferente')::boolean, false)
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
        ds_transportes_wms_internal.is_master_admin()
        OR COALESCE((u.permissoes ->> 'monitoramento_ao_vivo')::boolean, false)
        OR COALESCE((u.permissoes ->> 'recebimento_prazos')::boolean, false)
        OR COALESCE((u.permissoes ->> 'estoque_autorizar_envio')::boolean, false)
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
  NEW.excluido := false;
  NEW.excluido_em := NULL;
  NEW.excluido_por := NULL;

  IF NEW.email = 'dstransportescap8@yahoo.com' THEN
    NEW.is_master_admin := true;
    NEW.perfil := 'ADMIN';
    NEW.ativo := true;
    NEW.permissoes := '{
      "conferencia_entrada": true,
      "conferencia_saida": true,
      "monitoramento_ao_vivo": true,
      "recebimento_prazos": true,
      "estoque_autorizar_envio": true,
      "enviados_exportar": true,
      "auditoria_ver": true,
      "criar_acessos_conferente": true
    }'::jsonb;
  ELSE
    NEW.is_master_admin := false;
    IF auth.uid() IS NOT NULL AND NOT ds_transportes_wms_internal.is_master_admin() THEN
      IF NOT ds_transportes_wms_internal.has_permission('criar_acessos_conferente') OR NEW.perfil <> 'CONFERENTE' THEN
        RAISE EXCEPTION 'Somente dstransportescap8@yahoo.com pode criar perfis de gestão/ADM ou conceder novas permissões.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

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

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.protect_master_and_delegation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
BEGIN
  IF OLD.is_master_admin = true OR lower(OLD.email) = 'dstransportescap8@yahoo.com' THEN
    IF NEW.ativo = false OR NEW.excluido = true OR NEW.is_master_admin = false OR NEW.perfil <> 'ADMIN' THEN
      RAISE EXCEPTION 'A conta ADM Master dstransportescap8@yahoo.com não pode ser inativada, excluída nem rebaixada.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF OLD.excluido = true AND (NEW.excluido = false OR NEW.ativo = true) THEN
    RAISE EXCEPTION 'Conta já removida da aba de acessos não pode ser restaurada.'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.excluido = false AND NEW.excluido = true AND (OLD.ativo = true OR NEW.ativo = true) THEN
    RAISE EXCEPTION 'Desative o acesso antes de removê-lo da lista.'
      USING ERRCODE = '42501';
  END IF;

  IF auth.uid() IS NOT NULL AND NOT ds_transportes_wms_internal.is_master_admin() THEN
    IF NOT ds_transportes_wms_internal.has_permission('criar_acessos_conferente') THEN
      RAISE EXCEPTION 'Sem permissão para alterar acessos.' USING ERRCODE = '42501';
    END IF;

    IF OLD.is_master_admin = true OR OLD.perfil <> 'CONFERENTE' OR NEW.perfil <> 'CONFERENTE' OR NEW.is_master_admin = true THEN
      RAISE EXCEPTION 'Gerente autorizado só pode gerenciar contas CONFERENTE.' USING ERRCODE = '42501';
    END IF;

    IF COALESCE((NEW.permissoes ->> 'monitoramento_ao_vivo')::boolean, false)
       OR COALESCE((NEW.permissoes ->> 'recebimento_prazos')::boolean, false)
       OR COALESCE((NEW.permissoes ->> 'estoque_autorizar_envio')::boolean, false)
       OR COALESCE((NEW.permissoes ->> 'enviados_exportar')::boolean, false)
       OR COALESCE((NEW.permissoes ->> 'auditoria_ver')::boolean, false)
       OR COALESCE((NEW.permissoes ->> 'criar_acessos_conferente')::boolean, false) THEN
      RAISE EXCEPTION 'Somente dstransportescap8@yahoo.com pode conceder permissões administrativas ou de criação de acessos.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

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
      format('Conta criada para %s (%s) com código %s e perfil %s.', NEW.nome, NEW.email, NEW.codigo_pessoal, NEW.perfil),
      NULL,
      jsonb_build_object('nome', NEW.nome, 'email', NEW.email, 'perfil', NEW.perfil, 'codigo_pessoal', NEW.codigo_pessoal, 'ativo', NEW.ativo, 'permissoes', NEW.permissoes)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.ativo IS DISTINCT FROM NEW.ativo
       OR OLD.excluido IS DISTINCT FROM NEW.excluido
       OR OLD.perfil IS DISTINCT FROM NEW.perfil
       OR OLD.nome IS DISTINCT FROM NEW.nome
       OR OLD.permissoes IS DISTINCT FROM NEW.permissoes THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'USUARIOS',
        CASE
          WHEN OLD.excluido = false AND NEW.excluido = true THEN 'CONTA_EXCLUIDA_DA_LISTA'
          WHEN OLD.ativo = true AND NEW.ativo = false THEN 'CONTA_INATIVADA'
          WHEN OLD.ativo = false AND NEW.ativo = true THEN 'CONTA_REATIVADA'
          WHEN OLD.permissoes IS DISTINCT FROM NEW.permissoes AND OLD.nome = NEW.nome AND OLD.perfil = NEW.perfil THEN 'PERMISSOES_ALTERADAS'
          ELSE 'CONTA_ALTERADA'
        END,
        'usuarios',
        NEW.id,
        CASE
          WHEN OLD.excluido = false AND NEW.excluido = true THEN format('Acesso desativado de %s (%s) removido da aba de acessos; histórico logístico mantido íntegro.', NEW.nome, NEW.codigo_pessoal)
          ELSE format('Alteração cadastral/permissões em %s (%s).', NEW.nome, NEW.codigo_pessoal)
        END,
        jsonb_build_object('nome', OLD.nome, 'perfil', OLD.perfil, 'ativo', OLD.ativo, 'excluido', OLD.excluido, 'permissoes', OLD.permissoes),
        jsonb_build_object('nome', NEW.nome, 'perfil', NEW.perfil, 'ativo', NEW.ativo, 'excluido', NEW.excluido, 'permissoes', NEW.permissoes)
      );
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "usuarios_select_self_or_admin" ON ds_transportes_wms.usuarios;
CREATE POLICY "usuarios_select_self_or_admin"
  ON ds_transportes_wms.usuarios
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_master_admin()
    OR (auth_user_id = (SELECT auth.uid()) AND ativo = true AND excluido = false)
    OR (
      ds_transportes_wms_internal.has_permission('criar_acessos_conferente')
      AND perfil = 'CONFERENTE'
      AND is_master_admin = false
    )
    OR (
      ds_transportes_wms_internal.has_permission('monitoramento_ao_vivo')
      OR ds_transportes_wms_internal.has_permission('recebimento_prazos')
      OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
    )
  );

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
    AND excluido = false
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
