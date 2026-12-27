在自己的电脑上运行 Hi There，无需部署，也无需 Apple 开发者账号。

**macOS**：打开「终端」，运行

```sh
curl -fsSL https://github.com/jxu-dev-c/hi-there/releases/latest/download/install.sh | sh
```

**Windows**：打开 PowerShell，运行

```powershell
irm https://github.com/jxu-dev-c/hi-there/releases/latest/download/install.ps1 | iex
```

浏览器会打开 `http://localhost:4317`。填入自己的 OpenAI API 密钥，再点「安装应用」。Safari 请选择「文件 → 添加到程序坞」。

本地版只有字幕模式，密钥保存在这台电脑上。要在手机上使用，或使用两台设备的口袋同传，请按 [README](https://github.com/jxu-dev-c/hi-there#部署到自己的-vercel) 部署到自己的 Vercel。

更新时重新运行安装命令，密钥会保留。
