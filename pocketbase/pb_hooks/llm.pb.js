/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/llm.pb.js — RunningHub LLM 中转 (self-contained, 单路由 + allowlist, 含超时降级)
//
// 路由约定:
//   POST /api/llm/chat   body.model=<rh-model-short>
//   POST /api/llm/poll   body.request_id=<same request_id>
//   GET  /api/llm/models 返回本 hook 允许使用的模型清单
//
// ⚠️ 这个文件由 mcp__rh-pb-hooks__install_llm_template 装到目标路径,
//    模型**不要直接 Read+Write** 这个模板. 流程:
//
//   场景 A — 首次写:
//     mcp__rh-pb-hooks__install_llm_template(vibex_app_id="app-xxxx", model_overrides=None)
//
//   场景 B — 加新模型:
//     mcp__rh-pb-hooks__add_llm_model(...) 只追加 ALLOWED_MODELS, 不新增路由.
//
//   场景 C — 复用现有模型:
//     0 后端改动. 前端 callLlmWithFallback("<rh-model-short>", { messages, page })
//
// 稳定性契约:
//   /chat 仍是同步 $http.send, 但客户端会提前放弃等待并转 /poll; 本 handler 必须继续跑完并写 llm_jobs.
//   不要把 timeout_s 调低到前端 poll 预算以下; 慢模型输出长度要用 max_tokens 控制延迟.
//
// 字段名注意:
//   - PB 不允许字段名叫 model (跟 PB Record 内置属性冲突) → 表字段用 model_name.
//   - 不要默认给 LLM payload 加 temperature。GPT-5.5 等模型不支持该参数。
//     只有前端显式传 temperature 且 cfg.supports_temperature=true 时才透传。

var ALLOWED_MODELS = {"gemini-3.5-flash":{"rh_model_id":"google/gemini-3.5-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.5-flash-lite":{"rh_model_id":"google/gemini-3.5-flash-lite","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.6-flash":{"rh_model_id":"google/gemini-3.6-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.1-pro-preview":{"rh_model_id":"google/gemini-3.1-pro-preview","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.1-flash-lite-preview":{"rh_model_id":"google/gemini-3.1-flash-lite-preview","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gpt-5.6-luna":{"rh_model_id":"openai/gpt-5.6-luna","max_tokens":8192,"timeout_s":600,"supports_temperature":false},"gpt-5.6-luna-saver":{"rh_model_id":"openai/gpt-5.6-luna-saver","max_tokens":8192,"timeout_s":600,"supports_temperature":false},"deepseek-v4-pro":{"rh_model_id":"deepseek/deepseek-v4-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"deepseek-v4-flash":{"rh_model_id":"deepseek/deepseek-v4-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.1-pro":{"rh_model_id":"bytedance/doubao-seed-2.1-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.1-turbo":{"rh_model_id":"bytedance/doubao-seed-2.1-turbo","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.0-pro":{"rh_model_id":"bytedance/doubao-seed-2.0-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-evolving":{"rh_model_id":"bytedance/doubao-seed-evolving","max_tokens":8192,"timeout_s":600,"supports_temperature":true}}
// LLM 使用 RunningHub 的 OpenAI 兼容入口；工作流 OpenAPI 地址不能用于聊天。
var LLM_BASE = "https://llm.runninghub.ai/v1"
var LLM_APP_CODE = "vibex"

onBootstrap(function (e) {
  e.next()
  try {
    var existing = null
    try { existing = $app.findCollectionByNameOrId("llm_jobs") } catch (_) { existing = null }
    if (!existing) {
      var col = new Collection({
        type: "base", name: "llm_jobs",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "request_id", type: "text", required: true, max: 160 },
          { name: "model_name", type: "text", required: true, max: 80 },
          { name: "page", type: "text", max: 64 },
          { name: "status", type: "text", required: true, max: 32 },
          { name: "result_text", type: "text", max: 80000 },
          { name: "error_message", type: "text", max: 4000 },
        ],
        indexes: ["CREATE UNIQUE INDEX idx_llm_jobs_request_id ON llm_jobs (request_id)"],
      })
      $app.save(col)
      try { $app.logger().info("llm_jobs created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("llm_jobs bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})

routerAdd("GET", "/api/llm/models", function (e) {
  try {
    var allowedModels = {"gemini-3.5-flash":{"rh_model_id":"google/gemini-3.5-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.5-flash-lite":{"rh_model_id":"google/gemini-3.5-flash-lite","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.6-flash":{"rh_model_id":"google/gemini-3.6-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.1-pro-preview":{"rh_model_id":"google/gemini-3.1-pro-preview","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.1-flash-lite-preview":{"rh_model_id":"google/gemini-3.1-flash-lite-preview","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gpt-5.6-luna":{"rh_model_id":"openai/gpt-5.6-luna","max_tokens":8192,"timeout_s":600,"supports_temperature":false},"gpt-5.6-luna-saver":{"rh_model_id":"openai/gpt-5.6-luna-saver","max_tokens":8192,"timeout_s":600,"supports_temperature":false},"deepseek-v4-pro":{"rh_model_id":"deepseek/deepseek-v4-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"deepseek-v4-flash":{"rh_model_id":"deepseek/deepseek-v4-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.1-pro":{"rh_model_id":"bytedance/doubao-seed-2.1-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.1-turbo":{"rh_model_id":"bytedance/doubao-seed-2.1-turbo","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.0-pro":{"rh_model_id":"bytedance/doubao-seed-2.0-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-evolving":{"rh_model_id":"bytedance/doubao-seed-evolving","max_tokens":8192,"timeout_s":600,"supports_temperature":true}}
    var items = []
    for (var key in allowedModels) {
      if (!Object.prototype.hasOwnProperty.call(allowedModels, key)) continue
      var cfg = allowedModels[key] || {}
      items.push({
        model: key,
        rh_model_id: cfg.rh_model_id || "",
        max_tokens: cfg.max_tokens || 8192,
        timeout_s: cfg.timeout_s || 600,
        supports_temperature: !!cfg.supports_temperature,
      })
    }
    return e.json(200, { ok: true, models: items })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "llm_models_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/llm/chat", function (e) {
  function readKey(ev) {
    // 优先客户端 body.apiKey（API 设置里的钱包 Key），避免网关注入的企业 Key 盖住用户 Key
    // 其次 header X-Rh-Api-Key，最后才 RH_API_KEY / RH_LLM_API_KEY
    var envKey = $os.getenv("RH_LLM_API_KEY") || $os.getenv("RH_API_KEY") || ""
    try {
      var b = ev.requestInfo().body || {}
      var bk = b.apiKey || b.api_key || b.rhApiKey || b.walletKey || ""
      if (bk) {
        bk = String(bk).replace(/^Bearer\s+/i, "").trim()
        // 过滤网关/前端误传的占位
        if (bk && bk !== "undefined" && bk !== "null" && bk !== "Bearer") return bk
      }
    } catch (_) {}
    try {
      var h = ev.requestInfo().headers || {}
      var k =
        h["x_rh_api_key"] ||
        h["X-Rh-Api-Key"] ||
        h["x-rh-api-key"] ||
        h["X-RH-API-KEY"] ||
        ""
      if (!k) {
        for (var name in h) {
          if (!Object.prototype.hasOwnProperty.call(h, name)) continue
          var n = String(name || "").toLowerCase().replace(/_/g, "-")
          if (n === "x-rh-api-key") { k = h[name]; break }
        }
      }
      if (k) {
        k = String(k).replace(/^Bearer\s+/i, "").trim()
        if (k && k !== "undefined" && k !== "null") return k
      }
    } catch (_) {}
    return envKey
  }
  function isRhAuthErr(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
      || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
  }
  function ensureLlmJobsColl() {
    try { return $app.findCollectionByNameOrId("llm_jobs") } catch (_) {}
    var col = new Collection({
      type: "base", name: "llm_jobs",
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      fields: [
        { name: "request_id", type: "text", required: true, max: 160 },
        { name: "model_name", type: "text", required: true, max: 80 },
        { name: "page", type: "text", max: 64 },
        { name: "status", type: "text", required: true, max: 32 },
        { name: "result_text", type: "text", max: 80000 },
        { name: "error_message", type: "text", max: 4000 },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_llm_jobs_request_id ON llm_jobs (request_id)"],
    })
    $app.save(col)
    return $app.findCollectionByNameOrId("llm_jobs")
  }
  function findOrCreateJob(coll, requestId, modelName, page) {
    var rec = null
    try { rec = $app.findFirstRecordByFilter("llm_jobs", "request_id = {:r}", { r: requestId }) } catch (_) {}
    if (!rec) {
      rec = new Record(coll)
      rec.set("request_id", requestId)
      rec.set("model_name", modelName)
      rec.set("page", page || "")
      rec.set("status", "pending")
      $app.save(rec)
    }
    return rec
  }
  // 上报访客自付 LLM 消耗到 VibeX control 收益看板 (self-contained, fail-soft, 绝不抛错/阻断业务)
  function reportLlmIndex(f) {
    try {
      var base = ($os.getenv("VIBEX_CONTROL_URL") || "").replace(/\/+$/, "")
      var appId = $os.getenv("VIBEX_APP_ID")
      if (!base || !appId || !f || !f.rh_request_id) return
      var headers = { "Content-Type": "application/json" }
      var tok = $os.getenv("VIBEX_TASK_INDEX_TOKEN")
      if (tok) headers.Authorization = "Bearer " + tok
      $http.send({
        url: base + "/api/app-llm-index/upsert", method: "POST", headers: headers,
        body: JSON.stringify({
          app_id: appId, snapshot_id: $os.getenv("VIBEX_PUBLISH_SNAPSHOT_ID") || null,
          rh_request_id: String(f.rh_request_id), rh_user_id: f.rh_user_id || null,
          model_name: f.model_name || null,
          prompt_tokens: f.prompt_tokens || 0, completion_tokens: f.completion_tokens || 0, total_tokens: f.total_tokens || 0,
          charged_amount: (f.charged_amount != null && f.charged_amount !== "") ? String(f.charged_amount) : "0",
          currency: f.currency || "CNY", status: f.status || "success",
        }),
        timeout: 5,
      })
    } catch (_) {}
  }

  var requestId = ""
  var jobRec = null

  try {
    var allowedModels = {"gemini-3.5-flash":{"rh_model_id":"google/gemini-3.5-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.5-flash-lite":{"rh_model_id":"google/gemini-3.5-flash-lite","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.6-flash":{"rh_model_id":"google/gemini-3.6-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.1-pro-preview":{"rh_model_id":"google/gemini-3.1-pro-preview","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gemini-3.1-flash-lite-preview":{"rh_model_id":"google/gemini-3.1-flash-lite-preview","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"gpt-5.6-luna":{"rh_model_id":"openai/gpt-5.6-luna","max_tokens":8192,"timeout_s":600,"supports_temperature":false},"gpt-5.6-luna-saver":{"rh_model_id":"openai/gpt-5.6-luna-saver","max_tokens":8192,"timeout_s":600,"supports_temperature":false},"deepseek-v4-pro":{"rh_model_id":"deepseek/deepseek-v4-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"deepseek-v4-flash":{"rh_model_id":"deepseek/deepseek-v4-flash","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.1-pro":{"rh_model_id":"bytedance/doubao-seed-2.1-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.1-turbo":{"rh_model_id":"bytedance/doubao-seed-2.1-turbo","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-2.0-pro":{"rh_model_id":"bytedance/doubao-seed-2.0-pro","max_tokens":8192,"timeout_s":600,"supports_temperature":true},"doubao-seed-evolving":{"rh_model_id":"bytedance/doubao-seed-evolving","max_tokens":8192,"timeout_s":600,"supports_temperature":true}}
    var requestBody = e.requestInfo().body || {}
    var region = String(requestBody.region || "cn").toLowerCase() === "intl" ? "intl" : "cn"
    var llmBase = region === "intl" ? "https://llm.runninghub.ai/v1" : "https://llm.runninghub.cn/v1"
    var llmAppCode = "vibex"
    var envKeyNow = ""
    try { envKeyNow = String($os.getenv("RH_LLM_API_KEY") || $os.getenv("RH_API_KEY") || "").trim() } catch (_) {}
    var key = readKey(e)
    if (!key) return e.json(200, { ok: false, status: "failed", error: "api_key_required", message: "未找到可用密钥：请在 API 设置填写国内站钱包 Key" })
    var keyFromClient = false
    try {
      var bb = requestBody
      var bkk = String(bb.apiKey || bb.api_key || bb.rhApiKey || bb.walletKey || "").trim()
      if (bkk && bkk !== "undefined" && bkk !== "null") keyFromClient = true
    } catch (_) {}
    if (!keyFromClient) {
      try {
        var hb2 = e.requestInfo().headers || {}
        var hk = hb2["x_rh_api_key"] || hb2["X-Rh-Api-Key"] || hb2["x-rh-api-key"] || ""
        if (!hk) {
          for (var hn2 in hb2) {
            if (!Object.prototype.hasOwnProperty.call(hb2, hn2)) continue
            if (String(hn2 || "").toLowerCase().replace(/_/g, "-") === "x-rh-api-key") { hk = hb2[hn2]; break }
          }
        }
        hk = String(hk || "").replace(/^Bearer\s+/i, "").trim()
        // header 里有一把与环境变量不同的 Key → 视为用户/网关注入的客户端 Key
        if (hk && hk !== "undefined" && hk !== envKeyNow) keyFromClient = true
      } catch (_) {}
    }

    var body = requestBody
    var modelName = String(body.model || "").trim()
    var cfg = modelName ? allowedModels[modelName] : null
    if (!cfg) return e.json(400, { error: "model_not_allowed", message: "LLM 模型未在服务端 allowlist 中启用", model: modelName })

    var messages = body.messages
    if (!messages || !messages.length) return e.json(400, { error: "messages_required", message: "缺少 messages" })

    requestId = String(body.request_id || "").trim()
    if (!requestId) return e.json(400, { error: "request_id_required", message: "缺少 request_id (前端必须生成唯一 ID 传入, 用于超时后查询)" })

    var page = String(body.page || "")
    var coll = ensureLlmJobsColl()
    jobRec = findOrCreateJob(coll, requestId, modelName, page)

    var existingStatus = jobRec.getString("status")
    if (existingStatus === "success" || existingStatus === "failed") {
      return e.json(200, {
        ok: existingStatus === "success",
        cached: true, status: existingStatus,
        text: jobRec.getString("result_text"),
        error: jobRec.getString("error_message"),
        model: jobRec.getString("model_name"),
      })
    }

    jobRec.set("status", "running")
    $app.save(jobRec)

    var maxTokens = Number(body.max_tokens || cfg.max_tokens || 8192)
    if (!maxTokens || maxTokens < 16) maxTokens = 8192
    var timeoutS = Number(cfg.timeout_s || 600)
    if (!timeoutS || timeoutS < 600) timeoutS = 600
    var payload = {
      model: String(cfg.rh_model_id || ""),
      messages: messages,
      max_tokens: maxTokens,
      stream: false,
    }
    if (body.temperature !== undefined && body.temperature !== null && cfg.supports_temperature === true) {
      payload.temperature = body.temperature
    }

    function sendWithKey(useKey) {
      return $http.send({
        url: llmBase + "/chat/completions", method: "POST",
        // X-LLM-Include-Billing 让响应体带 billing.charged_amount (本次平台现金/元), 用于收益看板归属
        headers: { "Authorization": "Bearer " + useKey, "Content-Type": "application/json", "x-rh-llm-app-code": llmAppCode, "X-LLM-Include-Billing": "true" },
        body: JSON.stringify(payload), timeout: timeoutS,
      })
    }
    var res = sendWithKey(key)
    var rawBody = (res && typeof res.raw === "string") ? res.raw : ""

    // 客户端 Key 不被 LLM 网关接受时自动回退到服务端共享 Key 重试一次。
    // 典型场景：用户填的是「消费级-会员」Key（可跑工作流/钱包计费），但 llm.runninghub.cn
    // 的 /chat/completions 只接受「企业级共享 SHARED」Key → 直接回退，避免用户手工换 Key。
    if ((res && res.statusCode === 401) || isRhAuthErr(rawBody)) {
      var envFallback = envKeyNow && envKeyNow !== key ? envKeyNow : ""
      if (envFallback) {
        var res2 = sendWithKey(envFallback)
        var raw2 = (res2 && typeof res2.raw === "string") ? res2.raw : ""
        if (res2 && res2.statusCode >= 200 && res2.statusCode < 300) {
          res = res2; rawBody = raw2; key = envFallback; keyFromClient = false
        }
      }
    }

    if ((res && res.statusCode === 401) || isRhAuthErr(rawBody)) {
      jobRec.set("status", "failed"); jobRec.set("error_message", keyFromClient ? "api_key_invalid" : "rh_login_required"); $app.save(jobRec)
      return e.json(200, {
        ok: false,
        status: "failed",
        error: keyFromClient ? "api_key_invalid" : "api_key_required",
        message: keyFromClient
          ? "国内站钱包 Key 无效或无权限，请到 API 设置检查"
          : "未找到可用的用户 Key，请在 API 设置填写国际站钱包 Key",
      })
    }
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      var em = "LLM HTTP " + (res ? res.statusCode : 0) + " " + rawBody.substring(0, 200)
      jobRec.set("status", "failed"); jobRec.set("error_message", em.substring(0, 4000)); $app.save(jobRec)
      // 余额不足等业务错误：返回可读错误，避免一律 502 被预览页当成网关故障刷屏
      var sc = res ? res.statusCode : 0
      if (sc === 402 || /insufficient|余额不足|quota|funds|PAYMENT/i.test(rawBody || "")) {
        return e.json(200, {
          ok: false,
          status: "failed",
          error: "insufficient_balance",
          message: "余额不足，请充值后再试",
          fingerprint: "insufficient_balance",
        })
      }
      if (isRhAuthErr(rawBody) || sc === 401 || sc === 403) {
        return e.json(200, {
          ok: false,
          status: "failed",
          error: keyFromClient ? "api_key_invalid" : "api_key_required",
          message: keyFromClient
            ? "国际站 Key 无效或无权限，请到 API 设置检查"
            : "未找到可用的用户 Key，请在 API 设置填写国际站钱包 Key",
          fingerprint: "llm_auth_failed",
        })
      }
      return e.json(502, { error: "llm_failed", message: em, fingerprint: em.substring(0, 80) })
    }
    var parsed = null; try { parsed = JSON.parse(rawBody) } catch (_) {}
    function extractText(value, depth) {
      if (depth > 10 || value == null) return ""
      if (typeof value === "string") {
        var plain = value.trim()
        if ((plain.charAt(0) === "{" || plain.charAt(0) === "[") && plain.length < 200000) {
          // 模型正文本身可能就是 JSON（如识别任务要求「只输出 JSON」）：
          // 解析后如果抽不到可识别的信封文本，必须回退到原文，不能把整段回答吞成空。
          try {
            var innerText = extractText(JSON.parse(plain), depth + 1)
            if (innerText) return innerText
          } catch (_) {}
        }
        return plain
      }
      if (Array.isArray(value)) {
        var parts = []
        for (var ai = 0; ai < value.length; ai++) {
          var part = extractText(value[ai], depth + 1)
          if (part) parts.push(part)
        }
        return parts.join("\n").trim()
      }
      if (typeof value !== "object") return ""
      // RunningHub/模型厂商返回格式并不完全一致：兼容 OpenAI、Responses、Gemini
      // 以及带 reasoning_content / delta 的兼容响应，避免有效回答被误判为空。
      var preferred = [
        "text", "output_text", "content", "parts", "answer", "response",
        "result", "message", "reasoning_content", "reasoning", "delta",
        "output", "candidates", "choices", "data",
      ]
      for (var pi = 0; pi < preferred.length; pi++) {
        var found = extractText(value[preferred[pi]], depth + 1)
        if (found) return found
      }
      return ""
    }
    var text = parsed ? extractText(parsed, 0) : ""
    if (!parsed || !text) {
      var bm = "empty_model_response"
      try {
        var firstChoice = parsed && parsed.choices && parsed.choices[0] || {}
        console.log("[llm] empty response", JSON.stringify({
          model: modelName,
          finishReason: String(firstChoice.finish_reason || firstChoice.finishReason || ""),
          messageKeys: firstChoice.message && typeof firstChoice.message === "object" ? Object.keys(firstChoice.message) : [],
          responseKeys: parsed && typeof parsed === "object" ? Object.keys(parsed) : [],
        }))
      } catch (_) {}
      jobRec.set("status", "failed"); jobRec.set("error_message", bm); $app.save(jobRec)
      return e.json(200, { ok: false, status: "failed", error: bm, message: "模型没有返回可显示的文字内容" })
    }
    jobRec.set("status", "success")
    jobRec.set("result_text", text.substring(0, 80000))
    $app.save(jobRec)

    // 上报访客自付 LLM 消耗 (仅已发布 app 生效; billing 来自 X-LLM-Include-Billing 响应)
    try {
      var billing = parsed.billing || {}
      var usage = parsed.usage || {}
      reportLlmIndex({
        rh_request_id: billing.request_id || parsed.id || requestId,
        rh_user_id: String(body.rh_user_id || "") || null,
        model_name: modelName,
        prompt_tokens: usage.prompt_tokens || 0,
        completion_tokens: usage.completion_tokens || 0,
        total_tokens: usage.total_tokens || 0,
        charged_amount: billing.charged_amount,
        currency: billing.currency || "CNY",
        status: "success",
      })
    } catch (_) {}

    return e.json(200, { ok: true, status: "success", model: modelName, text: text, usage: parsed.usage || null })
  } catch (err) {
    var msg = String(err && err.message || err)
    if (jobRec) {
      try { jobRec.set("status", "failed"); jobRec.set("error_message", msg.substring(0, 4000)); $app.save(jobRec) } catch (_) {}
    }
    if (isRhAuthErr(msg)) {
      return e.json(200, {
        ok: false,
        status: "failed",
        error: (typeof keyFromClient !== "undefined" && keyFromClient) ? "api_key_invalid" : "api_key_required",
        message: (typeof keyFromClient !== "undefined" && keyFromClient)
          ? "国际站 Key 无效或无权限，请到 API 设置检查"
          : "未找到可用的用户 Key，请在 API 设置填写国际站钱包 Key",
      })
    }
    try { $app.logger().error("llm_error: " + msg) } catch (_) {}
    return e.json(500, { error: "llm_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/llm/poll", function (e) {
  try {
    var body = e.requestInfo().body || {}
    var requestId = String(body.request_id || "").trim()
    if (!requestId) return e.json(400, { error: "request_id_required" })

    var rec = null
    try { rec = $app.findFirstRecordByFilter("llm_jobs", "request_id = {:r}", { r: requestId }) } catch (_) {}
    if (!rec) return e.json(200, { ok: false, status: "not_found" })

    var status = rec.getString("status")
    return e.json(200, {
      ok: status === "success",
      status: status,
      text: status === "success" ? rec.getString("result_text") : "",
      error: status === "failed" ? rec.getString("error_message") : "",
      model: rec.getString("model_name"),
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "poll_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
