// Wheel speed follows the lane markings. Each panorama repeats after 1800 viewBox units.
function Wheel({x}:{x:number}){
 return <g transform={'translate('+x+' 0)'}>
  <circle r="20" fill="#102d2d"/><circle r="13" fill="#7d9993"/><circle r="10" fill="#f4f4d9"/>
  <g className="coast-wheel">{[0,60,120,180,240,300].map(a=><circle key={a} transform={'rotate('+a+')'} cy="-7" r="1.7" fill="#314b48"/>)}</g>
  <circle r="4" fill="#294542"/>
 </g>
}

function Panorama({name,children}:{name:string;children:React.ReactNode}){
 return <g className={'scenery '+name}>
   <g id={'road-'+name}>{children}</g>
   <use href={'#road-'+name} x="1800"/>
 </g>
}

export default function LoginLandscape(){
 return <svg className="coast" viewBox="0 0 900 650" fill="none" aria-hidden="true" focusable="false">
 <defs>
  <linearGradient id="ff-haze" x2="0" y2="1"><stop stopColor="#d7efe7" stopOpacity="0"/><stop offset=".83" stopColor="#ffeec7"/></linearGradient>
  <linearGradient id="ff-sea" x2="0" y2="1"><stop className="high-tide" stopColor="#b8e4cf"/><stop className="low-tide" stopColor="#55a99c"/></linearGradient>
  <linearGradient id="ff-headlights"><stop stopColor="#fff9bb" stopOpacity=".65"/><stop offset="1" stopColor="#fffabb" stopOpacity="0"/></linearGradient>
  <linearGradient id="ff-dusk" x2="0" y2="1"><stop stopColor="#ec8068" stopOpacity="0"/><stop offset=".8" stopColor="#ff9562"/></linearGradient>
  <linearGradient id="ff-night" x2="0" y2="1"><stop stopColor="#101f38" stopOpacity="0"/><stop offset=".89" stopColor="#476993"/></linearGradient>
  <pattern id="ff-rail" width="43" height="38" patternUnits="userSpaceOnUse"><path d="M6 0v38" stroke="#487374" strokeWidth="4"/></pattern>
  <g id="ff-pine"><path d="M0 0V-121" stroke="#123e38" strokeWidth="5"/><path d="M0-160l-17 49 7-2-17 34 10-2-22 39 17-4-20 32 38-7 40 8-16-31 13 4-20-40 11 3-14-35 7 2z" fill="currentColor"/></g>
  <g id="ff-bird" stroke="#245b51" strokeWidth="2.7" strokeLinecap="round"><path d="M0 0q12-1 18 8Q22-2 34-5"/></g>
  <g id="ff-house"><path fill="var(--house)" d="M0 0v-38l23-18 23 18v38z"/><path d="M-4-36l27-23 27 23" stroke="#ba6b45" strokeWidth="8"/><path fill="var(--lamp)" d="M7-30h11v12H7zm21 0h11v12H28z"/></g>
 </defs>
 <path className="morning" d="M0 0h900v354H0z" fill="url(#ff-haze)"/>
 <path className="afterglow" d="M0 0h900v354H0z" fill="url(#ff-dusk)"/>
 <path className="nightlight" d="M0 0h900v354H0z" fill="url(#ff-night)"/>
 <g className="nightlight" fill="#fffde7">
 {Array.from({length:83},(_,i)=><circle key={i} cx={(i*211+83)%900} cy={((i*i*13+i*41)%244)+3} r={i%3*.65+.85} opacity={.48+(i%5)*.12}/>)}
 <g className="sparkle">{[[106,139],[493,94],[762,163],[562,65],[263,182],[857,138],[381,150]].map(([x,y])=><path key={x} transform={'translate('+x+' '+y+')'} d="M0-8Q1-1 6 0Q1 1 0 8Q-1 1-6 0Q-1-1 0-8"/>)}</g>
 </g>
 <g className="coast-sun"><circle cx="671" cy="183" r="90" fill="#ffb96c"/></g>
 <g className="coast-moon"><g>
  <circle cx="610" cy="147" r="86" fill="#e5f8fa" opacity=".055"/>
  <circle cx="610" cy="147" r="66" fill="#e5f8fa" opacity=".09"/>
  <path fill="#fff6d5" d="M633 100a52 52 0 1 0 27 63 44 44 0 0 1-27-63"/>
 </g></g>
 <Panorama name="clouds">
  <path fill="var(--cloud)" d="M30 177q21-14 57-12 14-21 40-19 44-63 101 6 28-4 39 14l84 11zM723 117q27-8 40-6 19-37 51-22 46-63 106-4l70 32zM1088 191l57-11q38-63 92-12 36-6 57 13l84 10zM1450 92q33-11 52-8 36-50 82-10l66 18z"/>
 </Panorama>
 <g className="coast-birds"><use href="#ff-bird" transform="translate(360 145) rotate(-10)"/><use href="#ff-bird" transform="translate(404 119) scale(.65)"/><use href="#ff-bird" transform="translate(325 116) scale(.54)"/></g>
 <Panorama name="peaks">
  <path fill="var(--peak)" d="M-1 235L99 196l79 36 27-8 93 48 68-47 29-3 38-29 36 11 20-6 72 51 21-4 40 25 74-6 66-40 86-22 52-57 72 46 55 10 82 45 147 40 144-70 73-57 87 15 119 81 66-34 66 14v122H-1Z"/>
 </Panorama>
 <Panorama name="ridges">
  <path fill="var(--ridge)" d="M-1 248L96 223l78 46 51 15 42 12 92-23 45-30 30-4 68 35 59 14 48 25 95 6 51-32 49-13 96-76 145 91 37-17 90 42 103-21 46-22 122-32 90-43 112 87 80 14 76-49V355H-1Z"/>
 </Panorama>
 <path fill="url(#ff-sea)" d="M0 310h900v177H0z"/>
 <path d="M553 316h197m-182 10h117m-90 10h153m-93 18h-92m-84-21h61m42 13h129m-159 13h61m34 8h-91m40 14h58m-183-10h70m117-23h98" stroke="var(--glint)" strokeWidth="4" opacity=".85"/>
 <Panorama name="shore">
  <path fill="var(--shore)" d="M-1 298L132 273l148 51 195 43-206 4-37 27 382 13 149-50 86-7 146-60 140 43 80 50 91 24 133 7 111-21 125-78 126-21v157H-1z"/>
  <g transform="translate(967 330)">
   <path fill="var(--house)" d="M-20 0l8-91h24l8 91z"/><path fill="#c86b4d" d="M-14-71h28l2 21h-32zM-22-114l22-22 22 22zm5 89h34l2 19h-38z"/>
   <path fill="var(--lamp)" stroke="#234545" strokeWidth="4" d="M-13-112h26v20h-26z"/><path d="M-22-91h44" stroke="#234545" strokeWidth="6"/>
  </g>
  {[49,133,192,790,846,1041,1059,1093,1140,1590,1632,1694,1752].map((x,i)=><use key={x} href="#ff-pine" color="var(--wood)" transform={'translate('+x+' '+(359+i%4*10)+') scale('+(0.55-(i%4)*.075)+')'}/>)}
  {[84,123,175,220,247,1120,1160,1199,1238,1510,1550].map((x,i)=><use key={x} href="#ff-house" transform={'translate('+x+' '+(396-i%3*11)+') scale('+(1-i%3*.12)+')'}/>)}
 </Panorama>
 <Panorama name="grove">
  <path d="M-1 399l177-18 147 43 193 13 210-7 174-57 153 46 304 8 230-56 214 28v66H-1z" fill="var(--grass)"/>
  {[42,86,132,748,814,889,1230,1288,1375,1413,1740].map((x,i)=><use key={x} href="#ff-pine" color="var(--pinewood)" transform={'translate('+x+' 434) scale('+(1.02-(i%4)*.14)+')'}/>)}
 </Panorama>
 <path className="rail" d="M0 418h1032v39H0z" fill="url(#ff-rail)"/>
 <path d="M0 419h900m-900 15h900" stroke="var(--fence)" strokeWidth="5"/>
 <path d="M0 424h900" stroke="#406561" strokeWidth="4"/>
 <path fill="var(--road)" d="M0 453h900v81H0z"/>
 <path stroke="var(--stripe)" strokeWidth="4" d="M0 459h900m-900 65h900"/>
 <path className="stripe" stroke="var(--stripe)" strokeWidth="5" strokeDasharray="62 52" d="M0 503h1140"/>
 <g transform="translate(310 461)"><g className="coast-truck">
  <g className="nightlight"><path fill="url(#ff-headlights)" d="M318-33l241-22v81L318-23Z"/><circle cx="3" cy="-11" r="10" fill="#ff4a34" opacity=".4"/></g>
  <ellipse cx="162" cy="20" rx="176" ry="7" fill="#172f30" opacity=".53"/>
  <path d="M3-28h316V1H3z" fill="#122f31"/>
  <rect x="0" y="-129" width="222" height="109" rx="5" fill="#fff9de"/>
  <path fill="#e1dfbe" d="M0-120h7v94h215v6H0z"/>
  <path fill="#c7e797" d="M126-26q57-4 96-64v64z"/>
  <path fill="#48916b" d="M161-26q37-7 61-38v38z"/>
  <image href="/fleetflow-logo.svg" x="23" y="-92" width="165" height="34.3"/>
  <path d="M230-16v-98q0-9 9-9 40-1 52 22l14 37 14 9 3 38v11h-13a25 25 0 0 0-49 0h-30z" fill="#146047"/>
  <path d="M230-99v-15q0-10 10-10 41 0 51 25z" fill="#78b677"/>
  <path d="M243-92h43l13 33h-56z" fill="#173e3f"/>
  <path d="M253-91h21l-23 31h-8v-14zm35 9 7 22h-22z" fill="#638986"/>
  <path d="M240-55v33h24l10-12 18-5v-16z" stroke="#387c60" strokeWidth="2"/>
  <path d="M243-48h10m42-22h11v-13" stroke="#163b35" strokeWidth="4"/>
  <path d="M314-34h8v11h-8zM2-16h6v10H2z" fill="#ffb256"/>
  <path d="M309-14h16v10h-16zm-191-1h68V3h-68z" fill="#adc1aa"/>
  <path d="M127-15V3m48-18V3" stroke="#58726b" strokeWidth="4"/>
  <Wheel x={37}/><Wheel x={83}/><Wheel x={284}/>
 </g></g>
 <path d="M0 531h900v119H0z" fill="var(--wood)"/>
 <path d="M0 535h900" stroke="var(--grass)" strokeWidth="10"/>
 <Panorama name="verge">
  <path d="M-1 546q90-68 204 8l186 29 200-32q31-29 81-21 62-45 111-22 45-39 119 25l180 37 191-50q95-27 163 20l170 27 197-21v110H-1z" fill="var(--near)"/>
  <path d="M-1 590l189-6 104 8 137 28 141-22 71-30 189-19 70-10 122 44 154 8 190-30 105 43 210-39 120 25v66H-1z" fill="var(--front)"/>
 </Panorama>
 </svg>
}
