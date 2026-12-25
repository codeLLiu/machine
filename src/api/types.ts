export interface ApiResult<T = unknown> {
  code: number
  msg: string
  data?: T
}

export interface OptionItem {
  num: number
  text: string
  isSelected: number
}

export interface BatterySlot {
  num: number
  exist: number
}

export interface RunStatus {
  ac: number
  battery: BatterySlot[]
  door: number
  emgStop: number
  lastAction: string
  lastActionSrc: string
  /** 后端可能返回时间戳（数字/数字字符串）或日期字符串，展示层统一格式化 */
  lastActionTime: string | number
  /** 机巢运行时长，后端返回 xx天xx时xx分xx秒 格式的字符串 */
  dockUptime: string
  greenLed: number
  haveUav: number
  innerHumidity: number
  innerTemp: number
  lift: number
  light: number
  outHumidity: number
  outTemp: number
  outWind: number
  outWindDir: number
  rainfall: number
  rc: number
  redLed: number
  cpuUsege: string
  diskFree: string
  memFree: string
  workStatus: number
  workMsg: string
  yellowLed: number
}

export interface AxisError {
  id: number
  name: string
  axisPowerErr: string
  axisStatusErr: string
  servoErrorErr: string
  servoAxisErr: string
}

export interface PlcConfig {
  ip: string
  port: number | string
}

export interface SystemInfo {
  deviceId: string
  ver: string
  sn: string
  type: string
}

export interface CameraInfo {
  id: number
  name: string
  rtsp: string
  flv: string
  isPushing: boolean
  enabled: boolean
}

export interface CameraConfigPayload {
  id: number
  name: string
  enabled: boolean
  rtsp: string
}

export interface CertConfig {
  caFile: string
  certFile: string
  keyFile: string
}

export interface MqttConfig {
  deviceId?: string
  host: OptionItem[]
  addr: string
  port: number
  clientId: string
  qos: OptionItem[]
  keepalive: number
  serverId?: string
  user: string
  passwd: string
  ver: OptionItem[]
  cert: CertConfig
  ssl: OptionItem[]
  sslEnable: number
}

export interface MqttConfigPayload extends Omit<MqttConfig, 'deviceId' | 'ssl' | 'sslEnable'> {
  ssl: {
    enable: number
    list: OptionItem[]
  }
}

export interface ReadRegisterPayload {
  registerId: number
  count: number
  functionCode?: number
}

export interface ReadRegisterResult {
  code: number
  msg: string
  value: number[]
}

export interface WriteRegisterPayload {
  registerId: number
  values: number[]
  functionCode?: number | string
}

export interface DebugPayload {
  cmd: string
  data: Record<string, unknown>
}

/** POST /api/jobDebug：单轴点动使能与方向 */
export interface JobDebugPayload {
  num: number
  enable: boolean
  direction: number
}

/** GET /api/getAxisPosition 的 data 元素 */
export interface AxisPositionItem {
  num: number
  position: string
}

/** GET /api/getInitialPosition 的 data 元素 */
export interface InitialPositionItem {
  name: string
  realPosition: string
  defaultPosition: string
  id: string
}

export interface StreamResult {
  id: number
  result: number | boolean
  rtsp?: string
  rtmp?: string
  ws?: string
  http?: string
}

/** GET /api/getActionLog 的查询参数，参数走 query string，不放 body。 */
export interface ActionLogQuery {
  /** 当前页码；Apifox 示例为 0，疑似 0 基，接入实机后需确认 */
  current: number
  /** 每页数量，Apifox 标注支持 10 / 20 / 50 */
  size: number
  /** 开始时间，格式 YYYY-MM-DD HH:mm:ss */
  start?: string
  /** 截止时间，格式 YYYY-MM-DD HH:mm:ss */
  end?: string
}

/** GET /api/getActionLog 的分页响应 data */
export interface ActionLogPage {
  current: number
  pages: number
  records: ActionLogItem[]
  size: number
  total: number
}

/** 单条操作日志；Apifox schema 中 records[] 各字段均未标记必填，故按宽松类型收敛 */
export interface ActionLogItem {
  time: string
  level: string
  action: string
  msg: string
  source: string
  tid: string
}

export type RuntimeMode = 'live' | 'offline'
