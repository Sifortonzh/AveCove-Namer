'use strict';

function matchIntake(row, query) {
  const normalize = text => String(text ?? '').normalize('NFKC').toLocaleLowerCase();
  const haystack = [row.name, row.chineseName, row.path, row.provider, row.tmdbId, row.year].map(normalize).join(' ');
  return normalize(query).trim().split(/\s+/).every(word => haystack.includes(word));
}

globalThis.createNamerHome = ({api, openWorkbench, openTitle, enqueue, label, queueItems, pendingCount}) => {
  const get = id => document.getElementById(id);
  const hero = get('cinema-hero');
  const art = get('cinema-art');
  const title = get('cinema-title');
  const subtitle = get('cinema-subtitle');
  const controls = get('cinema-controls');
  const pause = get('cinema-pause');
  const featureAction = get('cinema-feature-action');
  const list = get('intake-list');
  const source = get('intake-source');
  const pendingFilter = get('intake-pending');
  const allFilter = get('intake-all');
  const more = get('intake-more');
  const search = get('intake-search');
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const connection = navigator.connection;
  const artwork = new Map();
  let data = null, slides = [], selection = 0, activeSlide = null, renderRevision = 0;
  let active = false, inView = true, paused = false, hovered = false, pendingOnly = false;
  let request = null, timer;
  let rowLimit = 12;
  const allowsRotation = () => !reduced?.matches && !connection?.saveData;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function fmt(stamp) {
    return stamp ? new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(stamp * 1000)) : '';
  }
  function stages(row) {
    const labels = [];
    if (row.detectedAt) labels.push(['LitePan 已发现','quiet']);
    if (row.renamedAt) labels.push(row.partial ? ['Namer 部分整理','warn'] : ['Namer 已整理','good']);
    if (row.pending) labels.push(['待整理','warn']);
    if (row.notification === 'sent') labels.push(['Drivemby 已接收','good']);
    if (row.notification === 'retry') labels.push(['刷新待重试','warn']);
    if (row.notification === 'unmatched') labels.push(['Drivemby 未匹配目录','warn']);
    return labels.map(([text,tone]) => {
      const chip = element('span',text,'intake-stage');
      chip.dataset.tone = tone;
      return chip;
    });
  }
  function renderRows() {
    pendingFilter.setAttribute('aria-pressed', String(pendingOnly));
    allFilter.setAttribute('aria-pressed', String(!pendingOnly));
    pendingFilter.textContent = `待整理${data?.pending ? ' · ' + data.pending : ''}`;
    if (!data) return;
    const query = search?.value.trim() || '';
    const rows = ((pendingOnly ? data.pendingActivity : data.activity) || []).filter(row => matchIntake(row,query));
    more.hidden = rows.length <= rowLimit;
    if (!rows.length) {
      list.replaceChildren(element('p', query ? '没有匹配的入库动态。' : pendingOnly ? '暂无待整理作品。' : '暂无入库动态。', 'intake-empty'));
      return;
    }
    list.replaceChildren(...rows.slice(0, rowLimit).map(row => {
      const child = element('article', null, 'intake-row');
      const meta = element('div');
      const status = element('div', null, 'intake-stages');
      status.append(...stages(row));
      meta.append(element('h3',row.name), element('p', [label(row.provider), fmt(row.updatedAt)].filter(Boolean).join(' · ')), status);
      child.append(meta);
      if (row.pending) {
        const button = element('button','加入改名队列','mini-button intake-queue');
        button.type = 'button';
        button.addEventListener('click', () => enqueue(row));
        child.append(button);
      }
      return child;
    }));
  }
  function renderHomePanels() {
    const next = get('home-next');
    const selected = queueItems();
    const selectedPaths = new Set(selected.map(row => row.path));
    const pending = data?.pendingActivity || [];
    const rows = [...selected.map(row => ({...row, chosen:true})), ...pending.filter(row => !selectedPaths.has(row.path))];
    pendingCount(Number.isInteger(data?.pending) ? data.pending : null);
    if (!data && !rows.length) return;
    next.setAttribute('aria-busy','false');
    next.hidden = !rows.length;
    get('home-next-list').replaceChildren(...rows.slice(0, 3).map(row => {
      const article = element('article',null,'intake-row');
      const info = element('div');
      const state = element('span', row.partial ? '部分完成 · 待复核' : row.chosen ? '已选 · 待预览' : '待整理','intake-stage');
      state.dataset.tone = 'warn';
      const meta = element('div',null,'intake-stages');
      meta.append(element('span',label(row.provider || row.path.split('/')[1]),'intake-provider'), state);
      info.append(element('h3',row.name), meta);
      const action = element('button',row.chosen ? '查看队列' : '加入改名队列','mini-button intake-queue');
      action.type = 'button';
      action.addEventListener('click', () => row.chosen ? openWorkbench() : enqueue(row));
      article.append(info,action);
      return article;
    }));
    const favorites = data?.favorites || [];
    get('home-favorites').replaceChildren(...(favorites.length ? favorites.map(item => {
      const button = element('button',null,'home-favorite');
      button.type = 'button';
      const frame = element('span', item.title.slice(0, 1),'cover-frame');
      const url = imageURL(item.poster,'w342');
      if (url) {
        const img = element('img'); img.alt = ''; img.loading = 'lazy'; img.src = url;
        img.onerror = () => img.remove(); frame.append(img);
      }
      button.append(frame,element('strong',item.title),element('small',item.year || '剧集'));
      button.addEventListener('click', () => openTitle(item,button));
      return button;
    }) : [element('p',data ? '收藏的作品会出现在这里。' : '正在读取收藏…','intake-empty')]));
  }
  function imageURL(path, size) {
    return /^\/[A-Za-z0-9_-]+\.(?:jpg|png|webp)$/.test(path || '') ? `https://image.tmdb.org/t/p/${size}${path}` : '';
  }
  function loadImage(path, type) {
    const small = type === 'backdrop' && (connection?.saveData || hero.clientWidth < 650);
    const url = imageURL(path, type === 'backdrop' ? (small ? 'w780' : 'w1280') : 'w500');
    if (!url) return Promise.resolve(null);
    return new Promise(resolve => {
      const image = element('img');
      image.alt = '';
      let done = false;
      const finish = result => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        if (!result) { image.onload = image.onerror = null; image.removeAttribute('src'); }
        resolve(result);
      };
      const timeout = setTimeout(() => finish(null), 2800);
      image.onload = async () => {
        try { await image.decode?.(); } catch { if (!image.naturalWidth) return finish(null); }
        finish(image);
      };
      image.onerror = () => finish(null);
      image.src = url;
    });
  }
  function featureKey(item) { return `${item.kind}:${item.id}`; }
  function installSlide(item, metadata, background, logo) {
    activeSlide = item;
    get('cinema-position').textContent = `${selection + 1} / ${slides.length}`;
    const heading = metadata.originalTitle || item.originalTitle || item.title || '作品';
    title.replaceChildren(element('span', heading, logo ? 'cinema-sr' : ''));
    if (logo) title.append(logo);
    get('cinema-reason').textContent = item.reason;
    subtitle.textContent = [item.title !== heading && item.title || '', metadata.year || item.year,
      item.kind === 'movie' ? '电影' : '剧集'].filter(Boolean).join(' · ');
    const stageList = get('cinema-stages');
    const chips = item.activity ? stages(item.activity) : [];
    stageList.replaceChildren(...chips);
    stageList.hidden = chips.length === 0;
    featureAction.hidden = false;
    featureAction.textContent = '查看详情';
    if (background) {
      background.classList.add('is-visible');
    }
    // Swap the decoded artwork and its text in the same render; never leave an older work behind the new title.
    art.replaceChildren(...(background ? [background] : []));
  }
  async function select(position) {
    if (!slides.length) return;
    const revision = ++renderRevision;
    selection = (position + slides.length) % slides.length;
    const item = slides[selection];
    let metadata = item;
    if (!item.backdrop && !item.poster && !connection?.saveData) {
      const key = featureKey(item);
      if (!artwork.has(key)) artwork.set(key, api(`/api/home/artwork?kind=${item.kind}&id=${item.id}`)
        .catch(() => { artwork.delete(key); return {}; }));
      const fetched = await artwork.get(key);
      metadata = {...item, ...Object.fromEntries(Object.entries(fetched || {}).filter(([,v]) => v))};
    }
    if (revision !== renderRevision || !active) return;
    const bg = async () => {
      if (metadata.backdrop) return loadImage(metadata.backdrop, 'backdrop');
      if (revision !== renderRevision) return null;
      const poster = await loadImage(metadata.poster, 'poster');
      poster?.classList.add('is-poster');
      return poster;
    };
    const [background, logo] = await Promise.all([bg(), loadImage(metadata.logo, 'logo')]);
    if (revision === renderRevision && active) installSlide(item, metadata, background, logo);
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    const focused = hero.contains(document.activeElement);
    if (!active || slides.length < 2 || paused || !allowsRotation() || hovered || focused || document.hidden || !inView) return;
    timer = setTimeout(() => select(selection + 1), 9500);
  }
  function controlsState() {
    controls.hidden = slides.length < 2;
    hero.classList.toggle('has-slides', slides.length >= 2);
    pause.hidden = !allowsRotation();
    pause.setAttribute('aria-pressed', String(paused));
    pause.setAttribute('aria-label', paused ? '继续轮播' : '暂停轮播');
    pause.textContent = paused ? '▶' : 'Ⅱ';
  }
  async function reload() {
    if (request) return request;
    list.setAttribute('aria-busy', 'true');
    request = api('/api/home').then(value => {
      data = value;
      const selectedKey = slides[selection] ? featureKey(slides[selection]) : null;
      const oldSignature = JSON.stringify(slides);
      slides = value.featured || [];
      const newSelection = slides.findIndex(item => featureKey(item) === selectedKey);
      controlsState();
      renderRows();
      renderHomePanels();
      source.textContent = value.bridgeReady ? `LitePan ${fmt(value.bridgeAt) || '已连接'}` : 'LitePan 暂无记录';
      if (!slides.length && activeSlide) {
        ++renderRevision;
        activeSlide = null;
        art.replaceChildren();
        title.textContent = '让每一部，都有自己的位置。';
        subtitle.textContent = '整理、入库与追剧，从这里开始。';
        get('cinema-reason').textContent = '近期精选';
        get('cinema-stages').hidden = true;
        featureAction.hidden = true;
      }
      if (active && slides.length && (!activeSlide || oldSignature !== JSON.stringify(slides))) select(Math.max(0, newSelection));
    }).catch(() => {
      if (!data) {
        list.replaceChildren(element('p', '入库记录暂不可用，请稍后刷新。','intake-empty'));
        get('home-next').setAttribute('aria-busy','false');
        const retry = element('button','重试读取待办','mini-button');
        retry.type='button';retry.onclick=reload;
        const empty = element('p','暂时无法读取待办。 ','intake-empty');empty.append(retry);
        get('home-next-list').replaceChildren(empty);
      }
    }).finally(() => { list.setAttribute('aria-busy', 'false'); request = null; });
    return request;
  }
  get('cinema-workbench').addEventListener('click', openWorkbench);
  featureAction.addEventListener('click', () => {
    if (activeSlide) openTitle(activeSlide,featureAction);
  });
  get('cinema-prev').addEventListener('click', () => select(selection - 1));
  get('cinema-next').addEventListener('click', () => select(selection + 1));
  pause.addEventListener('click', () => { paused = !paused; controlsState(); schedule(); });
  get('intake-refresh').addEventListener('click', reload);
  pendingFilter.addEventListener('click', () => { pendingOnly = true; rowLimit = 12; renderRows(); });
  allFilter.addEventListener('click', () => { pendingOnly = false; rowLimit = 12; renderRows(); });
  more.addEventListener('click', () => { rowLimit += 12; renderRows(); });
  search?.addEventListener('input', () => { rowLimit = 12; renderRows(); });
  hero.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') { hovered = true; schedule(); } });
  hero.addEventListener('pointerleave', () => { hovered = false; schedule(); });
  hero.addEventListener('focusin', schedule);
  hero.addEventListener('focusout', () => setTimeout(schedule, 0));
  hero.addEventListener('keydown', event => {
    if (slides.length > 1 && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      select(selection + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  let touch = null;
  hero.addEventListener('touchstart', event => {
    if (!event.target.closest('button') && event.touches.length === 1) touch = event.touches[0];
  }, {passive:true});
  hero.addEventListener('touchend', event => {
    if (!touch) return;
    const x = event.changedTouches[0].clientX - touch.clientX;
    const y = event.changedTouches[0].clientY - touch.clientY;
    touch = null;
    if (slides.length > 1 && Math.abs(x) > 54 && Math.abs(x) > 1.5 * Math.abs(y)) select(selection + (x < 0 ? 1 : -1));
  }, {passive:true});
  hero.addEventListener('touchcancel', () => { touch = null; });
  document.addEventListener('visibilitychange', schedule);
  reduced?.addEventListener?.('change', () => { controlsState(); schedule(); });
  connection?.addEventListener?.('change', () => { controlsState(); schedule(); });
  if (globalThis.IntersectionObserver) {
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; schedule(); }, {threshold:0.25});
    observer.observe(hero);
  }
  setInterval(() => { if (active && !document.hidden) reload(); }, 65000);
  return {
    refresh: reload,
    renderPanels: renderHomePanels,
    setActive(on) {
      if (active === on) return;
      active = on;
      if (!on) { ++renderRevision; hovered = false; }
      else reload();
      schedule();
    },
  };
};
