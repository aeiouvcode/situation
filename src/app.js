(function(){
"use strict";
var $=function(s){return document.querySelector(s)};
var SVGNS="http://www.w3.org/2000/svg";
var STORE="situation.v1.data", PREFS="situation.v1.prefs";
var PALETTE=["#A9513A","#C9973B","#7E8B6C","#7A4E63","#D6A07C","#6D7F88","#8C3B2E","#A89C86","#B9854F","#5C5A73","#C47E6A","#94A08A"];
var GAIN_COLOR="#2E3A42";

/* ---------- parsing ---------- */
function splitCSV(line){
  var out=[],cur="",q=false;
  for(var i=0;i<line.length;i++){
    var c=line[i];
    if(q){ if(c=='"'){ if(line[i+1]=='"'){cur+='"';i++;} else q=false; } else cur+=c; }
    else if(c=='"') q=true; else if(c==','){out.push(cur);cur="";} else cur+=c;
  }
  out.push(cur); return out.map(function(s){return s.trim()});
}
function parse(text){
  var meta={title:"Situation",currency:"$",as_of:null,sample:false}, rows=[], errors=[];
  var lines=String(text).replace(/\r/g,"").split("\n"), header=null;
  lines.forEach(function(raw,n){
    var line=raw.trim(); if(!line) return;
    if(line[0]=="#"){
      var m=line.slice(1).trim().match(/^([a-z_]+)\s*=\s*(.*)$/i);
      if(m) meta[m[1].toLowerCase()]=m[2].trim();
      if(/sample data/i.test(line)) meta.sample=true;
      return;
    }
    var f=splitCSV(line);
    if(!header){ if(/^year$/i.test(f[0])){header=f.map(function(h){return h.toLowerCase()});return;} header=["year","kind","name","value"]; }
    var o={}; header.forEach(function(h,i){o[h]=f[i]});
    var y=parseInt(o.year,10), v=parseFloat(String(o.value||"").replace(/[$,_\s]/g,""));
    var k=String(o.kind||"").toLowerCase();
    if(!(y>1900&&y<2200)||!isFinite(v)||!o.name||["revenue","gain","cost","metric"].indexOf(k)<0){ errors.push(n+1); return; }
    rows.push({year:y,kind:k,name:o.name,value:v});
  });
  return {meta:meta,rows:rows,errors:errors};
}

/* ---------- model ---------- */
function build(parsed){
  var d={meta:parsed.meta,years:[],series:[],cost:{},metrics:{},byYear:{}};
  var ys={},sOrder=[],sKind={};
  parsed.rows.forEach(function(r){
    ys[r.year]=1;
    if(r.kind=="revenue"||r.kind=="gain"){
      if(!(r.name in sKind)){sOrder.push(r.name);sKind[r.name]=r.kind;}
      var b=d.byYear[r.year]||(d.byYear[r.year]={});
      b[r.name]=(b[r.name]||0)+r.value;
    } else if(r.kind=="cost"){ d.cost[r.year]=(d.cost[r.year]||0)+r.value; }
    else { (d.metrics[r.name]||(d.metrics[r.name]={}))[r.year]=r.value; }
  });
  d.years=Object.keys(ys).map(Number).sort(function(a,b){return a-b});
  if(d.years.length){ var y0=d.years[0],y1=d.years[d.years.length-1]; d.years=[]; for(var y=y0;y<=y1;y++) d.years.push(y); }
  // products first (in order of first appearance), gains at the bottom of the stack
  var gains=sOrder.filter(function(n){return sKind[n]=="gain"}), prods=sOrder.filter(function(n){return sKind[n]!="gain"});
  var pi=0;
  d.series=gains.concat(prods).map(function(n){return {name:n,kind:sKind[n],color:sKind[n]=="gain"?GAIN_COLOR:PALETTE[(pi++)%PALETTE.length]}});
  var ao=String(parsed.meta.as_of||"").match(/^(\d{4})-(\d{1,2})/);
  d.asYear=ao?+ao[1]:null; d.asMonth=ao?Math.min(12,Math.max(1,+ao[2])):12;
  d.fcFactor=(d.asYear&&d.asMonth<12)?12/d.asMonth:1;
  // computed margin (products only, gains excluded)
  var hasCost=Object.keys(d.cost).length>0, hasMargin=Object.keys(d.metrics).some(function(k){return /margin/i.test(k)});
  if(hasCost&&!hasMargin){
    var mm={};
    d.years.forEach(function(y){ var rev=prodRevenue(d,y,false); if(rev>0&&y in d.cost) mm[y]=Math.round(1000*(rev-d.cost[y])/rev)/10; });
    var m2={"Profit margin %":mm}; Object.keys(d.metrics).forEach(function(k){m2[k]=d.metrics[k]}); d.metrics=m2; d.marginComputed=true;
  }
  return d;
}
function prodRevenue(d,y,withFc){
  var b=d.byYear[y]||{},t=0;
  d.series.forEach(function(s){ if(s.kind!="gain") t+=(b[s.name]||0); });
  return t*(withFc&&y==d.asYear?d.fcFactor:1);
}
function isPct(name){return /%|margin|rate|share|percent/i.test(name)}

/* ---------- formatting ---------- */
function money(v,cur,exact){
  cur=cur||"$"; var s=v<0?"−":"", a=Math.abs(v);
  if(exact) return s+cur+Math.round(a).toLocaleString("en-US");
  if(a>=1e9) return s+cur+trim(a/1e9)+"B";
  if(a>=1e6) return s+cur+trim(a/1e6)+"M";
  if(a>=1e3) return s+cur+trim(a/1e3,a<1e4?1:0)+"K";
  return s+cur+Math.round(a);
}
function trim(x,dp){ if(dp===undefined) dp=x<10?1:x<100?1:0; var t=x.toFixed(dp); return t.replace(/\.0$/,""); }
function num(v,name){ var p=isPct(name); var t=Math.abs(v)>=100||Number.isInteger(v)?Math.round(v).toLocaleString("en-US"):v.toFixed(1); return t+(p?"%":""); }

/* ---------- state ---------- */
var S={data:null,csv:"",fromStore:false,passKey:null,log:false,fc:true,hidden:{},sel:null,prev:{}};
function loadPrefs(){ try{var p=JSON.parse(localStorage.getItem(PREFS)||"{}"); S.log=!!p.log; S.fc=p.fc!==false; S.hidden=p.hidden||{};}catch(e){} }
function savePrefs(){ try{localStorage.setItem(PREFS,JSON.stringify({log:S.log,fc:S.fc,hidden:S.hidden}))}catch(e){} }
function readHash(){
  var h=location.hash.slice(1); if(!h) return; h.split("&").forEach(function(kv){ var p=kv.split("="); if(p[0]=="log") S.log=p[1]!="0"; if(p[0]=="fc") S.fc=p[1]!="0"; if(p[0]=="year") S.sel=+p[1]; if(p[0]=="still") S.still=true; });
}

/* ---------- chart ---------- */
function el(tag,attrs,parent){ var e=document.createElementNS(SVGNS,tag); for(var k in attrs) e.setAttribute(k,attrs[k]); if(parent) parent.appendChild(e); return e; }
function niceStep(range,count){ var r=range/count, p=Math.pow(10,Math.floor(Math.log10(r))), n=r/p; return (n<1.5?1:n<3?2:n<7?5:10)*p; }

function drawChart(animate){
  if(S.still) animate=false;
  var d=S.data, box=$("#chart"), W=box.clientWidth||340, phone=W<560, H=phone?250:340;
  var padL=phone?40:50, padR=6, padT=18, padB=24;
  var svg=document.createElementNS(SVGNS,"svg"); svg.setAttribute("viewBox","0 0 "+W+" "+H); svg.style.width="100%"; svg.style.height="auto"; S.lastW=W;
  var defs=el("defs",{},svg);
  var pat=el("pattern",{id:"hatch",width:5,height:5,patternUnits:"userSpaceOnUse",patternTransform:"rotate(45)"},defs);
  el("rect",{width:5,height:5,fill:"#EDE6DA"},pat); el("line",{x1:0,y1:0,x2:0,y2:5,stroke:"#8F8577","stroke-width":1.6},pat);
  var vis=d.series.filter(function(s){return !S.hidden[s.name]});
  // per-year stacks
  var stacks=d.years.map(function(y){
    var b=d.byYear[y]||{},pos=0,neg=0,segs=[];
    vis.forEach(function(s){ var v=b[s.name]||0; if(!v) return; if(v>0){segs.push({s:s,v:v,a:pos,b:pos+v});pos+=v;} else {segs.push({s:s,v:v,a:neg,b:neg+v});neg+=v;} });
    var fc=(S.fc&&y==d.asYear&&d.fcFactor>1)?pos*(d.fcFactor-1):0;
    return {y:y,segs:segs,pos:pos,neg:neg,fc:fc,top:pos+fc};
  });
  var maxV=Math.max.apply(null,stacks.map(function(s){return s.top}).concat([1])), minV=Math.min.apply(null,stacks.map(function(s){return s.neg}).concat([0]));
  var plotH=H-padT-padB, yOf, ticks=[], hasNegHidden=false;
  if(S.log){
    var pos=stacks.filter(function(s){return s.pos>0});
    var lo=Math.pow(10,Math.floor(Math.log10(Math.max(1,Math.min.apply(null,pos.map(function(s){return s.pos}).concat([maxV]))))));
    var hi=Math.pow(10,Math.ceil(Math.log10(maxV)));
    if(hi<=lo) hi=lo*10;
    yOf=function(v){ v=Math.max(v,lo); return padT+plotH*(1-(Math.log10(v)-Math.log10(lo))/(Math.log10(hi)-Math.log10(lo))); };
    for(var t=lo;t<=hi*1.001;t*=10) ticks.push(t);
    hasNegHidden=stacks.some(function(s){return s.neg<0});
  } else {
    var step=niceStep(maxV-minV,phone?4:5), top=Math.ceil(maxV/step)*step, bot=Math.floor(minV/step)*step;
    yOf=function(v){ return padT+plotH*(top-v)/(top-bot); };
    for(var t2=bot;t2<=top+step/2;t2+=step) ticks.push(Math.round(t2));
  }
  var g=el("g",{"class":"grid"},svg);
  ticks.forEach(function(t){ var yy=Math.round(yOf(t))+.5; el("line",{x1:padL,x2:W-padR,y1:yy,y2:yy,"class":t===0&&!S.log?"zero":""},g); var tx=el("text",{x:padL-7,y:yy+3.5,"text-anchor":"end","class":"axis"},svg); tx.textContent=money(t,d.meta.currency); });
  var n=d.years.length, band=(W-padL-padR)/n, bw=Math.max(4,Math.min(band*(phone?0.66:0.62),46));
  var selY=S.sel||d.asYear||d.years[n-1];
  var geo={}, rects=[];
  stacks.forEach(function(st,i){
    var cx=padL+band*i+band/2, x=cx-bw/2;
    var col=el("g",{"class":"col","data-year":st.y},svg);
    if(st.y==selY) el("rect",{x:padL+band*i+1,y:padT-10,width:band-2,height:plotH+10,rx:8,"class":"sel-band"},col);
    el("rect",{x:padL+band*i,y:0,width:band,height:H,fill:"transparent"},col);
    var segs=st.segs;
    if(S.log){
      var base=yOf(0), topY=yOf(st.pos), span=base-topY, acc=0;
      segs.filter(function(s){return s.v>0}).forEach(function(sg){ var h=span*sg.v/st.pos; rects.push({k:st.y+"|"+sg.s.name,x:x,y:topY+span-acc-h,w:bw,h:h,fill:sg.s.color,col:col}); acc+=h; });
      if(st.fc){ var y2=yOf(st.top); rects.push({k:st.y+"|fc",x:x,y:y2,w:bw,h:topY-y2,fill:"url(#hatch)",col:col}); }
    } else {
      segs.forEach(function(sg){ var ya=yOf(sg.a),yb=yOf(sg.b); rects.push({k:st.y+"|"+sg.s.name,x:x,y:Math.min(ya,yb),w:bw,h:Math.abs(yb-ya),fill:sg.s.color,col:col}); });
      if(st.fc){ var ya2=yOf(st.pos),yb2=yOf(st.top); rects.push({k:st.y+"|fc",x:x,y:yb2,w:bw,h:ya2-yb2,fill:"url(#hatch)",col:col}); }
    }
    var showLabel=!phone||n<=8||i%2==(n-1)%2;
    if(showLabel){ var lt=el("text",{x:cx,y:H-6,"text-anchor":"middle","class":"axis"},col); lt.textContent=phone?"’"+String(st.y).slice(2):st.y; if(st.y==selY) lt.setAttribute("font-weight","700"); }
    if(st.y==selY&&st.top>0){ var tt=el("text",{x:cx,y:yOf(st.top)-6,"text-anchor":"middle","class":"bar-total"},col); tt.textContent=money(S.log?st.top:st.top+st.neg,d.meta.currency); }
  });
  // draw with tween from previous geometry
  var zeroY=S.log?yOf(0):yOf(0);
  rects.forEach(function(r){
    var p=S.prev[r.k]||{y:zeroY,h:0};
    r.node=el("rect",{x:r.x,y:animate?p.y:r.y,width:r.w,height:Math.max(0,animate?p.h:r.h),fill:r.fill},null);
    r.col.insertBefore(r.node,r.col.querySelector("text"));
    r.p=p; geo[r.k]={y:r.y,h:r.h};
  });
  box.innerHTML=""; box.appendChild(svg);
  S.prev=geo;
  if(animate){
    var t0=performance.now(),D=620;
    var ease=function(t){ var c1=1.25,c3=c1+1; return 1+c3*Math.pow(t-1,3)+c1*Math.pow(t-1,2); };
    (function frame(now){ var t=Math.min(1,(now-t0)/D), e=ease(t);
      rects.forEach(function(r){ var h=r.p.h+(r.h-r.p.h)*e, y=r.p.y+(r.y-r.p.y)*e; r.node.setAttribute("y",y); r.node.setAttribute("height",Math.max(0,h)); });
      if(t<1) requestAnimationFrame(frame); })(t0);
  }
  svg.addEventListener("click",function(ev){ var c=ev.target.closest(".col"); if(!c) return; S.sel=+c.getAttribute("data-year"); drawChart(false); drawDetail(); });
  var note=[]; if(S.log) note.push("Log scale: bar height is the year's total; segments keep their share."); if(hasNegHidden) note.push("Loss years are hidden in log view.");
  if(S.fc&&d.fcFactor>1) note.push("Hatched: "+d.asYear+" projected from "+monthName(d.asMonth)+" year-to-date.");
  $("#chartNote").textContent=note.join(" ");
}
function monthName(m){return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m-1]}

function drawLegend(){
  var L=$("#legend"); L.innerHTML="";
  S.data.series.forEach(function(s){
    var b=document.createElement("button"); b.className="chip"+(S.hidden[s.name]?" off":""); b.type="button";
    var sw=document.createElement("span"); sw.className="sw"; sw.style.background=s.color; b.appendChild(sw);
    b.appendChild(document.createTextNode(s.name));
    b.addEventListener("click",function(){ if(S.hidden[s.name]) delete S.hidden[s.name]; else S.hidden[s.name]=1; savePrefs(); drawLegend(); drawChart(true); drawHero(); drawDetail(); });
    L.appendChild(b);
  });
}

function yearTotals(y,withFc){
  var d=S.data,b=d.byYear[y]||{},t=0;
  d.series.forEach(function(s){ if(!S.hidden[s.name]) t+=(b[s.name]||0); });
  if(withFc&&y==d.asYear&&d.fcFactor>1){ var pos=0; d.series.forEach(function(s){ var v=b[s.name]||0; if(!S.hidden[s.name]&&v>0) pos+=v; }); t+=pos*(d.fcFactor-1); }
  return t;
}
function drawHero(){
  var d=S.data, y=d.asYear||d.years[d.years.length-1], fc=S.fc&&y==d.asYear&&d.fcFactor>1, cur=d.meta.currency;
  var t=yearTotals(y,fc), prev=yearTotals(y-1,false);
  $("#heroLabel").textContent=y+(fc?" · on pace for":(y==d.asYear&&d.fcFactor>1?" · year to date":" · total"));
  $("#heroValue").textContent=money(t,cur);
  var sub=$("#heroSub"); sub.innerHTML="";
  function item(label,val,cls){ var s=document.createElement("span"); s.appendChild(document.createTextNode(label+" ")); var b=document.createElement("b"); b.textContent=val; if(cls) b.className=cls; s.appendChild(b); sub.appendChild(s); }
  if(prev){ var ch=(t-prev)/Math.abs(prev)*100; item("vs "+(y-1),(ch>=0?"+":"−")+Math.abs(ch).toFixed(0)+"%",ch>=0?"up":"down"); }
  var pr=prodRevenue(d,y,false), c=d.cost[y];
  if(pr>0&&c!=null) item("margin",(Math.round(1000*(pr-c)/pr)/10)+"%");
  var gs=d.series.filter(function(s){return s.kind=="gain"&&!S.hidden[s.name]});
  if(gs.length){ var pv=prodRevenue(d,y,fc); item("products",money(pv,cur)); }
}
function drawDetail(){
  var d=S.data, y=S.sel||d.asYear||d.years[d.years.length-1], cur=d.meta.currency, b=d.byYear[y]||{};
  var fcOn=S.fc&&y==d.asYear&&d.fcFactor>1;
  var box=$("#detail"); box.innerHTML="";
  var h=document.createElement("h3"); h.textContent=String(y); box.appendChild(h);
  var sub=document.createElement("div"); sub.className="dsub";
  sub.textContent=(y==d.asYear&&d.fcFactor>1?"Year to date, through "+monthName(d.asMonth):"Full year")+" · tap any bar to switch";
  box.appendChild(sub);
  var items=d.series.filter(function(s){return !S.hidden[s.name]&&b[s.name]}).map(function(s){return {s:s,v:b[s.name]}}).sort(function(a,c){return c.v-a.v});
  var totPos=items.reduce(function(a,i){return a+Math.max(0,i.v)},0)||1;
  function row(color,label,val,cls,share){
    var r=document.createElement("div"); r.className="li"+(cls?" "+cls:"");
    var sw=document.createElement("span"); sw.className="sw"; if(color) sw.style.background=color; r.appendChild(sw);
    var n=document.createElement("span"); n.textContent=label; r.appendChild(n);
    var v=document.createElement("span"); v.className="v"; v.textContent=val; r.appendChild(v);
    if(share!=null){ var sh=document.createElement("div"); sh.className="share"; var sp=document.createElement("span"); sp.style.width=Math.max(0,Math.min(100,share*100))+"%"; sp.style.background=color; sh.appendChild(sp); r.appendChild(sh); }
    box.appendChild(r);
  }
  if(!items.length){ var e=document.createElement("div"); e.className="dsub"; e.textContent="No revenue recorded this year."; box.appendChild(e); return; }
  items.forEach(function(i){ row(i.s.color,i.s.name+(i.s.kind=="gain"?" (gains)":""),money(i.v,cur,true),"",Math.max(0,i.v)/totPos); });
  if(d.cost[y]!=null) row(null,"Costs","−"+money(d.cost[y],cur,true),"cost");
  var t=yearTotals(y,false)-(d.cost[y]||0);
  row(null,d.cost[y]!=null?"Net":"Total",money(t,cur,true),"tot");
  if(fcOn) row(null,"Projected full year",money(yearTotals(y,true),cur,true),"fc");
}
function drawMetrics(){
  var d=S.data, box=$("#metrics"); box.innerHTML="";
  var names=Object.keys(d.metrics);
  $("#metricsSec").style.display=names.length?"":"none";
  names.forEach(function(name){
    var ser=d.metrics[name], ys=Object.keys(ser).map(Number).sort(function(a,b){return a-b}); if(!ys.length) return;
    var last=ys[ys.length-1], lv=ser[last], pv=ys.length>1?ser[ys[ys.length-2]]:null;
    var c=document.createElement("div"); c.className="card metric";
    var nm=document.createElement("div"); nm.className="mname"; nm.textContent=name.replace(/\s*%$/,""); c.appendChild(nm);
    var v=document.createElement("div"); v.className="mval"; v.textContent=num(lv,name); c.appendChild(v);
    var dl=document.createElement("div"); dl.className="mdelta";
    var yr=document.createElement("span"); yr.className="yr"; yr.textContent=last+(pv!=null?"  ":""); dl.appendChild(yr);
    if(pv!=null){ var diff=lv-pv; dl.appendChild(document.createTextNode((diff>=0?"+":"−")+num(Math.abs(Math.round(diff*10)/10),name)+" vs "+ys[ys.length-2])); }
    c.appendChild(dl);
    var W=160,H=44,svg=document.createElementNS(SVGNS,"svg"); svg.setAttribute("viewBox","0 0 "+W+" "+H); svg.setAttribute("preserveAspectRatio","none");
    var vals=ys.map(function(y){return ser[y]}), mn=Math.min.apply(null,vals), mx=Math.max.apply(null,vals); if(mx==mn){mx+=1;mn-=1;}
    var x0=d.years[0], x1=d.years[d.years.length-1]; if(x1==x0) x1=x0+1;
    var pts=ys.map(function(y){return [(y-x0)/(x1-x0)*(W-4)+2, H-4-(ser[y]-mn)/(mx-mn)*(H-10)]});
    var dpath="M"+pts.map(function(p){return p[0].toFixed(1)+","+p[1].toFixed(1)}).join("L");
    el("path",{d:dpath+"L"+pts[pts.length-1][0]+","+H+"L"+pts[0][0]+","+H+"Z",fill:"#A9513A",opacity:.08},svg);
    var line=el("path",{d:dpath,fill:"none",stroke:"#1F1D1A","stroke-width":1.5,"vector-effect":"non-scaling-stroke","stroke-linejoin":"round","stroke-linecap":"round"},svg);
    var lp=pts[pts.length-1]; el("circle",{cx:lp[0],cy:lp[1],r:2.6,fill:"#A9513A","vector-effect":"non-scaling-stroke"},svg);
    c.appendChild(svg); box.appendChild(c);
  });
}
function renderAll(animate){
  var d=S.data;
  document.title=(d.meta.title||"Situation");
  $("#brand").textContent=d.meta.title||"Situation";
  $("#sampleTag").classList.toggle("hidden",!d.meta.sample);
  $("#tLog").setAttribute("aria-pressed",S.log); $("#tFc").setAttribute("aria-pressed",S.fc);
  $("#tFc").style.display=d.fcFactor>1?"":"none";
  if(S.sel==null||d.years.indexOf(S.sel)<0) S.sel=d.asYear||d.years[d.years.length-1];
  drawHero(); drawChart(animate); drawLegend(); drawDetail(); drawMetrics();
  $("#forget").style.display=S.fromStore?"":"none";
}

/* ---------- crypto (AES-GCM, PBKDF2) ---------- */
function b64(buf){ var s="",a=new Uint8Array(buf); for(var i=0;i<a.length;i++) s+=String.fromCharCode(a[i]); return btoa(s); }
function unb64(s){ var r=atob(s),a=new Uint8Array(r.length); for(var i=0;i<r.length;i++) a[i]=r.charCodeAt(i); return a; }
function deriveKey(pass,salt){ var enc=new TextEncoder(); return crypto.subtle.importKey("raw",enc.encode(pass),"PBKDF2",false,["deriveKey"]).then(function(k){ return crypto.subtle.deriveKey({name:"PBKDF2",salt:salt,iterations:250000,hash:"SHA-256"},k,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]); }); }
function seal(text,pass){ var salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
  return deriveKey(pass,salt).then(function(k){ return crypto.subtle.encrypt({name:"AES-GCM",iv:iv},k,new TextEncoder().encode(text)); }).then(function(ct){ return JSON.stringify({v:1,salt:b64(salt),iv:b64(iv),ct:b64(ct)}); }); }
function open_(blob,pass){ var o=JSON.parse(blob);
  return deriveKey(pass,unb64(o.salt)).then(function(k){ return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(o.iv)},k,unb64(o.ct)); }).then(function(pt){ return new TextDecoder().decode(pt); }); }

/* ---------- data flow ---------- */
function useCSV(text,fromStore){
  var p=parse(text);
  if(!p.rows.length){ toast("No usable rows found. Expected: year,kind,name,value"); return false; }
  S.data=build(p); S.csv=text; S.fromStore=!!fromStore; S.prev={};
  renderAll(true);
  if(p.errors.length) toast("Skipped "+p.errors.length+" line"+(p.errors.length>1?"s":"")+" that didn't parse (line "+p.errors.slice(0,3).join(", ")+")");
  return true;
}
function sampleCSV(){ return document.getElementById("data").textContent; }
function toast(msg){ var t=$("#toast"); t.textContent=msg; t.classList.add("on"); clearTimeout(toast._t); toast._t=setTimeout(function(){t.classList.remove("on")},3200); }

function importText(text){
  var p=parse(text); if(!p.rows.length){ toast("No usable rows found. Expected: year,kind,name,value"); return; }
  var dlg=$("#saveDlg"); $("#savePass").value=""; $("#saveErr").textContent=""; dlg.showModal();
  $("#saveDo").onclick=function(){ var pw=$("#savePass").value; if(pw.length<6){ $("#saveErr").textContent="Use at least 6 characters."; return; }
    seal(text,pw).then(function(blob){ localStorage.setItem(STORE,blob); dlg.close(); useCSV(text,true); toast("Saved on this device, encrypted"+skipped(p)); }).catch(function(){ $("#saveErr").textContent="Couldn't encrypt in this browser."; }); };
  $("#saveSession").onclick=function(){ dlg.close(); useCSV(text,false); toast("Loaded for this session only"+skipped(p)); };
}
function skipped(p){ return p.errors.length?" · skipped "+p.errors.length+" bad line"+(p.errors.length>1?"s":""):""; }
function readFile(f){ if(!f) return; var r=new FileReader(); r.onload=function(){ importText(String(r.result)); }; r.readAsText(f); }

function unlockFlow(blob){
  var dlg=$("#unlockDlg"); $("#unlockErr").textContent=""; dlg.showModal();
  $("#unlockDo").onclick=function(){ var pw=$("#unlockPass").value;
    open_(blob,pw).then(function(text){ dlg.close(); $("#unlockPass").value=""; useCSV(text,true); }).catch(function(){ $("#unlockErr").textContent="That passphrase didn't open it."; }); };
  $("#unlockSample").onclick=function(){ dlg.close(); };
}

function init(){
  loadPrefs(); readHash(); if(S.still) document.body.classList.add("still");
  useCSV(sampleCSV(),false);
  $("#tLog").onclick=function(){ S.log=!S.log; savePrefs(); renderAll(true); };
  $("#tFc").onclick=function(){ S.fc=!S.fc; savePrefs(); renderAll(true); };
  $("#importBtn").onclick=$("#importBtn2").onclick=function(){ $("#file").click(); };
  $("#file").onchange=function(e){ readFile(e.target.files[0]); e.target.value=""; };
  $("#exportBtn").onclick=function(){ var a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([S.csv],{type:"text/csv"})); a.download=S.data.meta.sample?"situation-template.csv":"situation-data.csv"; document.body.appendChild(a); a.click(); setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},500); };
  $("#forget").onclick=function(){ if(!confirm("Remove your saved data from this device?")) return; localStorage.removeItem(STORE); useCSV(sampleCSV(),false); toast("Saved data removed"); };
  $("#unlockForm").onsubmit=function(e){e.preventDefault(); $("#unlockDo").click();};
  $("#savePass").oninput=function(){$("#saveErr").textContent="";}; $("#unlockPass").oninput=function(){$("#unlockErr").textContent="";};
  $("#saveForm").onsubmit=function(e){e.preventDefault(); $("#saveDo").click();};
  var drop=$("#drop"), depth=0;
  window.addEventListener("dragenter",function(e){ e.preventDefault(); depth++; drop.classList.add("on"); });
  window.addEventListener("dragleave",function(){ if(--depth<=0){depth=0;drop.classList.remove("on");} });
  window.addEventListener("dragover",function(e){ e.preventDefault(); });
  window.addEventListener("drop",function(e){ e.preventDefault(); depth=0; drop.classList.remove("on"); readFile(e.dataTransfer.files[0]); });
  var rt; function reflow(){ clearTimeout(rt); rt=setTimeout(function(){ if(S.data&&$("#chart").clientWidth!==S.lastW) drawChart(false); },60); }
  window.addEventListener("resize",reflow); if(window.ResizeObserver) new ResizeObserver(reflow).observe($("#chart"));
  var blob=null; try{ blob=localStorage.getItem(STORE); }catch(e){}
  if(blob) unlockFlow(blob);
}
if(typeof module!=="undefined"&&module.exports){ module.exports={parse:parse,build:build,money:money,seal:seal,open:open_}; }
else document.addEventListener("DOMContentLoaded",init);
})();
