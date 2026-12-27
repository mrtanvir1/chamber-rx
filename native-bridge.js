/* native-bridge.js — শুধু APK (Capacitor) এর ভেতরে চালু হয়। ব্রাউজার/PWA তে কিছুই করে না।
   APK এর WebView এ ফাইল ডাউনলোড, প্রিন্ট ও window.open কাজ করে না; তাই এগুলো ফোনের
   "শেয়ার/সেভ" মেনুতে পাঠানো হয় (Google Drive, Files, WhatsApp, প্রিন্টার অ্যাপ ইত্যাদি)। */
(function(){
  var C=window.Capacitor;
  if(!C||!(C.isNativePlatform&&C.isNativePlatform()))return;
  window.__NATIVE_APK=true;
  var P=C.Plugins||{};
  function plug(n){return P[n]||null}
  /* হার্ডওয়্যার ব্যাক বাটন: অ্যাপের নিজস্ব ব্যাক লজিক চালায় (ধাপে ধাপে ফেরা, হোমে বের হওয়ার জিজ্ঞাসা) */
  try{var AP=plug('App');if(AP&&AP.addListener)AP.addListener('backButton',function(){if(window.__appBack)window.__appBack()})}catch(e){}
  function toast(m){try{window.toast&&window.toast(m)}catch(e){}}
  function b64FromBlob(blob){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result).split(',')[1]||'')};r.onerror=rej;r.readAsDataURL(blob)})}
  function safeName(n){return String(n||'file').replace(/[^\w.\-]+/g,'_')||'file'}
  async function shareBlobs(items,title){
    var FS=plug('Filesystem'),SH=plug('Share');
    if(!FS||!SH)throw new Error('plugin-missing');
    var uris=[];
    for(var i=0;i<items.length;i++){
      var it=items[i],name=safeName(it.name),data=await b64FromBlob(it.blob);
      var w=await FS.writeFile({path:name,data:data,directory:'CACHE'});
      uris.push(w.uri);
    }
    await SH.share({title:title||items[0].name,dialogTitle:'সেভ / শেয়ার করুন',files:uris});
  }
  async function blobFromUrl(u){var r=await fetch(u);return await r.blob()}
  function mimeOf(name,blob){
    if(blob&&blob.type)return blob.type;
    return /\.pdf$/i.test(name)?'application/pdf':/\.jpe?g$/i.test(name)?'image/jpeg':/\.png$/i.test(name)?'image/png':/\.json$/i.test(name)?'application/json':/\.csv$/i.test(name)?'text/csv':'application/octet-stream';
  }
  /* সরাসরি ফোনের Download/ChamberRx ফোল্ডারে সেভ (নেটিভ প্লাগিন); না পারলে false */
  async function saveDownload(name,blob){
    if(!C.nativePromise)return false;
    try{
      var data=await b64FromBlob(blob);
      var r=await C.nativePromise('ChamberNative','saveToDownloads',{name:safeName(name),mime:mimeOf(name,blob),data:data});
      toast('ডাউনলোড হয়েছে: '+(r&&r.path||'Download/ChamberRx'));
      return true;
    }catch(e){return false}
  }
  /* সরাসরি Android প্রিন্ট ডায়ালগ (প্রিন্টার বাছাই); না পারলে false */
  async function printNative(name,blob){
    if(!C.nativePromise)return false;
    try{
      var data=await b64FromBlob(blob);
      await C.nativePromise('ChamberNative','printPdf',{name:name,data:data});
      return true;
    }catch(e){return false}
  }

  /* ১) <a download href="blob:..."> ক্লিক → সরাসরি Download ফোল্ডারে সেভ */
  var origClick=HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click=function(){
    var a=this;
    if(a.hasAttribute('download')&&/^blob:/.test(a.href)){
      var name=a.getAttribute('download')||'file';
      blobFromUrl(a.href).then(async function(b){
        if(await saveDownload(name,b))return;
        await shareBlobs([{name:name,blob:b}],name);
      }).catch(function(e){if(e&&/cancel/i.test(String(e.message||e)))return;toast('সেভ করা যায়নি')});
      return;
    }
    return origClick.apply(a,arguments);
  };

  /* ২) navigator.share / canShare (PDF "ফোনে সেভ / শেয়ার করুন" বাটন) */
  try{
    Object.defineProperty(navigator,'canShare',{configurable:true,value:function(){return true}});
    Object.defineProperty(navigator,'share',{configurable:true,value:async function(d){
      d=d||{};
      if(d.files&&d.files.length)return shareBlobs(d.files.map(function(f){return{name:f.name,blob:f}}),d.title);
      var SH=plug('Share');if(SH)return SH.share({title:d.title,text:d.text,url:d.url});
    }});
  }catch(e){}

  /* ৩) window.open(blob/pdf) → শেয়ার মেনু */
  var origOpen=window.open;
  window.open=function(u){
    if(u&&/^blob:/.test(u)){
      var nm=(window._pdf&&window._pdf.name)||'file.pdf';
      blobFromUrl(u).then(function(b){return shareBlobs([{name:nm,blob:b}],nm)}).catch(function(){toast('খোলা যায়নি')});
      return {closed:false};
    }
    return origOpen.apply(window,arguments);
  };

  /* ৪) window.print() → #printArea থেকে PDF বানিয়ে শেয়ার মেনুতে (সেখান থেকে প্রিন্ট/সেভ) */
  window.print=async function(){
    try{
      var area=document.getElementById('printArea'),st=(document.getElementById('pageStyle')||{}).textContent||'';
      var html=area?area.innerHTML:'';if(!html){toast('প্রিন্টের কিছু নেই');return}
      var m=st.match(/size:\s*(\d+)mm/),a4=!m,mm=m?+m[1]:0;
      toast('PDF তৈরি হচ্ছে…');
      var wPx=a4?794:(mm===58?210:302),sc=a4?2:3;
      var c=await renderToCanvas(html,wPx,sc),pages=[];
      if(a4){
        var W=595.28,H=841.89,pagePx=Math.floor(c.width*H/W);
        for(var y=0;y<c.height;y+=pagePx){
          var hh=Math.min(pagePx,c.height-y),s=document.createElement('canvas');s.width=c.width;s.height=hh;
          var g=s.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,s.width,hh);g.drawImage(c,0,y,c.width,hh,0,0,c.width,hh);
          pages.push({w:W,h:H,ih:hh*W/c.width,px:c.width,py:hh,jpg:jpgBytes(s)});
        }
      }else{
        var Wd=(mm===58?58:80)*2.8346,Hh=c.height*Wd/c.width;
        pages=[{w:Wd,h:Hh,ih:Hh,px:c.width,py:c.height,jpg:jpgBytes(c)}];
      }
      var blob=buildPDF(pages),pn='Print_'+Date.now()+'.pdf';
      if(await printNative(pn,blob))return;
      await shareBlobs([{name:pn,blob:blob}],'প্রিন্ট / সেভ');
    }catch(e){if(e&&/cancel/i.test(String(e.message||e)))return;toast('প্রিন্ট PDF তৈরি করা যায়নি')}
  };

  /* ৫) "ছবি হিসেবে সেভ করুন" বাটন → JPG ফাইল সরাসরি Download ফোল্ডারে */
  document.addEventListener('click',async function(ev){
    var t=ev.target&&ev.target.closest&&ev.target.closest('[data-act=pdfimg]');
    if(!t)return;
    var p=window._pdf;if(!p||!p.imgs||!p.imgs.length)return;
    ev.stopPropagation();ev.preventDefault();
    try{
      var base=String(p.name||'Rx').replace(/\.pdf$/i,'');
      for(var i=0;i<p.imgs.length;i++){
        var b=await blobFromUrl(p.imgs[i]),nm=base+(p.imgs.length>1?'_'+(i+1):'')+'.jpg';
        if(!(await saveDownload(nm,b)))await shareBlobs([{name:nm,blob:b}],nm);
      }
    }catch(e){toast('ছবি সেভ করা যায়নি')}
  },true);
  try{
    new MutationObserver(function(){
      var b=document.querySelector('[data-act=pdfimg]');
      if(b&&!b.__n){b.__n=1;b.textContent='ছবি (JPG) হিসেবে ডাউনলোড করুন'}
      var o=document.querySelector('[data-act=pdfopen]');
      if(o&&!o.__n){o.__n=1;o.textContent='অন্য অ্যাপে খুলুন / শেয়ার'}
    }).observe(document.documentElement,{childList:true,subtree:true});
  }catch(e){}
})();
