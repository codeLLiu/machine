# 机巢系统 Apifox 接口总结

> 数据来源：Apifox 项目「机巢系统」（项目 ID：`8625028`，分支：`main`，目录：`机巢管理系统`）。  
> 采集方式：`apifox endpoint list` + 24 次 `apifox endpoint get`；采集日期：2026-12-01；快照时间：`2026-12-01T02:16:34.360Z`。  
>
> 2026-12-25 增量复核 `GET /api/getSystem`。
> 原始快照：[`docs/apifox-endpoints.json`](apifox-endpoints.json)。整体 `apifox export` 被服务端返回 403，因此本文以可正常读取的逐接口详情为准。

## 1. 总览

- 业务接口共 **24 个**：`GET` 9 个、`POST` 15 个；全部位于「机巢管理系统」目录，状态均为 `developing`。
- 业务接口路径统一以 `/api/` 开头。前端开发代理默认把业务请求转发到 `http://117.140.203.9:8970`，登录认证接口 `/api/captcha`、`/api/login` 走 `http://117.140.203.9:8901`。
- Apifox 项目另有 4 个目录「机巢MQTT协议」「机巢硬件协议」「机巢MQTT协议V3」，但本次 `endpoint list` 返回的 24 个接口全部属于「机巢管理系统」目录；MQTT/硬件协议目录中没有 HTTP 接口条目。
- 常见响应为 `{ code, msg, data? }`，但存在例外：`/api/getRunStatus` 只有 `{ data }`；`/api/testRead` 顶层为 `{ code, msg, value }`；多个写接口响应 schema 为空。
- 前端 `src/api/client.ts` 的通用 `unwrap()` 约定数值 `code !== 1` 即失败；Apifox 中 `/api/getSystem`、`/api/getAxisPosition` 的成功示例却是 `code=0`。当前前端已对这两个接口做局部兼容，接入或新增调用时不要去掉兼容逻辑。
- 本文中的账号、密码、RTSP 地址均为 Apifox 示例值；Markdown 已对明文凭据脱敏，原始快照仍保留 Apifox 原文，对外分发原始 JSON 前应再次脱敏。

### 1.1 项目环境

`apifox environment list` 中与当前前端配置最相关的环境：

| 环境名 | ID | Base URL |
| --- | --- | --- |
| 备用机巢系统 | `49669988` | `http://117.140.203.9:8970` |
| 机巢系统 | `48320354` | `http://192.168.10.188:7000` |
| 本地 Mock | `47666634` | `http://127.0.0.1:4523/mock/8625028` |

前端 `vite.config.ts` 默认业务目标为 `http://117.140.203.9:8970`，认证目标为 `http://117.140.203.9:8901`；可用 `VITE_API_TARGET`、`VITE_API_AUTH_TARGET` 覆盖。

### 1.2 快速索引

| 模块 | 方法 | 路径 | 名称 |
| --- | --- | --- | --- |
| 运行状态 / PLC | GET | `/api/getRunStatus` | 获取运行参数 |
| 运行状态 / PLC | GET | `/api/getPlc` | 获取PLC参数 |
| 运行状态 / PLC | POST | `/api/setPlc` | 设置PLC参数 |
| 运行状态 / PLC | GET | `/api/getPlcErr` | 获取PLC错误代码 |
| 运行状态 / PLC | POST | `/api/clearPlcErr` | 清除错误码 |
| MQTT / 证书 | GET | `/api/getMqtt` | 获取MQTT参数 |
| MQTT / 证书 | POST | `/api/setMqtt` | 设置MQTT参数 |
| MQTT / 证书 | POST | `/api/uploadCert` | 上传证书 |
| 摄像头 / 视频 | GET | `/api/getCamera` | 获取摄像头参数 |
| 摄像头 / 视频 | POST | `/api/setCamera` | 设置摄像头参数 |
| 摄像头 / 视频 | POST | `/api/startStream` | 启动视频 |
| 摄像头 / 视频 | POST | `/api/stopStream` | 停止视频 |
| 调试诊断 | POST | `/api/testRead` | 单独测试读取寄存器(register类型的) |
| 调试诊断 | POST | `/api/testWrite` | 单独测试写入寄存器(register类型的) |
| 调试诊断 | POST | `/api/functionDebug` | 功能调试 |
| 调试诊断 | POST | `/api/stepDebug` | 单步调试 |
| 调试诊断 | POST | `/api/jobDebug` | 点动调试 |
| 调试诊断 | GET | `/api/getAxisPosition` | 批量获取轴坐标 |
| 调试诊断 | GET | `/api/getInitialPosition` | 读取初始坐标 |
| 调试诊断 | POST | `/api/setInitialPosition` | 写入初始坐标 |
| 系统 / 日志 | GET | `/api/getSystem` | 获取系统参数 |
| 系统 / 日志 | POST | `/api/setSystem` | 设置系统参数 |
| 系统 / 日志 | POST | `/api/reboot` | 重启软件 |
| 系统 / 日志 | GET | `/api/getActionLog` | 获取操作日志 |

### 1.3 前端接入范围

| 范围 | 数量 | 说明 |
| --- | --- | --- |
| Apifox 业务接口 | 24 | 本文完整记录 |
| `src/api/endpoints.ts` 已调用业务路径 | 24 | Apifox 24 个业务接口已全部类型化封装；`fetchActionLogs()` 通过 GET query string 调用 `/api/getActionLog`，尚无页面调用（仅 API 层就绪） |
| 前端额外认证接口 | 2 | `/api/captcha`、`/api/login`，不在 Apifox 24 个业务接口内 |

认证接口约定：

- `GET /api/captcha`：`credentials: 'include'`，期望 `{ code: "XXXX" }`，依赖 `Set-Cookie` 下发 `sid`。
- `POST /api/login`：`application/x-www-form-urlencoded`，字段 `username`、`password`、`captcha`，`credentials: 'include'`，期望 `{ success: boolean, msg: string }`。
- 二者不经过 `unwrap()`，不遵循业务接口的 `code=1` 约定；`vite.config.ts` 中认证代理规则必须先于通用 `/api` 匹配。

## 2. 接口详解

> 约定：`Body type=none` 表示 Apifox 中该接口无请求体；`application/json` 且 `required=true` 表示 Apifox 要求 JSON Body。  
> 对 schema 与示例冲突的字段，本文同时记录两者，并在第 3 节给出接入建议；不要只按示例开发。

### 2.1 运行状态 / PLC / 错误码

#### `GET /api/getRunStatus` 获取运行参数

- **用途**：读取机巢实时运行状态，包括环境、舱门、升降机、遥控器、无人机、电池槽、指示灯、系统资源、工作状态及最后操作信息。
- **请求参数**：Query 无；Body 无（`type=none`）。
- **响应字段**：响应 schema 仅定义 `data` 对象，未定义 `code` / `msg` 信封。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.outTemp` | number | 舱外温度，℃ |
| `data.outHumidity` | number | 舱外湿度，%RH |
| `data.outWind` | integer | 舱外风速，m/s |
| `data.outWindDir` | integer | 舱外风向，角度 |
| `data.rainfall` | integer | 雨量：`0` 没有雨，`1` 有雨 |
| `data.light` | integer | 灯光状态：`0` 打开，`1` 关闭 |
| `data.lift` | integer | 升降机状态：`10` 已降落、`11` 升起中、`20` 已升起、`21` 下降中 |
| `data.rc` | integer | 遥控机状态：`0` 关闭，`1` 打开 |
| `data.haveUav` | integer | 是否有无人机：`0` 无，`1` 有 |
| `data.battery` | array | 电池槽状态；元素为 `{ num, exist }` |
| `data.battery[].num` | number | 电池槽位 |
| `data.battery[].exist` | number | 电池是否存在：`0` 不存在，`1` 存在 |
| `data.door` | integer | 舱门状态：`10` 已打开、`20` 已关闭、`30` 打开中、`40` 关闭中、`50` 故障 |
| `data.ac` | integer | 压缩机是否启动：`0` 没启动，`1` 启动 |
| `data.emgStop` | integer | 紧急按钮是否启动：`0` 没启动，`1` 启动 |
| `data.workStatus` | number | 工作状态：`0` 空闲、`1` 运行中、`2` 故障 |
| `data.innerHumidity` | number | 舱内湿度，%RH |
| `data.innerTemp` | number | 舱内温度，℃ |
| `data.yellowLed` / `data.greenLed` / `data.redLed` | integer | 机场黄 / 绿 / 红灯：`0` 关闭、`1` 开启、`2` 慢闪、`3` 快闪 |
| `data.dockUptime` | string | 机巢运行时长，格式 `xx天xx时xx分xx秒` |
| `data.cpuUsege` | string | CPU 使用率，示例 `"36.8%"`；字段名按 Apifox 原文保留 |
| `data.memFree` | string | 内存剩余量，示例 `"3.4 GB"` |
| `data.diskFree` | string | 硬盘剩余量，示例 `"10 GB"` |
| `data.workMsg` | string | 工作状态的具体描述 |
| `data.lastAction` | string | 最后操作名称 |
| `data.lastActionSrc` | string | 最后操作来源 |
| `data.lastActionTime` | string | 最后操作时间 |

- **响应示例**：`{"data":{"Temperature":29.10,"Humidity":41.40,"outTemp":29.10,"outHumidity":41.40,"outWind":3.0,"outWindDir":180.0,"rainfall":1.0,"light":1,"lift":11,"rc":0.0,"haveUav":0,"battery":[{"num":0,"exist":0},{"num":1,"exist":1},{"num":2,"exist":1}],"door":10,"mvUav0":10,"ac":1,"emgStop":0}}`
- **Apifox 备注**：响应示例只覆盖部分 schema 字段，并包含 `Temperature`、`Humidity`、`mvUav0` 等 schema 外字段；`cpuUsege` 为 Apifox 原始拼写。

#### `GET /api/getPlc` 获取PLC参数

- **用途**：读取 PLC 通讯 IP 与端口。
- **请求参数**：Query 无；Body 无（`type=none`）。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` object 必填，包含 `data.ip` string 必填、`data.port` integer 必填。
- **响应示例**：`{"code":1,"msg":"成功获取！","data":{"ip":"192.168.10.88","port":"502"}}`
- **Apifox 备注**：schema 中 `data.port` 为 `integer`，但示例为字符串 `"502"`。

#### `POST /api/setPlc` 设置PLC参数

- **用途**：设置 PLC 通讯 IP 与端口。
- **请求参数**：`application/json` Body。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ip` | string | 是 | IP |
| `port` | integer | 是 | 端口 |

- **响应字段**：`code` integer 必填；`msg` string 必填。
- **请求示例**：`{"ip":"192.168.10.88","port":"502"}`
- **响应示例**：`{"code":1,"msg":""}`
- **Apifox 备注**：schema 中 `port` 为 `integer`，但请求示例为字符串 `"502"`。

#### `GET /api/getPlcErr` 获取PLC错误代码

- **用途**：获取各轴 / 模组的 PLC 错误码。
- **请求参数**：Query 无。Apifox 将该接口 `requestBody.type` 标为 `application/json` 且 `required=true`，但 `jsonSchema` 未定义、未提供请求示例，且接口为 `GET`；按无请求体理解。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` array 必填。数组元素：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | integer | 轴号 |
| `name` | string | 轴名称 |
| `axisStatusErr` | string | 轴状态错误代码 |
| `servoErrorErr` | string | 伺服轴-伺服错误代码 |
| `servoAxisErr` | string | 伺服轴-轴错误代码 |
| `axisPowerErr` | string | 轴使能错误代码 |

- **响应示例**：`{"code":1,"msg":"","data":[{"id":0,"name":"机械臂X轴","axisPowerErr":"0","axisStatusErr":"0","servoErrorErr":"0","servoAxisErr":"0"},{"id":1,"name":"机械臂Y轴","axisPowerErr":"0","axisStatusErr":"0","servoErrorErr":"0","servoAxisErr":"0"}]}`（Apifox 示例共返回 `0~9` 共 10 个轴，此处展示前 2 项。）
- **Apifox 备注**：`requestBody` 标注与 GET 语义不一致；响应示例列出 `机械臂X轴`、`机械臂Y轴`、`机械臂Z轴`、`升降平台`、`归中X轴`、`归中Y轴`、`收桨X轴`、`收桨Y轴`、`起落架固定器`、`舱门` 共 10 项。

#### `POST /api/clearPlcErr` 清除错误码

- **用途**：清除指定轴或全部轴的 PLC 错误码。
- **请求参数**：`application/json` Body，类型为 `integer[]`；数组元素为轴号。Apifox 说明共有 10 个轴可清理，传入 `[]` 默认清除全部错误，可提供「一键清除错误码」按钮。
- **响应字段**：Apifox 未定义响应字段：响应 `jsonSchema` 为空对象 `{}`，且未提供响应示例。
- **请求示例**：`[0,1,2,3,4,5,6,7,8]`
- **Apifox 备注**：原始说明为「清除错误码，会有 10 个轴可以清理，默认10个轴全部清除，提供一个『一键清除错误码』按钮即可，传入直接 []」；请求示例带 JS 风格注释 `// 摩默认是空列表，就会清除全部的错误`，不是严格 JSON，且只列出 `0~8` 共 9 个轴号。

### 2.2 设备配置 / MQTT / 证书

#### `GET /api/getMqtt` 获取MQTT参数

- **用途**：读取 MQTT 接入配置、设备 ID、可选枚举项、证书文件名与 SSL 配置。
- **设备 ID**：Apifox 当前响应 schema / 示例已恢复 `data.deviceId`；前端仍兼容从 `GET /api/getSystem` 读取设备编号。
- **请求参数**：Query 无；Body `type=none`。Apifox 的 `requestBody.jsonSchema` / `requestBody.examples` 实际保存了一份响应结构示例，字段使用 `isSelect` 与 `ssl:{enable,list}`，不应作为 GET 请求体。
- **响应字段**：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `code` | integer | `1` 成功，其他失败 |
| `msg` | string | 消息 |
| `data.deviceId` | string | 设备 ID；`GET /api/getSystem` 也可提供设备编号 |
| `data.host[]` | array | host 方案列表，元素 `{ num, text, isSelected }` |
| `data.addr` | string | MQTT 地址 / IP |
| `data.port` | integer | 端口 |
| `data.clientId` | string | 客户端 ID |
| `data.qos[]` | array | QoS 列表，元素 `{ num, text, isSelected }` |
| `data.keepalive` | integer | 心跳 |
| `data.serverId` | string | 服务端 ID |
| `data.user` | string | 用户名 |
| `data.passwd` | string | 密码 |
| `data.ver[]` | array | 协议版本列表，元素 `{ num, text, isSelected }` |
| `data.cert` | object | `{ caFile, certFile, keyFile }` |
| `data.ssl[]` | array | SSL 认证方式列表，元素 `{ num, text, isSelected }` |
| `data.sslEnable` | integer | 是否开启 SSL |

- **请求示例**：无（GET 无 Body）。
- **响应示例**：`{"code":1,"msg":"","data":{"deviceId":"JBYUAD-8AF33CB25E899","host":[{"num":0,"text":"mqtts://","isSelected":1},{"num":1,"text":"mqtt://","isSelected":0}],"addr":"192.168.1.10","port":1883,"clientId":"JBYUAD-8AF33CB25E899","qos":[{"num":0,"text":"QOS 0","isSelected":0},{"num":1,"text":"QOS 1","isSelected":0},{"num":2,"text":"QOS 2","isSelected":1}],"keepalive":10,"serverId":"server12345678","user":"admin","passwd":"***","ver":[{"num":0,"text":"3.1.1","isSelected":1},{"num":1,"text":"5.0","isSelected":0}],"cert":{"caFile":"ca-cert.pem","certFile":"client-cert.pem","keyFile":"client-key.pem"},"sslEnable":1,"ssl":[{"num":0,"text":"不认证","isSelected":0},{"num":1,"text":"服务器认证","isSelected":0},{"num":2,"text":"双向认证","isSelected":1}]}}`
- **Apifox 备注**：请求体槽位中的示例与响应 schema 不一致：请求体示例使用 `isSelect` + `ssl:{enable,list}`，响应 schema / 响应示例使用 `isSelected` + `ssl[]` + `sslEnable`。示例包含明文 `passwd`，本文已用 `***` 替换。

#### `POST /api/setMqtt` 设置MQTT参数

- **用途**：写入 MQTT 接入配置、枚举项、证书文件名与 SSL 配置。
- **设备 ID**：仍不作为本接口请求参数；如需展示设备编号，可读取 `GET /api/getMqtt` 返回的 `data.deviceId`，或继续兼容 `GET /api/getSystem`。
- **请求参数**：`application/json` Body。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `host[]` | array | 是 | host 列表，元素 `num` integer、`text` string、`isSelected` integer，`0` 未选择 / `1` 选择 |
| `addr` | string | 是 | IP |
| `port` | integer | 是 | 端口 |
| `clientId` | string | 是 | 客户 ID |
| `qos[]` | array | 是 | QoS 列表，元素同 `host[]` |
| `keepalive` | integer | 是 | 心跳 |
| `serverId` | string | 否 | 服务端 ID |
| `user` | string | 是 | 用户名 |
| `passwd` | string | 是 | 密码 |
| `ver[]` | array | 是 | 版本列表，元素同 `host[]` |
| `cert` | object | 是 | `caFile` 服务器证书、`certFile` 客户凭据、`keyFile` 客户密匙凭据 |
| `ssl[]` | array | 是 | SSL 认证方式列表，元素 `num` / `text` / `isSelected` |
| `sslEnable` | integer | 是 | `0` 禁用，`1` 启用 |

- **响应字段**：`code` integer 必填，`1` 成功；`msg` string 必填。
- **请求示例**：`{"host":[{"num":0,"text":"mqtts://","isSelected":1},{"num":1,"text":"mqtt://","isSelected":0}],"addr":"192.168.1.10","port":1883,"clientId":"JBYUAD-8AF33CB25E899","qos":[{"num":0,"text":"QOS 0","isSelected":0},{"num":1,"text":"QOS 1","isSelected":0},{"num":2,"text":"QOS 2","isSelected":1}],"keepalive":10,"serverId":"server12345678","user":"admin","passwd":"***","ver":[{"num":0,"text":"3.1.1","isSelected":1},{"num":1,"text":"5.0","isSelected":0}],"cert":{"caFile":"ca-cert.pem","certFile":"client-cert.pem","keyFile":"client-key.pem"},"ssl":{"enable":1,"list":[{"num":0,"text":"不认证","isSelected":0},{"num":1,"text":"服务器认证","isSelected":0},{"num":2,"text":"双向认证","isSelected":1}]}}`
- **响应示例**：`{"code":1,"msg":""}`
- **Apifox 备注**：请求 schema 定义 `ssl` 为数组并额外使用 `sslEnable`，但请求示例使用 `ssl:{enable,list}` 对象结构，二者不一致。示例包含明文 `passwd`，本文已用 `***` 替换。

#### `POST /api/uploadCert` 上传证书

- **用途**：上传服务器证书、客户端证书或客户端密钥内容。
- **请求参数**：`application/json` Body；`jsonSchema.type` 为 `["array","null"]`，`required=true`。数组元素：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `num` | integer | 是 | 证书编号：`0` 服务器证书，`1` client cert 证书，`2` client key 证书 |
| `text` | string | 是 | 证书内容，说明为「base64 加密过的证书」 |

- **响应字段**：`code` integer 必填；`msg` string 必填。
- **请求示例**：Apifox 未提供请求示例；按 schema 可传 `[{"num":0,"text":"<base64>"}]`。
- **响应示例**：`{"code":1,"msg":""}`
- **Apifox 备注**：schema 允许 `null`，但同时标注 `required=true`；未提供请求示例。前端约定通常发送 `[{ num, text }]` 数组，使用时以设备实机校验为准。

### 2.3 摄像头 / 视频

#### `GET /api/getCamera` 获取摄像头参数

- **用途**：读取摄像头通道配置、RTSP 地址、启用状态、推流状态与可播放 FLV 地址。
- **请求参数**：Query 无；Body 无（`type=none`）。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` array 必填。数组元素：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | integer | 摄像机 ID：`0` 舱内、`1` 舱门、`2` 舱外 |
| `name` | string | 摄像机名称 |
| `rtsp` | string | RTSP URL |
| `enabled` | boolean | 是否启用推流：`false` 禁用，`true` 启用 |
| `isPushing` | boolean | 是否在推流；说明文字写 `0` 没有推流、`1` 正在推流 |
| `flv` | string | 可播放的 HTTP / FLV 视频流 |

- **响应示例**：`{"code":1,"msg":"","data":{"camera":[{"id":0,"name":"舱内摄像头","enabled":true,"rtsp":"rtsp://***@192.168.10.64:554/h.264/ch1/main/av_stream","isPushing":1,"flv":"http://192.168.10.188:1401/live/1.live.flv"},{"id":1,"name":"舱门摄像头","enabled":true,"rtsp":"rtsp://***@192.168.10.64:554/h.264/ch1/main/av_stream","isPushing":1,"flv":"http://192.168.10.188:1401/live/2.live.flv"},{"id":2,"name":"舱外摄像头","enabled":true,"rtsp":"rtsp://***@192.168.10.64:554/h.264/ch1/main/av_stream","isPushing":1,"flv":"http://192.168.10.188:1401/live/3.live.flv"}]}}`
- **Apifox 备注**：响应 schema 定义 `data` 为数组，但响应示例为 `data.camera` 数组；`isPushing` schema 为 boolean，但示例为数字 `1`。RTSP 示例包含明文账号密码，本文已用 `***` 替换。

#### `POST /api/setCamera` 设置摄像头参数

- **用途**：批量保存摄像头通道配置。
- **请求参数**：`application/json` Body，类型为对象数组。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `[].id` | integer | 是 | 摄像机 ID |
| `[].name` | string | 是 | 摄像机名称 |
| `[].rtsp` | string | 是 | RTSP URL |
| `[].enabled` | boolean | 是 | 是否启用推流：`false` 禁用，`true` 启用 |

- **响应字段**：Apifox 未定义响应字段：响应 `jsonSchema` 为空对象 `{}`，且未提供响应示例。
- **请求示例**：`[{"id":0,"name":"舱内摄像头","enabled":true,"rtsp":"rtsp://***@192.168.10.64:554/h.264/ch1/main/av_stream"},{"id":1,"name":"舱门摄像头","enabled":true,"rtsp":"rtsp://***@192.168.10.64:554/h.264/ch1/main/av_stream"},{"id":2,"name":"舱外摄像头","enabled":true,"rtsp":"rtsp://***@192.168.10.64:554/h.264/ch1/main/av_stream"}]`
- **Apifox 备注**：请求示例包含明文 RTSP 凭据，本文已用 `***` 替换；响应 schema 为空，仅有请求示例可参照。

#### `POST /api/startStream` 启动视频

- **用途**：按摄像机编号列表启动视频推流。
- **请求参数**：`application/json` Body，类型为 `integer[]`，schema 说明为「摄像机编号列表」。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` array 必填。数组元素：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | integer | 摄像头编号：`0` 舱内、`1` 舱门、`2` 舱外 |
| `result` | boolean | 启动结果：`false` 失败，`true` 成功 |
| `rtsp` | string | RTSP 地址 |
| `rtmp` | string | RTMP 地址 |
| `ws` | string | WebSocket 地址 |
| `http` | string | HTTP 地址 |

- **请求示例**：Apifox 未提供请求示例；按 schema 可传 `[0,1,2]`。
- **响应示例**：`{"code":1,"msg":"","data":[{"id":0,"result":1},{"id":1,"result":1},{"id":2,"result":1}]}`
- **Apifox 备注**：响应 schema 将 `result` 定义为 boolean 并要求 `rtsp` / `rtmp` / `ws` / `http` 四个地址必填，但响应示例仅返回 `id` 与数字 `result`，未返回四个地址。

#### `POST /api/stopStream` 停止视频

- **用途**：按摄像机编号列表停止视频推流。
- **请求参数**：`application/json` Body，类型为对象数组；数组元素含 `id` integer，schema 未将其标为必填。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` array 必填，元素为 `{ id: integer, result: integer }`。
- **请求示例**：`[{"id":0}]`
- **响应示例**：`{"code":1,"msg":"","data":[{"id":0,"result":1},{"id":1,"result":1},{"id":2,"result":1}]}`
- **Apifox 备注**：请求 schema 未把 `id` 标为必填，但示例和业务语义均需要传入摄像机 ID；响应示例返回 3 个结果，而请求示例只传 1 个 ID。

### 2.4 调试诊断 / 寄存器 / 坐标

#### `POST /api/testRead` 单独测试读取寄存器(register类型的)

- **用途**：从指定起始寄存器读取一组寄存器值。
- **请求参数**：`application/json` Body。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `registerId` | integer | 是 | 寄存器 ID 起始 |
| `count` | integer | 是 | 读取寄存器数量 |
| `functionCode` | integer | 否 | 功能码；默认 `3`，`1` 读写线圈 coil，`3` 保持寄存器 holding register |

- **响应字段**：`code` integer 必填；`msg` string 必填；`value` integer[] 必填。
- **请求示例**：`{"registerId":1000,"functionCode":3,"count":10}`
- **响应示例**：`{"code":1,"msg":"读取寄存器值成功!","value":[0,0,0,1,0,0]}`
- **Apifox 备注**：`x-apifox-orders` 将字段顺序写为 `registerId`、`functionCode`、`count`，但 `required` 仅包含 `registerId` 与 `count`。

#### `POST /api/testWrite` 单独测试写入寄存器(register类型的)

- **用途**：向指定起始寄存器写入一组值。
- **请求参数**：`application/json` Body。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `registerId` | integer | 是 | 寄存器地址 |
| `values` | integer[] | 是 | 写入值列表 |
| `functionCode` | string | 是 | 功能码；默认 `3`，`1` 读写线圈 coil，`3` 保持寄存器 holding register |

- **响应字段**：Apifox 未定义响应字段：响应 `jsonSchema` 为空对象 `{}`，且未提供响应示例。
- **请求示例**：`{"registerId":1000,"value":[9090,1111,11110]}`
- **Apifox 备注**：schema 使用 `values`，示例使用 `value`；schema 要求 `functionCode` 必填但示例未传；`functionCode` 在写入接口 schema 为 `string`，在读取接口为 `integer`。

#### `POST /api/functionDebug` 功能调试

- **用途**：按命令执行流程类动作或单独功能动作。
- **请求参数**：`application/json` Body：`cmd` string 必填（命令），`data` object 选填（数据，schema 为空对象）。
- **响应字段**：`code` integer 必填；`msg` string 必填。
- **请求示例**：`{"cmd":"errRest","data":{}}`
- **响应示例**：`{"code":1,"msg":"success"}`
- **Apifox 备注（cmd 清单）**：

| 分类 | cmd | 功能 |
| --- | --- | --- |
| 流程类 | `requestLand` | 停机坪升起（无飞机） |
| 流程类 | `takeoffClosing` | 停机坪下降（无飞机） |
| 流程类 | `requestTakeoff` | 停机坪升起松开起落架（有飞机） |
| 流程类 | `requestLandClose` | 归中并下降（有飞机） |
| 单独操作 | `errRest` | 复位各个伺服器的错误代码（包含） |
| 单独操作 | `replace` | 换电池 |
| 单独操作 | `undercartRelease` | 停机坪起落架释放 |
| 单独操作 | `undercartFixed` | 停机坪起落架固定 |
| 单独操作 | `power` | 开关机一次 |
| 单独操作 | `fingerOpen` | 指尖打开 |
| 单独操作 | `fingerClose` | 指尖闭合 |
| 单独操作 | `matchStart` | 开始对频状态 |
| 单独操作 | `rcOpen` | 打开遥控器 |
| 单独操作 | `rcClose` | 关闭遥控器 |
| 单独操作 | `liveOff` | 开启灯光（Apifox 原文如此） |
| 单独操作 | `lightOff` | 关闭灯光 |
| 单独操作 | `uavPower` | 无人机开 / 关机 |
| 单独操作 | `liveOn` | 开始推流 |
| 单独操作 | `liveOff` | 结束推流（与上一条重复） |
| 单独操作 | `clear` | 清除错误 |
| 单独操作 | `acOpen` | 打开压缩机 |
| 单独操作 | `acClose` | 关闭压缩机 |

> Apifox 原始备注中 `liveOff` 同时出现在「开启灯光」和「结束推流」两处，`lightOff` 表示「关闭灯光」；流程类及前 9 个单独操作标注了 `√`。命令名重复问题建议以设备实机为准。

#### `POST /api/stepDebug` 单步调试

- **用途**：执行机械臂、夹爪、停机坪、归中、收桨等单步动作。
- **请求参数**：`application/json` Body：`cmd` string 必填（单步调试命令），`data` object 必填（schema 为空对象）。
- **响应字段**：`code` integer 必填，`1` 成功、其他失败；`msg` string 必填；`data` object 必填（schema 为空对象）。
- **请求示例**：`{"cmd":"armToHome","data":{}}`
- **响应示例**：`{"code":1,"msg":"","data":{}}`
- **Apifox 备注（cmd 清单）**：

| cmd | 功能 | 前提条件 |
| --- | --- | --- |
| `requestLand` | 停机坪升起（无飞机） | — |
| `takeoffClosing` | 停机坪下降（无飞机） | — |
| `requestTakeoff` | 停机坪升起松开起落架（有飞机） | — |
| `requestLandClose` | 归中并下降（有飞机） | — |
| `armToHome` | 机械臂移动至 Home 点 | 如果不在原点，先回到工作原点 |
| `armHomeToZero` | 机械臂从 Home 点推出至工作区原点 | 机械臂要在 home 点 |
| `armWorkToZero` | 机械臂从工作区回到工作区原点 | 机械臂在工作区 |
| `armToBattery1` | 机械臂移动至电池仓 1 号位 | 如果不在原点，先回到工作原点 |
| `armToBattery2` | 机械臂移动至电池仓 2 号位 | 如果不在原点，先回到工作原点 |
| `armToBattery3` | 机械臂移动至电池仓 3 号位 | 如果不在原点，先回到工作原点 |
| `armToUav` | 机械臂移动至 M400 上方 | 如果不在原点，先回到工作原点 |
| `jawGrabFromBattSlot` | 夹爪下探抓起电池仓的电池 | 机械臂已经移动至电池仓上方 |
| `jawReleaseToBattSlot` | 夹爪下探放下电池到电池仓 | 机械臂已经移动至电池仓上方 |
| `jawGrabFromUav` | 夹爪下探抓起 M400 的电池 | 机械臂已经移动至无人机上方 |
| `jawReleaseToUav` | 夹爪下探放下电池到 M400 | 机械臂已经移动至无人机上方 |
| `jawUavPower` | 对 M400 电池按键短按接长按 3 秒，开关机 | 机械臂已经移动至无人机上方 |
| `jawUavMatch` | 对 M400 电池按键长按 5 秒，对频 | 如果不在原点，先回到工作原点 |
| `liftUp` | 停机坪升起状态 | — |
| `center` | 进行一次归中 | 停机坪要停在上方了 |
| `Propeller` | M400 进行一次收桨 | 执行「进行一次归中」结束才能执行 |
| `jawRelease` | 释放夹爪 | — |
| `jawFixed` | 紧闭夹爪 | — |

#### `POST /api/jobDebug` 点动调试

- **用途**：对指定轴进行点动使能 / 停止与方向控制。
- **请求参数**：`application/json` Body。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `num` | integer | 是 | 轴号 |
| `enable` | boolean | 是 | 轴使能：`false` 停止，`true` 移动 |
| `direction` | integer | 是 | 运动方向，参照下表 |

- **响应字段**：Apifox 未定义响应字段：响应 `jsonSchema` 为空对象 `{}`，且未提供响应示例。
- **请求示例**：`{"num":0,"enable":true,"direction":-1}`
- **Apifox 备注（轴号与方向）**：

| 轴号 | 轴名称 | 方向解释 |
| --- | --- | --- |
| `0` | 机械臂 X 轴 | `-1` 左移，`1` 右移（正向） |
| `1` | 机械臂 Y 轴 | `-1` 后移，`1` 前移（正向） |
| `2` | 机械臂 Z 轴 | `-1` 下移，`1` 上移（正向） |
| `3` | 升降平台 | `-1` 下移，`1` 上移（正向） |
| `4` | 归中 X 轴 | `-1` 向外，`1` 向内（正向） |
| `5` | 归中 Y 轴 | `-1` 向外，`1` 向内（正向） |
| `6` | 收桨 X 轴 | `-1` 向外，`1` 向内（正向） |
| `7` | 收桨 Y 轴 | `-1` 向外，`1` 向内（正向） |

> Apifox 说明：点动模式涉及更详细的机械移动，每个轴的坐标请看「批量获取轴坐标」。

#### `GET /api/getAxisPosition` 批量获取轴坐标

- **用途**：批量读取当前 `0~7` 号轴的坐标。
- **请求参数**：Query 无；Body 无（`type=none`）。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` array 必填，元素为 `{ num: integer, position: string }`；`num` 说明为「目前是 0-7」，`position` 为坐标。
- **响应示例**：`{"code":0,"msg":"success !","data":[{"num":0,"position":"56"},{"num":1,"position":"56"},{"num":2,"position":"56"},{"num":3,"position":"56"},{"num":4,"position":"56"},{"num":5,"position":"56"},{"num":6,"position":"56"},{"num":7,"position":"56"}]}`
- **Apifox 备注**：响应示例使用 `code=0`、`msg="success !"`，与多数接口的 `code=1` 成功示例不同；schema 未对 `code` 取值作文字说明。

#### `GET /api/getInitialPosition` 读取初始坐标

- **用途**：读取设备支持的初始坐标名称、实时坐标、默认坐标与坐标 ID。
- **请求参数**：Query 无；Body 无（`type=none`）。
- **响应字段**：`code` integer 必填，`1` 成功、`0` 失败；`msg` string 必填；`data` array 必填，元素：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `name` | string | 名称 |
| `realPosition` | string | 实时坐标 |
| `defaultPosition` | string | 默认坐标 |
| `id` | string | 坐标 ID |

- **响应示例**：`{"code":1,"msg":"success !","data":[{"name":"电池仓1号位机械臂X轴","realPosition":"-478","defaultPosition":"-478","id":"400"},{"name":"电池仓2号位机械臂X轴","realPosition":"-353","defaultPosition":"-353","id":"402"}]}`
- **Apifox 备注**：原始说明列出电池仓、M400、机身按钮、工作区原点、Home 点、升降平台、归中、收桨、仓门等多类坐标名称，但明确写明「目前支持的初始化坐标，后续如有增加，将会继续，相关信息需要从 api 接口获取」。因此不应在文档或前端硬编码完整坐标清单，应以接口 `data[].name` / `data[].id` 动态渲染。

#### `POST /api/setInitialPosition` 写入初始坐标

- **用途**：按坐标 ID 写入实时坐标。
- **请求参数**：`application/json` Body：`realPosition` string 必填（实时坐标），`id` string 必填（坐标 ID）。
- **响应字段**：`code` integer 必填；`msg` string 必填。
- **请求示例**：`{"realPosition":"-478","id":"400"}`
- **响应示例**：`{"code":1,"msg":"success !"}`
- **Apifox 备注**：`id` 应来自 `GET /api/getInitialPosition` 返回的 `data[].id`。

### 2.5 系统 / 日志 / 重启

#### `GET /api/getSystem` 获取系统参数

- **用途**：读取设备 ID、固件版本号、设备 SN 与设备类型；`GET /api/getMqtt` 当前也会返回 `data.deviceId`，本接口可作为前端兼容的设备编号来源。
- **请求参数**：Query 无；Body 无（`type=none`）。
- **响应字段**：`code` integer 必填；`msg` string 必填；`data` object 必填，包含 `data.deviceId` string 必填（设备 ID）、`data.ver` string 必填（固件版本号）、`data.sn` string 必填（设备 SN）、`data.type` string 必填（设备类型）。
- **响应示例**：`{"code":0,"msg":"","data":{"deviceId":"JBYUAD-D32C154FE8989","ver":"v 1.0.0","sn":"fdsafdsfdsfdsf","type":"weqwewq"}}`
- **Apifox 备注**：响应示例使用 `code=0`；schema 未对 `code` 取值作文字说明。2026-12-25 复核时，`data.sn` 位于 `data.ver` 之后，`data.type` 位于 `data.sn` 之后，标题分别为“设备sn”和“设备类型”。

#### `POST /api/setSystem` 设置系统参数

- **用途**：设置各种传感器、机巢状态的定时上传时间间隔。
- **请求参数**：`application/json` Body：`reportInterval` integer 必填（上报时间间隔）。
- **响应字段**：Apifox 未定义响应字段：响应 `jsonSchema` 为空对象 `{}`，且未提供响应示例。
- **请求示例**：`{"reportInterval":30}`
- **Apifox 备注**：仅有请求 schema 与请求示例，响应结构需以设备实机返回为准。

#### `POST /api/reboot` 重启软件

- **用途**：重启机巢软件或工控机系统。
- **请求参数**：`application/json` Body：`isSystem` integer 选填；`0` 重启软件，`1` 重启工控机系统，说明写明「不传默认是 0」。
- **响应字段**：`code` integer 必填；`msg` string 必填。
- **请求示例**：Apifox 未提供请求示例；按说明可不传字段或传 `{"isSystem":0}`。
- **响应示例**：`{"code":1,"msg":""}`
- **Apifox 备注**：原始说明有笔误「不穿默认是0」；schema 未把 `isSystem` 列入 `required`。

#### `GET /api/getActionLog` 获取操作日志

- **用途**：分页查询机巢操作、设置、调试日志。
- **请求参数**：Query 参数如下；Body 无（`type=none`）。

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `current` | integer | 是 | 当前页码 |
| `size` | integer | 是 | 数量，支持 `10`、`20`、`50` |
| `start` | string | 否 | 开始时间，示例 `2026-11-25 11:30:30` |
| `end` | string | 否 | 截止时间，示例 `2026-11-25 11:30:30` |

- **响应字段**：`code` integer 必填；`msg` string 必填；`data` object 必填。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `data.current` | integer | 当前页码 |
| `data.pages` | integer | 总页数 |
| `data.records[]` | array | 日志记录 |
| `data.records[].time` | string | 时间 |
| `data.records[].level` | string | 日志级别 |
| `data.records[].action` | string | 操作 |
| `data.records[].msg` | string | 消息 |
| `data.records[].source` | string | 来源 |
| `data.records[].tid` | string | 事务 / 追踪 ID |
| `data.size` | integer | 每页数量 |
| `data.total` | integer | 总记录数 |

- **请求示例**：`/api/getActionLog?current=0&size=50&start=2026-11-25 11:30:30&end=2026-11-25 11:30:30`
- **响应示例**：`{"code":1,"msg":"success ！","data":{"current":0,"pages":20,"records":[{"time":"2026-08-12","level":"Err","action":"acOff","msg":"关闭空调压缩机失败","source":"http","tid":"6a7bfe89-c386-4043-b600-b518e10096cc"}],"size":50,"total":1500}}`
- **Apifox 备注**：接口说明为「包含机巢操作、设置、调试的日志」；`records[]` 内各字段在 schema 中未标记必填；示例 `current=0`、`size=50`、`pages=20`、`total=1500`。

## 3. 契约风险与接入建议

以下为 Apifox 定义、Apifox 示例与当前前端实现的交叉核对结果。开发时优先以「后端实机返回值」为准，并推动 Apifox 文档统一。

### 3.1 全局约定

- `src/api/client.ts` 的通用 `unwrap()` 把数值 `code !== 1` 视为错误；有 `data` 时返回 `data`，否则返回原对象。`/api/getSystem`、`/api/getAxisPosition` 已在各自调用函数中局部兼容 `code=0`。
- `/api/testRead` 是 `{code,msg,value}`，不是 `data` 信封；`/api/getRunStatus` 只有 `{data}` 且无 `code/msg`；多个写接口响应 schema 为空 `{}` 且无示例。
- `call()` 只在有 `body` 时自动加 `Content-Type: application/json`；登录接口显式改为 `application/x-www-form-urlencoded` 并 `credentials: 'include'`。
- 业务接口未设置 `credentials`；若设备鉴权依赖 `sid` Cookie，跨端口 / 跨源部署时需验证 Cookie 是否随业务请求发送。
- 「200 响应为空对象 `{}` 且无示例」的接口：`/api/testWrite`、`/api/setCamera`、`/api/setSystem`、`/api/jobDebug`、`/api/clearPlcErr`。
- `project get` 的 `statistics.endpointCount=0` 与 `endpoint list` 的 24 个接口不一致，建议以 `endpoint list/get` 为准。

### 3.2 逐接口冲突

| 接口 | Apifox 定义 / 示例 | 前端实现差异 | 建议 |
| --- | --- | --- | --- |
| `/api/getMqtt` | GET 但 `requestBody.type=none` 却带完整响应形态 JSON schema / 示例；响应 schema / 示例用 `isSelected` + `sslEnable` + `ssl:[]` 且已恢复 `data.deviceId`；请求体示例却用 `isSelect` + `ssl:{enable,list}` | `fetchMqtt()` GET 无 body，`unwrap()` 后按 `MqttConfig` 解析；配置页另调用 `fetchSystem()` 读取设备 ID | 忽略 GET 的 requestBody 建模；与后端确认统一 `isSelected` 和扁平 `sslEnable` + `ssl[]`，避免 `isSelect` / 嵌套 `ssl` 混用；设备 ID 可优先取本接口 `data.deviceId`，但建议保留 `GET /api/getSystem` 兜底 |
| `/api/setMqtt` | 请求 schema 是 `isSelected` + `sslEnable` + `ssl:[]`；请求示例却是 `isSelected` + 嵌套 `ssl:{enable,list}` 且无 `sslEnable`；响应 `{code,msg}`；请求体仍不含 `deviceId` | `saveMqtt()` 把 `MqttConfig` 转成了嵌套 `ssl:{enable,list}`，跟示例一致、跟 schema 不一致；`serverId` 在 schema 可选但前端总传 | 确认后端真实格式：要么修 schema 为嵌套，要么修前端为扁平；当前二者选一，不能混用 |
| `/api/getCamera` | 响应 schema：`data` 是摄像头数组；响应示例：`data:{camera:[...]}`；`isPushing` schema 是 boolean，示例是 `1`；URL 可能带 Markdown 包装 | `fetchCameras()` 同时兼容数组和 `{camera:[]}`，并把 `isPushing` 归一为 boolean，还清洗 `rtsp/flv` URL | 后端统一一种 `data` 形状；在确认前保留前端兼容逻辑 |
| `/api/setCamera` | 请求 schema 存在：数组 `{id,name,enabled,rtsp}`（`enabled` 为 boolean，`false` 禁用 / `true` 启用）；响应 schema `{}` 且无示例 | `saveCameras()` 发送同结构数组；空响应时 `unwrap(undefined)` 不会报错，但返回类型标成 `ApiResult` 不准确 | 补充响应契约，按空响应或 `{code,msg}` 二选一 |
| `/api/startStream` | 请求 `[integer]`；响应 `data:[{id,result,rtsp,rtmp,ws,http}]`，`result` schema 为 boolean，示例只有 `{id,result:1}` | `startStream(ids)` 发 `[0,1]`；`unwrap()` 取 `data`；`StreamResult.result` 为 `number｜boolean` | 保持整数数组请求；确认 `result` 类型，URL 字段按可选处理 |
| `/api/stopStream` | 请求 `[{id}]`；响应 `data:[{id,result:integer}]` | `stopStream(ids)` 发 `ids.map(id => ({id}))`，与 schema 一致 | 不要改成 `[0,1]`；`result` 按 number / boolean 兼容即可 |
| `/api/uploadCert` | 请求 schema 是 `["array","null"]`，元素 `{num,text}`，`text` 为 base64 证书内容；`num` 0/1/2；响应 `{code,msg}` | `uploadCert(num,text)` 发 `[ {num,text} ]`，不是 multipart 文件上传 | 文档应写「按编号上传 base64 文本」；schema 实际存在 |
| `/api/clearPlcErr` | 请求 schema 是整数数组；描述称默认传 `[]` 清除全部 10 个轴；响应 `{}` 无示例；示例里带 `//` 注释，非合法 JSON | `clearPlcErrors(ids = [])` 已实现，错误码页通过二次确认调用；响应为空时只做条件性 `unwrap()` | 传 `[]` 清除全部；不要复制示例注释；仍需补响应契约 |
| `/api/testWrite` | schema 必填 `registerId`、`values:int[]`、`functionCode:string`；示例却用单数 `value` 且省略 `functionCode`；响应 `{}` | `WriteRegisterPayload` 用 `values`，`functionCode?` 为 `number｜string` 且可选 | 确认后端收 `values` 还是 `value`；若按 schema 应补 `functionCode`；响应按空处理 |
| `/api/setPlc` | 请求 `port:integer`；示例 `"502"` 是字符串；响应 `{code,msg}` | `savePlc()` 用 `Number(payload.port)` 主动转整数 | 前端保持发整数，修 Apifox 示例 |
| `/api/getPlc` | 响应 schema `port:integer`；示例 `"502"` 是字符串 | `PlcConfig.port` 为 `number｜string`，后续保存时再转数字 | 建议后端统一返回整数；前端可保留宽松类型 |
| `/api/getRunStatus` | 响应只有 `{data:{...}}`，无 `code/msg`；示例含旧字段 `Temperature` / `Humidity` / `mvUav0`，并缺失大量 schema required 字段 | `fetchRunStatus()` 特判 `data` 信封；`normalizeRunStatus()` 映射旧字段并补默认值 | 不要对该接口套 `code=1` 校验；推动后端返回完整 schema 字段，保留归一化兜底 |
| `/api/getPlcErr` | GET，但 Apifox 里 `requestBody.type=application/json` 且空对象 schema；响应 `{code,msg,data:[]}` | `fetchPlcErrors()` GET 无 body；`unwrap()` 取数组，也兼容对象里第一个数组字段 | 删除 Apifox 中 GET 的 requestBody 建模；前端兼容逻辑可保留 |
| `/api/testRead` | 响应顶层是 `{code,msg,value:int[]}`，不是 `data`；示例 `code=1` | `readRegisters()` 调用 `unwrap()` 后返回原 response，因此能拿到 `value` | 明确为信封例外；若后端改成 `data.value`，需同步改前端 |
| `/api/getSystem` | schema `{code,msg,data:{deviceId,ver,sn,type}}`，但成功示例是 `code:0`；`GET /api/getMqtt` 当前也返回 `deviceId` | `fetchSystem()` 特判 `code=0` / `code=1` 为成功，并兼容扁平 `deviceId` / `version` 与 `data.deviceId` / `data.ver` / `data.sn` / `data.type`；概览基本信息卡展示设备编号、SN、版本与类型；MQTT 配置页仍从该接口读取设备 ID | 统一为 `code=1`；当前前端保留 `code=0` 兼容，不要全局放宽 `unwrap`；设备端需实际返回 `sn` 与 `type` |
| `/api/getAxisPosition` | schema `{code,msg,data:[{num,position}]}`，成功示例也是 `code:0` | `fetchAxisPositions()` 已特判 `code=0` / `code=1` 并直接读取 `data`；另有 `fetchAxisPosition()` 通用兼容函数 | 同 `/api/getSystem`；新代码优先使用 `fetchAxisPositions()` |
| `/api/getActionLog` | 查询参数：`current` 必填 integer、`size` 必填且支持 10/20/50、`start/end` 可选字符串 `YYYY-MM-DD HH:mm:ss`；响应分页 `data:{current,pages,records,size,total}`；示例 `current:0` 疑似 0 基页码 | 已由 `fetchActionLogs()` 封装：GET query string、兼容 `code=0/1`、records 收敛为字符串；暂无页面调用 | 实机联调时确认 `current` 是 0 基还是 1 基；`records` 字段为 `time/level/action/msg/source/tid` |
| `/api/getInitialPosition` | 响应 `{code,msg,data:[{name,realPosition,defaultPosition,id}]}`，说明 `1-成功 0-失败`，示例 `code=1` | `fetchInitialPositions()` 已实现，并按 `id` 去重；字段均为 string | 保持动态使用 `data[].id`，不要硬编码坐标清单 |
| `/api/setInitialPosition` | 请求 `{realPosition:string,id:string}`；响应 `{code,msg}`，示例 `code=1` | `saveInitialPosition(id, realPosition)` 已实现，`id` 保持字符串 | 保持 `id` 字符串类型；写入后重新读取坐标 |
| `/api/jobDebug` | 请求 schema 必填 `{num,enable,direction}`；响应 `{}` 无示例 | `jobDebug(payload: JobDebugPayload)` 已按 schema 发送轴号、使能、方向；空响应时合成 `{code:1,msg:'请求已提交'}` | 响应契约仍缺失；保持按 schema 传参，避免退回空对象 |
| `/api/stepDebug` | 请求 `{cmd,data}` 均必填；响应 `{code,msg,data:{}}`；2026-11-30 说明新增 4 个流程类命令 | `stepDebug(payload)` 已实现；`ARM_COMMAND_GROUPS` 当前包含机械臂、夹爪、机巢机构命令，未包含新增流程类命令 | 保证 `data` 始终传 `{}`；如需在调试页开放流程类命令，再补 UI 常量与仿真映射 |
| `/api/functionDebug` | `cmd` 必填，`data` 可选对象；响应 `{code,msg}` | `DebugPayload` 把 `data` 定义为必填，前端总是传 | 无运行时冲突，可把 `data` 放宽为可选以贴合文档 |
| `/api/setSystem` | 请求 `{reportInterval:int}`；响应 `{}` 无示例 | `setSystem()` 结构正确，空响应下 `unwrap()` 无害 | 补响应契约；不要假设一定有 `code/msg` |
| `/api/reboot` | `isSystem?` integer，默认 0；描述有错别字「不穿」；响应 `{code,msg}` | `reboot(isSystem=0)` 总是传 `{isSystem:0}` | 一致；文档修错别字即可 |

### 3.3 README 与当前代码差异

README 的「接口对接」段落原写「16 个接口」及若干旧路径；下表差异已于 2026-12-01 同步修正到 README，`/api/getActionLog` 于 2026-12-05 补齐类型化调用，至此全部闭环。保留对照表便于追溯：

| README 旧描述 | 当前实际 |
| --- | --- |
| 全部 16 个接口 | Apifox 24 个业务接口，`src/api/endpoints.ts` 已全部封装（含 `fetchActionLogs()`） |
| `POST /api/getPlc`、`POST /api/savePlc` | `GET /api/getPlc`、`POST /api/setPlc` |
| `POST /api/getCamera`、`POST /api/saveCamera` | `GET /api/getCamera`、`POST /api/setCamera` |
| `VITE_USE_MOCK` | 已修复：README 当前使用 `VITE_CAMERA_MOCK` |
| 目录结构注释仍写 2.5s / 自动降级 | `src/api/client.ts` 为 `TIMEOUT = 8000`；README 已改为无自动降级 |
| `VITE_API_TARGET=http://192.168.12.1:7810` | `vite.config.ts` 默认 `http://117.140.203.9:8970` |
| MQTT 段写「设备 ID 由 `GET /api/getSystem` 提供」 | 最新 Apifox 中 `GET /api/getMqtt` 也返回 `data.deviceId`；前端仍保留 `GET /api/getSystem` 兼容 |

### 3.4 建议优先级

1. 先统一 `code`：`/api/getSystem`、`/api/getAxisPosition` 的 `code=0` 成功示例仍与通用 `unwrap()` 约定不一致，当前靠局部兼容兜底。
2. 再统一 MQTT：`isSelect/isSelected`、扁平 `sslEnable+ssl[]` 与嵌套 `ssl:{enable,list}` 三套形态不能并存。
3. 修正 `/api/testWrite` 的 `values/value` 和 `functionCode`；`/api/jobDebug` 请求体已按 schema 修正。
4. ~~补齐 `/api/getActionLog` 类型化调用，并同步修正 README~~ ✅ 已完成（2026-12-05）：`fetchActionLogs()` 已封装，24/24 接口全部覆盖，README 的接口数量 / 方法名 / Mock 开关 / 超时 / 默认地址均已同步。剩余：日志页 UI 接入与 `current` 页码基数的实机确认。
5. 把 24 个接口状态从 `developing` 推进到明确版本，补充所有空响应 schema，并移除 GET 接口上的错误 `requestBody` 建模。

## 4. 复核方式

```bash
# 列出接口
apifox endpoint list --project 8625028 --page 1 --page-size 500

# 查看单个接口详情
apifox endpoint get <ENDPOINT_ID> --project 8625028

# 查看目录、环境、分支
apifox folder list --project 8625028 --type endpoint
apifox environment list --project 8625028
apifox branch list --project 8625028 --type all
```

本次完整逐接口原始快照见 [`docs/apifox-endpoints.json`](apifox-endpoints.json)（`snapshotAt: 2026-12-01T02:16:34.360Z`），可直接用于后续 diff、生成 OpenAPI 或导入其他工具。
