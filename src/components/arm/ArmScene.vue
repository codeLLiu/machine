<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { ARM_POSES, type ArmMarker } from '@/composables/armRobot'

/**
 * 场景几何、材质、坐标映射 1:1 移植自 docs/UI设计稿/机械臂4.html
 * （台面 9.1×6.5、白色作业垫、龙门架、电池仓、M400 停机坪、HOME / WORK ZERO 地标）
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
  markers?: ArmMarker[]
  target?: { x: number; y: number } | null
}

const props = withDefaults(defineProps<Props>(), {
  markers: () => [],
  target: null,
})

type SceneView = 'iso' | 'top' | 'front'

const BEAM_Y = 2.72
const MAP_X_MIN = -500
const MAP_X_MAX = 500
const MAP_Y_MIN = -500
const MAP_Y_MAX = 500
const MAP_Z_MAX = 600

const mapX = (value: number) => THREE.MathUtils.mapLinear(value, MAP_X_MIN, MAP_X_MAX, -2.25, 2.25)
const mapDepth = (value: number) => THREE.MathUtils.mapLinear(value, MAP_Y_MIN, MAP_Y_MAX, -1.75, 1.75)
const mapHeight = (value: number) => 0.25 + (Number(value) / MAP_Z_MAX) * 2.15
const mapLift = (value: number) => 0.08 + (Number(value) / 260) * 0.65

const hostEl = ref<HTMLDivElement | null>(null)

interface SceneContext {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  gantryBeam: THREE.Group
  carriage: THREE.Group
  rail: THREE.Mesh
  tool: THREE.Group
  fingerL: THREE.Group
  fingerR: THREE.Group
  carried: THREE.Mesh
  lift: THREE.Group
  droneBattery: THREE.Mesh
  droneLed: THREE.MeshStandardMaterial
  propPivots: THREE.Group[]
  centerPads: THREE.Mesh[]
  propClamps: THREE.Mesh[]
  slotBatteries: THREE.Mesh[]
  targetGroup: THREE.Group
  targetRing: THREE.Mesh
  targetBeam: THREE.Mesh
  markerGroup: THREE.Group
  visual: number[]
  jawVisual: number
  foldVisual: number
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
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  host.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x071014)
  scene.fog = new THREE.Fog(0x071014, 15, 31)

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80)
  camera.position.set(6.3, 5.5, 8.7)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 1.25, 0.05)
  controls.enableDamping = true
  controls.dampingFactor = 0.075
  controls.minDistance = 4.2
  controls.maxDistance = 16
  controls.maxPolarAngle = Math.PI * 0.48
  /* 放宽到接近正俯视，保证「俯视」按钮能真正垂直向下看 */
  controls.minPolarAngle = 0.02
  controls.update()

  scene.add(new THREE.HemisphereLight(0xc4ecff, 0x051114, 1.6))

  const key = new THREE.DirectionalLight(0xffffff, 2.65)
  key.position.set(4.5, 8.5, 5.2)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -8
  key.shadow.camera.right = 8
  key.shadow.camera.top = 8
  key.shadow.camera.bottom = -8
  key.shadow.camera.near = 0.5
  key.shadow.camera.far = 28
  key.shadow.bias = -0.00025
  scene.add(key)

  const fill = new THREE.DirectionalLight(0x4ae5d1, 1.25)
  fill.position.set(-6, 4, -5)
  scene.add(fill)

  const rim = new THREE.PointLight(0x297dff, 26, 18, 2)
  rim.position.set(0, 4.2, -5.2)
  scene.add(rim)

  const M = {
    table: new THREE.MeshStandardMaterial({ color: 0x1e5d46, roughness: 0.88, metalness: 0.04 }),
    base: new THREE.MeshStandardMaterial({ color: 0x09191b, roughness: 0.9, metalness: 0.08 }),
    paper: new THREE.MeshStandardMaterial({ color: 0xe7eee5, roughness: 0.7, metalness: 0 }),
    alu: new THREE.MeshStandardMaterial({ color: 0xc0c9ce, roughness: 0.32, metalness: 0.58 }),
    aluDark: new THREE.MeshStandardMaterial({ color: 0x657178, roughness: 0.4, metalness: 0.55 }),
    black: new THREE.MeshStandardMaterial({ color: 0x151d22, roughness: 0.48, metalness: 0.38 }),
    warn: new THREE.MeshStandardMaterial({
      color: 0xe2b347,
      emissive: 0x3d2500,
      emissiveIntensity: 0.24,
      roughness: 0.42,
      metalness: 0.24,
    }),
    battery: new THREE.MeshStandardMaterial({
      color: 0x50b8ff,
      emissive: 0x082946,
      emissiveIntensity: 0.8,
      roughness: 0.32,
      metalness: 0.38,
    }),
    blueGlow: new THREE.MeshBasicMaterial({ color: 0x62d7ff, transparent: true, opacity: 0.58 }),
    caution: new THREE.MeshBasicMaterial({ color: 0xffc857, transparent: true, opacity: 0.34 }),
  }

  const box = (w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }

  const makeLabel = (text: string, color = '#cfeaf2', scale = 1) => {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 128
    const painter = canvas.getContext('2d')
    if (painter) {
      painter.clearRect(0, 0, canvas.width, canvas.height)
      painter.font = '700 54px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
      painter.textAlign = 'center'
      painter.textBaseline = 'middle'
      painter.shadowColor = 'rgba(0,0,0,.88)'
      painter.shadowBlur = 14
      painter.shadowOffsetY = 2
      painter.fillStyle = color
      painter.fillText(text, 256, 66)
    }
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
    )
    sprite.scale.set(1.55 * scale, 0.388 * scale, 1)
    sprite.renderOrder = 50
    return sprite
  }

  // ---------- 台面 ----------
  const tableBase = box(9.6, 0.55, 7.0, M.base, 0, -0.35, 0)
  tableBase.receiveShadow = true
  scene.add(tableBase)

  const tableTop = box(9.1, 0.14, 6.5, M.table, 0, 0, 0)
  tableTop.receiveShadow = true
  scene.add(tableTop)

  const paper = box(4.3, 0.025, 3.35, M.paper, 0.15, 0.095, 0.25)
  paper.receiveShadow = true
  scene.add(paper)

  const paperEdge = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(4.3, 0.026, 3.35)),
    new THREE.LineBasicMaterial({ color: 0xaacfc5, transparent: true, opacity: 0.34 }),
  )
  paperEdge.position.copy(paper.position)
  scene.add(paperEdge)

  const stripe1 = box(4.6, 0.012, 0.035, M.caution, 0.15, 0.114, -1.45)
  const stripe2 = box(4.6, 0.012, 0.035, M.caution, 0.15, 0.114, 1.95)
  const stripe3 = box(0.035, 0.012, 3.35, M.caution, -2.12, 0.114, 0.25)
  const stripe4 = box(0.035, 0.012, 3.35, M.caution, 2.42, 0.114, 0.25)
  stripe1.castShadow = stripe2.castShadow = stripe3.castShadow = stripe4.castShadow = false
  scene.add(stripe1, stripe2, stripe3, stripe4)

  const grid = new THREE.GridHelper(18, 36, 0x2a6b72, 0x173f45)
  grid.position.y = -0.34
  const gridMaterial = grid.material as THREE.Material
  gridMaterial.transparent = true
  gridMaterial.opacity = 0.18
  scene.add(grid)

  // ---------- 龙门架 ----------
  for (const x of [-2.35, 2.35]) {
    scene.add(box(0.16, 0.18, 4.55, M.alu, x, BEAM_Y, 0))
    scene.add(box(0.22, 0.055, 4.55, M.aluDark, x, BEAM_Y - 0.14, 0))

    for (const z of [-1.95, 1.95]) {
      scene.add(box(0.17, BEAM_Y - 0.24, 0.17, M.aluDark, x, BEAM_Y / 2 - 0.02, z))
      scene.add(box(0.42, 0.16, 0.44, M.black, x, 0.08, z))
    }

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.29, 22), M.black)
    motor.rotation.x = Math.PI / 2
    motor.position.set(x, BEAM_Y, 2.23)
    motor.castShadow = true
    scene.add(motor)
  }

  const gantryBeam = new THREE.Group()
  gantryBeam.position.y = BEAM_Y
  scene.add(gantryBeam)

  gantryBeam.add(box(5.08, 0.2, 0.26, M.alu, 0, 0, 0))
  gantryBeam.add(box(4.86, 0.045, 0.31, M.aluDark, 0, -0.12, 0.03))

  const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 4.64, 12), M.aluDark)
  screw.rotation.z = Math.PI / 2
  screw.position.set(0, -0.1, 0.14)
  gantryBeam.add(screw)

  const scaleStrip = box(4.52, 0.035, 0.018, M.warn, 0, 0.115, 0.145)
  scaleStrip.castShadow = false
  gantryBeam.add(scaleStrip)

  for (const x of [-2.52, 2.52]) {
    gantryBeam.add(box(0.18, 0.32, 0.34, M.black, x, 0, 0))
    const endMotor = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.25, 18), M.black)
    endMotor.rotation.z = Math.PI / 2
    endMotor.position.set(x + (x > 0 ? 0.2 : -0.2), 0, 0)
    endMotor.castShadow = true
    gantryBeam.add(endMotor)
  }

  const carriage = new THREE.Group()
  carriage.position.set(0, BEAM_Y, 0)
  scene.add(carriage)
  carriage.add(box(0.48, 0.34, 0.4, M.black, 0, 0, 0))

  for (const x of [-0.18, 0.18]) {
    for (const z of [-0.16, 0.16]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 12), M.aluDark)
      wheel.rotation.x = Math.PI / 2
      wheel.position.set(x, 0.02, z)
      carriage.add(wheel)
    }
  }

  const carriageLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0x55ffe7 }),
  )
  carriageLed.position.set(0.17, 0.19, 0.22)
  carriage.add(carriageLed)

  const zMotor = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.31, 18), M.aluDark)
  zMotor.position.y = 0.35
  zMotor.castShadow = true
  carriage.add(zMotor)

  const rail = box(0.17, 1, 0.17, M.alu, 0, 0, 0)
  rail.castShadow = true
  scene.add(rail)

  // ---------- 电池仓 ----------
  const slotDefs = [
    { x: -340, y: 320, label: '电池仓 1' },
    { x: 0, y: 320, label: '电池仓 2' },
    { x: 340, y: 320, label: '电池仓 3' },
  ]
  const slotBatteries: THREE.Mesh[] = []

  slotDefs.forEach((def, index) => {
    const group = new THREE.Group()
    group.position.set(mapX(def.x), 0.08, mapDepth(def.y))

    group.add(box(1.02, 0.18, 0.84, M.aluDark, 0, 0.07, 0))
    group.add(box(0.88, 0.06, 0.68, M.black, 0, 0.18, 0))

    const glow = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.012, 8, 32), M.blueGlow)
    glow.rotation.x = -Math.PI / 2
    glow.position.y = 0.23
    group.add(glow)

    const battery = box(0.42, 0.22, 0.3, M.battery.clone(), 0, 0.33, 0)
    group.add(battery)
    slotBatteries[index] = battery

    const statusLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x7cffcf }),
    )
    statusLed.position.set(0.18, 0.34, 0.18)
    group.add(statusLed)

    const label = makeLabel(def.label, '#9defff', 0.82)
    label.position.set(0, 0.93, 0)
    group.add(label)

    scene.add(group)
  })

  // ---------- 升降平台 + M400 ----------
  const lift = new THREE.Group()
  lift.position.set(0, mapLift(props.axes[3] ?? 0), mapDepth(ARM_POSES.uav.y))
  scene.add(lift)

  lift.add(box(2.35, 0.18, 1.6, M.black, 0, 0.16, 0))
  lift.add(box(2.08, 0.055, 1.35, M.aluDark, 0, 0.275, 0))

  const centerPads = [
    box(0.09, 0.22, 0.98, M.warn, -0.88, 0.45, 0),
    box(0.09, 0.22, 0.98, M.warn, 0.88, 0.45, 0),
    box(0.98, 0.22, 0.09, M.warn, 0, 0.45, 0.77),
    box(0.98, 0.22, 0.09, M.warn, 0, 0.45, -0.77),
  ]
  centerPads.forEach((pad) => lift.add(pad))

  const propClamps = [
    box(0.08, 0.34, 0.26, M.black, -0.94, 0.58, 0),
    box(0.08, 0.34, 0.26, M.black, 0.94, 0.58, 0),
    box(0.26, 0.34, 0.08, M.black, 0, 0.58, 0.77),
    box(0.26, 0.34, 0.08, M.black, 0, 0.58, -0.77),
  ]
  propClamps.forEach((clamp) => lift.add(clamp))

  const drone = new THREE.Group()
  drone.position.y = 0.6
  lift.add(drone)

  drone.add(box(0.72, 0.18, 0.48, M.black, 0, 0, 0))
  drone.add(box(0.5, 0.055, 0.32, M.alu, 0, 0.12, 0))
  drone.add(box(0.3, 0.04, 0.1, M.aluDark, 0, 0.04, 0.27))

  const propPivots: THREE.Group[] = []
  for (let i = 0; i < 4; i += 1) {
    const armGroup = new THREE.Group()
    armGroup.rotation.y = Math.PI / 4 + (i * Math.PI) / 2
    armGroup.add(box(0.58, 0.045, 0.075, M.aluDark, 0.32, 0, 0))

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 12), M.black)
    hub.position.set(0.64, 0.02, 0)
    hub.castShadow = true
    armGroup.add(hub)

    const pivot = new THREE.Group()
    pivot.position.set(0.64, 0.08, 0)
    pivot.add(box(0.52, 0.014, 0.07, M.aluDark, 0, 0, 0))
    armGroup.add(pivot)
    propPivots.push(pivot)

    drone.add(armGroup)
  }

  const droneBattery = box(0.3, 0.12, 0.23, M.battery.clone(), 0, 0.2, 0.02)
  drone.add(droneBattery)

  const droneLedMaterial = new THREE.MeshStandardMaterial({
    color: 0x1affc1,
    emissive: 0x14e8aa,
    emissiveIntensity: 1.2,
    roughness: 0.25,
    metalness: 0.15,
  })
  const droneLed = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), droneLedMaterial)
  droneLed.position.set(0.22, 0.1, 0.24)
  drone.add(droneLed)

  const droneLabel = makeLabel('M400', '#a5f6ff', 1.05)
  droneLabel.position.set(0, 1.0, 0)
  drone.add(droneLabel)

  // ---------- 夹爪 ----------
  const tool = new THREE.Group()
  scene.add(tool)

  const wristTop = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.2, 18), M.aluDark)
  wristTop.position.y = 0.03
  wristTop.castShadow = true
  tool.add(wristTop)

  tool.add(box(0.34, 0.16, 0.28, M.black, 0, -0.08, 0))

  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.16, 16), M.alu)
  wrist.position.y = -0.19
  wrist.castShadow = true
  tool.add(wrist)

  tool.add(box(0.29, 0.065, 0.17, M.black, 0, -0.28, 0))

  const makeFinger = () => {
    const group = new THREE.Group()
    group.add(box(0.08, 0.2, 0.1, M.black, 0, -0.1, 0))
    group.add(box(0.055, 0.1, 0.095, M.alu, 0, -0.22, 0))
    group.add(box(0.065, 0.055, 0.08, M.black, 0, -0.29, 0))
    return group
  }

  const fingerL = makeFinger()
  const fingerR = makeFinger()
  fingerL.position.set(-0.12, -0.18, 0)
  fingerR.position.set(0.12, -0.18, 0)
  tool.add(fingerL, fingerR)

  const carried = box(
    0.22,
    0.14,
    0.17,
    new THREE.MeshStandardMaterial({
      color: 0x53c8ff,
      emissive: 0x082946,
      emissiveIntensity: 0.85,
      roughness: 0.3,
      metalness: 0.38,
    }),
    0,
    -0.35,
    0,
  )
  carried.visible = false
  tool.add(carried)

  const toolLight = new THREE.PointLight(0x57ffe2, 0.7, 1.4, 2)
  toolLight.position.set(0, -0.28, 0)
  tool.add(toolLight)

  // ---------- 地标 ----------
  const addFloorRing = (x: number, z: number, color: number, text: string, labelColor: string) => {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.012, 8, 36),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.65 }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(x, 0.132, z)
    scene.add(ring)

    const label = makeLabel(text, labelColor, 0.68)
    label.position.set(x, 0.48, z)
    scene.add(label)
  }

  addFloorRing(mapX(ARM_POSES.home.x), mapDepth(ARM_POSES.home.y), 0xffc857, 'HOME', '#ffe3a6')
  addFloorRing(mapX(ARM_POSES.zero.x), mapDepth(ARM_POSES.zero.y), 0x62a8ff, 'WORK ZERO', '#a8d5ff')

  // ---------- 目标点位标记 ----------
  const targetGroup = new THREE.Group()
  targetGroup.visible = false
  scene.add(targetGroup)

  const targetRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.3, 0.025, 10, 48),
    new THREE.MeshBasicMaterial({ color: 0x53ffda, transparent: true, opacity: 0.9, depthWrite: false }),
  )
  targetRing.rotation.x = -Math.PI / 2
  targetRing.position.y = 0.02
  targetGroup.add(targetRing)

  const targetBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 2.5, 8),
    new THREE.MeshBasicMaterial({ color: 0x53ffda, transparent: true, opacity: 0.35, depthWrite: false }),
  )
  targetBeam.position.y = 1.25
  targetGroup.add(targetBeam)

  const markerGroup = new THREE.Group()
  scene.add(markerGroup)

  return {
    renderer,
    scene,
    camera,
    controls,
    gantryBeam,
    carriage,
    rail,
    tool,
    fingerL,
    fingerR,
    carried,
    lift,
    droneBattery,
    droneLed: droneLedMaterial,
    propPivots,
    centerPads,
    propClamps,
    slotBatteries,
    targetGroup,
    targetRing,
    targetBeam,
    markerGroup,
    visual: props.axes.slice(0, 8),
    jawVisual: props.jaw,
    foldVisual: props.propFold,
    flashUntil: 0,
    raf: 0,
    last: performance.now(),
    observer: null,
    cameraTween: null,
  }
}

/* ---------------- 每帧同步 ---------------- */
function syncScene(dt: number): void {
  const c = ctx
  if (!c) return

  for (let i = 0; i < 8; i += 1) {
    const diff = Number(props.axes[i] ?? 0) - c.visual[i]
    c.visual[i] += diff * Math.min(1, dt * 14)
    if (Math.abs(diff) < 0.01) c.visual[i] = Number(props.axes[i] ?? 0)
  }
  c.jawVisual += (props.jaw - c.jawVisual) * Math.min(1, dt * 12)
  c.foldVisual += (props.propFold - c.foldVisual) * Math.min(1, dt * 8)

  const worldX = mapX(c.visual[0])
  const worldZ = mapDepth(c.visual[1])
  const worldY = mapHeight(c.visual[2])

  c.gantryBeam.position.z = worldZ
  c.carriage.position.set(worldX, BEAM_Y, worldZ)
  c.tool.position.set(worldX, worldY, worldZ)

  const railTop = BEAM_Y - 0.1
  const railBottom = worldY + 0.12
  c.rail.scale.y = Math.max(0.18, railTop - railBottom)
  c.rail.position.set(worldX, (railTop + railBottom) / 2, worldZ)

  const gap = 0.06 + c.jawVisual * 0.085
  c.fingerL.position.x = -gap
  c.fingerR.position.x = gap

  c.lift.position.y = mapLift(c.visual[3])

  const centerGapX = THREE.MathUtils.mapLinear(c.visual[4], -100, 100, 0.94, 0.61)
  c.centerPads[0].position.x = -centerGapX
  c.centerPads[1].position.x = centerGapX
  const centerGapZ = THREE.MathUtils.mapLinear(c.visual[5], -100, 100, 0.78, 0.51)
  c.centerPads[2].position.z = centerGapZ
  c.centerPads[3].position.z = -centerGapZ

  const clampGapX = THREE.MathUtils.mapLinear(c.visual[6], -80, 80, 0.95, 0.65)
  c.propClamps[0].position.x = -clampGapX
  c.propClamps[1].position.x = clampGapX
  const clampGapZ = THREE.MathUtils.mapLinear(c.visual[7], -80, 80, 0.78, 0.58)
  c.propClamps[2].position.z = clampGapZ
  c.propClamps[3].position.z = -clampGapZ

  c.slotBatteries.forEach((mesh, index) => {
    mesh.visible = Boolean(props.slots[index])
  })
  c.droneBattery.visible = props.uavBattery
  c.carried.visible = Boolean(props.carrying)
  if (props.carrying) {
    const carriedMaterial = c.carried.material as THREE.MeshStandardMaterial
    carriedMaterial.color.set(props.carrying === 'uav' ? 0x4aa8ff : 0x58d0ff)
  }

  for (let i = 0; i < c.propPivots.length; i += 1) {
    c.propPivots[i].rotation.y = (i % 2 === 0 ? 1 : -1) * c.foldVisual * 0.82
  }

  const now = performance.now()
  const flashing = now < c.flashUntil
  if (props.pressing || props.matching) {
    c.flashUntil = Math.max(c.flashUntil, now + 180)
  }
  c.droneLed.emissiveIntensity = flashing
    ? 2 + Math.abs(Math.sin(now * 0.026)) * 3.2
    : props.uavOn
      ? 1.9
      : 0.55
  c.droneLed.color.set(props.uavOn ? 0x1affc1 : 0x2b6b5c)

  if (props.target) {
    c.targetGroup.visible = true
    c.targetGroup.position.set(mapX(props.target.x), 0.13, mapDepth(props.target.y))
    const scale = 1 + Math.sin(now * 0.006) * 0.065
    c.targetRing.scale.set(scale, scale, scale)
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
  for (const child of [...c.markerGroup.children]) {
    c.markerGroup.remove(child)
    const mesh = child as THREE.Mesh
    mesh.geometry?.dispose()
  }

  const active = props.markers.filter((marker) => marker.active)
  for (const marker of active) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.39, 40),
      new THREE.MeshBasicMaterial({
        color: 0xff9d2e,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(mapX(marker.x), 0.3, mapDepth(marker.y))
    ring.renderOrder = 55
    c.markerGroup.add(ring)

    const label = makeMarkerLabel(marker.name)
    label.position.set(mapX(marker.x), 0.62, mapDepth(marker.y))
    c.markerGroup.add(label)
  }
}

function makeMarkerLabel(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const painter = canvas.getContext('2d')
  if (painter) {
    painter.clearRect(0, 0, canvas.width, canvas.height)
    painter.font = '700 48px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
    painter.textAlign = 'center'
    painter.textBaseline = 'middle'
    painter.shadowColor = 'rgba(0,0,0,.88)'
    painter.shadowBlur = 12
    painter.fillStyle = '#ffc46b'
    painter.fillText(text, 256, 66)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
  )
  sprite.scale.set(1.4, 0.35, 1)
  sprite.renderOrder = 60
  return sprite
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

function setView(view: SceneView): void {
  const c = ctx
  if (!c) return
  const presets: Record<SceneView, [number[], number[]]> = {
    iso: [[6.3, 5.5, 8.7], [0, 1.25, 0.05]],
    top: [[0.01, 9.2, 0.02], [0, 0, 0]],
    front: [[0, 2.6, 9.2], [0, 1.2, 0]],
  }
  const [position, target] = presets[view]
  tweenCamera(
    new THREE.Vector3(position[0], position[1], position[2]),
    new THREE.Vector3(target[0], target[1], target[2]),
  )
}

function focusOn(x: number, y: number): void {
  const worldX = mapX(x)
  const worldZ = mapDepth(y)
  const focus = new THREE.Vector3(worldX * 0.78, 1.15, worldZ * 0.78)
  const direction = new THREE.Vector3(
    worldX > 0.25 ? -0.58 : 0.58,
    1.05,
    worldZ > 0.25 ? -0.82 : 0.82,
  ).normalize()
  const distance = 9.8
  const position = focus.clone().addScaledVector(direction, distance)
  tweenCamera(position, focus)
}

defineExpose({ setView, focusOn })

/* ---------------- 生命周期 ---------------- */
function resize(): void {
  const c = ctx
  const host = hostEl.value
  if (!c || !host) return
  const width = host.clientWidth
  const height = host.clientHeight
  if (!width || !height) return
  c.renderer.setSize(width, height, false)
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
  c.raf = requestAnimationFrame(loop)
}

onMounted(() => {
  const host = hostEl.value
  if (!host) return
  ctx = buildScene(host)
  ctx.controls.addEventListener('start', () => {
    if (ctx) ctx.cameraTween = null
  })
  rebuildMarkers()
  resize()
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
    const meshMaterial = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(meshMaterial)) meshMaterial.forEach((item) => item.dispose())
    else meshMaterial?.dispose()
  })
  c.renderer.dispose()
  c.renderer.domElement.remove()
})
</script>

<template>
  <div ref="hostEl" class="arm-scene" />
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
</style>
