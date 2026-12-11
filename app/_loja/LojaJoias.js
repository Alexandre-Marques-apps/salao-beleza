'use client'
import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'

// ══════════════════════════════════════════════════════
// LOJA DE JOIAS — estoque por modelo, vendas, a receber e finanças
// Fica dentro do painel ADM (Alexandre e Morgane). Tudo passa por
// /api/loja; o estoque só muda dentro do banco, numa transação.
// ══════════════════════════════════════════════════════

const C = {
  surface: '#f6f1e8', surfaceLow: '#efe8db', surfaceMed: '#e6dccb', surfaceWhite: '#fffdf8',
  primary: '#8a5719', primaryDeep: '#5c390e', primaryLight: '#e2b569', primaryPale: '#f7ead0',
  onSurface: '#241d13', onSurfaceMed: '#524634', onSurfaceLow: '#8a7a63',
  danger: '#b3383a', dangerPale: '#fbe9e9', success: '#3a7a4a', successPale: '#e5f1e7',
  amber: '#976415', amberPale: '#f8eed8',
}

const FORMAS = [
  { id: 'pix', rot: 'PIX' },
  { id: 'dinheiro', rot: 'Dinheiro' },
  { id: 'debito', rot: 'Débito' },
  { id: 'credito', rot: 'Crédito' },
  { id: 'a_receber', rot: 'Crediário' },
]
const ROT_FORMA = Object.fromEntries(FORMAS.map(f => [f.id, f.rot]))
const FORMAS_RECEBER = FORMAS.filter(f => f.id !== 'a_receber')
// mesmas categorias (e ordem) da vitrine do totem e da Loja do app
const CATEGORIAS = ['Anéis', 'Argolas', 'Brincos', 'Ear Cuffs', 'Colares', 'Pulseiras', 'Piercings', 'Pingentes', 'Tornozeleiras', 'Conjuntos']
const MOTIVOS_AJUSTE = ['Contagem do estoque', 'Peça com defeito', 'Perda', 'Brinde']
const ROT_MOV = { entrada: 'Entrada', venda: 'Venda', cancelamento: 'Venda cancelada — voltou', ajuste: 'Ajuste de contagem' }

// ── formatação ─────────────────────────────────────────
const brl = n => `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pctFmt = n => `${Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const dois = n => String(n).padStart(2, '0')
const isoDe = d => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`
const hoje = () => isoDe(new Date())
const somaDias = (iso, n) => { const [a, m, d] = iso.split('-').map(Number); return isoDe(new Date(a, m - 1, d + n)) }
const dataBR = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : ''
const dataCurta = iso => iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : ''
const diaSemana = iso => { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long' }) }
const horaDe = ts => ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''
const quandoDe = ts => ts ? new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
const mesAtual = () => hoje().slice(0, 7)
const somaMes = (m, n) => { const [a, b] = m.split('-').map(Number); const d = new Date(a, b - 1 + n, 1); return `${d.getFullYear()}-${dois(d.getMonth() + 1)}` }
const nomeMes = m => { const t = new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1) }
const limitesMes = m => { const [a, b] = m.split('-').map(Number); return { de: `${m}-01`, ate: `${m}-${dois(new Date(a, b, 0).getDate())}` } }
const diasEntre = (de, ate) => { const p = s => { const [a, m, d] = s.split('-').map(Number); return Date.UTC(a, m - 1, d) }; return Math.round((p(ate) - p(de)) / 86400000) }
const r2 = n => Math.round(n * 100) / 100

// "45", "45,90", "1.234,50", "45.90" → número
function valor(v) {
  if (typeof v === 'number') return v
  let s = String(v ?? '').trim().replace(/[R$\s]/g, '')
  if (!s) return 0
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s)
  return Number.isFinite(n) ? r2(n) : NaN
}
const paraCampo = n => (n === null || n === undefined || n === '') ? '' : String(n).replace('.', ',')
const paraDinheiro = n => (n === null || n === undefined || n === '') ? '' : Number(n).toFixed(2).replace('.', ',')

function novaChave() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

async function api(acao, dados = {}) {
  try {
    const r = await fetch('/api/loja', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, ...dados }) })
    return await r.json().catch(() => ({ ok: false, erro: 'Resposta inválida do servidor. Tente de novo.' }))
  } catch {
    return { ok: false, erro: 'Sem conexão. Confira a internet e tente de novo.', rede: true }
  }
}

function situacao(p) {
  if (p.quantidade <= 0) return { t: 'Esgotada', cor: C.danger, bg: C.dangerPale }
  if (p.quantidade <= p.estoque_minimo) return { t: `Acabando · ${p.quantidade}`, cor: C.amber, bg: C.amberPale }
  return { t: `${p.quantidade} em estoque`, cor: C.success, bg: C.successPale }
}
const margem = (preco, custo) => preco > 0 ? ((preco - custo) / preco) * 100 : 0

// parcelas iguais; o centavo que sobra vai na 1ª (igual ao banco)
function dividir(total, n) {
  const base = Math.floor((total * 100) / n) / 100
  return { base, primeira: r2(total - base * (n - 1)) }
}

const CSS = `
.lj input,.lj select,.lj textarea{font-size:16px;}
.lj-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px;}
.lj-mes{display:inline-flex;align-items:center;gap:2px;background:${C.surfaceWhite};border:1px solid rgba(138,87,25,.10);border-radius:14px;padding:4px;box-shadow:var(--shadow-sm);}
.lj-mes button{width:38px;height:38px;border:none;background:none;border-radius:10px;cursor:pointer;color:${C.primary};font-size:15px;font-weight:700;transition:background .15s;}
.lj-mes button:active{background:${C.primaryPale};}
.lj-mes span{min-width:150px;text-align:center;font-family:'Noto Serif',serif;font-weight:600;font-size:15px;color:${C.onSurface};}
.lj-seg{display:flex;gap:4px;background:${C.surfaceLow};padding:4px;border-radius:14px;overflow-x:auto;margin-bottom:18px;scrollbar-width:none;}
.lj-seg::-webkit-scrollbar{display:none;}
.lj-seg button{flex:1;min-width:max-content;padding:10px 14px;border:none;background:none;border-radius:10px;font-family:'Manrope',sans-serif;font-size:13px;font-weight:600;color:${C.onSurfaceLow};cursor:pointer;display:flex;gap:6px;align-items:center;justify-content:center;transition:background .18s,color .18s,box-shadow .18s;}
.lj-seg button.on{background:${C.surfaceWhite};color:${C.primary};box-shadow:var(--shadow-sm);}
.lj-n{background:${C.danger};color:#fff;border-radius:9px;font-size:10px;font-weight:700;padding:1px 7px;line-height:16px;}
.lj-n.amb{background:${C.amber};}
.lj-row{display:flex;align-items:center;gap:14px;padding:14px 20px;border:none;border-top:1px solid ${C.surfaceLow};background:none;width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer;transition:background .15s;}
.lj-row:first-child{border-top:none;}
.lj-row:active{background:${C.surfaceLow};}
@media(hover:hover) and (pointer:fine){.lj-row:hover{background:${C.surfaceLow};}}
.lj-row.off{opacity:.55;}
.lj-prod{display:flex;align-items:center;border-top:1px solid ${C.surfaceLow};transition:background .15s;}
.lj-prod:first-child{border-top:none;}
.lj-prod .lj-row{border-top:none;flex:1;min-width:0;background:none!important;}
.lj-prod:active{background:${C.surfaceLow};}
@media(hover:hover) and (pointer:fine){.lj-prod:hover{background:${C.surfaceLow};}}
.lj-foto{padding:0;overflow:hidden;background:#fff;}
.lj-foto img{width:100%;height:100%;object-fit:cover;display:block;}
.lj-ico{width:44px;height:44px;border-radius:13px;background:linear-gradient(145deg,${C.primaryPale},#fff);border:1px solid rgba(138,87,25,.12);display:flex;align-items:center;justify-content:center;font-family:'Noto Serif',serif;font-size:18px;font-weight:700;color:${C.primary};flex-shrink:0;}
.lj-mid{flex:1;min-width:0;}
.lj-nome{font-weight:700;font-size:14px;color:${C.onSurface};overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-height:1.35;word-break:break-word;}
.lj-sub{font-size:12px;color:${C.onSurfaceLow};margin-top:3px;line-height:1.45;}
.lj-val{font-family:'Noto Serif',serif;font-weight:700;font-size:15px;color:${C.onSurface};text-align:right;white-space:nowrap;}
.lj-val small{display:block;font-family:'Manrope',sans-serif;font-size:11px;font-weight:600;color:${C.success};margin-top:3px;}
.lj-chip{display:inline-flex;align-items:center;padding:3px 9px;border-radius:20px;font-size:10.5px;font-weight:700;white-space:nowrap;}
.lj-grupo{padding:14px 20px 6px;font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.primary};background:${C.surface};border-top:1px solid ${C.surfaceLow};}
.lj-filtros{display:flex;gap:6px;flex-wrap:wrap;margin:-4px 0 14px;}
.lj-filtro{padding:7px 13px;border-radius:20px;border:1px solid rgba(138,87,25,.16);background:${C.surfaceWhite};font-family:'Manrope',sans-serif;font-size:12px;font-weight:600;color:${C.onSurfaceMed};cursor:pointer;}
.lj-filtro.on{background:${C.primary};border-color:${C.primary};color:#fff;}
.lj-pills{display:grid;grid-template-columns:repeat(auto-fit,minmax(92px,1fr));gap:8px;}
.lj-pill{padding:12px 8px;border-radius:12px;border:1.5px solid ${C.surfaceMed};background:${C.surfaceWhite};font-family:'Manrope',sans-serif;font-size:13px;font-weight:700;color:${C.onSurfaceMed};cursor:pointer;transition:border-color .15s,background .15s,color .15s,transform .12s;}
.lj-pill:active{transform:scale(.97);}
.lj-pill.on{border-color:${C.primary};background:${C.primaryPale};color:${C.primaryDeep};}
.lj-qtd{display:inline-flex;align-items:center;border:1px solid ${C.surfaceMed};border-radius:11px;overflow:hidden;background:${C.surfaceWhite};}
.lj-qtd button{width:36px;height:36px;border:none;background:none;font-size:18px;font-weight:700;color:${C.primary};cursor:pointer;}
.lj-qtd button:disabled{color:${C.surfaceMed};cursor:default;}
.lj-qtd span{min-width:28px;text-align:center;font-weight:700;font-size:14px;}
.lj-item{padding:12px 0;border-top:1px solid ${C.surfaceLow};}
.lj-item:first-child{border-top:none;}
.lj-item-l1{display:flex;align-items:flex-start;gap:10px;}
.lj-item-l2{display:flex;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap;}
.lj-preco{display:flex;align-items:center;gap:6px;font-size:13px;color:${C.onSurfaceLow};}
.lj-preco input{width:96px;padding:8px 10px;border-radius:10px;border:1px solid ${C.surfaceMed};background:${C.surfaceWhite};font-family:'Manrope',sans-serif;text-align:right;outline:none;}
.lj-preco input:focus{border-color:${C.primaryLight};box-shadow:0 0 0 3px rgba(226,181,105,.28);}
.lj-x{border:none;background:${C.surfaceLow};width:28px;height:28px;border-radius:8px;cursor:pointer;color:${C.onSurfaceLow};font-size:15px;flex-shrink:0;}
.lj-busca{max-height:260px;overflow-y:auto;border:1px solid ${C.surfaceLow};border-radius:14px;margin-top:8px;overscroll-behavior:contain;}
.lj-busca .lj-row{padding:11px 14px;gap:10px;}
.lj-busca .lj-ico{width:34px;height:34px;font-size:14px;border-radius:10px;}
.lj-resumo{background:${C.surfaceLow};border-radius:16px;padding:14px 16px;margin-top:18px;}
.lj-linha{display:flex;justify-content:space-between;gap:12px;font-size:13px;color:${C.onSurfaceMed};padding:3px 0;}
.lj-linha b{color:${C.onSurface};font-weight:700;}
.lj-linha.tot{font-family:'Noto Serif',serif;font-size:19px;font-weight:700;color:${C.onSurface};padding:8px 0 6px;margin-top:6px;border-top:1px dashed ${C.surfaceMed};}
.lj-linha.luc{color:${C.success};font-weight:700;}
.lj-linha.neg{color:${C.danger};font-weight:700;}
.lj-rodape{position:sticky;bottom:0;background:${C.surfaceWhite};padding:12px 0 6px;margin-top:12px;box-shadow:0 -12px 16px -14px rgba(36,29,19,.25);z-index:2;}
.lj-dica{font-size:12px;color:${C.onSurfaceLow};margin-top:6px;line-height:1.5;}
.lj-grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 12px;}
.lj-vazio{padding:40px 24px;text-align:center;color:${C.onSurfaceLow};font-size:13px;line-height:1.6;}
.lj-vazio b{display:block;font-family:'Noto Serif',serif;font-size:17px;color:${C.onSurfaceMed};margin-bottom:4px;}
.lj-barra{height:8px;border-radius:6px;background:${C.surfaceMed};overflow:hidden;margin-top:7px;}
.lj-barra i{display:block;height:100%;border-radius:6px;background:linear-gradient(90deg,${C.primary},${C.primaryLight});}
.lj-info{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin-top:6px;}
.lj-info div{background:${C.surfaceLow};border-radius:12px;padding:10px 12px;}
.lj-info span{display:block;font-size:9.5px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${C.onSurfaceLow};margin-bottom:3px;}
.lj-info b{font-size:15px;color:${C.onSurface};}
.lj-acoes{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;}
.lj-acoes .btn{flex:1;min-width:130px;}
.lj-ok{border:1px solid rgba(58,122,74,.25);color:${C.success};background:${C.successPale};}
.lj-wa{font-size:11px;font-weight:700;color:${C.success};text-decoration:none;padding:6px 10px;border-radius:9px;background:${C.successPale};white-space:nowrap;}
.lj-fotobox{display:flex;gap:14px;align-items:center;margin-top:4px;}
.lj-fotobox .lj-ico{width:84px;height:84px;border-radius:16px;font-size:28px;}
.lj-ta{width:100%;min-height:84px;padding:12px 14px;background:${C.surfaceLow};border:1px solid transparent;border-radius:12px;font-family:'Manrope',sans-serif;color:${C.onSurface};outline:none;resize:vertical;line-height:1.5;box-sizing:border-box;}
.lj-ta:focus{background:${C.surfaceWhite};border-color:${C.primaryLight};box-shadow:0 0 0 3px rgba(226,181,105,.28);}
.lj-chave{display:flex;align-items:center;gap:12px;padding:12px 14px;margin-top:14px;border-radius:14px;background:${C.surfaceLow};cursor:pointer;border:none;width:100%;text-align:left;font:inherit;color:inherit;}
.lj-chave i{width:44px;height:26px;border-radius:13px;background:${C.surfaceMed};position:relative;flex-shrink:0;transition:background .2s;}
.lj-chave i::after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.2);transition:transform .2s var(--ease);}
.lj-chave[aria-checked="true"] i{background:${C.primary};}
.lj-chave[aria-checked="true"] i::after{transform:translateX(18px);}
.lj-opcoes{display:flex;flex-direction:column;gap:8px;}
.lj-opcao{display:flex;flex-direction:column;gap:3px;text-align:left;padding:12px 14px;border-radius:12px;border:1.5px solid ${C.surfaceMed};background:${C.surfaceWhite};font-family:'Manrope',sans-serif;cursor:pointer;color:${C.onSurface};}
.lj-opcao b{font-size:13px;}
.lj-opcao span{font-size:12px;color:${C.onSurfaceLow};}
.lj-opcao.on{border-color:${C.primary};background:${C.primaryPale};}
.lj-plano{margin-top:12px;border:1px solid ${C.surfaceLow};border-radius:14px;overflow:hidden;max-height:300px;overflow-y:auto;overscroll-behavior:contain;}
.lj-plano-l{display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:6px;padding:8px 12px;font-size:12.5px;border-top:1px solid ${C.surfaceLow};text-align:right;}
.lj-plano-l>*:first-child{text-align:left;font-weight:600;}
.lj-plano-h{background:${C.surfaceLow};font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.onSurfaceLow};border-top:none;position:sticky;top:0;}
.lj-kpi-s{font-size:11px;color:${C.onSurfaceLow};margin-top:6px;font-weight:600;}
/* celular: o "+ Nova venda" fica no botão flutuante; espaço no fim para ele não cobrir a última linha */
@media(max-width:999px){.lj-novatop{display:none!important;}.lj{padding-bottom:84px;}.lj-mes{flex:1;justify-content:space-between;}}
@media(max-width:520px){.lj-row{padding:13px 16px;gap:12px;}.lj-mes span{min-width:128px;font-size:14px;}.lj-grupo{padding:12px 16px 6px;}}
`

// ── peças de interface ─────────────────────────────────
// Janelas e botão flutuante vão direto para o <body>: a aba do ADM fica dentro
// de um bloco animado (transform), e "position:fixed" lá dentro deixaria de
// ser fixo na tela (a barra do topo cobria o × ao rolar a página).
const NoCorpo = ({ children }) => typeof document === 'undefined' ? null : createPortal(<div className="lj">{children}</div>, document.body)

function Janela({ titulo, sub, onClose, largo, children }) {
  const fechar = useRef(onClose); fechar.current = onClose
  useEffect(() => {
    const f = e => { if (e.key === 'Escape') fechar.current() }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [])
  return (
    <NoCorpo>
    <div className="moverlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={titulo} style={largo ? { maxWidth: 560 } : undefined}>
        <div className="modal-hd">
          <div style={{ minWidth: 0 }}>
            <div className="modal-title">{titulo}</div>
            {sub && <div className="lj-sub">{sub}</div>}
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
    </NoCorpo>
  )
}
const Rot = ({ c, htmlFor }) => <label className="lbl" htmlFor={htmlFor}>{c}</label>
const Erro = ({ c }) => c ? <div className="alert alert-danger" role="alert">{c}</div> : null
const Chip = ({ s }) => <span className="lj-chip" style={{ color: s.cor, background: s.bg }}>{s.t}</span>
const Inicial = ({ p }) => p.foto
  ? <div className="lj-ico lj-foto" aria-hidden="true"><img src={p.foto} alt="" loading="lazy" /></div>
  : <div className="lj-ico" aria-hidden="true">{(p.categoria || p.nome || '◆').trim().charAt(0).toUpperCase()}</div>

// foto escolhida no celular → reduzida para 1100 px (JPEG) antes de enviar
function reduzirFoto(file) {
  return new Promise((ok, falha) => {
    const r = new FileReader()
    r.onerror = () => falha(new Error('leitura'))
    r.onload = () => {
      const img = new Image()
      img.onerror = () => falha(new Error('imagem'))
      img.onload = () => {
        const k = Math.min(1, 1100 / img.width), w = Math.round(img.width * k), h = Math.round(img.height * k)
        const c = document.createElement('canvas'); c.width = w; c.height = h
        c.getContext('2d').drawImage(img, 0, 0, w, h)
        ok(c.toDataURL('image/jpeg', 0.88))
      }
      img.src = r.result
    }
    r.readAsDataURL(file)
  })
}
async function enviarFoto(file) {
  try {
    const dataUrl = await reduzirFoto(file)
    const r = await fetch('/api/mesa-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataUrl }) })
    const j = await r.json().catch(() => ({}))
    return j.ok ? { ok: true, url: j.url, path: j.path } : { ok: false, erro: j.erro || 'Não consegui enviar a foto.' }
  } catch { return { ok: false, erro: 'Não consegui processar essa imagem.' } }
}
const apagarFoto = path => { if (path) fetch('/api/mesa-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', path }) }).catch(() => {}) }
function CampoValor({ id, v, set, ph = '0,00' }) {
  return <input id={id} className="inp" inputMode="decimal" autoComplete="off" value={v} placeholder={ph} onChange={e => set(e.target.value)} />
}
function CampoInteiro({ id, v, set, ph }) {
  return <input id={id} className="inp" inputMode="numeric" autoComplete="off" value={v} placeholder={ph} onChange={e => set(e.target.value.replace(/\D/g, '').slice(0, 4))} />
}

// ══════════════════════════════════════════════════════
export default function LojaJoias({ toast2, clientes = [] }) {
  const [aba, setAba] = useState('estoque')
  const [mes, setMes] = useState(mesAtual)
  const [d, setD] = useState(null)        // { produtos, vendas, abertos, recebidos, taxas }
  const [erroCarga, setErroCarga] = useState('')
  const [janela, setJanela] = useState(null)
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState('todas')
  const [cat, setCat] = useState('')

  // trava: um toque por vez em qualquer botão que grava
  const trava = useRef(false)
  const [ocupado, setOcupado] = useState(false)
  const umaVez = fn => async (...a) => {
    if (trava.current) return
    trava.current = true; setOcupado(true)
    try { return await fn(...a) } finally { trava.current = false; setOcupado(false) }
  }

  const pedido = useRef(0)
  const carregar = useCallback(async (m = mes) => {
    const n = ++pedido.current
    const r = await api('dados', limitesMes(m))
    if (n !== pedido.current) return // chegou uma resposta mais nova
    if (!r.ok) { setErroCarga(r.erro || 'Não consegui carregar a loja.'); return }
    setErroCarga('')
    setD(r)
  }, [mes])

  useEffect(() => { carregar(mes) }, [mes, carregar])
  // a outra pessoa pode ter vendido pelo celular dela: atualiza ao voltar para a tela
  useEffect(() => {
    const f = () => { if (document.visibilityState === 'visible') carregar() }
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [carregar])

  const produtos = d?.produtos || []
  const ativos = useMemo(() => produtos.filter(p => p.ativo), [produtos])
  const vendas = d?.vendas || []
  const abertos = d?.abertos || []
  const recebidos = d?.recebidos || []
  const taxas = d?.taxas || { debito: 0, credito_1x: 0, credito_parcelado: 0 }
  const vitrine = d?.vitrine || { whatsapp: '' }
  const crediarios = d?.crediarios || []
  const hj = hoje()

  const alertaEstoque = ativos.filter(p => p.quantidade <= p.estoque_minimo).length
  const vencidas = new Set(abertos.filter(r => r.vencimento < hj).map(r => r.venda?.crediario_id || r.venda_id)).size // crediários em atraso

  const abrirVenda = (prod, credFixo = null) => setJanela({ tipo: 'venda', inicial: prod ? [prod] : [], credFixo })
  // depois de receber/desfazer dentro do crediário, volta para ele (se ainda estiver aberto)
  const receberMes = (c, m, volta) => setJanela({ tipo: 'receber_mes', c, m, volta })
  const desfazerMes = umaVez(async (credId, mesRef, volta) => {
    const x = await api('desfazer_mes', { crediario_id: credId, mes: mesRef })
    if (!x.ok) { toast2(x.erro, false); return }
    toast2('Recebimento desfeito. A parcela voltou para "em aberto".')
    if (volta) setJanela(volta); carregar()
  })
  const fechar = () => setJanela(null)
  const depois = (msg) => { fechar(); if (msg) toast2(msg); carregar() }

  if (!d && !erroCarga) return <div className="card"><div className="lj-vazio">Carregando a loja…</div></div>

  return (
    <div className="lj">
      <style>{CSS}</style>

      <div className="lj-top">
        <div className="lj-mes" aria-label="Mês">
          <button onClick={() => setMes(m => somaMes(m, -1))} aria-label="Mês anterior">‹</button>
          <span>{nomeMes(mes)}</span>
          <button onClick={() => setMes(m => somaMes(m, 1))} aria-label="Próximo mês" disabled={mes >= mesAtual()} style={mes >= mesAtual() ? { opacity: .3, cursor: 'default' } : undefined}>›</button>
        </div>
        <button className="btn btn-primary lj-novatop" style={{ padding: '12px 22px', fontSize: 13 }} onClick={() => abrirVenda()} disabled={!d}>+ Nova venda</button>
      </div>

      <div className="lj-seg" role="tablist">
        {[
          ['estoque', 'Estoque', alertaEstoque, 'amb'],
          ['vendas', 'Vendas', 0],
          ['receber', 'Crediário', vencidas, ''],
          ['financas', 'Finanças', 0],
        ].map(([id, rot, n, cls]) => (
          <button key={id} role="tab" aria-selected={aba === id} className={aba === id ? 'on' : ''} onClick={() => setAba(id)}>
            {rot}{n > 0 && <span className={`lj-n ${cls}`}>{n}</span>}
          </button>
        ))}
      </div>

      {erroCarga && (
        <div className="alert alert-danger" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>{erroCarga}</span>
          <button className="btn btn-sm btn-danger" onClick={() => carregar()}>Tentar de novo</button>
        </div>
      )}

      {d && aba === 'estoque' && (
        <Estoque produtos={produtos} busca={busca} setBusca={setBusca} filtro={filtro} setFiltro={setFiltro} cat={cat} setCat={setCat}
          onNova={() => setJanela({ tipo: 'produto', p: null })}
          onAbrir={p => setJanela({ tipo: 'detalhe', id: p.id })}
          onVender={p => abrirVenda(p)} />
      )}
      {d && aba === 'estoque' && (
        <Vitrine vitrine={vitrine} ocupado={ocupado} naVitrine={ativos.filter(p => p.vitrine !== false).length}
          onSalvar={umaVez(async w => {
            const x = await api('vitrine_salvar', { whatsapp: w })
            if (!x.ok) { toast2(x.erro, false); return }
            toast2('WhatsApp da vitrine salvo.'); carregar()
          })} />
      )}
      {d && aba === 'vendas' && <Vendas vendas={vendas} mes={mes} onAbrir={v => setJanela({ tipo: 'venda_ver', id: v.id })} onNova={() => abrirVenda()} />}
      {d && aba === 'receber' && (
        <Crediarios crediarios={crediarios} abertos={abertos} recebidos={recebidos} mes={mes} hj={hj} ocupado={ocupado}
          onAbrir={c => setJanela({ tipo: 'cred', id: c.id })}
          onReceberMes={(c, m) => receberMes(c, m, null)}
          onDesfazerMes={(credId, m) => desfazerMes(credId, m, null)} />
      )}
      {d && aba === 'financas' && (
        <Financas vendas={vendas} recebidos={recebidos} abertos={abertos} produtos={ativos} mes={mes} taxas={taxas} ocupado={ocupado}
          onSalvarTaxas={umaVez(async t => {
            const x = await api('taxas_salvar', t)
            if (!x.ok) { toast2(x.erro, false); return false }
            toast2('Taxas salvas.'); carregar(); return true
          })} />
      )}

      {/* botão flutuante no celular */}
      {d && <NoCorpo><button className="fab" onClick={() => abrirVenda()}>+ Nova venda</button></NoCorpo>}

      {/* ── janelas ── */}
      {janela?.tipo === 'venda' && (
        <NovaVenda ativos={ativos} inicial={janela.inicial} clientes={clientes} taxas={taxas} crediarios={crediarios} credFixo={janela.credFixo}
          onClose={() => janela.credFixo ? setJanela({ tipo: 'cred', id: janela.credFixo.id }) : fechar()}
          onFeita={(r) => {
            const msg = r.repetida ? 'Essa venda já estava registrada (não foi lançada em dobro).' : janela.credFixo ? 'Peças incluídas no crediário! O estoque já foi atualizado.' : 'Venda registrada! O estoque já foi atualizado.'
            if (janela.credFixo) { setJanela({ tipo: 'cred', id: janela.credFixo.id }); toast2(msg); carregar() } else depois(msg)
          }}
          onRecarregar={() => carregar()} />
      )}
      {janela?.tipo === 'produto' && (
        <FormProduto p={janela.p} categorias={[...new Set([...CATEGORIAS, ...produtos.map(p => p.categoria).filter(Boolean)])]} ocupado={ocupado} onClose={fechar}
          onSalvar={umaVez(async (dados, setErro) => {
            const x = await api('produto_salvar', dados)
            if (!x.ok) { setErro(x.erro); return }
            // foto trocada: apaga a antiga do armazenamento (só as enviadas pelo ADM)
            if (janela.p?.foto_path && janela.p.foto_path !== dados.foto_path) apagarFoto(janela.p.foto_path)
            depois(dados.id ? 'Peça atualizada.' : 'Peça cadastrada no estoque.')
          })} />
      )}
      {janela?.tipo === 'detalhe' && (() => {
        const p = produtos.find(x => x.id === janela.id)
        if (!p) return null
        return (
          <DetalheProduto p={p} ocupado={ocupado} onClose={fechar}
            onVender={() => abrirVenda(p)}
            onEntrada={() => setJanela({ tipo: 'entrada', p })}
            onAjuste={() => setJanela({ tipo: 'ajuste', p })}
            onEditar={() => setJanela({ tipo: 'produto', p })}
            onAtivo={umaVez(async () => {
              const x = await api('produto_ativo', { id: p.id, ativo: !p.ativo })
              if (!x.ok) { toast2(x.erro, false); return }
              depois(p.ativo ? 'Peça arquivada. Ela some da venda, mas o histórico continua.' : 'Peça reativada.')
            })} />
        )
      })()}
      {janela?.tipo === 'entrada' && (
        <Entrada p={janela.p} ocupado={ocupado} onClose={fechar}
          onSalvar={umaVez(async (dados, setErro) => {
            const x = await api('entrada', dados)
            if (!x.ok) { setErro(x.erro); return }
            depois(`Entrada registrada: +${dados.quantidade} ${janela.p.nome}.`)
          })} />
      )}
      {janela?.tipo === 'ajuste' && (
        <Ajuste p={janela.p} ocupado={ocupado} onClose={fechar}
          onSalvar={umaVez(async (dados, setErro) => {
            const x = await api('ajuste', dados)
            if (!x.ok) { setErro(x.erro); return }
            depois('Estoque ajustado.')
          })} />
      )}
      {janela?.tipo === 'venda_ver' && (() => {
        const v = vendas.find(x => x.id === janela.id)
        if (!v) return null
        return (
          <VerVenda v={v} ocupado={ocupado} onClose={fechar}
            onCancelar={umaVez(async (setErro) => {
              const x = await api('cancelar_venda', { id: v.id })
              if (!x.ok) { setErro(x.erro); return }
              depois('Venda cancelada. As peças voltaram para o estoque.')
            })} />
        )
      })()}
      {janela?.tipo === 'cred' && (() => {
        const c = crediarios.find(x => x.id === janela.id)
        if (!c) return null // quitado ou sem compras: sai da lista de ativos
        const volta = { tipo: 'cred', id: c.id }
        return (
          <VerCrediario c={c} hj={hj} ocupado={ocupado} onClose={fechar}
            onIncluir={() => abrirVenda(null, c)}
            onReceberMes={(cr, m) => receberMes(cr, m, volta)}
            onDesfazerMes={(credId, m) => desfazerMes(credId, m, volta)}
            onCancelarCompra={umaVez(async (v, setErro) => {
              const x = await api('cancelar_venda', { id: v.id })
              if (!x.ok) { setErro(x.erro); return }
              toast2('Compra cancelada. As peças voltaram para o estoque.'); carregar()
            })} />
        )
      })()}
      {janela?.tipo === 'receber_mes' && (
        <ReceberMes c={janela.c} m={janela.m} ocupado={ocupado} onClose={() => setJanela(janela.volta)}
          onSalvar={umaVez(async (dados, setErro) => {
            const x = await api('receber_mes', dados)
            if (!x.ok) { setErro(x.erro); return }
            const quitou = resumoCred(janela.c, hj).saldo - Number(x.valor || 0) <= 0.005
            toast2(quitou ? 'Recebido! Crediário quitado. 🎉' : 'Recebimento registrado.')
            setJanela(quitou ? null : janela.volta); carregar()
          })} />
      )}
    </div>
  )
}

// ══ ESTOQUE ═══════════════════════════════════════════
function Estoque({ produtos, busca, setBusca, filtro, setFiltro, cat, setCat, onNova, onAbrir, onVender }) {
  const ativos = produtos.filter(p => p.ativo)
  const acabando = ativos.filter(p => p.quantidade > 0 && p.quantidade <= p.estoque_minimo)
  const esgotadas = ativos.filter(p => p.quantidade <= 0)
  const arquivadas = produtos.filter(p => !p.ativo)
  const unidades = ativos.reduce((s, p) => s + p.quantidade, 0)
  const vCusto = ativos.reduce((s, p) => s + p.quantidade * Number(p.custo), 0)
  const vVenda = ativos.reduce((s, p) => s + p.quantidade * Number(p.preco), 0)
  const cats = [...new Set(ativos.map(p => p.categoria).filter(Boolean))].sort()

  const base = filtro === 'acabando' ? acabando : filtro === 'esgotadas' ? esgotadas : filtro === 'arquivadas' ? arquivadas : ativos
  const q = busca.trim().toLowerCase()
  const lista = base.filter(p => (!cat || p.categoria === cat) && (!q || `${p.nome} ${p.codigo || ''} ${p.categoria || ''}`.toLowerCase().includes(q)))

  return (
    <>
      <div className="kpi-grid">
        <div className="kpi"><div className="kpi-v">{unidades}</div><div className="kpi-l">Peças em estoque</div><div className="lj-kpi-s">{ativos.length} modelo{ativos.length === 1 ? '' : 's'}</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(vVenda)}</div><div className="kpi-l">Valor de venda</div><div className="lj-kpi-s">se vender tudo</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(vCusto)}</div><div className="kpi-l">Custo do estoque</div><div className="lj-kpi-s">dinheiro parado em peças</div></div>
        <div className="kpi"><div className="kpi-v" style={{ color: acabando.length + esgotadas.length ? C.amber : undefined }}>{acabando.length + esgotadas.length}</div><div className="kpi-l">Para repor</div><div className="lj-kpi-s">{esgotadas.length} esgotada{esgotadas.length === 1 ? '' : 's'} · {acabando.length} acabando</div></div>
      </div>

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <div className="srch-wrap" style={{ flex: 1, marginBottom: 0 }}>
          <span className="srch-ic" aria-hidden="true">⌕</span>
          <input className="srch" style={{ fontSize: 16 }} placeholder="Buscar peça, código ou categoria" value={busca} onChange={e => setBusca(e.target.value)} aria-label="Buscar peça" />
        </div>
        <button className="btn btn-ghost" style={{ border: `1px solid ${C.primaryLight}`, padding: '12px 16px' }} onClick={onNova}>+ Nova peça</button>
      </div>

      <div className="lj-filtros">
        {[['todas', 'Todas', ativos.length], ['acabando', 'Acabando', acabando.length], ['esgotadas', 'Esgotadas', esgotadas.length], ['arquivadas', 'Arquivadas', arquivadas.length]].map(([id, rot, n]) => (
          (id === 'todas' || n > 0 || filtro === id) && <button key={id} className={`lj-filtro${filtro === id ? ' on' : ''}`} onClick={() => setFiltro(id)}>{rot} · {n}</button>
        ))}
        {cats.length > 1 && (
          <select className="lj-filtro" value={cat} onChange={e => setCat(e.target.value)} aria-label="Categoria" style={{ fontSize: 12 }}>
            <option value="">Todas as categorias</option>
            {cats.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
      </div>

      <div className="card">
        {produtos.length === 0 ? (
          <div className="lj-vazio">
            <b>Nenhuma peça cadastrada ainda</b>
            Cadastre cada modelo com o preço, o custo e quantas unidades tem.<br />
            <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={onNova}>+ Cadastrar a primeira peça</button>
          </div>
        ) : lista.length === 0 ? (
          <div className="lj-vazio">Nenhuma peça encontrada.</div>
        ) : lista.map(p => {
          const s = situacao(p)
          return (
            <div key={p.id} className="lj-prod" style={p.ativo ? undefined : { opacity: .6 }}>
              <button className="lj-row" onClick={() => onAbrir(p)}>
                <Inicial p={p} />
                <div className="lj-mid">
                  <div className="lj-nome">{p.nome}</div>
                  <div className="lj-sub">{[p.categoria, p.codigo && `cód. ${p.codigo}`].filter(Boolean).join(' · ') || 'Sem categoria'}</div>
                  <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {p.ativo ? <Chip s={s} /> : <Chip s={{ t: 'Arquivada', cor: C.onSurfaceLow, bg: C.surfaceLow }} />}
                    {p.ativo && p.vitrine === false && <Chip s={{ t: 'Fora da vitrine', cor: C.onSurfaceLow, bg: C.surfaceLow }} />}
                  </div>
                </div>
                <div className="lj-val">{brl(p.preco)}<small>lucro {brl(Number(p.preco) - Number(p.custo))}</small></div>
              </button>
              {p.ativo && p.quantidade > 0 ? (
                <button className="btn btn-sm btn-ghost" style={{ marginRight: 12, border: `1px solid ${C.primaryLight}` }} onClick={() => onVender(p)} aria-label={`Vender ${p.nome}`}>Vender</button>
              ) : (
                <span className="btn btn-sm" aria-hidden="true" style={{ marginRight: 12, visibility: 'hidden' }}>Vender</span>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

function DetalheProduto({ p, ocupado, onClose, onVender, onEntrada, onAjuste, onEditar, onAtivo }) {
  const [movs, setMovs] = useState(null)
  useEffect(() => {
    let vivo = true
    api('historico', { produto_id: p.id }).then(r => { if (vivo) setMovs(r.ok ? r.movimentos : []) })
    return () => { vivo = false }
  }, [p.id, p.quantidade])
  const s = situacao(p)
  return (
    <Janela titulo={p.nome} sub={[p.categoria, p.codigo && `cód. ${p.codigo}`].filter(Boolean).join(' · ')} onClose={onClose}>
      <div className="lj-fotobox">
        <Inicial p={p} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          {p.ativo ? <Chip s={s} /> : <Chip s={{ t: 'Arquivada', cor: C.onSurfaceLow, bg: C.surfaceLow }} />}
          {p.ativo && <Chip s={p.vitrine === false ? { t: 'Fora da vitrine', cor: C.onSurfaceLow, bg: C.surfaceLow } : { t: 'Na vitrine do totem e do app', cor: C.primary, bg: C.primaryPale }} />}
        </div>
      </div>
      {p.descricao && <div className="lj-dica" style={{ marginTop: 12 }}>{p.descricao}</div>}
      <div className="lj-info" style={{ marginTop: 14 }}>
        <div><span>Preço</span><b>{brl(p.preco)}</b></div>
        <div><span>Custo médio</span><b>{brl(p.custo)}</b></div>
        <div><span>Lucro / peça</span><b style={{ color: C.success }}>{brl(p.preco - p.custo)}</b></div>
        <div><span>Margem</span><b>{pctFmt(margem(p.preco, p.custo))}</b></div>
        <div><span>Em estoque</span><b>{p.quantidade}</b></div>
        <div><span>Avisar</span><b>{p.estoque_minimo > 0 ? `com ${p.estoque_minimo} ou menos` : 'ao esgotar'}</b></div>
      </div>
      <div className="lj-acoes">
        {p.ativo && p.quantidade > 0 && <button className="btn btn-primary" onClick={onVender}>Vender</button>}
        <button className="btn btn-ghost lj-ok" onClick={onEntrada}>+ Entrada</button>
        <button className="btn btn-ghost" style={{ border: `1px solid ${C.primaryLight}` }} onClick={onAjuste}>Ajustar contagem</button>
        <button className="btn btn-ghost" style={{ border: `1px solid ${C.primaryLight}` }} onClick={onEditar}>Editar</button>
      </div>
      <Rot c="Histórico" />
      {movs === null ? <div className="lj-dica">Carregando…</div> : movs.length === 0 ? <div className="lj-dica">Sem movimentações.</div> : (
        <div style={{ border: `1px solid ${C.surfaceLow}`, borderRadius: 14, overflow: 'hidden' }}>
          {movs.map(m => (
            <div key={m.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 14px', borderTop: `1px solid ${C.surfaceLow}`, fontSize: 13 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>{ROT_MOV[m.tipo] || m.tipo}</div>
                <div className="lj-sub">{quandoDe(m.criado_em)}{m.feito_por ? ` · ${m.feito_por}` : ''}{m.observacao ? ` · ${m.observacao}` : ''}</div>
              </div>
              <b style={{ color: m.quantidade > 0 ? C.success : C.danger, whiteSpace: 'nowrap' }}>{m.quantidade > 0 ? '+' : ''}{m.quantidade}</b>
            </div>
          ))}
        </div>
      )}
      <div style={{ marginTop: 18, textAlign: 'center' }}>
        <button className={`btn btn-sm ${p.ativo ? 'btn-danger' : 'btn-success'}`} disabled={ocupado} onClick={onAtivo}>
          {p.ativo ? 'Arquivar peça (não vendo mais)' : 'Reativar peça'}
        </button>
      </div>
    </Janela>
  )
}

function FormProduto({ p, categorias, ocupado, onClose, onSalvar }) {
  const [f, setF] = useState(() => ({
    nome: p?.nome || '', codigo: p?.codigo || '', categoria: p?.categoria || '',
    preco: paraDinheiro(p?.preco), custo: paraDinheiro(p?.custo), estoque_minimo: String(p?.estoque_minimo ?? 0), quantidade_inicial: '',
    descricao: p?.descricao || '', vitrine: p ? p.vitrine !== false : true, foto: p?.foto || '', foto_path: p?.foto_path || '',
  }))
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)
  const arquivo = useRef(null)
  const enviadas = useRef([]) // fotos enviadas nesta janela e não usadas: apagar ao sair
  const campo = k => v => { setF(x => ({ ...x, [k]: v })); setErro('') }
  const preco = valor(f.preco), custo = valor(f.custo)
  const cats = [...new Set([...categorias, f.categoria].filter(Boolean))]

  const escolherFoto = async e => {
    const file = e.target.files?.[0]; e.target.value = ''
    if (!file) return
    setEnviando(true); setErro('')
    const r = await enviarFoto(file)
    setEnviando(false)
    if (!r.ok) return setErro(r.erro)
    enviadas.current.push(r.path)
    setF(x => ({ ...x, foto: r.url, foto_path: r.path }))
  }
  const fechar = () => { enviadas.current.forEach(apagarFoto); onClose() }
  const salvar = () => {
    if (enviando) return
    if (!f.nome.trim()) return setErro('Informe o nome da peça.')
    if (!(preco > 0)) return setErro('Informe o preço de venda.')
    if (Number.isNaN(custo) || custo < 0) return setErro('Custo inválido.')
    // fotos enviadas e trocadas de novo antes de salvar não ficam sobrando
    enviadas.current.filter(x => x !== f.foto_path).forEach(apagarFoto)
    enviadas.current = enviadas.current.filter(x => x === f.foto_path) // se salvar der certo, a janela fecha sem apagar
    onSalvar({
      id: p?.id, nome: f.nome, codigo: f.codigo, categoria: f.categoria, preco, custo, estoque_minimo: Number(f.estoque_minimo || 0),
      quantidade_inicial: p ? 0 : Number(f.quantidade_inicial || 0), descricao: f.descricao, vitrine: f.vitrine, foto: f.foto, foto_path: f.foto_path,
    }, setErro)
  }
  return (
    <Janela titulo={p ? 'Editar peça' : 'Nova peça'} onClose={fechar}>
      <div className="lj-fotobox">
        <Inicial p={{ ...f, foto: f.foto }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
          <button className="btn btn-ghost btn-sm" style={{ border: `1px solid ${C.primaryLight}` }} disabled={enviando} onClick={() => arquivo.current?.click()}>
            {enviando ? 'Enviando foto…' : f.foto ? 'Trocar foto' : '+ Foto da peça'}
          </button>
          {f.foto && !enviando && <button className="btn btn-ghost btn-sm" style={{ color: C.onSurfaceLow }} onClick={() => setF(x => ({ ...x, foto: '', foto_path: '' }))}>Tirar foto</button>}
        </div>
        <input ref={arquivo} type="file" accept="image/*" onChange={escolherFoto} style={{ display: 'none' }} aria-label="Foto da peça" />
      </div>
      <Rot c="Nome da peça" htmlFor="lj-nome" />
      <input id="lj-nome" className="inp" value={f.nome} onChange={e => campo('nome')(e.target.value)} placeholder="Ex.: Brinco Argola Dourada" maxLength={80} />
      <div className="lj-grid2">
        <div>
          <Rot c="Categoria" htmlFor="lj-cat" />
          <select id="lj-cat" className="sel" value={f.categoria} onChange={e => campo('categoria')(e.target.value)}>
            <option value="">Escolha…</option>
            {cats.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <Rot c="Código (opcional)" htmlFor="lj-cod" />
          <input id="lj-cod" className="inp" value={f.codigo} onChange={e => campo('codigo')(e.target.value)} placeholder="Ex.: BR-012" maxLength={30} autoCapitalize="characters" />
        </div>
        <div>
          <Rot c="Preço de venda" htmlFor="lj-preco" />
          <CampoValor id="lj-preco" v={f.preco} set={campo('preco')} />
        </div>
        <div>
          <Rot c={p ? 'Custo médio' : 'Custo (paguei)'} htmlFor="lj-custo" />
          <CampoValor id="lj-custo" v={f.custo} set={campo('custo')} />
        </div>
      </div>
      {preco > 0 && custo >= 0 && (
        <div className="lj-dica">Lucro por peça: <b style={{ color: preco - custo >= 0 ? C.success : C.danger }}>{brl(preco - custo)}</b> · margem {pctFmt(margem(preco, custo))}</div>
      )}
      <div className="lj-grid2">
        {!p && (
          <div>
            <Rot c="Quantas tenho agora" htmlFor="lj-qi" />
            <CampoInteiro id="lj-qi" v={f.quantidade_inicial} set={campo('quantidade_inicial')} ph="0" />
          </div>
        )}
        <div>
          <Rot c="Avisar quando tiver" htmlFor="lj-min" />
          <CampoInteiro id="lj-min" v={f.estoque_minimo} set={campo('estoque_minimo')} ph="0" />
        </div>
      </div>
      <Rot c="Descrição (aparece na vitrine)" htmlFor="lj-desc-p" />
      <textarea id="lj-desc-p" className="lj-ta" value={f.descricao} onChange={e => campo('descricao')(e.target.value)} maxLength={1000} placeholder="Material, medidas, detalhes…" />
      <button type="button" role="switch" aria-checked={f.vitrine} className="lj-chave" onClick={() => setF(x => ({ ...x, vitrine: !x.vitrine }))}>
        <i aria-hidden="true" />
        <span><b style={{ fontSize: 13 }}>Mostrar na vitrine</b><span className="lj-sub" style={{ display: 'block' }}>Totem e aba Loja do app da cliente. Esgotada aparece com o selo "Esgotado".</span></span>
      </button>
      {p && <div className="lj-dica">A quantidade em estoque muda por <b>Entrada</b>, <b>venda</b> ou <b>Ajustar contagem</b> — assim fica tudo no histórico.</div>}
      <Erro c={erro} />
      <button className="btn btn-primary" style={{ width: '100%', marginTop: 20, padding: 14 }} disabled={ocupado || enviando} onClick={salvar}>{ocupado ? 'Salvando…' : p ? 'Salvar alterações' : 'Cadastrar peça'}</button>
    </Janela>
  )
}

// WhatsApp para reservas pela vitrine (Loja do app da cliente)
function Vitrine({ vitrine, naVitrine, ocupado, onSalvar }) {
  const [w, setW] = useState(vitrine.whatsapp || '')
  useEffect(() => { setW(vitrine.whatsapp || '') }, [vitrine.whatsapp])
  return (
    <div className="card">
      <div className="card-hd"><span className="ch">Vitrine</span><span className="lj-sub" style={{ marginTop: 0 }}>{naVitrine} peça{naVitrine === 1 ? '' : 's'} no totem e no app</span></div>
      <div style={{ padding: '0 22px 22px' }}>
        <div className="lj-dica" style={{ marginTop: 0 }}>A vitrine mostra o estoque daqui: vendeu a última unidade, aparece <b>Esgotado</b> sozinho (atualiza em até 5 minutos). Para ligar ou desligar a vitrine no totem, use a aba <b>Totem / Mesa</b>.</div>
        <Rot c="WhatsApp para reservas (app da cliente)" htmlFor="lj-wa" />
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input id="lj-wa" className="inp" style={{ flex: 1, minWidth: 180 }} type="tel" inputMode="tel" value={w} onChange={e => setW(e.target.value)} placeholder="(41) 98494-2166" maxLength={20} />
          <button className="btn btn-primary" disabled={ocupado} onClick={() => onSalvar(w)}>Salvar</button>
        </div>
        <div className="lj-dica">Em branco, o botão usa o WhatsApp padrão da Morgane.</div>
      </div>
    </div>
  )
}

function Entrada({ p, ocupado, onClose, onSalvar }) {
  const [qtd, setQtd] = useState('')
  const [custo, setCusto] = useState(paraDinheiro(p.custo))
  const [obs, setObs] = useState('')
  const [erro, setErro] = useState('')
  const q = Number(qtd || 0), c = valor(custo)
  const novoMedio = q > 0 && c >= 0 ? r2((p.quantidade * Number(p.custo) + q * c) / (p.quantidade + q)) : null
  const salvar = () => {
    if (!(q > 0)) return setErro('Informe quantas peças chegaram.')
    if (Number.isNaN(c) || c < 0) return setErro('Custo inválido.')
    onSalvar({ produto_id: p.id, quantidade: q, custo: c, observacao: obs }, setErro)
  }
  return (
    <Janela titulo="Entrada de peças" sub={`${p.nome} · hoje: ${p.quantidade}`} onClose={onClose}>
      <div className="lj-grid2">
        <div><Rot c="Quantas chegaram" htmlFor="lj-eq" /><CampoInteiro id="lj-eq" v={qtd} set={v => { setQtd(v); setErro('') }} ph="0" /></div>
        <div><Rot c="Custo de cada" htmlFor="lj-ec" /><CampoValor id="lj-ec" v={custo} set={v => { setCusto(v); setErro('') }} /></div>
      </div>
      {novoMedio !== null && novoMedio !== Number(p.custo) && <div className="lj-dica">O custo médio passa de {brl(p.custo)} para <b>{brl(novoMedio)}</b>.</div>}
      <Rot c="Observação (opcional)" htmlFor="lj-eo" />
      <input id="lj-eo" className="inp" value={obs} onChange={e => setObs(e.target.value)} placeholder="Ex.: fornecedor, nota" maxLength={200} />
      {q > 0 && <div className="alert alert-info">Estoque vai ficar com <b>{p.quantidade + q}</b> unidade{p.quantidade + q === 1 ? '' : 's'}.</div>}
      <Erro c={erro} />
      <button className="btn btn-primary" style={{ width: '100%', marginTop: 20, padding: 14 }} disabled={ocupado} onClick={salvar}>{ocupado ? 'Salvando…' : 'Registrar entrada'}</button>
    </Janela>
  )
}

function Ajuste({ p, ocupado, onClose, onSalvar }) {
  const [qtd, setQtd] = useState(String(p.quantidade))
  const [obs, setObs] = useState('')
  const [erro, setErro] = useState('')
  const q = qtd === '' ? NaN : Number(qtd)
  const dif = q - p.quantidade
  const salvar = () => {
    if (!(q >= 0)) return setErro('Informe quantas peças tem de verdade.')
    if (dif === 0) return setErro('A quantidade é a mesma de hoje.')
    if (!obs.trim()) return setErro('Informe o motivo do ajuste.')
    onSalvar({ produto_id: p.id, quantidade: q, observacao: obs }, setErro)
  }
  return (
    <Janela titulo="Ajustar contagem" sub={`${p.nome} · no sistema: ${p.quantidade}`} onClose={onClose}>
      <div className="lj-dica" style={{ marginTop: 0 }}>Use quando a contagem real não bate com o sistema. Para peças que chegaram, use <b>Entrada</b>; para vendas, <b>Nova venda</b>.</div>
      <Rot c="Quantas tem de verdade" htmlFor="lj-aq" />
      <CampoInteiro id="lj-aq" v={qtd} set={v => { setQtd(v); setErro('') }} />
      {Number.isFinite(dif) && dif !== 0 && <div className="lj-dica">Diferença: <b style={{ color: dif > 0 ? C.success : C.danger }}>{dif > 0 ? '+' : ''}{dif}</b></div>}
      <Rot c="Motivo" htmlFor="lj-am" />
      <div className="lj-filtros" style={{ margin: '0 0 8px' }}>
        {MOTIVOS_AJUSTE.map(m => <button key={m} className={`lj-filtro${obs === m ? ' on' : ''}`} onClick={() => { setObs(m); setErro('') }}>{m}</button>)}
      </div>
      <input id="lj-am" className="inp" value={obs} onChange={e => { setObs(e.target.value); setErro('') }} placeholder="Ou escreva o motivo" maxLength={200} />
      <Erro c={erro} />
      <button className="btn btn-primary" style={{ width: '100%', marginTop: 20, padding: 14 }} disabled={ocupado} onClick={salvar}>{ocupado ? 'Salvando…' : 'Salvar ajuste'}</button>
    </Janela>
  )
}

// ══ NOVA VENDA ════════════════════════════════════════
function NovaVenda({ ativos, inicial, clientes, taxas, crediarios = [], credFixo = null, onClose, onFeita, onRecarregar }) {
  // a chave nasce quando a venda abre: o mesmo envio repetido (toque duplo,
  // internet que cai e volta) é reconhecido pelo banco como a mesma venda
  const chave = useRef(novaChave())
  const trava = useRef(false)
  const [enviando, setEnviando] = useState(false)
  const [itens, setItens] = useState(() => inicial.map(p => ({ produto_id: p.id, nome: p.nome, quantidade: 1, preco: paraDinheiro(p.preco) })))
  const [busca, setBusca] = useState('')
  const [escolher, setEscolher] = useState(inicial.length === 0)
  const [desconto, setDesconto] = useState('')
  const [cliente, setCliente] = useState(credFixo?.cliente_nome || '')
  const [tel, setTel] = useState(credFixo?.cliente_telefone || '')
  const [data, setData] = useState(hoje)
  const [forma, setForma] = useState(credFixo ? 'a_receber' : '')
  const [parcelas, setParcelas] = useState(1)
  const [taxa, setTaxa] = useState('')
  const [venc, setVenc] = useState(() => (credFixo && proximaAberta(credFixo, hoje())) || somaDias(hoje(), 30))
  const [credEscolha, setCredEscolha] = useState(credFixo?.id || null) // id do crediário ou 'novo'
  const [obs, setObs] = useState('')
  const [erro, setErro] = useState('')

  const porId = useMemo(() => Object.fromEntries(ativos.map(p => [p.id, p])), [ativos])
  const nomesCli = useMemo(() => [...new Set(clientes.map(c => (c.full_name || '').trim()).filter(n => n && n.toLowerCase() !== 'cliente'))].sort((a, b) => a.localeCompare(b)), [clientes])

  const taxaPadrao = (f, n) => f === 'debito' ? taxas.debito : f === 'credito' ? (n > 1 ? taxas.credito_parcelado : taxas.credito_1x) : 0
  const escolherForma = f => { setForma(f); setErro(''); const n = f === 'credito' || f === 'a_receber' ? parcelas : 1; setTaxa(paraCampo(taxaPadrao(f, n) || '')) }
  const mudarParcelas = n => { setParcelas(n); if (forma === 'credito') setTaxa(paraCampo(taxaPadrao('credito', n) || '')) }
  // crediário: a cliente já tem crediário aberto? (cadastro do salão, telefone ou nome)
  const cliId = useMemo(() => clientes.find(x => semAcento(x.full_name) === semAcento(cliente) && semAcento(cliente) !== 'cliente')?.id || null, [clientes, cliente])
  const credsDaCliente = useMemo(() => forma === 'a_receber' && !credFixo && cliente.trim()
    ? crediarios.filter(c => mesmaCliente(c, { nome: cliente, tel, cliId })) : [], [forma, credFixo, cliente, tel, cliId, crediarios])
  const credSel = credFixo || credsDaCliente.find(c => c.id === credEscolha) || null
  const novoCred = forma === 'a_receber' && !credSel && (credsDaCliente.length === 0 || credEscolha === 'novo')
  const vencPadrao = (dt, c) => (c && proximaAberta(c, dt)) || somaDias(dt, 30)
  const escolherCred = id => { setCredEscolha(id); setErro(''); setVenc(vencPadrao(data, id === 'novo' ? null : crediarios.find(c => c.id === id))) }
  const mudarData = v => { setData(v); if (v) setVenc(vencPadrao(v, credSel)) }
  const mudarCliente = v => {
    setCliente(v); setErro('')
    const c = clientes.find(x => (x.full_name || '').trim().toLowerCase() === v.trim().toLowerCase())
    if (c?.phone && !tel) setTel(c.phone)
  }

  const add = p => {
    setErro('')
    setItens(xs => {
      const i = xs.findIndex(x => x.produto_id === p.id)
      if (i < 0) return [...xs, { produto_id: p.id, nome: p.nome, quantidade: 1, preco: paraDinheiro(p.preco) }]
      return xs.map((x, j) => j === i ? { ...x, quantidade: Math.min(x.quantidade + 1, p.quantidade) } : x)
    })
    setBusca(''); setEscolher(false)
  }
  const mudarQtd = (id, n) => setItens(xs => xs.map(x => x.produto_id === id ? { ...x, quantidade: Math.max(1, Math.min(n, porId[id]?.quantidade ?? n)) } : x))
  const mudarPreco = (id, v) => setItens(xs => xs.map(x => x.produto_id === id ? { ...x, preco: v } : x))
  const tirar = id => setItens(xs => xs.filter(x => x.produto_id !== id))

  const q = busca.trim().toLowerCase()
  const opcoes = ativos.filter(p => p.quantidade > 0 && (!q || `${p.nome} ${p.codigo || ''} ${p.categoria || ''}`.toLowerCase().includes(q)))

  // contas da venda (as mesmas que o banco faz)
  const subtotal = r2(itens.reduce((s, x) => s + x.quantidade * (valor(x.preco) || 0), 0))
  const desc = valor(desconto) || 0
  const total = r2(subtotal - desc)
  const nParc = forma === 'credito' || forma === 'a_receber' ? parcelas : 1
  const taxaPct = forma === 'debito' || forma === 'credito' ? (valor(taxa) || 0) : 0
  const taxaValor = r2(total * taxaPct / 100)
  const custo = r2(itens.reduce((s, x) => s + x.quantidade * Number(porId[x.produto_id]?.custo || 0), 0))
  const lucro = r2(total - custo - taxaValor)
  const div = nParc > 1 ? dividir(total, nParc) : null

  const confirmar = async () => {
    if (trava.current) return
    if (!itens.length) return setErro('Adicione pelo menos uma peça.')
    for (const x of itens) {
      const p = porId[x.produto_id]
      if (!p) return setErro(`${x.nome} não está mais disponível. Tire da venda.`)
      if (x.quantidade > p.quantidade) return setErro(p.quantidade === 0 ? `${p.nome} está esgotada.` : `Só ${p.quantidade === 1 ? 'resta 1 unidade' : `restam ${p.quantidade} unidades`} de ${p.nome}.`)
      if (Number.isNaN(valor(x.preco)) || valor(x.preco) < 0) return setErro(`Confira o preço de ${x.nome}.`)
    }
    if (Number.isNaN(valor(desconto)) || desc < 0) return setErro('Desconto inválido.')
    if (desc > subtotal) return setErro('O desconto é maior que o valor das peças.')
    if (!forma) return setErro('Escolha a forma de pagamento.')
    if (forma === 'a_receber' && !cliente.trim()) return setErro('Para vender no crediário, informe o nome da cliente.')
    if (forma === 'a_receber' && !credSel && !novoCred) return setErro('Essa cliente já tem crediário aberto: escolha incluir nele ou abrir um novo.')
    if (forma === 'a_receber' && !(total > 0)) return setErro('Venda no crediário precisa ter valor.')
    if (Number.isNaN(valor(taxa)) || taxaPct < 0 || taxaPct >= 30) return setErro('Taxa da maquininha inválida.')
    if (!data) return setErro('Informe a data da venda.')
    if (forma === 'a_receber' && venc && venc < data) return setErro('O 1º vencimento não pode ser antes da venda.')

    trava.current = true; setEnviando(true); setErro('')
    try {
      const r = await api('vender', {
        chave_idem: chave.current, data, forma_pagamento: forma, parcelas: nParc, desconto: desc, taxa_pct: taxaPct,
        cliente_nome: cliente, cliente_telefone: tel, primeiro_vencimento: forma === 'a_receber' ? venc : null, observacao: obs,
        crediario_id: forma === 'a_receber' ? (credSel?.id || null) : null, cliente_id: novoCred ? cliId : null,
        itens: itens.map(x => ({ produto_id: x.produto_id, quantidade: x.quantidade, preco_unit: valor(x.preco) })),
      })
      if (!r.ok) {
        setErro(r.rede ? 'Sem conexão. Toque em "Confirmar venda" de novo — ela não será lançada em dobro.' : r.erro)
        if (!r.rede) onRecarregar()
        return
      }
      onFeita(r)
    } finally { trava.current = false; setEnviando(false) }
  }

  return (
    <Janela titulo={credFixo ? 'Incluir peças no crediário' : 'Nova venda'} sub={credFixo ? `${credFixo.cliente_nome} · aberto em ${dataBR(diaDe(credFixo.criado_em))}` : undefined} largo onClose={onClose}>
      {/* peças */}
      <Rot c={`Peças${itens.length ? ` · ${itens.reduce((s, x) => s + x.quantidade, 0)}` : ''}`} />
      {itens.length > 0 && (
        <div>
          {itens.map(x => {
            const p = porId[x.produto_id]
            const max = p?.quantidade ?? x.quantidade
            return (
              <div key={x.produto_id} className="lj-item">
                <div className="lj-item-l1">
                  <div className="lj-mid">
                    <div className="lj-nome" style={{ whiteSpace: 'normal' }}>{x.nome}</div>
                    <div className="lj-sub">{p ? `${p.quantidade} em estoque` : 'indisponível'}</div>
                  </div>
                  <button className="lj-x" onClick={() => tirar(x.produto_id)} aria-label={`Tirar ${x.nome}`}>×</button>
                </div>
                <div className="lj-item-l2">
                  <div className="lj-qtd">
                    <button onClick={() => mudarQtd(x.produto_id, x.quantidade - 1)} disabled={x.quantidade <= 1} aria-label="Menos uma">−</button>
                    <span aria-live="polite">{x.quantidade}</span>
                    <button onClick={() => mudarQtd(x.produto_id, x.quantidade + 1)} disabled={x.quantidade >= max} aria-label="Mais uma">+</button>
                  </div>
                  <div className="lj-preco">× R$ <input inputMode="decimal" value={x.preco} onChange={e => mudarPreco(x.produto_id, e.target.value)} aria-label={`Preço de ${x.nome}`} /></div>
                  <div className="lj-val" style={{ marginLeft: 'auto' }}>{brl(x.quantidade * (valor(x.preco) || 0))}</div>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {escolher || itens.length === 0 ? (
        <div style={{ marginTop: itens.length ? 8 : 0 }}>
          <input className="inp" autoFocus={itens.length === 0} placeholder="Buscar peça para adicionar" value={busca} onChange={e => setBusca(e.target.value)} aria-label="Buscar peça para adicionar" />
          <div className="lj-busca">
            {opcoes.length === 0 ? <div className="lj-vazio" style={{ padding: 20 }}>{ativos.length ? 'Nenhuma peça com estoque encontrada.' : 'Cadastre as peças no Estoque primeiro.'}</div> : opcoes.map(p => (
              <button key={p.id} className="lj-row" onClick={() => add(p)}>
                <Inicial p={p} />
                <div className="lj-mid"><div className="lj-nome">{p.nome}</div><div className="lj-sub">{p.quantidade} em estoque{p.codigo ? ` · cód. ${p.codigo}` : ''}</div></div>
                <div className="lj-val" style={{ fontSize: 14 }}>{brl(p.preco)}</div>
              </button>
            ))}
          </div>
          {itens.length > 0 && <button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={() => { setEscolher(false); setBusca('') }}>Pronto</button>}
        </div>
      ) : (
        <button className="btn btn-ghost" style={{ width: '100%', marginTop: 8, border: `1px dashed ${C.primaryLight}` }} onClick={() => setEscolher(true)}>+ Adicionar outra peça</button>
      )}

      {/* pagamento */}
      {!credFixo && <>
        <Rot c="Forma de pagamento" />
        <div className="lj-pills" role="radiogroup" aria-label="Forma de pagamento">
          {FORMAS.map(f => <button key={f.id} role="radio" aria-checked={forma === f.id} className={`lj-pill${forma === f.id ? ' on' : ''}`} onClick={() => escolherForma(f.id)}>{f.rot}</button>)}
        </div>
      </>}
      {forma === 'credito' && (
        <div className="lj-grid2">
          <div>
            <Rot c="Parcelas" htmlFor="lj-parc" />
            <select id="lj-parc" className="sel" value={parcelas} onChange={e => mudarParcelas(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n === 1 ? 'À vista (1x)' : `${n}x`}</option>)}
            </select>
          </div>
          <div><Rot c="Taxa da maquininha %" htmlFor="lj-taxa" /><CampoValor id="lj-taxa" v={taxa} set={setTaxa} ph="0" /></div>
        </div>
      )}
      {forma === 'debito' && (
        <div style={{ maxWidth: 220 }}><Rot c="Taxa da maquininha %" htmlFor="lj-taxa" /><CampoValor id="lj-taxa" v={taxa} set={setTaxa} ph="0" /></div>
      )}

      {/* cliente */}
      <div className="lj-grid2">
        <div>
          <Rot c={forma === 'a_receber' ? 'Cliente (obrigatório)' : 'Cliente (opcional)'} htmlFor="lj-cli" />
          <input id="lj-cli" className="inp" list="lj-clis" value={cliente} onChange={e => mudarCliente(e.target.value)} placeholder="Nome" maxLength={80} autoComplete="off" disabled={!!credFixo} />
          <datalist id="lj-clis">{nomesCli.map(n => <option key={n} value={n} />)}</datalist>
        </div>
        <div>
          <Rot c="Telefone" htmlFor="lj-tel" />
          <input id="lj-tel" className="inp" type="tel" inputMode="tel" value={tel} onChange={e => setTel(e.target.value)} placeholder="(41) 9…" maxLength={30} disabled={!!credFixo} />
        </div>
        <div>
          <Rot c="Desconto (R$)" htmlFor="lj-desc" />
          <CampoValor id="lj-desc" v={desconto} set={v => { setDesconto(v); setErro('') }} ph="0,00" />
        </div>
        <div>
          <Rot c="Data da venda" htmlFor="lj-data" />
          <input id="lj-data" type="date" className="inp" value={data} max={hoje()} onChange={e => mudarData(e.target.value)} />
        </div>
      </div>
      {forma === 'a_receber' && (
        <PlanoCrediario cliente={cliente} creds={credsDaCliente} credFixo={credFixo} credSel={credSel} credEscolha={credEscolha} onEscolher={escolherCred}
          parcelas={parcelas} setParcelas={mudarParcelas} venc={venc} setVenc={setVenc} data={data} total={total} />
      )}
      <Rot c="Observação (opcional)" htmlFor="lj-obs" />
      <input id="lj-obs" className="inp" value={obs} onChange={e => setObs(e.target.value)} placeholder="Ex.: presente, embrulhar" maxLength={200} />

      {/* resumo */}
      <div className="lj-resumo" aria-live="polite">
        <div className="lj-linha"><span>Peças</span><b>{brl(subtotal)}</b></div>
        {desc > 0 && <div className="lj-linha"><span>Desconto</span><b>− {brl(desc)}</b></div>}
        <div className="lj-linha tot"><span>Total</span><span>{brl(total)}</span></div>
        {div && <div className="lj-linha"><span>{nParc}x de</span><b>{div.primeira !== div.base ? `${brl(div.primeira)} + ${nParc - 1}x ${brl(div.base)}` : brl(div.base)}</b></div>}
        {taxaValor > 0 && <div className="lj-linha"><span>Taxa da maquininha ({pctFmt(taxaPct)})</span><b>− {brl(taxaValor)}</b></div>}
        <div className="lj-linha"><span>Custo das peças</span><b>− {brl(custo)}</b></div>
        <div className={`lj-linha ${lucro >= 0 ? 'luc' : 'neg'}`}><span>Lucro da venda</span><span>{brl(lucro)}{total > 0 ? ` · ${pctFmt((lucro / total) * 100)}` : ''}</span></div>
      </div>

      <div className="lj-rodape">
        <Erro c={erro} />
        <button className="btn btn-primary" style={{ width: '100%', padding: 16, fontSize: 14, marginTop: erro ? 10 : 0 }} disabled={enviando} onClick={confirmar}>
          {enviando ? 'Registrando…' : `Confirmar venda · ${brl(total)}`}
        </button>
      </div>
    </Janela>
  )
}

// Crediário na venda: escolher o crediário, parcelas, 1º vencimento e ver como fica mês a mês
function PlanoCrediario({ cliente, creds, credFixo, credSel, credEscolha, onEscolher, parcelas, setParcelas, venc, setVenc, data, total }) {
  const hj = hoje()
  // meses: o que a cliente já tinha em aberto + as parcelas desta compra
  const linhas = {}
  if (credSel) for (const m of resumoCred(credSel, hj).meses) if (m.aberto > 0) (linhas[m.mes] ||= { mes: m.mes, antes: 0, nova: 0 }).antes += m.aberto
  if (total > 0 && venc) {
    const { base, primeira } = dividir(total, parcelas)
    for (let i = 0; i < parcelas; i++) { const k = somaMeses(venc, i).slice(0, 7); (linhas[k] ||= { mes: k, antes: 0, nova: 0 }).nova += i === 0 ? primeira : base }
  }
  const meses = Object.values(linhas).sort((a, b) => a.mes.localeCompare(b.mes))
  return (
    <div>
      {!credFixo && creds.length > 0 && <>
        <Rot c={`${cliente.split(' ')[0]} já tem crediário aberto`} />
        <div className="lj-opcoes" role="radiogroup" aria-label="Crediário">
          {creds.map(c => {
            const rs = resumoCred(c, hj)
            return (
              <button key={c.id} role="radio" aria-checked={credEscolha === c.id} className={`lj-opcao${credEscolha === c.id ? ' on' : ''}`} onClick={() => onEscolher(c.id)}>
                <b>Incluir no crediário aberto em {dataBR(diaDe(c.criado_em))}</b>
                <span>Falta {brl(rs.saldo)}{rs.proxima ? ` · próxima ${dataCurta(rs.proxima.venc)}` : ''}</span>
              </button>
            )
          })}
          <button role="radio" aria-checked={credEscolha === 'novo'} className={`lj-opcao${credEscolha === 'novo' ? ' on' : ''}`} onClick={() => onEscolher('novo')}>
            <b>Abrir novo crediário</b><span>Parcelas separadas das que ela já tem</span>
          </button>
        </div>
      </>}
      <div className="lj-grid2">
        <div>
          <Rot c="Parcelas desta compra" htmlFor="lj-parc" />
          <select id="lj-parc" className="sel" value={parcelas} onChange={e => setParcelas(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n === 1 ? '1x (uma vez)' : `${n}x`}</option>)}
          </select>
        </div>
        <div><Rot c="1º vencimento" htmlFor="lj-venc" /><input id="lj-venc" type="date" className="inp" value={venc} min={data} onChange={e => setVenc(e.target.value)} /></div>
      </div>
      {credSel
        ? <div className="lj-dica">As parcelas desta compra se somam às que já vencem no mesmo mês. A 1ª vem marcada na próxima parcela em aberto da cliente.</div>
        : <div className="lj-dica">A cliente leva a peça agora e paga depois. As parcelas aparecem na aba <b>Crediário</b>.</div>}
      {credSel && meses.length > 0 && (
        <div className="lj-plano" aria-live="polite">
          <div className="lj-plano-l lj-plano-h"><span>Mês</span><span>Já tinha</span><span>Esta compra</span><span>Fica</span></div>
          {meses.map(m => (
            <div key={m.mes} className="lj-plano-l">
              <span>{nomeMesCurto(m.mes)}</span><span>{m.antes ? brl(m.antes) : '—'}</span><span>{m.nova ? brl(m.nova) : '—'}</span><b>{brl(m.antes + m.nova)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ══ VENDAS ════════════════════════════════════════════
function resumoItens(v) {
  return (v.itens || []).map(i => `${i.quantidade}× ${i.nome}`).join(', ')
}
function Vendas({ vendas, mes, onAbrir, onNova }) {
  const ok = vendas.filter(v => v.status === 'concluida')
  const total = ok.reduce((s, v) => s + Number(v.total), 0)
  const lucro = ok.reduce((s, v) => s + Number(v.total) - Number(v.custo_total) - Number(v.taxa_valor), 0)
  const porDia = []
  for (const v of vendas) {
    const g = porDia[porDia.length - 1]
    if (g && g.data === v.data) g.lista.push(v); else porDia.push({ data: v.data, lista: [v] })
  }
  return (
    <>
      <div className="kpi-grid">
        <div className="kpi"><div className="kpi-v">{ok.length}</div><div className="kpi-l">Vendas</div><div className="lj-kpi-s">{nomeMes(mes)}</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(total)}</div><div className="kpi-l">Vendido</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22, color: C.success }}>{brl(lucro)}</div><div className="kpi-l">Lucro</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(ok.length ? total / ok.length : 0)}</div><div className="kpi-l">Ticket médio</div></div>
      </div>
      <div className="card">
        {vendas.length === 0 ? (
          <div className="lj-vazio"><b>Nenhuma venda neste mês</b>Quando vender uma peça, registre aqui — o estoque baixa sozinho.<br /><button className="btn btn-primary" style={{ marginTop: 16 }} onClick={onNova}>+ Nova venda</button></div>
        ) : porDia.map(g => (
          <div key={g.data}>
            <div className="lj-grupo">{diaSemana(g.data)}, {dataCurta(g.data)}</div>
            {g.lista.map(v => {
              const canc = v.status === 'cancelada'
              const l = Number(v.total) - Number(v.custo_total) - Number(v.taxa_valor)
              return (
                <button key={v.id} className={`lj-row${canc ? ' off' : ''}`} onClick={() => onAbrir(v)}>
                  <div className="lj-mid">
                    <div className="lj-nome">{v.cliente_nome || 'Cliente não informada'}</div>
                    <div className="lj-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resumoItens(v)}</div>
                    <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {canc ? <Chip s={{ t: 'Cancelada', cor: C.danger, bg: C.dangerPale }} /> : <Chip s={{ t: `${ROT_FORMA[v.forma_pagamento]}${v.parcelas > 1 ? ` ${v.parcelas}x` : ''}`, cor: v.forma_pagamento === 'a_receber' ? C.amber : C.primary, bg: v.forma_pagamento === 'a_receber' ? C.amberPale : C.primaryPale }} />}
                      <span className="lj-sub" style={{ marginTop: 0, alignSelf: 'center' }}>{horaDe(v.criado_em)}{v.criado_por ? ` · ${v.criado_por}` : ''}</span>
                    </div>
                  </div>
                  <div className="lj-val" style={canc ? { textDecoration: 'line-through' } : undefined}>{brl(v.total)}{!canc && <small>lucro {brl(l)}</small>}</div>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )
}

function VerVenda({ v, ocupado, onClose, onCancelar }) {
  const [confirma, setConfirma] = useState(false)
  const [erro, setErro] = useState('')
  const canc = v.status === 'cancelada'
  const subtotal = (v.itens || []).reduce((s, i) => s + i.quantidade * Number(i.preco_unit), 0)
  const lucro = Number(v.total) - Number(v.custo_total) - Number(v.taxa_valor)
  const parc = [...(v.recebiveis || [])].sort((a, b) => a.parcela - b.parcela)
  const pagas = parc.filter(p => p.pago_em).length
  return (
    <Janela titulo={v.cliente_nome || 'Venda'} sub={`${dataBR(v.data)} · ${ROT_FORMA[v.forma_pagamento]}${v.parcelas > 1 ? ` em ${v.parcelas}x` : ''}${v.criado_por ? ` · registrada por ${v.criado_por}` : ''}`} onClose={onClose}>
      {canc && <div className="alert alert-danger" style={{ marginTop: 0 }}>Venda cancelada{v.cancelado_por ? ` por ${v.cancelado_por}` : ''} em {quandoDe(v.cancelado_em)}. As peças voltaram para o estoque.</div>}
      <div style={{ marginTop: 6 }}>
        {(v.itens || []).map(i => (
          <div key={i.id} className="lj-linha" style={{ padding: '8px 0', borderBottom: `1px solid ${C.surfaceLow}` }}>
            <span>{i.quantidade}× {i.nome} <span style={{ color: C.onSurfaceLow }}>· {brl(i.preco_unit)}</span></span>
            <b>{brl(i.quantidade * Number(i.preco_unit))}</b>
          </div>
        ))}
      </div>
      <div className="lj-resumo">
        {Number(v.desconto) > 0 && <><div className="lj-linha"><span>Peças</span><b>{brl(subtotal)}</b></div><div className="lj-linha"><span>Desconto</span><b>− {brl(v.desconto)}</b></div></>}
        <div className="lj-linha tot"><span>Total</span><span>{brl(v.total)}</span></div>
        {Number(v.taxa_valor) > 0 && <div className="lj-linha"><span>Taxa da maquininha ({pctFmt(v.taxa_pct)})</span><b>− {brl(v.taxa_valor)}</b></div>}
        <div className="lj-linha"><span>Custo das peças</span><b>− {brl(v.custo_total)}</b></div>
        <div className={`lj-linha ${lucro >= 0 ? 'luc' : 'neg'}`}><span>Lucro</span><span>{brl(lucro)}</span></div>
      </div>
      {v.cliente_telefone && <div className="lj-dica">Telefone: {v.cliente_telefone}</div>}
      {v.observacao && <div className="lj-dica">Obs.: {v.observacao}</div>}
      {parc.length > 0 && (
        <>
          <Rot c={`Parcelas · ${pagas} de ${parc.length} recebida${parc.length === 1 ? '' : 's'}`} />
          {parc.map(p => (
            <div key={p.id} className="lj-linha" style={{ padding: '7px 0' }}>
              <span>{p.parcela}ª · vence {dataBR(p.vencimento)}</span>
              <b style={{ color: p.pago_em ? C.success : C.onSurface }}>{brl(p.valor)}{p.pago_em ? ` ✓ ${dataCurta(p.pago_em)}` : ''}</b>
            </div>
          ))}
        </>
      )}
      {!canc && (
        <div style={{ marginTop: 22 }}>
          {!confirma ? (
            <button className="btn btn-danger btn-sm" style={{ width: '100%' }} onClick={() => setConfirma(true)}>Cancelar esta venda</button>
          ) : (
            <div className="alert alert-amber" style={{ marginTop: 0 }}>
              Cancelar a venda? As peças voltam para o estoque{parc.length ? ' e as parcelas em aberto são apagadas' : ''}.
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button className="btn btn-sm" style={{ background: C.danger, color: '#fff', flex: 1 }} disabled={ocupado} onClick={() => onCancelar(setErro)}>{ocupado ? 'Cancelando…' : 'Sim, cancelar'}</button>
                <button className="btn btn-sm btn-ghost" style={{ flex: 1 }} onClick={() => { setConfirma(false); setErro('') }}>Voltar</button>
              </div>
            </div>
          )}
          <Erro c={erro} />
        </div>
      )}
    </Janela>
  )
}

// ══ CREDIÁRIO ═════════════════════════════════════════
// Crediário = conta da cliente. Cada compra tem o próprio parcelamento; as
// parcelas que vencem no mesmo mês se somam numa parcela só para a cliente.
function soDigitos(t) { return String(t || '').replace(/\D/g, '') }
const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
const fone = s => soDigitos(s).slice(-11)
// mesma cliente: pelo cadastro do salão; senão pelo telefone; senão pelo nome
function mesmaCliente(c, { nome, tel, cliId }) {
  if (cliId && c.cliente_id) return c.cliente_id === cliId
  const t = fone(tel)
  if (t.length >= 10 && fone(c.cliente_telefone) === t) return true
  return !!semAcento(nome) && semAcento(c.cliente_nome) === semAcento(nome)
}
// soma n meses mantendo o dia (31/01 + 1 mês = 28/02), igual ao banco
function somaMeses(iso, n) {
  const [a, m, d] = iso.split('-').map(Number)
  const alvo = new Date(a, m - 1 + n, 1)
  const ult = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate()
  return isoDe(new Date(alvo.getFullYear(), alvo.getMonth(), Math.min(d, ult)))
}
const nomeMesCurto = ym => { const t = new Date(+ym.slice(0, 4), +ym.slice(5) - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }).replace('.', ''); return t.charAt(0).toUpperCase() + t.slice(1) }
const diaDe = ts => ts ? isoDe(new Date(ts)) : ''

// meses do crediário, com o valor somado de todas as compras (canceladas ficam de fora)
function resumoCred(c, hj) {
  const compras = (c.vendas || []).filter(v => v.status === 'concluida').sort((a, b) => a.criado_em.localeCompare(b.criado_em))
  const mapa = {}
  for (const v of compras) {
    for (const r of v.recebiveis || []) {
      const k = r.vencimento.slice(0, 7)
      const m = (mapa[k] ||= { mes: k, venc: r.vencimento, valor: 0, aberto: 0, pago: 0, partes: [], pagoEm: null, forma: null, por: null })
      if (r.vencimento < m.venc) m.venc = r.vencimento
      m.valor += Number(r.valor)
      if (r.pago_em) { m.pago += Number(r.valor); m.pagoEm = r.pago_em; m.forma = r.forma_recebimento; m.por = r.recebido_por } else m.aberto += Number(r.valor)
      m.partes.push(Number(r.valor))
    }
  }
  const meses = Object.values(mapa).sort((a, b) => a.mes.localeCompare(b.mes)).map(m => ({ ...m, valor: r2(m.valor), aberto: r2(m.aberto), pago: r2(m.pago) }))
  const abertos = meses.filter(m => m.aberto > 0)
  return {
    compras, meses,
    total: r2(compras.reduce((s, v) => s + Number(v.total), 0)),
    pago: r2(meses.reduce((s, m) => s + m.pago, 0)),
    saldo: r2(abertos.reduce((s, m) => s + m.aberto, 0)),
    proxima: abertos[0] || null,
    atrasados: abertos.filter(m => m.venc < hj),
  }
}
// 1ª parcela sugerida para uma compra nova no crediário: a próxima em aberto a partir da data
function proximaAberta(c, data) {
  let min = null
  for (const v of c.vendas || []) if (v.status === 'concluida') for (const r of v.recebiveis || []) if (!r.pago_em && r.vencimento >= data && (!min || r.vencimento < min)) min = r.vencimento
  return min
}
function quandoVence(venc, hj) {
  const n = diasEntre(hj, venc)
  if (n < 0) return { t: `Vencida há ${-n} dia${n === -1 ? '' : 's'}`, cor: C.danger, bg: C.dangerPale }
  if (n === 0) return { t: 'Vence hoje', cor: C.amber, bg: C.amberPale }
  if (n <= 7) return { t: `Vence em ${n} dia${n === 1 ? '' : 's'}`, cor: C.amber, bg: C.amberPale }
  return { t: `Vence ${dataBR(venc)}`, cor: C.onSurfaceMed, bg: C.surfaceLow }
}
function linkWhats(c, m) {
  const tel = soDigitos(c.cliente_telefone)
  if (tel.length < 10 || !m) return null
  const num = tel.length <= 11 ? `55${tel}` : tel
  const msg = `Olá, ${(c.cliente_nome || '').split(' ')[0]}! Passando para lembrar da parcela do seu crediário de joias, no valor de ${brl(m.aberto)}, com vencimento em ${dataBR(m.venc)}. Obrigada! 💎`
  return `https://wa.me/${num}?text=${encodeURIComponent(msg)}`
}

function Crediarios({ crediarios, abertos, recebidos, mes, hj, ocupado, onAbrir, onReceberMes, onDesfazerMes }) {
  const totalAberto = abertos.reduce((s, r) => s + Number(r.valor), 0)
  const vencido = abertos.filter(r => r.vencimento < hj)
  const fimMes = limitesMes(hj.slice(0, 7)).ate
  const esteMes = abertos.filter(r => r.vencimento >= hj && r.vencimento <= fimMes)
  const totalRecebido = recebidos.reduce((s, r) => s + Number(r.valor), 0)
  const lista = crediarios.map(c => ({ c, rs: resumoCred(c, hj) }))
    .sort((a, b) => (a.rs.proxima?.venc || '9').localeCompare(b.rs.proxima?.venc || '9'))
  // recebidos do mês, juntando as parcelas do mesmo crediário e mês
  const grupos = {}
  for (const r of recebidos) {
    const k = `${r.venda?.crediario_id}|${r.vencimento.slice(0, 7)}|${r.pago_em}`
    const g = (grupos[k] ||= { k, cred: r.venda?.crediario_id, mes: r.vencimento.slice(0, 7), pagoEm: r.pago_em, forma: r.forma_recebimento, por: r.recebido_por, cliente: r.venda?.cliente_nome, valor: 0 })
    g.valor += Number(r.valor)
  }
  const recebidosAgrup = Object.values(grupos).sort((a, b) => b.pagoEm.localeCompare(a.pagoEm))
  return (
    <>
      <div className="kpi-grid">
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(totalAberto)}</div><div className="kpi-l">Em aberto</div><div className="lj-kpi-s">{crediarios.length} crediário{crediarios.length === 1 ? '' : 's'} ativo{crediarios.length === 1 ? '' : 's'}</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22, color: vencido.length ? C.danger : undefined }}>{brl(vencido.reduce((s, r) => s + Number(r.valor), 0))}</div><div className="kpi-l">Vencido</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(esteMes.reduce((s, r) => s + Number(r.valor), 0))}</div><div className="kpi-l">Vence este mês</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22, color: C.success }}>{brl(totalRecebido)}</div><div className="kpi-l">Recebido</div><div className="lj-kpi-s">{nomeMes(mes)}</div></div>
      </div>

      <div className="card">
        <div className="card-hd"><span className="ch">Crediários ativos</span></div>
        {lista.length === 0 ? <div className="lj-vazio" style={{ paddingTop: 10 }}>Nenhum crediário em aberto. Para abrir, faça uma venda e escolha <b>Crediário</b>.</div> : lista.map(({ c, rs }) => (
          <div key={c.id} className="lj-prod">
            <button className="lj-row" onClick={() => onAbrir(c)}>
              <div className="lj-mid">
                <div className="lj-nome">{c.cliente_nome}</div>
                <div className="lj-sub">{rs.compras.length} compra{rs.compras.length === 1 ? '' : 's'} · aberto em {dataBR(diaDe(c.criado_em))} · falta {brl(rs.saldo)}</div>
                {rs.proxima && <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Chip s={quandoVence(rs.proxima.venc, hj)} />
                  {rs.atrasados.length > 1 && <Chip s={{ t: `${rs.atrasados.length} meses em atraso`, cor: C.danger, bg: C.dangerPale }} />}
                </div>}
              </div>
              <div className="lj-val">{rs.proxima ? brl(rs.proxima.aberto) : '—'}<small style={{ color: C.onSurfaceLow }}>{rs.proxima ? nomeMesCurto(rs.proxima.mes) : ''}</small></div>
            </button>
            {rs.proxima && <button className="btn btn-sm lj-ok" style={{ marginRight: 12 }} disabled={ocupado} onClick={() => onReceberMes(c, rs.proxima)} aria-label={`Recebi ${c.cliente_nome}`}>Recebi</button>}
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-hd"><span className="ch">Recebidos em {nomeMes(mes)}</span></div>
        {recebidosAgrup.length === 0 ? <div className="lj-vazio" style={{ paddingTop: 10 }}>Nada recebido neste mês.</div> : recebidosAgrup.map(g => (
          <div key={g.k} className="lj-row" style={{ cursor: 'default' }}>
            <div className="lj-mid">
              <div className="lj-nome">{g.cliente || 'Cliente'}</div>
              <div className="lj-sub">Parcela de {nomeMesCurto(g.mes)} · recebida {dataCurta(g.pagoEm)} no {ROT_FORMA[g.forma] || '—'}{g.por ? ` · ${g.por}` : ''}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="lj-val" style={{ color: C.success }}>{brl(g.valor)}</div>
              {g.cred && <button className="btn btn-sm btn-ghost" style={{ marginTop: 4, color: C.onSurfaceLow }} disabled={ocupado} onClick={() => onDesfazerMes(g.cred, g.mes)}>Desfazer</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

function VerCrediario({ c, hj, ocupado, onClose, onIncluir, onReceberMes, onDesfazerMes, onCancelarCompra }) {
  const rs = resumoCred(c, hj)
  const [confirma, setConfirma] = useState(null)
  const [erro, setErro] = useState('')
  const wa = linkWhats(c, rs.proxima)
  return (
    <Janela titulo={c.cliente_nome} sub={`Crediário aberto em ${dataBR(diaDe(c.criado_em))}${c.cliente_telefone ? ` · ${c.cliente_telefone}` : ''}`} largo onClose={onClose}>
      <div className="lj-info" style={{ marginTop: 4 }}>
        <div><span>Comprou</span><b>{brl(rs.total)}</b></div>
        <div><span>Já pagou</span><b style={{ color: C.success }}>{brl(rs.pago)}</b></div>
        <div><span>Falta</span><b>{brl(rs.saldo)}</b></div>
      </div>
      <div className="lj-acoes">
        <button className="btn btn-primary" onClick={onIncluir}>+ Incluir peças</button>
        {wa && <a className="btn btn-ghost lj-ok" style={{ textDecoration: 'none' }} href={wa} target="_blank" rel="noopener noreferrer">Lembrar no WhatsApp</a>}
      </div>

      <Rot c={`Parcelas · ${rs.meses.filter(m => m.aberto === 0).length} de ${rs.meses.length} pagas`} />
      <div style={{ border: `1px solid ${C.surfaceLow}`, borderRadius: 14, overflow: 'hidden' }}>
        {rs.meses.map(m => {
          const pago = m.aberto === 0
          return (
            <div key={m.mes} className="lj-parc" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 14px', borderTop: `1px solid ${C.surfaceLow}` }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{nomeMesCurto(m.mes)}</div>
                <div className="lj-sub" style={{ marginTop: 1 }}>
                  {pago ? `recebida ${dataCurta(m.pagoEm)} no ${ROT_FORMA[m.forma] || '—'}` : `vence ${dataCurta(m.venc)}`}
                  {!pago && m.pago > 0 ? ` · ${brl(m.pago)} já recebido` : ''}
                </div>
                {m.partes.length > 1 && <div className="lj-sub" style={{ marginTop: 1, whiteSpace: 'nowrap' }}>{m.partes.map(brl).join(' + ')}</div>}
              </div>
              <b style={{ whiteSpace: 'nowrap', color: pago ? C.success : C.onSurface }}>{brl(pago ? m.valor : m.aberto)}{pago ? ' ✓' : ''}</b>
              {pago
                ? <button className="btn btn-sm btn-ghost" style={{ color: C.onSurfaceLow }} disabled={ocupado} onClick={() => onDesfazerMes(c.id, m.mes)}>Desfazer</button>
                : <button className="btn btn-sm lj-ok" disabled={ocupado} onClick={() => onReceberMes(c, m)}>Recebi</button>}
            </div>
          )
        })}
      </div>

      <Rot c={`Compras · ${rs.compras.length}`} />
      {(c.vendas || []).slice().sort((a, b) => a.criado_em.localeCompare(b.criado_em)).map(v => {
        const canc = v.status === 'cancelada'
        return (
          <div key={v.id} style={{ padding: '10px 0', borderTop: `1px solid ${C.surfaceLow}`, opacity: canc ? .55 : 1 }}>
            <div className="lj-linha" style={{ padding: 0 }}>
              <span><b>{dataBR(v.data)}</b> · {v.parcelas}x{canc ? ' · cancelada' : ''}</span>
              <b style={canc ? { textDecoration: 'line-through' } : undefined}>{brl(v.total)}</b>
            </div>
            <div className="lj-sub">{(v.itens || []).map(i => `${i.quantidade}× ${i.nome}`).join(', ')}{v.criado_por ? ` · ${v.criado_por}` : ''}</div>
            {!canc && (confirma === v.id ? (
              <div className="alert alert-amber">
                Cancelar esta compra? As peças voltam para o estoque e as parcelas dela saem do crediário.
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button className="btn btn-sm" style={{ background: C.danger, color: '#fff', flex: 1 }} disabled={ocupado} onClick={() => onCancelarCompra(v, setErro)}>{ocupado ? 'Cancelando…' : 'Sim, cancelar'}</button>
                  <button className="btn btn-sm btn-ghost" style={{ flex: 1 }} onClick={() => { setConfirma(null); setErro('') }}>Voltar</button>
                </div>
              </div>
            ) : <button className="btn btn-sm btn-danger" style={{ marginTop: 4, padding: '4px 0' }} onClick={() => { setConfirma(v.id); setErro('') }}>Cancelar esta compra</button>)}
          </div>
        )
      })}
      <Erro c={erro} />
    </Janela>
  )
}

function ReceberMes({ c, m, ocupado, onClose, onSalvar }) {
  const [quando, setQuando] = useState(hoje)
  const [forma, setForma] = useState('')
  const [erro, setErro] = useState('')
  const salvar = () => {
    if (!forma) return setErro('Escolha como recebeu.')
    if (!quando) return setErro('Informe a data.')
    onSalvar({ crediario_id: c.id, mes: m.mes, forma, pago_em: quando }, setErro)
  }
  return (
    <Janela titulo="Registrar recebimento" sub={`${c.cliente_nome} · parcela de ${nomeMesCurto(m.mes)}`} onClose={onClose}>
      <div className="lj-resumo" style={{ marginTop: 4 }}>
        <div className="lj-linha tot" style={{ borderTop: 'none', marginTop: 0, paddingTop: 0 }}><span>Valor</span><span>{brl(m.aberto)}</span></div>
        {m.partes.length > 1 && <div className="lj-linha"><span>Soma das compras</span><b>{m.partes.map(brl).join(' + ')}</b></div>}
        <div className="lj-linha"><span>Vencimento</span><b>{dataBR(m.venc)}</b></div>
      </div>
      <Rot c="Recebeu como" />
      <div className="lj-pills" role="radiogroup" aria-label="Recebeu como">
        {FORMAS_RECEBER.map(f => <button key={f.id} role="radio" aria-checked={forma === f.id} className={`lj-pill${forma === f.id ? ' on' : ''}`} onClick={() => { setForma(f.id); setErro('') }}>{f.rot}</button>)}
      </div>
      <Rot c="Data do recebimento" htmlFor="lj-rq" />
      <input id="lj-rq" type="date" className="inp" value={quando} max={hoje()} onChange={e => setQuando(e.target.value)} />
      <Erro c={erro} />
      <button className="btn btn-primary" style={{ width: '100%', marginTop: 20, padding: 14 }} disabled={ocupado} onClick={salvar}>{ocupado ? 'Salvando…' : `Confirmar ${brl(m.aberto)} recebido`}</button>
    </Janela>
  )
}

// ══ FINANÇAS ══════════════════════════════════════════
function Financas({ vendas, recebidos, abertos, produtos, mes, taxas, ocupado, onSalvarTaxas }) {
  const ok = vendas.filter(v => v.status === 'concluida')
  const fat = ok.reduce((s, v) => s + Number(v.total), 0)
  const custo = ok.reduce((s, v) => s + Number(v.custo_total), 0)
  const tx = ok.reduce((s, v) => s + Number(v.taxa_valor), 0)
  const lucro = fat - custo - tx
  const caixa = ok.filter(v => v.forma_pagamento !== 'a_receber').reduce((s, v) => s + Number(v.total) - Number(v.taxa_valor), 0)
    + recebidos.reduce((s, r) => s + Number(r.valor), 0)
  const fiado = ok.filter(v => v.forma_pagamento === 'a_receber').reduce((s, v) => s + Number(v.total), 0)
  const emAberto = abertos.reduce((s, r) => s + Number(r.valor), 0)

  const porForma = FORMAS.map(f => {
    const l = ok.filter(v => v.forma_pagamento === f.id)
    return { ...f, n: l.length, total: l.reduce((s, v) => s + Number(v.total), 0) }
  }).filter(x => x.n > 0).sort((a, b) => b.total - a.total)

  // lucro por peça: desconto e taxa de cada venda divididos entre as peças, na proporção do preço
  const pecas = {}
  for (const v of ok) {
    const sub = (v.itens || []).reduce((s, i) => s + i.quantidade * Number(i.preco_unit), 0)
    for (const i of v.itens || []) {
      const bruto = i.quantidade * Number(i.preco_unit)
      const parte = sub > 0 ? bruto / sub : 0
      const k = i.produto_id
      pecas[k] ||= { id: k, nome: i.nome, qtd: 0, receita: 0, lucro: 0 }
      const receita = parte * Number(v.total)
      pecas[k].qtd += i.quantidade
      pecas[k].receita += receita
      pecas[k].lucro += receita - i.quantidade * Number(i.custo_unit) - parte * Number(v.taxa_valor)
    }
  }
  const ranking = Object.values(pecas).sort((a, b) => b.lucro - a.lucro)
  const maxForma = Math.max(1, ...porForma.map(f => f.total))

  return (
    <>
      <div className="kpi-grid">
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(fat)}</div><div className="kpi-l">Vendido</div><div className="lj-kpi-s">{ok.length} venda{ok.length === 1 ? '' : 's'} · ticket {brl(ok.length ? fat / ok.length : 0)}</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22, color: lucro >= 0 ? C.success : C.danger }}>{brl(lucro)}</div><div className="kpi-l">Lucro</div><div className="lj-kpi-s">margem {pctFmt(fat ? (lucro / fat) * 100 : 0)}</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22 }}>{brl(caixa)}</div><div className="kpi-l">Entrou no caixa</div><div className="lj-kpi-s">já descontadas as taxas</div></div>
        <div className="kpi"><div className="kpi-v" style={{ fontSize: 22, color: emAberto ? C.amber : undefined }}>{brl(emAberto)}</div><div className="kpi-l">A receber</div><div className="lj-kpi-s">total em aberto</div></div>
      </div>

      <div className="fin-grid">
        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-hd"><span className="ch">Resultado do mês</span></div>
          <div style={{ padding: '0 22px 20px' }}>
            <div className="lj-linha"><span>Vendido</span><b>{brl(fat)}</b></div>
            <div className="lj-linha"><span>Custo das peças vendidas</span><b>− {brl(custo)}</b></div>
            <div className="lj-linha"><span>Taxas da maquininha</span><b>− {brl(tx)}</b></div>
            <div className={`lj-linha tot`} style={{ color: lucro >= 0 ? C.success : C.danger }}><span>Lucro</span><span>{brl(lucro)}</span></div>
            {fiado > 0 && <div className="lj-dica">Desse total, {brl(fiado)} foi vendido a receber.</div>}
          </div>
        </div>
        <div className="card" style={{ marginBottom: 0 }}>
          <div className="card-hd"><span className="ch">Por forma de pagamento</span></div>
          <div style={{ padding: '0 22px 20px' }}>
            {porForma.length === 0 ? <div className="lj-dica" style={{ marginTop: 0 }}>Sem vendas neste mês.</div> : porForma.map(f => (
              <div key={f.id} style={{ marginBottom: 12 }}>
                <div className="lj-linha" style={{ padding: 0 }}><span>{f.rot} <span style={{ color: C.onSurfaceLow }}>· {f.n} venda{f.n === 1 ? '' : 's'}</span></span><b>{brl(f.total)} <span style={{ color: C.onSurfaceLow, fontWeight: 600 }}>({pctFmt(fat ? (f.total / fat) * 100 : 0)})</span></b></div>
                <div className="lj-barra"><i style={{ width: `${(f.total / maxForma) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-hd"><span className="ch">Lucro por peça</span><span className="lj-sub" style={{ marginTop: 0 }}>{nomeMes(mes)}</span></div>
        {ranking.length === 0 ? <div className="lj-vazio" style={{ paddingTop: 10 }}>Sem vendas neste mês.</div> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr><th>Peça</th><th style={{ textAlign: 'right' }}>Qtd</th><th style={{ textAlign: 'right' }}>Vendido</th><th style={{ textAlign: 'right' }}>Lucro</th></tr></thead>
              <tbody>
                {ranking.map(p => (
                  <tr key={p.id}>
                    <td style={{ fontWeight: 600 }}>{p.nome}</td>
                    <td style={{ textAlign: 'right' }}>{p.qtd}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{brl(p.receita)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: p.lucro >= 0 ? C.success : C.danger }}>{brl(p.lucro)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Taxas taxas={taxas} ocupado={ocupado} onSalvar={onSalvarTaxas} />
    </>
  )
}

function Taxas({ taxas, ocupado, onSalvar }) {
  const [f, setF] = useState(() => ({ debito: paraCampo(taxas.debito || ''), credito_1x: paraCampo(taxas.credito_1x || ''), credito_parcelado: paraCampo(taxas.credito_parcelado || '') }))
  const [erro, setErro] = useState('')
  const campo = k => v => { setF(x => ({ ...x, [k]: v })); setErro('') }
  const salvar = async () => {
    const t = { debito: valor(f.debito) || 0, credito_1x: valor(f.credito_1x) || 0, credito_parcelado: valor(f.credito_parcelado) || 0 }
    if (Object.values(f).some(v => Number.isNaN(valor(v))) || Object.values(t).some(v => v < 0 || v >= 30)) return setErro('As taxas precisam estar entre 0% e 30%.')
    await onSalvar(t)
  }
  return (
    <div className="card">
      <div className="card-hd"><span className="ch">Taxas da maquininha</span></div>
      <div style={{ padding: '0 22px 22px' }}>
        <div className="lj-dica" style={{ marginTop: 0 }}>Preenchidas sozinhas na venda com cartão (dá para mudar na hora). Entram no cálculo do lucro.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '0 12px' }}>
          <div><Rot c="Débito %" htmlFor="lj-td" /><CampoValor id="lj-td" v={f.debito} set={campo('debito')} ph="0" /></div>
          <div><Rot c="Crédito à vista %" htmlFor="lj-tc1" /><CampoValor id="lj-tc1" v={f.credito_1x} set={campo('credito_1x')} ph="0" /></div>
          <div><Rot c="Crédito parcelado %" htmlFor="lj-tcp" /><CampoValor id="lj-tcp" v={f.credito_parcelado} set={campo('credito_parcelado')} ph="0" /></div>
        </div>
        <Erro c={erro} />
        <button className="btn btn-primary" style={{ marginTop: 16 }} disabled={ocupado} onClick={salvar}>{ocupado ? 'Salvando…' : 'Salvar taxas'}</button>
      </div>
    </div>
  )
}
