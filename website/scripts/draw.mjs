// The first entry of the day, on the end of the dock: a computer and a handheld with the same notebook. Run
// “node scripts/draw.mjs” to repaint the four drawings in src/assets/art and the color of their sky in
// src/data/sky.json. It needs only Node. Look at both themes after a change, on a phone and on a wide
// screen, and run the tests.
import { writeFileSync } from 'node:fs'

const write = (name, data) => writeFileSync(new URL('../src/'+name, import.meta.url), data)

// Starship Dawn and Day. Mix the two original swatches in sRGB.
const ink='#11181a', night='#172023', slate='#1e282b', iron='#2b383b', pine='#486356',
  moss='#536961', sage='#8ea399', mint='#80c1b2', teal='#166c60', spruce='#50645e',
  blue='#8fb4df', marine='#316397', plum='#984277', wine='#a43c5b', rose='#e7a0af',
  coral='#fb948e', rust='#a4420a', orange='#f39c5d', amber='#ffab73',
  gold='#e6bf7c', oat='#e2dac1', cream='#fff1d8', paper='#fff8e9'
const mix=(a,b,t=.5)=>'#'+[1,3,5].map(i=>Math.round(
  parseInt(a.slice(i,i+2),16)*(1-t)+parseInt(b.slice(i,i+2),16)*t).toString(16).padStart(2,'0')).join('')
const skies={dawn:mix(night,plum,.26),day:paper}
const peach=mix(cream,amber,.52), butter=mix(cream,amber,.24), ember=mix(orange,rust,.42),
  brown=mix(ink,rust,.44), bark=mix(ink,rust,.24), bronze=mix(iron,rust,.64)

let svg, day, phone, seed
const tone=(a,b)=>day?b:a
const rnd=(a=0,b=1)=>a+(b-a)*((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
const n=x=>Math.round(x*10)/10
const add=s=>{svg+=s+'\n'}
const group=(name='',transform='')=>add('<g'+(name?' id="'+name+'"':'')+(transform?' transform="'+transform+'"':'')+'>')
const at=(x,y,k=1,name='')=>group(name,`translate(${x} ${y}) scale(${k})`)
const end=()=>add('</g>')
const path=(c,d)=>add(`<path fill="${c}" d="${d.replace(/-?\d+\.\d{3,}/g,v=>n(+v)).replaceAll(' -','-')}"/>`)
// Relative steps keep the many small shapes on the two screens compact.
function poly(a){
  const pts=a.flat().map(n)
  return 'M'+pts[0]+' '+pts[1]+'l'+pts.slice(2).map((v,i)=>n(v-pts[i])).join(' ')+'Z'
}
const p=(c,a)=>path(c,typeof a==='string'?'M'+a+'Z':poly(a))
const box=(c,x,y,w,h)=>p(c,`${x} ${y}h${w}v${h}h${-w}`)
const oval=(c,x,y,rx,ry=rx)=>add(`<ellipse fill="${c}" cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}"/>`)

// All the headlands and the road of light are measured from the horizon under the sun.
const horizon=()=>phone?480:510
const sunrise=()=>phone?535:1358
function air(){
  const sky=tone(skies.dawn,skies.day), high=tone(mix(slate,plum,.39),mix(paper,amber,.14)),
    veil=tone(mix(slate,plum,.56),mix(paper,coral,.22)), dusk=tone(mix(iron,rose,.39),mix(paper,rose,.46)),
    cloud=tone(mix(marine,rose,.64),mix(cream,coral,.57)), glow=tone(mix(wine,rose,.73),mix(cream,amber,.62)),
    blush=tone(mix(coral,rose,.48),peach), rim=tone(mix(coral,amber,.56),butter)
  group('first-light')
  box(sky,-1500,-600,2500,1550)
  p(high,phone?'-610 -285 -368 -222 -137 -237 389 -293 814 -360V220H-610':
    '-1420 201 -1000 235 -567 219 -433 111 -316 -133 -161 -218 315 -315 766 -433V265H-1420')
  p(veil,phone?'-602 -198 -432 -197 -123 -158 118 -180 820 -322V244H-602':
    '-1430 231 -580 221 -383 79 -289 -96 -114 -169 429 -268 747 -296V257H-1430')
  p(dusk,phone?'-600 -175 -158 -132 163 -146 764 -238V205H-600':
    '-429 227 -281 -58 -131 -123 305 -200 773 -217V216H-429')
  p(cloud,'-579 -162 -286 -102 -211 -104 -87 -89 268 -138 814 -172V168H-579')
  p(glow,'-607 -117 -230 -83 -121 -83 21 -70 285 -113 804 -144V120H-607')
  p(blush,'-572 -71 -203 -66 -89 -49 143 -68 313 -86 645 -95V94H-572')
  p(rim,'-342 -55 -105 -26 -217 -63 -40 -37 163 -89 83 -47 383 -85 288 8H-350')
  p(tone(amber,mix(cream,gold,.34)),'-361 -17 -118 -46 -28 -37 72 -48 376 -52 401 12H-386')
  // A few loose, wind-sheared strips over the inlet.
  p(veil,'-330 -115 -40 -212 84 -228 38 -207 158 -218 262 -211 -37 -177 -116 -177Z M188 -268 437 -347 645 -349 827 -367 837 -305 563 -294')
  p(dusk,'-330 -115 -111 -171 72 -182 -135 -146Z M102 -131 252 -194 338 -208 452 -253 715 -272 727 -202 377 -185 308 -162')
  p(cloud,'-121 -260 12 -293 163 -302 12 -283Z M149 -223 400 -278 467 -273 566 -281 402 -259Z M-277 -162 -146 -197 -95 -202')
  p(blush,'-160 -137 -51 -146 33 -136 -35 -136Z M102 -131 253 -193 332 -206 265 -183Z M340 -208 453 -253 571 -261 457 -237Z M-248 -111 -151 -108 -83 -94')
  p(rim,'-148 -68 -68 -70 -11 -61Z M72 -90 196 -109 322 -118 162 -95')
  if(phone){
    p(veil,'-590 -304 -319 -241 -165 -178 -439 -208 -602 -245')
    p(cloud,'-630 -299 -409 -243 -381 -228 -171 -180 -398 -212 -442 -239')
    p(blush,'-620 -197 -389 -174 -244 -133 -464 -167')
  }else{
    p(sky,'-1450 -390H-203L-401 -230 -468 -39 -532 168 -845 245 -1450 230')
    p(high,'-414 82 -340 -67 -227 -174 -52 -214 -194 -154 -269 -107')
    p(veil,'-340 -8 -250 -127 -68 -168 -173 -123')
    p(glow,'-240 -109 -174 -101 -97 -77 -192 -97')
  }
  seed=306
  if(!day)for(let i=0;i<94;i++){
    const x=rnd(-1380,800),y=rnd(-404,-158)
    if(x<-387||y>-.19*x-219||phone&&y< -355)continue
    oval([oat,rose,sage,cream][i%4],x,y,rnd(.8,2))
  }
  if(!day)for(let [x,y,r] of [[-336,-302,1.8],[-235,-357,1.3],[-213,-285,1.1],[-119,-234,1.4],
    [10,-343,2],[55,-358,1.2],[131,-264,1.4],[312,-328,1.7],[399,-348,2.4],[606,-395,1.5]])
    if(!phone||y>=-355)oval(cream,x,y,r)
  oval(tone(cream,mix(orange,rust,.29)),0,day?-7:29,phone?161:143)
  p(tone(amber,mix(cream,amber,.41)),'-332 -40 -103 -50 -53 -45 -208 -35Z M73 -27 231 -48 326 -43 165 -34')
  end()
}

// Compact silhouettes for the distant woods and longer individual boughs on the point.
function treeTypes(){
  seed=934
  add('<defs>')
  for(let type=0;type<6;type++){
    const tall=type>2, count=[8,10,7,15,16,13][type], width=[22,16,25,18,21,15][type]
    let d='M0-102 .72-92 1.2 0H-1.3L-.73-92Z'
    for(let sign of [-1,1]){
      let side=[[0,-100]]
      for(let i=1;i<=count;i++){
        const t=i/count, y=-100+84*t**1.18+rnd(-.9,.9)+(sign===1?1.2:0)
        const w=sign*width*(.08+.92*t)*rnd(.69,1.1)
        if(!tall){side.push([w,y+5*t],[w*rnd(.24,.52),y-.5]);continue}
        const tip=y+Math.abs(w)*rnd(.46,.68)
        if(i<=2){
          const top=[[0,y-6],[w*.81,tip],[0,y]]
          d+=poly(sign>0?top:top.reverse())
          continue
        }
        const b=[[0,y-3],[w*.52,(y+tip)/2-1],[w,tip]]
        for(let j=Math.ceil(t*4);j>0;j--){
          const r=(j-.61)/Math.ceil(t*4),fall=y+(tip-y)*r
          b.push([w*r,fall+2.4],[w*(r+.09),fall+rnd(3.4,6)])
        }
        b.push([0,y+2.7])
        d+=poly(sign>0?b:b.reverse())
      }
      if(!tall){side.push([0,-11]);d+=poly(sign>0?side:side.reverse())}
    }
    add(`<path id="fir${type}" d="${d}"/>`)
  }
  add('</defs>')
}

function fir(c,x,y,h,i){
  const k=Math.round(h*10)/1000, w=Math.round(k*rnd(.87,1.1)*1000)/1000
  add(`<use xlink:href="#fir${i}" fill="${c}" transform="translate(${n(x)} ${n(y)}) scale(${w} ${k})"/>`)
}

function woods(c,line){
  for(let i=1;i<line.length;i++){
    const [a,b,h]=line[i-1], [u,v,k]=line[i]
    for(let x=a;x<u;){
      const t=(x-a)/(u-a),size=(h+(k-h)*t)*rnd(.47,1.14)
      fir(c,x,b+(v-b)*t+.14*size,size,Math.floor(rnd(0,3)))
      x+=size*rnd(.18,.36)
    }
  }
}
const granite=mix(slate,marine,.29)
function hills(){
  const far=tone(mix(marine,rose,.58),mix(sage,rose,.55)), pass=tone(mix(marine,rose,.38),mix(mint,sage,.54)),
    ridge=tone(mix(iron,blue,.31),mix(teal,oat,.44)), mist=tone(mix(blue,rose,.59),mix(oat,mint,.34)),
    woodshed=tone(mix(slate,blue,.19),mix(teal,mint,.24))
  group('the-narrows')
  p(far,'-642 -158 -501 -121 -442 -103 -366 -129 -331 -106 -293 -98 -186 -31 -159 -27 -101 1H-642Z M103 0 201 -44 250 -53 337 -100 360 -99 468 -162 544 -140 702 -233 840 -194V68H103')
  p(tone(mix(rose,coral,.43),peach),'108 0 201 -44 250 -53 337 -100 360 -99 334 -90 306 -66 302 -72 253 -46 210 -42Z M360 -99 468 -162 490 -155 462 -151 434 -123 437 -132 412 -119 416 -125Z M-366 -129 -331 -106 -293 -98 -186 -31 -301 -91 -339 -98')
  p(pass,'-620 -93 -488 -48 -391 -75 -298 -62 -231 -26 -204 -26 -130 2H-620Z M149 3 219 -20 270 -15 403 -75 451 -84 548 -139 584 -138 839 -203V52H149')
  p(mist,'-618 -51 -464 -56 -289 -35 -390 -41Z M-307 -19 -185 -15 -158 -10Z M194 -10 403 -43 464 -44 364 -27Z M427 -80 567 -101 714 -134 622 -102')
  p(ridge,'-613 -68 -397 -38 -324 -22 -243 -14 -195 1H-613Z M221 1 349 -32 421 -41 484 -79 563 -100 714 -198 838 -202V51H221')
  seed=178
  if(phone)woods(woodshed,[[-600,-24,83],[-396,-3,56],[-330,-8,34],[-220,11,9]])
  p(woodshed,'-620 -29 -393 -6 -330 -10 -211 12 -444 25H-620')
  woods(woodshed,[[306,4,16],[437,-35,40],[495,-51,54],[582,-86,67],[832,-137,134]])
  p(woodshed,'300 5 437 -37 493 -55 583 -90 832 -142V80H300')
  end()
}

function sea(){
  group('water')
  const still=tone(mix(blue,rose,.60),mix(mint,cream,.56)),bluegrey=tone(mix(marine,rose,.4),mint),
    bay=tone(mix(marine,rose,.18),mix(mint,teal,.22)), trough=tone(mix(slate,marine,.56),mix(mint,teal,.53)),
    deep=tone(mix(night,marine,.29),mix(teal,marine,.22)),white=tone(cream,paper)
  box(bay,-1500,0,2460,905)
  p(still,'-760 0H871V78L480 59 388 44 64 53 -82 33 -345 70 -752 38')
  p(bluegrey,'-692 16 -398 49 -123 27 -43 44 166 41 361 15 565 48 810 19V126L332 83 109 99 -43 67 -273 108 -633 90')
  p(bay,'-686 46 -501 45 -358 77 -302 66 -167 70 -36 97 114 80 247 87 329 65 587 86 810 72V145H-687')
  p(trough,'-1477 108 -379 68 -214 116 -57 135 97 118 335 99 566 136 818 112V701H-1477')
  p(deep,'-1479 110 -541 181 -327 144 -128 180 79 178 316 137 492 167 808 138V621H-1479')
  p(bay,'-1021 188 -577 152 -270 139 -352 153 -191 172 -340 166 -496 185 -642 170Z M-175 197 -69 169 193 153 40 177 58 184 -102 178Z M126 158 328 133 415 142 283 150')
  p(trough,'-1164 251 -934 205 -648 202 -728 216 -341 183 -523 229 -683 251 -952 230Z M-665 293 -474 235 -282 219 -227 235 -78 198 93 231 -143 219 -360 263 -507 255')
  // Long ripples in the shelter of the headlands.
  seed=752
  for(let i=0;i<92;i++){
    const y=rnd(6,318), x=rnd(-1050,810), w=rnd(31,164)+y*.33
    if(Math.abs(x)<95||y<130&&x<-381)continue
    const c=y<76?[still,bluegrey,bay][i%3]:y<172?[bluegrey,trough,bay][i%3]:[bay,deep,trough][i%3]
    p(c,[x-w*.53,y,x-w*.12,y-rnd(.7,2+y*.019),x+w*.5,y-rnd(0,y*.045),x+w*.06,y+rnd(.8,y*.018)])
  }
  seed=38
  function glint(c,x,y,w,h){
    p(c,[x-w/2,y,x+w*rnd(-.32,.2),y-h,x+w/2,y-h*rnd(-.2,.6),x+w*rnd(-.28,.35),y+h*rnd(.3,.9)])
  }
  for(let i=0;i<(phone?23:19);i++){
    const t=i/20, y=4+i*4+.47*i*i, mid=rnd(-12,12)+t*rnd(-43,43), h=rnd(1.9,3.8)+t*2
    const w=rnd(139,232)*(1-.64*t)
    glint(i%5===3?peach:white,mid,y,w,h)
    for(let side of [-1,1]){
      let x=w/2+rnd(6,20)
      for(let j=0;j<2;j++){
        let len=rnd(54,158)*(1-.44*t)
        const c=j?tone(coral,peach):[amber,peach,gold,white][Math.floor(rnd(0,4))]
        if(rnd()>.13+.18*t)glint(c,mid+side*(x+len/2),y+rnd(-1,1)*(3+11*t),len,h*rnd(.57,1.1))
        x+=len+rnd(9,28)
      }
    }
  }
  end()
}

function ship(){
  // Same three landing shoes, divided windscreen and two service ports as the quay.
  at(245,56,.68,'on-the-pad')
  p(ink,'-18 -39H18L14 -27 19 -14H-19L-14 -27')
  p(granite,'-14 -27H-7L-10 -14H-19')
  for(const s of [-1,1]){
    group('',`scale(${s} 1)`)
    p(ink,'22 -77 49 -7 43 -4 19 -63Z M13 -43 44 -19V-14L16 -33Z M41 -8H51L56 0H35')
    p(tone(iron,moss),'20 -102 39 -61 44 -29 19 -48')
    p(s<0?oat:mint,'24 -94 39 -61 44 -29 37 -35 31 -58')
    box(amber,42,-8,8,2)
    end()
  }
  p(ink,'0 -255 10 -238 21 -213 28 -187 31 -158V-89L26 -53 18 -36H-18L-26 -53 -31 -90V-158L-27 -188 -20 -215 -9 -240')
  p(tone(mix(mint,marine),teal),'0 -255 13 -216 21 -174 21 -105 17 -61 11 -39H-17L-26 -53 -31 -90V-158L-27 -188 -20 -215 -9 -240')
  p(tone(oat,paper),'0 -255 -1 -213 2 -167V-98L-2 -67 -11 -44 -23 -51 -29 -94V-165L-23 -194 -9 -237')
  p(amber,'-31 -108V-158L-27 -188 -20 -215 -9 -240 -19 -207 -25 -171 -26 -116')
  p(ink,'-18 -217 0 -222 15 -219 1 -219Z M-31 -117H31V-114H-31Z M-31 -102H31V-99H-31Z M-26 -53H26L18 -36H-18')
  box(orange,-30,-113,32,10)
  p(moss,'-26 -53H8L5 -41H-20')
  p(ink,'-12 -80 -6 -66 -7 -6H-14L-16 -53Z M-17 -7H-5L-2 0H-20')
  p(sage,'-12 -80 -12 -30 -14 -6 -18 -54')
  p(ink,'-27 -184 -21 -198H3L12 -183V-165H-24L-29 -170')
  p(orange,'-24 -183 -19 -194H-5V-170H-26Z M-2 -194H1L8 -182V-170H-2')
  p(cream,'-24 -183 -19 -194H-6L-26 -174')
  for(let x of [-22,-9]){box(iron,x,-148,8,11);box(mint,x+2,-146,4,6)}
  box(slate,11,-90,4,24)
  end()
}

function house(){
  at(409,90,.71,'cabin')
  // Pier, ladder, crossed braces and the porch rail.
  for(let x=-146;x<88;x+=45){box(ink,x,0,8,56);box(ember,x,4,2,47)}
  p(brown,'-142 25 -116 1H-108L-142 34Z M-103 28 -128 1H-120L-103 19Z M-97 31 -70 0H-63L-97 39')
  for(let x=-144;x<=-65;x+=20)box(ink,x,-32,4,34)
  for(let y of [-33,-19])box(ink,-146,y,89,4)
  box(sage,-146,-33,85,1)
  p(ink,'-154 -4H80L129 -13V1L51 10H-154')
  p(ember,'-154 -5H70V0H-154')
  p(peach,'-123 -5 -93 -15H52L59 -5')
  box(ink,-134,1,4,53);box(ink,-116,1,4,53)
  for(let y=10;y<50;y+=10)box(brown,-134,y,22,3)
  box(ink,62,-165,15,41);box(ink,58,-167,23,6);box(sage,58,-168,23,2)
  p(bark,'47 -98 116 -79V-16L54 -4')
  p(ink,'55 -82 116 -79V-62L55 -71')
  for(let x=65;x<114;x+=10)box(ink,x,-72,1,52)
  p(bronze,'-60 -4V-84L-3 -145 55 -83V-4')
  p(ink,'-54 -7V-81L-3 -136 49 -81V-7')
  p(orange,'-49 -11V-80L-3 -129 44 -80V-11')
  p(butter,'-48 -11V-65L-12 -93 43 -60V-11')
  p(cream,'-47 -11V-56L-4 -75 37 -11')
  box(brown,-6,-129,6,50);box(bark,-53,-84,100,6)
  box(bark,-2,-80,2,19);p(ink,'-3 -65 3 -65 13 -56H-13')
  box(brown,-47,-30,83,4);box(slate,-20,-52,35,22);box(moss,-17,-49,29,15)
  box(brown,-34,-27,5,18);box(brown,23,-27,5,18)
  box(ink,-6,-33,5,7);box(ink,-14,-30,19,2)
  box(iron,-18,-50,31,14);box(mint,-15,-47,13,2);box(mint,-15,-43,6,2)
  box(ink,-41,-37,9,8);box(teal,-40,-36,7,6)
  box(teal,25,-39,11,9)
  p(pine,'30 -37 24 -41 21 -51 29 -46 32 -42 35 -54 43 -59 40 -47 34 -43 35 -37')
  box(ink,12,-25,10,14);box(amber,14,-23,2,4)
  p(ink,'-74 -79 -3 -155 75 -136 134 -79V-68L55 -73 -3 -139 -74 -66')
  p(tone(granite,moss),'0 -151 75 -135 133 -79 67 -85')
  for(let x=13;x<71;x+=15)p(ink,[x,-149+x*.22,x+2,-149+x*.22,x+63,-85+x*.09,x+61,-85+x*.09])
  p(oat,'-74 -81 -3 -157 75 -136 79 -132 -3 -152 -74 -77')
  p(amber,'-62 -79 -3 -142 52 -80 -3 -137')
  end()
}

// The last ridge divides into a wooded point and two rock shelves.
// The sun can still reach the upper edges of the granite.
function westernBluff(far,firs,shade,stone,face,rim){
  group('western-bluff','translate(-1358 -510)')
  const air=tone(mix(night,plum,.32),mix(paper,amber,.11))
  p(air,'791 679 923 584 956 441 1019 369 1104 313 1286 277 1096 361 1043 424 1052 537')
  p(air,'886 438 972 393 1059 376 981 407Z M712 622 904 590 949 577 1030 521 925 608 846 617')
  p(tone(mix(night,plum,.34),mix(paper,amber,.13)),'776 664 940 572 1009 411 1071 387 1049 559 934 616')
  p(tone(mix(iron,plum,.43),mix(paper,rose,.41)),'964 566 1004 426 1102 354 1210 329 1119 368 1079 412')
  p(tone(mix(iron,rose,.42),mix(cream,coral,.49)),'943 615 993 494 1082 396 1234 360 1118 405 1036 498')
  p(tone(mix(blue,rose,.5),peach),'1086 398 1199 367 1143 389Z M1100 353 1196 332 1134 354')
  p(tone(mix(marine,rose,.56),mix(sage,rose,.54)),'950 601 1060 411 1113 427 1192 486 1260 510H1101')
  p(tone(rose,peach),'1057 411 1113 427 1192 486 1162 472 1129 443 1133 453 1100 430')
  const haze=tone(mix(iron,plum,.33),mix(paper,coral,.23))
  p(haze,'756 718 848 689 872 673 947 637 983 529 1004 574 956 713 923 717 918 705 859 715')
  p(air,'695 711 856 682 913 684 824 694Z M812 701 957 654 901 683')
  p(far,'942 637 991 480 1071 436 1136 482 1224 513 1138 519 1100 582')
  p(tone(mix(blue,rose,.28),mix(mint,oat,.53)),'1068 487 1152 494 1248 508 1177 506')
  seed=83
  woods(far,[[1017,477,82],[1087,478,71],[1144,514,59],[1205,547,17]])
  p(far,'932 708 995 484 1087 472 1144 508 1209 545 1098 589 994 697')
  woods(firs,[[961,626,61],[991,553,133],[1070,515,64],[1155,557,71],[1188,564,21]])
  p(firs,'887 753 945 688 964 604 1017 517 1077 505 1155 545 1188 563 1126 584 1098 624 1019 713')
  for(let [x,y,h]of [[971,637,132],[992,612,204],[1017,588,269],[1053,571,199],[1077,568,91],[1091,559,142],[1116,550,113],[1137,572,141],[1153,576,64],[1170,579,90]])
    fir(firs,x,y,h,Math.floor(rnd(3,6)))
  p(shade,'663 814 816 768 915 723 960 660 1001 577 1058 545 1108 536 1168 572 1052 683 988 738 854 783')
  for(let [x,y,h] of [[863,762,49],[899,749,31],[924,740,30],[944,709,70],[957,688,96],[969,655,149],[1008,631,186],[1034,607,91],[1052,596,147],[1082,603,104],[1107,572,65]])
    fir(shade,x,y,h,4)
  // Small firs step down the exposed shoulder between the two stands.
  for(let [x,y,h] of [[916,741,32],[932,718,35],[940,705,65],[949,677,102],[965,615,58]])
    fir(firs,x,y,h,5)
  p(shade,'898 748 932 707 957 648 981 595 970 669 942 711')
  fir(shade,949,719,82,3)
  fir(shade,940,723,47,4)
  fir(shade,969,681,97,3)
  p(stone,'813 776 942 726 995 647 1047 597 1085 588 1136 563 1182 584 1142 603 1104 640 1116 674 1044 704 1015 730 939 738')
  p(face,'917 739 970 690 988 672 995 647 1047 597 1085 588 1050 615 1045 651 1023 632 1008 672Z M1049 680 1082 615 1107 607 1136 563 1170 577 1138 580 1126 600 1142 603 1104 640 1086 646')
  p(shade,'981 714 1074 654 1111 641 1168 664 1137 675 1042 699 1013 724 869 762')
  p(stone,'1051 678 1111 641 1168 664 1116 659 1098 670 1135 674 1074 683')
  p(face,'1086 662 1111 641 1149 658 1117 650Z M1001 727 1043 694 1107 692 1085 706 1038 704')
  p(rim,'1111 641 1152 657 1116 646Z M1047 597 1085 588 1054 600 1046 612Z M1136 563 1174 580 1138 568 1127 579')
  p(shade,'1130 563 1177 548 1202 562 1241 571 1171 573 1196 583 1169 581Z M1022 637 1053 612 1080 602 1066 610 1057 638 1048 628')
  p(stone,'1177 549 1190 554 1188 559 1217 567 1180 564 1154 572')
  p(face,'1164 558 1177 549 1192 554 1177 553Z M1192 565 1203 562 1236 570 1219 568')
  p(rim,'1177 549 1195 554 1178 551 1172 554')
  p(firs,'1100 604 1156 580 1226 580 1164 586Z M1161 583 1183 574 1245 576 1215 581')
  p(firs,'996 734 1086 698 1161 686 1096 706 1145 712 1035 722Z M1064 678 1153 660 1190 667 1136 667')
  p(far,'1140 602 1191 594 1215 598 1174 598Z M1156 582 1215 576 1258 578 1197 580Z M1027 712 1109 690 1186 689 1107 696Z M1071 658 1107 663 1160 660 1102 669Z M792 789 881 756 962 750 868 770')
  end()
}

function shores(){
  const far=tone(mix(iron,blue,.23),mix(teal,mint,.14)), firs=tone(mix(slate,marine,.31),mix(teal,night,.24)),
    shade=tone(mix(ink,marine,.17),mix(teal,ink,.63)), stone=tone(granite,mix(spruce,marine,.32)),
    face=tone(mix(moss,blue,.29),mix(sage,gold,.41)), rim=tone(mix(amber,moss,.38),gold)
  group('western-point')
  seed=632
  if(phone){
    woods(firs,[[-600,-48,178],[-471,10,94],[-368,19,62],[-301,39,76],[-218,48,22]])
    p(firs,'-600 -52 -461 2 -372 13 -269 35 -217 49 -279 66 -585 105')
    for(let [x,y,h] of [[-542,78,297],[-496,34,185],[-450,69,214],[-425,69,148],[-397,79,187],[-355,71,134],[-328,72,163],[-289,62,121],[-268,70,76],[-245,72,61]])
      fir(shade,x,y,h,Math.floor(rnd(3,6)))
    p(shade,'-621 -6 -519 4 -463 28 -420 25 -373 61 -300 47 -212 73 -306 91 -406 85 -599 128')
    p(firs,'-439 95 -333 52 -277 29 -220 48 -180 47 -152 66 -238 78 -331 98')
    p(shade,'-341 70 -261 39 -232 59 -203 52 -177 58 -136 67 -246 79')
    p(stone,'-278 68 -226 41 -177 62 -157 57 -124 68 -197 72')
    p(face,'-226 41 -193 55 -205 57 -178 61 -202 64Z M-173 65 -157 57 -124 68 -157 62')
    p(far,'-286 83 -219 73 -121 73 -192 80 -166 83 -203 86')
    p(rim,'-232 43 -225 40 -197 53 -225 44Z M-164 60 -157 57 -146 61 -158 59')
  }else{
    // Low mist over the western shore. Keep it below the last line of copy.
    const sky=tone(skies.dawn,skies.day)
    p(sky,'-1450 -220H-331L-326 -117 -294 -52 -351 164 -436 220 -734 272 -1406 278')
    p(tone(mix(night,plum,.30),mix(paper,amber,.13)),
      '-1440 207 -1202 230 -918 228 -686 214 -513 209 -381 151 -315 -11 -298 145 -529 254 -943 288 -1412 259')
    p(tone(mix(marine,plum,.39),mix(sage,rose,.5)),
      '-1430 217 -1098 258 -800 238 -637 240 -427 207 -329 105 -341 210 -737 272 -1051 285 -1450 273')
    p(far,'-1420 233 -1041 263 -748 248 -540 224 -416 207 -318 82 -223 43 -173 55 -269 101 -352 214 -534 249 -864 282 -1450 289')
    p(firs,'-1450 252 -1014 292 -767 273 -546 246 -424 209 -358 130 -299 49 -222 60 -336 144 -365 203 -577 287 -1081 330 -1450 304')
    p(shade,'-1430 333 -1287 321 -1098 323 -941 304 -884 323 -769 298 -680 311 -788 331 -1051 354 -1264 372 -1430 354')
    p(firs,'-1440 271 -1119 287 -1003 285 -796 280 -701 267 -636 272 -749 303 -981 331 -1440 316')
    woods(firs,[[-1400,261,31],[-1220,286,51],[-1141,293,49],[-1034,297,66],[-767,282,78],[-725,275,23],[-665,264,18],[-555,257,52],[-466,228,26]])
    woods(shade,[[-1410,289,67],[-1189,326,75],[-1025,320,59],[-850,328,84],[-715,302,41]])
    p(shade,'-1460 267 -1189 315 -1034 312 -847 319 -721 293 -660 309 -818 330 -1004 326 -1298 368 -1450 338')
    for(const [x,y,h] of [[-1347,299,42],[-1303,316,58],[-1064,321,98],[-1024,321,77],[-841,335,110],[-781,316,102],[-758,318,63],[-723,311,76],[-704,312,49]])
      fir(shade,x,y,h,Math.floor(rnd(3,6)))
    p(stone,'-1218 338 -1051 311 -969 339 -1080 325Z M-858 332 -778 300 -737 306 -708 286 -648 309 -715 312 -732 325')
    p(face,'-809 321 -779 301 -738 307 -707 286 -663 303 -706 293 -738 314 -778 306')
    p(tone(mix(iron,blue,.23),mint),'-1265 356 -984 334 -936 342 -1066 344Z M-1059 367 -961 356 -866 358 -966 363Z M-540 265 -487 260 -409 262 -465 266')
    p(tone(mix(marine,rose,.41),oat),'-963 337 -919 329 -813 328 -862 333Z M-542 277 -481 270 -420 268 -472 275')
    westernBluff(far,firs,shade,stone,face,rim)
  }
  end()

  group('eastern-point')
  seed=679
  woods(firs,[[316,38,19],[382,-1,66],[494,-48,105],[620,-111,123],[826,-191,130]])
  p(firs,'298 44 382 -4 495 -51 622 -115 840 -198V179L683 158 495 122 426 91 382 53')
  p(stone,'351 59 476 12 573 -47 644 -71 842 -100V66L542 94 409 73')
  for(const [x,y,h] of [[463,23,125],[491,-10,172],[514,-30,237],[560,-66,161],[596,-34,284],[667,-50,221],[697,-102,242],[759,-121,182]])
    fir(firs,x,y,h,Math.floor(rnd(3,6)))
  p(shade,'426 114 487 40 585 -22 730 -132 842 -129V164L647 173 554 138')
  for(const [x,y,h] of [[488,73,119],[531,32,203],[557,31,156],[577,2,82],[606,13,256],[637,-31,179],[681,-48,193],[730,-69,253],[763,-71,191]])
    fir(shade,x,y,h,Math.floor(rnd(3,6)))
  p(stone,'418 129 463 104 527 75 560 39 611 16 634 22 716 -26 846 -2V134L734 192 524 149')
  p(face,'445 116 527 75 560 39 611 16 575 39 548 78 581 65 519 97 489 103Z M575 100 628 54 688 32 715 9 657 52 653 65')
  p(firs,'481 124 525 106 568 109 632 73 734 26 848 29V231L636 194 569 151')
  p(shade,'433 140 455 121 492 117 523 99 613 134 674 112 739 56 833 42V207L671 199 559 159')
  p(stone,'431 140 455 121 490 119 474 138Z M490 145 523 99 572 116 608 147 572 135 542 158')
  p(face,'431 140 455 121 490 119 464 128 461 137Z M490 145 523 99 572 116 532 113 535 128')
  p(rim,'434 138 454 119 493 117 459 122Z M501 126 523 99 555 110 522 104Z M532 70 559 39 592 25 560 44')
  p(shade,'370 135 491 133 616 159 445 157 490 171 353 155 292 159')
  end()

  group('landfall')
  p(shade,'112 101 242 81 306 93 428 78 424 104 284 107 305 117 197 108 161 117')
  p(stone,'141 98 164 83 171 68 203 54 271 54 332 71 346 95 303 102 213 93 186 105')
  p(shade,'204 101 253 70 286 68 268 90 324 77 364 99 307 104 277 99 246 107')
  p(face,'141 98 164 83 171 68 203 54 233 61 204 72 187 95 190 80 171 94Z M206 93 233 66 267 62 242 74 232 87Z M271 82 288 64 329 71 293 71')
  p(rim,'165 82 171 66 207 55 237 60 201 62 176 69Z M223 76 233 66 267 62 237 69')
  p(firs,'113 103 141 94 170 101Z M169 107 199 95 224 105Z M244 103 277 88 311 105')
  p(face,'121 101 141 94 158 99 141 97Z M169 107 199 95 203 97 191 106')
  box(ink,196,55,103,5)
  p(sage,'196 55 209 51H282L299 55')
  box(amber,196,55,37,2)
  ship()
  house()
  p(far,'104 106 183 104 153 110Z M154 113 222 106 257 111 196 115Z M242 125 319 112 398 117 299 119Z M362 137 394 131 467 136 420 139Z M301 149 346 143 393 147 373 152Z M445 154 493 146 548 160')
  p(firs,'148 120 241 113 268 118 205 124Z M201 139 304 124 360 133 287 132 305 138Z M294 170 370 160 454 172 385 172')
  // In the wide drawing, leave water between the cabin’s reflection and the lid.
  const ripples=phone?'359 154 400 150 448 157 388 157Z M372 172 429 166 460 170 407 174':'398 154 419 150 451 156 414 157'
  const glints=phone?'392 154 410 151 428 155Z M396 170 419 168 427 171':'410 154 420 152 438 155'
  p(amber,'352 131 398 126 434 132 381 134Z M366 143 416 138 449 143 410 146Z M'+ripples)
  p(peach,'367 131 401 128 422 132Z M389 143 416 140 434 142 405 144Z M'+glints)
  end()
}

// The edge and all the long joints meet the horizon at the same point.
// Lay the light down first, then cut through it with checks and nail holes.
function wharf(mug,palm){
  const back=phone?847:950, van=phone?4040:2610, h=horizon(), vp=phone?175:460
  const y=(x,a)=>a+(h-a)*x/van
  const edge=phone?1340:1683, corner=y(edge,back)
  const dark=tone(mix(ink,rust,.22),mix(iron,rust,.52)), board=tone(mix(iron,rust,.47),mix(oat,rust,.57)),
    grain=tone(mix(iron,rust,.62),mix(gold,rust,.46)), lit=tone(mix(orange,rust,.48),mix(gold,orange,.4)),
    honey=tone(mix(orange,amber,.61),mix(oat,amber,.6))
  group('the-dock')
  const outline=poly([[-50,y(-50,back)],[edge,corner],[edge+(edge-vp)*800/(corner-h),corner+800],[-50,1580]])
  add(`<clipPath id="boards"><path d="${outline}"/></clipPath><g clip-path="url(#boards)">`)
  path(board,outline)
  seed=817
  const rows=[back]
  for(let i=1;i<=11;i++)rows.push(h+(back-h)/(1-i*(phone ? .084 : .081)))
  for(let i=0;i<rows.length-1;i++){
    const a=rows[i],b=rows[i+1]
    p([grain,board,grain,board,board,dark,board,dark,dark,board,dark][i],[-10,y(-10,a),2070,y(2070,a),2070,y(2070,b),-10,y(-10,b)])
  }
  if(!phone){
    p(dark,'-10 884 492 824 322 1160 -10 1214')
    p(grain,'541 810 1178 731 1028 1004 807 1170 424 1167')
    p(lit,'692 799 1342 716 1185 1067 872 1073 559 1148 694 934 474 997')
    p(honey,'849 754 1156 737 915 915 728 1005 623 988')
    p(board,'985 806 1011 799 728 1102 644 1127Z M749 805 912 764 592 935 509 936')
    p(grain,'1016 777 1266 736 1114 950 675 1071')
    p(orange,'993 798 1145 751 994 888 844 937')
    p(amber,'977 796 1108 789 912 876 838 879')
    p(ember,'1298 712 1695 661 1827 819 1481 885')
    p(honey,'1322 708 1535 685 1614 758 1285 798')
    p(grain,'1740 653 1811 649 1986 773 1855 744')
    p(lit,'1923 709 2050 743 2050 1031 1934 924 1922 854 1702 715')
  }else{
    p(lit,'-50 798 384 787 566 1193 -32 1120')
    p(honey,'11 830 274 806 408 979 178 1017 -26 917')
    p(amber,'137 847 240 827 402 941 148 943')
    p(ember,'178 825 216 825 196 1056 40 1022')
    p(lit,'447 785 852 751 1542 1082 742 936')
    p(honey,'493 775 716 775 889 880 601 899')
  }
  for(let i=0;i<rows.length-1;i++){
    const a=rows[i],b=rows[i+1], seam=phone?4.4:6
    const strip=(c,d,e)=>p(c,[-15,y(-15,d),2070,y(2070,d),2070,y(2070,e),-15,y(-15,e)])
    strip(ink,a-2,a+seam)
    strip(i<3?honey:grain,a+seam,a+seam+3)
    strip(dark,b-3,b)
    for(let j=0;j<13;j++){
      const x=rnd(-130,1980), w=rnd(39,244), k=rnd(.18,.93), d=a+(b-a)*k
      const color=[dark,grain,bronze,board,grain,grain][j%6]
      p(color,[x,y(x,d),x+w*.45,y(x+w*.45,d)-rnd(1,3),x+w,y(x+w,d),x+w*.59,y(x+w*.59,d)+rnd(.2,1.4)])
    }
    for(let base of (phone?[67,1015]:[89,471,1227,1792])){
      const s=(back-h)/(a-h),x=vp+(base-vp)/(s+(base-vp)*(1-s)/(van-vp))
      const cy=y(x,a)+(y(x,b)-y(x,a))*.44, r=4+(cy-h)*.007
      if(x< -r||x>(phone?1300:2000)+r||cy>(phone?1240:1185))continue
      oval(bronze,x,cy,r,r*.38)
      oval(ink,x,cy-1.7,r*.88,r*.34)
      oval(sage,x+1,cy-2.6,r*.54,r*.14)
    }
  }
  // Carry the seams through the cast shadows, then add dark contact patches
  // under the feet. All three objects share the same low backlight.
  const shade=tone(bark,mix(iron,rust,.37))
  at(...mug)
  p(shade,'-78 -4 -234 61Q-281 85 -220 94Q-178 97 -134 85L76 18')
  end()
  at(...palm)
  p(shade,'-393 44 -172 -26 134 -30 160 -7 11 51 -329 85Q-369 84 -393 44')
  end()
  if(phone)p(shade,'366 1254 473 972 1107 918 1397 1140 968 1223 801 1262')
  else p(shade,'842 1162 1139 924 1808 874 2010 1074 1847 1135 1111 1230')
  for(const a of rows.slice(2)){
    const b=a+(phone?3.5:5)
    p(ink,[0,a,2030,y(2030,a),2030,y(2030,b),0,b])
  }
  p(honey,[-20,y(-20,back),edge,corner,edge,corner+5,-20,y(-20,back)+7])
  if(!phone){
    p(ink,[edge-2,corner,2010,y(2010,back),2010,corner+51,edge-4,corner+6])
    p(mix(gold,rust,.4),[edge-4,corner,2010,corner+39,2010,corner+45,edge-3,corner+5])
  }
  end()
  end()
}

function cut(){
  p(tone(slate,paper),phone?
    '-10 1134 96 1198 285 1207 489 1234 611 1239 793 1226 878 1208 1011 1199 1213 1144 1320 1097V1330H-10':
    '-10 1048 183 1097 407 1139 571 1153 747 1170 993 1184 1238 1179 1348 1168 1590 1150 1810 1107 2020 1038V1310H-10')
}

// Objects below are in local coordinates on the worktop. z is height.
let map
function camera(cx,cy,f,yaw,px){
  const a=Math.sin(yaw),b=Math.cos(yaw)
  map=(x,y,z=0)=>{
    x*=.95; y*=.95; z*=.95
    const k=f/(f+a*x-b*y)
    return [px+k*(cx-px+x*b+y*a),horizon()+k*(cy-horizon()-z)]
  }
}
const view=(c,pts)=>p(c,pts.map(v=>map(...v)))
const rect=(x,y,w,h,r=0)=>r?[[x+r,y],[x+w-r,y],[x+w,y+r],[x+w,y+h-r],[x+w-r,y+h],[x+r,y+h],[x,y+h-r],[x,y+r]]:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
function face(origin,u,v){
  return (c,pts)=>view(c,pts.map(([x,y])=>origin.map((a,i)=>a+x*u[i]+y*v[i])))
}
const front=(c,x,y,z,w,h)=>view(c,[[x,y,z],[x+w,y,z],[x+w,y,z+h],[x,y,z+h]])

const shell=cream,cyan=mix(mint,teal,.48),shadow=mix(teal,ink,.34),pale=mix(mint,oat,.63),fog=mix(mint,sage,.52)
function coffee(x,y,s){
  at(x,y,s,'morning-coffee')
  oval(bark,-3,0,100,27)
  path(shadow,'M-70 -133C-195 -158 -157 -28 -80 -24L-71 -45C-135 -57 -151 -127 -73 -107Z')
  path(pale,'M-78 -133C-163 -153 -187 -51 -74 -25L-75 -34C-143 -58 -161 -132 -73 -116Z')
  path(butter,'M-73 -135Q-119 -144 -141 -115Q-109 -136 -73 -126Z')
  p(mint,'-93 -155H93L88 -13Q86 19 0 18T-87 -14')
  p(cyan,'-93 -151H44L35 14Q-71 32 -87 -9')
  p(pale,'-93 -152 -69 -131 -65 7Q-89 -2 -87 -15')
  p(shell,'12 -134 93 -153 88 -18Q89 0 58 7L36 11')
  p(paper,'67 -140 93 -150 88 -80 72 -35')
  path(shadow,'M-88 -18C-74 13 74 13 88 -18L87 -6C75 23 -75 23 -86 -5Z')
  path(iron,'M-94 -153C-89 -118 88 -117 94 -153V-143C89 -109 -91 -110 -94 -143Z')
  oval(oat,0,-154,94,24)
  oval(shell,2,-155,91,23)
  oval(tone(moss,sage),0,-154,87,20)
  oval(bronze,0,-148,82,14)
  oval(bark,-3,-147,78,13)
  p(mix(orange,rust,.61),'-66 -150 -13 -155 58 -151 20 -151 39 -149 -6 -147')
  p(amber,'38 -145 69 -148 19 -141')
  group('','translate(0 -40) scale(.85 .74)')
  path(tone(mix(sage,rose,.54),mix(sage,rose,.35)),'M-20 -166C13 -214 -72 -185 -4 -253C-42 -196 38 -220 -20 -166Z M13 -180Q32 -204 19 -222Q44 -204 13 -180Z')
  end()
  end()
}

// A rounded rectangle in the local plane of a moulding or screen.
function roundRect(x,y,w,h,r,count=r>22?9:r>6?5:2){
  const pts=[]
  for(let [a,b,i] of [[x+w-r,y+r,-1],[x+w-r,y+h-r,0],[x+r,y+h-r,1],[x+r,y+r,2]]){
    for(let k=0;k<=count;k++){
      const t=(i+k/count)*Math.PI/2
      pts.push([a+Math.cos(t)*r,b+Math.sin(t)*r])
    }
  }
  return pts
}
const panel=(plane,c,x,y,w,h,r=0)=>plane(c,r?roundRect(x,y,w,h,r):rect(x,y,w,h))
function inset(draw,x,y,w,h,width,height){
  return (c,ps)=>draw(c,ps.map(([a,b])=>[x+w*a/width,y+h*b/height]))
}
function logUI(draw,compact=false){
  const bar=(c,x,y,w,h,r=0)=>panel(draw,c,x,y,w,h,r)
  const lines=(c,x,y,h,parts)=>{for(const w of parts){bar(c,x,y,w,h);x+=w+7}}
  const w=compact?208:600,h=compact?292:256
  const aside=compact?w:190
  bar(night,0,0,w,h,14)
  if(!compact){
    bar(slate,188,0,412,256,13)
    bar(slate,188,0,32,256)
    draw(iron,[[503,0],[573,0],[408,256],[338,256]])
    bar(moss,187,0,2,h)
  }
  bar(mint,17,18,12,12,3)
  bar(oat,38,20,62,8,2)
  const dx=aside-31
  bar(amber,dx,17,15,14,3)
  bar(night,dx+6,19,3,10);bar(night,dx+2,22.5,11,3)
  for(let i=0;i<4;i++){
    const y=i*(compact?59:50)+46
    if(!i)bar(pine,8,y-3,aside-17,compact?54:46,6)
    if(!i)bar(amber,8,y+4,4,compact?40:32,2)
    if(i>0)bar(iron,14,y-4,aside-27,2)
    const x=compact?26:20
    lines(i?mint:amber,x,y+5,6,[13,16])
    bar(i?sage:butter,x+16,y+6,2,4)
    lines(i?oat:cream,x,y+18,8,[[62,53],[49,29,35],[70,21],[52,41,24]][i])
    lines(i?sage:oat,x,y+(compact?35:32),5,[[33,30,59],[75,39],[51,79],[58,21,44]][i])
  }
  if(compact)return
  lines(mint,218,23,7,[22,26,43])
  lines(cream,218,48,16,[109,98])
  lines(oat,218,83,8,[51,44,63,84,55])
  lines(oat,218,101,8,[77,48,67,50])
  for(let j=0;j<2;j++){
    const y=130+j*33
    bar(mint,218,y,19,19,4)
    if(!j)draw(ink,[[221,y+9],[224,y+7],[227,y+11],[233,y+4],[235,y+7],[227,y+15]])
    else bar(slate,221,y+3,13,13,1)
    lines(j?oat:sage,250,y+5,8,j?[59,52,80]:[90,49,24])
  }
  lines(oat,218,208,8,[68,49,75,25])
  bar(amber,466,202,5,20)
}
function deckPlane(z){return face([0,0,z],[1,0,0],[0,1,0])}

// Join successive cross sections of each rounded case at their common tangents.
function casing(project,profile,layers){
  function edge(points){
    const side=[]
    for(const c of points){
      while(side.length>1){
        const a=side.at(-2),b=side.at(-1)
        if((b[0]-a[0])*(c[1]-a[1])>(b[1]-a[1])*(c[0]-a[0]))break
        side.pop()
      }
      side.push(c)
    }
    return side.slice(0,-1)
  }
  let back=[]
  for(const [depth,color,inset=0] of layers){
    const rim=profile(inset).map(([x,y])=>project(x,y,depth))
    const both=back.concat(rim).sort(([a,b],[x,y])=>a-x||b-y)
    p(color,edge(both).concat(edge(both.reverse())))
    back=rim
  }
}

function keys(){
  const rows=[[1,1,1,1,1,1,1,1,1,1,1,2],[1.4,1,1,1,1,1,1,1,1,1,1,1.6],[1.7,1,1,1,1,1,1,1,1,1,2.3],
    [2.2,1,1,1,1,1,1,1,1,2.8],[1.4,1.1,1.2,5,1.3,1,1,1]]
  const floor=deckPlane(31),cap=deckPlane(39)
  panel(floor,pale,-337,-164,674,254,19)
  panel(floor,ink,-325,-156,650,238,13)
  for(const [i,row] of rows.entries()){
    let a=-318
    for(const [j,u] of row.entries()){
      const x=a+3,y=-131+i*42,w=636*u/13-6,h=31
      const action=i===2&&j===10
      const top=action?amber:u>1.25?cyan:mix(moss,mint,.28)
      // The front and side of each cap share the same eight vertices as its top.
      const pts=rect(x,y,w,h,4)
      view(action?ember:iron,pts.slice(2,8).map(pt=>[...pt,31]).concat(pts.slice(2,8).reverse().map(pt=>[...pt,39])))
      front(action?rust:slate,x+4,y+h,31,w-8,8)
      cap(top,pts)
      panel(cap,action?cream:mint,x+4,y,w-8,3)
      if(i===2&&(j===4||j===7))panel(cap,mint,x+w/2-6,y+22,12,3)
      a+=636*u/13
    }
  }
}

// The pin through the two barrels is parallel to the top row of keys.
function hinge(x){
  const arc=[[-193,41],[-188,46],[-177,46],[-171,42],[-169,35],[-172,31]]
  const band=(a,b,c,i,j=i+1)=>view(c,[[a,...arc[i]],[b,...arc[i]],[b,...arc[j]],[a,...arc[j]]])
  for(let a of [x,x+108])view(shadow,arc.map(v=>[a,...v]))
  for(let [i,c] of [paper,mint,cyan,shadow,ink].entries())band(x,x+108,c,i)
  for(let a of [x+13,x+91]){
    band(a,a+4,shadow,0,2)
    band(a,a+4,ink,2,4)
  }
}

function clamshell(){
  if(phone)camera(850,1034,1375,.278,1030)
  else camera(1470,1020,1400,.249,1800)
  group('crew-notebook')
  const chassis=i=>roundRect(-374+i,-207+i,748-2*i,407-2*i,33-i)
  const base=chassis(-5).map(pt=>map(...pt))
  p(ink,base.map(([x,y])=>[x+(x-sunrise())*.011,y+(y-horizon())*.011]))
  casing(map,chassis,[[0,ink,9],[5,shadow,3],[8,shadow],[20,cyan],[23,shadow],[29,pale],[31,shell]])
  const floor=deckPlane(31)
  // Warm return of light along the left bevel and across the palm rest.
  floor(butter,[[-366,-165],[-266,-185],[-205,196],[-336,196],[-361,184],[-368,157]])
  floor(paper,[[-364,-174],[-345,-191],[-268,-197],[-320,132],[-362,176]])
  floor(mix(cream,amber,.14),[[108,80],[258,7],[326,198],[146,198]])
  panel(floor,fog,-120,98,240,84,11)
  panel(floor,mix(cream,mint,.22),-116,102,232,77,9)
  for(let s of [-1,1])for(let i=0;i<8;i++)panel(floor,sage,s*348-4,-110+i*23,8,15,4)
  keys()
  // Recessed travel latch. Two small notches catch the light.
  const rim=face([0,200,0],[1,0,0],[0,0,1])
  panel(rim,shadow,-67,6,134,18,6)
  panel(rim,ink,-59,9,118,12,5)
  panel(rim,mint,-47,12,94,8,3)
  for(let a of [-29,24])panel(rim,shadow,a,12,5,8)
  panel(rim,shadow,259,9,48,12,6)
  panel(rim,amber,264,11,29,8,4)
  panel(rim,paper,266,13,16,4,2)

  // Lean the lid back from vertical, keeping its bottom edge on the hinge.
  const tilt=28*Math.PI/180, back=Math.sin(tilt), up=Math.cos(tilt)
  const project=(x,y,d)=>map(x-373,-185-(330-y)*back-d*up,32+(330-y)*up+d*back)
  casing(project,i=>roundRect(i,i,746-2*i,330-2*i,36-i),
    [[22,paper,4],[19,paper],[12,peach],[9,shadow],[3,cyan],[0,pale]])
  const lid=(c,pts)=>p(c,pts.map(([x,y])=>project(x,y,0)))
  panel(lid,shell,3,3,740,324,33)
  lid(butter,[[18,10],[30,5],[293,5],[125,49],[6,246],[6,30]])
  panel(lid,pale,14,12,718,303,28)
  panel(lid,ink,18,15,710,297,26)
  logUI(inset(lid,34,28,678,269,600,256))
  panel(floor,shadow,-312,-186,624,14,6)
  hinge(-313)
  hinge(205)
  end()
}
// The small unit rests in its folding cradle. The front stop overlaps the case.
function handheld(cx,base,scale){
  at(cx,base,scale,'crew-handheld')
  p(ink,'-264 25 -117 -34 124 -32 159 -8 88 18 -174 41')
  p(shadow,'-126 -189 -213 -29Q-221 -12 -208 -4L-163 13 61 -38 7 -156')
  p(mint,'-122 -191 -212 -31Q-216 -20 -205 -18L-182 -20 -109 -159')
  p(pale,'-118 -188 -212 -31 -202 -31 -120 -166')
  p(ink,'-128 -151 -181 -19 -62 -34')
  const basePlate=(x,y,z)=>[x+.59*y,.37*y-.1*x-z-7]
  casing(basePlate,i=>roundRect(-158+i,-85+i,308-2*i,108-2*i,30-i),
    [[-12,shadow,6],[-8,cyan],[-2,cyan],[0,pale],[0,shell]])
  p(shadow,'-164 -16 104 -47 137 -20 -128 6')
  const tilt=(x,y,d)=>{
    const rise=448-y, k=1/(1+rise*.0002+(x-138)*.00012)
    return [(x-138+rise*.06+d)*k,(-12-rise*.91-(x-138)*.10-d*.24)*k]
  }
  const face=(c,pts)=>p(c,pts.map(([x,y])=>tilt(x,y,0)))
  casing(tilt,i=>roundRect(i,i,276-2*i,448-2*i,50-i),
    [[-32,ink,6],[-27,shadow],[-14,cyan],[-11,shadow],[-6,pale],[-2,paper],[0,shell]])
  face(butter,[[10,31],[23,15],[43,6],[232,6],[167,30],[6,113],[6,44]])
  panel(face,pale,11,12,254,358,38)
  panel(face,ink,15,16,246,352,34)
  logUI(inset(face,27,27,222,328,208,292),true)
  panel(face,mint,26,379,224,49,23)
  panel(face,shadow,26,375,224,48,23)
  for(let [x,w,c] of [[31,56,cyan],[93,72,cyan],[171,73,amber]]){
    const action=c===amber
    panel(face,action?rust:ink,x,382,w,37,17)
    panel(face,action?butter:mint,x+1,378,w,35,17)
    panel(face,c,x+1,381,w,33,16)
  }
  face(cream,[[51,397],[61,390],[66,393],[59,397],[66,402],[62,405]])
  face(cream,[[137,397],[126,390],[122,393],[129,397],[122,402],[126,405]])
  panel(face,brown,204,388,5,20);panel(face,brown,196,395,21,5)
  const edge=(c,pts)=>p(c,pts.map(([x,y])=>tilt(x,y,-33)))
  panel(edge,shadow,-5,109,15,101,7)
  panel(edge,mint,-5,112,8,89,4)
  panel(edge,shadow,-5,154,9,4)
  const stop=(c,pts)=>p(c,pts.map(([a,b])=>basePlate(a,22,b)))
  for(let x of [-101,48]){
    panel(stop,shadow,x,-3,50,13,5)
    panel(stop,mint,x,3,50,9,4)
    panel(stop,paper,x+5,9,40,3)
  }
  end()
}

// On a phone, come closer to the pair and turn the computer a little toward us.
function paint(){
  const size=phone?'1300 1252':'2000 1200'
  svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${size}">\n`
  treeTypes()
  at(sunrise(),horizon())
  air()
  hills()
  sea()
  shores()
  end()
  const mug=phone?[130,906,.77]:[663,955,1.01]
  const palm=phone?[330,1065,.74]:[915,1004,.68]
  wharf(mug,palm)
  coffee(...mug)
  clamshell()
  handheld(...palm)
  cut()
  add('</svg>')
  return svg
}

write('data/sky.json',JSON.stringify(skies,null,2)+'\n')
for(day of [false,true]){
  for(phone of [false,true]){
    const name='dock-'+(day?'day':'dawn')+(phone?'-phone':'')+'.svg'
    const art=paint()
    write('assets/art/'+name,art)
    console.log(name,Buffer.byteLength(art),'bytes')
  }
}
