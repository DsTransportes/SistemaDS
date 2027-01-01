-- =============================================================================
-- DS Transportes WMS - Populate default role permissoes in handle_auth_user_created
-- =============================================================================

CREATE OR REPLACE FUNCTION ds_transportes_wms_internal.handle_auth_user_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ds_transportes_wms, ds_transportes_wms_internal, pg_temp
AS $function$
DECLARE
  v_email text;
  v_nome text;
  v_app_role text;
  v_role text;
  v_perfil ds_transportes_wms.perfil_usuario;
  v_perms jsonb;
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

  v_perms := CASE v_role
    WHEN 'ADM' THEN jsonb_build_object(
      'conferencia_entrada', true,
      'conferencia_saida', true,
      'monitoramento_ao_vivo', true,
      'recebimento_prazos', true,
      'estoque_autorizar_envio', true,
      'enviados_exportar', true,
      'auditoria_ver', true,
      'criar_acessos_conferente', true
    )
    WHEN 'ESCRITORIO' THEN jsonb_build_object(
      'conferencia_entrada', true,
      'conferencia_saida', false,
      'monitoramento_ao_vivo', true,
      'recebimento_prazos', true,
      'estoque_autorizar_envio', true,
      'enviados_exportar', true,
      'auditoria_ver', true,
      'criar_acessos_conferente', false
    )
    ELSE jsonb_build_object(
      'conferencia_entrada', true,
      'conferencia_saida', true,
      'monitoramento_ao_vivo', false,
      'recebimento_prazos', false,
      'estoque_autorizar_envio', false,
      'enviados_exportar', false,
      'auditoria_ver', false,
      'criar_acessos_conferente', false
    )
  END;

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
      permissoes,
      ativo,
      criado_em,
      created_at
    ) VALUES (
      NEW.id,
      v_nome,
      v_email,
      v_perfil,
      v_role,
      v_perms,
      true,
      COALESCE(NEW.created_at, now()),
      COALESCE(NEW.created_at, now())
    )
    ON CONFLICT (auth_user_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$function$;
