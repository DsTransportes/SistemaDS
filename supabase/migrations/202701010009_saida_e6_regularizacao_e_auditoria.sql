-- ==============================================================================
-- Migration 0009: Regularização Administrativa E6, Carga/Veículo e Auditoria
-- ==============================================================================
-- 1. Atualiza CHECK de status de log_excecoes_saida para incluir 'REGULARIZADO'.
-- 2. Adiciona coluna carga_veiculo em movimentacoes_saida e log_excecoes_saida.
-- 3. Atualiza registrar_saida_e6 (com p_carga_veiculo DEFAULT NULL sem overload)
--    e estornar_ultimo_bip_e6.
-- 4. Cria is_valid_nfe_mod11 e RPC atômica regularizar_excecao_saida_e6
--    (Opção A: VINCULADO_NF com entrada retroativa + baixa; Opção B: AJUSTE_MANUAL).
-- ==============================================================================

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'ds_transportes_wms.log_excecoes_saida'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE ds_transportes_wms.log_excecoes_saida DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END
$$;

ALTER TABLE ds_transportes_wms.log_excecoes_saida
  ADD CONSTRAINT chk_log_excecoes_saida_status
  CHECK (status IN ('PENDENTE', 'EM_ANALISE', 'REGULARIZADO', 'RESOLVIDO', 'RESOLVIDA', 'DESCARTADO', 'CANCELADO'));

ALTER TABLE ds_transportes_wms.movimentacoes_saida
  ADD COLUMN IF NOT EXISTS carga_veiculo text;

ALTER TABLE ds_transportes_wms.log_excecoes_saida
  ADD COLUMN IF NOT EXISTS carga_veiculo text;

-- Validador Módulo 11 de chave de NF-e (44 dígitos) no banco
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.is_valid_nfe_mod11(p_chave text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE STRICT
SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp'
AS $$
DECLARE
  v_digits text := regexp_replace(p_chave, '\D', '', 'g');
  v_sum integer := 0;
  v_weight integer := 2;
  v_idx integer;
  v_rem integer;
  v_expected integer;
BEGIN
  IF v_digits !~ '^[0-9]{44}$' THEN
    RETURN false;
  END IF;

  FOR v_idx IN REVERSE 43..1 LOOP
    v_sum := v_sum + (substr(v_digits, v_idx, 1)::integer * v_weight);
    v_weight := CASE WHEN v_weight = 9 THEN 2 ELSE v_weight + 1 END;
  END LOOP;

  v_rem := v_sum % 11;
  v_expected := CASE WHEN v_rem < 2 THEN 0 ELSE 11 - v_rem END;

  RETURN substr(v_digits, 44, 1)::integer = v_expected;
END;
$$;

-- Garante execução do trigger de normalização de entradas_estoque mesmo por authenticated via RLS
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.normalize_entradas_estoque_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp'
AS $$
BEGIN
  NEW.codigo_item := upper(trim(regexp_replace(COALESCE(NEW.codigo_item, ''), '[[:cntrl:]]+', '', 'g')));
  NEW.codigo_item_norm := ds_transportes_wms_internal.normalize_wms_code(NEW.codigo_item);

  IF NULLIF(trim(COALESCE(NEW.codigo_alternativo, '')), '') IS NOT NULL THEN
    NEW.codigo_alternativo := upper(trim(regexp_replace(NEW.codigo_alternativo, '[[:cntrl:]]+', '', 'g')));
    NEW.codigo_alt_norm := ds_transportes_wms_internal.normalize_wms_code(NEW.codigo_alternativo);
  ELSE
    NEW.codigo_alternativo := NULL;
    NEW.codigo_alt_norm := NULL;
  END IF;

  NEW.atualizado_em := now();
  RETURN NEW;
END;
$$;

-- Atualiza registrar_saida_e6 para gravar também carga_veiculo (sem gerar sobrecarga PostgREST)
DROP FUNCTION IF EXISTS ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid);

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
      ds_transportes_wms_internal.is_active_admin()
      OR ds_transportes_wms_internal.has_permission('conferencia_saida')
      OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
    ) THEN
      RAISE EXCEPTION 'Permissão negada: usuário sem acesso à conferência/saída E6.'
        USING ERRCODE = '42501';
    END IF;

    IF p_conferente_id IS NOT NULL AND p_conferente_id <> v_caller.id AND NOT ds_transportes_wms_internal.is_active_admin() THEN
      RAISE EXCEPTION 'Não é permitido registrar saída em nome de outro conferente.'
        USING ERRCODE = '42501';
    END IF;

    v_conferente_id := COALESCE(p_conferente_id, v_caller.id);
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
    RAISE EXCEPTION 'Conferente de saída inválido ou inativo.'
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

REVOKE ALL ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid, text) TO service_role;

-- Propaga carga_veiculo no estorno também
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

-- RPC atômica de Regularização Administrativa de Exceções (Opção A: VINCULADO_NF | Opção B: AJUSTE_MANUAL)
CREATE OR REPLACE FUNCTION ds_transportes_wms.regularizar_excecao_saida_e6(
  p_excecao_id uuid,
  p_opcao text,
  p_nota_fiscal_id uuid DEFAULT NULL,
  p_chave_nfe text DEFAULT NULL,
  p_observacao text DEFAULT NULL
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
  v_admin ds_transportes_wms.usuarios;
  v_exc ds_transportes_wms.log_excecoes_saida;
  v_opcao text := upper(trim(COALESCE(p_opcao, '')));
  v_obs text := NULLIF(trim(COALESCE(p_observacao, '')), '');

  v_chave_clean text;
  v_nf ds_transportes_wms.notas_fiscais;
  v_uf_map jsonb := '{
    "11":"RO","12":"AC","13":"AM","14":"RR","15":"PA","16":"AP","17":"TO",
    "21":"MA","22":"PI","23":"CE","24":"RN","25":"PB","26":"PE","27":"AL",
    "28":"SE","29":"BA","31":"MG","32":"ES","33":"RJ","35":"SP","41":"PR",
    "42":"SC","43":"RS","50":"MS","51":"MT","52":"GO","53":"DF"
  }'::jsonb;
  v_uf_emit bpchar(2);
  v_dest_cidade text;
  v_dest_uf bpchar(2);

  v_code_norm text;
  v_entrada ds_transportes_wms.entradas_estoque;
  v_nf_item_unlinked uuid;
  v_new_saldo integer := 0;
  v_retroativa_criada boolean := false;
  v_mov_id uuid;
  v_cidade_efetiva text;
BEGIN
  -- 1) Autenticação e autorização administrativa estrita
  v_auth_uid := (SELECT auth.uid());

  IF v_auth_uid IS NOT NULL THEN
    SELECT * INTO v_admin FROM ds_transportes_wms_internal.current_active_usuario();
    IF v_admin.id IS NULL OR NOT ds_transportes_wms_internal.is_active_admin() THEN
      RAISE EXCEPTION 'Permissão negada: apenas perfil administrativo ativo pode regularizar exceções E6.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF v_jwt_role = 'service_role' THEN
    SELECT * INTO v_admin
    FROM ds_transportes_wms.usuarios u
    WHERE u.ativo = true AND u.excluido = false AND (u.is_master_admin = true OR u.perfil = 'ADMIN')
    ORDER BY u.is_master_admin DESC, u.criado_em ASC
    LIMIT 1;
    IF v_admin.id IS NULL THEN
      RAISE EXCEPTION 'Nenhum administrador ativo disponível para atribuir regularização via service_role.'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'Acesso negado: execute esta RPC apenas autenticado.'
      USING ERRCODE = '42501';
  END IF;

  IF v_opcao NOT IN ('VINCULADO_NF', 'AJUSTE_MANUAL') THEN
    RAISE EXCEPTION 'Opção de regularização inválida (use VINCULADO_NF ou AJUSTE_MANUAL).'
      USING ERRCODE = '22023';
  END IF;

  -- 2) Bloqueia exceção original para evitar dupla regularização concorrente
  SELECT * INTO v_exc
  FROM ds_transportes_wms.log_excecoes_saida
  WHERE id = p_excecao_id
  FOR UPDATE;

  IF v_exc.id IS NULL THEN
    RAISE EXCEPTION 'Exceção de saída não encontrada.'
      USING ERRCODE = '22023';
  END IF;

  IF v_exc.status NOT IN ('PENDENTE', 'EM_ANALISE') THEN
    RAISE EXCEPTION 'Esta exceção já foi regularizada ou encerrada (status atual: %).', v_exc.status
      USING ERRCODE = '22023';
  END IF;

  -- 3A) Opção A: Vincular a uma NF de entrada (entrada retroativa auditada + baixa + REGULARIZADO)
  IF v_opcao = 'VINCULADO_NF' THEN
    IF p_nota_fiscal_id IS NOT NULL THEN
      SELECT * INTO v_nf
      FROM ds_transportes_wms.notas_fiscais
      WHERE id = p_nota_fiscal_id AND ativo = true;

      IF v_nf.id IS NULL THEN
        RAISE EXCEPTION 'Nota Fiscal selecionada não encontrada ou inativa.'
          USING ERRCODE = '22023';
      END IF;
    ELSE
      v_chave_clean := regexp_replace(COALESCE(p_chave_nfe, ''), '\D', '', 'g');
      IF NOT ds_transportes_wms_internal.is_valid_nfe_mod11(v_chave_clean) THEN
        RAISE EXCEPTION 'Chave de acesso inválida: informe 44 dígitos válidos pelo Módulo 11.'
          USING ERRCODE = '22023';
      END IF;

      SELECT * INTO v_nf
      FROM ds_transportes_wms.notas_fiscais
      WHERE chave_acesso = v_chave_clean;

      IF v_nf.id IS NULL THEN
        v_uf_emit := COALESCE(v_uf_map ->> substr(v_chave_clean, 1, 2), 'SP')::bpchar(2);
        IF NULLIF(trim(COALESCE(v_exc.cidade_uf, '')), '') IS NOT NULL
           AND position('/' IN v_exc.cidade_uf) > 0
           AND char_length(regexp_replace(upper(trim(split_part(v_exc.cidade_uf, '/', 2))), '[^A-Z]', '', 'g')) = 2 THEN
          v_dest_cidade := NULLIF(trim(split_part(v_exc.cidade_uf, '/', 1)), '');
          v_dest_uf := regexp_replace(upper(trim(split_part(v_exc.cidade_uf, '/', 2))), '[^A-Z]', '', 'g')::bpchar(2);
        ELSE
          v_dest_cidade := 'A consultar';
          v_dest_uf := v_uf_emit;
        END IF;

        INSERT INTO ds_transportes_wms.notas_fiscais (
          chave_acesso,
          numero_nf,
          serie,
          uf_emitente,
          aamm_emissao,
          emitente_razao_social,
          emitente_cnpj,
          destinatario_nome,
          destinatario_documento,
          destinatario_cidade,
          destinatario_uf,
          origem_dados,
          status_consulta,
          status,
          quantidade_volumes_esperada,
          rota_id,
          cidade_uf,
          data_entrada,
          ativo
        ) VALUES (
          v_chave_clean,
          lpad((substr(v_chave_clean, 26, 9)::bigint)::text, 9, '0'),
          substr(v_chave_clean, 23, 3),
          v_uf_emit,
          substr(v_chave_clean, 3, 4),
          'Emitente CNPJ ' || substr(v_chave_clean, 7, 14),
          substr(v_chave_clean, 7, 14),
          'Pendente de consulta XML',
          '00000000000000',
          v_dest_cidade,
          v_dest_uf,
          'PENDENTE_XML',
          'PENDENTE_XML',
          'ARMAZENADA',
          1,
          v_exc.rota_id,
          COALESCE(NULLIF(v_exc.cidade_uf, ''), v_dest_cidade || '/' || v_dest_uf),
          LEAST(v_exc.data_hora_bip, now()),
          true
        )
        ON CONFLICT (chave_acesso) DO UPDATE
          SET atualizado_em = now()
        RETURNING * INTO v_nf;
      END IF;
    END IF;

    v_code_norm := ds_transportes_wms_internal.normalize_wms_code(v_exc.codigo_item);
    v_cidade_efetiva := COALESCE(NULLIF(trim(COALESCE(v_exc.cidade_uf, '')), ''), v_nf.cidade_uf, '');

    -- Verifica se a NF vinculada já possui saldo > 0 disponível para o item; caso contrário, cria entrada retroativa auditada
    SELECT e.* INTO v_entrada
    FROM ds_transportes_wms.entradas_estoque e
    WHERE e.nota_fiscal_id = v_nf.id
      AND e.ativo = true
      AND e.saldo_disponivel > 0
      AND (
        e.codigo_item_norm = v_code_norm
        OR e.codigo_alt_norm = v_code_norm
        OR upper(trim(e.codigo_item)) = upper(trim(v_exc.codigo_item))
      )
    ORDER BY e.data_entrada ASC, e.criado_em ASC, e.id ASC
    LIMIT 1
    FOR UPDATE OF e;

    IF v_entrada.id IS NOT NULL THEN
      UPDATE ds_transportes_wms.entradas_estoque
      SET saldo_disponivel = saldo_disponivel - 1,
          atualizado_em = now()
      WHERE id = v_entrada.id
      RETURNING saldo_disponivel INTO v_new_saldo;

      IF v_entrada.nf_item_id IS NOT NULL THEN
        UPDATE ds_transportes_wms.nf_itens
        SET saldo_disponivel = v_new_saldo
        WHERE id = v_entrada.nf_item_id;
      END IF;
    ELSE
      -- Verifica item da NF sem entrada vinculada ainda (para não violar UNIQUE nf_item_id)
      SELECT i.id INTO v_nf_item_unlinked
      FROM ds_transportes_wms.nf_itens i
      WHERE i.nf_id = v_nf.id
        AND i.ativo = true
        AND (
          ds_transportes_wms_internal.normalize_wms_code(COALESCE(i.c_ean, '')) = v_code_norm
          OR ds_transportes_wms_internal.normalize_wms_code(COALESCE(i.c_ean_trib, '')) = v_code_norm
          OR ds_transportes_wms_internal.normalize_wms_code(COALESCE(i.c_prod, '')) = v_code_norm
        )
        AND NOT EXISTS (
          SELECT 1 FROM ds_transportes_wms.entradas_estoque ee WHERE ee.nf_item_id = i.id
        )
      ORDER BY i.criado_em ASC
      LIMIT 1;

      INSERT INTO ds_transportes_wms.entradas_estoque (
        nota_fiscal_id,
        nf_item_id,
        codigo_item,
        codigo_item_norm,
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
        v_nf_item_unlinked,
        v_exc.codigo_item,
        v_code_norm,
        'Entrada retroativa auditada (Regularização E6)',
        v_nf.chave_acesso,
        NULLIF(v_cidade_efetiva, ''),
        COALESCE(v_exc.rota_id, v_nf.rota_id),
        1,
        0, -- +1 de entrada retroativa e baixa imediata (-1) da movimentação vinculada
        LEAST(v_exc.data_hora_bip, COALESCE(v_nf.data_entrada, v_exc.data_hora_bip)),
        true
      )
      RETURNING * INTO v_entrada;

      IF v_nf_item_unlinked IS NOT NULL THEN
        UPDATE ds_transportes_wms.nf_itens
        SET saldo_disponivel = 0,
            data_entrada = COALESCE(data_entrada, v_entrada.data_entrada)
        WHERE id = v_nf_item_unlinked;
      END IF;

      v_retroativa_criada := true;
      v_new_saldo := 0;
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
      v_exc.codigo_item,
      v_entrada.id,
      v_nf.chave_acesso,
      v_exc.rota_id,
      v_cidade_efetiva,
      v_exc.motorista_id,
      v_exc.conferente_saida_id,
      v_exc.carga_veiculo,
      v_exc.data_hora_bip,
      'OK'
    )
    RETURNING id INTO v_mov_id;

    UPDATE ds_transportes_wms.log_excecoes_saida
    SET status = 'REGULARIZADO',
        resolucao_tipo = 'VINCULADO_NF',
        chave_nfe_vinculada = v_nf.chave_acesso,
        observacao_adm = COALESCE(
          v_obs,
          format('Vinculado à NF %s com entrada retroativa e baixa de saldo auditada.', v_nf.numero_nf)
        ),
        resolvido_por_id = v_admin.id,
        resolvido_em = now()
    WHERE id = v_exc.id;

    PERFORM ds_transportes_wms_internal.write_audit_log(
      'OPERACAO',
      'SAIDA_E6_REGULARIZADA_VINCULO_NF',
      'log_excecoes_saida',
      v_exc.id,
      format(
        'Exceção E6 (%s • item %s) regularizada por %s (%s) via VINCULADO_NF (NF %s / entrada %s / saída %s).',
        v_exc.motivo,
        v_exc.codigo_item,
        v_admin.nome,
        COALESCE(v_admin.codigo_pessoal, 'ADM'),
        v_nf.numero_nf,
        v_entrada.id,
        v_mov_id
      ),
      jsonb_build_object('status', v_exc.status, 'motivo', v_exc.motivo),
      jsonb_build_object(
        'status', 'REGULARIZADO',
        'resolucao_tipo', 'VINCULADO_NF',
        'chave_nfe_vinculada', v_nf.chave_acesso,
        'entrada_id', v_entrada.id,
        'movimentacao_saida_id', v_mov_id,
        'entrada_retroativa_criada', v_retroativa_criada,
        'saldo_restante', v_new_saldo
      )
    );

    RETURN jsonb_build_object(
      'status', 'REGULARIZADO',
      'resolucao_tipo', 'VINCULADO_NF',
      'excecao_id', v_exc.id,
      'entrada_id', v_entrada.id,
      'movimentacao_id', v_mov_id,
      'chave_nfe_vinculada', v_nf.chave_acesso,
      'numero_nf', v_nf.numero_nf,
      'saldo_restante', v_new_saldo,
      'entrada_retroativa_criada', v_retroativa_criada
    );
  END IF;

  -- 3B) Opção B: Ajuste / erro manual (observação obrigatória)
  IF v_obs IS NULL OR char_length(v_obs) < 3 THEN
    RAISE EXCEPTION 'Observação obrigatória (mínimo 3 caracteres) para regularização por AJUSTE_MANUAL.'
      USING ERRCODE = '22023';
  END IF;

  UPDATE ds_transportes_wms.log_excecoes_saida
  SET status = 'REGULARIZADO',
      resolucao_tipo = 'AJUSTE_MANUAL',
      observacao_adm = v_obs,
      resolvido_por_id = v_admin.id,
      resolvido_em = now()
  WHERE id = v_exc.id;

  PERFORM ds_transportes_wms_internal.write_audit_log(
    'OPERACAO',
    'SAIDA_E6_REGULARIZADA_AJUSTE_MANUAL',
    'log_excecoes_saida',
    v_exc.id,
    format(
      'Exceção E6 (%s • item %s) regularizada manualmente por %s (%s). Motivo/Obs: %s',
      v_exc.motivo,
      v_exc.codigo_item,
      v_admin.nome,
      COALESCE(v_admin.codigo_pessoal, 'ADM'),
      v_obs
    ),
    jsonb_build_object('status', v_exc.status, 'motivo', v_exc.motivo),
    jsonb_build_object(
      'status', 'REGULARIZADO',
      'resolucao_tipo', 'AJUSTE_MANUAL',
      'observacao_adm', v_obs
    )
  );

  RETURN jsonb_build_object(
    'status', 'REGULARIZADO',
    'resolucao_tipo', 'AJUSTE_MANUAL',
    'excecao_id', v_exc.id
  );
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.regularizar_excecao_saida_e6(uuid, text, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ds_transportes_wms.regularizar_excecao_saida_e6(uuid, text, uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.regularizar_excecao_saida_e6(uuid, text, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.regularizar_excecao_saida_e6(uuid, text, uuid, text, text) TO service_role;
