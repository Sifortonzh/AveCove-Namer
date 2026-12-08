'use strict';
const localCoverKey=id=>'namer.collection-cover.v1:'+id;
globalThis.namerCollectionCover=id=>{
  try{
    const data=localStorage.getItem(localCoverKey(id))||'';
    return data.startsWith('data:image/jpeg;base64,')&&data.length<=56000?data:'';
  }catch{return '';}
};
async function shrinkCollectionCover(file){
  if(!file||file.size>16*1024*1024||!/^image\/(?:jpeg|png|webp)$/.test(file.type))throw Error('请选 16 MB 以内的 JPEG、PNG 或 WebP 图片');
  const url=URL.createObjectURL(file);
  const image=new Image();image.src=url;
  try{
    await image.decode();
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    for(const edge of [720,540,380]){
      const scale=Math.min(1,edge/Math.max(image.naturalHeight,image.naturalWidth));
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      ctx.fillStyle='#141c23';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const result=canvas.toDataURL('image/jpeg',.8);
      if(result.startsWith('data:image/jpeg;base64,')&&result.length<=56000)return result;
    }
    throw Error('图片压缩后仍太大，请选更小的图片');
  }finally{URL.revokeObjectURL(url);}
}
globalThis.createCollectionShelf = ({api,apply,openWork,paintProgress,paintCompletion,memberArtwork,paintMemberNetworks,redrawShelf,missingSeries,applySeries,notice}) => {
  const get=id=>document.getElementById(id);
  const make=(tag,text,css)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(css)node.className=css;
    return node;
  };
  const dialog=get('shelf-collection-dialog'), create=get('collection-create'), edit=get('collection-edit');
  const feedback=get('collection-feedback'), results=get('collection-search-results');
  let revision=0, viewId='', progressRows=[], completion=null, bulk=null, sheetRequest=0, previewData=null;
  let networkObservers=[];
  function clearMemberNetworks(){for(const stop of networkObservers)stop();networkObservers=[];}
  dialog.addEventListener('close',()=>{if(!dialog.open)clearMemberNetworks();});
  const sheetForm=get('collection-sheet'), sheetFile=get('collection-sheet-file');
  const sheetPreview=get('collection-sheet-preview'), sheetApply=get('collection-sheet-apply');
  const sheetRows=get('collection-sheet-rows');
  function resetSheet(){
    ++sheetRequest;previewData=null;sheetApply.disabled=true;sheetRows.replaceChildren();
  }
  const button=(text,run,type='button')=>{
    const node=make('button',text,'mini-button');node.type=type;
    if(run)node.onclick=run;
    return node;
  };
  function field(labelText,value=''){
    const label=make('label',labelText);const input=make('input');
    input.required=true;input.maxLength=120;input.value=value;
    label.append(input);return {label,input};
  }
  function newCollection(){
    ++revision;viewId='';progressRows=[];completion=null;bulk=null;
    sheetForm.reset();resetSheet();sheetPreview.disabled=false;
    get('collection-dialog-heading').textContent='添加合集';
    create.hidden=false;edit.hidden=true;feedback.textContent='';
    results.replaceChildren();
    if(!dialog.open)dialog.showModal();
    get('collection-query').focus();
  }
  async function save(payload,control,picking=false){
    const rev=revision;
    control.disabled=true;feedback.textContent='正在保存…';
    try{
      const saved=await api('/api/shelf/collections',payload);
      apply(saved.items);
      if(rev!==revision || !dialog.open)return;
      if(picking){dialog.close();notice(payload.action==='create'?'已新建合集并加入作品':'已加入自定义合集');return;}
      const row=saved.items.find(v=>v.id===saved.changedId);
      if(row) show(row);
      feedback.textContent='已保存';
    }catch(error){if(rev===revision)feedback.textContent=error.message;}
    finally{control.disabled=false;}
  }
  function show(row){
    clearMemberNetworks();
    ++revision;viewId=row.id;
    progressRows=[];bulk=null;
    get('collection-dialog-heading').textContent=row.title;
    feedback.textContent='';create.hidden=true;edit.hidden=false;edit.replaceChildren();
    edit.append(make('p',(row.source==='tmdb'?'TMDb 官方合集':'自定义合集')+' · '+row.members.length+' 部','meta'));
    const summary=make('div',null,'collection-completion');
    completion=[summary,row];edit.append(summary);
    if(row.members.some(work=>work.kind==='tv')){
      const tools=make('div',null,'collection-bulk');
      const count=make('strong');
      let running=false;
      const add=async(state)=>{
        if(running||!missingSeries(row.members))return;
        const rev=revision;
        running=true;refresh();
        try{
          const result=await api('/api/shelf/collections/add-series',{id:row.id,state});
          applySeries(result);
          if(rev===revision&&dialog.open)feedback.textContent=result.added?`已加入 ${result.added} 部剧集`:'没有新的剧集可加入';
        }catch(error){if(rev===revision&&dialog.open)feedback.textContent=error.message;}
        finally{running=false;if(rev===revision)refresh();}
      };
      const queued=button('🕒 加入待看',()=>add('queued'));
      const watching=button('👀 加入在看',()=>add('watching'));
      tools.append(count,queued,watching);edit.append(tools);
      bulk=()=>{
        const missing=missingSeries(row.members);
        count.textContent=missing==null?'正在读取我的剧集':missing?`${missing} 部剧集未入库`:'合集剧集已全部入库';
        queued.disabled=watching.disabled=running||!missing;
      };
    }
    const coverTools=make('div',null,'collection-cover-tools');
    const cover=globalThis.namerCollectionCover(row.id);
    if(cover){const img=make('img');img.alt='当前自定义封面';img.src=cover;coverTools.append(img);}
    const input=make('input');input.type='file';input.accept='image/jpeg,image/png,image/webp';input.hidden=true;
    const choose=button(cover?'更换封面':'选择封面',()=>input.click());
    const rev=revision;
    input.onchange=async()=>{
      choose.disabled=true;
      try{
        const data=await shrinkCollectionCover(input.files[0]);
        if(rev!==revision||!dialog.open)return;
        localStorage.setItem(localCoverKey(row.id),data);
        applyCurrentCovers();show(row);feedback.textContent='封面已保存到本浏览器';
      }catch(error){if(rev===revision)feedback.textContent=error.message||'封面无法保存';}
      finally{choose.disabled=false;}
    };
    coverTools.append(input,choose,make('small','仅保存在此浏览器','meta'));
    if(cover)coverTools.append(button('恢复默认封面',()=>{
      try{localStorage.removeItem(localCoverKey(row.id));applyCurrentCovers();show(row);}
      catch{feedback.textContent='无法清除本地封面';}
    }));
    edit.append(coverTools);
    if(row.overview) edit.append(make('p',row.overview));
    if(row.source==='tmdb'){
      const link=make('a','在 TMDb 查看','mini-button');
      link.href='https://www.themoviedb.org/collection/'+encodeURIComponent(row.tmdbId);
      link.target='_blank';link.rel='noopener noreferrer';edit.append(link);
    }else{
      const rename=make('form',null,'collection-form');
      const name=field('合集名称',row.title), saveName=button('改名',null,'submit');
      rename.append(name.label,saveName);
      rename.onsubmit=e=>{e.preventDefault();save({action:'rename',id:row.id,title:name.input.value},saveName);};
      const add=make('form',null,'collection-form');
      const selector=make('label','成员类型'), kind=make('select');
      for(const [value,text] of [['movie','电影'],['tv','剧集']]){
        const opt=make('option',text);opt.value=value;kind.append(opt);
      }
      selector.append(kind);
      const ident=field('作品 TMDb ID');ident.input.inputMode='numeric';ident.input.pattern='[1-9][0-9]{0,8}';
      const addWork=button('加入',null,'submit');add.append(selector,ident.label,addWork);
      add.onsubmit=e=>{e.preventDefault();save({action:'add',id:row.id,kind:kind.value,mediaId:ident.input.value.trim()},addWork);};
      edit.append(rename,add);
    }
    const members=make('div',null,'collection-members');
    for(const work of row.members){
      const line=make('div',null,'collection-member');
      const open=button(null,()=>{dialog.close();openWork(work);});
      open.classList.add('collection-member-open');
      open.setAttribute('aria-label',work.title);
      const {poster,logo,rating}=memberArtwork(work);
      const art=make('span',work.kind==='movie'?'🎬':'📺','collection-member-poster');
      art.setAttribute('aria-hidden','true');
      const image=(url,cls)=>{
        const img=make('img',null,cls);img.alt='';img.loading='lazy';img.decoding='async';img.src=url;return img;
      };
      if(poster) {
        const img=image(poster);img.onerror=()=>img.remove();art.append(img);
      }
      const label=make('span',null,'collection-member-label');
      const title=make('strong',work.title);
      if(logo) {
        const img=image(logo,'collection-member-logo');
        img.onload=()=>{title.className='sr-only';};
        img.onerror=()=>{img.remove();title.className='';};
        label.append(img);
      }
      label.append(title);
      const facts=[work.year,Number(rating)>0?'★ '+Number(rating).toFixed(1):''].filter(Boolean);
      if(facts.length)label.append(make('small',facts.join(' · '),'meta'));
      open.append(art,label);line.append(open);
      const status=make('div',null,'collection-member-progress');
      progressRows.push([status,work]);
      if(row.source==='custom'){
        const remove=button('移出',()=>save({action:'remove',id:row.id,kind:work.kind,mediaId:work.id},remove));
        remove.setAttribute('aria-label','从合集移出 '+work.title);line.append(remove);
      }
      line.append(status);
      members.append(line);
      if(work.kind==='tv'){
        const platforms=make('div');
        platforms.hidden=true;
        line.append(platforms);
        const stop=paintMemberNetworks?.(platforms,work,()=>dialog.close());
        if(stop)networkObservers.push(stop);
      }
    }
    if(row.members.length)edit.append(members);
    if(!row.members.length) edit.append(make('p','这个合集还没有成员。','meta'));
    if(!dialog.open)dialog.showModal();
    refresh();
  }
  function applyCurrentCovers(){ redrawShelf?.(); }
  function refresh(){
    if(!dialog.open)return;
    if(completion)paintCompletion(...completion);
    bulk?.();
    for(const [host,work] of progressRows)paintProgress(host,work);
  }
  async function pick(work){
    clearMemberNetworks();
    const rev=++revision; viewId='pick'; progressRows=[];completion=null;bulk=null;
    get('collection-dialog-heading').textContent='加入自定义合集';
    create.hidden=true;edit.hidden=false;edit.replaceChildren();
    feedback.textContent='正在读取合集…';
    if(!dialog.open)dialog.showModal();
    const form=make('form',null,'collection-form');
    const name=field('新建自定义合集'), submit=button('新建并加入',null,'submit');
    form.append(name.label,submit);
    form.onsubmit=e=>{e.preventDefault();save({action:'create',title:name.input.value,mediaId:String(work.id),kind:work.kind},submit,true);};
    const membership=make('section',null,'collection-pick-membership');
    const existing=make('form',null,'collection-pick');
    edit.append(membership,existing,form);
    try{
      const {items}=await api('/api/shelf/collections');
      if(rev!==revision||!dialog.open)return;
      feedback.textContent='';
      const joined=items.filter(row=>row.members.some(member=>member.kind===work.kind&&String(member.id)===String(work.id)));
      const joinedIds=new Set(joined.map(row=>row.id));
      membership.append(make('h3',`已加入的合集 · ${joined.length}`));
      if(joined.length){
        const names=make('ul');
        for(const row of joined)names.append(make('li',row.title+(row.shelfHidden?'（已归档）':'')));
        membership.append(names);
      }else membership.append(make('p','这部作品尚未加入合集。','meta'));
      const custom=items.filter(row=>row.source==='custom'&&!row.shelfHidden&&!joinedIds.has(row.id));
      if(!custom.length){existing.append(make('p','没有其他可加入的自定义合集。','meta'));return;}
      const list=make('fieldset',null,'collection-pick-list');
      list.append(make('legend','选择已有合集'));
      const selected=new Set();
      const add=button('加入所选合集',null,'submit');add.classList.add('primary');add.disabled=true;
      let saving=false;
      const sync=()=>{
        add.disabled=saving||!selected.size;
        add.textContent=selected.size?`加入 ${selected.size} 个合集`:'加入所选合集';
      };
      for(const row of custom){
        const line=make('label',null,'collection-pick-choice');
        const check=make('input');check.type='checkbox';
        check.onchange=()=>{if(check.checked)selected.add(row.id);else selected.delete(row.id);sync();};
        line.append(check,make('span',row.title));
        list.append(line);
      }
      existing.append(list,add);
      existing.onsubmit=async e=>{
        e.preventDefault();
        if(saving||!selected.size||submit.disabled)return;
        saving=true;list.disabled=true;submit.disabled=true;sync();
        feedback.textContent='正在保存…';
        try{
          const saved=await api('/api/shelf/collections',{action:'addMany',ids:[...selected],mediaId:String(work.id),kind:work.kind});
          apply(saved.items);
          if(rev!==revision||!dialog.open)return;
          dialog.close();
          notice(saved.addedCount?`已加入 ${saved.addedCount} 个合集`:'所选合集已收录这部作品');
        }catch(error){if(rev===revision)feedback.textContent=error.message;}
        finally{saving=false;list.disabled=false;submit.disabled=false;sync();}
      };
    }catch(error){if(rev===revision)feedback.textContent=error.message;}
  }
  get('open-collection-dialog').onclick=newCollection;
  get('collection-tmdb-search').onsubmit=async event=>{
    event.preventDefault();
    const rev=++revision;
    feedback.textContent='正在查找 TMDb 合集…';results.replaceChildren();
    try{
      const data=await api('/api/shelf/collections/search',{query:get('collection-query').value.trim()});
      if(rev!==revision || !dialog.open || viewId)return;
      feedback.textContent=data.items.length?'':'未找到匹配的 TMDb 合集';
      for(const item of data.items){
        const row=make('div',null,'collection-member');
        const add=button('加入',()=>save({action:'import',tmdbId:item.tmdbId},add));
        row.append(make('strong',item.title+' · '+item.tmdbId),add);results.append(row);
      }
    }catch(error){if(rev===revision)feedback.textContent=error.message;}
  };
  get('collection-create-custom').onsubmit=event=>{
    event.preventDefault();
    save({action:'create',title:get('collection-custom-name').value},event.submitter || event.currentTarget.querySelector('button'));
  };
  sheetFile.onchange=resetSheet;
  sheetPreview.onclick=async()=>{
    resetSheet();
    const request=sheetRequest, since=revision, file=sheetFile.files[0];
    if(!file){sheetRows.textContent='请选择文件';return;}
    const format=file.name.split('.').at(-1).toLowerCase();
    if(!['csv','xlsx'].includes(format)||file.size>44*1024){sheetRows.textContent='仅支持 44 KB 以内的 CSV 或 XLSX';return;}
    sheetPreview.disabled=true;sheetRows.textContent='正在读取表格…';
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      let binary='';
      for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      const payload={format,data:btoa(binary)};
      const result=await api('/api/shelf/collections/sheet',payload);
      if(since!==revision||request!==sheetRequest)return;
      sheetRows.replaceChildren(make('strong',`${result.members.length} 部 · ${result.duplicates} 行重复 · ${result.errors.length} 行无效`));
      if(result.errors.length)sheetRows.append(make('p',result.errors.join('；')));
      const preview=make('div',null,'collection-sheet-preview-list');
      for(const work of result.members)preview.append(make('div',`${work.kind==='tv'?'📺':'🎬'} ${work.title} ${work.year} · TMDb ${work.id}`));
      sheetRows.append(preview);
      if(result.members.length&&!result.errors.length){previewData=payload;sheetApply.disabled=false;}
    }catch(error){if(since===revision&&request===sheetRequest)sheetRows.textContent=error.message;}
    finally{if(since===revision)sheetPreview.disabled=false;}
  };
  sheetForm.onsubmit=async event=>{
    event.preventDefault();
    if(!previewData||sheetApply.disabled)return;
    const rev=revision;
    sheetApply.disabled=sheetPreview.disabled=sheetFile.disabled=true;
    try{
      const result=await api('/api/shelf/collections/sheet',{...previewData,title:get('collection-sheet-name').value,confirm:true});
      apply(result.items);
      if(rev!==revision||!dialog.open)return;
      const created=result.items.find(row=>row.id===result.changedId);
      if(created){show(created);feedback.textContent=`已导入 ${created.members.length} 部作品`;}
    }catch(error){if(rev===revision)sheetRows.textContent=error.message;}
    finally{sheetApply.disabled=!previewData;sheetPreview.disabled=sheetFile.disabled=false;}
  };
  dialog.addEventListener('close',()=>{++revision;viewId='';progressRows=[];completion=null;bulk=null;resetSheet();});
  return {show,pick,refresh};
};
