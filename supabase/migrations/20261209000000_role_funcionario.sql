-- ════════════════════════════════════════════════════════════════
-- Novo papel: funcionario (equipe interna do escritório)
-- ════════════════════════════════════════════════════════════════
-- Antes só existiam admin / gestor_cliente / colaborador_cliente, então a
-- equipe do escritório ficava cadastrada com papéis de CLIENTE.
--
-- O tipo real de perfis_usuarios.role varia entre ambientes (enum em alguns,
-- text com/sem CHECK em produção), então este script detecta e se adapta.
--
-- IMPORTANTE: rodar este arquivo SOZINHO, antes do próximo
-- (20261209100000_rls_zero_trust_rbac.sql). Se a coluna for enum, o Postgres
-- não permite usar o valor novo na mesma transação em que ele foi criado.

DO $$
DECLARE
  v_tipo   text;
  v_schema text;
  v_udt    text;
  r        record;
BEGIN
  SELECT c.data_type, c.udt_schema, c.udt_name
    INTO v_tipo, v_schema, v_udt
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name   = 'perfis_usuarios'
    AND c.column_name  = 'role';

  IF v_tipo IS NULL THEN
    RAISE EXCEPTION 'Coluna public.perfis_usuarios.role não encontrada';
  END IF;

  IF v_tipo = 'USER-DEFINED' THEN
    -- Coluna enum (qualquer que seja o nome do tipo)
    EXECUTE format('ALTER TYPE %I.%I ADD VALUE IF NOT EXISTS %L', v_schema, v_udt, 'funcionario');
    RAISE NOTICE 'Valor funcionario adicionado ao enum %.%', v_schema, v_udt;
  ELSE
    -- Coluna texto: troca eventuais CHECKs de role por um que inclua funcionario
    FOR r IN
      SELECT con.conname
      FROM pg_constraint con
      JOIN pg_attribute att
        ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
      WHERE con.conrelid = 'public.perfis_usuarios'::regclass
        AND con.contype  = 'c'
        AND att.attname  = 'role'
    LOOP
      EXECUTE format('ALTER TABLE public.perfis_usuarios DROP CONSTRAINT %I', r.conname);
      RAISE NOTICE 'CHECK antigo removido: %', r.conname;
    END LOOP;

    -- Papéis aceitos: os 4 oficiais + qualquer valor já gravado (não quebra dados existentes)
    SELECT string_agg(quote_literal(v), ', ' ORDER BY v)
      INTO v_udt
    FROM (
      SELECT unnest(ARRAY['admin', 'funcionario', 'gestor_cliente', 'colaborador_cliente']) AS v
      UNION
      SELECT DISTINCT role::text FROM public.perfis_usuarios WHERE role IS NOT NULL
    ) papeis;

    EXECUTE format(
      'ALTER TABLE public.perfis_usuarios ADD CONSTRAINT perfis_usuarios_role_check CHECK (role IN (%s))',
      v_udt
    );
    RAISE NOTICE 'Coluna role (%) agora aceita: %', v_tipo, v_udt;
  END IF;
END $$;
