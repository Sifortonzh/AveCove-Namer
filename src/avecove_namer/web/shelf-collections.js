'use strict';
globalThis.createCollectionShelf = ({api,apply,openWork,paintProgress,paintCompletion,notice}) => {
  const get=id=>document.getElementById(id);
  const make=(tag,text,css)=>{
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(css)node.className=css;
    return node;
  };
  const dialog=get('shelf-collection-dialog'), create=get('collection-create'), edit=get('collection-edit');
  const feedback=get('collection-feedback'), results=get('collection-search-results');
  let revision=0, viewId='', progressRows=[], completion=null;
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
    ++revision;viewId='';progressRows=[];completion=null;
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
      if(picking){dialog.close();notice('已加入自定义合集');return;}
      const row=saved.items.find(v=>v.id===saved.changedId);
      if(row) show(row);
      feedback.textContent='已保存';
    }catch(error){if(rev===revision)feedback.textContent=error.message;}
    finally{control.disabled=false;}
  }
  function show(row){
    ++revision;viewId=row.id;
    progressRows=[];
    get('collection-dialog-heading').textContent=row.title;
    feedback.textContent='';create.hidden=true;edit.hidden=false;edit.replaceChildren();
    edit.append(make('p',(row.source==='tmdb'?'TMDb 官方合集':'自定义合集')+' · '+row.members.length+' 部','meta'));
    const summary=make('div',null,'collection-completion');
    completion=[summary,row];edit.append(summary);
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
    for(const work of row.members){
      const line=make('div',null,'collection-member');
      line.append(button([work.kind==='movie'?'🎬':'📺',work.title,work.year].filter(Boolean).join(' '),()=>{
        dialog.close();openWork(work);
      }));
      const status=make('div',null,'collection-member-progress');
      progressRows.push([status,work]);
      if(row.source==='custom'){
        const remove=button('移出',()=>save({action:'remove',id:row.id,kind:work.kind,mediaId:work.id},remove));
        remove.setAttribute('aria-label','从合集移出 '+work.title);line.append(remove);
      }
      line.append(status);
      edit.append(line);
    }
    if(!row.members.length) edit.append(make('p','这个合集还没有成员。','meta'));
    if(!dialog.open)dialog.showModal();
    refresh();
  }
  function refresh(){
    if(!dialog.open)return;
    if(completion)paintCompletion(...completion);
    for(const [host,work] of progressRows)paintProgress(host,work);
  }
  async function pick(work){
    const rev=++revision; viewId='pick'; progressRows=[];completion=null;
    get('collection-dialog-heading').textContent='加入自定义合集';
    create.hidden=true;edit.hidden=false;edit.replaceChildren();
    feedback.textContent='正在读取合集…';
    if(!dialog.open)dialog.showModal();
    try{
      const {items}=await api('/api/shelf/collections');
      if(rev!==revision||!dialog.open)return;
      feedback.textContent='';
      const custom=items.filter(row=>row.source==='custom'&&!row.shelfHidden);
      for(const row of custom){
        const already=row.members.some(member=>member.kind===work.kind&&String(member.id)===String(work.id));
        const add=button(already?'已加入':row.title,()=>save({action:'add',id:row.id,mediaId:String(work.id),kind:work.kind},add,true));
        add.disabled=already;
        if(already)add.title=row.title;
        const line=make('div',null,'collection-member');line.append(add);edit.append(line);
      }
      if(!custom.length)edit.append(make('p','还没有可编辑的合集。TMDb 官方合集不能添改成员。','meta'),button('新建自定义合集',newCollection));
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
  dialog.addEventListener('close',()=>{++revision;viewId='';progressRows=[];completion=null;});
  return {show,pick,refresh};
};
