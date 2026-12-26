# Hi There · 双人同传

把 iPhone 放在两人中间，按各自能听懂的语言分配耳机。开始后直接说话，不用轮流按按钮。支持中文、英语、日语、韩语、法语、西班牙语、德语、意大利语、葡萄牙语、印地语、阿拉伯语和土耳其语。

## 第一次用 iPhone

1. 将 Mac 和 iPhone 连到同一个可信 Wi-Fi。保持 Mac 唤醒并联网。双击项目里的 [启动同传.command](./启动同传.command)，或在已运行服务的 Mac 打开 [iPhone 连接页](http://localhost:4317/setup)。[本机应用](http://localhost:4317/) 也可以直接试用。
2. 按连接页的指引将本机生成的证书传给 iPhone。建议使用隔空投送。**安装前先对照连接页检查证书的 SHA-256 指纹**，不一致就取消。只在自己的设备上信任已核实的证书。安装描述文件后，在「设置 → 通用 → 关于本机 → 证书信任设置」中信任这一张 Hi There Local 证书。[Apple 证书说明](https://support.apple.com/zh-cn/102390)
3. 用 iPhone 扫描连接页的应用二维码，在 Safari 中打开 HTTPS 地址。轻点「开始同传」，输入 Mac 显示的 8 位配对码。这个码能授权使用付费 API，只给自己的主手机。若页面已在主屏幕打开，可能需要单独配对一次。
4. 在 Safari 的「共享」里选择「添加到主屏幕」，开启「作为网页 App 打开」。[Apple 安装指南](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/ios)
5. 轻点语言卡选择每个人要听的语言。打开「开始同传」并允许麦克风。试听期间只有本机处理声音。确认左耳一声、右耳两声后再开始。对话前请征得双方同意。

Safari 的[麦克风接口要求安全上下文](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)。本机服务会为当前局域网 IP 签一张有效期 89 天的 HTTPS 证书，并立即删除签发用的根私钥。它不会在 Mac 或 iPhone 上自动安装任何证书。如果已有可信域名和证书，可以在本地配置 `IOS_HOST`、`TLS_CERT` 和 `TLS_KEY`，跳过安装本地根证书。

## 选择收听方式

| 方式 | 适用场景 | 操作 |
| --- | --- | --- |
| 共用耳机 | 一台 iPhone 和一副立体声耳机 | 中文使用者戴标为中文的一只，英语使用者戴另一只。中间按钮可互换语言。可以分别调节两边音量。 |
| 双机收听 | 蓝牙变成单声道、各有自己的耳机 | 两部手机分别连自己的耳机。在第二台设备上也先配置 HTTPS。主机生成收听码，对方用相机扫码并点击加入，主机确认开始。第二台只接收自己的译文和译音，不请求麦克风。 |
| 仅看字幕 | 没有耳机，或环境需要安静 | 手机底部朝向自己放在桌上，对方半屏默认旋转 180°。右上角可以切换朝向。没有音频下发到手机。 |

- **耳机两边都听到三声**　不要确认分听。检查「设置 → 辅助功能 → 音频与视觉」，关闭单声道音频和耳机空间音频，保持左右平衡居中。在试听页尝试 iPhone 内置麦克风。仍然混音时，换有线立体声耳机或双机收听。[Apple 左右声道设置](https://support.apple.com/zh-cn/guide/iphone/iphb80ab7516/ios)
- **收音不清**　把手机摆近两人的中间位置。一次说一种语言，避免同时抢话。共享麦克风无法可靠分离重叠人声，短词、口音、姓名、数字和夹杂外语的句子可能误译，重要内容请核对。
- **连接中断**　检查两台设备是否仍在同一网络，确认 Mac 没有休眠，路由器未启用访客网络隔离。若浏览器询问本地网络权限，请允许访问自己的 Mac。再次点击继续。设备变化时需要重新试听。收听码有效期 3 分钟且只能用一次。
- **离线或锁屏**　缓存可重开界面。实时翻译需要 Mac 能访问 OpenAI 且手机能连接 Mac。切到后台、设备切换或异常中断时，应用会暂停或结束会话。系统不一定会通知浏览器每次输出变化，更换耳机后请主动重新试听。

## 费用与数据

- 默认使用两个 `gpt-live-1.2` 全双工会话。每路固定一种目标语言，提示模型只翻译另一种语言，听见目标语言时保持安静。根据 [OpenAI 价格表](https://developers.openai.com/api/docs/models/gpt-live-1.2)，音频每路每分钟 0.05 美元，合计约 0.10 美元。仅看字幕同样使用两路会话。费用走密钥对应的 API 项目，实际结算以 OpenAI 为准。
- 试听、等待扫码、浏览历史不启动模型。暂停或结束会关闭两路会话。服务限制为同时一场对话，连续两分钟没有译文或麦克风数据中断时主动关闭。只在明确点击继续后重新开始。
- 主手机采集单声道，AudioWorklet 转换为 24 kHz PCM16。音频经加密连接传到本地 Node 服务，再通过 [Live WebSocket](https://developers.openai.com/api/docs/guides/voice-websockets?api=live) 发给 OpenAI。标准 API 密钥只存在服务端。应用不落盘录音，Live 设置 `store: false`，OpenAI 侧的数据处理遵循相应 API 项目设置。
- 同一部手机通过 [ChannelMergerNode](https://developer.mozilla.org/en-US/docs/Web/API/ChannelMergerNode) 固定路由左右耳，不把麦克风原声混回耳机。iOS 和蓝牙设备仍控制物理输出。双机模式在服务器把两路音频和字幕分开，避免依赖蓝牙立体声。
- 点击对话记录按钮，可对照原话转写和译文，或单独浏览其中一项。原话来自已有会话的转写，仅发给主手机。重叠语音无法可靠标注说话人，记录按时间排列。最近一场最多 500 段记录仅留在当前页内存，可回看、复制、清除。刷新或开始下一场对话会替换记录。语言、音量等偏好保存在设备上。离线缓存仅包含应用资源。
- `.env.local`、TLS 文件、设备授权和本机连接页在 Git 忽略范围内。切勿将这些文件发给他人。停止服务后删除 `.local/device.key` 再启动，可使旧设备授权失效。停用本地证书后在「设置 → 通用 → VPN 与设备管理」移除对应描述文件。更换局域网 IP 或证书过期时请重启并重新设置。

## 运行与验证

需要 Node.js 22.13 以上、npm 和 OpenSSL。已配置好本机密钥的项目可直接双击启动。全新副本请先运行 `npm ci`，复制 `.env.example` 为 `.env.local`，填写 `OPENAI_API_KEY`，并将文件权限设置为 600。

| 命令 | 用途 |
| --- | --- |
| `npm run ios` | 构建并启动 Mac 本机页面和局域网 HTTPS。默认 4317 端口提供应用，4318 仅提供根证书下载。 |
| `npm run dev` | 本机开发服务，只监听回环地址。 |
| `npm run build && npm start` | 构建并在本机运行，不开放局域网。 |
| `npm test` | 采样率、字幕、权限、双路连接释放与计费保护。 |
| `npm run test:stereo` | WebKit 与 Chromium 离线渲染左右声道，验证对侧静音和清空队列。 |
| `npm run build && npm run test:ui` | 用合成麦克风和独立模拟服务验证手机交互。首次可先运行 `npx playwright install --only-shell chromium webkit`。 |
| `npm run test:live` | **真实付费验证**。先构建，需 macOS 的 say、ffmpeg 和 Playwright WebKit。脚本合成一段中英问答，经页面和真实 OpenAI 会话测量最终声道输出。 |

服务在前台运行时按 Control + C 停止。可用 `PORT` 改端口，用 `LAN_IP` 指定本机网络接口。本项目面向个人可信局域网，不要将端口直接映射到公网。

实现时对照了 [OpenAI 的翻译示例](https://github.com/openai/openai-cookbook/tree/main/examples/voice_solutions/realtime_translation_guide) 和 [GPT-Live 提示指南](https://developers.openai.com/api/docs/guides/live-prompting)。耳机图的制作方式及完整提示词见 [ASSETS.md](./ASSETS.md)。
