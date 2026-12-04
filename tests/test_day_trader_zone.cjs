const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const file = fs.readFileSync(process.argv[2], "utf8");
const block = file.slice(file.indexOf("  const dayClock"),file.indexOf("  function applyDraws()"));
const toolbar = file.slice(file.indexOf("  function secCharts()"),file.indexOf("  const agoTxt"));
const d = { status:"ok", bars:[{t:1796308200,o:100,h:102,l:99,c:101,v:100}], session:"2026-12-03",
 bar_end:1796308500, structure:"Uptrend", vwap:[{time:1796308200,value:100.5}], levels:[{name:"Opening range high",price:102}], markers:[{t:1796308200,high:true,label:"HH"}],
 events:[{label:"Closed above swing high",level:100,t:1796308500}], earlier_session:true };
let lines=[], series=[], markers=[], call="", html="", note={};
const c = vm.createContext({ Date, Intl, Math, chartSym:"SPY", chartTf:"60", dayTf:"5", chartMode:"day", currentView:"charts", STATIC_MODE:false,
  DAY_TFS:[["5","5m"],["15","15m"]], CH_TFS:[["60","1H"]], ovData:null, ovLines:[], chartKey:()=>"SPY|5|day",
  activeList:()=>["SPY","QQQ"], esc:String, isNum:(v)=>typeof v==="number", fnum:(v,n)=>v.toFixed(n),
  $:()=>note, ovChart:{timeScale:()=>({fitContent(){}})}, ovSeries:{setData:(v)=>series=v,setMarkers:(v)=>markers=v,createPriceLine:(v)=>lines.push(v),removePriceLine(){}},
  ovVol:{setData(){}}, dayVwapSeries:{setData(){}}, tok:String,tokA:String,
  api:async (path)=>{call=path;return {ok:true,json:async()=>d}},
  refreshChartsPanel:()=>{html=vm.runInContext("dayTraderPanel()",c)}, chartsPanel:()=>html
});
vm.runInContext(block+toolbar,c);
(async()=>{
 const initial=vm.runInContext("secCharts()",c);
 assert.match(initial,/Day Trader Zone/);assert.match(initial,/data-ch-tf="5"/);assert.doesNotMatch(initial,/data-ch-tf="60"/);
 await vm.runInContext('loadDayZone("SPY|5|day")',c);
 assert.equal(call,"/api/day-trader-zone/SPY?tf=5");assert.equal(series.length,1);
 assert.equal(markers[0].text,"HH");assert.equal(lines[0].title,"Opening range high");
 assert.match(html,/Uptrend/);assert.match(html,/Next 1 hour/);assert.match(html,/Next 4 hours/);assert.match(html,/Desk scorecard/);assert.match(html,/Not calibrated/);assert.match(html,/Prior session, not current/);assert.match(html,/Closed above swing high/);
 assert.equal(note.hidden,true);
 d.status="no_data";
 await vm.runInContext('loadDayZone("SPY|5|day")',c);
 assert.equal(series.length,0);assert.equal(note.hidden,false);assert.match(html,/No completed/);
 c.chartMode="tv"; c.loadClean=()=>{}; c.pollTvSignals=()=>{}; c.loadTvSetup=()=>{};
 const other=vm.runInContext("secCharts()",c);
 assert.match(other,/data-ch-tf="60"/);assert.doesNotMatch(other,/data-ch-tf="5"/);
 console.log("Zone chart entry, data render, missing data and existing mode controls passed");
})().catch((e)=>{console.error(e);process.exitCode=1});
