-- ==============================================================================
-- Migration: Governança ADM Master (dstransportescap8@yahoo.com) + Permissões Granulares
-- ==============================================================================

ALTER TABLE ds_transportes_wms.usuarios
  ADD COLUMN IF NOT EXISTS is_master_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS permissoes jsonb NOT NULL DEFAULT '{
    "conferencia_entrada": false,
    "conferencia_saida": false,
    "monitoramento_ao_vivo": false,
    "recebimento_prazos": false,
    "estoque_autorizar_envio": false,
    "enviados_exportar": false,
    "auditoria_ver": false,
    "criar_acessos_conferente": false
  }'::jsonb;

UPDATE ds_transportes_wms.usuarios
SET
  is_master_admin = true,
  perfil = 'ADMIN',
  ativo = true,
  permissoes = '{
    "conferencia_entrada": true,
    "conferencia_saida": true,
    "monitoramento_ao_vivo": true,
    "recebimento_prazos": true,
    "estoque_autorizar_envio": true,
    "enviados_exportar": true,
    "auditoria_ver": true,
    "criar_acessos_conferente": true
  }'::jsonb
WHERE lower(email) = 'dstransportescap8@yahoo.com';

-- 1. Funções de governança e checagem granular no schema interno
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

-- 2. Garantir proteção física da conta Master e da delegação nos triggers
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
    IF NEW.ativo = false OR NEW.is_master_admin = false OR NEW.perfil <> 'ADMIN' THEN
      RAISE EXCEPTION 'A conta ADM Master dstransportescap8@yahoo.com não pode ser inativada nem rebaixada.'
        USING ERRCODE = '42501';
    END IF;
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

DROP TRIGGER IF EXISTS trg_usuarios_protect_master ON ds_transportes_wms.usuarios;
CREATE TRIGGER trg_usuarios_protect_master
  BEFORE UPDATE ON ds_transportes_wms.usuarios
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.protect_master_and_delegation();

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
       OR OLD.perfil IS DISTINCT FROM NEW.perfil
       OR OLD.nome IS DISTINCT FROM NEW.nome
       OR OLD.permissoes IS DISTINCT FROM NEW.permissoes THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'USUARIOS',
        CASE
          WHEN OLD.ativo = true AND NEW.ativo = false THEN 'CONTA_INATIVADA'
          WHEN OLD.ativo = false AND NEW.ativo = true THEN 'CONTA_REATIVADA'
          WHEN OLD.permissoes IS DISTINCT FROM NEW.permissoes AND OLD.nome = NEW.nome AND OLD.perfil = NEW.perfil THEN 'PERMISSOES_ALTERADAS'
          ELSE 'CONTA_ALTERADA'
        END,
        'usuarios',
        NEW.id,
        format('Alteração cadastral/permissões em %s (%s).', NEW.nome, NEW.codigo_pessoal),
        jsonb_build_object('nome', OLD.nome, 'perfil', OLD.perfil, 'ativo', OLD.ativo, 'permissoes', OLD.permissoes),
        jsonb_build_object('nome', NEW.nome, 'perfil', NEW.perfil, 'ativo', NEW.ativo, 'permissoes', NEW.permissoes)
      );
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Atualizar RLS de usuarios, enviados e auditoria para respeitar permissões granulares e delegação
DROP POLICY IF EXISTS "usuarios_select_self_or_admin" ON ds_transportes_wms.usuarios;
CREATE POLICY "usuarios_select_self_or_admin"
  ON ds_transportes_wms.usuarios
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_master_admin()
    OR (auth_user_id = (SELECT auth.uid()) AND ativo = true)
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

DROP POLICY IF EXISTS "usuarios_insert_admin_only" ON ds_transportes_wms.usuarios;
CREATE POLICY "usuarios_insert_admin_only"
  ON ds_transportes_wms.usuarios
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_master_admin()
    OR (
      ds_transportes_wms_internal.has_permission('criar_acessos_conferente')
      AND perfil = 'CONFERENTE'
      AND is_master_admin = false
    )
  );

DROP POLICY IF EXISTS "usuarios_update_admin_only" ON ds_transportes_wms.usuarios;
CREATE POLICY "usuarios_update_admin_only"
  ON ds_transportes_wms.usuarios
  FOR UPDATE
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_master_admin()
    OR (
      ds_transportes_wms_internal.has_permission('criar_acessos_conferente')
      AND perfil = 'CONFERENTE'
      AND is_master_admin = false
    )
  )
  WITH CHECK (
    ds_transportes_wms_internal.is_master_admin()
    OR (
      ds_transportes_wms_internal.has_permission('criar_acessos_conferente')
      AND perfil = 'CONFERENTE'
      AND is_master_admin = false
    )
  );

DROP POLICY IF EXISTS "enviados_select_admin_only" ON ds_transportes_wms.registros_enviados;
CREATE POLICY "enviados_select_admin_only"
  ON ds_transportes_wms.registros_enviados
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.has_permission('enviados_exportar'));

DROP POLICY IF EXISTS "auditoria_select_admin_only" ON ds_transportes_wms.auditoria_logs;
CREATE POLICY "auditoria_select_admin_only"
  ON ds_transportes_wms.auditoria_logs
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.has_permission('auditoria_ver'));

-- 4. Atualizar registrar_bipagem_atomica para verificar permissão da operação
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
  SELECT * INTO v_user FROM ds_transportes_wms_internal.current_active_usuario();
  IF v_user.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED', 'message', 'Usuário inativo ou não autenticado.');
  END IF;

  SELECT * INTO v_sessao
  FROM ds_transportes_wms.sessoes_conferencia
  WHERE id = p_sessao_id AND ativo = true
  FOR UPDATE;

  IF v_sessao.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SESSION_NOT_FOUND', 'message', 'Sessão de conferência não encontrada.');
  END IF;

  IF v_sessao.tipo_operacao = 'ENTRADA' AND NOT ds_transportes_wms_internal.has_permission('conferencia_entrada') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Usuário sem permissão de Conferência de Entrada.');
  END IF;

  IF v_sessao.tipo_operacao = 'SAIDA' AND NOT ds_transportes_wms_internal.has_permission('conferencia_saida') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Usuário sem permissão de Conferência de Saída.');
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
