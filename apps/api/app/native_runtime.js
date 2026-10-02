/* Shared native engine for Host, Display, Audience and PDF export. */
window.lecternBoot = function(doc, mode, report = () => {}) {
  let state, controller, cleanups = [];
  const element = id => document.getElementById(id);
  const runtime = {mode, get state(){return state}, get signal(){return controller?.signal},
    next(){report({type:'navigate',intent:{type:'next'}})},
    previous(){report({type:'navigate',intent:{type:'previous'}})},
    goto(slideId,revealStep=0){report({type:'navigate',intent:{type:'goto',slideId,revealStep}})}
  };
  window.presentation=runtime; window.classroom={};
  const execute = code => {try {return new Function('presentation','classroom',code)(runtime,window.classroom)} catch(error) {report({type:'error',message:String(error)})}};
  const cleanup = () => {for(const fn of cleanups)try{fn()}catch(error){report({type:'error',message:String(error)})}cleanups=[];controller?.abort()};
  element('global-style').textContent=doc.globalCss||'';
  element('theme-style').textContent=doc.theme?.css||'';
  const globalCleanup=execute(doc.globalJs||''),themeCleanup=execute(doc.theme?.js||'');
  const paint = message => {
    const next=message.position, slide=doc.slides.find(s=>s.id===next.slideId);
    if(!slide)return;
    window.classroom=Object.freeze(message.classroom||{});
    if(state?.slideId!==next.slideId){
      cleanup();controller=new AbortController();state=next;
      const layout=(doc.theme?.layouts||[]).find(l=>l.id===slide.layoutId);
      let html=layout?.html||'{{content}}';
      for(const [key,value] of Object.entries(slide.bindings||{}))html=html.split('{{'+key+'}}').join(String(value));
      html=html.split('{{content}}').join(slide.html||'');
      element('slide').className='';element('slide').innerHTML=html;
      const transition=slide.transition||doc.theme?.defaultTransition||'none';
      if(mode!=='export'){
        if(transition==='fade')element('slide').animate([{opacity:0},{opacity:1}],{duration:250});
        else if(transition==='slide')element('slide').animate([{opacity:0,transform:'translateX(64px)'},{opacity:1,transform:'translateX(0)'}],{duration:250});
        else if(/^[\w-]+$/.test(transition)&&transition!=='none')element('slide').className='lectern-transition-'+transition;
      }
      element('layout-style').textContent=layout?.css||'';element('slide-style').textContent=slide.css||'';
      document.querySelectorAll('#slide script').forEach(old=>{const script=document.createElement('script');for(const attr of old.attributes)script.setAttribute(attr.name,attr.value);script.textContent=old.textContent;old.replaceWith(script)});
      for(const code of [layout?.js,slide.js]){const fn=execute(code||'');if(typeof fn==='function')cleanups.push(fn)}
    }
    state=next;
    for(const group of slide.reveal||[])try{document.querySelectorAll(group.selector).forEach(el=>el.style.visibility=next.revealStep>=group.enter&&(group.exit==null||next.revealStep<group.exit)?'visible':'hidden')}catch(error){report({type:'error',message:String(error)})}
    window.dispatchEvent(new CustomEvent('presentationstate',{detail:state}));report({type:'rendered',position:state});
  };
  paint.updateDocument=next=>{Object.assign(doc,next);element('global-style').textContent=doc.globalCss||'';element('theme-style').textContent=doc.theme?.css||''};
  window.addEventListener('pagehide',()=>{cleanup();if(typeof globalCleanup==='function')globalCleanup();if(typeof themeCleanup==='function')themeCleanup()},{once:true});
  return paint;
};
