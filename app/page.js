'use client'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { PIX, pixConferido } from '../lib/pix.js'
import LojaJoias from './_loja/LojaJoias.js'
import { JOIAS } from '../lib/joias-catalogo.js'
const JOIAS_CAT_ORDER=['Anéis','Argolas','Brincos','Ear Cuffs','Colares','Pulseiras','Piercings','Pingentes','Tornozeleiras','Conjuntos']

// ── Proxy de dados ─────────────────────────────────────
// Imita a fatia da API do Supabase que o app usa, mas roteia todas as
// operações para o gateway server-side /api/data (service_role). A anon key
// não vai mais para o navegador; com RLS ligado, este é o único acesso ao banco.
async function execQuery(state) {
  const empty = state.single ? null : []
  try {
    const res = await fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    })
    // sessão expirada/inválida no meio do uso → recarrega e cai no login
    if (res.status === 401 && typeof window !== 'undefined' && window.__salaoSessao) {
      window.__salaoSessao = false
      window.location.reload()
    }
    const j = await res.json()
    return {
      data: j.ok ? (j.data ?? empty) : empty,
      error: j.ok ? null : { message: j.erro || 'Erro' },
    }
  } catch (e) {
    return { data: empty, error: { message: e.message || 'Erro de conexão' } }
  }
}
function makeQuery(table) {
  const state = { op: 'select', table, columns: '*', filters: [], orders: [], single: false, payload: null }
  const b = {
    select(columns = '*') { state.op = 'select'; state.columns = columns; return b },
    insert(payload) { state.op = 'insert'; state.payload = payload; return b },
    update(payload) { state.op = 'update'; state.payload = payload; return b },
    upsert(payload) { state.op = 'upsert'; state.payload = payload; return b },
    delete() { state.op = 'delete'; return b },
    eq(col, val) { state.filters.push(['eq', col, val]); return b },
    neq(col, val) { state.filters.push(['neq', col, val]); return b },
    ilike(col, val) { state.filters.push(['ilike', col, val]); return b },
    order(col, opt) { state.orders.push([col, opt]); return b },
    single() { state.single = true; return b },
    then(resolve, reject) { return execQuery(state).then(resolve, reject) },
  }
  return b
}
const supabase = { from: (t) => makeQuery(t) }

const VERSION = 'v1.0'

const SLOTS = [
  '06:00','06:15','06:30','06:45','07:00','07:15','07:30','07:45',
  '08:00','08:15','08:30','08:45','09:00','09:15','09:30','09:45',
  '10:00','10:15','10:30','10:45','11:00','11:15','11:30','11:45',
  '12:00','12:15','12:30','12:45','13:00','13:15','13:30','13:45',
  '14:00','14:15','14:30','14:45','15:00','15:15','15:30','15:45',
  '16:00','16:15','16:30','16:45','17:00','17:15','17:30','17:45','18:00',
]

// ── utils ──────────────────────────────────────────────
const todayStr = () => { const d=new Date(); return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}` }
const todayISO = () => new Date().toISOString().slice(0,10)
const dmyToISO = s => { if(!s)return''; const[d,m,y]=s.split('/'); return`${y}-${m}-${d}` }
const isoToDmy = s => { if(!s)return''; const[y,m,d]=s.split('-'); return`${d}/${m}/${y}` }
const isFuture = (dmy,hm) => { if(!dmy||!hm)return false; const[d,m,y]=dmy.split('/');const[h,mi]=hm.split(':'); return new Date(+y,+m-1,+d,+h,+mi)>new Date() }
const toMin = s => { const[h,m]=(s||'00:00').split(':'); return+h*60+ +m }
const fmtCurrency = n => `R$ ${Number(n||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})}`
const fmtPct = n => `${Number(n||0).toFixed(1)}%`

// ── FUNCIONAMENTO DO SALÃO ────────────────────────────
const DIAS_KEY_MAP = {0:'dom',1:'seg',2:'ter',3:'qua',4:'qui',5:'sex',6:'sab'}
const DEFAULT_FUNC = {
  seg:{ativo:true,ini:'08:00',fim:'18:00'},ter:{ativo:true,ini:'08:00',fim:'18:00'},
  qua:{ativo:true,ini:'08:00',fim:'18:00'},qui:{ativo:true,ini:'08:00',fim:'18:00'},
  sex:{ativo:true,ini:'08:00',fim:'18:00'},sab:{ativo:true,ini:'08:00',fim:'13:00'},
  dom:{ativo:false,ini:'08:00',fim:'12:00'}
}
// Cache em memória do funcionamento — hidratado a partir do banco (salon_settings)
// e consumido de forma síncrona pelas funções de cálculo de slots.
let _funcCache = null
function getFuncionamento(){
  if(_funcCache) return _funcCache
  try{
    const s=typeof window!=='undefined'?localStorage.getItem('salao_funcionamento'):null
    return s?JSON.parse(s):DEFAULT_FUNC
  }catch{return DEFAULT_FUNC}
}
// Carrega a configuração do banco (fonte da verdade, compartilhada entre dispositivos).
// Cai para localStorage/DEFAULT_FUNC se o banco estiver indisponível ou sem registro.
async function carregarFuncionamento(){
  try{
    const {data}=await supabase.from('salon_settings').select('value').eq('key','funcionamento').single()
    if(data?.value){
      const cfg=JSON.parse(data.value)
      _funcCache=cfg
      if(typeof window!=='undefined') localStorage.setItem('salao_funcionamento',data.value)
      return cfg
    }
  }catch{}
  return getFuncionamento()
}
// Persiste a configuração no banco e atualiza cache + localStorage.
async function salvarFuncionamento(cfg){
  const value=JSON.stringify(cfg)
  _funcCache=cfg
  if(typeof window!=='undefined') localStorage.setItem('salao_funcionamento',value)
  const {error}=await supabase.from('salon_settings').upsert({key:'funcionamento',value,updated_at:new Date().toISOString()})
  return !error
}
// Retorna true se a data (dd/mm/yyyy) está dentro do funcionamento do salão
function isDiaAberto(dmy){
  if(!dmy)return false
  const[dd,mm,yyyy]=dmy.split('/')
  const dow=new Date(Number(yyyy),Number(mm)-1,Number(dd)).getDay()
  const key=DIAS_KEY_MAP[dow]
  const func=getFuncionamento()
  return !!(func[key]?.ativo)
}
// Retorna slots válidos dentro do horário de funcionamento do salão naquele dia
function getSalonSlots(dmy){
  if(!dmy)return []
  const[dd,mm,yyyy]=dmy.split('/')
  const dow=new Date(Number(yyyy),Number(mm)-1,Number(dd)).getDay()
  const key=DIAS_KEY_MAP[dow]
  const func=getFuncionamento()
  const dia=func[key]
  if(!dia?.ativo)return []
  return SLOTS.filter(h=>h>=dia.ini&&h<dia.fim)
}

// ── CONTEÚDO DO PORTAL DO CLIENTE ─────────────────────
// Banner promocional + material educativo, editável pelo admin e
// guardado no banco (salon_settings key='portal').
const DEFAULT_PORTAL = {
  capa:'',   // foto de capa do app da cliente (vazio = usa /morgane.jpg)
  hero:{
    ativo:true,
    scriptTop:'Sua beleza,',
    titulo:'na palma da mão',
    subtitulo:'O app da sua Nail Designer',
    promo:'Clientes do app têm condições especiais e ofertas exclusivas 💛',
    destaques:[
      {ic:'📅',txt:'Agendamento rápido'},
      {ic:'🔔',txt:'Lembretes personalizados'},
      {ic:'💅',txt:'Seus serviços favoritos'},
      {ic:'🏷️',txt:'Ofertas exclusivas'},
    ],
    rodape:'Mais que unhas, momentos especiais',
    fotos:[],
  },
  sobre:{
    intro:'Cuidar das unhas é um gesto de autocuidado. Aqui, cada atendimento une técnica, higiene rigorosa e carinho para realçar a sua beleza — do formato ao acabamento.',
    processo:'Avaliação do formato e escolha da cor com você\nHigienização e preparação das unhas naturais\nAplicação da base e do alongamento (fibra ou gel), moldando o formato\nModelagem, lixamento e acabamento\nEsmaltação em gel e cutilagem\nHidratação e dicas de cuidado pra durar mais',
    beneficios:'Unhas mais resistentes e duradouras (3 a 4 semanas)\nAcabamento impecável e brilho prolongado\nCorreção de formato e comprimento\nMenos quebras e lascas no dia a dia\nVisual sempre bonito, sem retoques frequentes',
    mitos:'Gel estraga a unha natural | Quando aplicado e removido por um profissional, o gel não danifica a unha.\nAlongamento é só estética | Além de bonito, protege e fortalece unhas fracas ou que quebram fácil.\nDá pra remover em casa sem problema | A remoção caseira pode arrancar camadas da unha; sempre remova no salão.\nUnha em gel não deixa a unha respirar | A unha não respira pelo esmalte — a saúde dela vem da hidratação e do cuidado correto.',
  },
}
async function carregarPortal(){
  try{
    const {data}=await supabase.from('salon_settings').select('value').eq('key','portal').single()
    if(data?.value){
      const cfg=JSON.parse(data.value)
      return {...DEFAULT_PORTAL,...cfg,hero:{...DEFAULT_PORTAL.hero,...(cfg.hero||{})},sobre:{...DEFAULT_PORTAL.sobre,...(cfg.sobre||{})}}
    }
  }catch{}
  return DEFAULT_PORTAL
}
async function salvarPortal(cfg){
  const {error}=await supabase.from('salon_settings').upsert({key:'portal',value:JSON.stringify(cfg),updated_at:new Date().toISOString()})
  return !error
}

// ── CONTEÚDO DO TOTEM / PERFIL MESA ───────────────────
// Vitrine que roda no tablet da bancada: carrossel de fotos +
// banners informativos, tudo editável pelo admin e guardado no
// banco (salon_settings key='mesa'). As fotos ficam no Supabase
// Storage (bucket 'mesa') — aqui guardamos só as URLs.
const DEFAULT_MESA = {
  intervalo: 7,          // segundos por slide
  joiasAtivo: true,      // mostra a vitrine Morgane Joias no totem
  cta: {
    titulo: 'Agende seu horário',
    texto: 'Toque para escolher data, serviço e profissional',
  },
  destaques: [
    {ic:'✨', titulo:'Acabamento perfeito'},
    {ic:'🛡️', titulo:'Proteção da unha'},
    {ic:'💎', titulo:'Técnica avançada'},
    {ic:'🌿', titulo:'Produtos de qualidade'},
  ],
  fotos: [],             // [{url, path}]
  banners: [
    {ic:'🌙', titulo:'Cutícula se cuida, não se corta', texto:'Empurrada com técnica, ela protege a base da unha contra infecções e deixa o acabamento mais bonito.', ativo:true},
    {ic:'💎', titulo:'Durabilidade de verdade', texto:'Unhas em gel duram de 3 a 4 semanas com o brilho intacto. Uma manutenção a cada 15–20 dias mantém tudo impecável.', ativo:true},
    {ic:'🧼', titulo:'Higiene em primeiro lugar', texto:'Todos os materiais são esterilizados a cada atendimento. Sua saúde vem antes da estética, sempre.', ativo:true},
    {ic:'💧', titulo:'Hidratação é o segredo', texto:'Passe óleo de cutícula todas as noites. Unhas hidratadas quebram menos e o esmalte adere muito melhor.', ativo:true},
    {ic:'☀️', titulo:'Pequenos hábitos, unhas lindas', texto:'Use luvas ao lavar louça e evite usar as unhas como ferramenta. Isso prolonga bastante o seu esmalte.', ativo:true},
    {ic:'🎨', titulo:'A cor certa pra você', texto:'Tons nude alongam os dedos; cores fortes valorizam mãos bronzeadas. A gente te ajuda a escolher.', ativo:true},
    {ic:'🚫', titulo:'Nunca remova o gel em casa', texto:'Puxar arranca camadas da unha natural e enfraquece. A remoção correta é sempre aqui no salão.', ativo:true},
    {ic:'🌿', titulo:'Mito: a unha precisa respirar', texto:'A saúde da unha vem da hidratação e do cuidado — não do ar. O esmalte não a sufoca.', ativo:true},
    {ic:'💅', titulo:'O formato faz diferença', texto:'Quadrado, oval, amendoado… o formato certo equilibra o tamanho das mãos e combina com a sua rotina.', ativo:true},
    {ic:'💛', titulo:'Seu momento de autocuidado', texto:'Cuidar das unhas é um tempo só seu. Aqui, cada detalhe é pensado pra você sair se sentindo linda.', ativo:true},
  ],
}
async function carregarMesa(){
  try{
    const {data}=await supabase.from('salon_settings').select('value').eq('key','mesa').single()
    if(data?.value){
      const cfg=JSON.parse(data.value)
      return {...DEFAULT_MESA,...cfg,cta:{...DEFAULT_MESA.cta,...(cfg.cta||{})}}
    }
  }catch{}
  return DEFAULT_MESA
}
async function salvarMesa(cfg){
  const {error}=await supabase.from('salon_settings').upsert({key:'mesa',value:JSON.stringify(cfg),updated_at:new Date().toISOString()})
  return !error
}
// ── CATÁLOGO DE JOIAS (Marketplace do totem) ───────────
// Semente no código (pedido Effeá #125); o catálogo real é editável
// no ADM e guardado no banco (salon_settings key='joias').
const WA_MORGANE = '41984942166' // WhatsApp de vendas da Morgane (fallback do CTA da Loja)
const DEFAULT_JOIAS = { itens: JOIAS, whatsapp: WA_MORGANE }
async function carregarJoias(){
  try{
    const {data}=await supabase.from('salon_settings').select('value').eq('key','joias').single()
    if(data?.value){ const cfg=JSON.parse(data.value); if(cfg&&Array.isArray(cfg.itens)) return cfg }
  }catch{}
  return DEFAULT_JOIAS
}
async function salvarJoias(cfg){
  const {error}=await supabase.from('salon_settings').upsert({key:'joias',value:JSON.stringify(cfg),updated_at:new Date().toISOString()})
  return !error
}
function ordenaJoias(itens){
  return [...(itens||[])].sort((a,b)=>{
    const ca=JOIAS_CAT_ORDER.indexOf(a.categoria), cb=JOIAS_CAT_ORDER.indexOf(b.categoria)
    if(ca!==cb)return (ca<0?99:ca)-(cb<0?99:cb)
    return (a.nome||'').localeCompare(b.nome||'')
  })
}
// Texto com efeito dourado metálico (usado no hero do portal)
const GOLD_TEXT={background:'linear-gradient(135deg,#e7c079,#c9992f 45%,#a9781f)',WebkitBackgroundClip:'text',backgroundClip:'text',WebkitTextFillColor:'transparent',color:'#b8860b'}

// ── DESIGN TOKENS ──────────────────────────────────────
// "Gilded Atelier" — pérola quente, dourado bronze→champanhe em dois tons,
// e um acento rosa-quartzo. Profundidade por sombras em camadas + vidro.
const T = {
  surface:       '#f6f1e8',
  surfaceLow:    '#efe8db',
  surfaceMed:    '#e6dccb',
  surfaceHigh:   '#d8ccb4',
  surfaceWhite:  '#fffdf8',
  primary:       '#8a5719',
  primaryDeep:   '#5c390e',
  primaryLight:  '#e2b569',
  primaryPale:   '#f7ead0',
  accent:        '#bd6f8c',
  accentPale:    '#f8e9ef',
  onSurface:     '#241d13',
  onSurfaceMed:  '#524634',
  onSurfaceLow:  '#8a7a63',
  hairGreen:     '#3d6b45',
  hairGreenPale: '#e6f0e8',
  nailMauve:     '#8a5c72',
  nailMauvePale: '#f3e8ee',
  danger:        '#b3383a',
  dangerPale:    '#fbe9e9',
  success:       '#3a7a4a',
  successPale:   '#e7f4ec',
  amber:         '#976415',
  amberPale:     '#fbefd6',
}

// ── GLOBAL CSS ─────────────────────────────────────────
const G = `
@import url('https://fonts.googleapis.com/css2?family=Noto+Serif:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500&family=Manrope:wght@300;400;500;600;700;800&family=Parisienne&display=swap');
:root{
  --shadow-sm:0 1px 2px rgba(70,45,15,.05),0 2px 6px rgba(70,45,15,.05);
  --shadow-md:0 2px 6px rgba(70,45,15,.05),0 10px 26px rgba(70,45,15,.08);
  --shadow-lg:0 8px 20px rgba(70,45,15,.08),0 24px 60px rgba(70,45,15,.12);
  --spring:cubic-bezier(.34,1.56,.64,1);
  --ease:cubic-bezier(.16,1,.3,1);
  --hairline:1px solid rgba(138,87,25,.10);
}
*,*::before,*::after{margin:0;padding:0;box-sizing:border-box;}
html,body{font-family:'Manrope',sans-serif;background:${T.surface};color:${T.onSurface};min-height:100vh;-webkit-font-smoothing:antialiased;overflow-x:hidden;}
/* Toque com cara de app: sem flash cinza, sem atraso de 300ms, sem selecionar texto de botão */
html{-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%;}
button,a,[role="button"]{touch-action:manipulation;-webkit-user-select:none;user-select:none;}
body{padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px);}
/* Ambiente: leve luz dourada nos cantos, como iluminação de salão */
body::before{content:'';position:fixed;inset:0;z-index:-1;pointer-events:none;
  background:
    radial-gradient(120% 80% at 100% 0%,rgba(226,181,105,.18),transparent 55%),
    radial-gradient(110% 70% at 0% 100%,rgba(189,111,140,.10),transparent 55%);}
::selection{background:${T.primaryPale};color:${T.primaryDeep};}
::-webkit-scrollbar{width:7px;height:7px;}
::-webkit-scrollbar-track{background:transparent;}
::-webkit-scrollbar-thumb{background:${T.surfaceHigh};border-radius:6px;border:2px solid transparent;background-clip:padding-box;}
::-webkit-scrollbar-thumb:hover{background:${T.primaryLight};background-clip:padding-box;}
@keyframes fadeUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes scaleIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
@keyframes popIn{0%{opacity:0;transform:translateY(8px) scale(.9)}60%{transform:translateY(0) scale(1.03)}100%{opacity:1;transform:translateY(0) scale(1)}}
@keyframes shimmer{0%{background-position:-160% 0}100%{background-position:260% 0}}
@keyframes glowPulse{0%,100%{box-shadow:0 0 0 0 rgba(189,111,140,.45)}50%{box-shadow:0 0 0 6px rgba(189,111,140,0)}}
@keyframes floatY{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
.au{animation:fadeUp .5s var(--ease) both}
.au1{animation:fadeUp .5s .06s var(--ease) both}
.au2{animation:fadeUp .5s .12s var(--ease) both}
.au3{animation:fadeUp .5s .18s var(--ease) both}
.au4{animation:fadeUp .5s .24s var(--ease) both}

/* LAYOUT */
.sb{position:fixed;top:0;left:0;bottom:0;width:256px;background:rgba(255,253,248,.82);backdrop-filter:blur(20px) saturate(1.3);-webkit-backdrop-filter:blur(20px) saturate(1.3);border-right:var(--hairline);display:flex;flex-direction:column;z-index:200;transform:translateX(-256px);transition:transform .34s var(--ease);}
.sb.open{transform:translateX(0);box-shadow:12px 0 48px rgba(70,45,15,.14);}
@media(min-width:1000px){.sb{transform:translateX(0);}.ov{display:none!important;}.ml{margin-left:256px;}}
.ov{display:none;position:fixed;inset:0;background:rgba(36,29,19,.34);backdrop-filter:blur(3px);z-index:199;}
.ov.open{display:block;animation:fadeIn .2s ease;}
.ml{min-height:100vh;display:flex;flex-direction:column;}
.topbar{background:rgba(246,241,232,.72);backdrop-filter:blur(20px) saturate(1.4);-webkit-backdrop-filter:blur(20px) saturate(1.4);padding:0 28px;height:64px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:100;border-bottom:var(--hairline);}
.content{padding:32px 28px 72px;flex:1;}
@media(max-width:700px){.content{padding:20px 16px 56px;}}

/* CARDS — profundidade suave + fio, elevam ao passar o mouse */
.card{background:${T.surfaceWhite};border-radius:22px;overflow:hidden;margin-bottom:18px;border:var(--hairline);box-shadow:var(--shadow-md);transition:transform .3s var(--ease),box-shadow .3s var(--ease);}
.card:hover{box-shadow:var(--shadow-lg);}
.card-hd{padding:18px 22px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;}
.ch{font-family:'Noto Serif',serif;font-size:18px;font-weight:600;color:${T.onSurface};letter-spacing:-.2px;}

/* KPI GRID */
.kpi-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px;margin-bottom:20px;}
@media(min-width:580px){.kpi-grid{grid-template-columns:repeat(4,1fr);}}
.kpi{position:relative;background:${T.surfaceWhite};border-radius:20px;padding:20px 18px;border:var(--hairline);box-shadow:var(--shadow-sm);overflow:hidden;transition:transform .28s var(--spring),box-shadow .28s var(--ease);}
.kpi::after{content:'';position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,${T.primary},${T.primaryLight},${T.accent});opacity:.9;}
.kpi:hover{transform:translateY(-4px);box-shadow:var(--shadow-lg);}
.kpi-v{font-family:'Noto Serif',serif;font-size:27px;font-weight:700;color:${T.onSurface};line-height:1;margin-bottom:5px;letter-spacing:-.5px;animation:popIn .5s var(--ease) both;}
.kpi-l{font-size:9px;font-weight:700;letter-spacing:2.5px;text-transform:uppercase;color:${T.onSurfaceLow};}
.kpi-delta{font-size:11px;font-weight:600;margin-top:6px;}
.kpi-bar{height:4px;border-radius:4px;background:${T.surfaceMed};margin-top:10px;overflow:hidden;}
.kpi-bar-fill{height:100%;border-radius:4px;background:linear-gradient(90deg,${T.primary},${T.primaryLight} 45%,#fff6e2 50%,${T.primaryLight} 55%,${T.primary});background-size:220% 100%;animation:shimmer 3.2s linear infinite;}

/* BUTTONS */
.btn:disabled{opacity:.6;cursor:wait;transform:none!important;filter:none!important;}
.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:11px 20px;border:none;border-radius:11px;font-family:'Manrope',sans-serif;font-size:12px;font-weight:600;cursor:pointer;transition:transform .18s var(--spring),box-shadow .18s var(--ease),background .18s,filter .18s;white-space:nowrap;overflow:hidden;}
.btn:active{transform:scale(.96);}
.btn-primary{background:linear-gradient(135deg,${T.primaryDeep},${T.primary} 45%,${T.primaryLight});color:#fff;box-shadow:0 4px 16px rgba(138,87,25,.30);}
.btn-primary::after{content:'';position:absolute;top:0;left:-120%;width:60%;height:100%;background:linear-gradient(105deg,transparent,rgba(255,255,255,.45),transparent);transform:skewX(-18deg);transition:left .5s var(--ease);}
.btn-primary:hover{transform:translateY(-1px);box-shadow:0 8px 26px rgba(138,87,25,.40);}
.btn-primary:hover::after{left:140%;}
.btn-ghost{background:transparent;color:${T.primary};font-weight:600;}
.btn-ghost:hover{background:${T.primaryPale};}
.btn-danger{background:transparent;color:${T.danger};font-weight:600;}
.btn-danger:hover{background:${T.dangerPale};}
.btn-success{background:transparent;color:${T.success};font-weight:600;}
.btn-success:hover{background:${T.successPale};}
.btn-sm{padding:7px 14px;font-size:11px;border-radius:9px;}

/* INPUTS */
.inp,.sel{width:100%;padding:13px 16px;background:${T.surfaceLow};border:1px solid transparent;border-radius:12px;font-family:'Manrope',sans-serif;font-size:14px;color:${T.onSurface};outline:none;transition:background .18s,box-shadow .18s,border-color .18s;appearance:none;-webkit-appearance:none;box-sizing:border-box;}
.inp:focus,.sel:focus{background:${T.surfaceWhite};border-color:${T.primaryLight};box-shadow:0 0 0 3px rgba(226,181,105,.28);}
.inp:disabled{opacity:.55;cursor:not-allowed;}
.lbl{display:block;font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${T.primary};margin-bottom:8px;margin-top:18px;}

/* ALERT */
.alert{padding:13px 16px;border-radius:12px;font-size:13px;margin-top:10px;line-height:1.6;}
.alert-danger{background:${T.dangerPale};color:${T.danger};}
.alert-success{background:${T.successPale};color:${T.success};}
.alert-amber{background:${T.amberPale};color:${T.amber};}
.alert-info{background:${T.primaryPale};color:${T.primary};}

/* BADGE */
.bdg{display:inline-flex;align-items:center;gap:4px;padding:3px 10px;border-radius:20px;font-size:10px;font-weight:700;letter-spacing:.5px;white-space:nowrap;}
.bdg-hair{background:${T.hairGreenPale};color:${T.hairGreen};}
.bdg-nail{background:${T.nailMauvePale};color:${T.nailMauve};}

/* AGENDA CARDS */
.ag-card{display:flex;align-items:center;gap:14px;padding:14px 18px;border-radius:16px;background:${T.surfaceLow};margin-bottom:8px;border:1px solid transparent;transition:transform .2s var(--ease),background .18s,box-shadow .2s var(--ease);}
.ag-card:hover{background:${T.surfaceWhite};transform:translateX(3px);box-shadow:var(--shadow-md);border-color:rgba(138,87,25,.10);}
.ag-card.done{background:${T.successPale};}
.tp{min-width:54px;height:54px;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;flex-shrink:0;}

/* GRADE */
.grade-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;}
.grade{border-collapse:collapse;min-width:380px;width:100%;}
.grade th{padding:12px 8px;text-align:center;background:${T.surfaceLow};font-size:11px;font-weight:700;letter-spacing:.5px;color:${T.onSurfaceMed};}
.grade th.tc{background:${T.surfaceMed};color:${T.primary};min-width:60px;font-family:'Noto Serif',serif;}
.grade td{padding:1px 2px;vertical-align:top;min-width:120px;height:36px;position:relative;}
.grade td.tc{background:${T.surfaceLow};padding:7px 10px;font-size:11px;font-weight:600;color:${T.primary};text-align:center;font-family:'Noto Serif',serif;}
.grade td.grey{background:${T.surfaceLow};opacity:.5;}
.grade td.free{cursor:pointer;transition:background .15s;}
.grade td.free:hover{background:${T.primaryPale};}
.cell{border-radius:8px;padding:5px 22px 5px 8px;height:100%;min-height:32px;position:relative;}
.cell-del{position:absolute;top:3px;right:3px;background:rgba(36,29,19,.10);border:none;border-radius:6px;width:20px;height:20px;cursor:pointer;font-size:10px;display:flex;align-items:center;justify-content:center;transition:background .15s;}
.cell-del:hover{background:rgba(179,56,58,.2);}
.cell-cont{height:100%;min-height:30px;position:relative;}

/* PROF / SRV GRIDS */
.prof-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(175px,1fr));gap:14px;padding:18px;}
.srv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:12px;padding:18px;}
.pcard{background:${T.surfaceLow};border-radius:18px;padding:20px 16px;text-align:center;border:1px solid transparent;transition:transform .28s var(--spring),background .18s,box-shadow .28s var(--ease),border-color .18s;}
.pcard:hover{background:${T.surfaceWhite};transform:translateY(-4px);box-shadow:var(--shadow-lg);border-color:rgba(138,87,25,.12);}
.pav{width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,${T.primaryLight},${T.primary});display:flex;align-items:center;justify-content:center;font-family:'Noto Serif',serif;font-size:22px;font-weight:700;color:white;margin:0 auto 12px;box-shadow:0 6px 18px rgba(138,87,25,.28);}
.pcard:hover .pav{animation:floatY 2.4s var(--ease) infinite;}
.scard{background:${T.surfaceLow};border-radius:14px;padding:16px;border:1px solid transparent;transition:transform .24s var(--ease),background .18s,box-shadow .24s var(--ease),border-color .18s;}
.scard:hover{background:${T.surfaceWhite};transform:translateY(-3px);box-shadow:var(--shadow-md);border-color:rgba(138,87,25,.10);}

/* TABLE */
.tbl{width:100%;border-collapse:collapse;}
.tbl th{padding:10px 18px;text-align:left;font-size:9px;font-weight:700;letter-spacing:2.5px;text-transform:uppercase;color:${T.onSurfaceLow};}
.tbl td{padding:13px 18px;font-size:13px;border-top:1px solid ${T.surfaceLow};}
.tbl tr{transition:background .15s;}
.tbl tr:hover td{background:${T.surfaceLow};}

/* SEARCH */
.srch-wrap{position:relative;margin-bottom:18px;}
.srch-ic{position:absolute;left:14px;top:50%;transform:translateY(-50%);font-size:14px;color:${T.onSurfaceLow};}
.srch{width:100%;padding:12px 14px 12px 40px;background:${T.surfaceLow};border:1px solid transparent;border-radius:12px;font-family:'Manrope';font-size:14px;color:${T.onSurface};outline:none;box-sizing:border-box;transition:background .18s,box-shadow .18s,border-color .18s;}
.srch:focus{background:${T.surfaceWhite};border-color:${T.primaryLight};box-shadow:0 0 0 3px rgba(226,181,105,.24);}

/* MODAL */
.moverlay{position:fixed;inset:0;background:rgba(36,29,19,.48);backdrop-filter:blur(5px);z-index:999;display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto;animation:fadeIn .2s ease;}
.modal{background:${T.surfaceWhite};border-radius:26px;width:100%;max-width:460px;max-height:92vh;overflow-y:auto;border:var(--hairline);box-shadow:0 40px 90px rgba(36,29,19,.28);animation:scaleIn .28s var(--spring);}
.modal-hd{padding:20px 24px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;background:${T.surfaceWhite};z-index:1;border-radius:26px 26px 0 0;}
.modal-title{font-family:'Noto Serif',serif;font-size:20px;font-weight:600;color:${T.onSurface};letter-spacing:-.2px;}
.modal-close{width:32px;height:32px;border-radius:50%;border:none;background:${T.surfaceLow};color:${T.onSurfaceMed};cursor:pointer;font-size:18px;display:flex;align-items:center;justify-content:center;transition:background .15s,transform .15s var(--spring);}
.modal-close:hover{background:${T.surfaceMed};transform:rotate(90deg);}
.modal-body{padding:4px 24px 24px;}

/* TOAST */
.toast{position:fixed;bottom:28px;left:50%;transform:translateX(-50%);padding:13px 26px;border-radius:14px;font-size:13px;font-weight:600;z-index:9999;color:white;box-shadow:0 12px 40px rgba(36,29,19,.28);animation:popIn .4s var(--spring);white-space:nowrap;}

/* TABS */
.tabs{display:flex;overflow-x:auto;-webkit-overflow-scrolling:touch;gap:2px;padding:0 18px;background:transparent;}
.tab{flex-shrink:0;padding:13px 12px;background:none;border:none;border-bottom:2px solid transparent;font-family:'Manrope';font-size:11px;font-weight:600;color:${T.onSurfaceLow};cursor:pointer;display:flex;align-items:center;gap:4px;transition:color .18s,border-color .25s var(--ease);margin-bottom:-1px;white-space:nowrap;}
.tab.active{color:${T.primary};border-bottom-color:${T.primary};}
.tab:hover:not(.active){color:${T.onSurfaceMed};}

/* FIN GRID */
.fin-grid{display:grid;grid-template-columns:1fr;gap:16px;}
@media(min-width:700px){.fin-grid{grid-template-columns:1fr 1fr;}}

/* CHART BAR */
.bar-chart{display:flex;align-items:flex-end;gap:6px;height:80px;margin-top:12px;}
.bar-item{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;}
.bar-fill{width:100%;border-radius:5px 5px 0 0;background:linear-gradient(180deg,${T.primaryLight},${T.primary});min-height:4px;transition:height .5s var(--ease);}
.bar-item:hover .bar-fill{background:linear-gradient(180deg,${T.accent},${T.primary});}
.bar-lbl{font-size:9px;color:${T.onSurfaceLow};font-weight:600;}

@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;}
}
`

// ── UI ATOMS ───────────────────────────────────────────
function Modal({title,onClose,children}){
  return(
    <div className="moverlay" onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div className="modal">
        <div className="modal-hd">
          <div className="modal-title">{title}</div>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}
const Lbl = ({c})=><label className="lbl">{c}</label>
const Inp = ({v,set,type='text',ph,dis})=><input type={type} value={v??''} onChange={e=>set&&set(e.target.value)} placeholder={ph} disabled={dis} className="inp"/>
const Sel = ({v,set,children})=><select value={v??''} onChange={e=>set&&set(e.target.value)} className="sel">{children}</select>
const Alert = ({type,c})=><div className={`alert alert-${type}`}>{c}</div>
const Badge = ({tipo})=>
  tipo==='manicure'?<span className="bdg bdg-nail">💅 Manicure</span>:
  tipo==='sobrancelha'?<span className="bdg" style={{background:'#f8e8f0',color:'#880e4f'}}>🪡 Sobrancelha</span>:
  <span className="bdg bdg-hair">✂️ Cabelereiro</span>

// ══════════════════════════════════════════════════════
// LOGIN
// ══════════════════════════════════════════════════════
function Login({onLogin,salonName='Morgane Faoli Nail Style'}){
  const [u,setU]=useState('')
  const [p,setP]=useState('')
  const [showP,setShowP]=useState(false)
  const [err,setErr]=useState('')
  const [ld,setLd]=useState(false)

  async function go(){
    if(!u.trim()){setErr('Informe seu usuário');return}
    if(!p){setErr('Informe sua senha');return}
    setLd(true);setErr('')
    try{
      const res=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:u.trim(),senha:p})})
      const json=await res.json()
      setLd(false)
      if(!json.ok){setErr(json.erro||'Usuário ou senha incorretos');return}
      onLogin(json)
    }catch(e){setLd(false);setErr('Erro de conexão. Tente novamente.')}
  }

  return(
    <>
      <style>{G}</style>
      <style>{`
        body{background:
          radial-gradient(120% 90% at 100% 0%,rgba(226,181,105,.22),transparent 55%),
          radial-gradient(110% 80% at 0% 100%,rgba(189,111,140,.16),transparent 55%),
          linear-gradient(160deg,#2b2013 0%,#1a130b 55%,#120d07 100%)!important;}
        .lw{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;}
        .lc{position:relative;background:rgba(255,253,248,.97);border:1px solid rgba(226,181,105,.35);
          border-radius:28px;width:100%;max-width:420px;padding:36px 36px 32px;overflow:hidden;
          box-shadow:0 40px 90px rgba(0,0,0,.5),0 2px 0 rgba(255,255,255,.6) inset;
          animation:scaleIn .5s cubic-bezier(.34,1.56,.64,1);}
        .lc::before{content:'';position:absolute;top:0;left:0;right:0;height:4px;
          background:linear-gradient(90deg,#8a5719,#e2b569,#fff3d6,#e2b569,#bd6f8c);
          background-size:220% 100%;animation:shimmer 4s linear infinite;}
        .l-logo{width:150px;height:150px;object-fit:cover;border-radius:18px;display:block;margin:6px auto 0;
          box-shadow:0 12px 30px rgba(0,0,0,.22);border:3px solid #fff;}
        .l-eyebrow{text-align:center;font-size:10px;font-weight:800;letter-spacing:5px;
          text-transform:uppercase;color:#a9793a;margin-top:18px;}
        .l-title{font-family:'Noto Serif',serif;font-size:30px;font-weight:600;color:#241d13;
          text-align:center;margin:4px 0 6px;letter-spacing:-.6px;}
        .l-sub{font-size:13px;color:#8a7a63;text-align:center;margin-bottom:26px;line-height:1.5;}
        .l-lbl{font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#8a5719;margin-bottom:7px;display:block;}
        .l-inp{width:100%;border:none;border-bottom:1.5px solid #e3d8c4;padding:11px 2px;
          font-family:'Manrope',sans-serif;font-size:15px;color:#241d13;outline:none;
          background:transparent;transition:border-color .25s,box-shadow .25s;box-sizing:border-box;}
        .l-inp:focus{border-bottom-color:#e2b569;box-shadow:0 2px 0 -1px #e2b569;}
        .l-inp-wrap{position:relative;margin-bottom:22px;}
        .l-eye{position:absolute;right:0;top:50%;transform:translateY(-50%);
          background:none;border:none;cursor:pointer;color:#b8a888;font-size:16px;padding:4px;}
        .l-btn{position:relative;width:100%;padding:16px;margin-top:10px;overflow:hidden;
          background:linear-gradient(135deg,#5c390e,#8a5719 45%,#e2b569);
          border:none;border-radius:14px;font-family:'Manrope',sans-serif;
          font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase;
          color:white;cursor:pointer;transition:transform .2s cubic-bezier(.34,1.56,.64,1),box-shadow .2s;
          box-shadow:0 8px 28px rgba(138,87,25,.45);}
        .l-btn::after{content:'';position:absolute;top:0;left:-120%;width:60%;height:100%;
          background:linear-gradient(105deg,transparent,rgba(255,255,255,.5),transparent);
          transform:skewX(-18deg);transition:left .6s cubic-bezier(.16,1,.3,1);}
        .l-btn:hover:not(:disabled){transform:translateY(-2px);box-shadow:0 12px 34px rgba(138,87,25,.55);}
        .l-btn:hover:not(:disabled)::after{left:150%;}
        .l-btn:active:not(:disabled){transform:scale(.98);}
        .l-btn:disabled{opacity:.65;cursor:not-allowed;}
        .l-forgot{text-align:center;margin-top:16px;font-size:13px;color:#a9793a;
          cursor:pointer;background:none;border:none;width:100%;transition:color .18s;}
        .l-forgot:hover{color:#8a5719;text-decoration:underline;}
        .l-ver{text-align:right;margin-top:16px;font-size:11px;color:#cbbfa8;}
      `}</style>
      <div className="lw">
        <div className="lc">
          <div style={{textAlign:'center'}}>
            <img src="data:image/jpeg;base64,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ha2xJDJnOIuOjSddl1ERcb5lnYIgIiIK/Ep6imo5J6WkkrJoxdtPG9rHSegc4hoNidyNlyzqbE+JOJ8Gr38Pz4O3C3vklrKqSEzTMdG5nIaInuu0lwccxA8gtc6jubIgxZfbdeSHLrqs0QUPA+F1WDcM01FWxiOdkk7nNDg7R0z3DUabOCvkRBz/AB9g8uN8E47hlJTsnqKuhlgjjeQA9zmkAEnQa9TsrqmbkaIw0BrQAAAAB+S3IgLi6mTGsD4yxavp+HK7FKStpqVjJKWopmZXR8zMHCWRh++NRddolroIGHVlVWUsc9RRTUMj9TTzPjc9mp0JY5zegOhO/fRTnGzSe2q9RBwnDtbj3D1PUYdJwjilW34+rmbUQVdJy3xyVD3tdZ8zXDyuFwRe67eEucLuYWEgGx3C2WRAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQEREBERAREQf/Z" alt="Salão de beleza"
              className="l-logo"/>
          </div>
          <div className="l-eyebrow">{salonName}</div>
          <div className="l-title">Seja bem-vinda</div>
          <div className="l-sub">Entre com suas credenciais para acessar a agenda.</div>
          <div>
            <label className="l-lbl">Nome ou telefone</label>
            <div className="l-inp-wrap">
              <input value={u} onChange={e=>{setU(e.target.value);setErr('')}}
                placeholder="Seu nome ou telefone"
                className="l-inp" autoComplete="username"/>
            </div>
            <label className="l-lbl">Senha</label>
            <div className="l-inp-wrap">
              <input type={showP?'text':'password'} value={p}
                onChange={e=>{setP(e.target.value);setErr('')}}
                onKeyDown={e=>e.key==='Enter'&&go()}
                className="l-inp" autoComplete="current-password"/>
              <button className="l-eye" onClick={()=>setShowP(v=>!v)}>
                {showP?'🙈':'👁'}
              </button>
            </div>
            {err&&<Alert type="danger" c={err}/>}
            <button onClick={go} disabled={ld} className="l-btn">
              {ld?'Verificando…':'Entrar'}
            </button>
            <button className="l-forgot" onClick={()=>alert('Entre em contato com o administrador para redefinir sua senha.')}>
              Esqueceu sua senha?
            </button>
            <div className="l-ver">{VERSION}</div>
          </div>
        </div>
      </div>
    </>
  )
}

// ══════════════════════════════════════════════════════
// ADMIN PANEL
// ══════════════════════════════════════════════════════
function Admin({onLogout,onMesa,salonName='Morgane Faoli Nail Style',adminName='Administrador'}){
  const [tab,setTab]=useState('dashboard')
  const [sb,setSb]=useState(false)
  const [agDate,setAgDate]=useState(todayStr())
  const [q,setQ]=useState('')
  const [toast,setToast]=useState(null)
  const [modal,setModal]=useState(null)
  const [form,setForm]=useState({})
  const [ferr,setFerr]=useState('')
  // Trava de salvamento: enquanto um salvamento está em andamento, outro toque
  // é ignorado (um toque duplo no "Salvar" gravava o agendamento duas vezes).
  const travaRef=useRef(false)
  const [salvando,setSalvando]=useState(false)
  const umaVez=fn=>async(...args)=>{
    if(travaRef.current)return
    travaRef.current=true;setSalvando(true)
    try{return await fn(...args)}finally{travaRef.current=false;setSalvando(false)}
  }
  const [ld,setLd]=useState(false)
  const [ags,setAgs]=useState([])
  const [clients,setClients]=useState([])
  const [profs,setProfs]=useState([])
  const [srvs,setSrvs]=useState([])
  const [cats,setCats]=useState([])
  const [blocks,setBlocks]=useState([])
  const [retPeriod,setRetPeriod]=useState(30)
  const [periodoIni,setPeriodoIni]=useState(()=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth(),1).toISOString().slice(0,10)})
  const [periodoFim,setPeriodoFim]=useState(()=>todayISO())

  // um aviso novo reinicia o tempo (antes, o cronômetro do aviso anterior apagava o novo antes da hora)
  const toastTimer=useRef(null)
  const toast2=(m,ok=true)=>{clearTimeout(toastTimer.current);setToast({m,ok});toastTimer.current=setTimeout(()=>setToast(null),3200)}
  const F=k=>v=>setForm(f=>({...f,[k]:v}))
  const closeM=()=>{setModal(null);setFerr('')}
  const openM=(t,d={})=>{setForm({...d});setModal(t);setFerr('')}

  const load=useCallback(async()=>{
    setLd(true)
    const[r1,r2,r3,r4,r5,r6]=await Promise.all([
      supabase.from('salon_bookings').select('*').order('booking_date').order('start_time'),
      supabase.from('salon_clients').select('*').order('full_name'),
      supabase.from('salon_professionals').select('*').eq('active',true).order('full_name'),
      supabase.from('services').select('*,service_categories(name)').eq('active',true).order('name'),
      supabase.from('service_categories').select('*').order('name'),
      supabase.from('salon_blocks').select('*').order('block_date').order('start_time'),
      carregarFuncionamento(),
    ])
    setAgs(r1.data||[]);setClients(r2.data||[]);setProfs(r3.data||[]);setSrvs(r4.data||[]);setCats(r5.data||[]);setBlocks(r6.data||[])
    setLd(false)
  },[])

  useEffect(()=>{load()},[load])

  // compatible services
  const srvsFor=nom=>{const p=profs.find(x=>x.full_name===nom);if(!p||!p.tipo)return[];return srvs.filter(s=>s.tipo===p.tipo)}
  // extrai nome limpo sem duração do texto do option
  const cleanSrvName=v=>v.replace(/\s*\(\d+min\)\s*$/,'').trim()

  // ── FUNÇÃO CENTRAL DE SLOTS LIVRES ─────────────────────
  // Regra única aplicada para Admin, Profissional e Cliente
  // manicure/sobrancelha: 0 sobreposição tolerada
  // cabelereiro: até 2 simultâneos
  const MAX_SIM={cabelereiro:2,manicure:1,sobrancelha:1}

  function calcSlotsLivres({nomProf, dmy, srvName, excludeId=null, allBookings, bloqueios=[], profsData, srvsData}){
    const p=profsData.find(x=>x.full_name===nomProf)
    if(!p||!dmy||!srvName)return[]
    // bloqueia se o salão estiver fechado neste dia
    if(!isDiaAberto(dmy))return[]
    const salonSlots=getSalonSlots(dmy)
    const hi=(p.schedule_start||'08:00').slice(0,5)
    const hf=(p.schedule_end||'18:00').slice(0,5)
    const maxSim=MAX_SIM[p.tipo||'manicure']||1
    const srvNow=srvsData.find(x=>x.name===srvName)
    const durNow=Number(srvNow?.duration_min)||30
    // pega TODOS os agendamentos ativos do profissional neste dia (inclui pending)
    const taken=allBookings
      .filter(a=>{
        const aDmy=isoToDmy(a.booking_date)
        const aTime=(a.start_time||'').slice(0,5)
        return a.professional_name===nomProf
          && aDmy===dmy
          && a.status!=='cancelled'
          && a.id!==excludeId
      })
      .map(a=>{
        const s=srvsData.find(x=>x.name===a.service_name)
        const dur=Number(a.duration_min)||Number(s?.duration_min)||30
        return{ini:toMin((a.start_time||'').slice(0,5)),fim:toMin((a.start_time||'').slice(0,5))+dur}
      })
    const dateISO=dmyToISO(dmy)
    return SLOTS.filter(h=>{
      if(h<hi||h>=hf)return false
      // respeita horário de funcionamento do salão
      if(!salonSlots.includes(h))return false
      if(!isFuture(dmy,h))return false
      const ini=toMin(h),fim=ini+durNow
      if(fim>toMin(hf))return false
      // verifica sobreposição considerando TODA a duração do novo serviço
      const overlapping=taken.filter(t=>ini<t.fim&&fim>t.ini).length
      if(overlapping>=maxSim)return false
      // verifica bloqueios
      const bloqueado=bloqueios.some(b=>{
        if(b.professional_name!==nomProf||b.block_date!==dateISO)return false
        const bIni=toMin((b.start_time||'').slice(0,5))
        const bFim=toMin((b.end_time||'').slice(0,5))
        return ini<bFim&&fim>bIni
      })
      if(bloqueado)return false
      return true
    })
  }

  const freeSlotsFor=(nom,dmy)=>calcSlotsLivres({
    nomProf:nom, dmy, srvName:form.service_name,
    excludeId:form.id||null,
    allBookings:ags, bloqueios:blocks,
    profsData:profs, srvsData:srvs
  })


  // normalize booking rows
  const agRows=ags.map(a=>({
    id:a.id, dmy:isoToDmy(a.booking_date), time:(a.start_time||'').slice(0,5),
    cliName:a.client_name||'', srvName:a.service_name||'', profName:a.professional_name||'',
    status:a.status, price:Number(a.service_price)||Number(a.price_charged)||0,
    paid:Number(a.price_charged)||0, durMin:Number(a.duration_min)||30,
    refPhoto:a.reference_photo||null,
    comPct:Number(a.commission_pct)||0, comVal:Number(a.commission_value)||0,
  }))

  // ── SOLICITAÇÕES (status='pending') ─────────────────
  const solicitacoes=agRows.filter(a=>a.status==='pending')
  const pendCount=solicitacoes.length

  // ── CANCELAMENTOS RECENTES (aviso pro admin) ────────
  const _horasDesde=ts=>ts?(Date.now()-new Date(ts).getTime())/3600000:99999
  const cancelamentos=ags
    .filter(a=>a.status==='cancelled'&&a.cancelled_at&&_horasDesde(a.cancelled_at)<=168)
    .map(a=>({
      id:a.id, cliName:a.client_name||'', srvName:a.service_name||'', profName:a.professional_name||'',
      dmy:isoToDmy(a.booking_date), time:(a.start_time||'').slice(0,5), cancelledAt:a.cancelled_at,
    }))
    .sort((a,b)=>new Date(b.cancelledAt)-new Date(a.cancelledAt))
  const cancelCount=cancelamentos.filter(a=>_horasDesde(a.cancelledAt)<=48).length

  async function aprovarSol(id){
    const{error}=await supabase.from('salon_bookings').update({status:'scheduled'}).eq('id',id)
    if(error){toast2(error.message,false);load();return}
    toast2('Agendamento aprovado! ✓');load()
  }
  async function recusarSol(id){
    if(!window.confirm('Recusar esta solicitação?'))return
    await supabase.from('salon_bookings').update({status:'cancelled',cancelled_at:new Date().toISOString()}).eq('id',id)
    toast2('Solicitação recusada.');load()
  }

  // ── RETENÇÃO ─────────────────────────────────────────
  const hoje=new Date()
  const retClientes=clients.map(c=>{
    const ult=c.last_visit?new Date(c.last_visit):null
    const diasSemVisita=ult?Math.floor((hoje-ult)/(1000*60*60*24)):999
    return{...c,diasSemVisita,ultVisitaDmy:c.last_visit?isoToDmy(c.last_visit):'Nunca'}
  })
  const semRetorno=retClientes.filter(c=>c.diasSemVisita>=retPeriod).sort((a,b)=>b.diasSemVisita-a.diasSemVisita)
  const maisFrequentes=retClientes.filter(c=>(c.visits||0)>0).sort((a,b)=>(b.visits||0)-(a.visits||0)).slice(0,10)

  const today=todayStr()
  const agToday=agRows.filter(a=>a.dmy===today&&a.status!=='cancelled')
  const agDone=agRows.filter(a=>a.status==='completed')
  const agDay=agRows.filter(a=>a.dmy===agDate&&a.status!=='cancelled')

  // ── KPI CALCULATIONS ─────────────────────────────
  const fatToday=agToday.filter(a=>a.status==='completed').reduce((s,a)=>s+a.paid,0)
  const fatMonth=agDone.filter(a=>{const[,m,y]=a.dmy.split('/');const n=new Date();return+m-1===n.getMonth()&&+y===n.getFullYear()}).reduce((s,a)=>s+a.paid,0)
  const fatTotal=agDone.reduce((s,a)=>s+a.paid,0)
  const totalComissions=agDone.reduce((s,a)=>s+a.comVal,0)
  const netRevenue=fatTotal-totalComissions

  // occupancy rate — booked slots / total available slots today
  const totalSlotsToday=profs.reduce((s,p)=>{
    const hi=toMin((p.schedule_start||'08:00').slice(0,5)),hf=toMin((p.schedule_end||'18:00').slice(0,5))
    return s+Math.floor((hf-hi)/15)
  },0)
  const bookedMins=agToday.reduce((s,a)=>s+a.durMin,0)
  const occupancy=totalSlotsToday>0?Math.min(100,Math.round(bookedMins/15/totalSlotsToday*100)):0

  // avg ticket
  const avgTicket=agDone.length>0?(fatTotal/agDone.length):0

  // top services
  const srvCount=agDone.reduce((acc,a)=>{acc[a.srvName]=(acc[a.srvName]||0)+1;return acc},{})
  const topSrvs=Object.entries(srvCount).sort((a,b)=>b[1]-a[1]).slice(0,5)

  // monthly revenue for mini chart (last 6 months)
  const months=Array.from({length:6},(_,i)=>{const d=new Date();d.setMonth(d.getMonth()-5+i);return{m:d.getMonth(),y:d.getFullYear(),label:d.toLocaleString('pt-BR',{month:'short'})}})
  const monthlyRev=months.map(mo=>agDone.filter(a=>{const[,m,y]=a.dmy.split('/');return+m-1===mo.m&&+y===mo.y}).reduce((s,a)=>s+a.paid,0))
  const maxRev=Math.max(...monthlyRev,1)

  // top professionals
  const profRev=profs.map(p=>({name:p.full_name,rev:agDone.filter(a=>a.profName===p.full_name).reduce((s,a)=>s+a.paid,0),count:agDone.filter(a=>a.profName===p.full_name).length})).sort((a,b)=>b.rev-a.rev)

  // ── PERÍODO SELECIONÁVEL (dashboard) — filtra os resultados no intervalo De/Até ──
  const agPeriodo=agDone.filter(a=>{const iso=dmyToISO(a.dmy);return iso>=periodoIni&&iso<=periodoFim})
  const fatPeriodo=agPeriodo.reduce((s,a)=>s+a.paid,0)
  const comissoesPeriodo=agPeriodo.reduce((s,a)=>s+a.comVal,0)
  const receitaLiquidaPeriodo=fatPeriodo-comissoesPeriodo
  const ticketMedioPeriodo=agPeriodo.length>0?(fatPeriodo/agPeriodo.length):0
  const srvCountPeriodo=agPeriodo.reduce((acc,a)=>{acc[a.srvName]=(acc[a.srvName]||0)+1;return acc},{})
  const topSrvsPeriodo=Object.entries(srvCountPeriodo).sort((a,b)=>b[1]-a[1]).slice(0,5)
  const profRevPeriodo=profs.map(p=>({name:p.full_name,rev:agPeriodo.filter(a=>a.profName===p.full_name).reduce((s,a)=>s+a.paid,0),count:agPeriodo.filter(a=>a.profName===p.full_name).length})).sort((a,b)=>b.rev-a.rev)
  const periodoLabel=isoToDmy(periodoIni)+' – '+isoToDmy(periodoFim)
  const mesmoDia=periodoIni===periodoFim

  // retention approx: clients with 2+ visits
  const retentionClientsCount=clients.filter(c=>(c.visits||0)>=2).length
  const retentionRate=clients.length>0?Math.round(retentionClientsCount/clients.length*100):0

  // grade helpers
  const getCel=(h,nom)=>{
    return agDay.find(a=>{if(a.profName!==nom)return false;const ini=toMin(a.time),fim=ini+a.durMin;return toMin(h)>=ini&&toMin(h)<fim})
  }
  const isStart=(h,nom)=>agDay.some(a=>a.profName===nom&&a.time===h)

  // verifica se horário está bloqueado pelo profissional
  const isBlocked=(h,nom)=>{
    const dateISO=dmyToISO(agDate)
    return blocks.some(b=>{
      if(b.professional_name!==nom)return false
      if(b.block_date!==dateISO)return false
      const bIni=(b.start_time||'').slice(0,5)
      const bFim=(b.end_time||'').slice(0,5)
      return h>=bIni&&h<bFim
    })
  }

  // bloqueio que cobre este horário (para mostrar o motivo na grade)
  const blocoEm=(h,nom)=>{
    const dateISO=dmyToISO(agDate)
    return blocks.find(b=>b.professional_name===nom&&b.block_date===dateISO&&h>=(b.start_time||'').slice(0,5)&&h<(b.end_time||'').slice(0,5))
  }

  // ── FECHAR AGENDA ────────────────────────────────
  // Fecha um período (médico, folga, férias…). Cada dia vira uma linha em
  // salon_blocks — é assim que a grade, o portal da cliente e o totem já
  // leem os bloqueios. Linhas gravadas juntas saem com o mesmo created_at
  // e motivo, então aparecem (e são reabertas) como um fechamento só.
  const hojeISO=dmyToISO(todayStr())
  const isoLocal=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
  function diasDoPeriodo(deISO,ateISO){
    const out=[];if(!deISO||!ateISO||ateISO<deISO)return out
    const d=new Date(deISO+'T12:00:00'),f=new Date(ateISO+'T12:00:00')
    while(d<=f&&out.length<=92){out.push(isoLocal(d));d.setDate(d.getDate()+1)}
    return out
  }
  // vários dias: no 1º dia fecha a partir do horário inicial, no último até o final
  function linhasFechamento(fm){
    const dias=diasDoPeriodo(fm.de,fm.ate)
    return dias.map((iso,i)=>({
      professional_name:fm.prof,block_date:iso,
      start_time:(fm.diaTodo||i>0?'00:00':fm.hIni)+':00',
      end_time:(fm.diaTodo||i<dias.length-1?'23:59':fm.hFim)+':00',
      reason:(fm.motivo||'').trim()||null,
    }))
  }
  const fechamentoCompleto=fm=>!!(fm.prof&&fm.de&&fm.ate&&fm.ate>=fm.de&&(fm.diaTodo||(fm.hIni&&fm.hFim&&(fm.de!==fm.ate||fm.hFim>fm.hIni))))
  // horários já marcados dentro do período (continuam na agenda — ela decide se remarca)
  function conflitosFechamento(fm){
    if(!fechamentoCompleto(fm))return[]
    const linhas=linhasFechamento(fm)
    return ags.filter(a=>a.professional_name===fm.prof&&(a.status==='scheduled'||a.status==='pending')&&linhas.some(l=>{
      if(l.block_date!==a.booking_date)return false
      const ini=toMin((a.start_time||'').slice(0,5)),fim=ini+(Number(a.duration_min)||30)
      return ini<toMin(l.end_time.slice(0,5))&&fim>toMin(l.start_time.slice(0,5))
    })).sort((x,y)=>(x.booking_date+x.start_time).localeCompare(y.booking_date+y.start_time))
  }
  // junta as linhas de um mesmo fechamento e mostra só os que ainda não passaram
  const fechamentos=Object.values(blocks.reduce((acc,b)=>{
    const k=[b.professional_name,b.reason||'',b.created_at||b.id].join('|')
    ;(acc[k]=acc[k]||[]).push(b);return acc
  },{})).map(ls=>{
    ls.sort((x,y)=>(x.block_date+x.start_time).localeCompare(y.block_date+y.start_time))
    const pri=ls[0],ult=ls[ls.length-1]
    return{ids:ls.map(l=>l.id),prof:pri.professional_name,motivo:pri.reason||'',de:pri.block_date,ate:ult.block_date,
      hIni:(pri.start_time||'').slice(0,5),hFim:(ult.end_time||'').slice(0,5)}
  }).filter(f=>f.ate>=hojeISO).sort((x,y)=>(x.de+x.hIni).localeCompare(y.de+y.hIni))
  const ddmm=iso=>iso.slice(8,10)+'/'+iso.slice(5,7)
  const diaSem=iso=>{const t=new Date(iso+'T12:00:00').toLocaleDateString('pt-BR',{weekday:'short'}).replace('.','');return t.charAt(0).toUpperCase()+t.slice(1)}
  function descFechamento(f){
    const inteiro=f.hIni==='00:00'&&f.hFim==='23:59'
    if(f.de===f.ate)return `${diaSem(f.de)}, ${ddmm(f.de)} · ${inteiro?'dia inteiro':`das ${f.hIni} às ${f.hFim}`}`
    if(inteiro)return `${diaSem(f.de)}, ${ddmm(f.de)} a ${diaSem(f.ate)}, ${ddmm(f.ate)} · dias inteiros`
    return `De ${ddmm(f.de)}${f.hIni==='00:00'?'':' às '+f.hIni} até ${ddmm(f.ate)}${f.hFim==='23:59'?' (fim do dia)':' às '+f.hFim}`
  }
  function abrirFechamento(){
    const ag=dmyToISO(agDate),de=ag&&ag>=hojeISO?ag:hojeISO
    openM('fechar',{prof:profs.length===1?profs[0].full_name:'',de,ate:de,diaTodo:false,hIni:'',hFim:'',motivo:''})
  }
  async function salvarFechamento(){
    setFerr('')
    const fm=form
    if(!fm.prof){setFerr('Escolha a profissional.');return}
    if(!fm.de||!fm.ate){setFerr('Informe a data.');return}
    if(fm.ate<fm.de){setFerr('A data final está antes da inicial.');return}
    if(fm.ate<hojeISO){setFerr('Esse período já passou.');return}
    if(diasDoPeriodo(fm.de,fm.ate).length>90){setFerr('Feche no máximo 90 dias de cada vez.');return}
    if(!fm.diaTodo){
      if(!fm.hIni||!fm.hFim){setFerr('Informe das que horas até que horas — ou marque "Dia inteiro".');return}
      if(fm.de===fm.ate&&fm.hFim<=fm.hIni){setFerr('O horário final precisa ser depois do inicial.');return}
    }
    const{error}=await supabase.from('salon_blocks').insert(linhasFechamento(fm))
    if(error){setFerr('Não consegui fechar a agenda: '+error.message);return}
    closeM();toast2('Agenda fechada nesse período');load()
  }
  async function reabrirFechamento(f){
    if(!window.confirm(`Reabrir a agenda (${descFechamento(f)})?`))return
    const rs=await Promise.all(f.ids.map(id=>supabase.from('salon_blocks').delete().eq('id',id)))
    if(rs.some(r=>r.error))toast2('Não consegui reabrir tudo. Tente de novo.',false)
    else toast2('Agenda reaberta')
    load()
  }

  // ── CRUD ─────────────────────────────────────────
  async function saveAg(){
    setFerr('')
    if(!form.client_name||!form.service_name||!form.professional_name||!form.dmy||!form.time){setFerr('Preencha todos os campos');return}
    // bloqueia se o salão estiver fechado neste dia
    if(!isDiaAberto(form.dmy)){
      const[dd,mm,yyyy]=form.dmy.split('/')
      const dow=new Date(Number(yyyy),Number(mm)-1,Number(dd)).getDay()
      const nomeDia=['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'][dow]
      setFerr(`❌ O salão está fechado na ${nomeDia}. Verifique os horários em Funcionamento.`)
      return
    }
    if(form.time&&!isFuture(form.dmy,form.time)){setFerr('❌ Não é possível agendar em horário passado.');return}
    const p=profs.find(x=>x.full_name===form.professional_name)
    const s=srvs.find(x=>x.name===form.service_name)
    if(!p?.tipo){setFerr('Profissional sem classe definida — edite o cadastro');return}
    if(!s?.tipo){setFerr('Serviço sem classe definida — edite o cadastro');return}
    if(p.tipo!==s.tipo){setFerr(`❌ ${p.full_name} (${p.tipo}) não pode realizar "${s.name}" (${s.tipo})`);return}
    // valida sobreposição — regra inviolável
    const maxSim2=p.tipo==='cabelereiro'?2:1
    const dur2=Number(s.duration_min)||30
    const ini2=toMin(form.time),fim2=ini2+dur2
    const taken2=ags.filter(a=>
      a.professional_name===form.professional_name&&
      isoToDmy(a.booking_date)===form.dmy&&
      a.status!=='cancelled'&&
      a.id!==form.id
    ).map(a=>{
      const sv=srvs.find(x=>x.name===a.service_name)
      const d=Number(a.duration_min)||Number(sv?.duration_min)||30
      return{ini:toMin((a.start_time||'').slice(0,5)),fim:toMin((a.start_time||'').slice(0,5))+d}
    })
    const overlap2=taken2.filter(t=>ini2<t.fim&&fim2>t.ini).length
    if(overlap2>=maxSim2){
      setFerr(`❌ Conflito de horário — ${p.full_name} já tem ${overlap2} serviço(s) neste período. Máximo: ${maxSim2}`);return
    }
    const pl={client_name:form.client_name,service_name:form.service_name,professional_name:form.professional_name,booking_date:dmyToISO(form.dmy),start_time:form.time.length===5?form.time+':00':form.time,status:'scheduled',price_charged:s.price||0,service_price:s.price||0,duration_min:s.duration_min||30}
    // Validação de conflito por tipo de profissional
    const pSave=profs.find(x=>x.full_name===form.professional_name)
    const isCabSave=(pSave?.tipo||'cabelereiro')==='cabelereiro'
    if(!isCabSave){
      // Manicure: bloqueia sobreposição de horário
      const durSave=Number(s?.duration_min)||30
      const takenSave=agRows.filter(a=>a.profName===form.professional_name&&a.dmy===form.dmy&&a.status!=='cancelled'&&a.id!==form.id)
        .map(a=>{const sv=srvs.find(x=>x.name===a.srvName);const d=Number(a.durMin)||Number(sv?.duration_min)||30;return{ini:toMin(a.time),fim:toMin(a.time)+d}})
      const iniSave=toMin(form.time),fimSave=iniSave+durSave
      if(takenSave.some(t=>iniSave<t.fim&&fimSave>t.ini)){setFerr(`❌ ${form.professional_name} já tem agendamento neste horário`);return}
    } else {
      // Cabelereiro: apenas bloqueia horário exato duplicado
      const exactSave=agRows.filter(a=>a.profName===form.professional_name&&a.dmy===form.dmy&&a.status!=='cancelled'&&a.id!==form.id).map(a=>a.time)
      if(exactSave.includes(form.time)){setFerr(`❌ ${form.professional_name} já tem agendamento às ${form.time}`);return}
    }
    const{error}=form.id?await supabase.from('salon_bookings').update(pl).eq('id',form.id):await supabase.from('salon_bookings').insert(pl)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Agendamento salvo!');load()
  }

  async function delAg(id){
    const a=agRows.find(x=>x.id===id)
    if(a?.status==='completed'){toast2('Atendimentos finalizados não podem ser excluídos',false);return}
    if(!window.confirm('Cancelar este agendamento? O profissional será notificado.'))return
    // Marca como cancelado em vez de deletar — aparece nos avisos de cancelamento
    await supabase.from('salon_bookings').update({
      status:'cancelled',
      cancelled_at: new Date().toISOString(),
    }).eq('id',id)
    toast2('Agendamento cancelado!');load()
  }

  function editAg(a){
    // abre modal de edição com dados do agendamento
    openM('editAg',{
      id:a.id,
      client_name:a.cliName,
      service_name:a.srvName,
      professional_name:a.profName,
      dmy:a.dmy,
      time:a.time,
      status:a.status,
      profFix:false,
    })
  }

  // profissionais compatíveis com um serviço (mesma classe)
  const profsFor=srvName=>{
    const s=srvs.find(x=>x.name===srvName)
    if(!s||!s.tipo)return profs
    return profs.filter(p=>p.tipo===s.tipo)
  }

  async function saveEditAg(){
    setFerr('')
    if(!form.professional_name||!form.dmy||!form.time){setFerr('Preencha profissional, data e horário');return}
    const p=profs.find(x=>x.full_name===form.professional_name)
    const s=srvs.find(x=>x.name===form.service_name)
    if(p&&s&&p.tipo&&s.tipo&&p.tipo!==s.tipo){
      setFerr(`❌ ${p.full_name} (${p.tipo}) não pode realizar "${s.name}" (${s.tipo})`);return
    }
    // verifica conflito de horário para o novo profissional
    const dur=Number(s?.duration_min)||30
    const pNovo=profs.find(x=>x.full_name===form.professional_name)
    const isCab=(pNovo?.tipo||'cabelereiro')==='cabelereiro'
    if(!isCab){
      // Manicure: verifica sobreposição completa
      const ocupados=agRows
        .filter(a=>a.profName===form.professional_name&&a.dmy===form.dmy&&a.status!=='cancelled'&&a.id!==form.id)
        .map(a=>{const sv=srvs.find(x=>x.name===a.srvName);const d=Number(a.durMin)||Number(sv?.duration_min)||30;return{ini:toMin(a.time),fim:toMin(a.time)+d}})
      const ini=toMin(form.time),fim=ini+dur
      if(ocupados.some(t=>ini<t.fim&&fim>t.ini)){
        setFerr(`❌ ${form.professional_name} já tem agendamento neste horário`);return
      }
    } else {
      // Cabelereiro: verifica apenas horário exato
      const exactTaken=agRows.filter(a=>a.profName===form.professional_name&&a.dmy===form.dmy&&a.status!=='cancelled'&&a.id!==form.id).map(a=>a.time)
      if(exactTaken.includes(form.time)){
        setFerr(`❌ ${form.professional_name} já tem agendamento às ${form.time}`);return
      }
    }
    const{error}=await supabase.from('salon_bookings').update({
      professional_name:form.professional_name,
      booking_date:dmyToISO(form.dmy),
      start_time:form.time.length===5?form.time+':00':form.time,
    }).eq('id',form.id)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Agendamento atualizado!');load()
  }

  async function closeAg(){
    if(!form.paid_val){setFerr('Informe o valor cobrado');return}
    const p=profs.find(x=>x.full_name===form.profName)
    const pct=p?.commission_pct||0,val=Number(form.paid_val)
    const{error}=await supabase.from('salon_bookings').update({status:'completed',price_charged:val,payment_method:form.payment_method||'cash',commission_pct:pct,commission_value:Math.round(val*(pct/100)*100)/100,reference_photo:null}).eq('id',form.id)
    if(error){setFerr('Erro: '+error.message);return}
    const cl=clients.find(c=>c.full_name===form.cliName)
    if(cl) await supabase.from('salon_clients').update({visits:(cl.visits||0)+1,total_spent:(Number(cl.total_spent)||0)+val,last_visit:dmyToISO(form.dmy)}).eq('id',cl.id)
    closeM();toast2('Atendimento finalizado ✓');load()
  }

  // Editar o valor cobrado de um atendimento JÁ FINALIZADO (corrige rendimento)
  function editValorFinalizado(a){
    openM('editValor',{id:a.id,cliName:a.cliName,srvName:a.srvName,profName:a.profName,dmy:a.dmy,time:a.time,price:a.price,paid_val:a.paid,paid_old:a.paid})
  }
  async function saveValorFinalizado(){
    setFerr('')
    if(form.paid_val===''||form.paid_val==null||Number(form.paid_val)<0){setFerr('Informe o valor cobrado');return}
    const novo=Number(form.paid_val),antigo=Number(form.paid_old)||0
    const p=profs.find(x=>x.full_name===form.profName)
    const pct=p?.commission_pct||0
    const{error}=await supabase.from('salon_bookings').update({
      price_charged:novo,
      commission_pct:pct,
      commission_value:Math.round(novo*(pct/100)*100)/100,
    }).eq('id',form.id)
    if(error){setFerr('Erro: '+error.message);return}
    // ajusta o total gasto do cliente pela diferença (reflete no rendimento por cliente)
    const cl=clients.find(c=>c.full_name===form.cliName)
    if(cl){
      const novoTotal=Math.max(0,(Number(cl.total_spent)||0)+(novo-antigo))
      await supabase.from('salon_clients').update({total_spent:novoTotal}).eq('id',cl.id)
    }
    closeM();toast2('Valor atualizado ✓');load()
  }

  // Excluir DEFINITIVAMENTE um atendimento finalizado (abate do rendimento)
  async function delFinalizado(a){
    if(!window.confirm(`Excluir o atendimento de ${a.cliName} (${a.srvName} · ${a.time})?\n\nO valor de ${fmtCurrency(a.paid)} será abatido do rendimento. Esta ação não pode ser desfeita.`))return
    const cl=clients.find(c=>c.full_name===a.cliName)
    if(cl){
      await supabase.from('salon_clients').update({
        total_spent:Math.max(0,(Number(cl.total_spent)||0)-(a.paid||0)),
        visits:Math.max(0,(Number(cl.visits)||0)-1),
      }).eq('id',cl.id)
    }
    const{error}=await supabase.from('salon_bookings').delete().eq('id',a.id)
    if(error){toast2('Erro ao excluir: '+error.message,false);return}
    toast2('Atendimento excluído.');load()
  }

  // Registro de ENCAIXE / atendimento avulso — lança um atendimento que já
  // aconteceu, direto como concluído, sem as travas de horário/antecedência/conflito.
  async function saveEncaixe(){
    setFerr('')
    const nome=(form.client_name||'').trim()
    if(!nome||!form.service_name||!form.professional_name||!form.dmy){setFerr('Preencha cliente, profissional, serviço e data');return}
    if(!form.paid_val||Number(form.paid_val)<=0){setFerr('Informe o valor cobrado');return}
    const p=profs.find(x=>x.full_name===form.professional_name)
    const s=srvs.find(x=>x.name===form.service_name)
    const val=Number(form.paid_val)||0
    const pct=p?.commission_pct||0
    const hhmm=(form.time&&form.time.length>=4)?form.time:'12:00'
    const pl={
      client_name:nome, service_name:form.service_name, professional_name:form.professional_name,
      booking_date:dmyToISO(form.dmy), start_time:hhmm.length===5?hhmm+':00':hhmm,
      status:'completed', service_price:s?.price||val, price_charged:val,
      commission_pct:pct, commission_value:Math.round(val*(pct/100)*100)/100,
      payment_method:form.payment_method||'cash', duration_min:s?.duration_min||30,
    }
    const{error}=await supabase.from('salon_bookings').insert(pl)
    if(error){setFerr('Erro: '+error.message);return}
    // Se a cliente estiver cadastrada, soma no histórico (visitas / total gasto)
    const cl=clients.find(c=>(c.full_name||'').toLowerCase()===nome.toLowerCase())
    if(cl) await supabase.from('salon_clients').update({visits:(cl.visits||0)+1,total_spent:(Number(cl.total_spent)||0)+val,last_visit:dmyToISO(form.dmy)}).eq('id',cl.id)
    closeM();toast2('Encaixe registrado ✓');load()
  }

  async function saveCli(){
    if(!form.full_name){setFerr('Informe o nome');return}
    const pl={full_name:form.full_name.trim(),phone:form.phone||'',email:form.email||''}
    const{error}=form.id?await supabase.from('salon_clients').update(pl).eq('id',form.id):await supabase.from('salon_clients').insert(pl)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Cliente salvo!');load()
  }

  async function saveProf(){
    if(!form.full_name){setFerr('Informe o nome');return}
    if(!form.tipo){setFerr('Selecione a classe do profissional');return}
    const pl={full_name:form.full_name.trim(),phone:form.phone||'',specialty:form.specialty||'',tipo:form.tipo,commission_pct:Number(form.commission_pct)||40,schedule_start:form.schedule_start||'08:00',schedule_end:form.schedule_end||'18:00',active:true,senha:form.senha||'123456'}
    const{error}=form.id?await supabase.from('salon_professionals').update(pl).eq('id',form.id):await supabase.from('salon_professionals').insert(pl)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Profissional salvo!');load()
  }

  async function saveSrv(){
    if(!form.name){setFerr('Informe o nome');return}
    if(!form.tipo){setFerr('Selecione a classe do serviço');return}
    const cat=cats.find(c=>c.name===form.categoria)
    const pl={name:form.name.trim(),price:Number(form.price)||0,duration_min:Number(form.duration_min)||30,category_id:cat?.id||null,tipo:form.tipo,active:true}
    const{error}=form.id?await supabase.from('services').update(pl).eq('id',form.id):await supabase.from('services').insert(pl)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Serviço salvo!');load()
  }

  const cliFilt=clients.filter(c=>(c.full_name||'').toLowerCase().includes(q.toLowerCase())||(c.phone||'').includes(q))

  const navItems=[
    {id:'dashboard',label:'Dashboard',icon:'⬡'},
    {id:'agenda',label:'Agenda',icon:'◷'},
    {id:'solicitacoes',label:'Solicitações',icon:'🔔'},
    {id:'cancelamentos',label:'Cancelamentos',icon:'❌'},
    {id:'clientes',label:'Clientes',icon:'◉'},
    {id:'retencao',label:'Retenção',icon:'📊'},
    {id:'profissionais',label:'Profissionais',icon:'✦'},
    {id:'servicos',label:'Serviços',icon:'◈'},
    {id:'financeiro',label:'Financeiro',icon:'◎'},
    {id:'loja',label:'Loja de Joias',icon:'💎'},
    {id:'funcionamento',label:'Funcionamento',icon:'🕐'},
    {id:'portal',label:'Portal / Conteúdo',icon:'📣'},
    {id:'mesa',label:'Totem / Mesa',icon:'🖥'},
    {id:'joias',label:'Joias',icon:'💍'},
    {id:'minha_senha',label:'Minha Senha',icon:'🔑'},
  ]

  return(
    <>
      <style>{G}</style>
      <style>{`
        .sb-title{font-family:'Noto Serif',serif;font-size:24px;font-weight:700;color:${T.primary};letter-spacing:1px;}
        .sb-sub{font-size:9px;font-weight:600;letter-spacing:4px;text-transform:uppercase;color:${T.onSurfaceLow};margin-top:2px;}
        .nav-item{display:flex;align-items:center;gap:12px;padding:13px 20px;cursor:pointer;color:${T.onSurfaceLow};font-size:13px;font-weight:500;border-radius:10px;margin:2px 8px;transition:all .18s;}
        .nav-item:hover{background:${T.surfaceLow};color:${T.onSurfaceMed};}
        .nav-item.active{background:${T.primaryPale};color:${T.primary};font-weight:700;}
        .nav-icon{font-size:15px;width:20px;text-align:center;flex-shrink:0;}
        .topbar-title{font-family:'Noto Serif',serif;font-size:18px;font-weight:600;color:${T.onSurface};}
        .menu-btn{width:40px;height:40px;border-radius:10px;border:none;background:${T.surfaceLow};cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:17px;color:${T.onSurfaceMed};transition:background .15s;}
        .menu-btn:hover{background:${T.surfaceMed};}
        .fab{position:fixed;bottom:28px;right:28px;z-index:50;display:flex;align-items:center;gap:9px;padding:14px 22px;background:linear-gradient(135deg,${T.primary},${T.primaryLight});border:none;border-radius:14px;font-family:'Manrope';font-size:13px;font-weight:700;color:white;cursor:pointer;box-shadow:0 6px 32px rgba(119,90,25,.3),0 2px 8px rgba(119,90,25,.15);transition:all .2s;}
        .fab:hover{filter:brightness(1.08);transform:translateY(-2px);box-shadow:0 10px 40px rgba(119,90,25,.38);}
        @media(min-width:1000px){.fab{display:none;}}
        /* celular: a data por extenso não cabe ao lado do "Atualizar" e empurrava a tela para o lado */
        @media(max-width:640px){.tb-data{display:none;}.topbar{padding:0 16px;}}
      `}</style>

      <div className={`ov${sb?' open':''}`} onClick={()=>setSb(false)}/>

      {/* SIDEBAR */}
      <aside className={`sb${sb?' open':''}`} style={{borderRight:`1px solid ${T.surfaceLow}`}}>
        <div style={{padding:'28px 20px 20px',borderBottom:`1px solid ${T.surfaceLow}`}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
            <div>
              <div className="sb-title">{salonName}</div>
              <div className="sb-sub">Painel de Gestão</div>
            </div>
            <button onClick={()=>setSb(false)} style={{background:'none',border:'none',cursor:'pointer',color:T.onSurfaceLow,fontSize:18,padding:4}}>×</button>
          </div>
        </div>
        <nav style={{flex:1,padding:'12px 0',overflowY:'auto'}}>
          {navItems.map(n=>(
            <div key={n.id} className={`nav-item${tab===n.id?' active':''}`} onClick={()=>{setTab(n.id);setQ('');setSb(false)}}>
              <span className="nav-icon">{n.icon}</span>
              <span style={{flex:1}}>{n.label}</span>
              {n.id==='solicitacoes'&&pendCount>0&&(
                <span style={{background:'#b33a3a',color:'white',borderRadius:'50%',width:18,height:18,fontSize:10,fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>{pendCount}</span>
              )}
              {n.id==='cancelamentos'&&cancelCount>0&&(
                <span style={{background:'#b33a3a',color:'white',borderRadius:'50%',width:18,height:18,fontSize:10,fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>{cancelCount}</span>
              )}
            </div>
          ))}
        </nav>
        {/* NEW APPOINTMENT BUTTON in sidebar */}
        <div style={{padding:'16px 14px',borderTop:`1px solid ${T.surfaceLow}`}}>
          <button className="btn btn-primary" style={{width:'100%',justifyContent:'center',borderRadius:12,padding:'14px'}}
            onClick={()=>openM('ag',{client_name:'',service_name:'',professional_name:'',dmy:agDate,time:'',profFix:false})}>
            + New Appointment
          </button>
        </div>
        <div style={{padding:'14px 20px',borderTop:`1px solid ${T.surfaceLow}`,display:'flex',alignItems:'center',gap:10}}>
          <div style={{width:32,height:32,borderRadius:'50%',background:`linear-gradient(135deg,${T.primaryLight},${T.primary})`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:13,fontWeight:700,color:'white',flexShrink:0}}>{(adminName||'A').trim().charAt(0).toUpperCase()}</div>
          <div><div style={{fontSize:13,fontWeight:600,color:T.onSurface}}>{adminName}</div><div style={{fontSize:9,letterSpacing:2,color:T.onSurfaceLow,textTransform:'uppercase'}}>Administrador</div></div>
          <button onClick={onLogout} style={{marginLeft:'auto',background:'none',border:'none',cursor:'pointer',fontSize:11,color:T.onSurfaceLow,fontWeight:600}}>Sair</button>
        </div>
      </aside>

      {/* MAIN */}
      <div className="ml">
        <div className="topbar">
          <div style={{display:'flex',alignItems:'center',gap:12}}>
            <button className="menu-btn" onClick={()=>setSb(v=>!v)}>☰</button>
            <span className="topbar-title">{navItems.find(n=>n.id===tab)?.label}</span>
          </div>
          <div style={{display:'flex',alignItems:'center',gap:10}}>
            <div className="tb-data" style={{padding:'6px 14px',background:T.surfaceLow,borderRadius:20,fontSize:11,fontWeight:600,color:T.onSurfaceMed,whiteSpace:'nowrap'}}>
              {new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'long'})}
            </div>
            <button onClick={()=>load()} className="btn btn-ghost" style={{fontSize:16,padding:'8px 14px'}} title="Atualizar dados">↻ Atualizar</button>
          </div>
        </div>

        <div className="content">
          {ld&&<div style={{textAlign:'center',padding:64,color:T.onSurfaceLow,fontSize:13}}>Carregando…</div>}
          {!ld&&(<>

          {/* ══ DASHBOARD ══ */}
          {tab==='dashboard'&&(<>
            {/* Headline + seletor de período */}
            <div className="au" style={{marginBottom:28,display:'flex',flexWrap:'wrap',gap:18,alignItems:'flex-end',justifyContent:'space-between'}}>
              <div>
                <div style={{fontSize:10,fontWeight:700,letterSpacing:4,textTransform:'uppercase',color:T.onSurfaceLow,marginBottom:6}}>Visão Geral</div>
                <div style={{fontFamily:'Noto Serif,serif',fontSize:32,fontWeight:700,color:T.onSurface,lineHeight:1.15}}>Painel de Controle</div>
                <div style={{fontSize:13,color:T.onSurfaceLow,marginTop:6}}>{new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</div>
              </div>
              <div style={{display:'flex',gap:10,alignItems:'flex-end',flexWrap:'wrap'}}>
                <div>
                  <label style={{display:'block',fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T.onSurfaceLow,marginBottom:4}}>De</label>
                  <input type="date" value={periodoIni} max={periodoFim} onChange={e=>e.target.value&&setPeriodoIni(e.target.value)} className="inp" style={{padding:'9px 12px',fontSize:13,width:'auto'}}/>
                </div>
                <div>
                  <label style={{display:'block',fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T.onSurfaceLow,marginBottom:4}}>Até</label>
                  <input type="date" value={periodoFim} min={periodoIni} max={todayISO()} onChange={e=>e.target.value&&setPeriodoFim(e.target.value)} className="inp" style={{padding:'9px 12px',fontSize:13,width:'auto'}}/>
                </div>
                <div style={{display:'flex',gap:6,paddingBottom:1}}>
                  <button className="btn btn-ghost btn-sm" onClick={()=>{setPeriodoIni(todayISO());setPeriodoFim(todayISO())}}>Hoje</button>
                  <button className="btn btn-ghost btn-sm" onClick={()=>{const d=new Date();setPeriodoIni(new Date(d.getFullYear(),d.getMonth(),1).toISOString().slice(0,10));setPeriodoFim(todayISO())}}>Mês</button>
                </div>
              </div>
            </div>
            <div className="au1" style={{marginTop:-14,marginBottom:16,fontSize:12,color:T.onSurfaceLow}}>
              Resultados financeiros no período <strong style={{color:T.primary}}>{periodoLabel}</strong> · {agPeriodo.length} {agPeriodo.length===1?'atendimento':'atendimentos'}
            </div>

            {/* KPI ROW 1 */}
            <div className="kpi-grid au1">
              {[
                {l:'Faturamento',v:fmtCurrency(fatPeriodo),bar:Math.min(100,fatPeriodo/5000*100),delta:mesmoDia?'no dia selecionado':'no período'},
                {l:'Ticket Médio',v:fmtCurrency(ticketMedioPeriodo),bar:Math.min(100,ticketMedioPeriodo/200*100),delta:agPeriodo.length+' atendimentos'},
                {l:'Receita Líquida',v:fmtCurrency(receitaLiquidaPeriodo),bar:Math.min(100,receitaLiquidaPeriodo/fatPeriodo*100||0),delta:'após comissões'},
                {l:'Total Comissões',v:fmtCurrency(comissoesPeriodo),bar:Math.min(100,comissoesPeriodo/fatPeriodo*100||0),delta:'no período'},
              ].map(k=>(
                <div key={k.l} className="kpi">
                  <div className="kpi-l">{k.l}</div>
                  <div className="kpi-v" style={{marginTop:8}}>{k.v}</div>
                  <div className="kpi-delta" style={{color:T.onSurfaceLow}}>{k.delta}</div>
                  <div className="kpi-bar"><div className="kpi-bar-fill" style={{width:k.bar+'%'}}/></div>
                </div>
              ))}
            </div>

            {/* KPI ROW 2 */}
            <div className="kpi-grid au2">
              {[
                {l:'Fat. Hoje',v:fmtCurrency(fatToday),bar:Math.min(100,fatToday/5000*100),delta:agToday.filter(a=>a.status==='completed').length+' finalizados'},
                {l:'Ocupação Hoje',v:fmtPct(occupancy),bar:occupancy,delta:agToday.length+' de '+profs.length+' prof.'},
                {l:'Agendamentos Hoje',v:agToday.length,bar:Math.min(100,agToday.length/20*100),delta:agToday.filter(a=>a.status==='completed').length+' concluídos'},
                {l:'Retenção de Clientes',v:fmtPct(retentionRate),bar:retentionRate,delta:retentionClientsCount+' de '+clients.length+' clientes'},
              ].map(k=>(
                <div key={k.l} className="kpi">
                  <div className="kpi-l">{k.l}</div>
                  <div className="kpi-v" style={{marginTop:8}}>{k.v}</div>
                  <div className="kpi-delta" style={{color:T.onSurfaceLow}}>{k.delta}</div>
                  <div className="kpi-bar"><div className="kpi-bar-fill" style={{width:k.bar+'%'}}/></div>
                </div>
              ))}
            </div>

            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}} className="au3">
              {/* Mini chart - receita mensal */}
              <div className="card">
                <div className="card-hd"><span className="ch">Receita Mensal</span></div>
                <div style={{padding:'4px 22px 18px'}}>
                  <div className="bar-chart">
                    {monthlyRev.map((v,i)=>(
                      <div key={i} className="bar-item">
                        <div className="bar-fill" style={{height:`${Math.max(4,Math.round(v/maxRev*70))}px`}}/>
                        <div className="bar-lbl">{months[i].label}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Top serviços */}
              <div className="card">
                <div className="card-hd"><span className="ch">Top Serviços</span><span style={{fontSize:11,color:T.onSurfaceLow}}>{periodoLabel}</span></div>
                <div style={{padding:'0 0 10px'}}>
                  {topSrvsPeriodo.length===0?<div style={{padding:'18px 22px',color:T.onSurfaceLow,fontSize:13}}>Nenhum dado no período</div>
                  :topSrvsPeriodo.map(([name,count],i)=>(
                    <div key={name} style={{display:'flex',alignItems:'center',gap:12,padding:'10px 22px',borderTop:i>0?`1px solid ${T.surfaceLow}`:'none'}}>
                      <div style={{width:22,height:22,borderRadius:6,background:T.primaryPale,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,fontWeight:700,color:T.primary,flexShrink:0}}>{i+1}</div>
                      <div style={{flex:1,fontSize:13,fontWeight:500}}>{name}</div>
                      <div style={{fontSize:12,fontWeight:700,color:T.primary}}>{count}×</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}} className="au4">
              {/* Top profissionais */}
              <div className="card">
                <div className="card-hd"><span className="ch">Equipe</span><span style={{fontSize:11,color:T.onSurfaceLow}}>{periodoLabel}</span></div>
                <div style={{padding:'0 0 10px'}}>
                  {profRevPeriodo.length===0?<div style={{padding:'18px 22px',color:T.onSurfaceLow,fontSize:13}}>Nenhum dado</div>
                  :profRevPeriodo.map((p,i)=>(
                    <div key={p.name} style={{display:'flex',alignItems:'center',gap:12,padding:'11px 22px',borderTop:i>0?`1px solid ${T.surfaceLow}`:'none'}}>
                      <div style={{width:32,height:32,borderRadius:'50%',background:`linear-gradient(135deg,${T.primaryLight},${T.primary})`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:13,fontWeight:700,color:'white',flexShrink:0}}>{p.name[0]}</div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{p.name}</div>
                        <div style={{fontSize:11,color:T.onSurfaceLow}}>{p.count} atend.</div>
                      </div>
                      <div style={{fontSize:13,fontWeight:700,color:T.primary}}>{fmtCurrency(p.rev)}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Agenda de hoje resumida */}
              <div className="card">
                <div className="card-hd">
                  <span className="ch">Agenda de Hoje</span>
                  <button className="btn btn-ghost btn-sm" onClick={()=>setTab('agenda')}>Ver tudo →</button>
                </div>
                <div style={{padding:'0 14px 14px'}}>
                  {agToday.length===0?<div style={{padding:'18px 8px',color:T.onSurfaceLow,fontSize:13,textAlign:'center'}}>Nenhum agendamento hoje</div>
                  :agToday.slice(0,5).map(a=>(
                    <div key={a.id} className={`ag-card${a.status==='completed'?' done':''}`} style={{padding:'11px 14px'}}>
                      <div className="tp" style={{background:a.status==='completed'?T.successPale:T.primaryPale,minWidth:48,height:48}}>
                        <div style={{fontSize:12,fontWeight:700,color:a.status==='completed'?T.success:T.primary}}>{a.time}</div>
                      </div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{a.cliName}</div>
                        <div style={{fontSize:11,color:T.onSurfaceLow}}>{a.srvName}</div>
                      </div>
                      <div style={{display:'flex',gap:6,flexShrink:0}}>
                        {a.status!=='completed'&&a.status!=='cancelled'&&(
                          <button className="btn btn-ghost btn-sm" style={{padding:'5px 8px'}} onClick={()=>editAg(a)}>✏️</button>
                        )}
                        {a.status!=='completed'&&<button className="btn btn-success btn-sm" onClick={()=>openM('close',{...a,paid_val:a.price})}>✓</button>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>)}

          {/* ══ AGENDA GRADE ══ */}
          {tab==='agenda'&&(<>
            <div className="card au">
              <div className="card-hd">
                <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
                  <span className="ch">Grade de Horários</span>
                  <input type="date" value={dmyToISO(agDate)} onChange={e=>setAgDate(isoToDmy(e.target.value))}
                    style={{padding:'8px 12px',background:T.surfaceLow,border:'none',borderRadius:9,fontFamily:'Manrope',fontSize:12,color:T.onSurface,outline:'none'}}/>
                  {!isDiaAberto(agDate)&&(
                    <span style={{padding:'5px 12px',background:'#fbeaea',color:'#b33a3a',borderRadius:8,fontSize:11,fontWeight:700}}>
                      🚫 Salão fechado neste dia
                    </span>
                  )}
                  {isDiaAberto(agDate)&&(()=>{
                    const doDia=blocks.filter(b=>b.block_date===dmyToISO(agDate)).sort((x,y)=>(x.start_time||'').localeCompare(y.start_time||''))
                    if(!doDia.length)return null
                    const txt=doDia.map(b=>{const i=(b.start_time||'').slice(0,5),f=(b.end_time||'').slice(0,5);return i==='00:00'&&f==='23:59'?'dia inteiro':`${i}–${f}`}).join(', ')
                    return <span style={{padding:'5px 12px',background:'#fbeaea',color:'#b33a3a',borderRadius:8,fontSize:11,fontWeight:700}}>🚫 Agenda fechada: {txt}</span>
                  })()}
                </div>
                <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                  <button className="btn btn-ghost btn-sm" onClick={abrirFechamento}>🚫 Fechar agenda</button>
                  <button className="btn btn-ghost btn-sm" onClick={()=>openM('encaixe',{client_name:'',service_name:'',professional_name:'',dmy:agDate,time:'',paid_val:'',payment_method:'cash'})}>+ Encaixe</button>
                  <button className="btn btn-primary btn-sm" onClick={()=>openM('ag',{client_name:'',service_name:'',professional_name:'',dmy:agDate,time:'',profFix:false})}>+ Agendar</button>
                </div>
              </div>
              {profs.length===0?<div style={{padding:28,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Cadastre profissionais primeiro</div>
              :<div className="grade-wrap">
                <table className="grade">
                  <thead>
                    <tr>
                      <th className="tc">Hora</th>
                      {profs.map(p=>(
                        <th key={p.id}>
                          <div style={{fontFamily:'Noto Serif,serif',fontSize:13,fontWeight:600,color:T.onSurface}}>{p.full_name}</div>
                          <div style={{fontSize:9,color:T.onSurfaceLow,marginTop:2}}>{p.specialty}</div>
                          <div style={{marginTop:4}}><Badge tipo={p.tipo}/></div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {SLOTS.map(h=>(
                      <tr key={h}>
                        <td className="tc">{h}</td>
                        {profs.map(p=>{
                          const cel=getCel(h,p.full_name)
                          const start=isStart(h,p.full_name)
                          const blocked=isBlocked(h,p.full_name)
                          const hi=(p.schedule_start||'08:00').slice(0,5),hf=(p.schedule_end||'18:00').slice(0,5)
                          const inExp=h>=hi&&h<=hf
                          const past=!isFuture(agDate,h)
                          const grey=!inExp||(past&&!cel&&!blocked)
                          const free=inExp&&!past&&!cel&&!blocked
                          const done=cel?.status==='completed'
                          const bg=done?T.successPale:T.primaryPale
                          const fc=done?T.success:T.primary
                          if(grey)return<td key={p.id} className="grey"/>
                          if(blocked&&!cel){
                            const blk=blocoEm(h,p.full_name)
                            const primeiro=blk&&((blk.start_time||'').slice(0,5)===h||h===hi)
                            return(
                              <td key={p.id} style={{background:'#f3eeee',cursor:'default'}} title={blk?.reason||'Agenda fechada'}>
                                <div style={{width:'100%',height:'100%',minHeight:32,display:'flex',alignItems:'center',justifyContent:'center',gap:4,fontSize:10,color:'#a35b5b',fontWeight:700}}>
                                  🚫{primeiro&&<span>{blk.reason||'Fechado'}</span>}
                                </div>
                              </td>
                            )
                          }
                          return(
                            <td key={p.id} className={free?'free':''}
                              onClick={()=>{if(!free)return;openM('ag',{client_name:'',service_name:'',professional_name:p.full_name,dmy:agDate,time:h,profFix:true})}}>
                              {free&&<div style={{width:'100%',height:'100%',minHeight:32,display:'flex',alignItems:'center',justifyContent:'center',color:T.surfaceHigh,fontSize:14}}>+</div>}
                              {cel&&start&&(
                                <div className="cell" style={{background:bg}}>
                                  <div style={{fontSize:10,fontWeight:700,color:T.onSurfaceLow,textTransform:'uppercase',letterSpacing:.5,marginBottom:1}}>{cel.srvName}</div>
                                  <div style={{fontSize:11,fontWeight:600,color:fc}}>{cel.cliName}</div>
                                  {!done&&<button className="cell-del" onClick={e=>{e.stopPropagation();delAg(cel.id)}}>✕</button>}
                                </div>
                              )}
                              {cel&&!start&&<div className="cell-cont" style={{background:done?`${T.successPale}88`:`${T.primaryPale}88`,borderTop:`1px dashed ${done?T.success+'33':T.primary+'22'}`}}/>}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
            </div>

            {/* Lista do dia */}
            <div className="card au1">
              <div className="card-hd"><span className="ch">Lista — {agDate}</span></div>
              {agDay.length===0?<div style={{padding:24,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Nenhum agendamento</div>
              :<div style={{padding:'0 14px 14px'}}>
                {agDay.map(a=>(
                  <div key={a.id} className={`ag-card${a.status==='completed'?' done':''}`}>
                    <div className="tp" style={{background:a.status==='completed'?T.successPale:T.primaryPale}}>
                      <div style={{fontSize:12,fontWeight:700,color:a.status==='completed'?T.success:T.primary}}>{a.time}</div>
                      <div style={{fontSize:9,color:T.onSurfaceLow}}>{a.durMin}m</div>
                    </div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{a.cliName}</div>
                      <div style={{fontSize:11,color:T.onSurfaceLow}}>{a.srvName} · {a.profName}</div>
                      {a.paid>0&&<div style={{fontSize:12,fontWeight:600,color:a.status==='completed'?T.success:T.primary}}>{fmtCurrency(a.paid)}</div>}
                    </div>
                    <div style={{display:'flex',gap:6,flexShrink:0}}>
                      {a.status!=='completed'&&a.status!=='cancelled'&&(
                        <button className="btn btn-ghost btn-sm" style={{padding:'6px 10px'}} onClick={()=>editAg(a)}>✏️ Editar</button>
                      )}
                      {a.status!=='completed'&&a.status!=='cancelled'&&<button className="btn btn-success btn-sm" onClick={()=>openM('close',{...a,paid_val:a.price})}>✓ Fechar</button>}
                      {a.status!=='completed'&&<button className="btn btn-danger btn-sm" onClick={()=>delAg(a.id)}>✕</button>}
                      {a.status==='completed'&&(<>
                        <button className="btn btn-ghost btn-sm" style={{padding:'6px 10px'}} onClick={()=>editValorFinalizado(a)}>✏️ Editar</button>
                        <button className="btn btn-danger btn-sm" onClick={()=>delFinalizado(a)}>🗑 Excluir</button>
                      </>)}
                    </div>
                  </div>
                ))}
              </div>}
            </div>

            {/* Períodos com a agenda fechada */}
            {fechamentos.length>0&&(
              <div className="card au2">
                <div className="card-hd">
                  <span className="ch">🚫 Agenda fechada</span>
                  <button className="btn btn-ghost btn-sm" onClick={abrirFechamento}>+ Fechar outro período</button>
                </div>
                <div style={{padding:'0 14px 14px'}}>
                  {fechamentos.map(f=>(
                    <div key={f.ids[0]} className="ag-card">
                      <div className="tp" style={{background:'#fbeaea',fontSize:20}}>🚫</div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:700}}>{descFechamento(f)}</div>
                        <div style={{fontSize:11,color:T.onSurfaceLow}}>{f.motivo||'Sem motivo informado'}{profs.length>1?` · ${f.prof}`:''}</div>
                      </div>
                      <button className="btn btn-ghost btn-sm" onClick={()=>reabrirFechamento(f)}>Reabrir</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>)}

          {/* ══ SOLICITAÇÕES ══ */}
          {tab==='solicitacoes'&&(<div className="au">
            <div className="card">
              <div className="card-hd">
                <span className="ch">Solicitações de Clientes</span>
                <span style={{fontSize:12,color:T.onSurfaceLow}}>{pendCount} pendente{pendCount!==1?'s':''}</span>
              </div>
              {solicitacoes.length===0
                ?<div style={{padding:32,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>
                  Nenhuma solicitação pendente 🎉
                 </div>
                :<div style={{padding:'0 14px 14px'}}>
                  {solicitacoes.map(a=>(
                    <div key={a.id} style={{display:'flex',alignItems:'center',gap:12,padding:'14px 16px',borderRadius:14,background:T.amberPale,border:`1px solid ${T.amber}22`,marginBottom:10}}>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4,flexWrap:'wrap'}}>
                          <span style={{fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T.amber}}>⏳ Aguardando Aprovação</span>
                          <span style={{fontSize:10,color:T.onSurfaceLow}}>{a.dmy} às {a.time}</span>
                        </div>
                        <div style={{fontSize:14,fontWeight:700,color:T.onSurface}}>{a.cliName}</div>
                        <div style={{fontSize:12,color:T.onSurfaceMed,marginTop:2}}>{a.srvName} · {a.profName}</div>
                        <div style={{fontSize:12,color:T.primary,marginTop:2,fontWeight:600}}>{fmtCurrency(a.price)}</div>
                      </div>
                      <div style={{display:'flex',flexDirection:'column',gap:6,flexShrink:0}}>
                        <button className="btn btn-success btn-sm" onClick={umaVez(()=>aprovarSol(a.id))} disabled={salvando}>✓ Aprovar</button>
                        <button className="btn btn-danger btn-sm" onClick={umaVez(()=>recusarSol(a.id))} disabled={salvando}>✕ Recusar</button>
                      </div>
                    </div>
                  ))}
                </div>
              }
            </div>
          </div>)}

          {tab==='cancelamentos'&&(<div className="au">
            <div className="card">
              <div className="card-hd">
                <span className="ch">Cancelamentos recentes</span>
                <span style={{fontSize:12,color:T.onSurfaceLow}}>últimos 7 dias</span>
              </div>
              {cancelamentos.length===0
                ?<div style={{padding:32,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>
                  Nenhum cancelamento recente ✨
                 </div>
                :<div style={{padding:'0 14px 14px'}}>
                  {cancelamentos.map(a=>{
                    const h=_horasDesde(a.cancelledAt)
                    const quando=h<1?'há poucos minutos':h<24?`há ${Math.round(h)}h`:`há ${Math.round(h/24)} dia(s)`
                    return(
                    <div key={a.id} style={{display:'flex',alignItems:'center',gap:12,padding:'14px 16px',borderRadius:14,background:T.dangerPale,border:`1px solid ${T.danger}22`,marginBottom:10}}>
                      <div style={{fontSize:18,flexShrink:0}}>❌</div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4,flexWrap:'wrap'}}>
                          <span style={{fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T.danger}}>Cancelado</span>
                          <span style={{fontSize:10,color:T.onSurfaceLow}}>{quando}</span>
                        </div>
                        <div style={{fontSize:14,fontWeight:700,color:T.onSurface}}>{a.cliName}</div>
                        <div style={{fontSize:12,color:T.onSurfaceMed,marginTop:2}}>{a.srvName} · {a.profName}</div>
                        <div style={{fontSize:12,color:T.onSurfaceMed,marginTop:2}}>Era {a.dmy} às {a.time}</div>
                      </div>
                    </div>
                    )
                  })}
                </div>
              }
            </div>
          </div>)}

          {/* ══ RETENÇÃO ══ */}
          {tab==='retencao'&&(<div className="au">
            <div className="card">
              <div className="card-hd">
                <span className="ch">Análise de Retenção</span>
                <div style={{display:'flex',gap:6}}>
                  {[30,60,120].map(d=>(
                    <button key={d} onClick={()=>setRetPeriod(d)}
                      style={{padding:'6px 12px',border:'none',borderRadius:8,cursor:'pointer',fontSize:11,fontWeight:700,
                        background:retPeriod===d?T.primary:T.surfaceLow,
                        color:retPeriod===d?'white':T.onSurfaceMed,transition:'all .18s'}}>
                      {d} dias
                    </button>
                  ))}
                </div>
              </div>

              {/* KPIs retenção */}
              <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:12,padding:'0 18px 18px'}}>
                {[
                  {l:'Total Clientes',v:clients.length,ic:'👥'},
                  {l:`Sem retorno +${retPeriod}d`,v:semRetorno.length,ic:'⚠️'},
                  {l:'Retornaram',v:clients.filter(c=>(c.visits||0)>=2).length,ic:'✅'},
                ].map(k=>(
                  <div key={k.l} style={{background:T.surfaceLow,borderRadius:14,padding:'14px 12px',textAlign:'center'}}>
                    <div style={{fontSize:20,marginBottom:4}}>{k.ic}</div>
                    <div style={{fontFamily:'Noto Serif,serif',fontSize:22,fontWeight:700,color:T.onSurface}}>{k.v}</div>
                    <div style={{fontSize:9,fontWeight:700,letterSpacing:1.5,textTransform:'uppercase',color:T.onSurfaceLow,marginTop:3}}>{k.l}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Top mais frequentes */}
            <div className="card">
              <div className="card-hd"><span className="ch">🏆 Clientes Mais Frequentes</span></div>
              {maisFrequentes.length===0
                ?<div style={{padding:24,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Nenhum dado ainda</div>
                :<div style={{overflowX:'auto'}}>
                  <table className="tbl">
                    <thead><tr><th>#</th><th>Cliente</th><th>Telefone</th><th>Visitas</th><th>Total Gasto</th><th>Última Visita</th></tr></thead>
                    <tbody>
                      {maisFrequentes.map((c,i)=>(
                        <tr key={c.id}>
                          <td><span style={{background:T.primaryPale,color:T.primary,borderRadius:6,padding:'2px 8px',fontSize:11,fontWeight:700}}>{i+1}</span></td>
                          <td style={{fontWeight:600}}>{c.full_name}</td>
                          <td style={{color:T.onSurfaceLow,fontSize:12}}>{c.phone||'—'}</td>
                          <td><span style={{fontWeight:700,color:T.primary}}>{c.visits||0}</span></td>
                          <td style={{fontWeight:600,color:T.success}}>{fmtCurrency(c.total_spent)}</td>
                          <td style={{fontSize:12,color:T.onSurfaceLow}}>{c.ultVisitaDmy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              }
            </div>

            {/* Clientes sem retorno */}
            <div className="card">
              <div className="card-hd">
                <span className="ch">⚠️ Sem Retorno há +{retPeriod} dias</span>
                <span style={{fontSize:12,color:T.onSurfaceLow}}>{semRetorno.length} clientes</span>
              </div>
              {semRetorno.length===0
                ?<div style={{padding:24,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Todos os clientes retornaram dentro do período! 🎉</div>
                :<div style={{overflowX:'auto'}}>
                  <table className="tbl">
                    <thead><tr><th>Cliente</th><th>Telefone</th><th>Última Visita</th><th>Dias sem retorno</th><th>Visitas</th></tr></thead>
                    <tbody>
                      {semRetorno.map(c=>(
                        <tr key={c.id}>
                          <td style={{fontWeight:600}}>{c.full_name}</td>
                          <td>
                            {c.phone
                              ?<a href={`https://wa.me/55${c.phone.replace(/\D/g,'')}`} target="_blank" rel="noreferrer"
                                  style={{color:T.success,fontWeight:600,fontSize:12,textDecoration:'none'}}>
                                  📱 {c.phone}
                                </a>
                              :<span style={{color:T.onSurfaceLow,fontSize:12}}>—</span>
                            }
                          </td>
                          <td style={{fontSize:12,color:T.onSurfaceLow}}>{c.ultVisitaDmy}</td>
                          <td>
                            <span style={{
                              background:c.diasSemVisita>=120?T.dangerPale:c.diasSemVisita>=60?T.amberPale:T.primaryPale,
                              color:c.diasSemVisita>=120?T.danger:c.diasSemVisita>=60?T.amber:T.primary,
                              borderRadius:8,padding:'3px 10px',fontSize:11,fontWeight:700
                            }}>{c.diasSemVisita===999?'Nunca visitou':c.diasSemVisita+' dias'}</span>
                          </td>
                          <td style={{fontSize:12,color:T.onSurfaceLow}}>{c.visits||0}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              }
            </div>
          </div>)}

          {/* ══ CLIENTES ══ */}
          {tab==='clientes'&&(<div className="au">
            <div className="card">
              <div className="card-hd">
                <div>
                  <span className="ch">Clientes</span>
                  <span style={{fontSize:13,color:T.onSurfaceLow,marginLeft:8}}>({clients.length})</span>
                </div>
                <button className="btn btn-primary btn-sm" onClick={()=>openM('cli',{full_name:'',phone:'',email:''})}>+ Novo Cliente</button>
              </div>
              <div style={{padding:'0 20px 8px'}}>
                <div className="srch-wrap">
                  <span className="srch-ic">🔍</span>
                  <input className="srch" placeholder="Buscar por nome ou telefone…" value={q} onChange={e=>setQ(e.target.value)}/>
                </div>
              </div>
              {cliFilt.length===0?<div style={{padding:24,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Nenhum cliente encontrado</div>
              :<div style={{overflowX:'auto'}}>
                <table className="tbl">
                  <thead><tr><th>Nome</th><th>Telefone</th><th>Visitas</th><th>Total Gasto</th><th/></tr></thead>
                  <tbody>
                    {cliFilt.map(c=>(
                      <tr key={c.id}>
                        <td>
                          <div style={{display:'flex',alignItems:'center',gap:10}}>
                            <div style={{width:32,height:32,borderRadius:'50%',background:`linear-gradient(135deg,${T.primaryLight},${T.primary})`,display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'Noto Serif,serif',fontSize:14,fontWeight:700,color:'white',flexShrink:0}}>{(c.full_name||'?')[0]}</div>
                            <span style={{fontWeight:600}}>{c.full_name}</span>
                          </div>
                        </td>
                        <td style={{color:T.onSurfaceLow,fontSize:12}}>{c.phone||'—'}</td>
                        <td>{c.visits||0}</td>
                        <td style={{fontWeight:600,color:T.primary}}>{fmtCurrency(c.total_spent)}</td>
                        <td>
                          <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                            <button className="btn btn-ghost btn-sm" onClick={()=>openM('cli',c)}>Editar</button>
                            <button className="btn btn-sm" style={{background:T.amberPale,color:T.amber,border:'none',borderRadius:7,fontFamily:'Manrope',fontSize:11,fontWeight:600,cursor:'pointer',padding:'7px 10px'}}
                              onClick={()=>{if(window.confirm(`Resetar senha de ${c.full_name} para 1234?`))supabase.from('salon_clients').update({senha:'1234'}).eq('id',c.id).then(()=>toast2(`Senha de ${c.full_name} resetada para 1234!`))}}>
                              🔑 Senha
                            </button>
                            <button className="btn btn-danger btn-sm" onClick={()=>{if(window.confirm('Excluir?'))supabase.from('salon_clients').delete().eq('id',c.id).then(()=>{toast2('Removido!');load()})}}>✕</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>}
            </div>
          </div>)}

          {/* ══ PROFISSIONAIS ══ */}
          {tab==='profissionais'&&(<div className="au">
            <div className="card">
              <div className="card-hd">
                <div><span className="ch">Profissionais</span><span style={{fontSize:13,color:T.onSurfaceLow,marginLeft:8}}>({profs.length})</span></div>
                <button className="btn btn-primary btn-sm" onClick={()=>openM('prof',{full_name:'',phone:'',specialty:'',tipo:'',commission_pct:40,schedule_start:'08:00',schedule_end:'18:00'})}>+ Novo Profissional</button>
              </div>
              {profs.length===0&&<div style={{padding:24,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Nenhum profissional cadastrado</div>}
              <div className="prof-grid">
                {profs.map(p=>(
                  <div key={p.id} className="pcard">
                    <div className="pav">{(p.full_name||'?')[0]}</div>
                    <div style={{fontFamily:'Noto Serif,serif',fontSize:16,fontWeight:600,marginBottom:3}}>{p.full_name}</div>
                    <div style={{fontSize:11,color:T.onSurfaceLow,marginBottom:8}}>{p.specialty}</div>
                    <div style={{marginBottom:12}}><Badge tipo={p.tipo}/></div>
                    <div style={{display:'flex',justifyContent:'center',gap:14,marginBottom:14}}>
                      <div style={{textAlign:'center'}}>
                        <div style={{fontFamily:'Noto Serif,serif',fontSize:19,fontWeight:700,color:T.primary}}>{p.commission_pct}%</div>
                        <div style={{fontSize:9,color:T.onSurfaceLow,letterSpacing:1,textTransform:'uppercase'}}>Comissão</div>
                      </div>
                      <div style={{textAlign:'center'}}>
                        <div style={{fontSize:11,fontWeight:600,color:T.onSurface}}>{(p.schedule_start||'').slice(0,5)}–{(p.schedule_end||'').slice(0,5)}</div>
                        <div style={{fontSize:9,color:T.onSurfaceLow,letterSpacing:1,textTransform:'uppercase'}}>Expediente</div>
                      </div>
                    </div>
                    <div style={{display:'flex',flexDirection:'column',gap:6}}>
                      <button className="btn btn-ghost btn-sm" style={{width:'100%',justifyContent:'center'}} onClick={()=>openM('prof',{...p,tipo:p.tipo||''})}>Editar</button>
                      <button className="btn btn-sm" style={{width:'100%',justifyContent:'center',background:T.amberPale,color:T.amber,border:'none',borderRadius:7,fontFamily:'Manrope',fontSize:11,fontWeight:600,cursor:'pointer'}}
                        onClick={()=>{if(window.confirm(`Resetar senha de ${p.full_name} para 123456?`))supabase.from('salon_professionals').update({senha:'123456'}).eq('id',p.id).then(()=>toast2(`Senha de ${p.full_name} resetada!`))}}>
                        🔑 Resetar Senha
                      </button>
                      <button className="btn btn-danger btn-sm" style={{width:'100%',justifyContent:'center'}} onClick={()=>{if(window.confirm('Remover?'))supabase.from('salon_professionals').update({active:false}).eq('id',p.id).then(()=>{toast2('Removido!');load()})}}>Remover</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>)}

          {/* ══ SERVIÇOS ══ */}
          {tab==='servicos'&&(<div className="au">
            <div className="card">
              <div className="card-hd">
                <div><span className="ch">Serviços</span><span style={{fontSize:13,color:T.onSurfaceLow,marginLeft:8}}>({srvs.length})</span></div>
                <button className="btn btn-primary btn-sm" onClick={()=>openM('srv',{name:'',categoria:'',tipo:'',price:'',duration_min:30})}>+ Novo Serviço</button>
              </div>
              <div className="srv-grid">
                {srvs.map(s=>(
                  <div key={s.id} className="scard">
                    <div style={{fontSize:9,fontWeight:700,letterSpacing:3,textTransform:'uppercase',color:T.primaryLight,marginBottom:6}}>{s.service_categories?.name||'—'}</div>
                    <div style={{fontFamily:'Noto Serif,serif',fontSize:15,fontWeight:600,marginBottom:4}}>{s.name}</div>
                    <div style={{fontFamily:'Noto Serif,serif',fontSize:22,fontWeight:700,color:T.primary,marginBottom:4}}>{fmtCurrency(s.price)}</div>
                    <div style={{fontSize:11,color:T.onSurfaceLow,marginBottom:8}}>⏱ {s.duration_min} min</div>
                    <div style={{marginBottom:10}}><Badge tipo={s.tipo}/></div>
                    <div style={{display:'flex',gap:6}}>
                      <button className="btn btn-ghost btn-sm" style={{flex:1,justifyContent:'center'}} onClick={()=>openM('srv',{...s,categoria:s.service_categories?.name||''})}>Editar</button>
                      <button className="btn btn-danger btn-sm" onClick={()=>{if(window.confirm('Excluir?'))supabase.from('services').update({active:false}).eq('id',s.id).then(()=>{toast2('Removido!');load()})}}>✕</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>)}

          {/* ══ FINANCEIRO ══ */}
          {tab==='financeiro'&&(<div className="au">
            <div className="kpi-grid">
              {[
                {l:'Receita Total',v:fmtCurrency(fatTotal),bar:100,delta:'todos os períodos'},
                {l:'Receita Mês',v:fmtCurrency(fatMonth),bar:Math.min(100,fatMonth/fatTotal*100||0),delta:'mês atual'},
                {l:'Comissões Pagas',v:fmtCurrency(totalComissions),bar:Math.min(100,totalComissions/fatTotal*100||0),delta:fmtPct(fatTotal>0?totalComissions/fatTotal*100:0)+' da receita'},
                {l:'Receita Líquida',v:fmtCurrency(netRevenue),bar:Math.min(100,netRevenue/fatTotal*100||0),delta:'após comissões'},
              ].map(k=>(
                <div key={k.l} className="kpi">
                  <div className="kpi-l">{k.l}</div>
                  <div className="kpi-v" style={{marginTop:8}}>{k.v}</div>
                  <div className="kpi-delta" style={{color:T.onSurfaceLow}}>{k.delta}</div>
                  <div className="kpi-bar"><div className="kpi-bar-fill" style={{width:k.bar+'%'}}/></div>
                </div>
              ))}
            </div>
            <div className="fin-grid">
              <div className="card">
                <div className="card-hd"><span className="ch">Atendimentos Finalizados</span></div>
                <div style={{overflowX:'auto'}}>
                  <table className="tbl">
                    <thead><tr><th>Cliente</th><th>Serviço</th><th>Profissional</th><th>Valor</th></tr></thead>
                    <tbody>{agDone.map(a=>(
                      <tr key={a.id}>
                        <td style={{fontWeight:600}}>{a.cliName}</td>
                        <td style={{color:T.onSurfaceLow,fontSize:12}}>{a.srvName}</td>
                        <td style={{fontSize:12}}>{a.profName}</td>
                        <td style={{fontWeight:700,color:T.success}}>{fmtCurrency(a.paid)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </div>
              <div className="card">
                <div className="card-hd"><span className="ch">Comissões por Profissional</span></div>
                <div style={{overflowX:'auto'}}>
                  <table className="tbl">
                    <thead><tr><th>Profissional</th><th>%</th><th>Faturado</th><th>Comissão</th></tr></thead>
                    <tbody>{profs.map(p=>{
                      const base=agDone.filter(a=>a.profName===p.full_name).reduce((s,a)=>s+a.paid,0)
                      const com=ags.filter(a=>a.professional_name===p.full_name&&a.status==='completed').reduce((s,a)=>s+(Number(a.commission_value)||0),0)
                      return(
                        <tr key={p.id}>
                          <td style={{fontWeight:600}}>{p.full_name}</td>
                          <td><span className="bdg" style={{background:T.primaryPale,color:T.primary}}>{p.commission_pct}%</span></td>
                          <td style={{fontSize:12}}>{fmtCurrency(base)}</td>
                          <td style={{fontWeight:700,color:T.primary}}>{fmtCurrency(com)}</td>
                        </tr>
                      )
                    })}</tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>)}

          {tab==='funcionamento'&&(<div className="au">
            <FuncionamentoAdmin toast2={toast2}/>
          </div>)}

          {tab==='portal'&&(<div className="au">
            <PortalAdmin toast2={toast2}/>
          </div>)}

          {tab==='loja'&&(<div className="au">
            <LojaJoias toast2={toast2} clientes={clients}/>
          </div>)}

          {tab==='mesa'&&(<div className="au">
            <MesaAdmin toast2={toast2} onMesa={onMesa}/>
          </div>)}
          {tab==='joias'&&(<div className="au">
            <JoiasAdmin toast2={toast2}/>
          </div>)}

          {tab==='minha_senha'&&(<div className="au">
            <div className="card">
              <div className="card-hd"><span className="ch">Alterar Senha do Administrador</span></div>
              <div style={{padding:20,maxWidth:420}}>
                <div style={{fontSize:13,color:T.onSurfaceLow,marginBottom:16}}>Altere a senha de acesso ao painel administrativo.</div>
                <AdminSenhaComp toast2={toast2}/>
              </div>
            </div>
          </div>)}

          </>)}
        </div>
      </div>

      {/* FAB mobile (na Loja de Joias o botão flutuante é "Nova venda") */}
      {tab!=='loja'&&<button className="fab" onClick={()=>openM('ag',{client_name:'',service_name:'',professional_name:'',dmy:agDate,time:'',profFix:false})}>
        + Novo Agendamento
      </button>}

      {/* ══ MODAIS ══ */}

      {/* Agendamento rápido (célula) */}
      {modal==='ag'&&form.profFix&&(
        <Modal title={`Agendar — ${form.professional_name}`} onClose={closeM}>
          <div style={{background:T.primaryPale,borderRadius:14,padding:'14px 16px',marginBottom:4,display:'flex',gap:16,flexWrap:'wrap',alignItems:'center'}}>
            {[['Profissional',form.professional_name],['Data',form.dmy],['Horário',form.time]].map(([l,v])=>(
              <div key={l}><div style={{fontSize:9,letterSpacing:2,textTransform:'uppercase',color:T.primary,marginBottom:3,opacity:.7}}>{l}</div><div style={{fontSize:15,fontWeight:700,color:T.primary}}>{v}</div></div>
            ))}
            <Badge tipo={profs.find(x=>x.full_name===form.professional_name)?.tipo}/>
          </div>
          {!profs.find(x=>x.full_name===form.professional_name)?.tipo&&<Alert type="danger" c="⚠️ Profissional sem classe — edite o cadastro antes de agendar."/>}
          <Lbl c="Cliente *"/><Sel v={form.client_name} set={F('client_name')}><option value="">Selecionar cliente…</option>{clients.map(c=><option key={c.id}>{c.full_name}</option>)}</Sel>
          <Lbl c={`Serviço * — ${profs.find(x=>x.full_name===form.professional_name)?.tipo==='manicure'?'💅 Manicure apenas':'✂️ Cabelereiro apenas'}`}/>
          <Sel v={form.service_name||''} set={F('service_name')}><option value="">Selecionar serviço…</option>{srvsFor(form.professional_name).map(s=><option key={s.id} value={s.name}>{s.name} ({s.duration_min}min)</option>)}</Sel>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveAg)} disabled={salvando}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Agendamento completo */}
      {modal==='ag'&&!form.profFix&&(
        <Modal title={form.id?'Editar Agendamento':'Novo Agendamento'} onClose={closeM}>
          <Lbl c="Cliente *"/><Sel v={form.client_name} set={F('client_name')}><option value="">Selecionar…</option>{clients.map(c=><option key={c.id}>{c.full_name}</option>)}</Sel>
          <Lbl c="Profissional *"/><Sel v={form.professional_name} set={v=>{setForm(f=>({...f,professional_name:v,service_name:'',time:''}));setFerr('')}}><option value="">Selecionar…</option>{profs.map(p=><option key={p.id}>{p.full_name}</option>)}</Sel>
          <Lbl c={`Serviço *${form.professional_name?' — '+srvsFor(form.professional_name).length+' compatíveis':''}`}/>
          <Sel v={form.service_name||''} set={v=>{setForm(f=>({...f,service_name:v,time:''}));setFerr('')}}><option value="">Selecionar…</option>{srvsFor(form.professional_name).map(s=><option key={s.id} value={s.name}>{s.name} ({s.duration_min}min)</option>)}</Sel>
          <Lbl c="Data *"/><input type="date" value={dmyToISO(form.dmy)||''} onChange={e=>setForm(f=>({...f,dmy:isoToDmy(e.target.value),time:''}))} className="inp"/>
          <Lbl c="Horário *"/><Sel v={form.time} set={F('time')}><option value="">Selecionar…</option>{freeSlotsFor(form.professional_name,form.dmy).map(h=><option key={h}>{h}</option>)}</Sel>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveAg)} disabled={salvando}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Encaixe / atendimento avulso */}
      {modal==='encaixe'&&(
        <Modal title="Registrar encaixe" onClose={closeM}>
          <Alert type="info" c="Lançamento de um atendimento que já aconteceu (encaixe). Entra direto como concluído — no faturamento, na comissão e no histórico da cliente."/>
          <Lbl c="Cliente *"/>
          <input className="inp" list="enc-clientes" value={form.client_name||''} onChange={e=>F('client_name')(e.target.value)} placeholder="Nome da cliente (existente ou nova)"/>
          <datalist id="enc-clientes">{clients.map(c=><option key={c.id} value={c.full_name}/>)}</datalist>
          <Lbl c="Profissional *"/><Sel v={form.professional_name} set={F('professional_name')}><option value="">Selecionar…</option>{profs.map(p=><option key={p.id}>{p.full_name}</option>)}</Sel>
          <Lbl c="Serviço *"/><Sel v={form.service_name||''} set={F('service_name')}><option value="">Selecionar…</option>{srvs.map(s=><option key={s.id} value={s.name}>{s.name} ({s.duration_min}min)</option>)}</Sel>
          <Lbl c="Data *"/><input type="date" value={dmyToISO(form.dmy)||''} onChange={e=>setForm(f=>({...f,dmy:isoToDmy(e.target.value)}))} className="inp"/>
          <Lbl c="Horário (opcional)"/><Sel v={form.time||''} set={F('time')}><option value="">— não informar</option>{SLOTS.map(h=><option key={h}>{h}</option>)}</Sel>
          <Lbl c="Valor cobrado *"/><Inp v={form.paid_val} set={F('paid_val')} type="number" ph="Valor recebido"/>
          <Lbl c="Forma de pagamento"/>
          <Sel v={form.payment_method||'cash'} set={F('payment_method')}>
            <option value="cash">💵 Dinheiro</option>
            <option value="pix">📱 PIX</option>
            <option value="credit_card">💳 Crédito</option>
            <option value="debit_card">💳 Débito</option>
          </Sel>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1,background:'linear-gradient(135deg,#3a7a4a,#2e6040)'}} onClick={umaVez(saveEncaixe)} disabled={salvando}>✓ Registrar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Fechar a agenda num período */}
      {modal==='fechar'&&(()=>{
        const varios=form.de&&form.ate&&form.ate>form.de
        const conf=conflitosFechamento(form)
        const fimOpts=SLOTS.filter(h=>varios||!form.hIni||h>form.hIni)
        const FF=k=>v=>{setFerr('');F(k)(v)} // mexeu no formulário → some o aviso antigo
        return(
          <Modal title="Fechar agenda" onClose={closeM}>
            <Alert type="amber" c="🚫 No período fechado ninguém consegue marcar horário — nem pelo app, nem pelo totem."/>
            {profs.length>1&&(<>
              <Lbl c="Profissional *"/>
              <Sel v={form.prof} set={FF('prof')}><option value="">Selecionar…</option>{profs.map(p=><option key={p.id}>{p.full_name}</option>)}</Sel>
            </>)}
            <div style={{display:'flex',gap:10}}>
              <div style={{flex:1,minWidth:0}}>
                <Lbl c="De *"/>
                <input type="date" className="inp" min={hojeISO} value={form.de||''}
                  onChange={e=>{const v=e.target.value;setFerr('');setForm(f=>({...f,de:v,ate:(!f.ate||f.ate<v||f.ate===f.de)?v:f.ate}))}}/>
              </div>
              <div style={{flex:1,minWidth:0}}>
                <Lbl c="Até *"/>
                <input type="date" className="inp" min={form.de||hojeISO} value={form.ate||''} onChange={e=>FF('ate')(e.target.value)}/>
              </div>
            </div>
            <label style={{display:'flex',alignItems:'center',gap:10,margin:'16px 0 2px',fontSize:13,fontWeight:600,color:T.onSurface,cursor:'pointer'}}>
              <input type="checkbox" checked={!!form.diaTodo} onChange={e=>FF('diaTodo')(e.target.checked)} style={{width:20,height:20,accentColor:T.primary}}/>
              {varios?'Dias inteiros':'Dia inteiro'}
            </label>
            {!form.diaTodo&&(
              <div style={{display:'flex',gap:10}}>
                <div style={{flex:1,minWidth:0}}>
                  <Lbl c={varios?'A partir de (no 1º dia) *':'Das *'}/>
                  <Sel v={form.hIni||''} set={FF('hIni')}><option value="">—</option>{SLOTS.slice(0,-1).map(h=><option key={h}>{h}</option>)}</Sel>
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <Lbl c={varios?'Até (no último dia) *':'Às *'}/>
                  <Sel v={form.hFim||''} set={FF('hFim')}><option value="">—</option>{fimOpts.map(h=><option key={h}>{h}</option>)}</Sel>
                </div>
              </div>
            )}
            <Lbl c="Motivo (só você vê)"/>
            <Inp v={form.motivo} set={FF('motivo')} ph="Ex.: médico, folga, férias"/>
            {fechamentoCompleto(form)&&(
              <div style={{marginTop:16,padding:'12px 14px',borderRadius:12,background:T.surfaceLow,fontSize:13,color:T.onSurface}}>
                Vai fechar: <strong>{descFechamento({de:form.de,ate:form.ate,hIni:form.diaTodo?'00:00':form.hIni,hFim:form.diaTodo?'23:59':form.hFim})}</strong>
              </div>
            )}
            {conf.length>0&&(
              <Alert type="danger" c={<>
                <strong>⚠️ Já {conf.length===1?'tem 1 horário marcado':`tem ${conf.length} horários marcados`} nesse período:</strong>
                {conf.map(a=>(
                  <div key={a.id} style={{marginTop:4}}>{ddmm(a.booking_date)} às {(a.start_time||'').slice(0,5)} — {a.client_name} ({a.service_name}){a.status==='pending'?' · pedido aguardando':''}</div>
                ))}
                <div style={{marginTop:6,fontSize:11,opacity:.85}}>{conf.length===1?'Ele continua':'Eles continuam'} na agenda: remarque ou cancele depois.</div>
              </>}/>
            )}
            {ferr&&<Alert type="danger" c={ferr}/>}
            <div style={{display:'flex',gap:10,marginTop:20}}>
              <button className="btn btn-primary" style={{flex:1,background:'linear-gradient(135deg,#b33a3a,#8e2c2c)'}} onClick={umaVez(salvarFechamento)} disabled={salvando}>🚫 Fechar agenda</button>
              <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
            </div>
          </Modal>
        )
      })()}

      {/* Fechar atendimento */}
      {modal==='close'&&(
        <Modal title="Fechar Atendimento" onClose={closeM}>
          <Alert type="success" c={<><strong>{form.cliName}</strong> — {form.srvName}<br/><span style={{fontSize:11,opacity:.8}}>{form.profName} · {form.dmy} às {form.time}</span></>}/>
          <Lbl c="Valor do serviço"/><Inp v={fmtCurrency(form.price)} dis/>
          <Lbl c="Valor cobrado *"/><Inp v={form.paid_val} set={F('paid_val')} type="number" ph="Valor recebido"/>
          {form.paid_val&&Number(form.paid_val)<form.price&&<Alert type="amber" c={`⚠️ Desconto de ${fmtCurrency(form.price-Number(form.paid_val))}`}/>}
          <Lbl c="Forma de pagamento"/>
          <Sel v={form.payment_method||'cash'} set={F('payment_method')}>
            <option value="cash">💵 Dinheiro</option>
            <option value="pix">📱 PIX</option>
            <option value="credit_card">💳 Crédito</option>
            <option value="debit_card">💳 Débito</option>
          </Sel>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1,background:'linear-gradient(135deg,#3a7a4a,#2e6040)'}} onClick={umaVez(closeAg)} disabled={salvando}>✓ Confirmar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Editar valor de atendimento finalizado */}
      {modal==='editValor'&&(
        <Modal title="Editar valor cobrado" onClose={closeM}>
          <Alert type="success" c={<><strong>{form.cliName}</strong> — {form.srvName}<br/><span style={{fontSize:11,opacity:.8}}>{form.profName} · {form.dmy} às {form.time}</span></>}/>
          <Lbl c="Valor de tabela do serviço"/><Inp v={fmtCurrency(form.price)} dis/>
          <Lbl c="Valor cobrado *"/><Inp v={form.paid_val} set={F('paid_val')} type="number" ph="Valor recebido"/>
          {form.paid_val!==''&&form.paid_val!=null&&Number(form.paid_val)!==Number(form.paid_old)&&(
            <Alert type="amber" c={`Ajuste de ${fmtCurrency(Number(form.paid_val)-Number(form.paid_old))} no rendimento (era ${fmtCurrency(form.paid_old)}).`}/>
          )}
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveValorFinalizado)} disabled={salvando}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Cliente */}
      {modal==='cli'&&(
        <Modal title={form.id?'Editar Cliente':'Novo Cliente'} onClose={closeM}>
          <Lbl c="Nome *"/><Inp v={form.full_name} set={F('full_name')} ph="Nome completo"/>
          <Lbl c="Telefone"/><Inp v={form.phone} set={F('phone')} ph="(11) 99999-0000"/>
          <Lbl c="E-mail"/><Inp v={form.email} set={F('email')} ph="email@email.com"/>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveCli)} disabled={salvando}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Profissional */}
      {modal==='prof'&&(
        <Modal title={form.id?'Editar Profissional':'Novo Profissional'} onClose={closeM}>
          <Lbl c="Nome *"/><Inp v={form.full_name} set={F('full_name')} ph="Nome completo"/>
          <Lbl c="Telefone"/><Inp v={form.phone} set={F('phone')} ph="(11) 99999-0000"/>
          <Lbl c="Especialidade"/><Inp v={form.specialty} set={F('specialty')} ph="Ex: Cabelereira"/>
          <Lbl c="Classe *"/>
          <Sel v={form.tipo||''} set={F('tipo')}>
            <option value="">Selecionar classe…</option>
            <option value="cabelereiro">✂️ Cabelereiro / Barbeiro</option>
            <option value="manicure">💅 Manicure / Pedicure / Estética</option>
            <option value="sobrancelha">🪡 Designer de Sobrancelha</option>
          </Sel>
          {form.tipo&&<Alert type="info" c={
            form.tipo==='manicure'?'💅 Realizará: Manicure, Pedicure, Estética':
            form.tipo==='sobrancelha'?'🪡 Realizará: Design de Sobrancelha, Depilação facial':
            '✂️ Realizará: Corte, Barba, Coloração, Escova, Tratamentos'
          }/>}
          <Lbl c="Comissão (%)"/><Inp v={form.commission_pct} set={F('commission_pct')} type="number" ph="40"/>
          <Lbl c="Início expediente"/><Sel v={(form.schedule_start||'08:00').slice(0,5)} set={F('schedule_start')}>{SLOTS.map(h=><option key={h}>{h}</option>)}</Sel>
          <Lbl c="Fim expediente"/><Sel v={(form.schedule_end||'18:00').slice(0,5)} set={F('schedule_end')}>{SLOTS.map(h=><option key={h}>{h}</option>)}</Sel>
          {!form.id&&<Alert type="info" c="🔑 Senha de acesso padrão: 123456"/>}
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveProf)} disabled={salvando}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Serviço */}
      {modal==='srv'&&(
        <Modal title={form.id?'Editar Serviço':'Novo Serviço'} onClose={closeM}>
          <Lbl c="Nome *"/><Inp v={form.name} set={F('name')} ph="Ex: Corte Feminino"/>
          <Lbl c="Categoria"/><Sel v={form.categoria||''} set={v=>setForm(f=>({...f,categoria:v,category_id:cats.find(c=>c.name===v)?.id}))}><option value="">Selecionar…</option>{cats.map(c=><option key={c.id}>{c.name}</option>)}</Sel>
          <Lbl c="Classe *"/><Sel v={form.tipo||''} set={F('tipo')}><option value="">Selecionar…</option><option value="cabelereiro">✂️ Cabelereiro / Barbeiro</option><option value="manicure">💅 Manicure / Pedicure / Estética</option><option value="sobrancelha">🪡 Designer de Sobrancelha</option></Sel>
          {form.tipo&&<Alert type="info" c={
            form.tipo==='manicure'?'💅 Somente Manicure pode realizar':
            form.tipo==='sobrancelha'?'🪡 Somente Designer de Sobrancelha pode realizar':
            '✂️ Somente Cabelereiro pode realizar'
          }/>}
          <Lbl c="Preço (R$)"/><Inp v={form.price} set={F('price')} type="number" ph="0"/>
          <Lbl c="Duração (min)"/><Inp v={form.duration_min} set={F('duration_min')} type="number" ph="30"/>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveSrv)} disabled={salvando}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* MODAL EDITAR AGENDAMENTO */}
      {modal==='editAg'&&(
        <Modal title="Editar Agendamento" onClose={closeM}>
          <div style={{background:T.surfaceLow,borderRadius:14,padding:'14px 16px',marginBottom:4}}>
            <div style={{fontSize:11,color:T.onSurfaceLow,marginBottom:4}}>Cliente · Serviço</div>
            <div style={{fontSize:15,fontWeight:700,color:T.onSurface}}>{form.client_name}</div>
            <div style={{fontSize:13,color:T.onSurfaceMed}}>{form.service_name}</div>
          </div>
          <div className="alert alert-info" style={{marginTop:8,marginBottom:4}}>
            ✏️ Você pode alterar o <strong>profissional</strong>, <strong>data</strong> e <strong>horário</strong>. O profissional deve ser da mesma classe do serviço.
          </div>
          <Lbl c="Profissional *"/>
          <Sel v={form.professional_name||''} set={v=>{setForm(f=>({...f,professional_name:v,time:''}));setFerr('')}}>
            <option value="">Selecionar...</option>
            {profsFor(form.service_name).map(p=><option key={p.id} value={p.full_name}>{p.full_name} — {p.specialty}</option>)}
          </Sel>
          {form.professional_name&&(
            <div style={{fontSize:11,color:T.onSurfaceLow,marginTop:6}}>
              ✅ Profissionais listados são da mesma classe do serviço
            </div>
          )}
          <Lbl c="Data *"/>
          <input type="date" value={dmyToISO(form.dmy)||''} onChange={e=>setForm(f=>({...f,dmy:isoToDmy(e.target.value),time:''}))} className="inp"/>
          <Lbl c="Horário *"/>
          <Sel v={form.time||''} set={F('time')}>
            <option value="">Selecionar...</option>
            {freeSlotsFor(form.professional_name,form.dmy).map(h=><option key={h} value={h}>{h}</option>)}
          </Sel>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={umaVez(saveEditAg)} disabled={salvando}>Salvar Alteração</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {toast&&<div className="toast" style={{background:toast.ok?`linear-gradient(135deg,${T.success},#2e6040)`:`linear-gradient(135deg,${T.danger},#8b2020)`}}>{toast.m}</div>}
    </>
  )
}

// ══════════════════════════════════════════════════════
// PROFISSIONAL PANEL
// ══════════════════════════════════════════════════════
function ProfPanel({prof,onLogout,salonName='Morgane Faoli Nail Style'}){
  const [tab,setTab]=useState('hoje')
  const [ld,setLd]=useState(false)
  const [toast,setToast]=useState(null)
  const [modal,setModal]=useState(null)
  const [form,setForm]=useState({})
  const [ferr,setFerr]=useState('')
  const [ags,setAgs]=useState([])
  const [blocks,setBlocks]=useState([])

  const toast2=(m,ok=true)=>{setToast({m,ok});setTimeout(()=>setToast(null),3200)}
  const F=k=>v=>setForm(f=>({...f,[k]:v}))
  const closeM=()=>{setModal(null);setFerr('')}
  const openM=(t,d={})=>{setForm({...d});setModal(t);setFerr('')}

  const load=useCallback(async()=>{
    setLd(true)
    const[r1,r2]=await Promise.all([
      supabase.from('salon_bookings').select('*,created_at').eq('professional_name',prof.full_name).order('booking_date').order('start_time'),
      supabase.from('salon_blocks').select('*').eq('professional_name',prof.full_name).order('block_date').order('start_time'),
      carregarFuncionamento(),
    ])
    setAgs(r1.data||[]);setBlocks(r2.data||[])
    setLd(false)
  },[prof.full_name])

  useEffect(()=>{load()},[load])

  const rows=ags.map(a=>({
    id:a.id,dmy:isoToDmy(a.booking_date),time:(a.start_time||'').slice(0,5),
    cliName:a.client_name||'',srvName:a.service_name||'',status:a.status,
    price:Number(a.service_price)||Number(a.price_charged)||0,
    paid:Number(a.price_charged)||0,
    comPct:Number(a.commission_pct)||0,comVal:Number(a.commission_value)||0,
    durMin:Number(a.duration_min)||30,
    refPhoto:a.reference_photo||null,
  }))

  const today=todayStr()
  const todayRows=rows.filter(a=>a.dmy===today&&a.status!=='cancelled')
  const nextRows=rows.filter(a=>dmyToISO(a.dmy)>todayISO()&&a.status!=='cancelled'&&a.status!=='completed')
  const done=rows.filter(a=>a.status==='completed')
  const mo=new Date().getMonth(),yr=new Date().getFullYear()
  const monthRows=done.filter(a=>{const[,m,y]=a.dmy.split('/');return+m-1===mo&&+y===yr})
  const fatToday=todayRows.filter(a=>a.status==='completed').reduce((s,a)=>s+a.paid,0)
  const comToday=todayRows.filter(a=>a.status==='completed').reduce((s,a)=>s+a.comVal,0)
  const fatMonth=monthRows.reduce((s,a)=>s+a.paid,0)
  const comMonth=monthRows.reduce((s,a)=>s+a.comVal,0)

  async function finalizar(){
    if(!form.paid_val){setFerr('Informe o valor cobrado');return}
    const val=Number(form.paid_val),pct=prof.commission_pct||0
    const{error}=await supabase.from('salon_bookings').update({status:'completed',price_charged:val,payment_method:form.payment_method||'cash',commission_pct:pct,commission_value:Math.round(val*(pct/100)*100)/100,reference_photo:null}).eq('id',form.id)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Finalizado ✓');load()
  }

  async function saveBlock(){
    if(!form.block_date||!form.st||!form.et){setFerr('Preencha data, início e fim');return}
    if(form.st>=form.et){setFerr('Início deve ser antes do fim');return}
    const pl={professional_name:prof.full_name,block_date:form.block_date,start_time:form.st+':00',end_time:form.et+':00',reason:form.reason||''}
    const{error}=form.id?await supabase.from('salon_blocks').update(pl).eq('id',form.id):await supabase.from('salon_blocks').insert(pl)
    if(error){setFerr('Erro: '+error.message);return}
    closeM();toast2('Bloqueio salvo!');load()
  }

  const pendProf=ags.filter(a=>a.status==='pending')
  const tabs2=[{id:'pedidos',label:'Pedidos',ic:'🔔'},{id:'agenda',label:'Agenda',ic:'◷'},{id:'hoje',label:'Hoje',ic:'📅'},{id:'proximos',label:'Próximos',ic:'🗓'},{id:'rendimentos',label:'Ganhos',ic:'◎'},{id:'bloqueios',label:'Bloqueios',ic:'🚫'},{id:'senha',label:'Senha',ic:'🔑'}]

  // ── AGENDAR (profissional agenda para si mesmo) ──────
  const [agSrvs,setAgSrvs]=useState([])
  const [agClients,setAgClients]=useState([])
  const [agForm,setAgForm]=useState({client_name:'',service_name:'',dmy:todayStr(),time:''})
  const [agErr,setAgErr]=useState('')

  useEffect(()=>{
    supabase.from('services').select('*').eq('active',true).eq('tipo',prof.tipo||'cabelereiro').then(({data})=>setAgSrvs(data||[]))
    supabase.from('salon_clients').select('*').order('full_name').then(({data})=>setAgClients(data||[]))
  },[prof.tipo])

  const AF=k=>v=>setAgForm(f=>({...f,[k]:v}))

  function freeSlotsProf(dmy){
    if(!dmy||!agForm.service_name)return SLOTS
    // salão fechado neste dia
    if(!isDiaAberto(dmy))return[]
    const salonSlotsP=getSalonSlots(dmy)
    const hi=(prof.schedule_start||'08:00').slice(0,5)
    const hf=(prof.schedule_end||'18:00').slice(0,5)
    // MESMA regra: manicure/sobrancelha=1 | cabelereiro=2
    const maxSim=prof.tipo==='cabelereiro'?2:1
    const srvNow=agSrvs.find(x=>x.name===agForm.service_name)
    const durNow=Number(srvNow?.duration_min)||30
    // usa ags brutos do banco para garantir que pending também conta
    const taken=ags
      .filter(a=>a.professional_name===prof.full_name&&isoToDmy(a.booking_date)===dmy&&a.status!=='cancelled')
      .map(a=>{
        const s=agSrvs.find(x=>x.name===a.service_name)
        const dur=Number(a.duration_min)||Number(s?.duration_min)||30
        return{ini:toMin((a.start_time||'').slice(0,5)),fim:toMin((a.start_time||'').slice(0,5))+dur}
      })
    return SLOTS.filter(h=>{
      if(h<hi||h>=hf)return false
      if(!salonSlotsP.includes(h))return false
      if(!isFuture(dmy,h))return false
      const ini=toMin(h),fim=ini+durNow
      if(fim>toMin(hf))return false
      // verifica bloqueios do profissional
      const bloqueado=blocks.some(b=>{
        if(b.professional_name!==prof.full_name)return false
        if(isoToDmy(b.block_date||'')!==dmy&&b.block_date!==dmyToISO(dmy))return false
        const bIni=toMin((b.start_time||'').slice(0,5))
        const bFim=toMin((b.end_time||'').slice(0,5))
        return ini<bFim&&fim>bIni
      })
      if(bloqueado)return false
      const overlapping=taken.filter(t=>ini<t.fim&&fim>t.ini).length
      if(overlapping>=maxSim)return false
      return true
    })
  }

  const [agLoading,setAgLoading]=useState(false)
  const [agConfirm,setAgConfirm]=useState(false)

  // ── AGENDA VISUAL ────────────────────────────────────
  const [agendaDia,setAgendaDia]=useState(todayStr())
  const [fotoModal,setFotoModal]=useState(null) // URL da foto no popup
  const [finalizarModal,setFinalizarModal]=useState(null)
  const [finValor,setFinValor]=useState('')
  const [finPgto,setFinPgto]=useState('cash')
  const [finErr,setFinErr]=useState('')
  const [reagModal,setReagModal]=useState(false)
  const [reagAg,setReagAg]=useState(null)
  const [reagDmy,setReagDmy]=useState('')
  const [reagTime,setReagTime]=useState('')
  const [reagErr,setReagErr]=useState('')

  // Modal novo agendamento via slot livre
  const [novoAgModal,setNovoAgModal]=useState(false)
  const [novoAgSlot,setNovoAgSlot]=useState({dmy:'',time:''})
  const [novoAgCli,setNovoAgCli]=useState('')
  const [novoAgSrv,setNovoAgSrv]=useState('')
  const [novoAgErr,setNovoAgErr]=useState('')
  const [novoAgLoading,setNovoAgLoading]=useState(false)

  async function salvarNovoAg(){
    if(!novoAgCli||!novoAgSrv){setNovoAgErr('Selecione cliente e serviço');return}
    if(!isFuture(novoAgSlot.dmy,novoAgSlot.time)){setNovoAgErr('❌ Não é possível agendar em horário passado.');return}
    setNovoAgLoading(true);setNovoAgErr('')
    const s=agSrvs.find(x=>x.name===novoAgSrv)
    const{error}=await supabase.from('salon_bookings').insert({
      client_name:novoAgCli,
      service_name:novoAgSrv,
      professional_name:prof.full_name,
      booking_date:dmyToISO(novoAgSlot.dmy),
      start_time:novoAgSlot.time+':00',
      status:'scheduled',
      price_charged:s?.price||0,
      service_price:s?.price||0,
      duration_min:s?.duration_min||30,
    })
    setNovoAgLoading(false)
    if(error){setNovoAgErr('Erro: '+error.message);return}
    setNovoAgModal(false);setNovoAgCli('');setNovoAgSrv('')
    toast2('Agendamento criado! ✓');load()
  }

  // Slots de agenda visual para o dia selecionado
  function getAgendaVisual(dmy){
    const hi=toMin((prof.schedule_start||'08:00').slice(0,5))
    const hf=toMin((prof.schedule_end||'18:00').slice(0,5))
    const salonSlots=getSalonSlots(dmy)
    const agendados=rows.filter(a=>a.dmy===dmy&&a.status!=='cancelled')
    return SLOTS.filter(h=>h>=(prof.schedule_start||'08:00').slice(0,5)&&h<(prof.schedule_end||'18:00').slice(0,5)&&salonSlots.includes(h))
      .map(h=>{
        const ocupado=agendados.find(a=>{
          const ini=toMin(a.time),fim=ini+a.durMin
          return toMin(h)>=ini&&toMin(h)<fim
        })
        const passado=!isFuture(dmy,h)
        return{h,ocupado:ocupado||null,passado}
      })
  }

  // Slots livres para reagendamento
  function getSlotsReag(dmy,excludeId){
    if(!dmy)return[]
    if(!isDiaAberto(dmy))return[]
    const sc=getSalonSlots(dmy)
    const hi=(prof.schedule_start||'08:00').slice(0,5)
    const hf=(prof.schedule_end||'18:00').slice(0,5)
    const maxSim=prof.tipo==='cabelereiro'?2:1
    const ag=reagAg
    const dur=ag?.durMin||30
    const taken=ags.filter(a=>isoToDmy(a.booking_date)===dmy&&a.status!=='cancelled'&&a.id!==excludeId)
      .map(a=>{const d=Number(a.duration_min)||30;return{ini:toMin((a.start_time||'').slice(0,5)),fim:toMin((a.start_time||'').slice(0,5))+d}})
    return SLOTS.filter(h=>{
      if(h<hi||h>=hf)return false
      if(!sc.includes(h))return false
      if(!isFuture(dmy,h))return false
      const ini=toMin(h),fim=ini+dur
      if(fim>toMin(hf))return false
      const bloqueado=blocks.some(b=>{
        if(b.professional_name!==prof.full_name)return false
        if(b.block_date!==dmyToISO(dmy))return false
        const bIni=toMin((b.start_time||'').slice(0,5))
        const bFim=toMin((b.end_time||'').slice(0,5))
        return ini<bFim&&fim>bIni
      })
      if(bloqueado)return false
      return taken.filter(t=>ini<t.fim&&fim>t.ini).length<maxSim
    })
  }

  async function salvarFinalizar(){
    if(!finValor){setFinErr('Informe o valor cobrado');return}
    const val=Number(finValor),pct=prof.commission_pct||0
    const{error}=await supabase.from('salon_bookings').update({
      status:'completed',price_charged:val,payment_method:finPgto,
      commission_pct:pct,commission_value:Math.round(val*(pct/100)*100)/100,
      reference_photo:null
    }).eq('id',finalizarModal.id)
    if(error){setFinErr('Erro: '+error.message);return}
    setFinalizarModal(null);setFinValor('');setFinPgto('cash')
    toast2('Atendimento finalizado ✓');load()
  }

  async function salvarReag(){
    if(!reagDmy||!reagTime){setReagErr('Selecione data e horário');return}
    if(!isFuture(reagDmy,reagTime)){setReagErr('❌ Não é possível reagendar para horário passado.');return}
    setReagErr('')
    await supabase.from('salon_bookings').update({
      booking_date:dmyToISO(reagDmy),
      start_time:reagTime+':00'
    }).eq('id',reagAg.id)
    setReagModal(false);setReagAg(null)
    toast2('Reagendamento salvo! ✓');load()
  }

  function confirmarAgProf(){
    setAgErr('')
    if(!agForm.client_name||!agForm.service_name||!agForm.dmy||!agForm.time){setAgErr('Preencha todos os campos');return}
    setAgConfirm(true) // abre popup de confirmação
  }

  async function saveAgProf(){
    setAgConfirm(false)
    setAgLoading(true)
    const s=agSrvs.find(x=>x.name===agForm.service_name)
    // bloqueia se o salão estiver fechado neste dia
    if(!isDiaAberto(agForm.dmy)){
      setAgLoading(false)
      setAgErr('❌ O salão está fechado neste dia. Escolha outra data.')
      return
    }
    // validação final antes de salvar — regra inviolável
    const maxSimP=prof.tipo==='cabelereiro'?2:1
    const durP=Number(s?.duration_min)||30
    const iniP=toMin(agForm.time),fimP=iniP+durP
    const overlapP=ags.filter(a=>{
      if(a.professional_name!==prof.full_name)return false
      if(isoToDmy(a.booking_date)!==agForm.dmy)return false
      if(a.status==='cancelled')return false
      const sv=agSrvs.find(x=>x.name===a.service_name)
      const d=Number(a.duration_min)||Number(sv?.duration_min)||30
      const ai=toMin((a.start_time||'').slice(0,5))
      return iniP<ai+d&&fimP>ai
    }).length
    if(overlapP>=maxSimP){
      setAgLoading(false)
      setAgErr('❌ Conflito de horário — este período já está ocupado para '+prof.full_name)
      return
    }
    const{error}=await supabase.from('salon_bookings').insert({
      client_name:agForm.client_name,
      service_name:agForm.service_name,
      professional_name:prof.full_name,
      booking_date:dmyToISO(agForm.dmy),
      start_time:agForm.time+':00',
      status:'scheduled',
      price_charged:s?.price||0,
      service_price:s?.price||0,
      duration_min:s?.duration_min||30,
    })
    setAgLoading(false)
    if(error){setAgErr('Erro: '+error.message);return}
    shToast('Agendamento criado! ✓')
    setAgForm({client_name:'',service_name:'',dmy:todayStr(),time:''})
    load()
  }

  // ── ALTERAR SENHA ────────────────────────────────────
  const [senhaAtual,setSenhaAtual]=useState('')
  const [senhaNova,setSenhaNova]=useState('')
  const [senhaConf,setSenhaConf]=useState('')
  const [senhaErr,setSenhaErr]=useState('')
  const [senhaOk,setSenhaOk]=useState('')

  async function alterarSenha(){
    setSenhaErr('');setSenhaOk('')
    if(!senhaAtual){setSenhaErr('Informe a senha atual');return}
    if(!senhaNova||senhaNova.length<6){setSenhaErr('Nova senha deve ter pelo menos 6 caracteres');return}
    if(senhaNova!==senhaConf){setSenhaErr('As senhas não coincidem');return}
    try{
      const res=await fetch('/api/alterar-senha',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({tipo:'profissional',id:prof.id,senhaAtual,senhaNova})
      })
      const json=await res.json()
      if(!json.ok){setSenhaErr(json.erro||'Erro ao alterar');return}
      setSenhaOk('✅ Senha alterada com sucesso!')
      setSenhaAtual('');setSenhaNova('');setSenhaConf('')
    }catch(e){setSenhaErr('Erro de conexão. Tente novamente.')}
  }

  // ── NOTIFICAÇÕES ─────────────────────────────────────
  // Busca agendamentos recentes: criados nas últimas 48h OU cancelados nas últimas 48h
  const _hrs=ts=>ts?(Date.now()-new Date(ts).getTime())/3600000:99999
  const _quando=a=>Math.max(new Date(a.created_at||0).getTime(), a.cancelled_at?new Date(a.cancelled_at).getTime():0)
  const notifs=ags
    .filter(a=>_hrs(a.created_at)<=48||_hrs(a.cancelled_at)<=48)
    .sort((a,b)=>_quando(b)-_quando(a))

  return(
    <>
      <style>{G}</style>
      <style>{`body{background:${T.surfaceLow}!important;}.pw{max-width:680px;margin:0 auto;padding:24px 18px 60px;}`}</style>
      <div className="pw">
        <div className="card au" style={{marginBottom:16}}>
          <div style={{padding:'18px 22px',display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
            <div style={{display:'flex',alignItems:'center',gap:14}}>
              <div style={{width:50,height:50,borderRadius:'50%',background:`linear-gradient(135deg,${T.primaryLight},${T.primary})`,display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'Noto Serif,serif',fontSize:20,fontWeight:700,color:'white',flexShrink:0,boxShadow:`0 4px 16px rgba(119,90,25,.2)`}}>{(prof.full_name||'?')[0]}</div>
              <div>
                <div style={{fontFamily:'Noto Serif,serif',fontSize:20,fontWeight:600}}>Olá, {prof.full_name.split(' ')[0]}</div>
                <div style={{display:'flex',alignItems:'center',gap:8,marginTop:3,flexWrap:'wrap'}}>
                  <span style={{fontSize:11,color:T.onSurfaceLow}}>{prof.specialty}</span>
                  <Badge tipo={prof.tipo}/>
                  <span style={{fontSize:11,color:T.onSurfaceLow}}>{prof.commission_pct}% comissão</span>
                </div>
              </div>
            </div>
            <div style={{display:'flex',gap:8,alignItems:'center'}}>
              <div style={{padding:'6px 12px',background:T.primaryPale,borderRadius:20,fontSize:11,fontWeight:600,color:T.primary,whiteSpace:'nowrap'}}>{new Date().toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',month:'short'})}</div>
              <button onClick={()=>load()} style={{background:'none',border:`1px solid ${T.border||'rgba(119,90,25,.2)'}`,borderRadius:9,padding:'7px 11px',cursor:'pointer',fontSize:15,color:T.primary,fontWeight:600,transition:'background .18s'}} title="Atualizar dados">↻</button>
              <button onClick={onLogout} className="btn btn-ghost btn-sm">Sair</button>
            </div>
          </div>
        </div>

        <div className="kpi-grid au1">
          {[
            {l:'Hoje',v:todayRows.length,bar:Math.min(100,todayRows.length/10*100),delta:'agendamentos'},
            {l:'Finalizados',v:todayRows.filter(a=>a.status==='completed').length,bar:0,delta:'hoje'},
            {l:'Fat. Hoje',v:fmtCurrency(fatToday),bar:Math.min(100,fatToday/1000*100),delta:'faturado'},
            {l:'Com. Hoje',v:fmtCurrency(comToday),bar:Math.min(100,comToday/500*100),delta:'sua comissão'},
          ].map(k=>(
            <div key={k.l} className="kpi">
              <div className="kpi-l">{k.l}</div>
              <div className="kpi-v" style={{marginTop:8,fontSize:22}}>{k.v}</div>
              <div className="kpi-delta" style={{color:T.onSurfaceLow}}>{k.delta}</div>
            </div>
          ))}
        </div>

        <div className="card au2">
          <div className="tabs" style={{borderBottom:`1px solid ${T.surfaceLow}`}}>
            {tabs2.map(t=>(
              <button key={t.id} className={`tab${tab===t.id?' active':''}`} onClick={()=>setTab(t.id)}
                style={{position:'relative',display:'flex',alignItems:'center',gap:4}}>
                {t.ic} {t.label}
                {t.id==='pedidos'&&pendProf.length>0&&(
                  <span style={{background:'#b33a3a',color:'white',borderRadius:'50%',width:16,height:16,
                    fontSize:9,fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>
                    {pendProf.length}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div style={{padding:18}}>
            {ld&&<div style={{textAlign:'center',padding:32,color:T.onSurfaceLow,fontSize:13}}>Carregando…</div>}
            {!ld&&(<>
              {tab==='pedidos'&&(
              <div>
                {pendProf.length===0
                  ?<div style={{padding:32,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>
                    <div style={{fontSize:28,marginBottom:8}}>🎉</div>
                    Nenhuma solicitação pendente
                  </div>
                  :pendProf.map(a=>{
                    const dmy=isoToDmy(a.booking_date)
                    const time=(a.start_time||'').slice(0,5)
                    return(
                      <div key={a.id} style={{display:'flex',alignItems:'center',gap:12,padding:'14px 16px',
                        borderRadius:14,background:T.amberPale,border:`1px solid ${T.amber}22`,marginBottom:10}}>
                        <div style={{flex:1,minWidth:0}}>
                          <span style={{fontSize:10,fontWeight:700,letterSpacing:1.5,textTransform:'uppercase',color:T.amber}}>⏳ Aguardando aprovação</span>
                          <div style={{fontSize:14,fontWeight:700,marginTop:4}}>{a.client_name}</div>
                          <div style={{fontSize:12,color:T.onSurfaceLow,marginTop:2}}>{a.service_name}</div>
                          <div style={{fontSize:12,color:T.onSurfaceLow,marginTop:2}}>📅 {dmy} às {time}</div>
                          <div style={{fontSize:13,fontWeight:600,color:T.primary,marginTop:4}}>{fmtCurrency(Number(a.service_price)||0)}</div>
                          {a.reference_photo&&(
                            <div style={{marginTop:8}}>
                              <div style={{fontSize:10,fontWeight:700,color:T.primary,marginBottom:4}}>📎 Referência da cliente:</div>
                              <img src={a.reference_photo} alt="Referência"
                                style={{width:'100%',maxHeight:180,objectFit:'cover',borderRadius:10,border:`1px solid ${T.primaryPale}`}}/>
                            </div>
                          )}
                        </div>
                        <div style={{display:'flex',flexDirection:'column',gap:8,flexShrink:0}}>
                          <button className="btn btn-success btn-sm" onClick={async()=>{
                            await supabase.from('salon_bookings').update({status:'scheduled'}).eq('id',a.id)
                            toast2('Agendamento aprovado! ✓');load()
                          }}>✓ Aprovar</button>
                          <button className="btn btn-danger btn-sm" onClick={async()=>{
                            if(!window.confirm('Recusar esta solicitação?'))return
                            await supabase.from('salon_bookings').update({status:'cancelled',cancelled_at:new Date().toISOString()}).eq('id',a.id)
                            toast2('Solicitação recusada.');load()
                          }}>✕ Recusar</button>
                        </div>
                      </div>
                    )
                  })
                }
              </div>
            )}

            {tab==='hoje'&&(todayRows.length===0?<div style={{textAlign:'center',padding:'28px',color:T.onSurfaceLow,fontSize:13}}>Nenhum agendamento hoje 🌸</div>
              :todayRows.map(a=>(
                <div key={a.id} className={`ag-card${a.status==='completed'?' done':''}`}>
                  <div className="tp" style={{background:a.status==='completed'?T.successPale:T.primaryPale,minWidth:52}}>
                    <div style={{fontSize:12,fontWeight:700,color:a.status==='completed'?T.success:T.primary}}>{a.time}</div>
                    <div style={{fontSize:9,color:T.onSurfaceLow}}>{a.durMin}m</div>
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{a.cliName}</div>
                    <div style={{fontSize:11,color:T.onSurfaceLow}}>{a.srvName}</div>
                    {a.status==='completed'&&<div style={{fontSize:11,fontWeight:600,color:T.success}}>{fmtCurrency(a.paid)} · comissão {fmtCurrency(a.comVal)}</div>}
                  </div>
                  {a.status==='completed'?<span style={{fontSize:11,fontWeight:700,color:T.success,flexShrink:0}}>✓</span>
                  :<button className="btn btn-success btn-sm" onClick={()=>openM('fin',{...a,paid_val:a.price})}>✓ Finalizar</button>}
                </div>
              )))}

              {tab==='proximos'&&(nextRows.length===0?<div style={{textAlign:'center',padding:'28px',color:T.onSurfaceLow,fontSize:13}}>Nenhum agendamento próximo</div>
              :nextRows.map(a=>(
                <div key={a.id} className="ag-card">
                  <div className="tp" style={{background:T.primaryPale,minWidth:56}}>
                    <div style={{fontSize:10,fontWeight:600,color:T.primary}}>{a.dmy.slice(0,5)}</div>
                    <div style={{fontSize:12,fontWeight:700,color:T.primary}}>{a.time}</div>
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:13,fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{a.cliName}</div>
                    <div style={{fontSize:11,color:T.onSurfaceLow}}>{a.srvName}</div>
                  </div>
                  <div style={{display:'flex',flexDirection:'column',gap:4,alignItems:'flex-end',flexShrink:0}}>
                    <span className="bdg" style={{background:T.amberPale,color:T.amber}}>Agendado</span>
                    {a.refPhoto&&(
                      <button onClick={()=>setFotoModal(a.refPhoto)}
                        style={{padding:'3px 8px',background:T.primaryPale,border:`1px solid ${T.primary}44`,
                          borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:10,
                          fontWeight:700,color:T.primary,cursor:'pointer'}}>
                        📎 Ref.
                      </button>
                    )}
                    <button onClick={async()=>{
                      if(!window.confirm('Cancelar este atendimento?'))return
                      await supabase.from('salon_bookings').update({status:'cancelled',cancelled_at:new Date().toISOString()}).eq('id',a.id)
                      toast2('Atendimento cancelado.');load()
                    }} style={{padding:'3px 8px',background:'#fbeaea',border:'1px solid #e0a0a0',
                      borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:10,
                      fontWeight:700,color:'#b33a3a',cursor:'pointer'}}>
                      ✕ Cancelar
                    </button>
                  </div>
                </div>
              )))}

              {tab==='rendimentos'&&(<>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:16}}>
                  {[{l:'Fat. Mês',v:fmtCurrency(fatMonth)},{l:'Com. Mês',v:fmtCurrency(comMonth)}].map(k=>(
                    <div key={k.l} style={{background:T.primaryPale,borderRadius:14,padding:'16px 14px'}}>
                      <div style={{fontSize:9,fontWeight:700,letterSpacing:3,textTransform:'uppercase',color:T.primary,marginBottom:6,opacity:.7}}>{k.l}</div>
                      <div style={{fontFamily:'Noto Serif,serif',fontSize:24,fontWeight:700,color:T.primary}}>{k.v}</div>
                    </div>
                  ))}
                </div>
                <div style={{background:T.surfaceLow,borderRadius:14,padding:'14px 16px',marginBottom:16,display:'flex',alignItems:'center',gap:14}}>
                  <div style={{width:46,height:46,borderRadius:'50%',background:`linear-gradient(135deg,${T.primaryLight},${T.primary})`,display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'Noto Serif,serif',fontSize:17,fontWeight:700,color:'white',flexShrink:0}}>{prof.commission_pct}%</div>
                  <div><div style={{fontSize:13,fontWeight:600,marginBottom:2}}>Comissão atual: {prof.commission_pct}%</div><div style={{fontSize:11,color:T.onSurfaceLow,lineHeight:1.5}}>Fixada no fechamento — não muda retroativamente.</div></div>
                </div>
                {monthRows.length===0?<div style={{textAlign:'center',padding:20,color:T.onSurfaceLow,fontSize:13}}>Nenhum atendimento finalizado este mês</div>
                :monthRows.map(a=>(
                  <div key={a.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'12px 0',borderTop:`1px solid ${T.surfaceLow}`}}>
                    <div><div style={{fontSize:13,fontWeight:600}}>{a.srvName}</div><div style={{fontSize:11,color:T.onSurfaceLow}}>{a.cliName} · {a.dmy} · {a.comPct}%</div></div>
                    <div style={{textAlign:'right'}}><div style={{fontSize:11,color:T.onSurfaceLow}}>{fmtCurrency(a.paid)}</div><div style={{fontSize:14,fontWeight:700,color:T.primary}}>+{fmtCurrency(a.comVal)}</div></div>
                  </div>
                ))}
              </>)}

              {tab==='agenda'&&(()=>{
                const slots=getAgendaVisual(agendaDia)
                return(
                  <div>
                    {/* Seletor de dia */}
                    <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:16}}>
                      <input type="date" value={dmyToISO(agendaDia)||''} onChange={e=>setAgendaDia(isoToDmy(e.target.value))}
                        style={{flex:1,padding:'10px 14px',background:T.surfaceLow,border:'none',borderRadius:10,
                          fontFamily:'Manrope,sans-serif',fontSize:14,color:T.onSurface,outline:'none'}}/>
                      <button onClick={()=>setAgendaDia(todayStr())}
                        style={{padding:'10px 14px',background:T.primaryPale,border:'none',borderRadius:10,
                          fontFamily:'Manrope,sans-serif',fontSize:12,fontWeight:700,color:T.primary,cursor:'pointer',whiteSpace:'nowrap'}}>
                        Hoje
                      </button>
                    </div>
                    {/* Legenda */}
                    <div style={{display:'flex',gap:12,marginBottom:14,flexWrap:'wrap'}}>
                      {[{c:T.primaryPale,b:`1px solid ${T.primary}44`,l:'Ocupado'},
                        {c:T.surfaceLow,b:'1px solid #ddd',l:'Livre'},
                        {c:T.surfaceLow,b:'1px dashed #ccc',l:'Fora do salão'}].map(x=>(
                        <div key={x.l} style={{display:'flex',alignItems:'center',gap:6}}>
                          <div style={{width:14,height:14,borderRadius:4,background:x.c,border:x.b}}/>
                          <span style={{fontSize:11,color:T.onSurfaceLow}}>{x.l}</span>
                        </div>
                      ))}
                    </div>
                    {/* Grade de horários */}
                    {slots.length===0
                      ?<div style={{padding:32,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>
                        Salão fechado neste dia
                      </div>
                      :<div style={{display:'flex',flexDirection:'column',gap:6}}>
                        {slots.map(({h,ocupado,passado})=>(
                          <div key={h} style={{display:'flex',alignItems:'center',gap:10,
                            padding:'12px 14px',borderRadius:12,
                            background:ocupado?T.primaryPale:passado?'#f7f7f7':T.surfaceLow,
                            border:ocupado?`1px solid ${T.primary}44`:passado?'1px solid #e8e3db':'1px solid #e8e3db',
                            opacity:passado&&!ocupado?.5:1}}>
                            <div style={{fontSize:14,fontWeight:700,color:ocupado?T.primary:passado?'#ccc':T.onSurfaceLow,
                              minWidth:44,flexShrink:0}}>{h}</div>
                            {ocupado?(
                              <div style={{flex:1,minWidth:0}}>
                                <div style={{fontSize:13,fontWeight:700,color:T.onSurface,
                                  overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                                  {ocupado.cliName}
                                </div>
                                <div style={{fontSize:11,color:T.onSurfaceLow,marginTop:1}}>{ocupado.srvName}</div>

                              </div>
                            ):(
                              <div style={{flex:1,fontSize:12,color:passado?'#ccc':T.onSurfaceLow}}>
                                {passado?'Horário passado':'Horário livre'}
                              </div>
                            )}
                            {!ocupado&&!passado&&(
                              <button onClick={()=>{setNovoAgSlot({dmy:agendaDia,time:h});setNovoAgCli('');setNovoAgSrv('');setNovoAgErr('');setNovoAgModal(true)}}
                                style={{padding:'5px 12px',background:T.primaryPale,border:`1px solid ${T.primary}44`,
                                  borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:11,
                                  fontWeight:700,color:T.primary,cursor:'pointer',flexShrink:0,whiteSpace:'nowrap'}}>
                                ➕ Agendar
                              </button>
                            )}
                            {ocupado&&ocupado.status==='scheduled'&&(
                              <div style={{display:'flex',flexDirection:'column',gap:6,flexShrink:0}}>
                                {ocupado.status==='scheduled'&&(
                                  <button onClick={()=>setFinalizarModal({...ocupado})}
                                    style={{padding:'5px 12px',background:'#e8f5ec',border:'1px solid #3a7a4a44',
                                      borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:11,
                                      fontWeight:700,color:'#3a7a4a',cursor:'pointer',whiteSpace:'nowrap'}}>
                                    ✓ Finalizar
                                  </button>
                                )}
                                {ocupado.refPhoto&&ocupado.status!=='completed'&&(
                                  <button onClick={()=>setFotoModal(ocupado.refPhoto)}
                                    style={{padding:'5px 12px',background:T.primaryPale,border:`1px solid ${T.primary}44`,
                                      borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:11,
                                      fontWeight:700,color:T.primary,cursor:'pointer',whiteSpace:'nowrap'}}>
                                    📎 Referência
                                  </button>
                                )}
                                <button onClick={()=>{setReagAg(ocupado);setReagDmy(ocupado.dmy);setReagTime(ocupado.time);setReagModal(true)}}
                                  style={{padding:'5px 12px',background:'#fff',border:`1px solid ${T.primary}44`,
                                    borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:11,
                                    fontWeight:700,color:T.primary,cursor:'pointer',whiteSpace:'nowrap'}}>
                                  ✏️ Reagendar
                                </button>
                                <button onClick={async()=>{
                                  if(!window.confirm('Cancelar este atendimento?'))return
                                  await supabase.from('salon_bookings').update({status:'cancelled',cancelled_at:new Date().toISOString()}).eq('id',ocupado.id)
                                  toast2('Atendimento cancelado.');load()
                                }} style={{padding:'5px 12px',background:'#fbeaea',border:'1px solid #e0a0a0',
                                    borderRadius:8,fontFamily:'Manrope,sans-serif',fontSize:11,
                                    fontWeight:700,color:'#b33a3a',cursor:'pointer',whiteSpace:'nowrap'}}>
                                  ✕ Cancelar
                                </button>
                              </div>
                            )}
                            {ocupado&&<span style={{fontSize:10,padding:'3px 8px',borderRadius:20,flexShrink:0,
                              fontWeight:700,
                              background:ocupado.status==='completed'?T.successPale:ocupado.status==='pending'?T.amberPale:T.primaryPale,
                              color:ocupado.status==='completed'?T.success:ocupado.status==='pending'?T.amber:T.primary}}>
                              {ocupado.status==='completed'?'Finalizado':ocupado.status==='pending'?'Pendente':'Confirmado'}
                            </span>}
                          </div>
                        ))}
                      </div>
                    }
                  </div>
                )
              })()}

              {tab==='agendar'&&(<>
                <div style={{marginBottom:16}}>
                  <div style={{fontFamily:'Noto Serif,serif',fontSize:17,fontWeight:600,marginBottom:4}}>Novo Agendamento</div>
                  <div style={{fontSize:12,color:T.onSurfaceLow}}>Agende um serviço em sua própria agenda</div>
                </div>
                <Lbl c="Cliente *"/>
                <Sel v={agForm.client_name} set={AF('client_name')}>
                  <option value="">Selecionar cliente…</option>
                  {agClients.map(c=><option key={c.id} value={c.full_name}>{c.full_name}</option>)}
                </Sel>
                <Lbl c="Serviço *"/>
                <Sel v={agForm.service_name} set={v=>setAgForm(f=>({...f,service_name:v,time:''}))} >
                  <option value="">Selecionar serviço…</option>
                  {agSrvs.map(s=><option key={s.id} value={s.name}>{s.name} ({s.duration_min}min) — R$ {s.price}</option>)}
                </Sel>
                <Lbl c="Data *"/>
                <input type="date" value={dmyToISO(agForm.dmy)||''} onChange={e=>setAgForm(f=>({...f,dmy:isoToDmy(e.target.value),time:''}))} className="inp"/>
                <Lbl c="Horário *"/>
                <Sel v={agForm.time} set={AF('time')}>
                  <option value="">Selecionar…</option>
                  {freeSlotsProf(agForm.dmy).map(h=><option key={h} value={h}>{h}</option>)}
                </Sel>
                {agErr&&<Alert type="danger" c={agErr}/>}
                {agErr&&<Alert type="danger" c={agErr}/>}
                <button className="btn btn-primary" 
                  style={{width:'100%',marginTop:18,justifyContent:'center',opacity:agLoading?.7:1,cursor:agLoading?'not-allowed':'pointer'}} 
                  onClick={confirmarAgProf}
                  disabled={agLoading}>
                  {agLoading?'Salvando…':'Confirmar Agendamento'}
                </button>
              </>)}

              {tab==='notificacoes'&&(<>
                <div style={{marginBottom:16}}>
                  <div style={{fontFamily:'Noto Serif,serif',fontSize:17,fontWeight:600,marginBottom:4}}>Notificações</div>
                  <div style={{fontSize:12,color:T.onSurfaceLow}}>Agendamentos das últimas 48 horas</div>
                </div>
                {notifs.length===0
                  ? <div style={{textAlign:'center',padding:'28px',color:T.onSurfaceLow,fontSize:13}}>Nenhuma notificação recente 🔔</div>
                  : notifs.map(a=>{
                      const isoDate=isoToDmy(a.booking_date)
                      const time=(a.start_time||'').slice(0,5)
                      const cancelled=a.status==='cancelled'
                      const cli=agClients.find(c=>c.full_name===a.client_name)
                      return(
                        <div key={a.id} style={{
                          padding:'14px 16px',borderRadius:14,marginBottom:10,
                          background:cancelled?T.dangerPale:T.successPale,
                          border:`1px solid ${cancelled?T.danger+'22':T.success+'22'}`
                        }}>
                          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:6}}>
                            <span style={{fontSize:16}}>{cancelled?'❌':'✅'}</span>
                            <span style={{fontSize:12,fontWeight:700,color:cancelled?T.danger:T.success}}>
                              {cancelled?'Agendamento Cancelado':'Novo Agendamento'}
                            </span>
                            <span style={{fontSize:10,color:T.onSurfaceLow,marginLeft:'auto'}}>
                              {isoDate} às {time}
                            </span>
                          </div>
                          <div style={{fontSize:14,fontWeight:600,color:T.onSurface}}>{a.client_name}</div>
                          <div style={{fontSize:12,color:T.onSurfaceMed,marginTop:2}}>{a.service_name}</div>
                          {cli?.phone&&(
                            <div style={{fontSize:12,color:T.primary,marginTop:6,fontWeight:600}}>
                              📱 {cli.phone}
                            </div>
                          )}
                        </div>
                      )
                    })
                }
              </>)}

              {tab==='bloqueios'&&(<>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:14,flexWrap:'wrap',gap:8}}>
                  <span style={{fontSize:13,color:T.onSurfaceLow}}>Indisponibilidades na agenda</span>
                  <button className="btn btn-primary btn-sm" onClick={()=>openM('blk',{block_date:'',st:'',et:'',reason:''})}>+ Novo Bloqueio</button>
                </div>
                {blocks.length===0?<div style={{textAlign:'center',padding:28,color:T.onSurfaceLow,fontSize:13}}>Nenhum bloqueio cadastrado</div>
                :blocks.map(b=>(
                  <div key={b.id} style={{display:'flex',alignItems:'center',gap:12,padding:'13px',borderRadius:12,background:T.surfaceLow,marginBottom:8}}>
                    <div style={{width:46,height:46,borderRadius:12,background:T.surfaceMed,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',flexShrink:0}}>
                      <div style={{fontSize:10,fontWeight:600,color:T.onSurfaceMed}}>{isoToDmy(b.block_date).slice(0,5)}</div>
                      <div style={{fontSize:9,color:T.onSurfaceLow}}>{(b.start_time||'').slice(0,5)}</div>
                    </div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:600}}>{(b.start_time||'').slice(0,5)} – {(b.end_time||'').slice(0,5)}</div>
                      <div style={{fontSize:11,color:T.onSurfaceLow}}>{isoToDmy(b.block_date)} · {b.reason||'Sem motivo'}</div>
                    </div>
                    <div style={{display:'flex',gap:6,flexShrink:0}}>
                      <button className="btn btn-ghost btn-sm" onClick={()=>openM('blk',{...b,id:b.id,st:(b.start_time||'').slice(0,5),et:(b.end_time||'').slice(0,5)})}>✏️</button>
                      <button className="btn btn-danger btn-sm" onClick={()=>{if(window.confirm('Remover?'))supabase.from('salon_blocks').delete().eq('id',b.id).then(()=>{toast2('Removido!');load()})}}>✕</button>
                    </div>
                  </div>
                ))}
              </>)}

              {tab==='senha'&&(<>
                <div style={{marginBottom:20}}>
                  <div style={{fontFamily:'Noto Serif,serif',fontSize:17,fontWeight:600,marginBottom:4}}>Alterar Senha</div>
                  <div style={{fontSize:12,color:T.onSurfaceLow}}>Altere sua senha de acesso ao sistema</div>
                </div>
                <Lbl c="Senha atual *"/>
                <input type="password" value={senhaAtual} onChange={e=>{setSenhaAtual(e.target.value);setSenhaErr('');setSenhaOk('')}} placeholder="Senha atual" className="inp"/>
                <Lbl c="Nova senha *"/>
                <input type="password" value={senhaNova} onChange={e=>{setSenhaNova(e.target.value);setSenhaErr('');setSenhaOk('')}} placeholder="Mínimo 6 caracteres" className="inp"/>
                <Lbl c="Confirmar nova senha *"/>
                <input type="password" value={senhaConf} onChange={e=>{setSenhaConf(e.target.value);setSenhaErr('');setSenhaOk('')}} placeholder="Repita a nova senha" className="inp"/>
                {senhaErr&&<Alert type="danger" c={senhaErr}/>}
                {senhaOk&&<Alert type="success" c={senhaOk}/>}
                <button className="btn btn-primary" style={{width:'100%',marginTop:20,justifyContent:'center'}} onClick={alterarSenha}>
                  Salvar Nova Senha
                </button>
                <div style={{marginTop:12,fontSize:11,color:T.onSurfaceLow,textAlign:'center'}}>
                  Senha padrão inicial: 123456
                </div>
              </>)}

            </>)}
          </div>
        </div>
      </div>

      {/* MODAL CONFIRMAÇÃO AGENDAMENTO */}
      {agConfirm&&(()=>{
        const s=agSrvs.find(x=>x.name===agForm.service_name)
        return(
          <Modal title="Confirmar Agendamento" onClose={()=>setAgConfirm(false)}>
            <div style={{background:T.primaryPale,borderRadius:14,padding:'16px',marginBottom:4}}>
              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
                {[
                  ['Cliente',agForm.client_name],
                  ['Serviço',agForm.service_name],
                  ['Data',agForm.dmy],
                  ['Horário',agForm.time],
                  ['Duração',`${s?.duration_min||30} min`],
                  ['Valor',fmtCurrency(s?.price||0)],
                ].map(([l,v])=>(
                  <div key={l}>
                    <div style={{fontSize:9,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T.primary,opacity:.7,marginBottom:3}}>{l}</div>
                    <div style={{fontSize:13,fontWeight:600,color:T.onSurface}}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
            <Alert type="info" c="Verifique os dados antes de confirmar. Após salvo, o agendamento aparece na grade do admin."/>
            <div style={{display:'flex',gap:10,marginTop:18}}>
              <button className="btn btn-primary" style={{flex:1}} onClick={saveAgProf}>✓ Confirmar</button>
              <button className="btn btn-ghost" onClick={()=>setAgConfirm(false)}>Voltar</button>
            </div>
          </Modal>
        )
      })()}

      {modal==='fin'&&(
        <Modal title="Finalizar Atendimento" onClose={closeM}>
          <Alert type="success" c={<><strong>{form.cliName}</strong> — {form.srvName}<br/><span style={{fontSize:11,opacity:.8}}>{form.dmy} às {form.time}</span></>}/>
          <Lbl c="Valor do serviço"/><Inp v={fmtCurrency(form.price)} dis/>
          <Lbl c="Valor cobrado *"/><Inp v={form.paid_val} set={F('paid_val')} type="number" ph="Valor recebido"/>
          {form.paid_val&&<Alert type="info" c={`💎 Sua comissão (${prof.commission_pct}%): ${fmtCurrency(Number(form.paid_val)*(prof.commission_pct/100))}`}/>}
          <Lbl c="Pagamento"/><Sel v={form.payment_method||'cash'} set={F('payment_method')}><option value="cash">💵 Dinheiro</option><option value="pix">📱 PIX</option><option value="credit_card">💳 Crédito</option><option value="debit_card">💳 Débito</option></Sel>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1,background:'linear-gradient(135deg,#3a7a4a,#2e6040)'}} onClick={finalizar}>✓ Confirmar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {modal==='blk'&&(
        <Modal title={form.id?'Editar Bloqueio':'Bloquear Horário'} onClose={closeM}>
          <Alert type="amber" c="🚫 Horários bloqueados ficam indisponíveis para agendamento."/>
          <Lbl c="Data *"/><input type="date" min={todayISO()} value={form.block_date||''} onChange={e=>setForm(f=>({...f,block_date:e.target.value}))} className="inp"/>
          <Lbl c="Início *"/><Sel v={form.st||''} set={F('st')}><option value="">Selecionar…</option>{SLOTS.map(h=><option key={h}>{h}</option>)}</Sel>
          <Lbl c="Fim *"/><Sel v={form.et||''} set={F('et')}><option value="">Selecionar…</option>{SLOTS.filter(h=>h>(form.st||'00:00')).map(h=><option key={h}>{h}</option>)}</Sel>
          <Lbl c="Motivo (opcional)"/><Inp v={form.reason} set={F('reason')} ph="Ex: Consulta médica…"/>
          {ferr&&<Alert type="danger" c={ferr}/>}
          <div style={{display:'flex',gap:10,marginTop:20}}>
            <button className="btn btn-primary" style={{flex:1}} onClick={saveBlock}>Salvar</button>
            <button className="btn btn-ghost" onClick={closeM}>Cancelar</button>
          </div>
        </Modal>
      )}

      {/* Modal Novo Agendamento via Slot */}
      {novoAgModal&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',zIndex:200,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
          <div style={{background:'#fff',borderRadius:'24px 24px 0 0',padding:'28px 24px 36px',width:'100%',maxWidth:480}}>
            <div style={{fontFamily:'Noto Serif,serif',fontSize:18,fontWeight:700,marginBottom:4}}>➕ Novo Agendamento</div>
            <div style={{fontSize:12,color:T.onSurfaceLow,marginBottom:16}}>
              📅 {novoAgSlot.dmy} às {novoAgSlot.time}
            </div>
            <Lbl c="Cliente *"/>
            <Sel v={novoAgCli} set={setNovoAgCli}>
              <option value="">Selecionar cliente…</option>
              {agClients.map(c=><option key={c.id} value={c.full_name}>{c.full_name}</option>)}
            </Sel>
            <Lbl c="Serviço *"/>
            <Sel v={novoAgSrv} set={setNovoAgSrv}>
              <option value="">Selecionar serviço…</option>
              {agSrvs.map(s=><option key={s.id} value={s.name}>{s.name} ({s.duration_min}min) — {fmtCurrency(s.price)}</option>)}
            </Sel>
            {novoAgErr&&<Alert type="danger" c={novoAgErr}/>}
            <div style={{display:'flex',gap:10,marginTop:18}}>
              <button className="btn btn-ghost" style={{flex:1,justifyContent:'center'}} onClick={()=>setNovoAgModal(false)}>Cancelar</button>
              <button className="btn btn-primary" style={{flex:2,justifyContent:'center',opacity:novoAgLoading?.65:1}}
                onClick={salvarNovoAg} disabled={novoAgLoading}>
                {novoAgLoading?'Salvando…':'✓ Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Popup Foto de Referência */}
      {fotoModal&&(
        <div onClick={()=>setFotoModal(null)}
          style={{position:'fixed',inset:0,background:'rgba(0,0,0,.75)',zIndex:300,
            display:'flex',alignItems:'center',justifyContent:'center',padding:20}}>
          <div onClick={e=>e.stopPropagation()}
            style={{background:'#fff',borderRadius:20,overflow:'hidden',maxWidth:440,width:'100%'}}>
            <div style={{padding:'14px 18px',display:'flex',justifyContent:'space-between',alignItems:'center',
              borderBottom:'1px solid #f0ede8'}}>
              <span style={{fontWeight:700,fontSize:14}}>📎 Foto de Referência</span>
              <button onClick={()=>setFotoModal(null)}
                style={{background:'none',border:'none',cursor:'pointer',fontSize:20,color:'#aaa',padding:4}}>×</button>
            </div>
            <img src={fotoModal} alt="Referência"
              style={{width:'100%',maxHeight:460,objectFit:'contain',display:'block',background:'#fafafa'}}/>
          </div>
        </div>
      )}

      {/* Modal Finalizar Atendimento */}
      {finalizarModal&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',zIndex:200,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
          <div style={{background:'#fff',borderRadius:'24px 24px 0 0',padding:'28px 24px 36px',width:'100%',maxWidth:480}}>
            <div style={{fontFamily:'Noto Serif,serif',fontSize:18,fontWeight:700,marginBottom:4}}>✓ Finalizar Atendimento</div>
            <div style={{fontSize:12,color:T.onSurfaceLow,marginBottom:16}}>
              {finalizarModal.cliName} · {finalizarModal.srvName}
            </div>
            <div style={{background:T.primaryPale,borderRadius:12,padding:'12px 14px',marginBottom:16,fontSize:12,color:T.primary,fontWeight:600}}>
              📅 {finalizarModal.dmy} às {finalizarModal.time} · {fmtCurrency(finalizarModal.price)} previsto
            </div>
            <Lbl c="Valor cobrado *"/>
            <input type="number" value={finValor} onChange={e=>{setFinValor(e.target.value);setFinErr('')}}
              placeholder={String(finalizarModal.price)} className="inp" step="0.01"/>
            <Lbl c="Forma de pagamento"/>
            <Sel v={finPgto} set={setFinPgto}>
              <option value="cash">Dinheiro</option>
              <option value="card">Cartão</option>
              <option value="pix">Pix</option>
            </Sel>
            {finErr&&<Alert type="danger" c={finErr}/>}
            <div style={{display:'flex',gap:10,marginTop:18}}>
              <button className="btn btn-ghost" style={{flex:1,justifyContent:'center'}} onClick={()=>setFinalizarModal(null)}>Cancelar</button>
              <button className="btn btn-primary" style={{flex:2,justifyContent:'center',background:'linear-gradient(135deg,#3a7a4a,#2e6040)'}} onClick={salvarFinalizar}>
                ✓ Confirmar Finalização
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Reagendamento */}
      {reagModal&&reagAg&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,.45)',zIndex:200,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
          <div style={{background:'#fff',borderRadius:'24px 24px 0 0',padding:'28px 24px 36px',width:'100%',maxWidth:480}}>
            <div style={{fontFamily:'Noto Serif,serif',fontSize:18,fontWeight:700,marginBottom:4}}>✏️ Reagendar</div>
            <div style={{fontSize:12,color:T.onSurfaceLow,marginBottom:18}}>
              {reagAg.cliName} · {reagAg.srvName}
            </div>
            <div style={{background:T.primaryPale,borderRadius:12,padding:'12px 14px',marginBottom:16,fontSize:12,color:T.primary,fontWeight:600}}>
              📅 Atual: {reagAg.dmy} às {reagAg.time}
            </div>
            <Lbl c="Nova data *"/>
            <input type="date" min={todayISO()} value={dmyToISO(reagDmy)||''}
              onChange={e=>{setReagDmy(isoToDmy(e.target.value));setReagTime('')}}
              className="inp"/>
            <Lbl c="Novo horário *"/>
            {reagDmy&&(()=>{
              const slots=getSlotsReag(reagDmy,reagAg.id)
              return slots.length===0
                ?<div style={{padding:12,background:T.surfaceLow,borderRadius:10,fontSize:12,color:T.onSurfaceLow,textAlign:'center',marginBottom:16}}>
                  Nenhum horário disponível nesta data
                </div>
                :<div style={{display:'flex',flexWrap:'wrap',gap:8,marginBottom:16}}>
                  {slots.map(h=>(
                    <button key={h} onClick={()=>setReagTime(h)}
                      style={{padding:'8px 14px',borderRadius:10,border:'none',cursor:'pointer',
                        fontFamily:'Manrope,sans-serif',fontSize:12,fontWeight:700,
                        background:reagTime===h?T.primary:T.surfaceLow,
                        color:reagTime===h?'#fff':T.onSurface,
                        boxShadow:reagTime===h?'0 2px 8px rgba(119,90,25,.3)':'none'}}>
                      {h}
                    </button>
                  ))}
                </div>
            })()}
            {reagErr&&<Alert type="danger" c={reagErr}/>}
            <div style={{display:'flex',gap:10,marginTop:8}}>
              <button className="btn btn-ghost" style={{flex:1,justifyContent:'center'}} onClick={()=>setReagModal(false)}>Cancelar</button>
              <button className="btn btn-primary" style={{flex:2,justifyContent:'center'}} onClick={salvarReag}>Salvar Reagendamento</button>
            </div>
          </div>
        </div>
      )}

      {toast&&<div className="toast" style={{background:toast.ok?`linear-gradient(135deg,${T.success},#2e6040)`:`linear-gradient(135deg,${T.danger},#8b2020)`}}>{toast.m}</div>}
    </>
  )
}

// ══════════════════════════════════════════════════════
// COMPONENTE ALTERAR SENHA CLIENTE
// ══════════════════════════════════════════════════════
function AlterarSenhaCli({cliente}){
  const [senhaAtual,setSenhaAtual]=useState('')
  const [senhaNova,setSenhaNova]=useState('')
  const [senhaConf,setSenhaConf]=useState('')
  const [err,setErr]=useState('')
  const [ok,setOk]=useState('')

  async function salvar(){
    setErr('');setOk('')
    if(!senhaAtual){setErr('Informe a senha atual');return}
    if(!senhaNova||senhaNova.length<6){setErr('Nova senha deve ter pelo menos 6 caracteres');return}
    if(senhaNova!==senhaConf){setErr('As senhas não coincidem');return}
    try{
      const res=await fetch('/api/alterar-senha',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({tipo:'cliente',id:cliente.id,senhaAtual,senhaNova})
      })
      const json=await res.json()
      if(!json.ok){setErr(json.erro||'Erro ao alterar');return}
      setOk('✅ Senha alterada com sucesso!')
      setSenhaAtual('');setSenhaNova('');setSenhaConf('')
    }catch(e){setErr('Erro de conexão. Tente novamente.')}
  }

  return(
    <>
      <label className="lbl">Senha atual *</label>
      <input type="password" value={senhaAtual} onChange={e=>{setSenhaAtual(e.target.value);setErr('');setOk('')}} placeholder="Senha atual" className="inp"/>
      <label className="lbl">Nova senha *</label>
      <input type="password" value={senhaNova} onChange={e=>{setSenhaNova(e.target.value);setErr('');setOk('')}} placeholder="Mínimo 6 caracteres" className="inp"/>
      <label className="lbl">Confirmar nova senha *</label>
      <input type="password" value={senhaConf} onChange={e=>{setSenhaConf(e.target.value);setErr('');setOk('')}} onKeyDown={e=>e.key==='Enter'&&salvar()} placeholder="Repita a nova senha" className="inp"/>
      {err&&<div className="alert alert-danger" style={{marginTop:10}}>{err}</div>}
      {ok&&<div className="alert alert-success" style={{marginTop:10}}>{ok}</div>}
      <button className="btn btn-primary" style={{width:'100%',marginTop:16,justifyContent:'center'}} onClick={salvar}>
        Salvar Nova Senha
      </button>
      <div style={{marginTop:10,fontSize:11,color:'#7a7a6a',textAlign:'center'}}>Senha padrão: 1234</div>
    </>
  )
}

// ══════════════════════════════════════════════════════
// COMPONENTE FOTO DE REFERÊNCIA
// ══════════════════════════════════════════════════════
function FotoReferencia({onFoto}){
  const [preview,setPreview]=useState(null)
  const fileRef=useRef(null)
  const camRef=useRef(null)
  const T={primary:'#775a19',primaryPale:'#f5edd8',surfaceWhite:'#ffffff',onSurface:'#1a1c1a',onSurfaceLow:'#7a7a6a'}
  function handleFile(e){
    const file=e.target.files?.[0];if(!file)return
    const reader=new FileReader()
    reader.onload=ev=>{setPreview(ev.target.result);onFoto&&onFoto(ev.target.result)}
    reader.readAsDataURL(file)
  }
  function remover(){setPreview(null);onFoto&&onFoto(null)}
  return(
    <div style={{background:T.surfaceWhite,borderRadius:20,overflow:'hidden',marginBottom:16}}>
      <div style={{padding:'18px 22px'}}>
        <span style={{fontFamily:"'Noto Serif',serif",fontSize:17,fontWeight:600,color:T.onSurface}}>📸 Foto de Referência</span>
      </div>
      <div style={{padding:'0 20px 20px'}}>
        <div style={{fontSize:12,color:T.onSurfaceLow,marginBottom:14,lineHeight:1.6}}>
          Envie uma foto do estilo desejado. A profissional verá a referência ao atender seu pedido.
        </div>
        {!preview?(
          <div style={{display:'flex',gap:10}}>
            <input ref={fileRef} type="file" accept="image/*" style={{display:'none'}} onChange={handleFile}/>
            <input ref={camRef} type="file" accept="image/*" capture="environment" style={{display:'none'}} onChange={handleFile}/>
            <button onClick={()=>fileRef.current?.click()}
              style={{flex:1,padding:'12px 14px',background:T.primaryPale,border:'none',borderRadius:10,
                fontFamily:"'Manrope',sans-serif",fontSize:13,fontWeight:600,color:T.primary,cursor:'pointer'}}>
              🖼️ Galeria
            </button>
            <button onClick={()=>camRef.current?.click()}
              style={{flex:1,padding:'12px 14px',background:T.primaryPale,border:'none',borderRadius:10,
                fontFamily:"'Manrope',sans-serif",fontSize:13,fontWeight:600,color:T.primary,cursor:'pointer'}}>
              📸 Câmera
            </button>
          </div>
        ):(
          <div>
            <div style={{borderRadius:'14px 14px 0 0',overflow:'hidden',border:'2px solid #f5edd8',borderBottom:'none'}}>
              <img src={preview} alt="Referência" style={{width:'100%',maxHeight:280,objectFit:'cover',display:'block'}}/>
            </div>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',
              padding:'10px 14px',background:T.primaryPale,borderRadius:'0 0 12px 12px',
              border:'2px solid #f5edd8',borderTop:'none'}}>
              <span style={{fontSize:12,color:T.primary,fontWeight:600}}>✓ Foto adicionada ao pedido</span>
              <button onClick={remover} style={{background:'none',border:'none',cursor:'pointer',fontSize:12,color:T.onSurfaceLow,fontWeight:600}}>Remover</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════
// PORTAL DO CLIENTE
// ══════════════════════════════════════════════════════
// Foto da Morgane (public/morgane.jpg) — aparece no topo do portal e no card dela
const FOTO_MORGANE='/morgane.jpg'
const fotoDaProfissional=nome=>/morgane/i.test(nome||'')?FOTO_MORGANE:null

// "31/10/2026" → Date local ao meio-dia (evita pular de dia por fuso)
function dmyParaData(dmy){const[d,m,y]=(dmy||'').split('/').map(Number);return new Date(y||2000,(m||1)-1,d||1,12)}
function dataLonga(dmy){const s=dmyParaData(dmy).toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'});return s.charAt(0).toUpperCase()+s.slice(1)}
function dataCurta(dmy){return dmyParaData(dmy).toLocaleDateString('pt-BR',{day:'2-digit',month:'short'}).replace('.','')}
const mesCurto=dmy=>dmyParaData(dmy).toLocaleDateString('pt-BR',{month:'short'}).replace('.','')

// resistência progressiva ao puxar além do limite (rubber-band)
const elastico=(x,d=220,c=0.55)=>(x*d*c)/(d+c*Math.abs(x))
const reduzMovimento=()=>typeof window!=='undefined'&&!!window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches

// ══════════════════════════════════════════════════════
// FOLHA INFERIOR (bottom sheet) — entra e sai pelo mesmo caminho, segue o
// dedo 1:1, resiste ao puxar para cima e fecha com um "peteleco" para baixo
// ══════════════════════════════════════════════════════
function FolhaInferior({aberta,onFechar,titulo,children}){
  const [montada,setMontada]=useState(aberta)
  const [visivel,setVisivel]=useState(false)
  const folhaRef=useRef(null),veuRef=useRef(null),arrasto=useRef(null)
  const fecharRef=useRef(onFechar)
  fecharRef.current=onFechar

  useEffect(()=>{
    if(aberta){
      setMontada(true)
      let id2=0
      const id1=requestAnimationFrame(()=>{id2=requestAnimationFrame(()=>setVisivel(true))})
      return()=>{cancelAnimationFrame(id1);cancelAnimationFrame(id2)}
    }
    setVisivel(false)
    const t=setTimeout(()=>setMontada(false),460)
    return()=>clearTimeout(t)
  },[aberta])

  useEffect(()=>{
    if(!aberta)return
    const ant=document.body.style.overflow
    document.body.style.overflow='hidden'
    const tecla=e=>{if(e.key==='Escape')fecharRef.current()}
    window.addEventListener('keydown',tecla)
    return()=>{document.body.style.overflow=ant;window.removeEventListener('keydown',tecla)}
  },[aberta])

  function aoTocar(e){
    if(e.pointerType==='mouse'&&e.button!==0)return
    arrasto.current={y0:e.clientY,dy:0,hist:[{y:e.clientY,t:performance.now()}]}
    e.currentTarget.setPointerCapture(e.pointerId)
    if(folhaRef.current)folhaRef.current.style.transition='none'
    if(veuRef.current)veuRef.current.style.transition='none'
  }
  function aoMover(e){
    const a=arrasto.current;if(!a)return
    let dy=e.clientY-a.y0
    if(dy<0)dy=-elastico(-dy)
    a.dy=dy
    a.hist.push({y:e.clientY,t:performance.now()});if(a.hist.length>6)a.hist.shift()
    const f=folhaRef.current,v=veuRef.current
    if(f)f.style.transform=`translate3d(0,${dy}px,0)`
    if(f&&v)v.style.opacity=String(Math.max(0,Math.min(1,1-dy/(f.offsetHeight||400))))
  }
  function aoSoltar(){
    const a=arrasto.current;if(!a)return
    arrasto.current=null
    const p=a.hist[0],u=a.hist[a.hist.length-1]
    const vel=u.t>p.t?(u.y-p.y)/(u.t-p.t):0 // px/ms; positivo = para baixo
    const f=folhaRef.current,v=veuRef.current
    if(f){f.style.transition='';f.style.transform=''}
    if(v){v.style.transition='';v.style.opacity=''}
    if(a.dy>120||vel>0.5)fecharRef.current()
  }

  if(!montada)return null
  return(
    <>
      <div ref={veuRef} className={`cp-veu${visivel?' on':''}`} onClick={()=>fecharRef.current()}/>
      <div ref={folhaRef} className={`cp-folha${visivel?' on':''}`} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className="cp-pega" onPointerDown={aoTocar} onPointerMove={aoMover} onPointerUp={aoSoltar} onPointerCancel={aoSoltar}><span/></div>
        {children}
      </div>
    </>
  )
}

// ── LIQUID GLASS ─────────────────────────────────────
// Vidro no estilo da Apple, só com CSS (funciona em iPhone, Android e
// computador): fosco translúcido que realça a cor do que está atrás,
// borda que pega luz, reflexo no alto e, ao tocar, o vidro cresce e
// acende no ponto do dedo. Quem pede "reduzir transparência" vê sólido.
const VIDRO_CSS=`
  .vidro{isolation:isolate;-webkit-backdrop-filter:blur(12px) saturate(185%);backdrop-filter:blur(12px) saturate(185%);
    transition:transform .5s cubic-bezier(.34,1.56,.64,1),box-shadow .3s ease;}
  .vidro::before,.vidro::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:-1;}
  .vidro::before{background:radial-gradient(130% 80% at 28% -12%,rgba(255,255,255,.4),rgba(255,255,255,0) 58%);}
  .vidro::after{padding:1px;
    background:linear-gradient(135deg,rgba(255,255,255,.88),rgba(255,255,255,.14) 36%,rgba(255,255,255,.05) 62%,rgba(255,240,214,.6));
    -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;
    mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);}
  button.vidro:active{transform:scale(1.07);transition-duration:.16s;}
  button.vidro:active::before{background:radial-gradient(70px circle at var(--tx,50%) var(--ty,50%),rgba(255,255,255,.6),rgba(255,255,255,0) 72%),
    radial-gradient(130% 80% at 28% -12%,rgba(255,255,255,.4),rgba(255,255,255,0) 58%);}
  .vidro-escuro{color:#fbf1de;background:linear-gradient(180deg,rgba(255,255,255,.15),rgba(255,255,255,.03)),rgba(20,13,7,.32);
    box-shadow:inset 0 1px 1px rgba(255,255,255,.32),inset 0 -1px 1px rgba(255,255,255,.08),0 12px 30px -10px rgba(0,0,0,.6);}
  .vidro-claro{background:linear-gradient(180deg,rgba(255,255,255,.66),rgba(255,255,255,.3));
    box-shadow:inset 0 1px 1px rgba(255,255,255,.95),inset 0 -1px 1px rgba(255,255,255,.4),0 10px 26px -10px rgba(70,45,15,.32),0 1px 2px rgba(70,45,15,.07);}
  @media (prefers-reduced-transparency:reduce){
    .vidro{-webkit-backdrop-filter:none;backdrop-filter:none;}
    .vidro-escuro{background:#2a1e12;} .vidro-claro{background:#fffdf9;}
  }
  @media (prefers-reduced-motion:reduce){button.vidro:active{transform:none;}}
`
// guarda onde o dedo encostou, para o vidro acender naquele ponto
function useBrilhoVidro(){
  useEffect(()=>{
    const f=e=>{
      const el=e.target&&e.target.closest&&e.target.closest('.vidro');if(!el)return
      const r=el.getBoundingClientRect()
      el.style.setProperty('--tx',(e.clientX-r.left)+'px');el.style.setProperty('--ty',(e.clientY-r.top)+'px')
    }
    document.addEventListener('pointerdown',f,{passive:true})
    return()=>document.removeEventListener('pointerdown',f)
  },[])
}

function PortalCliente({cliente,onLogout,salonName='Morgane Faoli Nail Style'}){
  const [tab,setTab]=useState('loja')
  const [srvs,setSrvs]=useState([])
  const [profs,setProfs]=useState([])
  const [ags,setAgs]=useState([])
  const [todosAgs,setTodosAgs]=useState([])
  const [todosBlocks,setTodosBlocks]=useState([])
  const [selProf,setSelProf]=useState(null)
  const [selSrv,setSelSrv]=useState(null)
  const [selDmy,setSelDmy]=useState(todayStr())
  const [selTime,setSelTime]=useState('')
  const [fotoPreview,setFotoPreview]=useState(null)
  const [fotoBase64,setFotoBase64]=useState(null)
  const [err,setErr]=useState('')
  const [sending,setSending]=useState(false)
  const [showConfirm,setShowConfirm]=useState(false)
  const [fotoPopup,setFotoPopup]=useState(null)
  // Loja (Marketplace de Joias na visão da cliente)
  const [portalJoias,setPortalJoias]=useState(DEFAULT_JOIAS)
  const [lojaCat,setLojaCat]=useState('Todas')
  const [lojaSel,setLojaSel]=useState(null)
  useEffect(()=>{ let v=true; const L=()=>carregarJoias().then(c=>{if(v)setPortalJoias(c&&Array.isArray(c.itens)?c:DEFAULT_JOIAS)}); L(); const t=setInterval(L,5*60*1000); return()=>{v=false;clearInterval(t)} },[])
  const [sucesso,setSucesso]=useState(false)
  const [rolou,setRolou]=useState(false)
  useBrilhoVidro()
  const fileRef=useRef(null)
  const gota=useRef({ultimo:null,n:-1})
  const enviandoRef=useRef(false)
  const heroRef=useRef(null),ultimaFotoRef=useRef(null),segRef=useRef(null),passoSrvRef=useRef(null),passoDataRef=useRef(null),rolouRef=useRef(false)
  const [,setFuncTick]=useState(0)
  const [portal,setPortal]=useState(DEFAULT_PORTAL)

  const recarregarAgenda=()=>supabase.from('salon_bookings').select('*').neq('status','cancelled').then(({data})=>setTodosAgs(data||[]))
  const recarregarMinhas=()=>supabase.from('salon_bookings').select('*').eq('client_name',cliente.full_name).order('booking_date','desc').then(({data})=>setAgs(data||[]))

  useEffect(()=>{
    carregarFuncionamento().then(()=>setFuncTick(t=>t+1))
    carregarPortal().then(setPortal)
    supabase.from('services').select('*').eq('active',true).order('name').then(({data})=>setSrvs(data||[]))
    supabase.from('salon_professionals').select('*').eq('active',true).order('full_name').then(({data})=>setProfs(data||[]))
    recarregarMinhas()
    recarregarAgenda()
    supabase.from('salon_blocks').select('*').then(({data})=>setTodosBlocks(data||[]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[cliente.full_name])

  // Só uma profissional atende? Então não há o que perguntar: ela já vem escolhida.
  // (Se um dia entrar outra, a pergunta "Com quem?" volta sozinha.)
  const profUnica=profs.length===1
  useEffect(()=>{ if(profUnica&&!selProf)setSelProf(profs[0]) },[profUnica,selProf,profs])
  const nPasso=n=>n-(profUnica?1:0)

  // barra de status do celular na cor do topo do portal
  useEffect(()=>{
    let m=document.querySelector('meta[name="theme-color"]')
    const criado=!m
    if(!m){m=document.createElement('meta');m.name='theme-color';document.head.appendChild(m)}
    const ant=m.content
    m.content='#FBF8F3'
    return()=>{if(criado)m.remove();else m.content=ant}
  },[])

  // parallax da foto + cabeçalho que ganha corpo ao rolar (só transform/opacity)
  useEffect(()=>{
    const reduz=reduzMovimento()
    let raf=0
    const quadro=()=>{
      raf=0
      const y=window.scrollY
      if(!reduz&&heroRef.current)heroRef.current.style.setProperty('--sy',String(Math.min(Math.max(y,0),640)))
      const r=y>24
      if(r!==rolouRef.current){rolouRef.current=r;setRolou(r)}
    }
    const aoRolar=()=>{if(!raf)raf=requestAnimationFrame(quadro)}
    window.addEventListener('scroll',aoRolar,{passive:true})
    quadro()
    return()=>{window.removeEventListener('scroll',aoRolar);cancelAnimationFrame(raf)}
  },[])

  function rolarAte(ref){
    requestAnimationFrame(()=>requestAnimationFrame(()=>ref.current?.scrollIntoView({behavior:reduzMovimento()?'auto':'smooth',block:'start'})))
  }
  function trocarTab(id){
    if(id===tab)return
    setTab(id)
    const seg=segRef.current
    if(seg){
      const topo=seg.getBoundingClientRect().top+window.scrollY-76
      if(window.scrollY>topo)window.scrollTo({top:topo,behavior:reduzMovimento()?'auto':'smooth'})
    }
  }

  // Serviços filtrados pelo tipo do profissional selecionado
  const srvsDoProf=selProf?srvs.filter(s=>!selProf.tipo||s.tipo===selProf.tipo||!s.tipo):srvs

  // a agenda da profissional está fechada o dia todo? (nenhum horário do salão fica livre)
  const diaFechadoProf=dmy=>{
    if(!selProf)return false
    const iso=dmyToISO(dmy)
    const bl=todosBlocks.filter(b=>b.professional_name===selProf.full_name&&b.block_date===iso)
    if(!bl.length)return false
    const hi=(selProf.schedule_start||'08:00').slice(0,5),hf=(selProf.schedule_end||'18:00').slice(0,5)
    return !getSalonSlots(dmy).some(h=>h>=hi&&h<hf&&!bl.some(b=>h>=(b.start_time||'').slice(0,5)&&h<(b.end_time||'').slice(0,5)))
  }

  // próximos 30 dias para a faixa de datas
  const dias=[]
  {
    const base=new Date();base.setHours(12,0,0,0)
    for(let i=0;i<30;i++){
      const x=new Date(base);x.setDate(base.getDate()+i)
      const dmy=`${String(x.getDate()).padStart(2,'0')}/${String(x.getMonth()+1).padStart(2,'0')}/${x.getFullYear()}`
      dias.push({dmy,n:x.getDate(),sem:i===0?'hoje':x.toLocaleDateString('pt-BR',{weekday:'short'}).replace('.',''),mes:x.toLocaleDateString('pt-BR',{month:'short'}).replace('.',''),aberto:isDiaAberto(dmy)&&!diaFechadoProf(dmy)})
    }
  }
  const primeiroDiaAberto=()=>(dias.find(d=>d.aberto)||{dmy:todayStr()}).dmy
  const dataForaDaFaixa=selDmy&&!dias.some(d=>d.dmy===selDmy)

  function getSlotsLivres(dmy){
    if(!selProf||!dmy||!selSrv)return[]
    if(!isDiaAberto(dmy))return[]
    const sc=getSalonSlots(dmy)
    const hi=(selProf.schedule_start||'08:00').slice(0,5)
    const hf=(selProf.schedule_end||'18:00').slice(0,5)
    const maxSim=selProf.tipo==='cabelereiro'?2:1
    const dur=Number(selSrv.duration_min)||30
    const taken=todosAgs.filter(a=>a.professional_name===selProf.full_name&&isoToDmy(a.booking_date)===dmy)
      .map(a=>{const d2=Number(a.duration_min)||30;return{ini:toMin((a.start_time||'').slice(0,5)),fim:toMin((a.start_time||'').slice(0,5))+d2}})
    return SLOTS.filter(h=>{
      if(h<hi||h>=hf)return false
      if(!sc.includes(h))return false
      if(!isFuture(dmy,h))return false
      const ini=toMin(h),fim=ini+dur
      if(fim>toMin(hf))return false
      const bloqueado=todosBlocks.some(b=>{
        if(b.professional_name!==selProf.full_name)return false
        if(b.block_date!==dmyToISO(dmy))return false
        const bIni=toMin((b.start_time||'').slice(0,5))
        const bFim=toMin((b.end_time||'').slice(0,5))
        return ini<bFim&&fim>bIni
      })
      if(bloqueado)return false
      return taken.filter(t=>ini<t.fim&&fim>t.ini).length<maxSim
    })
  }

  const slotsLivres=getSlotsLivres(selDmy)
  const turnos=[['Manhã',h=>h<'12:00'],['Tarde',h=>h>='12:00'&&h<'18:00'],['Noite',h=>h>='18:00']]
    .map(([nome,f])=>[nome,slotsLivres.filter(f)]).filter(([,lista])=>lista.length)

  function handleFoto(e){
    const f=e.target.files?.[0];if(!f)return
    const r=new FileReader()
    r.onload=ev=>{setFotoPreview(ev.target.result);setFotoBase64(ev.target.result)}
    r.readAsDataURL(f)
  }

  async function confirmar(){
    if(enviandoRef.current)return
    enviandoRef.current=true
    try{ await confirmarAgora() }finally{ enviandoRef.current=false }
  }
  async function confirmarAgora(){
    setSending(true);setErr('')
    const{error}=await supabase.from('salon_bookings').insert({
      client_name:cliente.full_name,
      service_name:selSrv.name,
      professional_name:selProf.full_name,
      booking_date:dmyToISO(selDmy),
      start_time:selTime+':00',
      status:'pending',
      price_charged:selSrv.price||0,
      service_price:selSrv.price||0,
      duration_min:selSrv.duration_min||30,
      reference_photo:fotoBase64||null,
    })
    setSending(false)
    if(error){
      // ex.: o horário acabou de ser ocupado por outra cliente
      setErr(error.message||'Não foi possível enviar. Tente novamente.')
      setShowConfirm(false);setSelTime('')
      recarregarAgenda()
      return
    }
    setShowConfirm(false)
    setSucesso(true)
    try{navigator.vibrate&&navigator.vibrate(12)}catch{}
    setSelProf(null);setSelSrv(null);setSelDmy(todayStr());setSelTime('');setFotoPreview(null);setFotoBase64(null)
    recarregarMinhas();recarregarAgenda()
    setTimeout(()=>{setSucesso(false);setTab('historico');window.scrollTo({top:0,behavior:reduzMovimento()?'auto':'smooth'})},2400)
  }

  const minhasAgs=ags.map(a=>({
    id:a.id,dmy:isoToDmy(a.booking_date),time:(a.start_time||'').slice(0,5),
    srvName:a.service_name,profName:a.professional_name,status:a.status,price:Number(a.service_price)||0,
    refPhoto:a.reference_photo||null
  }))
  const hojeISO=todayISO(),anoAtual=hojeISO.slice(0,4)
  const mesDoCard=dmy=>mesCurto(dmy)+(dmy.slice(6)!==anoAtual?` ${dmy.slice(8)}`:'')
  const proximas=minhasAgs
    .filter(a=>(a.status==='pending'||a.status==='scheduled')&&dmyToISO(a.dmy)>=hojeISO)
    .sort((a,b)=>(dmyToISO(a.dmy)+a.time).localeCompare(dmyToISO(b.dmy)+b.time))
  const anteriores=minhasAgs.filter(a=>!proximas.includes(a))
  const statusInfo=s=>{
    if(s==='pending')  return{label:'Aguardando',bg:'#fdf3e0',color:'#8a6020'}
    if(s==='scheduled')return{label:'Confirmado',bg:'#e8f5ec',color:'#3a7a4a'}
    if(s==='completed')return{label:'Finalizado',bg:'#eef1ec',color:'#5d6f58'}
    if(s==='cancelled')return{label:'Cancelado',bg:'#fbeaea',color:'#b33a3a'}
    return{label:s,bg:'#f4f3f1',color:'#7a7a6a'}
  }

  if(fotoPopup)ultimaFotoRef.current=fotoPopup
  const pronto=!!(selProf&&selSrv&&selDmy&&selTime)
  const primeiroNome=(cliente.full_name||'').split(' ')[0]
  const TABS=[{id:'loja',l:'Loja'},{id:'agendar',l:'Agendar'},{id:'historico',l:'Reservas'},{id:'sobre',l:'Sobre'}]
  const lojaAtivasOrd=ordenaJoias((portalJoias.itens||[]).filter(j=>j&&j.ativo!==false))
  const LOJA_CATS=['Todas',...JOIAS_CAT_ORDER.filter(c=>lojaAtivasOrd.some(j=>j.categoria===c))]
  const lojaItens=lojaCat==='Todas'?lojaAtivasOrd:lojaAtivasOrd.filter(j=>j.categoria===lojaCat)
  const waDig=((portalJoias.whatsapp||'').replace(/\D/g,''))||WA_MORGANE
  const waLojaLink=waDig.length>=10?(j)=>`https://wa.me/55${waDig}?text=${encodeURIComponent('Oi Morgane! Tenho interesse na peça '+j.nome+' ('+fmtCurrency(j.preco)+'). Está disponível?')}`:null
  const lojaIdx=lojaSel?lojaItens.findIndex(x=>x.slug===lojaSel.slug):-1
  const irPeca=(dir)=>{ if(lojaIdx<0||lojaItens.length<2)return; const n=(lojaIdx+dir+lojaItens.length)%lojaItens.length; setLojaSel(lojaItens[n]) }
  const compartilharPeca=(j)=>{ const txt='Olha essa peça da Morgane Joias 💍\n'+j.nome+' — '+fmtCurrency(j.preco); if(navigator.share){navigator.share({title:j.nome,text:txt}).catch(()=>{})} else {window.open('https://wa.me/?text='+encodeURIComponent(txt),'_blank')} }
  const iTab=Math.max(0,TABS.findIndex(t=>t.id===tab))
  // a gota de vidro estica a cada troca de aba (alterna o nome da animação para ela tocar de novo)
  if(gota.current.ultimo!==iTab){gota.current.ultimo=iTab;gota.current.n++}

  const css=`${VIDRO_CSS}
    body{background:#FBF8F3!important;margin:0;}
    .cp-root{--ink:#2a2017;--ink2:#7d6c55;--ink3:#b0a089;--ouro:#9A7D56;--ouro2:#C5A880;--hair:rgba(154,125,86,.16);
      --mola:cubic-bezier(.32,.72,0,1);--saida:cubic-bezier(.16,1,.3,1);min-height:100dvh;color:var(--ink);}
    .cp-root input,.cp-root select,.cp-root textarea,.cp-root .inp{font-size:16px;}

    /* ── Cabeçalho: vidro fosco sobre a foto ── */
    .cp-hdr{position:fixed;top:0;left:0;right:0;z-index:120;padding-top:env(safe-area-inset-top,0px);}
    .cp-hdr::before{content:'';position:absolute;left:0;right:0;top:0;bottom:-22px;z-index:-1;pointer-events:none;opacity:0;
      background:linear-gradient(to bottom,rgba(251,248,243,.82) 45%,rgba(251,248,243,0));
      -webkit-backdrop-filter:blur(10px) saturate(160%);backdrop-filter:blur(10px) saturate(160%);
      -webkit-mask-image:linear-gradient(to bottom,#000 55%,transparent);mask-image:linear-gradient(to bottom,#000 55%,transparent);
      transition:opacity .35s var(--saida);}
    .cp-quem{position:relative;display:flex;align-items:center;gap:10px;min-width:0;padding:4px 18px 4px 4px;border-radius:999px;}
    .cp-hdr.solid::before{opacity:1;}
    .cp-hdr-in{max-width:520px;margin:0 auto;height:58px;padding:0 18px;display:flex;align-items:center;justify-content:space-between;}
    .cp-av{width:38px;height:38px;border-radius:50%;flex-shrink:0;background:linear-gradient(135deg,var(--ouro2),var(--ouro));display:flex;align-items:center;justify-content:center;
      font-family:'Noto Serif',serif;font-weight:700;font-size:16px;color:#fff;box-shadow:0 4px 12px rgba(154,125,86,.35),inset 0 1px 0 rgba(255,255,255,.35);}
    .cp-ola{font-size:11px;color:var(--ink2);font-weight:600;}
    .cp-nome{font-size:15px;font-weight:800;color:var(--ink);letter-spacing:-.2px;}
    .cp-sair{position:relative;height:46px;border:0;color:#a0453b;font-family:'Manrope',sans-serif;font-size:13px;font-weight:700;
      padding:0 20px;border-radius:999px;cursor:pointer;}

    /* ── Topo: a Morgane se dissolvendo no fundo ── */
    .cp-hero{position:relative;width:100%;height:440px;height:clamp(380px,56svh,500px);overflow:hidden;}
    .cp-hero-brilho{position:absolute;inset:0;background:radial-gradient(60% 52% at 50% 36%,rgba(226,181,105,.28),transparent 72%),radial-gradient(46% 40% at 0% 92%,rgba(238,199,179,.50),transparent 72%),radial-gradient(46% 40% at 100% 86%,rgba(238,199,179,.38),transparent 72%);}
    .cp-hero-media{position:absolute;top:calc(env(safe-area-inset-top,0px) + 40px);bottom:0;left:0;right:0;margin:0 auto;width:min(100%,540px);animation:cp-materializa 1.2s var(--saida) both;}
    .cp-hero-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 16%;
      -webkit-mask-image:radial-gradient(72% 80% at 50% 40%,#000 50%,transparent 100%);mask-image:radial-gradient(72% 80% at 50% 40%,#000 50%,transparent 100%);
      transform:translate3d(0,calc(var(--sy,0) * .32px),0) scale(calc(1 + var(--sy,0) * .00025));opacity:calc(1 - var(--sy,0) / 560);will-change:transform,opacity;}
    @media (min-width:541px){
      .cp-hero-img{-webkit-mask-image:radial-gradient(ellipse 50% 68% at 50% 40%,#000 52%,transparent 100%);mask-image:radial-gradient(ellipse 50% 68% at 50% 40%,#000 52%,transparent 100%);}
    }
    .cp-hero-topo{position:absolute;left:0;right:0;top:0;height:calc(128px + env(safe-area-inset-top,0px));pointer-events:none;
      background:linear-gradient(to bottom,#FBF8F3 0%,#FBF8F3 36%,rgba(251,248,243,0) 100%);}
    .cp-hero-luz{position:absolute;inset:0;pointer-events:none;mix-blend-mode:soft-light;background:radial-gradient(70% 50% at 72% 14%,rgba(255,214,150,.55),transparent 70%);}
    .cp-hero-veu{position:absolute;inset:0;pointer-events:none;background:linear-gradient(to bottom,rgba(251,248,243,0) 58%,rgba(251,248,243,.72) 80%,#FBF8F3 97%);}
    .cp-hero-txt{position:relative;z-index:2;max-width:520px;margin:-86px auto 0;padding:0 20px;text-align:center;}
    .cp-eyebrow{font-size:10px;font-weight:800;letter-spacing:5px;text-transform:uppercase;color:var(--ouro);animation:cp-sobe .9s .35s var(--saida) both;}
    .cp-assinatura{font-family:'Parisienne',cursive;font-size:56px;line-height:1.08;margin:2px 0 0;animation:cp-sobe 1s .45s var(--saida) both;
      background:linear-gradient(135deg,#d9b46e 0%,#b8862f 48%,#8e6420 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:#a9781f;}
    .cp-hero-sub{font-size:13px;color:var(--ink2);font-weight:500;margin-top:2px;animation:cp-sobe 1s .55s var(--saida) both;}
    @keyframes cp-materializa{from{opacity:0;transform:scale(1.06);filter:blur(8px)}to{opacity:1;transform:none;filter:none}}
    @keyframes cp-sobe{from{opacity:0;transform:translate3d(0,10px,0)}to{opacity:1;transform:none}}
    @keyframes cp-entra{from{opacity:0;transform:translate3d(0,14px,0)}to{opacity:1;transform:none}}

    .cp-main{max-width:520px;margin:0 auto;padding:4px 18px 48px;transition:padding-bottom .4s var(--mola);}
    .cp-main.com-cta{padding-bottom:132px;}

    /* ── Abas: controle segmentado com pílula deslizante ── */
    .cp-seg{position:relative;display:grid;grid-template-columns:repeat(3,1fr);padding:4px;border-radius:999px;margin:18px 0 24px;
      background:rgba(154,125,86,.10);box-shadow:inset 0 1px 2px rgba(70,45,15,.08),inset 0 0 0 1px rgba(154,125,86,.05);}
    .cp-seg-pilula{position:absolute;top:4px;bottom:4px;left:4px;width:calc((100% - 8px) / 3);border-radius:999px;transition:transform .5s var(--mola);}
    .cp-seg-pilula.vidro-claro{background:linear-gradient(180deg,rgba(255,255,255,.95),rgba(255,253,249,.7));}
    .cp-seg-pilula.gota0{animation:cp-gota0 .55s var(--mola);}
    .cp-seg-pilula.gota1{animation:cp-gota1 .55s var(--mola);}
    @keyframes cp-gota0{0%{scale:1 1}35%{scale:1.1 .9}100%{scale:1 1}}
    @keyframes cp-gota1{0%{scale:1 1}35%{scale:1.1 .9}100%{scale:1 1}}
    .cp-seg button{position:relative;z-index:1;border:none;background:none;padding:11px 4px;font-family:'Manrope',sans-serif;font-size:13px;font-weight:700;
      color:var(--ink2);cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;transition:color .25s,transform .12s ease-out;}
    .cp-seg button.on{color:var(--ink);}
    .cp-seg button:active{transform:scale(.96);}
    .cp-bolinha{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:linear-gradient(135deg,#d9b46e,#9A7D56);color:#fff;font-size:10px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;}

    .cp-pane{animation:cp-entra .5s var(--saida) both;}

    /* ── Cartão promocional editável pelo admin ── */
    .cp-promo{position:relative;border-radius:26px;overflow:hidden;margin-bottom:26px;padding:24px 20px 20px;
      background:radial-gradient(120% 80% at 100% 0%,rgba(226,181,105,.30),transparent 55%),linear-gradient(150deg,#f8ece1 0%,#f3d9c8 55%,#eec7b3 100%);
      border:1px solid rgba(201,153,47,.30);box-shadow:0 18px 44px rgba(160,110,60,.18),inset 0 1px 0 rgba(255,255,255,.6);}
    .cp-fotos{display:flex;gap:10px;overflow-x:auto;padding:16px 20px 8px;margin:0 -20px;scroll-snap-type:x mandatory;scroll-padding:0 20px;scrollbar-width:none;overscroll-behavior-x:contain;}
    .cp-fotos::-webkit-scrollbar{display:none;}
    .cp-fotos div{flex-shrink:0;width:132px;height:170px;border-radius:18px;overflow:hidden;scroll-snap-align:start;border:2px solid rgba(255,255,255,.92);
      box-shadow:0 8px 20px rgba(160,110,60,.22);transition:transform .16s ease-out;}
    .cp-fotos div:active{transform:scale(.97);}

    .cp-nota{display:flex;gap:10px;align-items:center;font-size:12.5px;color:var(--ink2);line-height:1.5;margin:-6px 0 22px;padding:0 4px;}

    /* ── Passos do agendamento ── */
    .cp-passo{margin-bottom:28px;scroll-margin-top:calc(70px + env(safe-area-inset-top,0px));animation:cp-entra .55s var(--saida) both;}
    .cp-passo-hd{display:flex;align-items:center;gap:10px;margin-bottom:12px;}
    .cp-num{width:24px;height:24px;border-radius:50%;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#fff;
      background:linear-gradient(135deg,var(--ouro2),var(--ouro));box-shadow:0 3px 8px rgba(154,125,86,.3);transition:background .3s;}
    .cp-num.feito{background:linear-gradient(135deg,#7bb38a,#3a7a4a);box-shadow:0 3px 8px rgba(58,122,74,.25);}
    .cp-passo-tt{font-family:'Noto Serif',serif;font-size:18px;font-weight:600;letter-spacing:-.3px;color:var(--ink);}
    .cp-passo-extra{margin-left:auto;font-size:12px;color:var(--ink3);font-weight:600;}

    .cp-opcao{position:relative;background:#fffdf9;border:1px solid var(--hair);border-radius:18px;cursor:pointer;font-family:'Manrope',sans-serif;color:var(--ink);
      box-shadow:0 1px 2px rgba(70,45,15,.04),0 4px 14px rgba(70,45,15,.05);
      transition:transform .16s ease-out,box-shadow .35s var(--saida),border-color .25s,background .25s;}
    .cp-opcao:active{transform:scale(.975);}
    .cp-opcao.sel{border-color:rgba(184,134,47,.55);background:linear-gradient(180deg,#fffaf0,#fcf1df);box-shadow:0 0 0 3px rgba(226,181,105,.22),0 12px 28px rgba(154,125,86,.16);}
    @media (hover:hover) and (pointer:fine){.cp-opcao:hover{box-shadow:0 2px 4px rgba(70,45,15,.05),0 14px 30px rgba(70,45,15,.10);}}
    .cp-check{position:absolute;top:10px;right:10px;width:22px;height:22px;border-radius:50%;background:linear-gradient(135deg,#d9b46e,#9A7D56);color:#fff;
      display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;transform:scale(0);opacity:0;transition:transform .4s cubic-bezier(.34,1.4,.64,1),opacity .2s;}
    .cp-opcao.sel .cp-check{transform:scale(1);opacity:1;}

    .cp-profs{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;}
    .cp-prof{padding:18px 10px 16px;text-align:center;}
    .cp-prof-foto{width:68px;height:68px;border-radius:50%;margin:0 auto 10px;overflow:hidden;display:flex;align-items:center;justify-content:center;
      background:linear-gradient(135deg,#f3e7d6,#e9d6bc);font-family:'Noto Serif',serif;font-size:24px;font-weight:700;color:var(--ouro);
      box-shadow:0 0 0 3px #fffdf9,0 0 0 4.5px rgba(197,168,128,.55),0 8px 18px rgba(154,125,86,.22);}
    .cp-prof-foto img{width:100%;height:100%;object-fit:cover;object-position:50% 18%;}
    .cp-prof-nome{font-size:14px;font-weight:800;letter-spacing:-.2px;}
    .cp-prof-esp{font-size:11.5px;color:var(--ink3);margin-top:2px;}

    .cp-srv{display:flex;align-items:center;gap:14px;padding:15px 16px;margin-bottom:10px;width:100%;text-align:left;}
    .cp-radio{width:22px;height:22px;border-radius:50%;flex-shrink:0;border:1.5px solid rgba(154,125,86,.35);display:flex;align-items:center;justify-content:center;
      color:#fff;font-size:12px;font-weight:900;transition:background .25s,border-color .25s,transform .35s cubic-bezier(.34,1.4,.64,1);}
    .cp-opcao.sel .cp-radio{background:linear-gradient(135deg,#d9b46e,#9A7D56);border-color:transparent;transform:scale(1.06);}
    .cp-srv-nome{font-size:14.5px;font-weight:800;letter-spacing:-.2px;}
    .cp-srv-desc{font-size:12px;color:var(--ink3);margin-top:2px;line-height:1.45;}
    .cp-srv-preco{margin-left:auto;text-align:right;flex-shrink:0;}
    .cp-srv-preco b{display:block;font-family:'Noto Serif',serif;font-size:16px;color:var(--ouro);}
    .cp-srv-preco span{font-size:11px;color:var(--ink3);}

    .cp-dias{display:flex;gap:8px;overflow-x:auto;padding:4px 18px 10px;margin:0 -18px;scroll-snap-type:x proximity;scroll-padding:0 18px;scrollbar-width:none;overscroll-behavior-x:contain;}
    .cp-dias::-webkit-scrollbar{display:none;}
    .cp-dia{flex:0 0 auto;width:60px;padding:10px 0 11px;scroll-snap-align:start;text-align:center;}
    .cp-dia .s{font-size:10px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--ink3);}
    .cp-dia .n{font-family:'Noto Serif',serif;font-size:21px;font-weight:700;line-height:1.15;margin-top:3px;}
    .cp-dia .m{font-size:10px;color:var(--ink3);font-weight:700;}
    .cp-dia.sel{background:linear-gradient(160deg,#d9b46e,#9A7D56);border-color:transparent;box-shadow:0 10px 22px rgba(154,125,86,.35);}
    .cp-dia.sel .s,.cp-dia.sel .n,.cp-dia.sel .m{color:#fff;}
    .cp-dia:disabled{opacity:.35;cursor:not-allowed;box-shadow:none;}
    .cp-dia.outra{position:relative;}
    .cp-dia.outra input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;}
    .cp-dia-escolhida{font-size:13px;color:var(--ink2);font-weight:600;margin-top:4px;padding:0 2px;}

    .cp-turno{font-size:10.5px;font-weight:800;letter-spacing:2.5px;text-transform:uppercase;color:var(--ink3);margin:12px 0 8px;}
    .cp-horas{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;}
    .cp-hora{padding:12px 0;font-size:14px;font-weight:700;font-variant-numeric:tabular-nums;text-align:center;}
    .cp-hora.sel{background:linear-gradient(160deg,#d9b46e,#9A7D56);color:#fff;border-color:transparent;box-shadow:0 10px 22px rgba(154,125,86,.35);}

    .cp-upload{border:1.5px dashed rgba(184,134,47,.45);border-radius:18px;padding:22px 16px;text-align:center;background:rgba(255,253,249,.7);cursor:pointer;transition:transform .16s ease-out,background .25s;}
    .cp-upload:active{transform:scale(.98);background:#fff8ec;}
    .cp-vazio{background:rgba(255,253,249,.7);border:1px dashed rgba(154,125,86,.28);border-radius:18px;padding:18px;text-align:center;font-size:13px;color:var(--ink3);line-height:1.5;}

    /* ── Barra flutuante de confirmação (material translúcido) ── */
    .cp-cta{position:fixed;left:0;right:0;bottom:0;z-index:150;padding:0 14px calc(14px + env(safe-area-inset-bottom,0px));pointer-events:none;
      transform:translate3d(0,130%,0);opacity:0;transition:transform .55s var(--mola),opacity .3s ease;}
    .cp-cta.on{transform:none;opacity:1;}
    .cp-cta.on .cp-cta-in{pointer-events:auto;}
    .cp-cta-in{position:relative;max-width:492px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:10px 10px 10px 18px;border-radius:26px;
      -webkit-backdrop-filter:blur(26px) saturate(190%);backdrop-filter:blur(26px) saturate(190%);}
    .cp-cta-in.vidro-claro{background:linear-gradient(180deg,rgba(255,255,255,.86),rgba(255,251,244,.74));
      box-shadow:inset 0 1px 1px rgba(255,255,255,.95),inset 0 -1px 1px rgba(255,255,255,.45),0 22px 50px -12px rgba(70,45,15,.32),0 2px 6px rgba(70,45,15,.08);}
    .cp-cta-txt{flex:1;min-width:0;}
    .cp-cta-txt b{display:block;font-size:14px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
    .cp-cta-txt span{font-size:12px;color:var(--ink2);font-weight:600;}
    .cp-btn-ouro{position:relative;overflow:hidden;border:none;cursor:pointer;border-radius:17px;padding:14px 22px;font-family:'Manrope',sans-serif;font-size:13.5px;font-weight:800;
      letter-spacing:.3px;color:#fff;background:linear-gradient(135deg,#d9b46e 0%,#b8862f 52%,#9A7D56 100%);
      box-shadow:0 8px 22px rgba(154,125,86,.40),inset 0 1px 0 rgba(255,255,255,.35);transition:transform .14s ease-out,opacity .2s;}
    .cp-btn-ouro:active{transform:scale(.96);}
    .cp-btn-ouro:disabled{opacity:.6;cursor:not-allowed;}
    .cp-btn-ouro::after{content:'';position:absolute;top:0;left:-120%;width:50%;height:100%;background:linear-gradient(105deg,transparent,rgba(255,255,255,.45),transparent);
      transform:skewX(-18deg);animation:cp-reflexo 5s 1.5s ease-in-out infinite;}
    @keyframes cp-reflexo{0%{left:-120%}28%,100%{left:160%}}
    .cp-btn-leve{position:relative;border:0;color:var(--ink2);cursor:pointer;border-radius:18px;padding:14px 18px;
      font-family:'Manrope',sans-serif;font-size:13px;font-weight:700;}

    /* ── Folha inferior ── */
    .cp-veu{position:fixed;inset:0;z-index:300;background:rgba(36,24,12,.42);opacity:0;transition:opacity .45s var(--mola);}
    .cp-veu.on{opacity:1;}
    .cp-folha{position:fixed;left:0;right:0;bottom:0;margin:0 auto;max-width:520px;z-index:301;max-height:88dvh;overflow-y:auto;overscroll-behavior:contain;
      background:rgba(255,253,249,.94);-webkit-backdrop-filter:blur(26px) saturate(180%);backdrop-filter:blur(26px) saturate(180%);
      border-radius:30px 30px 0 0;border-top:1px solid rgba(255,255,255,.8);box-shadow:inset 0 1px 1px rgba(255,255,255,.95),0 -24px 70px rgba(70,45,15,.28);
      padding:0 22px calc(22px + env(safe-area-inset-bottom,0px));transform:translate3d(0,100%,0);transition:transform .46s var(--mola);}
    .cp-folha.on{transform:none;}
    .cp-pega{display:flex;justify-content:center;padding:10px 0 14px;touch-action:none;cursor:grab;}
    .cp-pega span{width:42px;height:5px;border-radius:3px;background:rgba(120,90,50,.25);}
    .cp-resumo{border-radius:20px;background:linear-gradient(180deg,#fffaf2,#fbf2e4);border:1px solid rgba(201,153,47,.2);padding:4px 16px;margin:16px 0 18px;}
    .cp-resumo-l{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid rgba(154,125,86,.12);}
    .cp-resumo-l:last-child{border-bottom:none;}
    .cp-resumo-l span{font-size:12.5px;color:var(--ink3);font-weight:600;}
    .cp-resumo-l b{font-size:14px;font-weight:800;text-align:right;}

    /* ── Sucesso ── */
    .cp-ok{position:fixed;inset:0;z-index:400;display:flex;align-items:center;justify-content:center;padding:24px;
      background:rgba(251,248,243,.74);-webkit-backdrop-filter:blur(16px) saturate(160%);backdrop-filter:blur(16px) saturate(160%);animation:cp-surge .35s ease both;}
    .cp-ok-card{text-align:center;max-width:300px;animation:cp-pop .65s cubic-bezier(.34,1.3,.64,1) both;}
    .cp-ok svg circle{stroke-dasharray:166;stroke-dashoffset:166;animation:cp-traco .75s .15s var(--saida) forwards;}
    .cp-ok svg path{stroke-dasharray:48;stroke-dashoffset:48;animation:cp-traco .45s .7s var(--saida) forwards;}
    @keyframes cp-traco{to{stroke-dashoffset:0}}
    @keyframes cp-pop{from{opacity:0;transform:scale(.86)}to{opacity:1;transform:none}}
    @keyframes cp-surge{from{opacity:0}to{opacity:1}}

    /* ── Reservas ── */
    .cp-sec-tt{font-family:'Noto Serif',serif;font-size:19px;font-weight:600;letter-spacing:-.3px;margin:6px 0 12px;display:flex;align-items:center;gap:8px;}
    .cp-sec-tt small{font-family:'Manrope',sans-serif;font-size:12px;color:var(--ink3);font-weight:700;letter-spacing:0;}
    .cp-res{display:flex;gap:14px;align-items:center;padding:14px;margin-bottom:10px;cursor:default;animation:cp-entra .5s var(--saida) both;}
    .cp-res-data{flex:0 0 56px;height:62px;border-radius:15px;background:linear-gradient(160deg,#f8ece1,#efd2bf);display:flex;flex-direction:column;align-items:center;justify-content:center;}
    .cp-res-data .d{font-family:'Noto Serif',serif;font-size:23px;font-weight:700;color:#5c3d1e;line-height:1;}
    .cp-res-data .m{font-size:10px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:var(--ouro);margin-top:4px;}
    .cp-res.passada{opacity:.82;}
    .cp-res.passada .cp-res-data{background:#f1ece4;}
    .cp-pill{display:inline-block;font-size:10px;font-weight:800;letter-spacing:.6px;text-transform:uppercase;padding:4px 9px;border-radius:999px;}
    .cp-link{background:none;border:none;padding:0;margin-top:6px;cursor:pointer;color:var(--ouro);font-family:'Manrope',sans-serif;font-size:12px;font-weight:700;text-decoration:underline;text-underline-offset:3px;}
    .cp-card{background:#fffdf9;border:1px solid var(--hair);border-radius:22px;padding:20px;margin-bottom:16px;box-shadow:0 1px 2px rgba(70,45,15,.04),0 6px 20px rgba(70,45,15,.05);}

    /* ── Sobre ── */
    .cp-sobre-topo{display:flex;gap:16px;align-items:center;}
    .cp-sobre-foto{width:92px;height:92px;flex-shrink:0;border-radius:50%;overflow:hidden;
      -webkit-mask-image:radial-gradient(circle at 50% 45%,#000 58%,transparent 72%);mask-image:radial-gradient(circle at 50% 45%,#000 58%,transparent 72%);}
    .cp-sobre-foto img{width:100%;height:100%;object-fit:cover;object-position:50% 16%;}
    .cp-tl{position:relative;padding-left:38px;}
    .cp-tl::before{content:'';position:absolute;left:12px;top:8px;bottom:8px;width:1.5px;background:linear-gradient(to bottom,rgba(197,168,128,.7),rgba(197,168,128,.15));}
    .cp-tl-item{position:relative;margin-bottom:16px;font-size:14px;color:var(--ink2);line-height:1.55;animation:cp-entra .5s var(--saida) both;}
    .cp-tl-item:last-child{margin-bottom:0;}
    .cp-tl-item i{position:absolute;left:-38px;top:-1px;width:25px;height:25px;border-radius:50%;font-style:normal;display:flex;align-items:center;justify-content:center;
      font-size:11px;font-weight:800;color:#fff;background:linear-gradient(135deg,var(--ouro2),var(--ouro));box-shadow:0 0 0 4px #fffdf9;}
    .cp-benef{display:flex;gap:12px;align-items:flex-start;margin-bottom:12px;font-size:14px;color:var(--ink2);line-height:1.5;}
    .cp-benef i{flex-shrink:0;width:22px;height:22px;border-radius:50%;font-style:normal;display:flex;align-items:center;justify-content:center;
      font-size:11px;font-weight:900;color:#3a7a4a;background:#e8f3ea;margin-top:1px;}
    .cp-mito{border-radius:16px;background:linear-gradient(180deg,#fbf5ec,#f7eee1);padding:14px 16px;margin-bottom:10px;}

    @media (prefers-reduced-motion:reduce){
      .cp-root *,.cp-root *::before,.cp-root *::after{animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.001ms!important;}
      .cp-hero-img,.cp-hero-txt{transform:none!important;opacity:1!important;}
    }
    @media (prefers-reduced-transparency:reduce){
      .cp-hdr::before,.cp-cta-in,.cp-folha,.cp-ok,.cp-quem,.cp-sair{background:#fffdf9!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important;}
    }
    /* ── LOJA (Marketplace de Joias) ── */
    .cp-loja{padding-bottom:20px;}
    .cp-loja-cats{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 14px;scrollbar-width:none;}
    .cp-loja-cats::-webkit-scrollbar{display:none;}
    .cp-loja-cat{flex:0 0 auto;border:1px solid var(--hair);background:#fffdf9;color:var(--ink2);border-radius:999px;padding:9px 16px;font:700 13px/1 Manrope,sans-serif;cursor:pointer;white-space:nowrap;}
    .cp-loja-cat.on{background:linear-gradient(135deg,#d9b46e,#b8862f);color:#fff;border-color:transparent;box-shadow:0 6px 16px -6px rgba(184,134,47,.55);}
    .cp-loja-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;}
    .cp-loja-card{display:flex;flex-direction:column;text-align:left;border:1px solid var(--hair);background:#fff;border-radius:16px;overflow:hidden;cursor:pointer;padding:0;box-shadow:0 10px 24px -16px rgba(120,80,30,.4);transition:transform .2s;}
    .cp-loja-card:active{transform:scale(.98);}
    .cp-loja-foto{position:relative;aspect-ratio:1;background:#f1e7d8;overflow:hidden;}
    .cp-loja-foto img{width:100%;height:100%;object-fit:cover;display:block;}
    .cp-loja-card.esg .cp-loja-foto img{filter:grayscale(.5) opacity(.72);}
    .cp-loja-badge{position:absolute;top:8px;left:8px;background:rgba(59,41,20,.82);color:#fff;font:800 10px/1 Manrope,sans-serif;letter-spacing:.1em;text-transform:uppercase;padding:5px 9px;border-radius:999px;}
    .cp-loja-badge.big{top:12px;left:12px;font-size:12px;padding:7px 12px;}
    .cp-loja-info{padding:10px 12px 13px;}
    .cp-loja-cat2{font:800 9.5px/1 Manrope,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:var(--ouro);}
    .cp-loja-nome{font-family:'Noto Serif',serif;font-weight:600;font-size:15px;color:#3b2914;margin:5px 0 4px;line-height:1.2;}
    .cp-loja-preco{font-family:'Noto Serif',serif;font-weight:700;font-size:16px;background:linear-gradient(135deg,#d9b46e,#b8862f);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;}
    .cp-loja-vazio{text-align:center;color:var(--ink2);padding:44px 10px;font-size:14px;}
    .cp-loja-det{text-align:center;}
    .cp-loja-det-foto{position:relative;width:100%;aspect-ratio:1;border-radius:18px;overflow:hidden;background:#f1e7d8;margin-bottom:14px;}
    .cp-loja-det-foto img{width:100%;height:100%;object-fit:cover;display:block;}
    .cp-loja-det-cat{font:800 10px/1 Manrope,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:var(--ouro);}
    .cp-loja-det-nome{font-family:'Noto Serif',serif;font-weight:700;font-size:24px;color:#3b2914;margin:6px 0 4px;}
    .cp-loja-det-preco{font-family:'Noto Serif',serif;font-weight:700;font-size:22px;background:linear-gradient(135deg,#d9b46e,#b8862f);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:12px;}
    .cp-loja-det-desc{font:400 14.5px/1.6 Manrope,sans-serif;color:var(--ink2);margin:0 auto 14px;max-width:40ch;}
    .cp-loja-det-selo{display:inline-flex;align-items:center;gap:6px;color:var(--ouro);font:700 12px/1 Manrope,sans-serif;background:#fffdf9;border:1px solid var(--hair);border-radius:999px;padding:8px 14px;}
    .cp-loja-wa{display:block;margin-top:16px;text-align:center;text-decoration:none;background:#25D366;color:#fff;font:800 15px/1 Manrope,sans-serif;padding:15px;border-radius:14px;box-shadow:0 10px 24px -10px rgba(37,211,102,.6);}
    .cp-loja-nav{position:absolute;top:50%;transform:translateY(-50%);width:40px;height:40px;border:none;border-radius:999px;background:rgba(59,41,20,.55);color:#fff;font:400 26px/1 Manrope,sans-serif;display:flex;align-items:center;justify-content:center;cursor:pointer;backdrop-filter:blur(4px);padding-bottom:3px;}
    .cp-loja-nav.prev{left:10px;}
    .cp-loja-nav.next{right:10px;}
    .cp-loja-nav:active{background:rgba(59,41,20,.78);}
    .cp-loja-cont{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);background:rgba(59,41,20,.6);color:#fff;font:700 11px/1 Manrope,sans-serif;letter-spacing:.06em;padding:5px 11px;border-radius:999px;backdrop-filter:blur(4px);}
    .cp-loja-share{display:inline-flex;align-items:center;gap:8px;margin-top:10px;background:none;border:none;color:var(--ink2);font:700 13px/1 Manrope,sans-serif;cursor:pointer;padding:8px;}
    .cp-loja-share:active{color:var(--ouro);}
  `

  const cabecalhoPasso=(n,feito,titulo,extra)=>(
    <div className="cp-passo-hd">
      <div className={`cp-num${feito?' feito':''}`}>{feito?'✓':n}</div>
      <div className="cp-passo-tt">{titulo}</div>
      {extra&&<div className="cp-passo-extra">{extra}</div>}
    </div>
  )

  return(
    <div className="cp-root">
      <style>{G}</style>
      <style>{css}</style>

      {/* CABEÇALHO */}
      <header className={`cp-hdr${rolou?' solid':''}`}>
        <div className="cp-hdr-in">
          <div className="cp-quem vidro vidro-claro">
            <div className="cp-av">{(cliente.full_name||'?')[0]}</div>
            <div style={{minWidth:0}}>
              <div className="cp-ola">Olá,</div>
              <div className="cp-nome" style={{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{primeiroNome}</div>
            </div>
          </div>
          <button className="cp-sair vidro vidro-claro" onClick={onLogout}>Sair</button>
        </div>
      </header>

      {/* TOPO — Morgane */}
      <div className="cp-hero" ref={heroRef} aria-hidden="true">
        <div className="cp-hero-brilho"/>
        <div className="cp-hero-media">
          <img className="cp-hero-img" src={portal.capa||FOTO_MORGANE} alt="" fetchpriority="high" decoding="async"/>
        </div>
        <div className="cp-hero-luz"/>
        <div className="cp-hero-veu"/>
        <div className="cp-hero-topo"/>
      </div>
      <div className="cp-hero-txt">
        <div className="cp-eyebrow">Sua Nail Designer</div>
        <div className="cp-assinatura">Morgane Faoli</div>
        <div className="cp-hero-sub">Seu momento de autocuidado, em poucos toques</div>
      </div>

      <main className={`cp-main${pronto&&tab==='agendar'?' com-cta':''}`}>
        {/* ABAS */}
        <div className="cp-seg" role="tablist" ref={segRef} style={{gridTemplateColumns:`repeat(${TABS.length},1fr)`}}>
          <span className={'cp-seg-pilula vidro vidro-claro'+(gota.current.n?' gota'+(gota.current.n%2):'')} style={{transform:`translateX(${iTab*100}%)`,width:`calc((100% - 8px) / ${TABS.length})`}}/>
          {TABS.map(t=>(
            <button key={t.id} role="tab" aria-selected={tab===t.id} className={tab===t.id?'on':''} onClick={()=>trocarTab(t.id)}>
              {t.l}{t.id==='historico'&&proximas.length>0&&<span className="cp-bolinha">{proximas.length}</span>}
            </button>
          ))}
        </div>

        {/* ── ABA AGENDAR ── */}
        {tab==='agendar'&&(
          <div className="cp-pane" key="agendar">
            {portal.hero&&portal.hero.ativo&&(
              <div className="cp-promo">
                <div aria-hidden style={{position:'absolute',top:16,right:20,fontSize:18,color:'rgba(201,153,47,.5)'}}>♡</div>
                {portal.hero.scriptTop&&<div style={{fontFamily:'Parisienne,cursive',fontSize:32,lineHeight:1.05,marginBottom:2,...GOLD_TEXT}}>{portal.hero.scriptTop}</div>}
                {portal.hero.titulo&&<div style={{fontWeight:800,fontSize:28,lineHeight:1.04,color:'#4a2f16',textTransform:'uppercase',letterSpacing:'-.2px'}}>{portal.hero.titulo}</div>}
                {portal.hero.subtitulo&&<div style={{display:'inline-block',marginTop:12,padding:'7px 16px',borderRadius:20,background:'linear-gradient(135deg,#e0b56a,#b8860b)',color:'#fff',fontSize:11.5,fontWeight:700,letterSpacing:'.4px',boxShadow:'0 4px 14px rgba(184,134,11,.35)'}}>{portal.hero.subtitulo}</div>}
                {portal.hero.promo&&<div style={{marginTop:14,padding:'11px 14px',borderRadius:14,background:'rgba(255,255,255,.62)',border:'1px solid rgba(201,153,47,.3)',fontSize:13,color:'#6b4a26',lineHeight:1.5}}>{portal.hero.promo}</div>}
                {(portal.hero.fotos||[]).length>0&&(
                  <div className="cp-fotos">
                    {(portal.hero.fotos||[]).slice(0,6).map((f,i)=>(
                      <div key={i}><img src={f} alt="" loading="lazy" decoding="async" style={{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/></div>
                    ))}
                  </div>
                )}
                {(portal.hero.destaques||[]).filter(d=>d&&d.txt).length>0&&(
                  <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:11,marginTop:14}}>
                    {(portal.hero.destaques||[]).filter(d=>d&&d.txt).map((d,i)=>(
                      <div key={i} style={{display:'flex',alignItems:'center',gap:9}}>
                        <div style={{width:34,height:34,borderRadius:'50%',background:'rgba(255,255,255,.72)',border:'1px solid rgba(201,153,47,.35)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:16,flexShrink:0}}>{d.ic}</div>
                        <div style={{fontSize:11.5,fontWeight:600,color:'#6b4a26',lineHeight:1.2}}>{d.txt}</div>
                      </div>
                    ))}
                  </div>
                )}
                {portal.hero.rodape&&<div style={{fontFamily:'Parisienne,cursive',fontSize:23,textAlign:'center',marginTop:16,...GOLD_TEXT}}>{portal.hero.rodape}</div>}
              </div>
            )}

            <div className="cp-nota"><span style={{fontSize:16}}>✨</span>Escolha abaixo e envie — a Morgane confirma seu horário pelo app.</div>

            {err&&<div className="alert alert-danger" style={{marginBottom:18}}>{err}</div>}

            {/* 1. PROFISSIONAL — só quando há mais de uma */}
            {profs.length>1&&(
            <section className="cp-passo">
              {cabecalhoPasso(1,!!selProf,'Com quem?')}
              <div className="cp-profs">
                {profs.map(p=>{
                  const foto=fotoDaProfissional(p.full_name)
                  return(
                    <button key={p.id} type="button" className={`cp-opcao cp-prof${selProf?.id===p.id?' sel':''}`}
                      onClick={()=>{setSelProf(p);setSelSrv(null);setSelTime('');setErr('');rolarAte(passoSrvRef)}}>
                      <span className="cp-check">✓</span>
                      <div className="cp-prof-foto">{foto?<img src={foto} alt="" decoding="async"/>:(p.full_name||'?')[0]}</div>
                      <div><div className="cp-prof-nome">{(p.full_name||'').split(' ')[0]}</div><div className="cp-prof-esp">{p.specialty||'Especialista'}</div></div>
                    </button>
                  )
                })}
              </div>
            </section>
            )}

            {/* 2. SERVIÇO */}
            {selProf&&(
              <section className="cp-passo" ref={passoSrvRef}>
                {cabecalhoPasso(nPasso(2),!!selSrv,'Qual procedimento?')}
                {srvsDoProf.length===0
                  ?<div className="cp-vazio">{profUnica?'Nenhum serviço disponível no momento':'Nenhum serviço disponível para esta profissional'}</div>
                  :srvsDoProf.map(s=>(
                    <button key={s.id} type="button" className={`cp-opcao cp-srv${selSrv?.id===s.id?' sel':''}`}
                      onClick={()=>{setSelSrv(s);setSelTime('');setErr('');if(!isDiaAberto(selDmy))setSelDmy(primeiroDiaAberto());rolarAte(passoDataRef)}}>
                      <span className="cp-radio">{selSrv?.id===s.id?'✓':''}</span>
                      <span style={{minWidth:0}}>
                        <div className="cp-srv-nome">{s.name}</div>
                        {s.description&&<div className="cp-srv-desc">{s.description}</div>}
                      </span>
                      <span className="cp-srv-preco"><b>{fmtCurrency(s.price||0)}</b><span>{s.duration_min||30} min</span></span>
                    </button>
                  ))
                }
              </section>
            )}

            {/* 3. DATA */}
            {selSrv&&(
              <section className="cp-passo" ref={passoDataRef}>
                {cabecalhoPasso(nPasso(3),!!selDmy,'Quando?')}
                <div className="cp-dias">
                  {dias.map(d=>(
                    <button key={d.dmy} type="button" disabled={!d.aberto} className={`cp-opcao cp-dia${selDmy===d.dmy?' sel':''}`}
                      onClick={()=>{setSelDmy(d.dmy);setSelTime('');setErr('')}}>
                      <div className="s">{d.sem}</div><div className="n">{d.n}</div><div className="m">{d.mes}</div>
                    </button>
                  ))}
                  <label className={`cp-opcao cp-dia outra${dataForaDaFaixa?' sel':''}`}>
                    <div className="s">outra</div><div className="n">📅</div><div className="m">data</div>
                    <input type="date" min={todayISO()} value={dmyToISO(selDmy)||''} aria-label="Escolher outra data"
                      onClick={e=>{try{e.currentTarget.showPicker&&e.currentTarget.showPicker()}catch{}}}
                      onChange={e=>{if(e.target.value){setSelDmy(isoToDmy(e.target.value));setSelTime('');setErr('')}}}/>
                  </label>
                </div>
                {selDmy&&<div className="cp-dia-escolhida">{dataLonga(selDmy)}</div>}
              </section>
            )}

            {/* 4. HORÁRIO */}
            {selSrv&&selDmy&&(
              <section className="cp-passo" key={selDmy}>
                {cabecalhoPasso(nPasso(4),!!selTime,'Que horas?',slotsLivres.length?`${slotsLivres.length} livres`:'')}
                {slotsLivres.length===0
                  ?<div className="cp-vazio">{!isDiaAberto(selDmy)?'O salão não abre neste dia. Escolha outra data.':diaFechadoProf(selDmy)?'A agenda está fechada neste dia. Escolha outra data.':'Nenhum horário livre nesta data. Que tal outro dia?'}</div>
                  :turnos.map(([nome,lista])=>(
                    <div key={nome}>
                      <div className="cp-turno">{nome}</div>
                      <div className="cp-horas">
                        {lista.map(h=>(
                          <button key={h} type="button" className={`cp-opcao cp-hora${selTime===h?' sel':''}`} onClick={()=>{setSelTime(h);setErr('')}}>{h}</button>
                        ))}
                      </div>
                    </div>
                  ))
                }
              </section>
            )}

            {/* 5. FOTO (opcional) */}
            {selTime&&(
              <section className="cp-passo">
                {cabecalhoPasso(nPasso(5),!!fotoPreview,'Tem uma referência?','opcional')}
                <input ref={fileRef} type="file" accept="image/*" style={{display:'none'}} onChange={handleFoto}/>
                {!fotoPreview
                  ?<div className="cp-upload" role="button" tabIndex={0} onClick={()=>fileRef.current?.click()} onKeyDown={e=>e.key==='Enter'&&fileRef.current?.click()}>
                    <div style={{fontSize:26,marginBottom:6}}>🖼️</div>
                    <div style={{fontSize:13.5,fontWeight:700,color:'var(--ouro)'}}>Toque para escolher da galeria</div>
                    <div style={{fontSize:12,color:'var(--ink3)',marginTop:4}}>A Morgane verá a inspiração antes do seu horário</div>
                  </div>
                  :<div className="cp-opcao sel" style={{overflow:'hidden',cursor:'default'}}>
                    <img src={fotoPreview} alt="Sua referência" style={{width:'100%',maxHeight:220,objectFit:'cover',display:'block'}}/>
                    <div style={{padding:'10px 14px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                      <span style={{fontSize:12.5,color:'var(--ouro)',fontWeight:700}}>✓ Referência adicionada</span>
                      <span style={{display:'flex',gap:14}}>
                        <button type="button" className="cp-link" style={{marginTop:0}} onClick={()=>fileRef.current?.click()}>Trocar</button>
                        <button type="button" className="cp-link" style={{marginTop:0,color:'var(--ink3)'}} onClick={()=>{setFotoPreview(null);setFotoBase64(null)}}>Remover</button>
                      </span>
                    </div>
                  </div>
                }
              </section>
            )}
          </div>
        )}

        {/* ── ABA RESERVAS ── */}
        {tab==='historico'&&(
          <div className="cp-pane" key="historico">
            {minhasAgs.length===0
              ?<div className="cp-card" style={{textAlign:'center',padding:'34px 22px'}}>
                <div style={{width:64,height:64,borderRadius:'50%',margin:'0 auto 12px',background:'linear-gradient(160deg,#f8ece1,#efd2bf)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:28}}>💅</div>
                <div style={{fontFamily:'Noto Serif,serif',fontSize:18,fontWeight:600,marginBottom:6}}>Nenhuma reserva ainda</div>
                <div style={{fontSize:13.5,color:'var(--ink2)',lineHeight:1.55,marginBottom:18}}>Seu primeiro momento com a Morgane está a poucos toques.</div>
                <button className="cp-btn-ouro" onClick={()=>trocarTab('agendar')}>Agendar agora</button>
              </div>
              :<>
                {proximas.length>0&&<div className="cp-sec-tt">Próximas <small>{proximas.length}</small></div>}
                {proximas.map((a,i)=>{
                  const si=statusInfo(a.status)
                  return(
                    <div key={a.id} className="cp-opcao cp-res" style={{animationDelay:`${i*45}ms`}}>
                      <div className="cp-res-data"><div className="d">{a.dmy.slice(0,2)}</div><div className="m">{mesDoCard(a.dmy)}</div></div>
                      <div style={{flex:1,minWidth:0}}>
                        <span className="cp-pill" style={{background:si.bg,color:si.color}}>{si.label}</span>
                        <div style={{fontSize:14.5,fontWeight:800,marginTop:5,letterSpacing:'-.2px'}}>{a.srvName}</div>
                        <div style={{fontSize:12,color:'var(--ink3)',marginTop:2}}>{a.profName} · {a.time}</div>
                        {a.refPhoto&&<button className="cp-link" onClick={()=>setFotoPopup(a.refPhoto)}>Ver minha referência</button>}
                      </div>
                      <div style={{fontFamily:'Noto Serif,serif',fontSize:15,fontWeight:700,color:'var(--ouro)',flexShrink:0}}>{fmtCurrency(a.price)}</div>
                    </div>
                  )
                })}
                {anteriores.length>0&&<div className="cp-sec-tt" style={{marginTop:proximas.length?22:6}}>Anteriores</div>}
                {anteriores.map((a,i)=>{
                  const si=statusInfo(a.status)
                  return(
                    <div key={a.id} className="cp-opcao cp-res passada" style={{animationDelay:`${(proximas.length+i)*45}ms`}}>
                      <div className="cp-res-data"><div className="d">{a.dmy.slice(0,2)}</div><div className="m">{mesDoCard(a.dmy)}</div></div>
                      <div style={{flex:1,minWidth:0}}>
                        <span className="cp-pill" style={{background:si.bg,color:si.color}}>{si.label}</span>
                        <div style={{fontSize:14,fontWeight:800,marginTop:5}}>{a.srvName}</div>
                        <div style={{fontSize:12,color:'var(--ink3)',marginTop:2}}>{a.profName} · {a.time}</div>
                      </div>
                      <div style={{fontFamily:'Noto Serif,serif',fontSize:14,fontWeight:700,color:'var(--ink2)',flexShrink:0}}>{fmtCurrency(a.price)}</div>
                    </div>
                  )
                })}
              </>
            }
            <div className="cp-card" style={{marginTop:24}}>
              <div style={{fontFamily:'Noto Serif,serif',fontSize:16,fontWeight:600,marginBottom:2}}>Segurança da conta</div>
              <div style={{fontSize:12.5,color:'var(--ink3)',marginBottom:6}}>Troque sua senha quando quiser.</div>
              <AlterarSenhaCli cliente={cliente}/>
            </div>
          </div>
        )}

        {/* ── ABA SOBRE ── */}
        {tab==='sobre'&&(
          <div className="cp-pane" key="sobre">
            <div className="cp-card">
              <div className="cp-sobre-topo">
                <div className="cp-sobre-foto"><img src={portal.capa||FOTO_MORGANE} alt="Morgane Faoli" decoding="async"/></div>
                <div>
                  <div style={{fontFamily:'Parisienne,cursive',fontSize:32,lineHeight:1.05,...GOLD_TEXT}}>Morgane Faoli</div>
                  <div style={{fontSize:10.5,fontWeight:800,letterSpacing:3,textTransform:'uppercase',color:'var(--ouro)',marginTop:2}}>Nail Designer</div>
                </div>
              </div>
              {portal.sobre.intro&&portal.sobre.intro.trim()&&<div style={{fontSize:14.5,color:'var(--ink2)',lineHeight:1.7,marginTop:16}}>{portal.sobre.intro}</div>}
            </div>
            {portal.sobre.processo&&portal.sobre.processo.trim()&&(
              <div className="cp-card">
                <div className="cp-sec-tt" style={{marginTop:0}}>Como é feito</div>
                <div className="cp-tl">
                  {portal.sobre.processo.split('\n').map(l=>l.trim()).filter(Boolean).map((l,i)=>(
                    <div key={i} className="cp-tl-item" style={{animationDelay:`${i*55}ms`}}><i>{i+1}</i>{l}</div>
                  ))}
                </div>
              </div>
            )}
            {portal.sobre.beneficios&&portal.sobre.beneficios.trim()&&(
              <div className="cp-card">
                <div className="cp-sec-tt" style={{marginTop:0}}>Benefícios</div>
                {portal.sobre.beneficios.split('\n').map(l=>l.trim()).filter(Boolean).map((l,i)=>(
                  <div key={i} className="cp-benef"><i>✓</i><span>{l}</span></div>
                ))}
              </div>
            )}
            {portal.sobre.mitos&&portal.sobre.mitos.trim()&&(
              <div className="cp-card">
                <div className="cp-sec-tt" style={{marginTop:0}}>Mitos & Verdades</div>
                {portal.sobre.mitos.split('\n').map(l=>l.trim()).filter(Boolean).map((l,i)=>{
                  const partes=l.split('|')
                  const mito=partes[0].trim()
                  const verdade=partes.slice(1).join('|').trim()
                  return(
                    <div key={i} className="cp-mito">
                      <div style={{fontSize:13.5,fontWeight:700,color:'#8a5c72',marginBottom:verdade?5:0,fontStyle:'italic'}}>“{mito}”</div>
                      {verdade&&<div style={{fontSize:13.5,color:'var(--ink2)',lineHeight:1.55}}><b style={{color:'#3a7a4a'}}>Verdade: </b>{verdade}</div>}
                    </div>
                  )
                })}
              </div>
            )}
            <div style={{textAlign:'center',padding:'10px 0 4px'}}>
              <button className="cp-btn-ouro" onClick={()=>trocarTab('agendar')}>Agendar meu horário ✨</button>
            </div>
          </div>
        )}

        {/* ── ABA LOJA (Marketplace de Joias) ── */}
        {tab==='loja'&&(
          <section className="cp-loja">
            <div className="cp-loja-cats">
              {LOJA_CATS.map(c=>(
                <button key={c} className={'cp-loja-cat'+(c===lojaCat?' on':'')} onClick={()=>setLojaCat(c)}>{c}</button>
              ))}
            </div>
            {lojaItens.length===0?(
              <div className="cp-loja-vazio">Nenhuma peça por aqui ainda. Em breve! 💍</div>
            ):(
              <div className="cp-loja-grid">
                {lojaItens.map(j=>(
                  <button key={j.slug} className={'cp-loja-card'+(j.qtd<=0?' esg':'')} onClick={()=>setLojaSel(j)}>
                    <div className="cp-loja-foto">
                      <img src={j.foto} alt={j.nome} loading="lazy"/>
                      {j.qtd<=0&&<span className="cp-loja-badge">Esgotado</span>}
                    </div>
                    <div className="cp-loja-info">
                      <div className="cp-loja-cat2">{j.categoria}</div>
                      <div className="cp-loja-nome">{j.nome}</div>
                      <div className="cp-loja-preco">{fmtCurrency(j.preco)}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* BARRA FLUTUANTE — aparece quando o agendamento está completo */}
      <div className={`cp-cta${pronto&&tab==='agendar'&&!showConfirm?' on':''}`} aria-hidden={!pronto}>
        <div className="cp-cta-in vidro vidro-claro">
          <div className="cp-cta-txt">
            <b>{selSrv?.name||''}</b>
            <span>{selDmy?dataCurta(selDmy):''} · {selTime} · {fmtCurrency(selSrv?.price||0)}</span>
          </div>
          <button className="cp-btn-ouro" tabIndex={pronto?0:-1} onClick={()=>setShowConfirm(true)}>Agendar</button>
        </div>
      </div>

      {/* CONFIRMAÇÃO */}
      <FolhaInferior aberta={showConfirm} onFechar={()=>setShowConfirm(false)} titulo="Confirmar agendamento">
        <div style={{display:'flex',alignItems:'center',gap:14}}>
          <div className="cp-prof-foto" style={{width:54,height:54,margin:0,fontSize:20}}>
            {fotoDaProfissional(selProf?.full_name)?<img src={fotoDaProfissional(selProf?.full_name)} alt="" decoding="async"/>:(selProf?.full_name||'?')[0]}
          </div>
          <div>
            <div style={{fontFamily:'Noto Serif,serif',fontSize:20,fontWeight:600,letterSpacing:'-.3px'}}>Confirme seu horário</div>
            <div style={{fontSize:12.5,color:'var(--ink3)',marginTop:2}}>com {selProf?.full_name}</div>
          </div>
        </div>
        <div className="cp-resumo">
          <div className="cp-resumo-l"><span>Procedimento</span><b>{selSrv?.name}</b></div>
          <div className="cp-resumo-l"><span>Data</span><b>{selDmy?dataLonga(selDmy):''}</b></div>
          <div className="cp-resumo-l"><span>Horário</span><b>{selTime}</b></div>
          <div className="cp-resumo-l"><span>Valor</span><b style={{fontFamily:'Noto Serif,serif',fontSize:17,color:'var(--ouro)'}}>{fmtCurrency(selSrv?.price||0)}</b></div>
          {fotoPreview&&<div className="cp-resumo-l"><span>Referência</span><img src={fotoPreview} alt="" style={{width:44,height:44,borderRadius:10,objectFit:'cover'}}/></div>}
        </div>
        <button className="cp-btn-ouro" style={{width:'100%',padding:16,fontSize:14}} onClick={confirmar} disabled={sending}>
          {sending?'Enviando…':'Confirmar agendamento'}
        </button>
        <button className="cp-btn-leve vidro vidro-claro" style={{width:'100%',marginTop:10}} onClick={()=>setShowConfirm(false)}>Voltar e ajustar</button>
      </FolhaInferior>

      {/* FOTO DE REFERÊNCIA */}
      <FolhaInferior aberta={!!fotoPopup} onFechar={()=>setFotoPopup(null)} titulo="Minha referência">
        <div style={{fontFamily:'Noto Serif,serif',fontSize:19,fontWeight:600,marginBottom:14}}>Minha referência</div>
        {(fotoPopup||ultimaFotoRef.current)&&<img src={fotoPopup||ultimaFotoRef.current} alt="Referência" style={{width:'100%',maxHeight:'62dvh',objectFit:'contain',display:'block',borderRadius:18,background:'#f6f1e8'}}/>}
      </FolhaInferior>

      {/* DETALHE DA PEÇA (Loja) */}
      <FolhaInferior aberta={!!lojaSel} onFechar={()=>setLojaSel(null)} titulo={lojaSel?.nome||'Peça'}>
        {lojaSel&&(
          <div className="cp-loja-det">
            <div className="cp-loja-det-foto">
              <img src={lojaSel.foto} alt={lojaSel.nome}/>
              {lojaSel.qtd<=0&&<span className="cp-loja-badge big">Esgotado</span>}
              {lojaItens.length>1&&(
                <>
                  <button className="cp-loja-nav prev" aria-label="Peça anterior" onClick={()=>irPeca(-1)}>‹</button>
                  <button className="cp-loja-nav next" aria-label="Próxima peça" onClick={()=>irPeca(1)}>›</button>
                  <span className="cp-loja-cont">{lojaIdx+1} / {lojaItens.length}</span>
                </>
              )}
            </div>
            <div className="cp-loja-det-cat">{lojaSel.categoria}</div>
            <div className="cp-loja-det-nome">{lojaSel.nome}</div>
            <div className="cp-loja-det-preco">{fmtCurrency(lojaSel.preco)}</div>
            <p className="cp-loja-det-desc">{lojaSel.descricao}</p>
            <div className="cp-loja-det-selo">✦ Folheada a ouro · processo antialérgico</div>
            {waLojaLink&&(
              <a className="cp-loja-wa" href={waLojaLink(lojaSel)} target="_blank" rel="noreferrer">
                {lojaSel.qtd<=0?'Avise-me quando chegar':'Reservar no WhatsApp'}
              </a>
            )}
            <button className="cp-loja-share" onClick={()=>compartilharPeca(lojaSel)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>
              Compartilhar
            </button>
          </div>
        )}
      </FolhaInferior>

      {/* SUCESSO */}
      {sucesso&&(
        <div className="cp-ok" role="status" aria-live="polite">
          <div className="cp-ok-card">
            <svg width="92" height="92" viewBox="0 0 60 60" aria-hidden="true" style={{display:'block',margin:'0 auto 14px'}}>
              <defs><linearGradient id="cpOuro" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d9b46e"/><stop offset="1" stopColor="#9A7D56"/></linearGradient></defs>
              <circle cx="30" cy="30" r="26" fill="none" stroke="url(#cpOuro)" strokeWidth="2.5"/>
              <path d="M18 31 l8 8 l16 -18" fill="none" stroke="url(#cpOuro)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            <div style={{fontFamily:'Noto Serif,serif',fontSize:24,fontWeight:600,letterSpacing:'-.4px'}}>Pedido enviado!</div>
            <div style={{fontSize:14,color:'var(--ink2)',lineHeight:1.55,marginTop:6}}>A Morgane vai confirmar seu horário em breve. Acompanhe em <b>Reservas</b>.</div>
          </div>
        </div>
      )}
    </div>
  )
}

// ══════════════════════════════════════════════════════
// COMPONENTE FUNCIONAMENTO DO SALÃO
// ══════════════════════════════════════════════════════
const DIAS_SEMANA = ['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo']
const DIAS_KEY    = ['seg','ter','qua','qui','sex','sab','dom']

function FuncionamentoAdmin({toast2}){
  const defaultConfig={
    seg:{ativo:true, ini:'08:00', fim:'18:00'},
    ter:{ativo:true, ini:'08:00', fim:'18:00'},
    qua:{ativo:true, ini:'08:00', fim:'18:00'},
    qui:{ativo:true, ini:'08:00', fim:'18:00'},
    sex:{ativo:true, ini:'08:00', fim:'18:00'},
    sab:{ativo:true, ini:'08:00', fim:'13:00'},
    dom:{ativo:false,ini:'08:00', fim:'12:00'},
    nome:'Morgane Faoli Nail Style',
    telefone:'',
    mensagem:'Bem-vinda ao Morgane Faoli Nail Style! Agende seu horário pelo nosso portal.',
  }

  const [cfg,setCfg]=useState(()=>{
    try{
      const saved=localStorage.getItem('salao_funcionamento')
      return saved?{...defaultConfig,...JSON.parse(saved)}:defaultConfig
    }catch{return defaultConfig}
  })
  const [saved,setSaved]=useState(false)
  const [carregando,setCarregando]=useState(true)

  // Carrega a configuração do banco (fonte da verdade entre dispositivos)
  useEffect(()=>{
    let vivo=true
    carregarFuncionamento().then(remoto=>{
      if(vivo&&remoto) setCfg(c=>({...defaultConfig,...c,...remoto}))
    }).finally(()=>{ if(vivo) setCarregando(false) })
    return()=>{ vivo=false }
  },[])

  function setDia(key,field,val){
    setCfg(c=>({...c,[key]:{...c[key],[field]:val}}))
    setSaved(false)
  }

  async function salvar(){
    const okSave=await salvarFuncionamento(cfg)
    window.dispatchEvent(new StorageEvent('storage',{key:'salao_funcionamento',newValue:JSON.stringify(cfg)}))
    setSaved(true)
    toast2(okSave?'Configurações salvas!':'Salvo no dispositivo (falha ao sincronizar com o banco).',okSave)
    setTimeout(()=>setSaved(false),3000)
  }

  const T2={
    surface:'#faf9f6',surfaceLow:'#f4f3f1',surfaceMed:'#efeeeb',
    primary:'#775a19',primaryLight:'#d4ad65',primaryPale:'#f5edd8',
    onSurface:'#1a1c1a',onSurfaceLow:'#7a7a6a',success:'#3a7a4a',successPale:'#e8f5ec',
  }

  const HORAS=['06:00','06:30','07:00','07:30','08:00','08:30','09:00','09:30','10:00','10:30','11:00','11:30',
    '12:00','12:30','13:00','13:30','14:00','14:30','15:00','15:30',
    '16:00','16:30','17:00','17:30','18:00','18:30','19:00','19:30','20:00']

  return(
    <div style={{maxWidth:680}}>
      {/* Dados do salão */}
      <div style={{background:'white',borderRadius:20,overflow:'hidden',marginBottom:16}}>
        <div style={{padding:'16px 20px',borderBottom:`1px solid ${T2.surfaceLow}`,display:'flex',alignItems:'center',justifyContent:'space-between'}}>
          <span style={{fontFamily:'Noto Serif,serif',fontSize:17,fontWeight:600,color:T2.onSurface}}>Dados do Salão</span>
        </div>
        <div style={{padding:'0 20px 20px'}}>
          <label style={{display:'block',fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T2.primary,marginBottom:8,marginTop:18}}>Nome do Salão</label>
          <input value={cfg.nome||''} onChange={e=>setCfg(c=>({...c,nome:e.target.value}))} className="inp" placeholder="Nome do seu salão"/>
          <label style={{display:'block',fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T2.primary,marginBottom:8,marginTop:18}}>Telefone / WhatsApp</label>
          <input value={cfg.telefone||''} onChange={e=>setCfg(c=>({...c,telefone:e.target.value}))} className="inp" placeholder="(11) 99999-0000"/>
          <label style={{display:'block',fontSize:10,fontWeight:700,letterSpacing:2,textTransform:'uppercase',color:T2.primary,marginBottom:8,marginTop:18}}>Mensagem de Boas-vindas</label>
          <input value={cfg.mensagem||''} onChange={e=>setCfg(c=>({...c,mensagem:e.target.value}))} className="inp" placeholder="Mensagem exibida no portal do cliente"/>
        </div>
      </div>

      {/* Dias e horários */}
      <div style={{background:'white',borderRadius:20,overflow:'hidden',marginBottom:16}}>
        <div style={{padding:'16px 20px',borderBottom:`1px solid ${T2.surfaceLow}`}}>
          <span style={{fontFamily:'Noto Serif,serif',fontSize:17,fontWeight:600,color:T2.onSurface}}>Dias e Horários de Funcionamento</span>
        </div>
        <div style={{padding:'8px 0 16px'}}>
          {DIAS_KEY.map((key,i)=>{
            const d=cfg[key]||{ativo:false,ini:'08:00',fim:'18:00'}
            return(
              <div key={key} style={{
                display:'flex',alignItems:'center',gap:12,padding:'12px 20px',
                borderBottom:`1px solid ${T2.surfaceLow}`,flexWrap:'wrap',
                background:d.ativo?'white':T2.surfaceLow,
                opacity:d.ativo?1:.65,
                transition:'all .18s',
              }}>
                {/* Toggle ativo */}
                <div style={{display:'flex',alignItems:'center',gap:8,minWidth:110}}>
                  <div onClick={()=>setDia(key,'ativo',!d.ativo)} style={{
                    width:40,height:22,borderRadius:11,cursor:'pointer',
                    background:d.ativo?T2.primary:T2.surfaceMed,
                    position:'relative',transition:'background .2s',flexShrink:0
                  }}>
                    <div style={{
                      position:'absolute',top:3,left:d.ativo?20:3,
                      width:16,height:16,borderRadius:'50%',background:'white',
                      transition:'left .2s',boxShadow:'0 1px 4px rgba(0,0,0,.2)'
                    }}/>
                  </div>
                  <span style={{fontSize:13,fontWeight:d.ativo?700:400,color:d.ativo?T2.onSurface:T2.onSurfaceLow,minWidth:70}}>{DIAS_SEMANA[i]}</span>
                </div>
                {d.ativo
                  ?<div style={{display:'flex',alignItems:'center',gap:8,flex:1}}>
                    <div>
                      <div style={{fontSize:9,fontWeight:700,letterSpacing:1.5,textTransform:'uppercase',color:T2.primary,marginBottom:4}}>Abertura</div>
                      <select value={d.ini} onChange={e=>setDia(key,'ini',e.target.value)} className="sel" style={{width:90,padding:'8px 10px'}}>
                        {HORAS.map(h=><option key={h}>{h}</option>)}
                      </select>
                    </div>
                    <span style={{color:T2.onSurfaceLow,marginTop:16,fontWeight:600}}>até</span>
                    <div>
                      <div style={{fontSize:9,fontWeight:700,letterSpacing:1.5,textTransform:'uppercase',color:T2.primary,marginBottom:4}}>Fechamento</div>
                      <select value={d.fim} onChange={e=>setDia(key,'fim',e.target.value)} className="sel" style={{width:90,padding:'8px 10px'}}>
                        {HORAS.filter(h=>h>d.ini).map(h=><option key={h}>{h}</option>)}
                      </select>
                    </div>
                    <div style={{marginLeft:'auto',padding:'6px 12px',background:T2.primaryPale,borderRadius:8,fontSize:11,fontWeight:600,color:T2.primary,whiteSpace:'nowrap'}}>
                      {d.ini} – {d.fim}
                    </div>
                  </div>
                  :<span style={{fontSize:12,color:T2.onSurfaceLow,fontStyle:'italic'}}>Fechado</span>
                }
              </div>
            )
          })}
        </div>
      </div>

      {/* Resumo visual */}
      <div style={{background:'white',borderRadius:20,overflow:'hidden',marginBottom:16}}>
        <div style={{padding:'14px 20px',borderBottom:`1px solid ${T2.surfaceLow}`}}>
          <span style={{fontFamily:'Noto Serif,serif',fontSize:15,fontWeight:600,color:T2.onSurface}}>Resumo de Funcionamento</span>
        </div>
        <div style={{padding:'14px 20px',display:'flex',flexWrap:'wrap',gap:8}}>
          {DIAS_KEY.map((key,i)=>{
            const d=cfg[key]||{ativo:false}
            return(
              <div key={key} style={{
                padding:'8px 12px',borderRadius:10,fontSize:11,fontWeight:600,
                background:d.ativo?T2.primaryPale:T2.surfaceLow,
                color:d.ativo?T2.primary:T2.onSurfaceLow,
              }}>
                <div style={{marginBottom:2}}>{DIAS_SEMANA[i].slice(0,3)}</div>
                {d.ativo
                  ?<div style={{fontSize:10,fontWeight:400}}>{d.ini}–{d.fim}</div>
                  :<div style={{fontSize:10,fontWeight:400,fontStyle:'italic'}}>Fechado</div>
                }
              </div>
            )
          })}
        </div>
      </div>

      <button onClick={salvar} disabled={carregando} className="btn btn-primary" style={{width:'100%',justifyContent:'center',padding:14,fontSize:13,opacity:carregando?.6:1,cursor:carregando?'not-allowed':'pointer'}}>
        {carregando?'Carregando…':saved?'✓ Configurações Salvas!':'Salvar Configurações'}
      </button>
      <div style={{marginTop:10,fontSize:11,color:T2.onSurfaceLow,textAlign:'center'}}>
        As configurações são salvas na nuvem e valem para todos os dispositivos e clientes.
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════
// PORTAL / CONTEÚDO — editor do banner e do material educativo
// ══════════════════════════════════════════════════════
function PortalAdmin({toast2}){
  const [cfg,setCfg]=useState(DEFAULT_PORTAL)
  const [carregando,setCarregando]=useState(true)
  const [saved,setSaved]=useState(false)
  const fileRef=useRef(null)

  useEffect(()=>{
    let vivo=true
    carregarPortal().then(c=>{ if(vivo) setCfg(c) }).finally(()=>{ if(vivo) setCarregando(false) })
    return()=>{ vivo=false }
  },[])

  const setHero=(k,v)=>setCfg(c=>({...c,hero:{...c.hero,[k]:v}}))
  const setSobre=(k,v)=>setCfg(c=>({...c,sobre:{...c.sobre,[k]:v}}))
  const setDestaque=(i,k,v)=>setCfg(c=>{const d=[...(c.hero.destaques||[])];d[i]={...d[i],[k]:v};return{...c,hero:{...c.hero,destaques:d}}})

  function addFoto(e){
    const f=e.target.files&&e.target.files[0]; if(!f)return
    if((cfg.hero.fotos||[]).length>=6){ toast2('Máximo de 6 fotos.',false); e.target.value=''; return }
    if(f.size>1.8*1024*1024){ toast2('Imagem muito grande (máx. ~1,5 MB). Escolha uma menor.',false); e.target.value=''; return }
    const r=new FileReader()
    r.onload=()=>setCfg(c=>({...c,hero:{...c.hero,fotos:[...(c.hero.fotos||[]),r.result].slice(0,6)}}))
    r.readAsDataURL(f)
    e.target.value=''
  }
  const removeFoto=i=>setCfg(c=>({...c,hero:{...c.hero,fotos:(c.hero.fotos||[]).filter((_,idx)=>idx!==i)}}))

  const capaRef=useRef(null)
  function redimensionaCapa(file){
    return new Promise((resolve,reject)=>{
      const r=new FileReader()
      r.onerror=()=>reject(new Error('read'))
      r.onload=()=>{
        const img=new Image()
        img.onerror=()=>reject(new Error('img'))
        img.onload=()=>{
          const maxW=1100
          const esc=Math.min(1,maxW/img.width)
          const w=Math.round(img.width*esc),h=Math.round(img.height*esc)
          const c=document.createElement('canvas');c.width=w;c.height=h
          c.getContext('2d').drawImage(img,0,0,w,h)
          resolve(c.toDataURL('image/jpeg',0.85))
        }
        img.src=r.result
      }
      r.readAsDataURL(file)
    })
  }
  async function addCapa(e){
    const f=e.target.files&&e.target.files[0]; e.target.value=''
    if(!f)return
    try{ const dataUrl=await redimensionaCapa(f); setCfg(c=>({...c,capa:dataUrl})) }
    catch{ toast2('Não consegui processar a imagem.',false) }
  }
  const removeCapa=()=>setCfg(c=>({...c,capa:''}))

  async function salvar(){
    const ok=await salvarPortal(cfg)
    setSaved(true)
    toast2(ok?'Conteúdo do portal salvo!':'Falha ao salvar. Tente de novo.',ok)
    setTimeout(()=>setSaved(false),3000)
  }

  const ta={width:'100%',minHeight:96,padding:'12px 14px',background:T.surfaceLow,border:'1px solid transparent',borderRadius:12,fontFamily:'Manrope,sans-serif',fontSize:14,color:T.onSurface,outline:'none',boxSizing:'border-box',resize:'vertical',lineHeight:1.6,marginTop:2}
  const hint={fontSize:11,color:T.onSurfaceLow,marginTop:6,lineHeight:1.5}

  return(
    <div style={{maxWidth:680}}>
      {/* FOTO DE CAPA */}
      <div className="card">
        <div className="card-hd"><span className="ch">Foto de capa</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{fontSize:13,color:T.onSurfaceLow,lineHeight:1.6,marginBottom:12}}>A foto que abre o app da cliente (topo) e aparece na aba <b>Sobre</b>. Use uma imagem na <b>vertical</b> e de boa qualidade.</div>
          <div style={{position:'relative',width:'100%',maxWidth:240,aspectRatio:'3 / 4',borderRadius:14,overflow:'hidden',background:T.surfaceLow,boxShadow:'0 10px 26px -14px rgba(120,80,30,.4)'}}>
            <img src={cfg.capa||FOTO_MORGANE} alt="Capa" style={{width:'100%',height:'100%',objectFit:'cover',objectPosition:'50% 16%',display:'block'}}/>
          </div>
          <div style={{display:'flex',gap:8,marginTop:12,flexWrap:'wrap',alignItems:'center'}}>
            <button onClick={()=>capaRef.current&&capaRef.current.click()} className="btn btn-primary" style={{padding:'10px 16px',fontSize:13}}>Trocar foto de capa</button>
            {cfg.capa&&<button onClick={removeCapa} className="btn btn-ghost btn-sm">Usar a padrão</button>}
          </div>
          <input ref={capaRef} type="file" accept="image/*" onChange={addCapa} style={{display:'none'}}/>
          <div style={{...hint,marginTop:10}}>Depois de trocar, clique em <b>Salvar</b> no fim da página para publicar.</div>
        </div>
      </div>

      {/* HERO / DESTAQUE DO PORTAL */}
      <div className="card">
        <div className="card-hd">
          <span className="ch">Destaque do portal</span>
          <div onClick={()=>setHero('ativo',!cfg.hero.ativo)} style={{width:44,height:24,borderRadius:12,cursor:'pointer',background:cfg.hero.ativo?T.primary:T.surfaceHigh,position:'relative',transition:'background .2s',flexShrink:0}}>
            <div style={{position:'absolute',top:3,left:cfg.hero.ativo?23:3,width:18,height:18,borderRadius:'50%',background:'#fff',transition:'left .2s',boxShadow:'0 1px 4px rgba(0,0,0,.2)'}}/>
          </div>
        </div>
        <div style={{padding:'0 22px 20px'}}>
          <label className="lbl">Linha em destaque (letra cursiva)</label>
          <input className="inp" value={cfg.hero.scriptTop||''} onChange={e=>setHero('scriptTop',e.target.value)} placeholder="Ex: Sua beleza,"/>
          <label className="lbl">Título principal</label>
          <input className="inp" value={cfg.hero.titulo||''} onChange={e=>setHero('titulo',e.target.value)} placeholder="Ex: na palma da mão"/>
          <label className="lbl">Selo (subtítulo dourado)</label>
          <input className="inp" value={cfg.hero.subtitulo||''} onChange={e=>setHero('subtitulo',e.target.value)} placeholder="Ex: O app da sua Nail Designer"/>
          <label className="lbl">Condições especiais / promoção</label>
          <textarea style={ta} value={cfg.hero.promo||''} onChange={e=>setHero('promo',e.target.value)} placeholder="Ex: Clientes do app têm condições especiais 💛"/>
          <label className="lbl">Frase de rodapé (letra cursiva)</label>
          <input className="inp" value={cfg.hero.rodape||''} onChange={e=>setHero('rodape',e.target.value)} placeholder="Ex: Mais que unhas, momentos especiais"/>

          <label className="lbl">Destaques</label>
          {(cfg.hero.destaques||[]).map((d,i)=>(
            <div key={i} style={{display:'flex',gap:8,marginBottom:8}}>
              <input className="inp" style={{width:60,textAlign:'center',padding:'13px 6px'}} value={d.ic||''} onChange={e=>setDestaque(i,'ic',e.target.value)} placeholder="🎁"/>
              <input className="inp" style={{flex:1}} value={d.txt||''} onChange={e=>setDestaque(i,'txt',e.target.value)} placeholder="Texto do destaque"/>
            </div>
          ))}
          <div style={hint}>Primeiro campo: o emoji/ícone. Segundo: o texto curto.</div>

          <label className="lbl">Fotos (até 6)</label>
          <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:10,marginTop:4}}>
            {(cfg.hero.fotos||[]).map((f,i)=>(
              <div key={i} style={{position:'relative',borderRadius:12,overflow:'hidden',aspectRatio:'3 / 4',background:T.surfaceLow}}>
                <img src={f} alt="" style={{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/>
                <button onClick={()=>removeFoto(i)} style={{position:'absolute',top:4,right:4,border:'none',borderRadius:8,width:24,height:24,background:'rgba(255,255,255,.92)',color:T.danger,fontWeight:700,cursor:'pointer',fontSize:12,lineHeight:1}}>✕</button>
              </div>
            ))}
            {(cfg.hero.fotos||[]).length<6&&(
              <button onClick={()=>fileRef.current&&fileRef.current.click()} style={{aspectRatio:'3 / 4',border:`1.5px dashed ${T.surfaceHigh}`,borderRadius:12,background:T.surfaceLow,color:T.primary,fontWeight:600,fontSize:12,cursor:'pointer',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:2}}>
                <span style={{fontSize:22,lineHeight:1}}>＋</span>Foto
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" onChange={addFoto} style={{display:'none'}}/>
          <div style={hint}>Fotos verticais (retrato) ficam melhores. Até ~1,5 MB cada.</div>
        </div>
      </div>

      {/* SOBRE / MATERIAL EDUCATIVO */}
      <div className="card">
        <div className="card-hd"><span className="ch">Sobre os serviços de unha</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <label className="lbl">Introdução</label>
          <textarea style={ta} value={cfg.sobre.intro||''} onChange={e=>setSobre('intro',e.target.value)}/>
          <label className="lbl">Como é feito (processo)</label>
          <textarea style={ta} value={cfg.sobre.processo||''} onChange={e=>setSobre('processo',e.target.value)}/>
          <div style={hint}>Uma etapa por linha — vira uma lista numerada para a cliente.</div>
          <label className="lbl">Benefícios</label>
          <textarea style={ta} value={cfg.sobre.beneficios||''} onChange={e=>setSobre('beneficios',e.target.value)}/>
          <div style={hint}>Um benefício por linha.</div>
          <label className="lbl">Mitos & Verdades</label>
          <textarea style={{...ta,minHeight:120}} value={cfg.sobre.mitos||''} onChange={e=>setSobre('mitos',e.target.value)}/>
          <div style={hint}>Um por linha, no formato: <b>Mito | explicação da verdade</b></div>
        </div>
      </div>

      <button onClick={salvar} disabled={carregando} className="btn btn-primary" style={{width:'100%',justifyContent:'center',padding:14,fontSize:13,opacity:carregando?.6:1,cursor:carregando?'not-allowed':'pointer'}}>
        {carregando?'Carregando…':saved?'✓ Conteúdo salvo!':'Salvar conteúdo do portal'}
      </button>
      <div style={{marginTop:10,fontSize:11,color:T.onSurfaceLow,textAlign:'center'}}>
        O conteúdo é salvo na nuvem e aparece para todas as clientes no portal.
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════
// EDITOR DO TOTEM / PERFIL MESA (admin)
// ══════════════════════════════════════════════════════
function MesaAdmin({toast2,onMesa}){
  const [cfg,setCfg]=useState(DEFAULT_MESA)
  const [carregando,setCarregando]=useState(true)
  const [saving,setSaving]=useState(false)
  const [upLoading,setUpLoading]=useState(false)
  const fileRef=useRef(null)
  const [pwAdmin,setPwAdmin]=useState('')
  const [pwTotem,setPwTotem]=useState('')
  const [pwSaving,setPwSaving]=useState(false)

  useEffect(()=>{
    let vivo=true
    carregarMesa().then(c=>{if(vivo)setCfg(c)}).finally(()=>{if(vivo)setCarregando(false)})
    return()=>{vivo=false}
  },[])

  async function salvarSenhaTotem(){
    if(pwTotem.length<8){toast2('A senha do totem precisa de ao menos 8 caracteres.',false);return}
    if(!pwAdmin){toast2('Digite sua senha de administrador para confirmar.',false);return}
    setPwSaving(true)
    try{
      const res=await fetch('/api/alterar-senha',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tipo:'totem',senhaAtual:pwAdmin,senhaNova:pwTotem})})
      const json=await res.json()
      if(!json.ok){toast2(json.erro||'Não consegui salvar a senha.',false);setPwSaving(false);return}
      setPwAdmin('');setPwTotem('')
      toast2('Senha do totem definida! Use o usuário "totem" para entrar.',true)
    }catch(e){toast2('Erro de conexão.',false)}
    setPwSaving(false)
  }

  const persist=async(next)=>{ setCfg(next); return await salvarMesa(next) }

  // Redimensiona a imagem no navegador antes de enviar (mais leve e nítida no tablet)
  function redimensiona(file){
    return new Promise((resolve,reject)=>{
      const r=new FileReader()
      r.onerror=()=>reject(new Error('read'))
      r.onload=()=>{
        const img=new Image()
        img.onerror=()=>reject(new Error('img'))
        img.onload=()=>{
          const maxW=1200
          const escala=Math.min(1,maxW/img.width)
          const w=Math.round(img.width*escala),h=Math.round(img.height*escala)
          const c=document.createElement('canvas');c.width=w;c.height=h
          c.getContext('2d').drawImage(img,0,0,w,h)
          resolve(c.toDataURL('image/jpeg',0.85))
        }
        img.src=r.result
      }
      r.readAsDataURL(file)
    })
  }

  async function addFoto(e){
    const f=e.target.files&&e.target.files[0]; e.target.value=''
    if(!f)return
    if((cfg.fotos||[]).length>=20){toast2('Máximo de 20 fotos.',false);return}
    setUpLoading(true)
    try{
      const dataUrl=await redimensiona(f)
      const res=await fetch('/api/mesa-upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dataUrl})})
      const json=await res.json()
      if(!json.ok){toast2(json.erro||'Falha ao enviar a foto.',false);setUpLoading(false);return}
      const ok=await persist({...cfg,fotos:[...(cfg.fotos||[]),{url:json.url,path:json.path}]})
      toast2(ok?'Foto adicionada!':'Foto enviada, mas falhou ao salvar.',ok)
    }catch(err){toast2('Não consegui processar a imagem.',false)}
    setUpLoading(false)
  }

  async function removeFoto(i){
    const foto=(cfg.fotos||[])[i]
    await persist({...cfg,fotos:(cfg.fotos||[]).filter((_,idx)=>idx!==i)})
    if(foto&&foto.path){ fetch('/api/mesa-upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',path:foto.path})}).catch(()=>{}) }
    toast2('Foto removida.',true)
  }

  function moveFoto(i,dir){
    const arr=[...(cfg.fotos||[])]; const j=i+dir
    if(j<0||j>=arr.length)return
    const tmp=arr[i];arr[i]=arr[j];arr[j]=tmp
    persist({...cfg,fotos:arr})
  }

  const setBanner=(i,k,v)=>setCfg(c=>{const b=[...(c.banners||[])];b[i]={...b[i],[k]:v};return{...c,banners:b}})
  const addBanner=()=>setCfg(c=>({...c,banners:[...(c.banners||[]),{ic:'💡',titulo:'',texto:'',ativo:true}]}))
  const removeBanner=i=>setCfg(c=>({...c,banners:(c.banners||[]).filter((_,idx)=>idx!==i)}))
  const setCta=(k,v)=>setCfg(c=>({...c,cta:{...c.cta,[k]:v}}))
  const setDest=(i,k,v)=>setCfg(c=>{const d=[...(c.destaques||[])];d[i]={...d[i],[k]:v};return{...c,destaques:d}})

  async function salvar(){
    setSaving(true)
    const ok=await salvarMesa(cfg)
    setSaving(false)
    toast2(ok?'Conteúdo do totem salvo!':'Falha ao salvar.',ok)
  }

  const ta={width:'100%',minHeight:70,padding:'11px 13px',background:T.surfaceLow,border:'1px solid transparent',borderRadius:12,fontFamily:'Manrope,sans-serif',fontSize:14,color:T.onSurface,outline:'none',boxSizing:'border-box',resize:'vertical',lineHeight:1.55,marginTop:2}
  const hint={fontSize:11,color:T.onSurfaceLow,marginTop:6,lineHeight:1.5}
  const nFotos=(cfg.fotos||[]).length

  return(
    <div style={{maxWidth:680}}>
      {/* MARKETPLACE DE JOIAS */}
      <div className="card">
        <div className="card-hd"><span className="ch">Marketplace de Joias</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{display:'flex',alignItems:'center',gap:14}}>
            <div style={{flex:1}}>
              <div style={{fontSize:14,fontWeight:700,color:T.onSurface}}>Mostrar a vitrine de joias no totem</div>
              <div style={{fontSize:12,color:T.onSurfaceLow,lineHeight:1.5,marginTop:3}}>Quando ligado, aparece o botão <b style={{color:T.primary}}>Morgane Joias</b> no totem e a cliente navega o carrossel de semijoias. Desligado, o botão some e nada muda na vitrine de unhas.</div>
            </div>
            <div onClick={async()=>{const n={...cfg,joiasAtivo:!(cfg.joiasAtivo!==false)};const ok=await persist(n);toast2(ok?(n.joiasAtivo?'Marketplace de Joias ativado no totem.':'Marketplace de Joias desativado.'):'Falha ao salvar.',ok)}}
              style={{width:52,height:28,borderRadius:14,cursor:'pointer',background:(cfg.joiasAtivo!==false)?T.primary:T.surfaceHigh,position:'relative',flexShrink:0,transition:'background .2s'}}>
              <div style={{position:'absolute',top:3,left:(cfg.joiasAtivo!==false)?27:3,width:22,height:22,borderRadius:'50%',background:'#fff',transition:'left .2s',boxShadow:'0 1px 4px rgba(0,0,0,.2)'}}/>
            </div>
          </div>
        </div>
      </div>

      {/* ACESSO DO TOTEM */}
      <div className="card">
        <div className="card-hd"><span className="ch">Acesso do totem</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{fontSize:13,color:T.onSurfaceLow,lineHeight:1.6,marginBottom:14}}>
            O totem tem um <b>login próprio</b>, separado do seu. No tablet da bancada, saia da sua conta e entre com o usuário <b style={{color:T.primary}}>totem</b> e a senha definida aqui. Assim a cliente <b>nunca</b> tem como ver o financeiro ou os rendimentos — o totem só mostra a vitrine e o agendamento.
          </div>
          <label className="lbl">Sua senha de administrador (para confirmar)</label>
          <input className="inp" type="password" value={pwAdmin} onChange={e=>setPwAdmin(e.target.value)} placeholder="Senha do admin"/>
          <label className="lbl">Nova senha do totem</label>
          <input className="inp" type="password" value={pwTotem} onChange={e=>setPwTotem(e.target.value)} placeholder="Mínimo 8 caracteres"/>
          <button onClick={salvarSenhaTotem} disabled={pwSaving} className="btn btn-primary" style={{justifyContent:'center',padding:'12px 18px',fontSize:13,marginTop:12,opacity:pwSaving?.6:1,cursor:pwSaving?'not-allowed':'pointer'}}>
            {pwSaving?'Salvando…':'Definir senha do totem'}
          </button>
          <div style={{...hint,marginTop:14,paddingTop:14,borderTop:`1px solid ${T.surfaceLow}`}}>
            Já está no tablet e quer testar agora? Use o atalho abaixo (só aparece pra você, logada como admin):
          </div>
          <button onClick={onMesa} className="btn btn-ghost btn-sm" style={{marginTop:8}}>
            ▶ Abrir o totem neste dispositivo
          </button>
        </div>
      </div>

      {/* FOTOS */}
      <div className="card">
        <div className="card-hd"><span className="ch">Fotos do carrossel</span><span style={{fontSize:11,color:T.onSurfaceLow}}>{nFotos}/20</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:10,marginTop:4}}>
            {(cfg.fotos||[]).map((f,i)=>(
              <div key={f.path||i} style={{position:'relative',borderRadius:12,overflow:'hidden',aspectRatio:'3 / 4',background:T.surfaceLow}}>
                <img src={f.url} alt="" style={{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/>
                <button onClick={()=>removeFoto(i)} style={{position:'absolute',top:4,right:4,border:'none',borderRadius:8,width:24,height:24,background:'rgba(255,255,255,.92)',color:T.danger,fontWeight:700,cursor:'pointer',fontSize:12,lineHeight:1}}>✕</button>
                <div style={{position:'absolute',bottom:4,left:4,display:'flex',gap:4}}>
                  {i>0&&<button onClick={()=>moveFoto(i,-1)} style={{border:'none',borderRadius:7,width:22,height:22,background:'rgba(255,255,255,.92)',color:T.onSurface,cursor:'pointer',fontSize:12,lineHeight:1}}>←</button>}
                  {i<nFotos-1&&<button onClick={()=>moveFoto(i,1)} style={{border:'none',borderRadius:7,width:22,height:22,background:'rgba(255,255,255,.92)',color:T.onSurface,cursor:'pointer',fontSize:12,lineHeight:1}}>→</button>}
                </div>
              </div>
            ))}
            {nFotos<20&&(
              <button onClick={()=>fileRef.current&&fileRef.current.click()} disabled={upLoading} style={{aspectRatio:'3 / 4',border:`1.5px dashed ${T.surfaceHigh}`,borderRadius:12,background:T.surfaceLow,color:T.primary,fontWeight:600,fontSize:12,cursor:upLoading?'wait':'pointer',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',gap:2,opacity:upLoading?.6:1}}>
                <span style={{fontSize:22,lineHeight:1}}>{upLoading?'…':'＋'}</span>{upLoading?'Enviando':'Foto'}
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" onChange={addFoto} style={{display:'none'}}/>
          <div style={hint}>Fotos verticais (retrato) ficam melhores no totem. Use as setas para reordenar. As fotos são salvas na nuvem automaticamente.</div>
        </div>
      </div>

      {/* BANNERS */}
      <div className="card">
        <div className="card-hd"><span className="ch">Banners informativos</span><span style={{fontSize:11,color:T.onSurfaceLow}}>{(cfg.banners||[]).filter(b=>b.ativo).length} ativos</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{...hint,marginTop:0,marginBottom:12}}>Textos que aparecem entre as fotos (benefícios, cuidados, dicas). Desligue os que não quiser exibir.</div>
          {(cfg.banners||[]).map((b,i)=>(
            <div key={i} style={{border:`1px solid ${T.surfaceLow}`,borderRadius:14,padding:12,marginBottom:10,background:b.ativo?T.surfaceWhite:T.surfaceLow,opacity:b.ativo?1:.6}}>
              <div style={{display:'flex',gap:8,alignItems:'center',marginBottom:8}}>
                <input className="inp" style={{width:56,textAlign:'center',padding:'11px 6px'}} value={b.ic||''} onChange={e=>setBanner(i,'ic',e.target.value)} placeholder="💡"/>
                <input className="inp" style={{flex:1}} value={b.titulo||''} onChange={e=>setBanner(i,'titulo',e.target.value)} placeholder="Título do banner"/>
                <div onClick={()=>setBanner(i,'ativo',!b.ativo)} style={{width:44,height:24,borderRadius:12,cursor:'pointer',background:b.ativo?T.primary:T.surfaceHigh,position:'relative',flexShrink:0}}>
                  <div style={{position:'absolute',top:3,left:b.ativo?23:3,width:18,height:18,borderRadius:'50%',background:'#fff',transition:'left .2s',boxShadow:'0 1px 4px rgba(0,0,0,.2)'}}/>
                </div>
                <button onClick={()=>removeBanner(i)} style={{border:'none',background:'none',color:T.danger,cursor:'pointer',fontSize:16,padding:4,flexShrink:0}}>✕</button>
              </div>
              <textarea style={ta} value={b.texto||''} onChange={e=>setBanner(i,'texto',e.target.value)} placeholder="Texto do banner"/>
            </div>
          ))}
          <button onClick={addBanner} className="btn btn-ghost btn-sm" style={{marginTop:4}}>＋ Adicionar banner</button>
        </div>
      </div>

      {/* SELOS DE QUALIDADE */}
      <div className="card">
        <div className="card-hd"><span className="ch">Selos de qualidade</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{...hint,marginTop:0,marginBottom:12}}>Os 4 destaques que aparecem embaixo da curiosidade no totem (ícone + texto curto).</div>
          {(cfg.destaques||[]).slice(0,4).map((d,i)=>(
            <div key={i} style={{display:'flex',gap:8,marginBottom:8}}>
              <input className="inp" style={{width:56,textAlign:'center',padding:'11px 6px'}} value={d.ic||''} onChange={e=>setDest(i,'ic',e.target.value)} placeholder="✨"/>
              <input className="inp" style={{flex:1}} value={d.titulo||d.txt||''} onChange={e=>setDest(i,'titulo',e.target.value)} placeholder="Ex: Acabamento perfeito"/>
            </div>
          ))}
        </div>
      </div>

      {/* BOTÃO / RITMO */}
      <div className="card">
        <div className="card-hd"><span className="ch">Botão de agendamento e ritmo</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <label className="lbl">Título do botão</label>
          <input className="inp" value={cfg.cta?.titulo||''} onChange={e=>setCta('titulo',e.target.value)} placeholder="Ex: Agende seu horário"/>
          <label className="lbl">Texto de apoio</label>
          <input className="inp" value={cfg.cta?.texto||''} onChange={e=>setCta('texto',e.target.value)} placeholder="Ex: Toque para escolher data e serviço"/>
          <label className="lbl">Tempo de cada slide: {Math.max(3,Number(cfg.intervalo)||7)}s</label>
          <input type="range" min={3} max={15} step={1} value={Math.max(3,Number(cfg.intervalo)||7)} onChange={e=>setCfg(c=>({...c,intervalo:Number(e.target.value)}))} style={{width:'100%',accentColor:T.primary}}/>
        </div>
      </div>

      <button onClick={salvar} disabled={carregando||saving} className="btn btn-primary" style={{width:'100%',justifyContent:'center',padding:14,fontSize:13,opacity:(carregando||saving)?.6:1,cursor:(carregando||saving)?'not-allowed':'pointer'}}>
        {carregando?'Carregando…':saving?'Salvando…':'Salvar conteúdo do totem'}
      </button>
      <div style={{marginTop:10,fontSize:11,color:T.onSurfaceLow,textAlign:'center'}}>
        As fotos já são salvas ao subir. Este botão salva os banners, o botão e o ritmo do slideshow.
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════
// TOTEM / PERFIL MESA (tela do tablet)
// ══════════════════════════════════════════════════════
// Ícones desenhados do totem (o emoji 📅 aparecia como "July 17" no Android)
const TtIco={
  cal:()=>(<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3.2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M7.8 13.6h2M11.8 13.6h2M15.8 13.6h.4M7.8 17h2M11.8 17h2"/></svg>),
  seta:({esq})=>(<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{esq?<path d="M15 5l-7 7 7 7"/>:<path d="M9 5l7 7-7 7"/>}</svg>),
  sair:()=>(<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14"/><path d="M10 16l-4-4 4-4M6 12h10"/></svg>),
  qr:()=>(<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.6"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.6"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.6"/><path d="M14 14h2.6v2.6H14zM17.9 17.9h2.6v2.6h-2.6zM17.9 14h2.6M14 17.9v2.6"/></svg>),
  cadeado:()=>(<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/></svg>),
  selo:()=>(<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 2.4l2.3 4.7 5.2.76-3.75 3.66.88 5.18L12 18.9l-4.66 2.4.88-5.18L4.47 8.46l5.2-.76z"/></svg>),
  joia:()=>(<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 3h10l4 6-9 12L3 9z"/><path d="M3 9h18M8.5 3l-1.5 6 5 12M15.5 3l1.5 6-5 12"/></svg>),
  apagar:()=>(<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8.5 5H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8.5L3 12z"/><path d="M11.5 9.5l5 5M16.5 9.5l-5 5"/></svg>),
}

// Telefone digitado no teclado do totem: "(41) 99999-8888".
// Celular começa com 9 depois do DDD (11 dígitos); fixo tem 10.
function mascaraTel(d){
  const tpl=(d.length>2&&d[2]!=='9')?'(##) ####-####':'(##) #####-####'
  let i=0,feito='',resto=''
  for(const ch of tpl){
    if(i<d.length) feito+=(ch==='#'?d[i++]:ch)
    else resto+=(ch==='#'?'0':ch)
  }
  return {feito,resto,max:(tpl.match(/#/g)||[]).length}
}
const dois=n=>String(n).padStart(2,'0')

// ── ADM: Catálogo de Joias (Marketplace do totem) ──
function JoiasAdmin({toast2}){
  const [cfg,setCfg]=useState(DEFAULT_JOIAS)
  const [carregando,setCarregando]=useState(true)
  const [upIdx,setUpIdx]=useState(null)
  const fileRef=useRef(null)
  const alvoFoto=useRef(null)

  useEffect(()=>{
    let vivo=true
    carregarJoias().then(c=>{if(vivo)setCfg(c&&Array.isArray(c.itens)?c:DEFAULT_JOIAS)}).finally(()=>{if(vivo)setCarregando(false)})
    return()=>{vivo=false}
  },[])

  const persist=async(next)=>{ setCfg(next); const ok=await salvarJoias(next); if(!ok)toast2('Falha ao salvar.',false); return ok }
  const setItem=(i,k,v)=>setCfg(c=>{const it=[...(c.itens||[])];it[i]={...it[i],[k]:v};return{...c,itens:it}})
  const salvarItem=(i,k,v)=>persist({...cfg,itens:(cfg.itens||[]).map((it,idx)=>idx===i?{...it,[k]:v}:it)})

  function redimensiona(file){
    return new Promise((resolve,reject)=>{
      const r=new FileReader()
      r.onerror=()=>reject(new Error('read'))
      r.onload=()=>{
        const img=new Image()
        img.onerror=()=>reject(new Error('img'))
        img.onload=()=>{
          const maxW=1100
          const escala=Math.min(1,maxW/img.width)
          const w=Math.round(img.width*escala),h=Math.round(img.height*escala)
          const c=document.createElement('canvas');c.width=w;c.height=h
          c.getContext('2d').drawImage(img,0,0,w,h)
          resolve(c.toDataURL('image/jpeg',0.88))
        }
        img.src=r.result
      }
      r.readAsDataURL(file)
    })
  }

  function escolherFoto(i){ alvoFoto.current=i; fileRef.current&&fileRef.current.click() }
  async function addFotoItem(e){
    const i=alvoFoto.current; const f=e.target.files&&e.target.files[0]; e.target.value=''
    if(f==null||i==null)return
    setUpIdx(i)
    try{
      const dataUrl=await redimensiona(f)
      const res=await fetch('/api/mesa-upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dataUrl})})
      const json=await res.json()
      if(!json.ok){toast2(json.erro||'Falha ao enviar a foto.',false);setUpIdx(null);return}
      const antigo=(cfg.itens||[])[i]
      const it=(cfg.itens||[]).map((x,idx)=>idx===i?{...x,foto:json.url,fotoPath:json.path}:x)
      const ok=await persist({...cfg,itens:it})
      if(antigo&&antigo.fotoPath){ fetch('/api/mesa-upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',path:antigo.fotoPath})}).catch(()=>{}) }
      toast2(ok?'Foto atualizada!':'Foto enviada, mas falhou ao salvar.',ok)
    }catch(err){toast2('Não consegui processar a imagem.',false)}
    setUpIdx(null)
  }

  function addPeca(){
    const nova={slug:'nova-'+Math.random().toString(36).slice(2,8),nome:'Nova peça',categoria:'Anéis',preco:0,foto:'',qtd:1,ativo:true,descricao:''}
    persist({...cfg,itens:[nova,...(cfg.itens||[])]})
    toast2('Peça adicionada — preencha os dados.',true)
  }
  async function removePeca(i){
    const it=(cfg.itens||[])[i]
    if(typeof window!=='undefined'&&!window.confirm(`Remover "${it?.nome||'esta peça'}" do catálogo?`))return
    await persist({...cfg,itens:(cfg.itens||[]).filter((_,idx)=>idx!==i)})
    if(it&&it.fotoPath){ fetch('/api/mesa-upload',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',path:it.fotoPath})}).catch(()=>{}) }
    toast2('Peça removida.',true)
  }

  const ta={width:'100%',minHeight:60,padding:'10px 12px',background:T.surfaceLow,border:'1px solid transparent',borderRadius:10,fontFamily:'Manrope,sans-serif',fontSize:13,color:T.onSurface,outline:'none',boxSizing:'border-box',resize:'vertical',lineHeight:1.5}
  const stepBtn={width:30,height:30,borderRadius:8,border:`1px solid ${T.surfaceHigh}`,background:T.surfaceLow,color:T.onSurface,fontSize:16,cursor:'pointer',lineHeight:1,flexShrink:0}

  if(carregando)return <div style={{padding:40,textAlign:'center',color:T.onSurfaceLow,fontSize:13}}>Carregando catálogo…</div>

  const itens=cfg.itens||[]
  const ativos=itens.filter(j=>j.ativo!==false).length
  const esgotados=itens.filter(j=>(j.qtd||0)<=0).length

  return(
    <div style={{maxWidth:820}}>
      <div className="card">
        <div className="card-hd"><span className="ch">Catálogo de Joias</span><span style={{fontSize:11,color:T.onSurfaceLow}}>{ativos} ativas · {esgotados} esgotadas · {itens.length} no total</span></div>
        <div style={{padding:'0 22px 20px'}}>
          <div style={{fontSize:13,color:T.onSurfaceLow,lineHeight:1.6,marginBottom:14}}>
            Edite preço, quantidade, foto e descrição de cada peça. Quando a <b>quantidade chega a 0</b>, a peça aparece como <b>Esgotado</b>. Desligue <b>Ativa</b> para escondê-la. Para ligar/desligar o Marketplace do totem, use a aba <b style={{color:T.primary}}>Totem / Mesa</b>. O catálogo aparece também na <b>Loja</b> do app da cliente. As alterações aparecem em poucos minutos.
          </div>
          <label className="lbl">WhatsApp da loja <span style={{color:T.onSurfaceLow,fontWeight:400}}>(para a cliente reservar pelo app — deixe em branco para não mostrar o botão)</span></label>
          <input className="inp" value={cfg.whatsapp||''} onChange={e=>setCfg(c=>({...c,whatsapp:e.target.value}))} onBlur={()=>persist(cfg)} placeholder="(41) 99999-0000"/>
          <button onClick={addPeca} className="btn btn-primary" style={{padding:'11px 18px',fontSize:13,marginTop:14}}>＋ Adicionar peça</button>
        </div>
      </div>

      {itens.map((it,i)=>(
        <div className="card" key={it.slug||i} style={{opacity:it.ativo===false?.6:1}}>
          <div style={{padding:16,display:'flex',gap:14,alignItems:'flex-start',flexWrap:'wrap'}}>
            <div style={{position:'relative',width:92,height:92,flexShrink:0,borderRadius:12,overflow:'hidden',background:T.surfaceLow}}>
              {it.foto?<img src={it.foto} alt="" style={{width:'100%',height:'100%',objectFit:'cover',display:'block'}}/>:<div style={{display:'grid',placeItems:'center',height:'100%',color:T.onSurfaceLow,fontSize:24}}>💍</div>}
              <button onClick={()=>escolherFoto(i)} disabled={upIdx===i} style={{position:'absolute',bottom:0,left:0,right:0,border:'none',background:'rgba(0,0,0,.55)',color:'#fff',fontSize:11,padding:'5px 0',cursor:upIdx===i?'wait':'pointer'}}>{upIdx===i?'Enviando…':'Trocar foto'}</button>
              {(it.qtd||0)<=0&&<div style={{position:'absolute',top:4,left:4,background:'rgba(59,41,20,.85)',color:'#fff',fontSize:9,fontWeight:800,letterSpacing:'.08em',padding:'3px 6px',borderRadius:6}}>ESGOTADO</div>}
            </div>
            <div style={{flex:1,minWidth:230,display:'flex',flexDirection:'column',gap:8}}>
              <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                <input className="inp" style={{flex:2,minWidth:150}} value={it.nome||''} onChange={e=>setItem(i,'nome',e.target.value)} onBlur={()=>persist(cfg)} placeholder="Nome da peça"/>
                <select className="inp" style={{flex:1,minWidth:120}} value={it.categoria||'Anéis'} onChange={e=>salvarItem(i,'categoria',e.target.value)}>
                  {JOIAS_CAT_ORDER.map(c=><option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div style={{display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
                <div style={{display:'flex',alignItems:'center',gap:6}}>
                  <span style={{fontSize:12,color:T.onSurfaceLow}}>R$</span>
                  <input className="inp" type="number" step="0.01" style={{width:94}} value={it.preco??''} onChange={e=>setItem(i,'preco',parseFloat(e.target.value)||0)} onBlur={()=>persist(cfg)} placeholder="0,00"/>
                </div>
                <div style={{display:'flex',alignItems:'center',gap:6}}>
                  <span style={{fontSize:12,color:T.onSurfaceLow}}>Qtd</span>
                  <button onClick={()=>salvarItem(i,'qtd',Math.max(0,(it.qtd||0)-1))} style={stepBtn}>−</button>
                  <input className="inp" type="number" style={{width:54,textAlign:'center'}} value={it.qtd??0} onChange={e=>setItem(i,'qtd',Math.max(0,parseInt(e.target.value)||0))} onBlur={()=>persist(cfg)}/>
                  <button onClick={()=>salvarItem(i,'qtd',(it.qtd||0)+1)} style={stepBtn}>＋</button>
                </div>
                <div style={{display:'flex',alignItems:'center',gap:8,marginLeft:'auto'}}>
                  <span style={{fontSize:12,color:T.onSurfaceLow}}>Ativa</span>
                  <div onClick={()=>salvarItem(i,'ativo',!(it.ativo!==false))} style={{width:44,height:24,borderRadius:12,cursor:'pointer',background:(it.ativo!==false)?T.primary:T.surfaceHigh,position:'relative',flexShrink:0}}>
                    <div style={{position:'absolute',top:3,left:(it.ativo!==false)?23:3,width:18,height:18,borderRadius:'50%',background:'#fff',transition:'left .2s',boxShadow:'0 1px 4px rgba(0,0,0,.2)'}}/>
                  </div>
                  <button onClick={()=>removePeca(i)} title="Remover" style={{border:'none',background:'none',color:T.danger,cursor:'pointer',fontSize:16,padding:4,flexShrink:0}}>✕</button>
                </div>
              </div>
              <textarea style={ta} value={it.descricao||''} onChange={e=>setItem(i,'descricao',e.target.value)} onBlur={()=>persist(cfg)} placeholder="Descrição da peça"/>
            </div>
          </div>
        </div>
      ))}
      <input ref={fileRef} type="file" accept="image/*" onChange={addFotoItem} style={{display:'none'}}/>
    </div>
  )
}

function Mesa({onExit,salonName='Morgane Faoli Nail Style'}){
  const [cfg,setCfg]=useState(DEFAULT_MESA)
  const [view,setView]=useState('display')   // display | id | cliente
  const [idView,setIdView]=useState('phone') // phone | nome
  const [phone,setPhone]=useState('')        // só os dígitos
  const [nome,setNome]=useState('')
  const [cli,setCli]=useState(null)
  const [err,setErr]=useState('')
  const [loading,setLoading]=useState(false)
  // Carrosséis: o slide atual e o que está saindo (para a transição suave).
  // n conta as trocas — reinicia o relógio e a barrinha de progresso.
  const [foto,setFoto]=useState({i:0,prev:null,n:0})
  const [info,setInfo]=useState({i:0,prev:null,n:0})
  // Marketplace de Joias (vitrine de semijoias — catálogo estático)
  const [joiaCat,setJoiaCat]=useState('Todas')
  const [joia,setJoia]=useState({i:0,prev:null,n:0})
  const [joiasCfg,setJoiasCfg]=useState(DEFAULT_JOIAS)
  const joiasAtivas=useMemo(()=>ordenaJoias((joiasCfg.itens||[]).filter(j=>j&&j.ativo!==false)),[joiasCfg])
  const JOIAS_CATEGORIAS=useMemo(()=>['Todas',...JOIAS_CAT_ORDER.filter(c=>joiasAtivas.some(j=>j.categoria===c))],[joiasAtivas])
  const joiasFiltradas=useMemo(()=>joiaCat==='Todas'?joiasAtivas:joiasAtivas.filter(j=>j.categoria===joiaCat),[joiaCat,joiasAtivas])
  const stripRef=useRef(null)
  const toque=useRef(null)
  useBrilhoVidro()
  // Pix: gerado e conferido aqui no aparelho (chave fixa no código — lib/pix.js)
  const pix=useMemo(()=>{
    const r=pixConferido()
    return r.ok?{...r,caminho:r.modulos.map(([c,l])=>`M${c} ${l}h1v1h-1z`).join('')}:r
  },[])

  useEffect(()=>{
    let vivo=true
    const load=()=>carregarMesa().then(c=>{if(vivo)setCfg(c)})
    load()
    const t=setInterval(load,5*60*1000) // atualiza o conteúdo a cada 5 min
    return()=>{vivo=false;clearInterval(t)}
  },[])

  // Catálogo de joias (banco) — recarrega a cada 5 min para refletir o ADM
  useEffect(()=>{
    let vivo=true
    const load=()=>carregarJoias().then(c=>{if(vivo)setJoiasCfg(c)})
    load()
    const t=setInterval(load,5*60*1000)
    return()=>{vivo=false;clearInterval(t)}
  },[])

  const fotos=(cfg.fotos||[]).filter(f=>f&&f.url)
  const banners=(cfg.banners||[]).filter(b=>b&&b.ativo&&(b.titulo||b.texto))
  const destaques=(cfg.destaques||[]).filter(d=>d&&(d.titulo||d.txt))
  const nFotos=fotos.length, nBanners=banners.length
  const fCur=nFotos?foto.i%nFotos:0
  const fPrev=(foto.prev!=null&&foto.prev<nFotos&&foto.prev!==fCur)?foto.prev:null
  const bCur=nBanners?info.i%nBanners:0
  const bPrev=(info.prev!=null&&info.prev<nBanners&&info.prev!==bCur)?info.prev:null
  const secs=Math.max(3,Number(cfg.intervalo)||7)
  const durFoto=secs*1000
  // a 1ª curiosidade fica meio ciclo a mais: foto e texto não trocam no mesmo instante
  const durInfo=info.n===0?secs*1500:secs*1000

  const irFoto=passo=>{ if(nFotos<2)return; setFoto(s=>{const c=s.i%nFotos;return{i:(c+passo+nFotos)%nFotos,prev:c,n:s.n+1}}) }
  const fotoEm=i=>setFoto(s=>{const c=nFotos?s.i%nFotos:0;return i===c?s:{i,prev:c,n:s.n+1}})
  const irInfo=passo=>{ if(nBanners<2)return; setInfo(s=>{const c=s.i%nBanners;return{i:(c+passo+nBanners)%nBanners,prev:c,n:s.n+1}}) }
  const irJoia=passo=>{ const n=joiasFiltradas.length; if(n<1)return; setJoia(s=>({i:(((s.i+passo)%n)+n)%n,prev:s.i,n:s.n+1})) }
  const joiaEm=i=>setJoia(s=>(i===s.i?s:{i,prev:s.i,n:s.n+1}))
  const abrirJoias=()=>{setJoiaCat('Todas');setJoia({i:0,prev:null,n:0});setView('joias')}

  // Avanço automático: cada carrossel tem o seu relógio, que recomeça quando alguém toca
  useEffect(()=>{
    if(view!=='display'||nFotos<2)return
    const t=setTimeout(()=>irFoto(1),durFoto)
    return()=>clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view,nFotos,foto.n,durFoto])
  useEffect(()=>{
    if(view!=='display'||nBanners<2)return
    const t=setTimeout(()=>irInfo(1),durInfo)
    return()=>clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view,nBanners,info.n,durInfo])

  // mantém a miniatura ativa à vista (rola só a faixa, nunca a página)
  useEffect(()=>{
    const el=stripRef.current; if(!el)return
    const th=el.children[fCur]; if(!th)return
    el.scrollTo({left:Math.max(0,th.offsetLeft-(el.clientWidth-th.offsetWidth)/2),behavior:'smooth'})
  },[fCur,view,nFotos])

  // Carrossel de joias: avanço automático contínuo (vitrine de produtos)
  const durJoia=5000
  useEffect(()=>{
    if(view!=='joias'||joiasFiltradas.length<2)return
    const t=setTimeout(()=>irJoia(1),durJoia)
    return()=>clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view,joia.n,joiaCat])

  // Miniaturas de joias acompanham o carrossel (rolagem contínua)
  useEffect(()=>{
    if(view!=='joias')return
    const el=stripRef.current; if(!el)return
    const n=joiasFiltradas.length; if(!n)return
    const idx=((joia.i%n)+n)%n
    const th=el.children[idx]; if(!th)return
    el.scrollTo({left:Math.max(0,th.offsetLeft-(el.clientWidth-th.offsetWidth)/2),behavior:'smooth'})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[joia.n,view,joiaCat,joiasFiltradas.length])

  // Se a cliente parar no meio do agendamento, volta ao totem sozinho
  // (a vitrine de joias fica rodando: não volta sozinha)
  useEffect(()=>{
    if(view==='display'||view==='joias')return
    let t
    const reset=()=>{clearTimeout(t);t=setTimeout(voltarTotem,120000)}
    reset()
    window.addEventListener('pointerdown',reset);window.addEventListener('keydown',reset)
    return()=>{clearTimeout(t);window.removeEventListener('pointerdown',reset);window.removeEventListener('keydown',reset)}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view])

  function voltarTotem(){
    // encerra no servidor a sessão curta da cliente identificada
    fetch('/api/mesa-cliente',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sair'})}).catch(()=>{})
    setView('display');setIdView('phone');setPhone('');setNome('');setCli(null);setErr('')
  }
  function abrirAgendar(){setErr('');setPhone('');setNome('');setIdView('phone');setView('id')}

  function tecla(k){
    setErr('')
    setPhone(p=>{
      if(k==='del')return p.slice(0,-1)
      if(k==='limpar')return ''
      const novo=p+k
      return novo.length>mascaraTel(novo).max?p:novo
    })
  }

  async function identificar(){
    if(loading)return
    if(phone.replace(/\D/g,'').length<10){setErr('Informe um telefone válido, com DDD.');return}
    setLoading(true);setErr('')
    try{
      const res=await fetch('/api/mesa-cliente',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone})})
      const json=await res.json();setLoading(false)
      if(!json.ok){setErr(json.erro||'Não consegui verificar. Tente de novo.');return}
      if(json.cliente){setCli(json.cliente);setView('cliente');return}
      if(json.novo){setIdView('nome');return}
    }catch(e){setLoading(false);setErr('Erro de conexão. Tente novamente.')}
  }
  async function cadastrar(){
    if(loading)return
    if(nome.trim().length<2){setErr('Digite seu nome, por favor.');return}
    setLoading(true);setErr('')
    try{
      const res=await fetch('/api/mesa-cliente',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone,nome:nome.trim()})})
      const json=await res.json();setLoading(false)
      if(!json.ok||!json.cliente){setErr(json.erro||'Não consegui cadastrar. Tente de novo.');return}
      setCli(json.cliente);setView('cliente')
    }catch(e){setLoading(false);setErr('Erro de conexão. Tente novamente.')}
  }

  // teclado físico também funciona na tela do telefone (útil no computador)
  useEffect(()=>{
    if(view!=='id'||idView!=='phone')return
    const onKey=e=>{
      if(/^[0-9]$/.test(e.key)){e.preventDefault();tecla(e.key)}
      else if(e.key==='Backspace'){e.preventDefault();tecla('del')}
      else if(e.key==='Enter'){e.preventDefault();identificar()}
    }
    window.addEventListener('keydown',onKey)
    return()=>window.removeEventListener('keydown',onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[view,idView,phone,loading])

  // ── Agendamento: reaproveita todo o portal da cliente ──
  if(view==='cliente'&&cli){
    return <PortalCliente cliente={cli} onLogout={voltarTotem} salonName={salonName}/>
  }

  const TOTEM_CSS=`${VIDRO_CSS}
    body{background:#FBF8F3!important;}
    .tt-wrap{
      --ouro:#b8862f;--ouro-claro:#d9b46e;--ouro-txt:#9A7D56;--dourado:linear-gradient(135deg,#d9b46e 0%,#b8862f 52%,#9A7D56 100%);
      --ink:#2a2017;--ink2:#7d6c55;--ink3:#b0a089;--marrom:#3b2914;
      --linha:rgba(154,125,86,.16);--linha-forte:rgba(154,125,86,.3);
      --saida:cubic-bezier(.22,1,.36,1);
      position:relative;isolation:isolate;height:100vh;height:100dvh;overflow:hidden;color:var(--ink);
      padding:max(18px,env(safe-area-inset-top)) clamp(18px,2.4vw,34px) max(18px,env(safe-area-inset-bottom));}
    .tt-in{animation:tt-sobe .9s var(--saida) backwards;animation-delay:var(--d,0s);}
    @keyframes tt-sobe{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
    @keyframes tt-prog{from{transform:scaleX(0)}to{transform:scaleX(1)}}

    /* ── grade: foto à esquerda, conteúdo à direita, botão embaixo ── */
    .tt-vitrine{display:grid;
      grid-template-columns:minmax(0,42fr) minmax(0,58fr);
      grid-template-rows:auto minmax(0,1fr) auto auto;
      grid-template-areas:"stage brand" "stage info" "thumbs badges" "cta cta";
      column-gap:clamp(18px,2.2vw,30px);row-gap:clamp(12px,2.2vh,20px);}
    .tt-brand{grid-area:brand;} .tt-stage{grid-area:stage;} .tt-thumbs{grid-area:thumbs;}
    .tt-info{grid-area:info;} .tt-badges{grid-area:badges;} .tt-acoes{grid-area:cta;}
    .tt-acoes{display:flex;gap:clamp(10px,1.4vw,16px);min-width:0;}
    .tt-acoes .tt-cta{flex:1;min-width:0;}

    /* marca */
    .tt-brand{text-align:center;padding-top:clamp(4px,1.2vh,14px);}
    .tt-brand-eyebrow{font:700 clamp(10px,.95vw,12px)/1 'Manrope',sans-serif;letter-spacing:.55em;margin-right:-.55em;
      text-transform:uppercase;color:var(--ouro-txt);}
    .tt-brand-name{font-family:'Noto Serif',serif;font-weight:600;font-size:clamp(30px,min(3.9vw,7.2vh),58px);line-height:1;
      letter-spacing:.07em;margin:.34em -.07em 0 0;text-transform:uppercase;color:var(--marrom);}
    .tt-brand-script{display:flex;align-items:center;justify-content:center;gap:16px;margin-top:2px;}
    .tt-brand-script::before,.tt-brand-script::after{content:'';height:1px;width:clamp(40px,5vw,84px);
      background:linear-gradient(90deg,transparent,rgba(184,134,47,.75));}
    .tt-brand-script::after{transform:scaleX(-1);}
    .tt-brand-script span{font-family:'Parisienne',cursive;font-size:clamp(26px,min(2.5vw,4.8vh),36px);line-height:1.25;padding:0 .18em;color:#a9781f;
      background:linear-gradient(135deg,#d9b46e 0%,#b8862f 48%,#8e6420 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;}

    /* foto em destaque — inteira, sem corte; o fundo é a própria foto desfocada */
    .tt-stage{position:relative;min-height:0;border-radius:clamp(20px,2.3vw,30px);overflow:hidden;background:#f1e7d8;
      box-shadow:0 0 0 3px #fff,0 28px 60px -24px rgba(120,80,30,.45),0 4px 14px rgba(160,110,60,.12);touch-action:pan-y;cursor:pointer;isolation:isolate;}
    .tt-stage::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:3;
      box-shadow:inset 0 0 0 1px rgba(154,125,86,.12);}
    .tt-slide{position:absolute;inset:0;}
    .tt-slide.in{z-index:2;animation:tt-foto-in 1s var(--saida) both;}
    .tt-slide.out{z-index:1;}
    .tt-slide-bg{position:absolute;inset:-8%;background-size:cover;background-position:center;
      filter:blur(20px) brightness(1.05) saturate(1.15);}
    .tt-slide-veu{position:absolute;inset:0;background:radial-gradient(75% 85% at 50% 50%,rgba(251,248,243,.08),rgba(251,248,243,.6));}
    .tt-slide-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block;-webkit-user-drag:none;user-select:none;}
    .tt-slide.in .tt-slide-img{animation:tt-foto-zoom 1.3s var(--saida) both;}
    @keyframes tt-foto-in{from{opacity:0}to{opacity:1}}
    @keyframes tt-foto-zoom{from{transform:scale(.965)}to{transform:none}}
    .tt-ph{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
      text-align:center;padding:30px;color:var(--ink2);font-size:15px;line-height:1.5;}
    .tt-ph .i{font-size:48px;}
    .tt-nav{position:absolute;top:50%;z-index:4;width:58px;height:58px;margin-top:-29px;border:0;border-radius:50%;
      display:grid;place-items:center;cursor:pointer;}
    .tt-nav.esq{left:14px;} .tt-nav.dir{right:14px;}
    .tt-count{position:absolute;left:50%;bottom:14px;z-index:4;transform:translateX(-50%);padding:9px 16px;border-radius:999px;
      font:600 13px/1 'Manrope',sans-serif;letter-spacing:.14em;font-variant-numeric:tabular-nums;color:var(--ink2);}
    .tt-count b{color:var(--ink);font-weight:800;}
    .tt-nav{color:var(--marrom);}

    /* miniaturas */
    .tt-thumbs{display:flex;align-items:center;gap:10px;min-width:0;}
    .tt-thumbstrip{position:relative;flex:1;min-width:0;display:flex;gap:10px;overflow-x:auto;padding:6px 16px 12px;scrollbar-width:none;margin:-6px -16px -12px;
      -webkit-mask-image:linear-gradient(90deg,transparent,#000 16px,#000 calc(100% - 16px),transparent);
      mask-image:linear-gradient(90deg,transparent,#000 16px,#000 calc(100% - 16px),transparent);}
    .tt-thumbstrip::-webkit-scrollbar{display:none;}
    .tt-thumb{position:relative;flex:0 0 auto;width:clamp(56px,5.8vw,76px);aspect-ratio:1;border-radius:16px;overflow:hidden;
      border:0;padding:0;cursor:pointer;background:#efe5d6;opacity:.62;transition:opacity .35s ease;box-shadow:0 6px 14px -6px rgba(140,95,40,.45);}
    .tt-thumb img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;}
    .tt-thumb::after{content:'';position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 2px rgba(255,255,255,.95);}
    .tt-thumb.on{opacity:1;}
    .tt-thumb.on::after{box-shadow:inset 0 0 0 3px var(--ouro-claro);}
    .tt-thumb-prog{position:absolute;left:9px;right:9px;bottom:8px;height:3px;border-radius:2px;background:rgba(255,255,255,.7);overflow:hidden;z-index:1;}
    .tt-thumb-prog i{display:block;height:100%;background:var(--ouro);transform-origin:left center;animation:tt-prog linear both;}

    /* curiosidades — o destaque de texto da tela */
    .tt-info{position:relative;min-height:0;display:flex;flex-direction:column;cursor:pointer;overflow:hidden;
      border-radius:clamp(20px,2.3vw,30px);padding:clamp(16px,2.6vh,30px) clamp(20px,2.4vw,38px) clamp(16px,2.4vh,26px);
      background:radial-gradient(120% 80% at 100% 0%,rgba(226,181,105,.30),transparent 55%),linear-gradient(150deg,#f8ece1 0%,#f3d9c8 55%,#eec7b3 100%);
      box-shadow:0 18px 44px rgba(160,110,60,.18),0 0 0 1px rgba(201,153,47,.3);}
    .tt-info::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.6);}
    .tt-info-top{display:flex;align-items:center;gap:14px;}
    .tt-info-ic{flex:0 0 auto;width:clamp(46px,6vh,60px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;
      font-size:clamp(21px,2.8vh,28px);background:#fffdf9;box-shadow:0 4px 12px rgba(160,110,60,.2),inset 0 0 0 1px rgba(255,255,255,.9);
      animation:tt-pop .7s var(--saida) backwards;}
    @keyframes tt-pop{from{opacity:0;transform:scale(.8)}to{opacity:1;transform:none}}
    .tt-info-label{flex:1;min-width:0;font:700 clamp(10px,.95vw,12px)/1.3 'Manrope',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:var(--ouro-txt);}
    .tt-info-count{font:600 14px/1 'Manrope',sans-serif;letter-spacing:.1em;color:var(--ink);font-variant-numeric:tabular-nums;}
    .tt-info-count span{color:var(--ink3);}
    .tt-info-stack{flex:1;min-height:0;display:grid;align-items:center;overflow:hidden;margin:clamp(6px,1.4vh,16px) 0;}
    .tt-info-item{grid-area:1/1;min-width:0;}
    .tt-info-item.in{animation:tt-texto-in .85s .2s var(--saida) both;}
    .tt-info-item.out{animation:tt-texto-out .4s ease both;pointer-events:none;}
    @keyframes tt-texto-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
    @keyframes tt-texto-out{from{opacity:1}to{opacity:0;transform:translateY(-8px)}}
    .tt-info-tt{font-family:'Noto Serif',serif;font-weight:600;font-size:clamp(22px,min(3.2vw,5.6vh),50px);line-height:1.14;
      letter-spacing:-.01em;color:var(--marrom);text-wrap:balance;}
    .tt-info-tx{margin-top:clamp(8px,1.6vh,16px);font:400 clamp(15px,min(1.8vw,3.2vh),25px)/1.55 'Manrope',sans-serif;color:#6a5641;
      max-width:52ch;text-wrap:pretty;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;}
    .tt-info-prog{display:flex;gap:6px;}
    .tt-info-prog span{flex:1;height:3px;border-radius:2px;background:rgba(154,125,86,.18);overflow:hidden;}
    .tt-info-prog span.feito{background:rgba(184,134,47,.5);}
    .tt-info-prog i{display:block;height:100%;background:linear-gradient(90deg,#d9b46e,#b8862f);transform-origin:left center;animation:tt-prog linear both;}

    /* selos de qualidade */
    .tt-badges{display:flex;align-items:stretch;min-width:0;border-radius:22px;padding:8px 4px;container-type:inline-size;
      background:#fffdf9;box-shadow:0 0 0 1px var(--linha),0 1px 2px rgba(70,45,15,.04),0 6px 20px rgba(70,45,15,.05);}
    .tt-badge{position:relative;flex:1;min-width:0;display:flex;align-items:center;gap:10px;padding:6px clamp(8px,1vw,14px);}
    .tt-badge+.tt-badge::before{content:'';position:absolute;left:0;top:16%;bottom:16%;width:1px;
      background:linear-gradient(transparent,rgba(154,125,86,.24),transparent);}
    .tt-badge-ic{flex:0 0 auto;width:clamp(36px,4.6vh,44px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;font-size:clamp(16px,2.1vh,19px);
      background:linear-gradient(160deg,#fbf3e6,#f5e6d2);box-shadow:0 3px 10px rgba(160,110,60,.16),inset 0 1px 0 #fff;}
    .tt-badge-label{min-width:0;font:600 clamp(12px,1.08vw,14px)/1.3 'Manrope',sans-serif;color:var(--ink2);}
    @container (max-width:660px){
      .tt-badge{flex-direction:column;justify-content:center;gap:7px;padding:4px 6px;text-align:center;}
      .tt-badge-ic{width:36px;font-size:16px;}
      .tt-badge-label{font-size:12.5px;}
    }

    /* botão dourado */
    .tt-cta{position:relative;overflow:hidden;isolation:isolate;display:flex;align-items:center;gap:clamp(12px,1.6vw,20px);width:100%;
      min-height:clamp(70px,10.5vh,92px);padding:10px 11px 10px clamp(12px,1.4vw,18px);border:0;border-radius:999px;cursor:pointer;text-align:left;
      background:linear-gradient(100deg,#8e6420 0%,#a8782a 30%,#b8862f 55%,#d9b46e 100%);
      box-shadow:0 18px 40px -12px rgba(154,125,86,.55),inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(90,55,15,.25);
      color:#fff;transition:transform .2s var(--saida);}
    .tt-cta::after{content:'';position:absolute;top:0;bottom:0;left:0;width:26%;z-index:-1;pointer-events:none;
      background:linear-gradient(100deg,transparent,rgba(255,255,255,.42),transparent);
      transform:translateX(-130%) skewX(-18deg);animation:tt-brilho 8s 2.5s ease-in-out infinite;}
    @keyframes tt-brilho{0%{transform:translateX(-130%) skewX(-18deg)}20%,100%{transform:translateX(480%) skewX(-18deg)}}
    .tt-cta:active{transform:scale(.985);}
    .tt-cta-ic{position:relative;flex:0 0 auto;width:clamp(48px,7vh,64px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;color:#fff;}
    .tt-cta-ic.vidro-claro{background:linear-gradient(180deg,rgba(255,255,255,.42),rgba(255,255,255,.12));
      box-shadow:inset 0 1px 1px rgba(255,255,255,.7),inset 0 -1px 1px rgba(255,255,255,.2),0 6px 16px -8px rgba(90,55,15,.4);}
    .tt-cta-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;}
    .tt-cta-t1{font-family:'Noto Serif',serif;font-weight:700;font-size:clamp(19px,2.1vw,28px);line-height:1.1;letter-spacing:.08em;
      text-transform:uppercase;color:#fff;text-shadow:0 1px 1px rgba(90,55,15,.25);}
    .tt-cta-t2{font:500 clamp(13px,1.15vw,15px)/1.35 'Manrope',sans-serif;color:rgba(255,255,255,.9);}
    .tt-cta-go{position:relative;flex:0 0 auto;width:clamp(52px,7.6vh,70px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;color:#8e6420;}
    .tt-cta-go.vidro-claro{background:linear-gradient(180deg,rgba(255,255,255,.96),rgba(255,250,240,.78));
      box-shadow:inset 0 1px 1px #fff,inset 0 -1px 1px rgba(255,255,255,.5),0 10px 22px -8px rgba(90,55,15,.5);}
    .tt-cta-go svg{animation:tt-cutuca 4s 3s var(--saida) infinite;}
    @keyframes tt-cutuca{0%,80%,100%{transform:none}87%{transform:translateX(5px)}94%{transform:translateX(-1px)}}

    /* botão Pagar com Pix */
    .tt-pixbtn{position:relative;flex:0 0 auto;display:flex;align-items:center;gap:12px;border:0;border-radius:999px;cursor:pointer;
      padding:0 clamp(18px,2.2vw,30px) 0 clamp(10px,1vw,14px);color:var(--marrom);text-align:left;}
    .tt-pixbtn.vidro-claro{background:linear-gradient(180deg,#fff,rgba(255,252,246,.92));
      box-shadow:inset 0 1px 1px #fff,inset 0 0 0 1px rgba(154,125,86,.16),0 16px 34px -16px rgba(110,72,25,.4);}
    .tt-pixbtn .ic{flex:0 0 auto;width:clamp(44px,6.4vh,58px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;
      color:#1f9c8f;background:linear-gradient(160deg,#e8f7f4,#d5efea);box-shadow:inset 0 1px 0 #fff;}
    .tt-pixbtn b{display:block;font:800 clamp(15px,1.45vw,19px)/1.15 'Manrope',sans-serif;letter-spacing:-.01em;}
    .tt-pixbtn small{display:block;margin-top:3px;font:500 clamp(11.5px,1vw,13px)/1.2 'Manrope',sans-serif;color:var(--ink2);}
    @media (max-width:700px){.tt-pixbtn small{display:none;}}

    /* ── tela do Pix ── */
    .tt-pix{display:flex;align-items:center;justify-content:center;}
    .tt-wrap.tt-pix{overflow-y:auto;}          /* tela muito pequena: rola em vez de cortar */
    .tt-pix .tt-pixcard{margin:auto;}
    .tt-pixcard{width:100%;max-width:1000px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:clamp(22px,4vw,56px);align-items:center;
      padding:clamp(20px,3.6vh,44px) clamp(22px,3.6vw,52px);border-radius:34px;background:#fffdf9;color:#241d13;
      box-shadow:0 0 0 1px rgba(154,125,86,.14),0 40px 90px -36px rgba(120,80,30,.4),0 6px 20px rgba(70,45,15,.05);
      animation:tt-card-in .7s var(--saida) backwards;}
    .tt-pix-qr{display:flex;flex-direction:column;align-items:center;gap:clamp(10px,1.6vh,16px);}
    .tt-pix-qr svg{display:block;width:min(48vh,400px);height:auto;aspect-ratio:1;border-radius:20px;background:#fff;
      box-shadow:0 0 0 1px rgba(154,125,86,.18),0 16px 34px -16px rgba(110,72,25,.4);}
    .tt-pix-erro{width:min(48vh,400px);aspect-ratio:1;border-radius:20px;display:grid;place-items:center;text-align:center;padding:24px;
      background:#fdecec;color:#9b2c2c;font:600 15px/1.5 'Manrope',sans-serif;}
    .tt-pix-chave{text-align:center;}
    .tt-pix-chave span{display:block;font:700 11px/1.4 'Manrope',sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#a87b35;}
    .tt-pix-chave b{display:block;margin-top:4px;font:800 clamp(22px,3.4vh,28px)/1.1 'Manrope',sans-serif;letter-spacing:.02em;font-variant-numeric:tabular-nums;color:#241d13;}
    .tt-pix-info .tt-idtitle{margin-top:8px;}
    .tt-pix-passos{list-style:none;margin:clamp(10px,1.8vh,18px) 0 0;padding:0;display:grid;gap:clamp(8px,1.3vh,12px);}
    .tt-pix-passos li{display:flex;gap:12px;align-items:flex-start;font:500 clamp(14.5px,2.1vh,17px)/1.45 'Manrope',sans-serif;color:#4a3a28;}
    .tt-pix-passos li>b{flex:0 0 26px;height:26px;margin-top:1px;border-radius:50%;display:grid;place-items:center;background:var(--dourado);color:#fff;font-size:13px;font-weight:800;}
    .tt-pix-obs{display:block;margin-top:3px;font-size:.84em;line-height:1.4;color:var(--ink2);}
    .tt-pix-seguro{margin-top:clamp(12px,2.2vh,20px);padding:clamp(12px,2vh,16px) 18px;border-radius:18px;background:#f0f8f2;box-shadow:inset 0 0 0 1px rgba(58,122,74,.22);}
    .tt-pix-seguro .t{display:flex;align-items:center;gap:8px;font:800 clamp(14.5px,2vh,16px)/1.3 'Manrope',sans-serif;color:#2e6040;}
    .tt-pix-seguro ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:5px;}
    .tt-pix-seguro li{font:500 clamp(14px,2vh,16px)/1.4 'Manrope',sans-serif;color:#2b3a2e;}
    .tt-pix-seguro li i{font-style:normal;font-weight:800;color:#3a7a4a;margin-right:6px;}
    .tt-pix-seguro .alerta{margin-top:10px;padding:9px 12px;border-radius:12px;background:#fdecec;color:#9b2c2c;font:600 clamp(13.5px,1.9vh,15px)/1.4 'Manrope',sans-serif;}
    .tt-pix-info .tt-go{margin-top:clamp(12px,2.2vh,20px);}
    @media (orientation:portrait){
      .tt-wrap.tt-pix{padding-top:max(70px,env(safe-area-inset-top));}   /* cartão começa abaixo do Voltar */
      .tt-pixcard{grid-template-columns:minmax(0,1fr);max-width:620px;}
      .tt-pix-info{text-align:center;}
      .tt-pix-info .tt-id-eyebrow{display:none;}
      .tt-pix-passos li,.tt-pix-seguro{text-align:left;}
      .tt-pix-qr svg,.tt-pix-erro{width:min(30vh,64vw,400px);}
    }
    @media (orientation:portrait) and (max-height:1100px){
      .tt-pixcard{padding:18px 22px;gap:18px;border-radius:28px;}
      .tt-pix-qr svg,.tt-pix-erro{width:min(28vh,60vw);}
      .tt-pix-chave b{font-size:22px;}
      .tt-pix-info .tt-idtitle{font-size:26px;margin:0 0 4px;}
      .tt-pix-passos{margin-top:8px;gap:6px;}
      .tt-pix-passos li{font-size:14px;line-height:1.4;}
      .tt-pix-seguro{margin-top:10px;padding:11px 14px;}
      .tt-pix-seguro .t{font-size:14px;}
      .tt-pix-seguro li{font-size:14px;}
      .tt-pix-seguro .alerta{font-size:13px;margin-top:8px;padding:8px 10px;}
      .tt-pix-info .tt-go{height:52px;margin-top:12px;}
    }

    /* sair / voltar */
    .tt-exit,.tt-back{position:fixed;top:max(14px,env(safe-area-inset-top));z-index:10;display:flex;align-items:center;gap:8px;height:44px;
      padding:0 18px 0 14px;border:0;border-radius:999px;font:600 14px/1 'Manrope',sans-serif;cursor:pointer;}
    .tt-exit{right:max(14px,env(safe-area-inset-right));color:#a0453b;}
    .tt-back{left:max(14px,env(safe-area-inset-left));color:var(--ink2);}

    /* tablet em pé: marca, foto, miniaturas, curiosidade, selos e botão em coluna */
    @media (orientation:portrait){
      .tt-vitrine{grid-template-columns:minmax(0,1fr);
        grid-template-rows:auto minmax(0,1.4fr) auto minmax(clamp(220px,25vh,330px),1fr) auto auto;
        grid-template-areas:"brand" "stage" "thumbs" "info" "badges" "cta";
        row-gap:clamp(12px,1.6vh,20px);}
      .tt-brand{padding-top:clamp(6px,1.4vh,18px);}
      .tt-brand-name{font-size:clamp(28px,6.2vw,60px);}
      .tt-brand-script span{font-size:clamp(24px,4.2vw,40px);}
      .tt-info-tt{font-size:clamp(21px,min(4.3vw,3vh),40px);}
      .tt-info-tx{font-size:clamp(14.5px,min(2.5vw,1.75vh),21px);max-width:none;}
      .tt-thumb{width:clamp(56px,9vw,80px);}
      .tt-badge-label{font-size:clamp(12px,1.9vw,15px);}
      .tt-cta-t1{font-size:clamp(18px,3.4vw,28px);}
      .tt-cta-t2{font-size:clamp(12.5px,1.9vw,16px);}
    }

    /* ── identificação: telefone → nome ── */
    .tt-id{display:flex;align-items:center;justify-content:center;}
    .tt-id.nome{align-items:flex-start;padding-top:max(11vh,76px);}
    .tt-idcard{width:100%;max-width:900px;display:grid;column-gap:clamp(24px,3.6vw,52px);text-align:center;
      grid-template-columns:minmax(0,1fr) minmax(0,.92fr);
      grid-template-rows:1fr auto auto auto 1fr;
      grid-template-areas:". pad" "head pad" "tel pad" "go pad" ". pad";
      padding:clamp(24px,4.4vh,46px) clamp(24px,3.6vw,52px);border-radius:34px;color:#241d13;
      background:#fffdf9;
      box-shadow:0 0 0 1px rgba(154,125,86,.14),0 40px 90px -36px rgba(120,80,30,.4),0 6px 20px rgba(70,45,15,.05);
      animation:tt-card-in .7s var(--saida) backwards;}
    .tt-idcard.so{max-width:540px;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto auto;grid-template-areas:"head" "tel" "go";}
    @keyframes tt-card-in{from{opacity:0;transform:translateY(22px) scale(.98)}to{opacity:1;transform:none}}
    .tt-id-head{grid-area:head;}
    .tt-id-tel{grid-area:tel;}
    .tt-pad{grid-area:pad;align-self:center;display:grid;grid-template-columns:repeat(3,1fr);gap:clamp(8px,1.4vh,12px);}
    .tt-go{grid-area:go;}
    .tt-id-eyebrow{font:700 11px/1.4 'Manrope',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#a87b35;}
    .tt-idtitle{font-family:'Noto Serif',serif;font-weight:600;font-size:clamp(28px,3.3vw,40px);line-height:1.1;
      letter-spacing:-.01em;margin:12px 0 8px;color:#241d13;}
    .tt-idsub{font:400 16px/1.5 'Manrope',sans-serif;color:#7d6d55;text-wrap:balance;}
    .tt-tel{margin-top:clamp(18px,3.2vh,30px);padding:10px 4px 14px;border-bottom:1.5px solid #e6dac4;white-space:nowrap;
      font:600 clamp(28px,3.5vw,40px)/1 'Manrope',sans-serif;letter-spacing:.01em;font-variant-numeric:tabular-nums;color:#241d13;
      transition:border-color .25s;}
    .tt-tel.ok{border-bottom-color:#e2b569;}
    .tt-tel .resto{color:#ddd0b8;}
    .tt-tel .cursor{display:inline-block;width:2px;height:.92em;margin:0 1px;vertical-align:-.1em;background:#c99f52;animation:tt-pisca 1.1s steps(1) infinite;}
    @keyframes tt-pisca{50%{opacity:0}}
    .tt-input{width:100%;margin-top:clamp(18px,3.2vh,30px);border:none;border-bottom:1.5px solid #e6dac4;padding:12px 2px 14px;text-align:center;
      font:500 24px/1.2 'Manrope',sans-serif;color:#241d13;outline:none;background:transparent;transition:border-color .25s;}
    .tt-input:focus{border-bottom-color:#e2b569;}
    .tt-input::placeholder{color:#cdbfa6;}
    .tt-err{color:#b23b4e;font-size:14px;font-weight:500;line-height:1.4;margin-top:10px;}
    .tt-key{position:relative;height:clamp(56px,9vh,78px);border-radius:22px;border:0;cursor:pointer;display:grid;place-items:center;background:none;
      font:600 clamp(24px,3.4vh,31px)/1 'Manrope',sans-serif;color:#241d13;font-variant-numeric:tabular-nums;}
    .tt-key.vidro-claro{background:linear-gradient(180deg,rgba(255,255,255,.95),rgba(246,236,219,.75));
      box-shadow:inset 0 1px 1px #fff,inset 0 -1px 1px rgba(255,255,255,.5),inset 0 0 0 1px rgba(138,87,25,.08),0 8px 18px -10px rgba(110,72,25,.4),0 1px 2px rgba(110,72,25,.1);}
    .tt-key.aux{color:#8a7a63;font-size:15px;font-weight:600;letter-spacing:.02em;transition:transform .16s var(--saida),background-color .16s;}
    .tt-key.aux:active{background:#f1e6d2;transform:scale(.95);}
    .tt-go{margin-top:clamp(18px,3vh,26px);width:100%;height:clamp(56px,7.6vh,66px);border:0;border-radius:999px;cursor:pointer;
      display:flex;align-items:center;justify-content:center;gap:10px;
      background:var(--dourado);color:#fff;font:700 17px/1 'Manrope',sans-serif;letter-spacing:.03em;
      box-shadow:0 14px 30px -10px rgba(154,125,86,.55),inset 0 1px 0 rgba(255,255,255,.35);transition:transform .16s var(--saida),opacity .2s;}
    .tt-go:active{transform:scale(.98);}
    .tt-go:disabled{opacity:.6;cursor:default;}
    @media (orientation:portrait){
      .tt-idcard{max-width:560px;grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto auto auto;
        grid-template-areas:"head" "tel" "pad" "go";}
      .tt-pad{margin-top:clamp(18px,2.6vh,28px);}
    }

    @media (prefers-reduced-motion:reduce){
      .tt-in,.tt-info-ic,.tt-slide.in .tt-slide-img,.tt-cta::after,.tt-cta-go svg,.tt-idcard{animation:none!important;}
      .tt-key.aux:active{transform:none;}
      .tt-slide.in{animation-duration:.6s;}
      .tt-info-item.in{animation:tt-foto-in .5s ease both;}
      .tt-info-item.out{animation:none;opacity:0;}
    }

    /* ── Marketplace de Joias ── */
    .tt-joias{display:grid;min-height:0;
      grid-template-columns:minmax(0,1.24fr) minmax(0,1fr);
      grid-template-rows:auto minmax(0,1fr);
      grid-template-areas:"head cats" "stage side";
      column-gap:clamp(20px,2.8vw,44px);row-gap:clamp(10px,1.8vh,20px);}
    .tt-jo-head{grid-area:head;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;}
    .tt-jo-head .tt-brand-eyebrow{display:block;text-align:center;}
    .tt-jo-title{font-family:'Noto Serif',serif;font-weight:600;font-size:clamp(30px,min(3.8vw,7vh),56px);line-height:.98;letter-spacing:.06em;text-transform:uppercase;color:var(--marrom);margin-top:.18em;}
    .tt-jo-title span{background:var(--dourado);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;}
    .tt-jo-cats{grid-area:cats;display:flex;gap:10px;flex-wrap:wrap;justify-content:center;align-content:center;align-items:center;}
    .tt-jo-cat{border:1px solid var(--linha-forte);background:#fffdf9;color:var(--ink2);border-radius:999px;padding:11px 22px;font:700 clamp(13px,1.2vw,16px)/1 'Manrope',sans-serif;cursor:pointer;transition:.25s;white-space:nowrap;}
    .tt-jo-cat.on{background:var(--dourado);color:#fff;border-color:transparent;box-shadow:0 6px 16px -6px rgba(184,134,47,.6);}
    /* FOTO GRANDE — o produto em destaque */
    .tt-jo-stage{grid-area:stage;position:relative;min-height:0;border-radius:clamp(22px,2.6vw,34px);overflow:hidden;background:#f1e7d8;
      box-shadow:0 0 0 3px #fff,0 34px 70px -26px rgba(120,80,30,.5),0 6px 20px rgba(160,110,60,.14);touch-action:pan-y;isolation:isolate;cursor:pointer;}
    .tt-jo-stage::after{content:'';position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 0 0 1px rgba(154,125,86,.14);z-index:5;}
    .tt-jo-photo-bg{position:absolute;inset:-8%;background-size:cover;background-position:center;filter:blur(26px) brightness(1.05) saturate(1.2);}
    .tt-jo-veu{position:absolute;inset:0;background:radial-gradient(78% 88% at 50% 45%,rgba(251,248,243,.04),rgba(251,248,243,.42));}
    .tt-jo-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;-webkit-user-drag:none;z-index:2;
      animation:tt-foto-in .7s var(--saida) both,tt-foto-zoom 1.4s var(--saida) both;}
    .tt-jo-img.tt-jo-out{z-index:1;animation:tt-foto-out .7s var(--saida) both;}
    @keyframes tt-foto-out{from{opacity:1}to{opacity:0}}
    .tt-jo-stage .tt-nav{width:64px;height:64px;margin-top:-32px;z-index:4;}
    .tt-jo-esgotado{position:absolute;top:16px;left:16px;z-index:6;background:rgba(59,41,20,.82);color:#fff;font:800 clamp(11px,1vw,13px)/1 'Manrope',sans-serif;letter-spacing:.14em;text-transform:uppercase;padding:9px 14px;border-radius:999px;backdrop-filter:blur(4px);}
    .tt-thumb.esg{opacity:.4;}
    .tt-thumb.esg::before{content:'✕';position:absolute;inset:0;z-index:2;display:grid;place-items:center;color:#fff;font-weight:800;font-size:18px;text-shadow:0 1px 3px rgba(0,0,0,.5);}
    .tt-jo-prog{position:absolute;left:18px;right:18px;bottom:16px;height:4px;border-radius:3px;background:rgba(255,255,255,.55);overflow:hidden;z-index:4;}
    .tt-jo-prog i{display:block;height:100%;background:var(--ouro);transform-origin:left center;animation:tt-prog linear both;}
    /* COLUNA DIREITA — detalhes + miniaturas + ações */
    .tt-jo-side{grid-area:side;display:flex;flex-direction:column;min-width:0;min-height:0;}
    .tt-jo-det{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;animation:tt-foto-in .6s var(--saida) both;}
    .tt-jo-tag{font:800 clamp(11px,1vw,13px)/1 'Manrope',sans-serif;letter-spacing:.34em;text-transform:uppercase;color:var(--ouro-txt);}
    .tt-jo-nome{font-family:'Noto Serif',serif;font-weight:700;font-size:clamp(30px,min(3.6vw,6.4vh),54px);line-height:1.05;color:var(--marrom);margin:.26em 0 .14em;}
    .tt-jo-preco{font-family:'Noto Serif',serif;font-weight:700;font-size:clamp(26px,min(3vw,5vh),44px);background:var(--dourado);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:.5em;}
    .tt-jo-desc{font:400 clamp(15px,1.4vw,21px)/1.6 'Manrope',sans-serif;color:var(--ink2);margin:0 auto 1.2em;max-width:46ch;display:-webkit-box;-webkit-line-clamp:8;-webkit-box-orient:vertical;overflow:hidden;}
    .tt-jo-selo{display:inline-flex;align-items:center;gap:8px;align-self:center;color:var(--ouro-txt);font:700 clamp(12px,1.05vw,14px)/1 'Manrope',sans-serif;background:#fffdf9;border:1px solid var(--linha);border-radius:999px;padding:9px 16px;}
    .tt-jo-selo svg{color:var(--ouro);}
    .tt-jo-thumbs{display:flex;align-items:center;min-width:0;margin-top:auto;padding-top:clamp(12px,2vh,20px);}
    .tt-jo-thumbs .tt-thumbstrip{justify-content:flex-start;}
    .tt-joias .tt-acoes{display:flex;gap:clamp(10px,1.4vw,16px);margin-top:clamp(12px,1.8vh,18px);}
    /* botão Voltar no rodapé esquerdo do tablet */
    .tt-joias .tt-back{top:auto;bottom:max(16px,env(safe-area-inset-bottom));left:max(16px,env(safe-area-inset-left));}
    /* foto ~5% menor para o botão Voltar não sobrepor */
    .tt-joias .tt-jo-stage{margin-bottom:clamp(50px,7vh,72px);}
    /* miniaturas maiores + barra de rolagem visível para navegar todas as peças */
    .tt-joias .tt-thumbs{flex:0 0 auto;}
    .tt-joias .tt-thumb{width:clamp(66px,6.6vw,92px);}
    .tt-joias .tt-thumbstrip{-webkit-mask-image:none;mask-image:none;padding-bottom:14px;scrollbar-width:thin;scrollbar-color:var(--ouro-claro) rgba(154,125,86,.14);}
    .tt-joias .tt-thumbstrip::-webkit-scrollbar{display:block;height:9px;}
    .tt-joias .tt-thumbstrip::-webkit-scrollbar-track{background:rgba(154,125,86,.14);border-radius:9px;}
    .tt-joias .tt-thumbstrip::-webkit-scrollbar-thumb{background:var(--ouro-claro);border-radius:9px;}
    /* CTAs menores nesta tela */
    .tt-joias .tt-acoes .tt-cta{flex:1;min-width:0;min-height:0;padding:clamp(9px,1.3vh,13px) clamp(12px,1.3vw,16px);border-radius:clamp(16px,2vw,22px);gap:clamp(9px,1.2vw,14px);}
    .tt-joias .tt-acoes .tt-cta-ic{width:clamp(36px,4.6vh,46px);}
    .tt-joias .tt-acoes .tt-cta-t1{font-size:clamp(15px,1.5vw,19px);letter-spacing:.04em;}
    .tt-joias .tt-acoes .tt-cta-t2{font-size:clamp(11px,.95vw,13px);}
    .tt-joias .tt-acoes .tt-cta-go{width:clamp(38px,4.8vh,48px);}
    .tt-joias .tt-acoes .tt-pixbtn{padding:0 clamp(14px,1.6vw,20px) 0 clamp(8px,.9vw,12px);}
    .tt-joias .tt-acoes .tt-pixbtn .ic{width:clamp(34px,4.4vh,44px);}
    .tt-joias .tt-acoes .tt-pixbtn b{font-size:clamp(13px,1.2vw,16px);}
    .tt-joias .tt-acoes .tt-pixbtn small{font-size:clamp(10.5px,.9vw,12px);}
    @media (orientation:portrait){
      .tt-joias{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1.15fr) auto;grid-template-areas:"head" "cats" "stage" "side";}
      .tt-jo-cats{justify-content:center;}
      .tt-jo-desc{-webkit-line-clamp:3;}
    }
    /* botão de entrada na vitrine */
    .tt-vitrine .tt-acoes{flex-wrap:wrap;}
    .tt-joiasbtn{flex:1 1 100%;display:flex;align-items:center;gap:13px;border:0;cursor:pointer;border-radius:clamp(16px,1.8vw,22px);padding:clamp(12px,1.5vh,18px) clamp(14px,1.6vw,20px);text-align:left;color:#fff;background:var(--dourado);box-shadow:0 14px 30px -12px rgba(184,134,47,.7);}
    .tt-joiasbtn .ic{flex:0 0 auto;display:grid;place-items:center;}
    .tt-joiasbtn b{display:block;font:800 clamp(14px,1.3vw,17px)/1.1 'Manrope',sans-serif;}
    .tt-joiasbtn small{display:block;font:600 clamp(10px,.95vw,12px)/1.2 'Manrope',sans-serif;opacity:.9;margin-top:2px;}
    .tt-joiasbtn-go{flex:0 0 auto;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;margin-left:auto;color:var(--marrom);}
  `

  // ── Pagar com Pix: QR + chave CNPJ + o que conferir no app do banco ──
  if(view==='pix'){
    const lado=pix.ok?pix.n+8:0
    return(
      <>
        <style>{G}</style>
        <style>{TOTEM_CSS}</style>
        <div className="tt-wrap tt-pix">
          <button className="tt-back vidro vidro-claro" onClick={voltarTotem}><TtIco.seta esq/> Voltar</button>
          <div className="tt-pixcard">
            <div className="tt-pix-qr">
              {pix.ok?(
                <svg viewBox={`-4 -4 ${lado} ${lado}`} shapeRendering="crispEdges" role="img" aria-label={'QR Code Pix — CNPJ '+PIX.cnpj}>
                  <rect x="-4" y="-4" width={lado} height={lado} fill="#fff"/>
                  <path d={pix.caminho} fill="#1c130a"/>
                </svg>
              ):(
                <div className="tt-pix-erro">Pix indisponível neste aparelho. Peça a chave para a Morgane.</div>
              )}
              <div className="tt-pix-chave"><span>Chave Pix · CNPJ</span><b>{PIX.cnpj}</b></div>
            </div>
            <div className="tt-pix-info">
              <div className="tt-id-eyebrow">{salonName}</div>
              <div className="tt-idtitle">Pagar com Pix</div>
              <ol className="tt-pix-passos">
                <li><b>1</b><span>Abra o <strong>app do seu banco</strong> e toque em <strong>Pix → Ler QR Code</strong>.<span className="tt-pix-obs">Em muitos Android, a câmera do celular já abre o pagamento direto. No iPhone, use o app do banco.</span></span></li>
                <li><b>2</b><span>Digite o valor do seu atendimento.</span></li>
                <li><b>3</b><span>Na tela de pagamento, <strong>confira quem recebe</strong> antes de confirmar.</span></li>
              </ol>
              <div className="tt-pix-seguro">
                <div className="t"><TtIco.cadeado/> Antes de confirmar o pagamento, confira:</div>
                <ul>
                  <li><i>✓</i>Quem recebe: <strong>Morgane Faoli</strong></li>
                  <li><i>✓</i>CNPJ: <strong>{PIX.cnpj}</strong></li>
                  <li><i>✓</i>Valor: o combinado com a Morgane</li>
                </ul>
                <div className="alerta">Apareceu outro nome ou outro CNPJ? <strong>Não confirme</strong> e chame a Morgane.</div>
              </div>
              <button className="tt-go" onClick={voltarTotem}>Pronto</button>
            </div>
          </div>
        </div>
      </>
    )
  }

  // ── Tela de identificação (telefone → nome) ──
  if(view==='id'){
    const tel=mascaraTel(phone)
    const telOk=phone.length>=10
    return(
      <>
        <style>{G}</style>
        <style>{TOTEM_CSS}</style>
        <div className={'tt-wrap tt-id'+(idView==='nome'?' nome':'')}>
          <button className="tt-back vidro vidro-claro" onClick={idView==='nome'?()=>{setErr('');setIdView('phone')}:voltarTotem}>
            <TtIco.seta esq/> Voltar
          </button>
          <div className={'tt-idcard'+(idView==='nome'?' so':'')} key={idView}>
            <div className="tt-id-head">
              <div className="tt-id-eyebrow">{salonName}</div>
              <div className="tt-idtitle">{idView==='phone'?'Vamos agendar':'Seja bem-vinda! 💛'}</div>
              <div className="tt-idsub">{idView==='phone'?'Informe seu telefone para começar':'É seu primeiro agendamento por aqui. Como podemos te chamar?'}</div>
            </div>
            <div className="tt-id-tel">
              {idView==='phone'?(
                <div className={'tt-tel'+(telOk?' ok':'')} role="status" aria-label={'Telefone: '+(tel.feito||'vazio')}>
                  {tel.feito}<span className="cursor"/><span className="resto">{tel.resto}</span>
                </div>
              ):(
                <input className="tt-input" autoFocus placeholder="Seu nome" autoComplete="off" enterKeyHint="go"
                  value={nome} onChange={e=>{setNome(e.target.value);setErr('')}}
                  onKeyDown={e=>e.key==='Enter'&&cadastrar()}/>
              )}
              {err&&<div className="tt-err" role="alert">{err}</div>}
            </div>
            {idView==='phone'&&(
              <div className="tt-pad">
                {['1','2','3','4','5','6','7','8','9'].map(k=>(
                  <button key={k} className="tt-key vidro vidro-claro" onClick={()=>tecla(k)}>{k}</button>
                ))}
                <button className="tt-key aux" onClick={()=>tecla('limpar')}>Limpar</button>
                <button className="tt-key vidro vidro-claro" onClick={()=>tecla('0')}>0</button>
                <button className="tt-key aux" onClick={()=>tecla('del')} aria-label="Apagar"><TtIco.apagar/></button>
              </div>
            )}
            <button className="tt-go" onClick={idView==='phone'?identificar:cadastrar} disabled={loading}>
              {loading?'Aguarde…':(idView==='phone'?'Continuar':'Começar a agendar')}
              {!loading&&<TtIco.seta/>}
            </button>
          </div>
        </div>
      </>
    )
  }

  // ── Marketplace de Joias (vitrine de semijoias) ──
  if(view==='joias'&&cfg.joiasAtivo!==false&&joiasAtivas.length>0){
    const jc=joiasFiltradas
    const nJ=jc.length
    const jCur=nJ?((joia.i%nJ)+nJ)%nJ:0
    const item=nJ?jc[jCur]:null
    const jPrev=(joia.prev!=null&&joia.prev<nJ&&joia.prev!==jCur)?jc[joia.prev]:null
    return(
      <>
        <style>{G}</style>
        <style>{TOTEM_CSS}</style>
        <div className="tt-wrap tt-joias">
          <button className="tt-back vidro vidro-claro" onClick={voltarTotem}><TtIco.seta esq/> Voltar</button>

          <header className="tt-jo-head tt-in" style={{'--d':'.05s'}}>
            <div className="tt-brand-eyebrow">Semijoias folheadas · antialérgico</div>
            <div className="tt-jo-title">Morgane <span>Joias</span></div>
          </header>

          <div className="tt-jo-cats tt-in" style={{'--d':'.1s'}}>
            {JOIAS_CATEGORIAS.map(c=>(
              <button key={c} className={'tt-jo-cat'+(c===joiaCat?' on':'')}
                onClick={()=>{setJoiaCat(c);setJoia({i:0,prev:null,n:joia.n+1})}}>{c}</button>
            ))}
          </div>

          {item?(
            <section className="tt-jo-stage tt-in" style={{'--d':'.14s'}}
              onPointerDown={e=>{toque.current=e.target.closest('button')?null:{x:e.clientX,y:e.clientY}}}
              onPointerUp={e=>{const t=toque.current;toque.current=null;if(!t)return;const dx=e.clientX-t.x,dy=e.clientY-t.y;if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy))irJoia(dx<0?1:-1)}}>
              <div className="tt-jo-photo-bg" style={{backgroundImage:`url("${item.foto}")`}}/>
              <div className="tt-jo-veu"/>
              {jPrev&&<img key={'pv'+joia.n} className="tt-jo-img tt-jo-out" src={jPrev.foto} alt="" draggable={false}
                onAnimationEnd={()=>setJoia(s=>s.prev==null?s:{...s,prev:null})}/>}
              <img key={'cur'+item.slug} className="tt-jo-img" src={item.foto} alt={item.nome} draggable={false}/>
              {item.qtd<=0&&<div className="tt-jo-esgotado">Esgotado</div>}
              {nJ>1&&<>
                <button className="tt-nav esq vidro vidro-claro" onClick={()=>irJoia(-1)} aria-label="Anterior"><TtIco.seta esq/></button>
                <button className="tt-nav dir vidro vidro-claro" onClick={()=>irJoia(1)} aria-label="Próxima"><TtIco.seta/></button>
                <div className="tt-count vidro vidro-claro" aria-hidden="true"><b>{dois(jCur+1)}</b> / {dois(nJ)}</div>
                <div className="tt-jo-prog" aria-hidden="true"><i key={joia.n} style={{animationDuration:durJoia+'ms'}}/></div>
              </>}
            </section>
          ):(
            <section className="tt-jo-stage"><div className="tt-ph"><div className="i">💍</div><div>Nenhuma peça nesta categoria.</div></div></section>
          )}

          <aside className="tt-jo-side tt-in" style={{'--d':'.2s'}}>
            {item&&(
              <div className="tt-jo-det" key={'dt'+item.slug}>
                <div className="tt-jo-tag">{item.categoria}</div>
                <h2 className="tt-jo-nome">{item.nome}</h2>
                <div className="tt-jo-preco">{fmtCurrency(item.preco)}</div>
                <p className="tt-jo-desc">{item.descricao}</p>
                <div className="tt-jo-selo"><TtIco.selo/> Folheada a ouro · processo antialérgico</div>
              </div>
            )}
            <div className="tt-jo-thumbs">
              <div className="tt-thumbstrip" ref={stripRef}>
                {jc.map((j,i)=>(
                  <button key={j.slug} className={'tt-thumb'+(i===jCur?' on':'')+(j.qtd<=0?' esg':'')} onClick={()=>joiaEm(i)} aria-label={j.nome}>
                    <img src={j.foto} alt="" draggable={false}/>
                  </button>
                ))}
              </div>
            </div>
            <div className="tt-acoes tt-acoes-joias">
              <button className="tt-pixbtn vidro vidro-claro" onClick={()=>setView('pix')}>
                <span className="ic"><TtIco.qr/></span>
                <span><b>Pagar com Pix</b><small>QR Code · chave CNPJ</small></span>
              </button>
            </div>
          </aside>
        </div>
      </>
    )
  }

  // ── Vitrine do totem ──
  const bAtual=nBanners?banners[bCur]:null
  const bAnt=bPrev!=null?banners[bPrev]:null
  // separa "Morgane Faoli" (principal) de "Nail Designer/Style" (descritor)
  const _bm=salonName.match(/^(.*?)\s+(nail\s+\S+)\s*$/i)
  const brandMain=_bm?_bm[1]:salonName
  const brandSub=_bm?_bm[2]:''
  const slide=(i,saindo)=>(
    <div key={'s'+i} className={'tt-slide '+(saindo?'out':'in')}
      onAnimationEnd={saindo?undefined:e=>{if(e.target===e.currentTarget)setFoto(s=>s.prev==null?s:{...s,prev:null})}}>
      <div className="tt-slide-bg" style={{backgroundImage:`url("${fotos[i].url}")`}}/>
      <div className="tt-slide-veu"/>
      <img className="tt-slide-img" src={fotos[i].url} alt="" draggable={false}/>
    </div>
  )
  return(
    <>
      <style>{G}</style>
      <style>{TOTEM_CSS}</style>
      <div className="tt-wrap tt-vitrine">
        <button className="tt-exit vidro vidro-claro" aria-label="Sair do totem" onClick={()=>{if(window.confirm('Sair do modo totem?'))onExit()}}>
          <TtIco.sair/> Sair
        </button>

        <header className="tt-brand tt-in" style={{'--d':'.05s'}}>
          <div className="tt-brand-eyebrow">Bem-vinda ao</div>
          <div className="tt-brand-name">{brandMain}</div>
          {brandSub&&<div className="tt-brand-script"><span>{brandSub}</span></div>}
        </header>

        {/* foto em destaque — carrossel automático; toque ou arraste para trocar */}
        <section className="tt-stage tt-in" aria-label="Fotos dos trabalhos"
          onPointerDown={e=>{toque.current=e.target.closest('button')?null:{x:e.clientX,y:e.clientY}}}
          onPointerUp={e=>{
            const t=toque.current;toque.current=null;if(!t)return
            const dx=e.clientX-t.x,dy=e.clientY-t.y
            if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy))irFoto(dx<0?1:-1)
            else if(Math.abs(dx)<10&&Math.abs(dy)<10)irFoto(1)
          }}
          onPointerCancel={()=>{toque.current=null}}>
          {nFotos>0?<>
            {fPrev!=null&&slide(fPrev,true)}
            {slide(fCur,false)}
            {nFotos>1&&<>
              <button className="tt-nav esq vidro vidro-claro" onClick={()=>irFoto(-1)} aria-label="Anterior"><TtIco.seta esq/></button>
              <button className="tt-nav dir vidro vidro-claro" onClick={()=>irFoto(1)} aria-label="Próxima"><TtIco.seta/></button>
              <div className="tt-count vidro vidro-claro" aria-hidden="true"><b>{dois(fCur+1)}</b> / {dois(nFotos)}</div>
            </>}
          </>:(
            <div className="tt-ph"><div className="i">💅</div><div>Adicione fotos no painel para exibir aqui.</div></div>
          )}
        </section>

        {nFotos>1&&(
          <div className="tt-thumbs tt-in" style={{'--d':'.2s'}}>
            <div className="tt-thumbstrip" ref={stripRef}>
              {fotos.map((f,i)=>(
                <button key={f.path||i} className={'tt-thumb'+(i===fCur?' on':'')} onClick={()=>fotoEm(i)} aria-label={'Foto '+(i+1)}>
                  <img src={f.url} alt="" draggable={false}/>
                  {i===fCur&&<span className="tt-thumb-prog"><i key={foto.n+'-'+durFoto} style={{animationDuration:durFoto+'ms'}}/></span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* curiosidades — carrossel automático; toque para a próxima */}
        <section className="tt-info tt-in" style={{'--d':'.12s'}} role="button" tabIndex={0} aria-label="Próxima curiosidade"
          onClick={()=>irInfo(1)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();irInfo(1)}}}>
          <div className="tt-info-top">
            <div className="tt-info-ic" key={'ic'+bCur}>{bAtual?bAtual.ic:'💛'}</div>
            <div className="tt-info-label">Dicas & curiosidades</div>
            {nBanners>1&&<div className="tt-info-count">{dois(bCur+1)} <span>/ {dois(nBanners)}</span></div>}
          </div>
          <div className="tt-info-stack">
            {bAnt&&(
              <div key={'b'+bPrev} className="tt-info-item out" aria-hidden="true">
                <div className="tt-info-tt">{bAnt.titulo}</div>
                <div className="tt-info-tx">{bAnt.texto}</div>
              </div>
            )}
            <div key={'b'+bCur} className="tt-info-item in"
              onAnimationEnd={e=>{if(e.target===e.currentTarget)setInfo(s=>s.prev==null?s:{...s,prev:null})}}>
              <div className="tt-info-tt">{bAtual?bAtual.titulo:'Dicas e cuidados'}</div>
              <div className="tt-info-tx">{bAtual?bAtual.texto:'Crie banners no painel para aparecerem aqui.'}</div>
            </div>
          </div>
          {nBanners>1&&(
            <div className="tt-info-prog" aria-hidden="true">
              {banners.map((_,i)=>(
                <span key={i} className={i<bCur?'feito':''}>
                  {i===bCur&&<i key={info.n+'-'+durInfo} style={{animationDuration:durInfo+'ms'}}/>}
                </span>
              ))}
            </div>
          )}
        </section>

        {destaques.length>0&&(
          <div className="tt-badges tt-in" style={{'--d':'.24s'}}>
            {destaques.slice(0,4).map((d,i)=>(
              <div key={i} className="tt-badge">
                <div className="tt-badge-ic">{d.ic}</div>
                <div className="tt-badge-label">{d.titulo||d.txt}</div>
              </div>
            ))}
          </div>
        )}

        {/* CTA dourado + Pagar com Pix */}
        <div className="tt-acoes">
        <button className="tt-cta tt-in" style={{'--d':'.32s'}} onClick={abrirAgendar}>
          <span className="tt-cta-ic vidro vidro-claro"><TtIco.cal/></span>
          <span className="tt-cta-text">
            <span className="tt-cta-t1">{cfg.cta?.titulo||'Agende seu horário'}</span>
            {(cfg.cta?.texto)&&<span className="tt-cta-t2">{cfg.cta.texto}</span>}
          </span>
          <span className="tt-cta-go vidro vidro-claro"><TtIco.seta/></span>
        </button>
        <button className="tt-pixbtn vidro vidro-claro tt-in" style={{'--d':'.4s'}} onClick={()=>setView('pix')}>
          <span className="ic"><TtIco.qr/></span>
          <span><b>Pagar com Pix</b><small>QR Code · chave CNPJ</small></span>
        </button>
        {cfg.joiasAtivo!==false&&joiasAtivas.length>0&&(
        <button className="tt-joiasbtn tt-in" style={{'--d':'.46s'}} onClick={abrirJoias}>
          <span className="ic"><TtIco.joia/></span>
          <span><b>Morgane Joias</b><small>Vitrine de semijoias</small></span>
          <span className="tt-joiasbtn-go vidro vidro-claro"><TtIco.seta/></span>
        </button>
        )}
        </div>
      </div>
    </>
  )
}

// ══════════════════════════════════════════════════════
// COMPONENTE ALTERAR SENHA ADMIN
// ══════════════════════════════════════════════════════
function AdminSenhaComp({toast2}){
  const [senhaAtual,setSenhaAtual]=useState('')
  const [senhaNova,setSenhaNova]=useState('')
  const [senhaConf,setSenhaConf]=useState('')
  const [err,setErr]=useState('')
  const [ok,setOk]=useState('')

  // Senha do admin fica numa variável de ambiente ou armazenada localmente
  // Como não temos tabela de admin, usamos localStorage para persistir
  async function salvar(){
    setErr('');setOk('')
    if(!senhaAtual){setErr('Informe a senha atual');return}
    if(!senhaNova||senhaNova.length<8){setErr('Nova senha deve ter pelo menos 8 caracteres');return}
    if(senhaNova!==senhaConf){setErr('As senhas não coincidem');return}
    try{
      const res=await fetch('/api/alterar-senha',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({tipo:'admin',senhaAtual,senhaNova})
      })
      const json=await res.json()
      if(!json.ok){setErr(json.erro||'Erro ao alterar');return}
      setOk('✅ Senha alterada com sucesso!')
      setSenhaAtual('');setSenhaNova('');setSenhaConf('')
      toast2('Senha do administrador alterada!')
    }catch(e){setErr('Erro de conexão. Tente novamente.')}
  }

  return(
    <>
      <label className="lbl">Senha atual *</label>
      <input type="password" value={senhaAtual} onChange={e=>{setSenhaAtual(e.target.value);setErr('');setOk('')}} placeholder="Senha atual" className="inp"/>
      <label className="lbl">Nova senha *</label>
      <input type="password" value={senhaNova} onChange={e=>{setSenhaNova(e.target.value);setErr('');setOk('')}} placeholder="Mínimo 8 caracteres" className="inp"/>
      <label className="lbl">Confirmar nova senha *</label>
      <input type="password" value={senhaConf} onChange={e=>{setSenhaConf(e.target.value);setErr('');setOk('')}} onKeyDown={e=>e.key==='Enter'&&salvar()} placeholder="Repita a nova senha" className="inp"/>
      {err&&<div className="alert alert-danger" style={{marginTop:10}}>{err}</div>}
      {ok&&<div className="alert alert-success" style={{marginTop:10}}>{ok}</div>}
      <button className="btn btn-primary" style={{width:'100%',marginTop:20,justifyContent:'center'}} onClick={salvar}>
        Salvar Nova Senha
      </button>
      <div style={{marginTop:12,fontSize:11,color:'#7a7a6a',textAlign:'center'}}>Senha padrão inicial: 123456</div>
    </>
  )
}

// ══════════════════════════════════════════════════════
// ROOT — login unificado
// ══════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════
// TROCA DE SENHA OBRIGATÓRIA (admin entrou com senha fraca)
// ══════════════════════════════════════════════════════
function TrocaSenhaObrigatoria({nome,onDone,onLogout}){
  const [nova,setNova]=useState('')
  const [conf,setConf]=useState('')
  const [err,setErr]=useState('')
  const [ld,setLd]=useState(false)

  async function salvar(){
    setErr('')
    if(nova.length<8){setErr('A nova senha precisa ter pelo menos 8 caracteres.');return}
    if(nova!==conf){setErr('As senhas não coincidem.');return}
    setLd(true)
    try{
      const res=await fetch('/api/alterar-senha',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tipo:'obrigatoria',senhaNova:nova})})
      const j=await res.json()
      setLd(false)
      if(!j.ok){setErr(j.erro||'Não consegui salvar. Tente novamente.');return}
      onDone()
    }catch{setLd(false);setErr('Erro de conexão. Tente novamente.')}
  }

  const inp={width:'100%',border:'none',borderBottom:'1.5px solid #e3d8c4',padding:'12px 2px',fontSize:15,color:'#241d13',outline:'none',background:'transparent',boxSizing:'border-box',marginBottom:18,fontFamily:'Manrope,sans-serif'}
  return(
    <>
      <style>{G}</style>
      <div style={{minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',padding:20,background:'radial-gradient(120% 90% at 100% 0%,rgba(226,181,105,.22),transparent 55%),linear-gradient(160deg,#2b2013 0%,#1a130b 55%,#120d07 100%)'}}>
        <div style={{width:'100%',maxWidth:420,background:'rgba(255,253,248,.98)',borderRadius:26,padding:'34px 32px',boxShadow:'0 40px 90px rgba(0,0,0,.5)',border:'1px solid rgba(226,181,105,.35)'}}>
          <div style={{fontSize:30,textAlign:'center',marginBottom:6}}>🔐</div>
          <div style={{fontFamily:'Noto Serif,serif',fontSize:24,fontWeight:700,color:'#241d13',textAlign:'center',marginBottom:8}}>Defina uma nova senha</div>
          <div style={{fontSize:13,color:'#8a7a63',textAlign:'center',lineHeight:1.6,marginBottom:24}}>
            Olá, {nome}. Por segurança, sua senha atual é fraca demais para acessar o painel. Escolha uma nova com <b>pelo menos 8 caracteres</b> e evite sequências como 123456.
          </div>
          <input type="password" value={nova} onChange={e=>{setNova(e.target.value);setErr('')}} placeholder="Nova senha" style={inp} autoComplete="new-password"/>
          <input type="password" value={conf} onChange={e=>{setConf(e.target.value);setErr('')}} onKeyDown={e=>e.key==='Enter'&&salvar()} placeholder="Repita a nova senha" style={inp} autoComplete="new-password"/>
          {err&&<Alert type="danger" c={err}/>}
          <button onClick={salvar} disabled={ld} className="btn btn-primary" style={{width:'100%',justifyContent:'center',padding:14,fontSize:13,marginTop:6,opacity:ld?.6:1}}>
            {ld?'Salvando…':'Salvar e entrar'}
          </button>
          <button onClick={onLogout} style={{width:'100%',marginTop:12,background:'none',border:'none',color:'#a9793a',fontSize:13,cursor:'pointer'}}>Sair</button>
        </div>
      </div>
    </>
  )
}

export default function App(){
  const [salonName,setSalonName]=useState('Morgane Faoli Nail Style')
  // Carregar nome do salão só no cliente (localStorage não existe no servidor)
  useEffect(()=>{
    try{
      const c=localStorage.getItem('salao_funcionamento')
      if(c){const p=JSON.parse(c);if(p.nome)setSalonName(p.nome)}
    }catch{}
    carregarFuncionamento().then(cfg=>{ if(cfg?.nome) setSalonName(cfg.nome) })
    function onStorage(e){
      if(e.key==='salao_funcionamento'&&e.newValue){
        try{const c=JSON.parse(e.newValue);if(c.nome)setSalonName(c.nome)}catch{}
      }
    }
    window.addEventListener('storage',onStorage)
    return()=>window.removeEventListener('storage',onStorage)
  },[])

  // ── PUSH (só dentro do APK Android; no navegador sai na hora, sem efeito) ──
  useEffect(()=>{
    if(typeof window==='undefined'||!window.Capacitor)return
    ;(async()=>{
      try{
        // só registra se houver alguém logado (o servidor diz quem é)
        const sess=await fetch('/api/session',{cache:'no-store'}).then(r=>r.json()).catch(()=>null)
        if(!sess?.ok||sess.perfil==='mesa')return
        const {PushNotifications}=await import('@capacitor/push-notifications')
        const perm=await PushNotifications.requestPermissions()
        if(perm.receive!=='granted')return
        await PushNotifications.register()
        PushNotifications.addListener('registration',async(token)=>{
          try{
            await fetch('/api/push/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:token.value})})
          }catch{}
        })
      }catch{}
    })()
  },[])

  // ── Sessão: quem decide quem está logado é o SERVIDOR (cookie assinado) ──
  // O navegador só pergunta; mexer no localStorage não dá acesso a nada.
  const [carregando,setCarregando]=useState(true)
  const [mode,setMode]=useState(null)
  const [profData,setProfData]=useState(null)
  const [cliData,setCliData]=useState(null)
  const [adminName,setAdminName]=useState('Administrador')
  const [trocarSenha,setTrocarSenha]=useState(false)

  function aplicarSessao(j){
    setProfData(null);setCliData(null);setTrocarSenha(false)
    if(!j||!j.ok){setMode(null);return}
    if(j.perfil==='admin'){setAdminName(j.nome||'Administrador');setTrocarSenha(!!j.trocarSenha);setMode('admin')}
    else if(j.perfil==='profissional'&&j.dados){setProfData(j.dados);setMode('prof')}
    else if(j.perfil==='cliente'&&j.dados){setCliData(j.dados);setMode('cliente')}
    else if(j.perfil==='mesa')setMode('mesa')
    else setMode(null)
  }

  useEffect(()=>{
    // restos da versão antiga, que guardava dados (e até senha) no navegador
    try{['salao_mode','salao_prof','salao_cli','salao_admin_nome'].forEach(k=>localStorage.removeItem(k))}catch{}
    fetch('/api/session',{cache:'no-store'})
      .then(r=>r.json()).then(aplicarSessao).catch(()=>aplicarSessao(null))
      .finally(()=>setCarregando(false))
  },[])

  // se a sessão expirar no meio do uso, o próximo pedido recebe 401 e o app volta ao login
  useEffect(()=>{ if(typeof window!=='undefined')window.__salaoSessao=!!mode },[mode])

  async function enterMesa(){
    try{
      const r=await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'mesa'})})
      const j=await r.json()
      if(j.ok){setProfData(null);setCliData(null);setMode('mesa')}
      else alert(j.erro||'Não foi possível abrir o totem')
    }catch{alert('Erro de conexão. Tente novamente.')}
  }
  async function logout(){
    try{await fetch('/api/logout',{method:'POST'})}catch{}
    setMode(null);setProfData(null);setCliData(null);setTrocarSenha(false)
  }

  if(carregando) return(
    <>
      <style>{G}</style>
      <div style={{minHeight:'100vh',display:'flex',alignItems:'center',justifyContent:'center',background:'linear-gradient(160deg,#2b2013 0%,#1a130b 55%,#120d07 100%)',color:'#e2b569',fontSize:11,fontWeight:700,letterSpacing:5,textTransform:'uppercase'}}>Carregando…</div>
    </>
  )
  if(mode==='admin'&&trocarSenha) return <TrocaSenhaObrigatoria nome={adminName} onDone={()=>setTrocarSenha(false)} onLogout={logout}/>
  if(mode==='mesa')    return <Mesa onExit={logout} salonName={salonName}/>
  if(mode==='admin')   return <Admin onLogout={logout} onMesa={enterMesa} salonName={salonName} adminName={adminName}/>
  if(mode==='prof'&&profData)   return <ProfPanel prof={profData} onLogout={logout}/>
  if(mode==='cliente'&&cliData) return <PortalCliente cliente={cliData} onLogout={logout} salonName={salonName}/>
  return <Login onLogin={aplicarSessao} salonName={salonName}/>
}
