window.fcaptAuthEmailForRegNum = async (regNum) => {
    const bytes = new TextEncoder().encode(String(regNum).trim());
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const localPart = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return `user-${localPart}@login.fcapt.invalid`;
};

window.fcaptGetProfile = async (client) => {
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (sessionError) return { profile: null, error: sessionError };
    if (!session) return { profile: null, error: null };

    const { data: profile, error } = await client
        .from('profiles')
        .select('id, auth_user_id, full_name, reg_num, role, program, student_class, is_suspended')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();
    return { profile, error };
};
