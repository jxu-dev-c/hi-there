# Hi There · 双人同传

[安装网页版](https://jxu-dev-c.github.io/hi-there/) · [Releases](https://github.com/jxu-dev-c/hi-there/releases) · [CI](https://github.com/jxu-dev-c/hi-there/actions/workflows/ci.yml)

面对面的双人实时语音翻译，适用于 iPhone 和 Android，使用你自己的 OpenAI API 密钥。

| | 网页版 | 部署到自己的 Vercel |
| --- | --- | --- |
| 仅看字幕（一台手机） | ✓ | ✓ |
| 口袋同传（两台设备，带译音） | 不支持 | ✓ |
| 需要 | 无，打开即可安装 | Vercel 账号，以及装有 Node.js 22.13+ 和 Git 的电脑 |
| 密钥保存在 | 这台设备 | 你的 Vercel 项目 |

## 安装网页版

1. 准备一个 [OpenAI API 密钥](https://platform.openai.com/api-keys)。建议为它单独建一个项目，并设置[支出上限](https://developers.openai.com/api/docs/guides/spend-limits)。
2. 用手机打开 **https://jxu-dev-c.github.io/hi-there/** 并安装：
   - **iPhone / iPad**：点「分享 → 添加到主屏幕」。
   - **Android**：在 Chrome 中点「安装应用」，或选择「菜单 → 添加到主屏幕」。
   - **电脑**：在 Chrome 或 Edge 中点「安装应用」，在 Safari 中选择「文件 → 添加到程序坞」。
3. 从主屏幕打开，填入密钥即可开始。

网页版没有服务器，只与 OpenAI 通信。密钥以明文保存在这台设备的浏览器存储中，所以请只在自己的设备上使用，设好支出上限，设备遗失时在 OpenAI 撤销密钥。在「设置 → 移除密钥」可随时清除。iPhone 主屏幕应用与 Safari 的数据分开，请安装后再填密钥。

## 部署到自己的 Vercel

先[创建 OpenAI API 密钥](https://platform.openai.com/api-keys)，再运行：

```sh
git clone https://github.com/jxu-dev-c/hi-there.git && cd hi-there && npm run deploy
```

按提示登录 Vercel 并粘贴密钥。命令会创建项目、生成访问密码并部署，最后给出网址。**访问密码只显示一次，请立即保存。** 用手机打开网址并登录，在 Safari 点「分享 → 添加到主屏幕」。浏览器和主屏幕应用可能需要分别登录，登录有效期 90 天。

更新时在同一目录运行 `git pull && npm run deploy`，已有设置会保留。只有知道密码的人能使用你的额度，建议同时在 OpenAI 项目中设置[支出上限](https://developers.openai.com/api/docs/guides/spend-limits)。

## 使用

默认使用**口袋同传**，两台设备都由你携带，对方无需手机。只有一台设备时，点首页的「只有一台，改用字幕」。也可以在「设置 → 收听方式」中切换，应用会记住选择的模式和语言。

界面支持同传的全部 12 种语言：中文、英语、日语、韩语、法语、西班牙语、德语、意大利语、葡萄牙语、印地语、阿拉伯语和土耳其语。首次打开时跟随浏览器语言，可在开始界面右上角或「设置」顶部切换。每台设备单独记住自己的界面语言，与同传语言互不影响。

### 口袋同传

1. 在已登录的设备上点「我有两台设备」，选择这台做**口袋机**还是**收音机**。用另一台设备在 3 分钟内扫码，它会自动担任另一个角色，无需登录。若要从已安装的应用加入，在登录页或设置的「用配对链接加入」中粘贴临时链接。
2. 在口袋机上连接蓝牙耳机，点「播放提示音」。确认声音只从耳机传出，再点「我在耳机里听到了」。看到「搞定」就可以熄屏。口袋机不开麦。
3. 收音机自动回到语言页。**我说**选你说的语言，译音和字幕发到口袋机。**对方说**选对方说的语言，译音和字幕留在收音机。把收音机放在两人中间，点「开始」才会请求麦克风并开始同传。

点「结束」立即关麦、停止计费。接下来 2 分钟内可直接点「开始」再次开始，或用原二维码重新连接。超过 2 分钟还没开始，旧码和保存的配对都会失效，需重新扫码。「暂停」不开始倒计时。「解除配对」立即使旧码失效。

配对有效期内，重新打开应用时会自动重连，口袋机需要重新试音。要换设备，请点口袋机的「解除配对」或收音机的「设置 → 断开口袋机」。

口袋机从试音开始接收静音帧，等你选语言时可以锁屏。待机期间会使用网络和电量，不会开麦或调用翻译。

收音机的麦克风可能收到自己外放的译音。应用会比对刚外放的译文，避免把它再翻译一遍送进耳机。无法确定时照常播放，以免漏掉对方的话。仍有回声时，请调低收音机音量。

#### 沉浸收听

如果戴着耳机仍能隐约听到对方的原声，可在口袋机待机页或同传页打开「沉浸收听」。默认关闭，设置只保存在口袋机上。

- 译音加上正前方的方位和轻微的房间混响，听起来像从对面传来。
- 口袋机在本地生成人声频段的底噪，盖住漏进耳机的原声。请对方说几句话，把「掩蔽声」调到刚好听不清原声即可。暂停、结束或静音译音时底噪也会停止。

它不会抵消原声：云端往返和蓝牙的延迟远大于声音直接到达耳朵的时间，反相波只会变成新的回声。请同时打开耳机的降噪，关闭通透模式和对话感知。底噪也会盖住周围的声音，走路或过马路时请关闭。

#### 锁屏与断线

锁屏播放取决于系统和浏览器。收音机切到后台会暂停同传。检测到口袋机音频设备变化或播放中断时，请重新试音，无需再扫码。**蓝牙断开时，系统可能先切到扬声器，浏览器也可能收不到通知。请先暂停，再摘耳机。** 建议先用普通对话测试音量、外放回声和锁屏收听。

### 仅看字幕

在**我说**选自己说的语言，在**对方说**选对方说的语言。点「开始」并允许使用麦克风。把手机放在两人中间，底部朝向自己。对方的字幕默认倒转，轻点翻转按钮可改变朝向。此模式不播放声音。

两种模式都可以在同传时点「核对原话」，或结束后到「设置 → 对话记录」查看最近一次对话。记录只在当前页保留，刷新即清空。名字、数字和语意都可能识别或翻译错误，重要信息请当面核实。

## API 余额

「设置 → 语音与隐私」在模型下方显示 API 余额、本月消耗和大约还能同传多久。

1. [创建 Admin Key](https://platform.openai.com/settings/organization/admin-keys)，权限只选用量读取（`api.usage.read`）。普通 API 密钥读不到消耗。
2. 自部署时把它设为 Vercel Production 的敏感变量 `OPENAI_ADMIN_KEY` 并重新部署，`npm run deploy` 首次运行时也会询问。网页版直接在设置中填写，请确认它没有其他权限。
3. 在设置中点「填入余额」，输入 [Billing 页面](https://platform.openai.com/settings/organization/billing/overview)显示的当前余额。充值后重新填写。

OpenAI 只公开[消耗接口](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs)，没有余额接口，所以余额是估算值：填入的余额减去此后整个组织的消耗。消耗数据可能延迟，过期的赠送额度不会自动扣除。余额只保存在当前浏览器，180 天后需重新填写。

## 费用与数据

- 两路 [GPT-Live 1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) 每分钟合计约 0.10 美元，字幕模式也使用两路。等待扫码不启动翻译。暂停、结束和连续两分钟没有译文会关闭会话。
- 以下说明适用于 Vercel 部署。主机麦克风通过 [WebRTC](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live) 直连 OpenAI。Vercel 保存服务端 API 密钥并建立会话。口袋同传只通过 WSS 向口袋机转发你要听的译文和译音。跨函数实例时用短暂的区域缓存衔接最近的片段，过期时间 4 秒。应用不归档录音，OpenAI 会话配置为 `store: false`。
- 扫码不会共享 Google 登录 Cookie。收听连接约每 5 分钟自动重连，不影响配对或登录。

## 登录与配置

- `npm run deploy` 默认使用随机生成的访问密码 `HI_THERE_PASSWORD`。少于 20 个字符的密码会被拒绝。要更换密码或让所有设备退出，修改它并重新部署。
- 也可以改用 Google 登录，设置后优先于密码。在 [Google Auth Platform](https://console.cloud.google.com/auth/clients) 创建 Web 应用客户端，个人项目可用 External / Testing，把唯一允许的邮箱加入测试用户。回调地址为 `https://<你的域名>/api/callback`，每个域名都要登记。然后设置 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` 和 `GOOGLE_OWNER_EMAIL`（一个完整邮箱）。
- Google 登录使用 [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) 授权码流程和 PKCE，只请求 `openid email`。服务端验证 Google 签名和已验证邮箱，不保存 Google 令牌。
- 同一部署有多个域名时，每个域名都直接提供首页和登录接口，避免跨域跳转导致 iPhone 或 iPad 授权后停留在浏览器窗口。登录状态按域名独立保存。在 `.local/site` 中每行写一个域名，运行 `npm run test:login` 可检查各入口的 Google 登录配置，无需凭据。
- 手动配置时，在 Vercel Production 中设置敏感变量 `OPENAI_API_KEY`、`HI_THERE_SECRET`（至少 32 个字符，可用 `openssl rand -hex 32` 生成）和一种登录方式，然后重新部署。未配置登录的环境无法发起同传。请勿把这些变量加上 `VITE_` 前缀。
- 登录状态由签名的 HttpOnly Cookie 保存，90 天后重新登录。首页「设置 → 退出登录」清除本机登录和当前页面的对话记录。遗失设备时更换 `HI_THERE_SECRET` 并重新部署可让所有现有会话失效。旧的主机授权链接和 Cookie 不再有效。
- `npm run access` 只生成站点入口二维码，不含授权信息。双击「启动同传.command」也能打开自己的站点。

## 开发

Node.js 22.13 或更新版。首次运行 `npm ci`。本地开发用 `npm run dev`，参照 `.env.example` 在 `.env.local` 设置单独的开发凭据。Google 客户端需登记 `http://localhost:4317/api/callback`，用 `http://localhost:4317` 打开。未设置本地签名密钥时重启后需要重新登录。

- `npm run build && npm run build:web && npm test` 做类型检查、构建、API 和音频测试。
- `npx playwright install --only-shell chromium webkit` 安装测试浏览器，接着运行 `npm run test:playback` 和 `npm run test:ui`。CI 使用本地模拟的 Google 签名和模型、合成语音，不需要真实凭据或 OpenAI 额度。
- 可选的 `npm run test:live -- --cloud` 使用真实付费会话，需 macOS 的 say、ffmpeg 和 WebKit。在弹出的主机窗口中完成 Google 登录后测试自动开始。使用两个独立的浏览器上下文检查口袋机和收音机的译音与字幕。加 `--fr` 验证中法对话，或加 `--fare` 验证中英票价问答。
- 要同时测试两个浏览器，用不同的 `FIXTURE_PORT` 和 `--output` 分别运行 `npx playwright test --project WebKit` 和 `--project Chromium`。
- GitHub Actions 在 main 推送和 PR 时运行。作者的 Vercel 项目从 main 自动部署。
- 发布网页版：修改 `package.json` 的版本并合并，再推送同名标签，例如 `v1.1.0`。发布流程用 `npm run build:web` 构建，部署到 GitHub Pages，并创建 Release。

### 界面文案

所有界面文字都在 `src/locales/`，每种语言一个文件。先改 `zh.ts`，其他语言漏译时类型检查会报错，`npm test` 会检查链接、换行和残留的中文。

## 许可

[MIT](LICENSE)
