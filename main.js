/**
 * FCAPT Global Shared Scripts Logic
 * Manages UI Custom Themes & Intercepts Unauthorized Routes
 */

document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    injectThemeButton();
    checkAuth();
});

// --- CUSTOM THEME INTERACTION ---
function initTheme() {
    const savedTheme = localStorage.getItem('fcapt_theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);
}

function toggleNightMode() {
    const html = document.documentElement;
    const currentTheme = html.getAttribute('data-theme');
    const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
    
    html.setAttribute('data-theme', newTheme);
    localStorage.setItem('fcapt_theme', newTheme);
}

function injectThemeButton() {
    // Avoid double inclusion if component exists natively inside structure
    if (document.querySelector('.theme-toggle')) return;
    const btn = document.createElement('button');
    btn.className = 'theme-toggle';
    btn.innerHTML = '🌓';
    btn.title = "Toggle Night Mode";
    btn.onclick = toggleNightMode;
    document.body.appendChild(btn);
}

// --- PRIVILEGE ROUTER SECURITY GUARD ---
function checkAuth() {
    const path = window.location.pathname;
    const userStorage = localStorage.getItem('fcapt_remember_me') === 'false'
        ? sessionStorage
        : localStorage;
    const user = JSON.parse(userStorage.getItem('fcapt_user'));

    // If active inside authentication terminal screen
    if (path.includes('index.html') || path === '/' || path.endsWith('/')) {
        if (user) redirectUser(user);
        return;
    }

    // If browsing structural data without session token attributes
    if (!user) {
        window.location.href = 'index.html';
    }
}

function redirectUser(user) {
    if (user.role === 'admin') window.location.href = 'admin_dashboard.html';
    else if (user.role === 'lecturer') window.location.href = 'lecturer_dashboard.html';
    else window.location.href = 'student_portal.html';
}

function logout() {
    localStorage.removeItem('fcapt_user');
    sessionStorage.removeItem('fcapt_user');
    window.location.href = 'index.html';
}
