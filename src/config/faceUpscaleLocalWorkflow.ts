// 高清放大 · 本地 ComfyUI API 工作流（用户 0806 三份本地跑通 UI JSON 转换）
// variants: upscale-only / face-generic / face-dingzhen；纯本机算力，无 RH API 节点
import type { ComfyWorkflow } from "./comfyuiWorkflow"

export type FaceUpscaleLocalVariant = "upscale-only" | "face-generic" | "face-dingzhen"

export const FACE_UPSCALE_LOCAL_META: Record<FaceUpscaleLocalVariant, { loadNode: string; saveNode: string; title: string }> = {
  "upscale-only": { loadNode: "20", saveNode: "35", title: "仅高清放大" },
  "face-generic": { loadNode: "419", saveNode: "389", title: "高清+脸部修复·通用" },
  "face-dingzhen": { loadNode: "400", saveNode: "389", title: "高清+脸部修复·丁真" },
}
const TEMPLATES: Record<FaceUpscaleLocalVariant, ComfyWorkflow> = {
  "upscale-only": {
    "1": {
      class_type: "FluxKVCache",
      inputs: {
        model: ["27", 0]
      },
      _meta: { title: "FluxKVCache" },
    },
    "6": {
      class_type: "ConditioningZeroOut",
      inputs: {
        conditioning: ["21", 0]
      },
      _meta: { title: "ConditioningZeroOut" },
    },
    "7": {
      class_type: "ReferenceLatent",
      inputs: {
        conditioning: ["21", 0],
        latent: ["14", 0]
      },
      _meta: { title: "ReferenceLatent" },
    },
    "8": {
      class_type: "ReferenceLatent",
      inputs: {
        conditioning: ["6", 0],
        latent: ["14", 0]
      },
      _meta: { title: "ReferenceLatent" },
    },
    "9": {
      class_type: "VAEEncodeTiled",
      inputs: {
        pixels: ["15", 0],
        vae: ["12", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      },
      _meta: { title: "VAEEncodeTiled" },
    },
    "10": {
      class_type: "SZ_KleinTiledKSampler",
      inputs: {
        model: ["1", 0],
        positive: ["7", 0],
        negative: ["8", 0],
        latent_image: ["14", 0],
        latent_blend: ["9", 0],
        seed: 539414769991929,
        steps: 4,
        cfg: 1,
        sampler_name: "sa_solver",
        scheduler: "FlowMatchEulerDiscreteScheduler",
        denoise: 1,
        tile_width: 512,
        tile_height: 512,
        overlap: 128,
        blend_strength: 0.3,
        color_preserve: 0.1
      },
      _meta: { title: "SZ_KleinTiledKSampler" },
    },
    "11": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen_3_8b_fp8mixed.safetensors",
        type: "flux2",
        device: "default"
      },
      _meta: { title: "CLIPLoader" },
    },
    "12": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "flux2-vae.safetensors"
      },
      _meta: { title: "VAELoader" },
    },
    "13": {
      class_type: "UNETLoader",
      inputs: {
        // 本机常见装的是非 fp8 版；fp8 文件名在部分机器上不存在会 400
        unet_name: "flux-2-klein-9b-kv.safetensors",
        weight_dtype: "default"
      },
      _meta: { title: "UNETLoader" },
    },
    "14": {
      class_type: "VAEEncodeTiled",
      inputs: {
        pixels: ["24", 0],
        vae: ["12", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      },
      _meta: { title: "VAEEncodeTiled" },
    },
    "15": {
      class_type: "LayerUtility: ImageScaleByAspectRatio V2",
      inputs: {
        image: ["20", 0],
        aspect_ratio: "original",
        proportional_width: 1,
        proportional_height: 1,
        fit: "letterbox",
        method: "lanczos",
        round_to_multiple: "8",
        scale_to_side: "longest",
        scale_to_length: 1024,
        background_color: "#000000"
      },
      _meta: { title: "LayerUtility: ImageScaleByAspectRatio V2" },
    },
    "17": {
      class_type: "easy imageColorMatch",
      inputs: {
        image_ref: ["20", 0],
        image_target: ["22", 0],
        method: "wavelet",
        image_output: "Preview",
        save_prefix: "ComfyUI"
      },
      _meta: { title: "easy imageColorMatch" },
    },
    "20": {
      class_type: "LoadImage",
      inputs: {
        image: ""
      },
      _meta: { title: "上传图片" },
    },
    "21": {
      class_type: "CLIPTextEncode",
      inputs: {
        clip: ["11", 0],
        text: ["28", 0]
      },
      _meta: { title: "CLIPTextEncode" },
    },
    "22": {
      class_type: "VAEDecodeTiled",
      inputs: {
        samples: ["10", 0],
        vae: ["12", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      },
      _meta: { title: "VAEDecodeTiled" },
    },
    "24": {
      class_type: "LayerUtility: ImageScaleByAspectRatio V2",
      inputs: {
        image: ["20", 0],
        aspect_ratio: "original",
        proportional_width: 1,
        proportional_height: 1,
        fit: "letterbox",
        method: "lanczos",
        round_to_multiple: "8",
        scale_to_side: "longest",
        scale_to_length: 4096,
        background_color: "#000000"
      },
      _meta: { title: "LayerUtility: ImageScaleByAspectRatio V2" },
    },
    "27": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["13", 0],
        lora_name: "f2k_9B_lcs_consist_20260415.safetensors",
        strength_model: 1
      },
      _meta: { title: "LoraLoaderModelOnly" },
    },
    "28": {
      class_type: "CR Text",
      inputs: {
        text: "1. 构图冻结（100% Consistency）：\n8K超清摄影，画质极度细腻。完全保留图中的服装款式外观形象，包括所有服饰细节、材质，禁止任何位移或修改。100%维持原始光影色调、对比度、亮度和饱和度，降低噪点，杜绝颜色污染。\n注意：preserve the exact colors and color balance of the reference image, neutral color temperature, accurate color reproduction, natural skin tones, no red cast, no warm tint, perfectly calibrated colors, high resolution details，纯白色背景，8K超清，不准随意添加人物。不要腿毛、手毛、胳膊毛。"
      },
      _meta: { title: "CR Text" },
    },
    "30": {
      class_type: "ImageSharpen",
      inputs: {
        image: ["17", 0],
        sharpen_radius: 1,
        sigma: 0.4,
        alpha: 1
      },
      _meta: { title: "ImageSharpen" },
    },
    "35": {
      class_type: "SaveImage",
      inputs: {
        images: ["30", 0],
        filename_prefix: "ComfyUI"
      },
      _meta: { title: "SaveImage" },
    }
  },
  "face-generic": {
    "127": {
      class_type: "LayerUtility: ImageScaleByAspectRatio V2",
      inputs: {
        image: ["337", 0],
        mask: ["337", 1],
        scale_to_length: ["344", 1],
        aspect_ratio: "original",
        proportional_width: 1,
        proportional_height: 1,
        fit: "letterbox",
        method: "lanczos",
        round_to_multiple: "8",
        scale_to_side: "longest",
        background_color: "#000000"
      },
      _meta: { title: "LayerUtility: ImageScaleByAspectRatio V2" },
    },
    "208": {
      class_type: "UNETLoader",
      inputs: {
        unet_name: "krea2_turbo_fp8_scaled.safetensors",
        weight_dtype: "default"
      },
      _meta: { title: "UNETLoader" },
    },
    "209": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen3vl_4b_fp8_scaled.safetensors",
        type: "krea2",
        device: "default"
      },
      _meta: { title: "CLIPLoader" },
    },
    "210": {
      class_type: "FluxKontextMultiReferenceLatentMethod",
      inputs: {
        conditioning: ["212", 0],
        reference_latents_method: "index_timestep_zero"
      },
      _meta: { title: "FluxKontextMultiReferenceLatentMethod" },
    },
    "212": {
      class_type: "TextEncodeQwenImageEdit",
      inputs: {
        clip: ["209", 0],
        vae: ["213", 0],
        image: ["330", 0],
        prompt: "模糊，低分辨率，低画质，五官不全，偏色"
      },
      _meta: { title: "TextEncodeQwenImageEdit" },
    },
    "213": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "qwen_image_vae.safetensors"
      },
      _meta: { title: "VAELoader" },
    },
    "216": {
      class_type: "VAEDecode",
      inputs: {
        samples: ["223", 0],
        vae: ["213", 0]
      },
      _meta: { title: "VAEDecode" },
    },
    "217": {
      class_type: "CropWithPadInfo",
      inputs: {
        image: ["418", 0],
        pad_info: ["218", 0]
      },
      _meta: { title: "CropWithPadInfo" },
    },
    "218": {
      class_type: "QwenEditOutputExtractor",
      inputs: {
        custom_output: ["229", 2]
      },
      _meta: { title: "QwenEditOutputExtractor" },
    },
    "223": {
      class_type: "KSampler",
      inputs: {
        model: ["317", 0],
        positive: ["229", 0],
        negative: ["210", 0],
        latent_image: ["229", 1],
        denoise: ["407", 0],
        seed: 431775960100600,
        steps: 4,
        cfg: 1,
        sampler_name: "euler",
        scheduler: "simple"
      },
      _meta: { title: "KSampler" },
    },
    "228": {
      class_type: "QwenEditConfigPreparer",
      inputs: {
        image: ["420", 1],
        ref_longest_edge: ["292", 0],
        to_ref: true,
        ref_main_image: true,
        ref_crop: "pad",
        ref_upscale: "lanczos",
        to_vl: true,
        vl_resize: true,
        vl_target_size: 384,
        vl_crop: "center",
        vl_upscale: "lanczos"
      },
      _meta: { title: "QwenEditConfigPreparer" },
    },
    "229": {
      class_type: "TextEncodeQwenImageEditPlusCustom_lrzjason",
      inputs: {
        clip: ["209", 0],
        vae: ["213", 0],
        configs: ["228", 0],
        prompt: ["403", 0],
        return_full_refs_cond: true,
        instruction: "Describe the key features of the input image (color, shape, size, texture, objects, background), then explain how the user's text instruction should alter or modify the image. Generate a new image that meets the user's requirements while maintaining consistency with the original input where appropriate."
      },
      _meta: { title: "TextEncodeQwenImageEditPlusCustom_lrzjason" },
    },
    "290": {
      class_type: "Int",
      inputs: {
        value: 2048
      },
      _meta: { title: "Int" },
    },
    "291": {
      class_type: "Int",
      inputs: {
        value: 2048
      },
      _meta: { title: "Int" },
    },
    "292": {
      class_type: "Switch any [Crystools]",
      inputs: {
        on_true: ["290", 0],
        on_false: ["291", 0],
        boolean: ["422", 0]
      },
      _meta: { title: "Switch any [Crystools]" },
    },
    "316": {
      class_type: "CannyEdgePreprocessor",
      inputs: {
        image: ["420", 1],
        low_threshold: 100,
        high_threshold: 200,
        resolution: 512
      },
      _meta: { title: "CannyEdgePreprocessor" },
    },
    "317": {
      class_type: "QwenImageDiffsynthControlnet",
      inputs: {
        model: ["208", 0],
        model_patch: ["318", 0],
        vae: ["213", 0],
        image: ["316", 0],
        strength: 1
      },
      _meta: { title: "QwenImageDiffsynthControlnet" },
    },
    "318": {
      class_type: "ModelPatchLoader",
      inputs: {
        name: "Z-Image-Turbo-Fun-Controlnet-Union-2.1-8steps.safetensors"
      },
      _meta: { title: "ModelPatchLoader" },
    },
    "330": {
      class_type: "ImageResizeKJv2",
      inputs: {
        image: ["420", 1],
        width: 2048,
        height: 2048,
        upscale_method: "nearest-exact",
        keep_proportion: "resize",
        pad_color: "0, 0, 0",
        crop_position: "center",
        divisible_by: 16,
        device: "gpu"
      },
      _meta: { title: "ImageResizeKJv2" },
    },
    "337": {
      class_type: "BodySegment",
      inputs: {
        images: ["370", 0],
        Hair: true,
        Glasses: false,
        "Top-clothes": false,
        "Bottom-clothes": false,
        "Torso-skin": true,
        Face: true,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        "Left-foot": false,
        "Right-foot": false,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222"
      },
      _meta: { title: "BodySegment" },
    },
    "344": {
      class_type: "GetImageSize",
      inputs: {
        image: ["370", 0]
      },
      _meta: { title: "GetImageSize" },
    },
    "350": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["357", 0],
        lora_name: "f2k_9B_lcs_consist_20260415.safetensors",
        strength_model: 1
      },
      _meta: { title: "LoraLoaderModelOnly" },
    },
    "351": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen_3_8b_fp8mixed.safetensors",
        type: "flux2",
        device: "default"
      },
      _meta: { title: "CLIPLoader" },
    },
    "352": {
      class_type: "VAEEncodeTiled",
      inputs: {
        pixels: ["360", 0],
        vae: ["358", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      },
      _meta: { title: "VAEEncodeTiled" },
    },
    "353": {
      class_type: "ConditioningZeroOut",
      inputs: {
        conditioning: ["365", 0]
      },
      _meta: { title: "ConditioningZeroOut" },
    },
    "354": {
      class_type: "VAEEncodeTiled",
      inputs: {
        pixels: ["361", 0],
        vae: ["358", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      },
      _meta: { title: "VAEEncodeTiled" },
    },
    "355": {
      class_type: "ReferenceLatent",
      inputs: {
        conditioning: ["353", 0],
        latent: ["352", 0]
      },
      _meta: { title: "ReferenceLatent" },
    },
    "356": {
      class_type: "CR Text",
      inputs: {
        text: "转换成高分辨率的图像，保持结构布局不变，极其详细节，8K高清，"
      },
      _meta: { title: "CR Text" },
    },
    "357": {
      class_type: "UNETLoader",
      inputs: {
        unet_name: "flux-2-klein-9b-kv.safetensors",
        weight_dtype: "default"
      },
      _meta: { title: "UNETLoader" },
    },
    "358": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "flux2-vae.safetensors"
      },
      _meta: { title: "VAELoader" },
    },
    "359": {
      class_type: "FluxKVCache",
      inputs: {
        model: ["350", 0]
      },
      _meta: { title: "FluxKVCache" },
    },
    "360": {
      class_type: "LayerUtility: ImageScaleByAspectRatio V2",
      inputs: {
        image: ["419", 0],
        aspect_ratio: "original",
        proportional_width: 1,
        proportional_height: 1,
        fit: "letterbox",
        method: "lanczos",
        round_to_multiple: "8",
        scale_to_side: "longest",
        scale_to_length: 4096,
        background_color: "#000000"
      },
      _meta: { title: "LayerUtility: ImageScaleByAspectRatio V2" },
    },
    "361": {
      class_type: "LayerUtility: ImageScaleByAspectRatio V2",
      inputs: {
        image: ["419", 0],
        aspect_ratio: "original",
        proportional_width: 1,
        proportional_height: 1,
        fit: "letterbox",
        method: "lanczos",
        round_to_multiple: "8",
        scale_to_side: "longest",
        scale_to_length: 1024,
        background_color: "#000000"
      },
      _meta: { title: "LayerUtility: ImageScaleByAspectRatio V2" },
    },
    "362": {
      class_type: "VAEDecodeTiled",
      inputs: {
        samples: ["368", 0],
        vae: ["358", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8
      },
      _meta: { title: "VAEDecodeTiled" },
    },
    "364": {
      class_type: "CR Text",
      inputs: {
        text: "1. 构图冻结（100% Consistency）：\n8K超清摄影，画质极度细腻。完全保留图中的服装款式外观形象，包括所有服饰细节、材质，禁止任何位移或修改。100%维持原始光影色调、对比度、亮度和饱和度，降低噪点，杜绝颜色污染。\n注意：preserve the exact colors and color balance of the reference image, neutral color temperature, accurate color reproduction, natural skin tones, no red cast, no warm tint, perfectly calibrated colors, high resolution details，纯白色背景，8K超清，不准随意添加人物。不要腿毛、手毛、胳膊毛。"
      },
      _meta: { title: "CR Text" },
    },
    "365": {
      class_type: "CLIPTextEncode",
      inputs: {
        clip: ["351", 0],
        text: ["366", 0]
      },
      _meta: { title: "CLIPTextEncode" },
    },
    "366": {
      class_type: "CR Text",
      inputs: {
        text: "Fujifilm GFX，富士胶片,增加柔和的细节"
      },
      _meta: { title: "CR Text" },
    },
    "367": {
      class_type: "ReferenceLatent",
      inputs: {
        conditioning: ["365", 0],
        latent: ["352", 0]
      },
      _meta: { title: "ReferenceLatent" },
    },
    "368": {
      class_type: "SZ_KleinTiledKSampler",
      inputs: {
        model: ["359", 0],
        positive: ["367", 0],
        negative: ["355", 0],
        latent_image: ["352", 0],
        latent_blend: ["354", 0],
        seed: 84921543050423,
        steps: 4,
        cfg: 1,
        sampler_name: "sa_solver",
        scheduler: "FlowMatchEulerDiscreteScheduler",
        denoise: 1,
        tile_width: 512,
        tile_height: 512,
        overlap: 128,
        blend_strength: 0.3,
        color_preserve: 0.1
      },
      _meta: { title: "SZ_KleinTiledKSampler" },
    },
    "370": {
      class_type: "easy imageColorMatch",
      inputs: {
        image_ref: ["419", 0],
        image_target: ["362", 0],
        method: "wavelet",
        image_output: "Preview",
        save_prefix: "ComfyUI"
      },
      _meta: { title: "easy imageColorMatch" },
    },
    "388": {
      class_type: "ImageSharpen",
      inputs: {
        image: ["421", 0],
        sharpen_radius: 1,
        sigma: 0.4,
        alpha: 1
      },
      _meta: { title: "ImageSharpen" },
    },
    "389": {
      class_type: "SaveImage",
      inputs: {
        images: ["388", 0],
        filename_prefix: "ComfyUI"
      },
      _meta: { title: "SaveImage" },
    },
    "403": {
      class_type: "Qwen3_VQA",
      inputs: {
        image: ["419", 0],
        text: "详细描述小孩的长相、发型、皮肤细节、姿势、五官的状态，描述图片拍摄风格，其他多余部分不要描述，童装模特，妆容不要太重，分点输出中文提示词",
        model: "Qwen3-VL-4B-Instruct-FP8",
        quantization: "none",
        keep_model_loaded: false,
        temperature: 0.7,
        max_new_tokens: 512,
        min_pixels: 200704,
        max_pixels: 1003520,
        seed: 889,
        attention: "eager"
      },
      _meta: { title: "Qwen3_VQA" },
    },
    "407": {
      class_type: "easy float",
      inputs: {
        value: 0.34
      },
      _meta: { title: "easy float" },
    },
    "418": {
      class_type: "LayerColor: Brightness & Contrast",
      inputs: {
        image: ["216", 0],
        brightness: 1,
        contrast: 1,
        saturation: 1
      },
      _meta: { title: "LayerColor: Brightness & Contrast" },
    },
    "419": {
      class_type: "LoadImage",
      inputs: {
        image: ""
      },
      _meta: { title: "LoadImage" },
    },
    "420": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["127", 0],
        mask: ["127", 1],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 1024,
        preresize_min_height: 1024,
        preresize_max_width: 16384,
        preresize_max_height: 16384,
        mask_fill_holes: true,
        mask_expand_pixels: 0,
        mask_invert: false,
        mask_blend_pixels: 32,
        mask_hipass_filter: 0.1,
        extend_for_outpainting: false,
        extend_up_factor: 1,
        extend_down_factor: 1,
        extend_left_factor: 1,
        extend_right_factor: 1,
        context_from_mask_extend_factor: 1.2,
        output_resize_to_target_size: true,
        output_target_width: 512,
        output_target_height: 512,
        output_padding: "32",
        device: "cpu (compatible)",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "421": {
      class_type: "InpaintStitchImproved",
      inputs: {
        stitcher: ["420", 0],
        inpainted_image: ["217", 0]
      },
      _meta: { title: "InpaintStitchImproved" },
    },
    "422": {
      class_type: "easy boolean",
      inputs: {
        value: true
      },
      _meta: { title: "easy boolean" },
    }
  },
  "face-dingzhen": {
    "127": {
      "class_type": "LayerUtility: ImageScaleByAspectRatio V2",
      "inputs": {
        "aspect_ratio": "original",
        "proportional_width": 1,
        "proportional_height": 1,
        "fit": "letterbox",
        "method": "lanczos",
        "round_to_multiple": "8",
        "scale_to_side": "longest",
        "scale_to_length": [
          "344",
          1
        ],
        "background_color": "#000000",
        "image": [
          "337",
          0
        ],
        "mask": [
          "337",
          1
        ]
      },
      "_meta": {
        "title": "图层工具：按宽高比缩放 V2"
      }
    },
    "208": {
      "class_type": "UNETLoader",
      "inputs": {
        "unet_name": "krea2_turbo_fp8_scaled.safetensors",
        "weight_dtype": "default"
      },
      "_meta": {
        "title": "UNet加载器"
      }
    },
    "209": {
      "class_type": "CLIPLoader",
      "inputs": {
        "clip_name": "qwen3vl_4b_fp8_scaled.safetensors",
        "type": "krea2",
        "device": "default"
      },
      "_meta": {
        "title": "加载CLIP"
      }
    },
    "210": {
      "class_type": "FluxKontextMultiReferenceLatentMethod",
      "inputs": {
        "reference_latents_method": "index_timestep_zero",
        "conditioning": [
          "212",
          0
        ]
      },
      "_meta": {
        "title": "FluxKontext多参考潜在方法"
      }
    },
    "212": {
      "class_type": "TextEncodeQwenImageEdit",
      "inputs": {
        "prompt": "模糊，低分辨率，低画质，五官不全，偏色",
        "clip": [
          "209",
          0
        ],
        "vae": [
          "213",
          0
        ],
        "image": [
          "330",
          0
        ]
      },
      "_meta": {
        "title": "文本编码（QwenImageEdit）"
      }
    },
    "213": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "qwen_image_vae.safetensors"
      },
      "_meta": {
        "title": "加载VAE"
      }
    },
    "216": {
      "class_type": "VAEDecode",
      "inputs": {
        "samples": [
          "223",
          0
        ],
        "vae": [
          "213",
          0
        ]
      },
      "_meta": {
        "title": "VAE解码"
      }
    },
    "217": {
      "class_type": "CropWithPadInfo",
      "inputs": {
        "image": [
          "338",
          0
        ],
        "pad_info": [
          "218",
          0
        ]
      },
      "_meta": {
        "title": "Crop With Pad Info"
      }
    },
    "218": {
      "class_type": "QwenEditOutputExtractor",
      "inputs": {
        "custom_output": [
          "229",
          2
        ]
      },
      "_meta": {
        "title": "Qwen Edit Output Extractor"
      }
    },
    "219": {
      "class_type": "LayerUtility: PurgeVRAM V2",
      "inputs": {
        "purge_cache": true,
        "purge_models": true,
        "anything": [
          "403",
          0
        ]
      },
      "_meta": {
        "title": "图层工具：清除VRAM V2"
      }
    },
    "223": {
      "class_type": "KSampler",
      "inputs": {
        "seed": 1011502384352007,
        "steps": 8,
        "cfg": 1,
        "sampler_name": "euler",
        "scheduler": "simple",
        "denoise": 0.7,
        "model": [
          "227",
          0
        ],
        "positive": [
          "229",
          0
        ],
        "negative": [
          "210",
          0
        ],
        "latent_image": [
          "229",
          1
        ]
      },
      "_meta": {
        "title": "K采样器"
      }
    },
    "226": {
      "class_type": "ModelSamplingAuraFlow",
      "inputs": {
        "shift": 1.8000000000000003,
        "model": [
          "317",
          0
        ]
      },
      "_meta": {
        "title": "采样算法（AuraFlow）"
      }
    },
    "227": {
      "class_type": "CFGNorm",
      "inputs": {
        "strength": 1,
        "pre_cfg": false,
        "model": [
          "226",
          0
        ]
      },
      "_meta": {
        "title": "CFG归一化"
      }
    },
    "228": {
      "class_type": "QwenEditConfigPreparer",
      "inputs": {
        "to_ref": true,
        "ref_main_image": true,
        "ref_longest_edge": [
          "292",
          0
        ],
        "ref_crop": "pad",
        "ref_upscale": "lanczos",
        "to_vl": true,
        "vl_resize": true,
        "vl_target_size": 384,
        "vl_crop": "center",
        "vl_upscale": "lanczos",
        "image": [
          "402",
          1
        ]
      },
      "_meta": {
        "title": "Qwen Edit Config Preparer"
      }
    },
    "229": {
      "class_type": "TextEncodeQwenImageEditPlusCustom_lrzjason",
      "inputs": {
        "prompt": [
          "342",
          0
        ],
        "return_full_refs_cond": true,
        "instruction": "Describe the key features of the input image (color, shape, size, texture, objects, background), then explain how the user's text instruction should alter or modify the image. Generate a new image that meets the user's requirements while maintaining consistency with the original input where appropriate.",
        "clip": [
          "209",
          0
        ],
        "vae": [
          "213",
          0
        ],
        "configs": [
          "228",
          0
        ]
      },
      "_meta": {
        "title": "TextEncodeQwenImageEditPlusCustom lrzjason"
      }
    },
    "290": {
      "class_type": "Int",
      "inputs": {
        "Number": 2048
      },
      "_meta": {
        "title": "Int"
      }
    },
    "291": {
      "class_type": "Int",
      "inputs": {
        "Number": 2048
      },
      "_meta": {
        "title": "Int"
      }
    },
    "292": {
      "class_type": "Switch any [Crystools]",
      "inputs": {
        "boolean": [
          "404",
          0
        ],
        "on_true": [
          "290",
          0
        ],
        "on_false": [
          "291",
          0
        ]
      },
      "_meta": {
        "title": "🪛 Switch any"
      }
    },
    "316": {
      "class_type": "CannyEdgePreprocessor",
      "inputs": {
        "low_threshold": 100,
        "high_threshold": 200,
        "resolution": 512,
        "image": [
          "402",
          1
        ]
      },
      "_meta": {
        "title": "Canny Edge"
      }
    },
    "317": {
      "class_type": "QwenImageDiffsynthControlnet",
      "inputs": {
        "strength": 1.0000000000000002,
        "model": [
          "385",
          0
        ],
        "model_patch": [
          "318",
          0
        ],
        "vae": [
          "213",
          0
        ],
        "image": [
          "316",
          0
        ]
      },
      "_meta": {
        "title": "QwenImageDiffsynthControlnet"
      }
    },
    "318": {
      "class_type": "ModelPatchLoader",
      "inputs": {
        "name": "Z-Image-Turbo-Fun-Controlnet-Union-2.1-8steps.safetensors"
      },
      "_meta": {
        "title": "加载模型补丁"
      }
    },
    "330": {
      "class_type": "ImageResizeKJv2",
      "inputs": {
        "width": 2048,
        "height": 2048,
        "upscale_method": "nearest-exact",
        "keep_proportion": "resize",
        "pad_color": "0, 0, 0",
        "crop_position": "center",
        "divisible_by": 16,
        "device": "gpu",
        "image": [
          "402",
          1
        ]
      },
      "_meta": {
        "title": "Resize Image v2"
      }
    },
    "337": {
      "class_type": "BodySegment",
      "inputs": {
        "Hair": true,
        "Glasses": true,
        "Top-clothes": false,
        "Bottom-clothes": false,
        "Torso-skin": true,
        "Face": true,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        "Left-foot": false,
        "Right-foot": false,
        "mask_blur": 0,
        "mask_offset": 0,
        "invert_output": false,
        "background": "Alpha",
        "background_color": "#222222",
        "images": [
          "370",
          0
        ]
      },
      "_meta": {
        "title": "身体部位分割 (RMBG)"
      }
    },
    "338": {
      "class_type": "LayerColor: Brightness & Contrast",
      "inputs": {
        "brightness": 1.0000000000000002,
        "contrast": 1.0000000000000002,
        "saturation": 1.0000000000000002,
        "image": [
          "339",
          0
        ]
      },
      "_meta": {
        "title": "图层颜色：亮度/对比度"
      }
    },
    "339": {
      "class_type": "LayerColor: ColorBalance",
      "inputs": {
        "cyan_red": -0.010000000000000002,
        "magenta_green": 0,
        "yellow_blue": 0.010000000000000002,
        "image": [
          "216",
          0
        ]
      },
      "_meta": {
        "title": "图层颜色：色彩平衡"
      }
    },
    "342": {
      "class_type": "CR Combine Prompt",
      "inputs": {
        "part1": "dingz，dingz with dark brown, slightly tousled hair and bangs，no herd,",
        "part2": [
          "343",
          0
        ],
        "part3": "",
        "part4": "",
        "separator": ","
      },
      "_meta": {
        "title": "⚙️ CR Combine Prompt"
      }
    },
    "343": {
      "class_type": "PreviewAny",
      "inputs": {
        "source": [
          "401",
          0
        ]
      },
      "_meta": {
        "title": "预览任意"
      }
    },
    "344": {
      "class_type": "GetImageSize",
      "inputs": {
        "image": [
          "370",
          0
        ]
      },
      "_meta": {
        "title": "获取图像尺寸"
      }
    },
    "350": {
      "class_type": "LoraLoaderModelOnly",
      "inputs": {
        "lora_name": "f2k_9B_lcs_consist_20260415.safetensors",
        "strength_model": 1,
        "model": [
          "357",
          0
        ]
      },
      "_meta": {
        "title": "LoRA加载器（仅模型）"
      }
    },
    "351": {
      "class_type": "CLIPLoader",
      "inputs": {
        "clip_name": "qwen_3_8b_fp8mixed.safetensors",
        "type": "flux2",
        "device": "default"
      },
      "_meta": {
        "title": "加载CLIP"
      }
    },
    "352": {
      "class_type": "VAEEncodeTiled",
      "inputs": {
        "tile_size": 512,
        "overlap": 64,
        "temporal_size": 64,
        "temporal_overlap": 8,
        "pixels": [
          "360",
          0
        ],
        "vae": [
          "358",
          0
        ]
      },
      "_meta": {
        "title": "VAE编码分块）"
      }
    },
    "353": {
      "class_type": "ConditioningZeroOut",
      "inputs": {
        "conditioning": [
          "365",
          0
        ]
      },
      "_meta": {
        "title": "条件零化"
      }
    },
    "354": {
      "class_type": "VAEEncodeTiled",
      "inputs": {
        "tile_size": 512,
        "overlap": 64,
        "temporal_size": 64,
        "temporal_overlap": 8,
        "pixels": [
          "361",
          0
        ],
        "vae": [
          "358",
          0
        ]
      },
      "_meta": {
        "title": "VAE编码分块）"
      }
    },
    "355": {
      "class_type": "ReferenceLatent",
      "inputs": {
        "conditioning": [
          "353",
          0
        ],
        "latent": [
          "352",
          0
        ]
      },
      "_meta": {
        "title": "参考Latent"
      }
    },
    "356": {
      "class_type": "CR Text",
      "inputs": {
        "text": "转换成高分辨率的图像，保持结构布局不变，极其详细节，8K高清，"
      },
      "_meta": {
        "title": "🔤 CR Text"
      }
    },
    "357": {
      "class_type": "UNETLoader",
      "inputs": {
        "unet_name": "flux-2-klein-9b-kv.safetensors",
        "weight_dtype": "default"
      },
      "_meta": {
        "title": "UNet加载器"
      }
    },
    "358": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "flux2-vae.safetensors"
      },
      "_meta": {
        "title": "加载VAE"
      }
    },
    "359": {
      "class_type": "FluxKVCache",
      "inputs": {
        "model": [
          "350",
          0
        ]
      },
      "_meta": {
        "title": "Flux KV 缓存"
      }
    },
    "360": {
      "class_type": "LayerUtility: ImageScaleByAspectRatio V2",
      "inputs": {
        "aspect_ratio": "original",
        "proportional_width": 1,
        "proportional_height": 1,
        "fit": "letterbox",
        "method": "lanczos",
        "round_to_multiple": "8",
        "scale_to_side": "longest",
        "scale_to_length": 4096,
        "background_color": "#000000",
        "image": [
          "400",
          0
        ]
      },
      "_meta": {
        "title": "图层工具：按宽高比缩放 V2"
      }
    },
    "361": {
      "class_type": "LayerUtility: ImageScaleByAspectRatio V2",
      "inputs": {
        "aspect_ratio": "original",
        "proportional_width": 1,
        "proportional_height": 1,
        "fit": "letterbox",
        "method": "lanczos",
        "round_to_multiple": "8",
        "scale_to_side": "longest",
        "scale_to_length": 1024,
        "background_color": "#000000",
        "image": [
          "400",
          0
        ]
      },
      "_meta": {
        "title": "图层工具：按宽高比缩放 V2"
      }
    },
    "362": {
      "class_type": "VAEDecodeTiled",
      "inputs": {
        "tile_size": 512,
        "overlap": 64,
        "temporal_size": 64,
        "temporal_overlap": 8,
        "samples": [
          "368",
          0
        ],
        "vae": [
          "358",
          0
        ]
      },
      "_meta": {
        "title": "VAE解码（分块）"
      }
    },
    "363": {
      "class_type": "LayerUtility: PurgeVRAM V2",
      "inputs": {
        "purge_cache": true,
        "purge_models": true,
        "anything": [
          "359",
          0
        ]
      },
      "_meta": {
        "title": "图层工具：清除VRAM V2"
      }
    },
    "364": {
      "class_type": "CR Text",
      "inputs": {
        "text": "1. 构图冻结（100% Consistency）：\n8K超清摄影，画质极度细腻。完全保留图中的服装款式外观形象，包括所有服饰细节、材质，禁止任何位移或修改。100%维持原始光影色调、对比度、亮度和饱和度，降低噪点，杜绝颜色污染。\n注意：preserve the exact colors and color balance of the reference image, neutral color temperature, accurate color reproduction, natural skin tones, no red cast, no warm tint, perfectly calibrated colors, high resolution details，纯白色背景，8K超清，不准随意添加人物。不要腿毛、手毛、胳膊毛。"
      },
      "_meta": {
        "title": "🔤 CR Text"
      }
    },
    "365": {
      "class_type": "CLIPTextEncode",
      "inputs": {
        "text": [
          "366",
          0
        ],
        "clip": [
          "351",
          0
        ]
      },
      "_meta": {
        "title": "CLIP文本编码"
      }
    },
    "366": {
      "class_type": "CR Text",
      "inputs": {
        "text": "Fujifilm GFX，富士胶片,增加柔和的细节"
      },
      "_meta": {
        "title": "🔤 CR Text"
      }
    },
    "367": {
      "class_type": "ReferenceLatent",
      "inputs": {
        "conditioning": [
          "365",
          0
        ],
        "latent": [
          "352",
          0
        ]
      },
      "_meta": {
        "title": "参考Latent"
      }
    },
    "368": {
      "class_type": "SZ_KleinTiledKSampler",
      "inputs": {
        "seed": 511214153050255,
        "steps": 4,
        "cfg": 1,
        "sampler_name": "sa_solver",
        "scheduler": "FlowMatchEulerDiscreteScheduler",
        "denoise": 1,
        "tile_width": 512,
        "tile_height": 512,
        "overlap": 128,
        "blend_strength": 0.3,
        "color_preserve": 0.1,
        "model": [
          "359",
          0
        ],
        "positive": [
          "367",
          0
        ],
        "negative": [
          "355",
          0
        ],
        "latent_image": [
          "352",
          0
        ],
        "latent_blend": [
          "354",
          0
        ]
      },
      "_meta": {
        "title": "SZ KleinTiled KSampler"
      }
    },
    "370": {
      "class_type": "easy imageColorMatch",
      "inputs": {
        "method": "wavelet",
        "image_output": "Preview",
        "save_prefix": "ComfyUI",
        "image_ref": [
          "400",
          0
        ],
        "image_target": [
          "362",
          0
        ]
      },
      "_meta": {
        "title": "图像颜色匹配"
      }
    },
    "385": {
      "class_type": "LoraLoaderModelOnly",
      "inputs": {
        "lora_name": "dingz-krea2-260713_000002700.safetensors",
        "strength_model": 1,
        "model": [
          "208",
          0
        ]
      },
      "_meta": {
        "title": "LoRA加载器（仅模型）"
      }
    },
    "388": {
      "class_type": "ImageSharpen",
      "inputs": {
        "sharpen_radius": 1,
        "sigma": 0.4,
        "alpha": 1,
        "image": [
          "403",
          0
        ]
      },
      "_meta": {
        "title": "锐化图像"
      }
    },
    "389": {
      "class_type": "SaveImage",
      "inputs": {
        "filename_prefix": "face-upscale-dingzhen",
        "images": [
          "388",
          0
        ]
      },
      "_meta": {
        "title": "保存图像"
      }
    },
    "400": {
      "class_type": "LoadImage",
      "inputs": {
        "image": ""
      },
      "_meta": {
        "title": "加载图像"
      }
    },
    "401": {
      "class_type": "Qwen3_VQA",
      "inputs": {
        "text": "只描述人物的表情（如、眨眼、吐舌头、微笑等），精确到眼镜和嘴巴的弧度，不要描述服装，英文描述，主语是dingz，50字以内",
        "model": "Qwen3-VL-4B-Instruct-FP8",
        "quantization": "none",
        "keep_model_loaded": false,
        "temperature": 0.7,
        "max_new_tokens": 2048,
        "min_pixels": 200704,
        "max_pixels": 1003520,
        "seed": 991,
        "attention": "eager",
        "image": [
          "402",
          1
        ]
      },
      "_meta": {
        "title": "Qwen3 VQA"
      }
    },
    "402": {
      "class_type": "InpaintCropImproved",
      "inputs": {
        "downscale_algorithm": "bilinear",
        "upscale_algorithm": "bicubic",
        "preresize": false,
        "preresize_mode": "ensure minimum resolution",
        "preresize_min_width": 1024,
        "preresize_min_height": 1024,
        "preresize_max_width": 16384,
        "preresize_max_height": 16384,
        "mask_fill_holes": true,
        "mask_expand_pixels": 0,
        "mask_invert": false,
        "mask_blend_pixels": 32,
        "mask_hipass_filter": 0.1,
        "extend_for_outpainting": false,
        "extend_up_factor": 1,
        "extend_down_factor": 1,
        "extend_left_factor": 1,
        "extend_right_factor": 1,
        "context_from_mask_extend_factor": 1.2,
        "output_resize_to_target_size": true,
        "output_target_width": 512,
        "output_target_height": 512,
        "output_padding": "32",
        "device_mode": "cpu (compatible)",
        "image": [
          "127",
          0
        ],
        "mask": [
          "127",
          1
        ]
      },
      "_meta": {
        "title": "✂️ Inpaint Crop"
      }
    },
    "403": {
      "class_type": "InpaintStitchImproved",
      "inputs": {
        "stitcher": [
          "402",
          0
        ],
        "inpainted_image": [
          "217",
          0
        ]
      },
      "_meta": {
        "title": "✂️ Inpaint Stitch"
      }
    },
    "404": {
      "class_type": "easy boolean",
      "inputs": {
        "value": true
      },
      "_meta": {
        "title": "布尔"
      }
    }
  },
}

export function resolveFaceUpscaleLocalVariant(scalars: Record<string, string | boolean>): FaceUpscaleLocalVariant | null {
  const mode = String(scalars.mode || "upscale-only")
  if (mode === "upscale-only") return "upscale-only"
  const person = String(scalars.personKey || "generic")
  if (person === "dingzhen") return "face-dingzhen"
  if (person === "generic") return "face-generic"
  // student 本地工作流未提供
  return null
}

export function buildFaceUpscaleLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  /** 批量时指定当前这张图的 filename（优先） */
  imageFilename?: string
}): ComfyWorkflow {
  const variant = resolveFaceUpscaleLocalVariant(input.scalars)
  if (!variant) {
    throw new Error("初中生脸部修复的本地工作流还没接入，请先切云端或换通用/丁真版本")
  }
  const tpl = TEMPLATES[variant]
  if (!tpl) throw new Error(`本地工作流缺失：${variant}`)
  const wf = JSON.parse(JSON.stringify(tpl)) as ComfyWorkflow
  const meta = FACE_UPSCALE_LOCAL_META[variant]

  const fromMulti = (input.multiUploadedFilenames.images || []).filter(Boolean)
  const filename =
    input.imageFilename ||
    fromMulti[0] ||
    input.uploadedFilenames.images ||
    input.uploadedFilenames.image ||
    ""
  if (!filename) throw new Error("请先上传待高清图片")
  if (wf[meta.loadNode]?.class_type === "LoadImage") {
    wf[meta.loadNode].inputs.image = filename
  }

  // 重绘幅度
  const raw = Number(input.scalars.redrawStrength ?? 0.34)
  if (variant === "face-generic" && wf["407"]) {
    const v = Math.min(0.4, Math.max(0.2, Number.isFinite(raw) ? raw : 0.34))
    wf["407"].inputs.value = Math.round(v * 100) / 100
  }
  if (variant === "face-dingzhen" && wf["223"]) {
    // 丁真版 denoise 直接在 KSampler
    const v = Math.min(0.7, Math.max(0.4, Number.isFinite(raw) ? raw : 0.7))
    wf["223"].inputs.denoise = Math.round(v * 100) / 100
  }

  // 随机 seed：所有带 seed 的节点
  for (const node of Object.values(wf)) {
    if (!node?.inputs) continue
    if (typeof node.inputs.seed === "number") {
      node.inputs.seed = Math.floor(Math.random() * 1_000_000_000_000)
    }
  }

  // 只删「没有任何下游依赖」的 PreviewImage，避免轮询把中间预览当结果。
  // 注意：丁真工作流里 PreviewAny #343 接在表情描述 → 最终提示词链上（#401→#343→#342），
  // 绝不能删，否则本地效果会和用户原工作流不一致。
  const referenced = new Set<string>()
  for (const node of Object.values(wf)) {
    const inputs = node?.inputs || {}
    for (const val of Object.values(inputs)) {
      if (Array.isArray(val) && val.length >= 1) {
        referenced.add(String(val[0]))
      }
    }
  }
  for (const [id, node] of Object.entries(wf)) {
    const ct = String(node?.class_type || "")
    if (ct !== "PreviewImage" && ct !== "PreviewAny") continue
    // 被其它节点引用的预览节点（透传用）必须保留
    if (referenced.has(String(id))) continue
    // 最终 SaveImage 本身不删
    if (String(id) === String(meta.saveNode)) continue
    delete wf[id]
  }
  // 保险：最终保存节点必须存在，且接在用户工作流的输出上
  if (!wf[meta.saveNode] || wf[meta.saveNode].class_type !== "SaveImage") {
    throw new Error(`本地高清工作流缺少最终保存节点 #${meta.saveNode}`)
  }

  return wf
}

export function listFaceUpscaleLocalSaveNodeIds(): string[] {
  return Array.from(new Set(Object.values(FACE_UPSCALE_LOCAL_META).map((m) => m.saveNode)))
}

/** 指定变体只收它的最终 SaveImage，避免预览/中间图混进结果 */
export function listFaceUpscaleLocalSaveNodeIdsForVariant(variant: FaceUpscaleLocalVariant | null | undefined): string[] {
  if (!variant) return listFaceUpscaleLocalSaveNodeIds()
  const id = FACE_UPSCALE_LOCAL_META[variant]?.saveNode
  return id ? [id] : listFaceUpscaleLocalSaveNodeIds()
}
