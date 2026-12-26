# Hi There · 双人同传

[打开应用](https://hi-there-ashy.vercel.app) · [CI](https://github.com/jxu-dev-c/hi-there/actions/workflows/ci.yml)

主手机第一次用自己的二维码打开。以后从 Safari 或主屏幕直接使用。无需电脑在线、安装证书或手输密钥。

## 面对面怎么用

- **双机收听**　主手机选好两种语言，轻点「连接另一台手机」，把屏幕上的收听码给对方扫。对方打开链接就进入对话，浏览器限制自动播放时轻点一次收听。无需登录、选语言、开麦或连接同一 Wi-Fi。收听码只能加入一次，3 分钟内有效。
- **共用耳机**　共用一副立体声耳机，各戴自己听得懂的语言对应的那一边。允许麦克风后，确认左耳一声、右耳两声，再开始同传。若左右混音，请关闭单声道音频与空间音频，优先选 iPhone 内置麦克风，或改用双机收听。[iPhone 声道设置](https://support.apple.com/zh-cn/guide/iphone/iphb80ab7516/ios)
- **仅看字幕**　手机底部朝向自己，放在两人中间。对方的字幕自动倒转，轻点翻转按钮可以改变朝向。

把主手机放在两人中间，保持页面在前台。一次一个人说，重要信息用对话记录对照原话。名字、数字和语意都可能识别或翻译错误。结束后，最近一次对话只在当前页保留，刷新即清空。

## 费用与数据

- 两路 [GPT-Live 1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) 每分钟合计约 0.10 美元，字幕模式也使用两路。试听、等待扫码不启动翻译。暂停、结束和连续两分钟没有译文会关闭会话。
- 主机麦克风通过 [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live) 直连 OpenAI。Vercel 保存服务端 API 密钥并建立会话。双机模式只通过 WSS 转发给对方的译文和译音。跨函数实例时用短暂的区域缓存衔接最近的片段，过期时间 4 秒。应用不归档录音，OpenAI 会话配置为 `store: false`。
- 主机二维码能启动计费，不要发给路人。给对方看应用内的临时收听码。添加到主屏幕时使用 Safari 的「共享 → 添加到主屏幕」。

## 开发

Node.js 22.13 或更新版。首次运行 `npm ci`。本地开发用 `npm run dev`，在 `.env.local` 设置本地测试用 `OPENAI_API_KEY`。正式版不依赖本地密钥。

- `npm run build && npm test` 做类型检查、构建、API 和音频测试。
- `npx playwright install --only-shell chromium webkit` 安装测试浏览器，接着运行 `npm run test:stereo` 和 `npm run test:ui`。CI 使用合成语音与模拟模型，不消耗 OpenAI 额度。
- 可选的 `npm run test:live -- --cloud` 使用真实付费会话，需 macOS 的 say、ffmpeg、WebKit 和本地的主机授权文件。加 `--fare` 可验证询问价格的情形。
- GitHub Actions 在 main 推送和 PR 时运行。Vercel 从 main 自动部署。生产环境使用敏感变量 `OPENAI_API_KEY` 和 `HI_THERE_SECRET`，无需将它们写入 GitHub。拥有者在本机的 `.local/cloud-issuer` 保留与后者相同的随机值，运行 `npm run access` 生成自己的入口。双击「启动同传.command」可打开它。

界面素材说明见 [ASSETS.md](./ASSETS.md)。
