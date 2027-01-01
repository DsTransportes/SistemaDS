-- =============================================================================
-- DS Transportes WMS - Additive Hardening Patch: Usuario Audit Trigger Attribution
-- =============================================================================
-- Evita logs duplicados com ator_id = NULL quando mutações de usuários são
-- executadas pelas rotas server-side Next.js (/api/wms/users, /api/auth/bootstrap)
-- que já gravam auditoria enriquecida com ator_id e IP reais via writeServerAuditLog().

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.audit_usuario_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $function$
DECLARE
  v_ator ds_transportes_wms.usuarios;
  v_jwt_role text := '';
  v_claims_raw text;
BEGIN
  SELECT * INTO v_ator
  FROM ds_transportes_wms_internal.current_active_usuario();

  BEGIN
    v_claims_raw := NULLIF(current_setting('request.jwt.claims', true), '');
    v_jwt_role := lower(trim(COALESCE(
      NULLIF(current_setting('request.jwt.claim.role', true), ''),
      CASE WHEN v_claims_raw IS NOT NULL THEN (v_claims_raw::jsonb ->> 'role') ELSE '' END,
      ''
    )));
  EXCEPTION WHEN OTHERS THEN
    v_jwt_role := '';
  END;

  IF v_ator.id IS NULL AND v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_ator.id IS NULL AND (
      NEW.criado_por IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM auth.users au
        WHERE au.id = NEW.auth_user_id
          AND COALESCE((au.raw_app_meta_data ->> 'managed_by_wms_api')::boolean, false) = true
      )
    ) THEN
      RETURN NEW;
    END IF;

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
$function$;
