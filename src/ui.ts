namespace Rauchmelder {
  export function el<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text?:string):HTMLElementTagNameMap[K]{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=text;return x;}
  export function button(text:string,action:()=>void,cls='',disabled=false){const b=el('button',cls,text);b.type='button';b.disabled=disabled;b.addEventListener('click',action);return b;}
  export function detector(){ // Original generic vector, no manufacturer mark or external asset.
    const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 150 84');svg.setAttribute('aria-hidden','true');
    const rect=(x:number,y:number,w:number,h:number,r:number,fill:string,stroke='none')=>{const n=document.createElementNS(ns,'rect');for(const [k,v] of Object.entries({x,y,width:w,height:h,rx:r,fill,stroke}))n.setAttribute(k,String(v));svg.append(n);};
    rect(13,8,124,62,19,'#929da4','#687680');rect(10,13,130,64,19,'#e6e8e9','#aab4bc');rect(18,20,114,48,15,'#67747d');
    for(let y=25;y<=63;y+=4)for(let x=24;x<=126;x+=4){if(x>42&&x<108&&y>30&&y<59)continue;const dot=document.createElementNS(ns,'circle');dot.setAttribute('cx',String(x));dot.setAttribute('cy',String(y));dot.setAttribute('r','0.85');dot.setAttribute('fill','#c7ced2');svg.append(dot);}
    rect(41,28,68,32,9,'#e3e7e8','#9da9af');return svg;
  }
  export function house(c: Config) {
    const area = el('div');
    const stage = el('div', 'house');
    area.append(stage);
    const showHint = (text: string) => {
      stage.classList.add('house-empty');
      area.append(el('p', 'muted house-hint', text));
    };
    if (c.house_image) {
      const img = el('img', 'house-image');
      img.alt = 'Hausübersicht';
      img.referrerPolicy = 'no-referrer';
      img.src = c.house_image;
      img.addEventListener('load', () => {
        if (img.naturalWidth && img.naturalHeight) stage.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight;
      });
      img.addEventListener('error', () => {
        img.remove();
        showHint('Hausbild nicht verfügbar');
      });
      stage.append(img);
    } else {
      showHint('Lokales Hausbild im Karteneditor auswählen');
    }
    return { area, stage };
  }
  export function stateText(s:Status){return info[s].label;}
  export function colored(node:HTMLElement,s:Status){node.style.setProperty('--status',info[s].color);node.dataset.status=s;return node;}
  export function more(node:HTMLElement,id:string|undefined){if(!id)return;node.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:id},bubbles:true,composed:true}));}
}
