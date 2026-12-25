// The phone's side of the remote, at /?remote=1.
import {createElement,ChevronLeft,ChevronRight,X,Pause,Play,RotateCcw,List,Monitor,MonitorOff,Square} from 'lucide';
import {link,stayAwake} from './remote-link.js';
import './remote.css';

const root=document.getElementById('root');
const lengthKey='cm-presentation:talk-length';
const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
function btn(parent,label,icon,fn,words=true){
  const b=make('button');b.type='button';face(b,label,icon,words);b.onclick=fn;parent.append(b);return b;
}
function face(b,label,icon,words=true){
  if(b.title===label)return;
  b.title=label;b.setAttribute('aria-label',label);b.replaceChildren(createElement(icon));if(words)b.append(label);
}
const clock=ms=>{const s=Math.floor(ms/1000),h=Math.floor(s/3600),two=n=>String(n).padStart(2,'0');return (h?h+':'+two(Math.floor(s/60)%60):Math.floor(s/60))+':'+two(s%60)};

export function mount(email){
  document.documentElement.dataset.remote='';document.title='Remote · CM Presentation';
  const app=make('div','remote');root.append(app);
  let state=null,titles=[],images=new Map(),base=0,online=false,length=0;
  try{length=+localStorage.getItem(lengthKey)||0}catch{}

  const head=make('header'),place=make('strong','place'),time=make('button','time');
  time.type='button';head.append(place,time);btn(head,'Close remote',X,()=>location.assign('/'),false);
  const wait=make('div','wait'),waitTitle=make('h1'),waitText=make('p');wait.append(waitTitle,waitText);waitTitle.setAttribute('role','status');
  const stage=make('main'),now=make('img','now'),side=make('div','side'),label=make('span',null,'Next'),next=make('img'),last=make('p',null,'This is the last slide.');
  now.alt='Current slide';next.alt='Next slide';
  const notes=make('div','notes');notes.tabIndex=0;notes.setAttribute('aria-label','Speaker notes');notes.setAttribute('role','region');
  side.append(label,next,last);stage.append(now,side,notes);
  const tools=make('div','tools');
  btn(tools,'Slides',List,pick);
  const black=btn(tools,'Black screen',MonitorOff,()=>send({black:!state.black}));
  const end=btn(tools,'End show',Square,()=>{
    if(end.classList.contains('sure')){calm();send({end:true})}
    else{end.classList.add('sure');end.lastChild.data='Tap to end';setTimeout(calm,3000)}
  });
  const calm=()=>{end.classList.remove('sure');end.lastChild.data='End show'};
  const steps=make('div','steps');
  const back=btn(steps,'Back',ChevronLeft,()=>send({go:'back'})),forward=btn(steps,'Next',ChevronRight,()=>send({go:'next'}));
  const dialog=make('dialog');
  app.append(head,wait,stage,tools,steps,dialog);

  function send(data){if(connection.send(data))navigator.vibrate?.(12)}
  function panel(title){
    dialog.replaceChildren();const top=make('header');top.append(make('h2',null,title));btn(top,'Close',X,()=>dialog.close(),false);
    dialog.append(top);if(!dialog.open)dialog.showModal();
  }
  function pick(){
    panel('Go to slide');
    const list=make('div','list');dialog.append(list);
    titles.forEach((title,i)=>{
      if(title===null)return;
      const b=make('button',i===state.at?'here':'');b.type='button';b.append(make('span',null,i+1),title||'Slide '+(i+1));
      if(i===state.at)b.setAttribute('aria-current','true');
      b.onclick=()=>{dialog.close();send({go:i})};list.append(b);
    });
    list.querySelector('.here')?.scrollIntoView({block:'center'});
  }
  time.onclick=()=>{
    panel('Timer');
    const row=make('div','tools');dialog.append(row);
    btn(row,state.running?'Pause':'Start',state.running?Pause:Play,()=>{send({timer:state.running?'pause':'start'});dialog.close()});
    btn(row,'Start over',RotateCcw,()=>{send({timer:'reset'});dialog.close()});
    const field=make('label',null,'Talk length in minutes'),input=make('input');
    Object.assign(input,{type:'number',min:0,max:600,inputMode:'numeric',placeholder:'None',value:length||''});
    input.oninput=()=>{length=Math.min(600,Math.max(0,+input.value||0));try{localStorage.setItem(lengthKey,length)}catch{}tick()};
    field.append(input);dialog.append(field,make('p',null,'With a talk length, the timer also shows how much time is left.'));
  };
  function tick(){
    if(!state)return;
    const ms=state.elapsed+(state.running?Date.now()-base:0),left=length*60000-ms;
    const text=clock(ms)+(length?left>=0?' · '+clock(left+999)+' left':' · '+clock(-left)+' over':'')+(state.running?'':' · paused');
    if(time.textContent!==text)time.textContent=text;
    time.setAttribute('aria-label','Timer, '+text);
    time.classList.toggle('soon',!!length&&left>=0&&left<120000);time.classList.toggle('over',!!length&&left<0);
  }
  function picture(img,i){const src=images.get(i);if(src){if(img.src!==src)img.src=src}else img.removeAttribute('src')}
  function draw(){
    const on=online&&!!state;
    app.classList.toggle('on',!!state);wait.hidden=!!state;stage.hidden=tools.hidden=steps.hidden=time.hidden=!state;
    place.textContent=!state?'Remote':online?(state.at+1)+' of '+state.total:'Reconnecting…';
    for(const b of app.querySelectorAll('.tools button,.steps button'))b.disabled=!on;
    if(!state){if(dialog.open)dialog.close();return}
    back.disabled=!on||state.back<0;forward.disabled=!on||state.next<0;
    face(black,state.black?'Show slide':'Black screen',state.black?Monitor:MonitorOff);black.classList.toggle('active',state.black);
    now.classList.toggle('dark',state.black);
    picture(now,state.at);picture(next,state.next);
    next.hidden=label.hidden=state.next<0;last.hidden=state.next>=0;
    tick();
  }
  function idle(title,text){state=null;images=new Map();titles=[];waitTitle.textContent=title;waitText.textContent=text;draw()}
  const ready=()=>idle('Ready when you are','On your computer, open your presentation and press Present. It needs to be signed in as '+email+'.');
  idle('Connecting…','');
  const connection=link('phone',email,{
    status(problem){
      online=false;
      if(problem)idle('Could not connect',problem+'. Reload this page to try again.');
      else if(!state)idle('Connecting…','This can take a few seconds.');
      else draw();
    },
    message(m){
      online=true;
      if('show' in m){if(!m.show)ready();else if(!state)idle('Connecting to your slideshow…','')}
      else if(m.titles){titles=m.titles;images=new Map()}
      else if(m.image){images.set(m.slide,m.image);draw()}
      else if(m.state){
        const moved=state?.at!==m.state.at;
        state=m.state;base=Date.now();
        const text=state.notes.trim();
        notes.classList.toggle('empty',!text);
        if(notes.textContent!==(text||'No notes for this slide.'))notes.textContent=text||'No notes for this slide.';
        if(moved)notes.scrollTop=0;
        draw();
      }
    }
  });
  setInterval(tick,250);stayAwake();
}
