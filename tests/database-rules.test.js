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
 for(const p of['/','/admins','/matches','/courts','/scheduled','/history','/history/h','/matches/m1','/matches/m1/umpireToken','/matches/m1/umpires','/matches/m1/commands','/matches/m1/points'])await T(n+' read '+p,false,req('GET',p,undefined,t));
 for(const p of['/branding','/settings','/activeMatchId','/courts/c1/activeMatchId','/matches/m1/state'])await T(n+' read '+p,true,req('GET',p,undefined,t));
 for(const[p,b]of[['/',null],['/branding',{}],['/settings/defaultSetsToWin',1],['/activeMatchId','m2'],['/courts/c1/activeMatchId','m2'],['/courts/c9',{name:'x'}],['/scheduled/z',{a:1}],['/history/h',null],['/history/m1',{setsA:1}],['/matches/m1/state',st],['/matches/m1',null],['/matches/m1/umpireToken','mine'],['/matches/m9/state',st],['/matches/m1/commands/c',{team:'a'}],['/matches/m1/commands/c',{team:'a',key:'wrong'}],['/matches/m3/commands/c',{team:'a'}],['/matches/m1/points/p',{team:'a'}]])await T(n+' write '+p,false,req('PUT',p,b,t));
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
for(const[n,m,p,b]of[['scores other match','PUT','/matches/m2/state',st],['deletes state','DELETE','/matches/m1/state'],['reads history','GET','/history'],['deletes other result','DELETE','/history/m2'],['changes token','PUT','/matches/m1/umpireToken','x'],['reads token','GET','/matches/m1/umpireToken'],['moves court','PUT','/courts/c1/activeMatchId','m1'],['moves pointer','PUT','/activeMatchId','m1'],['injects text score','PUT','/matches/m1/state',{rev:3,games:{a:'<img>',b:0}}],['reads bookings','GET','/scheduled'],['deletes match','DELETE','/matches/m1']])await T('umpire '+n,false,req(m,p,b,u));
await T('watch with key',true,req('PUT','/matches/m1/commands/w1',{team:'a',key:'tok1'}));
await T('watch overwrite existing',false,req('PUT','/matches/m1/commands/w1',{team:'b',key:'tok1'}));
await T('umpire clears command',true,req('DELETE','/matches/m1/commands/w1',undefined,u));
for(const p of['/admins','/courts','/scheduled','/history','/matches/m1/umpireToken','/matches/m1/commands','/matches/m1/state'])await T('admin read '+p,true,req('GET',p,undefined,a));
for(const[p,b]of[['/branding/x',1],['/settings/defaultSetsToWin',1],['/activeMatchId','m2'],['/courts/c1/activeMatchId','m2'],['/courts/c2',{name:'n'}],['/scheduled/n',{a:1}],['/scheduled/n',null],['/history/h',null],['/history/m1',{setsA:1,setsB:0}],['/matches/n/state',st],['/matches/n/umpireToken','t'],['/matches/n/points/p',{team:'a'}],['/matches/m1/commands/z',null],['/admins/'+anon.u,{email:'b'}],['/admins/'+anon.u,null]])await T('admin write '+p,true,req('PUT',p,b,a));
await T('admin removes self (lock-out)',false,req('DELETE','/admins/'+admin.u,undefined,a));
console.log(`rules: ${ok} passed, ${bad} failed`);process.exit(bad?1:0)})();
