-- Gindi Studio app: one company only (Gindi Studio).
--
-- Run once in Supabase > SQL Editor (project pfnazuoobcjgabwngegl). It replaces
-- only the create_company action and changes no data, so it is safe to run more
-- than once. Do NOT re-run supabase/schema.sql for this: that deletes all app data.
--
-- After it: while no company exists, the first person can still create one (the
-- first setup); once one exists, nobody can create another, whatever they send
-- to Supabase directly. New people sign up, join with the company's code, and
-- wait as "pending" until the manager gives them a role, as before.

create or replace function public.create_company(company_name text, full_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select company_id from profiles where id = auth.uid()) is not null then
    raise exception 'already in a company';
  end if;
  -- One at a time, so two first sign-ups cannot both create a company.
  lock table companies in share row exclusive mode;
  if exists (select 1 from companies) then
    raise exception 'company creation is closed';
  end if;
  insert into companies (name) values (trim(company_name)) returning id into c;
  update profiles set company_id = c, role = 'manager',
    full_name = coalesce(nullif(trim(create_company.full_name), ''), profiles.full_name)
  where id = auth.uid();
  insert into accounts (company_id, name, type) values
    (c, 'البنك', 'bank'), (c, 'الخزنة النقدية', 'cash'), (c, 'إنستاباي / فودافون كاش', 'wallet');
  return c;
end $$;

-- To see which companies exist (there should be one: Gindi Studio):
--   select id, name, join_code, created_at from companies order by created_at;
