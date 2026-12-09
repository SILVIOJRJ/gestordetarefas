-- ════════════════════════════════════════════════════════════════
-- Vínculo Equipe Interna (funcionarios) ↔ Usuários do sistema (perfis)
-- ════════════════════════════════════════════════════════════════
-- Antes, o cadastro da equipe e as contas de login eram independentes:
-- um colaborador podia existir na Equipe Interna sem conseguir entrar,
-- e quem criava conta caía como "cliente".
--
-- Agora, pelo e-mail VERIFICADO da conta (auth.users, não o campo editável):
--   • toda conta nova ganha um perfil automaticamente;
--   • se o e-mail estiver na Equipe Interna (ativo), o perfil vira
--     `funcionario`, vinculado ao cadastro, com os módulos padrão;
--   • cadastrar/editar alguém na Equipe Interna vincula a conta existente;
--   • desativar alguém na Equipe Interna bloqueia o login dele.
--
-- Também alinha o padrão de módulos: perfil sem permissões salvas usa o
-- mesmo padrão exibido na tela do admin (PERMISSOES_DEFAULT no front).
--
-- Pré-requisito: 20261209100000_rls_zero_trust_rbac.sql. Idempotente.

-- ─── Padrão de módulos (espelha PERMISSOES_DEFAULT do front) ───

CREATE OR REPLACE FUNCTION public.permissoes_padrao()
RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $$
  SELECT '{
    "modulo_pessoal": true,
    "modulo_fiscal": true,
    "modulo_contabil": true,
    "modulo_societario": true,
    "modulo_financeiro": false,
    "acoes_financeiras": false,
    "modulo_gestao_contratos": false
  }'::jsonb;
$$;

-- Chave ausente ou permissões nulas → usa o padrão (igual ao front)
CREATE OR REPLACE FUNCTION public.tem_modulo(modulo text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.meu_papel() = 'admin' THEN true
    WHEN public.meu_papel() IS DISTINCT FROM 'funcionario' THEN false
    WHEN modulo IS NULL THEN true
    ELSE coalesce(
      (SELECT (p.permissoes_modulos ->> modulo)::boolean
         FROM public.perfis_usuarios p WHERE p.id = auth.uid()),
      (public.permissoes_padrao() ->> modulo)::boolean,
      false
    )
  END;
$$;

-- ─── Vincula um perfil à Equipe Interna pelo e-mail da conta ───

CREATE OR REPLACE FUNCTION public.vincular_perfil_equipe()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_func  record;
BEGIN
  -- Só perfis sem empresa vinculada (cliente nunca vira equipe)
  IF NEW.cliente_id IS NOT NULL OR NEW.role::text NOT IN ('colaborador_cliente', 'funcionario') THEN
    RETURN NEW;
  END IF;

  SELECT lower(trim(u.email)) INTO v_email FROM auth.users u WHERE u.id = NEW.id;
  IF v_email IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT f.id, f.setor::text AS setor, f.ativo
    INTO v_func
  FROM public.funcionarios f
  WHERE lower(trim(f.email)) = v_email
  LIMIT 1;

  IF v_func.id IS NULL OR v_func.ativo IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  NEW.role           := 'funcionario';
  NEW.funcionario_id := v_func.id;
  NEW.setor          := coalesce(NEW.setor, v_func.setor);
  IF NEW.permissoes_modulos IS NULL OR NEW.permissoes_modulos = '{}'::jsonb THEN
    NEW.permissoes_modulos := public.permissoes_padrao();
  END IF;
  RETURN NEW;
END;
$$;

-- "trg_z..." garante execução DEPOIS de trg_proteger_campos_perfil (ordem alfabética)
DROP TRIGGER IF EXISTS trg_z_vincular_perfil_equipe ON public.perfis_usuarios;
CREATE TRIGGER trg_z_vincular_perfil_equipe
  BEFORE INSERT ON public.perfis_usuarios
  FOR EACH ROW EXECUTE FUNCTION public.vincular_perfil_equipe();

-- ─── Toda conta nova ganha um perfil ───────────────────────────

CREATE OR REPLACE FUNCTION public.criar_perfil_nova_conta()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.perfis_usuarios (id, email, nome, role)
  VALUES (
    NEW.id,
    coalesce(NEW.email, ''),
    coalesce(
      nullif(NEW.raw_user_meta_data ->> 'nome', ''),
      nullif(NEW.raw_user_meta_data ->> 'full_name', ''),
      split_part(coalesce(NEW.email, 'usuario'), '@', 1)
    ),
    'colaborador_cliente'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_criar_perfil_nova_conta ON auth.users;
CREATE TRIGGER trg_criar_perfil_nova_conta
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.criar_perfil_nova_conta();

-- ─── Cadastro/edição na Equipe Interna reflete na conta ────────

CREATE OR REPLACE FUNCTION public.sincronizar_equipe_perfil()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Vincula conta já existente com o mesmo e-mail (que ainda não seja cliente/admin)
  UPDATE public.perfis_usuarios p
  SET role               = CASE WHEN p.role::text = 'admin' THEN p.role ELSE 'funcionario' END,
      funcionario_id     = NEW.id,
      setor              = coalesce(p.setor, NEW.setor::text),
      permissoes_modulos = coalesce(nullif(p.permissoes_modulos, '{}'::jsonb), public.permissoes_padrao()),
      updated_at         = now()
  FROM auth.users u
  WHERE u.id = p.id
    AND lower(trim(u.email)) = lower(trim(NEW.email))
    AND p.cliente_id IS NULL
    AND p.role::text IN ('admin', 'funcionario', 'colaborador_cliente')
    AND p.funcionario_id IS DISTINCT FROM NEW.id
    AND NEW.ativo IS TRUE;

  -- Ativar/desativar na Equipe Interna libera/bloqueia o login do funcionário
  IF TG_OP = 'UPDATE' AND NEW.ativo IS DISTINCT FROM OLD.ativo THEN
    UPDATE public.perfis_usuarios
    SET ativo = NEW.ativo, updated_at = now()
    WHERE funcionario_id = NEW.id
      AND role::text = 'funcionario';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sincronizar_equipe_perfil ON public.funcionarios;
CREATE TRIGGER trg_sincronizar_equipe_perfil
  AFTER INSERT OR UPDATE OF email, ativo ON public.funcionarios
  FOR EACH ROW EXECUTE FUNCTION public.sincronizar_equipe_perfil();

-- Excluir alguém da Equipe Interna bloqueia o login (o perfil e o histórico ficam)
CREATE OR REPLACE FUNCTION public.bloquear_perfil_equipe_excluida()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.perfis_usuarios
  SET ativo = false, updated_at = now()
  WHERE funcionario_id = OLD.id
    AND role::text = 'funcionario';
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_bloquear_perfil_equipe_excluida ON public.funcionarios;
CREATE TRIGGER trg_bloquear_perfil_equipe_excluida
  BEFORE DELETE ON public.funcionarios
  FOR EACH ROW EXECUTE FUNCTION public.bloquear_perfil_equipe_excluida();

-- ─── Backfill: vincula contas que já existem ───────────────────

UPDATE public.perfis_usuarios p
SET funcionario_id = f.id,
    role           = CASE WHEN p.role::text = 'admin' THEN p.role ELSE 'funcionario' END,
    setor          = coalesce(p.setor, f.setor::text),
    updated_at     = now()
FROM auth.users u, public.funcionarios f
WHERE u.id = p.id
  AND lower(trim(f.email)) = lower(trim(u.email))
  AND f.ativo IS TRUE
  AND p.cliente_id IS NULL
  AND p.role::text IN ('admin', 'funcionario', 'colaborador_cliente')
  AND p.funcionario_id IS DISTINCT FROM f.id;

-- Equipe sem permissões salvas recebe o padrão (o que a tela já exibia)
UPDATE public.perfis_usuarios
SET permissoes_modulos = public.permissoes_padrao(), updated_at = now()
WHERE role::text = 'funcionario'
  AND (permissoes_modulos IS NULL OR permissoes_modulos = '{}'::jsonb);
