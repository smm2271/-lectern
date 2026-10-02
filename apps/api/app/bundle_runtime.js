/* Runs inside the opaque-origin bundle iframe. All control uses a private port. */
(() => {
  let channel, adapter, position, desired, applying = Promise.resolve();
  const metadata = window.__lecternBundle;
  const send = message => channel?.postMessage(message);
  let lastActivity = 0;
  for (const event of ['pointermove','pointerdown','keydown']) window.addEventListener(event,()=>{
    if(Date.now()-lastActivity>500){lastActivity=Date.now();send({type:'activity'});}
  });
  window.addEventListener('error',event=>send({type:'error',message:event.message}));
  window.addEventListener('keydown',event=>{
    if(!event.isTrusted || event.repeat || event.isComposing || event.target?.closest?.('input,textarea,select,[contenteditable]')) return;
    const type=event.key===metadata.keyboard.next?'next':event.key===metadata.keyboard.previous?'previous':null;
    if(type && channel){event.preventDefault();event.stopImmediatePropagation();send({type:'navigate',intent:{type}});}
  },true);
  const ordinal = p => {
    let n = 0;
    for (const s of metadata.slides) {
      if (s.id === p.slideId) return n + p.revealStep;
      n += s.revealSteps + 1;
    }
    throw Error('Unknown bundle slide');
  };
  const apply = value => {
    desired = value;
    applying = applying.then(async () => {
      if (adapter) {
        await adapter.applyState(value.position, {source:'server', version:value.classroom?.version});
        send({type:'notes', notes:adapter.getPresenterNotes?.(value.position) || ''});
      } else {
        const delta = ordinal(value.position) - (position ? ordinal(position) : 0);
        const key = delta >= 0 ? metadata.keyboard.next : metadata.keyboard.previous;
        const keyCode = ({ArrowRight:39,ArrowLeft:37,PageDown:34,PageUp:33,Enter:13,' ':32})[key];
        for (let i = 0; i < Math.abs(delta); i++) {
          (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key,code:key===' '?'Space':key,keyCode,which:keyCode,bubbles:true}));
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
      }
      position = value.position;
    }).catch(error => send({type:'error',message:String(error.message || error)}));
  };
  window.LecternBundle = {
    register(value) {
      const manifest = value.getManifest();
      if (JSON.stringify(manifest.slides) !== JSON.stringify(metadata.slides.map(s=>({id:s.id,revealSteps:s.revealSteps}))))
        throw Error('SDK manifest must match lectern.json slides');
      adapter = value;
      const unsubscribe = adapter.subscribeIntent(intent => send({type:'navigate',intent}));
      send({type:'ready',sdk:true});
      if (desired) apply(desired);
      return () => { unsubscribe(); if(adapter===value) adapter=undefined; };
    }
  };
  window.addEventListener('message', event => {
    if(event.source !== parent || event.data?.type !== 'lectern:bundle:init' || channel || !event.ports[0]) return;
    channel = event.ports[0];
    channel.onmessage = event => { if(event.data?.type === 'state') apply(event.data); };
    send({type:'ready',sdk:!!adapter});
  });
})();
