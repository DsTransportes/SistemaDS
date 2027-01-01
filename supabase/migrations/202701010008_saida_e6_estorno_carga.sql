-- ==============================================================================
-- Migration 0008: Estorno Auditável da Etapa E6 (Append-Only Counter-Entry)
-- ==============================================================================
-- 1. Permite registros 'ESTORNO' append-only em movimentacoes_saida ligados por
--    estorno_de_id (UNIQUE) ao bip original, mantendo bloqueio total de UPDATE/DELETE.
-- 2. Atualiza sync_nf_item_to_entradas_estoque para descontar estornos do cálculo líquido.
-- 3. Cria RPC atômica estornar_ultimo_bip_e6 com trava anti-duplo-estorno e auditoria.
-- ==============================================================================

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'ds_transportes_wms.movimentacoes_saida'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE ds_transportes_wms.movimentacoes_saida DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END
$$;

ALTER TABLE ds_transportes_wms.movimentacoes_saida
  ADD CONSTRAINT chk_mov_saida_status CHECK (status IN ('OK', 'ESTORNO'));

ALTER TABLE ds_transportes_wms.movimentacoes_saida
  ADD COLUMN IF NOT EXISTS estorno_de_id uuid REFERENCES ds_transportes_wms.movimentacoes_saida(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS estorno_motivo text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mov_saida_estorno_de_id
  ON ds_transportes_wms.movimentacoes_saida (estorno_de_id);

-- Atualiza cálculo de saldo líquido em sync_nf_item_to_entradas_estoque para ignorar saídas estornadas
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.sync_nf_item_to_entradas_estoque()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp'
AS $$
DECLARE
  v_nf ds_transportes_wms.notas_fiscais;
  v_codigo_principal text;
  v_codigo_alt text;
  v_qtd_entrada integer;
  v_ja_expedidos integer := 0;
  v_saldo integer;
  v_data_ent timestamptz;
BEGIN
  IF NEW.ativo = false THEN
    UPDATE ds_transportes_wms.entradas_estoque
    SET ativo = false, atualizado_em = now()
    WHERE nf_item_id = NEW.id AND ativo = true;
    RETURN NEW;
  END IF;

  SELECT * INTO v_nf FROM ds_transportes_wms.notas_fiscais WHERE id = NEW.nf_id;
  IF v_nf.id IS NULL OR v_nf.ativo = false THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.q_conferida, 0) <= 0
     AND v_nf.status NOT IN ('CONFERIDA', 'ARMAZENADA', 'AUTORIZADA_PARA_ENVIO') THEN
    RETURN NEW;
  END IF;

  v_codigo_principal := CASE
    WHEN upper(trim(COALESCE(NEW.c_ean, ''))) NOT IN ('', 'SEM GTIN', 'SEMGTIN', 'SEM COD')
      THEN upper(trim(NEW.c_ean))
    WHEN upper(trim(COALESCE(NEW.c_ean_trib, ''))) NOT IN ('', 'SEM GTIN', 'SEMGTIN', 'SEM COD')
      THEN upper(trim(NEW.c_ean_trib))
    ELSE COALESCE(NULLIF(upper(trim(COALESCE(NEW.c_prod, ''))), ''), 'ITEM-' || left(NEW.id::text, 8))
  END;

  v_codigo_alt := CASE
    WHEN NULLIF(upper(trim(COALESCE(NEW.c_prod, ''))), '') IS NOT NULL
      AND upper(trim(NEW.c_prod)) <> v_codigo_principal
      THEN upper(trim(NEW.c_prod))
    ELSE NULL
  END;

  v_qtd_entrada := CASE
    WHEN COALESCE(NEW.q_conferida, 0) > 0 THEN GREATEST(1, floor(NEW.q_conferida)::int)
    ELSE GREATEST(1, round(COALESCE(NEW.q_com, 1))::int)
  END;

  SELECT count(*)::int INTO v_ja_expedidos
  FROM ds_transportes_wms.movimentacoes_saida ms
  JOIN ds_transportes_wms.entradas_estoque ee ON ee.id = ms.entrada_id
  WHERE ee.nf_item_id = NEW.id
    AND ms.status = 'OK'
    AND NOT EXISTS (
      SELECT 1
      FROM ds_transportes_wms.movimentacoes_saida rev
      WHERE rev.estorno_de_id = ms.id
        AND rev.status = 'ESTORNO'
    );

  IF v_nf.status = 'ENVIADA' AND COALESCE(v_ja_expedidos, 0) = 0 THEN
    v_saldo := 0;
  ELSE
    v_saldo := GREATEST(0, v_qtd_entrada - COALESCE(v_ja_expedidos, 0));
  END IF;
  v_data_ent := COALESCE(NEW.data_entrada, NEW.conferido_em, v_nf.data_entrada, v_nf.criado_em, NEW.criado_em, now());

  INSERT INTO ds_transportes_wms.entradas_estoque (
    nota_fiscal_id,
    nf_item_id,
    codigo_item,
    codigo_alternativo,
    codigo_item_norm,
    codigo_alt_norm,
    descricao,
    chave_nfe_origem,
    cidade_uf_destino,
    rota_id,
    quantidade_entrada,
    saldo_disponivel,
    data_entrada,
    ativo
  ) VALUES (
    v_nf.id,
    NEW.id,
    v_codigo_principal,
    v_codigo_alt,
    ds_transportes_wms_internal.normalize_wms_code(v_codigo_principal),
    CASE WHEN v_codigo_alt IS NOT NULL THEN ds_transportes_wms_internal.normalize_wms_code(v_codigo_alt) ELSE NULL END,
    COALESCE(NEW.x_prod, ''),
    v_nf.chave_acesso,
    COALESCE(v_nf.cidade_uf, trim(v_nf.destinatario_cidade) || '/' || upper(trim(v_nf.destinatario_uf))),
    v_nf.rota_id,
    v_qtd_entrada,
    v_saldo,
    v_data_ent,
    true
  )
  ON CONFLICT (nf_item_id) DO UPDATE SET
    codigo_item = EXCLUDED.codigo_item,
    codigo_alternativo = EXCLUDED.codigo_alternativo,
    codigo_item_norm = EXCLUDED.codigo_item_norm,
    codigo_alt_norm = EXCLUDED.codigo_alt_norm,
    descricao = EXCLUDED.descricao,
    chave_nfe_origem = EXCLUDED.chave_nfe_origem,
    cidade_uf_destino = EXCLUDED.cidade_uf_destino,
    rota_id = EXCLUDED.rota_id,
    quantidade_entrada = EXCLUDED.quantidade_entrada,
    saldo_disponivel = EXCLUDED.saldo_disponivel,
    ativo = true,
    atualizado_em = now();

  IF NEW.saldo_disponivel IS DISTINCT FROM v_saldo OR NEW.data_entrada IS NULL THEN
    UPDATE ds_transportes_wms.nf_itens
    SET saldo_disponivel = v_saldo,
        data_entrada = COALESCE(data_entrada, v_data_ent)
    WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

-- RPC atômica para estorno auditável ("Desfazer último bip") sem nunca apagar histórico
CREATE OR REPLACE FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(
  p_movimentacao_id uuid DEFAULT NULL,
  p_excecao_id uuid DEFAULT NULL,
  p_motivo text DEFAULT 'Estorno operacional no visor E6'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp'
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
  v_is_admin boolean := false;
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

    v_is_admin := ds_transportes_wms_internal.is_active_admin();
    IF NOT (
      v_is_admin
      OR ds_transportes_wms_internal.has_permission('conferencia_saida')
      OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
    ) THEN
      RAISE EXCEPTION 'Permissão negada: usuário sem acesso ao estorno da Etapa E6.'
        USING ERRCODE = '42501';
    END IF;
    v_actor_id := v_caller.id;
    v_actor_nome := v_caller.nome;
    v_actor_cod := COALESCE(v_caller.codigo_pessoal, 'ADM');
  ELSIF v_jwt_role = 'service_role' THEN
    v_is_admin := true;
  ELSE
    RAISE EXCEPTION 'Acesso negado: execute esta RPC apenas com usuário autenticado válido.'
      USING ERRCODE = '42501';
  END IF;

  IF (p_movimentacao_id IS NULL AND p_excecao_id IS NULL)
     OR (p_movimentacao_id IS NOT NULL AND p_excecao_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Informe exatamente um alvo para estorno (p_movimentacao_id OU p_excecao_id).'
      USING ERRCODE = '22023';
  END IF;

  -- Caso A: Estorno de movimentação OK (append-only counter-entry ESTORNO + devolução de saldo)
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

    IF NOT v_is_admin AND v_mov.conferente_saida_id <> v_caller.id THEN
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

  -- Caso B: Estorno de exceção PENDENTE (marca CANCELADO com trilha em auditoria, sem excluir)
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

  IF NOT v_is_admin AND v_exc.conferente_saida_id <> v_caller.id THEN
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

REVOKE ALL ON FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(uuid, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.estornar_ultimo_bip_e6(uuid, uuid, text) TO service_role;
