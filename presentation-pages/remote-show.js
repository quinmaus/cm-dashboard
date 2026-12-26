// The computer's side of the phone remote: sends the slideshow to the phone and follows its buttons.
import {paint,ordered} from './deck.js';
import {link,stayAwake} from './remote-link.js';

const title=slide=>ordered(slide.items).map(([,o])=>o).filter(o=>o.kind==='text'&&o.text?.trim())
  .sort((a,b)=>b.size-a.size)[0]?.text.trim().replace(/\s+/g,' ').slice(0,80)||'';

// show: {slides(), index(), black(), go(i), blank(on), end(), phones(count)}
export function host(email,show){
  let phones=0,sent=new Map(),turn=0,stopped=false,begun=Date.now(),kept=0,running=true;
  const awake=stayAwake();
  const near=(slides,from,step)=>{
    let i=from+step;while(slides[i]?.hidden)i+=step;
    return slides[i]?i:-1;
  };
  async function update(){
    if(!phones||stopped)return;
    const slides=show.slides(),at=show.index(),next=near(slides,at,1),mine=++turn;
    connection.send({state:{at,next,back:near(slides,at,-1),total:slides.length,notes:slides[at].notes||'',black:show.black(),
      elapsed:kept+(running?Date.now()-begun:0),running}});
    // The slide after this one goes too, so it's already on the phone when it comes up.
    for(const i of [at,next]){
      if(i<0)continue;
      const sig=JSON.stringify(slides[i]);
      if(sent.get(i)===sig)continue;
      const canvas=document.createElement('canvas');await paint(canvas,slides[i],null,800);
      if(mine!==turn||stopped)return;
      if(connection.send({slide:i,image:canvas.toDataURL('image/jpeg',.75)}))sent.set(i,sig);
    }
  }
  const connection=link('show',email,{
    status(){phones=0;show.phones(0)},
    message(m){
      if('phones' in m){
        phones=m.phones;show.phones(phones);
        if(!phones)return;
        // Someone just joined, so they need everything.
        sent=new Map();connection.send({titles:show.slides().map(s=>s.hidden?null:title(s))});update();
        return;
      }
      const slides=show.slides(),at=show.index();
      if(m.go==='next'||m.go==='back'){const i=near(slides,at,m.go==='next'?1:-1);if(i>=0)return show.go(i)}
      else if(Number.isInteger(m.go)&&slides[m.go]&&!slides[m.go].hidden)return show.go(m.go);
      else if('black' in m)show.blank(m.black===true);
      else if(m.end)return show.end();
      else if(m.timer==='reset'){kept=0;begun=Date.now()}
      else if(m.timer==='pause'&&running){kept+=Date.now()-begun;running=false}
      else if(m.timer==='start'&&!running){begun=Date.now();running=true}
      update();
    }
  });
  return {update,stop(){stopped=true;awake();connection.stop()}};
}
