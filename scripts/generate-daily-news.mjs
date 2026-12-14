import fs from 'node:fs';
import {renderDialogue} from './render-dialogue.mjs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const key=process.env.OPENAI_API_KEY;
if(!key)throw new Error('Missing OPENAI_API_KEY');
const runDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const root=process.env.LESSON_COLLECTION||'daily';
if(!['daily','coach'].includes(root))throw Error('Unknown lesson collection');
const today=process.env.LESSON_DATE||runDate;
if(!/^\d{4}-\d{2}-\d{2}$/.test(today)||!Number.isFinite(Date.parse(today))||new Date(today).toISOString().slice(0,10)!==today)throw Error('Invalid lesson date');
// Text is published by the ChatGPT daily task. This script cannot generate or search articles.
const folder=path.join(root,today), dataFile=path.join(folder,'lesson.json');
if(!fs.existsSync(dataFile))throw Error('No pre-existing lesson; audio-only mode will never generate text');
const d=JSON.parse(fs.readFileSync(dataFile,'utf8'));
if(!d||d.date!==today||!Array.isArray(d.article)||!d.article.length||!d.article.every(x=>typeof x==='string'&&x.trim())||!Array.isArray(d.shadow)||!d.shadow.length||!d.shadow.every(x=>typeof x==='string'&&x.trim())||!Array.isArray(d.dialogue)||d.dialogue.length<2||!d.dialogue.every(x=>x.speaker&&x.line))throw Error('Invalid pre-existing lesson');
const write=(f,data)=>fs.writeFileSync(f,JSON.stringify(data,null,2)+'\n');
async function callSpeech(body){
 const response=await fetch('https://api.openai.com/v1/audio/speech',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(300000)});
 if(!response.ok)throw Error('Speech HTTP '+response.status);
 return response;
}
const teacher='Read the supplied text exactly. Warm patient American English teacher, natural linking, phrase-level pauses, meaningful stress, not a news announcer. No commentary.';
async function realtime(input,instructions,out){
 const {default:WebSocket}=await import('ws');
 const pcm=await new Promise((resolve,reject)=>{
  const socket=new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',{headers:{Authorization:'Bearer '+key}});
  const chunks=[];let transcript='',finished=false;
  const timer=setTimeout(()=>complete(Error('Realtime timeout')),300000);
  function complete(error,data){if(finished)return;finished=true;clearTimeout(timer);socket.close();error?reject(error):resolve(data)}
  const send=x=>socket.send(JSON.stringify(x));
  socket.on('error',()=>complete(Error('Realtime connection error')));
  socket.on('close',()=>{if(!finished)complete(Error('Realtime closed before completion'))});
  socket.on('message',raw=>{try{const e=JSON.parse(raw);
   if(e.type==='session.created')send({type:'session.update',session:{type:'realtime',instructions,output_modalities:['audio'],audio:{output:{format:{type:'audio/pcm',rate:24000},voice:'marin'}}}});
   else if(e.type==='session.updated'){send({type:'conversation.item.create',item:{type:'message',role:'user',content:[{type:'input_text',text:'Read this passage verbatim: '+input}]}});send({type:'response.create',response:{output_modalities:['audio']}})}
   else if(e.type==='response.output_audio.delta')chunks.push(Buffer.from(e.delta,'base64'));
   else if(e.type==='response.output_audio_transcript.delta')transcript+=e.delta;
   else if(e.type==='response.done'){
    const norm=x=>x.toLowerCase().replace(/[^a-z0-9\s]/g,'').split(/\s+/).filter(Boolean);
    const expected=norm(input),actual=norm(transcript);let p=0;for(const w of actual)if(w===expected[p])p++;
    if(e.response.status!=='completed'||!chunks.length||p/expected.length<.88||actual.length>expected.length*1.15)complete(Error('Realtime audio did not meet transcript validation'));
    else complete(null,Buffer.concat(chunks))
   }else if(e.type==='error')complete(Error('Realtime API rejected request: '+(e.error?.code||'unknown')))
  }catch{complete(Error('Realtime event error'))}})
 });
 const converted=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','s16le','-ar','24000','-ac','1','-i','pipe:0','-codec:a','libmp3lame','-b:a','96k','-f','mp3','-y',out],{input:pcm});
 if(converted.status!==0)throw Error('MP3 encoding failed');
}
if(d.refreshArticleAudio){for(const n of ['article-slow','article-natural'])for(const ext of ['.mp3','.mp3.tmp','.timing.json','.words.json'])fs.rmSync(path.join(folder,n+ext),{force:true});delete d.refreshArticleAudio;write(dataFile,d);}
const jobs=[['article-slow',d.article.join('\n\n'),teacher+' Slow and continuous, about 115 words per minute.'],['article-natural',d.article.join('\n\n'),teacher+' Relaxed conversational pace about 135 words per minute.'],...d.shadow.map((s,i)=>['shadow-'+(i+1),s,teacher+' Slow natural sentence.'])];
for(const [name,input,ins] of jobs){
 const out=path.join(folder,name+'.mp3');if(fs.existsSync(out)&&fs.statSync(out).size>1000)continue;
 if(runDate>='2027-01-06'||input.length>4096){await realtime(input,ins,out+'.tmp');fs.renameSync(out+'.tmp',out)}
 else{const res=await callSpeech({model:'gpt-4o-mini-tts',voice:'marin',input,instructions:ins,response_format:'mp3'});const b=Buffer.from(await res.arrayBuffer());if(b.length<1000||!res.headers.get('content-type')?.includes('audio'))throw Error('Invalid audio');fs.writeFileSync(out,b)}
 console.log('Generated '+name);
}
await renderDialogue(folder,d.dialogue);
{
 for(const name of [...jobs.map(j=>j[0]),'dialogue-dual']){
  const file=path.join(folder,name+'.mp3');
  const probe=spawnSync('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=codec_name:format=duration','-of','json',file],{encoding:'utf8'});
  let info;try{info=JSON.parse(probe.stdout)}catch{}
  if(probe.status!==0||info?.streams?.[0]?.codec_name!=='mp3'||!(Number(info?.format?.duration)>0)){
   fs.rmSync(file,{force:true});throw Error('Invalid lesson MP3: '+name);
  }
 }
 console.log('Validated lesson MP3 files');
}
d.audioReady=true;write(dataFile,d);
