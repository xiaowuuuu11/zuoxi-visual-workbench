// 云端内置工作流代理：外层调用固定走 RunningHub 国内站当前登录账户。
// 工作流内部节点参数由前端按原逻辑提交，不在这里改写。

routerAdd("POST", "/api/rh-cn-workflow/test", function (e) {
  try {
    var h = e.requestInfo().headers || {}
    var apiKey = String(h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || $os.getenv("RH_API_KEY") || "").trim()
    if (!apiKey) return e.json(412, { error: "rh_key_required", message: "请先填写 RunningHub Key" })
    var res = $http.send({
      url: "https://www.runninghub.cn/openapi/v2/workflow/_probe_",
      method: "GET",
      headers: { "Authorization": "Bearer " + apiKey },
      timeout: 20,
    })
    var raw = res && typeof res.raw === "string" ? res.raw : ""
    var authFailed = !res || res.statusCode === 401 || res.statusCode === 403 ||
      /APIKEY_USER_NOT_FOUND|APIKEY_INVALID|TOKEN_INVALID|ApiKey verification error|"errorCode":"?(?:806|412)"?/i.test(raw)
    if (authFailed) return e.json(401, { error: "rh_key_invalid", message: "RunningHub Key 无效" })
    return e.json(200, { ok: true, status: res.statusCode })
  } catch (err) {
    return e.json(502, {
      error: "rh_network_error",
      message: "本机服务无法连接 RunningHub，请检查网络或安全软件",
      fingerprint: String(err && err.message || err || "network_error").substring(0, 80),
    })
  }
})

routerAdd("POST", "/api/rh-cn-workflow/upload", function (e) {
  function readKey(ev) {
    try {
      var h = ev.requestInfo().headers || {}
      var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""
      if (k) return String(k)
    } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function responseText(res) { return res && typeof res.raw === "string" ? res.raw : "" }
  function parseJson(raw) { try { return JSON.parse(String(raw || "")) } catch (_) { return null } }
  function upstreamDetails(res, fallback) {
    var raw = responseText(res)
    var data = parseJson(raw) || {}
    return {
      errorCode: String(data.errorCode || data.code || ""),
      errorMessage: String(data.errorMessage || data.message || data.error || raw || fallback).substring(0, 500),
      promptTips: data.promptTips == null ? "" : String(data.promptTips).substring(0, 500),
      upstreamStatus: String(res && res.statusCode || "")
    }
  }
  function isAuthError(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 ||
      s.indexOf("TOKEN_INVALID") >= 0 || s.indexOf('"errorCode":"806"') >= 0 ||
      s.indexOf('"errorCode":"412"') >= 0 || s.indexOf("ApiKey verification error") >= 0
  }
  function pickFile(mf) {
    if (!mf || !mf.file) return null
    if (mf.file.file && mf.file.file.length) return mf.file.file[0]
    for (var key in mf.file) {
      if (Object.prototype.hasOwnProperty.call(mf.file, key) && mf.file[key] && mf.file[key].length) return mf.file[key][0]
    }
    return null
  }
  try {
    var apiKey = readKey(e)
    if (!apiKey) return e.json(412, { error: "rh_login_required", message: "请先在 API 设置中填写 RunningHub Key" })
    try { e.request.parseMultipartForm(64 << 20) } catch (parseErr) {
      var parseMsg = String(parseErr && parseErr.message || parseErr || "")
      if (/too large|limit|memory|size/i.test(parseMsg)) {
        return e.json(413, { error: "upload_too_large", message: "图片过大，请压缩后重新上传", fingerprint: "upload_too_large" })
      }
    }
    var header = pickFile(e.request.multipartForm)
    if (!header) return e.json(400, { error: "invalid_upload", message: "请选择要上传的图片", fingerprint: "invalid_upload" })
    var file = $filesystem.fileFromMultipart(header)
    var form = new FormData()
    form.append("file", file)
    var res = $http.send({
      url: "https://www.runninghub.cn/openapi/v2/media/upload/binary",
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey },
      body: form,
      timeout: 90,
    })
    var raw = responseText(res)
    if (isAuthError(raw) || (res && (res.statusCode === 401 || res.statusCode === 403))) {
      var authDetail = upstreamDetails(res, "RunningHub RH 币 Key 无效或已失效")
      return e.json(412, { error: "rh_login_required", message: "国内站 RH 币 Key 无效或已失效", errorCode: authDetail.errorCode, errorMessage: authDetail.errorMessage, promptTips: authDetail.promptTips, upstreamStatus: authDetail.upstreamStatus })
    }
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      var uploadDetail = upstreamDetails(res, "RunningHub 图片上传失败")
      return e.json(502, { error: "rh_upload_failed", message: uploadDetail.errorMessage, errorCode: uploadDetail.errorCode, errorMessage: uploadDetail.errorMessage, promptTips: uploadDetail.promptTips, upstreamStatus: uploadDetail.upstreamStatus, fingerprint: String(res && res.statusCode || "upload") })
    }
    var data = null
    try { data = JSON.parse(raw) } catch (_) {}
    if (!data) return e.json(502, { error: "rh_upload_failed", message: "RunningHub 上传返回了无法解析的响应", errorCode: "bad_json", upstreamStatus: String(res && res.statusCode || "") })
    return e.json(200, data)
  } catch (err) {
    var msg = String(err && err.message || err || "upload_failed")
    return e.json(500, { error: "rh_upload_error", message: msg.substring(0, 500), errorMessage: msg.substring(0, 500), fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/rh-cn-workflow/run", function (e) {
  function readKey(ev) {
    try {
      var h = ev.requestInfo().headers || {}
      var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""
      if (k) return String(k)
    } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function responseText(res) { return res && typeof res.raw === "string" ? res.raw : "" }
  function parseJson(raw) { try { return JSON.parse(String(raw || "")) } catch (_) { return null } }
  function upstreamDetails(res, fallback) {
    var raw = responseText(res)
    var data = parseJson(raw) || {}
    return {
      errorCode: String(data.errorCode || data.code || ""),
      errorMessage: String(data.errorMessage || data.message || data.error || raw || fallback).substring(0, 500),
      promptTips: data.promptTips == null ? "" : String(data.promptTips).substring(0, 500),
      upstreamStatus: String(res && res.statusCode || "")
    }
  }
  function isAuthError(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 ||
      s.indexOf("TOKEN_INVALID") >= 0 || s.indexOf('"errorCode":"806"') >= 0 ||
      s.indexOf('"errorCode":"412"') >= 0 || s.indexOf("ApiKey verification error") >= 0
  }
  function safeNodeSummary(list) {
    if (!Array.isArray(list)) return []
    return list.map(function (item) {
      return String(item && item.nodeId || "") + "." + String(item && item.fieldName || "")
    })
  }
  function safeControlSummary(list) {
    if (!Array.isArray(list)) return []
    return list.filter(function (item) {
      var field = String(item && item.fieldName || "")
      return field === "boolean" || field === "aspectRatio" || field === "resolution"
    }).map(function (item) {
      var value = item && item.fieldValue
      return String(item && item.nodeId || "") + "." + String(item && item.fieldName || "") +
        "=" + String(value) + "(" + typeof value + ")"
    })
  }
  try {
    var apiKey = readKey(e)
    if (!apiKey) return e.json(412, { error: "rh_login_required", message: "请先在 API 设置中填写 RunningHub Key" })
    var body = e.requestInfo().body || {}
    var workflowId = String(body.workflowId || "").trim()
    var kind = body.kind === "ai-app" ? "ai-app" : "workflow"
    console.log("[rh-cn-workflow] submit", JSON.stringify({
      workflowId: workflowId,
      nodeCount: Array.isArray(body.nodeInfoList) ? body.nodeInfoList.length : 0,
      nodes: safeNodeSummary(body.nodeInfoList),
      controls: safeControlSummary(body.nodeInfoList),
      instanceType: body.instanceType || "(default)",
      hasWorkflowOverride: body.workflow != null
    }))
    // 只允许产品规范中已确认的云端工作流，避免任意工作流借用本地 Key 提交。
    var allowed = {
      "2089604533235306497": true,
      "2089609279543271426": true,
      "2090714248283516929": true,
      "2090659064454926338": true,
      "2091730964253855745": true,
      "2089616529817161730": true,
      "2091706436597411842": true,
      "2089629112834027521": true,
      "2089644463051329538": true,
      "2091770670542843905": true,
      "2089641152982110210": true,
      "2089641161613987841": true,
      "2091490340386058242": true,
      "2085719535029673986": true,
      "2095396104799084545": true,
      "2094983160810532866": true,
      "2084910196073259010": true
    }
    if (!allowed[workflowId]) return e.json(400, { error: "workflow_not_allowed", message: "当前工作流不可用", fingerprint: workflowId.substring(0, 32) })
    var payload = {
      addMetadata: body.addMetadata !== false,
      nodeInfoList: Array.isArray(body.nodeInfoList) ? body.nodeInfoList : [],
    }
    if (body.instanceType && body.instanceType !== "auto") payload.instanceType = body.instanceType
    if (!body.instanceType) payload.instanceType = "plus"
    if (body.usePersonalQueue) payload.usePersonalQueue = true
    if (body.retainSeconds) payload.retainSeconds = body.retainSeconds
    if (body.webhookUrl) payload.webhookUrl = body.webhookUrl
    if (body.workflow != null) payload.workflow = body.workflow
    var res = $http.send({
      url: "https://www.runninghub.cn/openapi/v2/run/" + kind + "/" + workflowId,
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      timeout: 90,
    })
    var raw = responseText(res)
    var submitDetail = upstreamDetails(res, "RunningHub 工作流提交失败")
    console.log("[rh-cn-workflow] upstream", JSON.stringify({
      workflowId: workflowId,
      httpStatus: String(res && res.statusCode || ""),
      errorCode: submitDetail.errorCode,
      errorMessage: submitDetail.errorMessage,
      promptTips: submitDetail.promptTips
    }))
    if (isAuthError(raw) || (res && (res.statusCode === 401 || res.statusCode === 403))) {
      var runAuthDetail = upstreamDetails(res, "RunningHub RH 币 Key 无效或已失效")
      return e.json(412, { error: "rh_login_required", message: "国内站 RH 币 Key 无效或已失效", errorCode: runAuthDetail.errorCode, errorMessage: runAuthDetail.errorMessage, promptTips: runAuthDetail.promptTips, upstreamStatus: runAuthDetail.upstreamStatus })
    }
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      if (res && (res.statusCode === 421 || res.statusCode === 429)) {
        return e.json(421, { error: "rh_queue_busy", message: "当前国内站并发任务已满，请稍后再试", fingerprint: "queue_busy" })
      }
      var upstreamError = parseJson(raw) || {}
      var runDetail = upstreamDetails(res, "RunningHub 工作流提交失败")
      return e.json(502, {
        error: "rh_run_failed",
        errorCode: runDetail.errorCode,
        errorMessage: runDetail.errorMessage,
        promptTips: runDetail.promptTips,
        upstreamStatus: runDetail.upstreamStatus,
        message: runDetail.errorMessage,
        fingerprint: String(res && res.statusCode || "run"),
      })
    }
    var parsed = null
    try { parsed = JSON.parse(raw) } catch (_) {}
    if (!parsed) return e.json(502, { error: "rh_run_failed", message: "云端任务提交失败，请稍后重试", fingerprint: "bad_json" })
    return e.json(200, parsed)
  } catch (err) {
    var msg = String(err && err.message || err || "run_failed")
    return e.json(500, { error: "rh_run_error", message: "云端任务提交失败，请稍后重试", fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/rh-cn-workflow/query", function (e) {
  function readKey(ev) {
    try {
      var h = ev.requestInfo().headers || {}
      var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""
      if (k) return String(k)
    } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function responseText(res) { return res && typeof res.raw === "string" ? res.raw : "" }
  function parseJson(raw) { try { return JSON.parse(String(raw || "")) } catch (_) { return null } }
  function isAuthError(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 ||
      s.indexOf("TOKEN_INVALID") >= 0 || s.indexOf('"errorCode":"806"') >= 0 ||
      s.indexOf('"errorCode":"412"') >= 0 || s.indexOf("ApiKey verification error") >= 0
  }
  function shortValue(value) {
    if (value == null || value === "") return ""
    if (typeof value === "string") return value.substring(0, 800)
    try { return JSON.stringify(value).substring(0, 1200) } catch (_) { return String(value).substring(0, 800) }
  }
  function querySummary(data) {
    var reason = data && (data.failedReason || data.failed_reason || data.error || data.exception)
    var results = Array.isArray(data && data.results) ? data.results : []
    var usageList = Array.isArray(data && data.taskUsageList) ? data.taskUsageList : []
    return {
      taskId: String(data && data.taskId || ""),
      status: String(data && data.status || ""),
      errorCode: String(data && (data.errorCode || data.code) || ""),
      errorMessage: shortValue(data && (data.errorMessage || data.message)),
      failedReason: shortValue(reason),
      nodeName: String(reason && (reason.node_name || reason.nodeName || reason.node_id || reason.nodeId) || ""),
      resultCount: results.length,
      resultKeys: results.length && results[0] && typeof results[0] === "object" ? Object.keys(results[0]).join(",") : "",
      resultNodeIds: results.map(function (item) { return String(item && item.nodeId || "") }).filter(Boolean).join(","),
      parentTaskId: String(data && data.parentTaskId || ""),
      taskUsageCount: usageList.length,
      taskUsageList: shortValue(usageList),
      responseKeys: data && typeof data === "object" ? Object.keys(data).join(",") : "",
    }
  }
  try {
    var apiKey = readKey(e)
    if (!apiKey) return e.json(412, { error: "rh_login_required", message: "请先在 API 设置中填写 RunningHub Key" })
    var body = e.requestInfo().body || {}
    var taskId = String(body.taskId || "").trim()
    if (!taskId) return e.json(400, { error: "task_required", message: "任务信息不完整", fingerprint: "task_required" })
    var res = $http.send({
      url: "https://www.runninghub.cn/openapi/v2/query",
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: taskId }),
      timeout: 45,
    })
    var raw = responseText(res)
    if (isAuthError(raw) || (res && (res.statusCode === 401 || res.statusCode === 403))) {
      return e.json(412, { error: "rh_login_required", message: "RunningHub Key 无效或已失效，请检查 API 设置" })
    }
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      var upstreamError = parseJson(raw) || {}
      return e.json(502, {
        error: "rh_query_failed",
        errorCode: String(upstreamError.errorCode || upstreamError.code || ""),
        errorMessage: String(upstreamError.errorMessage || upstreamError.message || raw || "查询 RunningHub 任务失败，请稍后重试").substring(0, 500),
        message: String(upstreamError.errorMessage || upstreamError.message || "查询 RunningHub 任务失败，请稍后重试").substring(0, 500),
        fingerprint: String(res && res.statusCode || "query"),
      })
    }
    var parsed = null
    try { parsed = JSON.parse(raw) } catch (_) {}
    if (!parsed) return e.json(502, { error: "rh_query_failed", message: "RunningHub 返回了无法解析的查询结果", fingerprint: "bad_json" })
    // 查询阶段是任务失败的唯一可靠来源：记录节点和原因为前端被截断时保留诊断依据；绝不记录请求 Key。
    console.log("[rh-cn-workflow] query", JSON.stringify(querySummary(parsed)))
    return e.json(200, parsed)
  } catch (err) {
    var body2 = e.requestInfo().body || {}
    return e.json(502, {
      error: "rh_query_error",
      message: "查询 RunningHub 任务失败，请稍后重试",
      fingerprint: String(err && err.message || err || "query_failed").substring(0, 80),
    })
  }
})

routerAdd("POST", "/api/rh-cn-workflow/cancel", function (e) {
  try {
    var headers = e.requestInfo().headers || {}
    var apiKey = String(headers["x_rh_api_key"] || headers["X-Rh-Api-Key"] || headers["x-rh-api-key"] || $os.getenv("RH_API_KEY") || "").trim()
    if (!apiKey) return e.json(412, { error: "rh_login_required", message: "请先在 API 设置中填写 RunningHub Key" })
    var body = e.requestInfo().body || {}
    var taskId = String(body.taskId || "").trim()
    if (!taskId) return e.json(400, { error: "task_required", message: "缺少 RunningHub taskId" })
    var res = $http.send({
      url: "https://www.runninghub.cn/openapi/v2/cancel",
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: taskId }),
      timeout: 30,
    })
    var raw = res && typeof res.raw === "string" ? res.raw : ""
    var parsed = null
    try { parsed = JSON.parse(raw) } catch (_) {}
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      return e.json(502, {
        error: "rh_cancel_failed",
        errorCode: String(parsed && (parsed.errorCode || parsed.code) || ""),
        errorMessage: String(parsed && (parsed.errorMessage || parsed.message) || raw || "RunningHub 取消任务失败").substring(0, 500),
        message: String(parsed && (parsed.errorMessage || parsed.message) || "RunningHub 取消任务失败").substring(0, 500),
      })
    }
    return e.json(200, parsed || { taskId: taskId, status: "CANCELLED" })
  } catch (err) {
    return e.json(500, {
      error: "rh_cancel_error",
      message: "RunningHub 取消任务失败",
      fingerprint: String(err && err.message || err || "cancel_failed").substring(0, 80),
    })
  }
})
