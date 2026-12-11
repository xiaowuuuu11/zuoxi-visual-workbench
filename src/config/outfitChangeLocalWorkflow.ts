// AI 换装 · 本地 ComfyUI API 工作流（单件上装/下装/多件）
// 本机：ClothesSegment + GrowMask + InpaintCrop/Stitch + ColorBalance；云端：RH_RhartImageNG31Flash（需 RH Key）
// 上装 GrowMask #193；下装 GrowMask #153；多件 GrowMask #28。细节图可选，缺省回退主服装图。
// 上装提示词 2026-08-07 更新：强调「生成图与图1位置完全一致不要错位」。
import type { ComfyWorkflow } from "./comfyuiWorkflow"
import { getAiNodeBaseUrl } from "@/lib/rhStore"

export type OutfitLocalVariant = "top" | "bottom" | "multi"

export const OUTFIT_LOCAL_META: Record<OutfitLocalVariant, {
  personNode: string
  topNode?: string
  bottomNode?: string
  detailNode?: string
  topDetailNode?: string
  bottomDetailNode?: string
  promptNode: string
  settingsNode: string
  rhGenNode: string
  saveNode: string
  title: string
}> = {
  top: { personNode: "73", topNode: "133", detailNode: "176", promptNode: "77", settingsNode: "76", rhGenNode: "139", saveNode: "174", title: "单件上装" },
  bottom: { personNode: "73", bottomNode: "71", detailNode: "136", promptNode: "77", settingsNode: "76", rhGenNode: "144", saveNode: "146", title: "单件下装" },
  multi: { personNode: "2", topNode: "16", topDetailNode: "29", bottomNode: "4", bottomDetailNode: "5", promptNode: "6", settingsNode: "10", rhGenNode: "3", saveNode: "12", title: "多件换装" },
}

const TEMPLATES: Record<OutfitLocalVariant, ComfyWorkflow> = {
  "top": {
    "72": {
      class_type: "CR Combine Prompt",
      inputs: {
        part1: "将图1的上衣替换为图2的上衣，保持下装和其他配饰不变，图3为图2服装的其他细节图，保持图1的形象、姿势、背景不变，保持生成图片和图1的位置完全一致不要错位，保持图1的构图不变",
        part2: ["77", 0],
        part3: "",
        part4: "",
        separator: ",",
      },
      _meta: { title: "CR Combine Prompt" },
    },
    "73": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "1. 待换装图片" },
    },
    "76": {
      class_type: "RHSettingsNode",
      inputs: {
        base_url: "https://www.runninghub.ai/openapi/v2",
        apiKey: "",
      },
      _meta: { title: "RHSettingsNode" },
    },
    "77": {
      class_type: "CR Prompt Text",
      inputs: {
        prompt: "",
      },
      _meta: { title: "4. 补充提示词" },
    },
    "132": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["133", 0],
        mask: ["135", 1],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: 2048,
        output_target_height: 2048,
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "133": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "2. 上装图" },
    },
    "135": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["133", 0],
        Hat: false,
        Hair: false,
        Face: false,
        Sunglasses: false,
        "Upper-clothes": true,
        Skirt: false,
        Dress: false,
        Belt: false,
        Pants: false,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "139": {
      class_type: "RH_RhartImageNG31FlashImageToImage",
      inputs: {
        image1: ["142", 1],
        image2: ["132", 1],
        image3: ["176", 0],
        api_config: ["76", 0],
        prompt: ["72", 0],
        resolution: "2k",
        aspectRatio: "1:1",
        skip_error: false,
        seed: 1077326499646837,
      },
      _meta: { title: "RH_RhartImageNG31FlashImageToImage" },
    },
    "141": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["73", 0],
        Hat: false,
        Hair: true,
        Face: false,
        Sunglasses: false,
        "Upper-clothes": true,
        Skirt: false,
        Dress: false,
        Belt: false,
        Pants: false,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "142": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["73", 0],
        mask: ["193", 0],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: 2048,
        output_target_height: 2048,
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "162": {
      class_type: "InpaintStitchImproved",
      inputs: {
        stitcher: ["142", 0],
        inpainted_image: ["187", 0],
      },
      _meta: { title: "InpaintStitchImproved" },
    },
    "174": {
      class_type: "SaveImage",
      inputs: {
        images: ["162", 0],
        filename_prefix: "ComfyUI",
      },
      _meta: { title: "SaveImage" },
    },
    "176": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "3. 补充细节图" },
    },
    "182": {
      class_type: "ComfyMathExpression",
      inputs: {
        "values.a": ["191", 1],
        expression: "a / 6",
      },
      _meta: { title: "ComfyMathExpression" },
    },
    "187": {
      class_type: "LayerColor: ColorBalance",
      inputs: {
        image: ["139", 0],
        cyan_red: -0.010000000000000002,
        magenta_green: 0,
        yellow_blue: 0,
      },
      _meta: { title: "LayerColor: ColorBalance" },
    },
    "191": {
      class_type: "GetImageSize",
      inputs: {
        image: ["73", 0],
      },
      _meta: { title: "GetImageSize" },
    },
    "192": {
      class_type: "PrimitiveInt",
      inputs: {
        value: ["182", 1],
      },
      _meta: { title: "PrimitiveInt" },
    },
    "193": {
      class_type: "GrowMask",
      inputs: {
        mask: ["141", 1],
        expand: ["192", 0],
        tapered_corners: true,
      },
      _meta: { title: "GrowMask" },
    },
  },
  "bottom": {
    "71": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "2. 下装图" },
    },
    "72": {
      class_type: "CR Combine Prompt",
      inputs: {
        part1: "将图1的下装替换为图2的下装，上装以及其他配饰完全不变，图3为图2裤子的其他部分细节图，保持图1的形象、姿势、背景不变，保持图1的构图不变",
        part2: ["77", 0],
        part3: "",
        part4: "",
        separator: ",",
      },
      _meta: { title: "CR Combine Prompt" },
    },
    "73": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "1. 待换装图片" },
    },
    "76": {
      class_type: "RHSettingsNode",
      inputs: {
        base_url: "https://www.runninghub.ai/openapi/v2",
        apiKey: "",
      },
      _meta: { title: "RHSettingsNode" },
    },
    "77": {
      class_type: "CR Prompt Text",
      inputs: {
        prompt: "",
      },
      _meta: { title: "4. 补充提示词" },
    },
    "118": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["71", 0],
        mask: ["124", 1],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: 1536,
        output_target_height: 2304,
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "124": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["71", 0],
        Hat: false,
        Hair: false,
        Face: false,
        Sunglasses: false,
        "Upper-clothes": false,
        Skirt: true,
        Dress: true,
        Belt: true,
        Pants: true,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "136": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "3. 补充细节图" },
    },
    "139": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["73", 0],
        Hat: false,
        Hair: false,
        Face: false,
        Sunglasses: false,
        "Upper-clothes": false,
        Skirt: true,
        Dress: true,
        Belt: true,
        Pants: true,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "142": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["73", 0],
        mask: ["153", 0],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: 1536,
        output_target_height: 2304,
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "143": {
      class_type: "InpaintStitchImproved",
      inputs: {
        stitcher: ["142", 0],
        inpainted_image: ["150", 0],
      },
      _meta: { title: "InpaintStitchImproved" },
    },
    "144": {
      class_type: "RH_RhartImageNG31FlashImageToImage",
      inputs: {
        image1: ["142", 1],
        image2: ["118", 1],
        image3: ["136", 0],
        api_config: ["76", 0],
        prompt: ["72", 0],
        resolution: "2k",
        aspectRatio: "2:3",
        skip_error: false,
        seed: 984469652115700,
      },
      _meta: { title: "RH_RhartImageNG31FlashImageToImage" },
    },
    "146": {
      class_type: "SaveImage",
      inputs: {
        images: ["143", 0],
        filename_prefix: "ComfyUI",
      },
      _meta: { title: "SaveImage" },
    },
    "148": {
      class_type: "ComfyMathExpression",
      inputs: {
        "values.a": ["152", 1],
        expression: "a / 16",
      },
      _meta: { title: "ComfyMathExpression" },
    },
    "150": {
      class_type: "LayerColor: ColorBalance",
      inputs: {
        image: ["144", 0],
        cyan_red: -0.010000000000000002,
        magenta_green: 0,
        yellow_blue: 0,
      },
      _meta: { title: "LayerColor: ColorBalance" },
    },
    "152": {
      class_type: "GetImageSize",
      inputs: {
        image: ["73", 0],
      },
      _meta: { title: "GetImageSize" },
    },
    "153": {
      class_type: "GrowMask",
      inputs: {
        mask: ["139", 1],
        expand: ["148", 1],
        tapered_corners: true,
      },
      _meta: { title: "GrowMask" },
    },
  },
  "multi": {
    "1": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["4", 0],
        Hat: false,
        Hair: false,
        Face: false,
        Sunglasses: false,
        "Upper-clothes": false,
        Skirt: true,
        Dress: true,
        Belt: true,
        Pants: true,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "2": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "1. 待换装图片" },
    },
    "3": {
      class_type: "RH_RhartImageNG31FlashImageToImage",
      inputs: {
        image1: ["14", 1],
        image2: ["18", 1],
        image3: ["9", 1],
        image4: ["29", 0],
        image5: ["5", 0],
        api_config: ["10", 0],
        prompt: ["13", 0],
        resolution: "2k",
        aspectRatio: "2:3",
        skip_error: false,
        seed: 996385767978903,
      },
      _meta: { title: "RH_RhartImageNG31FlashImageToImage" },
    },
    "4": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "2. 下装" },
    },
    "5": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "3. 下装细节图" },
    },
    "6": {
      class_type: "CR Prompt Text",
      inputs: {
        prompt: "",
      },
      _meta: { title: "CR Prompt Text" },
    },
    "8": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["2", 0],
        Hat: true,
        Hair: true,
        Face: true,
        Sunglasses: true,
        "Upper-clothes": true,
        Skirt: true,
        Dress: true,
        Belt: true,
        Pants: true,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "9": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["4", 0],
        mask: ["1", 1],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: 1536,
        output_target_height: 2304,
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "10": {
      class_type: "RHSettingsNode",
      inputs: {
        base_url: "https://www.runninghub.ai/openapi/v2",
        apiKey: "",
      },
      _meta: { title: "RHSettingsNode" },
    },
    "11": {
      class_type: "InpaintStitchImproved",
      inputs: {
        stitcher: ["14", 0],
        inpainted_image: ["26", 0],
      },
      _meta: { title: "InpaintStitchImproved" },
    },
    "12": {
      class_type: "SaveImage",
      inputs: {
        images: ["11", 0],
        filename_prefix: "ComfyUI",
      },
      _meta: { title: "SaveImage" },
    },
    "13": {
      class_type: "CR Combine Prompt",
      inputs: {
        part1: "将图1的上装替换为图2的上装，将图1的下装替换为图3的下装，图4为图2上衣的其他部分细节图，图5为图3上衣的其他部分细节图，保持图1的形象、姿势、背景不变，保持图1的构图不变",
        part2: ["6", 0],
        part3: "",
        part4: "",
        separator: ",",
      },
      _meta: { title: "CR Combine Prompt" },
    },
    "14": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["2", 0],
        mask: ["28", 0],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: ["27", 0],
        output_target_height: ["27", 1],
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "16": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "4. 上装" },
    },
    "17": {
      class_type: "ClothesSegment",
      inputs: {
        images: ["16", 0],
        Hat: false,
        Hair: false,
        Face: false,
        Sunglasses: false,
        "Upper-clothes": true,
        Skirt: false,
        Dress: false,
        Belt: false,
        Pants: false,
        "Left-arm": false,
        "Right-arm": false,
        "Left-leg": false,
        "Right-leg": false,
        Bag: false,
        Scarf: false,
        "Left-shoe": false,
        "Right-shoe": false,
        Background: false,
        process_res: 512,
        mask_blur: 0,
        mask_offset: 0,
        invert_output: false,
        background: "Alpha",
        background_color: "#222222",
      },
      _meta: { title: "ClothesSegment" },
    },
    "18": {
      class_type: "InpaintCropImproved",
      inputs: {
        image: ["16", 0],
        mask: ["17", 1],
        downscale_algorithm: "bilinear",
        upscale_algorithm: "bicubic",
        preresize: false,
        preresize_mode: "ensure minimum resolution",
        preresize_min_width: 2048,
        preresize_min_height: 2048,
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
        output_target_width: 2048,
        output_target_height: 2048,
        output_padding: "32",
        device_mode: "cpu (compatible)",
      },
      _meta: { title: "InpaintCropImproved" },
    },
    "21": {
      class_type: "ComfyMathExpression",
      inputs: {
        "values.a": ["27", 1],
        expression: "a / 10",
      },
      _meta: { title: "ComfyMathExpression" },
    },
    "26": {
      class_type: "LayerColor: ColorBalance",
      inputs: {
        image: ["3", 0],
        cyan_red: -0.010000000000000002,
        magenta_green: 0,
        yellow_blue: 0,
      },
      _meta: { title: "LayerColor: ColorBalance" },
    },
    "27": {
      class_type: "GetImageSize",
      inputs: {
        image: ["2", 0],
      },
      _meta: { title: "GetImageSize" },
    },
    "28": {
      class_type: "GrowMask",
      inputs: {
        mask: ["8", 1],
        expand: ["21", 1],
        tapered_corners: true,
      },
      _meta: { title: "GrowMask" },
    },
    "29": {
      class_type: "LoadImage",
      inputs: {
        image: "",
      },
      _meta: { title: "5. 上装细节图" },
    },
  },

}

export function resolveOutfitLocalVariant(scalars: Record<string, string | boolean>): OutfitLocalVariant {
  // 与云端一致：outfitMode multi / single + singlePart top|bottom；也可直接 modelVariant
  const mv = String(scalars.modelVariant || "")
  if (mv === "multi" || mv === "top" || mv === "bottom") return mv
  const mode = String(scalars.outfitMode || "single")
  if (mode === "multi") return "multi"
  const part = String(scalars.singlePart || "top")
  return part === "bottom" ? "bottom" : "top"
}

export function buildOutfitChangeLocalWorkflow(input: {
  uploadedFilenames: Record<string, string>
  multiUploadedFilenames: Record<string, string[]>
  scalars: Record<string, string | boolean>
  apiKey?: string
  baseUrl?: string
  /** 批量待换装时指定当前这张 */
  personFilename?: string
}): ComfyWorkflow {
  const variant = resolveOutfitLocalVariant(input.scalars)
  const tpl = TEMPLATES[variant]
  if (!tpl) throw new Error(`本地换装工作流缺失：${variant}`)
  const wf = JSON.parse(JSON.stringify(tpl)) as ComfyWorkflow
  const meta = OUTFIT_LOCAL_META[variant]
  const files = { ...input.uploadedFilenames }

  const people = (input.multiUploadedFilenames.personImages || []).filter(Boolean)
  const person =
    input.personFilename ||
    people[0] ||
    files.personImages ||
    files.personImage ||
    ""
  if (!person) throw new Error("请先上传待换装图片")

  const setImg = (nodeId: string | undefined, name: string) => {
    if (!nodeId) return
    if (wf[nodeId]?.class_type === "LoadImage") wf[nodeId].inputs.image = name
  }
  setImg(meta.personNode, person)

  if (variant === "top") {
    const top = files.topImage || ""
    if (!top) throw new Error("请先上传上衣")
    const detail = files.detailImage || files.topDetailImage || top
    setImg(meta.topNode, top)
    setImg(meta.detailNode, detail)
  } else if (variant === "bottom") {
    const bottom = files.bottomImage || ""
    if (!bottom) throw new Error("请先上传下装")
    const detail = files.detailImage || files.bottomDetailImage || bottom
    setImg(meta.bottomNode, bottom)
    setImg(meta.detailNode, detail)
  } else {
    const top = files.topImage || ""
    const bottom = files.bottomImage || ""
    if (!top) throw new Error("请先上传上衣")
    if (!bottom) throw new Error("请先上传下装")
    const topDetail = files.topDetailImage || top
    const bottomDetail = files.bottomDetailImage || bottom
    setImg(meta.topNode, top)
    setImg(meta.bottomNode, bottom)
    setImg(meta.topDetailNode, topDetail)
    setImg(meta.bottomDetailNode, bottomDetail)
  }

  // 补充提示词
  const prompt = String(input.scalars.prompt ?? "").trim()
  if (wf[meta.promptNode]) {
    // CR Prompt Text 用 prompt 字段
    if ("prompt" in wf[meta.promptNode].inputs || wf[meta.promptNode].class_type === "CR PromptText") {
      wf[meta.promptNode].inputs.prompt = prompt
    } else {
      wf[meta.promptNode].inputs.text = prompt
    }
  }

  // 清晰度（若 RH 节点有 resolution）
  const resRaw = String(input.scalars.outfitResolution || input.scalars.resolution || "2k").toLowerCase()
  const res = resRaw === "4k" ? "4k" : resRaw === "1k" ? "1k" : "2k"
  if (wf[meta.rhGenNode]) {
    if ("resolution" in wf[meta.rhGenNode].inputs) wf[meta.rhGenNode].inputs.resolution = res
    wf[meta.rhGenNode].inputs.seed = Math.floor(Math.random() * 1_000_000_000)
  }

  // RH Settings
  if (wf[meta.settingsNode]) {
    const base = (input.baseUrl || getAiNodeBaseUrl() || "https://www.runninghub.ai/openapi/v2").replace(/\/+$/, "")
    wf[meta.settingsNode].inputs.base_url = base.includes("/openapi") ? base : `${base}/openapi/v2`
    if (input.apiKey) wf[meta.settingsNode].inputs.apiKey = input.apiKey
  }

  return wf
}

export function listOutfitChangeLocalSaveNodeIds(): string[] {
  return Array.from(new Set(Object.values(OUTFIT_LOCAL_META).map((m) => m.saveNode)))
}
