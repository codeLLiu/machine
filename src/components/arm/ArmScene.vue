<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { ARM_POSES, type ArmMarker } from '@/composables/armRobot'

/**
 * 场景按 docs/UI设计稿/机械臂终版.html 一比一复刻：
 * 世界单位 = 1mm，业务坐标 x → 世界 x、y → 世界 z、z × 0.68 → 世界 y。
 * 白色机台 + 浅蓝网格台面、白色铝型材龙门架、深蓝电池仓托盘、
 * M400 停机坪、HOME / WORK ZERO 地标与白底蓝字胶囊标签。
 */

interface Props {
  /** 0~7 接口轴坐标 */
  axes: number[]
  /** 夹爪开合 0（闭合）~1（张开） */
  jaw: number
  /** 收桨动画 0~1 */
  propFold: number
  slots: boolean[]
  uavBattery: boolean
  carrying: 'slot' | 'uav' | null
  uavOn: boolean
  matching: boolean
  pressing: boolean
  /** 停机坪上是否停着无人机 */
  hasUav?: boolean
  markers?: ArmMarker[]
  target?: { x: number; y: number } | null
}

const props = withDefaults(defineProps<Props>(), {
  hasUav: true,
  markers: () => [],
  target: null,
})

const emit = defineEmits<{ (event: 'label-click', cmd: string): void }>()

type SceneView = 'iso' | 'top' | 'front' | 'side'

/** 龙门架横梁中心高度 */
const BEAM_Y = 460
/** 立柱所在的 X / Z */
const POST_X = 600
const POST_Z = 540
/** 台面尺寸 */
const TABLE_W = 1560
const TABLE_D = 1300
/** 机械臂 Z 轴（0~600）→ 世界高度 */
const Z_SCALE = 0.68
const RAIL_LEN = POST_Z * 2 + 60
const BEAM_LEN = POST_X * 2 + 40

const mapX = (value: number) => Number(value)
const mapDepth = (value: number) => Number(value)
const mapHeight = (value: number) => Number(value) * Z_SCALE
const mapLift = (value: number) => Math.max(0, Number(value))

const hostElRef = ref<HTMLDivElement | null>(null)

/* ---------------- 标签气泡 ---------------- */

function makeLabel(text: string, cmd?: string): CSS2DObject {
  const el = document.createElement('div')
  el.className = 'arm-label'
  el.textContent = text
  if (cmd) {
    el.title = `发送 ${cmd}`
    el.addEventListener('click', (event) => {
      event.stopPropagation()
      emit('label-click', cmd)
    })
  }
  return new CSS2DObject(el)
}

interface PropRig {
  sx: number
  sz: number
  arm: THREE.Mesh
  motor: THREE.Mesh
  pivot: THREE.Group
}

interface SceneContext {
  renderer: THREE.WebGLRenderer
  labelRenderer: CSS2DRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  gantryBeam: THREE.Group
  rig: THREE.Group
  shaft: THREE.Mesh
  hub: THREE.Mesh
  cross: THREE.Mesh
  fingerL: THREE.Mesh
  fingerR: THREE.Mesh
  carried: THREE.Mesh
  plate: THREE.Group
  supports: THREE.Mesh[]
  drone: THREE.Group
  droneBattery: THREE.Object3D
  droneLed: THREE.MeshStandardMaterial
  propRigs: PropRig[]
  centerPads: THREE.Mesh[]
  propClamps: THREE.Mesh[]
  slotBatteries: THREE.Object3D[]
  targetGroup: THREE.Group
  targetRing: THREE.Mesh
  targetBeam: THREE.Mesh
  markerGroup: THREE.Group
  uavLabel: CSS2DObject
  visual: number[]
  jawVisual: number
  foldVisual: number
  spin: number
  flashUntil: number
  raf: number
  last: number
  observer: ResizeObserver | null
  cameraTween: {
    fromPosition: THREE.Vector3
    toPosition: THREE.Vector3
    fromTarget: THREE.Vector3
    toTarget: THREE.Vector3
    start: number
    duration: number
  } | null
}

let ctx: SceneContext | null = null

/* ---------------- 构建 ---------------- */

function buildScene(host: HTMLDivElement): SceneContext {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setClearAlpha(0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.domElement.style.position = 'absolute'
  renderer.domElement.style.inset = '0'
  renderer.domElement.style.display = 'block'
  host.appendChild(renderer.domElement)

  const labelRenderer = new CSS2DRenderer()
  Object.assign(labelRenderer.domElement.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    pointerEvents: 'none',
  })
  host.appendChild(labelRenderer.domElement)

  const scene = new THREE.Scene()
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture

  const camera = new THREE.PerspectiveCamera(32, 1, 20, 9000)
  camera.position.set(0, 520, 1650)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(40, 130, 20)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.maxPolarAngle = Math.PI * 0.495
  controls.minDistance = 480
  controls.maxDistance = 4200
  controls.update()

  scene.add(new THREE.HemisphereLight(0xffffff, 0xbcd4f5, 0.6))

  const sun = new THREE.DirectionalLight(0xffffff, 2.3)
  sun.position.set(-700, 1400, 1000)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {
    left: -1100,
    right: 1100,
    top: 1020,
    bottom: -1020,
    near: 200,
    far: 3600,
  })
  sun.shadow.radius = 4
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 1.2
  scene.add(sun)

  const fill = new THREE.DirectionalLight(0x9ccaff, 0.7)
  fill.position.set(900, 500, -700)
  scene.add(fill)

  /* ---------- 材质 ---------- */
  const M = {
    white: new THREE.MeshPhysicalMaterial({
      color: 0xf4f8ff,
      roughness: 0.32,
      metalness: 0.12,
      clearcoat: 0.7,
      clearcoatRoughness: 0.25,
    }),
    silver: new THREE.MeshStandardMaterial({ color: 0xd3dbe8, roughness: 0.26, metalness: 0.85 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d2844, roughness: 0.42, metalness: 0.35 }),
    body: new THREE.MeshStandardMaterial({ color: 0x4d5c7e, roughness: 0.48, metalness: 0.3 }),
    lens: new THREE.MeshStandardMaterial({ color: 0x0a1020, roughness: 0.08, metalness: 0.85 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x8fd0ff,
      roughness: 0.12,
      metalness: 0,
      clearcoat: 1,
      transparent: true,
      opacity: 0.9,
      emissive: 0x2b8cff,
      emissiveIntensity: 0.35,
    }),
    pad: new THREE.MeshStandardMaterial({
      color: 0x4b95ff,
      emissive: 0x2b6fe0,
      emissiveIntensity: 0.55,
      roughness: 0.3,
    }),
    slab: new THREE.MeshPhysicalMaterial({
      color: 0xdbe8fa,
      roughness: 0.25,
      metalness: 0.05,
      clearcoat: 0.8,
    }),
    glow: new THREE.MeshBasicMaterial({ color: 0x5ab4ff, toneMapped: false }),
    disc: new THREE.MeshBasicMaterial({
      color: 0x1b2745,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    }),
  }
  Object.values(M).forEach((material) => {
    if ('envMapIntensity' in material) {
      ;(material as THREE.MeshStandardMaterial).envMapIntensity = 0.75
    }
  })

  /* ---------- 工具 ---------- */
  const root = new THREE.Group()
  scene.add(root)

  const rounded = (w: number, h: number, d: number, r = 3): RoundedBoxGeometry =>
    new RoundedBoxGeometry(w, h, d, 4, Math.max(0.4, Math.min(r, Math.min(w, h, d) / 2 - 0.02)))
  const cyl = (r: number, h: number, seg = 28): THREE.CylinderGeometry =>
    new THREE.CylinderGeometry(r, r, h, seg)
  const mk = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    parent: THREE.Object3D = root,
    cast = true,
    receive = true,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    parent.add(mesh)
    return mesh
  }
  const radial = (stops: Array<[number, string]>): THREE.CanvasTexture => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const painter = canvas.getContext('2d')
    if (painter) {
      const gradient = painter.createRadialGradient(128, 128, 0, 128, 128, 128)
      stops.forEach(([offset, color]) => gradient.addColorStop(offset, color))
      painter.fillStyle = gradient
      painter.fillRect(0, 0, 256, 256)
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    return texture
  }
  const makeBattery = (): THREE.Group => {
    const group = new THREE.Group()
    mk(rounded(44, 28, 38, 6), M.glass, 0, 0, 0, group)
    mk(new THREE.BoxGeometry(20, 1.2, 5), M.glow, 0, 14.1, -9, group, false, false)
    mk(new THREE.SphereGeometry(2.2, 12, 12), M.glow, 0, 5.5, 19.2, group, false, false)
    return group
  }

  /* ---------- 台面 ---------- */
  mk(rounded(TABLE_W, 30, TABLE_D, 16), M.slab, 0, -15, 0, root, false, true)

  const fc = document.createElement('canvas')
  fc.width = fc.height = 128
  {
    const painter = fc.getContext('2d')
    if (painter) {
      painter.fillStyle = '#f3f8ff'
      painter.fillRect(0, 0, 128, 128)
      painter.strokeStyle = 'rgba(110, 165, 235, 0.28)'
      painter.lineWidth = 2
      painter.strokeRect(0, 0, 128, 128)
    }
  }
  const ft = new THREE.CanvasTexture(fc)
  ft.colorSpace = THREE.SRGBColorSpace
  ft.wrapS = ft.wrapT = THREE.RepeatWrapping
  ft.repeat.set((TABLE_W - 24) / 130, (TABLE_D - 24) / 130)
  ft.anisotropy = 8
  const tableTop = new THREE.Mesh(
    new THREE.PlaneGeometry(TABLE_W - 24, TABLE_D - 24),
    new THREE.MeshStandardMaterial({ map: ft, roughness: 0.3, metalness: 0, envMapIntensity: 0.9 }),
  )
  tableTop.rotation.x = -Math.PI / 2
  tableTop.position.y = 0.4
  tableTop.receiveShadow = true
  root.add(tableTop)

  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(920, 720),
    new THREE.MeshBasicMaterial({
      map: radial([
        [0, 'rgba(70, 160, 255, 0.34)'],
        [0.55, 'rgba(70, 160, 255, 0.12)'],
        [1, 'rgba(70, 160, 255, 0)'],
      ]),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  halo.rotation.x = -Math.PI / 2
  halo.position.y = 1.2
  root.add(halo)

  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1960, 1700),
    new THREE.MeshBasicMaterial({
      map: radial([
        [0, 'rgba(20, 50, 100, 0.5)'],
        [0.6, 'rgba(20, 50, 100, 0.22)'],
        [1, 'rgba(20, 50, 100, 0)'],
      ]),
      transparent: true,
      depthWrite: false,
    }),
  )
  contactShadow.rotation.x = -Math.PI / 2
  contactShadow.position.y = -32
  root.add(contactShadow)

  /* ---------- 龙门架 ---------- */
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * POST_X
      const z = sz * POST_Z
      mk(rounded(48, 16, 48, 4), M.dark, x, 8, z)
      mk(rounded(20, BEAM_Y - 16, 20, 6), M.white, x, BEAM_Y / 2, z)
      mk(rounded(34, 34, 34, 8), M.dark, x, BEAM_Y, z)

      const motor = mk(cyl(11, 14, 20), M.dark, x, BEAM_Y, z + sz * 22)
      motor.rotation.x = Math.PI / 2

      mk(new THREE.SphereGeometry(3, 10, 10), M.glow, x, 24, z + sz * 10.5, root, false, false)
    }
  }

  for (const sx of [-1, 1]) {
    mk(rounded(20, 20, RAIL_LEN, 6), M.white, sx * POST_X, BEAM_Y, 0)
    mk(new THREE.BoxGeometry(1.2, 2.5, RAIL_LEN - 90), M.glow, sx * POST_X - sx * 10.5, BEAM_Y + 2, 0, root, false, false)
  }

  const gantryBeam = new THREE.Group()
  root.add(gantryBeam)
  mk(rounded(BEAM_LEN, 20, 20, 6), M.white, 0, BEAM_Y, 0, gantryBeam)
  mk(new THREE.BoxGeometry(BEAM_LEN - 140, 2.5, 1.2), M.glow, 0, BEAM_Y + 2, 10.4, gantryBeam, false, false)
  mk(rounded(36, 34, 52, 6), M.dark, -POST_X, BEAM_Y, 0, gantryBeam)
  mk(rounded(36, 34, 52, 6), M.dark, POST_X, BEAM_Y, 0, gantryBeam)

  /* ---------- 机械臂（滑台 + 伸缩杆 + 夹爪） ---------- */
  const rig = new THREE.Group()
  root.add(rig)

  mk(rounded(70, 48, 48, 8), M.dark, 0, BEAM_Y, 0, rig)
  mk(cyl(14, 90, 28), M.silver, 0, BEAM_Y + 69, 0, rig)
  mk(new THREE.SphereGeometry(3.2, 12, 12), M.glow, 0, BEAM_Y, 24.6, rig, false, false)

  const shaft = mk(cyl(10, 1, 24), M.white, 0, 0, 0, rig)
  const hub = mk(rounded(46, 18, 36, 5), M.dark, 0, 0, 0, rig)
  mk(new THREE.BoxGeometry(22, 2, 1), M.glow, 0, 0, 18.4, hub, false, false)
  const cross = mk(new THREE.BoxGeometry(1, 6, 12), M.dark, 0, 0, 0, rig)
  const fingerL = mk(rounded(9, 34, 14, 2), M.dark, 0, 0, 0, rig)
  const fingerR = mk(rounded(9, 34, 14, 2), M.dark, 0, 0, 0, rig)

  const carried = mk(rounded(44, 28, 38, 5), M.glass.clone(), 0, 0, 0, rig)
  carried.visible = false

  /* ---------- 停机坪 + 升降 ---------- */
  const liftOriginX = mapX(ARM_POSES.uav.x)
  const liftOriginZ = mapDepth(ARM_POSES.uav.y)

  const liftBase = new THREE.Group()
  liftBase.position.set(liftOriginX, 0, liftOriginZ)
  root.add(liftBase)

  mk(rounded(430, 16, 330, 6), M.white, 0, 8, 0, liftBase)
  mk(rounded(436, 4, 336, 2), M.pad, 0, 3, 0, liftBase, false, false)

  const supports: THREE.Mesh[] = []
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      supports.push(mk(cyl(7, 1, 16), M.silver, sx * 140, 16, sz * 90, liftBase))
    }
  }

  const plate = new THREE.Group()
  liftBase.add(plate)
  mk(rounded(360, 10, 260, 4), M.white, 0, 0, 0, plate)
  mk(new THREE.BoxGeometry(300, 2.5, 1.5), M.glow, 0, 0, 130.4, plate, false, false)

  const centerPads = [
    mk(rounded(14, 18, 130, 3), M.pad, -168, 14, 0, plate),
    mk(rounded(14, 18, 130, 3), M.pad, 168, 14, 0, plate),
    mk(rounded(120, 18, 14, 3), M.pad, 0, 14, -132, plate),
    mk(rounded(120, 18, 14, 3), M.pad, 0, 14, 132, plate),
  ]

  const propClamps = [
    mk(rounded(8, 34, 26, 2), M.dark, -178, 19, 0, plate),
    mk(rounded(8, 34, 26, 2), M.dark, 178, 19, 0, plate),
    mk(rounded(26, 34, 8, 2), M.dark, 0, 19, -142, plate),
    mk(rounded(26, 34, 8, 2), M.dark, 0, 19, 142, plate),
  ]

  /* ---------- 无人机 M400 ---------- */
  const drone = new THREE.Group()
  liftBase.add(drone)

  for (const sx of [-1, 1]) {
    const armBar = mk(new THREE.CapsuleGeometry(3.5, 150, 6, 12), M.dark, sx * 66, 5, 0, drone)
    armBar.rotation.x = Math.PI / 2
  }

  mk(rounded(120, 40, 84, 10), M.body, 0, 34, 0, drone)
  mk(rounded(72, 3, 56, 1.5), M.dark, 0, 55.5, 0, drone)
  mk(rounded(46, 22, 16, 4), M.dark, 0, 36, 48, drone)
  mk(new THREE.SphereGeometry(2.2, 10, 10), M.glow, 0, 36, 56.6, drone, false, false)
  mk(rounded(30, 14, 22, 4), M.dark, 0, 12, 50, drone)
  mk(new THREE.SphereGeometry(6, 16, 16), M.lens, 0, 12, 62, drone)
  mk(cyl(8, 6, 20), M.dark, 0, 57, -34, drone)

  const droneBattery = makeBattery()
  droneBattery.position.set(0, 69, 0)
  drone.add(droneBattery)

  const droneLedMaterial = new THREE.MeshStandardMaterial({
    color: 0x1fd18f,
    emissive: 0x0f9c6b,
    emissiveIntensity: 1.05,
    roughness: 0.25,
    metalness: 0.15,
  })
  mk(new THREE.SphereGeometry(3, 12, 12), droneLedMaterial, 30, 10, 18, drone)

  const propRigs: PropRig[] = []
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const arm = mk(cyl(5.5, 1, 16), M.dark, 0, 0, 0, drone)
      const motor = mk(cyl(11, 18, 20), M.dark, 0, 0, 0, drone)

      const pivot = new THREE.Group()
      drone.add(pivot)
      mk(new THREE.CylinderGeometry(70, 70, 1, 48), M.disc, 0, 0, 0, pivot, false, false)
      mk(new THREE.BoxGeometry(136, 1.8, 9), M.dark, 0, 1.2, 0, pivot, true, false)
      const blade = mk(new THREE.BoxGeometry(136, 1.8, 9), M.dark, 0, 1.2, 0, pivot, true, false)
      blade.rotation.y = Math.PI / 2
      mk(cyl(5, 5, 16), M.silver, 0, 2, 0, pivot, false, false)

      propRigs.push({ sx, sz, arm, motor, pivot })
    }
  }

  /* ---------- 电池仓 ---------- */
  const slotDefs = ARM_POSES.battery.map((pose, index) => ({
    x: pose.x,
    y: pose.y,
    label: `电池仓 ${index + 1}`,
  }))
  const slotXs = slotDefs.map((def) => def.x)
  const trayX = (Math.min(...slotXs) + Math.max(...slotXs)) / 2
  const trayW = Math.max(...slotXs) - Math.min(...slotXs) + 200
  const trayZ = slotDefs[0]?.y ?? 0
  mk(rounded(trayW, 8, 140, 3), M.dark, trayX, 4, trayZ)

  const slotBatteries: THREE.Object3D[] = []
  slotDefs.forEach((def, index) => {
    const group = new THREE.Group()
    group.position.set(mapX(def.x), 0, mapDepth(def.y))
    root.add(group)

    const ring = new THREE.Mesh(new THREE.TorusGeometry(42, 1.6, 8, 56), M.glow)
    ring.rotation.x = Math.PI / 2
    ring.position.y = 8.8
    group.add(ring)
    mk(rounded(92, 2, 76, 2), M.body, 0, 8.6, 0, group, false, true)

    const battery = makeBattery()
    battery.position.y = 23
    group.add(battery)
    slotBatteries.push(battery)

    const label = makeLabel(def.label, `armToBattery${index + 1}`)
    label.position.set(0, 78, 0)
    group.add(label)
  })

  /* ---------- HOME / WORK ZERO ---------- */
  const homePose = ARM_POSES.home
  mk(rounded(60, 8, 60, 3), M.dark, mapX(homePose.x), 4, mapDepth(homePose.y))
  mk(cyl(14, 2, 32), M.glow, mapX(homePose.x), 9, mapDepth(homePose.y), root, false, false)

  const homeLabel = makeLabel('HOME', 'armToHome')
  homeLabel.position.set(mapX(homePose.x), 64, mapDepth(homePose.y))
  root.add(homeLabel)

  const zeroPose = ARM_POSES.zero
  const zeroGroup = new THREE.Group()
  zeroGroup.position.set(mapX(zeroPose.x), 0, mapDepth(zeroPose.y))
  root.add(zeroGroup)
  {
    const ring = new THREE.Mesh(new THREE.RingGeometry(22, 27, 48), M.glow)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 1.4
    zeroGroup.add(ring)
    mk(new THREE.BoxGeometry(70, 0.6, 2), M.glow, 0, 1.4, 0, zeroGroup, false, false)
    mk(new THREE.BoxGeometry(2, 0.6, 70), M.glow, 0, 1.4, 0, zeroGroup, false, false)
  }

  const zeroLabel = makeLabel('WORK ZERO', 'armWorkToZero')
  zeroLabel.position.set(mapX(zeroPose.x), 18, mapDepth(zeroPose.y) + 46)
  root.add(zeroLabel)

  const uavLabel = makeLabel('M400', 'armToUav')
  uavLabel.position.set(liftOriginX + 210, 150, liftOriginZ)
  root.add(uavLabel)

  /* ---------- 目标点位标记 ---------- */
  const targetGroup = new THREE.Group()
  targetGroup.visible = false
  root.add(targetGroup)

  const targetRing = new THREE.Mesh(
    new THREE.TorusGeometry(34, 3, 10, 48),
    new THREE.MeshBasicMaterial({ color: 0x2f7bff, transparent: true, opacity: 0.9, depthWrite: false }),
  )
  targetRing.rotation.x = -Math.PI / 2
  targetRing.position.y = 3
  targetGroup.add(targetRing)

  const targetBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.2, 1.2, 320, 8),
    new THREE.MeshBasicMaterial({ color: 0x2f7bff, transparent: true, opacity: 0.35, depthWrite: false }),
  )
  targetBeam.position.y = 160
  targetGroup.add(targetBeam)

  const markerGroup = new THREE.Group()
  root.add(markerGroup)

  return {
    renderer,
    labelRenderer,
    scene,
    camera,
    controls,
    gantryBeam,
    rig,
    shaft,
    hub,
    cross,
    fingerL,
    fingerR,
    carried,
    plate,
    supports,
    drone,
    droneBattery,
    droneLed: droneLedMaterial,
    propRigs,
    centerPads,
    propClamps,
    slotBatteries,
    targetGroup,
    targetRing,
    targetBeam,
    markerGroup,
    uavLabel,
    visual: Array.from({ length: 8 }, (_, index) => Number(props.axes[index] ?? 0)),
    jawVisual: props.jaw,
    foldVisual: props.propFold,
    spin: 0,
    flashUntil: 0,
    raf: 0,
    last: performance.now(),
    observer: null,
    cameraTween: null,
  }
}

/* ---------------- 每帧同步 ---------------- */

const UP = new THREE.Vector3(0, 1, 0)
const AV = new THREE.Vector3()
const BV = new THREE.Vector3()
const DV = new THREE.Vector3()

function limb(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  DV.subVectors(b, a)
  const length = DV.length() || 0.001
  mesh.position.addVectors(a, b).multiplyScalar(0.5)
  mesh.quaternion.setFromUnitVectors(UP, DV.normalize())
  mesh.scale.set(1, length, 1)
}

function syncScene(dt: number): void {
  const c = ctx
  if (!c) return
  const now = performance.now()

  for (let i = 0; i < 8; i += 1) {
    const target = Number(props.axes[i] ?? 0)
    const diff = target - c.visual[i]
    c.visual[i] += diff * Math.min(1, dt * 14)
    if (Math.abs(diff) < 0.02) c.visual[i] = target
  }
  c.jawVisual += (props.jaw - c.jawVisual) * Math.min(1, dt * 12)
  c.foldVisual += (props.propFold - c.foldVisual) * Math.min(1, dt * 8)

  const worldX = mapX(c.visual[0])
  const worldZ = mapDepth(c.visual[1])
  const worldY = mapHeight(c.visual[2])
  const liftY = mapLift(c.visual[3])

  const k1 = 1 - 0.6 * THREE.MathUtils.clamp(c.visual[6], 0, 150) / 150
  const k2 = 1 - 0.6 * THREE.MathUtils.clamp(c.visual[7], 0, 150) / 150
  const pk = 0.55 + 0.45 * (k1 + k2) / 2

  /* 横梁 / 滑台 / 机械臂 */
  c.gantryBeam.position.z = worldZ
  c.rig.position.set(worldX, 0, worldZ)

  const shaftTop = BEAM_Y - 24
  const shaftBottom = Math.min(shaftTop - 12, worldY + 52)
  c.shaft.scale.y = Math.max(12, shaftTop - shaftBottom)
  c.shaft.position.y = (shaftTop + shaftBottom) / 2

  const fingerOffset = 27 + c.jawVisual * 19
  c.hub.position.y = worldY + 46
  c.cross.position.y = worldY + 30
  c.cross.scale.x = fingerOffset * 2 + 9
  c.fingerL.position.set(-fingerOffset, worldY + 17, 0)
  c.fingerR.position.set(fingerOffset, worldY + 17, 0)
  c.carried.position.y = worldY + 14
  c.carried.visible = Boolean(props.carrying)
  if (props.carrying) {
    const carriedMaterial = c.carried.material as THREE.MeshStandardMaterial
    carriedMaterial.color.set(props.carrying === 'uav' ? 0x4aa8ff : 0x58d0ff)
  }

  /* 停机坪升降 */
  c.plate.position.y = liftY + 21
  c.supports.forEach((support) => {
    support.scale.y = Math.max(0.001, liftY)
    support.position.y = 16 + liftY / 2
    support.visible = liftY > 1
  })
  c.drone.position.y = liftY + 26
  c.drone.visible = props.hasUav
  c.uavLabel.visible = props.hasUav
  c.uavLabel.position.set(mapX(ARM_POSES.uav.x) + 210, liftY + 150, mapDepth(ARM_POSES.uav.y))

  /* 归中 / 收桨 */
  const padX = THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(c.visual[4], 0, 100), 0, 100, 168, 76)
  const padZ = THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(c.visual[5], 0, 100), 0, 100, 132, 86)
  c.centerPads[0].position.set(-padX, 14, 0)
  c.centerPads[1].position.set(padX, 14, 0)
  c.centerPads[2].position.set(0, 14, -padZ)
  c.centerPads[3].position.set(0, 14, padZ)

  const clampX = THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(c.visual[6], 0, 100), 0, 100, 178, 116)
  const clampZ = THREE.MathUtils.mapLinear(THREE.MathUtils.clamp(c.visual[7], 0, 100), 0, 100, 142, 96)
  c.propClamps[0].position.set(-clampX, 19, 0)
  c.propClamps[1].position.set(clampX, 19, 0)
  c.propClamps[2].position.set(0, 19, -clampZ)
  c.propClamps[3].position.set(0, 19, clampZ)

  /* 无人机机臂 + 桨盘 */
  const spinning = Boolean(props.hasUav && props.uavOn)
  if (spinning) c.spin += dt * 42
  for (const prop of c.propRigs) {
    const tx = prop.sx * 140 * k1
    const tz = prop.sz * 100 * k2
    limb(prop.arm, AV.set(prop.sx * 40, 44, prop.sz * 28), BV.set(tx, 48, tz))
    prop.motor.position.set(tx, 52, tz)
    prop.pivot.position.set(tx, 64, tz)
    prop.pivot.scale.set(pk, 1, pk)
    prop.pivot.rotation.y = (prop.sx * prop.sz > 0 ? 1 : -1) * (c.spin + c.foldVisual * 0.82)
  }

  /* 电池 */
  c.slotBatteries.forEach((battery, index) => {
    battery.visible = Boolean(props.slots[index])
  })
  c.droneBattery.visible = props.hasUav && props.uavBattery

  /* 指示灯 */
  const flashing = now < c.flashUntil
  if (props.pressing || props.matching) {
    c.flashUntil = Math.max(c.flashUntil, now + 180)
  }
  c.droneLed.emissiveIntensity = flashing
    ? 1.6 + Math.abs(Math.sin(now * 0.026)) * 2.4
    : props.uavOn
      ? 1.5
      : 0.4
  c.droneLed.color.set(props.uavOn ? 0x1fd18f : 0x9fb2c8)

  /* 目标点位 */
  if (props.target) {
    c.targetGroup.visible = true
    c.targetGroup.position.set(mapX(props.target.x), 2, mapDepth(props.target.y))
    const scale = 1 + Math.sin(now * 0.006) * 0.065
    c.targetRing.scale.setScalar(scale)
    const beamMaterial = c.targetBeam.material as THREE.MeshBasicMaterial
    beamMaterial.opacity = 0.18 + Math.abs(Math.sin(now * 0.004)) * 0.3
  } else {
    c.targetGroup.visible = false
  }
}

/** 只绘制「初始坐标」中当前选中的点位，避免场景堆满标签 */
function rebuildMarkers(): void {
  const c = ctx
  if (!c) return
  c.markerGroup.clear()

  const active = props.markers.filter((marker) => marker.active)
  for (const marker of active) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(34, 44, 40),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(mapX(marker.x), 8, mapDepth(marker.y))
    ring.renderOrder = 55
    c.markerGroup.add(ring)

    const label = makeLabel(marker.name)
    label.position.set(mapX(marker.x), 64, mapDepth(marker.y))
    c.markerGroup.add(label)
  }
}

/* ---------------- 视角 ---------------- */

function tweenCamera(position: THREE.Vector3, target: THREE.Vector3, duration = 700): void {
  const c = ctx
  if (!c) return
  c.cameraTween = {
    fromPosition: c.camera.position.clone(),
    toPosition: position.clone(),
    fromTarget: c.controls.target.clone(),
    toTarget: target.clone(),
    start: performance.now(),
    duration,
  }
}

function setView(view: SceneView, instant = false): void {
  const c = ctx
  if (!c) return
  const presets: Record<SceneView, [number[], number[]]> = {
    front: [[0, 520, 1650], [40, 130, 20]],
    top: [[40, 2200, 240], [40, 0, 0]],
    side: [[1850, 620, 160], [0, 150, 0]],
    iso: [[1050, 900, 1350], [40, 100, 0]],
  }
  const [offset, target] = presets[view]
  const fit = Math.max(1, 1.5 / c.camera.aspect)
  const targetV = new THREE.Vector3(target[0], target[1], target[2])
  const position = targetV
    .clone()
    .add(new THREE.Vector3(offset[0], offset[1], offset[2]).multiplyScalar(fit))

  if (instant) {
    c.camera.position.copy(position)
    c.controls.target.copy(targetV)
    c.controls.update()
    return
  }
  tweenCamera(position, targetV)
}

function focusOn(x: number, y: number): void {
  const c = ctx
  if (!c) return
  const focus = new THREE.Vector3(mapX(x) * 0.7, 140, mapDepth(y) * 0.7)
  const direction = new THREE.Vector3(x > 0 ? -0.5 : 0.5, 0.95, y > 0 ? -0.7 : 0.7).normalize()
  tweenCamera(focus.clone().addScaledVector(direction, 1150), focus)
}

defineExpose({ setView, focusOn })

/* ---------------- 生命周期 ---------------- */

function resize(): void {
  const c = ctx
  const host = hostElRef.value
  if (!c || !host) return
  const width = host.clientWidth
  const height = host.clientHeight
  if (!width || !height) return
  c.renderer.setSize(width, height, false)
  c.labelRenderer.setSize(width, height)
  c.camera.aspect = width / height
  c.camera.updateProjectionMatrix()
}

function loop(now: number): void {
  const c = ctx
  if (!c) return
  const dt = Math.min(0.05, (now - c.last) / 1000)
  c.last = now
  if (c.cameraTween) {
    const tween = c.cameraTween
    const progress = Math.min(1, (now - tween.start) / tween.duration)
    const eased = 1 - Math.pow(1 - progress, 3)
    c.camera.position.lerpVectors(tween.fromPosition, tween.toPosition, eased)
    c.controls.target.lerpVectors(tween.fromTarget, tween.toTarget, eased)
    if (progress >= 1) c.cameraTween = null
  }
  syncScene(dt)
  c.controls.update()
  c.renderer.render(c.scene, c.camera)
  c.labelRenderer.render(c.scene, c.camera)
  c.raf = requestAnimationFrame(loop)
}

onMounted(() => {
  const host = hostElRef.value
  if (!host) return
  ctx = buildScene(host)
  ctx.controls.addEventListener('start', () => {
    if (ctx) ctx.cameraTween = null
  })
  rebuildMarkers()
  resize()
  setView('front', true)
  ctx.observer = new ResizeObserver(resize)
  ctx.observer.observe(host)
  ctx.raf = requestAnimationFrame(loop)
})

watch(() => props.markers, rebuildMarkers, { deep: true })

onBeforeUnmount(() => {
  const c = ctx
  ctx = null
  if (!c) return
  cancelAnimationFrame(c.raf)
  c.observer?.disconnect()
  c.controls.dispose()
  c.scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(material)) material.forEach((item) => item.dispose())
    else material?.dispose()
  })
  c.labelRenderer.domElement.remove()
  c.renderer.dispose()
  c.renderer.domElement.remove()
})
</script>

<template>
  <div ref="hostElRef" class="arm-scene" />
</template>

<style scoped>
.arm-scene {
  position: absolute;
  inset: 0;
}

.arm-scene :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}

.arm-scene :deep(.arm-label) {
  padding: 2px 10px;
  border: 1px solid #bcd5f7;
  border-radius: 99px;
  background: rgba(255, 255, 255, 0.93);
  color: #1b3d8f;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  pointer-events: auto;
  box-shadow: 0 3px 10px rgba(42, 107, 255, 0.2);
  transition:
    background 0.15s,
    color 0.15s,
    border-color 0.15s;
}

.arm-scene :deep(.arm-label:hover) {
  border-color: #2a6bff;
  background: #2a6bff;
  color: #fff;
}
</style>
