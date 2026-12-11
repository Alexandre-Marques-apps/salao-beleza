import { getSupabase } from '../../../lib/db.js'
import { getSessao, json } from '../../../lib/session.js'

// ── Loja de Joias ──────────────────────────────────────
// Estoque por modelo, vendas (que baixam o estoque), vendas a receber e
// finanças. Só os logins de ADM (Alexandre e Morgane) usam esta rota.
// As operações que mexem no estoque rodam dentro do banco (funções
// loja_*), numa transação só: ou tudo grava, ou nada grava.

const FORMAS = ['pix', 'dinheiro', 'debito', 'credito', 'a_receber']
const FORMAS_RECEBER = ['pix', 'dinheiro', 'debito', 'credito']
const TAXAS_PADRAO = { debito: 0, credito_1x: 0, credito_parcelado: 0 }

const erro = (msg, status = 400) => json({ ok: false, erro: msg }, { status })
const texto = (v, max = 120) => String(v ?? '').trim().slice(0, max)
const dinheiro = v => {
  if (v === '' || v === null || v === undefined) return 0
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN
}
const inteiro = v => { const n = Number(v); return Number.isInteger(n) ? n : NaN }
const dataOk = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s))
const uuidOk = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''))
const pct = v => { const n = dinheiro(v); return Number.isFinite(n) && n >= 0 && n < 30 ? n : NaN }
// foto da peça: as do catálogo original (/joias/...) ou as enviadas pelo ADM (Storage, pasta fotos/)
const FOTO_OK = /^(\/joias\/[\w.-]+|https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/mesa\/fotos\/[\w.-]+)$/
const CAMINHO_OK = /^fotos\/[\w.-]+$/

// erro do banco → mensagem para quem está usando
function traduz(e) {
  const m = String(e?.message || '')
  if (e?.code === '23505') return 'Já existe uma peça com esse código.'
  if (m.includes('SEM_ESTOQUE')) {
    const [, nome, q] = m.slice(m.indexOf('SEM_ESTOQUE')).split('|')
    const n = parseInt(q, 10) || 0
    return n === 0 ? `${nome} está esgotada.` : `Só ${n === 1 ? 'resta 1 unidade' : `restam ${n} unidades`} de ${nome} em estoque.`
  }
  const mapa = {
    VENDA_SEM_ITENS: 'Adicione pelo menos uma peça à venda.',
    FORMA_INVALIDA: 'Escolha a forma de pagamento.',
    A_RECEBER_SEM_CLIENTE: 'Para vender a receber, informe o nome da cliente.',
    A_RECEBER_SEM_VALOR: 'Venda a receber precisa ter valor.',
    QTD_INVALIDA: 'Quantidade inválida.',
    PRODUTO_INEXISTENTE: 'Essa peça não existe mais ou está arquivada.',
    DESCONTO_MAIOR: 'O desconto é maior que o valor da venda.',
    DESCONTO_INVALIDO: 'Desconto inválido.',
    PRECO_INVALIDO: 'Preço inválido.',
    CUSTO_INVALIDO: 'Custo inválido.',
    PARCELAS_INVALIDAS: 'Número de parcelas inválido.',
    TEM_PARCELA_PAGA: 'Essa venda já tem parcela recebida. Desfaça o recebimento antes de cancelar.',
    VENDA_NAO_ENCONTRADA: 'Venda não encontrada ou já cancelada.',
    CREDIARIO_INEXISTENTE: 'Esse crediário não existe mais. Feche e abra a venda de novo.',
    AJUSTE_SEM_MOTIVO: 'Informe o motivo do ajuste.',
  }
  for (const k of Object.keys(mapa)) if (m.includes(k)) return mapa[k]
  return 'Não foi possível concluir. Tente novamente.'
}

// compras (não canceladas) de um crediário e os limites do mês "AAAA-MM"
async function parcelasDoMes(sb, b) {
  if (!uuidOk(b.crediario_id)) return { erro: erro('Crediário inválido.') }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.mes || ''))) return { erro: erro('Mês inválido.') }
  const { data, error } = await sb.from('loja_vendas').select('id').eq('crediario_id', b.crediario_id).eq('status', 'concluida')
  if (error) return { erro: erro(traduz(error)) }
  if (!data?.length) return { erro: erro('Crediário não encontrado.', 404) }
  const [a, m] = b.mes.split('-').map(Number)
  const fim = new Date(Date.UTC(a, m, 0)).getUTCDate()
  return { ids: data.map(v => v.id), de: `${b.mes}-01`, ate: `${b.mes}-${String(fim).padStart(2, '0')}` }
}

async function lerVitrine(supabase) {
  const { data } = await supabase.from('salon_settings').select('value').eq('key', 'loja_vitrine').maybeSingle()
  try { return { whatsapp: '', ...(data?.value ? JSON.parse(data.value) : {}) } } catch { return { whatsapp: '' } }
}

async function lerTaxas(supabase) {
  const { data } = await supabase.from('salon_settings').select('value').eq('key', 'loja_taxas').maybeSingle()
  try { return { ...TAXAS_PADRAO, ...(data?.value ? JSON.parse(data.value) : {}) } } catch { return { ...TAXAS_PADRAO } }
}

// ── ações ──────────────────────────────────────────────
const acoes = {
  // tudo o que a tela precisa: peças, vendas do período, parcelas e taxas
  async dados(sb, b) {
    const de = dataOk(b.de) ? b.de : null, ate = dataOk(b.ate) ? b.ate : null
    if (!de || !ate || de > ate) return erro('Período inválido.')
    const [prods, vendas, abertos, recebidos, taxas, vitrine, creds] = await Promise.all([
      sb.from('loja_produtos').select('*').order('nome'),
      sb.from('loja_vendas').select('*, itens:loja_venda_itens(*), recebiveis:loja_recebiveis(*)').gte('data', de).lte('data', ate)
        .order('data', { ascending: false }).order('criado_em', { ascending: false }),
      sb.from('loja_recebiveis').select('*, venda:loja_vendas(cliente_nome,cliente_telefone,data,total,parcelas,crediario_id)')
        .is('pago_em', null).order('vencimento'),
      sb.from('loja_recebiveis').select('*, venda:loja_vendas(cliente_nome,cliente_telefone,data,total,parcelas,crediario_id)')
        .gte('pago_em', de).lte('pago_em', ate).order('pago_em', { ascending: false }),
      lerTaxas(sb),
      lerVitrine(sb),
      sb.from('loja_crediarios').select('*, vendas:loja_vendas(id,data,total,status,parcelas,criado_em,criado_por,itens:loja_venda_itens(nome,quantidade,preco_unit),recebiveis:loja_recebiveis(*))')
        .order('criado_em'),
    ])
    const falha = [prods, vendas, abertos, recebidos, creds].find(r => r.error)
    if (falha) return erro('Não consegui carregar a loja. Tente de novo.', 500)
    // crediários ativos: os que ainda têm parcela em aberto numa compra não cancelada
    const crediarios = creds.data.filter(c => (c.vendas || []).some(v => v.status === 'concluida' && (v.recebiveis || []).some(r => !r.pago_em)))
    return json({ ok: true, produtos: prods.data, vendas: vendas.data, abertos: abertos.data, recebidos: recebidos.data, taxas, vitrine, crediarios })
  },

  async produto_salvar(sb, b, quem) {
    const nome = texto(b.nome, 80), codigo = texto(b.codigo, 30) || null, categoria = texto(b.categoria, 40) || null
    const custo = dinheiro(b.custo), preco = dinheiro(b.preco), minimo = inteiro(b.estoque_minimo ?? 1)
    if (!nome) return erro('Informe o nome da peça.')
    if (!(custo >= 0) || !(preco >= 0)) return erro('Custo e preço precisam ser valores válidos.')
    if (!(minimo >= 0 && minimo <= 999)) return erro('Estoque mínimo inválido.')
    const foto = texto(b.foto, 400) || null, foto_path = texto(b.foto_path, 120) || null
    if (foto && !FOTO_OK.test(foto)) return erro('Foto inválida. Envie a foto de novo.')
    if (foto_path && !CAMINHO_OK.test(foto_path)) return erro('Foto inválida. Envie a foto de novo.')
    const linha = {
      nome, codigo, categoria, custo, preco, estoque_minimo: minimo, atualizado_em: new Date().toISOString(),
      foto, foto_path, descricao: texto(b.descricao, 1000) || null, vitrine: b.vitrine !== false,
    }
    if (b.id) {
      if (!uuidOk(b.id)) return erro('Peça inválida.')
      const { data, error } = await sb.from('loja_produtos').update(linha).eq('id', b.id).select()
      if (error) return erro(traduz(error))
      if (!data?.length) return erro('Peça não encontrada.', 404)
      return json({ ok: true, produto: data[0] })
    }
    const inicial = inteiro(b.quantidade_inicial || 0)
    if (!(inicial >= 0 && inicial <= 9999)) return erro('Quantidade inicial inválida.')
    const { data, error } = await sb.from('loja_produtos').insert({ ...linha, quantidade: 0 }).select()
    if (error) return erro(traduz(error))
    const prod = data[0]
    if (inicial > 0) {
      const r = await sb.rpc('loja_entrada_estoque', { p_produto: prod.id, p_qtd: inicial, p_custo: custo, p_obs: 'Estoque inicial', p_quem: quem })
      if (r.error) return erro(traduz(r.error))
    }
    return json({ ok: true, produto: prod })
  },

  async produto_ativo(sb, b) {
    if (!uuidOk(b.id)) return erro('Peça inválida.')
    const { error } = await sb.from('loja_produtos').update({ ativo: !!b.ativo, atualizado_em: new Date().toISOString() }).eq('id', b.id)
    return error ? erro(traduz(error)) : json({ ok: true })
  },

  async entrada(sb, b, quem) {
    const qtd = inteiro(b.quantidade), custo = b.custo === '' || b.custo == null ? null : dinheiro(b.custo)
    if (!uuidOk(b.produto_id)) return erro('Peça inválida.')
    if (!(qtd > 0 && qtd <= 9999)) return erro('Informe quantas peças entraram.')
    if (custo !== null && !(custo >= 0)) return erro('Custo inválido.')
    const { error } = await sb.rpc('loja_entrada_estoque', { p_produto: b.produto_id, p_qtd: qtd, p_custo: custo, p_obs: texto(b.observacao, 200), p_quem: quem })
    return error ? erro(traduz(error)) : json({ ok: true })
  },

  async ajuste(sb, b, quem) {
    const qtd = inteiro(b.quantidade)
    if (!uuidOk(b.produto_id)) return erro('Peça inválida.')
    if (!(qtd >= 0 && qtd <= 9999)) return erro('Informe a quantidade contada.')
    const { error } = await sb.rpc('loja_ajustar_estoque', { p_produto: b.produto_id, p_qtd: qtd, p_obs: texto(b.observacao, 200), p_quem: quem })
    return error ? erro(traduz(error)) : json({ ok: true })
  },

  async vender(sb, b, quem) {
    if (!uuidOk(b.chave_idem)) return erro('Venda inválida. Feche e abra a venda de novo.')
    if (!FORMAS.includes(b.forma_pagamento)) return erro('Escolha a forma de pagamento.')
    if (!dataOk(b.data)) return erro('Data da venda inválida.')
    const itens = Array.isArray(b.itens) ? b.itens.slice(0, 50) : []
    if (!itens.length) return erro('Adicione pelo menos uma peça à venda.')
    const limpos = []
    for (const it of itens) {
      const q = inteiro(it.quantidade), p = dinheiro(it.preco_unit)
      if (!uuidOk(it.produto_id) || !(q > 0 && q <= 999) || !(p >= 0)) return erro('Confira as peças e quantidades da venda.')
      limpos.push({ produto_id: it.produto_id, quantidade: q, preco_unit: p })
    }
    const parcelas = inteiro(b.parcelas || 1), desconto = dinheiro(b.desconto), taxa = pct(b.taxa_pct || 0)
    if (!(parcelas >= 1 && parcelas <= (b.forma_pagamento === 'a_receber' ? 24 : 12))) return erro('Número de parcelas inválido.')
    if (b.crediario_id && !uuidOk(b.crediario_id)) return erro('Crediário inválido.')
    if (b.cliente_id && !uuidOk(b.cliente_id)) return erro('Cliente inválida.')
    if (!(desconto >= 0)) return erro('Desconto inválido.')
    if (Number.isNaN(taxa)) return erro('Taxa da maquininha inválida.')
    if (b.forma_pagamento === 'a_receber' && b.primeiro_vencimento && !dataOk(b.primeiro_vencimento)) return erro('Data do 1º vencimento inválida.')
    const p = {
      chave_idem: b.chave_idem, data: b.data, forma_pagamento: b.forma_pagamento, parcelas, desconto, taxa_pct: taxa,
      cliente_nome: texto(b.cliente_nome, 80), cliente_telefone: texto(b.cliente_telefone, 30),
      primeiro_vencimento: b.primeiro_vencimento || null, observacao: texto(b.observacao, 200), feito_por: quem, itens: limpos,
      crediario_id: b.forma_pagamento === 'a_receber' ? (b.crediario_id || null) : null, cliente_id: b.cliente_id || null,
    }
    const { data, error } = await sb.rpc('loja_registrar_venda', { p })
    if (error) {
      // dois envios da mesma venda ao mesmo tempo: o segundo bate na chave única → é a mesma venda
      if (error.code === '23505') {
        const { data: ja } = await sb.from('loja_vendas').select('id').eq('chave_idem', b.chave_idem).maybeSingle()
        if (ja) return json({ ok: true, id: ja.id, repetida: true })
        return erro('Não foi possível concluir. Tente novamente.')
      }
      return erro(traduz(error))
    }
    return json({ ok: true, id: data?.id, repetida: !!data?.repetida })
  },

  async cancelar_venda(sb, b, quem) {
    if (!uuidOk(b.id)) return erro('Venda inválida.')
    const { error } = await sb.rpc('loja_cancelar_venda', { p_id: b.id, p_quem: quem })
    return error ? erro(traduz(error)) : json({ ok: true })
  },

  async receber(sb, b, quem) {
    if (!uuidOk(b.id)) return erro('Parcela inválida.')
    if (!FORMAS_RECEBER.includes(b.forma)) return erro('Escolha como recebeu.')
    if (!dataOk(b.pago_em)) return erro('Data do recebimento inválida.')
    const { data, error } = await sb.from('loja_recebiveis')
      .update({ pago_em: b.pago_em, forma_recebimento: b.forma, recebido_por: quem })
      .eq('id', b.id).is('pago_em', null).select()
    if (error) return erro(traduz(error))
    if (!data?.length) return erro('Essa parcela já foi recebida.')
    return json({ ok: true })
  },

  // crediário: "Recebi" quita o mês inteiro (todas as parcelas das compras do crediário que vencem nele)
  async receber_mes(sb, b, quem) {
    if (!FORMAS_RECEBER.includes(b.forma)) return erro('Escolha como recebeu.')
    if (!dataOk(b.pago_em)) return erro('Data do recebimento inválida.')
    const alvo = await parcelasDoMes(sb, b)
    if (alvo.erro) return alvo.erro
    const { data, error } = await sb.from('loja_recebiveis')
      .update({ pago_em: b.pago_em, forma_recebimento: b.forma, recebido_por: quem })
      .in('venda_id', alvo.ids).gte('vencimento', alvo.de).lte('vencimento', alvo.ate).is('pago_em', null).select()
    if (error) return erro(traduz(error))
    if (!data?.length) return erro('Essa parcela já foi recebida.')
    return json({ ok: true, valor: data.reduce((s, r) => s + Number(r.valor), 0) })
  },

  async desfazer_mes(sb, b) {
    const alvo = await parcelasDoMes(sb, b)
    if (alvo.erro) return alvo.erro
    const { data, error } = await sb.from('loja_recebiveis')
      .update({ pago_em: null, forma_recebimento: null, recebido_por: null })
      .in('venda_id', alvo.ids).gte('vencimento', alvo.de).lte('vencimento', alvo.ate).not('pago_em', 'is', null).select()
    if (error) return erro(traduz(error))
    if (!data?.length) return erro('Nada recebido nesse mês.')
    return json({ ok: true })
  },

  async desfazer_recebimento(sb, b) {
    if (!uuidOk(b.id)) return erro('Parcela inválida.')
    const { data, error } = await sb.from('loja_recebiveis')
      .update({ pago_em: null, forma_recebimento: null, recebido_por: null }).eq('id', b.id).select()
    if (error) return erro(traduz(error))
    if (!data?.length) return erro('Parcela não encontrada.')
    return json({ ok: true })
  },

  async taxas_salvar(sb, b) {
    const t = { debito: pct(b.debito), credito_1x: pct(b.credito_1x), credito_parcelado: pct(b.credito_parcelado) }
    if (Object.values(t).some(Number.isNaN)) return erro('As taxas precisam estar entre 0% e 30%.')
    const { error } = await sb.from('salon_settings').upsert({ key: 'loja_taxas', value: JSON.stringify(t), updated_at: new Date().toISOString() })
    return error ? erro(traduz(error)) : json({ ok: true, taxas: t })
  },

  async vitrine_salvar(sb, b) {
    const dig = String(b.whatsapp ?? '').replace(/\D/g, '')
    if (dig && (dig.length < 10 || dig.length > 13)) return erro('WhatsApp inválido. Use DDD + número.')
    const { error } = await sb.from('salon_settings').upsert({ key: 'loja_vitrine', value: JSON.stringify({ whatsapp: dig }), updated_at: new Date().toISOString() })
    return error ? erro(traduz(error)) : json({ ok: true, vitrine: { whatsapp: dig } })
  },

  async historico(sb, b) {
    if (!uuidOk(b.produto_id)) return erro('Peça inválida.')
    const { data, error } = await sb.from('loja_movimentos').select('*').eq('produto_id', b.produto_id)
      .order('criado_em', { ascending: false }).limit(60)
    return error ? erro(traduz(error)) : json({ ok: true, movimentos: data })
  },
}

export async function POST(req) {
  const s = getSessao(req)
  if (!s) return erro('Faça login', 401)
  if (s.mc) return erro('Troque sua senha para continuar', 403)
  if (s.p !== 'admin') return erro('Disponível só para o administrador', 403)
  let b
  try { b = await req.json() } catch { return erro('Requisição inválida') }
  const fn = acoes[b?.acao]
  if (!fn) return erro('Ação inválida')
  try {
    const sb = getSupabase()
    // login de profissional com acesso ADM (Morgane): confere no banco, a cada
    // uso, se ela continua ativa e com acesso ADM — mexe com dinheiro e estoque
    if (s.k === 'prof') {
      const { data: prof } = await sb.from('salon_professionals').select('id').eq('id', s.id).eq('active', true).eq('is_admin', true).maybeSingle()
      if (!prof) return erro('Disponível só para o administrador', 403)
    }
    return await fn(sb, b, s.n || 'ADM')
  } catch (e) {
    return erro('Erro no servidor. Tente de novo.', 500)
  }
}
