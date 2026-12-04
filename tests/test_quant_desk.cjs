const fs=require("fs"),vm=require("vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2],"utf8"), script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
let nodes={};let checks=Array.from({length:6},()=>({checked:false}));
function el(id){return nodes[id]??={handlers:{},addEventListener(k,v){this.handlers[k]=v},querySelectorAll(){return checks},classList:{toggle(){}},setAttribute(){},replaceChildren(){},focus(){},innerHTML:"",textContent:""}}
const ctx=vm.createContext({document:{getElementById:el},location:{pathname:"/offline.html",protocol:"file:"},Option:class{},setInterval(){},Date,Intl,Number,Math,console});
vm.runInContext(script,ctx);
const run=x=>vm.runInContext(x,ctx);
const f=run(`(()=>{let data={};for(let i=1;i<=25;i++){const date="2026-11-"+String(i).padStart(2,"0");data[date]=Array.from({length:49},(_,j)=>[600+j*5,j===0?10000:i<=10?10200:i<=15?10000:9800]);}data["2026-11-26"]=[[600,10000],[630,20000]];data["2026-11-27"]=[[600,10000],[630,20000]]; return oddsFor(data,"2026-11-26",600,30,false,960)})()`);
assert.equal(f.n,25);assert.deepEqual(Array.from(f.counts),[10,5,10]);
assert.match(run('oddsFor({},"2026-11-26",930,60,false,960).reason'),/Not enough time/);
assert.equal(run('oddsFor({},"2026-11-26",600,30,false,960).n'),0);
assert.equal(run('asOfET("2026-12-04",5,true)'),"2026-12-03T18:05:00-05:00");
if(run('Object.keys(embeddedHistory).length')){
 assert.match(nodes.meta.innerHTML,/SPY/);
 assert.match(nodes.oddsCards.innerHTML,/50|51|52|53|54|55|56|57|58|59/);
 assert.equal((nodes.oddsCards.innerHTML.match(/earlier sessions/g)||[]).length,3);
 assert.match(nodes.replayTrend.innerHTML,/polyline/);
 run('feedSymbol="QQQ";outDate="";outMinute=950;applyFeed()');
 assert.match(nodes.meta.innerHTML,/QQQ/);
 assert.doesNotMatch(nodes.oddsCards.innerHTML,/earlier sessions/);
}
console.log("Verified historical counts, exclusion of target/future sessions, endpoints of horizons, futures time labels, and offline replay when present.");
