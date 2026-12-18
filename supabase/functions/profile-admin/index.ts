import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-admin-bootstrap-secret, x-profile-migration-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL");
if (!supabaseUrl) throw new Error("Missing SUPABASE_URL");

const serviceRoleKey =
  Deno.env.get("PROFILE_ADMIN_SERVICE_ROLE_KEY") ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!serviceRoleKey) throw new Error("Missing PROFILE_ADMIN_SERVICE_ROLE_KEY or SUPABASE_SERVICE_ROLE_KEY");
const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type LegacyProfile = {
  id: string;
  reg_num: string | null;
  password: string | null;
  auth_user_id: string | null;
};

type MigratedAuthUser = {
  id: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
};

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function authEmailForRegNum(regNum: string) {
  const bytes = new TextEncoder().encode(regNum.trim());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const localPart = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  return `user-${localPart}@login.fcapt.invalid`;
}

async function requireAdmin(request: Request) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;

  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return null;

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("id, role")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (profileError || profile?.role !== "admin") return null;

  return profile;
}

async function listMigratedAuthUsers() {
  const usersByEmail = new Map<string, MigratedAuthUser>();
  for (let page = 1; ; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const user of data.users) {
      if (user.email && user.app_metadata?.profile_migration === true) {
        usersByEmail.set(user.email, user);
      }
    }
    if (data.users.length < 1000) return usersByEmail;
  }
}

async function migrateExistingProfiles() {
  const authUsersByEmail = await listMigratedAuthUsers();
  const profiles: LegacyProfile[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabaseAdmin
      .from("profiles")
      .select("id, reg_num, password, auth_user_id")
      .order("id")
      .range(offset, offset + 999);
    if (error) throw error;
    profiles.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  const migrated: string[] = [];
  const failures: Array<{ reg_num: string | null; error: string }> = [];
  for (const profile of profiles || []) {
    if (profile.auth_user_id) continue;
    try {
      if (!profile.reg_num || typeof profile.password !== "string" || !profile.password) {
        throw new Error("Missing registration number or password");
      }

      const email = await authEmailForRegNum(profile.reg_num);
      let authUser = authUsersByEmail.get(email) || null;
      if (!authUser) {
        const { data, error: createError } = await supabaseAdmin.auth.admin.createUser({
          email,
          password: profile.password,
          email_confirm: true,
          user_metadata: { reg_num: profile.reg_num },
          app_metadata: { profile_migration: true },
        });
        if (createError) throw createError;
        authUser = data.user;
        authUsersByEmail.set(email, authUser);
      }

      const { error: linkError } = await supabaseAdmin
        .from("profiles")
        .update({ auth_user_id: authUser.id })
        .eq("id", profile.id);
      if (linkError) throw linkError;
      migrated.push(profile.reg_num);
    } catch (migrationError) {
      failures.push({
        reg_num: profile.reg_num || null,
        error: migrationError instanceof Error ? migrationError.message : "Migration failed",
      });
    }
  }

  return { migrated, failures };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Request body must be valid JSON" }, 400);
  }

  const action = body.action;
  if (action === "bootstrap-admin") {
    const bootstrapSecret = Deno.env.get("ADMIN_BOOTSTRAP_SECRET");
    if (!bootstrapSecret || request.headers.get("x-admin-bootstrap-secret") !== bootstrapSecret) {
      return respond({ error: "Invalid bootstrap authorization" }, 401);
    }

    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || password.length < 8) {
      return respond({ error: "Provide a username and a password of at least 8 characters." }, 400);
    }

    const { data: existingProfiles, error: existingProfileError } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("reg_num", username)
      .limit(1);
    if (existingProfileError) return respond({ error: existingProfileError.message }, 500);
    if (existingProfiles?.length) {
      return respond({ error: "A profile with that username already exists." }, 409);
    }

    const email = await authEmailForRegNum(username);
    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { reg_num: username },
      app_metadata: { bootstrap_admin: true },
    });
    if (createError) return respond({ error: createError.message }, 400);

    const { error: profileError } = await supabaseAdmin.from("profiles").insert({
      auth_user_id: created.user.id,
      full_name: username,
      reg_num: username,
      role: "admin",
      is_suspended: false,
    });
    if (profileError) {
      const { error: rollbackError } = await supabaseAdmin.auth.admin.deleteUser(created.user.id);
      return respond({
        error: profileError.message,
        rollbackError: rollbackError?.message,
      }, 400);
    }
    return respond({ success: true });
  }

  if (action === "migrate") {
    const migrationSecret = Deno.env.get("PROFILE_MIGRATION_SECRET");
    if (!migrationSecret || request.headers.get("x-profile-migration-secret") !== migrationSecret) {
      return respond({ error: "Invalid migration authorization" }, 401);
    }
    try {
      return respond(await migrateExistingProfiles());
    } catch (error) {
      return respond({ error: error instanceof Error ? error.message : "Migration failed" }, 500);
    }
  }

  const admin = await requireAdmin(request);
  if (!admin) return respond({ error: "An authenticated administrator is required" }, 403);

  if (action === "create") {
    const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
    const regNum = typeof body.reg_num === "string" ? body.reg_num.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const role = body.role;
    if (!fullName || !regNum || password.length < 6 || (role !== "student" && role !== "lecturer")) {
      return respond({ error: "Provide a name, registration number, password of at least 6 characters, and a valid role." }, 400);
    }

    const email = await authEmailForRegNum(regNum);
    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { reg_num: regNum },
    });
    if (createError) return respond({ error: createError.message }, 400);

    const { error: profileError } = await supabaseAdmin.from("profiles").insert({
      auth_user_id: created.user.id,
      full_name: fullName,
      reg_num: regNum,
      role,
      program: role === "student" ? body.program : null,
      student_class: role === "student" ? body.student_class : null,
      is_suspended: false,
    });
    if (profileError) {
      const { error: rollbackError } = await supabaseAdmin.auth.admin.deleteUser(created.user.id);
      return respond({
        error: profileError.message,
        rollbackError: rollbackError?.message,
      }, 400);
    }
    return respond({ success: true });
  }

  const profileId = typeof body.profileId === "string" ? body.profileId : "";
  if (!profileId) return respond({ error: "A profile ID is required" }, 400);

  const { data: profile, error: lookupError } = await supabaseAdmin
    .from("profiles")
    .select("id, role, auth_user_id")
    .eq("id", profileId)
    .maybeSingle();
  if (lookupError) return respond({ error: lookupError.message }, 500);
  if (!profile) return respond({ error: "Profile not found" }, 404);
  if (profile.role === "admin" || profile.id === admin.id) {
    return respond({ error: "Admin profiles cannot be suspended or deleted" }, 403);
  }

  if (action === "suspend") {
    if (typeof body.suspended !== "boolean") {
      return respond({ error: "A boolean suspended value is required" }, 400);
    }
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ is_suspended: body.suspended })
      .eq("id", profileId);
    return error ? respond({ error: error.message }, 400) : respond({ success: true });
  }

  if (action === "delete") {
    if (profile.auth_user_id) {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(profile.auth_user_id);
      if (error) return respond({ error: error.message }, 400);
    } else {
      const { error } = await supabaseAdmin.from("profiles").delete().eq("id", profileId);
      if (error) return respond({ error: error.message }, 400);
    }
    return respond({ success: true });
  }

  return respond({ error: "Unknown action" }, 400);
});
