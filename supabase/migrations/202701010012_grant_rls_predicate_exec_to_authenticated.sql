-- =============================================================================
-- DS Transportes WMS - Grant USAGE & EXECUTE on read-only RLS predicates
-- =============================================================================
-- Permite que políticas RLS executem funções predicado SECURITY DEFINER em
-- ds_transportes_wms_internal para o papel `authenticated`, mantendo `anon` e
-- `PUBLIC` bloqueados e mantendo triggers/funções de escrita restritas.

REVOKE ALL ON SCHEMA ds_transportes_wms_internal FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA ds_transportes_wms_internal TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.current_active_usuario() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_active_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_active_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_master_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_role_adm() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_role_escritorio_or_adm() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.has_permission(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_session_member(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.perfil_to_role(ds_transportes_wms.perfil_usuario) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.role_to_perfil(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.normalize_search_text(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.normalize_wms_code(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.normalize_fraction_tag(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.is_valid_nfe_mod11(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION ds_transportes_wms_internal.extract_request_ip() TO authenticated, service_role;
