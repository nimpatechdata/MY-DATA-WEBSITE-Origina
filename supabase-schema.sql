create extension if not exists pgcrypto;

create table if not exists public.storefront_orders (
  id text primary key,
  details jsonb not null,
  status text not null check (status in (
    'awaiting_payment', 'demo_pending', 'payment_failed', 'processing', 'paid',
    'paid_awaiting_delivery', 'delivered', 'delivery_failed', 'delivery_review'
  )),
  payment jsonb,
  delivery jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists storefront_orders_status_created_idx
  on public.storefront_orders (status, created_at desc);

-- Delivery completion timestamp (mirrors delivery->>'deliveredAt').
alter table public.storefront_orders add column if not exists delivered_at timestamptz;
update public.storefront_orders
  set delivered_at = (delivery->>'deliveredAt')::timestamptz
  where delivered_at is null and delivery->>'deliveredAt' is not null;
create index if not exists storefront_orders_network_delivered_idx
  on public.storefront_orders (delivered_at desc);

create table if not exists public.storefront_bundle_prices (
  bundle_id text primary key,
  price_ghs numeric(12, 2) not null check (price_ghs > 0),
  reseller_min_price_ghs numeric(12, 2) check (reseller_min_price_ghs > 0 and reseller_min_price_ghs <= price_ghs),
  updated_at timestamptz not null default now()
);

alter table public.storefront_bundle_prices
  add column if not exists reseller_min_price_ghs numeric(12, 2);

update public.storefront_bundle_prices
set reseller_min_price_ghs = price_ghs
where reseller_min_price_ghs is null;

alter table public.storefront_bundle_prices enable row level security;
revoke all on public.storefront_bundle_prices from anon, authenticated;
grant all on public.storefront_bundle_prices to service_role;

create table if not exists public.storefront_admin_settings (
  id text primary key check (id = 'singleton'),
  admin_email text not null,
  password_hash text not null,
  reset_token_hash text,
  reset_expires_at timestamptz,
  site_settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.storefront_admin_settings
  add column if not exists site_settings jsonb not null default '{}'::jsonb;

alter table public.storefront_admin_settings enable row level security;

revoke all on public.storefront_admin_settings from anon, authenticated;

grant all on public.storefront_admin_settings to service_role;

create table if not exists public.storefront_visits (
  id uuid primary key default gen_random_uuid(),
  visitor_hash text not null,
  path text not null default '/',
  visited_at timestamptz not null default now()
);
create index if not exists storefront_visits_visited_at_idx on public.storefront_visits (visited_at desc);
create index if not exists storefront_visits_hash_visited_at_idx on public.storefront_visits (visitor_hash, visited_at desc);
alter table public.storefront_visits enable row level security;
revoke all on public.storefront_visits from anon, authenticated;
grant all on public.storefront_visits to service_role;

create table if not exists public.storefront_blog_posts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  excerpt text not null default '',
  content text not null,
  published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists storefront_blog_posts_published_idx on public.storefront_blog_posts (published, published_at desc);
alter table public.storefront_blog_posts enable row level security;
revoke all on public.storefront_blog_posts from anon, authenticated;
grant all on public.storefront_blog_posts to service_role;

alter table public.storefront_orders enable row level security;
revoke all on public.storefront_orders from anon, authenticated;
grant all on public.storefront_orders to service_role;

create table if not exists public.agent_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  phone text not null,
  membership_status text not null default 'pending'
    check (membership_status in ('pending', 'active', 'suspended')),
  wallet_balance numeric(12, 2) not null default 0 check (wallet_balance >= 0),
  referral_credits integer default null,
  created_at timestamptz not null default now()
);

alter table public.agent_profiles
  add column if not exists referred_by uuid references public.agent_profiles(user_id) on delete set null;

alter table public.agent_profiles
  add column if not exists membership_source text not null default 'payment'
    check (membership_source in ('payment', 'admin_grant'));
alter table public.agent_profiles
  add column if not exists membership_granted_by text;
alter table public.agent_profiles
  add column if not exists membership_granted_at timestamptz;

-- Older agent_profiles tables may predate this optional field.
alter table public.agent_profiles
  add column if not exists referral_credits integer;

alter table public.agent_profiles
  alter column referral_credits drop default;

create index if not exists agent_profiles_referred_by_idx
  on public.agent_profiles (referred_by, membership_status);

create table if not exists public.agent_membership_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  paystack_reference text not null unique,
  amount numeric(12, 2) not null default 50 check (amount = 50),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed')),
  receipt_sent_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.agent_prices (
  agent_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  network text not null check (network in ('mtn', 'telecel', 'airteltigo')),
  size_gb numeric(7, 2) not null check (size_gb > 0),
  sale_price numeric(12, 2) not null check (sale_price > 0),
  updated_at timestamptz not null default now(),
  primary key (agent_id, network, size_gb)
);

create table if not exists public.agent_orders (
  id uuid primary key,
  agent_id uuid not null references public.agent_profiles(user_id),
  network text not null check (network in ('mtn', 'telecel', 'airteltigo')),
  size_gb numeric(7, 2) not null check (size_gb > 0),
  phone text not null,
  customer_name text,
  customer_email text not null,
  base_price numeric(12, 2) not null check (base_price > 0),
  sale_price numeric(12, 2) not null check (sale_price >= base_price),
  profit_amount numeric(12, 2) generated always as (sale_price - base_price) stored,
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment', 'payment_failed', 'paid', 'paid_awaiting_delivery', 'delivered', 'delivery_failed', 'delivery_review')),
  paystack_reference text not null unique,
  justice_reference text unique,
  provider_status text,
  receipt_sent_at timestamptz,
  failure_message text,
  failure_details jsonb,
  paid_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists agent_orders_agent_created_idx
  on public.agent_orders (agent_id, created_at desc);
create index if not exists agent_orders_status_idx
  on public.agent_orders (status, updated_at desc);

create table if not exists public.agent_wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  order_id uuid unique references public.agent_orders(id),
  amount numeric(12, 2) not null,
  entry_type text not null check (entry_type in ('sale_profit', 'withdrawal', 'adjustment')),
  note text,
  created_at timestamptz not null default now()
);

alter table public.agent_profiles enable row level security;
alter table public.agent_membership_payments enable row level security;
alter table public.agent_prices enable row level security;
alter table public.agent_orders enable row level security;
alter table public.agent_wallet_ledger enable row level security;

alter table public.agent_membership_payments
  add column if not exists receipt_sent_at timestamptz;
alter table public.agent_orders
  add column if not exists customer_email text;
alter table public.agent_orders
  add column if not exists customer_name text;
alter table public.agent_orders
  add column if not exists receipt_sent_at timestamptz;
alter table public.agent_orders
  add column if not exists failure_details jsonb;

revoke all on public.agent_profiles from anon, authenticated;
revoke all on public.agent_membership_payments from anon, authenticated;
revoke all on public.agent_prices from anon, authenticated;
revoke all on public.agent_orders from anon, authenticated;
revoke all on public.agent_wallet_ledger from anon, authenticated;
grant all on public.agent_profiles to service_role;
grant all on public.agent_membership_payments to service_role;
grant all on public.agent_prices to service_role;
grant all on public.agent_orders to service_role;
grant all on public.agent_wallet_ledger to service_role;

create or replace function public.activate_agent_membership(p_reference text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  select user_id into v_user_id
  from public.agent_membership_payments
  where paystack_reference = p_reference
  for update;

  if v_user_id is null then
    raise exception 'Membership payment not found';
  end if;

  update public.agent_membership_payments
    set status = 'paid', paid_at = coalesce(paid_at, now())
    where paystack_reference = p_reference;
  update public.agent_profiles
    set membership_status = 'active'
    where user_id = v_user_id and membership_status <> 'suspended';

  return v_user_id;
end;
$$;

create or replace function public.complete_agent_order(
  p_order_id uuid,
  p_agent_id uuid,
  p_justice_reference text,
  p_provider_status text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profit numeric(12, 2);
  v_entry_id uuid;
  v_current_status text;
begin
  select profit_amount, status into v_profit, v_current_status
  from public.agent_orders
  where id = p_order_id and agent_id = p_agent_id
  for update;

  if v_current_status is null then
    raise exception 'Agent order not found';
  end if;

  update public.agent_orders
    set status = 'delivered',
        justice_reference = coalesce(p_justice_reference, justice_reference),
        provider_status = p_provider_status,
        delivered_at = coalesce(delivered_at, now()),
        updated_at = now()
    where id = p_order_id and agent_id = p_agent_id;

  insert into public.agent_wallet_ledger (agent_id, order_id, amount, entry_type, note)
    values (p_agent_id, p_order_id, v_profit, 'sale_profit', 'Profit credited after successful delivery')
    on conflict (order_id) do nothing
    returning id into v_entry_id;

  if v_entry_id is not null then
    update public.agent_profiles
      set wallet_balance = wallet_balance + v_profit
      where user_id = p_agent_id;
  end if;
end;
$$;

revoke all on function public.activate_agent_membership(text) from public, anon, authenticated;
revoke all on function public.complete_agent_order(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.activate_agent_membership(text) to service_role;
grant execute on function public.complete_agent_order(uuid, uuid, text, text) to service_role;

-- Spin & Win: one spin per customer per Accra calendar day (unique index enforces the claim).
create table if not exists public.storefront_spins (
  id uuid primary key default gen_random_uuid(),
  customer_user_id uuid not null references auth.users(id) on delete cascade,
  customer_email text,
  customer_name text,
  spin_date date not null,
  paid_order_count integer not null default 0,
  prize text not null,
  prize_label text not null default '',
  claimed boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists storefront_spins_one_per_day_idx
  on public.storefront_spins (customer_user_id, spin_date);
create index if not exists storefront_spins_day_prize_idx
  on public.storefront_spins (spin_date, prize);
alter table public.storefront_spins enable row level security;
revoke all on public.storefront_spins from anon, authenticated;
grant all on public.storefront_spins to service_role;

-- Audit trail for admin order overrides (e.g. mark as delivered).
create table if not exists public.storefront_order_audit (
  id uuid primary key default gen_random_uuid(),
  order_id text not null,
  action text not null,
  admin_email text,
  previous_status text,
  new_status text,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists storefront_order_audit_order_idx
  on public.storefront_order_audit (order_id, created_at desc);
alter table public.storefront_order_audit enable row level security;
revoke all on public.storefront_order_audit from anon, authenticated;
grant all on public.storefront_order_audit to service_role;

-- Banner images: create a PUBLIC bucket named storefront-banners in Supabase Storage
-- (or set BANNER_STORAGE_BUCKET). Only the server writes to it.

-- =============================================================================
-- Sub-agent network upgrade: two tiers, branded storefronts, commissions,
-- payouts, and row-level security. Safe to re-run.
--
-- Tier 1 = recruited directly by the Main Admin (no referrer).
-- Tier 2 = recruited by a Tier 1 sub-agent. Tier 2 cannot recruit.
-- =============================================================================

-- ---- 1. Tier and storefront settings on agent profiles ----------------------
alter table public.agent_profiles
  add column if not exists tier smallint not null default 1;
alter table public.agent_profiles drop constraint if exists agent_profiles_tier_check;
alter table public.agent_profiles add constraint agent_profiles_tier_check check (tier in (1, 2));
update public.agent_profiles set tier = 2 where referred_by is not null and tier <> 2;

alter table public.agent_profiles add column if not exists store_slug text;
alter table public.agent_profiles add column if not exists store_name text;
alter table public.agent_profiles add column if not exists store_logo_url text;
alter table public.agent_profiles add column if not exists store_whatsapp text;
alter table public.agent_profiles add column if not exists store_announcement text not null default '';
alter table public.agent_profiles add column if not exists store_closed_message text not null default '';
alter table public.agent_profiles add column if not exists store_open boolean not null default true;
alter table public.agent_profiles add column if not exists recruit_fee_ghs numeric(12, 2) not null default 0;
alter table public.agent_profiles add column if not exists custom_bio text not null default '';
alter table public.agent_profiles add column if not exists whatsapp_group_url text;

update public.agent_profiles set recruit_fee_ghs = 50 where recruit_fee_ghs > 50;
update public.agent_profiles set recruit_fee_ghs = 0 where tier = 2 and recruit_fee_ghs <> 0;
alter table public.agent_profiles drop constraint if exists agent_profiles_recruit_fee_check;
alter table public.agent_profiles add constraint agent_profiles_recruit_fee_check check (recruit_fee_ghs >= 0 and recruit_fee_ghs <= 50);
alter table public.agent_profiles drop constraint if exists agent_profiles_tier1_recruit_settings_check;
alter table public.agent_profiles add constraint agent_profiles_tier1_recruit_settings_check
  check (tier = 1 or recruit_fee_ghs = 0);
update public.agent_profiles set whatsapp_group_url = null where tier = 2 and whatsapp_group_url is not null;
alter table public.agent_profiles drop constraint if exists agent_profiles_whatsapp_group_tier_check;
alter table public.agent_profiles add constraint agent_profiles_whatsapp_group_tier_check
  check (tier = 1 or whatsapp_group_url is null);
alter table public.agent_profiles drop constraint if exists agent_profiles_store_slug_format_check;
alter table public.agent_profiles add constraint agent_profiles_store_slug_format_check
  check (store_slug is null or store_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');
create unique index if not exists agent_profiles_store_slug_idx on public.agent_profiles (store_slug);

alter table public.agent_profiles drop constraint if exists agent_profiles_membership_source_check;
alter table public.agent_profiles add constraint agent_profiles_membership_source_check
  check (membership_source in ('payment', 'admin_grant', 'referral_free', 'downline_manual'));

alter table public.agent_membership_payments drop constraint if exists agent_membership_payments_amount_check;
update public.agent_membership_payments set amount = 50 where amount > 50;
alter table public.agent_membership_payments add constraint agent_membership_payments_amount_check check (amount >= 0 and amount <= 50);

-- Database-level two-tier lock. The API checks this too, but this trigger holds even for direct writes.
-- The tier column is always recomputed from referred_by, so it cannot be set by hand.
create or replace function public.enforce_two_tier_agents()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_referrer_tier smallint;
begin
  if new.referred_by is null then
    new.tier := 1;
    return new;
  end if;

  if new.referred_by = new.user_id then
    raise exception 'A sub-agent cannot recruit themselves.';
  end if;

  -- Only a new link, or a changed link, needs checking. Legacy rows are not rewritten.
  if tg_op = 'INSERT' or old.referred_by is distinct from new.referred_by then
    select tier into v_referrer_tier from public.agent_profiles where user_id = new.referred_by;
    if v_referrer_tier is null then
      raise exception 'The referring sub-agent was not found.';
    end if;
    if v_referrer_tier <> 1 then
      raise exception 'Tier 2 sub-agents cannot recruit. Only Tier 1 sub-agents can add sub-agents.';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from public.agent_profiles where referred_by = new.user_id) then
      raise exception 'This sub-agent already recruits others, so it cannot become Tier 2.';
    end if;
  end if;

  new.tier := 2;
  return new;
end;
$$;

drop trigger if exists agent_profiles_two_tier_guard on public.agent_profiles;
create trigger agent_profiles_two_tier_guard
  before insert or update of referred_by, tier on public.agent_profiles
  for each row execute function public.enforce_two_tier_agents();

-- ---- 2. Per-storefront customer prices (keyed by bundle id) -----------------
create table if not exists public.agent_bundle_prices (
  agent_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  bundle_id text not null,
  sale_price numeric(12, 2) not null check (sale_price > 0),
  updated_at timestamptz not null default now(),
  primary key (agent_id, bundle_id)
);

-- Carry over prices saved before bundle IDs existed (regular whole-GB packages only).
insert into public.agent_bundle_prices (agent_id, bundle_id, sale_price, updated_at)
select ap.agent_id,
  (case ap.network when 'mtn' then 'mtn' when 'telecel' then 'tel' else 'at' end) || '-' || ap.size_gb::int || 'gb',
  ap.sale_price,
  ap.updated_at
from public.agent_prices ap
where ap.size_gb = trunc(ap.size_gb)
on conflict (agent_id, bundle_id) do nothing;

-- ---- 3. Tier 1 wholesale prices charged to that agent's Tier 2 downlines -----
-- One price list per Tier 1 agent, applied to all of its Tier 2 sub-agents.
-- Tier 2 base cost = this price, or the Tier 1 admin cost when none is set.
create table if not exists public.agent_wholesale_prices (
  tier1_agent_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  bundle_id text not null,
  wholesale_price numeric(12, 2) not null check (wholesale_price > 0),
  updated_at timestamptz not null default now(),
  primary key (tier1_agent_id, bundle_id)
);

-- ---- 4. Routing columns on every sub-agent order ----------------------------
alter table public.agent_orders add column if not exists store_id uuid references public.agent_profiles(user_id);
alter table public.agent_orders add column if not exists tier1_agent_id uuid references public.agent_profiles(user_id);
alter table public.agent_orders add column if not exists tier2_agent_id uuid references public.agent_profiles(user_id);
alter table public.agent_orders add column if not exists admin_base_cost numeric(12, 2);
alter table public.agent_orders add column if not exists upline_commission numeric(12, 2) not null default 0;
alter table public.agent_orders add column if not exists bundle_id text;
alter table public.agent_orders add column if not exists product_group text not null default 'mtn';
alter table public.agent_orders add column if not exists size_label text;

alter table public.agent_orders drop constraint if exists agent_orders_network_check;
alter table public.agent_orders add constraint agent_orders_network_check
  check (network in ('mtn', 'telecel', 'airteltigo', 'checker'));
alter table public.agent_orders drop constraint if exists agent_orders_size_gb_check;
alter table public.agent_orders add constraint agent_orders_size_gb_check check (size_gb >= 0);
alter table public.agent_orders drop constraint if exists agent_orders_upline_commission_check;
alter table public.agent_orders add constraint agent_orders_upline_commission_check check (upline_commission >= 0);

-- Backfill legacy orders. Legacy orders were all priced at the admin base, so no upline commission applies.
update public.agent_orders set store_id = agent_id where store_id is null;
update public.agent_orders o set tier2_agent_id = o.agent_id, tier1_agent_id = p.referred_by
  from public.agent_profiles p
  where p.user_id = o.agent_id and p.tier = 2 and o.tier2_agent_id is null;
update public.agent_orders o set tier1_agent_id = o.agent_id
  from public.agent_profiles p
  where p.user_id = o.agent_id and p.tier = 1 and o.tier1_agent_id is null;
update public.agent_orders set admin_base_cost = base_price
  where admin_base_cost is null and tier2_agent_id is null;
-- The 890MB and 500MB Mashup packs were stored as 890 and 500 "GB" by the first version. Correct them.
update public.agent_orders set size_gb = 0.89, size_label = '890MB' where size_gb = 890;
update public.agent_orders set size_gb = 0.5, size_label = '500MB' where size_gb = 500;

create index if not exists agent_orders_store_created_idx on public.agent_orders (store_id, created_at desc);
create index if not exists agent_orders_tier1_idx on public.agent_orders (tier1_agent_id, status);

-- ---- 5. Payout requests -----------------------------------------------------
create table if not exists public.agent_withdrawals (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  momo_network text not null check (momo_network in ('mtn', 'telecel', 'airteltigo')),
  momo_number text not null,
  account_name text not null,
  account_name_verified boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'paid', 'rejected')),
  payout_reference text,
  admin_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists agent_withdrawals_agent_idx on public.agent_withdrawals (agent_id, created_at desc);
create index if not exists agent_withdrawals_status_idx on public.agent_withdrawals (status, created_at desc);

-- ---- 6. Wallet ledger: one entry per order and entry type -------------------
alter table public.agent_wallet_ledger drop constraint if exists agent_wallet_ledger_order_id_key;
alter table public.agent_wallet_ledger drop constraint if exists agent_wallet_ledger_entry_type_check;
alter table public.agent_wallet_ledger add constraint agent_wallet_ledger_entry_type_check
  check (entry_type in ('sale_profit', 'downline_commission', 'recruit_fee', 'recruitment_commission', 'withdrawal', 'withdrawal_refund', 'adjustment'));
alter table public.agent_wallet_ledger add column if not exists withdrawal_id uuid references public.agent_withdrawals(id);
alter table public.agent_wallet_ledger add column if not exists membership_payment_id uuid references public.agent_membership_payments(id);
create unique index if not exists agent_wallet_ledger_order_entry_idx
  on public.agent_wallet_ledger (order_id, agent_id, entry_type);
create index if not exists agent_wallet_ledger_agent_idx on public.agent_wallet_ledger (agent_id, created_at desc);
create unique index if not exists agent_wallet_ledger_membership_entry_idx
  on public.agent_wallet_ledger (membership_payment_id) where membership_payment_id is not null;

-- Admin-only record of the platform half of Tier 2 registration fees.
create table if not exists public.admin_recruitment_earnings (
  id uuid primary key default gen_random_uuid(),
  membership_payment_id uuid not null unique references public.agent_membership_payments(id),
  tier1_agent_id uuid not null references public.agent_profiles(user_id),
  tier2_agent_id uuid not null references public.agent_profiles(user_id),
  amount numeric(12, 2) not null check (amount >= 0 and amount <= 25),
  created_at timestamptz not null default now()
);
alter table public.admin_recruitment_earnings enable row level security;
revoke all on public.admin_recruitment_earnings from anon, authenticated;
grant all on public.admin_recruitment_earnings to service_role;

alter table public.agent_bundle_prices enable row level security;
alter table public.agent_wholesale_prices enable row level security;
alter table public.agent_withdrawals enable row level security;
alter table public.agent_wallet_ledger enable row level security;
alter table public.agent_orders enable row level security;

-- ---- 7. Activation: sign-up fees paid to a recruiter go to their wallet -----
create or replace function public.activate_agent_membership(p_reference text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_payment_id uuid;
  v_amount numeric(12, 2);
  v_previous_status text;
  v_referrer uuid;
  v_agent_share numeric(12, 2);
  v_admin_share numeric(12, 2);
  v_entry_id uuid;
begin
  select id, user_id, amount, status into v_payment_id, v_user_id, v_amount, v_previous_status
  from public.agent_membership_payments
  where paystack_reference = p_reference
  for update;

  if v_user_id is null then
    raise exception 'Membership payment not found';
  end if;

  if v_previous_status is distinct from 'paid' then
    update public.agent_membership_payments
      set status = 'paid', paid_at = coalesce(paid_at, now())
      where paystack_reference = p_reference;
    update public.agent_profiles
      set membership_status = 'active'
      where user_id = v_user_id and membership_status <> 'suspended';

    select referred_by into v_referrer from public.agent_profiles where user_id = v_user_id;
    if v_referrer is not null and v_amount > 0 then
      if not exists (select 1 from public.agent_profiles where user_id = v_referrer and tier = 1) then
        raise exception 'Recruitment commission requires a Tier 1 reseller.';
      end if;
      v_agent_share := round(v_amount / 2, 2);
      v_admin_share := v_amount - v_agent_share;
      insert into public.agent_wallet_ledger (agent_id, membership_payment_id, amount, entry_type, note)
        values (v_referrer, v_payment_id, v_agent_share, 'recruitment_commission', 'Recruitment commission (50%)')
        on conflict (membership_payment_id) where membership_payment_id is not null do nothing
        returning id into v_entry_id;
      if v_entry_id is not null then
        update public.agent_profiles
          set wallet_balance = wallet_balance + v_agent_share
          where user_id = v_referrer;
      end if;
      insert into public.admin_recruitment_earnings (membership_payment_id, tier1_agent_id, tier2_agent_id, amount)
        values (v_payment_id, v_referrer, v_user_id, v_admin_share)
        on conflict (membership_payment_id) do nothing;
    end if;
  end if;

  return v_user_id;
end;
$$;
revoke all on function public.activate_agent_membership(text) from public, anon, authenticated;
grant execute on function public.activate_agent_membership(text) to service_role;

-- ---- 8. Delivery credits both the seller and, for Tier 2 sales, the Tier 1 upline --
create or replace function public.complete_agent_order(
  p_order_id uuid,
  p_agent_id uuid,
  p_justice_reference text,
  p_provider_status text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.agent_orders%rowtype;
  v_entry_id uuid;
begin
  select * into v_order
  from public.agent_orders
  where id = p_order_id and agent_id = p_agent_id
  for update;

  if not found then
    raise exception 'Agent order not found';
  end if;

  update public.agent_orders
    set status = 'delivered',
        justice_reference = coalesce(p_justice_reference, justice_reference),
        provider_status = p_provider_status,
        delivered_at = coalesce(delivered_at, now()),
        updated_at = now()
    where id = p_order_id;

  insert into public.agent_wallet_ledger (agent_id, order_id, amount, entry_type, note)
    values (p_agent_id, p_order_id, v_order.profit_amount, 'sale_profit', 'Profit credited after successful delivery')
    on conflict (order_id, agent_id, entry_type) do nothing
    returning id into v_entry_id;
  if v_entry_id is not null then
    update public.agent_profiles
      set wallet_balance = wallet_balance + v_order.profit_amount
      where user_id = p_agent_id;
  end if;

  if v_order.tier1_agent_id is not null
     and v_order.tier1_agent_id <> p_agent_id
     and v_order.upline_commission > 0 then
    insert into public.agent_wallet_ledger (agent_id, order_id, amount, entry_type, note)
      values (v_order.tier1_agent_id, p_order_id, v_order.upline_commission, 'downline_commission', 'Downline commission after successful delivery')
      on conflict (order_id, agent_id, entry_type) do nothing
      returning id into v_entry_id;
    if v_entry_id is not null then
      update public.agent_profiles
        set wallet_balance = wallet_balance + v_order.upline_commission
        where user_id = v_order.tier1_agent_id;
    end if;
  end if;
end;
$$;

-- ---- 9. Withdrawals: balance moves to pending on request, back on rejection --
create or replace function public.request_agent_withdrawal(
  p_agent_id uuid,
  p_amount numeric,
  p_momo_network text,
  p_momo_number text,
  p_account_name text,
  p_account_verified boolean,
  p_minimum numeric
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric(12, 2);
  v_status text;
  v_withdrawal_id uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter a withdrawal amount above zero.';
  end if;
  if p_amount < p_minimum then
    raise exception 'The minimum withdrawal is GHS %.', p_minimum;
  end if;

  select wallet_balance, membership_status into v_balance, v_status
  from public.agent_profiles
  where user_id = p_agent_id
  for update;

  if not found then
    raise exception 'Sub-agent profile was not found.';
  end if;
  if v_status <> 'active' then
    raise exception 'Only active sub-agents can request a withdrawal.';
  end if;
  if v_balance < p_amount then
    raise exception 'Your withdrawable balance is too low for this request.';
  end if;

  insert into public.agent_withdrawals (agent_id, amount, momo_network, momo_number, account_name, account_name_verified)
    values (p_agent_id, p_amount, p_momo_network, p_momo_number, p_account_name, coalesce(p_account_verified, false))
    returning id into v_withdrawal_id;

  update public.agent_profiles
    set wallet_balance = wallet_balance - p_amount
    where user_id = p_agent_id;

  insert into public.agent_wallet_ledger (agent_id, amount, entry_type, note, withdrawal_id)
    values (p_agent_id, -p_amount, 'withdrawal', 'Withdrawal requested to mobile money', v_withdrawal_id);

  return v_withdrawal_id;
end;
$$;

create or replace function public.review_agent_withdrawal(
  p_withdrawal_id uuid,
  p_action text,
  p_reviewer text,
  p_payout_reference text,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_withdrawal public.agent_withdrawals%rowtype;
begin
  select * into v_withdrawal
  from public.agent_withdrawals
  where id = p_withdrawal_id
  for update;

  if not found then
    raise exception 'Withdrawal not found.';
  end if;
  if v_withdrawal.status <> 'pending' then
    raise exception 'This withdrawal has already been reviewed.';
  end if;

  if p_action = 'paid' then
    update public.agent_withdrawals
      set status = 'paid', payout_reference = p_payout_reference, admin_note = p_note,
          reviewed_by = p_reviewer, reviewed_at = now()
      where id = p_withdrawal_id;
  elsif p_action = 'rejected' then
    update public.agent_withdrawals
      set status = 'rejected', admin_note = p_note, reviewed_by = p_reviewer, reviewed_at = now()
      where id = p_withdrawal_id;
    update public.agent_profiles
      set wallet_balance = wallet_balance + v_withdrawal.amount
      where user_id = v_withdrawal.agent_id;
    insert into public.agent_wallet_ledger (agent_id, amount, entry_type, note, withdrawal_id)
      values (v_withdrawal.agent_id, v_withdrawal.amount, 'withdrawal_refund', 'Withdrawal rejected and returned to wallet', p_withdrawal_id);
  else
    raise exception 'Unknown withdrawal review action.';
  end if;
end;
$$;

revoke all on function public.enforce_two_tier_agents() from public, anon, authenticated;
revoke all on function public.activate_agent_membership(text) from public, anon, authenticated;
revoke all on function public.complete_agent_order(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.request_agent_withdrawal(uuid, numeric, text, text, text, boolean, numeric) from public, anon, authenticated;
revoke all on function public.review_agent_withdrawal(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.activate_agent_membership(text) to service_role;
grant execute on function public.complete_agent_order(uuid, uuid, text, text) to service_role;
grant execute on function public.request_agent_withdrawal(uuid, numeric, text, text, text, boolean, numeric) to service_role;
grant execute on function public.review_agent_withdrawal(uuid, text, text, text, text) to service_role;

-- ---- 10. Server-side access (service role) and row-level security -----------
-- The API runs with the service role, which bypasses RLS, and applies the same ownership rules in code.
-- The policies below protect any direct Supabase client access. A signed-in user sees only their own rows.
-- Tier 2 cannot see Tier 1 data. A Tier 1 agent sees downline totals through the API, not raw downline rows.
-- Platform admin access is granted when the Supabase JWT carries app_metadata.role = 'super_admin'.
create or replace function public.is_platform_admin()
returns boolean
language sql
stable
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'super_admin';
$$;

grant execute on function public.is_platform_admin() to authenticated;

do $$
begin
  -- Replace any earlier policies so this block can be re-run.
  drop policy if exists agent_profiles_self_read on public.agent_profiles;
  drop policy if exists agent_membership_payments_self_read on public.agent_membership_payments;
  drop policy if exists agent_bundle_prices_self_read on public.agent_bundle_prices;
  drop policy if exists agent_wholesale_prices_tier1_read on public.agent_wholesale_prices;
  drop policy if exists agent_orders_store_owner_read on public.agent_orders;
  drop policy if exists agent_wallet_ledger_owner_read on public.agent_wallet_ledger;
  drop policy if exists agent_withdrawals_owner_read on public.agent_withdrawals;
end
$$;

create policy agent_profiles_self_read on public.agent_profiles
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());
create policy agent_membership_payments_self_read on public.agent_membership_payments
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());
create policy agent_bundle_prices_self_read on public.agent_bundle_prices
  for select to authenticated
  using (agent_id = auth.uid() or public.is_platform_admin());
create policy agent_wholesale_prices_tier1_read on public.agent_wholesale_prices
  for select to authenticated
  using (tier1_agent_id = auth.uid() or public.is_platform_admin());
create policy agent_orders_store_owner_read on public.agent_orders
  for select to authenticated
  using (store_id = auth.uid() or public.is_platform_admin());
create policy agent_wallet_ledger_owner_read on public.agent_wallet_ledger
  for select to authenticated
  using (agent_id = auth.uid() or public.is_platform_admin());
create policy agent_withdrawals_owner_read on public.agent_withdrawals
  for select to authenticated
  using (agent_id = auth.uid() or public.is_platform_admin());

-- Read-only for signed-in users. Writes happen only through the service role.
grant select on public.agent_profiles, public.agent_membership_payments, public.agent_bundle_prices,
  public.agent_wholesale_prices, public.agent_orders, public.agent_wallet_ledger, public.agent_withdrawals
  to authenticated;
revoke all on public.agent_bundle_prices from anon;
revoke all on public.agent_wholesale_prices from anon;
revoke all on public.agent_withdrawals from anon;
grant all on public.agent_bundle_prices to service_role;
grant all on public.agent_wholesale_prices to service_role;
grant all on public.agent_withdrawals to service_role;

-- ---- 11. Reseller wallet top-ups --------------------------------------------
create table if not exists public.agent_wallet_topups (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agent_profiles(user_id) on delete cascade,
  paystack_reference text not null unique,
  amount numeric(12, 2) not null check (amount >= 10 and amount <= 5000),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed')),
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists agent_wallet_topups_agent_idx on public.agent_wallet_topups (agent_id, created_at desc);

alter table public.agent_wallet_ledger
  add column if not exists topup_id uuid references public.agent_wallet_topups(id);
alter table public.agent_wallet_ledger drop constraint if exists agent_wallet_ledger_entry_type_check;
alter table public.agent_wallet_ledger add constraint agent_wallet_ledger_entry_type_check
  check (entry_type in ('sale_profit', 'downline_commission', 'recruit_fee', 'recruitment_commission', 'wallet_topup', 'withdrawal', 'withdrawal_refund', 'adjustment'));
create unique index if not exists agent_wallet_ledger_topup_entry_idx
  on public.agent_wallet_ledger (topup_id) where topup_id is not null;

alter table public.agent_wallet_topups enable row level security;
revoke all on public.agent_wallet_topups from anon, authenticated;
grant all on public.agent_wallet_topups to service_role;
drop policy if exists agent_wallet_topups_owner_read on public.agent_wallet_topups;
create policy agent_wallet_topups_owner_read on public.agent_wallet_topups
  for select to authenticated using (agent_id = auth.uid() or public.is_platform_admin());
grant select on public.agent_wallet_topups to authenticated;

create or replace function public.credit_agent_wallet_topup(p_reference text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_topup public.agent_wallet_topups%rowtype;
  v_entry_id uuid;
begin
  select * into v_topup
  from public.agent_wallet_topups
  where paystack_reference = p_reference
  for update;
  if not found then raise exception 'Wallet top-up was not found.'; end if;

  update public.agent_wallet_topups
    set status = 'paid', paid_at = coalesce(paid_at, now())
    where id = v_topup.id;

  insert into public.agent_wallet_ledger (agent_id, topup_id, amount, entry_type, note)
    values (v_topup.agent_id, v_topup.id, v_topup.amount, 'wallet_topup', 'Wallet funds added through Paystack')
    on conflict (topup_id) where topup_id is not null do nothing
    returning id into v_entry_id;
  if v_entry_id is not null then
    update public.agent_profiles
      set wallet_balance = wallet_balance + v_topup.amount
      where user_id = v_topup.agent_id;
  end if;
  return v_topup.agent_id;
end;
$$;

revoke all on function public.credit_agent_wallet_topup(text) from public, anon, authenticated;
grant execute on function public.credit_agent_wallet_topup(text) to service_role;

-- ---- 12. Storage for storefront logos ---------------------------------------
-- Create a PUBLIC bucket named storefront-logos in Supabase Storage (or set AGENT_LOGO_BUCKET).
-- Only the server writes to it.
