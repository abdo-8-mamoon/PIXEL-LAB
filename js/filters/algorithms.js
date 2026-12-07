/* Pixel Lab image algorithms. All work is performed locally on ImageData. */
window.PixelAlgorithms = (() => {
const clamp = v => Math.max(0,Math.min(255,Math.round(v)));
const gray = (r,g,b) => .299*r+.587*g+.114*b;
function mapPixels(d,fn){const o=new Uint8ClampedArray(d.data.length);for(let i=0;i<d.data.length;i+=4){const p=fn(d.data[i],d.data[i+1],d.data[i+2],i);o[i]=clamp(p[0]);o[i+1]=clamp(p[1]);o[i+2]=clamp(p[2]);o[i+3]=d.data[i+3]}return new ImageData(o,d.width,d.height)}
function convolve(d,k,div=1,bias=0){const w=d.width,h=d.height,n=k.length,rad=Math.floor(n/2),o=new Uint8ClampedArray(d.data.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let s=[0,0,0];for(let ky=0;ky<n;ky++)for(let kx=0;kx<n;kx++){const xx=Math.max(0,Math.min(w-1,x+kx-rad)),yy=Math.max(0,Math.min(h-1,y+ky-rad)),idx=(yy*w+xx)*4,v=k[ky][kx];for(let c=0;c<3;c++)s[c]+=d.data[idx+c]*v}const q=(y*w+x)*4;for(let c=0;c<3;c++)o[q+c]=clamp(s[c]/div+bias);o[q+3]=d.data[q+3]}return new ImageData(o,w,h)}
function neighborhood(d,size,mode){const w=d.width,h=d.height,r=Math.floor(size/2),o=new Uint8ClampedArray(d.data.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let vals=[[],[],[]];for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){const xx=Math.max(0,Math.min(w-1,x+dx)),yy=Math.max(0,Math.min(h-1,y+dy)),q=(yy*w+xx)*4;for(let c=0;c<3;c++)vals[c].push(d.data[q+c])}const p=(y*w+x)*4;for(let c=0;c<3;c++){vals[c].sort((a,b)=>a-b);o[p+c]=mode==='median'?vals[c][Math.floor(vals[c].length/2)]:vals[c].reduce((a,b)=>a+b,0)/vals[c].length}o[p+3]=d.data[p+3]}return new ImageData(o,w,h)}
function morph(d,size,mode){const w=d.width,h=d.height,r=Math.floor(size/2),o=new Uint8ClampedArray(d.data.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=mode==='erode'?255:0;for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){const xx=Math.max(0,Math.min(w-1,x+dx)),yy=Math.max(0,Math.min(h-1,y+dy)),q=(yy*w+xx)*4,z=gray(d.data[q],d.data[q+1],d.data[q+2]);v=mode==='erode'?Math.min(v,z):Math.max(v,z)}const p=(y*w+x)*4;o[p]=o[p+1]=o[p+2]=v;o[p+3]=d.data[p+3]}return new ImageData(o,w,h)}
function otsu(d){const hist=new Array(256).fill(0),n=d.width*d.height;for(let i=0;i<d.data.length;i+=4)hist[Math.round(gray(d.data[i],d.data[i+1],d.data[i+2]))]++;let sum=0;for(let i=0;i<256;i++)sum+=i*hist[i];let sb=0,bw=0,max=-1,t=0;for(let i=0;i<256;i++){bw+=hist[i];if(!bw)continue;let fw=n-bw;if(!fw)break;sb+=i*hist[i];let v=bw*fw*(sb/bw-(sum-sb)/fw)**2;if(v>max){max=v;t=i}}return t}
function histogram(d){const h=[new Array(256).fill(0),new Array(256).fill(0),new Array(256).fill(0)];for(let i=0;i<d.data.length;i+=4)for(let c=0;c<3;c++)h[c][d.data[i+c]]++;return h}
function apply(name,d,p={}){switch(name){
case'grayscale':return mapPixels(d,(r,g,b)=>{let v=gray(r,g,b);return[v,v,v]});
case'brightness':return mapPixels(d,(r,g,b)=>[r+p.value,g+p.value,b+p.value]);
case'multiply':return mapPixels(d,(r,g,b)=>[r*p.value,g*p.value,b*p.value]);
case'negative':return mapPixels(d,(r,g,b)=>[255-r,255-g,255-b]);
case'solarize':return mapPixels(d,(r,g,b)=>[r>p.threshold?255-r:r,g>p.threshold?255-g:g,b>p.threshold?255-b:b]);
case'stretch':{let mn=[255,255,255],mx=[0,0,0];for(let i=0;i<d.data.length;i+=4)for(let c=0;c<3;c++){mn[c]=Math.min(mn[c],d.data[i+c]);mx[c]=Math.max(mx[c],d.data[i+c])}return mapPixels(d,(r,g,b)=>[0,1,2].map((c)=>mx[c]===mn[c]?([r,g,b][c]):([r,g,b][c]-mn[c])*255/(mx[c]-mn[c]))[0]===999?[r,g,b]:[mx[0]===mn[0]?r:(r-mn[0])*255/(mx[0]-mn[0]),mx[1]===mn[1]?g:(g-mn[1])*255/(mx[1]-mn[1]),mx[2]===mn[2]?b:(b-mn[2])*255/(mx[2]-mn[2])])}
case'average':return neighborhood(d,p.size||3,'mean');
case'gaussian':{let s=p.size||3,sigma=p.sigma||1,k=[],sum=0,r=Math.floor(s/2);for(let y=-r;y<=r;y++){let row=[];for(let x=-r;x<=r;x++){let v=Math.exp(-(x*x+y*y)/(2*sigma*sigma));row.push(v);sum+=v}k.push(row)}return convolve(d,k,sum)}
case'noise':return mapPixels(d,(r,g,b)=>{let v=Math.random();if(v<p.density/2)return[0,0,0];if(v<p.density)return[255,255,255];return[r,g,b]});
case'median':return neighborhood(d,p.size||3,'median');
case'dilate':return morph(d,p.size||3,'dilate');
case'erode':return morph(d,p.size||3,'erode');
case'opening':return morph(morph(d,p.size||3,'erode'),p.size||3,'dilate');
case'closing':return morph(morph(d,p.size||3,'dilate'),p.size||3,'erode');
case'otsu':{let t=otsu(d);return{image:mapPixels(d,(r,g,b)=>{let v=gray(r,g,b)>=t?255:0;return[v,v,v]}),threshold:t}}
case'dither':{let w=d.width,h=d.height,a=new Float32Array(w*h);for(let i=0;i<w*h;i++){let q=i*4;a[i]=gray(d.data[q],d.data[q+1],d.data[q+2])}let o=new Uint8ClampedArray(d.data.length);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let i=y*w+x,old=a[i],v=old<128?0:255,e=old-v;a[i]=v;if(x+1<w)a[i+1]+=e*7/16;if(y+1<h){if(x>0)a[i+w-1]+=e*3/16;a[i+w]+=e*5/16;if(x+1<w)a[i+w+1]+=e/16}let q=i*4;o[q]=o[q+1]=o[q+2]=v;o[q+3]=d.data[q+3]}return new ImageData(o,w,h)}
default:return d}}
return{apply,histogram,otsu,gray};
})();