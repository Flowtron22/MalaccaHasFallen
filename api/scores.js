import {get,put} from '@vercel/blob';
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

const path='seas-v2/board.json';
const access='private';
async function read(){
 const result=await get(path,{access,useCache:false});
 if(!result)return null;
 return {data:await new Response(result.stream).json(),etag:result.blob.etag};
}
async function write(data,etag){
 await put(path,JSON.stringify(data),{access,contentType:'application/json',addRandomSuffix:false,allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{})});
}
const top=data=>data.rows.slice(0,10);
const sign=(key,id)=>createHmac('sha256',key).update(id).digest('hex');
const fresh=()=>randomBytes(16).toString('hex');
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 const reply=(code,body)=>res.status(code).json(body);
 try{
  if(req.method==='GET'){
   let board=await read();
   if(!board){
    try{await write({key:fresh()+fresh(),rows:[],used:[]})}catch(err){if(!(await read()))throw err}
    board=await read();
   }
   const {data}=board;
   if(req.query.start==='1'){
    const id=Date.now()+'-'+fresh();
    return reply(200,{ticket:id+'.'+sign(data.key,id)});
   }
   return reply(200,{rows:top(data)});
  }
  if(req.method!=='POST')return reply(405,{error:'Method not allowed'});
  if(!req.headers['content-type']?.startsWith('application/json')||req.headers['sec-fetch-site']==='cross-site')return reply(403,{error:'Invalid request'});
  const {name,score,wave,ticket}=req.body||{};
  if(typeof name!=='string'||name!==name.trim()||!/^[\p{L}\p{N} _-]{1,12}$/u.test(name)||!/[\p{L}\p{N}]/u.test(name))return reply(400,{error:'Use 1–12 letters or numbers'});
  if(!Number.isSafeInteger(score)||!Number.isSafeInteger(wave)||wave<1||wave>150||score<1||score>500*wave*wave+500||typeof ticket!=='string'||!/^\d{13}-[a-f0-9]{32}\.[a-f0-9]{64}$/.test(ticket))return reply(400,{error:'Invalid result'});
  const [id,mac]=ticket.split('.');
  const age=(Date.now()-Number(id.split('-')[0]))/1000;
  if(age>86400||age<Math.max(1,(wave-1)*4)||score>age*400+200)return reply(400,{error:'Run expired or invalid'});
  for(let attempt=0;attempt<5;attempt++){
   const {data,etag}=await read();
   if(!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(data.key,id))))return reply(403,{error:'Run expired'});
   if(data.used.includes(id))return reply(409,{error:'Score already posted'});
   const same=r=>r.name.toLowerCase()===name.toLowerCase();
   const old=data.rows.find(same);
   if(!old||old.score<score){
    data.rows=data.rows.filter(r=>!same(r));
    data.rows.push({name,score,wave});
    data.rows.sort((a,b)=>b.score-a.score);
   }
   data.used=data.used.filter(x=>Number(x.slice(0,13))>Date.now()-86400000);
   data.used.push(id);
   try{await write(data,etag)}catch(err){
    if(attempt<4&&err.name==='BlobPreconditionFailedError')continue;
    throw err;
   }
   return reply(200,{rows:top(data),rank:data.rows.findIndex(same)+1});
  }
 }catch{ return reply(503,{error:'Leaderboard unavailable'}); }
}
