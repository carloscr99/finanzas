// @ts-check
// Rentabilidad anualizada (XIRR) a partir de flujos con fecha.
import { dateToMs } from "./dates.js";

export function xnpv(rate,flows){
 if(rate<=-1)return NaN;const t0=dateToMs(flows[0].date);let sum=0;
 for(const f of flows){const years=(dateToMs(f.date)-t0)/(365.2425*86400000);sum+=Number(f.amount)/Math.pow(1+rate,years)}
 return sum;
}
export function xirr(flows){
 const valid=flows.filter(f=>Number.isFinite(Number(f.amount))&&Number.isFinite(dateToMs(f.date))).sort((a,b)=>a.date.localeCompare(b.date));
 if(valid.length<2||!valid.some(f=>f.amount<0)||!valid.some(f=>f.amount>0)||valid[0].date===valid[valid.length-1].date)return null;
 let lo=-0.9999,hi=1,fl=xnpv(lo,valid),fh=xnpv(hi,valid),guard=0;
 while(Number.isFinite(fl)&&Number.isFinite(fh)&&fl*fh>0&&hi<1e6&&guard<60){hi=hi*2+1;fh=xnpv(hi,valid);guard++}
 if(!Number.isFinite(fl)||!Number.isFinite(fh)||fl*fh>0)return null;
 for(let i=0;i<160;i++){const mid=(lo+hi)/2,fm=xnpv(mid,valid);if(!Number.isFinite(fm))return null;if(Math.abs(fm)<1e-8)return mid;if(fl*fm<=0){hi=mid;fh=fm}else{lo=mid;fl=fm}}
 return (lo+hi)/2;
}
