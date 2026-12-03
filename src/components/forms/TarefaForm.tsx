'use client'

import { useState, useEffect } from 'react'
import { Loader2, Save, X, Paperclip, User } from 'lucide-react'
import type { Setor, Prioridade, StatusTarefa } from '@/types/database.types'
import { supabase } from '@/lib/supabase'
import { criarNotificacao } from '@/services/notificacoes'

interface TarefaPayload {
  titulo: string
  descricao: string | null
  setor: Setor | null
  prioridade: Prioridade
  prazo: string | null
  cliente_id: string | null
  responsavel: string | null    // nome texto (compatibilidade)
  atribuido_para: string | null // uuid → perfis_usuarios.id (se tiver login)
  status: StatusTarefa
}

// Membro da equipe — pode ou não ter conta de login
interface MembroEquipe {
  funcionario_id: string         // id em funcionarios
  nome: string
  cargo: string | null
  setor: string | null
  perfil_id: string | null       // id em perfis_usuarios (null = sem login)
}

interface Props {
  inicial?: Partial<TarefaPayload & { id: string }>
  onSalvo: (id: string) => void
  onCancelar: () => void
}

const SETORES: Setor[] = ['Legalização', 'Fiscal', 'Pessoal', 'Office Boy', 'Gerencial', 'Administrativo']
const PRIORIDADES: Prioridade[] = ['Baixa', 'Média', 'Alta', 'Urgente']
const STATUS_LIST: StatusTarefa[] = ['Pendente', 'Em andamento', 'Aguardando', 'Concluída', 'Cancelada']

export default function TarefaForm({ inicial, onSalvo, onCancelar }: Props) {
  const [form, setForm] = useState<TarefaPayload>({
    titulo: '', descricao: null, setor: null, prioridade: 'Média',
    prazo: null, cliente_id: null, responsavel: null, atribuido_para: null, status: 'Pendente',
    ...inicial,
  })
  const [clientes, setClientes]   = useState<Array<{ id: string; nome: string }>>([])
  const [equipe, setEquipe]       = useState<MembroEquipe[]>([])
  const [saving, setSaving]       = useState(false)
  const [erro, setErro]           = useState<string | null>(null)
  const [anexoNome, setAnexoNome] = useState<string | null>(null)
  const [meuId, setMeuId]         = useState<string | null>(null)
  const [meuNome, setMeuNome]     = useState<string>('')

  useEffect(() => {
    async function carregar() {
      const { data: { user } } = await supabase.auth.getUser()
      if (user) setMeuId(user.id)

      const [{ data: cls }, { data: funcs }, { data: perfis }] = await Promise.all([
        (supabase.from('clientes') as any).select('id, nome').order('nome'),
        (supabase.from('funcionarios') as any)
          .select('id, nome, cargo, setor, email')
          .eq('ativo', true)
          .order('nome'),
        (supabase.from('perfis_usuarios') as any)
          .select('id, nome, email, funcionario_id')
          .eq('ativo', true),
      ])

      setClientes((cls ?? []) as Array<{ id: string; nome: string }>)

      // Cruza funcionarios com perfis pelo email ou funcionario_id
      const perfilPorEmail = new Map<string, { id: string }>(
        (perfis ?? []).map((p: { id: string; email: string }) => [p.email?.toLowerCase(), { id: p.id }])
      )
      const perfilPorFuncId = new Map<string, { id: string }>(
        (perfis ?? [])
          .filter((p: { funcionario_id: string | null }) => p.funcionario_id)
          .map((p: { id: string; funcionario_id: string }) => [p.funcionario_id, { id: p.id }])
      )

      const membros: MembroEquipe[] = (funcs ?? []).map((f: {
        id: string; nome: string; cargo: string | null; setor: string | null; email: string | null
      }) => {
        const porId    = perfilPorFuncId.get(f.id)
        const porEmail = f.email ? perfilPorEmail.get(f.email.toLowerCase()) : undefined
        const perfil   = porId ?? porEmail ?? null
        return {
          funcionario_id: f.id,
          nome:           f.nome,
          cargo:          f.cargo,
          setor:          f.setor,
          perfil_id:      perfil?.id ?? null,
        }
      })

      setEquipe(membros)

      if (user) {
        const eu = membros.find(m => m.perfil_id === user.id)
        if (eu) setMeuNome(eu.nome)
        else {
          const p = (perfis ?? []).find((p: { id: string; nome: string }) => p.id === user.id)
          if (p) setMeuNome((p as { nome: string }).nome)
        }
      }
    }
    carregar()
  }, [])

  const set = (k: keyof TarefaPayload, v: unknown) => setForm((f) => ({ ...f, [k]: v || null }))

  // Ao selecionar um membro, preenche responsavel (nome) e atribuido_para (uuid se tiver login)
  function selecionarMembro(funcionarioId: string) {
    if (!funcionarioId) {
      setForm(f => ({ ...f, responsavel: null, atribuido_para: null }))
      return
    }
    const m = equipe.find(e => e.funcionario_id === funcionarioId)
    if (!m) return
    setForm(f => ({
      ...f,
      responsavel:    m.nome,
      atribuido_para: m.perfil_id ?? null,
    }))
  }

  // Valor atual do select — tenta achar o funcionario pela correspondência de nome ou perfil_id
  const membroSelecionado = equipe.find(
    m => m.perfil_id === form.atribuido_para || (form.responsavel && m.nome === form.responsavel)
  )

  async function salvar() {
    if (!form.titulo.trim()) { setErro('Título obrigatório.'); return }
    setSaving(true); setErro(null)

    const anteriorAtribuido = inicial?.atribuido_para ?? null
    const novoAtribuido     = form.atribuido_para ?? null

    try {
      const payload = {
        titulo:         form.titulo.trim(),
        descricao:      form.descricao,
        setor:          form.setor,
        prioridade:     form.prioridade,
        prazo:          form.prazo,
        cliente_id:     form.cliente_id,
        responsavel:    form.responsavel,       // nome texto para exibição legada
        atribuido_para: novoAtribuido,
        status:         form.status,
        ...(novoAtribuido && novoAtribuido !== anteriorAtribuido ? {
          atribuido_por: meuId,
          atribuido_em:  new Date().toISOString(),
        } : {}),
      }

      const q = inicial?.id
        ? (supabase.from('tarefas') as any).update(payload).eq('id', inicial.id).select('id').single()
        : (supabase.from('tarefas') as any).insert(payload).select('id').single()

      const { data, error } = await q
      if (error) throw error

      // Notifica somente se tem perfil com login e é diferente do criador
      if (novoAtribuido && novoAtribuido !== anteriorAtribuido && novoAtribuido !== meuId) {
        await criarNotificacao({
          destinatario:    novoAtribuido,
          tipo:            'tarefa_delegada',
          titulo:          `Nova tarefa: ${form.titulo.trim()}`,
          corpo:           meuNome ? `Atribuída por ${meuNome}` : undefined,
          referencia_tipo: 'tarefa',
          referencia_id:   data.id,
        })
      }

      onSalvo(data.id)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao salvar.')
    } finally {
      setSaving(false)
    }
  }

  // Agrupa equipe por setor para o <select>
  const setoresPresentes = [...new Set(equipe.map(m => m.setor).filter(Boolean))] as string[]
  const semSetor         = equipe.filter(m => !m.setor)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <label className="input-label">Título *</label>
          <input className="input" placeholder="Descreva a tarefa..." value={form.titulo} onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))} />
        </div>
        <div className="sm:col-span-2">
          <label className="input-label">Descrição Detalhada</label>
          <textarea className="input resize-none" rows={3} value={form.descricao ?? ''} onChange={(e) => set('descricao', e.target.value)} />
        </div>
        <div>
          <label className="input-label">Empresa Vinculada</label>
          <select className="input" value={form.cliente_id ?? ''} onChange={(e) => set('cliente_id', e.target.value)}>
            <option value="">Sem empresa</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        <div>
          <label className="input-label">Setor</label>
          <select className="input" value={form.setor ?? ''} onChange={(e) => set('setor', e.target.value)}>
            <option value="">Selecione...</option>
            {SETORES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        {/* Responsável — toda a equipe interna */}
        <div className="sm:col-span-2">
          <label className="input-label flex items-center gap-1.5">
            <User size={12} />
            Responsável
          </label>
          <select
            className="input"
            value={membroSelecionado?.funcionario_id ?? ''}
            onChange={(e) => selecionarMembro(e.target.value)}
          >
            <option value="">Sem responsável</option>
            {setoresPresentes.map(setor => (
              <optgroup key={setor} label={setor}>
                {equipe.filter(m => m.setor === setor).map(m => (
                  <option key={m.funcionario_id} value={m.funcionario_id}>
                    {m.nome}{m.cargo ? ` — ${m.cargo}` : ''}{!m.perfil_id ? ' (sem login)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
            {semSetor.length > 0 && (
              <optgroup label="Outros">
                {semSetor.map(m => (
                  <option key={m.funcionario_id} value={m.funcionario_id}>
                    {m.nome}{m.cargo ? ` — ${m.cargo}` : ''}{!m.perfil_id ? ' (sem login)' : ''}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <p className="text-xs text-brand-400 mt-1">
            Usuários com login recebem notificação automática no dashboard.
          </p>
        </div>

        <div>
          <label className="input-label">Prioridade</label>
          <select className="input" value={form.prioridade} onChange={(e) => setForm((f) => ({ ...f, prioridade: e.target.value as Prioridade }))}>
            {PRIORIDADES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label className="input-label">Status</label>
          <select className="input" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as StatusTarefa }))}>
            {STATUS_LIST.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="input-label">Data de Vencimento</label>
          <input type="date" className="input" value={form.prazo ?? ''} onChange={(e) => set('prazo', e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="input-label">Anexo (Storage privado)</label>
          <label className="flex items-center gap-2 cursor-pointer input text-brand-500 hover:text-brand-700">
            <Paperclip size={15} />
            <span className="text-sm">{anexoNome ?? 'Selecionar arquivo...'}</span>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              className="hidden"
              onChange={(e) => setAnexoNome(e.target.files?.[0]?.name ?? null)}
            />
          </label>
          <p className="text-xs text-brand-400 mt-1">PDF, JPG, PNG ou WEBP — máx. 20 MB.</p>
        </div>
      </div>

      {erro && <p className="text-sm text-danger-600">{erro}</p>}

      <div className="flex gap-2 pt-1">
        <button onClick={salvar} disabled={saving} className="btn-primary">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          {inicial?.id ? 'Salvar Alterações' : 'Criar Tarefa'}
        </button>
        <button onClick={onCancelar} className="btn-secondary"><X size={14} /> Cancelar</button>
      </div>
    </div>
  )
}
