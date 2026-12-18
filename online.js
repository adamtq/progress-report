'use strict';
// Online loader: sign-in, then loads the private app code, books and progress from Supabase.
// No book content or app code is stored in this public site. Everything else needs a login.
(function () {
  const CFG = window.STUDY_CFG;
  const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'study-auth' } });
  const BUCKET = 'study';
  const $ = s => document.querySelector(s);
  const show = id => { ['#login', '#loading', '#app'].forEach(x => { const el = $(x); if (el) el.hidden = (x !== id); }); };
  const qs = new URLSearchParams(location.search);
  const DEMO = qs.get('demo') === '1' || (qs.get('demo') !== '0' && sessionStorage.getItem('studyDemo') === '1');

  function setMsg(t) { const m = $('#loginmsg'); if (m) m.textContent = t || ''; }
  function loadingText(t) { const el = $('#loadingtext'); if (el) el.textContent = t; }

  async function signIn(ev) {
    ev.preventDefault();
    let u = $('#user').value.trim().toLowerCase();
    const p = $('#pass').value;
    if (!u || !p) { setMsg('Enter your username and password.'); return; }
    if (u === 'teacher') u = 'tutor';
    const email = u.includes('@') ? u : u + '@' + CFG.loginDomain;
    $('#signin').disabled = true; setMsg('Signing in...');
    const { error } = await sb.auth.signInWithPassword({ email, password: p });
    $('#signin').disabled = false;
    if (error) { setMsg(/invalid/i.test(error.message) ? 'That username or password is not right.' : 'Could not sign in: ' + error.message); return; }
    $('#pass').value = ''; setMsg('');
    start();
  }

  async function text(path) {
    const { data, error } = await sb.storage.from(BUCKET).download(path);
    if (error) throw new Error('Could not load ' + path + ': ' + error.message);
    return await data.text();
  }
  function runScript(code, name) { const s = document.createElement('script'); s.text = code + '\n//# sourceURL=' + name; document.body.appendChild(s); }
  function addStyle(css) { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }

  // Signed links for page images and the plan PDF. Re-used for up to 20 hours so the browser can cache the images.
  const SIGN_SECS = 24 * 3600, REUSE_MS = 20 * 3600 * 1000;
  async function signAll(paths, uid) {
    const ck = 'study-signed.' + uid;
    try { const c = JSON.parse(localStorage.getItem(ck) || 'null'); if (c && Date.now() - c.t < REUSE_MS && paths.every(p => c.m[p])) return c.m; } catch (e) {}
    const m = {};
    for (let i = 0; i < paths.length; i += 500) {
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(paths.slice(i, i + 500), SIGN_SECS);
      if (error) throw error;
      data.forEach(d => { if (d.signedUrl) m[d.path] = d.signedUrl; });
    }
    try { localStorage.setItem(ck, JSON.stringify({ t: Date.now(), m })); } catch (e) {}
    return m;
  }

  let started = false;
  async function start() {
    if (started) return; started = true;
    show('#loading');
    try {
      const { data: { user } } = await sb.auth.getUser();
      if (!user) { started = false; show('#login'); return; }
      loadingText('Checking your account...');
      const { data: prof, error: pe } = await sb.from('profiles').select('role, display_name').eq('id', user.id).maybeSingle();
      if (pe || !prof) throw new Error('This account has no access to the app.');
      const readOnly = prof.role !== 'student';
      loadingText('Loading the books...');
      const [content, plan, appjs, funjs, reportjs, appcss, funcss] = await Promise.all(
        ['data/content.js', 'data/plan.js', 'app/app.js', 'app/fun.js', 'app/report.js', 'app/app.css', 'app/fun.css'].map(text));
      addStyle(appcss); addStyle(funcss);
      runScript(content, 'content.js'); runScript(plan, 'plan.js');
      const paths = ['plan/study-plan.pdf'];
      window.CONTENT.books.forEach(b => { for (let p = 1; p <= b.pages; p++) paths.push('pages/' + b.id + '/p' + String(p).padStart(3, '0') + '.jpg'); });
      loadingText('Getting the pages ready...');
      const SIGNED = await signAll(paths, user.id);
      window.PAGE_URL = (book, p) => SIGNED['pages/' + book + '/p' + String(p).padStart(3, '0') + '.jpg'] || '';
      window.PLAN_PDF_URL = SIGNED['plan/study-plan.pdf'] || '#';
      let seedCache = null;
      const demoSeed = async () => seedCache || (seedCache = JSON.parse(await text('data/demo-seed.json')));
      window.ONLINE = {
        role: prof.role, readOnly, name: prof.display_name, demoSeed,
        async pull() {
          if (DEMO) { return localStorage.getItem(KEYNAME()) ? null : await demoSeed(); }
          let q = sb.from('progress').select('state, updated_at');
          q = readOnly ? q.order('updated_at', { ascending: false }).limit(1) : q.eq('student_id', user.id);
          const { data, error } = await q;
          if (error) throw error;
          return (data && data[0] && data[0].state) || {};
        },
        async push(S) {
          if (DEMO || readOnly) return true;
          const { data, error } = await sb.from('progress').select('state').eq('student_id', user.id).maybeSingle();
          if (error || !data) return false;
          const merged = window.merge(S, data.state || {});
          const { error: e2, count } = await sb.from('progress').update({ state: merged }, { count: 'exact' }).eq('student_id', user.id);
          return !e2 && count === 1;
        }
      };
      const KEYNAME = () => (DEMO ? 'study.demo.v1' : 'study.v1') + '.' + prof.role;
      if (readOnly) document.body.classList.add('ro');
      show('#app');
      runScript(appjs, 'app.js'); runScript(funjs, 'fun.js'); runScript(reportjs, 'report.js');
      afterLoad(readOnly);
    } catch (e) {
      started = false;
      show('#login'); setMsg(String(e.message || e));
    }
  }

  function afterLoad(readOnly) {
    const nav = $('#nav');
    nav.insertAdjacentHTML('beforeend', '<a href="#/report" data-r="report">Tutor report</a>');
    const top = document.querySelector('header.top');
    top.insertAdjacentHTML('beforeend', '<button class="btn signout" onclick="StudySignOut()">Sign out</button>');
    if (readOnly) {
      const b = document.createElement('div'); b.id = 'robar';
      b.innerHTML = '<b>Tutor view</b><span>Read-only. You can look at everything, but nothing you click here is saved or changes any work.</span>';
      top.parentNode.insertBefore(b, top.nextSibling);
    }
    const prev = route;
    route = function () {
      const first = (location.hash.replace(/^#\/?/, '') || 'today').split(/[/?]/)[0];
      if (first === 'report') {
        document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === 'report'));
        window.__REPORT_S = S;
        const html = window.buildReport().replace('<head>', '<head><base target="_blank">');
        $('#main').innerHTML = '<iframe id="reportframe" title="Tutor report" sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin" style="width:100%;border:0;min-height:80vh;background:#f4f5f7;border-radius:12px"></iframe>';
        const f = $('#reportframe'); f.onload = () => { try { f.style.height = (f.contentDocument.documentElement.scrollHeight + 20) + 'px'; } catch (e) {} };
        f.srcdoc = html; window.scrollTo(0, 0); return;
      }
      if (readOnly && first === 'parent') {
        document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === 'parent'));
        $('#main').innerHTML = '<h1>Parent area</h1><div class="card"><p>The parent area is only available on the student login. The tutor view is read-only.</p></div>'; return;
      }
      return prev.apply(this, arguments);
    };
    route();
    // Pick up work done on another device when the app comes back into view.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const first = (location.hash.replace(/^#\/?/, '') || 'today').split(/[/?]/)[0];
      pullRemote().then(() => { if (['today', 'progress', 'teacher', 'report', 'badges', 'rewards'].includes(first)) route(); });
    });
  }

  window.StudySignOut = async function () {
    if (!confirm('Sign out of the app on this device?')) return;
    try { await sb.auth.signOut(); } catch (e) {}
    Object.keys(localStorage).filter(k => k.startsWith('study-signed.')).forEach(k => localStorage.removeItem(k));
    location.href = location.pathname;
  };

  document.addEventListener('DOMContentLoaded', async () => {
    $('#loginform').addEventListener('submit', signIn);
    const { data: { session } } = await sb.auth.getSession();
    if (session) start(); else show('#login');
  });
})();
