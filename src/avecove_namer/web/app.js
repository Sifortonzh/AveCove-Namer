const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const titles = { home: 'AveCove Namer', tmdb: '检索', namer: '网盘', shelf: '收藏' };
let mediaKind = 'tv';
let lastSourceData = null;
let savedSeries = new Map();
let seriesShelfLoaded = false;
let shelfFilter = 'all';
let shelfKind = 'tv';
let shelfNetwork = null, shelfMetadataPending = false;
const filtersByKind = {tv:'all',movie:'all',collection:'all'};
let shelfRefreshTimer;
let watchedEditingId = null;
let watchedEditingTitle = '';
let watchedSelectState = false;
let watchedDialogVersion = 0;
let pagePins = {};
try { const stored=JSON.parse(localStorage.getItem('namer-page-pins-v1')||'{}'); if(stored&&typeof stored==='object'&&!Array.isArray(stored))pagePins=stored; } catch {}
function pinned(scope,key){return pagePins[scope]?.[String(key)]===true}
function pinOrder(scope,items,keyFor){return [...items].sort((a,b)=>Number(pinned(scope,keyFor(b)))-Number(pinned(scope,keyFor(a))))}
function collectionPinScope(filter){return 'tmdb-collections:'+filter}
function pinButton(scope,key,redraw){
  const button=document.createElement('button');button.type='button';button.className='mini-button item-pin';
  const paint=()=>{const yes=pinned(scope,key);button.textContent=yes?'📌':'📍';button.setAttribute('aria-pressed',String(yes));button.setAttribute('aria-label',yes?'取消置顶':'置顶');button.title=yes?'取消置顶':'置顶'};
  paint();button.onclick=event=>{event.preventDefault();event.stopPropagation();if(!pagePins[scope]||typeof pagePins[scope]!=='object')pagePins[scope]={};if(pinned(scope,key))delete pagePins[scope][key];else pagePins[scope][key]=true;try{localStorage.setItem('namer-page-pins-v1',JSON.stringify(pagePins))}catch{toast('置顶在本次访问中保留；浏览器未允许持久保存',true)}paint();redraw()};return button;
}
function pinCards(nodes,scope,keyFor){
  const cards=[...nodes];if(!cards.length)return;
  const reorder=()=>{const groups=new Map();for(const card of cards){const parent=card.parentNode;if(!groups.has(parent))groups.set(parent,[]);groups.get(parent).push(card)}for(const [parent,items] of groups)if(parent)for(const card of pinOrder(scope,items,keyFor))parent.append(card)};
  cards.forEach(card=>card.append(pinButton(scope,keyFor(card),reorder)));reorder();
}
function personalStars(value){const n=Number(value);return Number.isInteger(n)&&n>=1&&n<=5?'★'.repeat(n):''}
function briefFilename(item) {
  const title = String(item.original_title || item.title || '').trim();
  const year = /^\d{4}$/.test(String(item.year || '')) ? `.${item.year}` : '';
  return (title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().replace(/\s+/g,'.') + year);
}
function ratingTone(rating) {
  if (['TV-MA','R','NC-17','18','18+','19'].includes(String(rating).toUpperCase())) return 'mature';
  if (['G','PG','TV-G','TV-PG','TV-Y','TV-Y7','U'].includes(String(rating).toUpperCase())) return 'general';
  if (['PG-13','TV-14','12','12A','12+','13+','14','14+'].includes(String(rating).toUpperCase())) return 'teen';
  if (['15','15+','16','16+','MA15+'].includes(String(rating).toUpperCase())) return 'restricted';
  return 'neutral';
}
function shelfGenreLabels(item) {
  const type = item.series_type?.trim();
  return [...(item.genres || []), ...(type && type.toLowerCase() !== 'scripted' ? [type] : [])];
}
function genreTone(label) {
  const value = String(label).toLowerCase();
  if (/sci-fi|fantasy|科幻|奇幻|ファンタジー|판타지/.test(value)) return 'fantasy';
  if (/crime|mystery|thriller|犯罪|悬疑|懸疑|미스터리/.test(value)) return 'mystery';
  if (/comedy|喜剧|喜劇|コメディ|코미디/.test(value)) return 'comedy';
  if (/action|adventure|动作|動作|冒险|冒險/.test(value)) return 'action';
  if (/drama|剧情|劇情|ドラマ|드라마/.test(value)) return 'drama';
  if (/animation|动画|動畫|アニメ|애니/.test(value)) return 'animation';
  if (/documentary|纪录|紀錄|ドキュメンタリー/.test(value)) return 'documentary';
  return 'neutral';
}
function watchDateToday() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10); }
function watchedShelfItems(items) {
  return items.flatMap(item => [
    ...(item.watched ? [{...item, completedSeason:null}] : []),
    ...Object.entries(item.seasonCompletions || {}).map(([season,record]) => ({...item,...record,completedSeason:Number(season)})),
  ]).sort((a,b) =>
    String(b.watchedDate || '').localeCompare(String(a.watchedDate || '')) ||
    (b.watchedRecordedAt || 0) - (a.watchedRecordedAt || 0) || String(a.id).localeCompare(String(b.id)));
}
function completionLabel(season) { return season == null ? '全剧' : season === 0 ? '特别篇' : `第 ${season} 季`; }
function watchRecord(id, scope) {
  const item = savedSeries.get(String(id));
  return scope === '' ? (item?.watched ? item : null) : item?.seasonCompletions?.[scope];
}
function fillWatchRecord() {
  const record = watchRecord(watchedEditingId, $('#watched-scope').value);
  $('#watched-date').value = record?.watchedDate || watchDateToday();
  $('#watched-stars').value = String(record?.personalStars || '');
  $('#watched-remove').hidden = !record;
  $('#watched-feedback').textContent = '';
}
function openWatchedDate(id, title = '', season = undefined, selectState = false) {
  const item = savedSeries.get(String(id));
  watchedEditingId = String(id);
  watchedSelectState = selectState;
  watchedEditingTitle = item?.originalTitle || item?.title || title || `TMDb ${id}`;
  const version = ++watchedDialogVersion;
  $('#watched-series').textContent = watchedEditingTitle;
  $('#watched-date').max = watchDateToday();
  const scope = $('#watched-scope');
  const options = (seasons, selected) => {
    const known = new Set([...seasons.map(s=>s.number), ...Object.keys(item?.seasonCompletions || {}).map(Number)]);
    if (selected !== '') known.add(Number(selected));
    scope.replaceChildren();
    for (const value of ['', ...[...known].filter(n=>Number.isInteger(n)&&n>=0).sort((a,b)=>a-b).map(String)]) {
      const option = document.createElement('option'); option.value = value;
      option.textContent = completionLabel(value === '' ? null : Number(value)); scope.append(option);
    }
    scope.value = selected;
  };
  if (season === undefined && !item?.watched) {
    const recent = watchedShelfItems(item ? [item] : [])[0];
    season = recent?.completedSeason;
  }
  options(item?.seasons || [], season == null ? '' : String(season)); fillWatchRecord();
  const hint = $('#watched-scope-note');
  hint.textContent = item?.seasons?.length ? '每季独立记录，不会替代全剧记录。' : '正在读取 TMDb 季列表…';
  $('#watched-dialog').showModal(); $('#watched-date').focus();
  if (!item?.seasons?.length) getSeriesSummary(String(id)).then(data => {
    if (version !== watchedDialogVersion || !$('#watched-dialog').open) return;
    options(data.seasons || [], scope.value);
    hint.textContent = data.seasons?.length ? '每季独立记录，不会替代全剧记录。' : 'TMDb 暂无分季资料，可以记录全剧。';
  }).catch(()=>{if(version===watchedDialogVersion&&$('#watched-dialog').open)hint.textContent='暂时无法读取 TMDb 季列表，仍可保存全剧或编辑已有记录。'});
}
function episodeCopyTitle(number, title) { return `E${String(Number(number)).padStart(2, '0')}: ${title || ''}`; }
const shelfStatusTypes = {favorite:{icon:'🌟',label:'收藏'},queued:{icon:'🕒',label:'待看'},watching:{icon:'👀',label:'在看'},watched:{icon:'✅',label:'已看'},dropped:{icon:'⏹️',label:'弃看'}};
const watchChoices=['dropped','watching','queued','watched'];
function watchChoice(item){
  return item?.watchState==='' || watchChoices.includes(item?.watchState) ? item.watchState : watchChoices.find(key=>item?.[key]) || '';
}
function shelfStateSelected(item,action){return action==='favorite' ? !!item?.favorite : watchChoice(item)===action;}
function paintShelfStatus(button, action, enabled, title = '') {
  const status = shelfStatusTypes[action]; if (!status) return;
  button.classList.add('shelf-state');
  button.textContent = `${status.icon}${button.dataset.compact === 'true' ? '' : ' ' + status.label}`;
  button.setAttribute('aria-pressed', String(!!enabled));
  button.setAttribute('aria-label', `${enabled ? (action==='watched'?'编辑':'取消') : '标记'}${status.label}${title ? '：' + title : ''}`);
  button.title = action==='watched'?'记录完看日期与个人评分':`${status.icon} ${status.label}${enabled ? ' · 已选中，点击取消' : ' · 未选中，点击标记'}`;
}
function shelfActions(id, title, compact = false) {
  const actions = document.createElement('span'); actions.className = 'actions shelf-actions';
  for (const action of Object.keys(shelfStatusTypes)) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'mini-button';
    button.dataset.shelfId = String(id); button.dataset.shelfAction = action;
    if (compact) button.dataset.compact = 'true';
    const saved = savedSeries.get(String(id));
    paintShelfStatus(button, action, shelfStateSelected(saved,action), title);
    button.addEventListener('click', async () => {
      if (action === 'watched') { openWatchedDate(id, title, null, true); return; }
      button.disabled = true;
      try {
        const enabled = !shelfStateSelected(savedSeries.get(String(id)),action);
        const data = await api('/api/tmdb/shelf', {id:String(id), title, action, enabled});
        renderShelf(data.items); if (data.artwork_pending) scheduleShelfRefresh();
        if (action === 'dropped') toast(enabled ? '已弃看 · 进度和历史已保留' : '已取消弃看');
      }
      catch (error) { toast(error.message, true); } finally { button.disabled = false; }
    }); actions.append(button);
  }
  return actions;
}
function onSeriesShelf(item) { return !item.shelfHidden && watchChoice(item)!=='dropped' && (watchChoice(item)!=='watched' || !!item.shelfRestored); }
function seriesProgress(item) {
  const season=item.season, current=item.episode;
  const seasons=new Map((item.seasons || []).filter(s=>Number.isInteger(s.number)&&Number.isInteger(s.episode_count)&&s.episode_count>=0)
    .map(s=>[s.number,s.episode_count]));
  const seasonTotal=seasons.get(season)>0?seasons.get(season):null;
  const total=Number.isInteger(item.episode_count)&&item.episode_count>0?item.episode_count:null;
  const valid=Number.isInteger(current)&&current>0;
  const hasSeason=Number.isInteger(season)&&season>=0&&season<=999;
  let cumulative=null;
  if(hasSeason&&season>0&&valid&&seasonTotal!==null&&current<=seasonTotal&&total!==null){
    const previous=Array.from({length:season-1},(_,i)=>seasons.get(i+1));
    const sum=previous.reduce((n,v)=>n+v,current);
    if(previous.every(Number.isInteger)&&sum<=total)cumulative=sum;
  }
  return {season:hasSeason?season:null,current:valid?current:null,seasonTotal,total,cumulative};
}
function heatmapRow({label,value,total,style,limit}) {
  const valid=Number.isSafeInteger(value)&&Number.isSafeInteger(total)&&total>0&&value>=0&&value<=total;
  const shown=total!==null&&value>total?'—':value??'—';
  const heading=`${label} · ${shown}/${total??'—'}`;
  let grid='<span class="progress-unknown">—</span>';
  if(valid){
    const cells=Math.min(total,limit);
    const tiles=Array.from({length:cells},(_,i)=>{
      const start=Math.floor(i*total/cells), end=Math.floor((i+1)*total/cells);
      const level=value>=end?' is-filled':value<=start?'':' is-partial';
      const tone=Math.round(100*(cells===1?1:i/(cells-1)));
      return `<span class="heatmap-tile${level}"${level?` style="--heat-tone:${tone}%"`:''}></span>`;
    }).join('');
    const description=heading+(total>cells?'（多集或多部合并为一格）':'');
    grid=`<span class="watch-heatmap" role="img" aria-label="${escapeHtml(description)}" title="${escapeHtml(description)}">${tiles}</span>`;
  }
  return `<div class="shelf-progress-row progress-${style}"><span title="${escapeHtml(heading)}">${label}<b>${shown}/${total??'—'}</b></span>${grid}</div>`;
}
function progressMarkup(item) {
  const p=seriesProgress(item), rows=[
    {label:p.season===0?'特别篇':'本季',value:p.current,total:p.seasonTotal,style:'season',limit:16},
    {label:'全剧',value:p.cumulative,total:p.total,style:'total',limit:32},
  ];
  return '<div class="shelf-progress-bars">'+rows.map(heatmapRow).join('')+'</div>';
}
function workNetworks(item) {
  return Array.isArray(item?.networks) ? item.networks.filter(network=>Number.isSafeInteger(network?.id)&&network.id>0&&network.name) : [];
}
function paintNetworkButtons(host,item,{compact=false,beforeNavigate}={}) {
  const logos=workNetworks(item).map(network=>{
    const button=miniAction('',event=>{
      event?.stopPropagation();
      beforeNavigate?.();
      showShelfNetwork(network);
    });
    button.className='network-logo-button';
    button.title=network.name+' · 查看库中剧集';
    button.setAttribute('aria-label',button.title);
    const fallback=document.createElement('span');fallback.className='network-logo-placeholder';
    fallback.setAttribute('aria-hidden','true');fallback.textContent=network.name;
    const cdn=editionImage(network.logoPath,'w154');
    if(cdn){
      const logo=document.createElement('img');
      logo.alt='';logo.loading=host.id==='work-detail-networks'?'eager':'lazy';logo.decoding='async';
      let triedCDN=false;
      logo.onerror=()=>{
        if(!triedCDN){triedCDN=true;logo.src=cdn;return;}
        logo.remove();button.append(fallback);
      };
      button.append(logo);
      logo.src=`${basePath}/api/tmdb/network-logo?path=${encodeURIComponent(network.logoPath)}`;
    }else button.append(fallback);
    return button;
  });
  host.className='network-logos'+(compact?' network-logos-compact':'');host.hidden=!logos.length;
  host.setAttribute('aria-label','播出平台');host.setAttribute('role','group');
  host.replaceChildren(...logos);
}
function addNetworkButtons(host,item) {
  if(!workNetworks(item).length)return;
  const links=document.createElement('div');paintNetworkButtons(links,item);host.append(links);
}
function showShelfNetwork(network) {
  if(shelfKind!=='tv')filtersByKind[shelfKind]=shelfFilter;
  shelfKind='tv';shelfFilter='all';shelfNetwork=network;
  $('#shelf-search').value='';
  if(detail.open){editionDetailNavigated=true;detail.close();}
  switchView('shelf');
  renderShelf([...savedSeries.values()]);
  const clear=$('#shelf-network-clear');
  clear.focus({preventScroll:true});
  clear.scrollIntoView?.({block:'nearest'});
}
let movieFavorites = new Map(), movieFavoritesLoaded = false;
let collectionItems = new Map(), collectionUI, collectionsLoaded = false;
function applyCollections(items) {
  collectionItems = new Map(items.map(item=>[String(item.id),item]));
  collectionsLoaded = true;
  renderShelf([...savedSeries.values()]);
}
async function loadCollections() {
  try { const data=await api('/api/shelf/collections');applyCollections(data.items); }
  catch(error) { toast(error.message,true); }
}
async function loadMovieFavorites() {
  try {
    const reply = await api('/api/work/favorites');
    if (!Array.isArray(reply.items)) return;
    movieFavorites = new Map(reply.items.map(item => [String(item.id),item]));
    movieFavoritesLoaded = true;
    renderShelf([...savedSeries.values()]);
    if (detail.open && editionDetailItem?.kind === 'movie') setDetailFavorite(editionDetailItem);
  } catch {}
}
function unassignedSeries(items,collections){
  const assigned=new Set(collections.flatMap(row=>row.members
    .filter(work=>work.kind==='tv').map(work=>String(work.id))));
  return items.filter(item=>!item.shelfHidden&&!assigned.has(String(item.id)));
}
function renderUnassignedSeries(){
  const section=$('#unassigned-series'), heading=$('#unassigned-series-summary'), list=$('#unassigned-series-list');
  section.hidden=shelfKind!=='collection';
  if(section.hidden)return;
  list.replaceChildren();
  if(!seriesShelfLoaded||!collectionsLoaded){
    heading.textContent='未加入合集的剧集';
    if(section.open)list.textContent='等待剧集和合集列表加载。';
    return;
  }
  const query=normalizeShelfSearch($('#shelf-search').value);
  const rows=unassignedSeries([...savedSeries.values()],[...collectionItems.values()]);
  const visible=query?rows.filter(item=>shelfTitleMatches(item,query)):rows;
  heading.textContent=`未加入合集的剧集 · ${visible.length}`;
  if(!section.open)return;
  if(!visible.length){list.textContent=query?'没有匹配的未入组剧集。':'没有未入组的剧集。';return;}
  for(const item of visible){
    const title=item.title||item.originalTitle||`TMDb ${item.id}`;
    const work={...item,kind:'tv',title};
    const line=document.createElement('div');line.className='unassigned-series-row';
    const info=document.createElement('span');
    info.textContent=[title,item.year].filter(Boolean).join(' · ');
    line.append(info,collectionPickButton(work));list.append(line);
  }
}
function renderShelf(items) {
  savedSeries = new Map(items.map(item => [String(item.id), item]));
  collectionUI?.refresh();
  const host = $('#series-shelf-list'); host.replaceChildren();
  const timeline = shelfFilter === 'watched' && shelfKind === 'tv';
  const shelfItems = items.filter(onSeriesShelf);
  const archived = shelfFilter === 'archived';
  const dropped = shelfFilter === 'dropped';
  const grid = !timeline && shelfFilter !== 'episodes';
  const search = document.querySelector('#shelf-search');
  const query = normalizeShelfSearch(search.value);
  const activeNetwork=shelfKind==='tv'?shelfNetwork:null;
  const networkItems=activeNetwork?items.filter(item=>workNetworks(item).some(network=>network.id===activeNetwork.id)):null;
  const matchesQuery = item => !query || shelfTitleMatches(item,query);
  $('#shelf-network-filter').hidden=!activeNetwork;
  $('#shelf-network-label').textContent=activeNetwork
    ? `播出平台：${activeNetwork.name} · ${networkItems.length} 部${shelfMetadataPending?' · 正在补全平台资料…':''}` : '';
  $$('[data-shelf-kind]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.shelfKind===shelfKind)));
  $$('[data-shelf-filter]').forEach(button=>{
    button.hidden=button.dataset.shelfFilter==='episodes' && shelfKind!=='tv';
    button.setAttribute('aria-pressed',String(button.dataset.shelfFilter===shelfFilter));
  });
  $('#shelf-collection-tools').hidden=shelfKind!=='collection';
  renderUnassignedSeries();
  if(shelfKind!=='tv'){
    const collection=shelfKind==='collection';
    const records=[...(collection?collectionItems:movieFavorites).values()];
    const selected=records.filter(row=>{
      if(!matchesQuery(row)) return false;
      if(shelfFilter==='archived') return row.shelfHidden;
      if(row.shelfHidden) return false;
      if(shelfFilter==='all') return watchChoice(row)!=='dropped';
      return shelfStateSelected(row,shelfFilter);
    });
    if(shelfFilter==='watched') selected.sort((a,b)=>String(b.watchedDate||'').localeCompare(String(a.watchedDate||'')));
    host.classList.toggle('shelf-timeline',false);
    host.classList.toggle('cinema-series-grid',false);
    host.classList.toggle('collection-grid',collection);
    host.classList.toggle('edition-shelf-grid',true);
    $('#shelf-count').textContent=selected.length+' 部';
    if(!selected.length){
      const p=document.createElement('p');p.className='shelf-empty';
      p.textContent=query?'没有匹配的作品。':collection?'暂无符合条件的合集。可搜索 TMDb 官方合集，或新建自己的合集。':'暂无符合条件的电影。可在检索结果的详情里标记观看状态。';
      host.append(p);
    } else {
      const ordered=collection?pinOrder(collectionPinScope(shelfFilter),selected,row=>String(row.id)):selected;
      host.append(...ordered.map(editionCoverCard));
    }
    paintSavedControls();
    return;
  }
  const pinScope='tmdb-shelf:'+shelfFilter, pinKey=item=>timeline?`${item.id}:${item.completedSeason??'all'}`:String(item.id);
  const candidates=networkItems||items;
  const scoped = timeline ? watchedShelfItems(candidates)
    : shelfFilter === 'episodes' ? candidates.filter(item => Object.keys(item.episodeFavorites || {}).length)
    : archived ? candidates.filter(item => item.shelfHidden)
    : dropped ? candidates.filter(item => watchChoice(item)==='dropped' && !item.shelfHidden)
    : activeNetwork && shelfFilter === 'all' ? candidates
    : shelfFilter === 'favorite' ? candidates.filter(item => item.favorite && (onSeriesShelf(item) || (!item.shelfHidden && watchChoice(item)==='dropped')))
    : candidates.filter(item => onSeriesShelf(item) && (shelfFilter === 'all' || shelfStateSelected(item,shelfFilter)));
  const visible = pinOrder(pinScope,scoped.filter(matchesQuery),pinKey);
  host.classList.toggle('shelf-timeline', timeline);
  host.classList.toggle('collection-grid',false);
  host.classList.toggle('edition-shelf-grid', grid);
  host.classList.toggle('cinema-series-grid', grid && !!visible.length);
  $('#shelf-count').textContent = timeline ? `${visible.length} 条记录` : archived ? `${visible.length} 部已归档` : dropped ? `${visible.length} 部弃看` : `${visible.length} / ${networkItems?.length ?? shelfItems.length}`;
  if (!visible.length) {
    const empty = document.createElement('p'); empty.className = 'shelf-empty';
    empty.textContent = query ? '没有匹配的作品，试试其他片名或 TMDb ID。' : activeNetwork ? '库中暂无符合条件的剧集。' : timeline ? '还没有观看记录。查询剧集后点“已观看”，就会按完成日期出现在这里。' : '这个分组暂无作品。'; host.append(empty);
  }
  const imageURL = (path, size) => /^\/[\w-]+\.(jpg|png|webp)$/.test(path || '') ? `https://image.tmdb.org/t/p/${size}${path}` : '';
  if (grid) {
    host.append(...visible.map(item=>editionCoverCard({...item,kind:'tv'})));
    paintSavedControls();
    return;
  }
  let monthKey = null, timelineGroup = null;
  for (const item of visible) {
    const name = item.originalTitle || item.title || `TMDb ${item.id}`;
    const card = document.createElement('article'); card.className = 'shelf-card'; card.dataset.seriesId = item.id;
    const backdropURL = imageURL(item.backdropPath, 'w780');
    if (backdropURL) {
      const background = document.createElement('img'); background.className = 'shelf-backdrop'; background.src = backdropURL; background.alt = ''; background.loading = 'lazy'; background.setAttribute('aria-hidden','true'); background.onerror = () => background.remove(); card.append(background);
    }
    const poster = document.createElement('button'); poster.type = 'button'; poster.className = 'shelf-poster'; poster.setAttribute('aria-label', `查询 ${name} 的单集`);
    const placeholder = document.createElement('span'); placeholder.className = 'shelf-poster-fallback'; placeholder.textContent = name.slice(0,1); poster.append(placeholder);
    const posterURL = item.artworkVersion === 4 ? imageURL(item.posterPath, 'w185') : '';
    if (posterURL) { const image = document.createElement('img'); image.src = posterURL; image.alt = `${name} 封面`; image.loading = 'lazy'; image.onerror = () => image.remove(); poster.append(image); }
    poster.onclick = () => openEpisodeDialog(item.id, name);
    const content = document.createElement('div'); content.className = 'shelf-info';
    const title = document.createElement('button'); title.className = 'shelf-title'; title.type = 'button'; title.textContent = name; title.title = name; title.onclick = () => openEpisodeDialog(item.id, name);
    const logoURL = imageURL(item.logoPath, 'w500');
    if (logoURL) {
      title.classList.add('shelf-title-with-logo');
      const logo = document.createElement('img'); logo.className = 'shelf-title-logo'; logo.src = logoURL; logo.alt = name; logo.loading = 'lazy';
      logo.onerror = () => { title.textContent = name; title.classList.remove('shelf-title-with-logo'); };
      title.textContent = ''; title.append(logo);
    }
    const translated = document.createElement('p'); translated.className = 'shelf-subtitle'; translated.textContent = item.translatedTitle && item.translatedTitle !== name ? item.translatedTitle : ''; translated.hidden = !translated.textContent;
    const meta = document.createElement('p'); meta.className = 'shelf-meta'; meta.textContent = item.year || '';
    appendTmdbRating(meta,item);
    const genre = document.createElement('div'); genre.className = 'shelf-badges';
    if (item.certification) {
      const badge = document.createElement('span'); badge.className = 'shelf-badge rating-' + ratingTone(item.certification);
      badge.textContent = `${item.certificationCountry || '地区未标注'} · ${item.certification}`; genre.append(badge);
    }
    for (const label of shelfGenreLabels(item)) {
      const badge = document.createElement('span'); badge.className = 'shelf-badge genre-' + genreTone(label); badge.textContent = label; genre.append(badge);
    }
    const counts = document.createElement('p'); counts.className = 'shelf-genre'; counts.textContent = `${Number.isInteger(item.season_count) ? `${item.season_count} 季` : '季数待补充'}${Number.isInteger(item.episode_count) ? ` · 正式集 ${item.episode_count} 集` : ''}${item.has_specials ? ' · 另含特别篇' : ''}`;
    const progress = document.createElement('p'); progress.className = 'shelf-progress'; progress.textContent = `${timeline ? completionLabel(item.completedSeason)+'已看' : item.watched ? '全剧已看' + (item.watching ? ' · 重看中' : '') : item.watching ? '在看' : Object.keys(item.seasonCompletions || {}).length ? '已有分季完看记录' : '已收藏'}${!timeline&&item.season !== undefined ? ` · 上次查询 S${String(item.season).padStart(2,'0')}E${String(item.episode).padStart(2,'0')}` : ''}`;
    const actions = document.createElement('div'); actions.className = 'shelf-quick-actions';
    const quick = shelfActions(item.id, name);
    const favorite = quick.querySelector('[data-shelf-action="favorite"]'); favorite.classList.add('shelf-star'); favorite.dataset.compact = 'true'; paintShelfStatus(favorite,'favorite',item.favorite,name);
    quick.removeChild(favorite); actions.append(quick);
    const source = document.createElement('button'); source.type = 'button'; source.className = 'mini-button'; source.textContent = '源数据'; source.onclick = () => loadSource(item.id); actions.append(source);
    progress.textContent = timeline ? completionLabel(item.completedSeason)+'已看' : shelfStatusTypes[watchChoice(item)]?.label || (item.favorite?'已收藏':'');
    const editProgress = document.createElement('button'); editProgress.type = 'button'; editProgress.className = 'mini-button'; editProgress.textContent = '✏️ 录入进度'; editProgress.onclick = () => openProgressDialog(item.id);
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'mini-button'; remove.setAttribute('aria-label',`${archived?'恢复':'归档'} ${name}`); remove.onclick = async () => {remove.disabled=true;try{await archiveShelfItem(item.id,archived)}catch(error){toast(error.message,true)}finally{remove.disabled=false}};
    source.textContent='🖼️';source.title='源数据与图片';source.setAttribute('aria-label',source.title);
    editProgress.textContent='✏️';editProgress.title='录入进度';editProgress.setAttribute('aria-label',editProgress.title);
    remove.textContent=archived?'↩️':'📦';remove.title=archived?'恢复到我的剧集':'归档，保留全部记录与时间线';
    for(const button of quick.children){if(button.dataset.shelfAction){button.dataset.compact='true';paintShelfStatus(button,button.dataset.shelfAction,shelfStateSelected(item,button.dataset.shelfAction),name)}}
    actions.append(editProgress, remove);
    actions.append(pinButton(pinScope,pinKey(item),()=>renderShelf([...savedSeries.values()])));
    remove.hidden = timeline;
    content.append(title, translated, meta, genre, counts, progress);
    addNetworkButtons(content,item);
    const favorites = Object.entries(item.episodeFavorites || {}).sort((a,b) => a[1].season - b[1].season || a[1].episode - b[1].episode);
    if (favorites.length) {
      const list = document.createElement('details'); list.className = 'episode-favorites'; list.open = shelfFilter === 'episodes';
      const summary = document.createElement('summary'); summary.textContent = `🔖 ${favorites.length}`; summary.setAttribute('aria-label', `${favorites.length} 个收藏单集`); list.append(summary);
      for (const [code, episode] of favorites) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'mini-button saved-episode';
        button.textContent = `${code}${episode.name ? ' · ' + episode.name : ''}`;
        button.onclick = () => openEpisodeDialog(item.id, name, episode.season, episode.episode); list.append(button);
      }
      content.append(list);
    }
    if (timeline || item.watched || Object.keys(item.seasonCompletions || {}).length) {
      const date = document.createElement('button'); date.type = 'button'; date.className = 'shelf-watched-date';
      const firstSeason = Object.keys(item.seasonCompletions || {})[0];
      const season = timeline ? item.completedSeason : item.watched || firstSeason === undefined ? null : Number(firstSeason);
      const record = timeline ? item : watchRecord(item.id, season == null ? '' : String(season));
      date.textContent = `📅 ${completionLabel(season)} · ${record?.watchedDate || '补充日期'}${personalStars(record?.personalStars) ? ` · ${personalStars(record.personalStars)}` : ''}`;
      date.setAttribute('aria-label',`编辑 ${name} ${completionLabel(season)}的观看日期和评分`);
      date.onclick = () => openWatchedDate(item.id, name, season); content.append(date);
    }
    content.append(actions); card.append(poster, content, favorite);
    if (!timeline && item.season !== undefined) {
      const bars=document.createElement('div');bars.className='shelf-progress-layout';bars.innerHTML=progressMarkup(item);card.classList.add('has-watch-progress');card.append(bars);
    }
    if (timeline) {
      const key = pinned(pinScope,pinKey(item))?'pinned':/^\d{4}-\d{2}-\d{2}$/.test(item.watchedDate || '') ? item.watchedDate.slice(0,7) : 'unknown';
      if (key !== monthKey) {
        monthKey = key;
        const group = document.createElement('section'); group.className = 'shelf-month';
        const heading = document.createElement('h4'); heading.className = 'shelf-month-heading';
        heading.textContent = key === 'pinned' ? '📌' : key === 'unknown' ? '日期待补' : `${key.slice(0,4)} 年 ${Number(key.slice(5))} 月`;
        timelineGroup = document.createElement('div'); timelineGroup.className = 'shelf-month-list';
        group.append(heading, timelineGroup); host.append(group);
      }
      timelineGroup.append(card);
    } else host.append(card);
  }
  paintSavedControls();
}
function normalizeShelfSearch(value) {
  return String(value || '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
}
function shelfTitleMatches(item, query) {
  const id = String(item.tmdbId || item.id);
  const byId = /^tmdb[\s:#=-]*(\d+)$/.exec(query);
  if (byId) return id === byId[1];
  if (/^\d+$/.test(query) && id === query) return true;
  return [item.originalTitle,item.translatedTitle,item.title,...(item.members||[]).flatMap(work=>[work.title,work.originalTitle])]
    .some(title => normalizeShelfSearch(title).includes(query));
}
function paintSavedControls() {
  $$('[data-shelf-id]').forEach(button => { const item = savedSeries.get(button.dataset.shelfId), action = button.dataset.shelfAction; paintShelfStatus(button,action,shelfStateSelected(item,action),item?.originalTitle || item?.title || ''); });
  $$('[data-movie-save]').forEach(button => { const yes=!!movieFavorites.get(button.dataset.movieSave)?.favorite;button.textContent=button.dataset.compact==='true'?(yes?'★':'☆'):(yes?'★ 已收藏':'☆ 收藏');button.setAttribute('aria-pressed',String(yes));button.title=yes?'取消收藏':'收藏';button.setAttribute('aria-label',button.title); });
}
function scheduleShelfRefresh() { clearTimeout(shelfRefreshTimer); shelfRefreshTimer = setTimeout(loadShelf, 1500); }
let progressEditingId = null;
let progressEditingSeed = null;
function openProgressDialog(id, seed) {
  const saved = savedSeries.get(String(id));
  const item = saved || seed; if (!item) return;
  progressEditingId = String(id);
  progressEditingSeed = saved ? null : seed;
  $('#progress-series').textContent = item.originalTitle || item.title || `TMDb ${id}`;
  $('#progress-season').value = String(item.season ?? 1);
  $('#progress-episode').value = String(item.episode ?? 1);
  $('#progress-feedback').textContent = '';
  $('#progress-dialog').showModal(); $('#progress-season').focus();
}
async function archiveShelfItem(id, restore = false) {
  const item = savedSeries.get(String(id)); if (!item) return;
  const name = item.originalTitle || item.title || `TMDb ${id}`;
  if (!restore && !confirm(`📦 归档「${name}」？所有进度、评分和时间线保留，可在归档列表中恢复；网盘文件不变。`)) return;
  const data = await api('/api/tmdb/shelf', {id:String(id),action:restore?'restore':'archive',confirm:true});
  renderShelf(data.items); if (data.artwork_pending) scheduleShelfRefresh();
  toast(restore?'✓ 已恢复到我的剧集':'📦 已归档，可在归档列表中恢复');
}
async function loadShelf() {
  clearTimeout(shelfRefreshTimer);
  try { const data = await api('/api/tmdb/shelf'); seriesShelfLoaded=true; shelfMetadataPending=!!data.artwork_pending; renderShelf(data.items); if (shelfMetadataPending) scheduleShelfRefresh(); }
  catch (error) { if(shelfKind==='tv')$('#series-shelf-list').textContent = `收藏读取失败：${error.message}`; }
}
const namerQueue = new Map();
let namerBatchPlans = [];
const activeBatches = new Map();
const jobCards = new Map();
const submittedPaths = () => new Set([...activeBatches.values()].flat());
let batchPreviewBuilding = false;
try {
  const data = JSON.parse(globalThis.sessionStorage?.getItem('namer-resource-queue-v1') || '{}');
  for (const row of (Array.isArray(data.selection) ? data.selection : []).slice(0,330)) {
    if (typeof row?.path === 'string' && /^\/(115|123|Baidu|GuangYa)\/[^/]+\/.+/.test(row.path) && ['tv','movie','collection'].includes(row.kind)) namerQueue.set(row.path,row);
  }
  const savedBatches = Array.isArray(data.activeBatches) ? data.activeBatches.slice(0,10) : [[data.activeBatchId,data.activeBatchPaths]];
  for (const pair of savedBatches) if(Array.isArray(pair)&&/^[0-9a-f]{16}$/.test(pair[0]||'')&&Array.isArray(pair[1])) activeBatches.set(pair[0],pair[1].slice(0,30));
} catch {}
function persistQueue() {
  try { globalThis.sessionStorage?.setItem('namer-resource-queue-v1',JSON.stringify({selection:[...namerQueue.values()],activeBatches:[...activeBatches]})); } catch {}
}
const basePath = location.pathname.startsWith('/media-tools') ? '/media-tools' : '';
const mediaPathGroups = [
  {label:'115', root:'115'},
  {label:'光鸭', root:'GuangYa'},
  {label:'123', root:'123'},
  {label:'百度', root:'Baidu'},
];
const tvDirectories = ['01美', '01中', '01韩', '01日', '01台', '01英', '01欧'];
const movieDirectories = ['01国', '01外'];
const animeDirectories = {115:['01中','01日','01美'], GuangYa:['01中','01日'], 123:['01中'], Baidu:['01中','01日']};

let themeMode='auto';
try { const stored=localStorage.getItem('namer.theme.v1'); if(['auto','light','dark'].includes(stored))themeMode=stored; } catch {}
function applyScene() {
  const hour = new Date().getHours();
  const automatic = hour < 5 || hour >= 21 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : 'evening';
  const scene = globalThis.namerScene?.(themeMode) || (themeMode==='dark'?'night':themeMode==='light'?'day':automatic);
  document.documentElement.dataset.scene = scene;
  const colors = { morning:'#fff5e9', day:'#edf5fb', evening:'#f7eef4', night:'#090b10' };
  document.querySelector('meta[name="theme-color"]').content = colors[scene];
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
}

function toast(message, error = false) {
  const el = $('#toast');
  el.textContent = message;
  el.className = `toast show${error ? ' error' : ''}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.className = 'toast', 3300);
}

async function api(path, payload) {
  const options = payload ? { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload) } : {};
  const response = await fetch(`${basePath}${path}`, options);
  let data;
  try { data = await response.json(); } catch { data = {error: `服务返回 ${response.status}`}; }
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data;
}

function loading(target, text = '正在查询') {
  target.className = 'result-space empty-state loading';
  target.innerHTML = `<p>${escapeHtml(text)}</p>`;
}

function fail(target, error) {
  target.className = 'result-space empty-state';
  target.innerHTML = `<span class="empty-icon">!</span><p>${escapeHtml(error.message || error)}</p>`;
  toast(error.message || String(error), true);
}

let currentDrive = mediaPathGroups[0].root;
try {
  const savedDrive = globalThis.sessionStorage?.getItem('namer-current-drive');
  if (mediaPathGroups.some(provider => provider.root === savedDrive)) currentDrive = savedDrive;
} catch {}
function presetMarkup() {
  return mediaPathGroups.map(provider => `<details class="preset-provider" name="namer-drive" data-provider="${provider.root}"${provider.root === currentDrive ? ' open' : ''}>
    <summary><strong>${provider.label}</strong><small class="provider-count" hidden></small></summary>
    <div class="preset-directory-list">
      <span class="preset-type">剧集</span>
      ${tvDirectories.map(name => `<button type="button" data-kind="tv" data-path="/${provider.root}/00剧/${name}/">${name}</button>`).join('')}
      <span class="preset-type">电影</span>
      ${movieDirectories.map(name => `<button type="button" data-kind="movie" data-path="/${provider.root}/00影/${name}/">${name}</button>`).join('')}
      <details class="preset-collapsed"><summary>综艺</summary></details>
      <details class="preset-collapsed"><summary>动漫</summary>
        ${(animeDirectories[provider.root] || []).map(name => `<button type="button" data-kind="tv" data-path="/${provider.root}/00漫/${name}/">${name}</button>`).join('')}
      </details>
    </div>
  </details>`).join('');
}

$('#namer-presets').innerHTML = presetMarkup();

let home;
let closeSearchTrailer;
function switchView(name) {
  const history = name === 'detective';
  if (history) name = 'tmdb';
  if (name === 'emby') name = 'namer';
  if (!Object.hasOwn(titles, name)) name = 'home';
  if (name !== 'tmdb') {closeSearchTrailer?.();closeSearchTrailer=undefined;}
  $$('.nav-item').forEach(item => {
    const active = item.dataset.view === name;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
  $$('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
  $('#page-title').textContent = titles[name];
  document.documentElement.dataset.view = name;
  if (name === 'namer') loadActualPresets();
  if (location.hash !== '#' + name) location.hash = name;
  home?.setActive(name === 'home');
  if (history) $('#tmdb-history').open = true;
}

$$('.nav-item').forEach(item => item.addEventListener('click', () => switchView(item.dataset.view)));
$$('[data-nav]').forEach(item => item.addEventListener('click', () => { switchView(item.dataset.nav); globalThis.scrollTo?.(0,0); }));

$('#open-scope-rescan').addEventListener('click', async () => {
  const panel = $('#scope-rescan'), select = $('#scope-rescan-select');
  $('#scope-rescan-result').textContent = '正在读取分类…';
  if (!panel.open) panel.showModal();
  try {
    const data = await api('/api/library/scopes');
    select.replaceChildren(...data.scopes.map(path => { const option=document.createElement('option');option.value=path;option.textContent=path;return option; }));
    $('#scope-rescan-result').textContent = '只读取所选分类的直接子目录。';
  } catch (error) { $('#scope-rescan-result').textContent = error.message; }
});
$('#scope-rescan-close').addEventListener('click', () => $('#scope-rescan').close());
$('#scope-rescan-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('#scope-rescan-submit'), status = $('#scope-rescan-result');
  button.disabled = true;
  status.textContent = '正在读取目录…';
  try {
    const result = await api('/api/library/rescan',{path:$('#scope-rescan-select').value});
    status.textContent = `已校准 ${result.directoryCount} 个目录`;
    if (detail.open && editionDetailItem) {
      $('#scope-rescan').close();
      openEditionDetail(editionDetailItem,editionDetailOpener);
    }
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});

function editionImage(path, size = 'w342') {
  return /^\/[A-Za-z0-9_-]+\.(?:jpg|png|webp)$/.test(path || '') ? `https://image.tmdb.org/t/p/${size}${path}` : '';
}
let editionDetailRevision = 0, editionDetailOpener, editionDetailItem, editionDetailScroll = 0, editionDetailNavigated = false;
const detail = $('#work-detail');
function configureTrailer(item,revision){
  const play=$('#work-detail-trailer'), panel=$('#work-trailer-panel');
  play.hidden=item.kind!=='tv';
  bindTrailer(play,panel,item,()=>revision===editionDetailRevision&&detail.open);
}
function bindTrailer(play,panel,item,isCurrent,onOpen){
  let request=0;
  const close=()=>{request++;panel.replaceChildren();panel.hidden=true;play.disabled=false;play.setAttribute('aria-expanded','false');};
  close();
  play.onclick=async()=>{
    if(play.disabled)return;
    if(!panel.hidden){close();return;}
    onOpen?.(close);
    const pending=++request;
    panel.hidden=false;play.setAttribute('aria-expanded','true');play.disabled=true;panel.textContent='正在读取预告片…';
    const stillCurrent=()=>pending===request&&isCurrent();
    try{
      const data=await api('/api/watch/trailer',{tmdb_id:item.id,kind:item.kind});
      if(!stillCurrent())return;
      const key=data?.trailer?.key;
      if(data?.trailer?.site!=='YouTube'||!/^[\w-]{11}$/.test(key||'')){
        panel.textContent='TMDb 暂无可播放的预告片。';return;
      }
      const frame=document.createElement('iframe');frame.title=item.title+' · 预告片';
      frame.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';
      frame.setAttribute('allowfullscreen','');frame.referrerPolicy='strict-origin-when-cross-origin';
      frame.src=`https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0`;
      const link=document.createElement('a');link.className='mini-button';link.textContent='在 YouTube 打开';
      link.href=`https://www.youtube.com/watch?v=${key}`;link.target='_blank';link.rel='noopener noreferrer';
      panel.replaceChildren(frame,link);
    }catch(error){if(stillCurrent())panel.textContent='预告片暂时无法读取，收起后可重试。';}
    finally{if(stillCurrent())play.disabled=false;}
  };
}
function miniAction(text, run) {
  const button = document.createElement('button');
  button.type = 'button';button.className = 'mini-button';button.textContent = text;button.onclick = run;
  return button;
}
function appendTmdbRating(host,item){
  const id=String(item.tmdbId||item.id||'');
  if(!/^[1-9]\d{0,8}$/.test(id))return;
  const chip=document.createElement('span');
  chip.className='tmdb-id-chip';chip.textContent='TMDb '+id;
  host.append(chip);
  if(Number(item.rating)>0){
    const score=document.createElement('span');score.textContent='★ '+Number(item.rating).toFixed(1);host.append(score);
  }
}
function collectionPickButton(item){
  const button=miniAction('🗂️',()=>collectionUI?.pick(item));
  button.title='加入自定义合集';button.setAttribute('aria-label',button.title);
  return button;
}
function memberWatchRecord(work){
  return (work.kind==='tv'?savedSeries:movieFavorites).get(String(work.id));
}
function collectionMemberArtwork(work){
  const saved=memberWatchRecord(work);
  return {poster:editionImage(saved?.posterPath||work.posterPath,'w154'),
    logo:editionImage(saved?.logoPath||work.logoPath,'w300'),rating:saved?.rating||work.rating};
}
function paintCollectionNetworks(host,work,beforeNavigate){
  const saved=memberWatchRecord(work);
  const source=workNetworks(saved).length?saved:work;
  const paint=item=>paintNetworkButtons(host,item,{compact:true,beforeNavigate});
  if(workNetworks(source).length){paint(source);return;}
  if(!globalThis.IntersectionObserver||!/^\d{1,9}$/.test(String(work.id)))return;
  const observer=new IntersectionObserver(entries=>{
    if(!entries.some(e=>e.isIntersecting))return;
    observer.disconnect();
    if(host.isConnected)queueCollectionNetwork(host,work.id,paint);
  });
  observer.observe(host.parentElement);
  return ()=>observer.disconnect();
}
const collectionNetworkQueue=[];
let collectionNetworkActive=0;
function queueCollectionNetwork(host,id,paint){
  collectionNetworkQueue.push({host,id,paint});
  drainCollectionNetworks();
}
function drainCollectionNetworks(){
  while(collectionNetworkActive<2&&collectionNetworkQueue.length){
    const {host,id,paint}=collectionNetworkQueue.shift();
    if(!host.isConnected)continue;
    ++collectionNetworkActive;
    getSeriesSummary(String(id)).then(data=>{if(host.isConnected)paint(data);}).catch(()=>{}).finally(()=>{
      --collectionNetworkActive;drainCollectionNetworks();
    });
  }
}
function collectionWatchProgress(item){
  const unique=new Map((item.members||[]).map(work=>[work.kind+':'+work.id,work]));
  const members=[...unique.values()];
  const ready=members.every(work=>work.kind==='tv'?seriesShelfLoaded:movieFavoritesLoaded);
  return {total:members.length, watched:ready?members.filter(work=>memberWatchRecord(work)?.watched===true).length:null};
}
function paintCollectionCompletion(host,item){
  const {total,watched}=collectionWatchProgress(item);
  host.hidden=!total;
  host.innerHTML=total?heatmapRow({label:'已看',value:watched,total,style:'collection',limit:24}):'';
}
function paintCollectionProgress(host,work){
  const current=memberWatchRecord(work)||{};
  const label=document.createElement('span');label.className='meta';
  const position=current.episode!=null?`S${String(current.season??0).padStart(2,'0')}E${String(current.episode).padStart(2,'0')}`:'';
  label.textContent=[shelfStatusTypes[watchChoice(current)]?.label, position].filter(Boolean).join(' · ') || '未记录';
  host.replaceChildren(label);
  if(work.kind==='tv'){
    const edit=miniAction('✏️ 进度',()=>openProgressDialog(work.id,work));host.append(edit);
    if(Number.isInteger(current.season)&&Number.isInteger(current.episode)){
      const marks=document.createElement('div');marks.className='collection-progress-bars';marks.innerHTML=progressMarkup(current);host.append(marks);
    }
  }else{
    const selected=shelfStateSelected(current,'watched');
    const edit=miniAction(selected?'↩ 取消已看':'✅ 标记已看',()=>updateOtherShelf(work,'watched',!selected,edit));
    host.append(edit);
  }
}
async function updateOtherShelf(item, action, enabled, button) {
  if(button.disabled)return;
  button.disabled=true;
  try{
    if(item.kind==='collection'){
      const reply=await api('/api/shelf/collections',{id:item.id,action,enabled});
      applyCollections(reply.items);
    } else {
      const reply=await api('/api/work/favorites',{
        id:String(item.id), action, enabled, title:item.title, year:item.year,
        posterPath:item.posterPath || item.poster_path || item.poster,
        backdropPath:item.backdropPath || item.backdrop_path || item.backdrop,
        originalTitle:item.originalTitle || item.original_title
      });
      movieFavorites=new Map(reply.items.map(row=>[String(row.id),row]));
      renderShelf([...savedSeries.values()]);
      if(detail.open && editionDetailItem?.kind==='movie' && editionDetailItem.id===String(item.id)){
        setDetailFavorite(editionDetailItem);
        $('#work-detail-track').replaceChildren(otherShelfActions(editionDetailItem),collectionPickButton(editionDetailItem));
      }
    }
    toast(action==='archive'?'已归档':action==='restore'?'已恢复':'观看状态已更新');
  }catch(error){toast(error.message,true);}
  finally{button.disabled=false;}
}
function otherShelfActions(item){
  const states=item.kind==='collection'?collectionItems:movieFavorites;
  const saved=states.get(String(item.id))||{};
  const host=document.createElement('div');host.className='movie-shelf-actions';
  for(const action of ['queued','watching','watched','dropped']){
    const {icon,label}=shelfStatusTypes[action], enabled=shelfStateSelected(saved,action);
    const b=miniAction(icon,()=>updateOtherShelf(item,action,!enabled,b));
    b.title=enabled?'取消'+label:label;b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(enabled));
    host.append(b);
  }
  if(saved.id){
    const b=miniAction(saved.shelfHidden?'↩️':'📦',()=>updateOtherShelf(item,saved.shelfHidden?'restore':'archive',true,b));
    b.title=saved.shelfHidden?'恢复':'归档';b.setAttribute('aria-label',b.title);host.append(b);
  }
  return host;
}
function editionCoverCard(item) {
  const series = item.kind === 'tv';
  const collection = item.kind === 'collection';
  const hasProgress = series && item.season !== undefined && item.episode !== undefined;
  const card = document.createElement('article');
  card.className = 'cover-card' + (series ? ' series-cinema' : '') + (hasProgress ? ' series-has-progress' : '');
  const name = item.originalTitle || item.title || item.translatedTitle || ('TMDb ' + item.id);
  const open = document.createElement('button');open.className = 'cover-card-open';open.type = 'button';
  open.dataset.workkey = item.kind + ':' + item.id;
  open.onclick = () => collection ? collectionUI?.show(item) : openEditionDetail({...item,title:name},open);
  const frame = document.createElement('span');frame.className = 'cover-banner';frame.setAttribute('aria-hidden','true');
  const addCover = (backdrop) => {
    const path = backdrop ? editionImage(item.backdropPath || item.backdrop,'w780') : editionImage(item.posterPath || item.poster,'w154');
    if (!path) return false;
    const image = document.createElement('img');image.alt='';image.loading='lazy';image.decoding='async';
    image.className = backdrop ? 'cover-backdrop' : 'cover-poster';image.src=path;
    image.onerror = () => { image.remove(); if (backdrop) addCover(false); };frame.append(image);return true;
  };
  const mosaic=collection&&item.source==='custom' ? (item.members||[]).flatMap(work=>{
    const saved=(work.kind==='tv'?savedSeries:movieFavorites).get(String(work.id));
    const path=editionImage(saved?.posterPath || work.posterPath,'w342');
    return path?[path]:[];
  }).slice(0,3) : [];
  const customCover=collection&&globalThis.namerCollectionCover?.(item.id);
  if(customCover){
    const image=document.createElement('img');image.className='cover-backdrop';image.alt='';image.loading='lazy';
    image.src=customCover;image.onerror=()=>{image.remove();if(!addCover(true))addCover(false)};frame.append(image);
  } else if(mosaic.length){
    frame.classList.add('collection-mosaic');
    for(const url of mosaic){
      const image=document.createElement('img');image.alt='';image.src=url;image.loading='lazy';image.decoding='async';
      image.onerror=()=>image.remove();frame.append(image);
    }
  } else if (!addCover(true)) addCover(false);
  const title = document.createElement('strong');title.className='cover-card-title';title.title=name;
  const text = document.createElement('span');text.textContent=name;title.append(text);
  const logoUrl = item.kind === 'tv' ? editionImage(item.logoPath,'w300') : '';
  if (logoUrl) {
    const logo = document.createElement('img');
    logo.className='series-title-logo';logo.alt='';logo.loading='lazy';logo.decoding='async';
    logo.onload = () => { title.classList.add('has-series-logo');text.className='sr-only'; };
    logo.onerror = () => { logo.remove();title.classList.remove('has-series-logo');text.className=''; };
    logo.src=logoUrl;title.append(logo);
  }
  const meta = document.createElement('small');meta.className='cover-meta';
  meta.textContent = collection ? `${item.source==='tmdb'?'TMDb 合集':'自定义合集'} · ${item.members?.length || 0} 部`
    : [item.year,series?'剧集':'电影'].filter(Boolean).join(' · ');
  appendTmdbRating(meta,item);
  open.append(frame,title);
  if (series && item.translatedTitle && item.translatedTitle !== name) {
    const translated = document.createElement('span');translated.className='cover-translated';translated.textContent=item.translatedTitle;open.append(translated);
  }
  open.append(meta);
  if (series) {
    const badges = document.createElement('span');badges.className='shelf-badges cover-badges';
    if (item.certification) {
      const badge = document.createElement('span');badge.className='shelf-badge rating-'+ratingTone(item.certification);
      badge.textContent=[item.certificationCountry,item.certification].filter(Boolean).join(' · ');badges.append(badge);
    }
    for (const genre of shelfGenreLabels(item)) {
      const badge = document.createElement('span');badge.className='shelf-badge genre-'+genreTone(genre);badge.textContent=genre;badges.append(badge);
    }
    if (badges.children?.length) open.append(badges);
    const counts = [Number.isInteger(item.season_count) ? `${item.season_count} 季` : '',
                    Number.isInteger(item.episode_count) ? `正式集 ${item.episode_count} 集` : '',
                    item.has_specials ? '另含特别篇' : ''].filter(Boolean);
    if (counts.length) {
      const line = document.createElement('small');line.className='cover-counts';line.textContent=counts.join(' · ');open.append(line);
    }
  }
  const tools = document.createElement('div');tools.className='cover-card-tools';
  if(series)addNetworkButtons(tools,item);
  if(collection){
    const summary=document.createElement('div');summary.className='collection-completion';
    paintCollectionCompletion(summary,item);tools.append(summary);
  }
  const selectedState=watchChoice(item);
  const statuses = [item.shelfHidden?'已归档':'', selectedState==='watched'&&series?'全剧已看':shelfStatusTypes[selectedState]?.label,
    item.favorite?'已收藏':''].filter(Boolean);
  const state = document.createElement('span');state.className='cover-status';state.textContent=statuses.join(' · ') || '未标记观看';
  tools.append(state);
  const favorite = miniAction(item.favorite ? '★' : '☆',() => collection ? updateOtherShelf(item,'favorite',!item.favorite,favorite) : editionFavorite(item,favorite));
  favorite.setAttribute('aria-label', item.favorite ? '取消收藏' : '收藏');
  favorite.title=item.favorite?'取消收藏':'收藏';
  favorite.setAttribute('aria-pressed',String(!!item.favorite));
  if (series) {
    const entries = Object.entries(item.seasonCompletions || {}).sort((a,b) => String(b[1]?.watchedDate || '').localeCompare(String(a[1]?.watchedDate || '')));
    const record = item.watched ? item : entries[0]?.[1];
    if (record?.watchedDate) {
      const scope = item.watched ? null : Number(entries[0][0]);
      const date = miniAction(['📅 '+completionLabel(scope),record.watchedDate,personalStars(record.personalStars)].filter(Boolean).join(' · '),
                              () => openWatchedDate(item.id,name,scope));
      date.className='cover-watch-date';date.title='编辑完看日期和评分';tools.append(date);
    }
    const iconAction = (glyph,label,run) => {
      const button=miniAction(glyph,run);button.title=label;button.setAttribute('aria-label',label);return button;
    };
    const actions = shelfActions(item.id,name);
    const extraFavorite = actions.querySelector('[data-shelf-action="favorite"]');
    if (extraFavorite) actions.removeChild(extraFavorite);
    actions.classList.add('cover-icon-actions');
    for (const action of actions.children) {
      if (!action.dataset.shelfAction) continue;
      action.dataset.compact='true';const key=action.dataset.shelfAction;
      paintShelfStatus(action,key,shelfStateSelected(item,key),name);
    }
    actions.append(iconAction('🎬','查询单集',() => openEpisodeDialog(item.id,name)),
                   iconAction('🖼️','源数据与图片',() => {switchView('tmdb');loadSource(item.id)}),
                   iconAction('✏️','录入观看进度',() => openProgressDialog(item.id)),
                   collectionPickButton(item),
                   iconAction(item.shelfHidden?'↩️':'📦',item.shelfHidden?'恢复':'归档',() => archiveShelfItem(item.id,!!item.shelfHidden).catch(error => toast(error.message,true))),
                   pinButton('tmdb-shelf:'+shelfFilter,String(item.id),() => renderShelf([...savedSeries.values()])),
                   favorite);
    tools.append(actions);
  } else {
    tools.append(otherShelfActions(item),favorite);
    if(collection)tools.append(pinButton(collectionPinScope(shelfFilter),String(item.id),() => {
      const restoreFocus=tools.contains?.(document.activeElement);
      renderShelf([...savedSeries.values()]);
      if(restoreFocus){
        const replacement=Array.from($('#series-shelf-list').children).find(row=>row.firstElementChild?.dataset.workkey===open.dataset.workkey);
        replacement?.querySelector('.item-pin')?.focus({preventScroll:true});
      }
    }));
    else tools.append(collectionPickButton(item));
  }
  card.append(open,tools);
  if (hasProgress) {
    const progress = document.createElement('div');progress.className='series-card-progress';progress.innerHTML=progressMarkup(item);card.append(progress);
  }
  return card;
}
function editionFavorite(item, button, allowUndo = true) {
  const enabled = item.kind === 'movie' ? !movieFavorites.get(String(item.id))?.favorite : !savedSeries.get(String(item.id))?.favorite;
  return setEditionFavorite(item,enabled,button,allowUndo);
}
async function setEditionFavorite(item, enabled, button, allowUndo) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const movie = item.kind === 'movie';
    const data = movie ? await api('/api/work/favorites',{id:String(item.id),enabled,title:item.title,year:item.year,posterPath:item.posterPath || item.poster_path || item.poster,backdropPath:item.backdropPath || item.backdrop_path,originalTitle:item.originalTitle || item.original_title})
      : await api('/api/tmdb/shelf', {id:String(item.id),action:'favorite',enabled,title:item.originalTitle || item.original_title || item.title});
    if (movie) movieFavorites = new Map(data.items.map(saved => [String(saved.id),saved]));
    renderShelf(movie ? [...savedSeries.values()] : data.items);
    if (detail.open && editionDetailItem?.id === String(item.id) && editionDetailItem.kind === item.kind) setDetailFavorite(editionDetailItem);
    if (data.artwork_pending) scheduleShelfRefresh();
    const inline = detail.open ? $('#work-detail-feedback') : null;
    const message = enabled ? '已收藏' : '已取消收藏';
    if (inline) inline.textContent = message;
    else toast(message);
    if (!enabled && allowUndo) {
      (inline || $('#toast')).append(miniAction('撤销', () => setEditionFavorite(item,true,null,false)));
      if (!inline) { clearTimeout(toast.timer); toast.timer = setTimeout(() => $('#toast').className = 'toast', 8500); }
    }
  } catch (error) {
    if (detail.open) $('#work-detail-feedback').textContent = error.message;
    else toast(error.message,true);
  }
  finally { if (button) button.disabled = false; }
}
function setDetailFavorite(item) {
  const button = $('#work-detail-save');
  const selected = item.kind === 'movie' ? !!movieFavorites.get(String(item.id))?.favorite : !!savedSeries.get(String(item.id))?.favorite;
  button.disabled = item.kind === 'movie' && !movieFavoritesLoaded;
  button.textContent = selected ? '取消收藏' : '收藏';
  button.setAttribute('aria-pressed',String(selected));
  button.onclick = () => editionFavorite(item,button);
}
const parentalGuideSnapshots = new Map([
  ['tv:71912',{imdbId:'tt5180504',levels:[['severe',1439],['severe',831],['moderate',530],['mild',631],['moderate',449]]}],
]);
const parentalGuideCategories=['性与裸露','暴力与血腥','粗俗语言','酒精、毒品与吸烟','恐怖与激烈场面'];
const parentalGuideLevels={severe:'严重',moderate:'中等',mild:'轻微'};
function paintParentalGuide(host,{kind,id,imdbId},loading=false){
  const snapshot=parentalGuideSnapshots.get(kind+':'+id);
  const ident=/^tt[0-9]{7,12}$/.test(imdbId||'')?imdbId:snapshot?.imdbId;
  host.replaceChildren();
  if(snapshot){
    const tiles=document.createElement('dl');tiles.className='parental-guide-tiles';
    snapshot.levels.forEach(([level,count],i)=>{
      const tile=document.createElement('div');tile.className='parental-guide-tile parental-'+level;
      const title=document.createElement('dt');title.textContent=parentalGuideCategories[i];
      const grade=document.createElement('dd');grade.textContent=parentalGuideLevels[level]+'（'+count.toLocaleString('zh-CN')+' 票）';
      tile.append(title,grade);tiles.append(tile);
    });
    host.append(tiles);
  }
  const source=document.createElement('p');source.className='meta parental-guide-source';
  source.textContent=snapshot?'截图快照 · 全剧各类别投票，非实时数据。'
    :ident?'站内暂无分类投票数据。':loading?'正在核对 IMDb 条目…':'暂无可核对的 IMDb 家长指南链接。';
  if(ident){
    const link=document.createElement('a');link.href='https://www.imdb.com/title/'+ident+'/parentalguide/';
    link.target='_blank';link.rel='noopener noreferrer';link.textContent='查看 IMDb 家长指南';
    source.append(' ',link);
  }
  host.append(source);
}
function paintWorkDetailTitle(heading,title,path) {
  const label=document.createElement('span');label.textContent=title;
  heading.replaceChildren(label);
  const url=editionImage(path,'w500');
  if(!url)return;
  const logo=document.createElement('img');
  logo.className='work-detail-title-logo';logo.alt='';logo.hidden=true;logo.decoding='async';
  logo.onload=()=>{logo.hidden=false;label.className='sr-only';};
  logo.onerror=()=>{logo.remove();label.className='';};
  heading.append(logo);logo.src=url;
}
function openEditionDetail(input, opener) {
  const kind = input.kind === 'movie' ? 'movie' : 'tv';
  const id = String(input.id || '');
  if (!/^[1-9]\d{0,8}$/.test(id)) return;
  const item = {...input,kind,id,title:input.title || input.originalTitle || input.original_title || '作品'};
  const parentalGuide=$('#work-parental-guide');
  paintParentalGuide(parentalGuide,item,true);
  editionDetailItem = item;
  const revision = ++editionDetailRevision;
  configureTrailer(item,revision);
  editionDetailOpener = opener || document.activeElement;
  if (!detail.open) editionDetailScroll = globalThis.scrollY || 0;
  $('#work-detail-feedback').textContent = '';
  detail.dataset.id = id;
  globalThis.AveCoveSubtitleGroups?.render($('#work-detail-subtitle-groups'),kind,id);
  const heading=$('#work-detail-title');
  const knownLogo=input.logoPath || (kind==='tv' ? savedSeries.get(id)?.logoPath : '');
  paintWorkDetailTitle(heading,item.title,knownLogo);
  const artwork = $('#work-detail-art');
  const setArtwork = (work) => {
    const backdrop = editionImage(work.backdropPath || work.backdrop_path || work.backdrop,'w780');
    const poster = editionImage(work.posterPath || work.poster_path || work.poster,'w342');
    const load = (url, isPoster) => {
      artwork.hidden = !url;
      artwork.dataset.poster = String(isPoster);
      if (!url) { artwork.removeAttribute('src'); return; }
      artwork.onerror = () => { if (revision === editionDetailRevision) load(isPoster ? '' : poster,true); };
      if (artwork.getAttribute('src') !== url) artwork.src = url;
    };
    load(backdrop || poster,!backdrop);
  };
  setArtwork(item);
  const setMeta = (year, original) => {
    const meta=$('#work-detail-meta');
    meta.textContent=[kind==='tv'?'剧集':'电影',year,original&&original!==item.title?original:''].filter(Boolean).join(' · ');
    appendTmdbRating(meta,item);
  };
  setMeta(item.year,item.originalTitle || item.original_title);
  const networks=$('#work-detail-networks');
  paintNetworkButtons(networks,kind==='tv'?(input.networks?input:savedSeries.get(id)):null);
  const overview = $('#work-detail-overview');
  overview.textContent = item.overview || '正在读取简介…';
  const link = $('#work-detail-tmdb');
  link.href = `https://www.themoviedb.org/${kind}/${id}`;
  const episode = $('#work-detail-episode');episode.hidden = kind !== 'tv';
  episode.onclick = () => { detail.close(); openEpisodeDialog(id,item.title); };
  const track = $('#work-detail-track');track.replaceChildren();
  if (kind === 'tv') {
    const states = shelfActions(id,item.title);
    states.querySelector('[data-shelf-action="favorite"]')?.remove();
    track.append(states);
    if (savedSeries.has(id)) track.append(miniAction('录入进度',() => { detail.close(); openProgressDialog(id); }));
  } else track.append(otherShelfActions(item));
  track.append(collectionPickButton(item));
  setDetailFavorite(item);
  const resources = $('#work-detail-resources');
  globalThis.NamerStudio?.configureVersions({api,kind,id,label:providerLabel,enabled:false});
  resources.textContent = '正在查询本地目录索引…';
  if (!detail.open) detail.showModal();
  $('#work-detail-close').focus();
  api(`/api/work/detail?kind=${kind}&id=${id}`).then(work => {
    if (revision !== editionDetailRevision || !detail.open) return;
    Object.assign(item, Object.fromEntries(Object.entries(work).filter(([,value]) => value != null && value !== '')));
    paintParentalGuide(parentalGuide,item);
    paintWorkDetailTitle(heading,item.title,knownLogo);
    if(!knownLogo) {
      const language=encodeURIComponent(work.artworkLanguage||'');
      api(`/api/work/logo?kind=${kind}&id=${id}&language=${language}`).then(result=>{
        if(revision===editionDetailRevision&&detail.open&&result.logoPath)paintWorkDetailTitle(heading,item.title,result.logoPath);
      }).catch(()=>{});
    }
    setArtwork(item);
    setMeta(work.year || item.year,work.originalTitle || item.originalTitle || item.original_title);
    if(kind==='tv'&&Array.isArray(work.networks))paintNetworkButtons(networks,item);
    overview.textContent = work.overview || item.overview || '暂无简介';
  }).catch(() => {
    if (revision !== editionDetailRevision || !detail.open) return;
    overview.textContent = item.overview || '简介暂不可用';
    paintParentalGuide(parentalGuide,item);
  });
  api('/api/library/search',{query:id,kind,index_only:true}).then(result => {
    if (revision !== editionDetailRevision || !detail.open) return;
    if (result.matches?.length > 1) globalThis.NamerStudio?.configureVersions({api,kind,id,label:providerLabel,enabled:true});
    if (!result.matches?.length) {
      resources.textContent = '目录索引暂未找到资源。 ';
      resources.append(miniAction('选目录核对',() => $('#open-scope-rescan').click()));
      return;
    }
    const label = document.createElement('p');label.className='meta';label.textContent='目录缓存已命中';
    resources.replaceChildren(label,...result.matches.slice(0,8).map(match => {
      const row = document.createElement('p');row.className = 'detail-path';row.textContent = match.path + ' ';
      const verify = miniAction('核对并入队',async () => {
        verify.disabled = true;
        try {
          const current = await api('/api/library/verify',{kind,id,path:match.path});
          if (revision !== editionDetailRevision || !detail.open) return;
          if (!current.exists) { verify.textContent = '原目录已失效'; return; }
          addNamerItems([{path:match.path,kind,name:match.name || item.title,provider:match.provider}]);
          if (namerQueue.has(match.path)) { verify.textContent = '已加入队列'; toast('已加入改名队列'); return; }
        } catch (error) { toast(error.message,true); }
        if (revision === editionDetailRevision) verify.disabled = false;
      });
      row.append(verify);return row;
    }));
  }).catch(() => { if (revision === editionDetailRevision && detail.open) resources.textContent = '目录暂不可用'; });
}
$('#work-detail-close').addEventListener('click', () => detail.close());
detail.addEventListener('close', () => {
  ++editionDetailRevision;
  const trailer=$('#work-trailer-panel');trailer.replaceChildren();trailer.hidden=true;
  if(editionDetailNavigated){editionDetailNavigated=false;return;}
  if ($('#episode-dialog').open) return;
  const key = editionDetailItem ? editionDetailItem.kind + ':' + editionDetailItem.id : null;
  const focus = editionDetailOpener?.isConnected ? editionDetailOpener : key && $(`.view.active [data-workkey="${key}"]`);
  (focus || $('.view.active button'))?.focus({preventScroll:true});
  globalThis.scrollTo?.(0, editionDetailScroll);
});
const screenArea = globalThis.visualViewport;
if (screenArea) {
  const adjustForKeyboard = () => {
    const input = document.activeElement;
    const offset = input?.matches('input:not([type=checkbox]), textarea') && screenArea.scale <= 1.01
      ? Math.max(0, document.documentElement.clientHeight - screenArea.height - screenArea.offsetTop) : 0;
    document.documentElement.style.setProperty('--keyboard-offset', `${offset > 60 ? Math.round(offset) : 0}px`);
    if (offset > 60 && input.getBoundingClientRect().bottom > screenArea.height + screenArea.offsetTop - 128) {
      input.scrollIntoView({block:'center'});
    }
  };
  screenArea.addEventListener('resize',adjustForKeyboard);
  document.addEventListener('focusout',() => setTimeout(adjustForKeyboard,0));
}
let tmdbRequestNumber = 0, libraryRequestNumber = 0;
const readSearch = () => ({query:$('#tmdb-query').value.trim(), year:$('#tmdb-year').value.trim(), kind:mediaKind});
const sameSearch = search => {
  const current = readSearch();
  return current.query === search.query && current.year === search.year && current.kind === search.kind;
};
function resetSearchResults() {
  ++tmdbRequestNumber; ++libraryRequestNumber;
  hideArtwork();
  const target = $('#tmdb-result');
  target.className = 'result-space empty-state';
  target.innerHTML = '<p>输入名称或 ID 开始查询</p>';
  const index = $('#library-search-result');
  index.className = 'availability-card idle';
  index.innerHTML = '<span>网盘匹配</span><strong>按片名或 TMDb ID 查找网盘目录</strong>';
}
$('#tmdb-query').addEventListener('input',resetSearchResults);
$('#tmdb-year').addEventListener('input',resetSearchResults);
$$('.segmented button').forEach(button => button.addEventListener('click', () => {
  $$('.segmented button').forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  mediaKind = button.dataset.kind;
  resetSearchResults();
}));

$('#tmdb-form').addEventListener('submit', async event => {
  event.preventDefault();
  const search = readSearch(), {query,kind} = search;
  if (!query) return;
  hideArtwork();
  const request = ++tmdbRequestNumber;
  if (kind === 'tv' && /^\d+$/.test(query)) return loadSource(query);
  const target = $('#tmdb-result');
  loading(target, '正在搜索 TMDb');
  try {
    const data = await api('/api/tmdb/search', {...search,skip_library:true});
    if (request !== tmdbRequestNumber || !sameSearch(search)) return;
    renderSearch(data.results, data.resolved_kind || mediaKind);
  } catch (error) {
    if (request !== tmdbRequestNumber || !sameSearch(search)) return;
    fail(target, error);
    const retry = document.createElement('button'); retry.className = 'mini-button';
    retry.type = 'button'; retry.textContent = '重试搜索'; retry.onclick = () => $('#tmdb-form').requestSubmit();
    target.append(retry);
  }
});

$('#library-search-button').addEventListener('click',checkLibrary);
async function checkLibrary() {
  const search = readSearch(), {query,kind} = search;
  const request = ++libraryRequestNumber;
  const target = $('#library-search-result');
  if (!query) {
    target.className = 'availability-card missing';
    target.innerHTML = '<span>网盘匹配</span><strong>请先输入资源名称</strong>';
    $('#tmdb-query').focus();
    return;
  }
  target.className = 'availability-card checking';
  target.innerHTML = '<span>网盘匹配</span><strong>正在检索目录…</strong>';
  try {
    let data = await api('/api/library/search', {query, kind, ...(/^\d+$/.test(query) ? {index_only:true} : {})});
    if (request !== libraryRequestNumber || !sameSearch(search)) return;
    if (!data.found && data.source === 'directory-index' && !/^\d+$/.test(query)) {
      try {
        const resolved = await api('/api/tmdb/search',search);
        if (resolved.library_match?.found && resolved.resolved_kind === kind) data = resolved.library_match;
      } catch {}
    }
    if (request === libraryRequestNumber && sameSearch(search)) renderLibrary(data);
  } catch (error) {
    if (request !== libraryRequestNumber || !sameSearch(search)) return;
    target.className = 'availability-card missing';
    target.innerHTML = '<span>网盘匹配</span><strong>网盘匹配失败</strong>';
    target.append(miniAction('重试网盘匹配',checkLibrary));
  }
}

function renderLibrary(data) {
    const target = $('#library-search-result'), matches = data.matches || [];
    target.className = `availability-card ${matches.length ? 'found' : 'missing'}`;
    target.innerHTML = `<div><span>网盘匹配</span><strong>${matches.length ? `找到 ${matches.length} 个目录` : '未找到匹配目录'}</strong></div>`;
    for (const item of matches) {
      const entry = document.createElement('details');entry.className='library-match';
      const summary = document.createElement('summary');
      summary.textContent = providerLabel(item.provider || item.path.split('/')[1]) + ' · ' + (item.name || item.path.split('/').filter(Boolean).at(-1));
      const path = document.createElement('code');path.textContent=item.path;
      entry.append(summary,path,miniAction('复制路径', async () => {
        try { await navigator.clipboard.writeText(item.path);toast('网盘路径已复制'); }
        catch { toast('无法复制，可展开后手动选取路径',true); }
      }));
      target.append(entry);
    }
}

function seriesInfoMarkup(data) {
  const seasons = data.seasons || [], ratings = data.content_ratings || [];
  const count = Number.isInteger(data.season_count) ? `${data.season_count} 季` : '季数暂无资料';
  const episodes = Number.isInteger(data.episode_count) ? ` · 正式集 ${data.episode_count} 集` : '';
  const types = [...(data.genres || []), ...(data.series_type ? [data.series_type] : [])];
  const ratingBadge = row => `<span class="content-rating">${escapeHtml(row.country)} · ${escapeHtml(row.rating)}</span>`;
  return `<section class="series-facts" aria-label="剧集季集、类型与内容分级"><div class="series-facts-heading"><strong>${count}${episodes}</strong>${data.has_specials ? '<small>特别篇单列，不计入季数</small>' : ''}</div><dl class="series-facts-meta"><div><dt>类型</dt><dd>${types.length ? types.map(escapeHtml).join(' · ') : 'TMDb 暂未提供'}</dd></div><div><dt>内容分级</dt><dd>${ratings.length ? ratings.slice(0,3).map(ratingBadge).join(' ') + (ratings.length > 3 ? `<details class="other-content-ratings"><summary>其他地区（${ratings.length-3}）</summary>${ratings.slice(3).map(ratingBadge).join(' ')}</details>` : '') : 'TMDb 暂未提供（不代表全年龄）'}</dd></div></dl><p class="meta series-rating-note">分级按地区展示，与 TMDb 评分无关；季集数以当前 TMDb 数据为准。</p>${seasons.length ? `<details class="series-season-list" open><summary>每季集数 · ${seasons.length} 项</summary><div class="series-season-grid">${seasons.map(row => `<div class="series-season-item"><strong>${row.number === 0 ? '特别篇 S00' : `Season ${String(row.number).padStart(2,'0')}`}</strong><span>${Number.isInteger(row.episode_count) ? `${row.episode_count} 集` : '集数暂无资料'}</span>${row.name ? `<small>${escapeHtml(row.name)}</small>` : ''}</div>`).join('')}</div></details>` : '<p class="meta">TMDb 暂无分季清单。</p>'}</section>`;
}

const summaryRequests = new Map();
function getSeriesSummary(id) {
  if (!summaryRequests.has(id)) summaryRequests.set(id, api('/api/tmdb/summary', {tmdb_id:id}).catch(error=>{summaryRequests.delete(id);throw error}));
  return summaryRequests.get(id);
}
async function loadSeriesSummary(id, host) {
  host.textContent = '正在读取季集、类型与内容分级…';
  host.setAttribute('aria-busy', 'true');
  try {
    const data = await getSeriesSummary(id);
    host.innerHTML = seriesInfoMarkup(data);
  } catch (error) {
    host.replaceChildren();
    const message = document.createElement('p'); message.className = 'meta'; message.textContent = error.message;
    const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'mini-button'; retry.textContent = '↻ 重试剧集资料'; retry.onclick = () => loadSeriesSummary(id, host);
    host.append(message, retry);
  } finally { host.setAttribute('aria-busy', 'false'); }
}

function renderSearch(results, kind) {
  closeSearchTrailer?.();closeSearchTrailer=undefined;
  hideArtwork();
  const target = $('#tmdb-result');
  if (!results.length) {
    fail(target, new Error('没有找到匹配结果'));
    const edit = document.createElement('button'); edit.className = 'mini-button';
    edit.type = 'button'; edit.textContent = '修改关键词'; edit.onclick = () => $('#tmdb-query').focus();
    target.append(edit); return;
  }
  target.className = 'result-space search-list';
  target.innerHTML = results.map(item => `<article class="search-item">
    <div class="search-identity"><span class="cover-frame search-cover" aria-hidden="true">◈${editionImage(item.poster_path) ? `<img alt="" src="${editionImage(item.poster_path)}" loading="lazy">` : ''}</span><div><h3><button type="button" class="search-detail">${escapeHtml(item.title || item.original_title || '未命名')}</button></h3><p>${(item.kind || kind) === 'movie' ? '电影' : '剧集'}${item.original_title && item.original_title !== item.title ? ` · ${escapeHtml(item.original_title)}` : ''}${item.year ? ` · ${item.year}` : ''} · <span class="id-tag">TMDb ${item.id}</span></p>${item.recommended_name ? `<div class="copy-name"><code>${escapeHtml(item.recommended_name)}</code></div>` : ''}</div></div>
    <div class="actions"><button class="mini-button copy-title-button" data-title="${escapeHtml(item.original_title || item.title || '')}">复制源片名</button><button class="mini-button copy-folder-button" data-name="${escapeHtml(item.recommended_name || '')}">复制源语言目录名</button><button class="mini-button copy-id-button" data-id="${item.id}">复制 TMDb 号</button>${(item.kind || kind) === 'tv' ? `<button class="mini-button episode-button episode-icon" title="查询单集" aria-label="查询单集" data-id="${item.id}" data-title="${escapeHtml(item.title || item.original_title || '')}">🎬</button><button class="mini-button source-button" data-id="${item.id}">🖼 源数据与图片</button>` : ''}</div>
  </article>`).join('');
  target.querySelectorAll('.search-item').forEach((card, index) => {
    const work = results[index];
    const actions=card.querySelector('.actions');
    actions.classList.add('search-toolbar');
    [['.copy-title-button','源名'],['.copy-folder-button','源目录'],['.copy-id-button','TMDb'],['.source-button','🖼']].forEach(([selector,short])=>{
      const button=actions.querySelector(selector);if(!button)return;
      button.title=button.textContent;button.setAttribute('aria-label',button.title);button.textContent=short;
    });
    const player=miniAction('▶',null), trailerPanel=document.createElement('div');
    player.title='看预告';player.setAttribute('aria-label',player.title);
    trailerPanel.className='work-trailer-panel search-trailer-panel';
    trailerPanel.id='search-trailer-'+index;trailerPanel.setAttribute('aria-live','polite');
    player.setAttribute('aria-controls',trailerPanel.id);
    bindTrailer(player,trailerPanel,{...work,kind:work.kind || kind},()=>card.isConnected&&document.documentElement.dataset.view==='tmdb',close=>{
      closeSearchTrailer?.();closeSearchTrailer=close;
    });
    actions.append(player);card.append(trailerPanel);
    const opener = card.querySelector('.search-detail');
    opener.onclick = () => openEditionDetail({...work,kind:work.kind || kind}, opener);
    card.querySelector('.actions').append(collectionPickButton({...work,kind:work.kind || kind}));
    const poster = card.querySelector('.search-cover img');
    if (poster) poster.onerror = () => poster.remove();
    if ((work.kind || kind) === 'movie') {
      const save = miniAction('☆',() => editionFavorite({...work,kind:'movie'},save));
      save.dataset.compact='true';
      save.dataset.movieSave = String(work.id); card.querySelector('.actions').append(save);
      paintSavedControls();
    }
    const item = results[index]; if ((item.kind || kind) !== 'tv') return;
    const details = document.createElement('details'); details.className = 'search-series-info';
    const summary = document.createElement('summary'); summary.textContent = '季集概览 · 类型 · 内容分级';
    const host = document.createElement('div'); let loaded = false;
    details.addEventListener('toggle', () => { if (details.open && !loaded) { loaded = true; loadSeriesSummary(String(item.id), host); } });
    details.append(summary, host); card.append(details);
    if (index === 0) details.open = true;
  });
  $$('.source-button').forEach(button => button.addEventListener('click', () => loadSource(button.dataset.id)));
  target.querySelectorAll('.search-item').forEach((card, index) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'mini-button copy-brief-button'; button.textContent = '简名'; button.title = '复制简略文件名'; button.setAttribute('aria-label',button.title);
    button.onclick = async () => { await navigator.clipboard.writeText(briefFilename(results[index])); toast('简略文件名已复制'); };
    card.querySelector('.actions').append(button);
  });
  target.querySelectorAll('.search-item').forEach((card, index) => { const item = results[index]; if ((item.kind || kind) === 'tv') card.querySelector('.actions').append(shelfActions(item.id, item.original_title || item.title,true)); });
  const searchCards=[...target.querySelectorAll('.search-item')];searchCards.forEach((card,index)=>card.dataset.pinIdentity=`${results[index].kind||kind}:${results[index].id}`);
  pinCards(searchCards,'tmdb-search',card=>card.dataset.pinIdentity);
  $$('.episode-button').forEach(button => button.addEventListener('click', () => openEpisodeDialog(button.dataset.id, button.dataset.title)));
  $$('.copy-id-button').forEach(button => button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.dataset.id);
    toast('TMDb ID 已复制');
  }));
  $$('.copy-title-button').forEach(button => button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.dataset.title);
    toast('剧名已复制');
  }));
  $$('.copy-folder-button').forEach(button => button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.dataset.name);
    toast('文件夹名已复制');
  }));
}

let episodeRequest = 0;
function openEpisodeDialog(id, title, season, episode) {
  episodeRequest++;
  const dialog = $('#episode-dialog');
  dialog.dataset.seriesId = id;
  dialog.dataset.seriesTitle = title || '';
  dialog.dataset.bookmarkView = String(episode !== undefined);
  $('#episode-series').textContent = title ? `${title} · TMDb ${id}` : `TMDb ${id}`;
  $('#episode-tmdb-link').href = `https://www.themoviedb.org/tv/${encodeURIComponent(id)}`;
  const saved = savedSeries.get(String(id));
  $('#episode-season').value = season ?? saved?.season ?? '';
  $('#episode-number').value = episode ?? saved?.episode ?? '';
  $('#episode-end').value = '';
  $('#episode-result').replaceChildren();
  $('#episode-submit').disabled = false;
  $('#episode-submit').textContent = '读取单集';
  dialog.showModal();
  $('#episode-season').focus();
  if (episode !== undefined) readEpisode({preventDefault() {}});
}
$('#episode-close').addEventListener('click', () => $('#episode-dialog').close());
$('#episode-dialog').addEventListener('close', () => { episodeRequest++; });
async function readEpisodeRange({request, target, seriesId, season, start, end}) {
  const results = [], copyLines = [];
  for (let episode = start; episode <= end; episode++) {
    const number = String(episode).padStart(2, '0');
    const code = `S${season}E${number}`;
    let data, error;
    try { data = await api('/api/tmdb/episode', {tmdb_id:seriesId, code}); }
    catch (failure) { error = failure; }
    if (request !== episodeRequest) return;
    if (error) {
      results.push(`<article class="episode-range-item"><h3>${code}</h3><p class="meta">${escapeHtml(error.message || '读取失败')}</p></article>`);
      continue;
    }
    const title = data.name || data.translated_name;
    if (title) copyLines.push(episodeCopyTitle(number, title));
    const detailsUrl = `https://www.themoviedb.org/tv/${encodeURIComponent(seriesId)}/season/${Number(season)}/episode/${episode}`;
    results.push(`<article class="episode-range-item"><h3>${code} · ${escapeHtml(title || '暂无标题')}</h3>${data.translated_name && data.translated_name !== title ? `<p class="meta">译名：${escapeHtml(data.translated_name)}</p>` : ''}<p class="meta">${episodeAirDate(data.air_date)}${data.runtime ? ` · ${Number(data.runtime)} 分钟` : ''}</p><p class="episode-overview">${escapeHtml(data.overview || 'TMDb 暂无该集简介')}</p><a class="mini-button" href="${detailsUrl}" target="_blank" rel="noopener noreferrer">TMDb 单集详情 ↗</a></article>`);
  }
  target.className = 'episode-detail episode-range-list';
  target.innerHTML = `${copyLines.length ? `<button class="mini-button" id="episode-copy-range" type="button">复制 ${copyLines.length} 集标题</button>` : ''}${results.join('')}`;
  if (copyLines.length) $('#episode-copy-range').onclick = async () => {
    try { await navigator.clipboard.writeText(copyLines.join('\n')); toast('多集标题已复制'); }
    catch { toast('无法写入剪贴板', true); }
  };
}
function episodeAirDate(value){
  return /^\d{4}-\d{2}-\d{2}$/.test(value||'') ? `播出日期 <time datetime="${value}">${value}</time>` : '播出日期未知';
}
async function readEpisode(event) {
  event.preventDefault();
  const seasonInput = $('#episode-season');
  const episodeInput = $('#episode-number');
  const season = seasonInput.value.trim();
  const episode = episodeInput.value.trim();
  const endInput = $('#episode-end');
  const end = endInput.value.trim();
  const target = $('#episode-result');
  if (!/^\d{1,3}$/.test(season) || !/^\d{1,4}$/.test(episode) || Number(episode) < 1) {
    fail(target, new Error('季号和集号只填数字；集号从 1 开始，特别篇季号填 0'));
    (!/^\d{1,3}$/.test(season) ? seasonInput : episodeInput).focus();
    return;
  }
  if (end && (!/^\d{1,4}$/.test(end) || Number(end) < Number(episode) || Number(end) - Number(episode) >= 12)) {
    fail(target, new Error('结束集不能早于起始集，且一次最多查询 12 集'));
    endInput.focus();
    return;
  }
  const seasonNumber = String(Number(season)).padStart(2, '0');
  const episodeNumber = String(Number(episode)).padStart(2, '0');
  const code = `S${seasonNumber}E${episodeNumber}`;
  seasonInput.value = seasonNumber;
  episodeInput.value = episodeNumber;
  if (end) endInput.value = String(Number(end)).padStart(2, '0');
  const request = ++episodeRequest;
  const button = $('#episode-submit');
  button.disabled = true;
  button.textContent = '读取中…';
  loading(target, `正在读取 ${code}`);
  try {
    if (end && Number(end) > Number(episode)) {
      return await readEpisodeRange({request, target, seriesId:$('#episode-dialog').dataset.seriesId, season:seasonNumber, start:Number(episode), end:Number(end)});
    }
    const data = await api('/api/tmdb/episode', {tmdb_id: $('#episode-dialog').dataset.seriesId, code});
    if (request !== episodeRequest) return;
    target.className = 'episode-detail';
    target.innerHTML = `<h3>${escapeHtml(data.code)} · ${escapeHtml(data.name || data.translated_name || '暂无标题')}</h3>${data.translated_name && data.translated_name !== data.name ? `<p class="meta">译名：${escapeHtml(data.translated_name)}</p>` : ''}<p class="meta">${episodeAirDate(data.air_date)}${data.runtime ? ` · ${Number(data.runtime)} 分钟` : ''} · ${data.vote_count ? `TMDb ${Number(data.rating).toFixed(1)}（${Number(data.vote_count)} 人评分）` : '暂无评分'} · 源语言 ${escapeHtml(data.original_language)}</p><p class="episode-overview">${escapeHtml(data.overview || 'TMDb 暂无该集简介')}</p>${data.original_overview && data.original_overview !== data.overview ? `<details><summary>源语言简介</summary><p class="episode-overview">${escapeHtml(data.original_overview)}</p></details>` : ''}<div class="actions"><button class="mini-button" id="episode-copy-title" type="button">复制源单集名</button><button class="mini-button" id="episode-copy-overview" type="button">复制简介</button><a class="mini-button" href="${escapeHtml(data.detail_url)}" target="_blank" rel="noopener noreferrer">TMDb 单集详情 ↗</a></div>`;
    const copyName = episodeCopyTitle(episodeNumber, data.name || data.translated_name);
    const seriesId = String($('#episode-dialog').dataset.seriesId);
    const mark = document.createElement('button'); mark.type = 'button'; mark.className = 'mini-button episode-bookmark';
    const paint = () => {
      const enabled = Boolean(savedSeries.get(seriesId)?.episodeFavorites?.[code]);
      mark.textContent = enabled ? '🔖' : '🔖＋'; mark.setAttribute('aria-pressed', String(enabled));
      mark.setAttribute('aria-label', enabled ? '取消收藏本集' : '收藏本集'); mark.title = mark.getAttribute('aria-label');
    };
    paint();
    mark.onclick = async () => {
      mark.disabled = true;
      try {
        const result = await api('/api/tmdb/shelf', {id:seriesId, action:'episodeFavorite', season:Number(season), episode:Number(episode), enabled:!savedSeries.get(seriesId)?.episodeFavorites?.[code], name:data.name || data.translated_name || '', title:$('#episode-dialog').dataset.seriesTitle});
        renderShelf(result.items); paint();
      } catch (error) { toast(error.message, true); } finally { mark.disabled = false; }
    };
    target.querySelector('.actions').prepend(mark);
    $('#episode-copy-title').textContent = `复制 ${copyName}`;
    $('#episode-copy-title').addEventListener('click', async () => { await navigator.clipboard.writeText(copyName); toast('集号与源单集名已复制'); });
    if ($('#episode-dialog').dataset.bookmarkView !== 'true' && savedSeries.has($('#episode-dialog').dataset.seriesId)) {
      api('/api/tmdb/shelf', {id:$('#episode-dialog').dataset.seriesId, action:'progress', lookupOnly:true, season:Number(season), episode:Number(episode)}).then(data => renderShelf(data.items)).catch(() => toast('单集已读取，但上次查询位置保存失败', true));
    }
    $('#episode-copy-overview').addEventListener('click', async () => { await navigator.clipboard.writeText(data.overview || ''); toast('简介已复制'); });
  } catch (error) {
    if (request === episodeRequest) fail(target, error);
  } finally {
    if (request === episodeRequest) { button.disabled = false; button.textContent = '读取单集'; }
  }
}
$('#episode-form').addEventListener('submit', readEpisode);

let artworkRequest = 0;
function hideArtwork() {
  artworkRequest++;
  $('#tmdb-artwork').hidden = true;
  $('#tmdb-workspace').classList.remove('has-artwork');
}

async function loadSource(id, season = null) {
  const request = ++artworkRequest;
  const target = $('#tmdb-result');
  const side = $('#tmdb-artwork');
  side.hidden = false;
  $('#tmdb-workspace').classList.add('has-artwork');
  loading(target, season === null ? '正在读取剧集源数据' : `正在读取 Season ${String(season).padStart(2,'0')} 的源数据与图片`);
  side.innerHTML = '<h3>🖼 封面与剧照</h3><p class="meta">按需读取当前季，不遍历全剧</p><p id="artwork-progress" role="status">正在读取…</p>';
  try {
    const response = await api('/api/tmdb/artwork', {tmdb_id:id, season});
    let data = response.data;
    while (!data) {
      if (request !== artworkRequest) return;
      const job = await api(`/api/jobs/${response.job_id}`);
      if (request !== artworkRequest) return;
      if (job.status === 'failed') throw new Error(job.output || '图片读取失败');
      if (job.status === 'completed') { data = job.data; break; }
      $('#artwork-progress').textContent = job.current || '正在读取…';
      await new Promise(resolve => setTimeout(resolve, 800));
    }
    if (request !== artworkRequest) return;
    lastSourceData = data;
    renderSourceWorkspace(data);
    renderArtwork(data);
  } catch (error) {
    if (request !== artworkRequest) return;
    fail(target, error);
    side.innerHTML = '<h3>🖼 读取失败</h3><p>请重试；暂时的网络错误不代表没有图片。</p><button class="secondary" id="artwork-retry">↻ 重新读取</button>';
    $('#artwork-retry').addEventListener('click', () => loadSource(id, season));
  }
}

function renderSourceWorkspace(data) {
  const target = $('#tmdb-result');
  target.className = 'result-space result-card';
  const scope = data.season === null ? '全剧概览' : `Season ${String(data.season).padStart(2,'0')} · ${data.episodes.length} 集`;
  target.innerHTML = `<div class="result-toolbar"><div><strong>${escapeHtml(data.original_name)}</strong><div class="meta">${escapeHtml(data.title)} · ${escapeHtml(data.year)} · ${escapeHtml(data.original_language)} · TMDb ${data.tmdb_id}</div></div></div><div class="source-name-bar"><code>${escapeHtml(data.recommended_name)}</code></div><div class="actions source-workspace-actions"><button class="mini-button" data-source-copy="title">复制源剧名</button><button class="mini-button" data-source-copy="folder">复制目录名</button><button class="mini-button episode-icon" id="workspace-episode" title="查询单集" aria-label="查询单集">🎬</button><button class="mini-button" id="copy-json">复制当前源数据</button><button class="mini-button" id="download-json">下载源数据</button><button class="mini-button" id="source-all">读取全剧源数据</button></div><h3>${escapeHtml(scope)}</h3>${data.season === null ? `<p class="episode-overview">${escapeHtml(data.overview || '暂无简介')}</p><p class="meta">季数与每季集数见上方概览。在图片栏选择一季，源数据与图片一起切换。</p>` : `<h4>${escapeHtml(data.season_name || '')}</h4><div class="source-episode-list">${data.episodes.map(ep => `<details class="source-episode"><summary><b>E${String(ep.episode).padStart(2,'0')}</b> ${escapeHtml(ep.name || '暂无标题')}</summary><p class="episode-overview">${escapeHtml(ep.overview || '暂无源语言简介')}</p><div class="actions"><button class="mini-button workspace-copy" data-copy="${escapeHtml(ep.name)}">复制单集名</button><button class="mini-button workspace-copy" data-copy="${escapeHtml(ep.overview)}">复制源简介</button><button class="mini-button workspace-episode" data-episode="${ep.episode}">查看中文详情</button></div></details>`).join('') || '<p class="meta">该季暂无单集数据。</p>'}</div>`}`;
  $('[data-source-copy="title"]').addEventListener('click', async () => { await navigator.clipboard.writeText(data.original_name); toast('源剧名已复制'); });
  target.querySelector('.source-name-bar').insertAdjacentHTML('beforebegin', seriesInfoMarkup(data));
  target.querySelector('.source-workspace-actions').append(shelfActions(data.tmdb_id, data.original_name || data.title));
  target.querySelectorAll('.source-episode').forEach((row, index) => { const button = row.querySelector('.workspace-copy'); button.dataset.copy = episodeCopyTitle(data.episodes[index].episode, data.episodes[index].name); });
  $('[data-source-copy="folder"]').addEventListener('click', async () => { await navigator.clipboard.writeText(data.recommended_name); toast('目录名已复制'); });
  $('#workspace-episode').addEventListener('click', () => { openEpisodeDialog(String(data.tmdb_id), data.title); if (data.season !== null) $('#episode-season').value = String(data.season); });
  $('#copy-json').addEventListener('click', async () => { await navigator.clipboard.writeText(JSON.stringify(data, null, 2)); toast('当前源数据已复制'); });
  $('#download-json').addEventListener('click', downloadSource);
  $('#source-all').addEventListener('click', () => loadAllSource(String(data.tmdb_id)));
  $$('.workspace-copy').forEach(button => button.addEventListener('click', async () => { await navigator.clipboard.writeText(button.dataset.copy); toast('已复制'); }));
  $$('.workspace-episode').forEach(button => button.addEventListener('click', () => {
    openEpisodeDialog(String(data.tmdb_id), data.title);
    $('#episode-season').value = String(data.season); $('#episode-number').value = button.dataset.episode;
    $('#episode-form').requestSubmit();
  }));
}

function artworkGroup(data, key, title) {
  const images = data[key] || [];
  const empty = key === 'posters'
    ? (data.original_language ? `TMDb 暂无源语言（${escapeHtml(data.original_language)}）海报。` : 'TMDb 未标注作品源语言，暂不展示海报。')
    : 'TMDb 暂无此类图片；不会拿其他季或全剧图片冒充。';
  const scope = data.season === null ? 'series' : `S${String(data.season).padStart(2,'0')}`;
  return `<section class="artwork-group"><h4>${title}<small>${images.length} / 最多 5 张</small></h4>${images.length ? `<div class="artwork-grid ${key === 'posters' ? 'artwork-posters' : ''}">${images.map((image, index) => {
    const filename = `tmdb-${data.tmdb_id}-${scope}-${key}-${index + 1}`;
    const download = `${basePath}/api/tmdb/image?path=${encodeURIComponent(image.file_path)}&name=${encodeURIComponent(filename)}`;
    return `<figure class="artwork-card"><a href="${escapeHtml(image.original_url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(image.preview_url)}" alt="${escapeHtml(data.original_name)} ${escapeHtml(title)} ${index + 1}" loading="lazy" referrerpolicy="no-referrer"></a><figcaption><strong>${image.vote_count ? `★ ${Number(image.vote_average).toFixed(2)}` : '暂无图片评分'}</strong><small>${image.vote_count ? `${Number(image.vote_count)} 票 · ` : ''}${Number(image.width) || '?'} × ${Number(image.height) || '?'}${image.episode ? ` · E${String(image.episode).padStart(2,'0')}` : ''}${image.iso_639_1 ? ` · ${escapeHtml(image.iso_639_1)}` : ' · 无语言'}</small><div class="actions"><a class="mini-button" href="${escapeHtml(download)}">下载原图</a><button class="mini-button artwork-copy" data-url="${escapeHtml(image.original_url)}">复制链接</button></div></figcaption></figure>`;
  }).join('')}</div>` : `<p class="meta artwork-empty">${empty}</p>`}</section>`;
}

function renderArtwork(data) {
  const side = $('#tmdb-artwork');
  side.innerHTML = `<div class="result-toolbar"><h3>🖼 封面与剧照</h3><a class="mini-button" href="${escapeHtml(data.detail_url)}" target="_blank" rel="noopener noreferrer">TMDb ↗</a></div><label class="artwork-season-label">源数据与图片 · 季选择<select id="artwork-season"><option value="">全剧概览</option>${data.seasons.map(item => `<option value="${item.number}"${item.number === data.season ? ' selected' : ''}>${item.number === 0 ? '特别篇 S00' : `Season ${String(item.number).padStart(2,'0')}`} · ${Number.isInteger(item.episode_count) ? `${item.episode_count} 集` : '集数暂无资料'}</option>`).join('')}</select></label><p class="meta artwork-ranking">每类按图片评分降序取前 5，评分相同优先票数；无投票项排后，再按清晰度排序。这里不是剧集评分。</p>${data.warnings.length ? `<p class="artwork-warning">${escapeHtml(data.warnings.join('；'))}</p><button class="mini-button" id="artwork-retry">↻ 重试本季</button>` : ''}${artworkGroup(data, 'posters', data.season === null ? '剧集封面' : '本季封面')}${artworkGroup(data, data.season === null ? 'backdrops' : 'stills', data.season === null ? '全剧背景图' : '本季剧照')}<p class="meta artwork-credit">图片与数据来源 TMDb。This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
  $('#artwork-season').addEventListener('change', event => loadSource(String(data.tmdb_id), event.target.value === '' ? null : Number(event.target.value)));
  $$('.artwork-copy').forEach(button => button.addEventListener('click', async () => { await navigator.clipboard.writeText(button.dataset.url); toast('原图链接已复制'); }));
  if (data.warnings.length) $('#artwork-retry').addEventListener('click', () => loadSource(String(data.tmdb_id), data.season));
}

async function loadAllSource(id) {
  const request = ++artworkRequest;
  const target = $('#tmdb-result');
  loading(target, '正在读取全部季与单集');
  try {
    const data = await api('/api/tmdb/source', {tmdb_id: id});
    if (request !== artworkRequest) return;
    lastSourceData = data;
    const seasons = data.episodes.reduce((groups, episode) => {
      (groups[episode.season] ||= []).push(episode);
      return groups;
    }, {});
    target.className = 'result-space result-card';
    target.innerHTML = `<div class="result-toolbar"><div><strong>${escapeHtml(data.title || data.original_name)}</strong><div class="meta">${data.year || '年份未知'} · TMDb ${data.tmdb_id} · ${escapeHtml(data.original_language)} · ${data.episodes.length} 集</div></div><div class="actions"><button class="mini-button" id="copy-source-title">仅复制剧名</button><button class="mini-button" id="copy-source-folder">复制文件夹名</button><button class="mini-button" id="copy-tmdb-id">复制 TMDb 号</button><button class="mini-button" id="copy-json">复制源数据</button><button class="mini-button" id="download-json">下载</button></div></div>
      <div class="source-name-bar"><code>${escapeHtml(data.recommended_name || '')}</code></div>
      <div class="season-groups">${Object.entries(seasons).sort((a,b) => Number(a[0]) - Number(b[0])).map(([season, episodes], index) => `<details class="season-group" ${index === 0 ? 'open' : ''}><summary><span>Season ${String(season).padStart(2,'0')}</span><small>${episodes.length} 集</small></summary><div class="table-wrap"><table><thead><tr><th>集</th><th>源语言标题</th><th>源语言简介</th></tr></thead><tbody>${episodes.map(ep => `<tr><td class="num">E${String(ep.episode).padStart(2,'0')}</td><td><div class="episode-copy"><span>${escapeHtml(ep.name) || '—'}</span><button class="mini-button copy-episode-name" data-copy="${escapeHtml(ep.name)}">复制单集名</button></div></td><td class="overview"><div class="episode-copy"><span>${escapeHtml(ep.overview) || '—'}</span><button class="mini-button copy-episode-overview" data-copy="${escapeHtml(ep.overview)}">复制简介</button></div></td></tr>`).join('')}</tbody></table></div></details>`).join('')}</div>`;
    target.querySelector('.source-name-bar').insertAdjacentHTML('beforebegin', seriesInfoMarkup(data));
    const episodeButton = document.createElement('button');
    episodeButton.type = 'button'; episodeButton.className = 'mini-button episode-icon'; episodeButton.textContent = '🎬';
    episodeButton.title = '查询单集'; episodeButton.setAttribute('aria-label', '查询单集');
    episodeButton.addEventListener('click', () => openEpisodeDialog(String(data.tmdb_id), data.title || data.original_name));
    target.querySelector('.actions').prepend(episodeButton);
    $('#copy-tmdb-id').addEventListener('click', async () => { await navigator.clipboard.writeText(String(data.tmdb_id)); toast('TMDb ID 已复制'); });
    $('#copy-source-title').addEventListener('click', async () => { await navigator.clipboard.writeText(data.title || data.original_name); toast('剧名已复制'); });
    $('#copy-source-folder').addEventListener('click', async () => { await navigator.clipboard.writeText(data.recommended_name || data.original_name); toast('文件夹名已复制'); });
    $('#copy-json').addEventListener('click', async () => { await navigator.clipboard.writeText(JSON.stringify(lastSourceData, null, 2)); toast('JSON 已复制'); });
    $('#download-json').addEventListener('click', downloadSource);
    $$('.copy-episode-name').forEach(button => button.addEventListener('click', async () => { await navigator.clipboard.writeText(`${button.closest('tr').querySelector('.num').textContent}: ${button.dataset.copy}`); toast('集号与源单集名已复制'); }));
    $$('.copy-episode-overview').forEach(button => button.addEventListener('click', async () => { await navigator.clipboard.writeText(button.dataset.copy); toast('单集简介已复制'); }));
  } catch (error) { if (request === artworkRequest) fail(target, error); }
}

function downloadSource() {
  const blob = new Blob([JSON.stringify(lastSourceData, null, 2)], {type:'application/json'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  const season = lastSourceData.season == null ? '' : `-S${String(lastSourceData.season).padStart(2,'0')}`;
  link.download = `tmdb-${lastSourceData.tmdb_id}${season}-${lastSourceData.original_language}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

$('#namer-form').addEventListener('submit', async event => {
  event.preventDefault();
  const target = $('#namer-result');
  loading(target, '正在读取目录并调用 TMDb 识别');
  try {
    const data = await api('/api/namer/identify', {path:$('#namer-path').value, tmdb_id:$('#namer-id').value, kind:$('#namer-kind').value, title_style:$('#namer-style').value, source_parent:$('#namer-source-parent').checked});
    renderIdentification(data);
  } catch (error) { fail(target, error); }
});

$('#namer-presets').addEventListener('click', event => {
  const button = event.target.closest('button[data-path]');
  if (!button) return;
  const input = $('#namer-path');
  input.value = button.dataset.path;
  $('#namer-kind').value = button.dataset.kind || 'tv';
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
});

const directoryNameOrder = new Intl.Collator('zh-CN', {numeric:true, sensitivity:'base'});
function sortDirectories(items) {
  return [...items].sort((a, b) => directoryNameOrder.compare(a.name || '', b.name || '') || String(a.path || '').localeCompare(String(b.path || '')));
}
function directoryMatches(name, keyword) {
  const normalize = text => String(text || '').normalize('NFKC').toLocaleLowerCase();
  const title = normalize(name);
  return normalize(keyword).trim().split(/\s+/).every(term => title.includes(term));
}
function appendPresetWorks(host, directoryItems, label) {
  const rows = [];
  const filter = document.createElement('input'); filter.type = 'search'; filter.className = 'preset-work-filter'; filter.placeholder = '筛选此目录'; filter.setAttribute('aria-label', `筛选 ${label} 子目录`);
  const matches = document.createElement('small'); matches.className = 'preset-children-label'; matches.setAttribute('role', 'status'); matches.hidden = true;
  if (directoryItems.length) {
    host.append(filter, matches);
    filter.addEventListener('input', () => {
      let visible = 0;
      rows.forEach(({row, name}) => { row.hidden = !directoryMatches(name, filter.value); if (!row.hidden) visible++; });
      matches.hidden = !filter.value.trim();
      matches.textContent = visible ? `${visible} / ${directoryItems.length} 个匹配` : '没有匹配的目录';
    });
    const all = document.createElement('button'); all.type = 'button'; all.className = 'preset-select-all'; all.textContent = '本目录全选 / 取消';
    all.addEventListener('click', () => {
      if (directoryItems.every(child => namerQueue.has(child.path))) {
        directoryItems.forEach(child => namerQueue.delete(child.path)); updateNamerQueue();
      } else addNamerItems(directoryItems);
    });
    host.append(all);
  }
  for (const child of directoryItems) {
    const row = document.createElement('div'); row.className = 'preset-work';
    const check = document.createElement('input'); check.type = 'checkbox'; check.className = 'preset-work-check'; check.dataset.path = child.path; check.checked = namerQueue.has(child.path); check.setAttribute('aria-label', `选择 ${child.name}`);
    check.addEventListener('change', () => {
      if (check.checked) addNamerItems([child]);
      else { namerQueue.delete(child.path); updateNamerQueue(); }
    });
    const pick = document.createElement('button'); pick.type = 'button'; pick.dataset.path = child.path; pick.dataset.kind = child.kind; pick.textContent = child.name; pick.title = child.name;
    row.classList.toggle('selected', check.checked); row.append(check, pick); host.append(row);
    row.dataset.pinIdentity=child.path;
    rows.push({row, name:child.name});
  }
  pinCards(host.querySelectorAll('.preset-work'),'namer',row=>row.dataset.pinIdentity);
}

function appendPresetCategories(content, directories, kind, provider) {
  for (const item of sortDirectories(directories)) {
    const entry = document.createElement('div'); entry.className = 'preset-directory-entry';
    const button = document.createElement('button'); button.type = 'button'; button.className = 'preset-directory-name'; button.dataset.path = item.path + '/'; button.dataset.kind = kind; button.textContent = item.name;
    const expand = document.createElement('button'); expand.type = 'button'; expand.className = 'preset-expand'; expand.textContent = '展开 ▾'; expand.setAttribute('aria-expanded', 'false'); expand.setAttribute('aria-label', `展开 ${item.name} 的子目录`);
    entry.append(button, expand); content.append(entry);
    const children = document.createElement('div'); children.className = 'preset-children'; children.hidden = true;
    let loaded = false;
    expand.addEventListener('click', async () => {
      const opening = children.hidden;
      content.querySelectorAll('.preset-children').forEach(node => { node.hidden = true; });
      content.querySelectorAll('.preset-expand').forEach(node => { node.textContent = '展开 ▾'; node.setAttribute('aria-expanded','false'); });
      if (!opening) return;
      if (loaded) { children.hidden = false; expand.textContent = '收起 ▴'; expand.setAttribute('aria-expanded','true'); return; }
      expand.disabled = true;
      expand.textContent = '读取…';
      try {
        const nested = await api('/api/library/directories?path=' + encodeURIComponent(item.path));
        const heading = document.createElement('small'); heading.className = 'preset-children-label'; heading.textContent = `${item.name} · ${nested.directories.length} 个子目录`; children.append(heading);
        appendPresetWorks(children, sortDirectories(nested.directories).map(child => ({...child, kind, provider:provider.root, category:item.name})), item.name);
        if (!nested.directories.length) heading.textContent = `${item.name} · 没有子目录`;
        loaded = true; children.hidden = false; expand.textContent = '收起 ▴'; expand.setAttribute('aria-expanded','true');
      } catch (error) { toast(error.message, true); expand.textContent = '重试 ▾'; }
      expand.disabled = false;
    });
    content.append(children);
  }
}

const presetCategories = [
  {label:'剧集', roots:['00剧'], kind:'tv'},
  {label:'电影', roots:['00影'], kind:'movie'},
  {label:'综艺', roots:['00综艺','00综'], kind:'tv', works:true, collapsed:true},
  {label:'动漫', roots:['00漫'], kind:'tv', collapsed:true},
];

async function loadPresetGroup(group, provider, category) {
  if (group.dataset.loaded === 'loading') return;
  const [summary, content] = group.children;
  group.dataset.loaded = 'loading';
  content.replaceChildren();
  summary.textContent = category.label;
  try {
    let directories = [], failures = 0, lastError;
    for (const root of category.roots) {
      try {
        const data = await api('/api/library/directories?path=' + encodeURIComponent(`/${provider.root}/${root}`));
        directories = data.directories;
        if (directories.length) break;
      } catch (error) { failures++; lastError = error; }
    }
    if (!directories.length && failures) throw lastError;
    if (directories.length) {
      summary.textContent = `${category.label} · ${directories.length}`;
      if (category.works) {
        appendPresetWorks(content, sortDirectories(directories).map(child => ({...child, kind:category.kind, provider:provider.root, category:category.label})), category.label);
      } else appendPresetCategories(content, directories, category.kind, provider);
    } else {
      const empty = document.createElement('small'); empty.textContent = '暂无目录'; content.append(empty);
    }
    group.dataset.loaded = 'true';
  } catch (error) {
    group.dataset.loaded = '';
    const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重试读取';
    retry.addEventListener('click', () => loadPresetGroup(group, provider, category));
    content.append(retry);
  }
}

function createPresetGroup(provider, category) {
  const group = document.createElement('details'); group.open = !category.collapsed;
  if (category.collapsed) group.className = 'preset-collapsed';
  const summary = document.createElement('summary'); summary.textContent = category.label;
  const content = document.createElement('div'); content.className = category.works ? 'preset-children preset-variety-works' : 'preset-category-items';
  group.append(summary, content);
  if (category.collapsed) group.addEventListener('toggle', () => {
    if (group.open && !group.dataset.loaded) return loadPresetGroup(group, provider, category);
  });
  return group;
}

async function loadActualPresets(force = false) {
  const section = $('#namer-presets').querySelector(`.preset-provider[data-provider="${currentDrive}"]`);
  const provider = mediaPathGroups.find(item => item.root === currentDrive);
  if (!section?.open || !provider || section.dataset.loaded === 'loading' || (!force && section.dataset.loaded)) return;
  section.dataset.loaded = 'loading';
  const reload = $('#namer-directory-reload');
  reload.disabled = true; reload.textContent = '正在读取…';
  try {
    const list = section.querySelector('.preset-directory-list');
    list.replaceChildren();
    for (const category of presetCategories) {
      const group = createPresetGroup(provider, category);
      list.append(group);
      if (!category.collapsed) await loadPresetGroup(group, provider, category);
    }
    section.dataset.loaded = 'true';
  } finally {
    if (section.dataset.loaded === 'loading') section.dataset.loaded = '';
    reload.disabled = false; reload.textContent = '↻ 重新扫描目录';
  }
}

$('#namer-presets').querySelectorAll('.preset-provider').forEach(section => section.addEventListener('toggle', () => {
  if (!section.open) return;
  currentDrive = section.dataset.provider;
  try { globalThis.sessionStorage?.setItem('namer-current-drive',currentDrive); } catch {}
  if (document.documentElement.dataset.view === 'namer') loadActualPresets();
}));
$('#namer-directory-reload').addEventListener('click', async () => {
  const section = $('#namer-presets').querySelector(`.preset-provider[data-provider="${currentDrive}"]`);
  if (section) section.open = true;
  await loadActualPresets(true);
  toast('目录列表已重新读取，已勾选项目保留；展开可读取最新子目录');
});

function renderIdentification(data) {
  const target = $('#namer-result');
  if (data.kind === 'collection') {
    $('#namer-kind').value = 'collection';
    const identified = data.members.filter(item => item.status === 'identified');
    target.className = 'result-space result-card';
    target.innerHTML = `<div class="result-toolbar"><div><strong>${escapeHtml(data.resolved.title)}</strong><p>${identified.length} 部已识别 · ${data.members.length - identified.length} 部需核验 · ${data.missing.length} 部待入库</p></div><button class="primary" id="confirm-collection">生成合集整理预览</button></div><p>${escapeHtml(data.reason)}</p><details><summary>查看合集成员</summary>${data.members.map(item => `<p>${escapeHtml(item.title || item.path)} ${item.year || ''} · ${item.status === 'identified' ? `TMDb ${item.tmdb_id}` : escapeHtml(item.reason)}</p>`).join('')}</details>${data.missing.length ? `<details><summary>查看待入库目录 (${data.missing.length})</summary>${data.missing.map(item => `<p>${escapeHtml(item.path.split('/').pop())}</p>`).join('')}</details>` : ''}`;
    $('#confirm-collection').addEventListener('click', () => createNamerPlan(data.collection_id));
    const memberRows = target.querySelector('details')?.querySelectorAll('p') || [];
    data.members.forEach((item, index) => {
      if (item.loose || item.status === 'identified' || !memberRows[index]) return;
      const button = document.createElement('button'); button.type = 'button'; button.className = 'mini-button'; button.textContent = '修正这部电影';
      button.addEventListener('click', () => {
        $('#namer-path').value = item.path; $('#namer-kind').value = 'movie'; $('#namer-id').value = '';
        const advanced = $('#namer-id').closest('details'); if (advanced) advanced.open = true;
        $('#namer-id').focus(); toast('填入这部电影的 TMDb 编号后识别；未识别项默认保留，不会误改');
      });
      memberRows[index].append(button);
    });
    return;
  }
  target.className = 'result-space match-card';
  target.innerHTML = `<div class="match-mark">✓</div><div class="match-copy"><h3>${escapeHtml(data.resolved.title)}</h3><p>${data.resolved.year || '年份未知'} · TMDb ${data.tmdb_id} · 源语言 ${escapeHtml(data.resolved.original_language || '未知')}</p><div class="copy-name"><code>${escapeHtml(data.recommended_name)}</code><button class="mini-button" id="copy-match-name">复制名称</button></div>${data.warning ? `<p class="namer-warning">${escapeHtml(data.warning)}</p>` : ''}</div><div class="match-actions"><button class="secondary" id="retry-identify">重新识别</button><button class="primary" id="confirm-match">信息正确，生成预览</button></div>`;
  $('#copy-match-name').addEventListener('click', async () => { await navigator.clipboard.writeText(data.recommended_name); toast('规范名称已复制'); });
  $('#retry-identify').addEventListener('click', () => $('#namer-path').focus());
  $('#confirm-match').addEventListener('click', () => createNamerPlan(data.tmdb_id));
}

async function createNamerPlan(tmdbId) {
  const target = $('#namer-result');
  loading(target, '正在生成只读改名预览');
  try {
    const data = await api('/api/namer/plan', {path:$('#namer-path').value, tmdb_id:tmdbId, kind:$('#namer-kind').value, title_style:$('#namer-style').value, source_parent:$('#namer-source-parent').checked, fill_missing:$('#namer-fill-missing').checked});
    renderPlan(data);
  } catch (error) { fail(target, error); }
}

function renderPlan(plan) {
  const target = $('#namer-result');
  const blocked = plan.conflicts.length > 0;
  target.className = 'result-space result-card';
  const operationLabels = {create_directory:'新建目录', move_file:'移入目录', rename_directory:'重命名目录', rename_video:'重命名视频', rename_subtitle:'重命名字幕'};
  target.innerHTML = `<div class="result-toolbar"><div><strong>${escapeHtml(plan.resolved.title)}</strong><div class="meta">${escapeHtml(plan.root)} · ${plan.operations.length} 项修改 · ${plan.skipped.length} 项跳过</div></div><span class="status ${blocked ? 'failed' : (plan.operations.length ? 'planned' : 'compliant')}">${blocked ? '有冲突' : (plan.operations.length ? '等待确认' : '已规范')}</span></div>
    ${blocked ? `<div class="conflict-box">${plan.conflicts.map(escapeHtml).join('<br>')}<p>不会覆盖或删除现有文件。可跳过冲突，只执行安全项。</p><button class="secondary" id="skip-plan-conflicts" type="button">跳过冲突，保留其余</button></div>` : ''}
    <div class="actions"><button class="mini-button" id="edit-plan-id" type="button">重新指定 TMDb</button><button class="mini-button" id="retain-plan-items" type="button">保留勾选项的原名称</button><button class="mini-button" id="cancel-namer-plan" type="button">暂不执行</button></div>
    <div class="table-wrap"><table><thead><tr><th>类型</th><th>原路径 → 目标路径</th></tr></thead><tbody>${plan.operations.map(op => `<tr><td>${escapeHtml(operationLabels[op.kind] || op.kind)}</td><td><div class="operation"><span class="from">${escapeHtml(op.source)}</span><span class="arrow">↓</span><span class="to">${escapeHtml(op.target)}</span></div></td></tr>`).join('') || '<tr><td colspan="2">无可执行操作</td></tr>'}</tbody></table></div>
    ${plan.skipped.length ? `<details><summary>查看跳过项</summary>${plan.skipped.map(item => `<p>${escapeHtml(item.path)} · ${escapeHtml(item.reason)}</p>`).join('')}</details>` : ''}
    ${!blocked && plan.operations.length ? `<div class="apply-panel"><label><span>执行确认</span><div class="confirm-row"><input id="apply-confirm" autocomplete="off" placeholder="执行 ${plan.operations.length} 项"><button class="secondary" type="button" id="fill-confirm">一键填入</button></div></label><button class="primary danger" id="apply-plan">确认执行</button></div>` : ''}`;
  const button = $('#apply-plan');
  if (button) button.addEventListener('click', () => applyPlan(plan.plan_id, plan.operations.length));
  const fillButton = $('#fill-confirm');
  if (fillButton) fillButton.addEventListener('click', () => { $('#apply-confirm').value = `执行 ${plan.operations.length} 项`; toast('确认文字已填入'); });
  target.querySelectorAll('tbody tr').forEach((row, index) => {
    if (!plan.operations[index]) return;
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox'; checkbox.className = 'retain-operation'; checkbox.dataset.index = index;
    checkbox.setAttribute('aria-label', '保留该项原名称'); row.cells[0].prepend(checkbox);
  });
  async function revise(skipConflicts) {
    const excluded = [...target.querySelectorAll('.retain-operation:checked')].map(node => Number(node.dataset.index));
    if (!skipConflicts && !excluded.length) return toast('请勾选要保留原名称的操作');
    try {
      const revised = await api('/api/namer/plan/review', {plan_id:plan.plan_id, exclude_indices:excluded, skip_conflicts:skipConflicts});
      renderPlan({...revised, resolved:plan.resolved});
      toast('已更新预览，尚未执行改名');
    } catch (error) { toast(error.message, true); }
  }
  $('#skip-plan-conflicts')?.addEventListener('click', () => revise(true));
  $('#retain-plan-items').addEventListener('click', () => revise(false));
  $('#edit-plan-id').addEventListener('click', () => {
    $('#namer-path').value = plan.root;
    const advanced = $('#namer-id').closest('details'); if (advanced) advanced.open = true;
    $('#namer-id').focus(); $('#namer-id').select(); toast('填入正确 TMDb 编号，再点击自动识别');
  });
  $('#cancel-namer-plan').addEventListener('click', () => { target.innerHTML = '<div class="history-empty">已暂缓，本次没有执行任何改名。</div>'; });
}

async function applyPlan(planId, count) {
  const button = $('#apply-plan');
  button.disabled = true;
  button.textContent = '正在执行';
  try {
    const data = await api('/api/namer/apply', {plan_id: planId, confirmation: $('#apply-confirm').value});
    toast(data.status==='queued'?'已确认排队，上一批结束后自动执行':'改名任务已开始');
    pollNamerJob(data.job_id);
  } catch (error) { toast(error.message, true); button.disabled = false; button.textContent = '确认执行'; }
}

async function pollNamerJob(jobId) {
  const target = namerJobCard(jobId);
  try {
    const job = await api(`/api/jobs/${jobId}`);
    const progress = namerProgress(job);
    target.className = 'result-space job-card';
    target.innerHTML = `<span class="status ${escapeHtml(job.status)}">${job.status === 'running' ? '执行中' : (job.status === 'completed' ? '已完成' : '失败')}</span><h3>${job.status === 'running' ? '正在执行改名' : (job.status === 'completed' ? '改名已完成' : '改名任务失败')}</h3><p>${escapeHtml(job.path)}</p>${progress}${job.output ? `<pre>${escapeHtml(job.output)}</pre>` : '<p>操作正在服务器后台安全执行，并逐项写入回滚记录。</p>'}`;
    if (job.status === 'queued') {target.innerHTML='<span class="status planned">已确认 · 排队中</span><p>上一批结束后自动执行。</p>';setTimeout(() => pollNamerJob(jobId),2500);}
    else if (job.status === 'running') setTimeout(() => pollNamerJob(jobId), 2500);
    else if (job.status === 'completed') {
      toast('改名已完成');
    } else toast('改名任务失败，请查看错误信息', true);
  } catch (error) { fail(target, error); }
}

function namerProgress(job) {
  const total = Math.max(0, Number(job.operations) || 0);
  const done = Math.min(total, Math.max(0, Number(job.completed_operations) || 0));
  const percent = total ? Math.round(done / total * 100) : 0;
  const directory = job.total ? `<span>目录 ${Math.min(job.total, (Number(job.completed) || 0) + (Number(job.failed) || 0))}/${job.total}</span>` : '';
  return `<div class="namer-progress" role="progressbar" aria-label="Namer 改名进度" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><div class="namer-progress-meta"><strong>${done} / ${total} 项</strong><span>${percent}%</span>${directory}</div><div class="namer-progress-track"><div class="namer-progress-fill" style="width:${percent}%"></div></div>${job.current ? `<small>当前目录：${escapeHtml(job.current)}</small>` : ''}${job.current_operation ? `<small>最近完成：${escapeHtml(job.current_operation)}</small>` : ''}</div>`;
}

async function loadDetective() {
  const target = $('#detective-result');
  loading(target, '正在读取最近记录');
  try {
    const data = await api('/api/detective');
    const keys = [['applied','已处理'],['planned','待执行'],['review','待审核'],['scan_error','异常']];
    $('#detective-summary').innerHTML = keys.map(([key,label]) => `<div class="stat"><b>${data.counts[key] || 0}</b><span>${label}</span></div>`).join('');
    const manual = $('#manual-history');
    manual.innerHTML = `<div class="history-heading"><strong>手动识别</strong><span>最近 ${data.manual_events.length} / 20 条</span></div>${data.manual_events.length ? `<div class="event-list">${data.manual_events.map(event => `<article class="event-item"><div><h3>${escapeHtml(event.path)}</h3><p><b class="provider-tag">手动 · ${escapeHtml(event.provider || 'Namer')}</b>${escapeHtml(event.reason || (event.tmdb_id ? `TMDb ${event.tmdb_id}` : ''))}</p></div><span class="status identified">${statusLabel(event.status)}</span></article>`).join('')}</div>` : '<div class="history-empty">还没有手动识别记录</div>'}`;
    pinCards(manual.querySelectorAll('.event-item'),'detective-manual',card=>card.querySelector('h3').textContent);
    if (!data.events.length) { target.className='result-space empty-state'; target.innerHTML='<span class="empty-icon">◉</span><p>还没有自动检测记录</p>'; return; }
    target.className = 'result-space event-list';
    target.innerHTML = [...data.events].reverse().map(event => `<article class="event-item"><div><h3>${escapeHtml(event.path)}</h3><p><b class="provider-tag">${escapeHtml(event.provider || 'Namer')}</b>${escapeHtml(event.reason || (event.tmdb_id ? `TMDb ${event.tmdb_id}` : ''))}</p></div><span class="status ${escapeHtml(event.status)}">${statusLabel(event.status)}</span></article>`).join('');
    pinCards(target.querySelectorAll('.event-item'),'detective-auto',card=>card.querySelector('h3').textContent);
  } catch (error) { fail(target, error); }
}

function statusLabel(status) {
  return ({identified:'已识别',applied:'已处理',applied_partial:'部分处理',planned:'待执行',review:'待审核',compliant:'已规范',unchanged:'无变化',baseline:'基线',scan_error:'异常',no_media:'无媒体'})[status] || status;
}

$('#reload-detective').addEventListener('click', loadDetective);
$('#automation-toggle').addEventListener('click', toggleAutomation);

async function loadAutomationStatus() {
  const button = $('#automation-toggle');
  button.disabled = true;
  try {
    const data = await api('/api/automation');
    button.dataset.enabled = String(data.enabled);
    button.textContent = data.enabled ? '自动扫描：已开启（点击关闭）' : '自动扫描：已关闭（点击开启）';
    button.classList.toggle('automation-on', data.enabled);
  } catch (error) {
    button.textContent = '自动扫描：状态读取失败';
    toast(error.message || String(error), true);
  } finally {
    button.disabled = false;
  }
}

async function toggleAutomation() {
  const button = $('#automation-toggle');
  const enabled = button.dataset.enabled === 'true';
  button.disabled = true;
  button.textContent = enabled ? '正在关闭自动扫描…' : '正在开启自动扫描…';
  try {
    const data = await api('/api/automation', {enabled: !enabled});
    button.dataset.enabled = String(data.enabled);
    button.textContent = data.enabled ? '自动扫描：已开启（点击关闭）' : '自动扫描：已关闭（点击开启）';
    button.classList.toggle('automation-on', data.enabled);
    toast(data.enabled ? '自动扫描已开启，将按计划执行' : '自动扫描已关闭');
  } catch (error) {
    toast(error.message || String(error), true);
    await loadAutomationStatus();
  } finally {
    button.disabled = false;
  }
}

function providerLabel(provider) {
  return ({GuangYa:'光鸭', Baidu:'百度'})[provider] || provider;
}

function groupByProvider(items) {
  return items.reduce((groups, item) => {
    (groups[item.provider] ||= []).push(item);
    return groups;
  }, {});
}

function beginNamerForPath(path, kind) {
  $('#namer-path').value = path;
  $('#namer-kind').value = kind === 'movie' ? 'movie' : 'tv';
  $('#namer-form').requestSubmit();
  $('#namer-result').scrollIntoView({behavior:'smooth', block:'center'});
}

function updateNamerQueue() {
  persistQueue();
  const busyPaths = submittedPaths();
  const count = [...namerQueue.keys()].filter(path=>!busyPaths.has(path)).length;
  $('#namer-queue-count').textContent = `已选 ${count} 项`;
  $('#namer-selection-heading').textContent = `本次处理 · ${count}`;
  const selectedRows = [...namerQueue.values()];
  const driveOf = item => item.path.split('/')[1];
  const nameCounts = new Map();
  for (const item of selectedRows) {
    const key = driveOf(item) + ':' + item.name;
    nameCounts.set(key,(nameCounts.get(key) || 0) + 1);
  }
  $('#namer-presets').querySelectorAll('.preset-provider').forEach(group => {
    const selection = selectedRows.filter(item => driveOf(item) === group.dataset.provider).length;
    const badge = group.querySelector('.provider-count');
    badge.hidden = !selection;
    badge.textContent = `已选 ${selection}`;
  });
  $('#namer-plan-queue').disabled = !count || batchPreviewBuilding;
  $('#namer-clear-queue').disabled = !count;
  $$('.preset-work-check').forEach(check => {
    check.checked = namerQueue.has(check.dataset.path);
    check.closest('.preset-work').classList.toggle('selected', check.checked);
  });
  const selected = $('#namer-selected');
  selected.replaceChildren();
  if (!selectedRows.length) selected.append('尚未选择作品');
  for (const item of selectedRows) {
    const row = document.createElement('article'); row.className = 'selected-work';
    const info = document.createElement('div');
    const title = document.createElement('strong'); title.textContent = item.name;
    const meta = document.createElement('small'); meta.textContent = providerLabel(driveOf(item));
    if (nameCounts.get(driveOf(item) + ':' + item.name) > 1) meta.textContent += ' · ' + item.path.split('/').slice(2,-1).join('/');
    info.append(title,meta);
    const remove = miniAction(busyPaths.has(item.path)?'已提交':'移除', () => { namerQueue.delete(item.path); updateNamerQueue(); });
    remove.disabled = busyPaths.has(item.path);
    remove.setAttribute('aria-label',`移除 ${item.name}（${meta.textContent}）`);
    row.append(info,remove); selected.append(row);
  }
}

function addNamerItems(items) {
  const busyPaths=submittedPaths();
  const paths = new Set([...namerQueue.keys(), ...items.map(item => item.path)].filter(path=>!busyPaths.has(path)));
  if (paths.size > 30) { toast('每批最多 30 个目录，请分批勾选；当前选择已保留', true); updateNamerQueue(); return false; }
  items.forEach(item => namerQueue.set(item.path, item));
  updateNamerQueue();
  return true;
}

$('#namer-plan-queue').addEventListener('click', planNamerQueue);
$('#namer-queue-count').addEventListener('click', () => {
  const panel = $('#namer-selection'); panel.open = true;
  panel.scrollIntoView({block:'start'});
  $('#namer-selection-heading').focus({preventScroll:true});
});
$('#namer-selection').addEventListener('toggle', () => $('#namer-queue-count').setAttribute('aria-expanded',String($('#namer-selection').open)));
$('#namer-clear-queue').addEventListener('click', () => { const busyPaths=submittedPaths();for(const path of namerQueue.keys())if(!busyPaths.has(path))namerQueue.delete(path);updateNamerQueue(); });

async function planNamerQueue(scope) {
  const busyPaths=submittedPaths();
  const items = (Array.isArray(scope) ? scope.map(path=>namerQueue.get(path)).filter(Boolean) : [...namerQueue.values()]).filter(item=>!busyPaths.has(item.path));
  if (batchPreviewBuilding || !items.length) return;
  batchPreviewBuilding = true;
  const button = $('#namer-plan-queue');
  const target = $('#namer-result');
  const sourceParent = $('#namer-source-parent').checked;
  namerBatchPlans = [];
  button.disabled = true;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    target.className = 'result-space job-card';
    target.innerHTML = `<span class="status running">预览中</span><h3>正在串行识别 ${index + 1}/${items.length}</h3><p>${escapeHtml(item.path)}</p><p>逐个调用 TMDb 并生成只读计划，不会在此阶段改名。</p>`;
    try {
      const identified = await api('/api/namer/identify', {path:item.path, kind:item.kind, title_style:'auto', source_parent:sourceParent});
      const plan = await api('/api/namer/plan', {path:item.path, tmdb_id:identified.tmdb_id, kind:identified.kind || item.kind, title_style:'auto', source_parent:sourceParent, fill_missing:$('#namer-fill-missing').checked});
      namerBatchPlans.push({...plan, queue_item:item});
    } catch (error) {
      namerBatchPlans.push({queue_item:item, error:error.message || String(error), operations:[], conflicts:[]});
    }
  }
  const executable = namerBatchPlans.filter(plan => !plan.error && !plan.conflicts.length && plan.operations.length);
  const operationCount = executable.reduce((sum, plan) => sum + plan.operations.length, 0);
  const failed = namerBatchPlans.length - executable.length;
  target.className = 'result-space result-card';
  target.innerHTML = `<div class="result-toolbar"><div><strong>${executable.length} 个目录可以批量执行</strong><div class="meta">共 ${operationCount} 项改名 · ${failed} 个无需处理或需单独审核</div></div><span class="status ${executable.length ? 'planned' : 'compliant'}">${executable.length ? '等待确认' : '无需执行'}</span></div><div class="compact-task-list">${namerBatchPlans.map(plan => `<article class="compact-task-row"><div><strong>${escapeHtml(plan.queue_item.name)}</strong><small>${plan.error ? escapeHtml(plan.error) : (plan.conflicts.length ? `${plan.conflicts.length} 个冲突` : `${plan.operations.length} 项改名`)}</small></div><span class="status ${plan.error || plan.conflicts.length ? 'failed' : (plan.operations.length ? 'planned' : 'compliant')}">${plan.error || plan.conflicts.length ? '待审核' : (plan.operations.length ? '可执行' : '已规范')}</span></article>`).join('')}</div>${executable.length ? `<div class="apply-panel"><label><span>批量执行确认</span><div class="confirm-row"><input id="batch-apply-confirm" autocomplete="off" placeholder="批量执行 ${executable.length} 个目录"><button class="secondary" id="batch-fill-confirm" type="button">一键填入</button></div></label><button class="primary danger" id="batch-apply-plan" type="button">确认批量执行</button></div>` : ''}`;
  if (executable.length) {
    if(activeBatches.size)$('#batch-apply-plan').textContent='确认并排队';
    $('#batch-fill-confirm').addEventListener('click', () => { $('#batch-apply-confirm').value = `批量执行 ${executable.length} 个目录`; });
    $('#batch-apply-plan').addEventListener('click', () => applyNamerBatch(executable));
  }
  target.querySelectorAll('.compact-task-row').forEach((row, index) => {
    const plan = namerBatchPlans[index];
    if (!plan || (!plan.error && !plan.conflicts.length)) return;
    const actions = document.createElement('div'); actions.className = 'actions';
    const review = document.createElement('button'); review.type = 'button'; review.className = 'mini-button'; review.textContent = '立即处理';
    review.addEventListener('click', () => {
      $('#namer-path').value = plan.queue_item.path;
      $('#namer-kind').value = plan.queue_item.kind || 'tv';
      if (plan.plan_id) renderPlan(plan);
      else {
        $('#namer-id').value = '';
        const advanced = $('#namer-id').closest('details'); if (advanced) advanced.open = true;
        $('#namer-id').focus(); toast('可填写 TMDb 编号后重新识别');
      }
      $('#namer-form').scrollIntoView({behavior:'smooth', block:'start'});
    });
    const skip = document.createElement('button'); skip.type = 'button'; skip.className = 'mini-button'; skip.textContent = '本次跳过';
    skip.addEventListener('click', () => { namerQueue.delete(plan.queue_item.path); row.querySelector('.status').textContent = '已跳过'; updateNamerQueue(); });
    actions.append(review, skip); row.append(actions);
  });
  batchPreviewBuilding = false;
  updateNamerQueue();
  if (namerBatchPlans.some(plan => plan.error)) target.append(miniAction('重试预览',()=>planNamerQueue(scope)));
  target.scrollIntoView?.({block:'start'});
}

async function applyNamerBatch(plans) {
  const button = $('#batch-apply-plan');
  if (button.disabled) return;
  if(plans.some(plan=>!namerQueue.has(plan.queue_item?.path || plan.root))){toast('选择已变更，请重新生成预览',true);return;}
  button.disabled = true;
  try {
    const data = await api('/api/namer/batch/apply', {plan_ids:plans.map(plan => plan.plan_id), confirmation:$('#batch-apply-confirm').value});
    activeBatches.set(data.job_id,plans.map(plan => plan.queue_item?.path || plan.root));
    updateNamerQueue();
    toast(data.status==='queued'?'已确认排队，上一批结束后自动执行':'批量改名已启动');
    pollNamerBatchJob(data.job_id);
  } catch (error) { toast(error.message || String(error), true); button.disabled = false; }
}

async function pollNamerBatchJob(jobId) {
  const target = namerJobCard(jobId);
  try {
    const job = await api(`/api/jobs/${jobId}`);
    target.className = 'result-space job-card';
    const active=Array.isArray(job.active_paths)?job.active_paths:[];
    target.innerHTML = `<span class="status ${escapeHtml(job.status)}">${job.status === 'running' ? '执行中' : (job.status === 'completed' ? '已完成' : '部分失败')}</span><h3>${job.status === 'running' ? `正在处理 ${active.length} 个目录 · 已结束 ${(job.completed||0)+(job.failed||0)}/${job.total}` : `批量改名完成 ${job.completed || 0}/${job.total}`}</h3>${namerProgress(job)}${active.length ? `<ul>${active.map(path=>`<li>${escapeHtml(path)}</li>`).join('')}</ul>` : ''}${job.output ? `<pre>${escapeHtml(job.output)}</pre>` : '<p>最多三个网盘并行，同一网盘逐个处理；页面可以关闭。</p>'}`;
    if (job.status === 'queued') {
      target.innerHTML='<span class="status planned">已确认 · 排队中</span><p>上一批结束后自动执行。</p>';
      setTimeout(() => pollNamerBatchJob(jobId),2500);
    } else if (job.status === 'running') setTimeout(() => pollNamerBatchJob(jobId), 2500);
    else {
      const failed = new Set(job.failedPaths || []);
      (activeBatches.get(jobId)||[]).filter(path => job.status === 'completed' || (job.failedPaths && !failed.has(path))).forEach(path => namerQueue.delete(path));
      activeBatches.delete(jobId);
      updateNamerQueue();
      if (failed.size && namerQueue.size) target.append(miniAction('重新生成预览',planNamerQueue));
      toast(job.status === 'completed' ? '批量改名完成' : '部分目录失败，请查看任务记录', job.status !== 'completed');
    }
  } catch (error) { fail(target, error); target.append(miniAction('重取任务进度',() => pollNamerBatchJob(jobId))); }
}

function namerJobCard(id) {
  if (!jobCards.has(id)) {
    const card=document.createElement('article');card.className='result-space job-card';
    jobCards.set(id,card);$('#namer-execution').prepend(card);
  }
  return jobCards.get(id);
}


async function checkHealth() {
  const dot=$('#service-status');let ok=false;
  try {
    ok=(await api('/api/health')).status==='ok';
  } catch {}
  dot.classList.toggle('ok',ok);dot.classList.toggle('offline',!ok);
  dot.title=ok?'服务正常':'连接异常';dot.setAttribute('aria-label',dot.title);
}

let litepanChanges = [];
let handoffItems = [];
async function loadHandoffInbox() {
  try {
    const data = await api('/api/namer/handoff');
    handoffItems = (data.items || []).filter(row => !row.verification || row.verification === 'verified');
    $('#handoff-status').textContent = data.pending ? `${data.pending} 条通知 · 本批 ${handoffItems.length} 项 · 加入后仍需预览确认` : '暂无收录通知 · 资源完成转存后可通过本机 notify 命令交接';
    $('#handoff-add').disabled = !handoffItems.length;
    $('#handoff-ack').disabled = !handoffItems.length;
  } catch (error) { $('#handoff-status').textContent = `通知读取失败：${error.message}`; }
}
$('#handoff-reload').addEventListener('click', loadHandoffInbox);
$('#handoff-add').addEventListener('click', () => { addNamerItems(handoffItems); toast('通知已加入选择；请生成预览并确认，尚未改名'); });
$('#handoff-ack').addEventListener('click', async () => {
  if (!confirm('📥 仅标记本批通知已处理？不会删除或改名网盘文件。')) return;
  try { await api('/api/namer/handoff/ack', {items:handoffItems.map(({id, signature}) => ({id, signature}))}); await loadHandoffInbox(); }
  catch (error) { toast(error.message, true); }
});
async function loadLitepanChanges() {
  const status = $('#litepan-changes-status');
  try {
    const data = await api('/api/litepan/changes');
    litepanChanges = data.items || [];
    status.textContent = !data.ready ? '等待首次同步建立基线' : data.pending
      ? `${data.pending} 项内容变化 · 本批 ${litepanChanges.length} 项 · 加入后仍需预览确认`
      : `暂无新变化 · 已跟踪 ${data.trackedWorks} 个目录 · 每 5 分钟增量核对`;
    $('#litepan-changes-add').disabled = !litepanChanges.length;
    $('#litepan-changes-ack').disabled = !litepanChanges.length;
  } catch (error) { status.textContent = `变化记录暂不可用：${error.message}`; }
}
$('#litepan-changes-reload').addEventListener('click', loadLitepanChanges);
$('#litepan-changes-add').addEventListener('click', () => addNamerItems(litepanChanges));
$('#litepan-changes-ack').addEventListener('click', async () => {
  if (!confirm(`📋 将本批 ${litepanChanges.length} 项标记为已处理？仅清除变化提示，不修改网盘文件。`)) return;
  try {
    await api('/api/litepan/changes/ack', {items:litepanChanges.map(({id, signature}) => ({id, signature}))});
    await loadLitepanChanges(); toast('已更新变化记录');
  } catch (error) { toast(error.message, true); }
});

applyScene();
$('#theme-choice').value=themeMode;
$('#theme-choice').addEventListener('change',()=>{
  const value=$('#theme-choice').value;
  if(!['auto','light','dark'].includes(value))return;
  themeMode=value;
  try{localStorage.setItem('namer.theme.v1',value);}catch{}
  applyScene();
});
globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener?.('change',applyScene);
setInterval(applyScene, 300000);
const initial = location.hash.slice(1);
function enqueueFromHome(item, preview = false) {
  if (preview && batchPreviewBuilding) { toast('请等待正在生成的预览',true); return; }
  const items=Array.isArray(item)?item:[item];
  if (!items.length || !addNamerItems(items)) return;
  switchView('namer');
  globalThis.scrollTo?.(0, 0);
  if (preview) {
    $('#namer-result').scrollIntoView?.({block:'start'});
    return planNamerQueue([...new Set(items.map(row=>row.path))]);
  }
  toast('已加入改名队列');
}
globalThis.NamerStudio?.initRadar({api,queue:items=>enqueueFromHome(items,true),label:providerLabel,notice:toast});
globalThis.NamerStudio?.initRecap(() => savedSeries.values());
home = globalThis.createNamerHome?.({
  api,
  label: providerLabel,
  openWorkbench: () => { switchView('namer'); globalThis.scrollTo?.(0, 0); },
  pendingCount: count => {
    const counter = $('#namer-nav-count'); counter.hidden = !count;
    counter.textContent = count ? String(count) : '';
  },
  enqueue: enqueueFromHome,
  openTitle: openEditionDetail,
});
globalThis.addEventListener?.('hashchange', () => switchView(location.hash.slice(1)));
$('#tmdb-history').addEventListener('toggle', () => {
  if ($('#tmdb-history').open) { loadDetective(); loadAutomationStatus(); }
});
switchView(initial);
if (initial && initial !== 'home') home?.refresh();
updateNamerQueue();
for (const id of activeBatches.keys()) pollNamerBatchJob(id);
checkHealth();
setInterval(checkHealth,60000);
$('#namer-utilities').addEventListener('toggle', () => {
  if ($('#namer-utilities').open) { loadLitepanChanges(); loadHandoffInbox(); }
});
$('#shelf-reload').addEventListener('click', () => shelfKind==='collection'?loadCollections():shelfKind==='movie'?loadMovieFavorites():loadShelf());
$('#progress-cancel').addEventListener('click', () => $('#progress-dialog').close());
$('#progress-form').addEventListener('submit', async event => {
  event.preventDefault();
  const season = $('#progress-season').value.trim(), episode = $('#progress-episode').value.trim();
  if (!/^\d{1,3}$/.test(season) || !/^\d{1,4}$/.test(episode) || Number(episode)<1) {
    $('#progress-feedback').textContent = '季号请填 0–999，集号请填 1–9999 的整数'; return;
  }
  if ($('#progress-save').disabled || !progressEditingId) return;
  const id=progressEditingId; $('#progress-save').disabled=true;
  try {
    const seed=progressEditingSeed;
    const data=await api('/api/tmdb/shelf',{id,action:'progress',season:Number(season),episode:Number(episode),...(seed?{title:seed.title||seed.originalTitle||( 'TMDb '+id)}:{})});
    renderShelf(data.items); if(data.artwork_pending) scheduleShelfRefresh();
    if(progressEditingId===id&&$('#progress-dialog').open)$('#progress-dialog').close();
    toast('✓ 观看进度已保存；不会自动标记全剧已看');
  } catch(error) { $('#progress-feedback').textContent=error.message; }
  finally { $('#progress-save').disabled=false; }
});
$('#watched-cancel').addEventListener('click', () => $('#watched-dialog').close());
$('#watched-scope').addEventListener('change', fillWatchRecord);
let watchSaving = false;
async function saveWatchRecord(enabled) {
  if (!watchedEditingId || watchSaving) return;
  const scope = $('#watched-scope').value;
  const day = $('#watched-date').value;
  if (enabled && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > watchDateToday() || day < '1900-01-01')) {
    $('#watched-feedback').textContent = '请选择 1900 年至今天之间的有效日期'; return;
  }
  const version = watchedDialogVersion;
  const payload = {id:watchedEditingId,title:watchedEditingTitle,action:'watched',enabled,seasonNumber:scope===''?null:Number(scope)};
  if (enabled && watchedSelectState && scope==='') payload.selectState=true;
  if (enabled) Object.assign(payload,{watchedDate:day,personalStars:$('#watched-stars').value===''?null:Number($('#watched-stars').value)});
  watchSaving = true;
  $('#watched-save').disabled = $('#watched-remove').disabled = true;
  try {
    const data = await api('/api/tmdb/shelf', payload);
    renderShelf(data.items); if (data.artwork_pending) scheduleShelfRefresh();
    if (version === watchedDialogVersion && $('#watched-dialog').open) $('#watched-dialog').close();
    toast(enabled ? '✓ 完看日期与评分已保存' : '已移除这条完看记录');
  } catch (error) { if (version === watchedDialogVersion) $('#watched-feedback').textContent = error.message; }
  finally { watchSaving = false; $('#watched-save').disabled = $('#watched-remove').disabled = false; }
}
$('#watched-form').addEventListener('submit', event => {event.preventDefault();return saveWatchRecord(true)});
$('#watched-remove').addEventListener('click', () => {
  const scope=$('#watched-scope').value;
  if (watchRecord(watchedEditingId,scope) && confirm(`🗑 移除「${completionLabel(scope===''?null:Number(scope))}」的完看日期和评分？其他季与收藏不受影响。`)) return saveWatchRecord(false);
});
collectionUI=globalThis.createCollectionShelf?.({api,apply:applyCollections,openWork:openEditionDetail,paintProgress:paintCollectionProgress,paintCompletion:paintCollectionCompletion,memberArtwork:collectionMemberArtwork,paintMemberNetworks:paintCollectionNetworks,redrawShelf:()=>renderShelf([...savedSeries.values()]),
  missingSeries:members=>seriesShelfLoaded?members.filter(work=>work.kind==='tv'&&!savedSeries.has(String(work.id))).length:null,
  applySeries:reply=>{seriesShelfLoaded=true;renderShelf(reply.items);if(reply.artwork_pending)scheduleShelfRefresh();},notice:toast});
$$('[data-shelf-kind]').forEach(button=>button.addEventListener('click',()=>{
  const target=button.dataset.shelfKind;
  if(!Object.hasOwn(filtersByKind,target))return;
  filtersByKind[shelfKind]=shelfFilter;
  shelfKind=target;shelfFilter=filtersByKind[target];
  renderShelf([...savedSeries.values()]);
  if(target==='collection'&&!collectionsLoaded)loadCollections();
}));
$$('[data-shelf-filter]').forEach(button => button.addEventListener('click', () => { shelfFilter = button.dataset.shelfFilter; renderShelf([...savedSeries.values()]); }));
$('#shelf-network-clear').addEventListener('click',()=>{
  shelfNetwork=null;renderShelf([...savedSeries.values()]);$('[data-shelf-kind="tv"]')?.focus({preventScroll:true});
});
loadShelf();
loadMovieFavorites();
function toggleShelfSearch(open) {
  const field=$('#shelf-search-field'), input=$('#shelf-search'), button=$('#shelf-search-toggle');
  field.hidden=!open;button.setAttribute('aria-expanded',String(open));
  if (open) input.focus();
  else {
    if (input.value) { input.value='';renderShelf([...savedSeries.values()]); }
    button.focus();
  }
}
$('#shelf-search-toggle').addEventListener('click',() => toggleShelfSearch($('#shelf-search-field').hidden));
$('#shelf-search').addEventListener('keydown',event => {
  if (event.key==='Escape') { event.preventDefault();toggleShelfSearch(false); }
});
$('#shelf-search').addEventListener('input',event => {
  if (!event.isComposing) renderShelf([...savedSeries.values()]);
});
$('#shelf-search').addEventListener('compositionend',() => renderShelf([...savedSeries.values()]));
$('#unassigned-series').addEventListener('toggle',renderUnassignedSeries);
