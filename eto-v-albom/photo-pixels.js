"use strict";
// The worker and the interactive comparison both use the same RGB transform.
// Work on the oriented JPEG kept in IndexedDB and retain it for a lossless reset.
const PhotoPixels = (() => {
  const empty = () => ({brightness:0,contrast:0,saturation:0,warmth:0});
  function apply(bytes,recipe) {
    if (!recipe) return bytes;
    const {brightness,contrast,saturation,warmth}={...empty(),...recipe};
    const exposure=Math.pow(2,brightness*.011);
    const slope=Math.pow(2,contrast*.012);
    const base=(1-slope)*118;
    const sat=1+saturation/100;
    const warm=warmth*.0029;
    const rGain=(1+warm)*exposure*slope;
    const gGain=exposure*slope;
    const bGain=(1-warm)*exposure*slope;
    for(let i=0;i<bytes.length;i+=4) {
      const r=bytes[i]*rGain,g=bytes[i+1]*gGain,b=bytes[i+2]*bGain;
      const gray=(.2126*r+.7152*g+.0722*b)*(1-sat)+base;
      bytes[i]=gray+r*sat;bytes[i+1]=gray+g*sat;bytes[i+2]=gray+b*sat;
    }
    return bytes;
  }
  function auto(bytes) {
    const bins=new Uint32Array(256);
    let sum=0,neutral=0,balance=0,spread=0;
    const n=bytes.length/4;
    for(let i=0;i<bytes.length;i+=4) {
      const r=bytes[i],g=bytes[i+1],b=bytes[i+2];
      const value=(54*r+183*g+19*b)>>8;
      bins[value]++;
      sum+=value;
      const delta=Math.max(r,g,b)-Math.min(r,g,b);
      spread+=delta;
      if (value>52 && value<239 && delta<42) {
        balance+=(b-r)/Math.max(1,b+r);
        neutral++;
      }
    }
    function p(fraction) {
      let total=0;
      for (let k=0;k<256;k++) if ((total+=bins[k])>=n*fraction) return k;
      return 255;
    }
    const lo=p(.02),hi=p(.98);
    const bound=(v,a,b)=>Math.max(a,Math.min(b,Math.round(v)));
    return {
      brightness: bound((129-sum/n)*.42-(hi>250?4:0),-21,29),
      contrast: bound((221-(hi-lo))*.21,-5,23),
      saturation: spread/n<4 ? 0 : bound((73-spread/n)*.18,0,11),
      warmth: neutral>n*.015 ? bound(balance/neutral*210,-22,22) : 0
    };
  }
  return {empty,apply,auto};
})();
