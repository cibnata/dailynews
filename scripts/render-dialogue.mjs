import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const key=process.env.OPENAI_API_KEY;
const teacher='Speak exactly the supplied line, naturally, like an American colleague in a real conversation. Use clear, relaxed phrasing. Do not read the speaker name. No commentary.';
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function renderLine(line,voice,out){
 if(today<'2027-01-06'){
  const res=await fetch('https://api.openai.com/v1/audio/speech',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-4o-mini-tts',voice,input:line,instructions:teacher,response_format:'mp3'}),signal:AbortSignal.timeout(180000)});
  if(!res.ok||!res.headers.get('content-type')?.includes('audio'))throw Error('Speech request failed: '+res.status);
  const b=Buffer.from(await res.arrayBuffer());if(b.length<1000)throw Error('Invalid speech');fs.writeFileSync(out,b);return;
 }
 const {default:WebSocket}=await import('ws');
 const pcm=await new Promise((resolve,reject)=>{
  const ws=new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',{headers:{Authorization:'Bearer '+key}});let ended=false,transcript='';const chunks=[];
  const timer=setTimeout(()=>finish(Error('Realtime timeout')),180000);
  const finish=(err,b)=>{if(ended)return;ended=true;clearTimeout(timer);ws.close();err?reject(err):resolve(b)};
  const send=x=>ws.send(JSON.stringify(x));
  ws.on('error',()=>finish(Error('Realtime connection failed')));ws.on('close',()=>finish(Error('Realtime closed')));
  ws.on('message',raw=>{try{const e=JSON.parse(raw);
   if(e.type==='session.created')send({type:'session.update',session:{type:'realtime',instructions:teacher,output_modalities:['audio'],audio:{output:{format:{type:'audio/pcm',rate:24000},voice}}}});
   else if(e.type==='session.updated'){send({type:'conversation.item.create',item:{type:'message',role:'user',content:[{type:'input_text',text:'Read verbatim: '+line}]}});send({type:'response.create',response:{output_modalities:['audio']}})}
   else if(e.type==='response.output_audio.delta')chunks.push(Buffer.from(e.delta,'base64'));
   else if(e.type==='response.output_audio_transcript.delta')transcript+=e.delta;
   else if(e.type==='response.done'){const n=x=>x.toLowerCase().replace(/[^a-z0-9 ]/g,'').trim();if(e.response.status!=='completed'||!chunks.length||n(transcript)!==n(line))finish(Error('Dialogue transcript mismatch'));else finish(null,Buffer.concat(chunks))}
   else if(e.type==='error')finish(Error('Realtime rejected request'));
  }catch{finish(Error('Realtime event failed'))}});
 });
 const r=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','s16le','-ar','24000','-ac','1','-i','pipe:0','-codec:a','libmp3lame','-b:a','96k','-f','mp3','-y',out],{input:pcm});if(r.status!==0)throw Error('MP3 conversion failed');
}
export async function renderDialogue(folder,turns){
 const out=path.join(folder,'dialogue-dual.mp3');if(fs.existsSync(out)&&fs.statSync(out).size>1000)return;
 if(!key)throw Error('Missing OPENAI_API_KEY');
 const roles=[...new Set(turns.map(t=>t.speaker))];if(roles.length<2)throw Error('Dialogue requires two speakers');
 const voices=['marin','cedar','coral','ash'];const cache=path.join(os.tmpdir(),'daily-dialogue-cache-v1');fs.mkdirSync(cache,{recursive:true});
 const files=[];for(const t of turns){const voice=voices[roles.indexOf(t.speaker)%voices.length];const p=path.join(cache,crypto.createHash('sha256').update(voice+'\0'+t.line).digest('hex')+'.mp3');if(!fs.existsSync(p)){await renderLine(t.line,voice,p+'.tmp');fs.renameSync(p+'.tmp',p)}files.push(p)}
 fs.mkdirSync(folder,{recursive:true});const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dialogue-'));
 try{const list=path.join(tmp,'list.txt');fs.writeFileSync(list,files.map(p=>"file '"+p+"'").join('\n')+'\n');const r=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-f','concat','-safe','0','-i',list,'-af','apad=pad_dur=0.15','-ar','24000','-ac','1','-c:a','libmp3lame','-b:a','96k','-f','mp3','-y',out+'.tmp']);if(r.status!==0||!fs.existsSync(out+'.tmp'))throw Error('Dialogue assembly failed');fs.renameSync(out+'.tmp',out)}finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const folder=process.env.LESSON_DIR;if(!folder)throw Error('Missing LESSON_DIR');
 let turns;if(folder.startsWith('daily/'))turns=JSON.parse(fs.readFileSync(folder+'/lesson.json','utf8')).dialogue;
 else{const html=fs.readFileSync('index.html','utf8');const lessons=JSON.parse(html.match(/const lessons=(\[[^\n]*\]);/)[1]);const day=Number(folder.match(/day-(\d+)/)[1]);const title=lessons.find(x=>x.day===day).title;turns=[["Colleague","Have you seen the latest article about "+title.toLowerCase()+"?"],["You","Yes. I read the announcement and checked the original source."],["Colleague","What do you think is the most important point?"],["You","The technology is promising, but it needs clear evaluation criteria."],["Colleague","What would you ask the engineering team?"],["You","I would ask how they test reliability and handle uncertainty."],["Colleague","Could you summarize that for tomorrow's meeting?"],["You","Sure. I'll prepare a short, evidence-based briefing."]].map(([speaker,line])=>({speaker,line}));}
 await renderDialogue(folder,turns);
}
