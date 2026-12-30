/**
 * 单任务自动化执行：在 RunningHub ComfyUI 工作流页面上「模拟人」操作。
 *  - 节点 700：上传姿势参考图
 *  - 节点 218：上传人物全身图
 *  - 节点 1001：填写自定义提示词
 *  - 选择 Ultra 档位后点击「运行工作流」
 *  - 轮询画布节点 113（先出的预览图）与 644（最终图），下载保存
 *  - 支持取消（点击任务抽屉里该任务的「取消」）
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { connectBrowser, connectDebugTarget, sleep } from "./cdp.mjs"
import { BROWSER_PORT, closeTab, openWorkflowTab } from "./browser.mjs"

export const NODE_POSE = "700"
export const NODE_PERSON = "218"
export const NODE_PROMPT = "1001"
export const NODE_PREVIEW = "113"
export const NODE_FINAL = "644"
// 工作流末尾的 DuckHideNode（1004）缺少必填输入，执行到它必报 ValueError，
// 连带其下游 SaveImage（1005）一起让整单被 RunningHub 判失败、云端不出 taskResults。
// 提交时在 prompt.output 层剔除这两个节点，不改动画布节点（避免工作流变「未保存」导致提交被拦）。
export const NODE_SKIP_END = "1004"
export const NODE_SKIP_FINAL = "1005"
const TIER_BTN_ID = "gpu-tier-ultra"

class PoseError extends Error {
  constructor(message, code = "pose_error") {
    super(message)
    this.code = code
  }
}

// 同一个浏览器窗口里同一时间只能有一个标签页处于激活状态；
// 多个任务并发时，用这把锁把「需要真实鼠标点击」的操作串行化，避免互相抢焦点。
let uiChain = Promise.resolve()
function withUiLock(fn) {
  const run = uiChain.then(fn, fn)
  uiChain = run.then(() => {}, () => {})
  return run
}

/* ------------------------------ 基础 evaluate ------------------------------ */

async function evaluate(cdp, expression, { awaitPromise = false, timeoutMs = 30000 } = {}) {
  const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise }, timeoutMs)
  if (r.exceptionDetails) {
    const desc = r.exceptionDetails.exception?.description || r.exceptionDetails.text || "页面脚本执行失败"
    throw new Error(String(desc).slice(0, 300))
  }
  return r.result?.value
}

async function evalJson(cdp, expression, opts) {
  const raw = await evaluate(cdp, expression, opts)
  if (typeof raw !== "string") return raw
  try { return JSON.parse(raw) } catch { return raw }
}

/* ------------------------------ iframe 内的节点访问 ------------------------------ */

const frameExpr = (fnBody) => `(function(){try{var w=window.frames[0];if(!w||!w.app||!w.app.graph)return JSON.stringify({booting:true});${fnBody}}catch(e){return JSON.stringify({err:String(e&&e.message||e)})}})()`

function nodeStateExpr(nodeId) {
  return frameExpr(`
    var g=w.app.graph;
    var n=(g._nodes||[]).find(function(x){return String(x.id)===${JSON.stringify(nodeId)}});
    if(!n)return JSON.stringify({missing:true});
    var wd=(n.widgets||[])[0];
    var el=wd&&wd.element;
    var er=null;if(el){var r=el.getBoundingClientRect();er={x:r.x,y:r.y,w:r.width,h:r.height}}
    return JSON.stringify({value:wd?wd.value:null,images:n.images||null,imgs:(n.imgs||[]).map(function(i){return String(i&&i.src||"").slice(0,160)}),elRect:er,nodeCount:(g._nodes||[]).length});
  `)
}

async function readNodeState(cdp, nodeId) {
  return evalJson(cdp, nodeStateExpr(nodeId))
}

function moveViewExpr(nodeId, widgetName, canvasX, canvasY, scale) {
  return frameExpr(`
    var c=w.app.canvas,ds=c.ds,g=w.app.graph;
    var n=(g._nodes||[]).find(function(x){return String(x.id)===${JSON.stringify(nodeId)}});
    if(!n)return JSON.stringify({err:"missing node"});
    var wd=n.widgets.find(function(x){return x.name===${JSON.stringify(widgetName)}})||n.widgets[0];
    var gx=n.pos[0]+n.size[0]/2;
    var gy=n.pos[1]+(wd.last_y||0)+((wd.computedHeight||24)/2);
    ds.scale=${Number(scale)};
    ds.offset[0]=${Number(canvasX)}/${Number(scale)}-gx;
    ds.offset[1]=${Number(canvasY)}/${Number(scale)}-gy;
    c.setDirty(true,true);g.setDirtyCanvas(true,true);
    return JSON.stringify({ok:true,gx:gx,gy:gy,scale:ds.scale});
  `)
}

function widgetPointExpr(nodeId, widgetName) {
  return `(function(){try{
    var w=window.frames[0],c=w.app.canvas,ds=c.ds,g=w.app.graph;
    var n=(g._nodes||[]).find(function(x){return String(x.id)===${JSON.stringify(nodeId)}});
    if(!n)return JSON.stringify({err:"missing node"});
    var wd=n.widgets.find(function(x){return x.name===${JSON.stringify(widgetName)}})||n.widgets[0];
    var gx=n.pos[0]+n.size[0]/2;
    var gy=n.pos[1]+(wd.last_y||0)+((wd.computedHeight||24)/2);
    var p=ds.convertOffsetToCanvas([gx,gy]);
    var cr=c.canvas.getBoundingClientRect();
    var ir=document.querySelector("iframe").getBoundingClientRect();
    // 用图内部命中测试确认该点确实落在目标控件上（画布可能刚重绘，坐标会漂）
    var gp=ds.convertCanvasToOffset?ds.convertCanvasToOffset([p[0],p[1]]):null;
    var hit=gp&&n.getWidgetOnPos?n.getWidgetOnPos(gp[0],gp[1],true):null;
    return JSON.stringify({x:ir.left+cr.left+p[0],y:ir.top+cr.top+p[1],hit:hit?hit.name:null,cw:cr.width,ch:cr.height,ifTop:ir.top,ifLeft:ir.left,cTop:cr.top,cLeft:cr.left});
  }catch(e){return JSON.stringify({err:String(e)})}})()`
}

function canvasInfoExpr() {
  return `(function(){try{
    var w=window.frames[0],c=w.app.canvas;
    var cr=c.canvas.getBoundingClientRect();
    var ir=document.querySelector("iframe").getBoundingClientRect();
    return JSON.stringify({left:ir.left+cr.left,top:ir.top+cr.top,w:cr.width,h:cr.height});
  }catch(e){return JSON.stringify({err:String(e)})}})()`
}

/* ------------------------------ 鼠标 / 键盘模拟 ------------------------------ */

async function bringFront(cdp, targetId) {
  // 先通过浏览器级 CDP 激活目标标签页（只靠 Page.bringToFront 在后台标签上点不动）
  try {
    if (targetId) {
      const browser = await connectBrowser(BROWSER_PORT)
      try { await browser.send("Target.activateTarget", { targetId }) } finally { browser.close() }
    }
  } catch { /* ignore */ }
  try { await cdp.send("Page.bringToFront") } catch { /* ignore */ }
  await sleep(220)
}

async function clickAt(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 })
  await sleep(55)
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 })
}

async function pressKey(cdp, key, code, vk, modifiers = 0) {
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
}

/* ------------------------------ 等待页面就绪 ------------------------------ */

async function waitWorkflowReady(cdp, log, isCancelled, timeoutMs = 110000) {
  const start = Date.now()
  let notLoggedHits = 0
  while (Date.now() - start < timeoutMs) {
    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    const st = await evalJson(cdp, `(function(){try{
      var w=window.frames[0];
      var body=document.body?document.body.innerText:"";
      var av=document.querySelector("#editor-user-avatar");
      var logged=!!(av&&av.getAttribute("title"));
      if(!w||!w.app||!w.app.graph)return JSON.stringify({ready:false,logged:logged,text:body.slice(0,200)});
      var ids=(w.app.graph._nodes||[]).map(function(n){return String(n.id)});
      var need=${JSON.stringify([NODE_POSE, NODE_PERSON, NODE_PROMPT, NODE_PREVIEW, NODE_FINAL])};
      var ok=need.every(function(id){return ids.indexOf(id)>=0});
      return JSON.stringify({ready:ok,logged:logged,n:ids.length,text:body.slice(0,200)});
    }catch(e){return JSON.stringify({ready:false,err:String(e)})}})()`)
    if (st && st.ready) {
      if (st.logged === false) {
        // 没登录时画布不会加载节点，这里只是兜底
        notLoggedHits += 1
      }
      log(`工作流已加载（${st.n} 个节点）`)
      await sleep(900)
      return
    }
    const text = String(st?.text || "")
    if (st && st.logged === false && /登录 \/ 注册|未登录/.test(text)) {
      notLoggedHits += 1
      if (notLoggedHits >= 8) {
        throw new PoseError("RunningHub 浏览器未登录或登录已失效，请先在「姿势迁移」页点『打开登录窗口』完成登录", "need_login")
      }
    }
    if (st?.n > 0 && !st.ready && Date.now() - start > 15000) {
      // 节点清单不匹配：可能是工作流被改动，直接报清楚
      if (Date.now() - start > 35000) {
        throw new PoseError("工作流页面缺少预期节点（700/218/1001/113/644），请检查工作流是否被修改", "workflow_changed")
      }
    }
    await sleep(700)
  }
  throw new PoseError("打开 RunningHub 工作流页面超时，请检查网络或重新登录", "load_timeout")
}

/* ------------------------------ GPU 档位 ------------------------------ */

async function getButtonInfo(cdp, id) {
  return evalJson(cdp, `(function(){var el=document.getElementById(${JSON.stringify(id)});if(!el)return JSON.stringify(null);var r=el.getBoundingClientRect();return JSON.stringify({cls:String(el.className||""),text:(el.innerText||"").trim(),x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,visible:r.width>0&&r.height>0})})()`)
}

async function selectTierUltra(cdp, targetId, log) {
  // 新开的标签页默认在后台，不激活时模拟点击可能落不到目标标签上
  await bringFront(cdp, targetId)
  for (let attempt = 0; attempt < 5; attempt++) {
    const info = await getButtonInfo(cdp, TIER_BTN_ID)
    if (!info) throw new PoseError("页面上找不到 Ultra 档位按钮", "no_tier_btn")
    if (/\bactive\b/.test(info.cls)) {
      log("已选中 Ultra 档位")
      return
    }
    await bringFront(cdp, targetId)
    await clickAt(cdp, info.x, info.y)
    for (let i = 0; i < 10; i++) {
      await sleep(350)
      const cur = await getButtonInfo(cdp, TIER_BTN_ID)
      if (cur && /\bactive\b/.test(cur.cls)) {
        log("已切换到 Ultra 档位")
        return
      }
    }
  }
  throw new PoseError("切换 Ultra 档位失败（可能当前账号不支持 Ultra，请在页面上手动确认）", "tier_failed")
}

/* ------------------------------ 上传图片（节点 700 / 218） ------------------------------ */

async function uploadToLoadImage(cdp, targetId, nodeId, label, filePath, log, isCancelled) {
  const localHash = (() => {
    try { return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex") } catch { return "" }
  })()
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    const canvas = await evalJson(cdp, canvasInfoExpr())
    if (!canvas || canvas.err || !canvas.w) throw new PoseError("工作流画布不可用", "no_canvas")
    const scale = Math.max(0.32, Math.min(0.55, (canvas.h * 0.74) / 880, (canvas.w * 0.52) / 570))
    const tx = canvas.left + canvas.w * 0.36
    const ty = canvas.top + canvas.h * 0.46
    await evaluate(cdp, moveViewExpr(nodeId, "upload", tx, ty, scale))
    await sleep(850)
    let pt = null
    for (let i = 0; i < 12; i++) {
      pt = await evalJson(cdp, widgetPointExpr(nodeId, "upload"))
      if (pt && !pt.err && (pt.hit === "upload" || pt.hit == null)) break
      await sleep(260)
    }
    if (!pt || pt.err) throw new PoseError("无法定位图片上传按钮", "no_upload_btn")
    if (pt.hit != null && pt.hit !== "upload") {
      log(`第 ${attempt} 次点到的控件是「${pt.hit}」而不是上传按钮，重试`)
      continue
    }
    const before = await readNodeState(cdp, nodeId)
    if (!before || before.missing) throw new PoseError(`节点 ${nodeId} 不存在`, "missing_node")
    if (localHash && before.value && String(before.value).startsWith(localHash)) {
      log(`${label}与节点 ${nodeId} 当前图片相同，直接沿用`)
      return String(before.value)
    }

    // 每次点击前都重新打开文件选择拦截（避免上一轮拦截只生效一次）
    await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => {})
    await bringFront(cdp, targetId)
    const chooserP = cdp.waitForEvent("Page.fileChooserOpened", null, 5000)
    await clickAt(cdp, pt.x, pt.y)
    const fc = await chooserP
    if (!fc) {
      log(`第 ${attempt} 次点击上传按钮未弹出文件选择，重试`)
      await sleep(400)
      continue
    }
    if (!fc.backendNodeId) throw new PoseError("未能拦截到上传文件输入框", "no_file_input")
    await cdp.send("DOM.setFileInputFiles", { files: [filePath], backendNodeId: fc.backendNodeId })

    const deadline = Date.now() + 40000
    let changed = false
    let sameFile = false
    while (Date.now() < deadline) {
      if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
      await sleep(700)
      const cur = await readNodeState(cdp, nodeId)
      if (cur?.value && before.value && cur.value !== before.value) { changed = true; break }
      if (cur?.value && !before.value) { changed = true; break }
      if (cur?.value && before.value && cur.value === before.value) {
        // 同一文件重传时值不会变：本地哈希对得上，或等待 14 秒仍无变化，就当作沿用
        if ((localHash && String(cur.value).startsWith(localHash)) || Date.now() > deadline - 26000) { sameFile = true; break }
      }
    }
    if (sameFile) {
      log(`${label}与当前节点图片相同（哈希一致），沿用该图`)
      await sleep(500)
      return String(before.value)
    }
    if (!changed) {
      log(`第 ${attempt} 次上传 ${label} 超时未生效，重试`)
      continue
    }
    log(`${label}已上传到节点 ${nodeId}`)
    await sleep(500)
    return String((await readNodeState(cdp, nodeId))?.value || "")
  }
  throw new PoseError(`上传${label}失败：节点 ${nodeId} 图片未更新`, "upload_failed")
}

/* ------------------------------ 填写提示词（节点 1001） ------------------------------ */

async function fillPrompt(cdp, targetId, text, log, isCancelled) {
  const promptText = String(text ?? '')
  if (isCancelled()) throw new PoseError('任务已取消', 'cancelled')
  // 提示词是可选项：留空时不碰节点 1001，直接沿用工作流里保存的原内容
  if (!promptText) {
    log('未填写提示词（可选），沿用工作流原有设置')
    return
  }
  // 节点 1001 是多行文本控件（画在 canvas 上，wd.element 默认未挂载），
  // 直接在页面内把值写入控件并触发表单回调，再由 readNodeState 校验
  const expr = frameExpr(`
    var g=w.app.graph;
    var n=(g._nodes||[]).find(function(x){return String(x.id)===${JSON.stringify(NODE_PROMPT)}});
    if(!n)return JSON.stringify({err:'missing node'});
    var wd=(n.widgets||[]).find(function(x){return x.name==='value'})||n.widgets[0];
    if(!wd)return JSON.stringify({err:'missing widget'});
    var val=${JSON.stringify(promptText)};
    try{ if(wd.element) wd.element.value=val }catch(e){}
    wd.value=val;
    try{ if(typeof wd.callback==='function') wd.callback.call(wd, val, w.app.canvas, n) }catch(e){}
    try{ if(n.onWidgetChanged) n.onWidgetChanged('value', val, -1, wd) }catch(e){}
    try{ if(n.setDirtyCanvas) n.setDirtyCanvas(true,true); if(g.setDirtyCanvas) g.setDirtyCanvas(true,true) }catch(e){}
    return JSON.stringify({ok:true, value:wd.value});
  `)
  const res = await evalJson(cdp, expr)
  if (!res || res.err) throw new PoseError('无法写入提示词节点 1001', 'no_prompt_box')
  await sleep(300)
  let value = null
  for (let i = 0; i < 10; i++) {
    const st = await readNodeState(cdp, NODE_PROMPT)
    value = st?.value
    if (String(value ?? '') === promptText) break
    await sleep(200)
  }
  if (String(value ?? '') !== promptText) {
    throw new PoseError('提示词填写失败（节点 1001 内容未同步）', 'prompt_failed')
  }
  log(`提示词已填入：${promptText.slice(0, 30)}${promptText.length > 30 ? '…' : ''}`)
}

/* ------------------------------ 提交时剔除末尾报错节点 ------------------------------ */

// 末尾的 DuckHideNode（1004）缺必填输入必报错，下游 SaveImage（1005）随之失败，
// 整单被 RunningHub 判失败且 taskResults 为空。直接在提交给后端的 prompt.output 中
// 剔除这两个节点：既让任务正常成功结束、拿到 113/644 输出，又不改动画布节点，
// 避免工作流变成「未保存」而弹确认框拦住提交。
async function installSkipEndNodeHook(cdp, log) {
  const res = await evalJson(cdp, frameExpr(`
    if(w.__zoseeSkipEndNodeHook)return JSON.stringify({installed:true,repeat:true});
    var api=w.app.api;
    if(!api||typeof api.queuePrompt!=="function")return JSON.stringify({err:"api.queuePrompt unavailable"});
    var orig=api.queuePrompt;
    var skipIds=${JSON.stringify([NODE_SKIP_END, NODE_SKIP_FINAL])};
    var expected=${JSON.stringify({ [NODE_SKIP_END]: "DuckHideNode", [NODE_SKIP_FINAL]: "SaveImage" })};
    function strip(output){
      if(!output)return;
      for(var k=0;k<skipIds.length;k++){
        var id=skipIds[k],node=output[id];
        if(node&&(!expected[id]||node.class_type===expected[id]))delete output[id];
      }
    }
    // iframe 的 onPromptSubmit 走 Rh_graph_to_prompt 生成提交给云端的 promptContent
    if(typeof w.Rh_graph_to_prompt==="function"){
      var origRh=w.Rh_graph_to_prompt;
      w.Rh_graph_to_prompt=async function(){
        var p=await origRh.apply(this,arguments);
        try{ strip(p&&p.output) }catch(e){}
        return p;
      };
    }
    if(typeof w.app.graphToPrompt==="function"){
      var origGt=w.app.graphToPrompt;
      w.app.graphToPrompt=async function(){
        var p=await origGt.apply(this,arguments);
        try{ strip(p&&p.output) }catch(e){}
        return p;
      };
    }
    api.queuePrompt=async function(){
      try{ strip(arguments[1]&&arguments[1].output) }catch(e){}
      return orig.apply(this,arguments);
    };
    w.__zoseeSkipEndNodeHook=true;
    return JSON.stringify({installed:true});
  `))
  if (res && res.installed && !res.repeat) {
    log(`已安装提交过滤器，本次运行将跳过末尾报错节点 ${NODE_SKIP_END}/${NODE_SKIP_FINAL}（不改画布、不改云端工作流）`)
  } else if (res && res.err) {
    log(`提交过滤器未安装（${res.err}），按原工作流提交`)
  }
  return !!(res && res.installed)
}

/* ------------------------------ RunningHub 任务结果接口 ------------------------------ */

async function fetchTaskRecord(cdp, taskId) {
  const expr = `(async function(){try{
    var tok=localStorage["Rh-Accesstoken"]||"";
    var r=await fetch("https://www.runninghub.cn/task/list",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json","Authorization":"Bearer "+tok},body:JSON.stringify({page:1,pageSize:50,current:1,size:50})});
    if(!r.ok)return JSON.stringify({err:"HTTP "+r.status});
    var j=await r.json();
    var recs=(j&&j.data&&j.data.records)||[];
    var hit=null;
    for(var i=0;i<recs.length;i++){ if(String(recs[i].taskId)===${JSON.stringify(String(taskId))}){ hit=recs[i]; break } }
    if(!hit)return JSON.stringify({notFound:true});
    var rd=null;
    if(hit.taskResultDesc){ rd=String(hit.taskResultDesc) }
    return JSON.stringify({status:hit.taskStatus||"", desc:rd?rd.slice(0,1600):"", results:hit.taskResults||null});
  }catch(e){return JSON.stringify({err:String(e&&e.message||e)})}})()`
  const rec = await evalJson(cdp, expr, { awaitPromise: true, timeoutMs: 20000 })
  return rec && !rec.err ? rec : null
}

// 把 taskResults（数组或 JSON 字符串）整理成 [{url,nodeId,fileType}]
function parseTaskOutputs(raw) {
  let data = raw
  if (typeof data === "string") { try { data = JSON.parse(data) } catch { data = null } }
  const out = []
  const pushItem = (o) => {
    if (!o) return
    if (typeof o === "string") { if (/^https?:\/\//i.test(o)) out.push({ url: o, nodeId: "", fileType: "" }); return }
    const url = o.fileUrl || o.url || o.file_url || o.outputUrl || o.previewUrl
    if (!url) return
    out.push({ url: String(url), nodeId: o.nodeId != null ? String(o.nodeId) : (o.node_id != null ? String(o.node_id) : ""), fileType: String(o.fileType || o.file_type || "") })
  }
  if (Array.isArray(data)) data.forEach(pushItem)
  else if (data && typeof data === "object") {
    if (Array.isArray(data.outputs)) data.outputs.forEach(pushItem)
    else if (Array.isArray(data.files)) data.files.forEach(pushItem)
    else if (Array.isArray(data.list)) data.list.forEach(pushItem)
    else Object.keys(data).forEach((k) => pushItem(data[k]))
  }
  // 只保留图片
  const isImage = (u, ft) => /image/i.test(ft) || /\.(png|jpe?g|webp|gif)(\?|$)/i.test(String(u).split("?")[0]) || /^data:image\//i.test(String(u))
  return out.filter((x) => isImage(x.url, x.fileType) || !/\.(mp4|mov|webm|mp3|wav)(\?|$)/i.test(String(x.url).split("?")[0]))
}

function extFromUrl(fileType, url) {
  const t = String(fileType || "").toLowerCase()
  if (t.includes("jpeg") || t.includes("jpg")) return "jpg"
  if (t.includes("webp")) return "webp"
  if (t.includes("gif")) return "gif"
  if (t.includes("png")) return "png"
  const m = String(url || "").split("?")[0].match(/\.(png|jpe?g|webp|gif)$/i)
  if (m) return m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase()
  return "png"
}

// 下载结果图：优先页面内 fetch（带登录态），不行再用 Node 直接下载
async function downloadByUrl(cdp, url, timeoutMs = 120000) {
  let dataUrl = null
  if (!/^data:/i.test(url)) {
    const expr = `(async function(){try{
      var tok=localStorage["Rh-Accesstoken"]||"";
      var r=await fetch(${JSON.stringify(url)},{credentials:"include",headers:tok?{"Authorization":"Bearer "+tok}:{}});
      if(!r.ok)return "ERR:HTTP "+r.status;
      var b=await r.blob();
      var d=await new Promise(function(res,rej){var fr=new FileReader();fr.onload=function(){res(fr.result)};fr.onerror=function(){rej(new Error("read fail"))};fr.readAsDataURL(b)});
      return d;
    }catch(e){return "ERR:"+String(e&&e.message||e)}})()`
    dataUrl = await evaluate(cdp, expr, { awaitPromise: true, timeoutMs }).catch(() => null)
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:")) {
      const comma = dataUrl.indexOf(",")
      const buf = Buffer.from(dataUrl.slice(comma + 1), "base64")
      if (buf.length) return { buf, ext: extFromUrl("", url) }
    }
  } else {
    const comma = url.indexOf(",")
    const mime = url.slice(5, url.indexOf(";")) || "image/png"
    const buf = Buffer.from(url.slice(comma + 1), "base64")
    if (buf.length) return { buf, ext: extFromUrl(mime, "") }
  }
  // Node 兜底
  try {
    const res = await fetch(url)
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length) return { buf, ext: extFromUrl("", url) }
    }
  } catch { /* ignore */ }
  throw new PoseError(`下载输出图片失败：${String(dataUrl || "empty").slice(0, 80)}`, "download_failed")
}

function summarizeTaskError(desc) {
  if (!desc) return "RunningHub 任务失败"
  try {
    const o = JSON.parse(desc)
    const node = o.node_name || ""
    const ex = o.exception_type || ""
    const msg = o.exception_message || o.message || ""
    const parts = [node, ex, msg].filter(Boolean)
    if (parts.length) return `RunningHub 任务失败：${parts.join(" / ").slice(0, 160)}`
  } catch { /* ignore */ }
  return `RunningHub 任务失败：${String(desc).replace(/\s+/g, " ").slice(0, 160)}`
}

/* ------------------------------ 提交与任务 ID ------------------------------ */

async function readTabTaskId(cdp) {
  return evaluate(cdp, `(function(){try{var raw=sessionStorage.getItem("rh-tab-task");if(!raw)return "";var o=JSON.parse(raw);return String(o&&o.taskId||"")}catch(e){return ""}})()`)
}

async function readLatestRhTask(cdp) {
  return evalJson(cdp, `(async function(){try{
    var tok=localStorage["Rh-Accesstoken"]||"";
    var r=await fetch("https://www.runninghub.cn/task/list",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json","Authorization":"Bearer "+tok},body:JSON.stringify({page:1,pageSize:10,current:1,size:10})});
    if(!r.ok)return JSON.stringify({id:""});
    var j=await r.json();
    var recs=(j&&j.data&&j.data.records)||[];
    var max="";
    for(var i=0;i<recs.length;i++){var id=String(recs[i].taskId||"");if(id>max)max=id}
    return JSON.stringify({id:max});
  }catch(e){return JSON.stringify({id:""})}})()`, { awaitPromise: true, timeoutMs: 12000 })
}

async function readVisibleDialogs(cdp) {
  return evalJson(cdp, `(function(){
    var out=[];
    var ds=document.querySelectorAll('[role="dialog"],[class*="modal"],[class*="Modal"],[id*="confirm"]');
    for(var i=0;i<ds.length;i++){
      var e=ds[i],st=getComputedStyle(e);
      if(st.display==="none"||st.visibility==="hidden"||st.opacity==="0")continue;
      var txt=(e.innerText||"").replace(/\\s+/g," ").trim();
      if(!txt||txt.length>600)continue;
      var bs=[],els=e.querySelectorAll("button,a[role=button]");
      for(var j=0;j<els.length;j++){var b=els[j],r=b.getBoundingClientRect();if(r.width>0&&r.height>0)bs.push({txt:(b.innerText||"").trim().slice(0,30),x:r.left+r.width/2,y:r.top+r.height/2})}
      out.push({txt:txt.slice(0,260),buttons:bs.slice(0,5)});
    }
    return JSON.stringify(out);
  })()`)
}

async function handleBlockingDialogs(cdp, targetId, log, isCancelled) {
  const list = await readVisibleDialogs(cdp).catch(() => [])
  if (!Array.isArray(list) || !list.length) return
  for (const d of list) {
    const txt = String(d.txt || "")
    if (/余额不足|并发上限|会员|登录|权限|不足/.test(txt)) {
      if (/并发上限|并发已满/.test(txt)) throw new PoseError("RunningHub 账号并发已满（其他任务正在占用），等待空位后自动重试", "rh_busy")
      throw new PoseError(`RunningHub 提示：${txt.slice(0, 140)}`, "rh_blocked")
    }
    if (/未保存|保存|确认|继续|丢弃/.test(txt) && Array.isArray(d.buttons)) {
      const ok = d.buttons.find((b) => /确认|保存|继续|仍要|是|运行/.test(b.txt || ""))
      if (ok) {
        await bringFront(cdp, targetId)
        await clickAt(cdp, ok.x, ok.y)
        log(`已自动确认 RunningHub 弹窗：${txt.slice(0, 60)}`)
        if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
      }
    }
  }
}

async function clickRunAndCapture(cdp, targetId, log, isCancelled) {
  await bringFront(cdp, targetId)
  await handleBlockingDialogs(cdp, targetId, log, isCancelled)
  const btn = await getButtonInfo(cdp, "editor-run-btn")
  if (!btn || !btn.visible) throw new PoseError("找不到「运行工作流」按钮", "no_run_btn")
  if (!/Ultra/i.test(btn.text || "")) {
    throw new PoseError(`当前档位不是 Ultra（按钮显示：${btn.text || "未知"}），已停止提交`, "tier_mismatch")
  }
  const beforeTask = (await readTabTaskId(cdp)) || ""
  const beforeLatest = (await readLatestRhTask(cdp))?.id || ""
  const beforeLines = new Set(
    String(await evaluate(cdp, "document.body.innerText")).split("\n").map((s) => s.trim()).filter(Boolean),
  )
  await bringFront(cdp, targetId)
  // 优先走 DOM click（不受坐标漂移/遮挡影响），失败再退回模拟坐标点击
  const domClicked = await evalJson(cdp, `(function(){try{var b=document.getElementById("editor-run-btn");if(!b)return JSON.stringify(false);b.click();return JSON.stringify(true)}catch(e){return JSON.stringify(false)}})()`)
  if (!domClicked) await clickAt(cdp, btn.x, btn.y)

  const deadline = Date.now() + 28000
  let newTaskId = ""
  let lastTextCheck = 0
  let lastApiCheck = 0
  while (Date.now() < deadline) {
    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    await sleep(400)
    const cur = await readTabTaskId(cdp)
    if (cur && cur !== beforeTask) { newTaskId = cur; break }
    if (Date.now() - lastApiCheck > 3000) {
      lastApiCheck = Date.now()
      const latest = (await readLatestRhTask(cdp))?.id || ""
      if (latest && latest > beforeLatest) { newTaskId = latest; break }
    }
    if (Date.now() - lastTextCheck > 1200) {
      lastTextCheck = Date.now()
      try {
        await handleBlockingDialogs(cdp, targetId, log, isCancelled)
        const lines = String(await evaluate(cdp, "document.body.innerText")).split("\n").map((s) => s.trim()).filter(Boolean)
        for (const l of lines) {
          if (beforeLines.has(l)) continue
          if (/并发/.test(l) && /上限|已满|占满/.test(l)) {
            throw new PoseError("RunningHub 账号并发已满（其他任务正在占用），等待空位后自动重试", "rh_busy")
          }
        }
      } catch (e) {
        if (e && (e.code === "rh_busy" || e.code === "rh_blocked" || e.code === "cancelled")) throw e
      }
    }
  }
  if (!newTaskId) {
    const hints = []
    try {
      const lines = String(await evaluate(cdp, "document.body.innerText")).split("\n").map((s) => s.trim()).filter(Boolean)
      hints.push(...lines.filter((l) => !beforeLines.has(l) && /失败|错误|不足|余额|积分|上限|超时|登录|激活|排队|并发|模型|会员|次数|GPU|任务|保存/.test(l)).slice(0, 4))
      const dlg = await readVisibleDialogs(cdp)
      if (Array.isArray(dlg)) for (const d of dlg) hints.push(String(d.txt).slice(0, 120))
    } catch { /* ignore */ }
    const snippet = hints.join("；").slice(0, 260)
    throw new PoseError(`提交失败：${snippet || "点击运行后 28 秒内未生成任务（已检查弹窗与任务列表）"}`, "submit_failed")
  }
  log(`已提交 RunningHub 任务：${newTaskId}`)
  return newTaskId
}

/* ------------------------------ 任务抽屉（进度 / 失败 / 取消） ------------------------------ */

async function drawerActive(cdp) {
  return evaluate(cdp, `!!document.querySelector(".bar-drawer-btn.active")`)
}

async function ensureDrawerOpen(cdp, targetId, log) {
  if (await drawerActive(cdp)) return true
  await bringFront(cdp, targetId)
  const info = await getButtonInfo(cdp, "editor-drawer-toggle")
  if (!info) return false
  await clickAt(cdp, info.x, info.y)
  for (let i = 0; i < 8; i++) {
    await sleep(300)
    if (await drawerActive(cdp)) return true
  }
  log("未能自动打开任务抽屉")
  return false
}

async function readRunningCount(cdp) {
  try {
    const v = await evaluate(cdp, `document.querySelectorAll("article.history-row.running-row").length`)
    return Number(v) || 0
  } catch { return 0 }
}

async function readTaskDrawer(cdp, taskId) {
  return evalJson(cdp, `(function(){
    var out={running:false,runningText:"",failed:false,failedText:"",anyToast:""};
    var rows=document.querySelectorAll("article.history-row");
    for(var i=0;i<rows.length;i++){
      var a=rows[i];var t=(a.innerText||"").replace(/\\s+/g," ").trim();
      if(t.indexOf(${JSON.stringify(taskId)})<0)continue;
      if(a.classList.contains("running-row")){out.running=true;out.runningText=t}
      else if(a.classList.contains("is-failed")){out.failed=true;out.failedText=t}
    }
    var toastEls=document.querySelectorAll(".xl-toast, .toast, [class*=toast]");
    var arr=[];for(var j=0;j<toastEls.length;j++){var s=(toastEls[j].innerText||"").trim();if(s)arr.push(s)}
    out.anyToast=arr.join(" | ").slice(0,200);
    return JSON.stringify(out);
  })()`)
}

async function clickCancelForTask(cdp, targetId, taskId, log) {
  await ensureDrawerOpen(cdp, targetId, log)
  for (let i = 0; i < 12; i++) {
    const target = await evalJson(cdp, `(function(){
      var rows=document.querySelectorAll("article.history-row.running-row");
      for(var k=0;k<rows.length;k++){
        var a=rows[k];var t=(a.innerText||"").replace(/\\s+/g," ").trim();
        if(t.indexOf(${JSON.stringify(taskId)})>=0){
          var b=a.querySelector(".row-cancel-link");
          if(b){var r=b.getBoundingClientRect();if(r.width>0)return JSON.stringify({x:r.left+r.width/2,y:r.top+r.height/2})}
        }
      }
      return JSON.stringify(null);
    })()`)
    if (target) {
      await bringFront(cdp, targetId)
      await clickAt(cdp, target.x, target.y)
      log(`已点击任务 ${taskId} 的取消按钮`)
      await sleep(1200)
      return true
    }
    await sleep(900)
  }
  return false
}

function parseProgress(runningText) {
  const t = String(runningText || "")
  const m = t.match(/(生成中|排队中(?:\s*·\s*前方\s*\d+\s*位)?)\s*(\d{1,2}:\d{2})?/)
  return m ? m[0].replace(/\s+/g, " ").trim() : ""
}

function parseFailure(failedText) {
  const t = String(failedText || "")
  if (/已取消/.test(t)) return { code: "cancelled", message: "任务已取消" }
  const label = /运行超时/.test(t) ? "运行超时" : /安全拦截/.test(t) ? "安全拦截" : /任务失败/.test(t) ? "任务失败" : ""
  const compact = t.replace(/\s+/g, " ").trim()
  const tail = compact.replace(/^.*?(?:反馈|删除|重试)\s*/, "")
  return { code: "task_failed", message: `RunningHub ${label || "任务失败"}${tail && tail !== compact ? `：${tail.slice(0, 120)}` : ""}` }
}

/* ------------------------------ 下载结果图 ------------------------------ */

function extFromMime(mime) {
  const m = String(mime || "").toLowerCase()
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg"
  if (m.includes("webp")) return "webp"
  if (m.includes("gif")) return "gif"
  return "png"
}

async function downloadImage(cdp, img, timeoutMs = 120000) {
  const type = img.type || "output"
  const url = `https://www.runninghub.cn/comfyui/view?type=${encodeURIComponent(type)}&filename=${encodeURIComponent(img.filename)}&subfolder=${encodeURIComponent(img.subfolder || "")}`
  const expr = `(async function(){try{
    var tok=localStorage["Rh-Accesstoken"]||"";
    var r=await fetch(${JSON.stringify(url)},{credentials:"include",headers:tok?{"Authorization":"Bearer "+tok}:{}});
    if(!r.ok)return "ERR:HTTP "+r.status;
    var b=await r.blob();
    var d=await new Promise(function(res,rej){var fr=new FileReader();fr.onload=function(){res(fr.result)};fr.onerror=function(){rej(new Error("read fail"))};fr.readAsDataURL(b)});
    return d;
  }catch(e){return "ERR:"+String(e&&e.message||e)}})()`
  const dataUrl = await evaluate(cdp, expr, { awaitPromise: true, timeoutMs })
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    throw new PoseError(`下载输出图片失败：${String(dataUrl || "empty").slice(0, 100)}`, "download_failed")
  }
  const comma = dataUrl.indexOf(",")
  const mime = dataUrl.slice(5, dataUrl.indexOf(";")) || "image/png"
  const buf = Buffer.from(dataUrl.slice(comma + 1), "base64")
  if (!buf.length) throw new PoseError("下载输出图片为空", "download_failed")
  return { buf, ext: extFromMime(mime) }
}

function pickOutputImage(state) {
  const images = state && Array.isArray(state.images) ? state.images : null
  if (!images || !images.length) return null
  const last = images[images.length - 1]
  if (!last || !last.filename) return null
  return { filename: String(last.filename), subfolder: String(last.subfolder || ""), type: String(last.type || "output") }
}

const imgKey = (img) => img ? `${img.type}|${img.subfolder}|${img.filename}` : ""

/* ------------------------------ 主流程 ------------------------------ */

export async function runPoseTask(ctx) {
  const { task, update, log, isCancelled, dataDir } = ctx
  let cdp = null
  let targetId = ""
  let submitted = false
  let rhTaskId = ""
  let finalize = null // 结果回调

  const cleanupTab = async () => {
    try { if (cdp) { await cdp.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {}); cdp.close() } } catch { /* ignore */ }
    cdp = null
    if (targetId) { await closeTab(targetId).catch(() => {}); targetId = "" }
  }

  try {
    if (isCancelled()) {
      update({ status: "cancelled", stage: "已取消", finishedAt: Date.now() })
      return
    }
    const outDir = path.join(dataDir, "outputs", task.id)
    fs.mkdirSync(outDir, { recursive: true })

    update({ status: "preparing", stage: "打开工作流页面", startedAt: Date.now(), error: "" })
    log("正在打开 RunningHub 工作流页面…")
    const tab = await openWorkflowTab(BROWSER_PORT)
    cdp = tab.cdp
    targetId = tab.targetId
    // 新标签页 Page.setInterceptFileChooserDialog 已在 openWorkflowTab 里开启
    await waitWorkflowReady(cdp, log, isCancelled)
    await installSkipEndNodeHook(cdp, log)

    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    update({ stage: "选择 Ultra 档位" })
    await withUiLock(() => selectTierUltra(cdp, targetId, log))

    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    update({ stage: "上传姿势参考图" })
    log("上传姿势参考图到节点 700…")
    const poseVal = await withUiLock(() => uploadToLoadImage(cdp, targetId, NODE_POSE, "姿势参考图", task.posePath, log, isCancelled))
    update({ poseFileName: poseVal })

    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    update({ stage: "上传人物图" })
    log("上传人物全身图到节点 218…")
    const personVal = await withUiLock(() => uploadToLoadImage(cdp, targetId, NODE_PERSON, "人物全身图", task.personPath, log, isCancelled))
    update({ personFileName: personVal })

    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    update({ stage: "填写提示词" })
    await withUiLock(() => fillPrompt(cdp, targetId, task.prompt || "", log, isCancelled))

    if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
    // 末尾 1004/1005 已在提交过滤器里剔除，画布保持原样（不产生未保存状态），
    // 任务正常成功后从任务接口/画布节点 113、644 读取输出图。
    update({ stage: "提交任务" })
    log("点击「运行 Ultra」提交任务…")
    const busyWaitStart = Date.now()
    const BUSY_WAIT_MAX = 25 * 60 * 1000
    while (true) {
      if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
      try {
        rhTaskId = await withUiLock(() => clickRunAndCapture(cdp, targetId, log, isCancelled))
        break
      } catch (e) {
        if (!e || e.code !== "rh_busy") throw e
        const cnt = await readRunningCount(cdp).catch(() => 0)
        update({ stage: "RunningHub 并发已满，等待空位…", progress: `占用 ${cnt}/${Math.max(cnt, 3)}` })
        log(`RunningHub 账号并发已满（当前有 ${cnt} 个任务在跑），等待空位后自动重试…`)
        if (Date.now() - busyWaitStart > BUSY_WAIT_MAX) {
          throw new PoseError("等待 RunningHub 并发空位超时（其他任务长时间占满并发），请稍后重新提交", "rh_busy_timeout")
        }
        for (let i = 0; i < 12; i++) {
          await sleep(1000)
          if (isCancelled()) throw new PoseError("任务已取消", "cancelled")
        }
        update({ stage: "提交任务", progress: "" })
      }
    }
    submitted = true
    update({ rhTaskId, stage: "已提交，等待生成", stageStartedAt: Date.now(), progress: "" })

    // 打开任务抽屉方便轮询进度/失败状态
    await withUiLock(() => ensureDrawerOpen(cdp, targetId, log))

    const started = Date.now()
    const HARD_TIMEOUT_MS = 50 * 60 * 1000
    let previewKey = ""
    let finalKey = ""
    let previewSaved = false
    let finalAt = 0
    let cancelClicked = false
    let cancelClickAt = 0
    let cancelDeadline = 0
    let lastProgress = ""
    let loopN = 0
    let taskRec = null
    let successNoOut = 0

    // 保存 RunningHub 任务接口返回的输出图（preview=节点 113 一采；final=节点 644 最终图）
    const saveOutFromApi = async (kind, item) => {
      const { buf, ext } = await downloadByUrl(cdp, item.url, 150000)
      const rel = `outputs/${task.id}/${kind}.${ext}`
      fs.writeFileSync(path.join(dataDir, rel), buf)
      const ts = Date.now()
      if (kind === "preview") {
        previewKey = `api:${item.nodeId || ""}|${item.url}`
        previewSaved = true
        update({ previewFile: `preview.${ext}`, previewUrl: `/files/${task.id}/preview.${ext}?v=${ts}`, previewAt: ts, stage: "已出预览图，等待最终图" })
      } else {
        finalKey = `api:${item.nodeId || ""}|${item.url}`
        update({ finalFile: `final.${ext}`, finalUrl: `/files/${task.id}/final.${ext}?v=${ts}` })
      }
      log(`${kind === "preview" ? "预览图（节点 113 一采）" : "最终图（节点 644）"}已保存（${(buf.length / 1024).toFixed(0)} KB）`)
    }

    // 任务失败（末尾 1004 报错）时，画布上的 113/644 可能还留着最后回填的图，最后再抓一次
    const sweepOutputs = async () => {
      try {
        const [sA, sB] = await Promise.all([
          readNodeState(cdp, NODE_PREVIEW).catch(() => null),
          readNodeState(cdp, NODE_FINAL).catch(() => null),
        ])
        const iA = pickOutputImage(sA)
        const iB = pickOutputImage(sB)
        if (iA && !previewSaved) {
          try {
            const { buf, ext } = await downloadImage(cdp, iA)
            fs.writeFileSync(path.join(dataDir, `outputs/${task.id}/preview.${ext}`), buf)
            previewKey = imgKey(iA)
            previewSaved = true
            update({ previewFile: `preview.${ext}`, previewUrl: `/files/${task.id}/preview.${ext}?v=${Date.now()}`, previewAt: Date.now() })
            log(`预览图（节点 113）已保存（${(buf.length / 1024).toFixed(0)} KB）`)
          } catch (e) { log(`预览图补抓失败：${e.message || e}`) }
        }
        if (iB && !finalKey) {
          try {
            const { buf, ext } = await downloadImage(cdp, iB)
            fs.writeFileSync(path.join(dataDir, `outputs/${task.id}/final.${ext}`), buf)
            finalKey = imgKey(iB)
            update({ finalFile: `final.${ext}`, finalUrl: `/files/${task.id}/final.${ext}?v=${Date.now()}` })
            log(`最终图（节点 644）已保存（${(buf.length / 1024).toFixed(0)} KB）`)
          } catch (e) { log(`最终图补抓失败：${e.message || e}`) }
        }
      } catch { /* ignore */ }
    }

    while (true) {
      await sleep(1500)
      const now = Date.now()
      loopN++
      if (now - started > HARD_TIMEOUT_MS) {
        throw new PoseError("任务超时（50 分钟仍未完成）", "timeout")
      }
      if (isCancelled() && !cancelClicked) {
        cancelClicked = true
        cancelClickAt = now
        cancelDeadline = now + 25000
        log("收到取消请求，点击 RunningHub 任务上的取消按钮…")
        update({ stage: "正在取消…", cancelRequested: true })
        const ok = await withUiLock(() => clickCancelForTask(cdp, targetId, rhTaskId, log)).catch(() => false)
        if (!ok) log("未找到运行中的任务行，稍后直接关闭标签页")
      }

      // 1) 读取画布输出节点
      const [s113, s644] = await Promise.all([
        readNodeState(cdp, NODE_PREVIEW).catch(() => null),
        readNodeState(cdp, NODE_FINAL).catch(() => null),
      ])
      const img113 = pickOutputImage(s113)
      const img644 = pickOutputImage(s644)

      // 先取一采预览（113），再取二采最终图（644）；某一张下载失败不影响另一张
      if (img113 && !previewSaved) {
        const key = imgKey(img113)
        if (key !== previewKey) {
          try {
            const { buf, ext } = await downloadImage(cdp, img113)
            fs.writeFileSync(path.join(dataDir, `outputs/${task.id}/preview.${ext}`), buf)
            previewKey = key
            previewSaved = true
            log(`预览图（节点 113）已出图（${(buf.length / 1024).toFixed(0)} KB），继续等待最终图…`)
            update({
              previewFile: `preview.${ext}`,
              previewUrl: `/files/${task.id}/preview.${ext}?v=${Date.now()}`,
              previewAt: Date.now(),
              stage: finalKey ? "已完成" : "已出预览图，等待最终图",
            })
          } catch (e) {
            log(`预览图下载失败（稍后重试）：${e.message || e}`)
          }
        }
      }

      if (img644 && !finalKey) {
        const key = imgKey(img644)
        if (key !== finalKey) {
          try {
            log("检测到最终图（节点 644），正在下载…")
            const { buf, ext } = await downloadImage(cdp, img644)
            fs.writeFileSync(path.join(dataDir, `outputs/${task.id}/final.${ext}`), buf)
            finalKey = key
            finalAt = Date.now()
            log(`最终图已保存（${(buf.length / 1024).toFixed(0)} KB）`)
            update({
              finalFile: `final.${ext}`,
              finalUrl: `/files/${task.id}/final.${ext}?v=${Date.now()}`,
              stage: previewSaved ? "已完成" : "最终图已保存，等待预览图…",
            })
          } catch (e) {
            log(`最终图下载失败（稍后重试）：${e.message || e}`)
            finalAt = 0
          }
        }
      }
      if (finalKey && (previewSaved || (finalAt && now - finalAt > 20000))) {
        if (!previewSaved) log("最终图已保存，但未读取到一采预览图（节点 113）")
        update({ status: "success", stage: "已完成", finishedAt: Date.now(), progress: "", error: "" })
        log("结果图已读取，任务完成")
        break
      }

      // 2) 通过 RunningHub 任务接口读取状态与输出图（云端运行不会把一采 113 回填到画布节点，必须走接口）
      if (loopN === 1 || loopN % 4 === 0) {
        const rec = await fetchTaskRecord(cdp, rhTaskId).catch(() => null)
        if (rec && rec.status) taskRec = rec
      }
      if (taskRec && taskRec.status) {
        const st = String(taskRec.status).toUpperCase()
        if (st === "SUCCESS") {
          let outs = parseTaskOutputs(taskRec.results)
          if (!outs.length && !previewSaved && !finalKey) {
            taskRec = await fetchTaskRecord(cdp, rhTaskId).catch(() => taskRec)
            outs = parseTaskOutputs(taskRec && taskRec.results)
          }
          if (outs.length) {
            log(`RunningHub 任务成功，输出 ${outs.length} 张（${outs.map((o) => (o.nodeId || "?") + ":" + (o.fileType || "")).join("，")}）`)
            let pickPreview = outs.find((o) => o.nodeId === NODE_PREVIEW) || null
            let pickFinal = outs.find((o) => o.nodeId === NODE_FINAL) || null
            const rest = outs.filter((o) => o !== pickPreview && o !== pickFinal)
            if (!pickPreview && !pickFinal && rest.length === 1) pickFinal = rest[0]
            else if (!pickPreview && !pickFinal && rest.length >= 2) { pickPreview = rest[0]; pickFinal = rest[rest.length - 1] }
            else if (rest.length) {
              if (!pickPreview) pickPreview = rest[0]
              if (!pickFinal) pickFinal = rest[rest.length - 1]
            }
            if (pickPreview && !previewSaved) {
              try { await saveOutFromApi("preview", pickPreview) } catch (e) { log(`预览图保存失败：${e.message || e}`) }
            }
            if (pickFinal && !finalKey) {
              try { await saveOutFromApi("final", pickFinal) } catch (e) { log(`最终图保存失败：${e.message || e}`) }
            }
          }
          if (previewSaved || finalKey) {
            update({ status: "success", stage: "已完成", finishedAt: Date.now(), progress: "", error: "" })
            log("任务已完成，结果图已读取")
            break
          }
          successNoOut++
          if (successNoOut >= 15) {
            const msg = "RunningHub 任务显示成功，但始终未读取到输出图"
            update({ status: "failed", stage: "失败", error: msg, finishedAt: Date.now(), progress: "" })
            log(`任务失败：${msg}`)
            break
          }
        } else if (st === "FAILED" || st === "FAIL" || st === "CANCELED" || st === "CANCELLED") {
          if (!previewSaved || !finalKey) await sweepOutputs()
          if (finalKey) {
            update({ status: "success", stage: "已完成", finishedAt: Date.now(), progress: "", error: "" })
            log("平台任务状态为失败，但输出图已读取到，按完成处理")
            break
          }
          const msg = previewSaved
            ? summarizeTaskError(taskRec.desc) + "（已读取到一采预览图，但未读取到最终图）"
            : summarizeTaskError(taskRec.desc)
          update({ status: "failed", stage: "失败", error: msg, finishedAt: Date.now(), progress: "" })
          log(`任务失败：${msg}`)
          break
        }
      }

      // 3) 读取任务抽屉状态
      const drawer = await readTaskDrawer(cdp, rhTaskId).catch(() => null)
      if (drawer) {
        const prog = parseProgress(drawer.runningText)
        if (prog && prog !== lastProgress) {
          lastProgress = prog
          update({ progress: prog })
        }
        if (drawer.failed) {
          if (cancelClicked) {
            update({ status: "cancelled", stage: "已取消", finishedAt: Date.now(), progress: "" })
            log("任务已取消")
            break
          }
          // 页面抽屉判失败不等于最终结果：先用任务接口确认（可能任务实际成功，或 644 图刚回填还有机会保存）
          const recNow = await fetchTaskRecord(cdp, rhTaskId).catch(() => null)
          if (recNow && recNow.status) taskRec = recNow
          const stNow = String((taskRec && taskRec.status) || "").toUpperCase()
          if (stNow === "SUCCESS") { await sleep(300); continue }
          if (!previewSaved || !finalKey) await sweepOutputs()
          if (finalKey) {
            update({ status: "success", stage: "已完成", finishedAt: Date.now(), progress: "", error: "" })
            log("平台任务状态为失败，但输出图已读取到，按完成处理")
            break
          }
          const f = parseFailure(drawer.failedText)
          const msgF = previewSaved ? f.message + "（已读取到一采预览图，但未读取到最终图）" : f.message
          update({ status: "failed", stage: "失败", error: msgF, finishedAt: Date.now(), progress: "" })
          log(`任务失败：${msgF}`)
          break
        }
        if (!drawer.running && !drawer.failed) {
          // 可能在刷新间隙；如果刚取消且过期，直接落取消
          if (cancelClicked && Date.now() > cancelDeadline) {
            update({ status: "cancelled", stage: "已取消", finishedAt: Date.now(), progress: "" })
            log("取消等待超时，按已取消处理")
            break
          }
        }
      }
      if (cancelClicked) {
        // 给取消后的任务行一个短暂宽限，看是否出现最终图或已取消状态
        if (Date.now() > cancelDeadline) {
          if (finalKey) {
            // 已经出了最终图算成功
            update({ status: "success", stage: "已完成", finishedAt: Date.now(), progress: "" })
          } else {
            update({ status: "cancelled", stage: "已取消", finishedAt: Date.now(), progress: "" })
            log("任务已取消")
          }
          break
        }
        // 若任务行消失且已是取消状态，正常会由上面 failed 分支处理
      }
      if (!drawer && !previewSaved && cancelClicked) {
        // ignore
      }
    }
    finalize = true
  } catch (e) {
    if (e && e.code === "cancelled") {
      // 用户取消（可能已经提交过，需要尝试点取消）
      if (submitted && rhTaskId && cdp) {
        update({ stage: "正在取消…", status: "running", cancelRequested: true })
        const ok = await withUiLock(() => clickCancelForTask(cdp, targetId, rhTaskId, log)).catch(() => false)
        if (!ok) log("未能点击到取消按钮，直接关闭标签页")
        await sleep(1200)
      }
      update({ status: "cancelled", stage: "已取消", finishedAt: Date.now(), progress: "", error: "" })
    } else if (ctx.isCancelled() && submitted && rhTaskId && cdp) {
      // 任务在 preparing 期间被取消：也按取消落库
      const ok = await withUiLock(() => clickCancelForTask(cdp, targetId, rhTaskId, log)).catch(() => false)
      if (!ok) log("未能点击到取消按钮，直接关闭标签页")
      update({ status: "cancelled", stage: "已取消", finishedAt: Date.now(), progress: "", error: "" })
    } else {
      const code = e?.code || "error"
      const msg = String(e?.message || e || "未知错误")
      log(`任务失败：${msg}`)
      update({ status: "failed", stage: code === "need_login" ? "需要登录 RunningHub" : "失败", error: msg, errorCode: code, finishedAt: Date.now(), progress: "" })
    }
  } finally {
    await cleanupTab()
  }
}
