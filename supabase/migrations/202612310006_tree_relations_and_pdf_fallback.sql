-- Migracao 0006: Relacionamento em Arvore (MDF-e 58 <-> CT-e 57 <-> NF-e 55) + Fallback PDF Digital

ALTER TYPE ds_transportes_wms.origem_dados_nf ADD VALUE IF NOT EXISTS 'PDF_FALLBACK';

CREATE TABLE IF NOT EXISTS ds_transportes_wms.mdfe_documentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chave bpchar(44) NOT NULL UNIQUE,
  numero text NOT NULL DEFAULT '',
  serie text NOT NULL DEFAULT '',
  cnpj_emitente text NOT NULL DEFAULT '',
  motorista_nome text,
  placa text,
  origem_dados text NOT NULL DEFAULT 'XML_UPLOAD' CHECK (origem_dados IN ('XML_UPLOAD', 'CAMERA_CHAVE')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ds_transportes_wms.cte_documentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chave bpchar(44) NOT NULL UNIQUE,
  numero text NOT NULL DEFAULT '',
  serie text NOT NULL DEFAULT '',
  cnpj_transportadora text NOT NULL DEFAULT '',
  remetente text NOT NULL DEFAULT '',
  destinatario text NOT NULL DEFAULT '',
  peso_total numeric(12,3),
  volumes_total integer NOT NULL DEFAULT 0,
  mdfe_id uuid REFERENCES ds_transportes_wms.mdfe_documentos(id),
  origem_dados text NOT NULL DEFAULT 'XML_UPLOAD' CHECK (origem_dados IN ('XML_UPLOAD', 'PDF_FALLBACK', 'CAMERA_CHAVE')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ds_transportes_wms.notas_fiscais
  ADD COLUMN IF NOT EXISTS mdfe_id uuid REFERENCES ds_transportes_wms.mdfe_documentos(id),
  ADD COLUMN IF NOT EXISTS cte_id uuid REFERENCES ds_transportes_wms.cte_documentos(id);

CREATE TABLE IF NOT EXISTS ds_transportes_wms.documentos_vinculados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  documento_pai_tipo text NOT NULL CHECK (documento_pai_tipo IN ('MDFE', 'CTE')),
  documento_pai_id uuid NOT NULL,
  chave_filha bpchar(44) NOT NULL,
  modelo_filho text NOT NULL CHECK (modelo_filho IN ('55', '57')),
  status text NOT NULL DEFAULT 'AGUARDANDO_XML' CHECK (status IN ('AGUARDANDO_XML', 'VINCULADO')),
  ativo boolean NOT NULL DEFAULT true,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_doc_vinculados_pai_chave UNIQUE (documento_pai_tipo, documento_pai_id, chave_filha)
);

CREATE INDEX IF NOT EXISTS idx_mdfe_documentos_placa ON ds_transportes_wms.mdfe_documentos (placa);
CREATE INDEX IF NOT EXISTS idx_cte_documentos_mdfe_id ON ds_transportes_wms.cte_documentos (mdfe_id);
CREATE INDEX IF NOT EXISTS idx_notas_fiscais_mdfe_id ON ds_transportes_wms.notas_fiscais (mdfe_id);
CREATE INDEX IF NOT EXISTS idx_notas_fiscais_cte_id ON ds_transportes_wms.notas_fiscais (cte_id);
CREATE INDEX IF NOT EXISTS idx_doc_vinculados_chave_filha ON ds_transportes_wms.documentos_vinculados (chave_filha);
CREATE INDEX IF NOT EXISTS idx_doc_vinculados_pai ON ds_transportes_wms.documentos_vinculados (documento_pai_tipo, documento_pai_id);

DROP TRIGGER IF EXISTS trg_mdfe_no_delete ON ds_transportes_wms.mdfe_documentos;
CREATE TRIGGER trg_mdfe_no_delete
  BEFORE DELETE ON ds_transportes_wms.mdfe_documentos
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

DROP TRIGGER IF EXISTS trg_cte_no_delete ON ds_transportes_wms.cte_documentos;
CREATE TRIGGER trg_cte_no_delete
  BEFORE DELETE ON ds_transportes_wms.cte_documentos
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

DROP TRIGGER IF EXISTS trg_doc_vinc_no_delete ON ds_transportes_wms.documentos_vinculados;
CREATE TRIGGER trg_doc_vinc_no_delete
  BEFORE DELETE ON ds_transportes_wms.documentos_vinculados
  FOR EACH ROW EXECUTE FUNCTION ds_transportes_wms_internal.prevent_physical_delete();

GRANT SELECT, INSERT, UPDATE ON
  ds_transportes_wms.mdfe_documentos,
  ds_transportes_wms.cte_documentos,
  ds_transportes_wms.documentos_vinculados
TO authenticated;

GRANT ALL ON
  ds_transportes_wms.mdfe_documentos,
  ds_transportes_wms.cte_documentos,
  ds_transportes_wms.documentos_vinculados
TO service_role;

ALTER TABLE ds_transportes_wms.mdfe_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.cte_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE ds_transportes_wms.documentos_vinculados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mdfe_select_active_user ON ds_transportes_wms.mdfe_documentos;
CREATE POLICY mdfe_select_active_user ON ds_transportes_wms.mdfe_documentos
  FOR SELECT USING (ativo = true AND ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS mdfe_insert_active_user ON ds_transportes_wms.mdfe_documentos;
CREATE POLICY mdfe_insert_active_user ON ds_transportes_wms.mdfe_documentos
  FOR INSERT WITH CHECK (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS mdfe_update_active_user ON ds_transportes_wms.mdfe_documentos;
CREATE POLICY mdfe_update_active_user ON ds_transportes_wms.mdfe_documentos
  FOR UPDATE USING (ds_transportes_wms_internal.is_active_user())
  WITH CHECK (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS cte_select_active_user ON ds_transportes_wms.cte_documentos;
CREATE POLICY cte_select_active_user ON ds_transportes_wms.cte_documentos
  FOR SELECT USING (ativo = true AND ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS cte_insert_active_user ON ds_transportes_wms.cte_documentos;
CREATE POLICY cte_insert_active_user ON ds_transportes_wms.cte_documentos
  FOR INSERT WITH CHECK (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS cte_update_active_user ON ds_transportes_wms.cte_documentos;
CREATE POLICY cte_update_active_user ON ds_transportes_wms.cte_documentos
  FOR UPDATE USING (ds_transportes_wms_internal.is_active_user())
  WITH CHECK (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS doc_vinc_select_active_user ON ds_transportes_wms.documentos_vinculados;
CREATE POLICY doc_vinc_select_active_user ON ds_transportes_wms.documentos_vinculados
  FOR SELECT USING (ativo = true AND ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS doc_vinc_insert_active_user ON ds_transportes_wms.documentos_vinculados;
CREATE POLICY doc_vinc_insert_active_user ON ds_transportes_wms.documentos_vinculados
  FOR INSERT WITH CHECK (ds_transportes_wms_internal.is_active_user());

DROP POLICY IF EXISTS doc_vinc_update_active_user ON ds_transportes_wms.documentos_vinculados;
CREATE POLICY doc_vinc_update_active_user ON ds_transportes_wms.documentos_vinculados
  FOR UPDATE USING (ds_transportes_wms_internal.is_active_user())
  WITH CHECK (ds_transportes_wms_internal.is_active_user());

DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.mdfe_documentos;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.cte_documentos;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE ds_transportes_wms.documentos_vinculados;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;
