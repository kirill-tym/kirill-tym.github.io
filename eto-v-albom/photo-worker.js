"use strict";
importScripts("photo-pixels.js");
let cascade;
async function model() {
  if (!cascade) {
    importScripts("vendor/pico.min.js");
    cascade=fetch("vendor/facefinder.bin",{credentials:"omit"}).then(async r=>{
      if (!r.ok) throw Error("model");
      const bytes=new Int8Array(await r.arrayBuffer());
      if (bytes.length!==239632) throw Error("model");
      return self.pico.unpack_cascade(bytes);
    }).catch(error=>{cascade=null;throw error;});
  }
  return cascade;
}
self.onmessage=async ({data:{id,job,buffer,width,height,recipe}})=>{
  try {
    if (job==="adjust") {
      PhotoPixels.apply(new Uint8ClampedArray(buffer),recipe);
      self.postMessage({id,result:buffer},[buffer]);
      return;
    }
    const detect=await model();
    const input={pixels:new Uint8Array(buffer),nrows:height,ncols:width,ldim:width};
    const cascadeHits=self.pico.run_cascade(input,detect,{
      shiftfactor:.075,scalefactor:1.12,minsize:Math.max(28,Math.floor(Math.min(width,height)*.075)),maxsize:Math.min(width,height)
    });
    const hits=self.pico.cluster_detections(cascadeHits,.2).filter(item=>item[3]>6);
    const faces=hits.slice(0,24).map(([row,col,r])=>({x:col/width,y:row/height,w:r/width,h:r/height}));
    self.postMessage({id,result:faces});
  } catch { self.postMessage({id,error:true}); }
};
