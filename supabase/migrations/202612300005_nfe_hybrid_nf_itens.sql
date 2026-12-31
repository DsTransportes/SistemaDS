-- ==============================================================================
-- Migration: Motor Híbrido NF-e (XML + API Infosimples + nf_itens + Cruzamento)
-- ==============================================================================

-- Novos valores de ENUM fora do bloco transacional para uso seguro abaixo
ALTER TYPE ds_transportes_wms.origem_dados_nf ADD VALUE IF NOT EXISTS 'XML_UPLOAD';
ALTER TYPE ds_transportes_wms.origem_dados_nf ADD VALUE IF NOT EXISTS 'EXTERNAL_API';
ALTER TYPE ds_transportes_wms.origem_dados_nf ADD VALUE IF NOT EXISTS 'MOCK';
ALTER TYPE ds_transportes_wms.origem_dados_nf ADD VALUE IF NOT EXISTS 'PENDENTE_XML';

BEGIN;

-- 1. Novos ENUMs para status de consulta da NF e status individual do produto
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'status_consulta_nf' AND n.nspname = 'ds_transportes_wms'
  ) THEN
    CREATE TYPE ds_transportes_wms.status_consulta_nf AS ENUM ('COMPLETA', 'RESUMIDA', 'PENDENTE_XML');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'status_nf_item' AND n.nspname = 'ds_transportes_wms'
  ) THEN
    CREATE TYPE ds_transportes_wms.status_nf_item AS ENUM ('PENDENTE', 'CONFERIDO', 'DIVERGENTE');
  END IF;
END $$;

-- 2. Novos campos na tabela principal de Notas Fiscais
ALTER TABLE ds_transportes_wms.notas_fiscais
  ADD COLUMN IF NOT EXISTS status_consulta ds_transportes_wms.status_consulta_nf NOT NULL DEFAULT 'COMPLETA',
  ADD COLUMN IF NOT EXISTS data_emissao timestamptz,
  ADD COLUMN IF NOT EXISTS transportadora_cnpj text,
  ADD COLUMN IF NOT EXISTS transportadora_nome text,
  ADD COLUMN IF NOT EXISTS ds_transportes_consta_na_nota boolean;

UPDATE ds_transportes_wms.notas_fiscais
SET status_consulta = 'PENDENTE_XML'
WHERE origem_dados::text IN ('PENDENTE_CONSULTA', 'PENDENTE_XML')
  AND status_consulta = 'COMPLETA';

-- Índice pendente apontado pelo Performance Advisor na tabela usuarios
CREATE INDEX IF NOT EXISTS idx_usuarios_excluido_por
  ON ds_transportes_wms.usuarios (excluido_por);

-- 3. Tabela de Produtos / Itens Individuais da NF (nf_itens)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.nf_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nf_id uuid NOT NULL REFERENCES ds_transportes_wms.notas_fiscais(id) ON DELETE RESTRICT,
  c_prod text NOT NULL DEFAULT '',
  c_ean text NOT NULL DEFAULT 'SEM GTIN',
  c_ean_trib text NOT NULL DEFAULT 'SEM GTIN',
  x_prod text NOT NULL CHECK (char_length(trim(x_prod)) >= 1),
  u_com text NOT NULL DEFAULT 'UN',
  q_com numeric(14, 4) NOT NULL DEFAULT 1 CHECK (q_com > 0),
  q_conferida numeric(14, 4) NOT NULL DEFAULT 0 CHECK (q_conferida >= 0),
  status ds_transportes_wms.status_nf_item NOT NULL DEFAULT 'PENDENTE',
  conferido_em timestamptz,
  conferido_por_id uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  conferido_por text,
  confirmado_manual boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_nf_itens_nf_id
  ON ds_transportes_wms.nf_itens (nf_id);

CREATE INDEX IF NOT EXISTS idx_nf_itens_c_ean
  ON ds_transportes_wms.nf_itens (c_ean);

CREATE INDEX IF NOT EXISTS idx_nf_itens_c_ean_trib
  ON ds_transportes_wms.nf_itens (c_ean_trib);

CREATE INDEX IF NOT EXISTS idx_nf_itens_conferido_por_id
  ON ds_transportes_wms.nf_itens (conferido_por_id);

DROP TRIGGER IF EXISTS trg_nf_itens_no_delete ON ds_transportes_wms.nf_itens;
CREATE TRIGGER trg_nf_itens_no_delete
  BEFORE DELETE ON ds_transportes_wms.nf_itens
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

ALTER TABLE ds_transportes_wms.nf_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "nf_itens_select_scoped" ON ds_transportes_wms.nf_itens;
CREATE POLICY "nf_itens_select_scoped"
  ON ds_transportes_wms.nf_itens
  FOR SELECT
  TO authenticated
  USING (
    ativo = true
    AND EXISTS (
      SELECT 1 FROM ds_transportes_wms.notas_fiscais nf
      WHERE nf.id = nf_id
    )
  );

DROP POLICY IF EXISTS "nf_itens_insert_active_user" ON ds_transportes_wms.nf_itens;
CREATE POLICY "nf_itens_insert_active_user"
  ON ds_transportes_wms.nf_itens
  FOR INSERT
  TO authenticated
  WITH CHECK (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS "nf_itens_update_scoped" ON ds_transportes_wms.nf_itens;
CREATE POLICY "nf_itens_update_scoped"
  ON ds_transportes_wms.nf_itens
  FOR UPDATE
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR EXISTS (
      SELECT 1 FROM ds_transportes_wms.notas_fiscais nf
      WHERE nf.id = nf_id
        AND (
          (nf.sessao_entrada_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(nf.sessao_entrada_id))
          OR (nf.sessao_saida_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(nf.sessao_saida_id))
        )
    )
  )
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR EXISTS (
      SELECT 1 FROM ds_transportes_wms.notas_fiscais nf
      WHERE nf.id = nf_id
        AND (
          (nf.sessao_entrada_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(nf.sessao_entrada_id))
          OR (nf.sessao_saida_id IS NOT NULL AND ds_transportes_wms_internal.is_session_member(nf.sessao_saida_id))
        )
    )
  );

GRANT SELECT, INSERT, UPDATE ON ds_transportes_wms.nf_itens TO authenticated;

-- 4. Adaptar conferencia_carga_itens para suportar também bipagens individuais de produto (nf_item_id)
ALTER TABLE ds_transportes_wms.conferencia_carga_itens
  ALTER COLUMN volume_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS nf_item_id uuid REFERENCES ds_transportes_wms.nf_itens(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_carga_itens_nf_item_id
  ON ds_transportes_wms.conferencia_carga_itens (nf_item_id);

DROP INDEX IF EXISTS ds_transportes_wms.uq_carga_itens_volume_ativo;
CREATE UNIQUE INDEX IF NOT EXISTS uq_carga_itens_volume_ativo
  ON ds_transportes_wms.conferencia_carga_itens (volume_id)
  WHERE volume_id IS NOT NULL AND removido = false;

-- 5. RPC de conferência/cruzamento de item individual de NF (EAN ou Confirmação Manual)
CREATE OR REPLACE FUNCTION ds_transportes_wms.conferir_item_nf_entrada(
  p_sessao_id uuid,
  p_codigo_barras text DEFAULT NULL,
  p_item_id uuid DEFAULT NULL,
  p_confirmacao_manual boolean DEFAULT false,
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
  v_item ds_transportes_wms.nf_itens;
  v_nf ds_transportes_wms.notas_fiscais;
  v_code text := upper(trim(COALESCE(p_codigo_barras, '')));
  v_next_qtd numeric(14, 4);
  v_item_concluido boolean;
  v_pending_items integer;
  v_pos_fechamento boolean := false;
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

  IF v_sessao.tipo_operacao <> 'ENTRADA' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_STATE', 'message', 'Conferência por item aplica-se à entrada de carga.');
  END IF;

  IF NOT ds_transportes_wms_internal.is_session_member(p_sessao_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN', 'message', 'Você não faz parte desta conferência.');
  END IF;

  IF v_sessao.status NOT IN ('ABERTA', 'EM_CONFERENCIA') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_STATE', 'message', 'Conferência fechada. Clique em "Reabrir para Adicionar Produtos".');
  END IF;

  v_pos_fechamento := (COALESCE(v_sessao.reaberta_count, 0) > 0);

  IF p_item_id IS NOT NULL AND p_confirmacao_manual THEN
    SELECT i.* INTO v_item
    FROM ds_transportes_wms.nf_itens i
    JOIN ds_transportes_wms.notas_fiscais nf ON nf.id = i.nf_id
    WHERE i.id = p_item_id
      AND i.ativo = true
      AND nf.sessao_entrada_id = v_sessao.id
    FOR UPDATE OF i;

    IF v_item.id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'VOLUME_NOT_IN_SESSION', 'message', 'Item não pertence a esta NF.');
    END IF;

    IF v_item.q_conferida >= v_item.q_com THEN
      RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE_SCAN', 'message', format('Produto %s já está 100%% conferido.', v_item.x_prod));
    END IF;

    v_next_qtd := v_item.q_com;
  ELSE
    IF v_code = '' OR v_code IN ('SEM GTIN', 'SEMGTIN') THEN
      RETURN jsonb_build_object('ok', false, 'code', 'VOLUME_NOT_IN_SESSION', 'message', 'Item sem código de barras válido. Use confirmação manual na descrição.');
    END IF;

    SELECT i.* INTO v_item
    FROM ds_transportes_wms.nf_itens i
    JOIN ds_transportes_wms.notas_fiscais nf ON nf.id = i.nf_id
    WHERE nf.sessao_entrada_id = v_sessao.id
      AND i.ativo = true
      AND (upper(trim(i.c_ean)) = v_code OR upper(trim(i.c_ean_trib)) = v_code)
      AND i.q_conferida < i.q_com
    ORDER BY nf.criado_em ASC, i.criado_em ASC
    LIMIT 1
    FOR UPDATE OF i;

    IF v_item.id IS NULL THEN
      -- Verifica se já foi 100% conferido nesta sessão ou se realmente não pertence às NFs
      IF EXISTS (
        SELECT 1
        FROM ds_transportes_wms.nf_itens i2
        JOIN ds_transportes_wms.notas_fiscais nf2 ON nf2.id = i2.nf_id
        WHERE nf2.sessao_entrada_id = v_sessao.id
          AND i2.ativo = true
          AND (upper(trim(i2.c_ean)) = v_code OR upper(trim(i2.c_ean_trib)) = v_code)
      ) THEN
        PERFORM ds_transportes_wms_internal.write_audit_log(
          'BIPAGEM_ANTIFRAUDE',
          'TENTATIVA_BIP_DUPLICADO',
          'nf_itens',
          p_sessao_id,
          format('Bipagem excedente bloqueada: EAN %s já teve 100%% da quantidade esperada conferida na sessão %s.', v_code, v_sessao.codigo_sessao)
        );
        RETURN jsonb_build_object(
          'ok', false,
          'code', 'DUPLICATE_SCAN',
          'message', format('ALERTA: Quantidade esperada do código %s já foi 100%% conferida nesta NF!', v_code)
        );
      END IF;

      PERFORM ds_transportes_wms_internal.write_audit_log(
        'BIPAGEM_ANTIFRAUDE',
        'TENTATIVA_BIP_INVALIDO',
        'nf_itens',
        p_sessao_id,
        format('Código %s rejeitado na sessão %s: Item não pertence a esta NF.', v_code, v_sessao.codigo_sessao)
      );
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'VOLUME_NOT_IN_SESSION',
        'message', 'Item não pertence a esta NF'
      );
    END IF;

    v_next_qtd := LEAST(v_item.q_com, v_item.q_conferida + 1);
  END IF;

  SELECT * INTO v_nf FROM ds_transportes_wms.notas_fiscais WHERE id = v_item.nf_id FOR UPDATE;
  v_item_concluido := (v_next_qtd >= v_item.q_com);

  UPDATE ds_transportes_wms.nf_itens
  SET q_conferida = v_next_qtd,
      status = CASE WHEN v_item_concluido THEN 'CONFERIDO'::ds_transportes_wms.status_nf_item ELSE 'PENDENTE'::ds_transportes_wms.status_nf_item END,
      conferido_em = now(),
      conferido_por_id = v_user.id,
      conferido_por = COALESCE(v_user.codigo_pessoal, 'ADM'),
      confirmado_manual = (confirmado_manual OR COALESCE(p_confirmacao_manual, false)),
      atualizado_em = now()
  WHERE id = v_item.id;

  -- Registra imediatamente na Planilha Consolidada da Carga
  INSERT INTO ds_transportes_wms.conferencia_carga_itens (
    sessao_id,
    nota_fiscal_id,
    numero_nf,
    volume_id,
    nf_item_id,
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
    NULL,
    v_item.id,
    NULL,
    CASE WHEN p_confirmacao_manual THEN COALESCE(NULLIF(v_item.c_ean, 'SEM GTIN'), v_item.c_prod, 'MANUAL') ELSE v_code END,
    format('%s (%s/%s %s)%s', v_item.x_prod, trim(trailing '.' from trim(trailing '0' from v_next_qtd::text)), trim(trailing '.' from trim(trailing '0' from v_item.q_com::text)), v_item.u_com, CASE WHEN p_confirmacao_manual THEN ' [confirmação manual]' ELSE '' END),
    v_user.id,
    v_user.nome,
    COALESCE(v_user.codigo_pessoal, 'ADM'),
    v_sessao.placa_veiculo,
    v_sessao.motorista_nome,
    p_metodo_leitura,
    v_pos_fechamento,
    now()
  );

  IF p_confirmacao_manual THEN
    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'ITEM_NF_CONFIRMACAO_MANUAL',
      'nf_itens',
      v_item.id,
      format(
        'Produto %s (%s) da NF %s recebeu confirmação manual por %s (%s) (%s %s).',
        v_item.x_prod,
        v_item.c_ean,
        v_nf.numero_nf,
        v_user.nome,
        COALESCE(v_user.codigo_pessoal, 'ADM'),
        v_item.q_com,
        v_item.u_com
      )
    );
  END IF;

  IF v_pos_fechamento THEN
    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'ITEM_ADICIONADO_APOS_FECHAMENTO',
      'conferencia_carga_itens',
      v_item.id,
      format(
        'Produto %s (%s) conferido após reabertura da sessão %s (NF %s) por %s (%s).',
        v_item.x_prod,
        COALESCE(NULLIF(v_code, ''), v_item.c_prod),
        v_sessao.codigo_sessao,
        v_nf.numero_nf,
        v_user.nome,
        COALESCE(v_user.codigo_pessoal, 'ADM')
      )
    );
  END IF;

  SELECT count(*)::int INTO v_pending_items
  FROM ds_transportes_wms.nf_itens
  WHERE nf_id = v_nf.id
    AND ativo = true
    AND status <> 'CONFERIDO';

  IF v_pending_items = 0 THEN
    UPDATE ds_transportes_wms.notas_fiscais
    SET quantidade_volumes_conferida_entrada = GREATEST(quantidade_volumes_conferida_entrada, quantidade_volumes_esperada),
        status = CASE
          WHEN status IN ('ARMAZENADA', 'AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN status
          ELSE 'CONFERIDA'
        END,
        divergencia_observacao = NULL
    WHERE id = v_nf.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'SCANNED',
    'nf_id', v_nf.id,
    'numero_nf', v_nf.numero_nf,
    'item_id', v_item.id,
    'x_prod', v_item.x_prod,
    'q_conferida', v_next_qtd,
    'q_com', v_item.q_com,
    'nf_completa', (v_pending_items = 0),
    'codigo_pessoal', v_user.codigo_pessoal
  );
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.conferir_item_nf_entrada(uuid, text, uuid, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.conferir_item_nf_entrada(uuid, text, uuid, boolean, text) TO authenticated;

-- 6. Atualizar remover_item_conferencia_adm para reverter tanto volumes quanto nf_itens com autorização ADM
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
  v_nf_item ds_transportes_wms.nf_itens;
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

  SELECT * INTO v_nf FROM ds_transportes_wms.notas_fiscais WHERE id = v_item.nota_fiscal_id FOR UPDATE;
  SELECT * INTO v_sessao FROM ds_transportes_wms.sessoes_conferencia WHERE id = v_item.sessao_id FOR UPDATE;

  IF v_nf.status IN ('AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'message', 'Não é possível remover item de uma NF que já foi autorizada para envio ou expedida.'
    );
  END IF;

  IF v_item.volume_id IS NOT NULL THEN
    SELECT * INTO v_volume FROM ds_transportes_wms.volumes WHERE id = v_item.volume_id FOR UPDATE;
    IF v_volume.conferido_saida = true THEN
      RETURN jsonb_build_object(
        'ok', false,
        'message', 'Volume já conferido na saída não pode ter entrada removida.'
      );
    END IF;
  END IF;

  UPDATE ds_transportes_wms.conferencia_carga_itens
  SET removido = true,
      removido_em = now(),
      removido_por_adm_id = v_adm.id,
      removido_por_adm_nome = v_adm.nome,
      removido_motivo = v_motivo
  WHERE id = v_item.id;

  IF v_item.volume_id IS NOT NULL THEN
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
  END IF;

  IF v_item.nf_item_id IS NOT NULL THEN
    SELECT * INTO v_nf_item FROM ds_transportes_wms.nf_itens WHERE id = v_item.nf_item_id FOR UPDATE;
    IF v_nf_item.id IS NOT NULL THEN
      UPDATE ds_transportes_wms.nf_itens
      SET q_conferida = GREATEST(0, q_conferida - 1),
          status = 'PENDENTE'::ds_transportes_wms.status_nf_item,
          confirmado_manual = CASE WHEN q_conferida - 1 <= 0 THEN false ELSE confirmado_manual END,
          atualizado_em = now()
      WHERE id = v_nf_item.id;
    END IF;
  END IF;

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
        WHEN EXISTS (
          SELECT 1 FROM ds_transportes_wms.nf_itens i
          WHERE i.nf_id = v_nf.id AND i.ativo = true
        ) AND NOT EXISTS (
          SELECT 1 FROM ds_transportes_wms.nf_itens i
          WHERE i.nf_id = v_nf.id AND i.ativo = true AND i.status <> 'CONFERIDO'
        ) THEN 'CONFERIDA'
        WHEN NOT EXISTS (
          SELECT 1 FROM ds_transportes_wms.nf_itens i
          WHERE i.nf_id = v_nf.id AND i.ativo = true
        ) AND v_conferidos >= v_nf.quantidade_volumes_esperada THEN 'CONFERIDA'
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

-- 7. Atualizar finalizar_sessao_conferencia para considerar também nf_itens pendentes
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
  FROM ds_transportes_wms.notas_fiscais nf
  WHERE nf.sessao_entrada_id = p_sessao_id
    AND (
      (
        EXISTS (SELECT 1 FROM ds_transportes_wms.nf_itens i WHERE i.nf_id = nf.id AND i.ativo = true)
        AND EXISTS (SELECT 1 FROM ds_transportes_wms.nf_itens i WHERE i.nf_id = nf.id AND i.ativo = true AND i.status <> 'CONFERIDO')
      )
      OR (
        NOT EXISTS (SELECT 1 FROM ds_transportes_wms.nf_itens i WHERE i.nf_id = nf.id AND i.ativo = true)
        AND nf.quantidade_volumes_conferida_entrada < nf.quantidade_volumes_esperada
      )
    );

  IF v_faltantes > 0 AND NOT p_confirmar_divergencia THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'DIVERGENCE_CONFIRMATION_REQUIRED',
      'faltantes', v_faltantes,
      'message', 'Existem volumes ou produtos pendentes nas notas fiscais. Confirme explicitamente a divergência para fechar.'
    );
  END IF;

  IF v_faltantes > 0 THEN
    UPDATE ds_transportes_wms.nf_itens i
    SET status = 'DIVERGENTE'::ds_transportes_wms.status_nf_item,
        atualizado_em = now()
    FROM ds_transportes_wms.notas_fiscais nf
    WHERE i.nf_id = nf.id
      AND nf.sessao_entrada_id = p_sessao_id
      AND i.ativo = true
      AND i.status = 'PENDENTE';

    UPDATE ds_transportes_wms.notas_fiscais nf
    SET status = CASE
          WHEN nf.status IN ('ARMAZENADA', 'AUTORIZADA_PARA_ENVIO', 'ENVIADA') THEN nf.status
          ELSE 'DIVERGENTE'
        END,
        divergencia_observacao = COALESCE(NULLIF(trim(p_observacao), ''), 'Falta de volume/produto confirmada no encerramento da descarga.')
    WHERE nf.sessao_entrada_id = p_sessao_id
      AND (
        EXISTS (SELECT 1 FROM ds_transportes_wms.nf_itens i WHERE i.nf_id = nf.id AND i.ativo = true AND i.status = 'DIVERGENTE')
        OR (
          NOT EXISTS (SELECT 1 FROM ds_transportes_wms.nf_itens i WHERE i.nf_id = nf.id AND i.ativo = true)
          AND nf.quantidade_volumes_conferida_entrada < nf.quantidade_volumes_esperada
        )
      );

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

-- 8. Realtime em nf_itens
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.nf_itens;
  END IF;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

COMMIT;
