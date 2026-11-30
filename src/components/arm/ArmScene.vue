<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { ARM_POSES, type ArmMarker } from '@/composables/armRobot'

interface Props {
  /** 0~7 为接口轴坐标，8 为夹爪半开口（mm） */
  axes: number[]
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

const S = 0.01
const BEAM_Y = 5

const hostEl = ref<HTMLDivElement | null>(null)

interface Pusher {
  axis: number
  sign: number
  kind: 'x' | 'z'
  base: number
  factor: number
  mesh: THREE.Object3D
}

interface SceneContext {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  beam: THREE.Group
  car: THREE.Group
  tool: THREE.Group
  fingerL: THREE.Mesh
  fingerR: THREE.Mesh
  rail: THREE.Mesh
  lift: THREE.Group
  uav: THREE.Group
  propPivots: THREE.Group[]
  ledMat: THREE.MeshStandardMaterial
  buttonMat: THREE.MeshStandardMaterial
  slotBatteries: THREE.Group[]
  uavBattery: THREE.Group
  carried: THREE.Mesh
  pushers: Pusher[]
  markerGroup: THREE.Group
  targetGroup: THREE.Group
  targetRing: THREE.Mesh
  targetBeam: THREE.Mesh
  visual: number[]
  raf: number
  last: number
  observer: ResizeObserver | null
}

let ctx: SceneContext | null = null

/* ---------------- 材质与几何工具 ---------------- */
const material = (color: number, metalness = 0.3, roughness = 0.55) =>
  new THREE.MeshStandardMaterial({ color, metalness, roughness })

const alu = material(0xaab4be, 0.7, 0.4)
const black = material(0x16191d, 0.4, 0.5)
const green = material(0x1a5540, 0.05, 0.85)

function box(
  width: number,
  height: number,
  depth: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  parent?: THREE.Object3D,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), mat)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  if (parent) parent.add(mesh)
  return mesh
}

function cylinder(
  radius: number,
  height: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  parent?: THREE.Object3D,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 18), mat)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  if (parent) parent.add(mesh)
  return mesh
}

function makeLabel(text: string, color = '#ffffff', scale = 1): THREE.Sprite {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    context.font = 'bold 30px "Microsoft YaHei", "PingFang SC", sans-serif'
    context.fillStyle = color
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.shadowColor = 'rgba(0,0,0,.85)'
    context.shadowBlur = 10
    context.fillText(text, 160, 33)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
  )
  sprite.scale.set(3 * scale, 0.6 * scale, 1)
  sprite.renderOrder = 20
  return sprite
}

/* ---------------- 场景构建 ---------------- */
function buildScene(host: HTMLDivElement): SceneContext {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.95
  host.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0a141c)
  scene.fog = new THREE.Fog(0x0a141c, 16, 36)

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120)
  camera.position.set(0, 11, 19)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 2, 0)
  controls.enableDamping = true
  controls.dampingFactor = 0.075
  controls.minDistance = 6
  controls.maxDistance = 34
  controls.maxPolarAngle = Math.PI * 0.48
  controls.minPolarAngle = Math.PI * 0.12
  controls.update()

  scene.add(new THREE.HemisphereLight(0xbfe6ff, 0x04100f, 0.85))

  const key = new THREE.DirectionalLight(0xffffff, 1.35)
  key.position.set(7, 15, 9)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -12
  key.shadow.camera.right = 12
  key.shadow.camera.top = 12
  key.shadow.camera.bottom = -12
  key.shadow.camera.near = 1
  key.shadow.camera.far = 42
  key.shadow.bias = -0.0004
  scene.add(key)

  const fill = new THREE.DirectionalLight(0x4ae5d1, 0.6)
  fill.position.set(-9, 6, -7)
  scene.add(fill)

  const rim = new THREE.PointLight(0x2c8bff, 14, 22, 2)
  rim.position.set(0, 6, -7)
  scene.add(rim)

  // ---------- 桌面 ----------
  const slab = (x0: number, x1: number, z0: number, z1: number) =>
    box(x1 - x0, 0.2, z1 - z0, green, (x0 + x1) / 2, -0.1, (z0 + z1) / 2, scene)
  slab(-8, 0.3, -5.5, 5.5)
  slab(4.7, 8, -5.5, 5.5)
  slab(0.3, 4.7, 2.2, 5.5)
  slab(0.3, 4.7, -5.5, -2.2)

  const well = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 3.4, 4.4),
    new THREE.MeshStandardMaterial({ color: 0x10151b, side: THREE.BackSide, roughness: 0.95 }),
  )
  well.position.set(2.5, -1.7, 0)
  scene.add(well)

  const grid = new THREE.GridHelper(30, 60, 0x2a6b72, 0x173f45)
  grid.position.y = -0.22
  const gridMaterial = grid.material as THREE.Material
  gridMaterial.transparent = true
  gridMaterial.opacity = 0.16
  scene.add(grid)

  // ---------- Y 轴轨道 ----------
  for (const sx of [-1, 1]) {
    box(0.5, 0.6, 10.6, alu, sx * 7.3, 0.3, 0, scene)
    box(0.9, 0.12, 11, black, sx * 7.3, 0.06, 0, scene)
  }

  // ---------- 横梁（随 Y 轴移动） ----------
  const beam = new THREE.Group()
  beam.position.y = BEAM_Y
  scene.add(beam)
  for (const sx of [-1, 1]) {
    box(0.8, 0.4, 1, black, sx * 7.3, -4.2, 0, beam)
    box(0.45, 4.1, 0.45, alu, sx * 7.3, -1.95, 0, beam)
    box(0.45, 0.8, 1.3, black, sx * 7.3, 0.3, 0, beam)
  }
  for (const sz of [-0.4, 0.4]) box(14.6, 0.3, 0.3, alu, 0, 0, sz, beam)
  box(13, 0.25, 0.04, material(0xe8c53a, 0, 0.7), 0, 0, 0.58, beam)
  box(0.9, 0.9, 0.9, black, -8, 0, 0, beam)

  // ---------- X 滑块 ----------
  const car = new THREE.Group()
  car.position.y = BEAM_Y
  scene.add(car)
  box(1.5, 0.8, 0.2, black, 0, 0, 0.65, car)
  box(1.5, 0.8, 0.2, black, 0, 0, -0.65, car)
  box(1.5, 0.2, 1.5, black, 0, 0.6, 0, car)
  box(0.7, 0.8, 0.7, material(0x2b3138), 0.6, 1.1, 0, car)

  // ---------- 夹爪 ----------
  const tool = new THREE.Group()
  scene.add(tool)
  box(1.5, 0.3, 0.7, black, 0, 0.85, 0, tool)
  box(0.9, 0.4, 0.45, material(0x2e7dd1, 0.4, 0.4), 0, 1.2, 0, tool)
  const fingerMat = material(0xf0a030, 0.2, 0.5)
  const fingerL = box(0.12, 0.7, 0.5, fingerMat, 0, 0.35, 0, tool)
  const fingerR = box(0.12, 0.7, 0.5, fingerMat, 0, 0.35, 0, tool)

  const rail = box(0.17, 1, 0.17, alu, 0, 0, 0, scene)
  rail.scale.y = 1

  // ---------- 电池 ----------
  const buttonMat = material(0xff5252, 0.1, 0.4)

  const makeBattery = (capColor: number): THREE.Group => {
    const group = new THREE.Group()
    box(0.8, 0.9, 0.5, material(0x33475b, 0.3, 0.5), 0, 0, 0, group)
    box(0.82, 0.14, 0.52, material(capColor, 0.2, 0.5), 0, -0.2, 0, group)
    cylinder(0.08, 0.08, buttonMat, 0, 0.49, 0, group)
    return group
  }

  const slotBatteries: THREE.Group[] = []
  ARM_POSES.slots.forEach((pose, index) => {
    box(1, 0.3, 0.7, material(0x2a3139), pose.x * S, 0.15, pose.y * S, scene)
    const battery = makeBattery(0x3ddc84)
    battery.position.set(pose.x * S, 0.75, pose.y * S)
    scene.add(battery)
    slotBatteries.push(battery)
    const label = makeLabel(`电池仓${index + 1}`, '#cfe', 0.55)
    label.position.set(pose.x * S, 0.62, pose.y * S + 0.95)
    scene.add(label)
  })

  // ---------- 升降平台 + M400 ----------
  const lift = new THREE.Group()
  lift.position.set(ARM_POSES.uav.x * S, -2, ARM_POSES.uav.y * S)
  scene.add(lift)
  box(4, 0.2, 4, material(0x8d99a6, 0.6, 0.4), 0, -0.1, 0, lift)

  const uav = new THREE.Group()
  uav.position.y = 0.1
  lift.add(uav)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) box(0.14, 0.3, 0.14, black, sx, 0.15, sz * 0.6, uav)
  }
  box(2.2, 0.5, 1.4, material(0xdfe5eb, 0.3, 0.5), 0, 0.55, 0, uav)
  box(1.6, 0.12, 1, material(0x444c55), 0, 0.82, 0, uav)

  const ledMat = material(0x555555, 0, 0.3)
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.09), ledMat)
  led.position.set(0.9, 0.6, 0.71)
  uav.add(led)

  const propPivots: THREE.Group[] = []
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pivot = new THREE.Group()
      pivot.position.set(sx * 1.3, 0.95, sz * 0.75)
      pivot.userData.sign = sx * sz
      box(0.2, 0.5, 0.2, black, 0, -0.25, 0, pivot)
      box(1.6, 0.04, 0.14, material(0x20252b), sx * 0.8, 0.05, 0, pivot)
      uav.add(pivot)
      propPivots.push(pivot)
    }
  }

  const uavBattery = makeBattery(0xffc107)
  uavBattery.position.set(0, 1.05, 0)
  uav.add(uavBattery)

  const uavLabel = makeLabel('M400 停机坪', '#9cf', 0.6)
  uavLabel.position.set(0, 1.7, 2.2)
  lift.add(uavLabel)

  // ---------- 归中 / 收桨推杆 ----------
  const pusherMat = material(0xe08a2e, 0.2, 0.5)
  const propellerMat = material(0xd24545, 0.2, 0.5)
  const pushers: Pusher[] = []

  const addPusher = (mesh: THREE.Object3D, axis: number, sign: number, kind: 'x' | 'z', base: number, factor: number) => {
    pushers.push({ mesh, axis, sign, kind, base, factor })
  }

  for (const sign of [-1, 1]) {
    const px = box(0.12, 0.5, 1.6, pusherMat, 0, 0.25, 0, lift)
    addPusher(px, 4, sign, 'x', 1.85, 0.0064)
    const pz = box(1.6, 0.5, 0.12, pusherMat, 0, 0.25, 0, lift)
    addPusher(pz, 5, sign, 'z', 1.85, 0.0108)

    const propX = new THREE.Group()
    box(0.12, 0.2, 1.8, propellerMat, 0, 0.95, 0, propX)
    box(0.12, 0.95, 0.12, propellerMat, 0, 0.475, 0, propX)
    lift.add(propX)
    addPusher(propX, 6, sign, 'x', 2.7, 0.006)

    const propZ = new THREE.Group()
    box(1.8, 0.2, 0.12, propellerMat, 0, 0.95, 0, propZ)
    box(0.12, 0.95, 0.12, propellerMat, 0, 0.475, 0, propZ)
    lift.add(propZ)
    addPusher(propZ, 7, sign, 'z', 2.2, 0.0065)
  }

  // ---------- 携物电池 ----------
  const carried = box(0.8, 0.9, 0.5, material(0x53c8ff, 0.3, 0.4), 0, 0.5, 0, tool)
  carried.visible = false

  // ---------- 初始坐标标记 ----------
  const markerGroup = new THREE.Group()
  scene.add(markerGroup)

  const targetGroup = new THREE.Group()
  targetGroup.visible = false
  scene.add(targetGroup)

  const targetRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.32, 0.022, 10, 48),
    new THREE.MeshBasicMaterial({ color: 0x53ffda, transparent: true, opacity: 0.9, depthWrite: false }),
  )
  targetRing.rotation.x = -Math.PI / 2
  targetRing.position.y = 0.03
  targetGroup.add(targetRing)

  const targetBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.012, 2.4, 8),
    new THREE.MeshBasicMaterial({ color: 0x53ffda, transparent: true, opacity: 0.3, depthWrite: false }),
  )
  targetBeam.position.y = 1.2
  targetGroup.add(targetBeam)

  return {
    renderer,
    scene,
    camera,
    controls,
    beam,
    car,
    tool,
    fingerL,
    fingerR,
    rail,
    lift,
    uav,
    propPivots,
    ledMat,
    buttonMat,
    slotBatteries,
    uavBattery,
    carried,
    pushers,
    markerGroup,
    targetGroup,
    targetRing,
    targetBeam,
    visual: props.axes.slice(0, 9),
    raf: 0,
    last: performance.now(),
    observer: null,
  }
}

/* ---------------- 每帧同步 ---------------- */
function syncScene(dt: number): void {
  const c = ctx
  if (!c) return

  for (let i = 0; i < 9; i += 1) {
    const target = Number(props.axes[i] ?? 0)
    c.visual[i] += (target - c.visual[i]) * Math.min(1, dt * 14)
  }

  const [vx, vy, vz, vLift, vCenterX, vCenterY, vPropX, vPropY, vJaw] = c.visual

  const worldX = vx * S
  const worldZ = vy * S
  const toolY = Math.min(BEAM_Y - 0.35, 0.42 + vz * S)

  c.beam.position.z = worldZ
  c.car.position.set(worldX, BEAM_Y, worldZ)
  c.tool.position.set(worldX, toolY, worldZ)

  const railTop = BEAM_Y - 0.12
  const railBottom = toolY + 0.1
  c.rail.scale.y = Math.max(0.12, railTop - railBottom)
  c.rail.position.set(worldX, (railTop + railBottom) / 2, worldZ)

  c.fingerL.position.x = -(vJaw * S + 0.06)
  c.fingerR.position.x = vJaw * S + 0.06

  c.lift.position.y = -2 + vLift * 0.0075

  for (const pusher of c.pushers) {
    const value = c.visual[pusher.axis]
    const offset = pusher.sign * (pusher.base - pusher.factor * value)
    if (pusher.kind === 'x') pusher.mesh.position.x = offset
    else pusher.mesh.position.z = offset
  }

  const centered = vCenterX >= 99 && vCenterY >= 99
  const folded = vPropX >= 99 && vPropY >= 99
  const unfold = centered ? 0 : 1
  c.uav.position.set(unfold * 0.25 * (1 - vCenterX / 100), 0, unfold * -0.2 * (1 - vCenterY / 100))
  c.uav.rotation.y = unfold * 0.12 * (1 - Math.min(vCenterX, vCenterY) / 100)

  const foldedAngle = folded ? Math.PI / 2 : ((vPropX + vPropY) / 200) * (Math.PI / 2)
  for (const pivot of c.propPivots) {
    pivot.rotation.y = -Number(pivot.userData.sign ?? 1) * foldedAngle
  }

  c.slotBatteries.forEach((mesh, index) => {
    mesh.visible = Boolean(props.slots[index])
  })
  c.uavBattery.visible = props.uavBattery
  c.carried.visible = Boolean(props.carrying)
  if (props.carrying) {
    const carriedMaterial = c.carried.material as THREE.MeshStandardMaterial
    carriedMaterial.color.set(props.carrying === 'uav' ? 0x4aa8ff : 0x58d0ff)
  }

  const now = performance.now()
  const flashing = props.matching ? 0.5 + Math.abs(Math.sin(now * 0.01)) * 0.5 : 0
  if (props.matching) c.ledMat.color.setRGB(0.15 + flashing * 0.1, 0.45 + flashing * 0.3, 1)
  else if (props.uavOn) c.ledMat.color.set(0x34e07a)
  else c.ledMat.color.set(0x555555)

  c.buttonMat.color.set(props.pressing ? 0xffe066 : 0xff5252)

  if (props.target) {
    c.targetGroup.visible = true
    c.targetGroup.position.set(props.target.x * S, 0.1, props.target.y * S)
    const pulse = 1 + Math.sin(now * 0.006) * 0.08
    c.targetRing.scale.set(pulse, pulse, pulse)
    const beamMaterial = c.targetBeam.material as THREE.MeshBasicMaterial
    beamMaterial.opacity = 0.16 + Math.abs(Math.sin(now * 0.004)) * 0.28
  } else {
    c.targetGroup.visible = false
  }
}

function rebuildMarkers(): void {
  const c = ctx
  if (!c) return
  c.markerGroup.clear()

  for (const marker of props.markers) {
    const color = marker.active ? 0xff9d2e : 0x5ac8fa
    const height = 0.45 + ((marker.z ?? 300) * S)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.26, 0.36, 36),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.85 }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(marker.x * S, 0.14, marker.y * S)
    ring.renderOrder = 12
    c.markerGroup.add(ring)

    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(marker.x * S, 0.12, marker.y * S),
        new THREE.Vector3(marker.x * S, height, marker.y * S),
      ]),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 }),
    )
    c.markerGroup.add(line)

    const label = makeLabel(marker.name, marker.active ? '#ffb860' : '#8fd6ff', 0.5)
    label.position.set(marker.x * S, height + 0.35, marker.y * S)
    c.markerGroup.add(label)
  }
}

/* ---------------- 相机视角 ---------------- */
function setView(view: SceneView): void {
  const c = ctx
  if (!c) return
  const presets: Record<SceneView, [number[], number[]]> = {
    iso: [[0, 11, 19], [0, 2, 0]],
    top: [[0.01, 26, 0.01], [0, 0, 0]],
    front: [[0, 5, 21], [0, 2.4, 0]],
  }
  const [position, target] = presets[view]
  c.camera.position.set(position[0], position[1], position[2])
  c.controls.target.set(target[0], target[1], target[2])
  c.controls.update()
}

defineExpose({ setView })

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
  syncScene(dt)
  c.controls.update()
  c.renderer.render(c.scene, c.camera)
  c.raf = requestAnimationFrame(loop)
}

onMounted(() => {
  const host = hostEl.value
  if (!host) return
  ctx = buildScene(host)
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
    if (mesh.geometry) mesh.geometry.dispose()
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
