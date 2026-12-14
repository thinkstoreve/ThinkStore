(function(){
  'use strict';
  // V13.85 · 6 slides · restored Borgoña Pro slide · stable transitions
  let current=0,timer=null,root=null,slides=[],dots=[],counter=null,title=null;
  let heroVisible=true,heroHovered=false;
  const delay=5600;
  function syncMedia(resetActive=false){
    slides.forEach((slide,i)=>{
      const v=slide.querySelector('video'); if(!v)return;
      if(i===current&&heroVisible&&!document.hidden){
        if(resetActive){try{v.currentTime=0}catch(_){ }}
        const p=v.play(); if(p&&p.catch)p.catch(()=>{});
      }
      else { v.pause(); }
    });
  }
  function activate(i){
    if(!slides.length)return;
    current=(Number(i)+slides.length)%slides.length;
    slides.forEach((el,n)=>el.classList.toggle('is-active',n===current));
    dots.forEach((el,n)=>el.classList.toggle('is-active',n===current));
    if(counter)counter.textContent=String(current+1).padStart(2,'0');
    if(title)title.textContent=slides[current].dataset.label||'';
    syncMedia(true);
  }
  function restart(){
    clearInterval(timer);timer=null;
    if(heroVisible&&!document.hidden&&!heroHovered)timer=setInterval(()=>activate(current+1),delay);
  }
  window.ts79HeroGo=i=>{activate(i);restart()};
  window.ts79HeroPrev=()=>{activate(current-1);restart()};
  window.ts79HeroNext=()=>{activate(current+1);restart()};
  document.addEventListener('DOMContentLoaded',()=>{
    root=document.querySelector('.ts79-hero');if(!root)return;
    slides=[...root.querySelectorAll('[data-ts79-slide]')];
    dots=[...root.querySelectorAll('.ts79-dot')];
    counter=root.querySelector('[data-ts79-current]');
    title=root.querySelector('[data-ts79-title]');
    activate(0);restart();
    root.addEventListener('mouseenter',()=>{heroHovered=true;restart()});
    root.addEventListener('mouseleave',()=>{heroHovered=false;restart()});
    document.addEventListener('visibilitychange',()=>{syncMedia();restart()});
    if('IntersectionObserver' in window){
      const observer=new IntersectionObserver(entries=>{
        const visible=!!entries[0]?.isIntersecting&&entries[0].intersectionRatio>=.12;
        if(visible===heroVisible)return;
        heroVisible=visible;syncMedia();restart();
      },{threshold:[0,.12]});
      observer.observe(root);
    }
    let sx=0;
    root.addEventListener('touchstart',e=>{if(e.touches[0])sx=e.touches[0].clientX},{passive:true});
    root.addEventListener('touchend',e=>{if(!e.changedTouches[0])return;const dx=e.changedTouches[0].clientX-sx;if(Math.abs(dx)>44){dx<0?window.ts79HeroNext():window.ts79HeroPrev()}},{passive:true});
  });
})();
