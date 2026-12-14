import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
function splitArticleParagraph(p){return (p.match(/[\s\S]+?(?:[.!?]+["'’”)]*(?=\s|$)|$)/g)||[p]).map(s=>s.trim()).filter(Boolean)}
const html=fs.readFileSync('index.html','utf8');
const m=html.match(/const lessons=(\[[^\n]*\]);/);
const from=html.indexOf('function articleParts('),to=html.indexOf('function sentences(',from);
const {lessons,articleParts}=vm.runInNewContext('const lessons='+m[1]+';'+html.slice(from,to)+';({lessons,articleParts})');
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const key=process.env.OPENAI_API_KEY;
const norm=s=>s.toLowerCase().replace(/[’']/g,'').match(/[a-z0-9]+/g)||[];
function aligned(parts,words){
 const sentences=parts.flatMap(splitArticleParagraph),orig=sentences.flatMap(norm),heard=words.flatMap(w=>norm(w.word).map(t=>({t,start:w.start})));
 const n=orig.length,m=heard.length,dp=Array.from({length:n+1},()=>new Uint16Array(m+1));
 for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=orig[i]===heard[j].t?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
 if(!n||dp[0][0]/n<.83)throw Error('Insufficient transcript alignment: '+(dp[0][0]/n).toFixed(2));
 const anchors=[];let i=0,j=0;while(i<n&&j<m){if(orig[i]===heard[j].t){anchors.push([i,heard[j].start]);i++;j++}else if(dp[i+1][j]>=dp[i][j+1])i++;else j++}
 const pos=k=>{let j=0;while(j<anchors.length&&anchors[j][0]<k)j++;if(j===0)return anchors[0][1];if(j===anchors.length)return anchors[j-1][1];const [a,x]=anchors[j-1],[b,y]=anchors[j];return x+(y-x)*(k-a)/(b-a)};
 let offset=0;const starts=sentences.map(s=>{const t=pos(offset);offset+=norm(s).length;return Math.max(0,Math.round(t*100)/100)});
 return {sentences,starts,match:dp[0][0]/n};
}
async function wordsFor(file){
 if(today<'2027-02-26'&&key){const form=new FormData();form.append('file',new Blob([fs.readFileSync(file)],{type:'audio/mpeg'}),path.basename(file));form.append('model','whisper-1');form.append('language','en');form.append('response_format','verbose_json');form.append('timestamp_granularities[]','word');const r=await fetch('https://api.openai.com/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+key},body:form,signal:AbortSignal.timeout(240000)});if(!r.ok)throw Error('Transcription HTTP '+r.status);return (await r.json()).words}
 const py=spawnSync('python',['-c','import json,sys; from faster_whisper import WhisperModel; model=WhisperModel("small.en",device="cpu",compute_type="int8"); segs,_=model.transcribe(sys.argv[1],language="en",word_timestamps=True); print(json.dumps([{"word":w.word,"start":w.start,"end":w.end} for s in segs for w in s.words]))',file],{encoding:'utf8',timeout:900000,maxBuffer:10*1024*1024});if(py.status!==0)throw Error('Local alignment failed');return JSON.parse(py.stdout)
}
const jobs=[];
if(fs.existsSync('daily/index.json'))for(const d of JSON.parse(fs.readFileSync('daily/index.json','utf8'))){if(process.env.SCOPE==='today'&&d.date!==today)continue;const p='daily/'+d.date;const file=p+'/lesson.json';if(fs.existsSync(file))jobs.push([p,JSON.parse(fs.readFileSync(file,'utf8')).article])}
if(fs.existsSync('coach/index.json'))for(const d of JSON.parse(fs.readFileSync('coach/index.json','utf8'))){if(!/^\d{4}-\d{2}-\d{2}$/.test(d.date))continue;if(process.env.SCOPE==='today'&&d.date!==today)continue;const p='coach/'+d.date;const file=p+'/lesson.json';if(fs.existsSync(file))jobs.push([p,JSON.parse(fs.readFileSync(file,'utf8')).article])}
if(process.env.SCOPE!=='today'&&process.env.SCOPE!=='coach'&&process.env.SCOPE!=='published')for(const d of lessons){const p='audio/day-'+String(d.day).padStart(2,'0');jobs.push([p,articleParts(d)]);for(const rev of ['revised','revised-v2']){const f=p+'/'+rev+'/lesson.json';if(fs.existsSync(f)){const x=JSON.parse(fs.readFileSync(f,'utf8'));if(x.audioReady&&Array.isArray(x.article))jobs.push([p+'/'+rev,x.article])}}}
const expanded=jobs.filter(([dir])=>!process.env.LESSON_DIR||dir===process.env.LESSON_DIR);
for(const [dir,parts] of expanded)for(const name of ['article-slow','article-natural']){
 const file=dir+'/'+name+'.mp3',out=dir+'/'+name+'.timing.json',wordOut=dir+'/'+name+'.words.json';
 const needTiming=!fs.existsSync(out),needWords=name==='article-slow'&&!fs.existsSync(wordOut);
 if(!fs.existsSync(file)||(!needTiming&&!needWords))continue;
 try{const words=await wordsFor(file);if(!Array.isArray(words)||!words.length)throw Error('Missing word timestamps');const result=aligned(parts,words);
 if(needTiming)fs.writeFileSync(out,JSON.stringify(result)+'\n');
 if(needWords){const clips=words.filter(w=>typeof w.word==='string'&&Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>w.start).map(w=>({word:w.word.trim(),start:Math.round(w.start*100)/100,end:Math.round(w.end*100)/100}));if(clips.length)fs.writeFileSync(wordOut,JSON.stringify({words:clips})+'\n')}
 console.log('Aligned '+file+' ('+Math.round(result.match*100)+'%)');
 }catch(e){console.warn('Skipped '+file+': '+e.message)}
}
