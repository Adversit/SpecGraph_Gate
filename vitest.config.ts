import { defineConfig } from 'vitest/config'

// 三个包共用一套测试入口；新增包自动纳入 packages/* glob。
export default defineConfig({
  test: {
    projects: ['packages/*'],
  },
})
