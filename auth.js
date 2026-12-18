const FCAPT_REMEMBER_KEY = 'fcapt_remember_me';

window.fcaptSetRememberMe = (remember) => {
    localStorage.setItem(FCAPT_REMEMBER_KEY, String(remember));
};

window.fcaptCreateSupabaseClient = (url, key) => {
    if (!window.supabase) throw new Error('Supabase client library is not available.');

    const storage = localStorage.getItem(FCAPT_REMEMBER_KEY) === 'false'
        ? window.sessionStorage
        : window.localStorage;
    return window.supabase.createClient(url, key, {
        auth: {
            storage,
            persistSession: true
        }
    });
};

window.fcaptGetStoredUser = () => {
    const storage = localStorage.getItem(FCAPT_REMEMBER_KEY) === 'false'
        ? window.sessionStorage
        : window.localStorage;
    const user = storage.getItem('fcapt_user');
    return user ? JSON.parse(user) : null;
};

window.fcaptSetStoredUser = (user) => {
    const remember = localStorage.getItem(FCAPT_REMEMBER_KEY) !== 'false';
    const storage = remember ? window.localStorage : window.sessionStorage;
    const otherStorage = remember ? window.sessionStorage : window.localStorage;
    storage.setItem('fcapt_user', JSON.stringify(user));
    otherStorage.removeItem('fcapt_user');
};

window.fcaptClearStoredUser = () => {
    localStorage.removeItem('fcapt_user');
    sessionStorage.removeItem('fcapt_user');
};

window.fcaptAuthEmailForRegNum = async (regNum) => {
    const normalized = String(regNum).trim().toUpperCase();
    const bytes = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const localPart = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return `user-${localPart}@login.fcapt.invalid`;
};

window.fcaptGetProfile = async (client) => {
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (sessionError) return { profile: null, error: sessionError };
    if (!session) return { profile: null, error: null };

    const columns = 'id, full_name, reg_num, role, program, student_class, is_suspended';
    let { data: profile, error } = await client
        .from('profiles')
        .select(columns)
        .eq('auth_user_id', session.user.id)
        .maybeSingle();

    if (!error && !profile) {
        const fallback = await client
            .from('profiles')
            .select(columns)
            .eq('id', session.user.id)
            .maybeSingle();
        profile = fallback.data;
        error = fallback.error;
    }

    return { profile, error };
};