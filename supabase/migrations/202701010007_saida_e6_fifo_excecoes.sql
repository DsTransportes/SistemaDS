-- ==============================================================================
-- Migration 0007: Arquitetura de Saída Etapa E6 (FIFO sem trava por NF)
-- ==============================================================================
-- 1. Revisão e extensão idempotente das tabelas: rotas, motoristas, notas_fiscais,
--    sessoes_conferencia, nf_itens, entradas_estoque e usuarios.
-- 2. Tabela append-only movimentacoes_saida (bloqueio de UPDATE/DELETE).
-- 3. Tabela log_excecoes_saida com índice (status, data_hora_bip DESC).
-- 4. RPC atômica registrar_saida_e6 com FIFO + FOR UPDATE SKIP LOCKED + exceções.
-- 5. RLS estrita e permissões explícitas apenas para usuários autenticados válidos.
-- ==============================================================================

-- Corrigir search_path mutável nas funções auxiliares internas (Security Advisor)
ALTER FUNCTION ds_transportes_wms_internal.normalize_fraction_tag(text)
  SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp';

ALTER FUNCTION ds_transportes_wms_internal.normalize_wms_code(text)
  SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp';

ALTER FUNCTION ds_transportes_wms_internal.normalize_search_text(text)
  SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp';

-- ------------------------------------------------------------------------------
-- 1. Tabelas estruturais faltantes: motoristas e rotas + revisão de existentes
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ds_transportes_wms.motoristas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL CHECK (char_length(trim(nome)) >= 2),
  cpf text,
  cnh text,
  telefone text,
  placa_veiculo text,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_motoristas_criado_por
  ON ds_transportes_wms.motoristas (criado_por);

CREATE INDEX IF NOT EXISTS idx_motoristas_ativo_nome
  ON ds_transportes_wms.motoristas (nome)
  WHERE ativo = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_motoristas_cpf_ativo
  ON ds_transportes_wms.motoristas (cpf)
  WHERE cpf IS NOT NULL AND ativo = true;

DROP TRIGGER IF EXISTS trg_motoristas_no_delete ON ds_transportes_wms.motoristas;
CREATE TRIGGER trg_motoristas_no_delete
  BEFORE DELETE ON ds_transportes_wms.motoristas
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

CREATE TABLE IF NOT EXISTS ds_transportes_wms.rotas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text,
  nome text NOT NULL CHECK (char_length(trim(nome)) >= 2),
  cidade_uf text NOT NULL CHECK (char_length(trim(cidade_uf)) >= 3),
  uf bpchar(2),
  motorista_padrao_id uuid REFERENCES ds_transportes_wms.motoristas(id) ON DELETE RESTRICT,
  placa_veiculo text,
  status text NOT NULL DEFAULT 'AUTORIZADA'
    CHECK (status IN ('PLANEJADA', 'AUTORIZADA', 'EM_EXPEDICAO', 'FINALIZADA', 'CANCELADA')),
  autorizada_por_id uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  autorizada_em timestamptz,
  observacao text,
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rotas_motorista_padrao_id
  ON ds_transportes_wms.rotas (motorista_padrao_id);

CREATE INDEX IF NOT EXISTS idx_rotas_autorizada_por_id
  ON ds_transportes_wms.rotas (autorizada_por_id);

CREATE INDEX IF NOT EXISTS idx_rotas_cidade_uf_status
  ON ds_transportes_wms.rotas (cidade_uf, status)
  WHERE ativo = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_rotas_codigo_ativo
  ON ds_transportes_wms.rotas (codigo)
  WHERE codigo IS NOT NULL AND ativo = true;

DROP TRIGGER IF EXISTS trg_rotas_no_delete ON ds_transportes_wms.rotas;
CREATE TRIGGER trg_rotas_no_delete
  BEFORE DELETE ON ds_transportes_wms.rotas
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

-- Extensão idempotente de sessoes_conferencia e notas_fiscais para vincular Rota/Motorista/Cidade-UF
ALTER TABLE ds_transportes_wms.sessoes_conferencia
  ADD COLUMN IF NOT EXISTS rota_id uuid REFERENCES ds_transportes_wms.rotas(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS motorista_id uuid REFERENCES ds_transportes_wms.motoristas(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_sessoes_rota_id
  ON ds_transportes_wms.sessoes_conferencia (rota_id);

CREATE INDEX IF NOT EXISTS idx_sessoes_motorista_id
  ON ds_transportes_wms.sessoes_conferencia (motorista_id);

ALTER TABLE ds_transportes_wms.notas_fiscais
  ADD COLUMN IF NOT EXISTS rota_id uuid REFERENCES ds_transportes_wms.rotas(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS cidade_uf text,
  ADD COLUMN IF NOT EXISTS data_entrada timestamptz;

CREATE INDEX IF NOT EXISTS idx_notas_fiscais_rota_id
  ON ds_transportes_wms.notas_fiscais (rota_id);

CREATE INDEX IF NOT EXISTS idx_notas_fiscais_cidade_uf_ativo
  ON ds_transportes_wms.notas_fiscais (cidade_uf)
  WHERE ativo = true;

UPDATE ds_transportes_wms.notas_fiscais
SET cidade_uf = CASE
      WHEN NULLIF(trim(COALESCE(destinatario_cidade, '')), '') IS NOT NULL
       AND NULLIF(trim(COALESCE(destinatario_uf, '')), '') IS NOT NULL
        THEN trim(destinatario_cidade) || '/' || upper(trim(destinatario_uf))
      ELSE cidade_uf
    END,
    data_entrada = COALESCE(data_entrada, criado_em)
WHERE (cidade_uf IS NULL AND destinatario_cidade IS NOT NULL AND destinatario_uf IS NOT NULL)
   OR data_entrada IS NULL;

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.populate_nf_cidade_uf()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'ds_transportes_wms', 'pg_temp'
AS $$
BEGIN
  IF NULLIF(trim(COALESCE(NEW.destinatario_cidade, '')), '') IS NOT NULL
     AND NULLIF(trim(COALESCE(NEW.destinatario_uf, '')), '') IS NOT NULL THEN
    NEW.cidade_uf := trim(NEW.destinatario_cidade) || '/' || upper(trim(NEW.destinatario_uf));
  END IF;
  IF NEW.data_entrada IS NULL THEN
    NEW.data_entrada := COALESCE(NEW.criado_em, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notas_fiscais_populate_cidade_uf ON ds_transportes_wms.notas_fiscais;
CREATE TRIGGER trg_notas_fiscais_populate_cidade_uf
  BEFORE INSERT OR UPDATE OF destinatario_cidade, destinatario_uf, data_entrada ON ds_transportes_wms.notas_fiscais
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.populate_nf_cidade_uf();

-- Extensão idempotente de nf_itens para rastreio direto de saldo e data de entrada
ALTER TABLE ds_transportes_wms.nf_itens
  ADD COLUMN IF NOT EXISTS saldo_disponivel integer CHECK (saldo_disponivel IS NULL OR saldo_disponivel >= 0),
  ADD COLUMN IF NOT EXISTS data_entrada timestamptz;

-- Tabela canônica de Entradas / Saldo FIFO por item (alimentada automaticamente por nf_itens ou inserção direta)
CREATE TABLE IF NOT EXISTS ds_transportes_wms.entradas_estoque (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nota_fiscal_id uuid REFERENCES ds_transportes_wms.notas_fiscais(id) ON DELETE RESTRICT,
  nf_item_id uuid UNIQUE REFERENCES ds_transportes_wms.nf_itens(id) ON DELETE RESTRICT,
  codigo_item text NOT NULL CHECK (char_length(trim(codigo_item)) >= 1),
  codigo_alternativo text,
  codigo_item_norm text NOT NULL,
  codigo_alt_norm text,
  descricao text NOT NULL DEFAULT '',
  chave_nfe_origem text NOT NULL DEFAULT '',
  cidade_uf_destino text,
  rota_id uuid REFERENCES ds_transportes_wms.rotas(id) ON DELETE RESTRICT,
  quantidade_entrada integer NOT NULL CHECK (quantidade_entrada >= 0),
  saldo_disponivel integer NOT NULL CHECK (saldo_disponivel >= 0),
  data_entrada timestamptz NOT NULL DEFAULT now(),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entradas_estoque_nf_id
  ON ds_transportes_wms.entradas_estoque (nota_fiscal_id);

CREATE INDEX IF NOT EXISTS idx_entradas_estoque_rota_id
  ON ds_transportes_wms.entradas_estoque (rota_id);

CREATE INDEX IF NOT EXISTS idx_entradas_estoque_fifo_norm
  ON ds_transportes_wms.entradas_estoque (codigo_item_norm, data_entrada ASC, criado_em ASC, id ASC)
  WHERE ativo = true AND saldo_disponivel > 0;

CREATE INDEX IF NOT EXISTS idx_entradas_estoque_fifo_alt
  ON ds_transportes_wms.entradas_estoque (codigo_alt_norm, data_entrada ASC, criado_em ASC, id ASC)
  WHERE ativo = true AND saldo_disponivel > 0 AND codigo_alt_norm IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entradas_estoque_exists_norm
  ON ds_transportes_wms.entradas_estoque (codigo_item_norm)
  WHERE ativo = true;

CREATE INDEX IF NOT EXISTS idx_entradas_estoque_exists_alt
  ON ds_transportes_wms.entradas_estoque (codigo_alt_norm)
  WHERE ativo = true AND codigo_alt_norm IS NOT NULL;

DROP TRIGGER IF EXISTS trg_entradas_estoque_no_delete ON ds_transportes_wms.entradas_estoque;
CREATE TRIGGER trg_entradas_estoque_no_delete
  BEFORE DELETE ON ds_transportes_wms.entradas_estoque
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

-- Normalização automática ao inserir/atualizar entradas_estoque
CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.normalize_entradas_estoque_row()
RETURNS trigger
LANGUAGE plpgsql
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

DROP TRIGGER IF EXISTS trg_entradas_estoque_normalize ON ds_transportes_wms.entradas_estoque;
CREATE TRIGGER trg_entradas_estoque_normalize
  BEFORE INSERT OR UPDATE OF codigo_item, codigo_alternativo ON ds_transportes_wms.entradas_estoque
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.normalize_entradas_estoque_row();

-- ------------------------------------------------------------------------------
-- 2. Tabela append-only movimentacoes_saida
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ds_transportes_wms.movimentacoes_saida (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_item text NOT NULL CHECK (char_length(trim(codigo_item)) >= 1),
  entrada_id uuid NOT NULL REFERENCES ds_transportes_wms.entradas_estoque(id) ON DELETE RESTRICT,
  chave_nfe_origem text NOT NULL DEFAULT '',
  rota_id uuid REFERENCES ds_transportes_wms.rotas(id) ON DELETE RESTRICT,
  cidade_uf text NOT NULL DEFAULT '',
  motorista_id uuid REFERENCES ds_transportes_wms.motoristas(id) ON DELETE RESTRICT,
  conferente_saida_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  data_hora_saida timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'OK' CHECK (status IN ('OK'))
);

CREATE INDEX IF NOT EXISTS idx_mov_saida_entrada_id
  ON ds_transportes_wms.movimentacoes_saida (entrada_id);

CREATE INDEX IF NOT EXISTS idx_mov_saida_rota_id
  ON ds_transportes_wms.movimentacoes_saida (rota_id);

CREATE INDEX IF NOT EXISTS idx_mov_saida_motorista_id
  ON ds_transportes_wms.movimentacoes_saida (motorista_id);

CREATE INDEX IF NOT EXISTS idx_mov_saida_conferente_id
  ON ds_transportes_wms.movimentacoes_saida (conferente_saida_id);

CREATE INDEX IF NOT EXISTS idx_mov_saida_data_hora
  ON ds_transportes_wms.movimentacoes_saida (data_hora_saida DESC);

CREATE INDEX IF NOT EXISTS idx_mov_saida_codigo_data
  ON ds_transportes_wms.movimentacoes_saida (codigo_item, data_hora_saida DESC);

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.prevent_movimentacoes_saida_tampering()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'ds_transportes_wms', 'pg_temp'
AS $$
BEGIN
  RAISE EXCEPTION 'A tabela movimentacoes_saida é estritamente append-only (UPDATE e DELETE bloqueados).'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_movimentacoes_saida_append_only ON ds_transportes_wms.movimentacoes_saida;
CREATE TRIGGER trg_movimentacoes_saida_append_only
  BEFORE UPDATE OR DELETE ON ds_transportes_wms.movimentacoes_saida
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_movimentacoes_saida_tampering();

-- ------------------------------------------------------------------------------
-- 3. Tabela log_excecoes_saida
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ds_transportes_wms.log_excecoes_saida (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_item text NOT NULL CHECK (char_length(trim(codigo_item)) >= 1),
  motivo text NOT NULL CHECK (motivo IN ('SEM_ENTRADA', 'SALDO_ZERADO')),
  rota_id uuid REFERENCES ds_transportes_wms.rotas(id) ON DELETE RESTRICT,
  cidade_uf text,
  motorista_id uuid REFERENCES ds_transportes_wms.motoristas(id) ON DELETE RESTRICT,
  conferente_saida_id uuid NOT NULL REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  data_hora_bip timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'PENDENTE'
    CHECK (status IN ('PENDENTE', 'EM_ANALISE', 'RESOLVIDO', 'RESOLVIDA', 'DESCARTADO', 'CANCELADO')),
  resolucao_tipo text,
  chave_nfe_vinculada text,
  observacao_adm text,
  resolvido_por_id uuid REFERENCES ds_transportes_wms.usuarios(id) ON DELETE RESTRICT,
  resolvido_em timestamptz
);

-- Índice composto exigido para triagem do escritório por status e data recente
CREATE INDEX IF NOT EXISTS idx_log_excecoes_saida_status_data
  ON ds_transportes_wms.log_excecoes_saida (status, data_hora_bip DESC);

CREATE INDEX IF NOT EXISTS idx_log_excecoes_saida_rota_id
  ON ds_transportes_wms.log_excecoes_saida (rota_id);

CREATE INDEX IF NOT EXISTS idx_log_excecoes_saida_motorista_id
  ON ds_transportes_wms.log_excecoes_saida (motorista_id);

CREATE INDEX IF NOT EXISTS idx_log_excecoes_saida_conferente_id
  ON ds_transportes_wms.log_excecoes_saida (conferente_saida_id);

CREATE INDEX IF NOT EXISTS idx_log_excecoes_saida_resolvido_por_id
  ON ds_transportes_wms.log_excecoes_saida (resolvido_por_id);

CREATE INDEX IF NOT EXISTS idx_log_excecoes_saida_codigo_data
  ON ds_transportes_wms.log_excecoes_saida (codigo_item, data_hora_bip DESC);

DROP TRIGGER IF EXISTS trg_log_excecoes_saida_no_delete ON ds_transportes_wms.log_excecoes_saida;
CREATE TRIGGER trg_log_excecoes_saida_no_delete
  BEFORE DELETE ON ds_transportes_wms.log_excecoes_saida
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

-- ------------------------------------------------------------------------------
-- 4. Sincronização automática idempotente: nf_itens / notas_fiscais -> entradas_estoque
-- ------------------------------------------------------------------------------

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

  -- Só cria/mantém saldo em entradas_estoque quando item foi conferido na entrada ou NF foi recebida/autorizada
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
    AND ms.status = 'OK';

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

DROP TRIGGER IF EXISTS trg_nf_itens_sync_estoque ON ds_transportes_wms.nf_itens;
CREATE TRIGGER trg_nf_itens_sync_estoque
  AFTER INSERT OR UPDATE OF q_conferida, c_ean, c_ean_trib, c_prod, ativo, status ON ds_transportes_wms.nf_itens
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.sync_nf_item_to_entradas_estoque();

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.sync_nf_status_to_entradas_estoque()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'ds_transportes_wms', 'ds_transportes_wms_internal', 'pg_temp'
AS $$
BEGIN
  IF NEW.status IN ('CONFERIDA', 'ARMAZENADA', 'AUTORIZADA_PARA_ENVIO')
     AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.rota_id IS DISTINCT FROM NEW.rota_id OR OLD.cidade_uf IS DISTINCT FROM NEW.cidade_uf) THEN
    UPDATE ds_transportes_wms.nf_itens
    SET status = status,
        atualizado_em = now()
    WHERE nf_id = NEW.id
      AND ativo = true;

    UPDATE ds_transportes_wms.entradas_estoque ee
    SET rota_id = NEW.rota_id,
        cidade_uf_destino = NEW.cidade_uf,
        atualizado_em = now()
    WHERE ee.nota_fiscal_id = NEW.id
      AND ee.ativo = true;
  ELSIF NEW.status = 'ENVIADA' AND OLD.status IS DISTINCT FROM 'ENVIADA' THEN
    UPDATE ds_transportes_wms.entradas_estoque ee
    SET saldo_disponivel = 0,
        atualizado_em = now()
    WHERE ee.nota_fiscal_id = NEW.id
      AND ee.saldo_disponivel > 0;

    UPDATE ds_transportes_wms.nf_itens i
    SET saldo_disponivel = 0,
        atualizado_em = now()
    WHERE i.nf_id = NEW.id
      AND (i.saldo_disponivel IS NULL OR i.saldo_disponivel > 0);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notas_fiscais_sync_estoque ON ds_transportes_wms.notas_fiscais;
CREATE TRIGGER trg_notas_fiscais_sync_estoque
  AFTER UPDATE OF status, rota_id, cidade_uf ON ds_transportes_wms.notas_fiscais
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.sync_nf_status_to_entradas_estoque();

-- Backfill idempotente para itens já existentes no banco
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
)
SELECT
  nf.id,
  i.id,
  c_ref.cod_principal,
  c_ref.cod_alt,
  ds_transportes_wms_internal.normalize_wms_code(c_ref.cod_principal),
  CASE WHEN c_ref.cod_alt IS NOT NULL THEN ds_transportes_wms_internal.normalize_wms_code(c_ref.cod_alt) ELSE NULL END,
  COALESCE(i.x_prod, ''),
  nf.chave_acesso,
  COALESCE(nf.cidade_uf, trim(nf.destinatario_cidade) || '/' || upper(trim(nf.destinatario_uf))),
  nf.rota_id,
  CASE WHEN COALESCE(i.q_conferida, 0) > 0 THEN GREATEST(1, floor(i.q_conferida)::int) ELSE GREATEST(1, round(COALESCE(i.q_com, 1))::int) END,
  CASE WHEN nf.status = 'ENVIADA' THEN 0 ELSE CASE WHEN COALESCE(i.q_conferida, 0) > 0 THEN GREATEST(1, floor(i.q_conferida)::int) ELSE GREATEST(1, round(COALESCE(i.q_com, 1))::int) END END,
  COALESCE(i.data_entrada, i.conferido_em, nf.data_entrada, nf.criado_em, i.criado_em, now()),
  true
FROM ds_transportes_wms.nf_itens i
JOIN ds_transportes_wms.notas_fiscais nf ON nf.id = i.nf_id
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN upper(trim(COALESCE(i.c_ean, ''))) NOT IN ('', 'SEM GTIN', 'SEMGTIN', 'SEM COD') THEN upper(trim(i.c_ean))
      WHEN upper(trim(COALESCE(i.c_ean_trib, ''))) NOT IN ('', 'SEM GTIN', 'SEMGTIN', 'SEM COD') THEN upper(trim(i.c_ean_trib))
      ELSE COALESCE(NULLIF(upper(trim(COALESCE(i.c_prod, ''))), ''), 'ITEM-' || left(i.id::text, 8))
    END AS cod_principal,
    CASE
      WHEN NULLIF(upper(trim(COALESCE(i.c_prod, ''))), '') IS NOT NULL
       AND upper(trim(i.c_prod)) <> (
         CASE
           WHEN upper(trim(COALESCE(i.c_ean, ''))) NOT IN ('', 'SEM GTIN', 'SEMGTIN', 'SEM COD') THEN upper(trim(i.c_ean))
           WHEN upper(trim(COALESCE(i.c_ean_trib, ''))) NOT IN ('', 'SEM GTIN', 'SEMGTIN', 'SEM COD') THEN upper(trim(i.c_ean_trib))
           ELSE COALESCE(NULLIF(upper(trim(COALESCE(i.c_prod, ''))), ''), 'ITEM-' || left(i.id::text, 8))
         END
       )
      THEN upper(trim(i.c_prod))
      ELSE NULL
    END AS cod_alt
) c_ref
WHERE i.ativo = true
  AND nf.ativo = true
  AND (COALESCE(i.q_conferida, 0) > 0 OR nf.status IN ('CONFERIDA', 'ARMAZENADA', 'AUTORIZADA_PARA_ENVIO', 'ENVIADA'))
ON CONFLICT (nf_item_id) DO NOTHING;

UPDATE ds_transportes_wms.nf_itens i
SET saldo_disponivel = COALESCE(i.saldo_disponivel, ee.saldo_disponivel),
    data_entrada = COALESCE(i.data_entrada, ee.data_entrada)
FROM ds_transportes_wms.entradas_estoque ee
WHERE ee.nf_item_id = i.id
  AND (i.saldo_disponivel IS NULL OR i.data_entrada IS NULL);

-- ------------------------------------------------------------------------------
-- 5. Função RPC Atômica: registrar_saida_e6
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION ds_transportes_wms.registrar_saida_e6(
  p_codigo_item text,
  p_rota_id uuid DEFAULT NULL,
  p_cidade_uf text DEFAULT NULL,
  p_motorista_id uuid DEFAULT NULL,
  p_conferente_id uuid DEFAULT NULL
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

  v_code_raw text := upper(trim(regexp_replace(COALESCE(p_codigo_item, ''), '[[:cntrl:]]+', '', 'g')));
  v_code_norm text := ds_transportes_wms_internal.normalize_wms_code(v_code_raw);

  v_entrada ds_transportes_wms.entradas_estoque;
  v_saldo_restante integer;
  v_mov_id uuid;
  v_has_any_entry boolean := false;
  v_motivo text;
  v_excecao_id uuid;
BEGIN
  -- 1) Autenticação e autorização estrita (não confiar em current_user dentro de SECURITY DEFINER)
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

  -- 2) Validação básica do código bipado
  IF v_code_raw = '' OR v_code_norm = '' THEN
    RAISE EXCEPTION 'Código do item inválido ou vazio.'
      USING ERRCODE = '22023';
  END IF;

  -- 3) Validação opcional de rota e motorista + fallback de cidade_uf pela rota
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
  END IF;

  IF p_motorista_id IS NOT NULL THEN
    SELECT * INTO v_motorista
    FROM ds_transportes_wms.motoristas m
    WHERE m.id = p_motorista_id AND m.ativo = true;

    IF v_motorista.id IS NULL THEN
      RAISE EXCEPTION 'Motorista informado não encontrado ou inativo.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 4) Busca FIFO (entrada mais antiga com saldo > 0) sem travar por NF usando FOR UPDATE SKIP LOCKED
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
    -- 5a) Decrementa saldo em 1 e grava movimentação append-only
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
      now(),
      'OK'
    )
    RETURNING id INTO v_mov_id;

    RETURN jsonb_build_object(
      'status', 'OK',
      'movimentacao_id', v_mov_id,
      'entrada_id', v_entrada.id,
      'chave_nfe_origem', v_entrada.chave_nfe_origem,
      'saldo_restante', v_saldo_restante
    );
  END IF;

  -- 5b) Sem entrada com saldo > 0 disponível -> classificar SEM_ENTRADA vs SALDO_ZERADO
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
    data_hora_bip,
    status
  ) VALUES (
    v_code_raw,
    v_motivo,
    p_rota_id,
    NULLIF(v_cidade_uf, ''),
    p_motorista_id,
    v_conferente.id,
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
      'Exceção na saída E6 (%s): item %s bipado por %s (%s) — Cidade/UF: %s.',
      v_motivo,
      v_code_raw,
      v_conferente.nome,
      COALESCE(v_conferente.codigo_pessoal, 'ADM'),
      COALESCE(NULLIF(v_cidade_uf, ''), 'Não informada')
    ),
    NULL,
    jsonb_build_object(
      'excecao_id', v_excecao_id,
      'codigo_item', v_code_raw,
      'motivo', v_motivo,
      'rota_id', p_rota_id,
      'cidade_uf', NULLIF(v_cidade_uf, ''),
      'motorista_id', p_motorista_id,
      'conferente_saida_id', v_conferente.id
    )
  );

  RETURN jsonb_build_object(
    'status', 'EXCECAO',
    'motivo', v_motivo,
    'excecao_id', v_excecao_id
  );
END;
$$;

REVOKE ALL ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION ds_transportes_wms.registrar_saida_e6(text, uuid, text, uuid, uuid) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. Grants mínimos e Row Level Security (RLS)
-- ------------------------------------------------------------------------------

REVOKE ALL ON
  ds_transportes_wms.motoristas,
  ds_transportes_wms.rotas,
  ds_transportes_wms.entradas_estoque,
  ds_transportes_wms.movimentacoes_saida,
  ds_transportes_wms.log_excecoes_saida
FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE ON
  ds_transportes_wms.motoristas,
  ds_transportes_wms.rotas,
  ds_transportes_wms.entradas_estoque
TO authenticated;

-- movimentacoes_saida é estritamente append-only via registrar_saida_e6 (apenas SELECT direto)
GRANT SELECT ON ds_transportes_wms.movimentacoes_saida TO authenticated;

-- log_excecoes_saida: leitura para autorizados e UPDATE restrito a ADM para resolução
GRANT SELECT, UPDATE ON ds_transportes_wms.log_excecoes_saida TO authenticated;

GRANT ALL ON
  ds_transportes_wms.motoristas,
  ds_transportes_wms.rotas,
  ds_transportes_wms.entradas_estoque,
  ds_transportes_wms.movimentacoes_saida,
  ds_transportes_wms.log_excecoes_saida
TO service_role;

ALTER TABLE ds_transportes_wms.motoristas ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.rotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.entradas_estoque ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.movimentacoes_saida ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.log_excecoes_saida ENABLE ROW LEVEL SECURITY;

-- Policies: motoristas
DROP POLICY IF EXISTS motoristas_select_active_user ON ds_transportes_wms.motoristas;
CREATE POLICY motoristas_select_active_user
  ON ds_transportes_wms.motoristas
  FOR SELECT
  TO authenticated
  USING (ativo = true AND ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS motoristas_insert_operator_or_admin ON ds_transportes_wms.motoristas;
CREATE POLICY motoristas_insert_operator_or_admin
  ON ds_transportes_wms.motoristas
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('conferencia_saida')
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS motoristas_update_operator_or_admin ON ds_transportes_wms.motoristas;
CREATE POLICY motoristas_update_operator_or_admin
  ON ds_transportes_wms.motoristas
  FOR UPDATE
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('conferencia_saida')
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  )
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('conferencia_saida')
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

-- Policies: rotas
DROP POLICY IF EXISTS rotas_select_active_user ON ds_transportes_wms.rotas;
CREATE POLICY rotas_select_active_user
  ON ds_transportes_wms.rotas
  FOR SELECT
  TO authenticated
  USING (ativo = true AND ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS rotas_insert_admin_or_dispatch ON ds_transportes_wms.rotas;
CREATE POLICY rotas_insert_admin_or_dispatch
  ON ds_transportes_wms.rotas
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
  );

DROP POLICY IF EXISTS rotas_update_admin_or_dispatch ON ds_transportes_wms.rotas;
CREATE POLICY rotas_update_admin_or_dispatch
  ON ds_transportes_wms.rotas
  FOR UPDATE
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
  )
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('estoque_autorizar_envio')
  );

-- Policies: entradas_estoque
DROP POLICY IF EXISTS entradas_estoque_select_active_user ON ds_transportes_wms.entradas_estoque;
CREATE POLICY entradas_estoque_select_active_user
  ON ds_transportes_wms.entradas_estoque
  FOR SELECT
  TO authenticated
  USING (ativo = true AND ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS entradas_estoque_insert_active_entry_or_admin ON ds_transportes_wms.entradas_estoque;
CREATE POLICY entradas_estoque_insert_active_entry_or_admin
  ON ds_transportes_wms.entradas_estoque
  FOR INSERT
  TO authenticated
  WITH CHECK (
    ds_transportes_wms_internal.is_active_admin()
    OR ds_transportes_wms_internal.has_permission('conferencia_entrada')
  );

DROP POLICY IF EXISTS entradas_estoque_update_admin_only ON ds_transportes_wms.entradas_estoque;
CREATE POLICY entradas_estoque_update_admin_only
  ON ds_transportes_wms.entradas_estoque
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin())
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());

-- Policies: movimentacoes_saida (somente SELECT para operadores autorizados/ADM; escrita exclusiva pela RPC)
DROP POLICY IF EXISTS movimentacoes_saida_select_scoped ON ds_transportes_wms.movimentacoes_saida;
CREATE POLICY movimentacoes_saida_select_scoped
  ON ds_transportes_wms.movimentacoes_saida
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR (
      ds_transportes_wms_internal.is_active_user()
      AND (
        conferente_saida_id = (SELECT (ds_transportes_wms_internal.current_active_usuario()).id)
        OR ds_transportes_wms_internal.has_permission('conferencia_saida')
      )
    )
  );

-- Policies: log_excecoes_saida (SELECT scoped, UPDATE restrito a ADM para resolução)
DROP POLICY IF EXISTS log_excecoes_saida_select_scoped ON ds_transportes_wms.log_excecoes_saida;
CREATE POLICY log_excecoes_saida_select_scoped
  ON ds_transportes_wms.log_excecoes_saida
  FOR SELECT
  TO authenticated
  USING (
    ds_transportes_wms_internal.is_active_admin()
    OR (
      ds_transportes_wms_internal.is_active_user()
      AND (
        conferente_saida_id = (SELECT (ds_transportes_wms_internal.current_active_usuario()).id)
        OR ds_transportes_wms_internal.has_permission('conferencia_saida')
      )
    )
  );

DROP POLICY IF EXISTS log_excecoes_saida_update_admin_only ON ds_transportes_wms.log_excecoes_saida;
CREATE POLICY log_excecoes_saida_update_admin_only
  ON ds_transportes_wms.log_excecoes_saida
  FOR UPDATE
  TO authenticated
  USING (ds_transportes_wms_internal.is_active_admin())
  WITH CHECK (ds_transportes_wms_internal.is_active_admin());
