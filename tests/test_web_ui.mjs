import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Isolated DOM contract test: no browser, cloud requests or mutations.
const nodes = new Map();
class Element {
  constructor() { this.dataset = {}; this.listeners = {}; this.value = ''; this.innerHTML = ''; this.classList = {add() {}, remove() {}, toggle() {}}; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  querySelectorAll() { return []; }
  querySelector() { return new Element(); }
  replaceChildren(...children) { this.innerHTML = ''; this.children = children; }
  insertAdjacentHTML(position, html) { this.innerHTML += html; }
  showModal() { this.open = true; }
  close() { this.open = false; this.listeners.close?.(); }
  focus() { this.focused = true; }
  setAttribute(name,value) { (this.attributes??={})[name]=String(value); }
  getAttribute(name) { return this.attributes?.[name]??null; }
  append(...children) { (this.children??=[]).push(...children); }
  prepend(...children) { this.children=[...children,...(this.children||[])]; }
  removeChild(child) { this.children=(this.children||[]).filter(x=>x!==child); }
}
const element = selector => {
  if (!nodes.has(selector)) nodes.set(selector, new Element());
  return nodes.get(selector);
};
const calls = [];
const clipboard = [];
const pinStorage=new Map();
const mobileStyles = fs.readFileSync(new URL('../src/avecove_namer/web/styles.css',import.meta.url),'utf8');
assert.match(mobileStyles,/\.search-item,\.event-item \{ grid-template-columns:minmax\(0,1fr\)/);
assert.match(mobileStyles,/\.search-item > \.actions \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
assert.match(mobileStyles,/\.search-item > \.actions > \.shelf-actions \{ grid-column:1\/-1/);
let episodeResponse = async () => ({code:'S01E02', name:'The Kingsroad', translated_name:'国王大道', overview:'中文简介', original_language:'en', detail_url:'https://www.themoviedb.org/tv/1399/season/1/episode/2'});
const artworkData = {tmdb_id:1399,title:'权力的游戏',original_name:'Game of Thrones',original_language:'en',year:'2011',recommended_name:'Game of Thrones (2011)',overview:'简介',season:null,seasons:[{number:1,episode_count:10}],episodes:[],warnings:[],posters:[],backdrops:[],stills:[],detail_url:'https://www.themoviedb.org/tv/1399'};
let artworkResponse = async () => ({data:artworkData});
let directoryResponse = () => ({directories:[]});
const summaryData = {seasons:[{number:0,name:'特别篇',episode_count:3},{number:1,name:'第一季',episode_count:10},{number:2,name:'第二季',episode_count:8}],season_count:2,episode_count:18,has_specials:true,genres:['剧情','悬疑'],series_type:'Scripted',content_ratings:[{country:'US',rating:'TV-MA'}]};
const context = vm.createContext({
  document: {querySelector:element, querySelectorAll:() => [], createElement:()=>new Element(), documentElement:{dataset:{}}},
  location: {pathname:'/media-tools/', hash:'#emby'},
  navigator: {clipboard:{writeText:async text => {clipboard.push(text);}}},
  localStorage:{getItem:key=>pinStorage.get(key)??null,setItem:(key,value)=>pinStorage.set(key,value)},
  setTimeout:() => 1, clearTimeout() {}, setInterval() {}, console,
  fetch:async (url, options) => {
    calls.push({url, options});
    if (url.includes('/api/library/directories?')) return {ok:true, json:async () => directoryResponse(decodeURIComponent(url.split('path=')[1]))};
    if (url.endsWith('/api/watch/trailer')) return {ok:true,json:async()=>({trailer:{key:'8ZyWgArKXEA',site:'YouTube'}})};
    if (url.endsWith('/api/namer/identify')) return {ok:true,json:async()=>({tmdb_id:1399,kind:'tv'})};
    if (url.endsWith('/api/namer/plan')) return {ok:true,json:async()=>({operations:[],conflicts:[]})};
    const data = url.endsWith('/api/tmdb/summary') ? summaryData : url.endsWith('/api/tmdb/episode') ? await episodeResponse(JSON.parse(options.body).code) : url.endsWith('/api/tmdb/artwork') ? await artworkResponse() : url.endsWith('/api/tmdb/shelf') && options?.body ? {items:[]} : {status:'ok'};
    return {ok:true, json:async () => data};
  },
});
vm.runInContext(fs.readFileSync(new URL('../src/avecove_namer/web/app.js', import.meta.url), 'utf8'), context);
assert.equal(vm.runInContext("watchChoice({watched:true,queued:true})",context),'queued');
element('#theme-choice').value='dark';element('#theme-choice').listeners.change();
assert.equal(context.document.documentElement.dataset.scene,'night');
assert.equal(pinStorage.get('namer.theme.v1'),'dark');
element('#theme-choice').value='light';element('#theme-choice').listeners.change();
assert.equal(context.document.documentElement.dataset.scene,'day');
assert.equal(vm.runInContext("shelfStateSelected({watched:true,watchState:'watching'},'watched')",context),false);
assert.match(vm.runInContext("episodeAirDate('2026-12-06')",context),/<time datetime="2026-12-06">/);
assert.equal(vm.runInContext("episodeAirDate('<tag>')",context),'播出日期未知');
vm.runInContext("detail.open=true; configureTrailer({id:'1399',kind:'tv',title:'Example'},editionDetailRevision)",context);
await element('#work-detail-trailer').onclick();
assert.match(element('#work-trailer-panel').children[0].src,/youtube-nocookie\.com\/embed\/8ZyWgArKXEA/);
element('#work-detail').close();
assert.equal(element('#work-trailer-panel').children.length,0);
const movieTrailer = vm.runInContext("const movieTrailerTest=miniAction('▶',null), movieTrailerPanelTest=document.createElement('div');bindTrailer(movieTrailerTest,movieTrailerPanelTest,{id:24,kind:'movie',title:'Example'},()=>true);movieTrailerTest",context);
await movieTrailer.onclick();
assert.equal(JSON.parse(calls.at(-1).options.body).kind,'movie');
await movieTrailer.onclick();
assert.equal(vm.runInContext('movieTrailerPanelTest.hidden',context),true);
const radarStart=calls.length;
await vm.runInContext("addNamerItems([{path:'/123/00剧/示例B',name:'B',kind:'tv'}]);enqueueFromHome([{path:'/115/00剧/示例A',name:'A',kind:'tv'},{path:'/GuangYa/00剧/示例C',name:'C',kind:'tv'}],true)",context);
assert.equal(vm.runInContext('namerQueue.size',context),3);
assert.deepEqual(calls.slice(radarStart).filter(call=>/\/api\/namer\//.test(call.url)&&call.options?.body).map(call=>[call.url.split('/').at(-1),JSON.parse(call.options.body).path]),[['identify','/115/00剧/示例A'],['plan','/115/00剧/示例A'],['identify','/GuangYa/00剧/示例C'],['plan','/GuangYa/00剧/示例C']]);
vm.runInContext("namerQueue.clear();updateNamerQueue()",context);
assert.equal(vm.runInContext('presetCategories.map(category=>category.label).join(",")',context),'剧集,电影,综艺,动漫');
const presetStart = calls.length;
const anime = vm.runInContext('createPresetGroup(mediaPathGroups[1],presetCategories[3])',context);
assert.equal(anime.open,false);
await anime.listeners.toggle();
assert.equal(calls.length,presetStart);
anime.open = true;
await anime.listeners.toggle();
await anime.listeners.toggle();
assert.deepEqual(calls.slice(presetStart).map(c => decodeURIComponent(c.url.split('path=')[1])), ['/GuangYa/00漫']);
directoryResponse = path => ({directories:path === '/GuangYa/00综' ? [{name:'示例综艺',path:'/GuangYa/00综/示例综艺'}] : []});
const varietyStart = calls.length;
const variety = vm.runInContext('createPresetGroup(mediaPathGroups[1],presetCategories[2])',context);
assert.equal(variety.open,false);
await variety.listeners.toggle();
assert.equal(calls.length,varietyStart);
variety.open = true;
await variety.listeners.toggle();
assert.deepEqual(calls.slice(varietyStart).map(c => decodeURIComponent(c.url.split('path=')[1])), ['/GuangYa/00综艺','/GuangYa/00综']);
const varietyPick = variety.children[1].children.find(row=>row.className==='preset-work').children[1];
assert.equal(varietyPick.dataset.path,'/GuangYa/00综/示例综艺');
assert.equal(varietyPick.dataset.kind,'tv');
assert.equal(vm.runInContext('personalStars(3)',context),'★★★');
assert.equal(vm.runInContext('personalStars(null)',context),'');
assert.equal(vm.runInContext('briefFilename({original_title:"花樣年華",title:"花样年华",year:2000})',context),'花樣年華.2000');
assert.equal(vm.runInContext('briefFilename({original_title:"The Odesse",year:2026})',context),'The.Odesse.2026');
assert.equal(vm.runInContext('briefFilename({title:"Example",year:null})',context),'Example');
assert.equal(vm.runInContext('ratingTone("TV-MA")',context),'mature');
assert.equal(vm.runInContext('ratingTone("PG")',context),'general');
assert.equal(vm.runInContext('ratingTone("Unknown")',context),'neutral');
assert.equal(vm.runInContext('ratingTone("PG-13")',context),'teen');
assert.equal(vm.runInContext('ratingTone("16+")',context),'restricted');
assert.equal(vm.runInContext('genreTone("Sci-Fi & Fantasy")',context),'fantasy');
assert.equal(vm.runInContext('genreTone("Drama")',context),'drama');
assert.equal(vm.runInContext('genreTone("犯罪")',context),'mystery');
assert.equal(vm.runInContext('shelfGenreLabels({genres:["Drama","Crime"],series_type:" Scripted "}).join(",")',context),'Drama,Crime');
assert.equal(vm.runInContext('shelfGenreLabels({genres:["Comedy"],series_type:"Miniseries"}).join(",")',context),'Comedy,Miniseries');
vm.runInContext('pinTest=pinButton("namer","/115/show",()=>{});pinTest.onclick({preventDefault(){},stopPropagation(){}})',context);
assert.equal(vm.runInContext('pinned("namer","/115/show")',context),true);
assert.equal(vm.runInContext('pinned("tmdb-search","/115/show")',context),false);
assert.ok(pinStorage.get('namer-page-pins-v1').includes('/115/show'));
assert.equal(vm.runInContext('JSON.stringify(pinOrder("namer",[{path:"/115/other"},{path:"/115/show"}],x=>x.path).map(x=>x.path))',context),'["/115/show","/115/other"]');
vm.runInContext('pinTest.onclick({preventDefault(){},stopPropagation(){}})',context);
assert.equal(vm.runInContext('pinned("namer","/115/show")',context),false);
vm.runInContext(`shelfKind='collection';shelfFilter='all';applyCollections([
  {id:'custom-first',kind:'collection',source:'custom',title:'第一组',members:[]},
  {id:'tmdb-1241',kind:'collection',source:'tmdb',title:'第二组',favorite:true,members:[]},
  {id:'custom-third',kind:'collection',source:'custom',title:'第三组',members:[]}
])`,context);
const collectionKeys=()=>element('#series-shelf-list').children.map(card=>card.children[0].dataset.workkey);
const collectionPin=i=>element('#series-shelf-list').children[i].children[1].children.find(el=>el.className.includes('item-pin'));
assert.deepEqual(collectionKeys(),['collection:custom-first','collection:tmdb-1241','collection:custom-third']);
let pinPrevented=false,pinStopped=false;
const collectionClick={preventDefault(){pinPrevented=true;},stopPropagation(){pinStopped=true;}};
collectionPin(1).onclick(collectionClick);
assert.ok(pinPrevented&&pinStopped,'The pin does not open the collection');
assert.deepEqual(collectionKeys(),['collection:tmdb-1241','collection:custom-first','collection:custom-third']);
assert.equal(collectionPin(0).getAttribute('aria-pressed'),'true');
assert.equal(collectionPin(0).getAttribute('aria-label'),'取消置顶');
assert.equal(JSON.parse(pinStorage.get('namer-page-pins-v1'))['tmdb-collections:all']['tmdb-1241'],true);
vm.runInContext(`pagePins=JSON.parse(localStorage.getItem('namer-page-pins-v1'));renderShelf([])`,context);
assert.equal(collectionKeys()[0],'collection:tmdb-1241');
vm.runInContext(`shelfFilter='favorite';renderShelf([])`,context);
assert.equal(collectionPin(0).getAttribute('aria-pressed'),'false');
vm.runInContext(`shelfFilter='all';renderShelf([])`,context);
collectionPin(0).onclick(collectionClick);
assert.deepEqual(collectionKeys(),['collection:custom-first','collection:tmdb-1241','collection:custom-third']);
vm.runInContext(`shelfKind='tv';collectionItems.clear();renderShelf([])`,context);
for (const [action,icon] of [['favorite','🌟'],['queued','🕒'],['watching','👀'],['watched','✅'],['dropped','⏹️']]) {
  const button = new Element(); context.statusTestButton = button;
  vm.runInContext(`paintShelfStatus(statusTestButton, '${action}', false, 'Example')`, context);
  assert.ok(button.textContent.startsWith(icon)); assert.equal(button.getAttribute('aria-pressed'),'false');
  assert.match(button.getAttribute('aria-label'),/标记.*Example/);
  button.dataset.compact='true';
  vm.runInContext(`paintShelfStatus(statusTestButton, '${action}', true, 'Example')`, context);
  assert.equal(button.textContent,icon); assert.equal(button.getAttribute('aria-pressed'),'true');
  assert.match(button.getAttribute('aria-label'),action==='watched'?/编辑.*Example/:/取消.*Example/);
}
assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(watchedShelfItems([{id:"1",watched:true,watchedDate:"2025-01-01",updatedAt:999},{id:"2",watched:true,watchedDate:"2025-02-01"},{id:"3",watching:true}]).map(x=>x.id))',context)), ['2','1']);
vm.runInContext('savedSeries = new Map([["1",{id:"1",watched:true,watchedDate:"2025-01-01",title:"Test series"}]]) ; openWatchedDate("1")',context);
assert.equal(element('#watched-dialog').open,true);
assert.equal(element('#watched-date').value,'2025-01-01');
element('#watched-date').value='2999-01-01';
const beforeInvalidDate = calls.length;
await element('#watched-form').listeners.submit({preventDefault(){}});
assert.equal(calls.length,beforeInvalidDate);
assert.match(element('#watched-feedback').textContent,/今天/);
element('#watched-cancel').listeners.click();
assert.equal(element('#watched-dialog').open,false);
vm.runInContext('savedSeries = new Map([["1",{id:"1",favorite:true,season:0,episode:12,title:"Specials"}]]); openProgressDialog("1")',context);
assert.equal(element('#progress-dialog').open,true);
assert.equal(element('#progress-season').value,'0');
assert.equal(element('#progress-episode').value,'12');
element('#progress-episode').value='-1';
const beforeProgress=calls.length;
await element('#progress-form').listeners.submit({preventDefault(){}});
assert.equal(calls.length,beforeProgress);
element('#progress-season').value='2';element('#progress-episode').value='5';
await element('#progress-form').listeners.submit({preventDefault(){}});
assert.deepEqual(JSON.parse(calls.at(-1).options.body),{id:'1',action:'progress',season:2,episode:5});
assert.equal(element('#progress-dialog').open,false);
context.confirm=()=>false;
vm.runInContext('savedSeries = new Map([["1",{id:"1",favorite:true,title:"Keep"}]])',context);
const beforeDelete=calls.length;
await vm.runInContext('archiveShelfItem("1")',context);
assert.equal(calls.length,beforeDelete);
context.confirm=()=>true;
await vm.runInContext('archiveShelfItem("1")',context);
assert.deepEqual(JSON.parse(calls.at(-1).options.body),{id:'1',action:'archive',confirm:true});
assert.equal(vm.runInContext('savedSeries.size',context),0);
vm.runInContext('shelfFilter="all";renderShelf([{id:"1",shelfHidden:true,watched:true,watchedDate:"2025-01-01"}])',context);
assert.equal(element('#shelf-count').textContent,'0 / 0');
vm.runInContext('shelfFilter="archived";renderShelf([{id:"1",shelfHidden:true,watched:true,watchedDate:"2025-01-01"}])',context);
assert.equal(element('#shelf-count').textContent,'1 部已归档');
await vm.runInContext('archiveShelfItem("1",true)',context);
assert.deepEqual(JSON.parse(calls.at(-1).options.body),{id:'1',action:'restore',confirm:true});
vm.runInContext('shelfFilter="watched";renderShelf([{id:"1",shelfHidden:true,watched:true,watchedDate:"2025-01-01"}])',context);
assert.equal(element('#shelf-count').textContent,'1 条记录');
vm.runInContext('shelfFilter="all"',context);
assert.equal(vm.runInContext('onSeriesShelf({watched:true})',context),false);
assert.equal(vm.runInContext('onSeriesShelf({watched:true,watching:true})',context),true);
assert.equal(vm.runInContext('onSeriesShelf({watched:true,shelfRestored:true})',context),true);
const progressFixture='{season:2,episode:3,episode_count:18,seasons:[{number:0,episode_count:2},{number:1,episode_count:10},{number:2,episode_count:8}]}';
assert.equal(vm.runInContext(`seriesProgress(${progressFixture}).cumulative`,context),13);
const heatmap = vm.runInContext(`progressMarkup(${progressFixture})`,context);
assert.match(heatmap,/aria-label="本季 · 3\/8"/);
assert.match(heatmap,/aria-label="全剧 · 13\/18"/);
assert.equal((heatmap.match(/class="heatmap-tile/g)||[]).length,26);
assert.equal((heatmap.match(/is-filled/g)||[]).length,16);
assert.match(heatmap,/--heat-tone:0%.*--heat-tone:14%.*--heat-tone:29%/);
assert.doesNotMatch(heatmap,/<progress/);
const longHeatmap = vm.runInContext('heatmapRow({label:"全剧",value:91,total:300,style:"total",limit:32})',context);
assert.match(longHeatmap,/91\/300（多集或多部合并为一格）/);
assert.equal((longHeatmap.match(/class="heatmap-tile/g)||[]).length,32);
assert.equal((longHeatmap.match(/is-partial/g)||[]).length,1);
assert.equal(vm.runInContext('seriesProgress({season:0,episode:1,episode_count:18}).cumulative',context),null);
assert.equal(vm.runInContext('seriesProgress({season:3,episode:1,episode_count:18,seasons:[]}).cumulative',context),null);
const overflowProgress=vm.runInContext('progressMarkup({season:2,episode:8,episode_count:26,seasons:[{number:1,episode_count:65},{number:2,episode_count:6}]})',context);
assert.doesNotMatch(overflowProgress,/8\/6|73\/26|<progress/);
assert.match(overflowProgress,/—\/6.*—\/26/);
assert.match(mobileStyles,/:where\(\.shelf-progress-layout,\.series-card-progress\) \.progress-season\{position:absolute/);
assert.match(mobileStyles,/:where\(\.shelf-progress-layout,\.series-card-progress\) \.progress-season \.watch-heatmap\{width:var\(--heat-size\);grid-template-columns:var\(--heat-size\)\}/);
vm.runInContext('renderShelf([{id:"1399",favorite:true,title:"GOT"}])',context);
assert.match(fs.readFileSync(new URL('../src/avecove_namer/web/app.js',import.meta.url),'utf8'),/https:\/\/www.themoviedb.org\/tv\//);
await vm.runInContext('openWatchedDate("99", "Test series"); getSeriesSummary("99")',context);
assert.deepEqual(element('#watched-scope').children.map(option=>option.value),['','0','1','2']);
element('#watched-scope').value='2';
element('#watched-scope').listeners.change();
element('#watched-date').value='2025-03-01';
element('#watched-stars').value='4';
await element('#watched-form').listeners.submit({preventDefault(){}});
assert.deepEqual(JSON.parse(calls.at(-1).options.body), {id:'99',title:'Test series',action:'watched',enabled:true,seasonNumber:2,watchedDate:'2025-03-01',personalStars:4});
assert.equal(element('#watched-dialog').open,false);
assert.equal(vm.runInContext('JSON.stringify(watchedShelfItems([{id:"99",watched:true,watchedDate:"2025-02-01",seasonCompletions:{"1":{watchedDate:"2025-01-01"},"2":{watchedDate:"2025-03-01",personalStars:4}}}]).map(x=>x.completedSeason))',context),'[2,null,1]');
assert.equal(context.location.hash, 'namer', 'Old Emby bookmark falls back to Namer');
vm.runInContext('switchView("shelf")',context);
assert.equal(element('#page-title').textContent,'收藏');
vm.runInContext('switchView("detective")',context);
assert.equal(context.location.hash,'tmdb');
assert.equal(element('#tmdb-history').open,true);
vm.runInContext('switchView("namer")',context);
assert.equal(element('#page-title').textContent, '网盘');
assert.doesNotMatch(fs.readFileSync(new URL('../src/avecove_namer/web/index.html', import.meta.url), 'utf8'), /scout-workbench|巡影收录目录|AveCove Media Tools/);
assert.equal(context.document.documentElement.dataset.view,'namer');
vm.runInContext('renderSearch([{id:1399,kind:"tv",title:"权力的游戏"}], "tv")', context);
assert.match(element('#tmdb-result').innerHTML, /episode-icon[^>]+aria-label="查询单集"[^>]*>🎬<\/button>/);
vm.runInContext('renderSearch([{id:843,kind:"movie",title:"花樣年華"}], "movie")', context);
assert.doesNotMatch(element('#tmdb-result').innerHTML, /episode-button/);
vm.runInContext('openEpisodeDialog("1399", "权力的游戏")', context);
assert.equal(element('#episode-dialog').open, true);
element('#episode-season').value = '1';
element('#episode-number').value = '2';
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.equal(element('#episode-season').value, '01');
assert.equal(element('#episode-number').value, '02');
assert.match(element('#episode-result').innerHTML, /The Kingsroad/);
assert.match(element('#episode-result').innerHTML, /中文简介/);
assert.deepEqual(JSON.parse(calls.at(-1).options.body), {tmdb_id:'1399', code:'S01E02'});
element('#episode-season').value = 'S_';
const before = calls.length;
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.equal(calls.length, before, 'Invalid input sends no request');
element('#episode-season').value = '0';
element('#episode-number').value = '1';
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.deepEqual(JSON.parse(calls.at(-1).options.body), {tmdb_id:'1399', code:'S00E01'});
element('#episode-season').value = '100';
element('#episode-number').value = '002';
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.deepEqual(JSON.parse(calls.at(-1).options.body), {tmdb_id:'1399', code:'S100E02'});
episodeResponse = async code => {
  if (code === 'S01E03') throw new Error('第 3 集暂不可用');
  return {code,name:code === 'S01E02' ? 'The Kingsroad' : 'Cripples, Bastards, and Broken Things'};
};
element('#episode-season').value = '1';
element('#episode-number').value = '2';
element('#episode-end').value = '4';
vm.runInContext('savedSeries.set("1399",{id:"1399",season:1,episode:1})',context);
const rangeStart = calls.length;
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.deepEqual(calls.slice(rangeStart).map(c => JSON.parse(c.options.body).code), ['S01E02','S01E03','S01E04']);
assert.match(element('#episode-result').innerHTML, /第 3 集暂不可用/);
await element('#episode-copy-range').onclick();
assert.equal(clipboard.at(-1), 'E02: The Kingsroad\nE04: Cripples, Bastards, and Broken Things');
assert.equal(vm.runInContext('savedSeries.get("1399").episode',context),1);
vm.runInContext('savedSeries.delete("1399")',context);
element('#episode-end').value = '14';
const invalidRangeStart = calls.length;
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.equal(calls.length, invalidRangeStart);
assert.match(element('#episode-result').innerHTML, /最多查询 12 集/);
element('#episode-end').value = '';
assert.equal(vm.runInContext('directoryMatches("Ｂetter Call Saul (2022)", "better 2022")',context),true);
assert.equal(vm.runInContext('directoryMatches("Better Call Saul (2022)", "better 2020")',context),false);
assert.equal(vm.runInContext('directoryMatches("知否放大镜", "  ")',context),true);
episodeResponse = async () => { throw new Error('未找到该集'); };
element('#episode-season').value = '99';
element('#episode-number').value = '999';
await element('#episode-form').listeners.submit({preventDefault() {}});
assert.match(element('#episode-result').innerHTML, /未找到该集/);
assert.equal(element('#episode-submit').disabled, false);
element('#episode-close').listeners.click();
assert.equal(element('#episode-dialog').open, false);
await vm.runInContext('loadSource("1399")', context);
assert.equal(element('#tmdb-artwork').hidden, false);
assert.match(element('#tmdb-result').innerHTML, /Game of Thrones/);
assert.match(element('#tmdb-artwork').innerHTML, /artwork-season/);
assert.match(element('#tmdb-artwork').innerHTML, /暂无此类图片/);
artworkResponse = async () => ({data:{...artworkData,season:1,episodes:[{episode:2,name:'The Kingsroad',overview:'source text'}],posters:[{file_path:'/abc.jpg',original_url:'https://image.tmdb.org/t/p/original/abc.jpg',preview_url:'https://image.tmdb.org/t/p/w500/abc.jpg',vote_count:3,vote_average:8,width:1000,height:1500}]}});
await vm.runInContext('loadSource("1399", 1)', context);
assert.match(element('#tmdb-result').innerHTML, /The Kingsroad/);
assert.match(element('#tmdb-artwork').innerHTML, /★ 8.00/);
assert.match(element('#tmdb-artwork').innerHTML, /api\/tmdb\/image\?path=/);
assert.deepEqual(JSON.parse(calls.at(-1).options.body), {tmdb_id:'1399',season:1});
let resolveOldArtwork;
artworkResponse = () => new Promise(resolve => { resolveOldArtwork = resolve; });
const oldArtwork = vm.runInContext('loadSource("1399", 1)', context);
artworkResponse = async () => ({data:{...artworkData,original_name:'Latest selection'}});
await vm.runInContext('loadSource("1399")', context);
resolveOldArtwork({data:{...artworkData,original_name:'Stale selection'}});
await oldArtwork;
assert.match(element('#tmdb-result').innerHTML, /Latest selection/);
assert.doesNotMatch(element('#tmdb-result').innerHTML, /Stale selection/);
vm.runInContext('renderSearch([{id:1399,kind:"tv",title:"权力的游戏"}], "tv")', context);
assert.equal(element('#tmdb-artwork').hidden, true);
// Notifications only select paths; explicit preview/apply remains separate.
const notifyStart = calls.length;
vm.runInContext('handoffItems=[{id:"notice-1",signature:"v1",path:"/123/00影/01国/Example",name:"Example",provider:"123",kind:"movie"}]', context);
element('#handoff-add').listeners.click();
assert.equal(calls.length, notifyStart, 'Adding notification to queue performs no cloud or apply request');
assert.equal(vm.runInContext('namerQueue.has("/123/00影/01国/Example")', context), true);
assert.match(fs.readFileSync(new URL('../src/avecove_namer/web/index.html', import.meta.url), 'utf8'), /namer-icon\.svg\?v=1\.0\.0/);
console.log('UI contracts passed: startup, TV/movie, dialogs, artwork, validation and notification-to-queue without cloud mutation');
const facts=vm.runInContext(`seriesInfoMarkup(${JSON.stringify(summaryData)})`,context);
assert.match(facts,/2 季/); assert.match(facts,/Season 01/); assert.match(facts,/10 集/); assert.match(facts,/8 集/);
assert.match(facts,/特别篇 S00/); assert.match(facts,/剧情 · 悬疑/); assert.match(facts,/US · TV-MA/);
const emptyFacts=vm.runInContext('seriesInfoMarkup({})',context);
assert.match(emptyFacts,/季数暂无资料/); assert.match(emptyFacts,/不代表全年龄/);
const countBeforeSummary=calls.length;
await vm.runInContext('loadSeriesSummary("1399", document.querySelector("#test-summary"))',context);
await vm.runInContext('loadSeriesSummary("1399", document.querySelector("#test-summary"))',context);
assert.equal(calls.length-countBeforeSummary,1,'Summary uses one shared request, not image/episode traversal');
assert.match(element('#test-summary').innerHTML,/TV-MA/);
assert.equal(element('#test-summary').getAttribute('aria-busy'),'false');
console.log('Series facts UI: season distribution, regional classifications, missing data and lightweight shared request passed.');
element('#tmdb-query').value='1399'; element('#tmdb-year').value='';
const beforeIdLookup=calls.length;
await element('#tmdb-form').listeners.submit({preventDefault(){}});
assert.equal(calls.slice(beforeIdLookup).some(call=>call.url.endsWith('/api/library/search')),false);
await element('#library-search-button').listeners.click();
const lookupById = calls.at(-1);
assert.match(lookupById.url,/\/api\/library\/search$/);
assert.equal(JSON.parse(lookupById.options.body).index_only, true, 'TMDb ID lookup checks only the local cache');

const shelfStart = calls.length;
vm.runInContext(`shelfFilter='all';renderShelf([
  {id:'1399',originalTitle:'Game of Thrones',translatedTitle:'权力的游戏'},
  {id:'157744',originalTitle:'1923'}
])`,context);
for (const value of [' 权力的 ','GAME OF THRONES','ＴＭＤＢ：１３９９','1923','157744']) {
  element('#shelf-search').value = value;
  element('#shelf-search').listeners.input({});
  assert.equal(element('#shelf-count').textContent,'1 / 2');
}
element('#shelf-search').value = '找不到';
element('#shelf-search').listeners.input({});
assert.equal(element('#shelf-count').textContent,'0 / 2');
element('#shelf-search').value = '';
element('#shelf-search').listeners.input({});
assert.equal(element('#shelf-count').textContent,'2 / 2');
assert.equal(calls.length,shelfStart,'Shelf search only filters existing local browser state');
const markup = fs.readFileSync(new URL('../src/avecove_namer/web/index.html', import.meta.url), 'utf8');
const intake = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../src/avecove_namer/web/home.js', import.meta.url), 'utf8'), intake);
assert.equal(vm.runInContext(`matchIntake({name:'Breaking Bad',chineseName:'绝命毒师',provider:'115',tmdbId:'1396'},'１１５ 绝命')`, intake), true);
assert.equal(vm.runInContext(`matchIntake({name:'Breaking Bad',provider:'115'},'光鸭')`, intake), false);
assert.match(markup,/type="search" id="intake-search"/);
assert.match(markup,/id="arrival-radar"/);
assert.doesNotMatch(markup,/id="home-next"/);
assert.match(markup,/data-shelf-filter="dropped"/);
assert.deepEqual([...markup.matchAll(/data-shelf-kind="([^"]+)"/g)].map(row=>row[1]),['tv','movie','collection']);
assert.match(markup,/id="collection-tmdb-search"[\s\S]*id="collection-create-custom"/);
assert.equal(vm.runInContext(`shelfTitleMatches({id:'tmdb:1241',tmdbId:'1241',members:[{title:'魔法石'}]},'魔法石')`,context),true);
assert.equal(vm.runInContext('onSeriesShelf({dropped:true,favorite:true})',context),false);
assert.match(markup,/id="compare-work-versions"/);
assert.match(markup,/id="watch-recap"/);
const studio = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../src/avecove_namer/web/studio.js', import.meta.url), 'utf8'), studio);
assert.deepEqual(JSON.parse(vm.runInContext(`JSON.stringify(NamerStudio.summarize(NamerStudio.watchRecords([
  {id:1,title:'Example',watched:true,watchedDate:'2026-03-01',personalStars:5,seasonCompletions:{1:{watchedDate:'2026-03-09',personalStars:4}}},
  {id:2,title:'Legacy',watched:true},
  {id:3,title:'Old',watched:true,watchedDate:'2025-02-15'}
]),'2026'))`,studio)),{shows:1,whole:1,seasons:1,months:[0,0,2,0,0,0,0,0,0,0,0,0],count:2,peaks:[3],picks:[{id:'1',title:'Example',date:'2026-03-01',season:null,stars:5}]});
assert.match(markup,/id="work-detail-episode"[^>]*aria-label="查询单集"[^>]*>🎬<\/button>/);
assert.match(markup,/work-detail-hero[\s\S]*work-detail-summary-title[\s\S]*work-detail-resources-title/);
assert.match(markup,/id="work-parental-guide-title">家长指南/);
const detailHeading=vm.runInContext(`const logoHeadingTest=document.createElement('h2');paintWorkDetailTitle(logoHeadingTest,'石油天王','/landman.png');logoHeadingTest`,context);
assert.equal(detailHeading.children[0].textContent,'石油天王');
assert.equal(detailHeading.children[1].hidden,true);
detailHeading.children[1].onload();
assert.equal(detailHeading.children[1].hidden,false);
assert.equal(detailHeading.children[0].className,'sr-only');
detailHeading.children[1].remove=()=>detailHeading.removeChild(detailHeading.children[1]);
detailHeading.children[1].onerror();
assert.equal(detailHeading.children.length,1);
assert.equal(detailHeading.children[0].className,'');
const guide=vm.runInContext(`const parentGuideTest=document.createElement('section');paintParentalGuide(parentGuideTest,{kind:'tv',id:'71912'},true);parentGuideTest`,context);
assert.deepEqual(guide.children[0].children.map(tile=>tile.children[1].textContent),
 ['严重（1,439 票）','严重（831 票）','中等（530 票）','轻微（631 票）','中等（449 票）']);
assert.match(guide.children[1].textContent,/截图快照/);
assert.equal(guide.children[1].children.at(-1).href,'https://www.imdb.com/title/tt5180504/parentalguide/');
vm.runInContext(`paintParentalGuide(parentGuideTest,{kind:'movie',id:'71912',imdbId:'tt0133093'})`,context);
assert.equal(guide.children.length,1,'Opening another work clears the old snapshot');
assert.equal(guide.children[0].children.at(-1).href,'https://www.imdb.com/title/tt0133093/parentalguide/');
vm.runInContext(`paintParentalGuide(parentGuideTest,{kind:'tv',id:'42',imdbId:'https://example.invalid/'})`,context);
assert.equal(guide.children[0].children,undefined,'Do not link invalid IDs');
assert.doesNotMatch(markup,/resource-columns|resource-tabs|tool-sidebar|mobile-menu/);
assert.equal((markup.match(/data-view="/g) || []).length,4);
assert.match(markup,/id="namer-presets"[\s\S]*id="namer-selection"[\s\S]*id="namer-result"[\s\S]*id="namer-plan-queue"/);
vm.runInContext(`namerQueue.clear(); addNamerItems([
 {name:'同名',path:'/115/00剧/01美/同名',kind:'tv'},
 {name:'同名',path:'/123/00剧/01美/同名',kind:'tv'}
]);`,context);
assert.equal(element('#namer-queue-count').textContent,'已选 2 项');
element('#namer-selected').children[0].children[1].onclick();
assert.equal(vm.runInContext('namerQueue.has("/123/00剧/01美/同名")',context),true);
assert.equal(element('#namer-queue-count').textContent,'已选 1 项');
element('#namer-clear-queue').listeners.click();
assert.equal(element('#namer-plan-queue').disabled,true);

const logoCard = vm.runInContext('editionCoverCard({id:"1399",kind:"tv",originalTitle:"Game of Thrones",logoPath:"/title.png"})',context);
const logoHeading = logoCard.children[0].children[1];
assert.equal(logoHeading.children[0].textContent,'Game of Thrones','Readable title exists before the image loads');
assert.match(logoHeading.children[1].src,/\/w300\/title\.png$/);
logoHeading.children[1].onload();
assert.equal(logoHeading.children[0].className,'sr-only','Loaded title logo replaces visible text, not its accessible name');
const movieCard = vm.runInContext('editionCoverCard({id:"1",kind:"movie",title:"Film",logoPath:"/other.png"})',context);
assert.equal(movieCard.children[0].children[1].children.length,1,'Movie cards do not adopt the series title logo');
const storedProgressCard = vm.runInContext(`editionCoverCard({
id:'1399',kind:'tv',title:'Series', season:2,episode:3,seasons:[{number:1,episode_count:5},{number:2,episode_count:8}],episode_count:18
})`,context);
assert.match(storedProgressCard.children[2].innerHTML,/progress-season[\s\S]*本季 · 3\/8[\s\S]*progress-total[\s\S]*全剧 · 8\/18/);
const iconActions = storedProgressCard.children[1].children.at(-1).children;
assert.ok(iconActions.some(action=>action.getAttribute('aria-label')==='录入观看进度' && action.textContent==='✏️'));
assert.ok(iconActions.some(action=>action.getAttribute('aria-label')==='归档' && action.textContent==='📦'));
const collectionProgress = vm.runInContext(`
  progressCollection={members:[{kind:'tv',id:'1'},{kind:'movie',id:'1'},{kind:'tv',id:'2'},{kind:'tv',id:'1'}]};
  savedSeries=new Map([['1',{watched:true,shelfHidden:true}],['2',{seasonCompletions:{1:{watchedDate:'2026-01-01'}}}]]);
  movieFavorites=new Map([['1',{watched:false}]]);
  seriesShelfLoaded=true; movieFavoritesLoaded=true;
  JSON.stringify(collectionWatchProgress(progressCollection))
`,context);
assert.deepEqual(JSON.parse(collectionProgress),{total:3,watched:1});
assert.match(vm.runInContext(`movieFavorites.get('1').watched=true; const watchBadge=document.createElement('div');paintCollectionCompletion(watchBadge,progressCollection); watchBadge.innerHTML`,context),/已看 · 2\/3/);
assert.equal(vm.runInContext('movieFavoritesLoaded=false;collectionWatchProgress(progressCollection).watched',context),null);
vm.runInContext(`renderShelf([
  {id:'1399',title:'Example',networks:[{id:49,name:'HBO',logoPath:'/hbo.png'}]},
  {id:'892',title:'Other',networks:[{id:21,name:'Netflix'}]},
  {id:'571',title:'Already watched',watched:true,shelfHidden:true,networks:[{id:49,name:'HBO with changed title'}]},
]);`,context);
const logoButton=element('#series-shelf-list').children[0].children[1].children[0].children[0];
assert.match(logoButton.getAttribute('aria-label'),/HBO/);
const platformImage=logoButton.children[0];
assert.match(platformImage.src,/^\/media-tools\/api\/tmdb\/network-logo\?path=%2Fhbo\.png$/);
assert.notEqual(platformImage.hidden,true,'A lazy logo must be visible to start loading');
assert.equal(logoButton.children.length,1,'Names are accessible labels, not visible substitutes');
platformImage.remove=()=>logoButton.removeChild(platformImage);
platformImage.onerror();assert.match(platformImage.src,/\/w154\/hbo\.png$/);
platformImage.onerror();assert.equal(logoButton.children[0].className,'network-logo-placeholder');
assert.equal(logoButton.children[0].textContent,'HBO');
const compactNetworks=vm.runInContext(`const networkHost=document.createElement('div');paintCollectionNetworks(networkHost,{kind:'tv',id:'1399'},()=>{});networkHost`,context);
assert.equal(compactNetworks.className,'network-logos network-logos-compact');
assert.equal(compactNetworks.children[0].getAttribute('aria-label'),'HBO · 查看库中剧集');
logoButton.onclick({stopPropagation(){}});
assert.equal(element('#shelf-network-filter').hidden,false);
assert.match(element('#shelf-network-label').textContent,/HBO · 2 部/);
assert.deepEqual(element('#series-shelf-list').children.map(card=>card.children[0].dataset.workkey),['tv:1399','tv:571']);
element('#shelf-network-clear').listeners.click();
assert.equal(element('#shelf-network-filter').hidden,true);
assert.deepEqual(element('#series-shelf-list').children.map(card=>card.children[0].dataset.workkey),['tv:1399','tv:892']);
element('#shelf-search-field').hidden = true;
element('#shelf-search-toggle').listeners.click();
assert.equal(element('#shelf-search-field').hidden,false);
assert.equal(element('#shelf-search').focused,true);
element('#shelf-search').listeners.keydown({key:'Escape',preventDefault(){}});
assert.equal(element('#shelf-search-field').hidden,true);
assert.equal(element('#shelf-search-toggle').getAttribute('aria-expanded'),'false');

assert.match(markup,/<details class="unassigned-series" id="unassigned-series" hidden>/);
context.document.getElementById=id=>element('#'+id);
vm.runInContext(fs.readFileSync(new URL('../src/avecove_namer/web/shelf-collections.js',import.meta.url),'utf8'),context);
await vm.runInContext(`
  const fixtures=[
    {id:'first',kind:'collection',title:'可选择 A',source:'custom',members:[]},
    {id:'joined',kind:'collection',title:'原有合集',source:'custom',members:[{id:'1',kind:'tv'}]},
    {id:'second',kind:'collection',title:'可选择 B',source:'custom',members:[{id:'1',kind:'movie'}]},
    {id:'archive',kind:'collection',title:'归档合集',source:'custom',shelfHidden:true,members:[{id:'1',kind:'tv'}]}
  ];
  let lastPickRequest, pickerFail=true;
  shelfKind='collection';shelfFilter='all';seriesShelfLoaded=true;
  renderShelf([{id:'1',title:'已入组'},{id:'2',title:'未入组',watched:true},{id:'3',title:'已归档',shelfHidden:true}]);
  applyCollections(fixtures);
  collectionUI=createCollectionShelf({api:async (path,payload)=>{
    if(!payload)return {items:fixtures};
    lastPickRequest=payload;
    if(pickerFail)throw Error('暂时失败');
    for(const row of fixtures.filter(row=>payload.ids.includes(row.id)))row.members.push({id:payload.mediaId,kind:payload.kind});
    return {items:fixtures,addedCount:payload.ids.length};
  },apply:applyCollections,notice:()=>{}});
  collectionUI.pick({kind:'tv',id:'1'})
`,context);
assert.equal(element('#unassigned-series').hidden,false);
assert.equal(element('#unassigned-series-summary').textContent,'未加入合集的剧集 · 1');
assert.equal(element('#unassigned-series-list').children.length,0,'Collapsed list is not rendered');
element('#unassigned-series').open=true;
element('#unassigned-series').listeners.toggle();
assert.equal(element('#unassigned-series-list').children[0].children[0].textContent,'未入组');
const [existingMembership,collectionForm]=element('#collection-edit').children;
assert.equal(existingMembership.children[0].textContent,'已加入的合集 · 2');
assert.deepEqual(existingMembership.children[1].children.map(node=>node.textContent),['原有合集','归档合集（已归档）']);
const [multiChoices,multiSubmit]=collectionForm.children;
assert.equal(multiSubmit.disabled,true);
assert.deepEqual(multiChoices.children.slice(1).map(node=>node.children[1].textContent),['可选择 A','可选择 B']);
for(const row of multiChoices.children.slice(1)){row.children[0].checked=true;row.children[0].onchange();}
await collectionForm.onsubmit({preventDefault(){}});
assert.equal(element('#collection-feedback').textContent,'暂时失败');
assert.equal(multiSubmit.textContent,'加入 2 个合集');
vm.runInContext('pickerFail=false',context);
await collectionForm.onsubmit({preventDefault(){}});
assert.equal(vm.runInContext('JSON.stringify(lastPickRequest)',context),'{"action":"addMany","ids":["first","second"],"mediaId":"1","kind":"tv"}');
assert.equal(element('#shelf-collection-dialog').open,false);
vm.runInContext(`fixtures[0].members.push({id:2,kind:'tv'});applyCollections(fixtures)`,context);
assert.equal(element('#unassigned-series-summary').textContent,'未加入合集的剧集 · 0');
