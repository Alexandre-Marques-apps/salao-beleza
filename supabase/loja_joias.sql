-- ════════════════════════════════════════════════════════════════
-- LOJA DE JOIAS — estoque por modelo, vendas, a receber e finanças
-- Acesso só pelo servidor do app (rota /api/loja, perfil ADM).
-- Já aplicado no Supabase (migração "loja_joias_estrutura", 04/12/2026).
-- Guardado aqui só como registro.
-- ════════════════════════════════════════════════════════════════

create table public.loja_produtos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (length(btrim(nome)) > 0),
  codigo text,
  categoria text,
  custo numeric(12,2) not null default 0 check (custo >= 0),          -- custo médio por peça
  preco numeric(12,2) not null default 0 check (preco >= 0),          -- preço de venda
  quantidade integer not null default 0 check (quantidade >= 0),      -- nunca fica negativo
  estoque_minimo integer not null default 1 check (estoque_minimo >= 0),
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create unique index loja_produtos_codigo_unico on public.loja_produtos (lower(btrim(codigo)))
  where codigo is not null and btrim(codigo) <> '';

create table public.loja_vendas (
  id uuid primary key default gen_random_uuid(),
  chave_idem uuid not null unique,                                     -- mesma tentativa nunca grava 2 vezes
  data date not null,
  cliente_nome text,
  cliente_telefone text,
  forma_pagamento text not null check (forma_pagamento in ('pix','dinheiro','debito','credito','a_receber')),
  parcelas integer not null default 1 check (parcelas between 1 and 24),
  desconto numeric(12,2) not null default 0 check (desconto >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),          -- valor da venda, já com desconto
  taxa_pct numeric(6,3) not null default 0 check (taxa_pct >= 0 and taxa_pct < 100),
  taxa_valor numeric(12,2) not null default 0 check (taxa_valor >= 0),
  custo_total numeric(12,2) not null default 0 check (custo_total >= 0),
  status text not null default 'concluida' check (status in ('concluida','cancelada')),
  observacao text,
  criado_por text,
  criado_em timestamptz not null default now(),
  cancelado_em timestamptz,
  cancelado_por text
);
create index loja_vendas_data on public.loja_vendas (data);

create table public.loja_venda_itens (
  id uuid primary key default gen_random_uuid(),
  venda_id uuid not null references public.loja_vendas(id) on delete cascade,
  produto_id uuid not null references public.loja_produtos(id),
  nome text not null,                                                  -- nome na hora da venda
  quantidade integer not null check (quantidade > 0),
  preco_unit numeric(12,2) not null check (preco_unit >= 0),
  custo_unit numeric(12,2) not null check (custo_unit >= 0)           -- custo na hora da venda (lucro não muda depois)
);
create index loja_venda_itens_venda on public.loja_venda_itens (venda_id);
create index loja_venda_itens_produto on public.loja_venda_itens (produto_id);

create table public.loja_recebiveis (
  id uuid primary key default gen_random_uuid(),
  venda_id uuid not null references public.loja_vendas(id) on delete cascade,
  parcela integer not null check (parcela >= 1),
  vencimento date not null,
  valor numeric(12,2) not null check (valor > 0),
  pago_em date,
  forma_recebimento text check (forma_recebimento in ('pix','dinheiro','debito','credito')),
  recebido_por text,
  unique (venda_id, parcela)
);
create index loja_recebiveis_abertos on public.loja_recebiveis (vencimento) where pago_em is null;

create table public.loja_movimentos (
  id uuid primary key default gen_random_uuid(),
  produto_id uuid not null references public.loja_produtos(id),
  tipo text not null check (tipo in ('entrada','venda','cancelamento','ajuste')),
  quantidade integer not null,                                         -- + entra, − sai
  custo_unit numeric(12,2),
  venda_id uuid references public.loja_vendas(id) on delete set null,
  observacao text,
  feito_por text,
  criado_em timestamptz not null default now()
);
create index loja_movimentos_produto on public.loja_movimentos (produto_id, criado_em desc);

alter table public.loja_produtos    enable row level security;
alter table public.loja_vendas      enable row level security;
alter table public.loja_venda_itens enable row level security;
alter table public.loja_recebiveis  enable row level security;
alter table public.loja_movimentos  enable row level security;
-- sem políticas: ninguém acessa por fora; só o servidor do app (service_role)
revoke all on public.loja_produtos, public.loja_vendas, public.loja_venda_itens,
              public.loja_recebiveis, public.loja_movimentos from anon, authenticated;

-- ── Venda: confere estoque, baixa peças e cria parcelas numa tacada só ──
create or replace function public.loja_registrar_venda(p jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  v_id uuid; v_exist uuid; it jsonb; v_prod public.loja_produtos%rowtype;
  v_qtd int; v_preco numeric; v_total numeric := 0; v_custo numeric := 0;
  v_desc numeric := round(coalesce((p->>'desconto')::numeric, 0), 2);
  v_forma text := p->>'forma_pagamento';
  v_parc int := greatest(1, coalesce((p->>'parcelas')::int, 1));
  v_taxa numeric := coalesce((p->>'taxa_pct')::numeric, 0);
  v_data date := coalesce((p->>'data')::date, (now() at time zone 'America/Sao_Paulo')::date);
  v_primeiro date; v_parcela numeric; v_resto numeric; i int;
begin
  select id into v_exist from public.loja_vendas where chave_idem = (p->>'chave_idem')::uuid;
  if v_exist is not null then return jsonb_build_object('id', v_exist, 'repetida', true); end if;
  if jsonb_typeof(p->'itens') <> 'array' or jsonb_array_length(p->'itens') = 0 then raise exception 'VENDA_SEM_ITENS'; end if;
  if v_forma is null or v_forma not in ('pix','dinheiro','debito','credito','a_receber') then raise exception 'FORMA_INVALIDA'; end if;
  if v_forma = 'a_receber' and coalesce(btrim(p->>'cliente_nome'), '') = '' then raise exception 'A_RECEBER_SEM_CLIENTE'; end if;
  if v_forma not in ('credito', 'a_receber') then v_parc := 1; end if;
  if v_forma not in ('debito', 'credito') then v_taxa := 0; end if;
  if v_parc > 24 then raise exception 'PARCELAS_INVALIDAS'; end if;
  if v_desc < 0 then raise exception 'DESCONTO_INVALIDO'; end if;

  insert into public.loja_vendas (chave_idem, data, cliente_nome, cliente_telefone, forma_pagamento, parcelas,
                                  desconto, taxa_pct, observacao, criado_por)
  values ((p->>'chave_idem')::uuid, v_data, nullif(btrim(p->>'cliente_nome'), ''), nullif(btrim(p->>'cliente_telefone'), ''),
          v_forma, v_parc, v_desc, v_taxa, nullif(btrim(p->>'observacao'), ''), p->>'feito_por')
  returning id into v_id;

  for it in select * from jsonb_array_elements(p->'itens') loop
    v_qtd := (it->>'quantidade')::int;
    if v_qtd is null or v_qtd <= 0 then raise exception 'QTD_INVALIDA'; end if;
    select * into v_prod from public.loja_produtos where id = (it->>'produto_id')::uuid for update;
    if not found or not v_prod.ativo then raise exception 'PRODUTO_INEXISTENTE'; end if;
    if v_prod.quantidade < v_qtd then raise exception 'SEM_ESTOQUE|%|%', v_prod.nome, v_prod.quantidade; end if;
    v_preco := round(coalesce((it->>'preco_unit')::numeric, v_prod.preco), 2);
    if v_preco < 0 then raise exception 'PRECO_INVALIDO'; end if;
    insert into public.loja_venda_itens (venda_id, produto_id, nome, quantidade, preco_unit, custo_unit)
      values (v_id, v_prod.id, v_prod.nome, v_qtd, v_preco, v_prod.custo);
    update public.loja_produtos set quantidade = quantidade - v_qtd, atualizado_em = now() where id = v_prod.id;
    insert into public.loja_movimentos (produto_id, tipo, quantidade, custo_unit, venda_id, feito_por)
      values (v_prod.id, 'venda', -v_qtd, v_prod.custo, v_id, p->>'feito_por');
    v_total := v_total + v_qtd * v_preco;
    v_custo := v_custo + v_qtd * v_prod.custo;
  end loop;

  if v_desc > v_total then raise exception 'DESCONTO_MAIOR'; end if;
  v_total := v_total - v_desc;
  if v_forma = 'a_receber' and v_total <= 0 then raise exception 'A_RECEBER_SEM_VALOR'; end if;
  update public.loja_vendas
     set total = v_total, custo_total = v_custo, taxa_valor = round(v_total * v_taxa / 100, 2)
   where id = v_id;

  if v_forma = 'a_receber' then
    v_primeiro := coalesce((p->>'primeiro_vencimento')::date, v_data + 30);
    v_parcela := trunc(v_total / v_parc, 2);
    v_resto := v_total - v_parcela * v_parc;
    for i in 1..v_parc loop
      insert into public.loja_recebiveis (venda_id, parcela, vencimento, valor)
      values (v_id, i, (v_primeiro + make_interval(months => i - 1))::date,
              v_parcela + case when i = 1 then v_resto else 0 end);
    end loop;
  end if;
  return jsonb_build_object('id', v_id, 'repetida', false);
end $$;

-- ── Cancelar venda: devolve as peças ao estoque ──
create or replace function public.loja_cancelar_venda(p_id uuid, p_quem text)
returns void language plpgsql set search_path = public as $$
declare it record;
begin
  if exists (select 1 from public.loja_recebiveis where venda_id = p_id and pago_em is not null) then
    raise exception 'TEM_PARCELA_PAGA';
  end if;
  update public.loja_vendas set status = 'cancelada', cancelado_em = now(), cancelado_por = p_quem
   where id = p_id and status = 'concluida';
  if not found then raise exception 'VENDA_NAO_ENCONTRADA'; end if;
  for it in select produto_id, quantidade, custo_unit from public.loja_venda_itens where venda_id = p_id loop
    update public.loja_produtos set quantidade = quantidade + it.quantidade, atualizado_em = now() where id = it.produto_id;
    insert into public.loja_movimentos (produto_id, tipo, quantidade, custo_unit, venda_id, feito_por, observacao)
      values (it.produto_id, 'cancelamento', it.quantidade, it.custo_unit, p_id, p_quem, 'Venda cancelada');
  end loop;
  delete from public.loja_recebiveis where venda_id = p_id;
end $$;

-- ── Entrada de peças (compra/reposição): soma ao estoque e recalcula o custo médio ──
create or replace function public.loja_entrada_estoque(p_produto uuid, p_qtd int, p_custo numeric, p_obs text, p_quem text)
returns void language plpgsql set search_path = public as $$
declare v_prod public.loja_produtos%rowtype; v_custo numeric;
begin
  if p_qtd is null or p_qtd <= 0 then raise exception 'QTD_INVALIDA'; end if;
  if p_custo is not null and p_custo < 0 then raise exception 'CUSTO_INVALIDO'; end if;
  select * into v_prod from public.loja_produtos where id = p_produto for update;
  if not found then raise exception 'PRODUTO_INEXISTENTE'; end if;
  v_custo := coalesce(p_custo, v_prod.custo);
  update public.loja_produtos
     set custo = round((v_prod.quantidade * v_prod.custo + p_qtd * v_custo) / (v_prod.quantidade + p_qtd), 2),
         quantidade = quantidade + p_qtd, atualizado_em = now()
   where id = p_produto;
  insert into public.loja_movimentos (produto_id, tipo, quantidade, custo_unit, observacao, feito_por)
    values (p_produto, 'entrada', p_qtd, v_custo, nullif(btrim(p_obs), ''), p_quem);
end $$;

-- ── Ajuste (contagem, peça perdida/quebrada): define a quantidade real ──
create or replace function public.loja_ajustar_estoque(p_produto uuid, p_qtd int, p_obs text, p_quem text)
returns void language plpgsql set search_path = public as $$
declare v_prod public.loja_produtos%rowtype;
begin
  if p_qtd is null or p_qtd < 0 then raise exception 'QTD_INVALIDA'; end if;
  if coalesce(btrim(p_obs), '') = '' then raise exception 'AJUSTE_SEM_MOTIVO'; end if;
  select * into v_prod from public.loja_produtos where id = p_produto for update;
  if not found then raise exception 'PRODUTO_INEXISTENTE'; end if;
  if v_prod.quantidade = p_qtd then return; end if;
  update public.loja_produtos set quantidade = p_qtd, atualizado_em = now() where id = p_produto;
  insert into public.loja_movimentos (produto_id, tipo, quantidade, custo_unit, observacao, feito_por)
    values (p_produto, 'ajuste', p_qtd - v_prod.quantidade, v_prod.custo, btrim(p_obs), p_quem);
end $$;

-- funções só para o servidor do app
revoke all on function public.loja_registrar_venda(jsonb) from public, anon, authenticated;
revoke all on function public.loja_cancelar_venda(uuid, text) from public, anon, authenticated;
revoke all on function public.loja_entrada_estoque(uuid, int, numeric, text, text) from public, anon, authenticated;
revoke all on function public.loja_ajustar_estoque(uuid, int, text, text) from public, anon, authenticated;
grant execute on function public.loja_registrar_venda(jsonb) to service_role;
grant execute on function public.loja_cancelar_venda(uuid, text) to service_role;
grant execute on function public.loja_entrada_estoque(uuid, int, numeric, text, text) to service_role;
grant execute on function public.loja_ajustar_estoque(uuid, int, text, text) to service_role;

-- ════════════════════════════════════════════════════════════════
-- Migração "loja_joias_vitrine" (04/12/2026): a Loja de Joias passa a
-- ser também a vitrine do totem e da aba Loja do app da cliente.
-- ════════════════════════════════════════════════════════════════
alter table public.loja_produtos
  add column slug text,
  add column foto text,
  add column foto_path text,
  add column descricao text,
  add column vitrine boolean not null default true;   -- aparece no totem e na Loja do app da cliente
create unique index loja_produtos_slug_unico on public.loja_produtos (slug) where slug is not null;
-- Em seguida foram importadas as 37 peças de lib/joias-catalogo.js (slug, nome,
-- categoria, preço, foto, descrição), com custo = preço ÷ 2 e a quantidade de
-- cada uma lançada como entrada "Estoque inicial" (loja_entrada_estoque).

-- ════════════════════════════════════════════════════════════════
-- Migração "loja_crediarios" (11/12/2026): crediário = conta da cliente.
-- Cada compra no crediário tem o próprio parcelamento; parcelas que vencem
-- no mesmo mês se somam para a cliente ("Recebi" quita o mês inteiro).
-- ════════════════════════════════════════════════════════════════
create table public.loja_crediarios (
  id uuid primary key default gen_random_uuid(),
  cliente_nome text not null check (length(btrim(cliente_nome)) > 0),
  cliente_telefone text,
  cliente_id uuid references public.salon_clients(id) on delete set null,
  criado_em timestamptz not null default now(),
  criado_por text
);
alter table public.loja_crediarios enable row level security;
revoke all on public.loja_crediarios from anon, authenticated;
alter table public.loja_vendas add column crediario_id uuid references public.loja_crediarios(id);
-- (as vendas a receber que já existiam viraram um crediário cada)
alter table public.loja_vendas add constraint loja_vendas_crediario_ck
  check ((forma_pagamento = 'a_receber') = (crediario_id is not null));
-- loja_registrar_venda passou a aceitar p.crediario_id (incluir no crediário,
-- 1ª parcela padrão = próxima em aberto) e p.cliente_id (cadastro do salão).
