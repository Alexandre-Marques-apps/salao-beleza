import { getSupabase } from '../../../lib/db.js'
import { getSessao, json } from '../../../lib/session.js'

// ── Vitrine de joias (totem e Loja do app da cliente) ──
// Lê o estoque da Loja de Joias: o que é vendido no ADM aparece como
// "Esgotado" aqui sozinho. Só campos de vitrine — custo e histórico nunca
// saem daqui. Precisa de alguém logado (totem, cliente ou equipe).
export async function GET(req) {
  if (!getSessao(req)) return json({ ok: false }, { status: 401 })
  try {
    const sb = getSupabase()
    const [prods, cfg] = await Promise.all([
      sb.from('loja_produtos').select('id,slug,nome,categoria,preco,foto,quantidade,descricao')
        .eq('ativo', true).eq('vitrine', true).order('nome'),
      sb.from('salon_settings').select('value').eq('key', 'loja_vitrine').maybeSingle(),
    ])
    if (prods.error) return json({ ok: false }, { status: 500 })
    let whatsapp = ''
    try { whatsapp = String(JSON.parse(cfg.data?.value || '{}').whatsapp || '') } catch {}
    const itens = prods.data.map(p => ({
      slug: p.slug || p.id, nome: p.nome, categoria: p.categoria || '', preco: Number(p.preco),
      foto: p.foto || '', qtd: Math.max(0, p.quantidade), ativo: true, descricao: p.descricao || '',
    }))
    return json({ ok: true, itens, whatsapp })
  } catch {
    return json({ ok: false }, { status: 500 })
  }
}
