import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {createHash} from 'node:crypto';
const html=fs.readFileSync('index.html','utf8');
const data=html.match(/const lessons=(\[[^\n]*\]);/);
if(!data) throw new Error('Lesson data not found');
const extract=(name,next)=>{const a=html.indexOf('function '+name+'('),b=html.indexOf('function '+next+'(',a);if(a<0||b<0)throw new Error('Missing '+name);return html.slice(a,b)};
const {lessons,articleParts,sentences,getDialogue}=vm.runInNewContext('const lessons='+data[1]+';'+extract('articleParts','sentences')+extract('sentences','getDialogue')+extract('getDialogue','getLesson')+';({lessons,articleParts,sentences,getDialogue})');
const day=Number(process.env.DAY||1);
if(!Number.isInteger(day)||day<1||day>lessons.length)throw new Error('Invalid day');
const d=lessons[day-1];
const dir=path.join('audio','day-'+String(day).padStart(2,'0'));
const teacher='Read the supplied text exactly, with no introduction or commentary. Speak like a warm, patient American English teacher for an adult professional learner. Use clear phrase-level pauses, natural linking, expressive but restrained intonation, and meaningful stress. Never stretch individual words or sound like a news announcer.';
const jobs=[
 ['article-slow',articleParts(d).join('\n\n'),teacher+' Read slowly and continuously, around 115 words per minute.'],
 ['article-natural',articleParts(d).join('\n\n'),teacher+' Read at a relaxed, conversational pace, around 135 words per minute.'],
 ...sentences(d).map((s,i)=>['shadow-'+(i+1),s,teacher+' Deliver one sentence at a slow natural pace, with a slight pause at meaningful phrase boundaries.']),
 ['dialogue',getDialogue(d).map(x=>x[1]).join('\n'),teacher+' Read each line as a conversational turn, with a brief pause between turns.']
];
if(process.argv.includes('--dry-run')){console.log(jobs.map(([n,t])=>[n,t.length]));process.exit(0);}
if(!process.env.OPENAI_API_KEY)throw new Error('Missing OPENAI_API_KEY repository secret');
fs.mkdirSync(dir,{recursive:true});
const manifestPath=path.join(dir,'manifest.json');
let manifest={};if(fs.existsSync(manifestPath))manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
for(const [name,input,instructions] of jobs){
 const model='gpt-4o-mini-tts',voice='marin',response_format='mp3';
 const hash=createHash('sha256').update(JSON.stringify({model,voice,input,instructions})).digest('hex');
 const output=path.join(dir,name+'.mp3');
 if(manifest[name]===hash&&fs.existsSync(output)&&fs.statSync(output).size>1000)continue;
 if(input.length>4096)throw new Error(name+' exceeds speech input limit');
 const response=await fetch('https://api.openai.com/v1/audio/speech',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model,voice,input,instructions,response_format}),signal:AbortSignal.timeout(240000)});
 if(!response.ok)throw new Error(name+' speech API failed: HTTP '+response.status);
 const bytes=Buffer.from(await response.arrayBuffer());
 if(bytes.length<1000||!response.headers.get('content-type')?.includes('audio'))throw new Error('Invalid audio response for '+name);
 fs.writeFileSync(output,bytes);manifest[name]=hash;fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n');console.log('Generated '+output+' ('+bytes.length+' bytes)');
}
