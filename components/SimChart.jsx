'use client';
import {useState} from 'react';
// Two aligned panels over 24 hours: battery % (smooth curve) on top, load bars vs solar curve below.
const W=360,ML=38,MR=10,PW=W-ML-MR,BW=PW/24,P1=20,H1=110,P2=160,H2=90,BOT=P2+H2;
const cx=h=>ML+(h+.5)*BW;
// Monotone cubic curve through points (smooth, never overshoots the data range).
function mono(p){
  const n=p.length,dx=[],m=[],t=[];
  for(let i=0;i<n-1;i++){dx[i]=p[i+1][0]-p[i][0];m[i]=(p[i+1][1]-p[i][1])/dx[i]}
  t[0]=m[0];t[n-1]=m[n-2];
  for(let i=1;i<n-1;i++)t[i]=m[i-1]*m[i]<=0?0:(m[i-1]+m[i])/2;
  for(let i=0;i<n-1;i++){if(m[i]===0){t[i]=0;t[i+1]=0}else{const a=t[i]/m[i],b=t[i+1]/m[i],s=a*a+b*b;if(s>9){const k=3/Math.sqrt(s);t[i]=k*a*m[i];t[i+1]=k*b*m[i]}}}
  let d=`M${p[0][0]},${p[0][1]}`;
  for(let i=0;i<n-1;i++){const h=dx[i]/3;d+=`C${p[i][0]+h},${p[i][1]+t[i]*h} ${p[i+1][0]-h},${p[i+1][1]-t[i+1]*h} ${p[i+1][0]},${p[i+1][1]}`}
  return d;
}
const nice=v=>{const s=[50,100,200,250,500,1000,2000,2500,5000,10000,20000,50000].find(x=>v/x<=3)||50000;return {step:s,max:Math.ceil(v/s)*s}};
const fw=v=>v>=1000?(v/1000).toFixed(v%1000?1:0)+' kW':Math.round(v)+' W';
export default function SimChart({m}){
  const low=m.soc.indexOf(Math.min(...m.soc)),[sel,setSel]=useState(null),h=sel??low;
  const y1=v=>P1+H1-v/100*H1,{step,max}=nice(Math.max(...m.L,...m.Sun,1)),y2=v=>P2+H2-v/max*H2;
  const bat=mono(m.soc.map((v,i)=>[cx(i),y1(v)])),sun=mono(m.Sun.map((v,i)=>[cx(i),y2(v)]));
  const ticks=Array.from({length:max/step+1},(_,i)=>i*step);
  const pick=e=>{const r=e.currentTarget.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*W;setSel(Math.max(0,Math.min(23,Math.floor((x-ML)/BW))))};
  const grid='rgba(255,255,255,.09)';
  return <div className="sc">
    <div className="lgd"><span><i style={{background:'var(--ac)'}}/>Battery %</span><span><i style={{background:'rgba(255,255,255,.6)'}}/>Load</span><span><i style={{background:'#ffc83d'}}/>Solar</span><span><i style={{background:'rgba(255,107,107,.5)'}}/>Battery flat</span></div>
    <div className="rd" aria-live="polite"><b>{h}:00</b><span>Battery <b>{Math.round(m.soc[h])}%</b></span><span>Load <b>{fw(m.L[h])}</b></span><span>Solar <b>{fw(m.Sun[h])}</b></span>{m.dead[h]?<span className="fl">Battery flat</span>:null}{sel===null&&<small>lowest point · tap the chart for any hour</small>}</div>
    <svg viewBox={`0 0 ${W} ${BOT+24}`} role="img" aria-label={`Battery charge, load and solar across 24 hours. Lowest battery ${Math.round(m.soc[low])}% at ${low}:00.`}>
      <defs><linearGradient id="scb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7fe6ee" stopOpacity=".32"/><stop offset="1" stopColor="#7fe6ee" stopOpacity="0"/></linearGradient>
        <linearGradient id="scs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffc83d" stopOpacity=".38"/><stop offset="1" stopColor="#ffc83d" stopOpacity=".04"/></linearGradient></defs>
      <rect x={ML} y={P1} width={6*BW} height={BOT-P1} fill="rgba(255,255,255,.035)"/><rect x={ML+18*BW} y={P1} width={6*BW} height={BOT-P1} fill="rgba(255,255,255,.035)"/>
      {m.dead.map((d,i)=>d?<rect key={i} x={ML+i*BW} y={P1} width={BW} height={BOT-P1} fill="rgba(255,107,107,.16)"/>:null)}
      <text x={ML} y="12" fontSize="9" fill="var(--mu)" letterSpacing=".5">BATTERY CHARGE</text>
      {[0,25,50,75,100].map(v=><g key={v}><line x1={ML} x2={W-MR} y1={y1(v)} y2={y1(v)} stroke={grid}/><text x={ML-6} y={y1(v)+3} fontSize="9" textAnchor="end" fill="var(--mu)">{v}%</text></g>)}
      <path d={bat+`L${cx(23)},${y1(0)}L${cx(0)},${y1(0)}Z`} fill="url(#scb)"/>
      <path d={bat} fill="none" stroke="var(--ac)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
      <text x={ML} y={P2-8} fontSize="9" fill="var(--mu)" letterSpacing=".5">LOAD AND SOLAR POWER</text>
      {ticks.map(v=><g key={v}><line x1={ML} x2={W-MR} y1={y2(v)} y2={y2(v)} stroke={grid}/><text x={ML-6} y={y2(v)+3} fontSize="9" textAnchor="end" fill="var(--mu)">{v>=1000?v/1000+'k':v}</text></g>)}
      <path d={sun+`L${cx(23)},${y2(0)}L${cx(0)},${y2(0)}Z`} fill="url(#scs)"/>
      <path d={sun} fill="none" stroke="#ffc83d" strokeWidth="1.8" strokeLinecap="round"/>
      {m.L.map((v,i)=>v>0?<rect key={i} x={cx(i)-BW*.3} y={y2(v)} width={BW*.6} height={Math.max(1,y2(0)-y2(v))} rx="1.5" fill="rgba(255,255,255,.55)"/>:null)}
      {[0,3,6,9,12,15,18,21].map(t=><text key={t} x={ML+t*BW} y={BOT+14} fontSize="9" textAnchor="middle" fill="var(--mu)">{t}:00</text>)}
      <line x1={cx(h)} x2={cx(h)} y1={P1} y2={BOT} stroke="rgba(255,255,255,.4)" strokeDasharray="3 3"/>
      <circle cx={cx(h)} cy={y1(m.soc[h])} r="4" fill="#000" stroke="var(--ac)" strokeWidth="2"/>
      <rect x={ML} y={P1} width={PW} height={BOT-P1} fill="transparent" style={{touchAction:'pan-y',cursor:'crosshair'}} onPointerMove={pick} onPointerDown={pick} onPointerLeave={e=>{if(e.pointerType==='mouse')setSel(null)}}/>
    </svg>
  </div>;
}
