/* 每日两站 · 前端（纯静态，数据全部走 Supabase RLS 鉴权） */
(function () {
  'use strict';
  var cfg = window.DAILY_TWO_CONFIG || {};
  var siteName = cfg.siteName || '每日两站';
  document.getElementById('site-title').textContent = siteName;
  document.getElementById('login-title').textContent = siteName;
  document.title = siteName;

  var sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'daily-two-auth'
    }
  });

  var loginView = document.getElementById('login-view');
  var appView = document.getElementById('app-view');
  var emailForm = document.getElementById('email-form');
  var codeForm = document.getElementById('code-form');
  var emailInput = document.getElementById('email-input');
  var codeInput = document.getElementById('code-input');
  var loginMsg = document.getElementById('login-msg');
  var checkingEl = document.getElementById('session-checking');
  var sendBtn = document.getElementById('send-code-btn');
  var verifyBtn = document.getElementById('verify-btn');
  var resendBtn = document.getElementById('resend-btn');

  if (cfg.ownerEmail) emailInput.value = cfg.ownerEmail;

  var currentEmail = '';
  var resendTimer = null;
  var sendCooldownTimer = null;
  var items = [];
  var notesMap = new Map();   // item_id -> { body, updated_at }
  var noteStates = new Map(); // item_id -> note state
  var activeTag = '';
  var searchQuery = '';
  var loadingData = false;
  var appBooted = false;

  function todayShanghai() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    try {
      var parts = new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(new Date(iso));
      var m = {};
      parts.forEach(function (p) { m[p.type] = p.value; });
      return m.year + '-' + m.month + '-' + m.day + ' ' + m.hour + ':' + m.minute;
    } catch (e) { return String(iso).slice(0, 16).replace('T', ' '); }
  }

  function setMsg(text, ok) {
    loginMsg.textContent = text || '';
    loginMsg.classList.toggle('ok', !!ok);
  }

  function startResendCountdown(sec) {
    clearInterval(resendTimer);
    var left = sec;
    resendBtn.disabled = true;
    resendBtn.textContent = left + ' 秒后重发';
    resendTimer = setInterval(function () {
      left -= 1;
      if (left <= 0) {
        clearInterval(resendTimer);
        resendBtn.disabled = false;
        resendBtn.textContent = '重新发送';
      } else {
        resendBtn.textContent = left + ' 秒后重发';
      }
    }, 1000);
  }

  function startSendCooldown(sec) {
    clearInterval(sendCooldownTimer);
    var left = Math.max(1, sec);
    sendBtn.disabled = true;
    sendBtn.textContent = left + ' 秒后重发';
    sendCooldownTimer = setInterval(function () {
      left -= 1;
      if (left <= 0) {
        clearInterval(sendCooldownTimer);
        sendCooldownTimer = null;
        sendBtn.disabled = false;
        sendBtn.textContent = '获取 6 位验证码';
      } else {
        sendBtn.textContent = left + ' 秒后重发';
      }
    }, 1000);
  }

  async function sendCode(email) {
    if (sendCooldownTimer) return;
    sendBtn.disabled = true;
    setMsg('');
    var cooling = false;
    try {
      var res = await sb.auth.signInWithOtp({
        email: email,
        options: { shouldCreateUser: false }
      });
      if (res.error) throw res.error;
      currentEmail = email;
      document.getElementById('sent-email-label').textContent = email;
      emailForm.hidden = true;
      codeForm.hidden = false;
      codeInput.value = '';
      setTimeout(function () { codeInput.focus(); }, 80);
      setMsg('验证码已发送，请查收邮件（10 分钟内有效）', true);
      startResendCountdown(60);
    } catch (e) {
      var m = (e && e.message) || String(e);
      if (/signups not allowed|User not found|not allowed/i.test(m)) {
        m = '该邮箱未在本站开通登录权限';
      } else if (/security purposes.*after (\d+) seconds/i.test(m) || /rate limit|too many|security purposes/i.test(m)) {
        var match = m.match(/after (\d+) seconds/i);
        var secs = match ? Math.max(5, parseInt(match[1], 10)) : 60;
        m = '同一邮箱发信间隔为 1 分钟，请等倒计时结束再点（邮箱里最近 10 分钟内刚收到、还没用过的验证码也可以直接输入登录）';
        cooling = true;
        startSendCooldown(secs);
        startResendCountdown(secs);
      } else if (/over_request_rate_limit|request rate/i.test(m)) {
        m = '请求太频繁了，请稍候 1 分钟再试';
        cooling = true;
        startSendCooldown(60);
      }
      setMsg('发送失败：' + m, false);
    } finally {
      if (!cooling) sendBtn.disabled = false;
    }
  }

  emailForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var email = emailInput.value.trim();
    if (email) sendCode(email);
  });

  codeForm.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var code = codeInput.value.replace(/\D/g, '');
    if (code.length !== 6) { setMsg('请输入 6 位数字验证码'); return; }
    verifyBtn.disabled = true;
    setMsg('');
    try {
      var res = await sb.auth.verifyOtp({ email: currentEmail, token: code, type: 'magiclink' });
      if (res.error) throw res.error;
      setMsg('登录成功', true);
      if (res.data && res.data.session) await enterApp();
    } catch (e) {
      setMsg('验证失败：' + ((e && e.message) || '验证码错误或已过期，请重新获取'), false);
    } finally {
      verifyBtn.disabled = false;
    }
  });

  document.getElementById('back-email-btn').addEventListener('click', function () {
    codeForm.hidden = true;
    emailForm.hidden = false;
    setMsg('');
  });
  resendBtn.addEventListener('click', function () {
    if (currentEmail) sendCode(currentEmail);
  });
  codeInput.addEventListener('input', function () {
    codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
  });

  function clearAppDom() {
    document.getElementById('today-grid').innerHTML = '';
    document.getElementById('history-list').innerHTML = '';
    document.getElementById('tag-filters').innerHTML = '';
    document.getElementById('run-fail-banner').hidden = true;
    notesMap.clear();
    noteStates.clear();
    items = [];
    appBooted = false;
  }

  function showLoginOnly() {
    clearAppDom();
    appView.hidden = true;
    loginView.hidden = false;
    checkingEl.textContent = '';
  }

  async function enterApp() {
    var s = await sb.auth.getSession();
    if (!s.data || !s.data.session) { showLoginOnly(); return; }
    var user = s.data.session.user;
    loginView.hidden = true;
    appView.hidden = false;
    document.getElementById('user-line').textContent = '已登录：' + (user.email || '') + '（30 天免登录）';
    var dStr = todayShanghai();
    document.getElementById('topbar-date').textContent = dStr + ' · Asia/Shanghai';
    if (!appBooted) {
      appBooted = true;
      await loadData();
    }
  }

  document.getElementById('logout-btn').addEventListener('click', async function () {
    await sb.auth.signOut();
    showLoginOnly();
  });
  document.getElementById('refresh-btn').addEventListener('click', function () { loadData(); });
  document.getElementById('search-input').addEventListener('input', function (e) {
    searchQuery = e.target.value.trim().toLowerCase();
    renderHistory();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && appView && !appView.hidden) loadData();
  });

  async function loadData() {
    if (loadingData) return;
    loadingData = true;
    try {
      var today = todayShanghai();
      var results = await Promise.all([
        sb.from('items').select('*').order('date', { ascending: false }).limit(1000),
        sb.from('notes').select('item_id, body, updated_at').limit(10000),
        sb.from('run_log').select('date, status, picked, reason').eq('date', today).limit(1)
      ]);
      if (results.some(function (r) { return r.error; })) {
        throw (results.find(function (r) { return r.error; }) || {}).error;
      }
      items = results[0].data || [];
      notesMap = new Map((results[1].data || []).map(function (n) { return [n.item_id, n]; }));
      noteStates.forEach(function (st) {
        // 若本地有未保存修改则保留，其余用数据库值同步
        if (!st.dirty) {
          var n = notesMap.get(st.itemId);
          st.body = n ? n.body : '';
          st.savedBody = st.body;
          st.lastUpdatedAt = n ? n.updated_at : null;
        }
      });
      renderFailBanner(results[2].data || []);
      renderToday(today);
      renderTagFilters();
      renderHistory();
    } catch (e) {
      console.error(e);
      document.getElementById('today-status-note').textContent = '加载失败：' + ((e && e.message) || '网络错误') + '，点右上角「刷新」重试';
    } finally {
      loadingData = false;
    }
  }

  function renderFailBanner(logs) {
    var banner = document.getElementById('run-fail-banner');
    var fail = (logs || []).find(function (r) { return r.status === 'failed'; });
    if (fail) {
      banner.hidden = false;
      banner.innerHTML = '';
      var strong = document.createElement('strong');
      strong.textContent = '今日内容生成失败';
      var reason = document.createElement('div');
      reason.className = 'fail-reason';
      reason.textContent = '原因：' + (fail.reason || '未提供') + '（系统会次日重试，也可让主人手动运行）';
      banner.appendChild(strong);
      banner.appendChild(reason);
    } else {
      banner.hidden = true;
      banner.innerHTML = '';
    }
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function renderToday(today) {
    var grid = document.getElementById('today-grid');
    grid.innerHTML = '';
    var tItems = items.filter(function (i) { return i.date === today; });
    var bItem = tItems.find(function (i) { return i.lane === 'beautiful'; });
    var fItem = tItems.find(function (i) { return i.lane === 'fun'; });

    if (bItem) grid.appendChild(buildCard(bItem));
    else grid.appendChild(buildEmptyLane('beautiful', '「好看」'));
    if (fItem) grid.appendChild(buildCard(fItem));
    else grid.appendChild(buildEmptyLane('fun', '「有趣」'));

    document.getElementById('today-status-note').textContent =
      (bItem || fItem) ? ('共 ' + tItems.length + '/2 条已就位') : '今日内容尚未生成（默认每天 08:00 自动更新）';
  }

  function buildEmptyLane(lane, label) {
    var box = el('div', 'empty-lane ' + (lane === 'beautiful' ? 'card-beautiful' : 'card-fun'));
    var b = el('strong', null, label + ' 暂未就位');
    var p = el('span', null, '若顶部出现失败横幅，说明今日生成遇到异常；也可稍后点「刷新」。');
    box.appendChild(b);
    box.appendChild(p);
    return box;
  }

  function buildCard(item) {
    var card = el('article', 'card ' + (item.lane === 'beautiful' ? 'card-beautiful' : 'card-fun'));
    var top = el('div', 'card-top');
    var badges = el('div', 'badges');
    badges.appendChild(el('span', 'badge-lane ' + (item.lane === 'beautiful' ? 'badge-beautiful' : 'badge-fun'),
      item.lane === 'beautiful' ? '好看' : '有趣'));
    if (item.is_dead) badges.appendChild(el('span', 'badge-dead', '已失效'));
    top.appendChild(badges);
    top.appendChild(el('span', 'card-date', item.date));

    var title = el('h3', 'card-title', item.title);
    var domain = el('div', 'card-domain', item.domain + ' · 来源 ' + (item.source || '—'));
    var hl = el('p', 'highlight', item.highlight);
    var techRow = el('div', 'meta-row');
    techRow.appendChild(el('span', 'tech-chip', item.tech || '—'));

    var tagsRow = el('div', 'tags-row');
    (item.tags || []).forEach(function (t) {
      var pill = el('span', 'tag-pill', '# ' + t);
      tagsRow.appendChild(pill);
    });

    var actions = el('div', 'card-actions');
    var open = document.createElement('a');
    open.className = 'btn-open';
    open.href = item.url;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.setAttribute('referrerpolicy', 'no-referrer');
    open.textContent = '打开原站 ↗';
    actions.appendChild(open);

    card.appendChild(top);
    card.appendChild(title);
    card.appendChild(domain);
    card.appendChild(hl);
    card.appendChild(techRow);
    if ((item.tags || []).length) card.appendChild(tagsRow);
    card.appendChild(actions);
    card.appendChild(buildNoteBox(item));
    return card;
  }

  function getNoteState(item) {
    var st = noteStates.get(item.id);
    var saved = notesMap.get(item.id);
    if (!st) {
      st = {
        itemId: item.id,
        body: saved ? saved.body : '',
        savedBody: saved ? saved.body : '',
        lastUpdatedAt: saved ? saved.updated_at : null,
        dirty: false,
        saving: false,
        pending: false,
        timer: null,
        statusEl: null
      };
      noteStates.set(item.id, st);
    }
    return st;
  }

  function buildNoteBox(item) {
    var st = getNoteState(item);
    var box = el('div', 'note-box');
    var row = el('div', 'note-label-row');
    row.appendChild(el('span', 'note-label', '我的笔记'));
    var status = el('span', 'note-status');
    updateNoteStatusEl(st, status);
    st.statusEl = status;
    row.appendChild(status);

    var ta = document.createElement('textarea');
    ta.className = 'note-input';
    ta.placeholder = '记下灵感、可抄的点子或想复刻的细节…';
    ta.value = st.body;

    ta.addEventListener('input', function () {
      st.body = ta.value;
      st.dirty = (st.body !== st.savedBody);
      st.statusEl = status;
      updateNoteStatusEl(st, status);
      clearTimeout(st.timer);
      st.timer = setTimeout(function () { saveNote(st); }, 4000);
    });
    ta.addEventListener('blur', function () {
      clearTimeout(st.timer);
      st.statusEl = status;
      if (st.dirty) saveNote(st);
      else updateNoteStatusEl(st, status);
    });
    ta.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault();
        clearTimeout(st.timer);
        st.statusEl = status;
        saveNote(st);
      }
    });

    box.appendChild(row);
    box.appendChild(ta);
    return box;
  }

  function updateNoteStatusEl(st, elStatus) {
    var e = elStatus || st.statusEl;
    if (!e) return;
    e.classList.remove('error', 'saving');
    e.onclick = null;
    if (st.saving) { e.textContent = '保存中…'; e.classList.add('saving'); return; }
    if (st.dirty) { e.textContent = '编辑中 · 失焦自动保存'; return; }
    e.textContent = st.lastUpdatedAt ? ('最后更新 ' + formatDateTime(st.lastUpdatedAt)) : '失焦自动保存';
  }

  async function saveNote(st) {
    if (st.saving) { st.pending = true; return; }
    if (!st.dirty && st.lastUpdatedAt) { updateNoteStatusEl(st); return; }
    st.saving = true;
    updateNoteStatusEl(st);
    try {
      var iso = new Date().toISOString();
      var res = await sb.from('notes').upsert({
        item_id: st.itemId,
        body: st.body,
        updated_at: iso
      }, { onConflict: 'item_id' }).select('item_id, body, updated_at').single();
      if (res.error) throw res.error;
      st.lastUpdatedAt = (res.data && res.data.updated_at) || iso;
      st.savedBody = st.body;
      st.dirty = (st.body !== st.savedBody);
      notesMap.set(st.itemId, { item_id: st.itemId, body: st.body, updated_at: st.lastUpdatedAt });
      st.saving = false;
      updateNoteStatusEl(st);
    } catch (e) {
      console.error(e);
      st.saving = false;
      updateNoteStatusEl(st);
      if (st.statusEl) {
        st.statusEl.textContent = '保存失败，点此重试';
        st.statusEl.classList.add('error');
        st.statusEl.onclick = function () { saveNote(st); };
      }
    }
    if (st.pending) {
      st.pending = false;
      if (st.dirty) saveNote(st);
    }
  }

  function renderTagFilters() {
    var wrap = document.getElementById('tag-filters');
    wrap.innerHTML = '';
    var counts = new Map();
    items.forEach(function (it) {
      (it.tags || []).forEach(function (t) { counts.set(t, (counts.get(t) || 0) + 1); });
    });
    var tags = Array.from(counts.keys()).sort(function (a, b) { return counts.get(b) - counts.get(a); }).slice(0, 40);
    wrap.appendChild(makeFilterChip('全部标签', '', activeTag === ''));
    tags.forEach(function (t) {
      wrap.appendChild(makeFilterChip(t + ' (' + counts.get(t) + ')', t, activeTag === t));
    });
  }

  function makeFilterChip(label, tagVal, isActive) {
    var c = el('button', 'filter-chip' + (isActive ? ' active' : ''), label);
    c.type = 'button';
    c.addEventListener('click', function () {
      activeTag = tagVal;
      renderTagFilters();
      renderHistory();
    });
    return c;
  }

  function noteTextFor(id) {
    var st = noteStates.get(id);
    if (st) return st.body;
    var n = notesMap.get(id);
    return n ? n.body : '';
  }

  function renderHistory() {
    var list = document.getElementById('history-list');
    list.innerHTML = '';
    var filtered = items.filter(function (it) {
      if (activeTag && !(it.tags || []).includes(activeTag)) return false;
      if (searchQuery) {
        var body = noteTextFor(it.id).toLowerCase();
        if (body.indexOf(searchQuery) === -1) return false;
      }
      return true;
    });

    document.getElementById('history-count').textContent = filtered.length + ' 条记录';
    if (!filtered.length) {
      list.appendChild(el('div', 'empty-state',
        (searchQuery || activeTag) ? '没有匹配的记录，换个关键词或清空筛选试试' : '还没有历史内容，首日记录生成后会出现在这里'));
      return;
    }

    var groups = new Map();
    filtered.forEach(function (it) {
      if (!groups.has(it.date)) groups.set(it.date, []);
      groups.get(it.date).push(it);
    });
    var dates = Array.from(groups.keys()).sort().reverse();
    var laneOrder = { beautiful: 0, fun: 1 };

    dates.forEach(function (d) {
      var g = el('div', 'date-group');
      var h = el('div', 'date-heading');
      h.appendChild(el('span', null, d + (d === todayShanghai() ? '（今天）' : '')));
      h.appendChild(el('span', null, groups.get(d).length + ' 条'));
      g.appendChild(h);
      var cardsWrap = el('div', 'date-group-cards');
      groups.get(d).slice().sort(function (a, b) {
        return (laneOrder[a.lane] || 0) - (laneOrder[b.lane] || 0);
      }).forEach(function (it) {
        var card = buildCard(it);
        var nText = noteTextFor(it.id).trim();
        if (nText) {
          var prev = el('div', 'history-note-preview');
          var showIdx = -1;
          if (searchQuery) showIdx = nText.toLowerCase().indexOf(searchQuery);
          var start = showIdx > 30 ? showIdx - 30 : 0;
          var snippet = (start > 0 ? '…' : '') + nText.slice(start, start + 120) + (nText.length > start + 120 ? '…' : '');
          prev.textContent = '笔记：' + snippet;
          card.insertBefore(prev, card.querySelector('.note-box'));
        }
        cardsWrap.appendChild(card);
      });
      g.appendChild(cardsWrap);
      list.appendChild(g);
    });
  }

  // 未保存内容在离开页面前尽力保存
  window.addEventListener('beforeunload', function () {
    noteStates.forEach(function (st) { if (st.dirty) saveNote(st); });
  });

  // 登录态变化
  sb.auth.onAuthStateChange(function (event, session) {
    if (event === 'SIGNED_OUT' || !session) showLoginOnly();
    else if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') enterApp();
  });

  (async function init() {
    try {
      var s = await sb.auth.getSession();
      if (s.data && s.data.session) await enterApp();
      else showLoginOnly();
    } catch (e) {
      showLoginOnly();
      setMsg('初始化失败：' + ((e && e.message) || String(e)), false);
    }
  })();
})();
