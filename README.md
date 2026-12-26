# Hi There · 双人同传

[打开应用](https://hi-there-ashy.vercel.app) · [CI](https://github.com/jxu-dev-c/hi-there/actions/workflows/ci.yml)

主手机第一次用自己的二维码打开。以后从 Safari 或主屏幕直接使用。无需电脑在线、安装证书或手输密钥。

## 面对面怎么用

1. 在 **I speak** 选自己说的语言，在 **They speak** 选对方说的语言。点整行都能打开系统菜单。选到另一行的语言时，两行自动互换。
2. 两人各戴自己的耳机。点 **Start**，允许主手机使用麦克风，再把收听码给对方扫。打开链接即可加入，若浏览器限制自动播放，轻点一次收听。对方无需登录、选语言、开麦或连接同一 Wi-Fi。
3. 把主手机放在两人中间。两人说的话都由这台手机收音，译音和字幕按语言分别送到各自的手机。各用耳机可减少外放回声。点「结束」回到首页，在「设置 → 对话记录」可核对原话。

默认使用**双机收听**。收听码只能加入一次，3 分钟内有效。只有一台手机时，点右上角的「设置 → 仅看字幕」。把手机底部朝向自己，对方的字幕自动倒转，轻点翻转按钮可改变朝向。字幕模式没有声音输出。应用记住上次选择的模式和语言。

保持页面在前台。一次一个人说，重要信息用对话记录对照原话。名字、数字和语意都可能识别或翻译错误。结束后，最近一次对话只在当前页保留，刷新即清空。

## 费用与数据

- 两路 [GPT-Live 1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) 每分钟合计约 0.10 美元，字幕模式也使用两路。等待扫码不启动翻译。暂停、结束和连续两分钟没有译文会关闭会话。
- 主机麦克风通过 [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live) 直连 OpenAI。Vercel 保存服务端 API 密钥并建立会话。双机模式只通过 WSS 转发给对方的译文和译音。跨函数实例时用短暂的区域缓存衔接最近的片段，过期时间 4 秒。应用不归档录音，OpenAI 会话配置为 `store: false`。
- 主机二维码能启动计费，不要发给路人。给对方看应用内的临时收听码。添加到主屏幕时使用 Safari 的「共享 → 添加到主屏幕」。

## 开发

Node.js 22.13 或更新版。首次运行 `npm ci`。本地开发用 `npm run dev`，在 `.env.local` 设置本地测试用 `OPENAI_API_KEY`。正式版不依赖本地密钥。

- `npm run build && npm test` 做类型检查、构建、API 和音频测试。
- `npx playwright install --only-shell chromium webkit` 安装测试浏览器，接着运行 `npm run test:playback` 和 `npm run test:ui`。CI 使用合成语音与模拟模型，不消耗 OpenAI 额度。
- 可选的 `npm run test:live -- --cloud` 使用真实付费会话，需 macOS 的 say、ffmpeg、WebKit 和本地的主机授权文件。使用两个独立的浏览器上下文检查双方收听和字幕。加 `--fr` 验证中法对话，或加 `--fare` 验证中英票价问答。
- GitHub Actions 在 main 推送和 PR 时运行。Vercel 从 main 自动部署。生产环境使用敏感变量 `OPENAI_API_KEY` 和 `HI_THERE_SECRET`，无需将它们写入 GitHub。拥有者在本机的 `.local/cloud-issuer` 保留与后者相同的随机值，运行 `npm run access` 生成自己的入口。双击「启动同传.command」可打开它。
