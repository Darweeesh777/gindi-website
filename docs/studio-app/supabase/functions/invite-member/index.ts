// Gindi Studio app: the manager adds a member (client, site engineer or office),
// and Supabase emails them a link to set their password. Public sign-up is off, so
// this is the only way in.
//
// Deploy: Supabase > Edge Functions > invite-member. Supabase provides
// SUPABASE_URL and the project's secret key itself; the key stays inside this
// function and never reaches the app.
//
// POST, signed in as the company's manager:
//   { action: 'invite', email, full_name, role: 'client'|'site'|'office', project_ids: [uuid] }
//   { action: 'resend', member: uuid }   (a new invitation, or a password link once they have joined)
import { createClient } from 'npm:@supabase/supabase-js@2';

// The project's secret key, as Supabase provides it to functions: the older
// SUPABASE_SERVICE_ROLE_KEY, or the newer SUPABASE_SECRET_KEYS ({"default": "sb_secret_…"}).
function secretKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    return keys.default || Object.values(keys)[0] || '';
  } catch {
    return '';
  }
}

// The app's addresses: where the emailed link may return to.
const APPS: Record<string, string> = {
  'https://gindi-studio.com': 'https://gindi-studio.com/app/',
  'https://mustafaelgindi8-png.github.io': 'https://mustafaelgindi8-png.github.io/Gindi-Website/app/',
};
const DEFAULT_APP = 'https://gindi-studio.com/app/';
const ROLES = ['client', 'site', 'office'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reply(origin: string | null, status: number, body: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Vary: 'Origin' };
  if (origin && APPS[origin]) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Headers'] = 'authorization, x-client-info, apikey, content-type';
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  }
  return new Response(body === null ? null : JSON.stringify(body), { status, headers });
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return reply(origin, 204, null);
  if (req.method !== 'POST') return reply(origin, 405, { error: 'method' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const key = secretKey();
  if (!url || !key) {
    console.error('config: no SUPABASE_URL or secret key in the function environment');
    return reply(origin, 503, { error: 'config' });
  }
  const admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Who is asking: the signed-in user behind the request's token, and only the manager.
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: who } = await admin.auth.getUser(token);
  if (!who?.user) return reply(origin, 401, { error: 'signin' });
  const { data: me } = await admin.from('profiles').select('company_id, role').eq('id', who.user.id).maybeSingle();
  if (!me || me.role !== 'manager' || !me.company_id) return reply(origin, 403, { error: 'manager only' });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(origin, 400, { error: 'invalid' });
  }
  const redirectTo = (origin && APPS[origin]) || DEFAULT_APP;

  if (body.action === 'invite') {
    const email = String(body.email || '').trim().toLowerCase();
    const fullName = String(body.full_name || '').trim().slice(0, 80);
    const role = String(body.role || '');
    const projectIds = Array.isArray(body.project_ids) ? body.project_ids.map(String) : [];
    if (!EMAIL.test(email) || email.length > 254) return reply(origin, 422, { error: 'email' });
    if (!fullName) return reply(origin, 422, { error: 'name' });
    if (!ROLES.includes(role)) return reply(origin, 422, { error: 'role' });
    if (projectIds.some((p) => !UUID.test(p))) return reply(origin, 422, { error: 'projects' });
    if (role === 'client' && !projectIds.length) return reply(origin, 422, { error: 'client needs a project' });
    if (projectIds.length) {
      const { count } = await admin.from('projects').select('id', { count: 'exact', head: true })
        .eq('company_id', me.company_id).in('id', projectIds);
      if (count !== new Set(projectIds).size) return reply(origin, 422, { error: 'projects' });
    }

    const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
      redirectTo,
    });
    if (error) {
      if (/already|registered|exists/i.test(error.message)) return reply(origin, 409, { error: 'exists' });
      console.error('invite: not sent', error.message);
      return reply(origin, 502, { error: 'email', detail: error.message });
    }
    const uid = invited.user.id;
    // The sign-up trigger made their profile; put them in the company with their role and projects.
    const { error: pe } = await admin.from('profiles')
      .update({ company_id: me.company_id, role, full_name: fullName })
      .eq('id', uid).is('company_id', null);
    const { error: me2 } = projectIds.length
      ? await admin.from('project_members').insert(projectIds.map((p) => ({ project_id: p, user_id: uid })))
      : { error: null };
    if (pe || me2) {
      console.error('invite: not linked', pe?.message || me2?.message);
      await admin.auth.admin.deleteUser(uid); // nothing half-made is left behind
      return reply(origin, 500, { error: 'link' });
    }
    return reply(origin, 200, { ok: true, user_id: uid });
  }

  if (body.action === 'resend') {
    const member = String(body.member || '');
    if (!UUID.test(member)) return reply(origin, 422, { error: 'member' });
    const { data: prof } = await admin.from('profiles').select('id').eq('id', member).eq('company_id', me.company_id).maybeSingle();
    if (!prof) return reply(origin, 404, { error: 'member' });
    const { data: found } = await admin.auth.admin.getUserById(member);
    const user = found?.user;
    if (!user?.email) return reply(origin, 404, { error: 'member' });
    // Invitation not opened yet: send it again (Supabase refuses a second invitation
    // once the address is confirmed). Opened: a link to set a new password.
    const { error } = user.email_confirmed_at
      ? await admin.auth.resetPasswordForEmail(user.email, { redirectTo })
      : await admin.auth.admin.inviteUserByEmail(user.email, { redirectTo });
    if (error) {
      console.error('resend: not sent', error.message);
      return reply(origin, 502, { error: 'email', detail: error.message });
    }
    return reply(origin, 200, { ok: true });
  }

  return reply(origin, 400, { error: 'action' });
});
