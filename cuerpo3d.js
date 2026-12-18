// =========================================================================
// FIGURAS 3D - una persona real, en tiempo real, sin internet ni librerias
//
// modelo.js trae el cuerpo (malla, huesos, pesos). Este archivo lo mueve y lo dibuja:
//   1. esqueleto y cinematica inversa (una mano va a un punto del cuerpo y el codo se resuelve)
//   2. WebGL2: piel, ropa, sombras y los musculos que trabajan, en naranja
//   3. guias encima, en 2D: flechas de fuerza, recorrido, carteles y fase
//   4. EJ: un objeto por ejercicio, que es lo unico que se toca para agregar o corregir uno
//
// Unidades: 1 = 10 cm. Y arriba, Z adelante, +X es la IZQUIERDA de la persona.
// Angulos en grados: [flexion adelante, inclinacion a su izquierda, giro a su izquierda].
// API: FIG(clave, titulo) devuelve el HTML de la figura. Ver el final del archivo.
// =========================================================================
var FIG = (function(){
  "use strict";
  var M = window.MODELO3D;
  var RAD = Math.PI/180;

  // ---------- vectores y cuaterniones ----------
  function suma(a,b){ return [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; }
  function resta(a,b){ return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
  function por(a,k){ return [a[0]*k, a[1]*k, a[2]*k]; }
  function punto(a,b){ return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
  function cruz(a,b){ return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
  function largo(a){ return Math.sqrt(punto(a,a)); }
  function uni(a){ var l = largo(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; }
  function lim(x,a,b){ return x < a ? a : x > b ? b : x; }
  function lerp(a,b,t){ return a + (b-a)*t; }
  var Q0 = [0,0,0,1];
  function qm(a,b){
    return [a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
            a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
            a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
            a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2]];
  }
  function qc(q){ return [-q[0], -q[1], -q[2], q[3]]; }
  function qe(eje, gr){ var s = Math.sin(gr*RAD/2); return [eje[0]*s, eje[1]*s, eje[2]*s, Math.cos(gr*RAD/2)]; }
  function qv(q,v){
    var t = por(cruz(q, v), 2);
    return suma(suma(v, por(t, q[3])), cruz(q, t));
  }
  function qs(a,b,t){
    var d = a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3], s = d < 0 ? -1 : 1, r = [], i, l = 0;
    for(i=0;i<4;i++){ r[i] = a[i]*(1-t) + b[i]*s*t; l += r[i]*r[i]; }
    l = Math.sqrt(l); for(i=0;i<4;i++) r[i] /= l;
    return r;
  }
  // flexion, inclinacion, giro -> cuaternion
  function qa(a){ return qm(qe([0,1,0], a[2]), qm(qe([0,0,1], -a[1]), qe([1,0,0], a[0]))); }
  // giro que lleva el par de ejes (d0,n0) al par (d1,n1); manda d, n se acomoda
  function base(d,n){
    var x = uni(d), z = uni(cruz(x, n));
    return [x, cruz(z, x), z];
  }
  function qmarco(d0,n0,d1,n1){
    var A = base(d0,n0), B = base(d1,n1), m = [], i, j, k;
    for(i=0;i<3;i++) for(j=0;j<3;j++){
      m[i*3+j] = 0;
      for(k=0;k<3;k++) m[i*3+j] += B[k][i]*A[k][j];
    }
    var tr = m[0]+m[4]+m[8], s;
    if(tr > 0){ s = Math.sqrt(tr+1)*2; return [(m[7]-m[5])/s, (m[2]-m[6])/s, (m[3]-m[1])/s, s/4]; }
    if(m[0] > m[4] && m[0] > m[8]){ s = Math.sqrt(1+m[0]-m[4]-m[8])*2; return [s/4, (m[1]+m[3])/s, (m[2]+m[6])/s, (m[7]-m[5])/s]; }
    if(m[4] > m[8]){ s = Math.sqrt(1+m[4]-m[0]-m[8])*2; return [(m[1]+m[3])/s, s/4, (m[5]+m[7])/s, (m[2]-m[6])/s]; }
    s = Math.sqrt(1+m[8]-m[0]-m[4])*2; return [(m[2]+m[6])/s, (m[5]+m[7])/s, s/4, (m[3]-m[1])/s];
  }
  // el giro mas corto que lleva a en b
  function arco(a, b){
    var c = cruz(a, b), w = 1 + punto(a, b);
    if(w < 1e-4) return qe([0,0,1], 180);
    var l = Math.sqrt(punto(c, c) + w*w);
    return [c[0]/l, c[1]/l, c[2]/l, w/l];
  }
  // la parte de q que gira alrededor del eje
  function torsion(q, eje){
    var p = q[0]*eje[0] + q[1]*eje[1] + q[2]*eje[2], l = Math.sqrt(p*p + q[3]*q[3]) || 1;
    return [eje[0]*p/l, eje[1]*p/l, eje[2]*p/l, q[3]/l];
  }

  // =======================================================================
  // 1. ESQUELETO
  // =======================================================================
  var H = {}, NB = M ? M.huesos.length : 0, PADRE = [], CAB = [], COL = [];
  if(M) M.huesos.forEach(function(h, i){
    H[h[0]] = i; PADRE[i] = h[1]; CAB[i] = h.slice(2,5); COL[i] = h.slice(5,8);
  });
  var DEDOS = [1,2,3,4,5];
  // medidas fijas de cada mano en reposo: hacia donde van los dedos y mira la palma
  var MANO = {};
  ["L","R"].forEach(function(s){
    if(!M) return;
    var mu = CAB[H["wrist."+s]], me = CAB[H["finger3-1."+s]],
        ind = CAB[H["finger2-1."+s]], men = CAB[H["finger5-1."+s]];
    var f = uni(resta(me, mu));
    var p = uni(cruz(resta(ind, mu), resta(men, mu)));
    if(s === "R") p = por(p, -1);
    if(p[0]*(s === "L" ? -1 : 1) < 0) p = por(p, -1);
    p = uni(resta(p, por(f, punto(p, f))));
    MANO[s] = {dedos:f, palma:p,
      centro: suma(suma(mu, por(resta(me, mu), .72)), por(p, .22)),
      yemas: suma(por(suma(COL[H["finger2-3."+s]], COL[H["finger3-3."+s]]), .5), por(p, .05))};
  });

  function cinematica(E){
    for(var i=0;i<NB;i++){
      var p = PADRE[i];
      if(p < 0){ E.q[i] = E.loc[i]; E.p[i] = suma(CAB[i], E.raiz); continue; }
      E.q[i] = E.fijo[i] || qm(E.q[p], E.loc[i]);
      E.p[i] = suma(E.p[p], qv(E.q[p], resta(CAB[i], CAB[p])));
    }
  }
  // un punto dado en la pose de reposo, llevado por un hueso
  function lleva(E, h, v){ var i = H[h]; return suma(E.p[i], qv(E.q[i], resta(v, CAB[i]))); }
  var ANCLA = {cabeza:"head", pecho:"spine01", raiz:"root", cuello:"neck02"};

  // dos huesos que llegan a un destino, doblando hacia "polo"
  function dosHuesos(A, la, lb, T, polo){
    var d = resta(T, A), l = lim(largo(d), Math.abs(la-lb)+.02, la+lb-.01);
    d = uni(d);
    var pl = uni(resta(polo, por(d, punto(polo, d))));
    var c = (la*la + l*l - lb*lb)/(2*la*l), s = Math.sqrt(Math.max(0, 1 - c*c));
    return {codo: suma(A, suma(por(d, la*c), por(pl, la*s))), fin: suma(A, por(d, l))};
  }

  function brazo(E, P, s, m, dedos){
    var ho = H["upperarm01."+s], an = H["lowerarm01."+s], mu = H["wrist."+s], g = MANO[s];
    var enMundo = m.en === "mundo", hq = enMundo ? Q0 : E.q[H[ANCLA[m.en]]];
    var T = enMundo ? m.p : lleva(E, ANCLA[m.en], m.p);
    var qMano = qmarco(g.dedos, g.palma, qv(hq, m.dedos), qv(hq, m.palma));
    var polo = m.codo, con = g[m.con || "centro"];
    var la = largo(resta(CAB[an], CAB[ho])), lb = largo(resta(CAB[mu], CAB[an]));
    var d1 = uni(resta(CAB[an], CAB[ho])), d2 = uni(resta(CAB[mu], CAB[an])), eje0 = uni(cruz(d1, d2));
    var corr = [0,0,0];
    // los dedos se curvan alrededor del eje que cruza la palma
    var ejeD = uni(cruz(g.dedos, g.palma));
    DEDOS.forEach(function(d){
      for(var f=1;f<=3;f++){
        var i = H["finger"+d+"-"+f+"."+s];
        E.loc[i] = d === 1 ? qe(ejeD, dedos*14) : qe(ejeD, dedos*(f === 1 ? 62 : 78) - (1-dedos)*(f === 1 ? 4 : 12));
      }
    });
    for(var v=0; v<3; v++){
      var Tm = suma(suma(T, corr), por(qv(qMano, resta(con, CAB[mu])), -1));
      var r = dosHuesos(E.p[ho], la, lb, Tm, polo);
      var a = uni(resta(r.codo, E.p[ho])), b = uni(resta(r.fin, r.codo));
      var eje = cruz(a, b);
      eje = largo(eje) < .03 ? uni(cruz(polo, a)) : uni(eje);
      var qB = qmarco(d1, eje0, a, eje), qF = qmarco(d2, eje0, b, eje);
      var tw = torsion(qm(qc(qF), qMano), d2);
      // el hombro acompana una parte del giro y el antebrazo reparte la torsion
      var hom = E.q[H["clavicle."+s]], sw = qm(arco(qv(hom, d1), a), hom), tb = torsion(qm(qc(sw), qB), d1);
      E.fijo[H["shoulder01."+s]] = qs(hom, sw, .30);
      E.fijo[ho] = qm(sw, qs(Q0, tb, .4));
      E.fijo[H["upperarm02."+s]] = qB;
      E.fijo[an] = qm(qF, qs(Q0, tw, .18));
      E.fijo[H["lowerarm02."+s]] = qm(qF, qs(Q0, tw, .62));
      E.fijo[mu] = qMano;
      cinematica(E);
      if(m.con === "yemas"){
        var y = por(suma(suma(E.p[H["finger2-3."+s]], qv(E.q[H["finger2-3."+s]], resta(COL[H["finger2-3."+s]], CAB[H["finger2-3."+s]]))),
                         suma(E.p[H["finger3-3."+s]], qv(E.q[H["finger3-3."+s]], resta(COL[H["finger3-3."+s]], CAB[H["finger3-3."+s]])))), .5);
        corr = suma(corr, resta(T, y));
      }else corr = suma(corr, resta(T, suma(E.p[mu], qv(qMano, resta(con, CAB[mu])))));
    }
  }
  function pierna(E, s, pie, polo){
    var ca = H["upperleg01."+s], ro = H["lowerleg01."+s], to = H["foot."+s];
    var la = largo(resta(CAB[ro], CAB[ca])), lb = largo(resta(CAB[to], CAB[ro]));
    var r = dosHuesos(E.p[ca], la, lb, pie.p, polo);
    var ad = [0,0,1], d1 = uni(resta(CAB[ro], CAB[ca])), d2 = uni(resta(CAB[to], CAB[ro]));
    var a = uni(resta(r.codo, E.p[ca])), b = uni(resta(r.fin, r.codo));
    var lat = uni(cruz(a, polo)), lat0 = uni(cruz(d1, ad));
    var qM = qmarco(d1, lat0, a, lat), qP = qmarco(d2, lat0, b, lat);
    E.fijo[ca] = qs(E.q[H.root], qM, .72);
    cinematica(E);
    // el primer tramo del muslo gira menos: la ingle no se quiebra. Se corrige el resto.
    var mi = E.p[H["upperleg02."+s]];
    r = dosHuesos(mi, largo(resta(CAB[ro], CAB[H["upperleg02."+s]])), lb, pie.p, polo);
    a = uni(resta(r.codo, mi)); b = uni(resta(r.fin, r.codo));
    var d1b = uni(resta(CAB[ro], CAB[H["upperleg02."+s]]));
    E.fijo[H["upperleg02."+s]] = qmarco(d1b, lat0, a, lat);
    E.fijo[ro] = qP = qmarco(d2, lat0, b, lat);
    E.fijo[H["lowerleg02."+s]] = qP;
    E.fijo[to] = qm(qe([1,0,0], pie.a || 0), Q0);
    if(pie.con === "raiz") E.fijo[to] = qm(E.q[H.root], qe([1,0,0], pie.a || 0));
    cinematica(E);
  }

  function esqueleto(P){
    var E = {q:[], p:[], loc:[], fijo:[], raiz:P.p}, i;
    for(i=0;i<NB;i++) E.loc[i] = Q0;
    E.loc[H.root] = qa(P.r);
    [["spine05",.1],["spine04",.2],["spine03",.25],["spine02",.25],["spine01",.2]].forEach(function(x){
      E.loc[H[x[0]]] = qa(por(P.esp, x[1]));
    });
    E.loc[H.neck01] = qa(por(P.cu, .42));
    E.loc[H.neck02] = qa(por(P.cu, .36));
    E.loc[H.neck03] = qm(qa(por(P.cu, .22)), qa(por(P.ca, .22)));
    E.loc[H.head] = qa(por(P.ca, .78));
    [["L",1,0],["R",-1,1]].forEach(function(x){
      E.loc[H["clavicle."+x[0]]] = qm(qe([0,0,1], x[1]*P.hom[x[2]]), qe([0,1,0], -x[1]*(P.homAd || 0)));
      E.loc[H["eye."+x[0]]] = qa([P.mir[0], 0, P.mir[1]]);
      E.loc[H["orbicularis03."+x[0]]] = qe([1,0,0], P.oj*30 + Math.max(-6, P.mir[0]*.45));
      E.loc[H["orbicularis04."+x[0]]] = qe([1,0,0], -P.oj*7 + P.mir[0]*.25);
    });
    cinematica(E);
    if(P.pie1) pierna(E, "L", P.pie1, P.rod1);
    if(P.pie2) pierna(E, "R", P.pie2, P.rod2);
    if(P.m1) brazo(E, P, "L", P.m1, P.d1);
    if(P.m2) brazo(E, P, "R", P.m2, P.d2);
    return E;
  }

  // =======================================================================
  // 2. DIBUJO 3D
  // =======================================================================
  // Musculos: recorridos en la pose de reposo (lado izquierdo; el derecho es el espejo).
  // [puntos, radio]. Son la ubicacion anatomica aproximada, para orientar: no una medicion.
  var MUSC = {
    ecm:       [[[.66,7.72,.42],[.42,7.0,.72],[.16,6.38,.92]], .21],
    profundos: [[[.10,7.55,1.0],[.11,7.05,.86],[.12,6.55,.86]], .25],
    nuca:      [[[.24,7.95,-.28],[.22,7.3,-.22],[.22,6.5,-.42],[.2,5.9,-.7]], .27],
    c2:        [[[.22,7.98,-.22],[.20,7.45,-.18]], .30],
    trapecio:  [[[.2,7.75,-.22],[.40,7.0,-.16],[.95,6.60,-.14],[1.75,6.42,.0]], .42],
    elevador:  [[[.56,7.5,.18],[.62,6.95,-.02],[.82,6.3,-.5]], .23],
    escalenos: [[[.52,7.35,.42],[.60,6.9,.42],[.72,6.5,.5]], .22]
  };
  function segmentos(lista){          // [["trapecio", lado(1,-1,0=los dos), intensidad]]
    var s = [];
    lista.forEach(function(x){
      var m = MUSC[x[0]];
      [1,-1].forEach(function(l){
        if(x[1] && x[1] !== l) return;
        for(var i=0;i<m[0].length-1;i++){
          var a = m[0][i], b = m[0][i+1];
          s.push([a[0]*l, a[1], a[2], m[1], b[0]*l, b[1], b[2], x[2]]);
        }
      });
    });
    return s.slice(0, 18);
  }

  var VS = "#version 300 es\nprecision highp float;\n" +
    "layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aJ;" +
    "layout(location=3) in vec4 aW; layout(location=4) in vec2 aE;" +
    "uniform vec4 uB[" + (NB*3 || 3) + "]; uniform mat4 uVP; uniform mat4 uL; uniform bool uRig;" +
    "uniform vec4 uRq; uniform vec3 uRp; uniform vec3 uRc;" +
    "out vec3 vP, vN, vR, vRN; out vec4 vS; out float vAO; flat out int vM;" +
    "vec3 rot(vec4 q, vec3 v){ vec3 t = 2.*cross(q.xyz, v); return v + q.w*t + cross(q.xyz, t); }" +
    "void main(){ vec3 p, n;" +
    " if(uRig){ p = rot(uRq, aP - uRc) + uRp; n = rot(uRq, aN); }" +
    " else { vec4 a=vec4(0.), b=vec4(0.), c=vec4(0.);" +
    "  for(int i=0;i<4;i++){ int j = int(aJ[i]+.5)*3; a += uB[j]*aW[i]; b += uB[j+1]*aW[i]; c += uB[j+2]*aW[i]; }" +
    "  vec4 h = vec4(aP,1.); p = vec3(dot(a,h),dot(b,h),dot(c,h));" +
    "  n = vec3(dot(a.xyz,aN),dot(b.xyz,aN),dot(c.xyz,aN)); }" +
    " vP = p; vN = n; vR = aP; vRN = aN; vAO = aE.x; vM = int(aE.y*255.+.5); vS = uL*vec4(p,1.);" +
    " gl_Position = uVP*vec4(p,1.); }";

  function linea(v){ return v.map(function(x){ return x.toFixed(3); }).join(","); }
  // Recortes compartidos por el pase de color y el de sombra: cuello y sisa de la
  // remera, cintura, y la linea del pelo. Se calculan sobre la pose de reposo.
  var RECORTE = !M ? "" :
    "const float LZ[8]=float[8](" + linea(M.lineaZ) + "); const float LY[8]=float[8](" + linea(M.lineaY) + ");" +
    "float hash(vec2 p){ return fract(sin(dot(p, vec2(12.99,78.23)))*43758.5); }" +
    "float ruido(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);" +
    " return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }" +
    "float pelo(vec3 r){ float y=LY[7]; if(r.z<LZ[0]) y=LY[0]; else for(int i=0;i<7;i++)" +
    " if(r.z>=LZ[i]&&r.z<LZ[i+1]) y=mix(LY[i],LY[i+1],smoothstep(0.,1.,(r.z-LZ[i])/(LZ[i+1]-LZ[i]))); return r.y-y; }" +
    // positivo = adentro de la remera
    "float remera(vec3 r){ float x=abs(r.x);" +
    " float esc = length(vec2(x/.98, (r.y-6.95)/mix(.60,1.05,smoothstep(-.25,.75,r.z)))) - 1.;" +
    " float sisa = length(vec2((x-2.60)/1.10, (r.y-5.80)/1.30)) - 1.;" +
    " return min(min(esc, sisa), min(min(r.y-.75, 7.1-r.y), 2.55-x)); }" +
    "bool fuera(int m, vec3 r){ if(m==0) return remera(r) > .16 || pelo(r) > .30 && length(vec3(abs(r.x),r.yz)-vec3(.92,8.05,.5)) > .46;" +
    " if(m==2) return pelo(r) + (ruido(vec2(atan(r.x,r.z-.3)*(r.z>1.?150.:70.),r.y*9.))-.5)*.13 < .0;" +
    " if(m==3) return remera(r) < 0.; if(m==4) return r.y < -6.2; return false; }";

  var FS = "#version 300 es\nprecision highp float; precision highp sampler2DShadow;\n" +
    "in vec3 vP, vN, vR, vRN; in vec4 vS; in float vAO; flat in int vM; out vec4 o;" +
    "uniform vec3 uOjo, uLuz, uC, uFoco; uniform sampler2DShadow uMapa; uniform vec4 uMa[18], uMb[18];" +
    "uniform int uN; uniform float uLat; uniform float uRadio;" + RECORTE +
    "float sombra(float k){ vec3 s = vS.xyz*.5+.5; if(s.x<0.||s.y<0.||s.x>1.||s.y>1.||s.z>1.) return 1.;" +
    " float a=0.; for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++)" +
    "  a += texture(uMapa, vec3(s.xy + vec2(i,j)*1.3/1024., s.z - k)); return a/9.; }" +
    "void main(){ int m=vM; if(fuera(m, vR)) discard;" +
    " vec3 N=normalize(vN), V=normalize(uOjo-vP), L=uLuz; vec3 col=uC; float bri=.18, rug=26., sss=0., tela=0.;" +
    " float ao=vAO; vec3 r=vR; float ax=abs(r.x);" +
    " if(m==0){ col=vec3(.37,.185,.115); sss=1.; bri=.13; rug=15.;" +
    "  float ru=smoothstep(.55,.0,length(vec3(ax-.50,r.y-7.82,(r.z-1.35)*.8))); col=mix(col,vec3(.56,.235,.16),ru*.45);" +
    "  float la=smoothstep(1.,.72,length(vec2(r.x/.27,(r.y-7.50-.02*cos(r.x*14.))/.088)))*step(1.3,r.z); col=mix(col,vec3(.40,.145,.12),la*.75);" +
    "  float bx=(ax-.33)/.25, by=8.475+.055*(1.-bx*bx)-.03*bx;" +
    "  float ce=smoothstep(1.,.55,abs(r.y-by)/(.052*(1.-.35*bx)))*smoothstep(1.05,.75,abs(bx))*step(1.1,r.z);" +
    "  ce*=.72+.28*ruido(vec2(r.x*70.+r.y*50.,r.y*18.)); col=mix(col,vec3(.035,.022,.016),ce*.9);" +
    "  float ba=smoothstep(8.0,7.6,r.y)*smoothstep(6.95,7.25,r.y)*smoothstep(.45,.95,r.z); col=mix(col,vec3(.30,.20,.165),ba*.42*(1.-la));" +
    "  float rp=smoothstep(-.17,.08,pelo(r)); if(r.y>7.5&&ax<.86) col=mix(col,vec3(.05,.033,.025),rp*.75); }" +
    " else if(m==1){ vec3 c0=vec3(.30,8.215,1.30); vec3 d=normalize(vec3(ax,r.yz)-c0); float a=acos(clamp(dot(d,normalize(vec3(.03,-.02,1.))),-1.,1.));" +
    "  col=vec3(.50,.46,.43); float ir=smoothstep(.50,.45,a); vec3 ic=mix(vec3(.085,.042,.018),vec3(.018,.010,.006),smoothstep(.26,.47,a));" +
    "  col=mix(col,ic,ir); col=mix(col,vec3(.004),smoothstep(.23,.20,a)); bri=.9; rug=160.; }" +
    " else if(m==2){ float h=ruido(vec2(r.x*20.+r.z*4.,r.z*3.+r.y*5.))*.55+ruido(vec2(atan(r.x,r.z-.3)*60.,r.y*9.))*.45; col=mix(vec3(.010,.007,.006),vec3(.034,.022,.016),h); bri=.05+.09*h; rug=10.;" +
    "  N=normalize(N+(h-.5)*.5*cross(N,vec3(0,1,0))); }" +
    " else if(m==3){ col=vec3(.030,.032,.037); tela=1.; float b=remera(r); col*=mix(.55,1.,smoothstep(.045,.06,b)); bri=.04; }" +
    " else if(m==4){ col=vec3(.052,.054,.060); tela=1.; bri=.04; }" +
    " else if(m==8){ float f=smoothstep(uRadio,uRadio*.15,length(vP.xz-uFoco.xz)); float s=sombra(.002);" +
    "  vec3 c=mix(vec3(.004),vec3(.030,.030,.032),s); float a=f*mix(.85,.62,s); o=vec4(pow(c,vec3(1./2.2))*a,a); return; }" +
    // musculos que trabajan: capsulas sobre la piel, con fibras
    " float mu=0.; if(m==0||m==3) for(int i=0;i<uN;i++){ vec3 a=uMa[i].xyz, b=uMb[i].xyz-a; float t=clamp(dot(r-a,b)/dot(b,b),0.,1.);" +
    "  float d=length(r-a-b*t)/uMa[i].w; vec3 e=normalize(cross(normalize(b),normalize(vRN)+vec3(.001)));" +
    "  float fi=.80+.20*sin(dot(r-a,e)*62.); mu=max(mu, smoothstep(1.,.42,d)*uMb[i].w*fi); }" +
    " float nl=dot(N,L), s=sombra(.0022+.004*(1.-clamp(nl,0.,1.))); float w=sss*.28;" +
    " float dif=clamp((nl+w)/(1.+w),0.,1.); dif*=dif>0.?mix(s,1.,w*.35*step(0.,-nl)):0.; float ocl=ao*ao;" +
    " vec3 key=vec3(2.05,1.90,1.74), cielo=mix(vec3(.10,.088,.085),vec3(.30,.33,.39),N.y*.5+.5);" +
    " vec3 li=col*(key*dif + cielo*mix(ocl,1.,.12));" +
    " li += col*sss*vec3(.55,.11,.04)*smoothstep(.45,0.,abs(nl))*s*.55;" +
    " vec3 L2=normalize(vec3(-uLat*.85,.25,-.55)); float fr=pow(1.-clamp(dot(N,V),0.,1.),3.);" +
    " li += (col*.9+.035)*vec3(.95,1.05,1.28)*clamp(dot(N,L2),0.,1.)*ao;" +
    " li += vec3(1.,.62,.36)*fr*(.10+.03*tela)*ao*clamp(N.y*.6+.7,0.,1.);" +
    " vec3 Hh=normalize(L+V); li += key*bri*pow(clamp(dot(N,Hh),0.,1.),rug)*s*step(0.,nl);" +
    " if(m==1){ li*=mix(.35,1.,smoothstep(8.36,8.20,r.y)); vec3 R=reflect(-V,N); li+=vec3(1.6)*pow(clamp(dot(R,normalize(L+vec3(0,.25,.3))),0.,1.),220.); }" +
    " if(mu>0.){ float k=mu*(m==3?.72:1.); vec3 na=vec3(1.,.195,.004); float lu=.30+.75*clamp(dif+cielo.y*.55*ocl,0.,1.);" +
    "  li=mix(li, na*lu*1.45, k*.86); li+=na*k*.16; }" +
    " li=max(vec3(0.),li*.92); li=(li*(2.51*li+.03))/(li*(2.43*li+.59)+.14); o=vec4(pow(li,vec3(1./2.2)),1.); }";
  var FSS = "#version 300 es\nprecision highp float;\nin vec3 vR; flat in int vM;" + RECORTE +
    "void main(){ if(fuera(vM, vR)) discard; }";

  var G = null;        // todo lo de WebGL, se arma la primera vez que hace falta
  function programa(gl, vs, fs){
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs],[gl.FRAGMENT_SHADER, fs]].forEach(function(x){
      var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s);
      if(!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for(var i=0;i<n;i++){ var a = gl.getActiveUniform(p, i).name; u[a.replace("[0]","")] = gl.getUniformLocation(p, a); }
    return {p:p, u:u};
  }
  function normales(P, T){
    var N = new Float32Array(P.length), i, k;
    for(i=0;i<T.length;i+=3){
      var a = T[i]*3, b = T[i+1]*3, c = T[i+2]*3;
      var ux = P[b]-P[a], uy = P[b+1]-P[a+1], uz = P[b+2]-P[a+2];
      var vx = P[c]-P[a], vy = P[c+1]-P[a+1], vz = P[c+2]-P[a+2];
      var nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
      [a,b,c].forEach(function(q){ N[q] += nx; N[q+1] += ny; N[q+2] += nz; });
    }
    for(i=0;i<N.length;i+=3){
      k = Math.sqrt(N[i]*N[i] + N[i+1]*N[i+1] + N[i+2]*N[i+2]) || 1;
      N[i] /= k; N[i+1] /= k; N[i+2] /= k;
    }
    return N;
  }
  function malla(gl, at, T){           // at: [indice, datos, componentes, normalizado]
    var v = gl.createVertexArray(); gl.bindVertexArray(v);
    at.forEach(function(a){
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, a[1], gl.STATIC_DRAW);
      gl.enableVertexAttribArray(a[0]);
      gl.vertexAttribPointer(a[0], a[2], a[1] instanceof Float32Array ? gl.FLOAT : gl.UNSIGNED_BYTE, !!a[3], 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, T, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return {v:v, n:T.length};
  }
  // objetos: una caja redondeada y un cilindro, escalados al crearlos
  function caja(gl, x, y, z, r, mat){
    var P = [], T = [], N = 7, f, i, j;
    var g = [-1,-.9,-.7,0,.7,.9,1];
    for(f=0;f<6;f++){
      var b = P.length/3, e = f >> 1, s = f & 1 ? 1 : -1;
      for(i=0;i<N;i++) for(j=0;j<N;j++){
        var c = [0,0,0]; c[e] = s; c[(e+1)%3] = g[i]; c[(e+2)%3] = g[j];
        var h = [x/2, y/2, z/2], q = [0,1,2].map(function(k){
          var a = Math.abs(c[k]) >= .7 ? (Math.abs(c[k])-.7)/.3 : 0;
          return Math.sign(c[k])*(Math.abs(c[k]) >= .7 ? h[k]-r : 0) + 0*a;
        });
        var d = uni([0,1,2].map(function(k){ return Math.abs(c[k]) >= .7 ? Math.sign(c[k])*(Math.abs(c[k])-.7)/.3 : 0; }));
        P.push(q[0]+d[0]*r, q[1]+d[1]*r, q[2]+d[2]*r);
        if(i && j){
          var A = b+(i-1)*N+j-1, B = b+i*N+j-1, C = b+i*N+j, D = b+(i-1)*N+j;
          if(s > 0) T.push(A,B,C,A,C,D); else T.push(A,C,B,A,D,C);
        }
      }
    }
    return objeto(gl, P, T, mat);
  }
  function cilindro(gl, r, l, mat){     // a lo largo de X
    var P = [], T = [], n = 22, perf = [[-l/2,0],[-l/2,r*.9],[-l/2+r*.1,r],[l/2-r*.1,r],[l/2,r*.9],[l/2,0]], i, j;
    for(i=0;i<perf.length;i++) for(j=0;j<n;j++)
      P.push(perf[i][0], Math.cos(j/n*2*Math.PI)*perf[i][1], Math.sin(j/n*2*Math.PI)*perf[i][1]);
    for(i=0;i<perf.length-1;i++) for(j=0;j<n;j++){
      var a = i*n+j, b = i*n+(j+1)%n; T.push(a,b,a+n, b,b+n,a+n);
    }
    return objeto(gl, P, T, mat);
  }
  function objeto(gl, P, T, mat){
    P = new Float32Array(P); T = new Uint16Array(T);
    var E = new Uint8Array(P.length/3*2);
    for(var i=0;i<E.length;i+=2){ E[i] = 255; E[i+1] = mat; }
    return malla(gl, [[0,P,3],[1,normales(P,T),3],[4,E,2,true]], T);
  }

  function armarGL(){
    var cv = document.createElement("canvas");
    cv.width = 960; cv.height = 720;
    var gl = cv.getContext("webgl2", {antialias:true, alpha:true, premultipliedAlpha:true, powerPreference:"high-performance"});
    if(!gl) return null;
    var g = {cv:cv, gl:gl};
    var bin = atob(M.datos), n = bin.length, by = new Uint8Array(n), i;
    for(i=0;i<n;i++) by[i] = bin.charCodeAt(i);
    var nv = M.v, o = 0;
    var pi = new Int16Array(by.buffer, 0, nv*3); o = nv*6;
    var P = new Float32Array(nv*3); for(i=0;i<P.length;i++) P[i] = pi[i]/M.esc;
    var Jn = by.subarray(o, o+nv*4); o += nv*4;
    var Wn = by.subarray(o, o+nv*4); o += nv*4;
    var ao = by.subarray(o, o+nv); o += nv;
    var mt = by.subarray(o, o+nv); o += nv;
    var T = new Uint16Array(by.slice(o).buffer), E = new Uint8Array(nv*2);
    for(i=0;i<nv;i++){ E[i*2] = ao[i]; E[i*2+1] = mt[i]; }
    g.cuerpo = malla(gl, [[0,P,3],[1,normales(P,T),3],[2,Jn,4,false],[3,Wn,4,true],[4,E,2,true]], T);
    g.suelo = objeto(gl, [-30,0,-30, 30,0,-30, 30,0,30, -30,0,30], [0,2,1,0,3,2], 8);
    g.obj = {
      asiento: caja(gl, 4.6, .5, 4.2, .16, 9), pata: caja(gl, .34, 4.1, .34, .12, 9),
      colchoneta: caja(gl, 7.2, .36, 21, .16, 9),
      mango: cilindro(gl, .15, 1.5, 9), disco: cilindro(gl, .48, .5, 9)
    };
    g.color = programa(gl, VS, FS); g.prof = programa(gl, VS, FSS);
    g.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, g.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 1024, 1024);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR],[gl.TEXTURE_MAG_FILTER, gl.LINEAR],[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
     [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
     [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]].forEach(function(x){ gl.texParameteri(gl.TEXTURE_2D, x[0], x[1]); });
    g.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, g.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, g.tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    g.B = new Float32Array(NB*12);
    // si el telefono libera la placa (app en segundo plano), se rearma solo
    cv.addEventListener("webglcontextlost", function(ev){ ev.preventDefault(); G = null; });
    return g;
  }

  // ---------- matrices (columna mayor) ----------
  function mm(a,b){
    var r = new Float32Array(16), i, j, k;
    for(i=0;i<4;i++) for(j=0;j<4;j++) for(k=0;k<4;k++) r[j*4+i] += a[k*4+i]*b[j*4+k];
    return r;
  }
  function mirar(ojo, foco){
    var f = uni(resta(foco, ojo)), s = uni(cruz(f, Math.abs(f[1]) > .99 ? [0,0,1] : [0,1,0])), u = cruz(s, f);
    return [s[0],u[0],-f[0],0, s[1],u[1],-f[1],0, s[2],u[2],-f[2],0, -punto(s,ojo),-punto(u,ojo),punto(f,ojo),1];
  }
  function perspectiva(fov, as, n, f){
    var t = 1/Math.tan(fov*RAD/2);
    return [t/as,0,0,0, 0,t,0,0, 0,0,(f+n)/(n-f),-1, 0,0,2*f*n/(n-f),0];
  }
  function orto(r, n, f){ return [1/r,0,0,0, 0,1/r,0,0, 0,0,-2/(f-n),0, 0,0,-(f+n)/(f-n),1]; }

  var FOV = 22;
  function escena(d, P, E, cam, ancho, alto){
    var g = G, gl = g.gl, i;
    if(g.cv.width < ancho || g.cv.height < alto){
      g.cv.width = Math.max(g.cv.width, ancho); g.cv.height = Math.max(g.cv.height, alto);
    }
    for(i=0;i<NB;i++){
      var q = E.q[i], x = q[0], y = q[1], z = q[2], w = q[3], t = resta(E.p[i], qv(q, CAB[i])), b = i*12;
      g.B[b] = 1-2*(y*y+z*z); g.B[b+1] = 2*(x*y-z*w); g.B[b+2] = 2*(x*z+y*w); g.B[b+3] = t[0];
      g.B[b+4] = 2*(x*y+z*w); g.B[b+5] = 1-2*(x*x+z*z); g.B[b+6] = 2*(y*z-x*w); g.B[b+7] = t[1];
      g.B[b+8] = 2*(x*z-y*w); g.B[b+9] = 2*(y*z+x*w); g.B[b+10] = 1-2*(x*x+y*y); g.B[b+11] = t[2];
    }
    // la luz principal acompana a la camara: siempre entra de costado y de arriba
    var yl = cam.yaw + (d.luz || -38), luz = uni([Math.sin(yl*RAD)*.8, .85, Math.cos(yl*RAD)*.8]);
    var rL = d.radioLuz || 9;
    var uL = mm(orto(rL, 1, 60), mirar(suma(cam.foco, por(luz, 30)), cam.foco));
    var cosas = [];
    (d.objetos ? d.objetos(P, E) : []).forEach(function(o){ cosas.push(o); });

    function pase(pr, VP, color){
      gl.useProgram(pr.p);
      gl.uniformMatrix4fv(pr.u.uVP, false, VP);
      gl.uniform4fv(pr.u.uB, g.B);
      if(color){
        gl.uniformMatrix4fv(pr.u.uL, false, uL);
        gl.uniform3fv(pr.u.uOjo, cam.ojo); gl.uniform3fv(pr.u.uLuz, luz); gl.uniform3fv(pr.u.uFoco, d.centro || [0,0,0]);
        gl.uniform1f(pr.u.uLat, Math.sign(Math.sin((yl-cam.yaw)*RAD)) || 1); gl.uniform1f(pr.u.uRadio, d.radioSuelo || 9);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, g.tex); gl.uniform1i(pr.u.uMapa, 0);
        var S = P.musc > .01 || d.muscBase ? segmentos(d.musculos || []) : [], A = new Float32Array(72), Bb = new Float32Array(72);
        S.forEach(function(s, k){
          A.set(s.slice(0,4), k*4); Bb.set(s.slice(4,7), k*4);
          Bb[k*4+3] = s[7]*lerp(d.muscBase || 0, 1, P.musc);
        });
        gl.uniform1i(pr.u.uN, S.length); gl.uniform4fv(pr.u.uMa, A); gl.uniform4fv(pr.u.uMb, Bb);
      }
      gl.uniform1i(pr.u.uRig, 0);
      gl.bindVertexArray(g.cuerpo.v); gl.drawElements(gl.TRIANGLES, g.cuerpo.n, gl.UNSIGNED_SHORT, 0);
      gl.uniform1i(pr.u.uRig, 1);
      cosas.forEach(function(o){
        gl.uniform4fv(pr.u.uRq, o.q || Q0); gl.uniform3fv(pr.u.uRp, o.p);
        if(pr.u.uRc) gl.uniform3fv(pr.u.uRc, [0,0,0]);
        if(color) gl.uniform3fv(pr.u.uC, o.c || [.05,.05,.055]);
        var m = g.obj[o.m]; gl.bindVertexArray(m.v); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
      });
      if(color){
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform4fv(pr.u.uRq, Q0); gl.uniform3fv(pr.u.uRp, [0, PISO, 0]);
        gl.bindVertexArray(g.suelo.v); gl.drawElements(gl.TRIANGLES, g.suelo.n, gl.UNSIGNED_SHORT, 0);
        gl.disable(gl.BLEND);
      }
    }
    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g.fb); gl.viewport(0, 0, 1024, 1024);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    pase(g.prof, uL, false);
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, ancho, alto); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    pase(g.color, cam.VP, true);
    gl.bindVertexArray(null);
  }

  // =======================================================================
  // 3. GUIAS EN 2D, ENCIMA
  // =======================================================================
  var ACENTO = "#ff7a00", impresion = false;
  function guias(c, cam, W2, H2, d, P, E, e, seg, grande){
    var u = W2/100;                                   // 1 % del ancho
    var tinta = impresion ? "#000" : "#f2f2f2", tenue = impresion ? "#555" : "rgba(255,255,255,.55)";
    function pr(v){
      var m = cam.VP, w = m[3]*v[0]+m[7]*v[1]+m[11]*v[2]+m[15];
      return [(m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+m[12])/w*.5*W2 + W2/2, H2/2 - (m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13])/w*.5*H2];
    }
    c.lineCap = "round"; c.lineJoin = "round";
    var o = {
      E:E, P:P, u:u, pr:pr, grande:grande, seg:seg,
      en:function(h, v){ return lleva(E, h, v); },
      // flecha con volumen de a a b (puntos 3D). k = fuerza 0..1
      flecha:function(a, b, k){
        a = pr(a); b = pr(b);
        var x = b[0]-a[0], y = b[1]-a[1], l = Math.sqrt(x*x+y*y) || 1; x /= l; y /= l;
        var g = u*(1.1 + .5*k), pu = u*4.2, an = u*2.7, e1 = [b[0]-x*pu, b[1]-y*pu];
        c.save(); c.globalAlpha = (.22 + .78*k)*lim((l/u - 5)/7, 0, 1);   // de punta no se entiende: se va
        var gr = c.createLinearGradient(a[0], a[1], b[0], b[1]);
        gr.addColorStop(0, "rgba(255,122,0,0)"); gr.addColorStop(.45, ACENTO); gr.addColorStop(1, "#ffa04d");
        c.shadowColor = "rgba(0,0,0,.55)"; c.shadowBlur = u*1.2;
        c.fillStyle = gr; c.beginPath();
        c.moveTo(a[0]-y*g*.35, a[1]+x*g*.35); c.lineTo(e1[0]-y*g, e1[1]+x*g); c.lineTo(e1[0]-y*an, e1[1]+x*an);
        c.lineTo(b[0], b[1]); c.lineTo(e1[0]+y*an, e1[1]-x*an); c.lineTo(e1[0]+y*g, e1[1]-x*g);
        c.lineTo(a[0]+y*g*.35, a[1]-x*g*.35); c.closePath(); c.fill(); c.restore();
      },
      // recorrido por puntos 3D: punteado tenue + lo ya andado en acento
      ruta:function(pts, t, sinPunta){
        pts = pts.map(pr);
        function tramo(n){ c.beginPath(); pts.slice(0, n).forEach(function(p, i){ c[i ? "lineTo" : "moveTo"](p[0], p[1]); }); c.stroke(); }
        c.save(); c.lineWidth = u*.5; c.strokeStyle = tenue; c.setLineDash([u*.2, u*1.5]); tramo(pts.length);
        c.setLineDash([]); c.strokeStyle = ACENTO; c.lineWidth = u*.8;
        var n = Math.max(1, Math.round(t*(pts.length-1))+1); tramo(n);
        var q = pts[pts.length-1], r = pts[pts.length-3], a = Math.atan2(q[1]-r[1], q[0]-r[0]);
        if(!sinPunta){ c.fillStyle = t > .97 ? ACENTO : tenue; c.beginPath(); c.moveTo(q[0]+Math.cos(a)*u*2, q[1]+Math.sin(a)*u*2);
          c.lineTo(q[0]+Math.cos(a+2.3)*u*1.7, q[1]+Math.sin(a+2.3)*u*1.7); c.lineTo(q[0]+Math.cos(a-2.3)*u*1.7, q[1]+Math.sin(a-2.3)*u*1.7); c.fill(); }
        var h = pts[n-1]; c.fillStyle = ACENTO; c.beginPath(); c.arc(h[0], h[1], u*1.05, 0, 7); c.fill(); c.restore();
      },
      // abanico entre la linea de salida y la de ahora: hace visible un giro chico
      abanico:function(piv, a, b){
        piv = pr(piv); a = pr(a); b = pr(b);
        var r = Math.hypot(a[0]-piv[0], a[1]-piv[1]), a0 = Math.atan2(a[1]-piv[1], a[0]-piv[0]), a1 = Math.atan2(b[1]-piv[1], b[0]-piv[0]);
        var dif = a1-a0; while(dif > Math.PI) dif -= 2*Math.PI; while(dif < -Math.PI) dif += 2*Math.PI;
        c.save(); c.fillStyle = "rgba(255,122,0,.26)"; c.beginPath(); c.moveTo(piv[0], piv[1]); c.arc(piv[0], piv[1], r, a0, a0+dif, dif < 0); c.fill();
        c.lineWidth = u*.45; c.strokeStyle = tenue; c.setLineDash([u*1.2, u*1.2]);
        c.beginPath(); c.moveTo(piv[0], piv[1]); c.lineTo(a[0], a[1]); c.stroke(); c.setLineDash([]);
        c.strokeStyle = ACENTO; c.lineWidth = u*.75; c.beginPath(); c.moveTo(piv[0], piv[1]);
        c.lineTo(piv[0]+Math.cos(a0+dif)*r, piv[1]+Math.sin(a0+dif)*r); c.stroke();
        c.beginPath(); c.arc(piv[0], piv[1], r, a0, a0+dif, dif < 0); c.stroke(); c.restore();
      },
      // linea punteada entre dos puntos 3D
      linea:function(a, b, fuerte){
        a = pr(a); b = pr(b); c.save(); c.lineWidth = u*(fuerte ? .7 : .45); c.strokeStyle = fuerte ? ACENTO : tenue;
        c.setLineDash(fuerte ? [] : [u*1.1, u*1.3]); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); c.restore();
      }
    };
    if(d.guia) d.guia(o);

    // carteles con linea a una parte del cuerpo
    var fu = Math.max(11.5*(W2/(c.canvas.clientWidth || W2)), u*2.75);
    if(grande && d.notas) d.notas.forEach(function(nt){
      var op = nt.mano ? lim(P.musc*1.6 - .6, 0, 1) : 1;
      if(op <= .01) return;
      c.globalAlpha = op;
      var x = nt.x*W2, y = nt.y*H2, der = nt.x > .5, li = [].concat(nt.t);
      c.font = "500 " + fu + "px Inter, system-ui, sans-serif"; c.textAlign = der ? "right" : "left"; c.textBaseline = "alphabetic";
      if(nt.a){
        var q = pr(lleva(E, nt.a[0], nt.a[1])), an = Math.max.apply(null, li.map(function(s){ return c.measureText(s).width; }));
        var x0 = der ? x-an-u*1.2 : x+an+u*1.2, y0 = y + (li.length-1)*fu*.62 - fu*.3;
        c.strokeStyle = tenue; c.lineWidth = Math.max(1, u*.22); c.beginPath(); c.moveTo(x0, y0); c.lineTo(q[0], q[1]); c.stroke();
        c.fillStyle = tinta; c.beginPath(); c.arc(q[0], q[1], u*.62, 0, 7); c.fill();
      }
      c.fillStyle = tinta;
      if(!impresion){ c.shadowColor = "rgba(0,0,0,.9)"; c.shadowBlur = u; }
      li.forEach(function(s, i){ c.fillText(s, x, y + i*fu*1.24); });
      c.shadowBlur = 0; c.globalAlpha = 1;
    });

    // la fase, con su barra: cuanto falta para el proximo cambio
    if(e.fase || e.cuenta){
      var ff = grande ? Math.max(16*(W2/(c.canvas.clientWidth || W2)), u*3.1) : u*4.7, t = e.fase.charAt(0).toUpperCase() + e.fase.slice(1);
      c.font = "600 " + ff + "px Inter, system-ui, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle";
      var cu = e.cuenta ? "  " + e.cuenta : "", an2 = c.measureText(t+cu).width + ff*1.7, al = ff*(grande ? 2.7 : 2), yb = H2 - al*.5 - u*2.2;
      c.fillStyle = impresion ? "#fff" : "rgba(10,10,10,.80)"; c.beginPath();
      if(c.roundRect) c.roundRect(W2/2-an2/2, yb-al/2, an2, al, al/2); else c.rect(W2/2-an2/2, yb-al/2, an2, al);
      c.fill(); c.save(); c.clip(); c.fillStyle = "rgba(255,122,0,.62)";
      c.fillRect(W2/2-an2/2, yb-al/2, an2*e.av, al); c.restore();
      c.fillStyle = impresion ? "#000" : "#fff"; c.fillText(t+cu, W2/2, yb+ff*.04);
    }
  }

  // =======================================================================
  // 4. EJERCICIOS
  // =======================================================================
  var PISO = -8.2;
  function con(a, b){ var r = {}, k; for(k in a) r[k] = a[k]; for(k in b) r[k] = b[k]; return r; }
  function esp(v){ return [-v[0], v[1], v[2]]; }
  function mano(en, p, dedos, palma, codo, conQ){ return {en:en, p:p, dedos:dedos, palma:palma, codo:codo, con:conQ || "centro"}; }
  function otra(m){ return {en:m.en, p:esp(m.p), dedos:esp(m.dedos), palma:esp(m.palma), codo:esp(m.codo), con:m.con}; }

  var BASE = {p:[0,0,0], r:[0,0,0], esp:[0,0,0], cu:[0,0,0], ca:[0,0,0], hom:[0,0], homAd:0, d1:.28, d2:.28,
              oj:0, mir:[0,0], fz:0, musc:0, rod1:[.12,0,1], rod2:[-.12,0,1]};
  // --- de pie, brazos al costado
  var COLGADA = mano("raiz", [2.35,-.05,.35], [.05,-1,.12], [-1,0,0], [.35,0,-1]);
  var DE_PIE = con(BASE, {pie1:{p:[1.15,-7.46,.0]}, pie2:{p:[-1.15,-7.46,.0]}, m1:COLGADA, m2:otra(COLGADA)});
  // --- sentado en una banqueta, manos en los muslos
  var SENTADO_Y = -4.15;
  var MUSLO = mano("mundo", [1.42,-1.98,3.0], [-.18,-.12,1], [0,-1,0], [.75,.1,-1]);
  var SENTADO = con(BASE, {p:[0,SENTADO_Y,0], r:[-3,0,0], esp:[5,0,0], cu:[2,0,0], ca:[-4,0,0],
    pie1:{p:[1.35,-7.46,4.15]}, pie2:{p:[-1.35,-7.46,4.15]}, rod1:[.1,1,.6], rod2:[-.1,1,.6],
    m1:MUSLO, m2:otra(MUSLO), d1:.12, d2:.12});
  function banqueta(){
    var c = [.105,.085,.07], y = -4.35, l = [{m:"asiento", p:[0,y,.35], c:c}];
    [[-1.9,-1.35],[1.9,-1.35],[-1.9,2.05],[1.9,2.05]].forEach(function(q){ l.push({m:"pata", p:[q[0],-6.3,q[1]], c:[.05,.045,.042]}); });
    return l;
  }
  var SILLA = mano("mundo", [-2.42,-4.2,.4], [.22,-1,.1], [1,.1,0], [-1,0,-.5]);
  // --- acostado. La cabeza queda hacia -Z
  var LADOS = mano("raiz", [2.55,-.1,-.35], [.1,-1,0], [0,0,-1], [1,0,.15]);
  var ARRIBA = con(BASE, {p:[0,-8.72,0], r:[-90,0,0], cu:[-13,0,0], ca:[9,0,0], m1:LADOS, m2:otra(LADOS), d1:.2, d2:.2,
    pie1:{p:[1.15,-7.5,9.2], a:-62}, pie2:{p:[-1.15,-7.5,9.2], a:-62}, rod1:[0,1,0], rod2:[0,1,0]});
  var LADOS_AB = mano("raiz", [2.55,-.1,1.0], [.1,-1,0], [0,0,1], [1,0,-.15]);
  var ABAJO = con(BASE, {p:[0,-6.75,0], r:[90,0,0], cu:[4,0,0], ca:[6,0,0], m1:LADOS_AB, m2:otra(LADOS_AB), d1:.2, d2:.2,
    pie1:{p:[1.15,-7.35,-8.6], a:150}, pie2:{p:[-1.15,-7.35,-8.6], a:150}, rod1:[0,-1,0], rod2:[0,-1,0]});
  // Acomoda el cuello hasta que la cabeza toque la colchoneta: en "no se despega" no puede flotar.
  var NUCA_PTS = [[0,7.9,-.42],[0,8.15,-.52],[0,8.4,-.57],[0,8.65,-.55],[0,8.9,-.42]], CARA_PTS = [[0,8.6,1.60],[0,8.8,1.60],[0,8.95,1.5],[0,7.93,1.92]];
  function apoyar(P, pts){
    var a = -45, b = 45, boca = pts === CARA_PTS, i, m, E, y;
    P = con(P, {m1:null, m2:null, pie1:null, pie2:null});
    for(i=0;i<22;i++){
      m = (a+b)/2; E = esqueleto(con(P, {cu:[m, P.cu[1], P.cu[2]]}));
      y = Math.min.apply(null, pts.map(function(v){ return lleva(E, "head", v)[1]; }));
      if((y > PISO + .37) !== boca) b = m; else a = m;
    }
    return [m, P.cu[1], P.cu[2]];
  }
  function apoyada(P, pts){ return con(P, {cu:apoyar(P, pts)}); }
  function colchoneta(){ return [{m:"colchoneta", p:[0,PISO+.18,.5], c:[.026,.028,.034]}]; }

  var CAM_SENT = {foco:[0,2.75,.45], dist:17.5, pitch:4};
  function camSent(yaw, mas){ return con(con(CAM_SENT, {yaw:yaw}), mas || {}); }
  // recorrido de un punto entre dos poses, para dibujarlo
  function camino(d, i, j, h, v){
    var k = "_c" + i + j + h;
    if(!d[k]){ d[k] = []; for(var s=0;s<=18;s++) d[k].push(lleva(esqueleto(mezcla(resolver(d)[i], resolver(d)[j], s/18)), h, v)); }
    return d[k];
  }
  var MENTON = [0,7.28,1.55], NARIZ = [0,7.95,1.95], CORONA = [0,9.55,.45], NUCA = [0,8.2,-.55], FRENTE = [0,8.72,1.68], OREJA = [.98,8.05,.5];

  var EJ = {};
  // ---------- movilidad ----------
  EJ["retraccion"] = {
    cam:camSent(62), objetos:banqueta, musculos:[["profundos",0,1],["nuca",0,.55]],
    poses:[ con(SENTADO, {cu:[17,0,0], ca:[-19,0,0]}), con(SENTADO, {cu:[-11,0,0], ca:[11,0,0], musc:1}) ],
    fases:[[1,1.3,"mentón atrás"],[1,1.6,"sostené"],[0,1.3,"soltá"],[0,.8,""]], quieto:1,
    guia:function(o){
      var a = camino(this, 0, 1, "head", [0,7.95,1.95]), b = o.en("head", [0,7.95,1.95]);
      o.ruta(a.map(function(p){ return suma(p, [0,0,.0]); }), avance(a, b));
      var s = a[0]; o.linea(suma(s,[0,1.7,0]), suma(s,[0,-1.7,0]));
    },
    notas:[{a:["head",[.3,8.22,1.65]], x:.03, y:.13, t:["la mirada","sigue al frente"]},
           {a:["head",[.2,8.5,-.5]], x:.97, y:.13, t:["la cabeza va","hacia atrás,","no hacia abajo"]}]
  };
  EJ["flexion"] = {
    cam:camSent(108), objetos:banqueta, musculos:[["nuca",0,1],["trapecio",0,.45]],
    poses:[ con(SENTADO, {}), con(SENTADO, {esp:[8,0,0], cu:[26,0,0], ca:[24,0,0], mir:[12,0], oj:.35, musc:1}) ],
    fases:[[1,1.8,"mentón al pecho"],[1,1.6,"sentí la nuca"],[0,1.8,"volvé despacio"],[0,.7,""]], quieto:1,
    guia:function(o){ var a = camino(this, 0, 1, "head", CORONA); o.ruta(a, avance(a, o.en("head", CORONA))); },
    notas:[{a:["neck02",[0,7.2,-.25]], x:.96, y:.30, t:["estira","atrás"]}]
  };
  EJ["extension"] = {
    cam:camSent(66), objetos:banqueta, musculos:[["ecm",0,.8],["profundos",0,.7]],
    poses:[ con(SENTADO, {}), con(SENTADO, {cu:[-20,0,0], ca:[-24,0,0], mir:[-10,0], musc:1}) ],
    fases:[[1,1.8,"mirá arriba"],[1,1.1,"hasta cómodo"],[0,1.8,"volvé"],[0,.7,""]], quieto:1,
    guia:function(o){ var a = camino(this, 0, 1, "head", NARIZ); o.ruta(a, avance(a, o.en("head", NARIZ))); },
    notas:[{a:["neck02",[.2,7.1,.95]], x:.96, y:.46, t:["lento y","relajado"]}]
  };
  EJ["inclinacion"] = {
    cam:camSent(0), objetos:banqueta, musculos:[["trapecio",-1,1],["escalenos",-1,.8]], otros:[["trapecio",1,1],["escalenos",1,.8]],
    poses:[ con(SENTADO, {}), con(SENTADO, {cu:[0,20,0], ca:[0,15,0], musc:1}), con(SENTADO, {cu:[0,-20,0], ca:[0,-15,0], musc:1}) ],
    fases:[[1,1.5,"oreja al hombro"],[1,.9,""],[0,1.4,"volvé"],[2,1.5,"el otro lado"],[2,.9,""],[0,1.4,"volvé"]], quieto:1,
    guia:function(o){
      [[0,1],[0,2]].forEach(function(q){
        var a = camino(this, q[0], q[1], "head", CORONA), dir = o.P.cu[1]*(q[1] === 1 ? 1 : -1);
        o.ruta(a, dir > 0 ? avance(a, o.en("head", CORONA)) : 0);
      }, this);
    },
    notas:[{a:["shoulder01.R",[-1.6,6.55,.2]], x:.03, y:.42, t:["el hombro","no sube"]},
           {a:["head",[.95,8.1,.5]], x:.97, y:.14, t:["la oreja baja","al hombro"]}]
  };
  EJ["rotacion"] = {
    cam:camSent(0, {pitch:9}), objetos:banqueta, musculos:[["ecm",-1,1],["elevador",1,.8]], otros:[["ecm",1,1],["elevador",-1,.8]],
    poses:[ con(SENTADO, {}), con(SENTADO, {cu:[0,0,34], ca:[0,0,30], mir:[0,10], musc:1}), con(SENTADO, {cu:[0,0,-34], ca:[0,0,-30], mir:[0,-10], musc:1}) ],
    fases:[[1,1.5,"mirá a un lado"],[1,.9,""],[0,1.3,"al centro"],[2,1.5,"al otro lado"],[2,.9,""],[0,1.3,"al centro"]], quieto:1,
    guia:function(o){
      [[0,1],[0,2]].forEach(function(q){
        var v = [0,9.75,1.5], a = camino(this, q[0], q[1], "head", v), dir = o.P.cu[2]*(q[1] === 1 ? 1 : -1);
        o.ruta(a, dir > 0 ? avance(a, o.en("head", v)) : 0);
      }, this);
    },
    notas:[{a:["head",[.3,8.2,1.65]], x:.97, y:.14, t:["mirá por encima","del hombro"]},
           {a:["shoulder01.R",[-1.6,6.5,.3]], x:.03, y:.42, t:["los hombros","quedan quietos"]}]
  };

  // ---------- isometricos: la mano frena lo que empuja la cabeza y nada se mueve ----------
  var FASES_ISO = [[1,.7,"empujá"],[1,2,"sostené"],[0,.6,"soltá"],[0,1,""]];
  function sostenido(cartel){           // 60 s seguidos: entra, sostiene, suelta
    return function(total){ return [[1,1,"empujá"],[1,total-2,cartel || "sostené"],[0,1,"soltá"]]; };
  }
  // flecha de la cabeza y flecha de la mano, enfrentadas
  function pulso(o){ return o.P.fz*(.92 + .08*Math.sin(o.seg*7)); }
  var M_FRENTE = mano("cabeza", [0,8.72,1.72], [-1,.22,-.12], [0,-.12,-1], [1,-.75,.45]);
  EJ["iso-flexion"] = {
    cam:camSent(56), objetos:banqueta, musculos:[["ecm",0,1],["profundos",0,.8]], muscBase:.15,
    poses:[ con(SENTADO, {m1:M_FRENTE, hom:[9,0], d1:.05}), con(SENTADO, {m1:M_FRENTE, hom:[9,0], d1:.05, fz:1, musc:1}) ],
    fases:FASES_ISO, quieto:1,
    guia:function(o){ var k = pulso(o);
      o.flecha(o.en("head",[0,9.75,-.5-.25*k]), o.en("head",[0,9.75,1.3+.25*k]), k);
      o.flecha(o.en("head",[0,8.6,4.3]), o.en("head",[0,8.6,2.55-.15*k]), k); },
    notas:[{x:.04, y:.12, t:["la cabeza","empuja adelante"], a:["head",[0,9.4,.4]]},
           {a:["wrist.L",[5.4,2.3,2.8]], x:.97, y:.14, t:["palma en la frente:","la mano frena"]},
           {a:["neck02",[.5,7.1,.5]], x:.04, y:.47, t:["el cuello","no se mueve"]}]
  };
  var M_NUCA = mano("cabeza", [0,8.35,-.62], [-1,.12,.12], [0,.05,1], [1,-.15,-.15]);
  EJ["iso-extension"] = {
    cam:camSent(118), objetos:banqueta, musculos:[["nuca",0,1],["trapecio",0,.6]], muscBase:.15,
    poses:[ con(SENTADO, {m1:M_NUCA, d1:.1, hom:[8,0]}), con(SENTADO, {m1:M_NUCA, d1:.1, hom:[8,0], fz:1, musc:1}) ],
    fases:FASES_ISO, quieto:1,
    guia:function(o){ var k = pulso(o);
      o.flecha(o.en("head",[0,9.75,1.5+.25*k]), o.en("head",[0,9.75,-.3-.25*k]), k);
      o.flecha(o.en("head",[0,8.4,-3.4]), o.en("head",[0,8.4,-1.5+.15*k]), k); },
    notas:[{x:.96, y:.12, t:["la cabeza","empuja atrás"], a:["head",[0,9.4,.4]]},
           {a:["wrist.L",[5.4,2.3,2.8]], x:.04, y:.13, t:["mano en la nuca:","la mano frena"]},
           {a:["neck02",[.4,7.1,.2]], x:.96, y:.46, t:["el cuello","no se mueve"]}]
  };
  var M_SIEN = mano("cabeza", [.98,8.5,.75], [-.12,1,-.12], [-1,-.05,0], [1,-.8,.25]);
  EJ["iso-lateral"] = {
    cam:camSent(8), objetos:banqueta, musculos:[["escalenos",1,1],["ecm",1,.9],["trapecio",1,.7]], muscBase:.15,
    poses:[ con(SENTADO, {m1:M_SIEN, hom:[12,0], d1:.06}), con(SENTADO, {m1:M_SIEN, hom:[12,0], d1:.06, fz:1, musc:1}) ],
    fases:FASES_ISO, quieto:1, real:sostenido("sostené"),
    guia:function(o){ var k = pulso(o);
      o.flecha(o.en("head",[-.9-.2*k,9.8,.5]), o.en("head",[.9+.25*k,9.8,.5]), k);
      o.flecha(o.en("head",[3.6,8.5,.8]), o.en("head",[1.75-.12*k,8.5,.8]), k); },
    notas:[{x:.04, y:.12, t:["la cabeza empuja","contra la mano"], a:["head",[0,9.4,.4]]},
           {a:["wrist.L",[5.4,2.3,2.8]], x:.97, y:.14, t:["palma al costado:","la mano frena"]},
           {a:["neck02",[-.5,7.1,.5]], x:.04, y:.46, t:["el cuello","no se mueve"]}]
  };
  EJ["iso-lateral-der"] = espejo(EJ["iso-lateral"]);

  // ---------- extensores profundos: yemas de las dos manos bajo el craneo ----------
  var M_C2 = mano("cabeza", [.24,7.72,-.36], [-.72,.42,-.28], [-.25,0,1], [1,-.12,.35], "yemas");
  EJ["ext-c2"] = {
    cam:camSent(152, {foco:[0,3.2,.1], dist:13.5, pitch:5}), objetos:banqueta, musculos:[["c2",0,1],["nuca",0,.7]], muscBase:.2,
    poses:[ con(SENTADO, {m1:M_C2, m2:otra(M_C2), d1:.12, d2:.12, hom:[6,6]}),
            con(SENTADO, {m1:M_C2, m2:otra(M_C2), d1:.12, d2:.12, hom:[6,6], fz:1, musc:1}) ],
    fases:[[1,.8,"empujá atrás"],[1,3.4,"sostené 10 s"],[0,.6,"soltá"],[0,1.2,""]], quieto:1,
    real:function(){ return [[1,.8,"empujá atrás"],[1,9.2,"sostené",1],[0,.8,"soltá"],[0,4.2,"descansá",1]]; },
    guia:function(o){ var k = pulso(o);
      o.flecha(o.en("head",[0,8.95,.3]), o.en("head",[0,8.95,-1.5-.3*k]), k); },
    notas:[{x:.96, y:.11, t:["la nuca","empuja atrás"], a:["head",[0,9.0,-.3]]},
           {a:["finger2-3.L",[5.34,1.72,3.65]], x:.03, y:.13, t:["yemas justo","debajo del cráneo"]},
           {a:["neck02",[-.45,6.95,.0]], x:.96, y:.50, t:["no se mueve","nada"]}]
  };

  // ---------- flexores profundos, acostado ----------
  var RODILLAS = {pie1:{p:[1.2,-7.46,6.0]}, pie2:{p:[-1.2,-7.46,6.0]}, rod1:[0,1,0], rod2:[0,1,0]};
  var BOCA_ARRIBA = con(ARRIBA, RODILLAS);
  EJ["ccf"] = {
    cam:{foco:[0,-6.75,-5.9], dist:14.5, yaw:-84, pitch:7}, luz:32, objetos:colchoneta, centro:[0,0,-4], musculos:[["profundos",0,1]], muscBase:.12, acostado:true,
    poses:[ apoyada(con(BOCA_ARRIBA, {ca:[4,0,0]}), NUCA_PTS), apoyada(con(BOCA_ARRIBA, {ca:[31,0,0], mir:[8,0], musc:1}), NUCA_PTS) ],
    fases:[[1,1.6,"cabeceá «sí»"],[1,3.4,"sostené 10 s"],[0,1.4,"soltá"],[0,1,""]], quieto:1,
    real:function(){ return [[1,1.6,"cabeceá «sí»"],[1,8.4,"sostené",1],[0,1.4,"soltá"],[0,3.6,"descansá",1]]; },
    guia:function(o){
      var K = resolver(this), E0 = this._E0 || (this._E0 = esqueleto(K[0])), piv = [0,8.0,.5];
      // la linea de la cara: adonde apuntaba y adonde apunta
      o.abanico(o.en("head", piv), suma(o.en("head", piv), resta(lleva(E0,"head",[0,8.3,2.55]), lleva(E0,"head",piv))), o.en("head",[0,8.3,2.55]));
    },
    notas:[{a:["head",MENTON], x:.97, y:.12, t:["mentón","hacia adentro"]},
           {a:["head",[0,8.5,-.42]], x:.03, y:.80, t:["la cabeza","no se despega"]}]
  };

  // ---------- resistencia ----------
  var ESTIRADAS = {pie1:{p:[1.1,-7.62,8.6], a:-70}, pie2:{p:[-1.1,-7.62,8.6], a:-70}};
  EJ["elev-supino"] = {
    cam:{foco:[0,-6.6,-4.9], dist:16.5, yaw:-76, pitch:9}, luz:34, objetos:colchoneta, centro:[0,0,-3], musculos:[["ecm",0,1],["profundos",0,1]], acostado:true,
    poses:[ apoyada(con(ARRIBA, ESTIRADAS), NUCA_PTS), con(con(ARRIBA, ESTIRADAS), {esp:[4,0,0], cu:[30,0,0], ca:[26,0,0], mir:[6,0], musc:1}) ],
    fases:[[1,1.5,"despegá la cabeza"],[1,.9,"un instante"],[0,1.7,"bajá controlando"],[0,.7,""]], quieto:1,
    guia:function(o){ var a = camino(this, 0, 1, "head", CORONA); o.ruta(a, avance(a, o.en("head", CORONA))); },
    notas:[{a:["head",MENTON], x:.97, y:.12, t:["mentón","al pecho"]}, {x:.03, y:.80, t:["boca arriba,","sin almohada"]}]
  };
  EJ["elev-prono"] = {
    cam:{foco:[0,-6.6,4.9], dist:16.5, yaw:-104, pitch:9}, luz:40, objetos:colchoneta, centro:[0,0,3], musculos:[["nuca",0,1],["trapecio",0,.6]], acostado:true,
    poses:[ apoyada(con(ABAJO, {ca:[44,0,0]}), CARA_PTS), con(ABAJO, {esp:[-5,0,0], cu:[-30,0,0], ca:[36,0,0], musc:1}) ],
    fases:[[1,1.5,"despegá la cabeza"],[1,.9,"un instante"],[0,1.7,"bajá controlando"],[0,.7,""]], quieto:1,
    guia:function(o){ var a = camino(this, 0, 1, "head", CORONA); o.ruta(a, avance(a, o.en("head", CORONA))); },
    notas:[{a:["neck02",[0,7.2,-.25]], x:.03, y:.12, t:["sin tirar","el cuello atrás"]}, {x:.97, y:.12, t:["boca abajo,","la frente apoyada"]}]
  };

  // ---------- trapecio superior ----------
  function conPesa(dy){ return mano("raiz", [2.55,.0+dy,.35], [.04,-1,.05], [-1,0,0], [.3,0,-1]); }
  function mancuernas(P, E){
    var l = [];
    ["L","R"].forEach(function(s){
      var i = H["wrist."+s], q = E.q[i], g = MANO[s], c = suma(E.p[i], qv(q, resta(suma(g.centro, por(g.palma, .06)), CAB[i])));
      var eje = uni(cruz(qv(q, g.dedos), qv(q, g.palma))), qq = qmarco([1,0,0],[0,1,0], eje, [0,1,.01]);
      l.push({m:"mango", p:c, q:qq, c:[.30,.30,.31]});
      [-1,1].forEach(function(k){ l.push({m:"disco", p:suma(c, por(eje, k*.78)), q:qq, c:[.035,.036,.04]}); });
    });
    return l;
  }
  EJ["encogimientos"] = {
    cam:{foco:[0,3.5,0], dist:32, yaw:158, pitch:5}, objetos:mancuernas, radioLuz:11, musculos:[["trapecio",0,1],["elevador",0,.6]], muscBase:.15,
    poses:[ con(DE_PIE, {m1:conPesa(0), m2:otra(conPesa(0)), d1:.95, d2:.95, hom:[-3,-3]}),
            con(DE_PIE, {m1:conPesa(.62), m2:otra(conPesa(.62)), d1:.95, d2:.95, hom:[21,21], musc:1}) ],
    fases:[[1,1.2,"subí los hombros"],[1,.7,""],[0,1.7,"bajá controlando"],[0,.6,""]], quieto:1,
    guia:function(o){ var k = o.P.musc;
      [1,-1].forEach(function(s){ o.flecha([s*2.75,6.1+.3*k,.2], [s*2.75,7.7+.5*k,.2], .25+.75*k); }); },
    notas:[{a:["shoulder01.R",[-1.7,6.5,0]], x:.97, y:.13, t:["hombros hacia","las orejas"]},
           {a:["lowerarm01.L",[3.7,3.9,.1]], x:.03, y:.62, t:["brazos","estirados"]}]
  };

  // ---------- estiramientos ----------
  function estirar(total){ return [[1,3,"llevá despacio"],[1,total-5.5,"sostené",1],[0,2.5,"volvé despacio"]]; }
  var M_CORONA = mano("cabeza", [-.30,9.28,.55], [-1,-.30,.05], [.25,-1,0], [1,.35,.1]);
  EJ["est-trapecio"] = {
    cam:camSent(0, {foco:[0,1.75,.4], dist:23}), objetos:banqueta, musculos:[["trapecio",-1,1],["ecm",-1,.45]], real:estirar,
    poses:[ con(SENTADO, {m1:MUSLO, m2:SILLA, d2:.7}),
            con(SENTADO, {esp:[4,7,0], cu:[9,19,7], ca:[7,12,8], hom:[10,-4], m1:M_CORONA, m2:SILLA, d1:.16, d2:.7, oj:.9, musc:1}) ],
    fases:[[1,2.2,"cabeza al costado"],[1,2.6,"sostené"],[0,2,"volvé"],[0,.6,""]], quieto:1,
    notas:[{a:["wrist.L",[5.45,2.25,2.75]], x:.97, y:.12, mano:true, t:["la mano acompaña,","no tira"]},
           {a:["wrist.R",[-5.1,2.6,2.2]], x:.03, y:.80, t:["la otra mano","agarra la silla"]},
           {a:["neck01",[-.95,6.75,0]], x:.03, y:.20, t:["estira acá"]}]
  };
  var M_CLAV = mano("pecho", [-.62,6.12,1.02], [-1,.30,-.18], [0,.1,-1], [1,-.9,.5]);
  EJ["est-escalenos"] = {
    cam:camSent(-10, {dist:16}), objetos:banqueta, musculos:[["escalenos",-1,1],["ecm",-1,.6]], real:estirar,
    poses:[ con(SENTADO, {m1:M_CLAV, d1:.08}),
            con(SENTADO, {cu:[-8,20,4], ca:[-5,13,3], m1:M_CLAV, d1:.08, musc:.8}),
            con(SENTADO, {cu:[-9,19,14], ca:[-6,12,14], m1:M_CLAV, d1:.08, oj:.8, musc:1}) ],
    fases:[[1,1.9,"oreja al hombro"],[2,1.3,"girá despacio"],[2,2,"sostené"],[0,2,"volvé"],[0,.6,""]], quieto:2,
    notas:[{a:["wrist.L",[5.4,2.3,2.8]], x:.97, y:.50, t:["mano en la clavícula","del otro lado"]},
           {a:["head",[0,9.3,.5]], x:.97, y:.12, t:["cabeza un","poco atrás"]},
           {a:["neck02",[-.6,7.0,.45]], x:.03, y:.20, t:["estira acá"]}]
  };
  EJ["est-elevador"] = {
    cam:camSent(158, {foco:[0,1.75,.2], dist:23}), objetos:banqueta, musculos:[["elevador",-1,1],["trapecio",-1,.4]], real:estirar,
    poses:[ con(SENTADO, {m1:MUSLO, m2:SILLA, d2:.7}),
            con(SENTADO, {esp:[8,5,0], cu:[24,9,16], ca:[14,6,16], hom:[10,-4], m1:mano("cabeza", [-.1,9.22,.15], [-.75,-.1,-.75], [0,-1,.1], [1,.2,.45]), m2:SILLA, d1:.16, d2:.7, mir:[10,0], oj:.6, musc:1}) ],
    fases:[[1,2.3,"mentón al pecho, girá"],[1,2.6,"sostené"],[0,2,"volvé"],[0,.6,""]], quieto:1,
    notas:[{a:["wrist.L",[5.45,2.25,2.75]], x:.03, y:.12, mano:true, t:["mano arriba de","la cabeza, no tira"]},
           {a:["wrist.R",[-5.1,2.6,2.2]], x:.97, y:.80, t:["la otra mano","agarra la silla"]},
           {a:["neck01",[-.7,6.6,-.35]], x:.97, y:.20, t:["estira acá"]}]
  };
  EJ["est-trapecio-2"] = espejo(EJ["est-trapecio"]);
  EJ["est-escalenos-2"] = espejo(EJ["est-escalenos"]);

  // ---------- caminar: el paso se calcula, no va de pose a pose ----------
  EJ["caminar"] = {
    cam:{foco:[0,-.5,0], dist:53, yaw:52, pitch:6}, radioLuz:13, radioSuelo:10, objetos:null, musculos:[],
    poses:[DE_PIE], fases:[[0,1.1,"caminá"]], quieto:0, sinBarra:true,
    mover:function(P, t){
      var w = t/1.1*2*Math.PI, R = con(P, {});
      function pie(f, x){                       // apoyo: el pie va hacia atras; vuelo: vuelve por arriba
        f = ((f/(2*Math.PI)) % 1 + 1) % 1;
        if(f < .6){ var a = f/.6; return {p:[x, -7.46 + .42*Math.pow(Math.max(0,(a-.62)/.38),2), 2.0 - 4.1*a], a: a < .14 ? -16*(1-a/.14) : a > .62 ? 34*(a-.62)/.38 : 0}; }
        var b = (f-.6)/.4, s = b*b*(3-2*b);
        return {p:[x, -7.46 + .42*(1-b) + .75*Math.sin(Math.PI*b)*(1-.35*b), -2.1 + 4.1*s], a: lerp(34, -16, Math.min(1, b*1.35))};
      }
      R.pie1 = pie(w, .62); R.pie2 = pie(w + Math.PI, -.62);
      R.p = [.14*Math.sin(w - .9), -.16 + .07*Math.cos(2*w - 1.3), 0];
      R.r = [2, -1.4*Math.sin(w - .9), 5*Math.cos(w)]; R.esp = [0, 1.4*Math.sin(w - .9), -10*Math.cos(w)];
      R.cu = [1,0,3*Math.cos(w)]; R.ca = [-3,0,2*Math.cos(w)];
      var s = Math.cos(w);
      R.m1 = mano("pecho", [2.5, .35+.3*s*s, .5-1.9*s], [.0,-1,.25-.5*s], [-1,0,-.1], [.35,-.1,-1]);
      R.m2 = mano("pecho", [-2.5, .35+.3*s*s, .5+1.9*s], [.0,-1,.25+.5*s], [1,0,-.1], [-.35,-.1,-1]);
      return R;
    },
    notas:[{x:.04, y:.12, t:["pará y caminá","unos minutos"]}]
  };

  // el otro lado del cuerpo: todo en espejo
  function espejo(d){
    var r = con(d, {cam:con(d.cam, {yaw:-d.cam.yaw}), luz:-(d.luz || -38), espejado:true});
    function ej(P){
      var q = con(P, {});
      ["r","esp","cu","ca"].forEach(function(k){ q[k] = [P[k][0], -P[k][1], -P[k][2]]; });
      q.p = esp(P.p); q.mir = [P.mir[0], -P.mir[1]]; q.hom = [P.hom[1], P.hom[0]];
      q.m1 = otra(P.m2); q.m2 = otra(P.m1); q.d1 = P.d2; q.d2 = P.d1;
      q.pie1 = con(P.pie2, {p:esp(P.pie2.p)}); q.pie2 = con(P.pie1, {p:esp(P.pie1.p)});
      q.rod1 = esp(P.rod2); q.rod2 = esp(P.rod1);
      return q;
    }
    r.poses = d.poses.map(ej);
    r.musculos = d.musculos.map(function(m){ return [m[0], -m[1], m[2]]; });
    r.notas = d.notas.map(function(n){
      var h = n.a && [n.a[0].replace(/\.(L|R)$/, function(_, s){ return s === "L" ? ".R" : ".L"; }), esp(n.a[1])];
      return {a:h, x:1-n.x, y:n.y, t:n.t, mano:n.mano};
    });
    if(d.guia) r.guia = function(o){
      var en = o.en, p2 = con(o, {en:function(h, v){ return en(h, esp(v)); }});
      d.guia.call(r, p2);
    };
    return r;
  }

  // =======================================================================
  // 5. TIEMPO
  // =======================================================================
  function mezcla(a, b, t){
    if(typeof a === "number" && typeof b === "number") return lerp(a, b, t);
    if(Array.isArray(a) && Array.isArray(b)) return a.map(function(x, i){ return lerp(x, b[i], t); });
    if(a && b && typeof a === "object" && typeof b === "object"){
      var r = {}, k; for(k in a) r[k] = b[k] === undefined ? a[k] : mezcla(a[k], b[k], t); return r;
    }
    return t < .5 ? a : b;
  }
  // Una mano que cambia de ancla (del muslo a la cabeza) se mezcla en el mundo, por un arco:
  // las dos puntas se llevan a coordenadas del mundo y la curva la aleja del cuerpo.
  function aMundo(m, E){
    if(m.en === "mundo") return m;
    var h = ANCLA[m.en], q = E.q[H[h]];
    return {en:"mundo", p:lleva(E, h, m.p), dedos:qv(q, m.dedos), palma:qv(q, m.palma), codo:m.codo, con:m.con};
  }
  function interpolar(A, B, t){
    var P = mezcla(A, B, t);
    ["m1","m2"].forEach(function(k){
      if(!A[k] || !B[k] || A[k].en === B[k].en || t <= 0 || t >= 1) return;
      var E = esqueleto(con(P, {m1:null, m2:null}));
      var a = aMundo(A[k], E), b = aMundo(B[k], E), s = k === "m1" ? 1 : -1, g = Math.sin(Math.PI*t);
      P[k] = mezcla(a, b, t);
      P[k].p = suma(P[k].p, [s*1.9*g, .5*g, 1.3*g]);
      P[k].dedos = suma(P[k].dedos, [0, .55*g, .25*g]);
      P[k].palma = suma(P[k].palma, [-s*.5*g, 0, 0]);
      P[k].con = "centro";
    });
    return P;
  }
  function resolver(d){ return d.poses; }
  function curva(t){ return t < .5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2; }     // ease-in-out
  // cuanto del recorrido lleva andado un punto
  function avance(pts, q){
    var m = 1e9, k = 0;
    pts.forEach(function(p, i){ var l = largo(resta(p, q)); if(l < m){ m = l; k = i; } });
    return k/(pts.length-1);
  }
  function estado(d, seg, F){
    var total = 0, i;
    for(i=0;i<F.length;i++) total += F[i][1];
    var t = seg % total, prev = F[F.length-1][0];
    for(i=0;i<F.length;i++){
      if(t < F[i][1]) break;
      t -= F[i][1]; prev = F[i][0];
    }
    i = Math.min(i, F.length-1);
    var k = lim(t/F[i][1], 0, 1);
    return {a:prev, b:F[i][0], t:curva(k), av:k, fase:F[i][2] || "", cuenta:F[i][3] ? Math.ceil(F[i][1]-t) : 0};
  }
  // lo que hace que parezca viva: respira, parpadea, y tiembla apenas cuando hace fuerza
  function vida(P, t){
    var r = Math.sin(t*1.5), R = con(P, {});
    R.esp = suma(P.esp, [-.55*r, 0, 0]); R.cu = suma(P.cu, [.35*r, 0, 0]);
    R.hom = [P.hom[0] + .7*r, P.hom[1] + .7*r];
    var b = (t + .8) % 4.3, pa = b < .20 ? Math.sin(b/.20*Math.PI) : 0;
    R.oj = Math.max(P.oj, pa);
    if(P.fz) R.ca = suma(P.ca, [.22*P.fz*Math.sin(t*31), .16*P.fz*Math.sin(t*27+1), 0]);
    return R;
  }

  // =======================================================================
  // 6. LA FIGURA EN LA PAGINA
  // =======================================================================
  var quieto = false;
  try{ quieto = window.matchMedia("(prefers-reduced-motion: reduce)").matches; }catch(e){}
  var activo = false, lento = 0, calidad = 2;

  // cv._v guarda lo propio de cada figura: giro de camara, pausa, reloj
  function propio(cv){
    return cv._v || (cv._v = {t:0, yaw:0, meta:null, pitch:0, pausa:false, sucio:true, reloj:null});
  }
  function pintar(cv, d, t, fijo){
    var v = propio(cv), ca = cv.clientWidth || 320, al = cv.clientHeight || ca*.75;
    var k = Math.min(window.devicePixelRatio || 1, calidad), W2 = Math.round(ca*k), H2 = Math.round(al*k);
    if(cv.width !== W2 || cv.height !== H2){ cv.width = W2; cv.height = H2; }
    var c = cv.getContext("2d"), K = resolver(d), e, P;
    var rel = !fijo && v.reloj ? v.reloj() : null;
    if(fijo){ P = K[d.quieto || 0]; e = {fase:"", av:0}; if(d.mover) P = d.mover(P, .28); }
    else if(rel && d.real){ if(v.pausa) rel = v.ult || rel; v.ult = rel; e = estado(d, rel.t, d.real(rel.total)); P = interpolar(K[e.a], K[e.b], e.t); }
    else { e = estado(d, t, d.fases); P = d.mover ? d.mover(K[0], t) : interpolar(K[e.a], K[e.b], e.t); }
    if(d.sinBarra) e.av = 0;
    var limpia = cv.hasAttribute("data-limpia");
    if(limpia) e = {fase:"", cuenta:0, av:0};
    if(!fijo) P = vida(P, t);
    // ejercicios a dos lados: los musculos cambian con el lado
    var dd = d;
    if(d.otros && (P.cu[1] < 0 || P.cu[2] < 0)) dd = con(d, {musculos:d.otros});

    var E = esqueleto(P), cm = d.cam;
    var yaw = cm.yaw + v.yaw + (fijo ? 0 : 3.2*Math.sin(t*.45)), pit = lim(cm.pitch + v.pitch, -8, 60);
    var as = W2/H2, dist = cm.dist*(as < 1.25 ? 1.25/as : 1);
    var dir = [Math.sin(yaw*RAD)*Math.cos(pit*RAD), Math.sin(pit*RAD), Math.cos(yaw*RAD)*Math.cos(pit*RAD)];
    var cam = {yaw:yaw, foco:cm.foco, ojo:suma(cm.foco, por(dir, dist))};
    cam.VP = mm(perspectiva(FOV, as, 1, 120), mirar(cam.ojo, cam.foco));
    escena(dd, P, E, cam, W2, H2);
    c.clearRect(0, 0, W2, H2);
    c.drawImage(G.cv, 0, G.cv.height-H2, W2, H2, 0, 0, W2, H2);
    guias(c, cam, W2, H2, dd, P, E, e, t, ca >= 300 && !limpia);
  }

  function visibles(){
    var r = [], vh = window.innerHeight || 800;
    document.querySelectorAll("canvas.fig[data-fig]").forEach(function(el){
      var b = el.getBoundingClientRect();
      if(b.width && b.bottom > 0 && b.top < vh) r.push(el);
    });
    return r;
  }
  var antes = 0, cuadro = 0;
  function bucle(ts){
    if(!document.querySelector("canvas.fig[data-fig]")){ activo = false; return; }
    requestAnimationFrame(bucle);
    var dt = Math.min(.1, (ts - antes)/1000 || 0); antes = ts; cuadro++;
    if(!G) G = armarGL();
    if(!G) return;
    var L = visibles();
    // con la runner abierta, la galeria de atras no se anima
    var arriba = L.filter(function(el){ return el.closest("[role=dialog]"); });
    if(arriba.length) L = arriba;
    // si el aparato no llega, baja la resolucion antes que los cuadros
    if(L.length){ lento = lento*.95 + (dt > .045 ? 1 : 0)*.05; if(lento > .6 && calidad > 1){ calidad = 1; lento = 0; } }
    L.forEach(function(el, i){
      var v = propio(el), d = EJ[el.getAttribute("data-fig")];
      if(!d) return;
      if(!v.pausa && !quieto) v.t += dt;
      if(v.meta !== null){
        var f = 1 - Math.exp(-dt*9), dif = v.meta - v.yaw;
        v.yaw += dif*f; v.pitch += (0 - v.pitch)*f; v.sucio = true;
        if(Math.abs(dif) < .2){ v.yaw = v.meta; v.meta = null; }
      }
      if(L.length > 2 && (i + cuadro) % Math.ceil(L.length/2)) return;      // en la galeria se turnan
      if((v.pausa || quieto) && !v.sucio && el.width === Math.round(el.clientWidth*Math.min(window.devicePixelRatio || 1, calidad))) return;
      v.sucio = false;
      pintar(el, d, v.t, quieto);
    });
  }
  function arrancar(){
    if(activo || typeof requestAnimationFrame !== "function") return;
    activo = true; requestAnimationFrame(bucle);
  }

  // girar la figura arrastrando, con el dedo o el mouse
  var arr = null;
  document.addEventListener("pointerdown", function(ev){
    var el = ev.target;
    if(arr || !el.matches || !el.matches("canvas.fig")) return;
    arr = {el:el, id:ev.pointerId, x:ev.clientX, y:ev.clientY};
    if(el.setPointerCapture) el.setPointerCapture(ev.pointerId);
    propio(el).meta = null;
  });
  document.addEventListener("pointermove", function(ev){
    if(!arr || ev.pointerId !== arr.id) return;
    var v = propio(arr.el);
    v.yaw -= (ev.clientX - arr.x)*.5; v.pitch = lim(v.pitch + (ev.clientY - arr.y)*.25, -12, 50); v.sucio = true;
    arr.x = ev.clientX; arr.y = ev.clientY;
  });
  function soltar(ev){ if(arr && ev.pointerId === arr.id) arr = null; }
  document.addEventListener("pointerup", soltar);
  document.addEventListener("pointercancel", soltar);
  document.addEventListener("dblclick", function(ev){
    if(ev.target.matches && ev.target.matches("canvas.fig")) fn.ver(ev.target, null);
  });
  // en papel: tinta negra en los carteles
  function imprimir(si){
    impresion = si;
    if(G) document.querySelectorAll("canvas.fig[data-fig]").forEach(function(el){
      if(el.clientWidth) pintar(el, EJ[el.getAttribute("data-fig")], 0, true);
    });
  }
  window.addEventListener("beforeprint", function(){ imprimir(true); });
  window.addEventListener("afterprint", function(){ imprimir(false); });

  function esc(s){ return String(s).replace(/[&<>"]/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }
  var puede = null;
  function hay3D(){
    if(puede === null){
      puede = false;
      try{ if(M){ G = armarGL(); puede = !!G; } }catch(e){ if(window.console) console.error(e); }
    }
    return puede;
  }

  // ---------- lo que usa la app ----------
  // opciones: {limpia:true} saca carteles y fase (miniaturas y portada)
  var fn = function(clave, titulo, op){
    var d = EJ[clave];
    if(!d) return "";
    if(!hay3D()) return '<p class="fig-sin">Este navegador no puede mostrar la figura 3D. Seguí la explicación de abajo.</p>';
    setTimeout(arrancar, 0);
    return '<canvas class="fig" data-fig="' + clave + '"' + (op && op.limpia ? " data-limpia" : "") + ' role="img" aria-label="Animación del ejercicio: ' + esc(titulo || "") + '"></canvas>';
  };
  fn.claves = function(){ return Object.keys(EJ); };
  // las vistas fijas solo tienen sentido sentado o de pie
  fn.tieneVistas = function(clave){ return !!EJ[clave] && !EJ[clave].acostado; };
  // gira hasta un angulo (0 = de frente, 90 = perfil izquierdo, 180 = de atras); null = la vista original
  fn.ver = function(cv, ang){
    var v = propio(cv), y0 = EJ[cv.getAttribute("data-fig")].cam.yaw, m = ang === null ? 0 : ang - y0;
    while(m - v.yaw > 180) m -= 360;
    while(m - v.yaw < -180) m += 360;
    if(quieto){ v.yaw = m; v.pitch = 0; v.sucio = true; } else v.meta = m;
  };
  fn.pausar = function(cv, si){ propio(cv).pausa = si; };
  // reloj: funcion que devuelve {t, total} en segundos. La figura marca el ritmo real del paso.
  fn.reloj = function(cv, f){ propio(cv).reloj = f; };
  fn.conRitmo = function(clave){ return !!(EJ[clave] && EJ[clave].real); };
  // para herramientas/figuras.py: un cuadro en el segundo seg, sin el bucle
  fn.cuadro = function(cv, clave, seg, yaw){
    if(!hay3D()) return;
    if(yaw !== undefined) propio(cv).yaw = yaw - EJ[clave].cam.yaw;
    pintar(cv, EJ[clave], seg, false);
  };
  return fn;
})();
