import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '../src'),
      // angle.html imports Three.js by package name; use the bundled offline copy.
      three: path.resolve(__dirname, '../public/infinite-canvas/vendor/js/three-0.160.0.module.js'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 8000,
    strictPort: true,
    // 忽略历史构建验证残留的 .tmp-* 目录，避免文件监听拖慢启动与首次加载；
    // 姿势迁移专用 Edge 配置目录（文件被浏览器锁定）和 pose-worker 运行数据也不监听。
    watch: {
      ignored: ['**/.tmp-*', '**/rh-browser-profile/**', '**/pose-worker/data/**'],
    },
    proxy: {
      '/__pb': {
        target: 'http://127.0.0.1:7000',
        changeOrigin: true,
        timeout: 300000,
        proxyTimeout: 300000,
        rewrite: (path) => path.replace(/^\/__pb/, ''),
      },
      // RunningHub LLM 请求由本地 Vite 转发，避免浏览器直连的 CORS 预检拦截。
      '/__rh': {
        target: 'https://www.runninghub.cn',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/__rh/, '/openapi/v2'),
      },
      // PocketBase 进程可能被 Windows 安全策略禁止直连外网；AIGC 失败时由
      // 浏览器经本地 Vite 代理重试 RunningHub AI 站，避免改图卡在上传阶段。
      '/__rh-ai': {
        target: 'https://www.runninghub.ai',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/__rh-ai/, '/openapi/v2'),
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 8000,
    strictPort: true,
  },
})
