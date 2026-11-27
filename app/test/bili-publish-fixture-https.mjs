import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import {X509Certificate} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const dir=fileURLToPath(new URL('./fixtures/bili-site/',import.meta.url));
const cert=fs.readFileSync(path.join(dir,'fixture-cert.pem'));
export const fakeCookies=(who='101')=>Object.entries({SESSDATA:'synthetic-session-'+who+'-only',DedeUserID:who,bili_jct:who==='101'?'a'.repeat(32):'b'.repeat(32)}).map(([name,value])=>({name,value}));

// Inject into the native adapter only in tests. No public DNS, proxy or platform service.
export function localPublishRequest(port,onWriteHandshake=()=>{}){
  assert(Number.isInteger(port)&&port>=1&&port<=65535);
  const pin=new X509Certificate(cert).fingerprint256;
  return (url,options,callback)=>{
    assert.equal(url.origin,'https://api.bilibili.com');assert(['/x/web-interface/nav','/x/web-interface/view','/x/v2/reply/add','/x/v2/dm/post'].includes(url.pathname));
    const req=https.request(url,{...options,port,family:4,ca:cert,rejectUnauthorized:true,servername:'api.bilibili.com',
      lookup:(_host,opts,cb)=>opts.all?cb(null,[{address:'127.0.0.1',family:4}]):cb(null,'127.0.0.1',4),
      checkServerIdentity:(hostname,peer)=>hostname==='api.bilibili.com'&&peer.fingerprint256===pin?undefined:Error('unexpected fixture certificate')},callback);
    if(options.method==='POST')req.once('socket',socket=>socket.once('secureConnect',onWriteHandshake));
    return req;
  };
}
export async function startPublishTestSite(){
  const posts=[],arrivals=[];
  const state={response:'ok',metadataAid:'70',metadataCid:'702',onPost:null};
  const server=https.createServer({cert,key:fs.readFileSync(path.join(dir,'fixture-key.pem'))},async(req,res)=>{
    try{
      const u=new URL(req.url,'https://api.bilibili.com');const cookie=Object.fromEntries(String(req.headers.cookie||'').split('; ').map(v=>v.split('=')));
      if(req.method==='POST')arrivals.push(u.pathname);
      const mid=cookie.DedeUserID;assert.equal(cookie.SESSDATA,'synthetic-session-'+mid+'-only');
      const json=value=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value));};
      if(u.pathname==='/x/web-interface/nav')return json({code:0,data:{isLogin:true,mid:Number(mid)}});
      if(u.pathname==='/x/web-interface/view')return json({code:0,data:{bvid:u.searchParams.get('bvid'),aid:Number(state.metadataAid),pages:[{page:1,cid:701},{page:2,cid:Number(state.metadataCid)}]}});
      assert.equal(req.method,'POST');let body='';for await(const c of req)body+=c;const f=new URLSearchParams(body);
      assert.equal(f.get('csrf'),cookie.bili_jct);
      const comment=u.pathname==='/x/v2/reply/add';assert(comment||u.pathname==='/x/v2/dm/post');
      assert.equal(f.get('oid'),comment?'70':state.metadataCid);assert.equal(f.get('type'),'1');
      if(comment){assert.equal(f.get('root'),'0');assert.equal(f.get('parent'),'0');}else{assert.equal(f.get('bvid'),'BV1ab411c7de');assert.equal(f.get('aid'),'70');}
      const text=f.get(comment?'message':'msg');posts.push({kind:comment?'comment':'danmaku',mid,oid:f.get('oid'),atMs:comment?null:Number(f.get('progress')),text});
      state.onPost?.();if(state.response==='hold')return;
      if(state.response==='challenge'){res.setHeader('content-type','text/html');return res.end('<input autocomplete="one-time-code">');}
      if(state.response==='rejected')return json({code:-111});
      const rid='9000012345678901234',mismatch=state.response==='mismatch';
      if(comment)return json({code:0,data:{rpid_str:rid,reply:{rpid_str:rid,mid:mismatch?'202':mid,oid:70,type:1,root:0,parent:0,content:{message:text}}}});
      return json({code:0,data:{dmid_str:rid,oid:mismatch?703:Number(state.metadataCid),progress:Number(f.get('progress')),msg:text}});
    }catch(error){res.statusCode=500;res.end('fixture rejected request');state.error=error.message;}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=server.address().port;
  return {state,posts,arrivals,port,request:localPublishRequest(port),async close(){server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
