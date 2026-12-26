// Keeps this page connected to the person's other device through the live server. See ../live/README.md.
const phoneSize=matchMedia('(max-width: 640px), (pointer: coarse) and (max-height: 500px)');
export const onPhone=()=>phoneSize.matches;

export function link(role,email,{message,status}){
  const id=crypto.randomUUID(),since=Date.now();
  let ws,timer,checking,heard=0,tries=0,renewed=false,stopped=false,room;
  const token=()=>JSON.stringify({token:sessionStorage.getItem('cm-apps.session'),role,id,since});
  async function open(){
    clearTimeout(timer);
    room??=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email.toLowerCase()))),b=>b.toString(16).padStart(2,'0')).join('');
    if(stopped||ws)return;
    const socket=ws=new WebSocket('wss://live.charlesmaus.com/remote/'+room);
    heard=Date.now();
    socket.onopen=()=>{if(socket===ws){heard=Date.now();socket.send(token())}};
    socket.onmessage=e=>{
      if(socket!==ws)return;
      heard=Date.now();
      if(e.data==='pong')return;
      tries=0;renewed=false;message(JSON.parse(e.data));
    };
    socket.onclose=e=>{if(socket===ws)lost(e)};
  }
  async function lost(e){
    ws=null;
    if(stopped)return;
    if(e?.code===4003){
      // App sessions are short, so ask for a new one before giving up.
      if(renewed)return status(e.reason||'Sign in to CM Apps again');
      renewed=true;
      status('');
      await window.cmSession.request('account').catch(()=>{});
    }else status('');
    if(stopped||ws)return;
    timer=setTimeout(open,Math.min(8000,500*2**tries++));
  }
  // A phone that slept or changed networks can hold a dead connection without noticing.
  function check(){
    if(!ws)return;
    if(Date.now()-heard>15000){const old=ws;ws=null;old.close();lost()}
    else if(ws.readyState===1)ws.send('ping');
  }
  const wake=()=>{if(document.hidden)return;if(ws)check();else if(!renewed){tries=0;open()}};
  checking=[setInterval(check,5000),setInterval(()=>{if(ws?.readyState===1)ws.send(token())},240000)];
  document.addEventListener('visibilitychange',wake);addEventListener('online',wake);
  open();
  return {
    send(data){if(ws?.readyState!==1)return false;ws.send(JSON.stringify(data));return true},
    stop(){
      stopped=true;clearTimeout(timer);checking.forEach(clearInterval);
      document.removeEventListener('visibilitychange',wake);removeEventListener('online',wake);ws?.close();
    }
  };
}

// Keeps the screen on. Browsers drop the lock whenever the page is hidden.
export function stayAwake(){
  let lock,stopped=false;
  const ask=async()=>{
    if(document.hidden||stopped)return;
    try{lock=await navigator.wakeLock?.request('screen');if(stopped)lock?.release()}catch{ /* The browser said no, for example on low battery. */ }
  };
  document.addEventListener('visibilitychange',ask);ask();
  return ()=>{stopped=true;document.removeEventListener('visibilitychange',ask);lock?.release().catch(()=>{})};
}
