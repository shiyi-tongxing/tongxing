/**
 * 美颜引擎资源准备。
 *
 * MediaPipe 人脸关键点检测需要 wasm + 模型文件（约 22MB），托管在 Google，
 * 国内网络连不上，所以随 APP 打包，首次使用时复制到 APP 文档目录，
 * WebView 用 file:// 加载本地 HTML，全程离线，不依赖网络。
 *
 * 关键点：必须用「全局版 vision_bundle.js」（普通 script 标签），
 * 不能用 ES module 版（file:// 下 import 会被 CORS 拦截，实测失败）。
 */
/**
 * v89 启动崩溃修复：不要把 expo-file-system / expo-asset / 巨型 bundle 的
 * 访问与 require 放在模块顶层。Expo Router 预加载所有页面模块，一旦在顶层
 * 触碰原生模块属性或 138KB 字符串，低端机/冷启动就会在 JS 加载阶段崩溃。
 * 全部改成「首次真正使用美颜时」才惰性加载。
 */
let preparePromise: Promise<string> | null = null;

// 惰性加载：仅在 prepareBeautyEngine 第一次被调用时才 require，避免启动期副作用。
function loadDeps() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Asset } = require('expo-asset') as typeof import('expo-asset');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const visionBundle = require('./visionBundleGlobal').default as string;
  // wasm 的 JS glue 用 .wasmjs 扩展名存放，避免 Metro 当成源码解析；
  // 复制到文档目录时改回 .js，保证 MediaPipe FilesetResolver 按约定名加载。
  const ASSETS: Array<{ name: string; mod: number }> = [
    { name: 'face_landmarker.task', mod: require('../../assets/beauty/face_landmarker.task') },
    { name: 'wasm/vision_wasm_internal.js', mod: require('../../assets/beauty/wasm/glue_vision_wasm_internal.wasmjs') },
    { name: 'wasm/vision_wasm_internal.wasm', mod: require('../../assets/beauty/wasm/vision_wasm_internal.wasm') },
    { name: 'wasm/vision_wasm_nosimd_internal.js', mod: require('../../assets/beauty/wasm/glue_vision_wasm_nosimd_internal.wasmjs') },
    { name: 'wasm/vision_wasm_nosimd_internal.wasm', mod: require('../../assets/beauty/wasm/vision_wasm_nosimd_internal.wasm') },
  ];
  return { FileSystem, Asset, visionBundle, ASSETS };
}

/** 把资源解压到文档目录，返回本地 beauty.html 的 file:// uri。可重复调用（幂等）。 */
export function prepareBeautyEngine(): Promise<string> {
  if (preparePromise) return preparePromise;
  preparePromise = (async () => {
    const { FileSystem, Asset, visionBundle, ASSETS } = loadDeps();
    const DOC = FileSystem.documentDirectory || '';
    const DIR = `${DOC}beauty`;
    await FileSystem.makeDirectoryAsync(`${DIR}/wasm`, { intermediates: true });

    const marker = `${DIR}/.ready-v2`;
    const mk = await FileSystem.getInfoAsync(marker);
    const htmlInfo = await FileSystem.getInfoAsync(`${DIR}/beauty.html`);
    if (mk.exists && htmlInfo.exists) return `file://${DIR}/beauty.html`;

    for (const a of ASSETS) {
      const target = `${DIR}/${a.name}`;
      const cur = await FileSystem.getInfoAsync(target);
      if (cur.exists && cur.size && cur.size > 0) continue;
      const asset = await Asset.fromModule(a.mod).downloadAsync();
      if (!asset.localUri) throw new Error('资源解压失败：' + a.name);
      await FileSystem.copyAsync({ from: asset.localUri, to: target });
    }

    // 把 MediaPipe bundle 内联进 HTML（file:// 下用 script src 加载外部 js 不可靠）
    // 转义 </script> 防止提前结束脚本块
    const bundleSafe = visionBundle.replace(/<\/script>/gi, '<\\/script>');
    const html = BEAUTY_HTML.replace('__MEDIAPIPE_BUNDLE__', bundleSafe);
    await FileSystem.writeAsStringAsync(`${DIR}/beauty.html`, html, { encoding: 'utf8' });
    await FileSystem.writeAsStringAsync(marker, '1');
    return `file://${DIR}/beauty.html`;
  })().catch((e) => {
    preparePromise = null; // 失败后可重试
    throw e;
  });
  return preparePromise;
}

/** 清除已解压资源（调试用） */
export async function clearBeautyEngine(): Promise<void> {
  const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
  const DOC = FileSystem.documentDirectory || '';
  const DIR = `${DOC}beauty`;
  const info = await FileSystem.getInfoAsync(DIR);
  if (info.exists) await FileSystem.deleteAsync(DIR, { idempotent: true });
  preparePromise = null;
}

// ---------------------------------------------------------------------------
// 美颜页 HTML：本地运行 MediaPipe + canvas 形变，接收图片 dataURL，回传结果。
// 通信协议：
//   APP 注入：window.__submitBeauty(id, dataUrl)
//   页面回传：window.ReactNativeWebView.postMessage(JSON.stringify({ id, ok, image?, error? }))
// ---------------------------------------------------------------------------
const BEAUTY_HTML = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;background:#222;color:#fff;font-family:-apple-system,system-ui,sans-serif}
#s{padding:10px;font-size:12px;color:#8f8}</style>
</head>
<body>
<div id="s">初始化</div>
<script>__MEDIAPIPE_BUNDLE__</script>
<script>
/* 全局 MP 由 vision_bundle.js 提供（普通 script，非 module） */
var setStatus=function(t){var e=document.getElementById('s'); if(e)e.textContent=t;};
var send=function(o){try{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(o));}catch(e){}};

var SLIM=0.10, EYE=0.14, SMOOTH=0.42, WHITEN=0.09;
var landmarker=null, busy=false;

function imgFromDataUrl(src){return new Promise(function(res,rej){var i=new Image();i.onload=function(){res(i);};i.onerror=rej;i.src=src;});}

function warp(canvas,lms,W,H){
  var ctx=canvas.getContext('2d');
  var src=ctx.getImageData(0,0,W,H), dst=ctx.createImageData(W,H);
  var S=src.data, D=dst.data;
  var P=lms.map(function(p){return {x:p.x*W,y:p.y*H};});
  var pt=function(i){return P[i];};
  var mid=function(a,b){return {x:(pt(a).x+pt(b).x)/2,y:(pt(a).y+pt(b).y)/2};};
  var faceC=mid(10,152), jawL=pt(234), jawR=pt(454), cheekL=pt(116), cheekR=pt(345);
  var eyeL=mid(33,133), eyeR=mid(362,263);
  var eyeDist=Math.hypot(eyeL.x-eyeR.x,eyeL.y-eyeR.y)||1;
  var slimR=eyeDist*1.9, eyeRr=eyeDist*0.62;
  var gauss=function(dx,dy,r){return Math.exp(-(dx*dx+dy*dy)/(2*r*r));};
  for(var y=0;y<H;y++)for(var x=0;x<W;x++){
    var sx=x, sy=y;
    var wL=gauss(x-jawL.x,y-jawL.y,slimR)+gauss(x-cheekL.x,y-cheekL.y,slimR);
    var wR=gauss(x-jawR.x,y-jawR.y,slimR)+gauss(x-cheekR.x,y-cheekR.y,slimR);
    var pull=Math.min((wL+wR)*SLIM,0.6);
    sx=x+(faceC.x-x)*pull;
    var eL=gauss(sx-eyeL.x,sy-eyeL.y,eyeRr), eR=gauss(sx-eyeR.x,sy-eyeR.y,eyeRr);
    sx=sx+(eyeL.x-sx)*eL*EYE+(eyeR.x-sx)*eR*EYE;
    sy=sy+(eyeL.y-sy)*eL*EYE+(eyeR.y-sy)*eR*EYE;
    sx=Math.max(0,Math.min(W-1,Math.round(sx))); sy=Math.max(0,Math.min(H-1,Math.round(sy)));
    var si=(sy*W+sx)*4, di=(y*W+x)*4;
    D[di]=S[si]; D[di+1]=S[si+1]; D[di+2]=S[si+2]; D[di+3]=255;
  }
  ctx.putImageData(dst,0,0);
}

function smoothWhiten(canvas,W,H){
  var ctx=canvas.getContext('2d');
  var img=ctx.getImageData(0,0,W,H), src=img.data;
  var out=new Uint8ClampedArray(src.length);
  var r=2, kern=[], ksum=0;
  for(var dy=-r;dy<=r;dy++)for(var dx=-r;dx<=r;dx++){var w=Math.exp(-(dx*dx+dy*dy)/(2*1.2*1.2));kern.push({dx:dx,dy:dy,w:w});ksum+=w;}
  for(var i=0;i<kern.length;i++)kern[i].w/=ksum;
  for(var y=0;y<H;y++)for(var x=0;x<W;x++){
    var idx=(y*W+x)*4, cr=src[idx],cg=src[idx+1],cb=src[idx+2];
    var br=0,bg=0,bb=0,ws=0;
    for(var k=0;k<kern.length;k++){
      var nx=x+kern[k].dx, ny=y+kern[k].dy; if(nx<0||ny<0||nx>=W||ny>=H)continue;
      var ni=(ny*W+nx)*4;
      var diff=Math.abs(src[ni]-cr)+Math.abs(src[ni+1]-cg)+Math.abs(src[ni+2]-cb);
      var ww=kern[k].w*Math.exp(-diff/45);
      br+=src[ni]*ww; bg+=src[ni+1]*ww; bb+=src[ni+2]*ww; ws+=ww;
    }
    if(ws>0){br/=ws;bg/=ws;bb/=ws;}else{br=cr;bg=cg;bb=cb;}
    var R=cr+(br-cr)*SMOOTH, G=cg+(bg-cg)*SMOOTH, B=cb+(bb-cb)*SMOOTH;
    R=R+(255-R)*WHITEN; G=G+(255-G)*WHITEN; B=B+(255-B)*WHITEN;
    out[idx]=R; out[idx+1]=G; out[idx+2]=B; out[idx+3]=255;
  }
  ctx.putImageData(new ImageData(out,W,H),0,0);
}

function beautify(id,dataUrl){
  return imgFromDataUrl(dataUrl).then(function(img){
    if(!landmarker) throw new Error('模型未就绪');
    setStatus('识别人脸…');
    var MAX=1280, W=img.width, H=img.height;
    var sc=Math.min(1,MAX/Math.max(W,H)); W=Math.round(W*sc); H=Math.round(H*sc);
    var cv=document.createElement('canvas'); cv.width=W; cv.height=H;
    cv.getContext('2d').drawImage(img,0,0,W,H);
    var res=landmarker.detect(img);
    var lm=res.faceLandmarks&&res.faceLandmarks[0];
    if(lm){ setStatus('美颜处理…'); warp(cv,lm,W,H); smoothWhiten(cv,W,H); }
    else { setStatus('柔化肤色…'); smoothWhiten(cv,W,H); }
    var out=cv.toDataURL('image/jpeg',0.82);
    setStatus('完成');
    send({id:id,ok:true,image:out});
  }).catch(function(e){ send({id:id,ok:false,error:String(e&&e.message||e)}); })
    .then(function(){ busy=false; pump(); });
}

function pump(){
  if(busy||!window.__beautyReady)return;
  var input=window.__beautyInput;
  if(input){ window.__beautyInput=null; busy=true; beautify(input.id,input.image); }
}

window.__submitBeauty=function(id,image){ window.__beautyInput={id:id,image:image}; pump(); };

function init(){
  // createFromOptions 返回 Promise，必须 await（同步赋值会得到 Promise 而非实例，detect 不可用）
  var tryMode=function(mode){
    // FilesetResolver.forVisionTasks 也是异步的（返回 Promise），必须 await
    return MP.FilesetResolver.forVisionTasks('./wasm/').then(function(fs){
      return MP.FaceLandmarker.createFromOptions(fs,{
        baseOptions:{modelAssetPath:'./face_landmarker.task',delegate:mode},
        runningMode:'IMAGE',numFaces:1
      });
    });
  };
  tryMode('GPU').then(function(lm){
    landmarker=lm; setStatus('就绪'); window.__beautyReady=true; window.__mpMode='GPU'; pump();
  }).catch(function(){
    tryMode('CPU').then(function(lm){
      landmarker=lm; setStatus('就绪'); window.__beautyReady=true; window.__mpMode='CPU'; pump();
    }).catch(function(e2){
      setStatus('引擎不可用'); window.__beautyReady=false;
      window.__beautyInitError=String(e2&&e2.message||e2);
    });
  });
}
if(typeof MP!=='undefined'){ init(); }
else { setStatus('引擎加载失败'); window.__beautyReady=false; }
</script>
</body>
</html>`;
