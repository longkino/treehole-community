# 部署时的费用防护

静态文件通过 Workers Static Assets 分发。只有需要执行应用逻辑的路径才列入 `assets.run_worker_first`。新增 API 时，请更新 [配置](../wrangler.jsonc) 和 [路由验收](../tests/routes-worker.mjs)。

[Worker 入口](../server/edge.js) 在访问存储前检查方法、来源、请求大小和会话格式，并按来源、会话及操作类型限流。社区存储再检查权限。应用内拒绝请求仍然可能产生一次 Worker 调用。

自托管时请根据自己的流量、套餐和域名设置预算告警及边缘限流。若使用 WAF，请将规则限定在自己的主机和所需路径，分别检查静态资源、表单、邀请验证、多人 WebSocket 握手和重连。不要用真实社区进行压测。

- [Workers 计费说明](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- [限流绑定](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
- [Worker 密钥](https://developers.cloudflare.com/workers/configuration/secrets/)
