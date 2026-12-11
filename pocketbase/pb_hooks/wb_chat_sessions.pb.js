/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/wb_chat_sessions.pb.js — 业务 collection + REST CRUD 路由 (self-contained)
//
// 由 mcp__rh-pb-hooks__install_business_collection 装. 不要直接 Read+Write 这个文件.
// 业务字段: rh_user_id:text, client_id:text, title:text, model_short:text, pinned:bool, pinned_at:number, created_at_ms:number, updated_at_ms:number, messages_json:json
// 路由: list,get,create,update,delete
// list filter 字段: rh_user_id,client_id
// list 默认排序: -updated_at_ms

onBootstrap(function (e) {
  e.next()
  try {
    var existing = null
    try { existing = $app.findCollectionByNameOrId("wb_chat_sessions") } catch (_) { existing = null }
    if (existing) {
      var changed = false
      function hasField(name) {
        try { return !!existing.fields.getByName(name) } catch (_) {}
        try {
          for (var i = 0; i < existing.fields.length; i++) {
            if (String(existing.fields[i].name) === String(name)) return true
          }
        } catch (_) {}
        return false
      }
      function addField(def) {
        if (hasField(def.name)) return
        try { existing.fields.add(new Field(def)); changed = true } catch (_) {}
      }
      addField({ name: 'rh_user_id', type: 'text', required: true, max: 80 })
      addField({ name: 'client_id', type: 'text', required: true, max: 120 })
      addField({ name: 'title', type: 'text', max: 300 })
      addField({ name: 'model_short', type: 'text', max: 80 })
      addField({ name: 'pinned', type: 'bool' })
      addField({ name: 'pinned_at', type: 'number' })
      addField({ name: 'created_at_ms', type: 'number' })
      addField({ name: 'updated_at_ms', type: 'number' })
      addField({ name: 'messages_json', type: 'json' })
      addField({ name: "created", type: "autodate", onCreate: true })
      addField({ name: "updated", type: "autodate", onCreate: true, onUpdate: true })
      if (changed) {
        $app.save(existing)
        try { $app.logger().info("wb_chat_sessions collection upgraded") } catch (_) {}
      }
    } else {
      var col = new Collection({
        type: "base",
        name: "wb_chat_sessions",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: 'rh_user_id', type: 'text', required: true, max: 80 },
          { name: 'client_id', type: 'text', required: true, max: 120 },
          { name: 'title', type: 'text', max: 300 },
          { name: 'model_short', type: 'text', max: 80 },
          { name: 'pinned', type: 'bool' },
          { name: 'pinned_at', type: 'number' },
          { name: 'created_at_ms', type: 'number' },
          { name: 'updated_at_ms', type: 'number' },
          { name: 'messages_json', type: 'json' },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
      })
      $app.save(col)
      try { $app.logger().info("wb_chat_sessions collection created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("wb_chat_sessions bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})

// GET /api/wb_chat_sessions?page=1&perPage=50&sort=-created&rh_user_id=...&client_id=...
routerAdd("GET", "/api/wb_chat_sessions", function (e) {
  function ensureCollLocal() {
    try { return $app.findCollectionByNameOrId("wb_chat_sessions") } catch (_) {}
    var col = new Collection({
      type: "base",
      name: "wb_chat_sessions",
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      fields: [
          { name: 'rh_user_id', type: 'text', required: true, max: 80 },
          { name: 'client_id', type: 'text', required: true, max: 120 },
          { name: 'title', type: 'text', max: 300 },
          { name: 'model_short', type: 'text', max: 80 },
          { name: 'pinned', type: 'bool' },
          { name: 'pinned_at', type: 'number' },
          { name: 'created_at_ms', type: 'number' },
          { name: 'updated_at_ms', type: 'number' },
          { name: 'messages_json', type: 'json' },
        { name: "created", type: "autodate", onCreate: true },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
    })
    $app.save(col)
    return $app.findCollectionByNameOrId("wb_chat_sessions")
  }
  try {
    ensureCollLocal()
    var info = e.requestInfo()
    var query = info.query || {}
    var page = parseInt(String(query.page || "1"), 10) || 1
    var perPage = parseInt(String(query.perPage || "50"), 10) || 50
    if (perPage > 200) perPage = 200
    var sort = String(query.sort || "-updated_at_ms")
    var filterParts = []
    var params = {}
    if (query.rh_user_id !== undefined && query.rh_user_id !== "") {
      filterParts.push("rh_user_id = {:rh_user_id}")
      params.rh_user_id = String(query.rh_user_id)
    }
    if (query.client_id !== undefined && query.client_id !== "") {
      filterParts.push("client_id = {:client_id}")
      params.client_id = String(query.client_id)
    }
    var filter = filterParts.length > 0 ? filterParts.join(" && ") : ""
    var records = filter
      ? $app.findRecordsByFilter("wb_chat_sessions", filter, sort, perPage, (page - 1) * perPage, params)
      : $app.findRecordsByFilter("wb_chat_sessions", "", sort, perPage, (page - 1) * perPage)
    var items = []
    for (var i = 0; i < records.length; i++) {
      items.push(records[i].publicExport())
    }
    return e.json(200, { items: items, page: page, perPage: perPage, totalItems: items.length })
  } catch (err) {
    var msg = String(err && err.message || err)
    try { $app.logger().error("wb_chat_sessions list: " + msg) } catch (_) {}
    return e.json(500, { error: "list_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// GET /api/wb_chat_sessions/{id}
routerAdd("GET", "/api/wb_chat_sessions/{id}", function (e) {
  try {
    var id = e.request.pathValue("id")
    if (!id) return e.json(400, { error: "id_required" })
    var rec = null
    try { rec = $app.findRecordById("wb_chat_sessions", id) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    return e.json(200, rec.publicExport())
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "get_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// POST /api/wb_chat_sessions  body 字段: rh_user_id, client_id, title, model_short, pinned, pinned_at, created_at_ms, updated_at_ms, messages_json
routerAdd("POST", "/api/wb_chat_sessions", function (e) {
  function ensureCollLocal() {
    try { return $app.findCollectionByNameOrId("wb_chat_sessions") } catch (_) {}
    var col = new Collection({
      type: "base",
      name: "wb_chat_sessions",
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      fields: [
          { name: 'rh_user_id', type: 'text', required: true, max: 80 },
          { name: 'client_id', type: 'text', required: true, max: 120 },
          { name: 'title', type: 'text', max: 300 },
          { name: 'model_short', type: 'text', max: 80 },
          { name: 'pinned', type: 'bool' },
          { name: 'pinned_at', type: 'number' },
          { name: 'created_at_ms', type: 'number' },
          { name: 'updated_at_ms', type: 'number' },
          { name: 'messages_json', type: 'json' },
        { name: "created", type: "autodate", onCreate: true },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
    })
    $app.save(col)
    return $app.findCollectionByNameOrId("wb_chat_sessions")
  }
  try {
    var coll = ensureCollLocal()
    var body = e.requestInfo().body || {}
    var rec = new Record(coll)
    rec.set("rh_user_id", body.rh_user_id === undefined || body.rh_user_id === null ? "" : String(body.rh_user_id))
    rec.set("client_id", body.client_id === undefined || body.client_id === null ? "" : String(body.client_id))
    rec.set("title", body.title === undefined || body.title === null ? "" : String(body.title))
    rec.set("model_short", body.model_short === undefined || body.model_short === null ? "" : String(body.model_short))
    rec.set("pinned", !!body.pinned)
    rec.set("pinned_at", (body.pinned_at === undefined || body.pinned_at === null) ? 0 : Number(body.pinned_at))
    rec.set("created_at_ms", (body.created_at_ms === undefined || body.created_at_ms === null) ? 0 : Number(body.created_at_ms))
    rec.set("updated_at_ms", (body.updated_at_ms === undefined || body.updated_at_ms === null) ? 0 : Number(body.updated_at_ms))
    rec.set("messages_json", body.messages_json)
    $app.save(rec)
    return e.json(200, rec.publicExport())
  } catch (err) {
    var msg = String(err && err.message || err)
    try { $app.logger().error("wb_chat_sessions create: " + msg) } catch (_) {}
    return e.json(500, { error: "create_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// PATCH /api/wb_chat_sessions/{id}  body 字段同 POST, 只更新 body 里出现的字段
routerAdd("PATCH", "/api/wb_chat_sessions/{id}", function (e) {
  try {
    var id = e.request.pathValue("id")
    if (!id) return e.json(400, { error: "id_required" })
    var rec = null
    try { rec = $app.findRecordById("wb_chat_sessions", id) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    var body = e.requestInfo().body || {}
    if ("rh_user_id" in body) rec.set("rh_user_id", body.rh_user_id === undefined || body.rh_user_id === null ? "" : String(body.rh_user_id))
    if ("client_id" in body) rec.set("client_id", body.client_id === undefined || body.client_id === null ? "" : String(body.client_id))
    if ("title" in body) rec.set("title", body.title === undefined || body.title === null ? "" : String(body.title))
    if ("model_short" in body) rec.set("model_short", body.model_short === undefined || body.model_short === null ? "" : String(body.model_short))
    if ("pinned" in body) rec.set("pinned", !!body.pinned)
    if ("pinned_at" in body) rec.set("pinned_at", (body.pinned_at === undefined || body.pinned_at === null) ? 0 : Number(body.pinned_at))
    if ("created_at_ms" in body) rec.set("created_at_ms", (body.created_at_ms === undefined || body.created_at_ms === null) ? 0 : Number(body.created_at_ms))
    if ("updated_at_ms" in body) rec.set("updated_at_ms", (body.updated_at_ms === undefined || body.updated_at_ms === null) ? 0 : Number(body.updated_at_ms))
    if ("messages_json" in body) rec.set("messages_json", body.messages_json)
    $app.save(rec)
    return e.json(200, rec.publicExport())
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "update_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// DELETE /api/wb_chat_sessions/{id}
routerAdd("DELETE", "/api/wb_chat_sessions/{id}", function (e) {
  try {
    var id = e.request.pathValue("id")
    if (!id) return e.json(400, { error: "id_required" })
    var rec = null
    try { rec = $app.findRecordById("wb_chat_sessions", id) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    $app.delete(rec)
    return e.json(200, { ok: true })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "delete_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
