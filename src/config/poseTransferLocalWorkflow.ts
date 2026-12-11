// 姿势迁移 · 本地 ComfyUI API 工作流
// 模型一：用户 0806 本地跑通 UI JSON 转换；模型二：既有本地模板
// 人物 #366 + 姿势 #647 → SaveImage #644
import type { ComfyWorkflow } from "./comfyuiWorkflow"

export type PoseTransferLocalVariant = "1" | "2"

export const POSE_TRANSFER_LOCAL_META: Record<PoseTransferLocalVariant, { personNode: string; poseNode: string; saveNode: string; title: string }> = {
  "1": { personNode: "366", poseNode: "647", saveNode: "644", title: "姿势迁移-模型一" },
  "2": { personNode: "366", poseNode: "647", saveNode: "644", title: "姿势迁移-模型二" },
}

const TEMPLATES: Record<PoseTransferLocalVariant, ComfyWorkflow> = {
  "1": {
    "3": {
      class_type: "KSampler",
      inputs: {
        model: ["66", 0],
        positive: ["174", 0],
        negative: ["111", 0],
        latent_image: ["176", 0],
        seed: 357552335450609,
        steps: 4,
        cfg: 1,
        sampler_name: "euler",
        scheduler: "beta",
        denoise: 1
      },
      _meta: { title: "KSampler" },
    },
    "8": {
      class_type: "VAEDecode",
      inputs: {
        samples: ["3", 0],
        vae: ["39", 0]
      },
      _meta: { title: "VAEDecode" },
    },
    "37": {
      class_type: "UNETLoader",
      inputs: {
        unet_name: "Qwen-Image-Edit-2509_fp8_e4m3fn.safetensors",
        weight_dtype: "fp8_e4m3fn"
      },
      _meta: { title: "UNETLoader" },
    },
    "38": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen_2.5_vl_7b_fp8_scaled(1).safetensors",
        type: "qwen_image",
        device: "default"
      },
      _meta: { title: "CLIPLoader" },
    },
    "39": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "qwen_image_vae.safetensors"
      },
      _meta: { title: "VAELoader" },
    },
    "66": {
      class_type: "ModelSamplingAuraFlow",
      inputs: {
        model: ["89", 0],
        shift: 3
      },
      _meta: { title: "ModelSamplingAuraFlow" },
    },
    "89": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["37", 0],
        lora_name: "Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors",
        strength_model: 1
      },
      _meta: { title: "LoraLoaderModelOnly" },
    },
    "111": {
      class_type: "CLIPTextEncode",
      inputs: {
        clip: ["38", 0],
        text: ""
      },
      _meta: { title: "CLIPTextEncode" },
    },
    "126": {
      class_type: "ImageScaleToTotalPixels",
      inputs: {
        image: ["366", 0],
        upscale_method: "lanczos",
        megapixels: 1,
        resolution_steps: 1
      },
      _meta: { title: "ImageScaleToTotalPixels" },
    },
    "174": {
      class_type: "TextEncodeQwenImageEditPlus",
      inputs: {
        clip: ["38", 0],
        vae: ["39", 0],
        image1: ["126", 0],
        image2: ["649", 0],
        prompt: ["179", 0]
      },
      _meta: { title: "TextEncodeQwenImageEditPlus" },
    },
    "176": {
      class_type: "EmptyLatentImage",
      inputs: {
        width: ["177", 0],
        height: ["177", 1],
        batch_size: 1
      },
      _meta: { title: "EmptyLatentImage" },
    },
    "177": {
      class_type: "GetImageSize",
      inputs: {
        image: ["126", 0]
      },
      _meta: { title: "GetImageSize" },
    },
    "179": {
      class_type: "CR Prompt List",
      inputs: {
        prepend_text: "Use image 2 only as the pose keypoint reference. Transfer the full-body pose structure shown in image 2 to the person in image 1. Do not copy the identity, clothing, hairstyle, background, or styling from image 2.",
        multiline_text: "Match the complete arm-focused pose shown in image 2, including the shoulder angles, upper-arm directions, elbow bends, forearm angles, wrist positions, arm extension, distance between the arms and torso, hand location, torso lean, head direction, leg placement, and overall balance. Preserve which arm is raised, lowered, extended, crossed, folded, or placed near the face or body. Keep both arms proportionate, naturally connected to the shoulders, and anatomically coherent while maintaining the full-body pose from the reference.",
        append_text: "Preserve the identity, face, facial features, hairstyle, hair color, makeup, body appearance, body proportions, outfit, exact garment construction, silhouette, neckline, sleeves, straps, layers, fabric, color, pattern, shoes, accessories, and overall styling from image 1. Keep the anatomy natural, the body balanced, and the transferred pose physically coherent.",
        start_index: 0,
        max_rows: 1
      },
      _meta: { title: "CR Prompt List" },
    },
    "366": {
      class_type: "LoadImage",
      inputs: {
        image: ""
      },
      _meta: { title: "LoadImage" },
    },
    "644": {
      class_type: "SaveImage",
      inputs: {
        images: ["8", 0],
        filename_prefix: "ComfyUI"
      },
      _meta: { title: "SaveImage" },
    },
    "647": {
      class_type: "LoadImage",
      inputs: {
        image: ""
      },
      _meta: { title: "LoadImage" },
    },
    "648": {
      class_type: "ImageScaleToTotalPixels",
      inputs: {
        image: ["647", 0],
        upscale_method: "lanczos",
        megapixels: 1,
        resolution_steps: 1
      },
      _meta: { title: "ImageScaleToTotalPixels" },
    },
    "649": {
      class_type: "DWPreprocessor",
      inputs: {
        image: ["647", 0],
        detect_hand: "enable",
        detect_body: "enable",
        detect_face: "enable",
        resolution: 1024,
        bbox_detector: "yolox_l.torchscript.pt",
        pose_estimator: "dw-ll_ucoco_384_bs5.torchscript.pt",
        scale_stick_for_xinsr_cn: "disable"
      },
      _meta: { title: "DWPreprocessor" },
    }
  },
  "2": {
    "3": {
      class_type: "KSampler",
      inputs: {
        model: ["66", 0],
        positive: ["174", 0],
        negative: ["111", 0],
        latent_image: ["176", 0],
        seed: 162378894984205,
        steps: 4,
        cfg: 1,
        sampler_name: "euler",
        scheduler: "beta",
        denoise: 1
      },
      _meta: { title: "KSampler" },
    },
    "8": {
      class_type: "VAEDecode",
      inputs: {
        samples: ["3", 0],
        vae: ["39", 0]
      },
      _meta: { title: "VAE Decode" },
    },
    "37": {
      class_type: "UNETLoader",
      inputs: {
        unet_name: "qwen_image_edit_2509_fp8_e4m3fn.safetensors",
        weight_dtype: "fp8_e4m3fn"
      },
      _meta: { title: "Load Diffusion Model" },
    },
    "38": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen_2.5_vl_7b_fp8_scaled.safetensors",
        type: "qwen_image",
        device: "default"
      },
      _meta: { title: "Load CLIP" },
    },
    "39": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "qwen_image_vae.safetensors"
      },
      _meta: { title: "Load VAE" },
    },
    "66": {
      class_type: "ModelSamplingAuraFlow",
      inputs: {
        model: ["89", 0],
        shift: 3
      },
      _meta: { title: "ModelSamplingAuraFlow" },
    },
    "89": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["37", 0],
        lora_name: "Qwen-Image-Lightning-4steps-V1.0.safetensors",
        strength_model: 1
      },
      _meta: { title: "Load LoRA" },
    },
    "111": {
      class_type: "CLIPTextEncode",
      inputs: {
        clip: ["38", 0],
        text: ""
      },
      _meta: { title: "CLIP Text Encode (Positive Prompt)" },
    },
    "126": {
      class_type: "ImageScaleToTotalPixels",
      inputs: {
        image: ["366", 0],
        upscale_method: "lanczos",
        megapixels: 1,
        resolution_steps: 1
      },
      _meta: { title: "Scale Image to Total Pixels" },
    },
    "174": {
      class_type: "TextEncodeQwenImageEditPlus",
      inputs: {
        clip: ["38", 0],
        vae: ["39", 0],
        image1: ["126", 0],
        image2: ["649", 0],
        prompt: ["179", 0]
      },
      _meta: { title: "TextEncodeQwenImageEditPlus" },
    },
    "176": {
      class_type: "EmptyLatentImage",
      inputs: {
        width: ["177", 0],
        height: ["177", 1],
        batch_size: 512
      },
      _meta: { title: "Empty Latent Image" },
    },
    "177": {
      class_type: "GetImageSize",
      inputs: {
        image: ["126", 0]
      },
      _meta: { title: "Get Image Size" },
    },
    "179": {
      class_type: "CR Prompt List",
      inputs: {
        prepend_text: "Use image 2 only as the pose keypoint reference. Transfer the full-body pose structure shown in image 2 to the person in image 1. Do not copy the identity, clothing, hairstyle, background, or styling from image 2.",
        multiline_text: "Match the complete standing pose shown in image 2, including the torso direction, shoulder line, shoulder height difference, hip shift, pelvis angle, arm placement, elbow bends, hand position, leg relationship, knee direction, foot angle, head direction, and overall weight distribution. Clearly preserve which leg supports the body and how the other leg crosses, bends, extends, or rests. Keep the asymmetry and body line of the reference pose without forcing the model back into a symmetrical front-facing stance. Maintain natural balance, believable joint alignment, and a clean fashion-oriented silhouette.",
        append_text: "Preserve the identity, face, facial features, hairstyle, hair color, makeup, body appearance, body proportions, outfit, exact garment construction, silhouette, neckline, sleeves, straps, layers, fabric, color, pattern, shoes, accessories, and overall styling from image 1. Keep the anatomy natural, the body balanced, and the transferred pose physically coherent.",
        start_index: 0,
        max_rows: 1
      },
      _meta: { title: "📜 CR Prompt List" },
    },
    "366": {
      class_type: "LoadImage",
      inputs: {
        image: ""
      },
      _meta: { title: "Load Image" },
    },
    "644": {
      class_type: "SaveImage",
      inputs: {
        images: ["8", 0],
        filename_prefix: "ComfyUI"
      },
      _meta: { title: "Save Image" },
    },
    "647": {
      class_type: "LoadImage",
      inputs: {
        image: ""
      },
      _meta: { title: "Pose Reference Image" },
    },
    "648": {
      class_type: "ImageScaleToTotalPixels",
      inputs: {
        image: ["647", 0],
        upscale_method: "lanczos",
        megapixels: 1,
        resolution_steps: 1
      },
      _meta: { title: "Resize Pose Reference Image" },
    },
    "649": {
      class_type: "DWPreprocessor",
      inputs: {
        image: ["647", 0],
        detect_hand: "enable",
        detect_body: "enable",
        detect_face: "enable",
        resolution: 1024,
        bbox_detector: "yolox_l.torchscript.pt",
        pose_estimator: "dw-ll_ucoco_384_bs5.torchscript.pt",
        scale_stick_for_xinsr_cn: "disable"
      },
      _meta: { title: "DWPreprocessor" },
    }
  },
}

export function resolvePoseTransferLocalVariant(scalars: Record<string, string | boolean>): PoseTransferLocalVariant {
  const v = String(scalars.modelVariant || "1")
  return v === "2" ? "2" : "1"
}

export function buildPoseTransferLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  /** 批量姿势时指定当前这张姿势 filename */
  poseFilename?: string
}): ComfyWorkflow {
  const variant = resolvePoseTransferLocalVariant(input.scalars)
  const tpl = TEMPLATES[variant]
  if (!tpl) throw new Error(`本地姿势迁移工作流缺失：模型${variant}`)
  const wf = JSON.parse(JSON.stringify(tpl)) as ComfyWorkflow
  const meta = POSE_TRANSFER_LOCAL_META[variant]

  const person = input.uploadedFilenames.personImage || ""
  if (!person) throw new Error("请先上传人物图")
  if (wf[meta.personNode]?.class_type === "LoadImage") {
    wf[meta.personNode].inputs.image = person
  }

  const poses = (input.multiUploadedFilenames.poseImages || []).filter(Boolean)
  const pose =
    input.poseFilename ||
    poses[0] ||
    input.uploadedFilenames.poseImage ||
    input.uploadedFilenames.poseImages ||
    ""
  if (!pose) throw new Error("请先上传姿势参考图")
  if (wf[meta.poseNode]?.class_type === "LoadImage") {
    wf[meta.poseNode].inputs.image = pose
  }

  // 随机 seed
  for (const node of Object.values(wf)) {
    if (!node?.inputs) continue
    if (typeof node.inputs.seed === "number") {
      node.inputs.seed = Math.floor(Math.random() * 1_000_000_000_000)
    }
  }
  return wf
}

export function listPoseTransferLocalSaveNodeIds(): string[] {
  return Array.from(new Set(Object.values(POSE_TRANSFER_LOCAL_META).map((m) => m.saveNode)))
}
