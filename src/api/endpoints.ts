import { ApiError, call, unwrap } from './client'
import { camMockEnabled, MOCK_CAMERAS } from './mock'
import type {
  ActionLogItem,
  ActionLogPage,
  ActionLogQuery,
  ApiResult,
  AxisError,
  AxisPositionItem,
  CameraConfigPayload,
  CameraInfo,
  DebugPayload,
  InitialPositionItem,
  JobDebugPayload,
  MqttConfig,
  MqttConfigPayload,
  PlcConfig,
  ReadRegisterPayload,
  ReadRegisterResult,
  RunStatus,
  StreamResult,
  SystemInfo,
  WriteRegisterPayload,
} from './types'

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  body: JSON.stringify(body),
})

function normalizeRunStatus(value: Partial<RunStatus> & Record<string, unknown>): RunStatus {
  return {
    ac: Number(value.ac ?? 0),
    battery: Array.isArray(value.battery) ? value.battery as RunStatus['battery'] : [],
    door: Number(value.door ?? 0),
    emgStop: Number(value.emgStop ?? 0),
    lastAction: String(value.lastAction ?? ''),
    lastActionSrc: String(value.lastActionSrc ?? ''),
    lastActionTime: (value.lastActionTime ?? '') as string | number,
    dockUptime: String(value.dockUptime ?? ''),
    greenLed: Number(value.greenLed ?? 0),
    haveUav: Number(value.haveUav ?? 0),
    innerHumidity: Number(value.innerHumidity ?? value.Humidity ?? 0),
    innerTemp: Number(value.innerTemp ?? value.Temperature ?? 0),
    lift: Number(value.lift ?? 0),
    light: Number(value.light ?? 0),
    outHumidity: Number(value.outHumidity ?? 0),
    outTemp: Number(value.outTemp ?? 0),
    outWind: Number(value.outWind ?? 0),
    outWindDir: Number(value.outWindDir ?? 0),
    rainfall: Number(value.rainfall ?? 0),
    rc: Number(value.rc ?? 0),
    redLed: Number(value.redLed ?? 0),
    cpuUsege: String(value.cpuUsege ?? ''),
    diskFree: String(value.diskFree ?? ''),
    memFree: String(value.memFree ?? ''),
    workStatus: Number(value.workStatus ?? 0),
    workMsg: String(value.workMsg ?? ''),
    yellowLed: Number(value.yellowLed ?? 0),
  }
}

export async function fetchRunStatus(): Promise<RunStatus> {
  const payload = await call<unknown>('/api/getRunStatus', { method: 'GET' })
  const data = payload && typeof payload === 'object' && 'data' in payload
    ? unwrap<Partial<RunStatus> & Record<string, unknown>>(payload)
    : payload as Partial<RunStatus> & Record<string, unknown>
  return normalizeRunStatus(data ?? {})
}

export async function fetchPlcErrors(): Promise<AxisError[]> {
  const payload = await call<unknown>('/api/getPlcErr', { method: 'GET' })
  const data = unwrap<AxisError[] | Record<string, unknown>>(payload)
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object') {
    const listKey = Object.keys(data).find((key) => Array.isArray(data[key]))
    if (listKey) return data[listKey] as AxisError[]
  }
  return []
}

/** POST /api/clearPlcErr：传入轴号数组，传 [] 表示清除全部轴的错误码；响应为空对象 */
export async function clearPlcErrors(ids: number[] = []): Promise<void> {
  const response = await call<ApiResult>('/api/clearPlcErr', json(ids))
  if (response !== undefined) unwrap(response)
}

export async function sendFunctionCommand(payload: DebugPayload): Promise<void> {
  const response = await call<unknown>('/api/functionDebug', json(payload))
  if (response !== undefined) unwrap(response)
}

export async function fetchSystem(): Promise<SystemInfo> {
  const payload = await call<unknown>('/api/getSystem', { method: 'GET' })
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    if (typeof record.code === 'number' && record.code !== 1 && record.code !== 0) {
      throw new ApiError(typeof record.msg === 'string' && record.msg ? record.msg : '操作失败', record.code)
    }
    /**
     * Apifox 定义为 data.deviceId + data.ver + data.sn + data.type，设备实机当前返回扁平
     * deviceId + version。这里统一收敛为 SystemInfo，兼容两种响应形态。
     */
    const envelope = record.data
    const source =
      envelope && typeof envelope === 'object'
        ? (envelope as Record<string, unknown>)
        : record
    return {
      deviceId: String(source.deviceId ?? ''),
      ver: String(source.ver ?? source.version ?? ''),
      sn: String(source.sn ?? ''),
      type: String(source.type ?? ''),
    }
  }
  return { deviceId: '', ver: '', sn: '', type: '' }
}

export async function fetchPlc(): Promise<PlcConfig> {
  const payload = await call<unknown>('/api/getPlc', { method: 'GET' })
  return unwrap<PlcConfig>(payload)
}

export async function savePlc(payload: PlcConfig): Promise<void> {
  const response = await call<ApiResult>('/api/setPlc', json({ ip: payload.ip, port: Number(payload.port) }))
  unwrap(response)
}

export async function fetchMqtt(): Promise<MqttConfig> {
  const payload = await call<unknown>('/api/getMqtt', { method: 'GET' })
  return unwrap<MqttConfig>(payload)
}

export async function saveMqtt(payload: MqttConfig): Promise<void> {
  const request: MqttConfigPayload = {
    host: payload.host,
    addr: payload.addr,
    port: Number(payload.port),
    clientId: payload.clientId,
    qos: payload.qos,
    keepalive: Number(payload.keepalive),
    serverId: payload.serverId,
    user: payload.user,
    passwd: payload.passwd,
    ver: payload.ver,
    cert: payload.cert,
    ssl: {
      enable: payload.sslEnable,
      list: payload.ssl,
    },
  }
  const response = await call<ApiResult>('/api/setMqtt', json(request))
  unwrap(response)
}

export async function uploadCert(num: number, text: string): Promise<void> {
  const response = await call<ApiResult>('/api/uploadCert', json([{ num, text }]))
  unwrap(response)
}

function normalizeMediaUrl(value?: string): string {
  const text = (value ?? '').trim()
  if (!text) return ''
  const markdown = text.match(/\]\((https?:\/\/[^)]+)\)/)
  if (markdown) return markdown[1]
  return text.replace(/\\:\/\//g, '://')
}

export async function fetchCameras(): Promise<CameraInfo[]> {
  if (camMockEnabled()) {
    return MOCK_CAMERAS.map((camera) => ({ ...camera }))
  }
  const payload = await call<unknown>('/api/getCamera', { method: 'GET' })
  const data = unwrap<CameraInfo[] | { camera?: CameraInfo[] }>(payload)
  const cameras = Array.isArray(data) ? data : data?.camera ?? []
  return cameras.map((camera) => {
    const raw = camera as unknown as {
      id: unknown
      name: string
      enabled?: unknown
      rtsp?: string
      flv?: string
      isPushing?: unknown
      isPublishing?: unknown
    }
    const pushing = raw.isPushing ?? raw.isPublishing
    return {
      id: Number(raw.id),
      name: raw.name ?? '',
      enabled: raw.enabled === true,
      rtsp: normalizeMediaUrl(raw.rtsp),
      flv: normalizeMediaUrl(raw.flv),
      isPushing: pushing === true || pushing === 1 || pushing === '1' || pushing === 'true',
    }
  })
}

export async function saveCameras(list: CameraInfo[]): Promise<void> {
  if (camMockEnabled()) return
  const request: CameraConfigPayload[] = list.map(({ id, name, enabled, rtsp }) => ({
    id,
    name,
    enabled,
    rtsp,
  }))
  const response = await call<ApiResult>('/api/setCamera', json(request))
  unwrap(response)
}

export async function startStream(ids: number[]): Promise<StreamResult[]> {
  if (camMockEnabled()) {
    return ids.map((id) => ({ id, result: 1 }))
  }
  const payload = await call<unknown>('/api/startStream', json(ids))
  return unwrap<StreamResult[]>(payload) ?? []
}

export async function stopStream(ids: number[]): Promise<StreamResult[]> {
  if (camMockEnabled()) {
    return ids.map((id) => ({ id, result: 1 }))
  }
  const payload = await call<unknown>('/api/stopStream', json(ids.map((id) => ({ id }))))
  return unwrap<StreamResult[]>(payload) ?? []
}

export async function readRegisters(payload: ReadRegisterPayload): Promise<ReadRegisterResult> {
  const response = await call<ReadRegisterResult>('/api/testRead', json(payload))
  unwrap(response)
  return response
}

export async function writeRegisters(payload: WriteRegisterPayload): Promise<void> {
  const response = await call<ApiResult>('/api/testWrite', json(payload))
  unwrap(response)
}

export async function setSystem(reportInterval: number): Promise<void> {
  const response = await call<ApiResult>('/api/setSystem', json({ reportInterval }))
  unwrap(response)
}

export async function reboot(isSystem = 0): Promise<void> {
  const response = await call<ApiResult>('/api/reboot', json({ isSystem }))
  unwrap(response)
}

export async function stepDebug(payload: DebugPayload): Promise<ApiResult<Record<string, unknown>>> {
  const response = await call<ApiResult<Record<string, unknown>>>('/api/stepDebug', json(payload))
  unwrap(response)
  return response
}

export async function jobDebug(payload: JobDebugPayload): Promise<ApiResult> {
  const response = await call<unknown>('/api/jobDebug', json(payload))
  if (response === undefined) return { code: 1, msg: '请求已提交' }
  return unwrap<ApiResult>(response) ?? { code: 1, msg: '请求已提交' }
}

/** getAxisPosition 文档成功示例为 code=0，需与 code=1 一并兼容 */
export async function fetchAxisPositions(): Promise<AxisPositionItem[]> {
  const payload = await call<unknown>('/api/getAxisPosition', { method: 'GET' })
  if (!payload) throw new Error('接口未返回轴坐标')
  const record = payload as Record<string, unknown>
  if (typeof record.code === 'number' && record.code !== 1 && record.code !== 0) {
    throw new Error(typeof record.msg === 'string' && record.msg ? record.msg : `getAxisPosition 返回 code=${record.code}`)
  }
  const list = Array.isArray(record.data) ? record.data : Array.isArray(payload) ? payload : []
  return list
    .map((row) => {
      const item = (row ?? {}) as Record<string, unknown>
      return { num: Number(item.num), position: String(item.position ?? '') }
    })
    .filter((item) => Number.isFinite(item.num) && item.num >= 0 && item.num <= 7 && item.position !== '' && Number.isFinite(Number(item.position)))
}

export async function fetchInitialPositions(): Promise<InitialPositionItem[]> {
  const payload = await call<unknown>('/api/getInitialPosition', { method: 'GET' })
  const data = unwrap<unknown>(payload)
  if (!Array.isArray(data)) return []
  /** 设备会重复下发同一批坐标，按 id 去重后再交给界面 */
  const seen = new Set<string>()
  const list: InitialPositionItem[] = []
  for (const row of data) {
    const item = (row ?? {}) as Record<string, unknown>
    const id = String(item.id ?? '')
    if (id && seen.has(id)) continue
    if (id) seen.add(id)
    list.push({
      name: String(item.name ?? '未命名坐标'),
      realPosition: String(item.realPosition ?? ''),
      defaultPosition: String(item.defaultPosition ?? ''),
      id,
    })
  }
  return list
}

export async function saveInitialPosition(id: string, realPosition: string): Promise<void> {
  const response = await call<ApiResult>('/api/setInitialPosition', json({ realPosition, id }))
  unwrap(response)
}

/** 文档仅给出路径，响应字段未定义；保留原始 JSON 供调试查看。 */
export async function fetchAxisPosition(): Promise<unknown> {
  const payload = await call<unknown>('/api/getAxisPosition', { method: 'GET' })
  return payload && typeof payload === 'object' && 'code' in payload ? unwrap(payload) : payload
}

/**
 * GET /api/getActionLog：分页查询机巢操作 / 设置 / 调试日志。
 * - Apifox 中 body.type=none，参数必须放在 query string，不能用 POST body。
 * - 响应为 {code,msg,data:{current,pages,records,size,total}}；示例 code=1，
 *   沿用 getSystem / getAxisPosition 的兼容策略，code=0 也视为成功。
 * - records[] 各字段在 Apifox schema 中未标记必填，统一收敛成字符串，避免界面出现 undefined。
 * - current 在示例里从 0 开始，是否 0 基需以实机返回为准，此处原样透传不做换算。
 */
export async function fetchActionLogs(query: ActionLogQuery): Promise<ActionLogPage> {
  const parts = [
    `current=${encodeURIComponent(String(query.current))}`,
    `size=${encodeURIComponent(String(query.size))}`,
  ]
  if (query.start) parts.push(`start=${encodeURIComponent(query.start)}`)
  if (query.end) parts.push(`end=${encodeURIComponent(query.end)}`)

  const payload = await call<unknown>(`/api/getActionLog?${parts.join('&')}`, { method: 'GET' })
  const record = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>
  if (typeof record.code === 'number' && record.code !== 1 && record.code !== 0) {
    throw new ApiError(
      typeof record.msg === 'string' && record.msg ? record.msg : '获取操作日志失败',
      record.code,
    )
  }
  const source = (record.data && typeof record.data === 'object' ? record.data : record) as Record<string, unknown>
  const rows = Array.isArray(source.records) ? source.records : []
  const items: ActionLogItem[] = rows.map((row) => {
    const item = (row ?? {}) as Record<string, unknown>
    return {
      time: String(item.time ?? ''),
      level: String(item.level ?? ''),
      action: String(item.action ?? ''),
      msg: String(item.msg ?? ''),
      source: String(item.source ?? ''),
      tid: String(item.tid ?? ''),
    }
  })
  return {
    current: Number(source.current ?? query.current),
    pages: Number(source.pages ?? 0),
    size: Number(source.size ?? query.size),
    total: Number(source.total ?? items.length),
    records: items,
  }
}
