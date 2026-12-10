import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const key=process.env.OPENAI_API_KEY;
if(!key)throw Error('Missing OPENAI_API_KEY');
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const html=fs.readFileSync('index.html','utf8');
const match=html.match(/const lessons=(\[[^\n]*\]);/);
const p=html.indexOf('function articleParts('),q=html.indexOf('function sentences(',p);
const {lessons,articleParts}=vm.runInNewContext('const lessons='+match[1]+';'+html.slice(p,q)+';({lessons,articleParts})');
const genericTerms=[{en:'reliable',zh:'可靠的',coll:'reliable performance'},{en:'deployment',zh:'部署',coll:'deployment environment'},{en:'evaluate',zh:'評估',coll:'evaluate performance'},{en:'traceability',zh:'可追溯性',coll:'ensure traceability'},{en:'collaborate',zh:'合作',coll:'collaborate with engineers'},{en:'requirements',zh:'需求及要求',coll:'meet requirements'}];
const dir=process.env.LESSON_DIR;
if(!dir||!(/^(audio\/day-(0[1-9]|[12][0-9]|30)|daily\/\d{4}-\d{2}-\d{2})$/.test(dir)))throw Error('Invalid LESSON_DIR');
let source;if(dir.startsWith('audio/')){const d=lessons[Number(dir.slice(-2))-1];source={title:d.title,article:articleParts(d),terms:[...d.terms,...genericTerms]}}else{const file=dir+'/lesson.json';if(!fs.existsSync(file)){console.log('No daily lesson');process.exit(0)}source=JSON.parse(fs.readFileSync(file,'utf8'))}
fs.mkdirSync(dir,{recursive:true});
async function call(endpoint,body){const r=await fetch('https://api.openai.com/v1/'+endpoint,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(300000)});if(!r.ok)throw Error(endpoint+' HTTP '+r.status);return r}
const string={type:'string'},strings={type:'array',items:string};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const term=object({en:string,ipa:string,pos:string,zh:string,coll:string,example:string,exampleZh:string,kind:string});
const terms={type:'array',items:term};
const level=object({article:strings,takeaways:strings,terms,shadow:strings,dialogue:{type:'array',items:object({speaker:string,line:string})},interview:string});
const schema=object({a1:level,a2:level,business:object({terms})});
const file=dir+'/levels.json';let data;
if(fs.existsSync(file))data=JSON.parse(fs.readFileSync(file,'utf8'));
else{
 const result=await (await call('responses',{model:process.env.NEWS_MODEL||'gpt-6.2-sol',store:false,input:'You are an adult English teacher in Taiwan. Based strictly on the supplied source, create two independent CEFR versions, A1 (80–110 words, simple present/past, short clauses, 4–5 paragraphs, ordinary words) and A2 (150–200 words, 4–5 paragraphs, simple compound sentences), without adding facts. For each include 3 simple takeaways, 6 short shadowing sentences, 8 natural adult conversation turns, and one age-appropriate speaking question. A1 5–7 terms, A2 7–9 terms; each from that version. For business, keep all original terms and meanings and enrich them with IPA American pronunciation in slash notation, actual part of speech (English noun, verb, adjective, verb phrase, prepositional phrase etc), natural English example sentence, Traditional Chinese example translation, and practical collocation. For ALL term records supply en, ipa, pos, zh, coll, example, exampleZh, kind (Vocabulary, Verb phrase, Prepositional phrase). Use Traditional Chinese for explanations. A1 and A2 are adult learners, not children. Avoid operational military details. Original article and terms: '+JSON.stringify(source),text:{format:{type:'json_schema',name:'graded_lesson',strict:true,schema}}})).json();
 data=JSON.parse(result.output.filter(x=>x.type==='message').flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join(''));
 for(const name of ['a1','a2']){const x=data[name],n=x.article.join(' ').trim().split(/\s+/).length;if(n<(name==='a1'?65:125)||n>(name==='a1'?130:235)||x.shadow.length!==6||x.dialogue.length!==8||x.terms.length<5||x.terms.length>10)throw Error('Level validation failed: '+name)}
 if(!source.terms.every(t=>data.business.terms.some(x=>x.en.toLowerCase()===t.en.toLowerCase())))throw Error('Original vocabulary missing');
 fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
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

for(const name of ['a1','a2']){
 const d=data[name],folder=dir+'/'+name;fs.mkdirSync(folder,{recursive:true});
 const jobs=[['article-slow',d.article.join('\n\n'),teacher+' Slow, natural, about '+(name==='a1'?'95':'110')+' words per minute.'],['article-natural',d.article.join('\n\n'),teacher+' Relaxed conversational pace, around 125 words per minute.'],...d.shadow.map((s,i)=>['shadow-'+(i+1),s,teacher+' Slow natural sentence.']),['dialogue',d.dialogue.map(x=>x.line).join('\n'),teacher+' Brief pause between turns.']];
 for(const [n,input,ins] of jobs){const out=folder+'/'+n+'.mp3';if(fs.existsSync(out)&&fs.statSync(out).size>1000)continue;
 if(today>='2027-01-06'){await realtime(input,ins,out+'.tmp');fs.renameSync(out+'.tmp',out)}
 else{const res=await call('audio/speech',{model:'gpt-4o-mini-tts',voice:'marin',input,instructions:ins,response_format:'mp3'});const b=Buffer.from(await res.arrayBuffer());if(b.length<1000||!res.headers.get('content-type')?.includes('audio'))throw Error('Invalid audio');fs.writeFileSync(out,b)}
 console.log('Generated '+out);
 }
}
