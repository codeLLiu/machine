<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { ARM_POSES, type ArmMarker } from '@/composables/armRobot'

/**
 * 场景几何、坐标映射沿用 docs/UI设计稿/机械臂4.html
 * （台面 9.1×6.5、白色作业垫、龙门架、电池仓、M400 停机坪、HOME / WORK ZERO 地标）
 * 材质与灯光改为系统明亮主题：白色机台 + 雾蓝金属 + 蓝色发光件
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
const mapLift = (value: number) => 0.01 + (Number(value) / 260) * 0.65

const hostEl = ref<HTMLDivElement | null>(null)

/* ---------------- 标签气泡 ---------------- */

function roundRect(
  painter: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  painter.beginPath()
  painter.moveTo(x + r, y)
  painter.arcTo(x + w, y, x + w, y + h, r)
  painter.arcTo(x + w, y + h, x, y + h, r)
  painter.arcTo(x, y + h, x, y, r)
  painter.arcTo(x, y, x + w, y, r)
  painter.closePath()
}

/** 白底胶囊 + 蓝色圆点 + 深蓝文字，对应设计稿的悬浮标注 */
function makePillLabel(text: string, scale = 1, dotColor = '#2f7bff'): THREE.Sprite {
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const fontSize = 40
  const pillHeight = 76
  const padX = 30
  const dotRadius = 8
  const gap = 15
  const margin = 18
  const font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`

  const measure = document.createElement('canvas').getContext('2d')
  if (measure) measure.font = font
  const textWidth = measure ? measure.measureText(text).width : text.length * fontSize * 0.62
  const pillWidth = padX * 2 + dotRadius * 2 + gap + textWidth
  const canvasWidth = Math.round((pillWidth + margin * 2) * ratio)
  const canvasHeight = Math.round((pillHeight + margin * 2) * ratio)

  const canvas = document.createElement('canvas')
  canvas.width = canvasWidth
  canvas.height = canvasHeight
  const painter = canvas.getContext('2d')
  if (painter) {
    painter.scale(ratio, ratio)
    painter.shadowColor = 'rgba(31, 76, 146, 0.2)'
    painter.shadowBlur = 12
    painter.shadowOffsetY = 4
    painter.fillStyle = 'rgba(255, 255, 255, 0.97)'
    roundRect(painter, margin, margin, pillWidth, pillHeight, pillHeight / 2)
    painter.fill()

    painter.shadowColor = 'transparent'
    painter.shadowBlur = 0
    painter.shadowOffsetY = 0
    painter.strokeStyle = 'rgba(140, 180, 240, 0.6)'
    painter.lineWidth = 1.4
    roundRect(painter, margin, margin, pillWidth, pillHeight, pillHeight / 2)
    painter.stroke()

    painter.fillStyle = dotColor
    painter.beginPath()
    painter.arc(margin + padX + dotRadius, margin + pillHeight / 2, dotRadius, 0, Math.PI * 2)
    painter.fill()

    painter.fillStyle = '#16294a'
    painter.font = font
    painter.textAlign = 'left'
    painter.textBaseline = 'middle'
    painter.fillText(text, margin + padX + dotRadius * 2 + gap, margin + pillHeight / 2 + 1)
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
  )
  const worldHeight = 0.36 * scale
  sprite.scale.set((worldHeight * canvasWidth) / canvasHeight, worldHeight, 1)
  sprite.renderOrder = 50
  return sprite
}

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
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearAlpha(0)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.24
  host.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  /* 画布透明，背景交给 .stage 的浅蓝渐变；雾色与背景同色系，远景自然溶入 */
  scene.fog = new THREE.Fog(0xe9f3ff, 18, 34)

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

  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfe2f9, 1.85))

  const key = new THREE.DirectionalLight(0xffffff, 2.35)
  key.position.set(4.5, 8.5, 5.2)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -8
  key.shadow.camera.right = 8
  key.shadow.camera.top = 8
  key.shadow.camera.bottom = -8
  key.shadow.camera.near = 0.5
  key.shadow.camera.far = 28
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.02
  scene.add(key)

  const fill = new THREE.DirectionalLight(0xd8e9ff, 1.0)
  fill.position.set(-6, 4.2, -5)
  scene.add(fill)

  const rim = new THREE.DirectionalLight(0xffffff, 0.55)
  rim.position.set(0, 3.4, -7)
  scene.add(rim)

  const M = {
    /* 机台：白色台面 + 浅蓝底座 */
    table: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0.02 }),
    base: new THREE.MeshStandardMaterial({ color: 0xdae8fb, roughness: 0.86, metalness: 0.05 }),
    paper: new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: 0.62, metalness: 0.02 }),
    paperHalo: new THREE.MeshStandardMaterial({
      color: 0xc3dbff,
      emissive: 0x8db9ff,
      emissiveIntensity: 0.12,
      roughness: 0.5,
      metalness: 0.05,
    }),
    /* 白色铝型材 / 浅蓝灰结构件 */
    alu: new THREE.MeshStandardMaterial({ color: 0xf4f8ff, roughness: 0.34, metalness: 0.24 }),
    aluDark: new THREE.MeshStandardMaterial({ color: 0xc9dcf6, roughness: 0.42, metalness: 0.22 }),
    /* 深蓝黑：电机端盖、滑台、夹爪 */
    black: new THREE.MeshStandardMaterial({ color: 0x22334f, roughness: 0.42, metalness: 0.46 }),
    navy: new THREE.MeshStandardMaterial({ color: 0x2f4a72, roughness: 0.46, metalness: 0.34 }),
    /* 蓝色发光件：作业垫描边、定位块 */
    warn: new THREE.MeshStandardMaterial({
      color: 0xa9cdfd,
      emissive: 0x2f7bff,
      emissiveIntensity: 0.22,
      roughness: 0.36,
      metalness: 0.18,
    }),
    battery: new THREE.MeshStandardMaterial({
      color: 0x59b8ff,
      emissive: 0x1f6bff,
      emissiveIntensity: 0.55,
      roughness: 0.24,
      metalness: 0.26,
    }),
    blueGlow: new THREE.MeshBasicMaterial({ color: 0x4f9dff, transparent: true, opacity: 0.82 }),
  }

  const box = (
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    radius = 0,
  ) => {
    const geometry =
      radius > 0
        ? new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, Math.min(w, h, d) / 2 - 0.001))
        : new THREE.BoxGeometry(w, h, d)
    const mesh = new THREE.Mesh(geometry, mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }

  const makeLabel = (text: string, scale = 1, dotColor = '#2f7bff') =>
    makePillLabel(text, scale, dotColor)

  // ---------- 台面 ----------
  const tableBase = box(9.6, 0.55, 7.0, M.base, 0, -0.34, 0, 0.16)
  tableBase.receiveShadow = true
  scene.add(tableBase)

  const tableTop = box(9.1, 0.14, 6.5, M.table, 0, 0, 0, 0.06)
  tableTop.receiveShadow = true
  scene.add(tableTop)

  /* 台面下沿一圈蓝色发光边条，对应设计稿的灯带 */
  const tableGlow = box(9.12, 0.035, 6.52, M.blueGlow, 0, -0.085, 0, 0.01)
  tableGlow.castShadow = false
  tableGlow.receiveShadow = false
  scene.add(tableGlow)

  const tableStripFront = box(9.3, 0.05, 0.06, M.blueGlow, 0, -0.42, 3.48, 0.02)
  const tableStripBack = box(9.3, 0.05, 0.06, M.blueGlow, 0, -0.42, -3.48, 0.02)
  const tableStripLeft = box(0.06, 0.05, 6.4, M.blueGlow, -4.78, -0.42, 0, 0.02)
  const tableStripRight = box(0.06, 0.05, 6.4, M.blueGlow, 4.78, -0.42, 0, 0.02)
  scene.add(tableStripFront, tableStripBack, tableStripLeft, tableStripRight)

  const paperHalo = box(4.44, 0.02, 3.49, M.paperHalo, 0.15, 0.088, 0.25, 0.06)
  paperHalo.castShadow = false
  scene.add(paperHalo)

  const paper = box(4.3, 0.03, 3.35, M.paper, 0.15, 0.102, 0.25, 0.05)
  paper.receiveShadow = true
  scene.add(paper)

  /* 机台底部的柔和接触阴影，避免白底上看起来「悬空」 */
  const shadowCanvas = document.createElement('canvas')
  shadowCanvas.width = 256
  shadowCanvas.height = 256
  const shadowPainter = shadowCanvas.getContext('2d')
  if (shadowPainter) {
    const gradient = shadowPainter.createRadialGradient(128, 128, 12, 128, 128, 128)
    gradient.addColorStop(0, 'rgba(84, 121, 178, 0.34)')
    gradient.addColorStop(0.56, 'rgba(84, 121, 178, 0.13)')
    gradient.addColorStop(1, 'rgba(84, 121, 178, 0)')
    shadowPainter.fillStyle = gradient
    shadowPainter.fillRect(0, 0, 256, 256)
  }
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas)
  shadowTexture.colorSpace = THREE.SRGBColorSpace
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(11.6, 8.8),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  )
  contactShadow.rotation.x = -Math.PI / 2
  contactShadow.position.y = -0.66
  scene.add(contactShadow)

  // ---------- 龙门架 ----------
  for (const x of [-2.35, 2.35]) {
    scene.add(box(0.16, 0.18, 4.55, M.alu, x, BEAM_Y, 0, 0.05))
    scene.add(box(0.22, 0.055, 4.55, M.aluDark, x, BEAM_Y - 0.14, 0, 0.02))

    /* 横梁下沿的蓝色灯带 */
    const beamLight = box(0.06, 0.018, 4.3, M.blueGlow, x, BEAM_Y - 0.178, 0, 0.008)
    beamLight.castShadow = false
    scene.add(beamLight)

    for (const z of [-1.95, 1.95]) {
      scene.add(box(0.17, BEAM_Y - 0.24, 0.17, M.aluDark, x, BEAM_Y / 2 - 0.02, z, 0.04))
      scene.add(box(0.42, 0.16, 0.44, M.black, x, 0.08, z, 0.05))

      /* 立柱底座的蓝色发光面 */
      const baseLight = box(0.3, 0.012, 0.32, M.blueGlow, x, 0.163, z)
      baseLight.castShadow = false
      scene.add(baseLight)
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
    new THREE.MeshBasicMaterial({ color: 0x2f7bff }),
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
  const slotDefs = ARM_POSES.battery.map((pose, index) => ({
    x: pose.x,
    y: pose.y,
    label: `电池仓 ${index + 1}`,
  }))
  const slotBatteries: THREE.Mesh[] = []

  slotDefs.forEach((def, index) => {
    const group = new THREE.Group()
    group.position.set(mapX(def.x), 0.08, mapDepth(def.y))

    group.add(box(1.02, 0.18, 0.84, M.alu, 0, 0.07, 0, 0.07))
    group.add(box(0.86, 0.07, 0.68, M.black, 0, 0.17, 0, 0.04))
    group.add(box(0.72, 0.02, 0.56, M.navy, 0, 0.205, 0, 0.02))

    const glow = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.013, 8, 40), M.blueGlow)
    glow.rotation.x = -Math.PI / 2
    glow.position.y = 0.235
    group.add(glow)

    const battery = box(0.42, 0.22, 0.3, M.battery.clone(), 0, 0.33, 0, 0.05)
    group.add(battery)
    slotBatteries[index] = battery

    const statusLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x14c78f }),
    )
    statusLed.position.set(0.18, 0.34, 0.18)
    group.add(statusLed)

    const label = makeLabel(def.label, 0.8)
    label.position.set(0, 0.95, 0)
    group.add(label)

    scene.add(group)
  })

  // ---------- 升降平台 + M400 ----------
  const lift = new THREE.Group()
  lift.position.set(mapX(ARM_POSES.uav.x), mapLift(props.axes[3] ?? 0), mapDepth(ARM_POSES.uav.y))
  scene.add(lift)

  /* 白色平台 + 蓝色发光底沿 + 深蓝内衬 */
  lift.add(box(2.48, 0.06, 1.73, M.blueGlow, 0, 0.1, 0, 0.03))
  lift.add(box(2.35, 0.18, 1.6, M.alu, 0, 0.17, 0, 0.08))
  lift.add(box(2.06, 0.05, 1.33, M.black, 0, 0.29, 0, 0.05))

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
    color: 0x1fd18f,
    emissive: 0x0f9c6b,
    emissiveIntensity: 1.05,
    roughness: 0.25,
    metalness: 0.15,
  })
  const droneLed = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), droneLedMaterial)
  droneLed.position.set(0.22, 0.1, 0.24)
  drone.add(droneLed)

  const droneLabel = makeLabel('M400', 1)
  droneLabel.position.set(0, 1.02, 0)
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
      color: 0x59b8ff,
      emissive: 0x1f6bff,
      emissiveIntensity: 0.5,
      roughness: 0.26,
      metalness: 0.3,
    }),
    0,
    -0.35,
    0,
  )
  carried.visible = false
  tool.add(carried)

  const toolLight = new THREE.PointLight(0x6fb2ff, 0.55, 1.6, 2)
  toolLight.position.set(0, -0.28, 0)
  tool.add(toolLight)

  // ---------- 地标 ----------
  const addFloorRing = (x: number, z: number, color: number, text: string, dotColor: string) => {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.2, 0.012, 8, 36),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.62 }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(x, 0.14, z)
    scene.add(ring)

    const label = makeLabel(text, 0.66, dotColor)
    label.position.set(x, 0.5, z)
    scene.add(label)
  }

  addFloorRing(mapX(ARM_POSES.home.x), mapDepth(ARM_POSES.home.y), 0x9db7d8, 'HOME', '#8fa8c8')
  addFloorRing(mapX(ARM_POSES.zero.x), mapDepth(ARM_POSES.zero.y), 0x2f7bff, 'WORK ZERO', '#2f7bff')

  // ---------- 目标点位标记 ----------
  const targetGroup = new THREE.Group()
  targetGroup.visible = false
  scene.add(targetGroup)

  const targetRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.3, 0.025, 10, 48),
    new THREE.MeshBasicMaterial({ color: 0x2f7bff, transparent: true, opacity: 0.9, depthWrite: false }),
  )
  targetRing.rotation.x = -Math.PI / 2
  targetRing.position.y = 0.02
  targetGroup.add(targetRing)

  const targetBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 2.5, 8),
    new THREE.MeshBasicMaterial({ color: 0x2f7bff, transparent: true, opacity: 0.35, depthWrite: false }),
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
    ? 1.6 + Math.abs(Math.sin(now * 0.026)) * 2.4
    : props.uavOn
      ? 1.5
      : 0.4
  c.droneLed.color.set(props.uavOn ? 0x1fd18f : 0x9fb2c8)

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
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(material)) {
      material.forEach((item) => item.dispose())
    } else if (material) {
      const spriteMaterial = material as THREE.SpriteMaterial
      spriteMaterial.map?.dispose()
      spriteMaterial.dispose()
    }
  }

  const active = props.markers.filter((marker) => marker.active)
  for (const marker of active) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.39, 40),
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
    ring.position.set(mapX(marker.x), 0.32, mapDepth(marker.y))
    ring.renderOrder = 55
    c.markerGroup.add(ring)

    const label = makePillLabel(marker.name, 0.84, '#f59e0b')
    label.position.set(mapX(marker.x), 0.64, mapDepth(marker.y))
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
