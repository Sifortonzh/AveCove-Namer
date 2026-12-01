'use strict';

globalThis.createNamerHome = ({api, openWorkbench, openTitle, enqueue, label}) => {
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
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const connection = navigator.connection;
  const artwork = new Map();
  let data = null, slides = [], selection = 0, activeSlide = null, renderRevision = 0;
  let active = false, inView = true, paused = false, hovered = false, pendingOnly = false;
  let request = null, timer, lastLoaded = 0;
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
    if (row.indexed) labels.push(['缓存已命中','good']);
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
    const rows = (pendingOnly ? data.pendingActivity : data.activity) || [];
    more.hidden = rows.length <= rowLimit;
    if (!rows.length) {
      list.replaceChildren(element('p', pendingOnly ? '暂无待整理作品。' : '暂无入库动态。', 'intake-empty'));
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
    featureAction.textContent = item.activity?.pending ? '加入改名队列' : '查看 TMDb';
    const previous = [...art.children];
    if (background) {
      art.append(background);
      globalThis.requestAnimationFrame(() => {
        globalThis.requestAnimationFrame(() => background.classList.add('is-visible'));
      });
    }
    setTimeout(() => previous.forEach(image => image.remove()), 540);
  }
  async function select(position) {
    if (!slides.length) return;
    const revision = ++renderRevision;
    selection = (position + slides.length) % slides.length;
    const item = slides[selection];
    get('cinema-position').textContent = `${selection + 1} / ${slides.length}`;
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
      const backdrop = await loadImage(metadata.backdrop, 'backdrop');
      if (backdrop || revision !== renderRevision) return backdrop;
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
      lastLoaded = Date.now();
      const selectedKey = slides[selection] ? featureKey(slides[selection]) : null;
      const oldSignature = JSON.stringify(slides);
      slides = value.featured || [];
      const newSelection = slides.findIndex(item => featureKey(item) === selectedKey);
      controlsState();
      renderRows();
      source.textContent = value.bridgeReady ? `LitePan ${fmt(value.bridgeAt) || '已连接'}` : 'LitePan 暂无记录';
      if (!slides.length && activeSlide) {
        ++renderRevision;
        activeSlide = null;
        art.replaceChildren();
        title.textContent = '让每一部，都有自己的位置。';
        subtitle.textContent = '整理、入库与追剧，从这里开始。';
        get('cinema-reason').textContent = 'AVECOVE · MEDIA DESK';
        get('cinema-stages').hidden = true;
        featureAction.hidden = true;
      }
      if (active && slides.length && (!activeSlide || oldSignature !== JSON.stringify(slides))) select(Math.max(0, newSelection));
    }).catch(() => {
      if (!data) list.replaceChildren(element('p', '入库记录暂不可用，请稍后刷新。','intake-empty'));
    }).finally(() => { list.setAttribute('aria-busy', 'false'); request = null; });
    return request;
  }
  get('cinema-workbench').addEventListener('click', openWorkbench);
  featureAction.addEventListener('click', () => {
    if (activeSlide?.activity?.pending) enqueue(activeSlide.activity);
    else if (activeSlide) openTitle(activeSlide);
  });
  get('cinema-prev').addEventListener('click', () => select(selection - 1));
  get('cinema-next').addEventListener('click', () => select(selection + 1));
  pause.addEventListener('click', () => { paused = !paused; controlsState(); schedule(); });
  get('intake-refresh').addEventListener('click', reload);
  pendingFilter.addEventListener('click', () => { pendingOnly = true; rowLimit = 12; renderRows(); });
  allFilter.addEventListener('click', () => { pendingOnly = false; rowLimit = 12; renderRows(); });
  more.addEventListener('click', () => { rowLimit += 12; renderRows(); });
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
    setActive(on) {
      if (active === on) return;
      active = on;
      if (!on) { ++renderRevision; hovered = false; }
      else if (Date.now() - lastLoaded > 30000) reload();
      else if (slides.length && (!activeSlide || featureKey(activeSlide) !== featureKey(slides[selection]))) select(selection);
      schedule();
    },
  };
};
