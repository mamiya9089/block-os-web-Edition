const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type"
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json" }
});
const b64u = (v) => btoa(String.fromCharCode(...new Uint8Array(v))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
const enc = (v) => new TextEncoder().encode(v);
let oauthCache = { token: null, exp: 0 };

async function verifyFirebaseUser(request, env) {
  const h = request.headers.get("Authorization") || "";
  const idToken = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!idToken) throw new Error("missing_auth");
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken })
  });
  if (!r.ok) throw new Error("invalid_auth");
  const d = await r.json();
  const user = d.users?.[0];
  if (!user?.localId) throw new Error("invalid_auth");
  return user.localId;
}
async function accessToken(env) {
  if (oauthCache.token && oauthCache.exp > Date.now() + 60000) return oauthCache.token;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now()/1000);
  const header = b64u(enc(JSON.stringify({alg:"RS256",typ:"JWT"})));
  const claim = b64u(enc(JSON.stringify({
    iss:sa.client_email, scope:"https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.database",
    aud:"https://oauth2.googleapis.com/token", iat:now, exp:now+3600
  })));
  const unsigned = header+"."+claim;
  const pem = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"");
  const der = Uint8Array.from(atob(pem), c=>c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc(unsigned));
  const assertion = unsigned+"."+b64u(sig);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method:"POST", headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion})
  });
  if (!res.ok) throw new Error("google_oauth_failed");
  const data=await res.json(); oauthCache={token:data.access_token,exp:Date.now()+data.expires_in*1000};
  return data.access_token;
}
async function fsRequest(env, path, options={}) {
  const token=await accessToken(env);
  return fetch(`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`,{
    ...options,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",...(options.headers||{})}
  });
}
async function tokensFor(env, uid) {
  const r=await fsRequest(env,`users/${uid}/pushTokens?pageSize=100`);
  if(!r.ok)return [];
  const d=await r.json();
  return (d.documents||[]).map(x=>x.fields?.token?.stringValue).filter(Boolean);
}
async function sendToUser(env, uid, title, body, app, url) {
  url = url || env.APP_URL;
  if(!url || !url.startsWith("https://")) throw new Error("APP_URL_must_be_https");
  const [tokens, token]=await Promise.all([tokensFor(env,uid),accessToken(env)]);
  const results=await Promise.all(tokens.map(async t=>{
    const r=await fetch(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`,{
      method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify({message:{token:t,notification:{title,body},data:{app,url},webpush:{fcmOptions:{link:url},notification:{icon:"/icon-192.png",badge:"/icon-192.png"}}}})
    });
    return r.status;
  }));
  const id=crypto.randomUUID();
  await fsRequest(env,`users/${uid}/notifications?documentId=${id}`,{
    method:"POST",body:JSON.stringify({fields:{
      title:{stringValue:title},body:{stringValue:body},app:{stringValue:app},
      createdAt:{timestampValue:new Date().toISOString()},read:{booleanValue:false}
    }})
  });
  return {sent:results.filter(x=>x>=200&&x<300).length,failed:results.filter(x=>x<200||x>=300).length};
}
async function notifyMessage(env, uid, data) {
  if(typeof data.messageId!=="string" || data.messageId.length>256)throw new Error("message_id_required");
  const msg=await fsRequest(env,`conversations/${encodeURIComponent(data.conversationId)}/messages/${encodeURIComponent(data.messageId)}`);
  if(!msg.ok)throw new Error("message_not_found");
  const message=await msg.json();
  if(message.fields?.sender?.stringValue!==uid)throw new Error("message_sender_mismatch");
  const c=await fsRequest(env,`conversations/${encodeURIComponent(data.conversationId)}`);
  if(!c.ok)throw new Error("conversation_not_found");
  const doc=await c.json();
  const members=doc.fields?.members?.arrayValue?.values||[];
  if(!members.some(x=>x.stringValue===uid))throw new Error("not_a_member");
  const sender=doc.fields?.members?.arrayValue?.values||[];
  const targets=members.map(x=>x.stringValue).filter(x=>x!==uid);
  let sent=0;for(const target of targets){const result=await sendToUser(env,target,message.fields?.senderName?.stringValue||"新しいメッセージ",String(message.fields?.text?.stringValue||"メッセージが届きました").slice(0,120),"messenger");sent+=result.sent;}
  return {sent};
}
async function notifySocial(env, uid, data) {
  if(typeof data.postId!=="string" || data.postId.length>256)throw new Error("post_id_required");
  const postRes=await fsRequest(env,`socialPosts/${encodeURIComponent(data.postId)}`);
  if(!postRes.ok)throw new Error("post_not_found");
  const post=await postRes.json();
  if(post.fields?.uid?.stringValue!==uid)throw new Error("post_author_mismatch");
  const postName=post.fields?.name?.stringValue||"新しい投稿";
  const postText=String(post.fields?.text?.stringValue||"投稿がありました").slice(0,120);
  const q=await fetch(`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`,{method:"POST",headers:{Authorization:"Bearer "+await accessToken(env),"Content-Type":"application/json"},body:JSON.stringify({structuredQuery:{
    from:[{collectionId:"users"}],
    where:{fieldFilter:{field:{fieldPath:"following"},op:"ARRAY_CONTAINS",value:{stringValue:uid}}},
    limit:100
  }})});
  if(!q.ok)return {sent:0,warning:"follower_query_failed"};
  const rows=await q.json();let sent=0;
  for(const row of rows){const name=row.document?.name||"";const follower=name.split("/").pop();if(follower&&follower!==uid){const r=await sendToUser(env,follower,postName,postText,"social");sent+=r.sent;}}
  return {sent};
}
export default {
  async fetch(request, env) {
    if(request.method==="OPTIONS")return new Response(null,{headers:cors});
    if(request.method!=="POST")return json({error:"method_not_allowed"},405);
    try {
      const uid=await verifyFirebaseUser(request,env);
      const data=await request.json();
      let result;
      if(data.type==="message" && typeof data.conversationId==="string" && data.conversationId.length<256) result=await notifyMessage(env,uid,data);
      else if(data.type==="social-post")result=await notifySocial(env,uid,data);
      else if((data.type==="call" || data.type==="missed-call") && typeof data.callId==="string" && data.callId.length<256) {
        const token=await accessToken(env);
        const callUrl=env.FIREBASE_DATABASE_URL.replace(/\\/$/,"")+"/calls/"+encodeURIComponent(data.callId)+".json?access_token="+encodeURIComponent(token);
        const callRes=await fetch(callUrl);
        if(!callRes.ok)throw new Error("call_lookup_failed");
        const call=await callRes.json();
        if(!call || call.from!==uid || typeof call.to!=="string")throw new Error("call_not_authorized");
        if(data.type==="call" && call.state==="ringing") {
          result=await sendToUser(env,call.to,call.fromName||"音声通話の着信","着信があります。block OS 1を開いて応答してください。","messenger");
        } else if(data.type==="missed-call" && call.state==="ended" && call.missed===true && !call.answer) {
          result=await sendToUser(env,call.to,"不在着信",(call.fromName||"ユーザー")+" からの着信がありました。","messenger");
        } else throw new Error("call_state_not_eligible");
      }
      else return json({error:"invalid_request"},400);
      return json({ok:true,...result});
    } catch(e) { return json({error:String(e.message||"internal_error")},401); }
  }
};