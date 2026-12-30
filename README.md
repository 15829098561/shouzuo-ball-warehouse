# 手作球小仓库 PWA 正式版

这是一个可添加到手机主屏幕的手作球库存工具。前端保留原有录入、核对、分类、导出、备份功能；豆包视觉识别由 Node 后端代理，API Key 不暴露给手机端。

## 功能

- iPhone / Android 浏览器“添加到主屏幕”
- 独立窗口、全屏启动、本地缓存
- 本地 OCR 优先，失败后调用豆包视觉模型
- 豆包返回店铺、球名、价格、数量、规格、状态等结构化数据
- 识别结果进入核对页，确认后录入
- 数据保存在当前设备浏览器 IndexedDB，不默认共享

## 本地运行

```bash
cd 手作球小仓库PWA
npm install
cp .env.example .env
```

编辑 `.env`：

```env
ARK_API_KEY=你的火山方舟API Key
ARK_MODEL=doubao-seed-2-1-turbo-260628
ARK_FALLBACK_MODEL=doubao-seed-2-1-lite-260915
PORT=8787
```

启动：

```bash
npm start
```

浏览器打开：

```text
http://localhost:8787
```

## 添加到主屏幕

### iPhone

必须使用 Safari：

1. 打开部署后的 HTTPS 网址。
2. 点底部“分享”图标。
3. 选择“添加到主屏幕”。
4. 点“添加”。

添加后桌面会出现“球仓库”图标。

### Android

使用 Chrome / Edge：

1. 打开网站。
2. 点右上角菜单。
3. 选择“添加到主屏幕”或“安装应用”。

## 部署要求

PWA 安装和 Service Worker 通常要求 HTTPS；本地 `localhost` 也可用于测试。建议部署到支持 Node.js 的服务器、Render、Railway、Fly.io 或类似平台。

部署后设置环境变量：

```env
ARK_API_KEY=...
ARK_MODEL=...
PORT=8787
```

前端和后端必须同源，或在 `ALLOWED_ORIGINS` 中配置允许的网页来源。

## 豆包模型说明

当前主模型为 `doubao-seed-2-1-turbo-260628`，备用模型为 `doubao-seed-2-1-lite-260915`。主模型遇到限流、额度异常、未开通、权限异常或临时服务错误时，后端会自动尝试备用模型；备用模型也必须已在火山方舟开通，且免费额度按模型分别计算。

如果你的火山方舟账号使用其他视觉模型或推理接入点，可修改 `ARK_MODEL` 和 `ARK_FALLBACK_MODEL`。

火山方舟接口：

```text
POST https://ark.cn-beijing.volces.com/api/v3/chat/completions
```

图片以 Base64 Data URL 传入，`detail` 为 `high`。

## 安全说明

- 不要把 `ARK_API_KEY` 写进 `index.html`。
- 不要把 `.env` 上传到公开仓库。
- 后端只负责图片识别代理，不保存用户仓库数据。
- 如需多人共享库存，需要另外增加账号、数据库和同步接口。

## 数据说明

当前版本仍采用“每台设备、每个浏览器各自保存”的方式。换手机、清除浏览器数据或卸载主屏幕应用前，请先使用“完整备份”导出 JSON。
