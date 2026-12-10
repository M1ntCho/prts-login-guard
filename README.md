# 罗德岛信标 · ArkBeacon（全平台 PWA 扫码版）

一套支持 **iPhone / iPad / 安卓 / Windows / macOS** 的全平台渐进式网页应用（PWA），支持**森空岛 App 扫码登录**与**官服 / B服**双区服监控，适合个人跨设备使用与公开推广。

---

## 什么是 PWA？

**PWA（Progressive Web App，渐进式网页应用）** 是用网页技术做出“接近原生 App 体验”的应用：
- 不用进 App Store 或发安装包，只要打开一个网址就能用；
- iPhone / iPad 在 Safari 点「分享 → 添加到主屏幕」，安卓 / Chrome / Edge 点「安装应用」，桌面上就会出现独立图标，点开全屏运行，没有浏览器地址栏；
- 有离线界面缓存与自动更新能力。

---

## 本地 & 手机 / iPad 同 Wi-Fi 立即使用

只需 Node.js 20+（零第三方依赖，无需 `npm install`）：

```bash
node server.mjs
```

启动后终端会打印：
- 电脑访问：`http://localhost:8787`
- **iPhone / iPad 同 Wi-Fi 访问**：`http://<你电脑的局域网IP>:8787`

打开后直接用手机上的「森空岛 App」扫码（同手机可截屏二维码后在森空岛扫一扫选相册）即可登录并查看官服/B服角色。

---

## 公开推广免费部署方案（Cloudflare Pages + Workers）

为了让外网用户访问（且支持 iOS/Android 完整的 PWA 安装与 HTTPS）：

1. **部署无状态代理（Cloudflare Workers，免费额度每天 10 万次请求）**：
   进入 `cloudflare-worker/`，部署 `worker.js`（纯白名单转发鹰角扫码与森空岛接口，**无数据库、零凭证记录**）。
2. **托管前端静态文件（Cloudflare Pages / Vercel / GitHub Pages）**：
   上传 `public/` 目录；如果在独立静态域名访问，可在登录页「高级设置：自定义无状态中转地址」填入 Worker URL（或将两者绑定在同一域名下的 `/` 与 `/api/*` 路由）。

---

## 隐私与已知盲区

- **零服务端留存**：扫码得到的 Token、Cred 仅保存在用户自己浏览器的 `localStorage` 中；
- **绝不触发顶号**：仅查询森空岛数据，不连接游戏客户端；
- **盲区说明**：森空岛后端有约 1～5 分钟同步延迟；若代打正在打肉鸽/演习/合约或关卡尚未结算，存档不会立即变动。

---

## 本地测试

```bash
node --test tests/pwa.test.js
```
