-- ════════════════════════════════════════════════════════════════
-- Zero-Trust RBAC — correções de segurança
-- ════════════════════════════════════════════════════════════════
-- 1. Bloqueia escalada de privilégio: usuário comum não altera o próprio
--    role / permissões / empresa / CPF / vínculo / status.
-- 2. Funções auxiliares de papel e módulo (SECURITY DEFINER, sem recursão).
-- 3. Políticas da equipe interna (funcionario) por módulo liberado.
-- 4. Remove políticas abertas a "qualquer usuário logado".
-- 5. Storage: bucket `documentos` privado, com acesso por papel/empresa.
-- 6. Gestor de cliente pode abrir solicitações (tarefas) da própria empresa.
-- 7. Reclassifica a equipe interna existente para `funcionario`.
--
-- Pré-requisito: 20261209000000_role_funcionario.sql já aplicado.
-- Idempotente: pode ser executado mais de uma vez.

-- ─── 2. Funções auxiliares ─────────────────────────────────────

CREATE OR REPLACE FUNCTION public.meu_papel()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role::text FROM public.perfis_usuarios
  WHERE id = auth.uid() AND ativo IS NOT FALSE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.meu_cliente_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT cliente_id FROM public.perfis_usuarios WHERE id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(public.meu_papel() = 'admin', false);
$$;

-- Equipe do escritório: admin + funcionario
CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(public.meu_papel() IN ('admin', 'funcionario'), false);
$$;

-- Admin: sempre true. Funcionario: conforme permissoes_modulos.
-- modulo NULL = recurso sem gate de módulo (true para toda a equipe).
CREATE OR REPLACE FUNCTION public.tem_modulo(modulo text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.meu_papel() = 'admin' THEN true
    WHEN public.meu_papel() <> 'funcionario' OR public.meu_papel() IS NULL THEN false
    WHEN modulo IS NULL THEN true
    ELSE coalesce((
      SELECT (permissoes_modulos ->> modulo)::boolean
      FROM public.perfis_usuarios WHERE id = auth.uid()
    ), false)
  END;
$$;

REVOKE ALL ON FUNCTION public.meu_papel(), public.meu_cliente_id(), public.is_admin(),
  public.is_staff(), public.tem_modulo(text) FROM anon;

-- ─── 1. Proteção contra escalada de privilégio ─────────────────

CREATE OR REPLACE FUNCTION public.proteger_campos_perfil()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Migrações / service_role (sem usuário) e admin podem tudo
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Auto-cadastro nunca escolhe papel, módulos ou vínculos
    NEW.role               := 'colaborador_cliente';
    NEW.permissoes_modulos := '{}'::jsonb;
    NEW.cliente_id         := NULL;
    NEW.funcionario_id     := NULL;
    NEW.cpf                := NULL;
    NEW.ativo              := true;
    RETURN NEW;
  END IF;

  IF NEW.role               IS DISTINCT FROM OLD.role
  OR NEW.permissoes_modulos IS DISTINCT FROM OLD.permissoes_modulos
  OR NEW.cliente_id         IS DISTINCT FROM OLD.cliente_id
  OR NEW.funcionario_id     IS DISTINCT FROM OLD.funcionario_id
  OR NEW.cpf                IS DISTINCT FROM OLD.cpf
  OR NEW.ativo              IS DISTINCT FROM OLD.ativo
  OR NEW.id                 IS DISTINCT FROM OLD.id
  THEN
    RAISE EXCEPTION 'Somente o administrador pode alterar papel, permissões, empresa, CPF ou status do perfil.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_proteger_campos_perfil ON public.perfis_usuarios;
CREATE TRIGGER trg_proteger_campos_perfil
  BEFORE INSERT OR UPDATE ON public.perfis_usuarios
  FOR EACH ROW EXECUTE FUNCTION public.proteger_campos_perfil();

-- Equipe pode ver os perfis (nomes em delegações, comentários, responsáveis)
DROP POLICY IF EXISTS perfis_staff_select ON public.perfis_usuarios;
CREATE POLICY perfis_staff_select ON public.perfis_usuarios
  FOR SELECT TO authenticated USING (public.is_staff());

-- ─── 4. Remove políticas abertas a qualquer usuário logado ─────

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('certificados_digitais',      'cert_auth_all'),
      ('tarefa_comentarios',         'tc_auth'),
      ('tarefa_andamentos',          'ta_auth'),
      ('task_comentarios',           'task_comt_authenticated'),
      ('controle_mensal_obrigacoes', 'controle_staff_write'),
      ('controle_mensal_obrigacoes', 'controle_auth_read')
    ) AS t(tabela, politica)
  LOOP
    IF to_regclass('public.' || r.tabela) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.politica, r.tabela);
    END IF;
  END LOOP;
END $$;

-- ─── 3. Políticas da equipe interna por módulo ─────────────────
-- Admin continua com as políticas *_admin_all existentes; as abaixo
-- estendem o acesso à equipe (funcionario) respeitando os módulos.

DO $$
DECLARE
  r record;
  expr text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      -- sem gate de módulo: operação do dia a dia de toda a equipe
      ('clientes',                   NULL),
      ('task_eventos',               NULL),
      ('task_comentarios',           NULL),
      ('tarefa_comentarios',         NULL),
      ('tarefa_andamentos',          NULL),
      ('obrigacoes_clientes',        NULL),
      ('controle_mensal_obrigacoes', NULL),
      ('cm_obs',                     NULL),
      ('rotinas',                    NULL),
      ('entregas',                   NULL),
      ('ordens_servico',             NULL),
      ('contratos',                  NULL),
      ('cofre_credenciais',          NULL),
      ('anexos',                     NULL),
      -- módulo societário
      ('processos_legalizacao',      'modulo_societario'),
      ('certificados_digitais',      'modulo_societario'),
      -- módulo fiscal
      ('parcelamentos',              'modulo_fiscal'),
      ('parcelas_historico',         'modulo_fiscal'),
      ('inss_pf',                    'modulo_fiscal'),
      -- módulo financeiro
      ('gerencial_mensal',           'modulo_financeiro'),
      ('lancamentos_financeiros',    'modulo_financeiro')
    ) AS t(tabela, modulo)
  LOOP
    IF to_regclass('public.' || r.tabela) IS NULL THEN
      CONTINUE;
    END IF;
    expr := CASE WHEN r.modulo IS NULL
      THEN 'public.is_staff()'
      ELSE format('public.is_staff() AND public.tem_modulo(%L)', r.modulo)
    END;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tabela);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.tabela || '_staff_all', r.tabela);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (%s) WITH CHECK (%s)',
      r.tabela || '_staff_all', r.tabela, expr, expr
    );
  END LOOP;
END $$;

-- Funcionários (cadastro da equipe): equipe lê, só admin altera
DROP POLICY IF EXISTS funcionarios_staff_select ON public.funcionarios;
CREATE POLICY funcionarios_staff_select ON public.funcionarios
  FOR SELECT TO authenticated USING (public.is_staff());

-- Tarefas: equipe vê tudo, exceto tarefas privadas de outras pessoas
DO $$
BEGIN
  DROP POLICY IF EXISTS tarefas_staff_all ON public.tarefas;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'tarefas' AND column_name = 'privado'
  ) THEN
    CREATE POLICY tarefas_staff_all ON public.tarefas
      FOR ALL TO authenticated
      USING (
        public.is_staff() AND (
          public.is_admin()
          OR privado IS NOT TRUE
          OR atribuido_para = auth.uid()
          OR atribuido_por  = auth.uid()
        )
      )
      WITH CHECK (public.is_staff());
  ELSE
    CREATE POLICY tarefas_staff_all ON public.tarefas
      FOR ALL TO authenticated
      USING (public.is_staff()) WITH CHECK (public.is_staff());
  END IF;
END $$;

-- ─── 6. Portal: gestor abre solicitação para a própria empresa ─

DROP POLICY IF EXISTS tarefas_gestor_insert ON public.tarefas;
CREATE POLICY tarefas_gestor_insert ON public.tarefas
  FOR INSERT TO authenticated
  WITH CHECK (
    public.meu_papel() = 'gestor_cliente'
    AND cliente_id IS NOT NULL
    AND cliente_id = public.meu_cliente_id()
  );

-- ─── 5. Storage ────────────────────────────────────────────────

INSERT INTO storage.buckets (id, name, public)
VALUES ('documentos', 'documentos', false)
ON CONFLICT (id) DO UPDATE SET public = false;

UPDATE storage.buckets SET public = false WHERE id = 'documentos-empresa';

-- Políticas antigas: qualquer usuário logado lia arquivos de todas as empresas
DROP POLICY IF EXISTS "docs_empresa_insert" ON storage.objects;
DROP POLICY IF EXISTS "docs_empresa_select" ON storage.objects;
DROP POLICY IF EXISTS "docs_empresa_delete" ON storage.objects;

-- Equipe: acesso completo aos dois buckets (atual + legado)
DROP POLICY IF EXISTS docs_staff_all ON storage.objects;
CREATE POLICY docs_staff_all ON storage.objects
  FOR ALL TO authenticated
  USING      (bucket_id IN ('documentos', 'documentos-empresa') AND public.is_staff())
  WITH CHECK (bucket_id IN ('documentos', 'documentos-empresa') AND public.is_staff());

-- Gestor de cliente: lê apenas a pasta da própria empresa (<cliente_id>/...)
DROP POLICY IF EXISTS docs_cliente_select ON storage.objects;
CREATE POLICY docs_cliente_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('documentos', 'documentos-empresa')
    AND public.meu_papel() = 'gestor_cliente'
    AND (storage.foldername(name))[1] = public.meu_cliente_id()::text
  );

-- Avatares: todos os logados veem; cada um grava apenas o próprio
DROP POLICY IF EXISTS docs_avatar_select ON storage.objects;
CREATE POLICY docs_avatar_select ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'documentos' AND (storage.foldername(name))[1] = 'avatars');

DROP POLICY IF EXISTS docs_avatar_insert ON storage.objects;
CREATE POLICY docs_avatar_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'documentos' AND name LIKE 'avatars/' || auth.uid()::text || '.%');

DROP POLICY IF EXISTS docs_avatar_update ON storage.objects;
CREATE POLICY docs_avatar_update ON storage.objects
  FOR UPDATE TO authenticated
  USING      (bucket_id = 'documentos' AND name LIKE 'avatars/' || auth.uid()::text || '.%')
  WITH CHECK (bucket_id = 'documentos' AND name LIKE 'avatars/' || auth.uid()::text || '.%');

DROP POLICY IF EXISTS docs_avatar_delete ON storage.objects;
CREATE POLICY docs_avatar_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'documentos' AND name LIKE 'avatars/' || auth.uid()::text || '.%');

-- ─── 7. Reclassifica a equipe interna existente ────────────────
-- Equipe do escritório estava cadastrada com papéis de cliente. Critério:
-- sem empresa vinculada e (com setor definido, ou sem vínculo de colaborador
-- por CPF/funcionário). Revise em Configurações → Usuários após aplicar.

UPDATE public.perfis_usuarios
SET role = 'funcionario', updated_at = now()
WHERE role::text IN ('gestor_cliente', 'colaborador_cliente')
  AND cliente_id IS NULL
  AND (
    setor IS NOT NULL
    OR NOT (role::text = 'colaborador_cliente' AND (cpf IS NOT NULL OR funcionario_id IS NOT NULL))
  );
