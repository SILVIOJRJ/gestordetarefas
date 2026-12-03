'use client'

import { useEffect, useState, useRef } from 'react'
import { Bell, CheckCheck, ExternalLink } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import {
  buscarNotificacoes, marcarLida, marcarTodasLidas, contarNaoLidas,
  type Notificacao,
} from '@/services/notificacoes'
import { useRouter } from 'next/navigation'

const TIPO_COR: Record<string, string> = {
  tarefa_delegada:  'bg-indigo-100 text-indigo-700',
  tarefa_atualizada:'bg-blue-100 text-blue-700',
  comentario:       'bg-purple-100 text-purple-700',
  andamento:        'bg-green-100 text-green-700',
  prazo:            'bg-red-100 text-red-700',
}

const TIPO_LABEL: Record<string, string> = {
  tarefa_delegada:   'Nova tarefa',
  tarefa_atualizada: 'Atualização',
  comentario:        'Comentário',
  andamento:         'Andamento',
  prazo:             'Prazo',
}

function ROTA_REF(tipo: string | null, id: string | null): string | null {
  if (!id) return null
  if (tipo === 'tarefa') return `/tarefas`
  return null
}

export default function NotificacoesPanel() {
  const router   = useRouter()
  const [aberto, setAberto]       = useState(false)
  const [userId, setUserId]       = useState<string | null>(null)
  const [notifs, setNotifs]       = useState<Notificacao[]>([])
  const [naoLidas, setNaoLidas]   = useState(0)
  const [marcando, setMarcando]   = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return
      setUserId(user.id)
      contarNaoLidas(user.id).then(setNaoLidas)
    })
  }, [])

  // Fecha ao clicar fora
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  async function abrirPainel() {
    setAberto(a => !a)
    if (!userId || aberto) return
    const lista = await buscarNotificacoes(userId, 30)
    setNotifs(lista)
  }

  async function lerTodas() {
    if (!userId) return
    setMarcando(true)
    await marcarTodasLidas(userId)
    setNotifs(n => n.map(x => ({ ...x, lida: true })))
    setNaoLidas(0)
    setMarcando(false)
  }

  async function clicarNotif(n: Notificacao) {
    if (!n.lida) {
      await marcarLida(n.id)
      setNotifs(list => list.map(x => x.id === n.id ? { ...x, lida: true } : x))
      setNaoLidas(c => Math.max(0, c - 1))
    }
    const rota = ROTA_REF(n.referencia_tipo, n.referencia_id)
    if (rota) { setAberto(false); router.push(rota) }
  }

  const tempoRelativo = (iso: string) => {
    const diff = Date.now() - new Date(iso).getTime()
    const min  = Math.floor(diff / 60000)
    if (min < 1)   return 'agora'
    if (min < 60)  return `${min}m atrás`
    const h = Math.floor(min / 60)
    if (h < 24)    return `${h}h atrás`
    return `${Math.floor(h / 24)}d atrás`
  }

  return (
    <div ref={ref} className="relative">
      <button
        onClick={abrirPainel}
        className="relative p-2 rounded-xl text-brand-500 hover:bg-brand-100 transition"
        aria-label="Notificações"
      >
        <Bell size={18} />
        {naoLidas > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold px-0.5">
            {naoLidas > 99 ? '99+' : naoLidas}
          </span>
        )}
      </button>

      {aberto && (
        <div className="absolute right-0 top-full mt-2 w-80 bg-white rounded-2xl shadow-2xl border border-brand-100 z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-brand-100">
            <span className="font-semibold text-sm text-brand-900">Notificações</span>
            {naoLidas > 0 && (
              <button
                onClick={lerTodas}
                disabled={marcando}
                className="flex items-center gap-1 text-xs text-accent-600 hover:text-accent-800 transition"
              >
                <CheckCheck size={13} /> Marcar todas como lidas
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-brand-50">
            {notifs.length === 0 && (
              <p className="text-xs text-brand-300 text-center py-10">Nenhuma notificação.</p>
            )}
            {notifs.map(n => (
              <button
                key={n.id}
                onClick={() => clicarNotif(n)}
                className={`w-full text-left px-4 py-3 hover:bg-brand-50 transition flex gap-3 items-start
                  ${!n.lida ? 'bg-indigo-50/40' : ''}`}
              >
                <span className={`mt-0.5 shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full whitespace-nowrap
                  ${TIPO_COR[n.tipo] ?? 'bg-brand-100 text-brand-600'}`}>
                  {TIPO_LABEL[n.tipo] ?? n.tipo}
                </span>
                <div className="flex-1 min-w-0">
                  <p className={`text-xs leading-snug truncate ${!n.lida ? 'font-semibold text-brand-900' : 'text-brand-700'}`}>
                    {n.titulo}
                  </p>
                  {n.corpo && <p className="text-xs text-brand-400 truncate mt-0.5">{n.corpo}</p>}
                  <p className="text-[10px] text-brand-300 mt-1">{tempoRelativo(n.criado_em)}</p>
                </div>
                {n.referencia_id && <ExternalLink size={12} className="text-brand-300 mt-0.5 shrink-0" />}
                {!n.lida && <span className="w-2 h-2 rounded-full bg-indigo-500 mt-1 shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
