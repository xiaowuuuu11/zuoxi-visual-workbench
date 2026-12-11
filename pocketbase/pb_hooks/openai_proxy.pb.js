/// <reference path="../pb_data/types.d.ts" />
// 外部 OpenAI 兼容渠道代理：浏览器直连第三方常因 CORS Failed to fetch。
// 每个 routerAdd 回调内部自带 helper（Goja 跨回调不共享顶层函数）。

routerAdd("POST", "/api/openai-proxy/forward", function (e) {
  function readBody(ev) {
    var body = {}
    try { body = ev.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
      try {
        var alt = ev.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}
    return body
  }
  function resText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function resJson(res) { var raw = resText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function normalizeBase(u) {
    var s = String(u || "").trim().replace(/\/+$/, "")
    return s.replace(/\/v1$/i, "")
  }
  function blocked(urlStr) {
    var low = String(urlStr || "").toLowerCase()
    if (!(low.indexOf("https://") === 0 || low.indexOf("http://") === 0)) return true
    if (low.indexOf("localhost") >= 0 || low.indexOf("127.0.0.1") >= 0 || low.indexOf("0.0.0.0") >= 0 || low.indexOf("[::1]") >= 0) return true
    if (/:\/\/10\.\d+\.\d+\.\d+/.test(low) || /:\/\/192\.168\.\d+\.\d+/.test(low) || /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) || /:\/\/169\.254\.\d+\.\d+/.test(low)) return true
    return false
  }
  function buildUrl(baseUrl, path) {
    var base = normalizeBase(baseUrl)
    var p = String(path || "")
    if (!p) p = "/"
    if (p.charAt(0) !== "/") p = "/" + p
    if (p.indexOf("http://") === 0 || p.indexOf("https://") === 0) return p
    if (/\/v\d+$/i.test(base)) {
      if (/^\/v1(\/|$)/i.test(p)) { p = p.replace(/^\/v1/i, ""); if (!p) p = "/" }
      return base + p
    }
    if (p.indexOf("/v1/") === 0 || p === "/v1") return base + p
    return base + "/v1" + p
  }
  function friendlyNet(err) {
    var msg = String(err && err.message || err || "")
    var low = msg.toLowerCase()
    if (low.indexOf("timeout") >= 0 || low.indexOf("deadline") >= 0) return "外部渠道响应超时，请稍后重试或检查渠道地址"
    if (low.indexOf("no such host") >= 0 || low.indexOf("dns") >= 0) return "无法解析外部渠道域名，请检查 API 地址是否正确"
    if (low.indexOf("connection refused") >= 0 || low.indexOf("connect") >= 0) return "无法连接外部渠道，请检查地址与网络"
    if (low.indexOf("certificate") >= 0 || low.indexOf("tls") >= 0 || low.indexOf("x509") >= 0) return "外部渠道 HTTPS 证书异常"
    return msg || "外部渠道请求失败"
  }
  function safeTarget(raw) {
    try {
      var s = String(raw || "")
      var m = s.match(/^(https?:\/\/[^/]+)(\/.*)?$/i)
      return m ? m[1] + (m[2] || "") : s.substring(0, 180)
    } catch (_) { return "" }
  }
  try {
    var body = readBody(e)
    var baseUrl = String(body.baseUrl || body.base_url || "").trim()
    var apiKey = String(body.apiKey || body.api_key || body.key || "").trim()
    var method = String(body.method || "POST").toUpperCase()
    var path = String(body.path || body.urlPath || "").trim()
    var query = body.query
    if (!baseUrl) return e.json(400, { error: "base_url_required", message: "缺少外部渠道地址", fingerprint: "base_url_required" })
    if (!apiKey) return e.json(400, { error: "api_key_required", message: "缺少外部渠道密钥", fingerprint: "api_key_required" })
    if (!path) return e.json(400, { error: "path_required", message: "缺少请求路径", fingerprint: "path_required" })
    if (["GET", "POST", "PUT", "PATCH", "DELETE"].indexOf(method) < 0) {
      return e.json(400, { error: "method_invalid", message: "不支持的 HTTP 方法", fingerprint: "method_invalid" })
    }
    var target = buildUrl(baseUrl, path)
    if (/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(baseUrl) && /\/(?:v1\/)?(?:images|media)(?:\/|$)/i.test(path)) {
      return e.json(400, {
        error: "seedance_protocol_unconfirmed",
        message: "贞贞的平价小屋当前没有已确认的 OpenAI/Media 接口，已停止自动尝试通用图片路径",
        fingerprint: "seedance_protocol_unconfirmed",
      })
    }
    if (query && typeof query === "object") {
      var qs = []
      for (var qk in query) {
        if (!Object.prototype.hasOwnProperty.call(query, qk)) continue
        qs.push(encodeURIComponent(qk) + "=" + encodeURIComponent(String(query[qk])))
      }
      if (qs.length) target += (target.indexOf("?") >= 0 ? "&" : "?") + qs.join("&")
    }
    if (blocked(target)) return e.json(400, { error: "invalid_url", message: "不允许访问该地址", fingerprint: "invalid_url" })
    var headers = {
      "Authorization": "Bearer " + apiKey,
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": "VibeX-OpenAI-Proxy/1.0",
    }
    try {
      var extra = body.headers
      if (extra && typeof extra === "object") {
        for (var hk in extra) {
          if (!Object.prototype.hasOwnProperty.call(extra, hk)) continue
          var hkl = String(hk).toLowerCase()
          if (hkl === "host" || hkl === "cookie" || hkl === "authorization" || hkl === "content-length") continue
          headers[String(hk)] = String(extra[hk])
        }
      }
    } catch (_) {}
    var sendOpts = { url: target, method: method, headers: headers, timeout: 300 }
    if (method !== "GET" && method !== "HEAD") {
      var upstreamBody = body.body
      if (upstreamBody === undefined) upstreamBody = body.payload
      if (upstreamBody === undefined) upstreamBody = {}
      sendOpts.body = typeof upstreamBody === "string" ? upstreamBody : JSON.stringify(upstreamBody)
    }
    var res = null
    var reqModel = ""
    try { reqModel = String(upstreamBody.model || "") } catch (_) {}
    console.log("[openai-proxy] incoming", JSON.stringify({ method: method, target: safeTarget(target), model: reqModel, bodyLen: String(sendOpts.body || "").length }))
    try { res = $http.send(sendOpts) } catch (sendErr) {
      var em = friendlyNet(sendErr)
      console.log("[openai-proxy] error", JSON.stringify({ target: safeTarget(target), error: em.substring(0, 120) }))
      return e.json(502, { error: "upstream_unreachable", message: em, fingerprint: em.substring(0, 80) })
    }
    var raw = resText(res)
    var status = res && res.statusCode ? res.statusCode : 0
    console.log("[openai-proxy] forward", JSON.stringify({ method: method, target: safeTarget(target), status: status }))
    var parsed = resJson(res)
    if (parsed && typeof parsed === "object") {
      return e.json(status >= 100 && status < 600 ? status : 502, parsed)
    }
    if (status >= 200 && status < 300) {
      return e.json(200, { ok: true, raw: String(raw || "").slice(0, 4000) })
    }
    var failMsg = raw ? String(raw).slice(0, 400) : ("上游 HTTP " + status)
    return e.json(status >= 400 ? status : 502, { error: "upstream_error", message: failMsg, fingerprint: failMsg.substring(0, 80), status: status })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "openai_proxy_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})


routerAdd("POST", "/api/openai-proxy/images/generations", function (e) {
  function readBody(ev) {
    var body = {}
    try { body = ev.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
      try {
        var alt = ev.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}
    return body
  }
  function resText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function resJson(res) { var raw = resText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function normalizeBase(u) {
    var s = String(u || "").trim().replace(/\/+$/, "")
    return s.replace(/\/v1$/i, "")
  }
  function blocked(urlStr) {
    var low = String(urlStr || "").toLowerCase()
    if (!(low.indexOf("https://") === 0 || low.indexOf("http://") === 0)) return true
    if (low.indexOf("localhost") >= 0 || low.indexOf("127.0.0.1") >= 0 || low.indexOf("0.0.0.0") >= 0 || low.indexOf("[::1]") >= 0) return true
    if (/:\/\/10\.\d+\.\d+\.\d+/.test(low) || /:\/\/192\.168\.\d+\.\d+/.test(low) || /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) || /:\/\/169\.254\.\d+\.\d+/.test(low)) return true
    return false
  }
  function buildUrl(baseUrl, path) {
    var base = normalizeBase(baseUrl)
    var p = String(path || "")
    if (!p) p = "/"
    if (p.charAt(0) !== "/") p = "/" + p
    if (p.indexOf("http://") === 0 || p.indexOf("https://") === 0) return p
    if (/\/v\d+$/i.test(base)) {
      if (/^\/v1(\/|$)/i.test(p)) { p = p.replace(/^\/v1/i, ""); if (!p) p = "/" }
      return base + p
    }
    if (p.indexOf("/v1/") === 0 || p === "/v1") return base + p
    return base + "/v1" + p
  }
  function safeTarget(raw) {
    var s = String(raw || "")
    var m = s.match(/^(https?:\/\/[^/]+)(\/.*)?$/i)
    return m ? m[1] + (m[2] || "") : s.substring(0, 180)
  }
  function friendlyNet(err) {
    var msg = String(err && err.message || err || "")
    var low = msg.toLowerCase()
    if (low.indexOf("timeout") >= 0 || low.indexOf("deadline") >= 0) return "外部渠道响应超时，请稍后重试或检查渠道地址"
    if (low.indexOf("no such host") >= 0 || low.indexOf("dns") >= 0) return "无法解析外部渠道域名，请检查 API 地址是否正确"
    if (low.indexOf("connection refused") >= 0 || low.indexOf("connect") >= 0) return "无法连接外部渠道，请检查地址与网络"
    if (low.indexOf("certificate") >= 0 || low.indexOf("tls") >= 0 || low.indexOf("x509") >= 0) return "外部渠道 HTTPS 证书异常"
    return msg || "外部渠道请求失败"
  }
  function friendlyUpstream(status, raw, parsed) {
    if (parsed && typeof parsed === "object") {
      var m =
        parsed.message ||
        (parsed.error && parsed.error.message) ||
        (typeof parsed.error === "string" ? parsed.error : "") ||
        parsed.msg ||
        parsed.detail ||
        parsed.fail_reason
      if (m) return String(m).slice(0, 400)
    }
    var text = raw ? String(raw) : ""
    if (text) {
      if (/<\s*html|bad gateway|cloudflare/i.test(text)) {
        return "外部渠道网关异常（HTTP " + status + "），请检查渠道是否可用"
      }
      return text.slice(0, 400)
    }
    if (status === 401 || status === 403) return "外部渠道鉴权失败，请检查 API 密钥"
    if (status === 404) return "外部渠道接口不存在，请确认地址是否为 OpenAI 兼容根路径"
    if (status === 429) return "外部渠道请求过于频繁，请稍后再试"
    if (status === 502 || status === 503 || status === 504) {
      return "外部渠道暂时不可用（HTTP " + status + "），请检查渠道或改用 RunningHub"
    }
    return "上游 HTTP " + status
  }
  try {
    var body = readBody(e)
    var baseUrl = String(body.baseUrl || body.base_url || "").trim()
    var apiKey = String(body.apiKey || body.api_key || "").trim()
    if (!baseUrl) return e.json(400, { error: "base_url_required", message: "缺少外部渠道地址", fingerprint: "base_url_required" })
    if (!apiKey) return e.json(400, { error: "api_key_required", message: "缺少外部渠道密钥", fingerprint: "api_key_required" })
    if (/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(baseUrl)) {
      return e.json(400, {
        error: "seedance_protocol_unconfirmed",
        message: "贞贞的平价小屋当前没有已确认的 OpenAI 兼容接口，已停止自动尝试 /v1/images/*",
        fingerprint: "seedance_protocol_unconfirmed",
      })
    }

    var wantAsync = body.async === true || body.async === "true" || body.async === 1 || body.async === "1"
    var path = "/images/generations" + (wantAsync ? "?async=true" : "")
    var target = buildUrl(baseUrl, path)
    if (blocked(target)) return e.json(400, { error: "invalid_url", message: "不允许访问该地址", fingerprint: "invalid_url" })

    var payload = body.body
    if (!payload || typeof payload !== "object") {
      payload = {}
      var keys = ["model", "prompt", "n", "size", "quality", "resolution", "response_format", "image", "images", "aspect_ratio", "aspectRatio", "output_format"]
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i]
        if (body[k] !== undefined) payload[k] = body[k]
      }
    }
    // 文档 generations：image 为 string[]；若只有 images 则映射
    if (payload.images && !payload.image) payload.image = payload.images
    if (payload.image && typeof payload.image === "string") payload.image = [payload.image]
    if (!payload.response_format) payload.response_format = "url"
    if (!payload.n) payload.n = 1

    var res = null
    try {
      res = $http.send({
        url: target,
        method: "POST",
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "VibeX-OpenAI-Proxy/1.0",
        },
        body: JSON.stringify(payload),
        timeout: wantAsync ? 60 : 180,
      })
    } catch (sendErr) {
      var em = friendlyNet(sendErr)
      return e.json(502, { error: "upstream_unreachable", message: em, fingerprint: em.substring(0, 80) })
    }
    var status = res && res.statusCode ? res.statusCode : 0
    var parsed = resJson(res)
    var raw = resText(res)
    console.log("[openai-proxy] generations", JSON.stringify({ target: safeTarget(target), status: status, model: String(payload.model || "").substring(0, 120), async: wantAsync }))
    if (status >= 200 && status < 300) {
      if (parsed && typeof parsed === "object") return e.json(status, parsed)
      return e.json(200, { ok: true, raw: String(raw || "").slice(0, 4000) })
    }
    var failMsg = friendlyUpstream(status, raw, parsed)
    if (parsed && typeof parsed === "object") {
      if (!parsed.message) parsed.message = failMsg
      if (!parsed.error) parsed.error = "upstream_error"
      if (!parsed.fingerprint) parsed.fingerprint = String(failMsg).substring(0, 80)
      return e.json(status >= 100 && status < 600 ? status : 502, parsed)
    }
    return e.json(status >= 400 && status < 600 ? status : 502, {
      error: "upstream_error",
      message: failMsg,
      fingerprint: String(failMsg).substring(0, 80),
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "openai_proxy_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/openai-proxy/images/edits", function (e) {
  function readBody(ev) {
    var body = {}
    try { body = ev.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
      try {
        var alt = ev.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}
    return body
  }
  function resText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function resJson(res) { var raw = resText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function normalizeBase(u) {
    var s = String(u || "").trim().replace(/\/+$/, "")
    return s.replace(/\/v1$/i, "")
  }
  function blocked(urlStr) {
    var low = String(urlStr || "").toLowerCase()
    if (!(low.indexOf("https://") === 0 || low.indexOf("http://") === 0)) return true
    if (low.indexOf("localhost") >= 0 || low.indexOf("127.0.0.1") >= 0 || low.indexOf("0.0.0.0") >= 0 || low.indexOf("[::1]") >= 0) return true
    if (/:\/\/10\.\d+\.\d+\.\d+/.test(low) || /:\/\/192\.168\.\d+\.\d+/.test(low) || /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) || /:\/\/169\.254\.\d+\.\d+/.test(low)) return true
    return false
  }
  function buildUrl(baseUrl, path) {
    var base = normalizeBase(baseUrl)
    var p = String(path || "")
    if (!p) p = "/"
    if (p.charAt(0) !== "/") p = "/" + p
    if (p.indexOf("http://") === 0 || p.indexOf("https://") === 0) return p
    if (/\/v\d+$/i.test(base)) {
      if (/^\/v1(\/|$)/i.test(p)) { p = p.replace(/^\/v1/i, ""); if (!p) p = "/" }
      return base + p
    }
    if (p.indexOf("/v1/") === 0 || p === "/v1") return base + p
    return base + "/v1" + p
  }
  function safeTarget(raw) {
    var s = String(raw || "")
    var m = s.match(/^(https?:\/\/[^/]+)(\/.*)?$/i)
    return m ? m[1] + (m[2] || "") : s.substring(0, 180)
  }
  function friendlyNet(err) {
    var msg = String(err && err.message || err || "")
    var low = msg.toLowerCase()
    if (low.indexOf("timeout") >= 0 || low.indexOf("deadline") >= 0) return "外部渠道响应超时，请稍后重试或检查渠道地址"
    if (low.indexOf("no such host") >= 0 || low.indexOf("dns") >= 0) return "无法解析外部渠道域名，请检查 API 地址是否正确"
    if (low.indexOf("connection refused") >= 0 || low.indexOf("connect") >= 0) return "无法连接外部渠道，请检查地址与网络"
    if (low.indexOf("certificate") >= 0 || low.indexOf("tls") >= 0 || low.indexOf("x509") >= 0) return "外部渠道 HTTPS 证书异常"
    return msg || "外部渠道请求失败"
  }
  function friendlyUpstream(status, raw, parsed) {
    if (parsed && typeof parsed === "object") {
      var m =
        parsed.message ||
        (parsed.error && parsed.error.message) ||
        (typeof parsed.error === "string" ? parsed.error : "") ||
        parsed.msg ||
        parsed.detail
      if (m) return String(m).slice(0, 400)
    }
    var text = raw ? String(raw) : ""
    if (text) {
      if (/<\s*html|bad gateway|cloudflare/i.test(text)) {
        return "外部渠道网关异常（HTTP " + status + "），请检查渠道是否可用"
      }
      return text.slice(0, 400)
    }
    if (status === 401 || status === 403) return "外部渠道鉴权失败，请检查 API 密钥"
    if (status === 404) return "外部渠道接口不存在，请确认地址是否为 OpenAI 兼容根路径"
    if (status === 429) return "外部渠道请求过于频繁，请稍后再试"
    if (status === 502 || status === 503 || status === 504) {
      return "外部渠道暂时不可用（HTTP " + status + "），请检查渠道或改用 RunningHub"
    }
    return "上游 HTTP " + status
  }
  function b64ToBytes(b64) {
    var s = String(b64 || "").replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "")
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    var out = []
    for (var i = 0; i < s.length; i += 4) {
      var c1 = chars.indexOf(s.charAt(i))
      var c2 = chars.indexOf(s.charAt(i + 1))
      var c3 = chars.indexOf(s.charAt(i + 2))
      var c4 = chars.indexOf(s.charAt(i + 3))
      if (c1 < 0 || c2 < 0) break
      out.push((c1 << 2) | (c2 >> 4))
      if (c3 >= 0) out.push(((c2 & 15) << 4) | (c3 >> 2))
      if (c4 >= 0) out.push(((c3 & 3) << 6) | c4)
    }
    return out
  }
  function isHttpUrl(u) {
    var s = String(u || "").toLowerCase()
    return s.indexOf("http://") === 0 || s.indexOf("https://") === 0
  }
  try {
    var body = readBody(e)
    var baseUrl = String(body.baseUrl || body.base_url || "").trim()
    var apiKey = String(body.apiKey || body.api_key || "").trim()
    if (!baseUrl) return e.json(400, { error: "base_url_required", message: "缺少外部渠道地址", fingerprint: "base_url_required" })
    if (!apiKey) return e.json(400, { error: "api_key_required", message: "缺少外部渠道密钥", fingerprint: "api_key_required" })
    if (/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(baseUrl)) {
      return e.json(400, {
        error: "seedance_protocol_unconfirmed",
        message: "贞贞的平价小屋当前没有已确认的 OpenAI 兼容接口，已停止自动尝试 /v1/images/*",
        fingerprint: "seedance_protocol_unconfirmed",
      })
    }
    var target = buildUrl(baseUrl, "/images/edits")
    if (blocked(target)) return e.json(400, { error: "invalid_url", message: "不允许访问该地址", fingerprint: "invalid_url" })

    var payload = body.body
    if (!payload || typeof payload !== "object") {
      payload = {}
      var keys = ["model", "prompt", "n", "size", "quality", "resolution", "response_format", "image", "images", "aspect_ratio", "aspectRatio"]
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i]
        if (body[k] !== undefined) payload[k] = body[k]
      }
    }
    if (!payload.response_format) payload.response_format = "url"
    if (!payload.n) payload.n = 1

    var wantMultipart = body.multipart === true || body.multipart === "true" || body.multipart === 1
    var res = null
    try {
      if (wantMultipart) {
        // 文档 edits：multipart form image/prompt/model[/size]
        var form = new FormData()
        form.append("prompt", String(payload.prompt || ""))
        form.append("model", String(payload.model || ""))
        if (payload.size) form.append("size", String(payload.size))
        if (payload.n) form.append("n", String(payload.n))
        if (payload.response_format) form.append("response_format", String(payload.response_format))
        if (payload.quality) form.append("quality", String(payload.quality))
        if (payload.resolution) form.append("resolution", String(payload.resolution))

        var imgList = []
        if (Array.isArray(payload.images)) {
          for (var ii = 0; ii < payload.images.length; ii++) imgList.push(String(payload.images[ii] || ""))
        }
        if (Array.isArray(payload.image)) {
          for (var jj = 0; jj < payload.image.length; jj++) imgList.push(String(payload.image[jj] || ""))
        } else if (payload.image) {
          imgList.push(String(payload.image))
        }
        // 去重
        var seen = {}
        var uniq = []
        for (var u = 0; u < imgList.length; u++) {
          var val = String(imgList[u] || "").trim()
          if (!val || seen[val]) continue
          seen[val] = true
          uniq.push(val)
        }
        if (!uniq.length) {
          return e.json(400, { error: "image_required", message: "图像编辑需要参考图", fingerprint: "image_required" })
        }

        var appended = 0
        for (var mi = 0; mi < uniq.length && mi < 4; mi++) {
          var src = uniq[mi]
          var fname = "image-" + mi + ".png"
          var fileObj = null
          try {
            if (src.indexOf("data:") === 0 && src.indexOf(";base64,") > 0) {
              var bytes = b64ToBytes(src)
              fileObj = $filesystem.fileFromBytes(bytes, fname)
            } else if (isHttpUrl(src)) {
              if (blocked(src)) continue
              var imgRes = $http.send({
                url: src,
                method: "GET",
                headers: { "User-Agent": "VibeX-OpenAI-Proxy/1.0" },
                timeout: 60,
              })
              var bin = null
              try { bin = imgRes && (imgRes.body || imgRes.bytes || null) } catch (_) { bin = null }
              // PocketBase $http may expose raw as string; prefer body bytes when available
              if (bin && bin.length !== undefined) {
                fileObj = $filesystem.fileFromBytes(bin, fname)
              } else if (imgRes && typeof imgRes.raw === "string" && imgRes.raw) {
                // binary as latin1-ish string is unsafe; skip if not base64 data url
                // try fileFromURL if available
                try { fileObj = $filesystem.fileFromURL(src) } catch (_) { fileObj = null }
              } else {
                try { fileObj = $filesystem.fileFromURL(src) } catch (_) { fileObj = null }
              }
            }
          } catch (_) { fileObj = null }
          if (fileObj) {
            // OpenAI edits 多图时字段名仍常用 image；部分网关允许多个 image
            form.append("image", fileObj)
            appended++
          }
        }
        if (!appended) {
          // multipart 组包失败则回退 JSON（部分网关接受 image url）
          wantMultipart = false
        } else {
          res = $http.send({
            url: target,
            method: "POST",
            headers: {
              "Authorization": "Bearer " + apiKey,
              "Accept": "application/json",
              "User-Agent": "VibeX-OpenAI-Proxy/1.0",
            },
            body: form,
            timeout: 180,
          })
        }
      }

      if (!wantMultipart) {
        res = $http.send({
          url: target,
          method: "POST",
          headers: {
            "Authorization": "Bearer " + apiKey,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "VibeX-OpenAI-Proxy/1.0",
          },
          body: JSON.stringify(payload),
          timeout: 180,
        })
      }
    } catch (sendErr) {
      var em2 = friendlyNet(sendErr)
      return e.json(502, { error: "upstream_unreachable", message: em2, fingerprint: em2.substring(0, 80) })
    }

    var status = res && res.statusCode ? res.statusCode : 0
    var parsed = resJson(res)
    var raw = resText(res)
    console.log("[openai-proxy] edits", JSON.stringify({ target: safeTarget(target), status: status, model: String(payload.model || "").substring(0, 120), multipart: wantMultipart }))
    if (status >= 200 && status < 300) {
      if (parsed && typeof parsed === "object") return e.json(status, parsed)
      return e.json(200, { ok: true, raw: String(raw || "").slice(0, 4000) })
    }
    var failMsg = friendlyUpstream(status, raw, parsed)
    if (parsed && typeof parsed === "object") {
      if (!parsed.message) parsed.message = failMsg
      if (!parsed.error) parsed.error = "upstream_error"
      if (!parsed.fingerprint) parsed.fingerprint = String(failMsg).substring(0, 80)
      return e.json(status >= 100 && status < 600 ? status : 502, parsed)
    }
    return e.json(status >= 400 && status < 600 ? status : 502, {
      error: "upstream_error",
      message: failMsg,
      fingerprint: String(failMsg).substring(0, 80),
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "openai_proxy_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

// 文档异步查询：GET /v1/images/tasks/{task_id}
routerAdd("POST", "/api/openai-proxy/images/tasks", function (e) {
  function readBody(ev) {
    var body = {}
    try { body = ev.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
      try {
        var alt = ev.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}
    return body
  }
  function resText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function resJson(res) { var raw = resText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function normalizeBase(u) {
    var s = String(u || "").trim().replace(/\/+$/, "")
    return s.replace(/\/v1$/i, "")
  }
  function blocked(urlStr) {
    var low = String(urlStr || "").toLowerCase()
    if (!(low.indexOf("https://") === 0 || low.indexOf("http://") === 0)) return true
    if (low.indexOf("localhost") >= 0 || low.indexOf("127.0.0.1") >= 0 || low.indexOf("0.0.0.0") >= 0 || low.indexOf("[::1]") >= 0) return true
    if (/:\/\/10\.\d+\.\d+\.\d+/.test(low) || /:\/\/192\.168\.\d+\.\d+/.test(low) || /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) || /:\/\/169\.254\.\d+\.\d+/.test(low)) return true
    return false
  }
  function buildUrl(baseUrl, path) {
    var base = normalizeBase(baseUrl)
    var p = String(path || "")
    if (!p) p = "/"
    if (p.charAt(0) !== "/") p = "/" + p
    if (p.indexOf("http://") === 0 || p.indexOf("https://") === 0) return p
    if (/\/v\d+$/i.test(base)) {
      if (/^\/v1(\/|$)/i.test(p)) { p = p.replace(/^\/v1/i, ""); if (!p) p = "/" }
      return base + p
    }
    if (p.indexOf("/v1/") === 0 || p === "/v1") return base + p
    return base + "/v1" + p
  }
  function friendlyNet(err) {
    var msg = String(err && err.message || err || "")
    var low = msg.toLowerCase()
    if (low.indexOf("timeout") >= 0 || low.indexOf("deadline") >= 0) return "外部渠道响应超时，请稍后重试或检查渠道地址"
    if (low.indexOf("no such host") >= 0 || low.indexOf("dns") >= 0) return "无法解析外部渠道域名，请检查 API 地址是否正确"
    if (low.indexOf("connection refused") >= 0 || low.indexOf("connect") >= 0) return "无法连接外部渠道，请检查地址与网络"
    if (low.indexOf("certificate") >= 0 || low.indexOf("tls") >= 0 || low.indexOf("x509") >= 0) return "外部渠道 HTTPS 证书异常"
    return msg || "外部渠道请求失败"
  }
  try {
    var body = readBody(e)
    var baseUrl = String(body.baseUrl || body.base_url || "").trim()
    var apiKey = String(body.apiKey || body.api_key || "").trim()
    var taskId = String(body.taskId || body.task_id || "").trim()
    if (!baseUrl) return e.json(400, { error: "base_url_required", message: "缺少外部渠道地址", fingerprint: "base_url_required" })
    if (!apiKey) return e.json(400, { error: "api_key_required", message: "缺少外部渠道密钥", fingerprint: "api_key_required" })
    if (!taskId) return e.json(400, { error: "task_id_required", message: "缺少任务 ID", fingerprint: "task_id_required" })

    // 文档：GET /v1/images/tasks/{task_id}
    var target = buildUrl(baseUrl, "/images/tasks/" + encodeURIComponent(taskId))
    if (blocked(target)) return e.json(400, { error: "invalid_url", message: "不允许访问该地址", fingerprint: "invalid_url" })

    var res = null
    try {
      res = $http.send({
        url: target,
        method: "GET",
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Accept": "application/json",
          "User-Agent": "VibeX-OpenAI-Proxy/1.0",
        },
        timeout: 45,
      })
    } catch (sendErr) {
      var em = friendlyNet(sendErr)
      return e.json(502, { error: "upstream_unreachable", message: em, fingerprint: em.substring(0, 80) })
    }
    var status = res && res.statusCode ? res.statusCode : 0
    var parsed = resJson(res)
    var raw = resText(res)
    if (parsed && typeof parsed === "object") {
      return e.json(status >= 100 && status < 600 ? status : 502, parsed)
    }
    return e.json(status >= 400 ? status : 502, {
      error: "upstream_error",
      message: raw ? String(raw).slice(0, 400) : ("上游 HTTP " + status),
      fingerprint: String(raw || status).substring(0, 80),
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "openai_proxy_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/openai-proxy/media/generate", function (e) {
  function readBody(ev) {
    var body = {}
    try { body = ev.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
      try {
        var alt = ev.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}
    return body
  }
  function resText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function resJson(res) { var raw = resText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function normalizeBase(u) {
    var s = String(u || "").trim().replace(/\/+$/, "")
    return s.replace(/\/v1$/i, "")
  }
  function blocked(urlStr) {
    var low = String(urlStr || "").toLowerCase()
    if (!(low.indexOf("https://") === 0 || low.indexOf("http://") === 0)) return true
    if (low.indexOf("localhost") >= 0 || low.indexOf("127.0.0.1") >= 0 || low.indexOf("0.0.0.0") >= 0 || low.indexOf("[::1]") >= 0) return true
    if (/:\/\/10\.\d+\.\d+\.\d+/.test(low) || /:\/\/192\.168\.\d+\.\d+/.test(low) || /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) || /:\/\/169\.254\.\d+\.\d+/.test(low)) return true
    return false
  }
  function buildUrl(baseUrl, path) {
    var base = normalizeBase(baseUrl)
    var p = String(path || "")
    if (!p) p = "/"
    if (p.charAt(0) !== "/") p = "/" + p
    if (p.indexOf("http://") === 0 || p.indexOf("https://") === 0) return p
    if (/\/v\d+$/i.test(base)) {
      if (/^\/v1(\/|$)/i.test(p)) { p = p.replace(/^\/v1/i, ""); if (!p) p = "/" }
      return base + p
    }
    if (p.indexOf("/v1/") === 0 || p === "/v1") return base + p
    return base + "/v1" + p
  }
  function friendlyNet(err) {
    var msg = String(err && err.message || err || "")
    var low = msg.toLowerCase()
    if (low.indexOf("timeout") >= 0 || low.indexOf("deadline") >= 0) return "外部渠道响应超时，请稍后重试或检查渠道地址"
    if (low.indexOf("no such host") >= 0 || low.indexOf("dns") >= 0) return "无法解析外部渠道域名，请检查 API 地址是否正确"
    if (low.indexOf("connection refused") >= 0 || low.indexOf("connect") >= 0) return "无法连接外部渠道，请检查地址与网络"
    if (low.indexOf("certificate") >= 0 || low.indexOf("tls") >= 0 || low.indexOf("x509") >= 0) return "外部渠道 HTTPS 证书异常"
    return msg || "外部渠道请求失败"
  }
  try {
    var body = readBody(e)
    var baseUrl = String(body.baseUrl || body.base_url || "").trim()
    var apiKey = String(body.apiKey || body.api_key || "").trim()
    if (!baseUrl) return e.json(400, { error: "base_url_required", message: "缺少外部渠道地址", fingerprint: "base_url_required" })
    if (!apiKey) return e.json(400, { error: "api_key_required", message: "缺少外部渠道密钥", fingerprint: "api_key_required" })
    if (/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(baseUrl)) {
      return e.json(400, {
        error: "seedance_protocol_unconfirmed",
        message: "贞贞的平价小屋当前没有已确认的 Media 兼容接口，已停止自动尝试 /v1/media/*",
        fingerprint: "seedance_protocol_unconfirmed",
      })
    }
    var target = buildUrl(baseUrl, "/media/generate")
    if (blocked(target)) return e.json(400, { error: "invalid_url", message: "不允许访问该地址", fingerprint: "invalid_url" })
    var payload = body.body
    if (!payload || typeof payload !== "object") {
      payload = { model: body.model, prompt: body.prompt }
      if (body.params && typeof body.params === "object") payload.params = body.params
    }
    var res = null
    try {
      res = $http.send({
        url: target,
        method: "POST",
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "VibeX-OpenAI-Proxy/1.0",
        },
        body: JSON.stringify(payload),
        timeout: 60,
      })
    } catch (sendErr) {
      var em = friendlyNet(sendErr)
      return e.json(502, { error: "upstream_unreachable", message: em, fingerprint: em.substring(0, 80) })
    }
    var status = res && res.statusCode ? res.statusCode : 0
    var parsed = resJson(res)
    var raw = resText(res)
    if (parsed && typeof parsed === "object") {
      return e.json(status >= 100 && status < 600 ? status : 502, parsed)
    }
    return e.json(status >= 400 ? status : 502, {
      error: "upstream_error",
      message: raw ? String(raw).slice(0, 400) : ("上游 HTTP " + status),
      fingerprint: String(raw || status).substring(0, 80),
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "openai_proxy_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/openai-proxy/media/status", function (e) {
  function readBody(ev) {
    var body = {}
    try { body = ev.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
      try {
        var alt = ev.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}
    return body
  }
  function resText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function resJson(res) { var raw = resText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function normalizeBase(u) {
    var s = String(u || "").trim().replace(/\/+$/, "")
    return s.replace(/\/v1$/i, "")
  }
  function blocked(urlStr) {
    var low = String(urlStr || "").toLowerCase()
    if (!(low.indexOf("https://") === 0 || low.indexOf("http://") === 0)) return true
    if (low.indexOf("localhost") >= 0 || low.indexOf("127.0.0.1") >= 0 || low.indexOf("0.0.0.0") >= 0 || low.indexOf("[::1]") >= 0) return true
    if (/:\/\/10\.\d+\.\d+\.\d+/.test(low) || /:\/\/192\.168\.\d+\.\d+/.test(low) || /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) || /:\/\/169\.254\.\d+\.\d+/.test(low)) return true
    return false
  }
  function buildUrl(baseUrl, path) {
    var base = normalizeBase(baseUrl)
    var p = String(path || "")
    if (!p) p = "/"
    if (p.charAt(0) !== "/") p = "/" + p
    if (p.indexOf("http://") === 0 || p.indexOf("https://") === 0) return p
    if (/\/v\d+$/i.test(base)) {
      if (/^\/v1(\/|$)/i.test(p)) { p = p.replace(/^\/v1/i, ""); if (!p) p = "/" }
      return base + p
    }
    if (p.indexOf("/v1/") === 0 || p === "/v1") return base + p
    return base + "/v1" + p
  }
  function friendlyNet(err) {
    var msg = String(err && err.message || err || "")
    var low = msg.toLowerCase()
    if (low.indexOf("timeout") >= 0 || low.indexOf("deadline") >= 0) return "外部渠道响应超时，请稍后重试或检查渠道地址"
    if (low.indexOf("no such host") >= 0 || low.indexOf("dns") >= 0) return "无法解析外部渠道域名，请检查 API 地址是否正确"
    if (low.indexOf("connection refused") >= 0 || low.indexOf("connect") >= 0) return "无法连接外部渠道，请检查地址与网络"
    if (low.indexOf("certificate") >= 0 || low.indexOf("tls") >= 0 || low.indexOf("x509") >= 0) return "外部渠道 HTTPS 证书异常"
    return msg || "外部渠道请求失败"
  }
  try {
    var body = readBody(e)
    var baseUrl = String(body.baseUrl || body.base_url || "").trim()
    var apiKey = String(body.apiKey || body.api_key || "").trim()
    var taskId = String(body.taskId || body.task_id || "").trim()
    if (!baseUrl) return e.json(400, { error: "base_url_required", message: "缺少外部渠道地址", fingerprint: "base_url_required" })
    if (!apiKey) return e.json(400, { error: "api_key_required", message: "缺少外部渠道密钥", fingerprint: "api_key_required" })
    if (!taskId) return e.json(400, { error: "task_id_required", message: "缺少任务 ID", fingerprint: "task_id_required" })
    var target = buildUrl(baseUrl, "/media/status?task_id=" + encodeURIComponent(taskId))
    if (blocked(target)) return e.json(400, { error: "invalid_url", message: "不允许访问该地址", fingerprint: "invalid_url" })
    var res = null
    try {
      res = $http.send({
        url: target,
        method: "GET",
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Accept": "application/json",
          "User-Agent": "VibeX-OpenAI-Proxy/1.0",
        },
        timeout: 45,
      })
    } catch (sendErr) {
      var em = friendlyNet(sendErr)
      return e.json(502, { error: "upstream_unreachable", message: em, fingerprint: em.substring(0, 80) })
    }
    var status = res && res.statusCode ? res.statusCode : 0
    var parsed = resJson(res)
    var raw = resText(res)
    if (parsed && typeof parsed === "object") {
      return e.json(status >= 100 && status < 600 ? status : 502, parsed)
    }
    return e.json(status >= 400 ? status : 502, {
      error: "upstream_error",
      message: raw ? String(raw).slice(0, 400) : ("上游 HTTP " + status),
      fingerprint: String(raw || status).substring(0, 80),
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "openai_proxy_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

// 贞贞图片协议：上传、生成、任务查询均与 OpenAI 兼容协议分开。
routerAdd("POST", "/api/openai-proxy/seedance/files/upload", function (e) {
  function readBody() { try { return e.requestInfo().body || {} } catch (_) { return {} } }
  function b64ToBytes(value) {
    var s = String(value || "").replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "")
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    var out = []
    for (var i = 0; i < s.length; i += 4) {
      var a = chars.indexOf(s.charAt(i)), b = chars.indexOf(s.charAt(i + 1))
      var c = chars.indexOf(s.charAt(i + 2)), d = chars.indexOf(s.charAt(i + 3))
      if (a < 0 || b < 0) break
      out.push((a << 2) | (b >> 4))
      if (c >= 0) out.push(((b & 15) << 4) | (c >> 2))
      if (d >= 0) out.push(((c & 3) << 6) | d)
    }
    return out
  }
  function json(res) { try { return JSON.parse(String(res && res.raw || "")) } catch (_) { return null } }
  try {
    var body = readBody()
    var base = String(body.baseUrl || "").trim().replace(/\/+$/, "")
    var key = String(body.apiKey || "").trim()
    if (!/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(base)) return e.json(400, { error: "invalid_seedance_base_url", message: "贞贞渠道地址不正确" })
    var dataUrl = String(body.dataUrl || "")
    if (!dataUrl) return e.json(400, { error: "file_required", message: "缺少图片文件" })
    var filename = String(body.filename || "image.png").replace(/[^a-zA-Z0-9._-]/g, "_")
    var form = new FormData()
    form.append("file", $filesystem.fileFromBytes(b64ToBytes(dataUrl), filename))
    var res = $http.send({
      url: base + "/v1/files/upload",
      method: "POST",
      headers: { "Authorization": "Bearer " + key, "Accept": "application/json", "User-Agent": "VibeX-Seedance-Proxy/1.0" },
      body: form,
      timeout: 300,
    })
    var status = res && res.statusCode ? res.statusCode : 0
    var parsed = json(res)
    return e.json(status >= 100 && status < 600 ? status : 502, parsed || { error: "upstream_error", message: String(res && res.raw || "上传失败") })
  } catch (err) {
    return e.json(502, { error: "seedance_upload_failed", message: String(err && err.message || err) })
  }
})

routerAdd("POST", "/api/openai-proxy/seedance/image/generations", function (e) {
  function readBody() { try { return e.requestInfo().body || {} } catch (_) { return {} } }
  function json(res) { try { return JSON.parse(String(res && res.raw || "")) } catch (_) { return null } }
  try {
    var body = readBody()
    var base = String(body.baseUrl || "").trim().replace(/\/+$/, "")
    var key = String(body.apiKey || "").trim()
    if (!/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(base)) return e.json(400, { error: "invalid_seedance_base_url", message: "贞贞渠道地址不正确" })
    var res = $http.send({
      url: base + "/v1/image/generations",
      method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "VibeX-Seedance-Proxy/1.0" },
      body: JSON.stringify(body.body || {}),
      timeout: 300,
    })
    var status = res && res.statusCode ? res.statusCode : 0
    return e.json(status >= 100 && status < 600 ? status : 502, json(res) || { error: "upstream_error", message: String(res && res.raw || "生成失败") })
  } catch (err) {
    return e.json(502, { error: "seedance_generation_failed", message: String(err && err.message || err) })
  }
})

routerAdd("POST", "/api/openai-proxy/seedance/image/generations/status", function (e) {
  function readBody() { try { return e.requestInfo().body || {} } catch (_) { return {} } }
  function json(res) { try { return JSON.parse(String(res && res.raw || "")) } catch (_) { return null } }
  try {
    var body = readBody()
    var base = String(body.baseUrl || "").trim().replace(/\/+$/, "")
    var key = String(body.apiKey || "").trim()
    var taskId = encodeURIComponent(String(body.taskId || "").trim())
    if (!/^https?:\/\/api\.seedance\.nz(?::\d+)?(?:\/|$)/i.test(base)) return e.json(400, { error: "invalid_seedance_base_url", message: "贞贞渠道地址不正确" })
    if (!taskId) return e.json(400, { error: "task_id_required", message: "缺少任务 ID" })
    var res = $http.send({
      url: base + "/v1/image/generations/" + taskId,
      method: "GET",
      headers: { "Authorization": "Bearer " + key, "Accept": "application/json", "User-Agent": "VibeX-Seedance-Proxy/1.0" },
      timeout: 60,
    })
    var status = res && res.statusCode ? res.statusCode : 0
    return e.json(status >= 100 && status < 600 ? status : 502, json(res) || { error: "upstream_error", message: String(res && res.raw || "查询失败") })
  } catch (err) {
    return e.json(502, { error: "seedance_status_failed", message: String(err && err.message || err) })
  }
})
