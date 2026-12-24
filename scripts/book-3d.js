import {
  CanvasTexture, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene,
  ShaderMaterial, SRGBColorSpace, WebGLRenderer
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

export function makeBook(canvas, surface) {
  const gl = canvas.getContext('webgl2', { alpha:true, antialias:true, powerPreference:'low-power' })
  if (!gl) return null
  const renderer = new WebGLRenderer({ canvas, context:gl, alpha:true, antialias:true })
  const camera = new PerspectiveCamera(18,1,1,20)
  camera.position.z = 11.15
  const scene = new Scene()
  const book = new Group()
  scene.add(book)
  book.position.y = .105

  const face = new CanvasTexture(surface)
  face.colorSpace = SRGBColorSpace
  face.anisotropy = Math.min(4,renderer.capabilities.getMaxAnisotropy())
  // The ink is reflective. The leather has a much broader, dimmer highlight.
  const cover = new ShaderMaterial({
    uniforms:{ printMap:{value:face}, tilt:{value:0} },
    vertexShader:`
      varying vec2 coord;
      varying vec3 norm;
      void main(){
        coord = uv;
        norm = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }
    `,
    fragmentShader:`
      varying vec2 coord;
      varying vec3 norm;
      uniform sampler2D printMap;
      uniform float tilt;
      void main(){
        vec3 base = texture2D(printMap,coord).rgb;
        float foil = smoothstep(0.06,0.28,base.g);
        float beam = coord.x + (1.0-coord.y)*0.46 - 0.62 - tilt;
        float glow = exp(-beam*beam*9.0);
        float soft = 0.09 * glow;
        float spec = 0.7 * exp(-beam*beam*70.0) + glow * 0.25;
        float edge = smoothstep(0.12,0.94,normalize(norm).z);
        vec3 result = base * (0.95 + mix(soft,spec,foil)) * (0.57 + 0.43*edge);
        gl_FragColor = vec4(result,1.0);
        #include <colorspace_fragment>
      }
    `
  })
  const plain = color => new MeshBasicMaterial({color})
  const casing = plain(0x49101d), seam = plain(0x330811)
  const page = plain(0xe4c89e), shade = plain(0xc9a679)
  const sheet = plain(0xf9dfb1), gutter = plain(0x986c46)
  function piece(w,h,d,x,z,material,radius) {
    const mesh = new Mesh(new RoundedBoxGeometry(w,h,d,2,radius),material)
    mesh.position.set(x,0,z)
    book.add(mesh)
  }
  piece(2.14,2.90,.045,0,-.088,[casing,casing,casing,seam,casing,casing],.016)
  piece(.14,2.898,.218,-1.004,0,casing,.045)
  piece(2.036,2.838,.140,.025,0,[page,page,page,shade,gutter,gutter],.006)
  for(let i=0;i<9;i++){
    piece(2.038,2.842,.004,.025,(i-4)*.0145,i%3===0 ? gutter:sheet,.001)
  }
  piece(2.14,2.90,.045,0,.088,[casing,casing,casing,seam,cover,casing],.016)
  return {
    paint(x,y,width) {
      const size = Math.min(1280,Math.round(width * Math.min(window.devicePixelRatio || 1, 2)))
      if (canvas.width!==size) renderer.setSize(size,size,false)
      book.rotation.set(-.31 + y*.12, -.335 + x*.17, -.23 + x*.01, 'ZXY')
      cover.uniforms.tilt.value = x*.62 - y*.31
      renderer.render(scene,camera)
    },
    dispose() {
      book.children.forEach(child=>child.geometry.dispose())
      for (const mat of [cover,casing,seam,page,shade,sheet,gutter]) mat.dispose()
      face.dispose()
      renderer.dispose()
    }
  }
}
