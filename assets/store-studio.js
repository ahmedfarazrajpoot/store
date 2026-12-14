(() => {
  "use strict";

  const catalog = {
    t76: ["RGB ring light", "ring"],
    t78: ["Dual wireless microphone kit", "wireless"],
    t82: ["RGB desktop microphone", "microphone"],
    t104: ["Magnetic charging pad", "pad"],
    t109: ["HDMI 4K cable", "cable"],
    t110: ["HDMI 8K cable", "braided"],
  };
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const projectUrl = new URL(document.currentScript.src);
  let library;
  let disposeView = () => {};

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

  function createModel(T, kind) {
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

    if (kind === "ring") {
      torus(.66,.11,black,0,.72,0);
      mesh(rgb(new T.TorusGeometry(.66,.069,12,96),.48),light,0,.72,.085);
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
    } else if (kind === "cable" || kind === "braided") {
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
      plug(points[0],[.35,0,1]);
      plug(points.at(-1),[.22,0,1]);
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
    } else {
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
    }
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
    let distance=5;
    let yaw=0, pitch=0, zoom=1;
    function paint() {
      pivot.rotation.set(pitch,T.MathUtils.degToRad(yaw+19),0,"YXZ");
      camera.position.set(0,distance*.29,distance/zoom);
      camera.lookAt(0,0,0);
      renderer.render(scene,camera);
    }
    function resize(){
      const bounds=container.getBoundingClientRect();
      if (!bounds.width||!bounds.height)return;
      renderer.setSize(bounds.width,bounds.height,false);
      camera.aspect=bounds.width/bounds.height;
      camera.updateProjectionMatrix();
      paint();
    }
    function disposeModel() {
      if (!model) return;
      pivot.remove(model);
      const mats=new Set();
      model.traverse(object=>{
        if (!object.isMesh) return;
        object.geometry.dispose();
        mats.add(object.material);
      });
      mats.forEach(mat=>mat.dispose());
    }
    const observer=new ResizeObserver(resize);
    observer.observe(container);
    return {
      setModel(kind){
        disposeModel();
        model=createModel(T,kind);
        const bounds=new T.Box3().setFromObject(model);
        model.position.sub(bounds.getCenter(new T.Vector3()));
        const size=bounds.getSize(new T.Vector3());
        distance=Math.max(size.y,size.x*1.14,size.z)*1.94;
        pivot.add(model);
        resize();
      },
      show(a, tilt, z){
        yaw=a; pitch=tilt; zoom=z;
        paint();
      },
      dispose(){
        observer.disconnect();
        disposeModel();
        renderer.domElement.removeEventListener("webglcontextlost",lost);
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      },
    };
  }

  function markup(id, {product = false, hero = false, picker = false, auto = hero} = {}) {
    const options = picker
      ? '<label class="studio-picker">Choose a model<select data-studio-select>'
        +Object.entries(catalog).map(([key,[name]])=>'<option value="'+key+'"'+(key===id?" selected":"")+'>'+name+'</option>').join("")
        +'</select></label>' : "";
    return '<section class="studio'+(hero?' studio-hero':'')+'" data-studio="'+id+'"'+(auto?' data-studio-auto':'')+(product?' hidden':'')+' aria-label="Interactive 3D viewer">'
      +options
      +'<div class="studio-stage" data-studio-stage tabindex="0" aria-label="Rotate with arrow keys or drag sideways">'
      +'<div class="studio-floor" aria-hidden="true"></div><div class="studio-canvas" data-studio-canvas></div>'
      +'<div class="studio-fallback" data-studio-fallback><span>'+catalog[id][0]+'</span></div>'
      +'<span class="studio-label">Illustrative 3D model</span></div>'
      +'<div class="studio-controls"><button type="button" class="studio-primary" data-studio-play>Play 540°</button>'
      +'<label class="studio-angle"><span class="sr">Rotation angle</span><input data-studio-angle type="range" min="0" max="540" step="1" value="0" aria-label="Rotation angle">'
      +'<output data-studio-output>0°</output></label>'
      +'<button type="button" data-studio-reset aria-label="Reset 3D view">Reset</button></div>'
      +'<p class="studio-status" data-studio-status role="status"></p></section>';
  }

  function mount(section) {
    const stage=section.querySelector("[data-studio-stage]");
    const angle=section.querySelector("[data-studio-angle]");
    const output=section.querySelector("[data-studio-output]");
    const play=section.querySelector("[data-studio-play]");
    const status=section.querySelector("[data-studio-status]");
    const fallback=section.querySelector("[data-studio-fallback]");
    let id=section.dataset.studio, current=0, tilt=0, frame=0, playRequest=0;
    let drag, renderer, pending, disposed=false, observer;
    function draw(value) {
      current=Math.max(0,Math.min(540,value));
      angle.value=Math.round(current);
      output.value=Math.round(current)+"°";
      renderer?.show(current,tilt,1);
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
      pending=loadThree().then(T=>{
        if(disposed)return;
        renderer=createRenderer(T,stage,event=>{event.preventDefault();unavailable();});
        renderer.setModel(catalog[id][1]);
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
    section.querySelector("[data-studio-reset]").addEventListener("click",()=>{pause();tilt=0;draw(0);});
    section.querySelector("[data-studio-select]")?.addEventListener("change",event=>{
      pause();
      id=event.target.value;
      fallback.firstElementChild.textContent=catalog[id][0];
      renderer?.setModel(catalog[id][1]);
      draw(0);
      ready();
    });
    stage.addEventListener("keydown",event=>{
      if(!["ArrowLeft","ArrowRight"].includes(event.key))return;
      event.preventDefault();
      pause(); ready(); draw(current+(event.key==="ArrowRight"?15:-15));
    });
    stage.addEventListener("pointerdown",event=>{
      if(event.button!==0)return;
      pause(); ready();
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,angle:current};
      stage.setPointerCapture(event.pointerId);
    });
    stage.addEventListener("pointermove",event=>{
      if(drag?.id!==event.pointerId)return;
      tilt=Math.max(-.45,Math.min(.45,(event.clientY-drag.y)*.006));
      draw(drag.angle+(event.clientX-drag.x)*1.5);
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
      button.hidden=photo.hidden||image.getAttribute("src")?.endsWith("/placeholder.webp");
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
      const photo=section.parentElement.querySelector("#gal-main");
      toggle.addEventListener("click",()=>{
        const open=section.hidden;
        toggle.textContent=open?"Show product photo":"Open 540° view";
        toggle.setAttribute("aria-expanded",String(open));
        photo.hidden=open;
        if(open)controller.open(); else controller.close();
      });
    }
    disposeView=()=>{
      photos.forEach(dispose=>dispose());
      controllers.forEach(controller=>controller.dispose());
    };
  }

  window.StoreStudio={markup,bind,has:id=>Object.hasOwn(catalog,id)};
})();
