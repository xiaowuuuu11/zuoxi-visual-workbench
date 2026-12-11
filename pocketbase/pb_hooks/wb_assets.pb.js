/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/wb_assets.pb.js — 业务 collection + REST CRUD 路由 (self-contained)
//
// 由 mcp__rh-pb-hooks__install_business_collection 装. 不要直接 Read+Write 这个文件.
// 业务字段: rh_user_id:text, client_id:text, job_id:text, tool_key:text, kind:text, category:text, tags_json:json, name:text, image_url:text, prompt:text, scalars_json:json, params_json:json, favorite:bool, rating:number, width:number, height:number, created_at_ms:number
// 路由: list,get,create,update,delete
// list filter 字段: rh_user_id,kind,job_id,client_id
// list 默认排序: -created_at_ms

onBootstrap(function (e) {
  e.next()
  try {
    var existing = null
    try { existing = $app.findCollectionByNameOrId("wb_assets") } catch (_) { existing = null }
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
      addField({ name: 'job_id', type: 'text', max: 120 })
      addField({ name: 'tool_key', type: 'text', max: 80 })
      addField({ name: 'kind', type: 'text', required: true, max: 40 })
      addField({ name: 'category', type: 'text', max: 40 })
      addField({ name: 'tags_json', type: 'json' })
      addField({ name: 'name', type: 'text', max: 300 })
      addField({ name: 'image_url', type: 'text', max: 2000 })
      addField({ name: 'prompt', type: 'text', max: 8000 })
      addField({ name: 'scalars_json', type: 'json' })
      addField({ name: 'params_json', type: 'json' })
      addField({ name: 'favorite', type: 'bool' })
      addField({ name: 'rating', type: 'number' })
      addField({ name: 'width', type: 'number' })
      addField({ name: 'height', type: 'number' })
      addField({ name: 'created_at_ms', type: 'number' })
      addField({ name: "created", type: "autodate", onCreate: true })
      addField({ name: "updated", type: "autodate", onCreate: true, onUpdate: true })
      if (changed) {
        $app.save(existing)
        try { $app.logger().info("wb_assets collection upgraded") } catch (_) {}
      }
    } else {
      var col = new Collection({
        type: "base",
        name: "wb_assets",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: 'rh_user_id', type: 'text', required: true, max: 80 },
          { name: 'client_id', type: 'text', required: true, max: 120 },
          { name: 'job_id', type: 'text', max: 120 },
          { name: 'tool_key', type: 'text', max: 80 },
          { name: 'kind', type: 'text', required: true, max: 40 },
          { name: 'category', type: 'text', max: 40 },
          { name: 'tags_json', type: 'json' },
          { name: 'name', type: 'text', max: 300 },
          { name: 'image_url', type: 'text', max: 2000 },
          { name: 'prompt', type: 'text', max: 8000 },
          { name: 'scalars_json', type: 'json' },
          { name: 'params_json', type: 'json' },
          { name: 'favorite', type: 'bool' },
          { name: 'rating', type: 'number' },
          { name: 'width', type: 'number' },
          { name: 'height', type: 'number' },
          { name: 'created_at_ms', type: 'number' },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        ],
      })
      $app.save(col)
      try { $app.logger().info("wb_assets collection created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("wb_assets bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})

// GET /api/wb_assets?page=1&perPage=50&sort=-created&rh_user_id=...&kind=...&job_id=...&client_id=...
routerAdd("GET", "/api/wb_assets", function (e) {
  function ensureCollLocal() {
    try { return $app.findCollectionByNameOrId("wb_assets") } catch (_) {}
    var col = new Collection({
      type: "base",
      name: "wb_assets",
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      fields: [
          { name: 'rh_user_id', type: 'text', required: true, max: 80 },
          { name: 'client_id', type: 'text', required: true, max: 120 },
          { name: 'job_id', type: 'text', max: 120 },
          { name: 'tool_key', type: 'text', max: 80 },
          { name: 'kind', type: 'text', required: true, max: 40 },
          { name: 'category', type: 'text', max: 40 },
          { name: 'tags_json', type: 'json' },
          { name: 'name', type: 'text', max: 300 },
          { name: 'image_url', type: 'text', max: 2000 },
          { name: 'prompt', type: 'text', max: 8000 },
          { name: 'scalars_json', type: 'json' },
          { name: 'params_json', type: 'json' },
          { name: 'favorite', type: 'bool' },
          { name: 'rating', type: 'number' },
          { name: 'width', type: 'number' },
          { name: 'height', type: 'number' },
          { name: 'created_at_ms', type: 'number' },
        { name: "created", type: "autodate", onCreate: true },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
    })
    $app.save(col)
    return $app.findCollectionByNameOrId("wb_assets")
  }
  try {
    ensureCollLocal()
    var info = e.requestInfo()
    var query = info.query || {}
    var page = parseInt(String(query.page || "1"), 10) || 1
    var perPage = parseInt(String(query.perPage || "50"), 10) || 50
    if (perPage > 200) perPage = 200
    var sort = String(query.sort || "-created_at_ms")
    var filterParts = []
    var params = {}
    if (query.rh_user_id !== undefined && query.rh_user_id !== "") {
      filterParts.push("rh_user_id = {:rh_user_id}")
      params.rh_user_id = String(query.rh_user_id)
    }
    if (query.kind !== undefined && query.kind !== "") {
      filterParts.push("kind = {:kind}")
      params.kind = String(query.kind)
    }
    if (query.job_id !== undefined && query.job_id !== "") {
      filterParts.push("job_id = {:job_id}")
      params.job_id = String(query.job_id)
    }
    if (query.client_id !== undefined && query.client_id !== "") {
      filterParts.push("client_id = {:client_id}")
      params.client_id = String(query.client_id)
    }
    var filter = filterParts.length > 0 ? filterParts.join(" && ") : ""
    var records = filter
      ? $app.findRecordsByFilter("wb_assets", filter, sort, perPage, (page - 1) * perPage, params)
      : $app.findRecordsByFilter("wb_assets", "", sort, perPage, (page - 1) * perPage)
    var items = []
    for (var i = 0; i < records.length; i++) {
      items.push(records[i].publicExport())
    }
    return e.json(200, { items: items, page: page, perPage: perPage, totalItems: items.length })
  } catch (err) {
    var msg = String(err && err.message || err)
    try { $app.logger().error("wb_assets list: " + msg) } catch (_) {}
    return e.json(500, { error: "list_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// GET /api/wb_assets/{id}
routerAdd("GET", "/api/wb_assets/{id}", function (e) {
  try {
    var id = e.request.pathValue("id")
    if (!id) return e.json(400, { error: "id_required" })
    var rec = null
    try { rec = $app.findRecordById("wb_assets", id) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    return e.json(200, rec.publicExport())
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "get_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// POST /api/wb_assets  body 字段: rh_user_id, client_id, job_id, tool_key, kind, category, tags_json, name, image_url, prompt, scalars_json, params_json, favorite, rating, width, height, created_at_ms
routerAdd("POST", "/api/wb_assets", function (e) {
  function ensureCollLocal() {
    try { return $app.findCollectionByNameOrId("wb_assets") } catch (_) {}
    var col = new Collection({
      type: "base",
      name: "wb_assets",
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      fields: [
          { name: 'rh_user_id', type: 'text', required: true, max: 80 },
          { name: 'client_id', type: 'text', required: true, max: 120 },
          { name: 'job_id', type: 'text', max: 120 },
          { name: 'tool_key', type: 'text', max: 80 },
          { name: 'kind', type: 'text', required: true, max: 40 },
          { name: 'category', type: 'text', max: 40 },
          { name: 'tags_json', type: 'json' },
          { name: 'name', type: 'text', max: 300 },
          { name: 'image_url', type: 'text', max: 2000 },
          { name: 'prompt', type: 'text', max: 8000 },
          { name: 'scalars_json', type: 'json' },
          { name: 'params_json', type: 'json' },
          { name: 'favorite', type: 'bool' },
          { name: 'rating', type: 'number' },
          { name: 'width', type: 'number' },
          { name: 'height', type: 'number' },
          { name: 'created_at_ms', type: 'number' },
        { name: "created", type: "autodate", onCreate: true },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      ],
    })
    $app.save(col)
    return $app.findCollectionByNameOrId("wb_assets")
  }
  try {
    var coll = ensureCollLocal()
    var body = e.requestInfo().body || {}
    var rec = new Record(coll)
    rec.set("rh_user_id", body.rh_user_id === undefined || body.rh_user_id === null ? "" : String(body.rh_user_id))
    rec.set("client_id", body.client_id === undefined || body.client_id === null ? "" : String(body.client_id))
    rec.set("job_id", body.job_id === undefined || body.job_id === null ? "" : String(body.job_id))
    rec.set("tool_key", body.tool_key === undefined || body.tool_key === null ? "" : String(body.tool_key))
    rec.set("kind", body.kind === undefined || body.kind === null ? "" : String(body.kind))
    rec.set("category", body.category === undefined || body.category === null ? "" : String(body.category))
    rec.set("tags_json", body.tags_json)
    rec.set("name", body.name === undefined || body.name === null ? "" : String(body.name))
    rec.set("image_url", body.image_url === undefined || body.image_url === null ? "" : String(body.image_url))
    rec.set("prompt", body.prompt === undefined || body.prompt === null ? "" : String(body.prompt))
    rec.set("scalars_json", body.scalars_json)
    rec.set("params_json", body.params_json)
    rec.set("favorite", !!body.favorite)
    rec.set("rating", (body.rating === undefined || body.rating === null) ? 0 : Number(body.rating))
    rec.set("width", (body.width === undefined || body.width === null) ? 0 : Number(body.width))
    rec.set("height", (body.height === undefined || body.height === null) ? 0 : Number(body.height))
    rec.set("created_at_ms", (body.created_at_ms === undefined || body.created_at_ms === null) ? 0 : Number(body.created_at_ms))
    $app.save(rec)
    return e.json(200, rec.publicExport())
  } catch (err) {
    var msg = String(err && err.message || err)
    try { $app.logger().error("wb_assets create: " + msg) } catch (_) {}
    return e.json(500, { error: "create_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// PATCH /api/wb_assets/{id}  body 字段同 POST, 只更新 body 里出现的字段
routerAdd("PATCH", "/api/wb_assets/{id}", function (e) {
  try {
    var id = e.request.pathValue("id")
    if (!id) return e.json(400, { error: "id_required" })
    var rec = null
    try { rec = $app.findRecordById("wb_assets", id) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    var body = e.requestInfo().body || {}
    if ("rh_user_id" in body) rec.set("rh_user_id", body.rh_user_id === undefined || body.rh_user_id === null ? "" : String(body.rh_user_id))
    if ("client_id" in body) rec.set("client_id", body.client_id === undefined || body.client_id === null ? "" : String(body.client_id))
    if ("job_id" in body) rec.set("job_id", body.job_id === undefined || body.job_id === null ? "" : String(body.job_id))
    if ("tool_key" in body) rec.set("tool_key", body.tool_key === undefined || body.tool_key === null ? "" : String(body.tool_key))
    if ("kind" in body) rec.set("kind", body.kind === undefined || body.kind === null ? "" : String(body.kind))
    if ("category" in body) rec.set("category", body.category === undefined || body.category === null ? "" : String(body.category))
    if ("tags_json" in body) rec.set("tags_json", body.tags_json)
    if ("name" in body) rec.set("name", body.name === undefined || body.name === null ? "" : String(body.name))
    if ("image_url" in body) rec.set("image_url", body.image_url === undefined || body.image_url === null ? "" : String(body.image_url))
    if ("prompt" in body) rec.set("prompt", body.prompt === undefined || body.prompt === null ? "" : String(body.prompt))
    if ("scalars_json" in body) rec.set("scalars_json", body.scalars_json)
    if ("params_json" in body) rec.set("params_json", body.params_json)
    if ("favorite" in body) rec.set("favorite", !!body.favorite)
    if ("rating" in body) rec.set("rating", (body.rating === undefined || body.rating === null) ? 0 : Number(body.rating))
    if ("width" in body) rec.set("width", (body.width === undefined || body.width === null) ? 0 : Number(body.width))
    if ("height" in body) rec.set("height", (body.height === undefined || body.height === null) ? 0 : Number(body.height))
    if ("created_at_ms" in body) rec.set("created_at_ms", (body.created_at_ms === undefined || body.created_at_ms === null) ? 0 : Number(body.created_at_ms))
    $app.save(rec)
    return e.json(200, rec.publicExport())
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "update_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
// DELETE /api/wb_assets/{id}
routerAdd("DELETE", "/api/wb_assets/{id}", function (e) {
  try {
    var id = e.request.pathValue("id")
    if (!id) return e.json(400, { error: "id_required" })
    var rec = null
    try { rec = $app.findRecordById("wb_assets", id) } catch (_) { rec = null }
    if (!rec) return e.json(404, { error: "not_found" })
    $app.delete(rec)
    return e.json(200, { ok: true })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "delete_failed", message: msg, fingerprint: msg.substring(0, 80) })
  }
})
