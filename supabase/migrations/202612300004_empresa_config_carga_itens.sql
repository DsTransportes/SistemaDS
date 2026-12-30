-- ==============================================================================
-- Migration: Dados da Empresa + Storage Logo + Planilha da Carga, Reabertura e Remoção Restrita ADM
-- ==============================================================================

BEGIN;

-- 1. Tabela Singleton de Configurações / Dados da Empresa
CREATE TABLE IF NOT EXISTS ds_transportes_wms.empresa_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton_key boolean NOT NULL UNIQUE DEFAULT true CHECK (singleton_key = true),
  nome_empresa text NOT NULL DEFAULT 'DS Transportes' CHECK (char_length(trim(nome_empresa)) >= 2),
  cnpj text NOT NULL DEFAULT '',
  endereco_completo text NOT NULL DEFAULT '',
  telefone_contato text NOT NULL DEFAULT '',
  email_institucional text NOT NULL DEFAULT '',
  logo_url text,
  logo_storage_path text,
  atualizado_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  atualizado_por_nome text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_empresa_config_atualizado_por
  ON ds_transportes_wms.empresa_config (atualizado_por);

CREATE TRIGGER trg_empresa_config_no_delete
  BEFORE DELETE ON ds_transportes_wms.empresa_config
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

-- Seed inicial da empresa (sem gerar log fictício)
INSERT INTO ds_transportes_wms.empresa_config (
  singleton_key,
  nome_empresa,
  cnpj,
  endereco_completo,
  telefone_contato,
  email_institucional,
  logo_url
) VALUES (
  true,
  'DS Transportes',
  '',
  '',
  '',
  'dstransportescap8@yahoo.com',
  NULL
)
ON CONFLICT (singleton_key) DO NOTHING;

-- Auditoria automática quando ADMIN / AUTORIZADO_GESTAO atualizar dados da empresa
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.audit_empresa_config_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.atualizado_em := now();
    IF OLD.nome_empresa IS DISTINCT FROM NEW.nome_empresa
      OR OLD.cnpj IS DISTINCT FROM NEW.cnpj
      OR OLD.endereco_completo IS DISTINCT FROM NEW.endereco_completo
      OR OLD.telefone_contato IS DISTINCT FROM NEW.telefone_contato
      OR OLD.email_institucional IS DISTINCT FROM NEW.email_institucional
      OR OLD.logo_url IS DISTINCT FROM NEW.logo_url THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'OPERACAO',
        'EMPRESA_CONFIG_ATUALIZADA',
        'empresa_config',
        NEW.id,
        format(
          'Dados da empresa atualizados (%s — CNPJ %s).',
          NEW.nome_empresa,
          COALESCE(NULLIF(NEW.cnpj, ''), 'não informado')
        ),
        jsonb_build_object(
          'nome_empresa', OLD.nome_empresa,
          'cnpj', OLD.cnpj,
          'endereco_completo', OLD.endereco_completo,
          'telefone_contato', OLD.telefone_contato,
          'email_institucional', OLD.email_institucional,
          'logo_url', OLD.logo_url
        ),
        jsonb_build_object(
          'nome_empresa', NEW.nome_empresa,
          'cnpj', NEW.cnpj,
          'endereco_completo', NEW.endereco_completo,
          'telefone_contato', NEW.telefone_contato,
          'email_institucional', NEW.email_institucional,
          'logo_url', NEW.logo_url
        )
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_empresa_config_before_update ON ds_transportes_wms.empresa_config;
CREATE TRIGGER trg_empresa_config_before_update
  BEFORE UPDATE ON ds_transportes_wms.empresa_config
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.audit_empresa_config_changes();

ALTER TABLE ds_transportes_wms.empresa_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "empresa_config_select_authenticated" ON ds_transportes_wms.empresa_config;
CREATE POLICY "empresa_config_select_authenticated"
  ON ds_transportes_wms.empresa_config
  FOR SELECT
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS "empresa_config_insert_admin_only" ON ds_transportes_wms.empresa_config;
CREATE POLICY "empresa_config_insert_admin_only"
  ON ds_transportes_wms.empresa_config
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());

DROP POLICY IF EXISTS "empresa_config_update_admin_only" ON ds_transportes_wms.empresa_config;
CREATE POLICY "empresa_config_update_admin_only"
  ON ds_transportes_wms.empresa_config
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin())
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());

GRANT SELECT, INSERT, UPDATE ON ds_transportes_wms.empresa_config TO authenticated;

-- 2. Bucket no Supabase Storage para Logos da DS Transportes
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ds-transportes-wms-logos',
  'ds-transportes-wms-logos',
  true,
  2097152,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "ds_wms_logos_public_read" ON storage.objects;
CREATE POLICY "ds_wms_logos_public_read"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'ds-transportes-wms-logos');

DROP POLICY IF EXISTS "ds_wms_logos_admin_insert" ON storage.objects;
CREATE POLICY "ds_wms_logos_admin_insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'ds-transportes-wms-logos'
    AND ds_transportes_wms_internal.is_active_admin()
  );

DROP POLICY IF EXISTS "ds_wms_logos_admin_update" ON storage.objects;
CREATE POLICY "ds_wms_logos_admin_update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'ds-transportes-wms-logos'
    AND ds_transportes_wms_internal.is_active_admin()
  )
  WITH CHECK (
    bucket_id = 'ds-transportes-wms-logos'
    AND ds_transportes_wms_internal.is_active_admin()
  );

DROP POLICY IF EXISTS "ds_wms_logos_admin_delete" ON storage.objects;
CREATE POLICY "ds_wms_logos_admin_delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'ds-transportes-wms-logos'
    AND ds_transportes_wms_internal.is_active_admin()
  );

-- 3. Metadados de Fechamento e Reabertura em sessoes_conferencia
ALTER TABLE ds_transportes_wms.sessoes_conferencia
  ADD COLUMN IF NOT EXISTS fechada_em timestamptz,
  ADD COLUMN IF NOT EXISTS reaberta_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reaberta_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reaberta_em timestamptz;

CREATE INDEX IF NOT EXISTS idx_sessoes_reaberta_por
  ON ds_transportes_wms.sessoes_conferencia (reaberta_por);

-- 4. Planilha Consolidada da Conferência de Carga (itens bipados na entrada)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.conferencia_carga_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sessao_id uuid NOT NULL REFERENCES ds_transportes_wms.sessoes_conferencia(id) ON DELETE RESTRICT,
  nota_fiscal_id uuid NOT NULL REFERENCES ds_transportes_wms.notas_fiscais(id) ON DELETE RESTRICT,
  numero_nf text NOT NULL,
  volume_id uuid NOT NULL REFERENCES ds_transportes_wms.volumes(id) ON DELETE RESTRICT,
  bipagem_id uuid REFERENCES ds_transportes_wms.bipagens(id) ON DELETE RESTRICT,
  codigo_barras text NOT NULL,
  descricao_volume text NOT NULL,
  conferente_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferente_nome text NOT NULL,
  conferente_codigo text NOT NULL,
  placa_veiculo text NOT NULL,
  motorista_nome text NOT NULL,
  metodo_leitura text NOT NULL DEFAULT 'CAMERA',
  adicionado_apos_fechamento boolean NOT NULL DEFAULT false,
  bipado_em timestamptz NOT NULL DEFAULT now(),
  removido boolean NOT NULL DEFAULT false,
  removido_em timestamptz,
  removido_por_adm_id uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  removido_por_adm_nome text,
  removido_motivo text,
  criado_em timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_carga_itens_volume_ativo
  ON ds_transportes_wms.conferencia_carga_itens (volume_id)
  WHERE removido = false;

CREATE INDEX IF NOT EXISTS idx_carga_itens_sessao_em
  ON ds_transportes_wms.conferencia_carga_itens (sessao_id, bipado_em DESC);

CREATE INDEX IF NOT EXISTS idx_carga_itens_nf_ativo
  ON ds_transportes_wms.conferencia_carga_itens (nota_fiscal_id)
  WHERE removido = false;

CREATE INDEX IF NOT EXISTS idx_carga_itens_bipagem_id
  ON ds_transportes_wms.conferencia_carga_itens (bipagem_id);

CREATE INDEX IF NOT EXISTS idx_carga_itens_conferente_id
  ON ds_transportes_wms.conferencia_carga_itens (conferente_id);

CREATE INDEX IF NOT EXISTS idx_carga_itens_removido_adm_id
  ON ds_transportes_wms.conferencia_carga_itens (removido_por_adm_id);

CREATE TRIGGER trg_carga_itens_no_delete
  BEFORE DELETE ON ds_transportes_wms.conferencia_carga_itens
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

ALTER TABLE ds_transportes_wms.conferencia_carga_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "carga_itens_select_member_or_admin" ON ds_transportes_wms.conferencia_carga_itens;
CREATE POLICY "carga_itens_select_member_or_admin"
  ON ds_transportes_wms.conferencia_carga_itens
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.is_session_member(sessao_id)
  );

-- Bloqueio absoluto no backend/RLS: CONFERENTE não pode fazer INSERT, UPDATE ou DELETE direto na planilha.
-- Inserções ocorrem apenas via RPC atômica registrar_bipagem_atomica, e remoções apenas com ADM autenticado via backend.
REVOKE INSERT, UPDATE, DELETE ON ds_transportes_wms.conferencia_carga_itens FROM authenticated;
REVOKE DELETE ON ds_transportes_wms.bipagens FROM authenticated;
GRANT SELECT ON ds_transportes_wms.conferencia_carga_itens TO authenticated;

-- Backfill de bipagens de entrada já existentes
INSERT INTO ds_transportes_wms.conferencia_carga_itens (
  sessao_id,
  nota_fiscal_id,
  numero_nf,
  volume_id,
  bipagem_id,
  codigo_barras,
  descricao_volume,
  conferente_id,
  conferente_nome,
  conferente_codigo,
  placa_veiculo,
  motorista_nome,
  metodo_leitura,
  adicionado_apos_fechamento,
  bipado_em
)
SELECT
  b.sessao_id,
  b.nota_fiscal_id,
  nf.numero_nf,
  b.volume_id,
  b.id,
  b.codigo_barras_lido,
  COALESCE(v.descricao_etiqueta, format('Volume %s/%s (NF %s)', v.numero_sequencial, nf.quantidade_volumes_esperada, nf.numero_nf)),
  b.conferente_id,
  b.conferente_nome_snapshot,
  b.conferente_codigo_snapshot,
  s.placa_veiculo,
  s.motorista_nome,
  b.metodo_leitura,
  false,
  b.bipado_em
FROM ds_transportes_wms.bipagens b
JOIN ds_transportes_wms.sessoes_conferencia s ON s.id = b.sessao_id
JOIN ds_transportes_wms.notas_fiscais nf ON nf.id = b.nota_fiscal_id
JOIN ds_transportes_wms.volumes v ON v.id = b.volume_id
WHERE b.tipo_operacao = 'ENTRADA'
  AND b.estornado = false
ON CONFLICT DO NOTHING;

-- 5. Atualizar RPC Atômica de Bipagem para gravar na Planilha de Conferência da Carga em tempo real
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
  v_bipagem_id uuid;
  v_codigo_limpo text := upper(trim(p_codigo_barras));
  v_conferidos integer;
  v_nf_completa boolean := false;
  v_pos_fechamento boolean := false;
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

  IF v_sessao.status NOT IN ('ABERTA', 'EM_CONFERENCIA') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'message', 'Conferência está fechada. Clique em "Reabrir para Adicionar Produtos" para incluir itens.'
    );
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
    )
    RETURNING id INTO v_bipagem_id;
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

  -- 5. Atualizar progresso da NF, Volume e Planilha da Carga
  IF v_sessao.tipo_operacao = 'ENTRADA' THEN
    v_pos_fechamento := (COALESCE(v_sessao.reaberta_count, 0) > 0);

    UPDATE ds_transportes_wms.volumes
    SET conferido_entrada = true,
        conferido_entrada_em = now(),
        conferido_entrada_por = v_user.id,
        conferido_entrada_codigo = COALESCE(v_user.codigo_pessoal, 'ADM')
    WHERE id = v_volume.id;

    INSERT INTO ds_transportes_wms.conferencia_carga_itens (
      sessao_id,
      nota_fiscal_id,
      numero_nf,
      volume_id,
      bipagem_id,
      codigo_barras,
      descricao_volume,
      conferente_id,
      conferente_nome,
      conferente_codigo,
      placa_veiculo,
      motorista_nome,
      metodo_leitura,
      adicionado_apos_fechamento,
      bipado_em
    ) VALUES (
      v_sessao.id,
      v_nf.id,
      v_nf.numero_nf,
      v_volume.id,
      v_bipagem_id,
      v_codigo_limpo,
      COALESCE(v_volume.descricao_etiqueta, format('Volume %s/%s (NF %s)', v_volume.numero_sequencial, v_nf.quantidade_volumes_esperada, v_nf.numero_nf)),
      v_user.id,
      v_user.nome,
      COALESCE(v_user.codigo_pessoal, 'ADM'),
      v_sessao.placa_veiculo,
      v_sessao.motorista_nome,
      p_metodo_leitura,
      v_pos_fechamento,
      now()
    );

    IF v_pos_fechamento THEN
      PERFORM ds_transportes_wms_internal.write_audit_log(
        'OPERACAO',
        'ITEM_ADICIONADO_APOS_FECHAMENTO',
        'conferencia_carga_itens',
        v_volume.id,
        format(
          'Produto/volume %s adicionado após reabertura da sessão %s (NF %s) por %s (%s).',
          v_codigo_limpo,
          v_sessao.codigo_sessao,
          v_nf.numero_nf,
          v_user.nome,
          COALESCE(v_user.codigo_pessoal, 'ADM')
        ),
        NULL,
        jsonb_build_object(
          'sessao_id', v_sessao.id,
          'nota_fiscal_id', v_nf.id,
          'numero_nf', v_nf.numero_nf,
          'codigo_barras', v_codigo_limpo
        )
      );
    END IF;

    SELECT count(*)::int INTO v_conferidos
    FROM ds_transportes_wms.volumes
    WHERE nota_fiscal_id = v_nf.id AND conferido_entrada = true;

    v_nf_completa := (v_nf.quantidade_volumes_esperada > 0 AND v_conferidos >= v_nf.quantidade_volumes_esperada);

    UPDATE ds_transportes_wms.notas_fiscais
    SET quantidade_volumes_conferida_entrada = v_conferidos,
        status = CASE
          WHEN status IN ('ARMAZENADA', 'AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN status
          WHEN v_nf_completa THEN 'CONFERIDA'
          ELSE 'EM_CONFERENCIA'
        END,
        divergencia_observacao = CASE
          WHEN v_nf_completa THEN NULL
          ELSE divergencia_observacao
        END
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
            data_hora_fim = now(),
            fechada_em = now()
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

-- 6. Atualizar RPC de fechamento para gravar fechada_em e manter coerência após reabertura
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
  IF v_sessao.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sessão não encontrada.');
  END IF;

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
    SET status = CASE
          WHEN status IN ('ARMAZENADA', 'AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN status
          ELSE 'DIVERGENTE'
        END,
        divergencia_observacao = COALESCE(NULLIF(trim(p_observacao), ''), 'Falta de volume confirmada no encerramento da descarga.')
    WHERE sessao_entrada_id = p_sessao_id
      AND quantidade_volumes_conferida_entrada < quantidade_volumes_esperada;

    UPDATE ds_transportes_wms.sessoes_conferencia
    SET status = 'FINALIZADA_COM_DIVERGENCIA',
        data_hora_fim = now(),
        fechada_em = now(),
        observacoes_divergencia = p_observacao,
        divergencia_confirmada_por = v_actor.id,
        divergencia_confirmada_em = now()
    WHERE id = p_sessao_id;

    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'SESSAO_FINALIZADA_COM_DIVERGENCIA',
      'sessoes_conferencia',
      p_sessao_id,
      format('Conferência %s fechada com divergência confirmada por %s (%s). Obs: %s', v_sessao.codigo_sessao, v_actor.nome, COALESCE(v_actor.codigo_pessoal, 'ADM'), COALESCE(p_observacao, '-'))
    );
  ELSE
    UPDATE ds_transportes_wms.notas_fiscais
    SET status = CASE
          WHEN status IN ('ARMAZENADA', 'AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN status
          ELSE 'CONFERIDA'
        END,
        divergencia_observacao = NULL
    WHERE sessao_entrada_id = p_sessao_id;

    UPDATE ds_transportes_wms.sessoes_conferencia
    SET status = 'FINALIZADA',
        data_hora_fim = now(),
        fechada_em = now()
    WHERE id = p_sessao_id;

    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'SESSAO_FINALIZADA_CONFERIDA',
      'sessoes_conferencia',
      p_sessao_id,
      format('Conferência %s fechada 100%% conferida por %s (%s).', v_sessao.codigo_sessao, v_actor.nome, COALESCE(v_actor.codigo_pessoal, 'ADM'))
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'divergente', v_faltantes > 0);
END;
$$;

-- 7. RPC para reabrir conferência fechada exclusivamente em modo append-only (adicionar produtos)
CREATE OR REPLACE FUNCTION ds_transportes_wms.reabrir_sessao_entrada(
  p_sessao_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_actor ds_transportes_wms.usuarios;
  v_sessao ds_transportes_wms.sessoes_conferencia;
BEGIN
  SELECT * INTO v_actor FROM ds_transportes_wms_internal.current_active_usuario();
  IF v_actor.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Usuário inativo ou não autenticado.');
  END IF;

  IF NOT (ds_transportes_wms_internal.is_session_member(p_sessao_id) OR ds_transportes_wms_internal.is_active_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sem permissão para reabrir esta conferência.');
  END IF;

  SELECT * INTO v_sessao
  FROM ds_transportes_wms.sessoes_conferencia
  WHERE id = p_sessao_id AND ativo = true
  FOR UPDATE;

  IF v_sessao.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Sessão de conferência não encontrada.');
  END IF;

  IF v_sessao.tipo_operacao <> 'ENTRADA' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'A reabertura para inclusão aplica-se apenas a conferências de entrada.');
  END IF;

  IF v_sessao.status NOT IN ('FINALIZADA', 'FINALIZADA_COM_DIVERGENCIA') THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Esta conferência já está aberta para bipagem.');
  END IF;

  UPDATE ds_transportes_wms.sessoes_conferencia
  SET status = 'EM_CONFERENCIA',
      data_hora_fim = NULL,
      reaberta_count = COALESCE(reaberta_count, 0) + 1,
      reaberta_por = v_actor.id,
      reaberta_em = now()
  WHERE id = p_sessao_id;

  PERFORM ds_transportes_wms_internal.write_audit_log(
    'OPERACAO',
    'SESSAO_REABERTA_PARA_INCLUSAO',
    'sessoes_conferencia',
    p_sessao_id,
    format(
      'Sessão %s reaberta para adicionar produtos faltantes por %s (%s). Modo append-only (exclusões seguem bloqueadas sem ADM).',
      v_sessao.codigo_sessao,
      v_actor.nome,
      COALESCE(v_actor.codigo_pessoal, 'ADM')
    ),
    jsonb_build_object('status_anterior', v_sessao.status),
    jsonb_build_object('status_novo', 'EM_CONFERENCIA', 'reaberta_count', COALESCE(v_sessao.reaberta_count, 0) + 1)
  );

  RETURN jsonb_build_object('ok', true, 'reaberta_count', COALESCE(v_sessao.reaberta_count, 0) + 1);
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.reabrir_sessao_entrada(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.reabrir_sessao_entrada(uuid) TO authenticated;

-- 8. RPC Exclusiva de Backend (service_role) para remover item bipado somente após autenticação ADM válida + motivo
CREATE OR REPLACE FUNCTION ds_transportes_wms.remover_item_conferencia_adm(
  p_item_id uuid,
  p_admin_id uuid,
  p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $$
DECLARE
  v_adm ds_transportes_wms.usuarios;
  v_item ds_transportes_wms.conferencia_carga_itens;
  v_nf ds_transportes_wms.notas_fiscais;
  v_volume ds_transportes_wms.volumes;
  v_sessao ds_transportes_wms.sessoes_conferencia;
  v_motivo text := trim(COALESCE(p_motivo, ''));
  v_conferidos integer;
BEGIN
  IF char_length(v_motivo) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Informe um motivo válido (mínimo 3 caracteres) para a remoção.');
  END IF;

  SELECT * INTO v_adm
  FROM ds_transportes_wms.usuarios
  WHERE id = p_admin_id
    AND ativo = true
    AND excluido = false
    AND (perfil = 'ADMIN' OR is_master_admin = true);

  IF v_adm.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Somente um usuário ADMIN ativo pode autorizar a remoção de item bipado.');
  END IF;

  SELECT * INTO v_item
  FROM ds_transportes_wms.conferencia_carga_itens
  WHERE id = p_item_id AND removido = false
  FOR UPDATE;

  IF v_item.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Item da planilha não encontrado ou já removido.');
  END IF;

  SELECT * INTO v_volume FROM ds_transportes_wms.volumes WHERE id = v_item.volume_id FOR UPDATE;
  SELECT * INTO v_nf FROM ds_transportes_wms.notas_fiscais WHERE id = v_item.nota_fiscal_id FOR UPDATE;
  SELECT * INTO v_sessao FROM ds_transportes_wms.sessoes_conferencia WHERE id = v_item.sessao_id FOR UPDATE;

  IF v_volume.conferido_saida = true OR v_nf.status IN ('AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'message', 'Não é possível remover item de uma NF que já foi autorizada para envio ou expedida.'
    );
  END IF;

  UPDATE ds_transportes_wms.conferencia_carga_itens
  SET removido = true,
      removido_em = now(),
      removido_por_adm_id = v_adm.id,
      removido_por_adm_nome = v_adm.nome,
      removido_motivo = v_motivo
  WHERE id = v_item.id;

  UPDATE ds_transportes_wms.bipagens
  SET estornado = true,
      estornado_por = v_adm.id,
      estornado_em = now(),
      motivo_estorno = v_motivo
  WHERE (id = v_item.bipagem_id OR (volume_id = v_item.volume_id AND tipo_operacao = 'ENTRADA'))
    AND estornado = false;

  UPDATE ds_transportes_wms.volumes
  SET conferido_entrada = false,
      conferido_entrada_em = NULL,
      conferido_entrada_por = NULL,
      conferido_entrada_codigo = NULL
  WHERE id = v_item.volume_id;

  SELECT count(*)::int INTO v_conferidos
  FROM ds_transportes_wms.volumes
  WHERE nota_fiscal_id = v_nf.id
    AND ativo = true
    AND conferido_entrada = true;

  UPDATE ds_transportes_wms.notas_fiscais
  SET quantidade_volumes_conferida_entrada = v_conferidos,
      status = CASE
        WHEN status = 'ARMAZENADA' THEN 'ARMAZENADA'
        WHEN v_sessao.status IN ('ABERTA', 'EM_CONFERENCIA') THEN 'EM_CONFERENCIA'
        WHEN v_conferidos >= v_nf.quantidade_volumes_esperada THEN 'CONFERIDA'
        ELSE 'DIVERGENTE'
      END
  WHERE id = v_nf.id;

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
    'BIPAGEM_ANTIFRAUDE',
    'ITEM_REMOVIDO_COM_AUTH_ADM',
    'conferencia_carga_itens',
    v_item.id,
    v_adm.id,
    v_adm.nome,
    COALESCE(v_adm.codigo_pessoal, 'ADM'),
    v_adm.perfil::text,
    format(
      'Item %s (%s) da NF %s removido com autorização ADM de %s (%s). Bipagem original de %s (%s). Motivo: %s',
      v_item.codigo_barras,
      v_item.descricao_volume,
      v_item.numero_nf,
      v_adm.nome,
      v_adm.email,
      v_item.conferente_nome,
      v_item.conferente_codigo,
      v_motivo
    ),
    jsonb_build_object(
      'codigo_barras', v_item.codigo_barras,
      'numero_nf', v_item.numero_nf,
      'bipado_por', v_item.conferente_nome,
      'bipado_codigo', v_item.conferente_codigo,
      'bipado_em', v_item.bipado_em
    ),
    jsonb_build_object(
      'autorizado_por_adm_id', v_adm.id,
      'autorizado_por_adm_nome', v_adm.nome,
      'autorizado_por_adm_email', v_adm.email,
      'motivo', v_motivo,
      'conferidos_nf_atualizado', v_conferidos
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'message', format('Item %s removido da planilha com autorização do ADM %s.', v_item.codigo_barras, v_adm.nome)
  );
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.remover_item_conferencia_adm(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.remover_item_conferencia_adm(uuid, uuid, text) TO service_role;

-- 9. Habilitar Realtime nas novas tabelas
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.empresa_config;
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.conferencia_carga_itens;
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

COMMIT;
