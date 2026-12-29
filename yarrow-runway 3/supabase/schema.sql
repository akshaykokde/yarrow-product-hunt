-- Yarrow waitlist for Supabase. Run once: Supabase dashboard > SQL Editor > New query > paste > Run.
create table if not exists public.waitlist (
  id           bigserial primary key,
  email        text not null unique,
  name         text, company text, role text, company_size text, intl_hires text, ats text, note text, source text,
  created_at   timestamptz not null default now()
);

-- Lock the table: no public access at all. Only the server (secret key) can use the functions below.
alter table public.waitlist enable row level security;

create or replace function public.join_waitlist(
  p_email text, p_name text, p_company text, p_role text, p_size text, p_hires text, p_ats text, p_note text, p_source text)
returns json language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_already boolean := false;
begin
  select id into v_id from waitlist where email = lower(p_email);
  if v_id is null then
    insert into waitlist (email, name, company, role, company_size, intl_hires, ats, note, source)
    values (lower(p_email), p_name, p_company, p_role, p_size, p_hires, p_ats, p_note, p_source)
    on conflict (email) do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from waitlist where email = lower(p_email);
      v_already := true;
    end if;
  else
    v_already := true;
  end if;
  return json_build_object('ok', true, 'already', v_already, 'position', (select count(*) from waitlist where id <= v_id));
end $$;

create or replace function public.waitlist_count()
returns bigint language sql security definer set search_path = public as $$ select count(*) from waitlist $$;

revoke all on function public.join_waitlist(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.waitlist_count() from public, anon, authenticated;
grant execute on function public.join_waitlist(text, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.waitlist_count() to service_role;
