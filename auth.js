window.fcaptAuthStorage = {
    getItem(key) {
        const storage = localStorage.getItem('fcapt_auth_storage') === 'local' ? localStorage : sessionStorage;
        return storage.getItem(key);
    },
    setItem(key, value) {
        const remember = document.getElementById('remember-me')?.checked
            ?? localStorage.getItem('fcapt_auth_storage') === 'local';
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
        localStorage.removeItem('fcapt_auth_storage');
        sessionStorage.removeItem('fcapt_auth_storage');
        const storage = remember ? localStorage : sessionStorage;
        storage.setItem('fcapt_auth_storage', remember ? 'local' : 'session');
        storage.setItem(key, value);
    },
    removeItem(key) {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
        localStorage.removeItem('fcapt_auth_storage');
        sessionStorage.removeItem('fcapt_auth_storage');
    }
};

window.fcaptAuthEmailForRegNum = async (regNum) => {
    const bytes = new TextEncoder().encode(String(regNum).trim());
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const localPart = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return `user-${localPart}@login.fcapt.invalid`;
};

window.fcaptGetProfile = async (client) => {
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (sessionError) return { profile: null, error: sessionError };
    if (!session) return { profile: null, error: null, session: null };

    const { data: profile, error } = await client
        .from('profiles')
        .select('id, auth_user_id, full_name, reg_num, role, program, student_class, is_suspended')
        .eq('auth_user_id', session.user.id)
        .maybeSingle();
    return { profile, error, session };
};

window.fcaptRequireProfile = async (client, allowedRoles) => {
    const { profile, error } = await window.fcaptGetProfile(client);
    if (error) {
        alert(`Could not load your profile: ${error.message}`);
        return null;
    }

    if (!profile) {
        await client.auth.signOut();
        alert('No profile is linked to this account. Contact an administrator.');
        window.location.href = 'index.html';
        return null;
    }
    if (profile.is_suspended || (allowedRoles && !allowedRoles.includes(profile.role))) {
        await client.auth.signOut();
        alert(profile.is_suspended
            ? 'Your account has been suspended.'
            : 'You do not have permission to access this page.');
        window.location.href = 'index.html';
        return null;
    }

    return profile;
};

window.fcaptSignOut = async (client) => {
    const { error } = await client.auth.signOut();
    if (error) {
        alert(`Could not sign out: ${error.message}`);
        return;
    }
    window.location.href = 'index.html';
};
