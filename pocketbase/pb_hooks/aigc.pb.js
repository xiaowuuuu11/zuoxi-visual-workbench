/// <reference path="../pb_data/types.d.ts" />
// pb_hooks/aigc.pb.js — RunningHub AIGC 标准模型中转 (self-contained, 单路由 + allowlist)
//
// 路由约定:
//   GET  /api/aigc/models
//   POST /api/aigc/upload                         multipart file -> RH download_url
//   POST /api/aigc/submit                         body.model=<rh-model-short>
//   POST /api/aigc/jobs/{jobId}/poll
//   POST /api/aigc/history                         body.model 可选
//   POST /api/aigc/history/{jobId}/update
//   POST /api/aigc/history/{jobId}/delete
//
// ⚠️ 这个文件由 mcp__rh-pb-hooks__install_aigc_template / install_aigc_routes 装到目标路径。
//    加模型只更新 ALLOWED_MODELS, 不新增 per-model routerAdd。
//
// 业务字段 (book_id / order_id 等) 必须新建独立 collection 用 task_id 外键关联,
// **禁止**往 aigc_tasks 加业务字段 (会逼模型绕开 MCP 自己 Write).
//
// 字段名注意:
//   - PB 不允许字段名叫 model (跟 PB Record 内置属性冲突) → 表字段用 model_name。
//   - 前端传 body.model, 后端用 ALLOWED_MODELS[model] 校验并读取 endpoint/payload 契约。

// Published and dev containers inject the current app id. Keep the rendered
// literal only as a local-export fallback so Remix copies follow their runtime.
var VIBEX_APP_ID = $os.getenv("VIBEX_APP_ID") || "app-90eebd229c094879877cff83d73a2b91"
var ALLOWED_MODELS = {"gpt-image-2-image-to-image-official-stable":{"endpoint":"rhart-image-g-2-official/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]","max_size":10}]},"gpt-image-2":{"endpoint":"rhart-image-g-2-official/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana2":{"endpoint":"rhart-image-n-g31-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"]}],"media_params":[]},"nano-banana2-gemini31flash-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"gpt-image-2-0-text-to-image-channel-low-price":{"endpoint":"rhart-image-g-2/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[]},"gpt-image-2-0-edit-channel-low-price":{"endpoint":"rhart-image-g-2/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"nano-banana-pro":{"endpoint":"rhart-image-n-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","3:2","2:3","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana-pro-edit-channel-low-price":{"endpoint":"rhart-image-n-pro/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana-text-to-image-channel-low-price":{"endpoint":"rhart-image-v1/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"3:4"}],"media_params":[]},"nano-banana-edit-channel-low-price":{"endpoint":"rhart-image-v1/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["empty","auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":5,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana2-gemini31flash-lite-text-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[]},"nano-banana2-gemini31flash-lite-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"grok-image-text-to-image-channel-low-price":{"endpoint":"rhart-image-g/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[]},"grok-image-image-to-image-channel-low-price":{"endpoint":"rhart-image-g/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"seedream-v4-5-text-to-image":{"endpoint":"seedream-v4.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[]},"seedream-v4-5-image-to-image":{"endpoint":"seedream-v4.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5.5-text-to-image":{"endpoint":"seedream-v5.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-flash-text-to-image":{"endpoint":"seedream-v5-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-pro-text-to-image":{"endpoint":"seedream-v5-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5.5-image-to-image":{"endpoint":"seedream-v5.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-flash-image-to-image":{"endpoint":"seedream-v5-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-pro-image-to-image":{"endpoint":"seedream-v5-pro/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"midjourney-text-to-image-v8-2-preview":{"endpoint":"youchuan/text-to-image-v82","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"chaos","required":false,"type":"number","default":0,"min":0,"max":100},{"name":"quality","required":false,"type":"string","enum":["1","4"],"default":"1"},{"name":"stylize","required":false,"type":"number","default":0,"min":0,"max":1000},{"name":"raw","required":false,"type":"bool","default":false},{"name":"iw","required":false,"type":"number","default":1,"min":0,"max":3},{"name":"sw","required":false,"type":"number","default":100,"min":0,"max":1000},{"name":"sv","required":false,"type":"number","default":6,"min":6,"max":6},{"name":"hd","required":true,"type":"bool","default":false}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20},{"name":"sref","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20}]},"qwen-image-3-0-pro-text-to-image":{"endpoint":"alibaba/qwen-image-3.0-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":false},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"size","required":false,"type":"string","default":"1024*1024","enum":["1024*1024","1536*1536","768*1152","1024*1536","1152*768","1536*1024","960*1280","1080*1440","1280*960","1440*1080","720*1280","1080*1920","1280*720","1920*1080","1344*576","2048*872"]},{"name":"aspectRatio","required":false,"type":"string","default":"1:1","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"qwen-image-3-0-pro-image-edit":{"endpoint":"alibaba/qwen-image-3.0-pro/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":false},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"size","required":false,"type":"string","default":"1024*1024","enum":["1024*1024","1536*1536","768*1152","1024*1536","1152*768","1536*1024","960*1280","1080*1440","1280*960","1440*1080","720*1280","1080*1920","1280*720","1920*1080","1344*576","2048*872"]},{"name":"aspectRatio","required":false,"type":"string","default":"1:1","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"BMP\",\"TIFF\",\"WEBP\",\"GIF\"]","max_size":10}]},"qwen-image-3-0-text-to-image":{"endpoint":"alibaba/qwen-image-3.0/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":false},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"size","required":false,"type":"string","default":"1024*1024","enum":["1024*1024","1536*1536","768*1152","1024*1536","1152*768","1536*1024","960*1280","1080*1440","1280*960","1440*1080","720*1280","1080*1920","1280*720","1920*1080","1344*576","2048*872"]},{"name":"aspectRatio","required":false,"type":"string","default":"1:1","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"qwen-image-3-0-image-edit":{"endpoint":"alibaba/qwen-image-3.0/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":false},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"seed","required":false,"type":"number","default":0,"min":0,"max":2147483647},{"name":"size","required":false,"type":"string","default":"1024*1024","enum":["1024*1024","1536*1536","768*1152","1024*1536","1152*768","1536*1024","960*1280","1080*1440","1280*960","1440*1080","720*1280","1080*1920","1280*720","1920*1080","1344*576","2048*872"]},{"name":"aspectRatio","required":false,"type":"string","default":"1:1","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\",\"BMP\"]","max_size":10}]}}

onBootstrap(function (e) {
  e.next()
  try {
    var existing = null
    try { existing = $app.findCollectionByNameOrId("aigc_tasks") } catch (_) { existing = null }
    if (existing) {
      try {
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
        addField({ name: "rating", type: "number", min: 0, max: 5 })
        addField({ name: "favorite", type: "bool" })
        addField({ name: "category", type: "text", max: 32 })
        addField({ name: "note", type: "text", max: 1000 })
        addField({ name: "created", type: "autodate", onCreate: true })
        addField({ name: "updated", type: "autodate", onCreate: true, onUpdate: true })
        addField({ name: "consume_money", type: "text", max: 64 })
        addField({ name: "consume_coins", type: "text", max: 64 })
        addField({ name: "task_cost_time", type: "text", max: 64 })
        addField({ name: "third_party_consume_money", type: "text", max: 64 })
        if (changed) $app.save(existing)
      } catch (schemaErr) {
        try { $app.logger().error("aigc_tasks schema upgrade: " + String(schemaErr && schemaErr.message || schemaErr)) } catch (_) {}
      }
    } else {
      var col = new Collection({
        type: "base", name: "aigc_tasks",
        listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
        fields: [
          { name: "task_id", type: "text", required: true, max: 160 },
          { name: "rh_user_id", type: "text", max: 160 },
          { name: "rh_task_id", type: "text", max: 160 },
          { name: "model_name", type: "text", required: true, max: 64 },
          { name: "page", type: "text", max: 64 },
          { name: "prompt", type: "text", max: 5000 },
          { name: "status", type: "text", required: true, max: 32 },
          { name: "result_url", type: "text", max: 2048 },
          { name: "error_message", type: "text", max: 4000 },
          { name: "rating", type: "number", min: 0, max: 5 },
          { name: "favorite", type: "bool" },
          { name: "category", type: "text", max: 32 },
          { name: "note", type: "text", max: 1000 },
          { name: "created", type: "autodate", onCreate: true },
          { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
          { name: "consume_money", type: "text", max: 64 },
          { name: "consume_coins", type: "text", max: 64 },
          { name: "task_cost_time", type: "text", max: 64 },
          { name: "third_party_consume_money", type: "text", max: 64 },
        ],
        indexes: ["CREATE UNIQUE INDEX idx_aigc_tasks_task_id ON aigc_tasks (task_id)"],
      })
      $app.save(col)
      try { $app.logger().info("aigc_tasks created") } catch (_) {}
    }
  } catch (err) {
    try { $app.logger().error("aigc_tasks bootstrap: " + String(err && err.message || err)) } catch (_) {}
  }
})

function listAllowedModels() {
  var items = []
  for (var key in ALLOWED_MODELS) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_MODELS, key)) continue
    var cfg = ALLOWED_MODELS[key] || {}
    items.push({
      model: key,
      endpoint: cfg.endpoint || "",
      output_type: cfg.output_type || "image",
      primary_input: cfg.primary_input || null,
      scalar_params: cfg.scalar_params || [],
      media_params: cfg.media_params || [],
    })
  }
  return items
}

function extraRunningHubModels() {
  var image = function (endpoint, multiple, maxNum) { return { endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [{ name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] }, { name: "aspectRatio", type: "string", required: false, default: "1:1", enum: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] }], media_params: [{ name: multiple ? "imageUrls" : "imageUrl", type: "image", required: true, multiple: multiple, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] } }
  // V2.1 / 2.0 低价版在 runow 通道里用小写分辨率 + 14 档比例；无参考图时不能声明 imageUrls
  var runowBanana = function (endpoint, withImage, maxNum) {
    return {
      endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] },
        { name: "aspectRatio", type: "string", required: false, default: "3:4", enum: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "1:4", "4:1", "1:8", "8:1"] },
      ],
      media_params: withImage ? [{ name: "imageUrls", type: "image", required: true, multiple: true, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] : [],
    }
  }
  // 全能图片V3 = Google Nano Banana 3（2026-12-08 发布）。**只有全球站能调**：
  // CN 节点提交一律返回 40310「因合规要求，该模型在当前 CN 节点已下线」，
  // 所以前端必须同时带 x-rh-region: intl 与国际站 Key，后端按 header 切基址。
  // 枚举全部实测（price-preview 校验报错可反推）：resolution 1K/2K/4K/8K 同价；
  // 比例 13 档、没有 auto/empty；参考图上限 14 张；单价恒为 $0.0336/张。
  var nanoBanana3 = function (endpoint, withImage) {
    return {
      endpoint: endpoint, output_type: "image",
      primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", required: false, default: "2K", enum: ["1K", "2K", "4K", "8K"] },
        { name: "aspectRatio", type: "string", required: false, default: "3:4", enum: ["1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] },
        { name: "outputFormat", type: "string", required: false, default: "png", enum: ["png", "jpeg"] }
      ],
      media_params: withImage
        ? [{ name: "imageUrls", type: "image", required: true, multiple: true, max_num: 14, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }]
        : [],
    }
  }
  return {
    "google/nano-banana-3/edit": nanoBanana3("google/nano-banana-3/edit", true),
    "google/nano-banana-3/text-to-image": nanoBanana3("google/nano-banana-3/text-to-image", false),
    "nano-banana-2.1/image-to-image-official-stable": runowBanana("rhart-image-n-2.1/image-to-image", true, 14),
    "nano-banana-2.1/text-to-image-official-stable": runowBanana("rhart-image-n-2.1/text-to-image", false, 0),
    "nano-banana2-gemini31flash/image-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/image-to-image", true, 10),
    "nano-banana2-gemini31flash/text-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/text-to-image", false, 0),
    "nano-banana-pro/edit/economy": image("rhart-image-n-pro/edit", true, 10),
    "gpt-image-2.5/flare/image-to-image/stable-token": image("rhart-image-g-2.5-official-token/flare/edit", true, 10),
    "gpt-image-2.5/flare/image-to-image/economy": image("rhart-image-g-2.5/flare/image-to-image", true, 10),
    "nano-banana-2-lite/image-to-image/economy": image("rhart-image-n-g31-flash-lite/image-to-image", true, 10),
    "xai/grok-imagine-image/edit/stable": image("rhart-image-x-official/edit", false, 1),
    "seedream-v5-lite-图生图": image("seedream-v5-lite/image-to-image", true, 10),
    "悠船文生图-v8.1": { endpoint: "youchuan/text-to-image-v81", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [] },
    "xai/grok-imagine-image-quality/edit/stable": image("rhart-imagine-image-quality/edit", false, 1),
    "z-image-turbo/image-to-image": { endpoint: "rhart-image/z-image-turbo/image-to-image", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [{ name: "imageUrls", type: "image", required: true, multiple: false, max_num: 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] },
    "千问3.0Pro-图像编辑": image("alibaba/qwen-image-3.0-pro/image-edit", true, 3),
  }
}
Object.assign(ALLOWED_MODELS, extraRunningHubModels())

var RH_AI_MODELS_CACHE = { fetchedAt: 0, models: null }
var RH_AI_MODELS_SOURCE = "allowlist-fallback"
function isImageToImageModel(item) {
  var id = String(item && (item.model || item.id || item.fullId) || "")
  var endpoint = String(item && (item.endpoint || item.capability || item.type) || "")
  var hay = (id + " " + endpoint).toLowerCase().replace(/_/g, "-")
  var output = String(item && (item.output_type || item.outputType || item.output) || "image").toLowerCase()
  return output === "image" && /image-to-image|image-edit|(?:^|[\\/-])edit(?:$|[\\/-])|图生图|图像编辑/i.test(hay)
}
function canonicalRunningHubModelId(model, endpoint) {
  if (String(model || "") === "gpt-image-2" && /image-to-image|image-edit|(?:^|[\\/-])edit(?:$|[\\/-])/i.test(String(endpoint || ""))) {
    return "gpt-image-2-image-to-image-official-stable"
  }
  return String(model || "")
}
function normalizeRhAiModels(value) {
  var list = value && (value.models || value.items || value.data || value.result)
  if (!Array.isArray(list) && list && typeof list === "object") list = list.models || list.items
  if (!Array.isArray(list)) return []
  return list.filter(isImageToImageModel).map(function (item) {
    var model = canonicalRunningHubModelId(item.model || item.id || item.fullId, item.endpoint || item.capability || item.type)
    return model === item.model ? item : Object.assign({}, item, { model: model })
  })
}
function fetchRunningHubAiModels() {
  var url = String($os.getenv("RH_AI_MODELS_URL") || "").trim()
  if (!url) return []
  try {
    var res = $http.send({ url: url, method: "GET", headers: { Accept: "application/json" }, timeout: 20 })
    if (!res || res.statusCode < 200 || res.statusCode >= 300) return []
    return normalizeRhAiModels(responseJson(res))
  } catch (_) { return [] }
}
function listRunningHubAiModels() {
  var now = Date.now()
  if (RH_AI_MODELS_CACHE.models && now - RH_AI_MODELS_CACHE.fetchedAt < 10 * 60 * 1000) return RH_AI_MODELS_CACHE.models
  var remote = fetchRunningHubAiModels()
  var configured = listAllowedModels().filter(function (item) {
    return isImageToImageModel(item)
  })
  for (var ci = 0; ci < configured.length; ci++) {
    var exists = false
    for (var ri = 0; ri < remote.length; ri++) {
      if (remote[ri] && remote[ri].model === configured[ci].model) { exists = true; break }
    }
    if (!exists) remote.push(configured[ci])
  }
  if (remote.length) {
    RH_AI_MODELS_CACHE = { fetchedAt: now, models: remote }
    RH_AI_MODELS_SOURCE = "runninghub-ai"
    return remote
  }
  var fallback = listAllowedModels().filter(isImageToImageModel)
  RH_AI_MODELS_SOURCE = "allowlist-fallback"
  if (!RH_AI_MODELS_CACHE.models && fallback.length) RH_AI_MODELS_CACHE = { fetchedAt: now, models: fallback }
  return RH_AI_MODELS_CACHE.models || fallback
}

function resolveRunningHubModel(modelName, localModels) {
  if (localModels && localModels[modelName]) return localModels[modelName]
  var models = RH_AI_MODELS_CACHE.models || listRunningHubAiModels()
  for (var i = 0; i < models.length; i++) {
    if (models[i] && canonicalRunningHubModelId(models[i].model, models[i].endpoint) === modelName && models[i].endpoint) return models[i]
  }
  return null
}

// PocketBase may execute router callbacks in a separate JS scope. Expose the
// shared catalog and routing helpers explicitly so callbacks see the same state.
globalThis.ALLOWED_MODELS = ALLOWED_MODELS
globalThis.listAllowedModels = listAllowedModels
globalThis.listRunningHubAiModels = listRunningHubAiModels
globalThis.resolveRunningHubModel = resolveRunningHubModel
globalThis.runningHubBaseUrl = runningHubBaseUrl

function readKey(ev) {
  try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
  return $os.getenv("RH_API_KEY") || ""
}

function runningHubBaseUrl(ev) {
  var region = "cn"
  try {
    var h = ev.requestInfo().headers || {}
    region = String(h["x_rh_region"] || h["X-Rh-Region"] || "cn").toLowerCase() === "intl" ? "intl" : "cn"
  } catch (_) {}
  return region === "intl" ? "https://www.runninghub.ai" : "https://www.runninghub.cn"
}

function responseText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
function responseJson(res) { var raw = responseText(res); try { return JSON.parse(raw) } catch (_) { return null } }

function newTaskId() { return "task-" + new Date().getTime() + "-" + Math.random().toString(16).slice(2, 10) }

function keyFingerprint(k) {
  var s = String(k || "")
  if (!s) return ""
  var h1 = 0x811c9dc5 >>> 0, h2 = 0x1000193 >>> 0
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i)
    h1 = ((h1 ^ c) >>> 0); h1 = (h1 * 16777619) >>> 0
    h2 = ((h2 + c) >>> 0); h2 = (h2 * 2246822519) >>> 0
  }
  function hex8(n) { var x = (n >>> 0).toString(16); while (x.length < 8) x = "0" + x; return x }
  return hex8(h1) + hex8(h2)
}

function isRhAuthErr(raw) {
  var s = String(raw || "")
  return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
    || s.indexOf("user not exist") >= 0 || s.indexOf('"code":301') >= 0
    || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"805"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
}

function mapRhBizErr(parsed, raw) {
  var p = parsed || {}
  var code = String(p.errorCode || p.code || p.errCode || "")
  var msg = String(p.errorMsg || p.errorMessage || p.message || p.msg || p.error || raw || "")
  var hay = (code + " " + msg + " " + String(raw || "")).toLowerCase()
  if (code === "605" || hay.indexOf("insufficient") >= 0 || hay.indexOf("balance") >= 0 || hay.indexOf("余额") >= 0 || hay.indexOf("点数") >= 0 || hay.indexOf("积分") >= 0) {
    return { error: "rh_insufficient_balance", errorCode: code || "605", message: msg || "RunningHub 账户余额不足" }
  }
  if (hay.indexOf("content security audit") >= 0 || hay.indexOf("content moderation") >= 0 || hay.indexOf("内容安全审查") >= 0 || hay.indexOf("内容审查") >= 0 || hay.indexOf("审核未通过") >= 0) {
    return { error: "rh_content_audit", errorCode: code, message: msg || "内容审核未通过" }
  }
  if (code || msg) return { error: "rh_submit_failed", errorCode: code, message: msg || "RunningHub 提交失败" }
  return null
}

function ensureColl() {
  try { return $app.findCollectionByNameOrId("aigc_tasks") } catch (_) {}
  var col = new Collection({
    type: "base", name: "aigc_tasks",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { name: "task_id", type: "text", required: true, max: 160 },
      { name: "rh_user_id", type: "text", max: 160 },
      { name: "rh_task_id", type: "text", max: 160 },
      { name: "model_name", type: "text", required: true, max: 64 },
      { name: "page", type: "text", max: 64 },
      { name: "prompt", type: "text", max: 5000 },
      { name: "status", type: "text", required: true, max: 32 },
      { name: "result_url", type: "text", max: 2048 },
      { name: "error_message", type: "text", max: 4000 },
      { name: "rating", type: "number", min: 0, max: 5 },
      { name: "favorite", type: "bool" },
      { name: "category", type: "text", max: 32 },
      { name: "note", type: "text", max: 1000 },
      { name: "created", type: "autodate", onCreate: true },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
      { name: "consume_money", type: "text", max: 64 },
      { name: "consume_coins", type: "text", max: 64 },
      { name: "task_cost_time", type: "text", max: 64 },
      { name: "third_party_consume_money", type: "text", max: 64 },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_aigc_tasks_task_id ON aigc_tasks (task_id)"],
  })
  $app.save(col)
  return $app.findCollectionByNameOrId("aigc_tasks")
}

function buildPayload(cfg, body) {
  var payload = { appCode: "vibex", vibexAppId: VIBEX_APP_ID }
  var inputText = String(body.prompt || body.text || body.description || body.lyrics || "").trim()
  var primary = cfg.primary_input || null
  if (primary && primary.name) {
    var pname = String(primary.name)
    inputText = String(body[pname] || "").trim()
    if (primary.required && !inputText) {
      return { error: { status: 400, body: { error: "input_required", message: "请输入内容" } } }
    }
    if (inputText.length > 8000) inputText = inputText.substring(0, 8000)
    payload[pname] = inputText
  } else {
    if (inputText.length > 8000) inputText = inputText.substring(0, 8000)
  }

  var params = cfg.scalar_params || cfg.params || []
  for (var i = 0; i < params.length; i++) {
    var p = params[i] || {}
    var name = String(p.name || "")
    if (!name) continue
    var ptype = String(p.type || "string")
    var val
    if (ptype === "bool") {
      val = (body[name] === undefined || body[name] === null) ? !!p.default : !!body[name]
    } else if (ptype === "number") {
      val = (body[name] === undefined || body[name] === null) ? Number(p.default || 0) : Number(body[name])
    } else {
      val = String((body[name] === undefined || body[name] === null || body[name] === "") ? (p.default || "") : body[name])
      if (p.enum && p.enum.length && p.enum.indexOf(val) < 0) val = String(p.default || p.enum[0] || "")
    }
    if (ptype === "string" && !p.required && val === "empty") continue
    if (p.wire === "list") {
      payload[name] = Array.isArray(body[name]) ? body[name] : (val ? [val] : [])
    } else {
      payload[name] = val
    }
  }

  var media = cfg.media_params || []
  function cleanMediaUrl(v) {
    var s = String(v || "").trim()
    if (!s) return ""
    if (s.indexOf("data:") === 0) return null
    if (!/^https?:\/\//i.test(s)) return null
    return s
  }
  for (var j = 0; j < media.length; j++) {
    var m = media[j] || {}
    var mname = String(m.name || "")
    if (!mname) continue
    if (m.multiple) {
      if (m.required && (!Array.isArray(body[mname]) || !body[mname].length)) {
        return { error: { status: 400, body: { error: "media_required", message: "缺少必填媒体 " + mname } } }
      }
      if (Array.isArray(body[mname]) && body[mname].length) {
        var cleaned = []
        for (var mi = 0; mi < body[mname].length; mi++) {
          var cu = cleanMediaUrl(body[mname][mi])
          if (cu === null) return { error: { status: 400, body: { error: "media_url_required", message: "请先上传媒体并传入可访问的 URL: " + mname } } }
          if (cu) cleaned.push(cu)
        }
        if (cleaned.length) payload[mname] = cleaned
      }
    } else {
      if (m.required && !body[mname]) {
        return { error: { status: 400, body: { error: "media_required", message: "缺少必填媒体 " + mname } } }
      }
      if (body[mname]) {
        var su = cleanMediaUrl(body[mname])
        if (su === null) return { error: { status: 400, body: { error: "media_url_required", message: "请先上传媒体并传入可访问的 URL: " + mname } } }
        if (su) payload[mname] = su
      }
    }
  }

  if (cfg.payload_fields) {
    for (var extra in cfg.payload_fields) {
      if (Object.prototype.hasOwnProperty.call(cfg.payload_fields, extra)) payload[extra] = cfg.payload_fields[extra]
    }
  }
  return { payload: payload, input_text: inputText }
}

function normalizeOutputUrl(rawUrl) {
  // 保留上游原始 URL。历史上会把 cos 改写成 rh-images.xiaoyaoyou.com，
  // 国际站结果在该域名上经常 404，导致前端结果区裂图。
  if (!rawUrl) return rawUrl
  var u = String(rawUrl)
  var qIdx = u.indexOf("?"); var path = qIdx >= 0 ? u.substring(0, qIdx) : u; var query = qIdx >= 0 ? u.substring(qIdx) : ""
  try { path = encodeURI(decodeURI(path)) } catch (_) {}
  return path + query
}

function reportTaskIndex(f) {
  try {
    var base = ($os.getenv("VIBEX_CONTROL_URL") || "").replace(/\/+$/, "")
    var appId = (f && f.app_id) || $os.getenv("VIBEX_APP_ID")
    if (!base || !appId || !f || !f.task_id) return
    var headers = { "Content-Type": "application/json" }
    var tok = $os.getenv("VIBEX_TASK_INDEX_TOKEN")
    if (tok) headers.Authorization = "Bearer " + tok
    $http.send({
      url: base + "/api/app-task-index/upsert", method: "POST", headers: headers,
      body: JSON.stringify({
        app_id: appId, snapshot_id: f.snapshot_id || $os.getenv("VIBEX_PUBLISH_SNAPSHOT_ID") || null,
        task_id: String(f.task_id), rh_user_id: f.rh_user_id || null, rh_task_id: f.rh_task_id || null,
        status: f.status || "running", error_message: f.error_message || null,
      }),
      timeout: 5,
    })
  } catch (_) {}
}

function safeString(r, name) { try { return r.getString(name) } catch (_) { return "" } }
function safeBool(r, name) { try { return !!r.getBool(name) } catch (_) { return false } }
function safeNumber(r, name) { try { return Number(r.get(name) || 0) || 0 } catch (_) { return 0 } }

function itemFromRecord(rec) {
  return {
    jobId: rec.getString("task_id"),
    taskId: rec.getString("rh_task_id"),
    status: rec.getString("status"),
    page: rec.getString("page"),
    prompt: rec.getString("prompt"),
    resultUrl: rec.getString("result_url"),
    errorMessage: rec.getString("error_message"),
    rating: safeNumber(rec, "rating"),
    favorite: safeBool(rec, "favorite"),
    category: safeString(rec, "category"),
    note: safeString(rec, "note"),
    created: rec.getString("created"),
    updated: rec.getString("updated"),
    model: rec.getString("model_name"),
    consumeMoney: safeString(rec, "consume_money"),
    consumeCoins: safeString(rec, "consume_coins"),
    taskCostTime: safeString(rec, "task_cost_time"),
    thirdPartyConsumeMoney: safeString(rec, "third_party_consume_money"),
  }
}

routerAdd("GET", "/api/aigc/runninghub-ai/models", function (e) {
  try {
    var image = function (model, endpoint, multiple, maxNum) {
      return {
        model: model,
        endpoint: endpoint,
        output_type: "image",
        primary_input: { name: "prompt", required: true },
        scalar_params: [
          { name: "resolution", type: "string", required: false, default: "1k", enum: ["1k", "2k", "4k"] },
          { name: "aspectRatio", type: "string", required: false, default: "empty", enum: ["empty", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] },
        ],
        media_params: [{ name: multiple ? "imageUrls" : "imageUrl", type: "image", required: true, multiple: multiple, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }],
      }
    }
    var models = [
      image("nano-banana-pro/edit/economy", "rhart-image-n-pro/edit", true, 10),
      image("gpt-image-2.5/flare/image-to-image/stable-token", "rhart-image-g-2.5-official-token/flare/edit", true, 10),
      image("gpt-image-2.5/flare/image-to-image/economy", "rhart-image-g-2.5/flare/image-to-image", true, 10),
      image("nano-banana-2-lite/image-to-image/economy", "rhart-image-n-g31-flash-lite/image-to-image", true, 10),
      image("xai/grok-imagine-image/edit/stable", "rhart-image-x-official/edit", false, 1),
      image("seedream-v5-lite-图生图", "seedream-v5-lite/image-to-image", true, 10),
      image("xai/grok-imagine-image-quality/edit/stable", "rhart-imagine-image-quality/edit", false, 1),
      image("z-image-turbo/image-to-image", "rhart-image/z-image-turbo/image-to-image", false, 1),
      image("千问3.0Pro-图像编辑", "alibaba/qwen-image-3.0-pro/image-edit", true, 3),
      image("gpt-image-2-0-edit-channel-low-price", "rhart-image-g-2/image-to-image", true, 10),
      image("nano-banana2-gemini31flash-image-to-image-channel-low-price", "rhart-image-n-g31-flash/image-to-image", true, 10),
      image("nano-banana-pro-edit-channel-low-price", "rhart-image-n-pro/edit", true, 10),
      image("nano-banana-edit-channel-low-price", "rhart-image-v1/edit", true, 5),
      image("grok-image-image-to-image-channel-low-price", "rhart-image-g/image-to-image", false, 1),
      image("seedream-v4-5-image-to-image", "seedream-v4.5/image-to-image", true, 10),
      image("seedream-v5.5-image-to-image", "seedream-v5.5/image-to-image", true, 10),
      image("seedream-v5-flash-image-to-image", "seedream-v5-flash/image-to-image", true, 10),
      image("seedream-v5-pro-image-to-image", "seedream-v5-pro/image-to-image", true, 10),
      image("qwen-image-3-0-pro-image-edit", "alibaba/qwen-image-3.0-pro/image-edit", true, 3),
      image("qwen-image-3-0-image-edit", "alibaba/qwen-image-3.0/image-edit", true, 3),
    ]
    return e.json(200, { ok: true, source: "allowlist-fallback", models: models })
  } catch (err) {
    return e.json(500, { error: "runninghub_ai_models_error", message: String(err && err.message || err) })
  }
})

routerAdd("GET", "/api/aigc/models", function (e) {
  try {
    var allowedModels = {"gpt-image-2-image-to-image-official-stable":{"endpoint":"rhart-image-g-2-official/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]","max_size":10}]},"gpt-image-2":{"endpoint":"rhart-image-g-2-official/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana2":{"endpoint":"rhart-image-n-g31-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"]}],"media_params":[]},"nano-banana2-gemini31flash-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"gpt-image-2-0-text-to-image-channel-low-price":{"endpoint":"rhart-image-g-2/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[]},"gpt-image-2-0-edit-channel-low-price":{"endpoint":"rhart-image-g-2/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"nano-banana-pro":{"endpoint":"rhart-image-n-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","3:2","2:3","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana-pro-edit-channel-low-price":{"endpoint":"rhart-image-n-pro/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana-text-to-image-channel-low-price":{"endpoint":"rhart-image-v1/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"3:4"}],"media_params":[]},"nano-banana-edit-channel-low-price":{"endpoint":"rhart-image-v1/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["empty","auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":5,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana2-gemini31flash-lite-text-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[]},"nano-banana2-gemini31flash-lite-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"grok-image-text-to-image-channel-low-price":{"endpoint":"rhart-image-g/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[]},"grok-image-image-to-image-channel-low-price":{"endpoint":"rhart-image-g/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"seedream-v4-5-text-to-image":{"endpoint":"seedream-v4.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[]},"seedream-v4-5-image-to-image":{"endpoint":"seedream-v4.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5.5-text-to-image":{"endpoint":"seedream-v5.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-flash-text-to-image":{"endpoint":"seedream-v5-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-pro-text-to-image":{"endpoint":"seedream-v5-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5.5-image-to-image":{"endpoint":"seedream-v5.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-flash-image-to-image":{"endpoint":"seedream-v5-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-pro-image-to-image":{"endpoint":"seedream-v5-pro/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"midjourney-text-to-image-v8-2-preview":{"endpoint":"youchuan/text-to-image-v82","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"chaos","required":false,"type":"number","default":0,"min":0,"max":100},{"name":"quality","required":false,"type":"string","enum":["1","4"],"default":"1"},{"name":"stylize","required":false,"type":"number","default":0,"min":0,"max":1000},{"name":"raw","required":false,"type":"bool","default":false},{"name":"iw","required":false,"type":"number","default":1,"min":0,"max":3},{"name":"sw","required":false,"type":"number","default":100,"min":0,"max":1000},{"name":"sv","required":false,"type":"number","default":6,"min":6,"max":6},{"name":"hd","required":true,"type":"bool","default":false}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20},{"name":"sref","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20}]},"qwen-image-3-0-pro-text-to-image":{"endpoint":"alibaba/qwen-image-3.0-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-pro-image-edit":{"endpoint":"alibaba/qwen-image-3.0-pro/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"BMP\",\"TIFF\",\"WEBP\",\"GIF\"]","max_size":10}]},"qwen-image-3-0-text-to-image":{"endpoint":"alibaba/qwen-image-3.0/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-image-edit":{"endpoint":"alibaba/qwen-image-3.0/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"seed","required":false,"type":"number","default":0,"min":0,"max":2147483647}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\",\"BMP\"]","max_size":10}]}}
    var items = []
    for (var key in allowedModels) {
      if (!Object.prototype.hasOwnProperty.call(allowedModels, key)) continue
      var cfg = allowedModels[key] || {}
      items.push({
        model: key,
        endpoint: cfg.endpoint || "",
        output_type: cfg.output_type || "image",
        primary_input: cfg.primary_input || null,
        scalar_params: cfg.scalar_params || [],
        media_params: cfg.media_params || [],
      })
    }
    return e.json(200, { ok: true, models: items })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "aigc_models_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

// runow 网页通道令牌：优先环境变量 RH_RUNOW_TOKEN，其次 pb_data/runow_token.txt
// （计划任务直接拉起的 PocketBase 不带 .env.local 环境变量，所以保留文件兜底）。

routerAdd("POST", "/api/aigc/upload", function (e) {
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localIsRhAuthErr(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
      || s.indexOf("user not exist") >= 0 || s.indexOf('"code":301') >= 0
      || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"805"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
      || s.indexOf("ApiKey verification error") >= 0 || s.indexOf("apiKey is required") >= 0
  }
  function localResponseText(res) { return (res && typeof res.raw === "string") ? res.raw : "" }
  function localResponseJson(res) { var raw = localResponseText(res); try { return JSON.parse(raw) } catch (_) { return null } }
  function friendlyUploadErr(raw, status) {
    var s = String(raw || "")
    if (/failed to parse multipart form|multipart form|EMaster/i.test(s)) {
      return "图片上传格式被上游拒绝，请换一张 JPG/PNG 后重试"
    }
    if (/too large|entity too large|413|file size|payload/i.test(s)) {
      return "图片过大，请压缩后再上传（单张建议 20MB 以内）"
    }
    if (/unsupported|invalid image|not an image|decode/i.test(s)) {
      return "图片格式不被支持，请改用 JPG / PNG 后重试"
    }
    if (s) return s.slice(0, 240)
    return "上传失败（HTTP " + (status || 0) + "）"
  }
  function pickMultipartHeader(mf) {
    if (!mf || !mf.file) return null
    if (mf.file["file"] && mf.file["file"].length) return mf.file["file"][0]
    if (mf.file["image"] && mf.file["image"].length) return mf.file["image"][0]
    for (var fk in mf.file) {
      if (!Object.prototype.hasOwnProperty.call(mf.file, fk)) continue
      if (mf.file[fk] && mf.file[fk].length) return mf.file[fk][0]
    }
    return null
  }
  function extFromNameOrType(name, fileType) {
    var n = String(name || "")
    var m = n.match(/\.([A-Za-z0-9]{2,8})$/)
    if (m) {
      var e = m[1].toLowerCase()
      if (e === "jpeg") e = "jpg"
      return e
    }
    var ft = String(fileType || "image").toLowerCase()
    if (ft === "video") return "mp4"
    if (ft === "audio") return "mp3"
    return "jpg"
  }
  // RH multipart 对中文/特殊文件名很脆，出站一律 ASCII 名
  function asciiUploadName(originalName, fileType) {
    var ext = extFromNameOrType(originalName, fileType)
    if (!/^[a-z0-9]+$/i.test(ext)) ext = (String(fileType || "") === "video" ? "mp4" : String(fileType || "") === "audio" ? "mp3" : "jpg")
    return "upload-" + String(Date.now()) + "-" + String(Math.floor(Math.random() * 1e6)) + "." + ext
  }
  try {
    var key = localReadKey(e)
    if (!key) return e.json(412, { error: "rh_login_required", message: "请用右上角按钮登录 RunningHub" })

    var rhFile = null
    var fileType = "image"
    var originalName = ""
    try {
      try { e.request.parseMultipartForm(64 << 20) } catch (pe) {
        var peMsg = String(pe && pe.message || pe || "")
        if (/too large|limit|memory|size/i.test(peMsg)) {
          return e.json(413, { error: "upload_too_large", message: "图片过大，请压缩到 20MB 以内后再上传", fingerprint: "upload_too_large" })
        }
      }
      var mf = e.request.multipartForm
      if (mf && mf.value && mf.value["fileType"] && mf.value["fileType"].length) {
        fileType = String(mf.value["fileType"][0] || "image")
      }
      var fh = pickMultipartHeader(mf)
      if (fh) {
        try { originalName = String(fh.filename || fh.Filename || "") } catch (_) { originalName = "" }
        var uploadName = asciiUploadName(originalName, fileType)
        // 尽量在 FileHeader 上改掉文件名，再转 filesystem.File
        try { fh.filename = uploadName } catch (_) {}
        try { fh.Filename = uploadName } catch (_) {}
        rhFile = $filesystem.fileFromMultipart(fh)
        try { rhFile.name = uploadName } catch (_) {}
        try { rhFile.Name = uploadName } catch (_) {}
        originalName = uploadName
      }
    } catch (_) { rhFile = null }

    if (!rhFile) return e.json(400, { error: "invalid_upload", message: "请使用 multipart/form-data 上传 file 字段" })

    fileType = String(fileType || "image").toLowerCase()
    if (["image", "audio", "video", "zip"].indexOf(fileType) < 0) fileType = "image"

    // 一句话改图统一走 RunningHub AI 站，并使用前端传入的 AI 站钱包 Key。
    var uploadHosts = [
      ((String((e.requestInfo().headers || {})["x_rh_region"] || (e.requestInfo().headers || {})["X-Rh-Region"] || "cn").toLowerCase() === "intl") ? "https://www.runninghub.ai" : "https://www.runninghub.cn") + "/openapi/v2/media/upload/binary",
    ]
    var res = null
    var raw = ""
    var lastErrMsg = ""
    var ok = false
    for (var hi = 0; hi < uploadHosts.length && !ok; hi++) {
      try {
        var form = new FormData()
        form.append("file", rhFile)
        res = $http.send({
          url: uploadHosts[hi],
          method: "POST",
          headers: { "Authorization": "Bearer " + key },
          body: form,
          timeout: 90,
        })
        raw = localResponseText(res)
        if (localIsRhAuthErr(raw)) {
          return e.json(412, { error: "rh_login_required", message: "RunningHub 登录态已过期" })
        }
        if (res && res.statusCode >= 200 && res.statusCode < 300) {
          ok = true
          lastErrMsg = ""
          break
        }
        lastErrMsg = friendlyUploadErr(raw, res ? res.statusCode : 0)
        // 非 multipart 类 4xx 不换域名空转
        if (res && res.statusCode >= 400 && res.statusCode < 500) {
          if (!/failed to parse multipart form|multipart form|EMaster/i.test(String(raw || ""))) {
            break
          }
        }
      } catch (sendErr) {
        lastErrMsg = friendlyUploadErr(String(sendErr && sendErr.message || sendErr), 0)
        if (localIsRhAuthErr(lastErrMsg)) {
          return e.json(412, { error: "rh_login_required", message: "RunningHub 登录态已过期" })
        }
      }
    }

    if (!ok || !res || res.statusCode < 200 || res.statusCode >= 300) {
      var em = lastErrMsg || friendlyUploadErr(raw, res ? res.statusCode : 0)
      return e.json(502, { error: "rh_upload_failed", message: em, fingerprint: String(em).substring(0, 80) })
    }

    var parsed = localResponseJson(res)
    var data = parsed && parsed.data ? parsed.data : parsed
    // 不同 AI 站版本的上传响应字段不完全一致：有的返回 data.fileUrl，
    // 有的返回 data.download_url / file_url。统一提取真实公网地址，不能
    // 把仅供工作流节点使用的 fileName 当成 imageUrls 传给图像模型。
    if (data && data.data && typeof data.data === "object") data = data.data
    var downloadUrl = ""
    var fileName = ""
    try {
      if (data) {
        downloadUrl = String(data.download_url || data.downloadUrl || data.url || data.fileUrl || data.file_url || data.fileURL || "")
        fileName = String(data.fileName || data.filename || data.file_name || "")
      }
      if (!downloadUrl && parsed) {
        downloadUrl = String(parsed.download_url || parsed.downloadUrl || parsed.url || parsed.fileUrl || parsed.file_url || parsed.fileURL || "")
        if (!fileName) fileName = String(parsed.fileName || parsed.filename || "")
      }
    } catch (_) {}
    if (!downloadUrl && !fileName) {
      return e.json(502, { error: "rh_upload_bad_response", message: raw, fingerprint: String(raw || "").substring(0, 80) })
    }
    // 标准 AIGC 链路必须优先使用公网 URL；只有 fileName 时不能伪装成 URL，
    // 否则上游模型会返回“图片读取失败”。
    if (!downloadUrl && fileName) {
      return e.json(502, {
        error: "rh_upload_no_public_url",
        message: "RunningHub 上传成功但未返回公网图片地址，请检查 AI 站上传接口版本",
        fileName: fileName,
      })
    }
    try {
      var probe = $http.send({ url: downloadUrl, method: "GET", headers: { Accept: "image/*" }, timeout: 15 })
      var probeType = ""
      try {
        var ph = probe && probe.headers
        probeType = String((ph && (ph["Content-Type"] || ph["content-type"])) || "")
      } catch (_) {}
      if (!probe || probe.statusCode < 200 || probe.statusCode >= 300 || (probeType && probeType.toLowerCase().indexOf("image/") !== 0)) {
        return e.json(502, {
          error: "rh_upload_url_unreadable",
          message: "上传返回的图片地址无法读取",
          upstreamStatus: probe ? probe.statusCode : 0,
          upstreamContentType: probeType,
          downloadUrl: downloadUrl,
        })
      }
    } catch (probeErr) {
      return e.json(502, {
        error: "rh_upload_url_unreadable",
        message: "上传返回的图片地址无法读取",
        upstreamMessage: String(probeErr && probeErr.message || probeErr),
        downloadUrl: downloadUrl,
      })
    }
    return e.json(200, {
      ok: true,
      downloadUrl: downloadUrl,
      fileName: fileName || originalName || "upload.bin",
      type: fileType,
    })
  } catch (err) {
    var msg = String(err && err.message || err || "upload error")
    if (localIsRhAuthErr(msg)) {
      return e.json(412, { error: "rh_login_required", message: "RunningHub 登录态已过期" })
    }
    return e.json(500, { error: "aigc_upload_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

// 二进制直出：同一张图不再手写 base64，直接把原始字节写回响应。
// 相比 /fetch-result（base64 JSON）省掉 33% 体积与 Goja 里的逐字节编码，
// 5~10MB 的大图下载能快 3~5 倍。
routerAdd("POST", "/api/aigc/fetch-binary", function (e) {
  function bad(status, code, msg) {
    return e.json(status, { error: code, message: msg || code })
  }
  try {
    var body = {}
    try { body = e.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object") body = {}
    var rawUrl = String(body.url || body.imageUrl || body.resultUrl || "").trim()
    if (!rawUrl) return bad(400, "url_required", "缺少图片地址")
    if (!(rawUrl.indexOf("https://") === 0 || rawUrl.indexOf("http://") === 0)) {
      return bad(400, "invalid_url", "仅支持 http(s) 图片地址")
    }
    var low = rawUrl.toLowerCase()
    if (
      low.indexOf("localhost") >= 0 ||
      low.indexOf("127.0.0.1") >= 0 ||
      low.indexOf("0.0.0.0") >= 0 ||
      low.indexOf("[::1]") >= 0 ||
      /:\/\/10\.\d+\.\d+\.\d+/.test(low) ||
      /:\/\/192\.168\.\d+\.\d+/.test(low) ||
      /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) ||
      /:\/\/169\.254\.\d+\.\d+/.test(low)
    ) {
      return bad(400, "invalid_url", "不允许访问内网地址")
    }

    var res = $http.send({
      url: rawUrl,
      method: "GET",
      timeout: 60,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; VibeXAigcFetch/1.0)",
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
    })
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      return bad(502, "fetch_failed", "拉取结果图失败 HTTP " + (res ? res.statusCode : 0))
    }

    var src = res.body
    var len = 0
    try { if (typeof src.length === "number") len = src.length } catch (_) {}
    if (!len) {
      try {
        var max = -1
        for (var k in src) {
          var n = parseInt(k, 10)
          if (!isNaN(n) && n > max) max = n
        }
        len = max >= 0 ? max + 1 : 0
      } catch (_) {}
    }
    if (len < 32) return bad(502, "empty_image", "结果图内容为空")

    // $http.send 的 body 在 JSVM 里通常已经是字节视图（Uint8Array），
    // 只有拿不到视图时才逐字节复制（Goja 里逐字节循环很贵）。
    var bytes = src
    var isView = false
    try {
      isView = typeof src.byteLength === "number" && typeof src.length === "number" && src.length === src.byteLength
    } catch (_) { isView = false }
    if (!isView) {
      var copy = new Uint8Array(len)
      for (var i = 0; i < len; i++) copy[i] = src[i] & 255
      bytes = copy
    }

    var ct = "application/octet-stream"
    try {
      var b0 = bytes[0], b1 = bytes[1], b2 = bytes[2], b3 = bytes[3]
      if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) ct = "image/png"
      else if (b0 === 0xff && b1 === 0xd8) ct = "image/jpeg"
      else if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46) ct = "image/gif"
      else if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) ct = "image/webp"
    } catch (_) {}

    try { e.response.header().set("Cache-Control", "private, max-age=600") } catch (_) {}
    return e.blob(200, ct, bytes)
  } catch (err) {
    return bad(500, "fetch_binary_error", String(err && err.message || err))
  }
})

routerAdd("POST", "/api/aigc/fetch-result", function (e) {
  function bad(status, code, msg) {
    return e.json(status, { error: code, message: msg || code, fingerprint: String(msg || code).substring(0, 80) })
  }
  try {
    // PocketBase requestInfo 的 JSON 体在 .body（不是 .data）；多路径兜底防热重载/版本差异
    var body = {}
    try { body = e.requestInfo().body || {} } catch (_) { body = {} }
    if (!body || typeof body !== "object" || (!body.url && !body.imageUrl)) {
      try {
        var alt = e.requestInfo().data
        if (alt && typeof alt === "object") body = alt
      } catch (_) {}
    }
    if (!body || typeof body !== "object") body = {}

    var rawUrl = String(body.url || body.imageUrl || body.resultUrl || "").trim()
    if (!rawUrl) return bad(400, "url_required", "缺少图片地址")
    if (!(rawUrl.indexOf("https://") === 0 || rawUrl.indexOf("http://") === 0)) {
      return bad(400, "invalid_url", "仅支持 http(s) 图片地址")
    }

    // 粗拦内网/本地（注意不要误伤公网 CDN；172. 仅拦 172.16-31 私网段）
    var low = rawUrl.toLowerCase()
    if (
      low.indexOf("localhost") >= 0 ||
      low.indexOf("127.0.0.1") >= 0 ||
      low.indexOf("0.0.0.0") >= 0 ||
      low.indexOf("[::1]") >= 0 ||
      /:\/\/10\.\d+\.\d+\.\d+/.test(low) ||
      /:\/\/192\.168\.\d+\.\d+/.test(low) ||
      /:\/\/172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+/.test(low) ||
      /:\/\/169\.254\.\d+\.\d+/.test(low)
    ) {
      return bad(400, "invalid_url", "不允许访问内网地址")
    }

    var res = $http.send({
      url: rawUrl,
      method: "GET",
      timeout: 45,
      headers: {
        // 部分 CDN 需要常见 UA，否则 403
        "User-Agent": "Mozilla/5.0 (compatible; VibeXAigcFetch/1.0)",
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
    })
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      return bad(502, "fetch_failed", "拉取结果图失败 HTTP " + (res ? res.statusCode : 0))
    }

    // 关键：res.body 是按索引可读的原始字节（body[0]===0x89 for PNG）
    // res.raw 经 UTF-8 会把 0x89 变成 U+FFFD，不能用
    var bodyBytes = null
    try {
      if (res.body != null && typeof res.body === "object") bodyBytes = res.body
    } catch (_) { bodyBytes = null }

    function readBodyLength(b) {
      if (!b) return 0
      try {
        if (typeof b.length === "number" && b.length > 0) return b.length
      } catch (_) {}
      // 某些映射没有 length，扫数字键上限
      var max = -1
      try {
        for (var k in b) {
          var n = parseInt(k, 10)
          if (!isNaN(n) && n > max) max = n
        }
      } catch (_) {}
      return max >= 0 ? max + 1 : 0
    }

    var byteLen = readBodyLength(bodyBytes)
    if (byteLen < 32) return bad(502, "empty_image", "结果图内容为空")

    // 手写 base64：Goja 无 btoa；$security.base64Encode 对二进制不可靠
    function bytesToBase64FromIndexed(b, len) {
      var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
      var out = ""
      var i = 0
      while (i < len) {
        var a = b[i++] & 255
        var hasB = i < len
        var bv = hasB ? (b[i++] & 255) : 0
        var hasC = i < len
        var cv = hasC ? (b[i++] & 255) : 0
        var triplet = (a << 16) | (bv << 8) | cv
        out += chars[(triplet >> 18) & 63]
        out += chars[(triplet >> 12) & 63]
        out += hasB ? chars[(triplet >> 6) & 63] : "="
        out += hasC ? chars[triplet & 63] : "="
      }
      return out
    }

    var b64 = ""
    try {
      b64 = bytesToBase64FromIndexed(bodyBytes, byteLen)
    } catch (encErr) {
      return bad(500, "encode_failed", "结果图编码失败: " + String(encErr && encErr.message || encErr))
    }
    if (!b64 || b64.length < 32) return bad(502, "empty_image", "结果图编码为空")

    var ct = "image/png"
    try {
      var h = res.headers || {}
      var cth = h["Content-Type"] || h["content-type"] || h["Content-type"] || ""
      if (Array.isArray(cth)) cth = cth[0] || ""
      if (cth) ct = String(cth).split(";")[0].trim() || ct
    } catch (_) {}
    // 根据魔数纠正 content-type
    try {
      var b0 = bodyBytes[0] & 255
      var b1 = bodyBytes[1] & 255
      var b2 = bodyBytes[2] & 255
      var b3 = bodyBytes[3] & 255
      if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) ct = "image/png"
      else if (b0 === 0xff && b1 === 0xd8) ct = "image/jpeg"
      else if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46) ct = "image/gif"
      else if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) ct = "image/webp"
    } catch (_) {}
    if (ct.indexOf("image/") !== 0 && ct.indexOf("application/octet-stream") !== 0) {
      ct = "application/octet-stream"
    }
    return e.json(200, {
      ok: true,
      contentType: ct,
      base64: b64,
      size: b64.length,
      byteLength: byteLen,
    })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "fetch_result_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/aigc/submit", function (e) {
  function localRunowToken() {
    var t = ""
    try { t = String($os.getenv("RH_RUNOW_TOKEN") || "").trim() } catch (_) {}
    if (t) return t
    var paths = ["pb_data/runow_token.txt", "pocketbase/pb_data/runow_token.txt"]
    try { var dd = String($app.dataDir() || ""); if (dd) paths.unshift(dd + "/runow_token.txt") } catch (_) {}
    for (var pi = 0; pi < paths.length; pi++) {
      try {
        var raw = $os.readFile(paths[pi])
        if (typeof raw === "string") { t = raw.trim(); if (t) return t }
        else if (raw && raw.length) {
          var s = ""
          for (var i = 0; i < raw.length; i++) s += String.fromCharCode(raw[i])
          t = s.trim(); if (t) return t
        }
      } catch (_) {}
    }
    return ""
  }
  // runow 网页通道（quick-creation）的真实商品/SKU 映射。
  // JSVM 路由回调里不能可靠读取文件顶层的 var，所以映射直接声明在路由内部。
  // 来源：runow /qc-service/api/qc/v2/models，必须与前端 runowChannel.ts 保持一致。
  function localRunowBindings() {
    return {
      "google/nano-banana-3/edit": { bindingId: "2130673471095262976", skuId: "2130660904784318208", edit: true, style: "nanoV3", maxImages: 14 },
      "google/nano-banana-3/text-to-image": { bindingId: "2130673465428758272", skuId: "2130660845527110144", edit: false, style: "nanoV3", maxImages: 0 },
      "nano-banana-2.1/image-to-image-official-stable": { bindingId: "2111016845669699585", skuId: "2134101400000200002", edit: true, style: "nanoBanana21", maxImages: 14 },
      "nano-banana-2.1/text-to-image-official-stable": { bindingId: "2111016407234908162", skuId: "2134101400000200001", edit: false, style: "nanoBanana21", maxImages: 0 },
      "nano-banana2-gemini31flash/image-to-image-channel-low-price": { bindingId: "2043951705349238786", skuId: "2027196343409463297", edit: true, style: "nanoBanana2Low", maxImages: 10 },
      "nano-banana2-gemini31flash/text-to-image-channel-low-price": { bindingId: "2043954826653806594", skuId: "2027192837726294017", edit: false, style: "nanoBanana2Low", maxImages: 0 },
      // 全能图片 G-2.6-高质量（Sunburst）：尺寸走 size（auto 或 WxH），最多 16 张参考图
      "gpt-image-2.6/sunburst/image-to-image-official-stable-token": { bindingId: "2119678979312062465", skuId: "2134110200000200008", edit: true, style: "gptImage26", maxImages: 16 },
      "gpt-image-2.6/sunburst/text-to-image-official-stable-token": { bindingId: "2119679406258655233", skuId: "2134110200000200007", edit: false, style: "gptImage26", maxImages: 0 },
    }
  }
  function localExtraModels() {
    var image = function (endpoint, multiple, maxNum) { return { endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [{ name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] }, { name: "aspectRatio", type: "string", required: false, default: "1:1", enum: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] }], media_params: [{ name: multiple ? "imageUrls" : "imageUrl", type: "image", required: true, multiple: multiple, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] } }
  // V2.1 / 2.0 低价版在 runow 通道里用小写分辨率 + 14 档比例；无参考图时不能声明 imageUrls
  var runowBanana = function (endpoint, withImage, maxNum) {
    return {
      endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] },
        { name: "aspectRatio", type: "string", required: false, default: "3:4", enum: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "1:4", "4:1", "1:8", "8:1"] },
      ],
      media_params: withImage ? [{ name: "imageUrls", type: "image", required: true, multiple: true, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] : [],
    }
  }
    return {
      "nano-banana-2.1/image-to-image-official-stable": runowBanana("rhart-image-n-2.1/image-to-image", true, 14),
    "nano-banana-2.1/text-to-image-official-stable": runowBanana("rhart-image-n-2.1/text-to-image", false, 0),
    "nano-banana2-gemini31flash/image-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/image-to-image", true, 10),
    "nano-banana2-gemini31flash/text-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/text-to-image", false, 0),
    "nano-banana-pro/edit/economy": image("rhart-image-n-pro/edit", true, 10),
      "gpt-image-2.5/flare/image-to-image/stable-token": image("rhart-image-g-2.5-official-token/flare/edit", true, 10),
      "gpt-image-2.5/flare/image-to-image/economy": image("rhart-image-g-2.5/flare/image-to-image", true, 10),
      "nano-banana-2-lite/image-to-image/economy": image("rhart-image-n-g31-flash-lite/image-to-image", true, 10),
      "xai/grok-imagine-image/edit/stable": image("rhart-image-x-official/edit", false, 1),
      "seedream-v5-lite-图生图": image("seedream-v5-lite/image-to-image", true, 10),
      "悠船文生图-v8.1": { endpoint: "youchuan/text-to-image-v81", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [] },
      "xai/grok-imagine-image-quality/edit/stable": image("rhart-imagine-image-quality/edit", false, 1),
      "z-image-turbo/image-to-image": { endpoint: "rhart-image/z-image-turbo/image-to-image", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [{ name: "imageUrls", type: "image", required: true, multiple: false, max_num: 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] },
      "千问3.0Pro-图像编辑": image("alibaba/qwen-image-3.0-pro/image-edit", true, 3),
    }
  }
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localNewTaskId() { return "task-" + new Date().getTime() + "-" + Math.random().toString(16).slice(2, 10) }
  function localKeyFingerprint(k) {
    var s = String(k || "")
    if (!s) return ""
    var h1 = 0x811c9dc5 >>> 0, h2 = 0x1000193 >>> 0
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i)
      h1 = ((h1 ^ c) >>> 0); h1 = (h1 * 16777619) >>> 0
      h2 = ((h2 + c) >>> 0); h2 = (h2 * 2246822519) >>> 0
    }
    function hex8(n) { var x = (n >>> 0).toString(16); while (x.length < 8) x = "0" + x; return x }
    return hex8(h1) + hex8(h2)
  }
  function localIsRhAuthErr(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
      || s.indexOf("user not exist") >= 0 || s.indexOf('"code":301') >= 0
      || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"805"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
  }
  function localMapRhBizErr(parsed, raw) {
    var p = parsed || {}
    var code = String(p.errorCode || p.code || p.errCode || "")
    var msg = String(p.errorMsg || p.errorMessage || p.message || p.msg || p.error || raw || "")
    var hay = (code + " " + msg + " " + String(raw || "")).toLowerCase()
    if (code === "605" || hay.indexOf("insufficient") >= 0 || hay.indexOf("balance") >= 0 || hay.indexOf("余额") >= 0 || hay.indexOf("点数") >= 0 || hay.indexOf("积分") >= 0) {
      return { error: "rh_insufficient_balance", errorCode: code || "605", message: msg || "RunningHub 账户余额不足" }
    }
    if (hay.indexOf("content security audit") >= 0 || hay.indexOf("content moderation") >= 0 || hay.indexOf("内容安全审查") >= 0 || hay.indexOf("内容审查") >= 0 || hay.indexOf("审核未通过") >= 0) {
      return { error: "rh_content_audit", errorCode: code, message: msg || "内容审核未通过" }
    }
    if (code || msg) return { error: "rh_submit_failed", errorCode: code, message: msg || "RunningHub 提交失败" }
    return null
  }
  function localEnsureColl() {
    try { return $app.findCollectionByNameOrId("aigc_tasks") } catch (_) {}
    var col = new Collection({
      type: "base", name: "aigc_tasks",
      listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
      fields: [
        { name: "task_id", type: "text", required: true, max: 160 },
        { name: "rh_user_id", type: "text", max: 160 },
        { name: "rh_task_id", type: "text", max: 160 },
        { name: "model_name", type: "text", required: true, max: 64 },
        { name: "page", type: "text", max: 64 },
        { name: "prompt", type: "text", max: 5000 },
        { name: "status", type: "text", required: true, max: 32 },
        { name: "result_url", type: "text", max: 2048 },
        { name: "error_message", type: "text", max: 4000 },
        { name: "rating", type: "number", min: 0, max: 5 },
        { name: "favorite", type: "bool" },
        { name: "category", type: "text", max: 32 },
        { name: "note", type: "text", max: 1000 },
        { name: "created", type: "autodate", onCreate: true },
        { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
        { name: "consume_money", type: "text", max: 64 },
        { name: "consume_coins", type: "text", max: 64 },
        { name: "task_cost_time", type: "text", max: 64 },
        { name: "third_party_consume_money", type: "text", max: 64 },
      ],
      indexes: ["CREATE UNIQUE INDEX idx_aigc_tasks_task_id ON aigc_tasks (task_id)"],
    })
    $app.save(col)
    return $app.findCollectionByNameOrId("aigc_tasks")
  }
  function localBuildPayload(cfg, body) {
    var payload = { appCode: "vibex", vibexAppId: $os.getenv("VIBEX_APP_ID") || "app-90eebd229c094879877cff83d73a2b91" }
    var inputText = String(body.prompt || body.text || body.description || body.lyrics || "").trim()
    var primary = cfg.primary_input || null
    if (primary && primary.name) {
      var pname = String(primary.name)
      inputText = String(body[pname] || "").trim()
      if (primary.required && !inputText) {
        return { error: { status: 400, body: { error: "input_required", message: "请输入内容" } } }
      }
      if (inputText.length > 8000) inputText = inputText.substring(0, 8000)
      payload[pname] = inputText
    } else {
      if (inputText.length > 8000) inputText = inputText.substring(0, 8000)
    }
    var params = cfg.scalar_params || cfg.params || []
    for (var i = 0; i < params.length; i++) {
      var p = params[i] || {}
      var name = String(p.name || "")
      if (!name) continue
      var ptype = String(p.type || "string")
      var val
      if (ptype === "bool") {
        val = (body[name] === undefined || body[name] === null) ? !!p.default : !!body[name]
      } else if (ptype === "number") {
        val = (body[name] === undefined || body[name] === null) ? Number(p.default || 0) : Number(body[name])
      } else {
        val = String((body[name] === undefined || body[name] === null || body[name] === "") ? (p.default || "") : body[name])
        if (p.enum && p.enum.length && p.enum.indexOf(val) < 0) val = String(p.default || p.enum[0] || "")
      }
      if (ptype === "string" && !p.required && val === "empty") continue
      if (p.wire === "list") {
        payload[name] = Array.isArray(body[name]) ? body[name] : (val ? [val] : [])
      } else {
        payload[name] = val
      }
    }
    var media = cfg.media_params || []
    function cleanMediaUrl(v) {
      var s = String(v || "").trim()
      if (!s) return ""
      if (s.indexOf("data:") === 0) return null
      if (!/^https?:\/\//i.test(s)) return null
      return s
    }
    for (var j = 0; j < media.length; j++) {
      var m = media[j] || {}
      var mname = String(m.name || "")
      if (!mname) continue
      if (m.multiple) {
        if (m.required && (!Array.isArray(body[mname]) || !body[mname].length)) {
          return { error: { status: 400, body: { error: "media_required", message: "缺少必填媒体 " + mname } } }
        }
        if (Array.isArray(body[mname]) && body[mname].length) {
          var cleaned = []
          for (var mi = 0; mi < body[mname].length; mi++) {
            var cu = cleanMediaUrl(body[mname][mi])
            if (cu === null) return { error: { status: 400, body: { error: "media_url_required", message: "请先上传媒体并传入可访问的 URL: " + mname } } }
            if (cu) cleaned.push(cu)
          }
          if (cleaned.length) payload[mname] = cleaned
        }
      } else {
        if (m.required && !body[mname]) {
          return { error: { status: 400, body: { error: "media_required", message: "缺少必填媒体 " + mname } } }
        }
        if (body[mname]) {
          var su = cleanMediaUrl(body[mname])
          if (su === null) return { error: { status: 400, body: { error: "media_url_required", message: "请先上传媒体并传入可访问的 URL: " + mname } } }
          if (su) payload[mname] = su
        }
      }
    }
    if (cfg.payload_fields) {
      for (var extra in cfg.payload_fields) {
        if (Object.prototype.hasOwnProperty.call(cfg.payload_fields, extra)) payload[extra] = cfg.payload_fields[extra]
      }
    }
    return { payload: payload, input_text: inputText }
  }
  function localReportTaskIndex(f) {
    try {
      var base = ($os.getenv("VIBEX_CONTROL_URL") || "").replace(/\/+$/, "")
      var appId = (f && f.app_id) || $os.getenv("VIBEX_APP_ID")
      if (!base || !appId || !f || !f.task_id) return
      var headers = { "Content-Type": "application/json" }
      var tok = $os.getenv("VIBEX_TASK_INDEX_TOKEN")
      if (tok) headers.Authorization = "Bearer " + tok
      $http.send({
        url: base + "/api/app-task-index/upsert", method: "POST", headers: headers,
        body: JSON.stringify({
          app_id: appId, snapshot_id: f.snapshot_id || $os.getenv("VIBEX_PUBLISH_SNAPSHOT_ID") || null,
          task_id: String(f.task_id), rh_user_id: f.rh_user_id || null, rh_task_id: f.rh_task_id || null,
          status: f.status || "running", error_message: f.error_message || null,
        }),
        timeout: 5,
      })
    } catch (_) {}
  }
  try {
    var allowedModels = {"gpt-image-2-image-to-image-official-stable":{"endpoint":"rhart-image-g-2-official/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]","max_size":10}]},"gpt-image-2":{"endpoint":"rhart-image-g-2-official/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana2":{"endpoint":"rhart-image-n-g31-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"]}],"media_params":[]},"nano-banana2-gemini31flash-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"gpt-image-2-0-text-to-image-channel-low-price":{"endpoint":"rhart-image-g-2/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[]},"gpt-image-2-0-edit-channel-low-price":{"endpoint":"rhart-image-g-2/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"nano-banana-pro":{"endpoint":"rhart-image-n-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","3:2","2:3","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana-pro-edit-channel-low-price":{"endpoint":"rhart-image-n-pro/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana-text-to-image-channel-low-price":{"endpoint":"rhart-image-v1/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"3:4"}],"media_params":[]},"nano-banana-edit-channel-low-price":{"endpoint":"rhart-image-v1/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["empty","auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":5,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana2-gemini31flash-lite-text-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[]},"nano-banana2-gemini31flash-lite-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"grok-image-text-to-image-channel-low-price":{"endpoint":"rhart-image-g/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[]},"grok-image-image-to-image-channel-low-price":{"endpoint":"rhart-image-g/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"seedream-v4-5-text-to-image":{"endpoint":"seedream-v4.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[]},"seedream-v4-5-image-to-image":{"endpoint":"seedream-v4.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5.5-text-to-image":{"endpoint":"seedream-v5.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-flash-text-to-image":{"endpoint":"seedream-v5-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-pro-text-to-image":{"endpoint":"seedream-v5-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5.5-image-to-image":{"endpoint":"seedream-v5.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-flash-image-to-image":{"endpoint":"seedream-v5-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-pro-image-to-image":{"endpoint":"seedream-v5-pro/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"midjourney-text-to-image-v8-2-preview":{"endpoint":"youchuan/text-to-image-v82","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"chaos","required":false,"type":"number","default":0,"min":0,"max":100},{"name":"quality","required":false,"type":"string","enum":["1","4"],"default":"1"},{"name":"stylize","required":false,"type":"number","default":0,"min":0,"max":1000},{"name":"raw","required":false,"type":"bool","default":false},{"name":"iw","required":false,"type":"number","default":1,"min":0,"max":3},{"name":"sw","required":false,"type":"number","default":100,"min":0,"max":1000},{"name":"sv","required":false,"type":"number","default":6,"min":6,"max":6},{"name":"hd","required":true,"type":"bool","default":false}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20},{"name":"sref","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20}]},"qwen-image-3-0-pro-text-to-image":{"endpoint":"alibaba/qwen-image-3.0-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-pro-image-edit":{"endpoint":"alibaba/qwen-image-3.0-pro/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"BMP\",\"TIFF\",\"WEBP\",\"GIF\"]","max_size":10}]},"qwen-image-3-0-text-to-image":{"endpoint":"alibaba/qwen-image-3.0/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-image-edit":{"endpoint":"alibaba/qwen-image-3.0/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"seed","required":false,"type":"number","default":0,"min":0,"max":2147483647}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\",\"BMP\"]","max_size":10}]}}
    var body = e.requestInfo().body || {}
    var modelName = String(body.model || "").trim()
    // ===== 全能图片 V3 / V2.1 / 2.0 低价版走 runow 网页通道（CN 站）=====
    // 用 RH_RUNOW_TOKEN（网页登录态 Rh-Accesstoken，存 .env.local）直连
    // qc-service 的 quick-creation 接口，扣的是 CN 站账户现金余额。
    // 每款模型的 bindingId / skuId / 参数契约见本路由里的 localRunowBindings()。
    var rwTok = localRunowToken()
    var rwSpec = localRunowBindings()[modelName]
    if (!rwTok && rwSpec && /gpt-image-2\.6\/sunburst/i.test(modelName)) {
      return e.json(412, { error: "rh_login_required", message: "全能图片 G-2.6 高质量仅支持 runow 网页通道，请在 .env.local 配置 RH_RUNOW_TOKEN 后重启服务" })
    }
    if (rwTok && rwSpec) {
      try {
        var rwIsEdit = !!rwSpec.edit
        var rwPrompt = String(body.prompt || "").trim()
        if (!rwPrompt) return e.json(400, { error: "input_required", message: "请输入提示词" })
        var rwRawImgs = Array.isArray(body.imageUrls) ? body.imageUrls : (body.imageUrl ? [body.imageUrl] : [])
        var rwImgs = []
        if (rwIsEdit) {
          for (var rwi = 0; rwi < rwRawImgs.length; rwi++) {
            var rwu = String(rwRawImgs[rwi] || "").trim()
            if (/^https?:\/\//i.test(rwu)) rwImgs.push(rwu)
          }
          if (rwImgs.length > rwSpec.maxImages) rwImgs = rwImgs.slice(0, rwSpec.maxImages)
          if (!rwImgs.length) return e.json(400, { error: "media_required", message: "请先上传参考图" })
        }
        // 智能（auto / 空）：不传 aspectRatio，模型跟随参考图比例（目录里 aspectRatio required=false）
        var rwRatios = ["1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]
        var rwRatioRaw = String(body.aspectRatio || "").trim()
        var rwRatio = ""
        if (rwRatioRaw && rwRatioRaw !== "auto" && rwRatios.indexOf(rwRatioRaw) >= 0) rwRatio = rwRatioRaw
        var rwParams = { prompt: rwPrompt }
        if (rwSpec.style === "gptImage26") {
          // G-2.6 高质量（Sunburst）：没有 resolution / aspectRatio 字段，
          // 尺寸只走 size（auto 或 WxH），比例已由前端合成进 size。
          var rwSize = String(body.size || "auto").trim().toLowerCase()
          if (rwSize !== "auto" && !/^\d{2,4}x\d{2,4}$/.test(rwSize)) rwSize = "auto"
          var rwQuality = String(body.quality || "high").trim().toLowerCase()
          if (["auto", "low", "medium", "high", "xhigh", "max"].indexOf(rwQuality) < 0) rwQuality = "high"
          var rwComplexity = String(body.complexity || "low").trim().toLowerCase()
          if (["low", "medium", "high"].indexOf(rwComplexity) < 0) rwComplexity = "low"
          var rwBg26 = String(body.background || "auto").trim().toLowerCase()
          if (["auto", "transparent", "opaque"].indexOf(rwBg26) < 0) rwBg26 = "auto"
          var rwFmt26 = String(body.outputFormat || "png").trim().toLowerCase()
          if (["jpeg", "png", "webp"].indexOf(rwFmt26) < 0) rwFmt26 = "png"
          rwParams.size = rwSize
          rwParams.quality = rwQuality
          rwParams.complexity = rwComplexity
          rwParams.background = rwBg26
          rwParams.outputFormat = rwFmt26
        } else {
          // V3 是 1K/2K/4K/8K 大写；V2.1 / 2.0 低价版是 1k/2k/4k 小写。
          var rwRes
          if (rwSpec.style === "nanoV3") {
            rwRes = String(body.resolution || "2K").trim().toUpperCase()
            if (["1K", "2K", "4K", "8K"].indexOf(rwRes) < 0) rwRes = "2K"
          } else {
            rwRes = String(body.resolution || "2k").trim().toLowerCase()
            if (["1k", "2k", "4k"].indexOf(rwRes) < 0) rwRes = "2k"
          }
          rwParams.resolution = rwRes
          if (rwSpec.style === "nanoV3") {
            var rwFmt = String(body.outputFormat || "png").trim().toLowerCase()
            if (rwFmt !== "jpeg" && rwFmt !== "png") rwFmt = "png"
            var rwBg = String(body.background || "auto").trim().toLowerCase()
            if (["auto", "transparent", "opaque"].indexOf(rwBg) < 0) rwBg = "auto"
            rwParams.background = rwBg
            rwParams.outputFormat = rwFmt
            rwParams.thinkingLevel = "medium"
          } else if (rwSpec.style === "nanoBanana21") {
            var rwThink = String(body.thinkingLevel || "medium").trim().toLowerCase()
            if (["minimal", "medium", "high"].indexOf(rwThink) < 0) rwThink = "medium"
            rwParams.thinkingLevel = rwThink
          }
          if (rwRatio) rwParams.aspectRatio = rwRatio
        }
        if (rwImgs.length) rwParams.imageUrls = rwImgs
        var rwCreate = {
          categoryId: "IMAGE",
          bindingId: rwSpec.bindingId,
          skuId: rwSpec.skuId,
          generateCount: 1,
          clientRequestId: "zx-" + new Date().getTime() + "-" + Math.random().toString(16).slice(2, 10),
          params: rwParams
        }
        var rwHeaders = {
          "Authorization": "Bearer " + rwTok,
          "Content-Type": "application/json",
          "Accept": "application/json, text/plain, */*",
          "User-Language": "zh_CN",
          "x-rh-lang": "zh",
          "Referer": "https://www.runninghub.cn/runow/",
          "Origin": "https://www.runninghub.cn",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36"
        }
        var rwPrepRes = $http.send({ url: "https://www.runninghub.cn/qc-service/task/quick-creation/prepare", method: "POST", headers: rwHeaders, body: JSON.stringify(rwCreate), timeout: 45 })
        var rwPrepRaw = (rwPrepRes && typeof rwPrepRes.raw === "string") ? rwPrepRes.raw : ""
        var rwPrep = null; try { rwPrep = JSON.parse(rwPrepRaw) } catch (_) {}
        if (!rwPrep || rwPrep.code !== 0 || !rwPrep.data || !rwPrep.data.prepareToken) {
          var rwPmsg = (rwPrep && rwPrep.msg) ? String(rwPrep.msg) : ("HTTP " + (rwPrepRes ? rwPrepRes.statusCode : 0))
          if (/TOKEN_MISSION|token|401/i.test(rwPmsg) || (rwPrepRes && rwPrepRes.statusCode === 401)) {
            return e.json(412, { error: "rh_login_required", message: "RunningHub runow 网页登录态已过期，请更新 .env.local 里的 RH_RUNOW_TOKEN 后重启" })
          }
          return e.json(502, { error: "runow_prepare_failed", message: "runow 提交前校验失败：" + rwPmsg })
        }
        var rwFee = rwPrep.data.feePreview || {}
        if (rwFee.passed === false) {
          var rwFmsg = rwFee.errorMessage ? String(rwFee.errorMessage) : "RunningHub 账户余额不足或参数不被接受"
          return e.json(402, { error: "runow_quote_rejected", message: "RunningHub 拒绝了本次生成：" + rwFmsg })
        }
        var rwCommitBody = { prepareToken: rwPrep.data.prepareToken, createRequest: rwCreate, quoteId: rwPrep.data.quoteId || rwPrep.data.prepareToken }
        var rwComRes = $http.send({ url: "https://www.runninghub.cn/qc-service/task/quick-creation/commit", method: "POST", headers: rwHeaders, body: JSON.stringify(rwCommitBody), timeout: 60 })
        var rwComRaw = (rwComRes && typeof rwComRes.raw === "string") ? rwComRes.raw : ""
        var rwCom = null; try { rwCom = JSON.parse(rwComRaw) } catch (_) {}
        if (!rwCom || rwCom.code !== 0 || !rwCom.data || !rwCom.data.taskId) {
          var rwCmsg = (rwCom && rwCom.msg) ? String(rwCom.msg) : ("HTTP " + (rwComRes ? rwComRes.statusCode : 0))
          if (/TOKEN_MISSION|token|401/i.test(rwCmsg) || (rwComRes && rwComRes.statusCode === 401)) {
            return e.json(412, { error: "rh_login_required", message: "RunningHub runow 网页登录态已过期，请更新 .env.local 里的 RH_RUNOW_TOKEN 后重启" })
          }
          return e.json(502, { error: "runow_commit_failed", message: "runow 提交生成失败：" + rwCmsg })
        }
        var rwTaskId = String(rwCom.data.taskId)
        // 前端可传 clientTaskId（换衣等模块用它做本地历史条目的 id），
        // 这样数据库记录与前端历史共用同一个 task_id，刷新后能按它续查/回填结果。
        var rwLocalTaskId = /^task-\d+-[a-z0-9]+(?:-b\d+)?$/.test(String(body.clientTaskId || ""))
          ? String(body.clientTaskId) : localNewTaskId()
        var rwCash = (rwFee.requiredCashAmount != null) ? String(rwFee.requiredCashAmount) : ""
        try {
          var rwColl = localEnsureColl()
          var rwRec = new Record(rwColl)
          rwRec.set("task_id", rwLocalTaskId); rwRec.set("rh_task_id", rwTaskId); rwRec.set("model_name", modelName)
          rwRec.set("rh_user_id", "runow"); rwRec.set("page", String(body.page || "")); rwRec.set("prompt", rwPrompt)
          rwRec.set("status", "running"); rwRec.set("note", "runow")
          rwRec.set("third_party_consume_money", rwCash)
          $app.save(rwRec)
        } catch (_) {}
        return e.json(200, { ok: true, taskId: rwLocalTaskId, rhTaskId: rwTaskId, status: "running", model: modelName })
      } catch (rwErr) {
        var rwEmsg = String(rwErr && rwErr.message || rwErr)
        return e.json(502, { error: "runow_submit_error", message: rwEmsg.substring(0, 300) })
      }
    }

    var key = localReadKey(e)
    if (!key) return e.json(412, { error: "rh_login_required", message: "请用右上角按钮登录 RunningHub" })
    // 动态目录模型必须和静态 allowlist 使用同一解析链路；静态表仅作为兜底。
    var cfg = modelName ? (allowedModels[modelName] || localExtraModels()[modelName]) : null
    if (!cfg) return e.json(400, { error: "model_not_allowed", message: "AIGC 模型未在服务端 allowlist 中启用", model: modelName })

    var built = localBuildPayload(cfg, body)
    if (built.error) return e.json(built.error.status, built.error.body)
    var payload = built.payload
    var inputText = built.input_text || ""
    var endpoint = String(cfg.endpoint || "")
    if (!endpoint) return e.json(500, { error: "model_endpoint_missing", message: "模型 endpoint 未配置", fingerprint: modelName })
    if (endpoint.charAt(0) !== "/") endpoint = "/openapi/v2/" + endpoint.replace(/^\/?openapi\/v2\//, "")

    var res = $http.send({
      url: ((String((e.requestInfo().headers || {})["x_rh_region"] || (e.requestInfo().headers || {})["X-Rh-Region"] || "cn").toLowerCase() === "intl") ? "https://www.runninghub.ai" : "https://www.runninghub.cn") + endpoint, method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(payload), timeout: 30,
    })
    var rawBody = (res && typeof res.raw === "string") ? res.raw : ""
    if (localIsRhAuthErr(rawBody)) return e.json(412, { error: "rh_login_required", message: "RunningHub 登录态已过期" })
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      var em = "RH HTTP " + (res ? res.statusCode : 0) + " " + rawBody.substring(0, 200)
      return e.json(502, { error: "rh_submit_failed", message: em, fingerprint: em.substring(0, 80) })
    }
    var parsed = null; try { parsed = JSON.parse(rawBody) } catch (_) {}
    if (!parsed || !parsed.taskId) {
      var bizErr = localMapRhBizErr(parsed, rawBody)
      if (bizErr) return e.json(200, bizErr)
      var bm = "RH bad JSON: " + rawBody.substring(0, 200)
      return e.json(502, { error: "rh_submit_bad_json", message: bm, fingerprint: bm.substring(0, 80) })
    }
    var rhTaskId = String(parsed.taskId)
    var localTaskId = /^task-\d+-[a-z0-9]+(?:-b\d+)?$/.test(String(body.clientTaskId || ""))
      ? String(body.clientTaskId) : localNewTaskId()
    try {
      var coll = localEnsureColl()
      var rec = new Record(coll)
      rec.set("task_id", localTaskId); rec.set("rh_task_id", rhTaskId); rec.set("model_name", modelName)
      rec.set("rh_user_id", localKeyFingerprint(key))
      rec.set("page", String(body.page || "")); rec.set("prompt", inputText); rec.set("status", "running")
      $app.save(rec)
    } catch (_) {}
    localReportTaskIndex({ task_id: localTaskId, rh_task_id: rhTaskId, rh_user_id: localKeyFingerprint(key), status: "running" })
    return e.json(200, { ok: true, taskId: localTaskId, rhTaskId: rhTaskId, status: "running", model: modelName })
  } catch (err) {
    var msg = String(err && err.message || err)
    if (localIsRhAuthErr(msg)) return e.json(412, { error: "rh_login_required", message: "RunningHub 登录态已过期" })
    return e.json(500, { error: "aigc_submit_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

// 价格预估: 用和 /submit 完全相同的 payload 构造逻辑, 换成 RH 的 price-preview 端点
// (POST /openapi/v2/price-preview/<原端点>)。任何失败都返回 { ok: false }, 不抛错、不 412
// 阻塞生成流程 —— 前端只应隐藏价格徽标, 不应因为预估失败拦住用户点击生成按钮。
routerAdd("POST", "/api/aigc/price-preview", function (e) {
  // runow 网页通道（quick-creation）的真实商品/SKU 映射。
  // JSVM 路由回调里不能可靠读取文件顶层的 var，所以映射直接声明在路由内部。
  // 来源：runow /qc-service/api/qc/v2/models，必须与前端 runowChannel.ts 保持一致。
  function localRunowBindings() {
    return {
      "google/nano-banana-3/edit": { bindingId: "2130673471095262976", skuId: "2130660904784318208", edit: true, style: "nanoV3", maxImages: 14 },
      "google/nano-banana-3/text-to-image": { bindingId: "2130673465428758272", skuId: "2130660845527110144", edit: false, style: "nanoV3", maxImages: 0 },
      "nano-banana-2.1/image-to-image-official-stable": { bindingId: "2111016845669699585", skuId: "2134101400000200002", edit: true, style: "nanoBanana21", maxImages: 14 },
      "nano-banana-2.1/text-to-image-official-stable": { bindingId: "2111016407234908162", skuId: "2134101400000200001", edit: false, style: "nanoBanana21", maxImages: 0 },
      "nano-banana2-gemini31flash/image-to-image-channel-low-price": { bindingId: "2043951705349238786", skuId: "2027196343409463297", edit: true, style: "nanoBanana2Low", maxImages: 10 },
      "nano-banana2-gemini31flash/text-to-image-channel-low-price": { bindingId: "2043954826653806594", skuId: "2027192837726294017", edit: false, style: "nanoBanana2Low", maxImages: 0 },
      // 全能图片 G-2.6-高质量（Sunburst）：尺寸走 size（auto 或 WxH），最多 16 张参考图
      "gpt-image-2.6/sunburst/image-to-image-official-stable-token": { bindingId: "2119678979312062465", skuId: "2134110200000200008", edit: true, style: "gptImage26", maxImages: 16 },
      "gpt-image-2.6/sunburst/text-to-image-official-stable-token": { bindingId: "2119679406258655233", skuId: "2134110200000200007", edit: false, style: "gptImage26", maxImages: 0 },
    }
  }
  function localExtraModels() {
    var image = function (endpoint, multiple, maxNum) { return { endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [{ name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] }, { name: "aspectRatio", type: "string", required: false, default: "1:1", enum: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] }], media_params: [{ name: multiple ? "imageUrls" : "imageUrl", type: "image", required: true, multiple: multiple, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] } }
  // V2.1 / 2.0 低价版在 runow 通道里用小写分辨率 + 14 档比例；无参考图时不能声明 imageUrls
  var runowBanana = function (endpoint, withImage, maxNum) {
    return {
      endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] },
        { name: "aspectRatio", type: "string", required: false, default: "3:4", enum: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "1:4", "4:1", "1:8", "8:1"] },
      ],
      media_params: withImage ? [{ name: "imageUrls", type: "image", required: true, multiple: true, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] : [],
    }
  }
    return {
      "nano-banana-2.1/image-to-image-official-stable": runowBanana("rhart-image-n-2.1/image-to-image", true, 14),
    "nano-banana-2.1/text-to-image-official-stable": runowBanana("rhart-image-n-2.1/text-to-image", false, 0),
    "nano-banana2-gemini31flash/image-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/image-to-image", true, 10),
    "nano-banana2-gemini31flash/text-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/text-to-image", false, 0),
    "nano-banana-pro/edit/economy": image("rhart-image-n-pro/edit", true, 10),
      "gpt-image-2.5/flare/image-to-image/stable-token": image("rhart-image-g-2.5-official-token/flare/edit", true, 10),
      "gpt-image-2.5/flare/image-to-image/economy": image("rhart-image-g-2.5/flare/image-to-image", true, 10),
      "nano-banana-2-lite/image-to-image/economy": image("rhart-image-n-g31-flash-lite/image-to-image", true, 10),
      "xai/grok-imagine-image/edit/stable": image("rhart-image-x-official/edit", false, 1),
      "seedream-v5-lite-图生图": image("seedream-v5-lite/image-to-image", true, 10),
      "悠船文生图-v8.1": { endpoint: "youchuan/text-to-image-v81", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [] },
      "xai/grok-imagine-image-quality/edit/stable": image("rhart-imagine-image-quality/edit", false, 1),
      "z-image-turbo/image-to-image": { endpoint: "rhart-image/z-image-turbo/image-to-image", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [{ name: "imageUrls", type: "image", required: true, multiple: false, max_num: 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] },
      "千问3.0Pro-图像编辑": image("alibaba/qwen-image-3.0-pro/image-edit", true, 3),
    }
  }
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localIsRhAuthErr(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
      || s.indexOf("user not exist") >= 0 || s.indexOf('"code":301') >= 0
      || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"805"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
  }
  function localBuildPayload(cfg, body) {
    var payload = { appCode: "vibex", vibexAppId: $os.getenv("VIBEX_APP_ID") || "app-90eebd229c094879877cff83d73a2b91" }
    var inputText = String(body.prompt || body.text || body.description || body.lyrics || "").trim()
    var primary = cfg.primary_input || null
    if (primary && primary.name) {
      var pname = String(primary.name)
      inputText = String(body[pname] || "").trim()
      if (inputText.length > 8000) inputText = inputText.substring(0, 8000)
      payload[pname] = inputText
    } else {
      if (inputText.length > 8000) inputText = inputText.substring(0, 8000)
    }
    var params = cfg.scalar_params || cfg.params || []
    for (var i = 0; i < params.length; i++) {
      var p = params[i] || {}
      var name = String(p.name || "")
      if (!name) continue
      var ptype = String(p.type || "string")
      var val
      if (ptype === "bool") {
        val = (body[name] === undefined || body[name] === null) ? !!p.default : !!body[name]
      } else if (ptype === "number") {
        val = (body[name] === undefined || body[name] === null) ? Number(p.default || 0) : Number(body[name])
      } else {
        val = String((body[name] === undefined || body[name] === null || body[name] === "") ? (p.default || "") : body[name])
        if (p.enum && p.enum.length && p.enum.indexOf(val) < 0) val = String(p.default || p.enum[0] || "")
      }
      if (ptype === "string" && !p.required && val === "empty") continue
      if (p.wire === "list") {
        var bv = body[name]
        var bvArr = bv && (Object.prototype.toString.call(bv) === "[object Array]" || typeof bv.length === "number")
        payload[name] = bvArr ? bv : (val ? [val] : [])
      } else {
        payload[name] = val
      }
    }
    var media = cfg.media_params || []
    function cleanMediaUrl(v) {
      var s = String(v || "").trim()
      if (!s) return ""
      if (s.indexOf("data:") === 0) return null
      if (!/^https?:\/\//i.test(s)) return null
      return s
    }
    for (var j = 0; j < media.length; j++) {
      var m = media[j] || {}
      var mname = String(m.name || "")
      if (!mname) continue
      if (m.multiple) {
        var arr = body[mname]
        var isArr = arr && (Object.prototype.toString.call(arr) === "[object Array]" || typeof arr.length === "number")
        if (isArr && arr.length) {
          var cleaned = []
          for (var mi = 0; mi < arr.length; mi++) {
            var cu = cleanMediaUrl(arr[mi])
            if (cu) cleaned.push(cu)
          }
          if (cleaned.length) payload[mname] = cleaned
        }
      } else if (body[mname]) {
        var su = cleanMediaUrl(body[mname])
        if (su) payload[mname] = su
      }
    }
    if (cfg.payload_fields) {
      for (var extra in cfg.payload_fields) {
        if (Object.prototype.hasOwnProperty.call(cfg.payload_fields, extra)) payload[extra] = cfg.payload_fields[extra]
      }
    }
    return payload
  }
  try {
    var allowedModels = {"gpt-image-2-image-to-image-official-stable":{"endpoint":"rhart-image-g-2-official/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]","max_size":10}]},"gpt-image-2":{"endpoint":"rhart-image-g-2-official/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana2":{"endpoint":"rhart-image-n-g31-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"]}],"media_params":[]},"nano-banana2-gemini31flash-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"gpt-image-2-0-text-to-image-channel-low-price":{"endpoint":"rhart-image-g-2/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[]},"gpt-image-2-0-edit-channel-low-price":{"endpoint":"rhart-image-g-2/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"nano-banana-pro":{"endpoint":"rhart-image-n-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","3:2","2:3","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana-pro-edit-channel-low-price":{"endpoint":"rhart-image-n-pro/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana-text-to-image-channel-low-price":{"endpoint":"rhart-image-v1/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"3:4"}],"media_params":[]},"nano-banana-edit-channel-low-price":{"endpoint":"rhart-image-v1/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["empty","auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":5,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana2-gemini31flash-lite-text-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[]},"nano-banana2-gemini31flash-lite-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"grok-image-text-to-image-channel-low-price":{"endpoint":"rhart-image-g/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[]},"grok-image-image-to-image-channel-low-price":{"endpoint":"rhart-image-g/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"seedream-v4-5-text-to-image":{"endpoint":"seedream-v4.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[]},"seedream-v4-5-image-to-image":{"endpoint":"seedream-v4.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5.5-text-to-image":{"endpoint":"seedream-v5.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-flash-text-to-image":{"endpoint":"seedream-v5-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-pro-text-to-image":{"endpoint":"seedream-v5-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5.5-image-to-image":{"endpoint":"seedream-v5.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-flash-image-to-image":{"endpoint":"seedream-v5-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-pro-image-to-image":{"endpoint":"seedream-v5-pro/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"midjourney-text-to-image-v8-2-preview":{"endpoint":"youchuan/text-to-image-v82","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"chaos","required":false,"type":"number","default":0,"min":0,"max":100},{"name":"quality","required":false,"type":"string","enum":["1","4"],"default":"1"},{"name":"stylize","required":false,"type":"number","default":0,"min":0,"max":1000},{"name":"raw","required":false,"type":"bool","default":false},{"name":"iw","required":false,"type":"number","default":1,"min":0,"max":3},{"name":"sw","required":false,"type":"number","default":100,"min":0,"max":1000},{"name":"sv","required":false,"type":"number","default":6,"min":6,"max":6},{"name":"hd","required":true,"type":"bool","default":false}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20},{"name":"sref","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20}]},"qwen-image-3-0-pro-text-to-image":{"endpoint":"alibaba/qwen-image-3.0-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-pro-image-edit":{"endpoint":"alibaba/qwen-image-3.0-pro/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"BMP\",\"TIFF\",\"WEBP\",\"GIF\"]","max_size":10}]},"qwen-image-3-0-text-to-image":{"endpoint":"alibaba/qwen-image-3.0/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-image-edit":{"endpoint":"alibaba/qwen-image-3.0/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"seed","required":false,"type":"number","default":0,"min":0,"max":2147483647}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\",\"BMP\"]","max_size":10}]}}
    var key = localReadKey(e)
    if (!key) return e.json(200, { ok: false, message: "rh_login_required" })
    var body = {}
    try {
      var ri = e.requestInfo() || {}
      body = ri.body || {}
      if (typeof body === "string") {
        try { body = JSON.parse(body) } catch (_) { body = {} }
      }
      if (!body || typeof body !== "object") body = {}
    } catch (_) { body = {} }
    var modelName = String(body.model || "").trim()
    var cfg = modelName ? (allowedModels[modelName] || localExtraModels()[modelName]) : null
    if (!cfg) return e.json(200, { ok: false, reason: "model_not_allowed", message: "model_not_allowed" })
    var endpoint = String(cfg.endpoint || "")
    if (!endpoint) return e.json(200, { ok: false, message: "model_endpoint_missing" })
    if (endpoint.charAt(0) !== "/") endpoint = "/openapi/v2/" + endpoint.replace(/^\/?openapi\/v2\//, "")
    var previewEndpoint = endpoint.replace("/openapi/v2/", "/openapi/v2/price-preview/")
    var payload = {}
    try { payload = localBuildPayload(cfg, body) || {} } catch (buildErr) {
      return e.json(200, { ok: false, reason: "invalid_parameter", message: "price_preview_bad_payload" })
    }

    var res = null
    var rawBody = ""
    try {
      res = $http.send({
      url: ((String((e.requestInfo().headers || {})["x_rh_region"] || (e.requestInfo().headers || {})["X-Rh-Region"] || "cn").toLowerCase() === "intl") ? "https://www.runninghub.ai" : "https://www.runninghub.cn") + previewEndpoint, method: "POST",
        headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify(payload), timeout: 15,
      })
      rawBody = (res && typeof res.raw === "string") ? res.raw : ""
    } catch (httpErr) {
      return e.json(200, { ok: false, reason: "rh_network_error", message: "price_preview_unavailable" })
    }
    if (localIsRhAuthErr(rawBody)) return e.json(200, { ok: false, reason: "rh_auth_failed", message: "rh_login_required" })
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      return e.json(200, { ok: false, reason: "price_endpoint_not_supported", message: "price_preview_unavailable" })
    }
    var parsed = null; try { parsed = JSON.parse(rawBody) } catch (_) {}
    if (!parsed || parsed.errorCode) {
      return e.json(200, { ok: false, reason: "rh_price_unavailable", message: (parsed && parsed.errorMessage) || "price_preview_unavailable" })
    }
    return e.json(200, {
      ok: true,
      estimatedPrice: parsed.estimatedPrice,
      currency: parsed.currency || "CNY",
      priceText: parsed.priceText || "",
      freeLimit: !!parsed.freeLimit,
      isFreeThisCall: !!parsed.isFreeThisCall,
    })
  } catch (err) {
    // 契约：询价失败永不 5xx，避免预览错误面板误报
    try { return e.json(200, { ok: false, reason: "rh_price_unavailable", message: "price_preview_error" }) } catch (_) {}
    return e.json(200, { ok: false, reason: "rh_price_unavailable", message: "price_preview_error" })
  }
})

routerAdd("POST", "/api/aigc/jobs/{jobId}/poll", function (e) {
  function localRunowToken() {
    var t = ""
    try { t = String($os.getenv("RH_RUNOW_TOKEN") || "").trim() } catch (_) {}
    if (t) return t
    var paths = ["pb_data/runow_token.txt", "pocketbase/pb_data/runow_token.txt"]
    try { var dd = String($app.dataDir() || ""); if (dd) paths.unshift(dd + "/runow_token.txt") } catch (_) {}
    for (var pi = 0; pi < paths.length; pi++) {
      try {
        var raw = $os.readFile(paths[pi])
        if (typeof raw === "string") { t = raw.trim(); if (t) return t }
        else if (raw && raw.length) {
          var s = ""
          for (var i = 0; i < raw.length; i++) s += String.fromCharCode(raw[i])
          t = s.trim(); if (t) return t
        }
      } catch (_) {}
    }
    return ""
  }
  // ===== runow 网页通道轮询（全能图片V3）：记录 note=runow 时走 qc-service batchStatus =====
  try {
    var __rwJobId = e.request.pathValue("jobId")
    if (__rwJobId) {
      var __rwRec = null
      try { __rwRec = $app.findFirstRecordByFilter("aigc_tasks", "task_id = {:tid}", { tid: __rwJobId }) } catch (_) {}
      if (__rwRec && __rwRec.getString("note") === "runow") {
        var __rwModel = __rwRec.getString("model_name")
        var __rwTok = localRunowToken()
        var __rwUsage = { consumeMoney: null, consumeCoins: null, taskCostTime: null, thirdPartyConsumeMoney: __rwRec.getString("third_party_consume_money") || null }
        if (!__rwTok) return e.json(200, { ok: true, taskId: __rwJobId, status: "FAILED", outputs: [], error: "runow 登录令牌缺失：请在 .env.local 配置 RH_RUNOW_TOKEN（Rh-Accesstoken）后重启", model: __rwModel })
        var __rwTask = __rwRec.getString("rh_task_id")
        if (!__rwTask) return e.json(200, { ok: true, taskId: __rwJobId, status: "RUNNING", outputs: [], model: __rwModel })
        var __rwRes = $http.send({
          url: "https://www.runninghub.cn/qc-service/task/quick-creation/batchStatus",
          method: "POST",
          headers: {
            "Authorization": "Bearer " + __rwTok,
            "Content-Type": "application/json",
            "Accept": "application/json, text/plain, */*",
            "User-Language": "zh_CN",
            "x-rh-lang": "zh",
            "Referer": "https://www.runninghub.cn/runow/",
            "Origin": "https://www.runninghub.cn",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36"
          },
          body: JSON.stringify({ taskIds: [__rwTask] }),
          timeout: 30
        })
        var __rwRaw = (__rwRes && typeof __rwRes.raw === "string") ? __rwRes.raw : ""
        var __rwData = null; try { __rwData = JSON.parse(__rwRaw) } catch (_) {}
        if (!__rwData) return e.json(200, { ok: true, taskId: __rwJobId, status: "RUNNING", outputs: [], model: __rwModel, usage: __rwUsage })
        if (__rwData.code !== 0) {
          var __rwMsg = String(__rwData.msg || ("code " + __rwData.code))
          if (/TOKEN_MISSION|token|401/i.test(__rwMsg)) {
            try { __rwRec.set("status", "failed"); __rwRec.set("error_message", "runow 登录态已过期，请更新 RH_RUNOW_TOKEN"); $app.save(__rwRec) } catch (_) {}
            return e.json(200, { ok: true, taskId: __rwJobId, status: "FAILED", outputs: [], error: "runow 登录态已过期，请更新 .env.local 里的 RH_RUNOW_TOKEN 后重启", model: __rwModel, usage: __rwUsage })
          }
          return e.json(200, { ok: true, taskId: __rwJobId, status: "RUNNING", outputs: [], model: __rwModel, usage: __rwUsage })
        }
        var __rwList = __rwData.data || []
        var __rwOne = __rwList.length ? __rwList[0] : null
        if (!__rwOne) return e.json(200, { ok: true, taskId: __rwJobId, status: "RUNNING", outputs: [], model: __rwModel, usage: __rwUsage })
        var __rwStatus = String(__rwOne.taskStatus || "RUNNING").toUpperCase()
        if (__rwStatus === "SUCCESS") {
          var __rwOutputs = []
          var __rwOuts = __rwOne.outputList || []
          for (var __rwo = 0; __rwo < __rwOuts.length; __rwo++) {
            var __rwItem = __rwOuts[__rwo] || {}
            var __rwUrl = String(__rwItem.fileUrl || __rwItem.filePreviewUrl || __rwItem.url || "")
            if (__rwUrl) __rwOutputs.push({ url: __rwUrl, type: "image" })
          }
          if (__rwOutputs.length) {
            try {
              __rwRec.set("status", "success")
              __rwRec.set("result_url", __rwOutputs[0].url.substring(0, 2048))
              if (__rwOne.taskCostTime != null) __rwRec.set("task_cost_time", String(__rwOne.taskCostTime))
              $app.save(__rwRec)
            } catch (_) {}
            return e.json(200, { ok: true, taskId: __rwJobId, status: "SUCCESS", outputs: __rwOutputs, model: __rwModel, usage: __rwUsage })
          }
          return e.json(200, { ok: true, taskId: __rwJobId, status: "RUNNING", outputs: [], model: __rwModel, usage: __rwUsage })
        }
        if (__rwStatus === "FAILED" || __rwStatus === "FAIL" || __rwStatus === "CANCEL" || __rwStatus === "CANCELLED") {
          var __rwErr = String(__rwOne.taskResultDesc || __rwOne.errorMessage || __rwOne.errorType || "runow task failed")
          try { __rwRec.set("status", "failed"); __rwRec.set("error_message", __rwErr.substring(0, 4000)); $app.save(__rwRec) } catch (_) {}
          return e.json(200, { ok: true, taskId: __rwJobId, status: "FAILED", outputs: [], error: __rwErr, model: __rwModel, usage: __rwUsage })
        }
        return e.json(200, { ok: true, taskId: __rwJobId, status: "RUNNING", outputs: [], model: __rwModel, usage: __rwUsage })
      }
    }
  } catch (__rwPollErr) {
    try { $app.logger().error("runow_poll_error: " + String(__rwPollErr && __rwPollErr.message || __rwPollErr)) } catch (_) {}
  }
  // runow 网页通道（quick-creation）的真实商品/SKU 映射。
  // JSVM 路由回调里不能可靠读取文件顶层的 var，所以映射直接声明在路由内部。
  // 来源：runow /qc-service/api/qc/v2/models，必须与前端 runowChannel.ts 保持一致。
  function localRunowBindings() {
    return {
      "google/nano-banana-3/edit": { bindingId: "2130673471095262976", skuId: "2130660904784318208", edit: true, style: "nanoV3", maxImages: 14 },
      "google/nano-banana-3/text-to-image": { bindingId: "2130673465428758272", skuId: "2130660845527110144", edit: false, style: "nanoV3", maxImages: 0 },
      "nano-banana-2.1/image-to-image-official-stable": { bindingId: "2111016845669699585", skuId: "2134101400000200002", edit: true, style: "nanoBanana21", maxImages: 14 },
      "nano-banana-2.1/text-to-image-official-stable": { bindingId: "2111016407234908162", skuId: "2134101400000200001", edit: false, style: "nanoBanana21", maxImages: 0 },
      "nano-banana2-gemini31flash/image-to-image-channel-low-price": { bindingId: "2043951705349238786", skuId: "2027196343409463297", edit: true, style: "nanoBanana2Low", maxImages: 10 },
      "nano-banana2-gemini31flash/text-to-image-channel-low-price": { bindingId: "2043954826653806594", skuId: "2027192837726294017", edit: false, style: "nanoBanana2Low", maxImages: 0 },
      // 全能图片 G-2.6-高质量（Sunburst）：尺寸走 size（auto 或 WxH），最多 16 张参考图
      "gpt-image-2.6/sunburst/image-to-image-official-stable-token": { bindingId: "2119678979312062465", skuId: "2134110200000200008", edit: true, style: "gptImage26", maxImages: 16 },
      "gpt-image-2.6/sunburst/text-to-image-official-stable-token": { bindingId: "2119679406258655233", skuId: "2134110200000200007", edit: false, style: "gptImage26", maxImages: 0 },
    }
  }
  function localExtraModels() {
    var image = function (endpoint, multiple, maxNum) { return { endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [{ name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] }, { name: "aspectRatio", type: "string", required: false, default: "1:1", enum: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] }], media_params: [{ name: multiple ? "imageUrls" : "imageUrl", type: "image", required: true, multiple: multiple, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] } }
  // V2.1 / 2.0 低价版在 runow 通道里用小写分辨率 + 14 档比例；无参考图时不能声明 imageUrls
  var runowBanana = function (endpoint, withImage, maxNum) {
    return {
      endpoint: endpoint, output_type: "image", primary_input: { name: "prompt", required: true },
      scalar_params: [
        { name: "resolution", type: "string", required: false, default: "2k", enum: ["1k", "2k", "4k"] },
        { name: "aspectRatio", type: "string", required: false, default: "3:4", enum: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "1:4", "4:1", "1:8", "8:1"] },
      ],
      media_params: withImage ? [{ name: "imageUrls", type: "image", required: true, multiple: true, max_num: maxNum || 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] : [],
    }
  }
    return {
      "nano-banana-2.1/image-to-image-official-stable": runowBanana("rhart-image-n-2.1/image-to-image", true, 14),
    "nano-banana-2.1/text-to-image-official-stable": runowBanana("rhart-image-n-2.1/text-to-image", false, 0),
    "nano-banana2-gemini31flash/image-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/image-to-image", true, 10),
    "nano-banana2-gemini31flash/text-to-image-channel-low-price": runowBanana("rhart-image-n-g31-flash/text-to-image", false, 0),
    "nano-banana-pro/edit/economy": image("rhart-image-n-pro/edit", true, 10),
      "gpt-image-2.5/flare/image-to-image/stable-token": image("rhart-image-g-2.5-official-token/flare/edit", true, 10),
      "gpt-image-2.5/flare/image-to-image/economy": image("rhart-image-g-2.5/flare/image-to-image", true, 10),
      "nano-banana-2-lite/image-to-image/economy": image("rhart-image-n-g31-flash-lite/image-to-image", true, 10),
      "xai/grok-imagine-image/edit/stable": image("rhart-image-x-official/edit", false, 1),
      "seedream-v5-lite-图生图": image("seedream-v5-lite/image-to-image", true, 10),
      "悠船文生图-v8.1": { endpoint: "youchuan/text-to-image-v81", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [] },
      "xai/grok-imagine-image-quality/edit/stable": image("rhart-imagine-image-quality/edit", false, 1),
      "z-image-turbo/image-to-image": { endpoint: "rhart-image/z-image-turbo/image-to-image", output_type: "image", primary_input: { name: "prompt", required: true }, scalar_params: [], media_params: [{ name: "imageUrls", type: "image", required: true, multiple: false, max_num: 1, accept: "[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]", max_size: 30 }] },
      "千问3.0Pro-图像编辑": image("alibaba/qwen-image-3.0-pro/image-edit", true, 3),
    }
  }
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localIsRhAuthErr(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
      || s.indexOf("user not exist") >= 0 || s.indexOf('"code":301') >= 0
      || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"805"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
  }
  function localNormalizeOutputUrl(rawUrl) {
    // 不要改写成 xiaoyaoyou：国际站成片在该 CDN 上会 404
    if (!rawUrl) return rawUrl
    var u = String(rawUrl)
    var qIdx = u.indexOf("?"); var path = qIdx >= 0 ? u.substring(0, qIdx) : u; var query = qIdx >= 0 ? u.substring(qIdx) : ""
    try { path = encodeURI(decodeURI(path)) } catch (_) {}
    return path + query
  }
  function localReportTaskIndex(f) {
    try {
      var base = ($os.getenv("VIBEX_CONTROL_URL") || "").replace(/\/+$/, "")
      var appId = (f && f.app_id) || $os.getenv("VIBEX_APP_ID")
      if (!base || !appId || !f || !f.task_id) return
      var headers = { "Content-Type": "application/json" }
      var tok = $os.getenv("VIBEX_TASK_INDEX_TOKEN")
      if (tok) headers.Authorization = "Bearer " + tok
      $http.send({
        url: base + "/api/app-task-index/upsert", method: "POST", headers: headers,
        body: JSON.stringify({
          app_id: appId, snapshot_id: f.snapshot_id || $os.getenv("VIBEX_PUBLISH_SNAPSHOT_ID") || null,
          task_id: String(f.task_id), rh_user_id: f.rh_user_id || null, rh_task_id: f.rh_task_id || null,
          status: f.status || "running", error_message: f.error_message || null,
        }),
        timeout: 5,
      })
    } catch (_) {}
  }
  // RH /openapi/v2/query 终态响应里的 usage 是真实扣费明细 (thirdPartyConsumeMoney 通常是实付
  // 金额, consumeMoney/consumeCoins 常为 null)。全部按字符串落库/返回, 避免精度问题。
  function localExtractUsage(data) {
    var u = (data && data.usage) || {}
    function s(v) { return (v === undefined || v === null) ? null : String(v) }
    return {
      consumeMoney: s(u.consumeMoney),
      consumeCoins: s(u.consumeCoins),
      taskCostTime: s(u.taskCostTime),
      thirdPartyConsumeMoney: s(u.thirdPartyConsumeMoney),
    }
  }
  try {
    var allowedModels = {"gpt-image-2-image-to-image-official-stable":{"endpoint":"rhart-image-g-2-official/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]","max_size":10}]},"gpt-image-2":{"endpoint":"rhart-image-g-2-official/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana2":{"endpoint":"rhart-image-n-g31-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"]}],"media_params":[]},"nano-banana2-gemini31flash-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"gpt-image-2-0-text-to-image-channel-low-price":{"endpoint":"rhart-image-g-2/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[]},"gpt-image-2-0-edit-channel-low-price":{"endpoint":"rhart-image-g-2/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"nano-banana-pro":{"endpoint":"rhart-image-n-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","3:2","2:3","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana-pro-edit-channel-low-price":{"endpoint":"rhart-image-n-pro/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana-text-to-image-channel-low-price":{"endpoint":"rhart-image-v1/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"3:4"}],"media_params":[]},"nano-banana-edit-channel-low-price":{"endpoint":"rhart-image-v1/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["empty","auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":5,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana2-gemini31flash-lite-text-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[]},"nano-banana2-gemini31flash-lite-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"grok-image-text-to-image-channel-low-price":{"endpoint":"rhart-image-g/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[]},"grok-image-image-to-image-channel-low-price":{"endpoint":"rhart-image-g/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"seedream-v4-5-text-to-image":{"endpoint":"seedream-v4.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[]},"seedream-v4-5-image-to-image":{"endpoint":"seedream-v4.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5.5-text-to-image":{"endpoint":"seedream-v5.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-flash-text-to-image":{"endpoint":"seedream-v5-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-pro-text-to-image":{"endpoint":"seedream-v5-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5.5-image-to-image":{"endpoint":"seedream-v5.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-flash-image-to-image":{"endpoint":"seedream-v5-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-pro-image-to-image":{"endpoint":"seedream-v5-pro/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"midjourney-text-to-image-v8-2-preview":{"endpoint":"youchuan/text-to-image-v82","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"chaos","required":false,"type":"number","default":0,"min":0,"max":100},{"name":"quality","required":false,"type":"string","enum":["1","4"],"default":"1"},{"name":"stylize","required":false,"type":"number","default":0,"min":0,"max":1000},{"name":"raw","required":false,"type":"bool","default":false},{"name":"iw","required":false,"type":"number","default":1,"min":0,"max":3},{"name":"sw","required":false,"type":"number","default":100,"min":0,"max":1000},{"name":"sv","required":false,"type":"number","default":6,"min":6,"max":6},{"name":"hd","required":true,"type":"bool","default":false}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20},{"name":"sref","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20}]},"qwen-image-3-0-pro-text-to-image":{"endpoint":"alibaba/qwen-image-3.0-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-pro-image-edit":{"endpoint":"alibaba/qwen-image-3.0-pro/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"BMP\",\"TIFF\",\"WEBP\",\"GIF\"]","max_size":10}]},"qwen-image-3-0-text-to-image":{"endpoint":"alibaba/qwen-image-3.0/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-image-edit":{"endpoint":"alibaba/qwen-image-3.0/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"seed","required":false,"type":"number","default":0,"min":0,"max":2147483647}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\",\"BMP\"]","max_size":10}]}}
    var key = localReadKey(e)
    if (!key) return e.json(412, { error: "rh_login_required", message: "请用右上角按钮登录 RunningHub" })
    var jobId = e.request.pathValue("jobId")
    if (!jobId) return e.json(400, { error: "job_id_required" })
    var rec = null
    try { rec = $app.findFirstRecordByFilter("aigc_tasks", "task_id = {:tid}", { tid: jobId }) } catch (_) {}
    if (!rec) return e.json(404, { error: "job_not_found", message: "任务不存在或已过期" })
    var rhTaskId = rec.getString("rh_task_id")
    if (!rhTaskId) return e.json(200, { ok: true, taskId: jobId, status: "RUNNING", outputs: [] })

    var res = $http.send({
      url: ((String((e.requestInfo().headers || {})["x_rh_region"] || (e.requestInfo().headers || {})["X-Rh-Region"] || "cn").toLowerCase() === "intl") ? "https://www.runninghub.ai" : "https://www.runninghub.cn") + "/openapi/v2/query", method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ taskId: rhTaskId }), timeout: 30,
    })
    var rawBody = (res && typeof res.raw === "string") ? res.raw : ""
    if (localIsRhAuthErr(rawBody)) return e.json(412, { error: "rh_login_required", message: "RunningHub 登录态已过期" })
    if (!res || res.statusCode < 200 || res.statusCode >= 300) {
      return e.json(200, { ok: true, taskId: jobId, status: "RUNNING", outputs: [], model: rec.getString("model_name") })
    }
    var data = null; try { data = JSON.parse(rawBody) } catch (_) {}
    if (!data) return e.json(200, { ok: true, taskId: jobId, status: "RUNNING", outputs: [], model: rec.getString("model_name") })

    var modelName = rec.getString("model_name")
    var cfg = allowedModels[modelName] || localExtraModels()[modelName] || {}
    var outputType = String(cfg.output_type || "image")
    var taskStatus = String(data.status || "RUNNING").toUpperCase()
    var usage = localExtractUsage(data)
    var outputs = []
    if (taskStatus === "SUCCESS") {
      var results = data.results || []
      for (var i = 0; i < results.length; i++) {
        var r = results[i]
        var u = (r && (r.url || r.fileUrl || r.imageUrl || r.downloadUrl || r.download_url)) || ""
        if (!u && typeof r === "string") u = r
        if (u) outputs.push({ url: localNormalizeOutputUrl(u), type: outputType })
      }
      // 多图时把明显缩略图排到后面，result_url 用更可能是原图的那张
      if (outputs.length > 1) {
        function urlScore(uu) {
          var s = String(uu || "").toLowerCase()
          var n = 0
          if (s.indexOf("http") === 0) n += 50
          if (s.indexOf("thumb") >= 0 || s.indexOf("preview") >= 0 || s.indexOf("small") >= 0 || s.indexOf("/256") >= 0 || s.indexOf("/512") >= 0 || s.indexOf("thumbnail") >= 0) n -= 80
          if (s.indexOf("2048") >= 0 || s.indexOf("4096") >= 0 || s.indexOf("2k") >= 0 || s.indexOf("4k") >= 0 || s.indexOf("original") >= 0 || s.indexOf("full") >= 0) n += 30
          n += Math.min(40, Math.floor(s.length / 30))
          return n
        }
        outputs.sort(function (a, b) { return urlScore(b.url) - urlScore(a.url) })
      }
      if (outputs.length) {
        try {
          rec.set("status", "success"); rec.set("result_url", outputs[0].url.substring(0, 2048))
          rec.set("consume_money", usage.consumeMoney || ""); rec.set("consume_coins", usage.consumeCoins || "")
          rec.set("task_cost_time", usage.taskCostTime || ""); rec.set("third_party_consume_money", usage.thirdPartyConsumeMoney || "")
          $app.save(rec)
        } catch (_) {}
        localReportTaskIndex({ task_id: jobId, rh_task_id: rhTaskId, rh_user_id: rec.getString("rh_user_id"), status: "success" })
      }
    } else if (taskStatus === "FAILED" || taskStatus === "CANCEL") {
      var errMsg = String(data.errorMessage || data.errorCode || "task_failed")
      try {
        rec.set("status", "failed"); rec.set("error_message", errMsg.substring(0, 4000))
        rec.set("consume_money", usage.consumeMoney || ""); rec.set("consume_coins", usage.consumeCoins || "")
        rec.set("task_cost_time", usage.taskCostTime || ""); rec.set("third_party_consume_money", usage.thirdPartyConsumeMoney || "")
        $app.save(rec)
      } catch (_) {}
      localReportTaskIndex({ task_id: jobId, rh_task_id: rhTaskId, rh_user_id: rec.getString("rh_user_id"), status: "failed", error_message: errMsg })
      return e.json(200, { ok: true, taskId: jobId, status: taskStatus, outputs: [], error: errMsg, model: modelName, usage: usage })
    }
    return e.json(200, { ok: true, taskId: jobId, status: taskStatus, outputs: outputs, model: modelName, usage: usage })
  } catch (err) {
    var msg = String(err && err.message || err)
    try { $app.logger().error("aigc_poll_transient: " + msg) } catch (_) {}
    return e.json(200, { ok: true, status: "RUNNING", outputs: [] })
  }
})

// runow 任务兜底对账：runow 通道只有前端轮询（/jobs/{jobId}/poll）会写终态，
// 页面刷新/关闭/取消后没人 poll，记录就永远停在 running。
// 这里用 runow 令牌主动查 batchStatus 把终态补上；超过 15 分钟仍 RUNNING 的判超时失败。
routerAdd("POST", "/api/aigc/runow/reconcile", function (e) {
  function rwLocalTok() {
    var t = ""
    try { t = String($os.getenv("RH_RUNOW_TOKEN") || "").trim() } catch (_) {}
    if (t) return t
    var paths = ["pb_data/runow_token.txt", "pocketbase/pb_data/runow_token.txt"]
    try { var dd = String($app.dataDir() || ""); if (dd) paths.unshift(dd + "/runow_token.txt") } catch (_) {}
    for (var pi = 0; pi < paths.length; pi++) {
      try {
        var raw = $os.readFile(paths[pi])
        if (typeof raw === "string") { t = raw.trim(); if (t) return t }
        else if (raw && raw.length) {
          var s = ""
          for (var i = 0; i < raw.length; i++) s += String.fromCharCode(raw[i])
          t = s.trim(); if (t) return t
        }
      } catch (_) {}
    }
    return ""
  }
  try {
    var tok = rwLocalTok()
    if (!tok) return e.json(200, { ok: true, items: [] })
    var recs = []
    try {
      recs = $app.findRecordsByFilter("aigc_tasks", "note = 'runow' && status = 'running' && rh_task_id != ''", "-updated", 40, 0)
    } catch (_) { recs = [] }
    if (!recs || !recs.length) return e.json(200, { ok: true, items: [] })
    var nowMs = Date.now()
    var todo = []
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i]
      var updMs = NaN
      try { updMs = new Date(String(r.getString("updated") || "").replace(" ", "T")).getTime() } catch (_) {}
      // 15 秒内刚更新过的：可能还有前端在正常轮询，先不动
      if (!isNaN(updMs) && nowMs - updMs < 15000) continue
      todo.push(r)
      if (todo.length >= 20) break
    }
    if (!todo.length) return e.json(200, { ok: true, items: [] })
    var ids = []
    for (var j = 0; j < todo.length; j++) ids.push(todo[j].getString("rh_task_id"))
    var res = $http.send({
      url: "https://www.runninghub.cn/qc-service/task/quick-creation/batchStatus",
      method: "POST",
      headers: {
        "Authorization": "Bearer " + tok,
        "Content-Type": "application/json",
        "Accept": "application/json, text/plain, */*",
        "User-Language": "zh_CN",
        "x-rh-lang": "zh",
        "Referer": "https://www.runninghub.cn/runow/",
        "Origin": "https://www.runninghub.cn",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36"
      },
      body: JSON.stringify({ taskIds: ids }),
      timeout: 30
    })
    var raw = (res && typeof res.raw === "string") ? res.raw : ""
    var data = null; try { data = JSON.parse(raw) } catch (_) {}
    if (!data || data.code !== 0) return e.json(200, { ok: true, items: [] })
    var byId = {}
    var list = data.data || []
    for (var k = 0; k < list.length; k++) {
      var one = list[k]
      if (one && one.taskId) byId[String(one.taskId)] = one
    }
    var items = []
    for (var m = 0; m < todo.length; m++) {
      var rec = todo[m]
      var rhId = rec.getString("rh_task_id")
      var taskId = rec.getString("task_id")
      var one2 = byId[rhId]
      try {
        if (one2) {
          var st = String(one2.taskStatus || "RUNNING").toUpperCase()
          if (st === "SUCCESS") {
            var outs = one2.outputList || []
            var url = ""
            for (var o = 0; o < outs.length; o++) {
              var it = outs[o] || {}
              var u = String(it.fileUrl || it.filePreviewUrl || it.url || "")
              if (u) { url = u; break }
            }
            if (url) {
              rec.set("status", "success")
              rec.set("result_url", url.substring(0, 2048))
              if (one2.taskCostTime != null) rec.set("task_cost_time", String(one2.taskCostTime))
              $app.save(rec)
              items.push({ taskId: taskId, status: "success", url: url })
              continue
            }
          } else if (st === "FAILED" || st === "FAIL" || st === "CANCEL" || st === "CANCELLED") {
            var errMsg = String(one2.taskResultDesc || one2.errorMessage || one2.errorType || "")
            if (st.indexOf("CANCEL") === 0 || st === "CANCEL") errMsg = "任务已取消（云端被取消，未返回图片）"
            if (!errMsg) errMsg = "runow task failed"
            rec.set("status", "failed")
            rec.set("error_message", errMsg.substring(0, 4000))
            $app.save(rec)
            items.push({ taskId: taskId, status: "failed", error: errMsg })
            continue
          }
        }
        // 仍无终态：超过 15 分钟判超时，避免永远转圈
        var createdMs = NaN
        try { createdMs = new Date(String(rec.getString("created") || "").replace(" ", "T")).getTime() } catch (_) {}
        if (!isNaN(createdMs) && nowMs - createdMs > 15 * 60 * 1000) {
          var tip = "云端任务超过 15 分钟没有返回结果，可能已被取消或卡住；如已扣费请到 RunningHub 查看"
          rec.set("status", "failed")
          rec.set("error_message", tip)
          $app.save(rec)
          items.push({ taskId: taskId, status: "failed", error: tip })
        } else {
          items.push({ taskId: taskId, status: "running" })
        }
      } catch (_) {}
    }
    return e.json(200, { ok: true, items: items })
  } catch (err) {
    try { $app.logger().error("runow_reconcile_error: " + String(err && err.message || err)) } catch (_) {}
    return e.json(200, { ok: true, items: [] })
  }
})

routerAdd("POST", "/api/aigc/history", function (e) {
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localKeyFingerprint(k) {
    var s = String(k || "")
    if (!s) return ""
    var h1 = 0x811c9dc5 >>> 0, h2 = 0x1000193 >>> 0
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i)
      h1 = ((h1 ^ c) >>> 0); h1 = (h1 * 16777619) >>> 0
      h2 = ((h2 + c) >>> 0); h2 = (h2 * 2246822519) >>> 0
    }
    function hex8(n) { var x = (n >>> 0).toString(16); while (x.length < 8) x = "0" + x; return x }
    return hex8(h1) + hex8(h2)
  }
  function localSafeString(r, name) { try { return r.getString(name) } catch (_) { return "" } }
  function localSafeBool(r, name) { try { return !!r.getBool(name) } catch (_) { return false } }
  function localSafeNumber(r, name) { try { return Number(r.get(name) || 0) || 0 } catch (_) { return 0 } }
  function localItemFromRecord(rec) {
    return {
      jobId: rec.getString("task_id"),
      taskId: rec.getString("rh_task_id"),
      status: rec.getString("status"),
      page: rec.getString("page"),
      prompt: rec.getString("prompt"),
      resultUrl: rec.getString("result_url"),
      errorMessage: rec.getString("error_message"),
      rating: localSafeNumber(rec, "rating"),
      favorite: localSafeBool(rec, "favorite"),
      category: localSafeString(rec, "category"),
      note: localSafeString(rec, "note"),
      created: rec.getString("created"),
      updated: rec.getString("updated"),
      model: rec.getString("model_name"),
      consumeMoney: localSafeString(rec, "consume_money"),
      consumeCoins: localSafeString(rec, "consume_coins"),
      taskCostTime: localSafeString(rec, "task_cost_time"),
      thirdPartyConsumeMoney: localSafeString(rec, "third_party_consume_money"),
    }
  }
  function localIsRhAuthErr(raw) {
    var s = String(raw || "")
    return s.indexOf("APIKEY_USER_NOT_FOUND") >= 0 || s.indexOf("APIKEY_INVALID") >= 0 || s.indexOf("TOKEN_INVALID") >= 0
      || s.indexOf("user not exist") >= 0 || s.indexOf('"code":301') >= 0
      || s.indexOf('"errorCode":"806"') >= 0 || s.indexOf('"errorCode":"805"') >= 0 || s.indexOf('"errorCode":"412"') >= 0
  }
  function localNormalizeOutputUrl(rawUrl) {
    // 不要改写成 xiaoyaoyou：国际站成片在该 CDN 上会 404
    if (!rawUrl) return rawUrl
    var u = String(rawUrl)
    var qIdx = u.indexOf("?"); var path = qIdx >= 0 ? u.substring(0, qIdx) : u; var query = qIdx >= 0 ? u.substring(qIdx) : ""
    try { path = encodeURI(decodeURI(path)) } catch (_) {}
    return path + query
  }
  function localExtractUsage(data) {
    var u = (data && data.usage) || {}
    function s(v) { return (v === undefined || v === null) ? null : String(v) }
    return {
      consumeMoney: s(u.consumeMoney),
      consumeCoins: s(u.consumeCoins),
      taskCostTime: s(u.taskCostTime),
      thirdPartyConsumeMoney: s(u.thirdPartyConsumeMoney),
    }
  }
  // 懒对账: 关页/刷新期间没有浏览器在 poll 时, /jobs/{jobId}/poll (唯一写终态的地方) 就没人调用,
  // aigc_tasks 记录会永远停在 running —— 哪怕 RH 那边任务早就跑完了。这里在用户自己打开历史列表时,
  // 用他自己请求带的 key 顺带把 stale running 记录的真实终态补上, 逻辑跟 /jobs/{jobId}/poll 完全一致
  // (成功查usage/结果URL, 失败查errorMessage), 避免记录变成永远转圈的幽灵。
  // 只处理本页 status=="running" 且 updated 超过 30s 的记录, 最多 3 条 (串行请求 RH), 防止一页里
  // 混进很多 stale 记录时拖慢 /history 响应 —— 没处理到的等下次打开历史 (或 resumeAigcJob) 再对账。
  // RH /query 对已被清理/过期的任务不会返回 status=FAILED, 而是返回错误文案 (无 status 字段)。
  // 这类记录必须写成 failed, 否则永远卡 running —— 恰恰是"隔天才回来看历史"这种最需要对账的场景。
  // 只认明确的 not-found/expired 标记, 瞬时错误 (限流/5xx 文案) 不能误判成终态。
  function localIsRhTaskGone(raw) {
    var s = String(raw || "").toLowerCase()
    return s.indexOf("task not found") >= 0 || s.indexOf("task not exist") >= 0
      || s.indexOf("task_not_found" ) >= 0 || s.indexOf("task_not_exist") >= 0
      || s.indexOf("任务不存在") >= 0 || s.indexOf("已过期") >= 0 || s.indexOf("task expired") >= 0
  }
  function localReconcileStaleRunning(records, key) {
    if (!key) return
    var allowedModels = {"gpt-image-2-image-to-image-official-stable":{"endpoint":"rhart-image-g-2-official/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\"]","max_size":10}]},"gpt-image-2":{"endpoint":"rhart-image-g-2-official/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"2k","enum":["1k","2k","4k"]},{"name":"quality","type":"string","default":"medium","enum":["low","medium","high"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","2:3","3:2","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana2":{"endpoint":"rhart-image-n-g31-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"]}],"media_params":[]},"nano-banana2-gemini31flash-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"gpt-image-2-0-text-to-image-channel-low-price":{"endpoint":"rhart-image-g-2/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[]},"gpt-image-2-0-edit-channel-low-price":{"endpoint":"rhart-image-g-2/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","3:2","1:1","2:3","5:4","4:5","16:9","9:16","21:9","3:4","4:3","9:21","1:2","2:1","1:3","3:1"],"default":"empty"},{"name":"resolution","required":false,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"nano-banana-pro":{"endpoint":"rhart-image-n-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","type":"string","default":"1k","enum":["1k","2k","4k"]},{"name":"aspectRatio","type":"string","default":"3:4","enum":["1:1","3:2","2:3","3:4","4:3","4:5","5:4","9:16","16:9","21:9"]}],"media_params":[]},"nano-banana-pro-edit-channel-low-price":{"endpoint":"rhart-image-n-pro/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["empty","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"empty"},{"name":"resolution","required":true,"type":"string","enum":["1k","2k","4k"],"default":"1k"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana-text-to-image-channel-low-price":{"endpoint":"rhart-image-v1/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"3:4"}],"media_params":[]},"nano-banana-edit-channel-low-price":{"endpoint":"rhart-image-v1/edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":true,"type":"string","enum":["empty","auto","1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":5,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"nano-banana2-gemini31flash-lite-text-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[]},"nano-banana2-gemini31flash-lite-image-to-image-channel-low-price":{"endpoint":"rhart-image-n-g31-flash-lite/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"aspectRatio","required":false,"type":"string","enum":["1:1","16:9","9:16","4:3","3:4","3:2","2:3","5:4","4:5","21:9","1:4","4:1","1:8","8:1"],"default":"9:16"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"JPG\",\"PNG\"]","max_size":30}]},"grok-image-text-to-image-channel-low-price":{"endpoint":"rhart-image-g/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[]},"grok-image-image-to-image-channel-low-price":{"endpoint":"rhart-image-g/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"model","required":true,"type":"string","enum":["g-3","g-4","g-4.1","g-4.2"],"default":"g-4.2"}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\"]","max_size":10}]},"seedream-v4-5-text-to-image":{"endpoint":"seedream-v4.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[]},"seedream-v4-5-image-to-image":{"endpoint":"seedream-v4.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"height","required":false,"type":"number","default":2048,"min":512,"max":8192},{"name":"sequentialImageGeneration","required":false,"type":"string","enum":["disabled","auto"],"default":"disabled"},{"name":"maxImages","required":false,"type":"number","default":1,"min":1,"max":15}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5.5-text-to-image":{"endpoint":"seedream-v5.5/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-flash-text-to-image":{"endpoint":"seedream-v5-flash/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5-pro-text-to-image":{"endpoint":"seedream-v5-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[]},"seedream-v5.5-image-to-image":{"endpoint":"seedream-v5.5/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-flash-image-to-image":{"endpoint":"seedream-v5-flash/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","1.5k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"},{"name":"background","required":false,"type":"string","enum":["auto","transparent","opaque"],"default":"auto"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"seedream-v5-pro-image-to-image":{"endpoint":"seedream-v5-pro/image-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"width","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"height","required":false,"type":"number","default":1024,"min":240,"max":8192},{"name":"resolution","required":false,"type":"string","enum":["empty","1k","2k"],"default":"2k"},{"name":"outputFormat","required":false,"type":"string","enum":["jpeg","png"],"default":"jpeg"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":10,"accept":"[\"PNG\",\"JPEG\"]","max_size":10}]},"midjourney-text-to-image-v8-2-preview":{"endpoint":"youchuan/text-to-image-v82","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"chaos","required":false,"type":"number","default":0,"min":0,"max":100},{"name":"quality","required":false,"type":"string","enum":["1","4"],"default":"1"},{"name":"stylize","required":false,"type":"number","default":0,"min":0,"max":1000},{"name":"raw","required":false,"type":"bool","default":false},{"name":"iw","required":false,"type":"number","default":1,"min":0,"max":3},{"name":"sw","required":false,"type":"number","default":100,"min":0,"max":1000},{"name":"sv","required":false,"type":"number","default":6,"min":6,"max":6},{"name":"hd","required":true,"type":"bool","default":false}],"media_params":[{"name":"imageUrl","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20},{"name":"sref","type":"image","required":false,"multiple":false,"max_num":1,"accept":"[\"JPG\",\"PNG\",\"WEBP\"]","max_size":20}]},"qwen-image-3-0-pro-text-to-image":{"endpoint":"alibaba/qwen-image-3.0-pro/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-pro-image-edit":{"endpoint":"alibaba/qwen-image-3.0-pro/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"BMP\",\"TIFF\",\"WEBP\",\"GIF\"]","max_size":10}]},"qwen-image-3-0-text-to-image":{"endpoint":"alibaba/qwen-image-3.0/text-to-image","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"}],"media_params":[]},"qwen-image-3-0-image-edit":{"endpoint":"alibaba/qwen-image-3.0/image-edit","output_type":"image","primary_input":{"name":"prompt","required":true},"scalar_params":[{"name":"imageNum","required":false,"type":"string","enum":["1","2","3","4","5","6"],"default":"1"},{"name":"promptExtend","required":false,"type":"bool","default":true},{"name":"promptExtendMode","required":false,"type":"string","enum":["direct","agent"],"default":"direct"},{"name":"seed","required":false,"type":"number","default":0,"min":0,"max":2147483647}],"media_params":[{"name":"imageUrls","type":"image","required":true,"multiple":true,"max_num":3,"accept":"[\"JPG\",\"JPEG\",\"PNG\",\"WEBP\",\"BMP\"]","max_size":10}]}}
    var handled = 0
    for (var i = 0; i < records.length && handled < 3; i++) {
      var rec = records[i]
      try {
        if (rec.getString("status") !== "running") continue
        var rhTaskId = rec.getString("rh_task_id")
        if (!rhTaskId) continue
        // PB autodate 字符串是 "2006-01-02 15:04:05.000Z" (空格分隔, 非 ISO); Goja 的 Date 不保证
        // 能解析这种格式, 必须先归一化成 ISO。解析失败按 stale 处理 (fail-open, 最坏多查一次 RH),
        // 绝不能按"跳过"处理 —— 否则解析一旦失败, 懒对账整体静默失效。
        var updatedMs = NaN
        try { updatedMs = new Date(String(rec.getString("updated") || "").replace(" ", "T")).getTime() } catch (_) {}
        if (!isNaN(updatedMs) && Date.now() - updatedMs < 30000) continue
        handled++

        var res = $http.send({
          url: ((String((e.requestInfo().headers || {})["x_rh_region"] || (e.requestInfo().headers || {})["X-Rh-Region"] || "cn").toLowerCase() === "intl") ? "https://www.runninghub.ai" : "https://www.runninghub.cn") + "/openapi/v2/query", method: "POST",
          headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
          body: JSON.stringify({ taskId: rhTaskId }), timeout: 15,
        })
        var rawBody = (res && typeof res.raw === "string") ? res.raw : ""
        if (localIsRhAuthErr(rawBody)) continue // 登录态过期留给用户主动操作时再报 412, 这里不动记录
        if (!res || res.statusCode < 200 || res.statusCode >= 300) continue
        var data = null; try { data = JSON.parse(rawBody) } catch (_) {}
        if (!data) continue

        var taskStatus = String(data.status || "RUNNING").toUpperCase()
        if (taskStatus !== "SUCCESS" && taskStatus !== "FAILED" && taskStatus !== "CANCEL") {
          // RH 端任务已不存在/过期 → 写 failed 终态, 不再让它永远转圈
          if (!data.status && localIsRhTaskGone(rawBody)) {
            rec.set("status", "failed")
            rec.set("error_message", String(data.errorMessage || data.msg || data.message || "任务不存在或已过期").substring(0, 4000))
            $app.save(rec)
          }
          continue
        }
        var usage = localExtractUsage(data)
        if (taskStatus === "SUCCESS") {
          var results = data.results || []
          var outUrl = ""
          for (var j = 0; j < results.length; j++) {
            var r = results[j]
            var u = (r && (r.url || r.fileUrl || r.imageUrl)) || ""
            if (!u && typeof r === "string") u = r
            if (u) { outUrl = localNormalizeOutputUrl(u); break }
          }
          if (!outUrl) continue
          rec.set("status", "success"); rec.set("result_url", outUrl.substring(0, 2048))
          rec.set("consume_money", usage.consumeMoney || ""); rec.set("consume_coins", usage.consumeCoins || "")
          rec.set("task_cost_time", usage.taskCostTime || ""); rec.set("third_party_consume_money", usage.thirdPartyConsumeMoney || "")
          $app.save(rec)
        } else {
          var errMsg = String(data.errorMessage || data.errorCode || "task_failed")
          rec.set("status", "failed"); rec.set("error_message", errMsg.substring(0, 4000))
          rec.set("consume_money", usage.consumeMoney || ""); rec.set("consume_coins", usage.consumeCoins || "")
          rec.set("task_cost_time", usage.taskCostTime || ""); rec.set("third_party_consume_money", usage.thirdPartyConsumeMoney || "")
          $app.save(rec)
        }
      } catch (_) { /* 单条对账失败不影响其它记录 / 主流程, 保持 running 下次再试 */ }
    }
  }
  try {
    var userId = localKeyFingerprint(localReadKey(e))
    if (!userId) return e.json(200, { ok: true, items: [], page: 1, perPage: 0 })
    var body = {}
    try { body = e.requestInfo().body || {} } catch (_) {}
    var query = {}
    try { query = e.requestInfo().query || {} } catch (_) {}
    var page = parseInt(String(body.page || query.page || "1"), 10); if (!page || page < 1) page = 1
    var perPage = parseInt(String(body.perPage || query.perPage || "20"), 10); if (!perPage || perPage < 1) perPage = 20
    if (perPage > 100) perPage = 100

    var filters = ["rh_user_id = {:uid}"]
    var params = { uid: userId }
    var modelName = String(body.model || query.model || "").trim()
    if (modelName) { filters.push("model_name = {:m}"); params.m = modelName }
    if (body.favorite === true || body.favorite === "true") filters.push("favorite = true")
    if (body.status) { filters.push("status = {:status}"); params.status = String(body.status) }
    if (body.category) { filters.push("category = {:category}"); params.category = String(body.category).substring(0, 32) }
    var minRating = parseInt(String(body.minRating || "0"), 10)
    if (minRating > 0) { filters.push("rating >= {:minRating}"); params.minRating = minRating }
    var sort = "-created"
    if (body.sort === "oldest") sort = "created"
    if (body.sort === "rating") sort = "-rating,-created"
    if (body.sort === "favorite") sort = "-favorite,-created"

    var records = []
    try {
      records = $app.findRecordsByFilter("aigc_tasks", filters.join(" && "), sort, perPage, (page - 1) * perPage, params) || []
    } catch (_) { records = [] }

    localReconcileStaleRunning(records, localReadKey(e))

    var items = []
    for (var i = 0; i < records.length; i++) items.push(localItemFromRecord(records[i]))
    return e.json(200, { ok: true, items: items, page: page, perPage: perPage })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "aigc_history_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/aigc/history/{jobId}/update", function (e) {
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localKeyFingerprint(k) {
    var s = String(k || "")
    if (!s) return ""
    var h1 = 0x811c9dc5 >>> 0, h2 = 0x1000193 >>> 0
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i)
      h1 = ((h1 ^ c) >>> 0); h1 = (h1 * 16777619) >>> 0
      h2 = ((h2 + c) >>> 0); h2 = (h2 * 2246822519) >>> 0
    }
    function hex8(n) { var x = (n >>> 0).toString(16); while (x.length < 8) x = "0" + x; return x }
    return hex8(h1) + hex8(h2)
  }
  function localSafeString(r, name) { try { return r.getString(name) } catch (_) { return "" } }
  function localSafeBool(r, name) { try { return !!r.getBool(name) } catch (_) { return false } }
  function localSafeNumber(r, name) { try { return Number(r.get(name) || 0) || 0 } catch (_) { return 0 } }
  function localItemFromRecord(rec) {
    return {
      jobId: rec.getString("task_id"),
      taskId: rec.getString("rh_task_id"),
      status: rec.getString("status"),
      page: rec.getString("page"),
      prompt: rec.getString("prompt"),
      resultUrl: rec.getString("result_url"),
      errorMessage: rec.getString("error_message"),
      rating: localSafeNumber(rec, "rating"),
      favorite: localSafeBool(rec, "favorite"),
      category: localSafeString(rec, "category"),
      note: localSafeString(rec, "note"),
      created: rec.getString("created"),
      updated: rec.getString("updated"),
      model: rec.getString("model_name"),
      consumeMoney: localSafeString(rec, "consume_money"),
      consumeCoins: localSafeString(rec, "consume_coins"),
      taskCostTime: localSafeString(rec, "task_cost_time"),
      thirdPartyConsumeMoney: localSafeString(rec, "third_party_consume_money"),
    }
  }
  try {
    var userId = localKeyFingerprint(localReadKey(e))
    if (!userId) return e.json(412, { error: "rh_login_required", message: "请用右上角按钮登录 RunningHub" })
    var jobId = e.request.pathValue("jobId")
    var rec = null
    try { rec = $app.findFirstRecordByFilter("aigc_tasks", "task_id = {:tid} && rh_user_id = {:uid}", { tid: jobId, uid: userId }) } catch (_) {}
    if (!rec) return e.json(404, { error: "history_not_found", message: "记录不存在或已删除" })
    var body = {}
    try { body = e.requestInfo().body || {} } catch (_) {}
    if (body.rating !== undefined) {
      var rating = Number(body.rating || 0)
      if (rating < 0 || rating > 5 || Math.floor(rating) !== rating) return e.json(400, { error: "invalid_rating", message: "评分必须是 1-5, 或 0 表示清空" })
      rec.set("rating", rating)
    }
    if (body.favorite !== undefined) rec.set("favorite", !!body.favorite)
    if (body.category !== undefined) rec.set("category", String(body.category || "").substring(0, 32))
    if (body.note !== undefined) rec.set("note", String(body.note || "").substring(0, 1000))
    $app.save(rec)
    return e.json(200, { ok: true, item: localItemFromRecord(rec) })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "aigc_history_update_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})

routerAdd("POST", "/api/aigc/history/{jobId}/delete", function (e) {
  function localReadKey(ev) {
    try { var h = ev.requestInfo().headers || {}; var k = h["x_rh_api_key"] || h["X-Rh-Api-Key"] || h["x-rh-api-key"] || ""; if (k) return String(k) } catch (_) {}
    return $os.getenv("RH_API_KEY") || ""
  }
  function localKeyFingerprint(k) {
    var s = String(k || "")
    if (!s) return ""
    var h1 = 0x811c9dc5 >>> 0, h2 = 0x1000193 >>> 0
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i)
      h1 = ((h1 ^ c) >>> 0); h1 = (h1 * 16777619) >>> 0
      h2 = ((h2 + c) >>> 0); h2 = (h2 * 2246822519) >>> 0
    }
    function hex8(n) { var x = (n >>> 0).toString(16); while (x.length < 8) x = "0" + x; return x }
    return hex8(h1) + hex8(h2)
  }
  try {
    var userId = localKeyFingerprint(localReadKey(e))
    if (!userId) return e.json(412, { error: "rh_login_required", message: "请用右上角按钮登录 RunningHub" })
    var jobId = e.request.pathValue("jobId")
    var rec = null
    try { rec = $app.findFirstRecordByFilter("aigc_tasks", "task_id = {:tid} && rh_user_id = {:uid}", { tid: jobId, uid: userId }) } catch (_) {}
    if (!rec) return e.json(404, { error: "history_not_found", message: "记录不存在或已删除" })
    $app.delete(rec)
    return e.json(200, { ok: true, deleted: true, jobId: jobId })
  } catch (err) {
    var msg = String(err && err.message || err)
    return e.json(500, { error: "aigc_history_delete_error", message: msg, fingerprint: msg.substring(0, 80) })
  }
})


// runow 网页通道是否已配置（前端据此决定全能图片V3走 CN runow 还是全球站 API）
routerAdd("GET", "/api/runow/status", function (e) {
  function localRunowToken() {
    var t = ""
    try { t = String($os.getenv("RH_RUNOW_TOKEN") || "").trim() } catch (_) {}
    if (t) return t
    var paths = ["pb_data/runow_token.txt", "pocketbase/pb_data/runow_token.txt"]
    try { var dd = String($app.dataDir() || ""); if (dd) paths.unshift(dd + "/runow_token.txt") } catch (_) {}
    for (var pi = 0; pi < paths.length; pi++) {
      try {
        var raw = $os.readFile(paths[pi])
        if (typeof raw === "string") { t = raw.trim(); if (t) return t }
        else if (raw && raw.length) {
          var s = ""
          for (var i = 0; i < raw.length; i++) s += String.fromCharCode(raw[i])
          t = s.trim(); if (t) return t
        }
      } catch (_) {}
    }
    return ""
  }
  try {
    var tok = localRunowToken()
    return e.json(200, { ok: true, configured: !!tok })
  } catch (err) {
    return e.json(200, { ok: false, configured: false, error: String(err && err.message || err).substring(0, 200) })
  }
})

