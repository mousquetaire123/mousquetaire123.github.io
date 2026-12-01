(() => {
  const image = document.querySelector('#imgs img');
  const compact = matchMedia('(max-width:640px)');
  const scheme = matchMedia('(prefers-color-scheme:dark)');
  const reducedMotion = matchMedia('(prefers-reduced-motion:reduce)');
  const themeControl = document.querySelector('#rightNav .theme');
  const themeButton = themeControl.querySelector('.theme-trigger');
  const themeOptions = themeControl.querySelector('.theme-options');
  const themeChoices = [...themeOptions.querySelectorAll('[data-theme-choice]')];
  const themeStatus = themeOptions.querySelector('.theme-status');
  const theme = window.etherTheme;
  let coverRequest = 0;
  let requestedCover;
  let incomingCover;
  let solarTimer;
  let locationRequest = 0;
  async function showCover(src, soften) {
    if (requestedCover === src && soften && !reducedMotion.matches) return;
    requestedCover = src;
    const request = ++coverRequest;
    incomingCover?.remove();
    incomingCover = null;
    if (image.getAttribute('src') === src) return;
    if (!soften || reducedMotion.matches || !image.naturalWidth || !image.animate) {
      image.src = src;
      return;
    }

    const next = new Image();
    next.alt = '';
    next.src = src;
    try {
      await next.decode();
    } catch {
      if (request === coverRequest) requestedCover = null;
      return;
    }
    if (request !== coverRequest) return;
    incomingCover = next;
    image.after(next);
    await next.animate([{opacity: 0}, {opacity: 1}], {duration: 420, easing: 'ease-in-out', fill: 'both'}).finished;
    if (request !== coverRequest) return;
    image.src = src;
    try { await image.decode(); } catch {}
    if (request === coverRequest) {
      next.remove();
      incomingCover = null;
    }
  }
  function restore(soften = false) {
    const dark = theme.apply();
    for (const choice of themeChoices) {
      const selected = choice.dataset.themeChoice === theme.mode;
      choice.setAttribute('aria-pressed', String(selected));
      if (selected) themeButton.setAttribute('aria-label', '外观设置 · ' + choice.textContent.trim());
    }
    if (image && window.etherHero) showCover(window.etherHero(dark), soften);
  }
  function scheduleSolar() {
    clearInterval(solarTimer);
    if (theme.mode === 'solar' && theme.hasPosition) {
      solarTimer = setInterval(() => {
        if (!document.hidden) restore(true);
      }, 30000);
    }
  }
  function closeThemeOptions(focus = false) {
    themeOptions.hidden = true;
    themeButton.setAttribute('aria-expanded', 'false');
    if (focus) themeButton.focus();
  }
  function useLocalSun(allowCachedPosition = false) {
    const request = ++locationRequest;
    themeStatus.textContent = '正在获取本机位置…';
    if (!navigator.geolocation) {
      themeStatus.textContent = '位置不可用，暂时跟随系统。';
      return;
    }
    navigator.geolocation.getCurrentPosition(({coords}) => {
      if (request !== locationRequest) return;
      theme.setPosition(coords);
      themeStatus.textContent = '已启用本地日出日落。';
      scheduleSolar();
      restore(true);
    }, error => {
      if (request !== locationRequest) return;
      if (error.code === 1) theme.setPosition(null);
      themeStatus.textContent = theme.hasPosition ? '暂时使用上次的位置。' : '位置不可用，暂时跟随系统。';
      scheduleSolar();
      restore(true);
    }, {maximumAge: allowCachedPosition ? 300000 : 0, timeout: 8000});
  }
  restore();
  scheduleSolar();
  window.addEventListener('DOMContentLoaded', () => restore());
  window.addEventListener('pageshow', () => restore(true));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && theme.mode === 'solar') restore(true);
  });
  compact.addEventListener('change', () => restore());
  scheme.addEventListener('change', () => setTimeout(() => restore(true), 0));
  reducedMotion.addEventListener('change', () => restore());
  navigator.permissions?.query({name: 'geolocation'}).then(permission => {
    function handlePermission() {
      if (permission.state === 'denied' && theme.hasPosition) {
        theme.setPosition(null);
        if (theme.mode === 'solar') themeStatus.textContent = '位置不可用，暂时跟随系统。';
        scheduleSolar();
        restore(true);
      }
    }
    handlePermission();
    if (permission.state === 'granted' && theme.mode === 'solar' && theme.needsPositionRefresh) useLocalSun(true);
    permission.addEventListener('change', handlePermission);
  }).catch(() => {});
  themeButton.addEventListener('click', event => {
    event.stopImmediatePropagation();
    if (!themeOptions.hidden) {
      closeThemeOptions();
      return;
    }
    themeOptions.hidden = false;
    themeButton.setAttribute('aria-expanded', 'true');
    if (theme.mode === 'solar' && !themeStatus.textContent) {
      themeStatus.textContent = theme.hasPosition ? '已启用本地日出日落。' : '位置不可用，暂时跟随系统。';
    }
  }, true);
  for (const choice of themeChoices) choice.addEventListener('click', () => {
    theme.setMode(choice.dataset.themeChoice);
    if (theme.mode === 'solar') {
      useLocalSun();
    } else {
      ++locationRequest;
      themeStatus.textContent = '';
      closeThemeOptions(true);
    }
    scheduleSolar();
    restore(true);
  });
  themeControl.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || themeOptions.hidden) return;
    event.preventDefault();
    closeThemeOptions(true);
  });
  document.addEventListener('click', event => {
    if (!themeOptions.hidden && !themeControl.contains(event.target)) closeThemeOptions();
  });
  const mascot = document.getElementById('ether-mascot');
  const mascotToggles = document.querySelectorAll('.mascot-toggle');
  if (mascot && mascotToggles.length) {
    const storageKey = 'ether-mascot';
    const narrow = matchMedia('(max-width:991px)');
    const figure = mascot.querySelector('img');
    const trigger = mascot.querySelector('.mascot-trigger');
    const panel = mascot.querySelector('.mascot-panel');
    const greeting = panel.querySelector('.mascot-line');
    let enabled = mascot.dataset.default === 'on';
    function closeMascotPanel(focus = false) {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (focus) trigger.focus();
    }
    function showMascot() {
      mascot.hidden = !enabled || narrow.matches;
      if (mascot.hidden) closeMascotPanel();
      else if (!figure.hasAttribute('src')) figure.src = figure.dataset.src;
      for (const toggle of mascotToggles) {
        toggle.setAttribute('aria-pressed', String(enabled));
        toggle.querySelector('span').textContent = enabled ? '开' : '关';
      }
    }
    function restoreMascot() {
      try { enabled = (localStorage.getItem(storageKey) || mascot.dataset.default) === 'on'; } catch {}
      showMascot();
    }
    for (const toggle of mascotToggles) toggle.addEventListener('click', () => {
      enabled = !enabled;
      try { localStorage.setItem(storageKey, enabled ? 'on' : 'off'); } catch {}
      showMascot();
    });
    trigger.addEventListener('click', () => {
      if (!panel.hidden) {
        closeMascotPanel();
        return;
      }
      greeting.textContent = document.documentElement.dataset.theme === 'dark'
        ? '夜色正静，想读点什么？' : '你好，今天想读点什么？';
      panel.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
    });
    panel.querySelector('.mascot-close').addEventListener('click', () => closeMascotPanel(true));
    panel.querySelector('.mascot-search').addEventListener('click', () => {
      closeMascotPanel(true);
      document.querySelector('#rightNav .search > :is(button,i)')?.click();
    });
    panel.querySelector('.mascot-top').addEventListener('click', () => {
      closeMascotPanel(true);
      window.scrollTo(0, 0);
    });
    mascot.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || panel.hidden) return;
      event.preventDefault();
      closeMascotPanel(true);
    });
    document.addEventListener('click', event => {
      if (!panel.hidden && !mascot.contains(event.target)) closeMascotPanel();
    });
    narrow.addEventListener('change', showMascot);
    window.addEventListener('pageshow', restoreMascot);
    window.addEventListener('storage', event => {
      if (event.key === storageKey || event.key === null) restoreMascot();
    });
    restoreMascot();
  }
  const workSidebar = document.querySelector('.work-sidebar');
  const activeChapter = workSidebar?.querySelector('[aria-current="page"]');
  if (activeChapter) workSidebar.scrollTop = activeChapter.offsetTop - workSidebar.clientHeight / 2;
  for (const trigger of document.querySelectorAll('#nav .toggle, .article-toc')) {
    const drawer = document.getElementById(trigger.getAttribute('aria-controls'));
    let section;
    trigger.addEventListener('click', event => {
      event.stopImmediatePropagation();
      drawer.showModal();
      trigger.setAttribute('aria-expanded', 'true');
      if (drawer.id === 'ether-work-toc') {
        drawer.querySelector('[aria-current="page"]')?.scrollIntoView({block: 'center', behavior: 'instant'});
      }
    }, true);
    drawer.addEventListener('close', () => {
      trigger.setAttribute('aria-expanded', 'false');
      if (section) {
        section.setAttribute('tabindex', '-1');
        section.focus({preventScroll: true});
        section.scrollIntoView();
        section = null;
      } else {
        trigger.focus({preventScroll: true});
      }
    });
    drawer.addEventListener('click', event => {
      if (event.target === drawer) drawer.close();
      const link = event.target.closest('a[href^="#"]');
      if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      section = document.getElementById(decodeURIComponent(link.hash.slice(1)));
      if (!section) return;
      event.preventDefault();
      if (location.hash !== link.hash) history.pushState(null, '', link.hash);
      drawer.close();
    });
  }
  const dialog = document.querySelector('.ether-search');
  if (!dialog) return;
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
  });
  const input = dialog.querySelector('input'), list = dialog.querySelector('ul'), status = dialog.querySelector('[role=status]');
  let articles;
  function results() {
    const query = input.value.trim().toLocaleLowerCase();
    const hits = (articles || []).filter(p => (p.title + ' ' + p.text).toLocaleLowerCase().includes(query));
    list.replaceChildren();
    for (const post of hits.slice(0, 50)) {
      const link = document.createElement('a');
      link.href = post.url;
      link.textContent = post.title;
      list.appendChild(document.createElement('li')).append(link);
    }
    status.textContent = hits.length ? hits.length + ' 篇文章' : '没有找到相关文章';
  }
  document.querySelector('.open-search').addEventListener('click', async () => {
    dialog.showModal();
    input.focus();
    if (!articles) {
      status.textContent = '正在读取文章索引…';
      try {
        const response = await fetch(dialog.dataset.index);
        if (!response.ok) throw new Error();
        articles = await response.json();
      } catch { status.textContent = '读取失败，请关闭后重试。'; return; }
    }
    results();
  });
  input.addEventListener('input', () => { if (articles) results(); });
})();
