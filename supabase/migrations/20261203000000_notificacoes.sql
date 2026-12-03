-- ── Tabela de notificações do sistema ────────────────────────
CREATE TABLE IF NOT EXISTS public.notificacoes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  destinatario uuid NOT NULL REFERENCES public.perfis_usuarios(id) ON DELETE CASCADE,
  tipo         text NOT NULL, -- 'tarefa_delegada' | 'tarefa_atualizada' | 'comentario' | 'andamento' | 'prazo'
  titulo       text NOT NULL,
  corpo        text,
  referencia_tipo text, -- 'tarefa' | 'processo' etc.
  referencia_id   uuid,
  lida         boolean DEFAULT false,
  criado_em    timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notificacoes_dest ON public.notificacoes(destinatario, lida, criado_em DESC);

ALTER TABLE public.notificacoes ENABLE ROW LEVEL SECURITY;

-- Cada usuário vê apenas as suas notificações
CREATE POLICY notif_own ON public.notificacoes
  FOR ALL USING (auth.uid() = destinatario)
  WITH CHECK (auth.uid() = destinatario);

-- Admin pode inserir notificações para qualquer usuário
CREATE POLICY notif_admin_insert ON public.notificacoes
  FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- ── Adiciona coluna atribuido_para na tarefa se ainda não existe ──
ALTER TABLE public.tarefas
  ADD COLUMN IF NOT EXISTS atribuido_para uuid REFERENCES public.perfis_usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS atribuido_por  uuid REFERENCES public.perfis_usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS atribuido_em   timestamptz,
  ADD COLUMN IF NOT EXISTS privado        boolean DEFAULT false;
