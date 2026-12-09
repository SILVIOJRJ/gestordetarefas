-- ════════════════════════════════════════════════════════════════
-- Novo papel: funcionario (equipe interna do escritório)
-- ════════════════════════════════════════════════════════════════
-- Antes só existiam admin / gestor_cliente / colaborador_cliente, então a
-- equipe do escritório ficava cadastrada com papéis de CLIENTE.
--
-- IMPORTANTE: rodar este arquivo SOZINHO, antes do próximo
-- (20261209100000_rls_zero_trust_rbac.sql). O Postgres não permite usar um
-- valor novo de enum na mesma transação em que ele foi criado.

ALTER TYPE role_usuario ADD VALUE IF NOT EXISTS 'funcionario' AFTER 'admin';
