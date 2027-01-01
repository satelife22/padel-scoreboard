// Tests firebase/database.rules.json. From the firebase/ folder (needs firebase-tools and Java):
//   firebase emulators:exec --project demo-padel --only auth,database "node ../tests/database-rules.test.js"
const D='http://127.0.0.1:9000',N='ns=demo-padel-default-rtdb',A='http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=x';
let ok=0,bad=0;
const req=async(m,p,b,t)=>{const r=await fetch(`${D}${p}.json?${N}${t&&t!=='owner'?'&auth='+t:''}`,{method:m,headers:t==='owner'?{Authorization:'Bearer owner'}:{},body:b===undefined?undefined:JSON.stringify(b)});return r.status;};
const su=async b=>{const r=await(await fetch(A,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({returnSecureToken:true,...b})})).json();return{t:r.idToken,u:r.localId};};
const T=async(n,want,s)=>{const got=(await s)===200;(got===want)?ok++:(bad++,console.log('FAIL',n,'allowed='+got));};
(async()=>{
await req('PUT','/',{branding:{x:1},settings:{x:1},activeMatchId:'m1',courts:{c1:{name:'C1',activeMatchId:'m1'}},scheduled:{s:{teamA:'x'}},history:{h:{teamA:'x'},m2:{teamA:'x'}},matches:{m1:{umpireToken:'tok1',state:{rev:1,games:{a:0,b:0}}},m2:{umpireToken:'tok2',state:{rev:1}},m3:{state:{rev:1}}}},'owner');
const admin=await su({email:'a@x.com',password:'secret1'}),joiner=await su({email:'evil@x.com',password:'secret1'}),ump=await su({}),anon=await su({});
await req('PUT','/admins/'+admin.u,{email:'a@x.com'},'owner');
const a=admin.t,j=joiner.t,u=ump.t,x=anon.t,st={rev:2,games:{a:1,b:0}};
const who=[['stranger',undefined],['self-registered',j],['anonymous',x]];
for(const[n,t]of who){
 for(const p of['/','/admins','/matches','/courts','/scheduled','/tournaments','/tournaments/t1','/published','/tournamentPresets','/history','/history/h','/matches/m1','/matches/m1/umpireToken','/matches/m1/umpires','/matches/m1/commands','/matches/m1/points'])await T(n+' read '+p,false,req('GET',p,undefined,t));
 for(const p of['/branding','/settings','/activeMatchId','/courts/c1/activeMatchId','/matches/m1/state'])await T(n+' read '+p,true,req('GET',p,undefined,t));
 for(const[p,b]of[['/',null],['/branding',{}],['/settings/defaultSetsToWin',1],['/activeMatchId','m2'],['/courts/c1/activeMatchId','m2'],['/courts/c9',{name:'x'}],['/scheduled/z',{a:1}],['/tournaments/t1',{info:{name:'x'}}],['/tournaments/t1/play/on',true],['/published/t1',{name:'x'}],['/tournamentPresets/p',{name:'x'}],['/history/h',null],['/history/m1',{setsA:1}],['/matches/m1/state',st],['/matches/m1',null],['/matches/m1/umpireToken','mine'],['/matches/m9/state',st],['/matches/m1/commands/c',{team:'a'}],['/matches/m1/commands/c',{team:'a',key:'wrong'}],['/matches/m3/commands/c',{team:'a'}],['/matches/m1/points/p',{team:'a'}]])await T(n+' write '+p,false,req('PUT',p,b,t));
}
await T('self-registered makes itself admin',false,req('PUT','/admins/'+joiner.u,true,j));
await T('claim wrong token',false,req('PUT','/matches/m1/umpires/'+ump.u,'nope',u));
await T('claim match with no token',false,req('PUT','/matches/m3/umpires/'+ump.u,'',u));
await T('claim for somebody else',false,req('PUT','/matches/m1/umpires/'+anon.u,'tok1',u));
await T('claim signed out',false,req('PUT','/matches/m1/umpires/zzz','tok1'));
await T('umpire claims own link',true,req('PUT','/matches/m1/umpires/'+ump.u,'tok1',u));
await T('umpire scores own match',true,req('PUT','/matches/m1/state',st,u));
await T('umpire point log',true,req('PUT','/matches/m1/points/p1',{team:'a',ts:1},u));
await T('umpire saves own result',true,req('PUT','/history/m1',{setsA:1,setsB:0,setHistory:[{a:6,b:0,mins:3}],winner:'a'},u));
await T('umpire undoes own result',true,req('DELETE','/history/m1',undefined,u));
await T('umpire reads commands',true,req('GET','/matches/m1/commands',undefined,u));
for(const[n,m,p,b]of[['scores other match','PUT','/matches/m2/state',st],['deletes state','DELETE','/matches/m1/state'],['reads history','GET','/history'],['deletes other result','DELETE','/history/m2'],['changes token','PUT','/matches/m1/umpireToken','x'],['reads token','GET','/matches/m1/umpireToken'],['moves court','PUT','/courts/c1/activeMatchId','m1'],['moves pointer','PUT','/activeMatchId','m1'],['injects text score','PUT','/matches/m1/state',{rev:3,games:{a:'<img>',b:0}}],['reads bookings','GET','/scheduled'],['reads tournaments','GET','/tournaments'],['edits tournaments','PUT','/tournaments/t1/info',{name:'x'}],['edits player page','PUT','/published/t1',{name:'x'}],['gives a result','PATCH','/tournaments/t1/play',{on:true}],['deletes match','DELETE','/matches/m1']])await T('umpire '+n,false,req(m,p,b,u));
await T('watch with key',true,req('PUT','/matches/m1/commands/w1',{team:'a',key:'tok1'}));
await T('watch overwrite existing',false,req('PUT','/matches/m1/commands/w1',{team:'b',key:'tok1'}));
await T('umpire clears command',true,req('DELETE','/matches/m1/commands/w1',undefined,u));
for(const p of['/admins','/courts','/scheduled','/tournaments','/tournamentPresets','/history','/matches/m1/umpireToken','/matches/m1/commands','/matches/m1/state'])await T('admin read '+p,true,req('GET',p,undefined,a));
for(const[p,b]of[['/branding/x',1],['/settings/defaultSetsToWin',1],['/activeMatchId','m2'],['/courts/c1/activeMatchId','m2'],['/courts/c2',{name:'n'}],['/scheduled/n',{a:1}],['/tournaments/t1',{info:{name:'n'}}],['/tournaments/t1/comps/c',{name:'M'}],['/tournaments/t1/play',{on:true}],['/published/t1',{name:'M'}],['/tournamentPresets/p',{name:'n'}],['/scheduled/n',null],['/history/h',null],['/history/m1',{setsA:1,setsB:0}],['/matches/n/state',st],['/matches/n/umpireToken','t'],['/matches/n/points/p',{team:'a'}],['/matches/m1/commands/z',null],['/admins/'+anon.u,{email:'b'}],['/admins/'+anon.u,null]])await T('admin write '+p,true,req('PUT',p,b,a));
await T('admin removes self (lock-out)',false,req('DELETE','/admins/'+admin.u,undefined,a));
// permanent court links
await req('PUT','/courts',{c1:{name:'C1',key:'ck1',activeMatchId:'k1'},c2:{name:'C2',key:'ck2',activeMatchId:'k2'},c3:{name:'C3'}},'owner');
for(const[id,c]of[['k1','c1'],['k2','c2'],['old1','c1'],['nocourt',null]])await req('PUT','/matches/'+id,{umpireToken:'z'+id,state:{rev:1,...(c?{courtId:c}:{})}},'owner');
const tab=await su({}),tab2=await su({}),d=tab.t,s1={rev:2,courtId:'c1',games:{a:1,b:0}};
await T('court claim wrong key',false,req('PUT','/courts/c1/devices/'+tab.u,'ck2',d));
await T('court claim where no key is set',false,req('PUT','/courts/c3/devices/'+tab.u,'',d));
await T('court claim',true,req('PUT','/courts/c1/devices/'+tab.u,'ck1',d));await T('second tablet claim',true,req('PUT','/courts/c1/devices/'+tab2.u,'ck1',tab2.t));
await T('court tablet scores current match',true,req('PUT','/matches/k1/state',s1,d));
await T('court tablet logs point',true,req('PUT','/matches/k1/points/p',{team:'a'},d));
await T('court tablet saves result',true,req('PUT','/history/k1',{setsA:1,setsB:0},d));await T('court tablet undoes result',true,req('DELETE','/history/k1',undefined,d));
for(const[n,m2,p,b]of[['scores other court','PUT','/matches/k2/state',{rev:2,courtId:'c2'}],['pulls other court match over','PUT','/matches/k2/state',s1],['moves its match away','PUT','/matches/k1/state',{rev:3,courtId:'c2'}],['scores an old match','PUT','/matches/old1/state',s1],['scores a match with no court','PUT','/matches/nocourt/state',s1],['creates a match','PUT','/matches/new/state',s1],['deletes state','DELETE','/matches/k1/state'],['saves another result','PUT','/history/k2',{setsA:1,setsB:0}],['reads key','GET','/courts/c1/key'],['changes key','PUT','/courts/c1/key','x'],['changes pointer','PUT','/courts/c1/activeMatchId','k2'],['reads courts','GET','/courts'],['reads devices','GET','/courts/c1/devices'],['renames court','PUT','/courts/c1/name','x'],['reads other commands','GET','/courts/c2/commands']])await T('court tablet '+n,false,req(m2,p,b,d));
await T('stranger reads court name',true,req('GET','/courts/c1/name'));await T('stranger reads court key',false,req('GET','/courts/c1/key'));await T('stranger reads court commands',false,req('GET','/courts/c1/commands'));
await T('watch court command',true,req('PUT','/courts/c1/commands/w',{team:'a',key:'ck1'}));
await T('watch without key',false,req('PUT','/courts/c1/commands/w2',{team:'a'}));await T('watch wrong key',false,req('PUT','/courts/c1/commands/w2',{team:'a',key:'ck2'}));
await T('watch where court has no key',false,req('PUT','/courts/c3/commands/w2',{team:'a'}));await T('watch pre-claims',false,req('PUT','/courts/c1/commands/w3',{team:'a',key:'ck1',claimedBy:'x'}));
await T('stranger claims command',false,req('PUT','/courts/c1/commands/w/claimedBy',anon.u,x));
await T('tablet reads commands',true,req('GET','/courts/c1/commands',undefined,d));await T('tablet claims command',true,req('PUT','/courts/c1/commands/w/claimedBy',tab.u,d));
await T('second tablet cannot claim it too',false,req('PUT','/courts/c1/commands/w/claimedBy',tab2.u,tab2.t));
await T('stranger deletes command',false,req('DELETE','/courts/c1/commands/w',undefined,x));await T('tablet deletes command',true,req('DELETE','/courts/c1/commands/w',undefined,d));
await T('admin replaces key',true,req('PUT','/courts/c1/key','ck9',a));await T('admin clears devices',true,req('DELETE','/courts/c1/devices',undefined,a));await T('old tablet refused after replace',false,req('PUT','/matches/k1/state',s1,d));await T('old key refused after replace',false,req('PUT','/courts/c1/devices/'+tab.u,'ck1',d));
console.log(`rules: ${ok} passed, ${bad} failed`);process.exit(bad?1:0)})();
