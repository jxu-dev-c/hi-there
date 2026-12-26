# Hi There · 双人同传

[打开应用](https://hi-there-ashy.vercel.app) · [CI](https://github.com/jxu-dev-c/hi-there/actions/workflows/ci.yml)

主手机用指定的 Google 账号登录，有效期 90 天。对方只需扫收听码。可从 Safari 或主屏幕使用，浏览器和主屏幕应用可能需要分别登录。

## 面对面怎么用

1. 在 **I speak** 选自己说的语言，在 **They speak** 选对方说的语言。点整行都能打开系统菜单。选到另一行的语言时，两行自动互换。
2. 两人各戴自己的耳机。点 **Start**，允许主手机使用麦克风，再把收听码给对方扫。打开链接即可加入，若浏览器限制自动播放，轻点一次收听。对方无需登录、选语言、开麦或连接同一 Wi-Fi。
3. 把主手机放在两人中间。两人说的话都由这台手机收音，译音和字幕按语言分别送到各自的手机。各用耳机可减少外放回声。点「结束」回到首页，在「设置 → 对话记录」可核对原话。

默认使用**双机收听**。收听码只能加入一次，3 分钟内有效。只有一台手机时，点右上角的「设置 → 仅看字幕」。把手机底部朝向自己，对方的字幕自动倒转，轻点翻转按钮可改变朝向。字幕模式没有声音输出。应用记住上次选择的模式和语言。

保持页面在前台。一次一个人说，重要信息用对话记录对照原话。名字、数字和语意都可能识别或翻译错误。结束后，最近一次对话只在当前页保留，刷新即清空。

## 费用与数据

- 两路 [GPT-Live 1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) 每分钟合计约 0.10 美元，字幕模式也使用两路。等待扫码不启动翻译。暂停、结束和连续两分钟没有译文会关闭会话。
- 主机麦克风通过 [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live) 直连 OpenAI。Vercel 保存服务端 API 密钥并建立会话。双机模式只通过 WSS 转发给对方的译文和译音。跨函数实例时用短暂的区域缓存衔接最近的片段，过期时间 4 秒。应用不归档录音，OpenAI 会话配置为 `store: false`。
- 只有主手机能发起计费会话。收听码只授予本次对话的收听和暂停权限，不共享 Google 身份或登录 Cookie。请只让对话另一方扫码。收听连接约每 5 分钟自动重连，房间授权最长 12 小时，均不影响主机登录。

## 登录与部署

- 使用 [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) 授权码流程和 PKCE，只请求 `openid email`。服务端验证 Google 签名和已验证邮箱，不保存 Google 令牌，不依赖付费认证服务或数据库。
- 在 [Google Auth Platform](https://console.cloud.google.com/auth/clients) 创建 Web 应用客户端。个人项目可用 External / Testing，把唯一允许的邮箱加入测试用户。正式回调地址为 `https://hi-there-ashy.vercel.app/api/callback`。更换域名时同步更新 Google 回调地址和 `vercel.json` 的 WSS 地址。
- 在 Vercel Production 中设置敏感变量 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GOOGLE_OWNER_EMAIL`（一个完整邮箱）、`HI_THERE_SECRET`（至少 32 个字符，可用 `openssl rand -hex 32` 生成）和 `OPENAI_API_KEY`，然后重新部署。未配置登录的环境无法发起同传。请勿把这些变量加上 `VITE_` 前缀。
- 登录状态由签名的 HttpOnly Cookie 保存，90 天后重新登录。首页「设置 → 退出登录」清除本机登录和当前页面的对话记录。遗失设备时更换 `HI_THERE_SECRET` 并重新部署可让所有现有会话失效。旧的主机授权链接和 Cookie 不再有效。
- `npm run access` 只生成站点入口二维码，不含授权信息。双击「启动同传.command」也能打开应用。

## 开发

Node.js 22.13 或更新版。首次运行 `npm ci`。本地开发用 `npm run dev`，参照 `.env.example` 在 `.env.local` 设置单独的开发凭据。Google 客户端需登记 `http://localhost:4317/api/callback`，用 `http://localhost:4317` 打开。未设置本地签名密钥时重启后需要重新登录。

- `npm run build && npm test` 做类型检查、构建、API 和音频测试。
- `npx playwright install --only-shell chromium webkit` 安装测试浏览器，接着运行 `npm run test:playback` 和 `npm run test:ui`。CI 使用本地模拟的 Google 签名和模型、合成语音，不需要真实凭据或 OpenAI 额度。
- 可选的 `npm run test:live -- --cloud` 使用真实付费会话，需 macOS 的 say、ffmpeg 和 WebKit。在弹出的主机窗口中完成 Google 登录后测试自动开始。使用两个独立的浏览器上下文检查双方收听和字幕。加 `--fr` 验证中法对话，或加 `--fare` 验证中英票价问答。
- GitHub Actions 在 main 推送和 PR 时运行。Vercel 从 main 自动部署。
