(() => {
  "use strict";

  const PLACEHOLDER_PHOTO = "assets/product-photos/placeholder.webp";
  const validPhoto = src => Boolean(src && src !== PLACEHOLDER_PHOTO);
  const catalogPhoto = id => {
    const examples = typeof EXAMPLE_PHOTOS !== "undefined" ? EXAMPLE_PHOTOS : window.EXAMPLE_PHOTOS;
    const src = examples?.types?.[id]?.src;
    return validPhoto(src) ? src : "";
  };

  const catalog = {
    t76: ["RGB ring light", "ring"],
    t78: ["Dual wireless microphone kit", "wireless"],
    t82: ["RGB desktop microphone", "microphone"],
    t104: ["Magnetic charging pad", "pad"],
    t109: ["HDMI 4K cable", "cable"],
    t110: ["HDMI 8K cable", "braided"],
  };
  // Catalogue labels and the selected type drive the illustration. Photos stay in the gallery.
  const shapes = [
    [/headphone splitter|audio adapter|displayport.*adapter|usb-c hub|usb.*hub|usb.*dock|ethernet adapter/, "hub"],
    [/wireless (?:me|pro|go|lavalier|microphone)|dual wireless|\bby-mini\b|\bdji mic\b|lark m[12]/, "wireless"],
    [/wireless charg|magsafe.*charg|charging pad/, "pad"],
    [/power bank|\d{4,5}\s?mah|built-in cable/, "power"],
    [/privacy glass|tempered glass|screen protector|ceramic matte/, "glass"],
    [/cover|phone case|clear tpu|silicone soft|shockproof armor|wallet case|book flip|magnetic ring cover/, "case"],
    [/watch strap|watch band|band loops/, "strap"],
    [/tws earbuds|airpods (\d|pro)|galaxy buds|freepods|earbud/, "earbuds"],
    [/headphone|airpods max|over-ear|gaming headset/, "headphones"],
    [/neckband/, "neckband"],
    [/rgb ring light/, "ring"],
    [/ring light|godox lr(?:120|150)/, "ringWhite"],
    [/softbox|octabox|lantern softbox|beauty dish/, "softbox"],
    [/cob monolight|daylight 5600k|godox (?:sl|vl|mg)|aputure|nanlite forza/, "monolight"],
    [/led panel|fill light|tube\/wand|tube light|rgb hand stick/, "panel"],
    [/strobe|speedlight|flashgun|godox (?:tt|v1|v860|sk|ad)/, "flash"],
    [/tripod|light stand|c-stand|selfie stick|backdrop stand/, "tripod"],
    [/boom arm|boom stand/, "arm"],
    [/pop filter|reflector 5-in-1|foam windscreen|shock mount/, "filter"],
    [/usb condenser gaming|rgb desktop microphone|rgb gaming/, "microphone"],
    [/shotgun|videomic/, "shotgun"],
    [/lavalier|\bby-m1\b/, "lavalier"],
    [/microphone|\bpodmic\b|\bnt1\b|\bmv7\b|\bsm[57][78]|\bpd[1-4]\d\d|\bk6[589]|dynamic|condenser|usb\+xlr|desktop stand kit/, "studioMic"],
    [/interface|podcast mixer|audio mixer|1\/2\/4 channel/, "mixer"],
    [/braided|hdmi 8k/, "braided"],
    [/hdmi|displayport.*cable/, "cable"],
    [/charging cable|usb.*cable|adapter cable|power cable|3\.5mm audio cable|xlr cable|sata.*cable|network.*cable/, "usbCable"],
    [/car charger/, "carCharger"],
    [/charger|charging adapter|\d+w(?:\b|\+)|dual port|triple port/, "wallCharger"],
    [/extension board|power strip|extension strip/, "strip"],
    [/keyboard/, "keyboard"],
    [/mouse/, "mouse"],
    [/webcam|camera.*conference/, "webcam"],
    [/nvme|sata ssd|\bssd\b/, "ssd"],
    [/memory card|microsd/, "card"],
    [/usb flash drive|pen drive/, "drive"],
    [/controller|gamepad/, "controller"],
    [/camera lens|lens filter/, "lens"],
    [/speaker|soundbar/, "speaker"],
    [/screwdriver|soldering|multimeter|tool kit|repair/, "tools"],
    [/phone stand|desk stand|car holder|car mount/, "holder"],
    [/green screen|chroma|backdrop cloth|backdrop paper/, "backdrop"],
  ];
  const departmentShape = {
    D02:"hub", D04:"hub", D06:"drive", D07:"lens", D08:"monolight",
    D09:"studioMic", D10:"headphones", D11:"controller", D12:"strap",
    D16:"wallCharger", D17:"holder", D18:"tools", D20:"package",
  };
  function shapeFor({id, name, variant, dept}) {
    if (!variant && catalog[id]) return catalog[id][1];
    const type = shapes.find(([test])=>test.test((variant||"").toLowerCase()));
    if (type) return type[1];
    const product = shapes.find(([test])=>test.test(name.toLowerCase()));
    return product?.[1]||departmentShape[dept]||"package";
  }

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const projectUrl = new URL(document.currentScript.src);
  let library;
  let disposeView = () => {};
  const productControllers = new WeakMap();

  function loadThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (!library) {
      library = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL("three-0.160.1.min.js", projectUrl).href;
        script.onload = () => resolve(window.THREE);
        script.onerror = () => {
          script.remove();
          library = null;
          reject(new Error("3D renderer unavailable"));
        };
        document.head.append(script);
      });
    }
    return library;
  }

  function createModel(T, kind, variant = "") {
    const group = new T.Group();
    const metallic = (color, roughness = .36) => new T.MeshStandardMaterial({
      color, metalness: .38, roughness,
    });
    const black = metallic(0x25272d);
    const rubber = metallic(0x16171b, .72);
    const silver = metallic(0xb5b8bd, .24);
    const gold = metallic(0xe4b46c, .28);
    const light = new T.MeshBasicMaterial({vertexColors:true});

    function mesh(geo, mat, x = 0, y = 0, z = 0, parent = group) {
      const object = new T.Mesh(geo, mat);
      object.position.set(x, y, z);
      parent.add(object);
      return object;
    }
    function box(w, h, d, mat, x, y, z, parent = group) {
      return mesh(new T.BoxGeometry(w, h, d), mat, x, y, z, parent);
    }
    function cyl(radius, height, mat, x, y, z, parent = group) {
      return mesh(new T.CylinderGeometry(radius, radius, height, 40), mat, x, y, z, parent);
    }
    function rod(start, end, radius, mat) {
      const a = new T.Vector3(...start), b = new T.Vector3(...end);
      const v = b.clone().sub(a);
      const object = cyl(radius, v.length(), mat, ...a.clone().addScaledVector(v,.5).toArray());
      object.quaternion.setFromUnitVectors(new T.Vector3(0,1,0), v.normalize());
    }
    function torus(radius, thickness, mat, x, y, z) {
      return mesh(new T.TorusGeometry(radius, thickness, 12, 72), mat, x, y, z);
    }
    function rgb(geometry, hueShift = 0) {
      const vertices = geometry.attributes.position;
      const colors = [];
      const color = new T.Color();
      for (let i = 0; i < vertices.count; i++) {
        const hue = Math.atan2(vertices.getY(i), vertices.getX(i)) / (Math.PI * 2);
        color.setHSL(T.MathUtils.euclideanModulo(hue+hueShift,1),.84,.60);
        colors.push(color.r,color.g,color.b);
      }
      geometry.setAttribute("color", new T.Float32BufferAttribute(colors,3));
      return geometry;
    }
    function cable(points, radius, mat = rubber) {
      const curve = new T.CatmullRomCurve3(points.map(point => new T.Vector3(...point)));
      return mesh(new T.TubeGeometry(curve, 144, radius, 9, false), mat);
    }
    function plug(position, direction, isUsb = false) {
      const connector = new T.Group();
      group.add(connector);
      connector.position.set(...position);
      connector.rotation.y = Math.atan2(direction[0],direction[2]);
      const width = isUsb ? .18 : .29;
      box(width,.11,.29,black,0,0,.12,connector);
      const shell = new T.Shape();
      shell.moveTo(-width*.40,-.032);
      shell.lineTo(width*.40,-.032);
      shell.lineTo(width*.50,.026);
      shell.lineTo(-width*.50,.026);
      shell.closePath();
      mesh(new T.ExtrudeGeometry(shell,{depth:.12,bevelEnabled:false}),isUsb?silver:gold,0,0,.26,connector);
      box(width*.67,.024,.013,rubber,0,0,.384,connector);
    }

    if (kind === "ring" || kind === "ringWhite") {
      torus(.66,.11,black,0,.72,0);
      const diffuser=new T.TorusGeometry(.66,.069,12,96);
      if(kind==="ring")rgb(diffuser,.48);
      mesh(diffuser,kind==="ring"?light:metallic(0xf3eee3),0,.72,.085);
      box(.18,.24,.13,black,0,.005,0);
      cyl(.042,1.17,silver,0,-.62,0);
      cyl(.061,.70,black,0,-.85,0);
      cyl(.087,.105,black,0,-.99,0);
      cyl(.069,.082,black,0,-.43,0);
      for(let i=0;i<3;i++) {
        const a=i*Math.PI*2/3+.45;
        const end=[Math.cos(a)*.56,-1.43,Math.sin(a)*.56];
        rod([0,-.91,0],end,.038,black);
        rod([0,-1.17,0],[end[0]*.66,-1.25,end[2]*.66],.018,silver);
      }
    } else if (kind === "pad") {
      cyl(.52,.112,black,-.56,0,0);
      cyl(.50,.016,metallic(0x41434a,.74),-.56,.062,0);
      const rim = torus(.508,.011,silver,-.56,.044,0);
      rim.rotation.x = Math.PI/2;
      cable([[-.04,0,0],[.18,0,0],[.30,0,-.41],[.86,0,-.52],[1.11,0,-.10],
        [.97,0,.36],[.49,0,.42],[.20,0,.18],[.43,0,-.25],[.81,0,-.20],[.93,0,.25],
        [.65,0,.61],[.53,0,.86]],.025);
      plug([.53,0,.86],[-.15,0,1],true);
      group.rotation.x=.18;
    } else if (["cable","braided","usbCable"].includes(kind)) {
      const points = [[-.79,0,.80],[-1.02,0,.64]];
      for (let i=0;i<=118;i++) {
        const progress=i/118;
        const a=2.2+progress*5.65*Math.PI;
        const r=1-progress*.19;
        points.push([Math.cos(a)*r,.025+progress*.092,Math.sin(a)*r*.61]);
      }
      points.push([.86,.025,.59],[.82,0,.88]);
      const braided = kind === "braided";
      cable(points,braided?.048:.041,braided?metallic(0x575962,.82):rubber);
      plug(points[0],[.35,0,1],kind==="usbCable");
      plug(points.at(-1),[.22,0,1],kind==="usbCable");
      group.rotation.x=.19;
    } else if (kind === "microphone") {
      cyl(.59,.095,black,0,-.98,0);
      cyl(.125,.63,silver,0,-.64,0);
      cyl(.32,.72,black,0,.07,0);
      const grille=new T.CylinderGeometry(.29,.29,.63,56,8,true);
      mesh(rgb(grille,.34),light,0,.69,0);
      cyl(.30,.08,black,0,1.05,0);
      cyl(.32,.08,black,0,.35,0);
      for(let i=0;i<7;i++) {
        const band=torus(.295,.009,black,0,.40+i*.088,0);
        band.rotation.x=Math.PI/2;
      }
      [-.22,.22].forEach(y=>{
        const mount=torus(.45,.028,black,0,y,0);
        mount.rotation.x=Math.PI/2;
      });
      rod([.44,-.22,0],[.44,-.62,0],.043,black);
      rod([.44,-.62,0],[0,-.79,0],.042,black);
    } else if(kind==="wireless"){
      [-.62,0].forEach(x => {
        const shape=new T.CapsuleGeometry(.23,.49,7,20);
        const object=mesh(shape,black,x,.03,0);
        object.scale.z=.54;
        box(.20,.40,.025,metallic(0x454751),x,.05,.126);
        mesh(new T.SphereGeometry(.027,12,10),new T.MeshBasicMaterial({color:0x89e7c6}),x,-.19,.145);
      });
      box(.47,.60,.25,black,.66,.00,0);
      box(.30,.24,.025,metallic(0x343d50),.66,.08,.133);
      box(.19,.08,.15,silver,.66,-.34,0);
    } else {
      const enamel=metallic(0x414753,.64);
      const accent=metallic(0x81929f,.5);
      const glass=metallic(0x263844,.22);
      const paper=metallic(0xac8967,.85);
      const capsule=(radius,length,mat,x,y,z)=>mesh(new T.CapsuleGeometry(radius,length,6,18),mat,x,y,z);
      const barrel=(r,depth,mat,x,y,z)=>{
        const object=cyl(r,depth,mat,x,y,z);
        object.rotation.x=Math.PI/2;
        return object;
      };
      const faceRing=(r,thickness,mat,x,y,z)=>torus(r,thickness,mat,x,y,z);
      const ports=(count,y,z)=>{
        for(let i=0;i<count;i++){
          box(.24,.16,.026,accent,(i-(count-1)/2)*.36,y,z);
          box(.17,.105,.03,rubber,(i-(count-1)/2)*.36,y,z+.018);
        }
      };
      const builders={
        case(){
          const armor=/armor|camera-protection/i.test(variant);
          const clear=/clear|transparent/i.test(variant);
          const wallet=/wallet|leather|flip/i.test(variant);
          const shell=clear?new T.MeshStandardMaterial({
            color:0xc5dbe0,transparent:true,opacity:.76,roughness:.39,
          }):wallet?paper:enamel;
          const depth=armor?.22:.13;
          box(1.18,2.3,depth,shell,0,0,0);
          for(const side of [-1,1])box(.07,2.28,.29,clear?shell:black,side*.58,0,.07);
          for(const end of [-1,1])box(1.20,.08,.29,clear?shell:black,0,end*1.12,.07);
          box(.49,.59,armor?.08:.03,rubber,-.29,.72,-depth/2-.018);
          if(/magsafe|magnetic ring/i.test(variant))faceRing(.235,.035,accent,0,-.2,-depth/2-.025);
          if(wallet)box(.96,2.19,.08,paper,.18,0,.31).rotation.y=-.35;
          box(.025,.28,.035,accent,.612,.27,.055);
        },
        glass(){
          box(1.31,2.25,.075,glass,0,0,0);
          box(1.21,2.14,.014,accent,0,0,.043);
          box(.29,.055,.025,rubber,0,.99,.058);
        },
        strap(){
          capsule(.33,1.38,enamel,0,0,0).scale.set(1,1,.25);
          for(let i=0;i<5;i++)barrel(.041,.05,rubber,0,i*.16-.56,.085);
          box(.66,.20,.22,silver,0,.87,0);
          box(.45,.12,.25,rubber,0,.87,.065);
        },
        earbuds(){
          box(1.40,.62,.8,enamel,0,-.5,0);
          box(1.35,.06,.78,accent,0,-.27,0);
          for(const side of [-1,1]){
            capsule(.13,.36,black,side*.36,.40,.10).rotation.z=side*.30;
            mesh(new T.SphereGeometry(.20,20,14),enamel,side*.35,.67,.10).scale.z=.74;
          }
        },
        headphones(){
          mesh(new T.TorusGeometry(.83,.065,12,52,Math.PI),enamel,0,0,0).position.y=.28;
          for(const side of [-1,1]){
            rod([side*.81,.32,0],[side*.79,-.47,0],.062,accent);
            capsule(.31,.40,black,side*.73,-.45,0).scale.x=.68;
            capsule(.28,.36,enamel,side*.86,-.45,0).scale.x=.48;
          }
        },
        neckband(){
          const arc=new T.TorusGeometry(.66,.055,12,48,Math.PI*1.45);
          mesh(arc,enamel,0,0,0).rotation.z=-.72;
          for(const side of [-1,1]){
            cable([[side*.61,-.24,0],[side*.82,-.6,0],[side*.96,-.19,.05]],.022);
            capsule(.11,.21,black,side*.96,-.06,.05);
          }
        },
        studioMic(){
          cyl(.44,.11,enamel,0,-.93,0);
          cyl(.084,.58,accent,0,-.61,0);
          capsule(.29,1.12,black,0,.26,0);
          for(let i=0;i<15;i++){
            const band=faceRing(.286,.013,accent,0,.28+i*.031,0);
            band.rotation.x=Math.PI/2;
          }
          barrel(.079,.045,accent,0,-.18,.288);
        },
        shotgun(){
          capsule(.18,1.48,enamel,0,.35,0).rotation.z=Math.PI/2;
          box(.39,.22,.31,black,0,-.01,0);
          box(.33,.07,.28,silver,0,-.14,0);
          for(let i=0;i<9;i++)box(.035,.10,.018,rubber,i*.108-.35,.36,.17);
        },
        lavalier(){
          capsule(.19,.27,black,-.48,.38,0);
          box(.13,.43,.12,accent,-.69,.29,0);
          cable([[-.46,.1,0],[-.73,-.48,0],[.32,-.61,0],[.68,-.08,0],[.3,.16,0],[.68,.36,0]],.032);
          plug([.68,.36,0],[1,0,0],true);
        },
        mixer(){
          box(1.77,.29,1.16,enamel,0,0,0);
          for(let i=0;i<4;i++){
            cyl(.105,.12,accent,i*.36-.54,.20,-.29);
            box(.18,.06,.18,i%2?accent:gold,i*.36-.54,.18,.25);
          }
          ports(3,0,.584);
        },
        hub(){
          box(1.49,.31,.64,enamel,0,0,0);
          ports(3,0,.323);
          cable([[.73,0,0],[.99,0,0],[1.14,0,.37]],.035);
          plug([1.14,0,.37],[0,0,1],true);
        },
        power(){
          box(1.03,1.63,.26,enamel,0,0,0);
          box(.33,.22,.02,glass,0,.56,.135);
          ports(2,.66,.135);
          box(.025,.21,.11,accent,.525,.43,0);
        },
        wallCharger(){
          const count=/triple/i.test(variant)?3:/dual|multi-port/i.test(variant)?2:1;
          box(count===3?1.20:.84,1.00,.58,enamel,0,-.03,0);
          ports(count,-.03,.293);
          for(const side of [-1,1])cyl(.057,.37,silver,side*.19,.64,-.12);
        },
        carCharger(){
          cyl(.29,.42,enamel,0,.34,0);
          cyl(.18,.71,black,0,-.22,0);
          cyl(.093,.105,silver,0,-.63,0);
          box(.19,.027,.12,glass,0,.561,0);
          box(.19,.027,.12,glass,0,.561,.16);
        },
        strip(){
          box(1.95,.27,.55,enamel,0,0,0);
          for(let i=0;i<4;i++)box(.25,.023,.26,i===3?accent:black,i*.44-.67,.14,0);
          cable([[.98,0,0],[1.23,0,0],[1.37,0,.35]],.035);
        },
        softbox(){
          const shell=new T.CylinderGeometry(.22,1.02,.57,8);
          const hood=mesh(shell,enamel,0,.41,.06);hood.rotation.x=-Math.PI/2;
          barrel(.97,.037,metallic(0xf5e8cf),0,.41,.36);
          rod([0,.25,-.33],[0,-.8,-.33],.05,accent);
          box(.6,.08,.50,black,0,-.83,-.33);
        },
        monolight(){
          barrel(.43,.76,enamel,0,.32,0);
          const reflector=mesh(new T.CylinderGeometry(.51,.25,.33,40),accent,0,.32,.505);
          reflector.rotation.x=Math.PI/2;
          barrel(.33,.039,metallic(0xf9e3b4),0,.32,.679);
          barrel(.27,.03,glass,0,.32,-.39);
          rod([-.5,.3,0],[-.5,-.48,0],.053,black);
          rod([-.5,-.48,0],[.5,-.48,0],.053,black);
          rod([.5,-.48,0],[.5,.3,0],.053,black);
        },
        panel(){
          box(1.35,.77,.17,enamel,0,.38,0);
          box(1.21,.64,.032,metallic(0xf6e5c0),0,.38,.103);
          box(.59,.29,.025,glass,0,.38,-.105);
          rod([0,0,0],[0,-.68,0],.046,accent);
          box(.59,.09,.38,black,0,-.70,0);
        },
        flash(){
          box(.43,.89,.36,enamel,0,-.22,0);
          box(.64,.40,.78,black,0,.43,.065);
          box(.48,.29,.022,metallic(0xf5e7d3),0,.43,.463);
          box(.26,.23,.022,glass,0,-.20,-.19);
          box(.20,.12,.25,silver,0,-.74,0);
        },
        tripod(){
          cyl(.081,1.38,accent,0,.17,0);
          box(.40,.14,.34,enamel,0,.92,0);
          for(let i=0;i<3;i++){
            const a=i*2.094;
            const end=[.76*Math.cos(a),-1.0,.76*Math.sin(a)];
            rod([0,.3,0],end,.043,black);
            rod([0,-.43,0],[end[0]*.64,-.53,end[2]*.64],.020,accent);
          }
        },
        arm(){
          const point=[[-.8,-.91,0],[-.8,.51,0],[-.24,.91,0],[.79,.54,0]];
          box(.32,.22,.30,black,-.80,-.95,0);
          for(let i=1;i<point.length;i++)rod(point[i-1],point[i],.055,enamel);
          for(const [x,y,z] of point.slice(1))barrel(.092,.18,accent,x,y,z);
        },
        filter(){
          faceRing(.57,.048,enamel,-.24,.36,0);
          barrel(.534,.047,rubber,-.24,.36,0);
          cable([[-.23,-.24,0],[.04,-.55,0],[.50,-.51,0],[.66,-.76,0]],.038,accent);
          box(.28,.21,.25,enamel,.65,-.83,0);
        },
        keyboard(){
          box(2.18,.16,.81,enamel,0,0,0);
          for(let x=0;x<12;x++)for(let y=0;y<4;y++)
            box(.147,.055,.142,(x===0||y===0)?accent:black,.171*x-.94,.104,y*.178-.266);
        },
        mouse(){
          mesh(new T.SphereGeometry(.54,28,20),enamel,0,.01,0).scale.set(1,.52,1.60);
          box(.06,.073,.52,black,0,.24,.29);
          cyl(.068,.07,accent,0,.27,.29).rotation.z=Math.PI/2;
        },
        webcam(){
          box(1.52,.48,.42,enamel,0,.27,0);
          barrel(.194,.11,black,0,.27,.246);
          barrel(.124,.04,glass,0,.27,.307);
          box(.62,.19,.49,black,0,-.15,-.04);
        },
        ssd(){
          box(1.94,.08,.53,metallic(0x385852),0,0,0);
          for(let i=0;i<4;i++)box(.30,.07,.35,black,i*.37-.62,.063,0);
          for(let i=0;i<8;i++)box(.15,.03,.025,gold,.908,.051,i*.05-.20);
        },
        card(){
          box(.87,1.12,.10,enamel,0,0,0);
          for(let i=0;i<7;i++)box(.071,.28,.018,gold,i*.094-.28,.31,.059);
        },
        drive(){
          box(.68,.25,1.10,enamel,0,0,-.16);
          box(.51,.15,.42,silver,0,0,.58);
          box(.33,.059,.02,rubber,0,0,.80);
        },
        controller(){
          box(1.38,.33,.73,enamel,0,.04,0);
          for(const side of [-1,1]){
            capsule(.245,.44,black,side*.63,0,.24).rotation.x=Math.PI*.41;
            cyl(.115,.11,accent,side*.31,.23,.1);
          }
          for(let i=0;i<4;i++)cyl(.052,.045,gold,.49+.11*Math.cos(i*Math.PI/2),.231,-.15+.11*Math.sin(i*Math.PI/2));
          box(.24,.054,.075,black,-.48,.22,-.16);
          box(.075,.055,.24,black,-.48,.22,-.16);
        },
        lens(){
          barrel(.55,.90,enamel,0,0,0);
          barrel(.61,.32,black,0,0,.31);
          barrel(.44,.032,glass,0,0,.48);
          barrel(.42,.09,silver,0,0,-.46);
          faceRing(.52,.035,accent,0,0,.49);
        },
        speaker(){
          box(1.65,.73,.63,enamel,0,0,0);
          for(const x of [-.44,.44]){
            barrel(.245,.047,black,x,0,.326);
            faceRing(.20,.023,accent,x,0,.361);
          }
          ports(1,0,-.33);
        },
        tools(){
          box(1.52,.42,1.0,enamel,0,-.27,0);
          box(1.41,.045,.89,accent,0,-.037,0);
          for(let i=0;i<5;i++)rod([i*.24-.48,.02,-.34],[i*.24-.48,.02,.25],.038,silver);
          rod([-.58,.06,-.4],[.60,.06,-.4],.062,gold);
        },
        holder(){
          box(.65,.96,.18,enamel,0,.42,0);
          for(const side of [-1,1])box(.16,.19,.30,black,side*.38,.24,.087);
          rod([0,.03,-.26],[0,-.46,-.18],.065,accent);
          box(.68,.107,.52,black,0,-.5,-.14);
        },
        backdrop(){
          const green=metallic(0x328a65,.8);
          rod([-1,.84,-.05],[1,.84,-.05],.049,accent);
          box(1.85,1.43,.027,green,0,.10,0);
          for(const x of [-1,1]){
            rod([x,.84,-.05],[x,-.88,-.05],.048,enamel);
            box(.31,.08,.42,black,x,-.89,-.05);
          }
        },
        package(){
          box(1.6,.67,1.0,paper,0,0,0);
          box(1.63,.11,1.02,enamel,0,.35,0);
          box(.25,.016,1.025,gold,0,.414,0);
          box(.25,.78,.012,gold,0,0,.507);
          box(.25,.78,.012,gold,0,0,-.507);
          box(1.52,.026,.017,black,0,.12,-.518);
          box(.10,.074,.018,silver,.54,-.20,-.52);
        },
      };
      (builders[kind]||builders.package)();
    }
    return group;
  }

  function createPhotoModel(T, texture) {
    const group = new T.Group();
    const img = texture.image || {};
    const iw = img.naturalWidth || img.width || 1;
    const ih = img.naturalHeight || img.height || 1;
    const aspect = Math.max(0.55, Math.min(1.85, iw / ih));
    const maxSide = 1.72;
    const w = aspect >= 1 ? maxSide : maxSide * aspect;
    const h = aspect >= 1 ? maxSide / aspect : maxSide;
    const depth = 0.056;
    const frameMat = new T.MeshStandardMaterial({color:0x16202e,roughness:0.35,metalness:0.55});
    const trimMat = new T.MeshStandardMaterial({color:0xd9a441,roughness:0.28,metalness:0.82});
    const frame = new T.Mesh(new T.BoxGeometry(w+0.09,h+0.09,depth),frameMat);
    const trim = new T.Mesh(new T.BoxGeometry(w+0.115,h+0.115,depth*0.42),trimMat);
    const faceGeo = new T.PlaneGeometry(w,h);
    const faceMat = new T.MeshBasicMaterial({map:texture,toneMapped:false});
    const front = new T.Mesh(faceGeo,faceMat);
    front.position.z = depth/2 + 0.002;
    const back = new T.Mesh(faceGeo,faceMat);
    back.position.z = -(depth/2 + 0.002);
    back.rotation.y = Math.PI;
    group.add(trim, frame, front, back);
    return group;
  }

  function createRenderer(T, frame, lost) {
    const container = frame.querySelector("[data-studio-canvas]");
    const renderer = new T.WebGLRenderer({antialias:true,alpha:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.6));
    renderer.outputColorSpace=T.SRGBColorSpace;
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.22;
    renderer.domElement.setAttribute("aria-hidden","true");
    renderer.domElement.addEventListener("webglcontextlost",lost);
    container.append(renderer.domElement);
    const scene=new T.Scene();
    const camera=new T.PerspectiveCamera(34,1,.1,40);
    scene.add(new T.HemisphereLight(0xe5efff,0x98784c,2.7));
    for(const [color,intensity,position] of [
      [0xffedcb,3.2,[3,5,5]],[0x91aaff,2.5,[-4,2,-3]],[0xffffff,1.1,[0,3,-4]],
    ]){
      const lamp=new T.DirectionalLight(color,intensity);
      lamp.position.set(...position);
      scene.add(lamp);
    }
    const pivot = new T.Group();
    scene.add(pivot);
    let model;
    let radius=1;
    let distance=5;
    let yaw=0, pitch=0, zoom=1;
    let modelToken=0;
    let rendererDisposed=false;
    const textureLoader=new T.TextureLoader();
    function paint() {
      pivot.rotation.set(pitch,T.MathUtils.degToRad(yaw),0,"YXZ");
      camera.position.set(0,distance*.18/zoom,distance/zoom);
      camera.lookAt(0,0,0);
      renderer.render(scene,camera);
    }
    function resize(){
      const bounds=container.getBoundingClientRect();
      if (!bounds.width||!bounds.height)return;
      renderer.setSize(bounds.width,bounds.height,false);
      camera.aspect=bounds.width/bounds.height;
      const halfHeight=T.MathUtils.degToRad(camera.fov/2);
      const halfWidth=Math.atan(Math.tan(halfHeight)*camera.aspect);
      distance=radius/Math.sin(Math.min(halfWidth,halfHeight))*1.22;
      camera.updateProjectionMatrix();
      paint();
    }
    function disposeModel() {
      if (!model) return;
      pivot.remove(model);
      const geos=new Set();
      const mats=new Set();
      const texs=new Set();
      model.traverse(object=>{
        if (!object.isMesh) return;
        geos.add(object.geometry);
        const items=Array.isArray(object.material)?object.material:[object.material];
        items.forEach(mat=>{if(!mat)return;mats.add(mat);if(mat.map)texs.add(mat.map);});
      });
      texs.forEach(tex=>tex.dispose());
      mats.forEach(mat=>mat.dispose());
      geos.forEach(geo=>geo.dispose());
      model=null;
    }
    function mountModel(next) {
      disposeModel();
      model=next;
      const bounds=new T.Box3().setFromObject(model);
      model.position.sub(bounds.getCenter(new T.Vector3()));
      radius=bounds.getBoundingSphere(new T.Sphere()).radius;
      pivot.add(model);
      resize();
    }
    const observer=new ResizeObserver(resize);
    observer.observe(container);
    return {
      setModel(kind,variant,photo,onMode){
        const token=++modelToken;
        disposeModel();
        if(!validPhoto(photo)){
          onMode?.(false);
          mountModel(createModel(T,kind,variant));
          return Promise.resolve();
        }
        return new Promise(resolve=>{
          textureLoader.load(photo,tex=>{
            if(rendererDisposed||token!==modelToken){tex.dispose();resolve();return;}
            tex.colorSpace=T.SRGBColorSpace;
            tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
            onMode?.(true);
            mountModel(createPhotoModel(T,tex));
            resolve();
          },undefined,()=>{
            if(rendererDisposed||token!==modelToken){resolve();return;}
            onMode?.(false);
            mountModel(createModel(T,kind,variant));
            resolve();
          });
        });
      },
      show(a, tilt, z){
        yaw=a; pitch=tilt; zoom=z;
        paint();
      },
      dispose(){
        rendererDisposed=true;
        observer.disconnect();
        disposeModel();
        renderer.domElement.removeEventListener("webglcontextlost",lost);
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      },
    };
  }

  const escapeHTML = value=>String(value).replace(/[&<>"']/g,ch=>({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;",
  })[ch]);

  function markup(id, {product = null, hero = false, picker = false, showroom = false, auto = hero} = {}) {
    const name=product?.name||catalog[id][0];
    const initialPhoto=product?(validPhoto(product.photo)?product.photo:""):catalogPhoto(id);
    const productAttributes=product
      ?' data-studio-product data-studio-name="'+escapeHTML(name)+'" data-studio-dept="'+escapeHTML(product.dept)
        +'" data-studio-variant="'+escapeHTML(product.variant||"")+'" data-studio-photo="'+escapeHTML(initialPhoto)+'"'+(showroom?"":" hidden")
      :' data-studio-photo="'+escapeHTML(initialPhoto)+'"';
    const options = picker
      ? '<label class="studio-picker">Choose a model<select data-studio-select>'
        +Object.entries(catalog).map(([key,[name]])=>'<option value="'+key+'"'+(key===id?" selected":"")+'>'+name+'</option>').join("")
        +'</select></label>' : "";
    const photoActive=validPhoto(initialPhoto)||!product;
    const fallbackContent=validPhoto(initialPhoto)
      ?'<img src="'+escapeHTML(initialPhoto)+'" alt="'+escapeHTML(name)+'">'
      :'<span>'+escapeHTML(name)+'</span>';
    return '<section class="studio'+(hero?' studio-hero':'')+'" data-studio="'+id+'"'+(auto?' data-studio-auto':'')+productAttributes+' aria-label="Interactive 3D viewer">'
      +options
      +'<div class="studio-stage" data-studio-stage tabindex="0" aria-label="Rotate with arrow keys or drag. Use plus and minus to zoom.">'
      +'<div class="studio-floor" aria-hidden="true"></div><div class="studio-canvas" data-studio-canvas></div>'
      +'<div class="studio-fallback" data-studio-fallback>'+fallbackContent+'</div>'
      +'<span class="studio-label" data-studio-label>'+(photoActive?"540° product view":"Illustrative 3D model")+'</span></div>'
      +'<div class="studio-controls"><button type="button" class="studio-primary" data-studio-play>Play 540°</button>'
      +'<label class="studio-angle"><span class="sr">Rotation angle</span><input data-studio-angle type="range" min="0" max="540" step="1" value="0" aria-label="Rotation angle">'
      +'<output data-studio-output>0°</output></label>'
      +'<button type="button" data-studio-reset aria-label="Reset 3D view">Reset</button></div>'
      +'<div class="studio-detail"><span data-studio-type></span>'
      +'<div class="studio-zoom" role="group" aria-label="Zoom">'
      +'<button type="button" data-studio-zoom="-1" aria-label="Zoom out">−</button>'
      +'<button type="button" data-studio-zoom="1" aria-label="Zoom in">+</button></div></div>'
      +(product?'<p class="studio-note" data-studio-note>'+(photoActive?"Interactive 540° view of the selected product photo.":"The model shows the product type. Shape and details may vary.")+'</p>':"")
      +'<p class="studio-status" data-studio-status role="status"></p></section>';
  }

  function mount(section) {
    const stage=section.querySelector("[data-studio-stage]");
    const angle=section.querySelector("[data-studio-angle]");
    const output=section.querySelector("[data-studio-output]");
    const play=section.querySelector("[data-studio-play]");
    const status=section.querySelector("[data-studio-status]");
    const fallback=section.querySelector("[data-studio-fallback]");
    const type=section.querySelector("[data-studio-type]");
    const label=section.querySelector("[data-studio-label]");
    const note=section.querySelector("[data-studio-note]");
    const zoomButtons=[...section.querySelectorAll("[data-studio-zoom]")];
    const product=section.hasAttribute("data-studio-product")
      ?{
        id:section.dataset.studio,
        name:section.dataset.studioName,
        dept:section.dataset.studioDept,
        variant:section.dataset.studioVariant,
        photo:section.dataset.studioPhoto||"",
      }:null;
    let id=section.dataset.studio, current=0, tilt=0, zoom=1, frame=0, playRequest=0;
    let kind=product?shapeFor(product):catalog[id][1];
    let drag, renderer, pending, disposed=false, observer;
    const activePhoto=()=>product?(validPhoto(product.photo)?product.photo:""):catalogPhoto(id);
    function setPhotoMode(isPhoto){
      if(label)label.textContent=isPhoto?"540° product view":"Illustrative 3D model";
      if(note)note.textContent=isPhoto
        ?"Interactive 540° view of the selected product photo."
        :"The model shows the product type. Shape and details may vary.";
    }
    function syncFallback(labelText){
      const src=activePhoto();
      fallback.innerHTML=validPhoto(src)
        ?'<img src="'+escapeHTML(src)+'" alt="'+escapeHTML(labelText)+'">'
        :'<span>'+escapeHTML(labelText)+'</span>';
    }
    function showType(){
      type.textContent=product?.variant||(kind==="package"?"Package illustration":"Drag or use arrow keys to rotate");
      setPhotoMode(validPhoto(activePhoto()));
    }
    showType();
    function resetView(){
      tilt=0;
      zoom=1;
      draw(0);
    }
    function changeZoom(step){
      pause();
      ready();
      zoom=Math.max(.72,Math.min(1.2,zoom+step*.12));
      draw(current);
    }
    function draw(value) {
      current=Math.max(0,Math.min(540,value));
      angle.value=Math.round(current);
      output.value=Math.round(current)+"°";
      zoomButtons[0].disabled=zoom<=.72;
      zoomButtons[1].disabled=zoom>=1.2;
      renderer?.show(current,tilt,zoom);
    }
    function pause(){
      playRequest++;
      cancelAnimationFrame(frame);
      frame=0;
      play.textContent="Play 540°";
    }
    function unavailable(){
      pause();
      status.textContent="3D is unavailable on this device.";
      fallback.hidden=false;
      play.disabled=true;
      angle.disabled=true;
    }
    function ready(){
      if (renderer||pending) return pending;
      status.textContent="Loading 3D…";
      pending=loadThree().then(async T=>{
        if(disposed)return;
        renderer=createRenderer(T,stage,event=>{event.preventDefault();unavailable();});
        await renderer.setModel(kind,product?.variant,activePhoto(),setPhotoMode);
        if(disposed)return;
        fallback.hidden=true;
        status.textContent="";
        draw(current);
      }).catch(()=>{
        renderer?.dispose();
        renderer=null;
        unavailable();
      });
      return pending;
    }
    play.addEventListener("click",async ()=>{
      if(frame){pause();return;}
      const request=++playRequest;
      await ready();
      if(!renderer||disposed||request!==playRequest)return;
      if(reducedMotion.matches){draw(540);return;}
      tilt=0;
      const started=performance.now();
      play.textContent="Pause";
      function animate(now){
        const progress=Math.min(1,(now-started)/5100);
        const smooth=progress*progress*(3-2*progress);
        draw(540*smooth);
        if(progress<1)frame=requestAnimationFrame(animate);
        else pause();
      }
      draw(0);
      frame=requestAnimationFrame(animate);
    });
    angle.addEventListener("input",()=>{pause();ready();draw(+angle.value);});
    section.querySelector("[data-studio-reset]").addEventListener("click",()=>{pause();resetView();});
    zoomButtons.forEach(button=>button.addEventListener("click",()=>changeZoom(+button.dataset.studioZoom)));
    section.querySelector("[data-studio-select]")?.addEventListener("change",event=>{
      pause();
      id=event.target.value;
      section.dataset.studio=id;
      section.dataset.studioPhoto=activePhoto();
      syncFallback(catalog[id][0]);
      kind=catalog[id][1];
      showType();
      renderer?.setModel(kind,undefined,activePhoto(),setPhotoMode);
      resetView();
      ready();
    });
    stage.addEventListener("keydown",event=>{
      if(event.key==="+"||event.key==="="||event.key==="-"){
        event.preventDefault();
        changeZoom(event.key==="-"?-1:1);
        return;
      }
      if(!["ArrowLeft","ArrowRight"].includes(event.key))return;
      event.preventDefault();
      pause(); ready(); draw(current+(event.key==="ArrowRight"?15:-15));
    });
    stage.addEventListener("pointerdown",event=>{
      if(event.button!==0)return;
      pause(); ready();
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,angle:current,pitch:tilt};
      stage.setPointerCapture(event.pointerId);
    });
    stage.addEventListener("pointermove",event=>{
      if(drag?.id!==event.pointerId)return;
      tilt=Math.max(-.45,Math.min(.45,drag.pitch+(event.clientY-drag.y)*.006));
      let yaw=drag.angle+(event.clientX-drag.x)*1.5;
      if(yaw<0||yaw>540)yaw=((yaw%360)+360)%360;
      draw(yaw);
    });
    stage.addEventListener("lostpointercapture",()=>{drag=null;});

    if(section.hasAttribute("data-studio-auto")){
      observer=new IntersectionObserver(entries=>{
        if(!entries.some(entry=>entry.isIntersecting))return;
        observer.disconnect();
        ready();
      });
      observer.observe(section);
    }
    return {
      open(){section.hidden=false; ready();},
      close(){pause(); section.hidden=true;},
      setVariant(variant,photo){
        if(!product)return;
        const nextPhoto=photo!==undefined?(validPhoto(photo)?photo:""):product.photo;
        if(product.variant===variant&&product.photo===nextPhoto)return;
        const photoChanged=product.photo!==nextPhoto;
        product.variant=variant;
        product.photo=nextPhoto;
        section.dataset.studioVariant=variant||"";
        section.dataset.studioPhoto=nextPhoto;
        syncFallback(product.name);
        showType();
        pause();
        const next=shapeFor(product);
        if(photoChanged||next!==kind||["case","wallCharger"].includes(next)){
          kind=next;
          renderer?.setModel(kind,product.variant,activePhoto(),setPhotoMode);
        } else kind=next;
        resetView();
      },
      dispose(){disposed=true; pause(); observer?.disconnect(); renderer?.dispose();},
    };
  }

  function bindPhoto(media) {
    const photo=media.querySelector("#gal-main");
    const image=photo.querySelector("img");
    const button=media.querySelector("[data-photo-tilt]");
    let start;
    function reset(){
      start=null;
      photo.style.removeProperty("--photo-rx");
      photo.style.removeProperty("--photo-ry");
    }
    function sync(){
      button.hidden=photo.hidden||!image.hasAttribute("src");
      if(!button.hidden)return;
      photo.removeAttribute("data-photo-active");
      button.setAttribute("aria-pressed","false");
      reset();
    }
    button.addEventListener("click",()=>{
      const active=photo.toggleAttribute("data-photo-active");
      button.setAttribute("aria-pressed",String(active));
      if(!active)reset();
    });
    photo.addEventListener("pointerdown",event=>{
      if(!photo.hasAttribute("data-photo-active")||event.button!==0)return;
      start={x:event.clientX,y:event.clientY,id:event.pointerId};
      photo.setPointerCapture(event.pointerId);
    });
    photo.addEventListener("pointermove",event=>{
      if(start?.id!==event.pointerId)return;
      const cap=value=>Math.max(-24,Math.min(24,value));
      photo.style.setProperty("--photo-ry",cap((event.clientX-start.x)*.24)+"deg");
      photo.style.setProperty("--photo-rx",cap((start.y-event.clientY)*.24)+"deg");
    });
    photo.addEventListener("lostpointercapture",reset);
    const attributes=new MutationObserver(sync);
    attributes.observe(photo,{attributeFilter:["hidden"]});
    attributes.observe(image,{attributeFilter:["src"]});
    sync();
    return ()=>attributes.disconnect();
  }

  function bind(root) {
    disposeView();
    const controllers=[];
    const photos=[...root.querySelectorAll(".product-media")].map(bindPhoto);
    for(const section of root.querySelectorAll("[data-studio]")){
      const controller=mount(section);
      controllers.push(controller);
      const toggle=section.parentElement.querySelector("[data-studio-toggle]");
      if(!toggle)continue;
      productControllers.set(section.closest(".product-media"),controller);
      toggle.addEventListener("click",()=>{
        const open=section.hidden;
        toggle.textContent=open?"Hide 3D viewer":"Open 540° view";
        toggle.setAttribute("aria-expanded",String(open));
        if(open){
          controller.open();
          section.scrollIntoView({block:"nearest",behavior:reducedMotion.matches?"instant":"smooth"});
        } else controller.close();
      });
    }
    disposeView=()=>{
      photos.forEach(dispose=>dispose());
      controllers.forEach(controller=>controller.dispose());
    };
  }

  window.StoreStudio={
    markup,bind,
    setVariant(media,variant,photo){productControllers.get(media)?.setVariant(variant,photo);},
  };
})();
