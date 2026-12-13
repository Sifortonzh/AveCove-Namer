'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const el = (tag, text, css) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (css) node.className = css;
    return node;
  };
  const namedButton = (text, run) => {
    const button = el('button', text, 'mini-button');
    button.type = 'button';
    button.onclick = run;
    return button;
  };
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function watchRecords(items) {
    const records = [];
    for (const row of items) {
      const add = (entry, season) => {
        const date = entry?.watchedDate;
        if (!/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/.test(date || '')) return;
        const parsed = new Date(date + 'T00:00:00Z');
        if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date) return;
        const title = row.translatedTitle || row.originalTitle || row.title || '未命名剧集';
        records.push({id:String(row.id),title,date,season,stars:Number(entry.personalStars)||0});
      };
      if (row.watched) add(row,null);
      for (const [season, entry] of Object.entries(row.seasonCompletions || {})) {
        if (/^\d+$/.test(season)) add(entry,Number(season));
      }
    }
    return records;
  }
  function summarize(records, year) {
    const matching = records.filter(row => row.date.startsWith(year + '-'));
    const months = Array(12).fill(0);
    for (const row of matching) months[Number(row.date.slice(5,7))-1]++;
    const sorted = [...matching].sort((a,b) => b.stars-a.stars || b.date.localeCompare(a.date));
    const favorite = new Map();
    for (const row of sorted) {
      if (row.stars >= 1 && row.stars <= 5 && !favorite.has(row.id)) favorite.set(row.id,row);
    }
    const peak = Math.max(...months);
    return {shows:new Set(matching.map(row=>row.id)).size, whole:matching.filter(row=>row.season==null).length,
      seasons:matching.filter(row=>row.season!=null).length, months, count:matching.length,
      peaks:peak ? months.flatMap((count,i)=>count===peak?[i+1]:[]) : [],
      picks:[...favorite.values()].slice(0,3)};
  }
  const stats = summary => [['已记录剧集',summary.shows],['全剧完看',summary.whole],['季完看',summary.seasons]];

  function exportRecap(year, summary) {
    const canvas = document.createElement('canvas');
    canvas.width = 960; canvas.height = 1200;
    const c = canvas.getContext('2d');
    if (!c) return Promise.reject(new Error('浏览器暂不支持海报导出'));
    const bg = c.createLinearGradient(0,0,960,1200);
    bg.addColorStop(0,'#102222'); bg.addColorStop(1,'#244751');
    c.fillStyle=bg; c.fillRect(0,0,960,1200);
    const text=(value,x,y,size,color='#effcf6',weight=600) => {
      c.font=weight+' '+size+'px system-ui, sans-serif'; c.fillStyle=color; c.fillText(String(value),x,y);
    };
    text('AVECOVE NAMER',68,102,25,'#97dfc9');
    text(year,63,260,132);
    text('观影年鉴',68,345,63);
    stats(summary).forEach(([label,value],i)=>{
      const x=68+i*280; text(value,x,530,69); text(label,x,588,28,'#c4e4da');
    });
    const peak=Math.max(1,...summary.months);
    c.fillStyle='#365a5d'; c.fillRect(68,930,824,2);
    summary.months.forEach((n,i)=>{
      const height=n/peak*214, x=68+i*69;
      c.fillStyle=n===peak?'#a4ebcf':'#6b9f97';
      if(height) c.fillRect(x,930-height,42,height);
      text(i+1,x+7,970,22,'#c4e4da',500);
    });
    text('每月完看记录',68,1060,28,'#c4e4da');
    text('只统计你标记的剧集与季',68,1130,23,'#a9c9c4',500);
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
      if (!blob) { reject(new Error('海报写入失败')); return; }
      const url=URL.createObjectURL(blob);
      const a=el('a'); a.href=url; a.download='Namer-'+year+'-观影年鉴.png';
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
      resolve();
    },'image/png'));
  }

  function initRecap(items) {
    const dialog=byId('watch-recap'), year=byId('recap-year'), host=byId('recap-results');
    const exportButton=byId('recap-download'), status=byId('recap-export-status');
    let records=[], result=null;
    const privacy='海报仅含统计，不公开片名、观看日期或网盘路径。';
    function draw() {
      result=summarize(records,year.value); status.textContent=privacy;
      host.replaceChildren(); exportButton.disabled=!result.count;
      if (!result.count) { host.append(el('p','这一年还没有标记完看的剧集或季。','meta')); return; }
      const tiles=el('div',null,'recap-metrics');
      for (const [label,value] of stats(result)) {
        const tile=el('div',null,'recap-metric');tile.append(el('strong',value),el('span',label));tiles.append(tile);
      }
      host.append(tiles,el('p','最活跃：'+result.peaks.map(m=>m+'月').join('、'),'meta'));
      if (result.picks.length) {
        host.append(el('strong','我的高分记录'));
        const list=el('ul',null,'recap-list');
        result.picks.forEach(row=>list.append(el('li',row.title+' · '+(row.season==null?'全剧':'第 '+row.season+' 季')+' · '+'★'.repeat(row.stars))));
        host.append(list);
      }
    }
    byId('open-watch-recap').onclick=()=>{
      records=watchRecords(items());
      const now=new Intl.DateTimeFormat('en',{timeZone:'Asia/Shanghai',year:'numeric'}).format(new Date());
      const years=[...new Set([now,...records.map(row=>row.date.slice(0,4))])].sort().reverse();
      year.replaceChildren(...years.map(value=>{const option=el('option',value);option.value=value;return option;}));
      draw();dialog.showModal();
    };
    year.onchange=draw;
    exportButton.onclick=async()=>{
      if(!result?.count)return;
      exportButton.disabled=true;
      try { await exportRecap(year.value,result); status.textContent='已生成 PNG · '+privacy; }
      catch { status.textContent='未能生成海报，请重试。'; }
      finally { exportButton.disabled=!result?.count; }
    };
  }

  function initRadar({api, queue, label, notice}) {
    const radar=byId('arrival-radar'), host=byId('arrival-items');
    const more=byId('arrival-more');
    const preview=byId('arrival-preview'), count=byId('arrival-selected');
    const selected=new Set();
    let eligible=new Map();
    const paintSelection=()=>{
      count.textContent='已选 '+selected.size+' 项';
      preview.disabled=!selected.size;
    };
    preview.onclick=()=>queue([...selected].map(path=>eligible.get(path)).filter(Boolean));
    let signature='',busy=false,expanded=false,latest=null;
    const status = {pending:'已通知 · 等待查目录',verified:'已读到作品目录',empty:'目录暂未见视频或子目录',
      unavailable:'目录暂不可读',out_of_scope:'不在已配置的分类内'};
    const render=(direct, bridge)=>{
      const all=[...direct.items.map(row=>({...row,direct:true})),...bridge.items];
      const canPreview=row=>!!row.path&&!row.completedAt&&(!row.direct||row.verification==='verified');
      eligible=new Map(all.filter(canPreview).map(row=>[row.path,row]));
      for (const path of selected) if (!eligible.has(path)) selected.delete(path);
      paintSelection();
      const items=all.slice(0,expanded?12:3);
      more.hidden=all.length<=3;
      more.textContent=expanded?'收起':'查看更多';
      more.setAttribute('aria-expanded',String(expanded));
      if (!items.length) {host.replaceChildren(el('p','暂无到货记录。','intake-empty'));return;}
      host.replaceChildren(...items.map(row=>{
        const card=el('article',null,'intake-row');
        const info=el('div');
        const time=row.receivedAt||row.detectedAt;
        const tag=row.direct ? status[row.verification]||'已通知 · 待核验' : 'LitePan 轮询发现';
        info.append(el('h3',row.name),el('p',[label(row.provider),tag,time?dateFormat.format(new Date(time*1000)):''].filter(Boolean).join(' · ')));
        const actions=el('div',null,'arrival-actions');
        if(row.completedAt){
          const badge=el('span','✅ 已处理','intake-stage');
          badge.dataset.tone='good';
          badge.title='完成时间：'+dateFormat.format(new Date(row.completedAt*1000));
          actions.append(badge);
        } else if(canPreview(row)){
          const label=el('label',null,'arrival-check');
          const input=el('input');input.type='checkbox';input.checked=selected.has(row.path);
          input.setAttribute('aria-label','选择 '+row.name);
          input.onchange=()=>{
            if(input.checked&&selected.size>=30&&!selected.has(row.path)){input.checked=false;notice('每批最多 30 项',true);return;}
            if(input.checked)selected.add(row.path);else selected.delete(row.path);
            for(const check of host.querySelectorAll('input[type="checkbox"]')) if(check.dataset.path===row.path)check.checked=input.checked;
            paintSelection();
          };
          input.dataset.path=row.path;
          label.append(input,el('span','选择'));actions.append(label);
        } else if([undefined,'unavailable','empty'].includes(row.verification)){
          actions.append(namedButton('重试核验',async()=>{try{
            await api('/api/namer/arrivals/retry',{id:row.id,signature:row.signature});await load();
          }catch(error){notice(error.message,true);}}));
        }
        card.append(info,actions);return card;
      }));
    };
    async function load(){
      if(busy||!radar||document.hidden||document.documentElement.dataset.view!=='home')return;
      busy=true;
      try {
        const {direct,bridge}=await api('/api/namer/arrivals');
        const next=JSON.stringify([direct,bridge.items]);
        if(signature!==next){signature=next;latest={direct,bridge};render(direct,bridge);}
      }catch{
        if(!signature) host.replaceChildren(el('p','到货记录暂不可用。','intake-empty'));
      }finally{busy=false;}
    }
    more.onclick=()=>{expanded=!expanded;if(latest)render(latest.direct,latest.bridge);};
    globalThis.addEventListener?.('hashchange',load);
    document.addEventListener('visibilitychange',load);
    setTimeout(load,0);
    setInterval(load,12000);
  }
  function configureVersions({api,kind,id,label,enabled}) {
    const panel=byId('compare-work-versions'), host=byId('work-version-results');
    panel.hidden=!enabled;panel.open=false;host.replaceChildren();
    const keys={resolution:'画质',source:'片源',hdr:'动态范围',video:'视频编码',audio:'音频',language:'语言标注',subtitles:'字幕标注'};
    panel.ontoggle=async()=>{
      if(!panel.open||host.childNodes.length)return;
      host.textContent='读取本地版本标注…';
      const active=panel.ontoggle;
      try{
        const data=await api('/api/work/versions?kind='+encodeURIComponent(kind)+'&id='+encodeURIComponent(id));
        if(panel.ontoggle!==active)return;
        const cards=el('div',null,'version-cards');
        for(const v of data.versions){
          const card=el('article',null,'version-card');
          card.append(el('h4',label(v.provider)),el('p',v.name));
          if(v.path===data.preferred) card.append(el('p','按画质标注优先','version-pick'));
          const dl=el('dl');
          for(const [key,title] of Object.entries(keys)) dl.append(el('dt',title),el('dd',(v[key]||[]).join(' / ')||'—'));
          const path=el('details');path.append(el('summary','目录路径'),el('p',v.path));
          card.append(dl,el('small',v.sampleCount?'目录名 + '+v.sampleCount+' 个缓存文件名样本':'仅目录名'),path);
          cards.append(card);
        }
        if(!cards.childNodes.length) host.replaceChildren(el('p','暂无可比较的版本。','meta'));
        else host.replaceChildren(el('p','仅比较已有标注与缓存，不代表实测画质、音轨或季集完整度。'+(data.truncated?'仅展示前八份。':''),'meta'),cards);
      }catch{
        if(panel.ontoggle!==active)return;
        host.replaceChildren(el('p','版本资料暂不可用。','meta'),namedButton('重试',()=>{
          host.replaceChildren();panel.ontoggle();
        }));
      }
    };
  }
  globalThis.NamerStudio={watchRecords,summarize,initRecap,initRadar,configureVersions};
})();
