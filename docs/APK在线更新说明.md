# Android APK 在线更新说明

## 用户端体验

1. 打开 App，启动时后台请求：
   `http://101.42.44.195:8787/downloads/app-version.json`
2. 比较 JSON 的 `versionCode` 与 App 当前 `BuildConfig.VERSION_CODE`；
3. 若 JSON 更大，弹窗「发现新版本」；
4. 点「立即更新」→ App 下载 APK 到缓存 → 调起系统安装；
5. Android 8+ 首次会要求「允许安装未知来源应用」，允许后再次点击更新即可安装。

## 发布新版本

1. 修改 `app-shell/android/app/build.gradle`：
   ```gradle
   versionCode 3
   versionName "1.0.2"
   ```
2. 触发 GitHub Actions：`Android Release Build (signed APK)`；
3. 下载 artifact `HealthAgent-Android-release-apk`；
4. 上传 APK 到服务器：
   ```text
   /opt/jwiki-answer-agent/public/downloads/health-agent-v1.0.2.apk
   ```
5. 更新 `public/downloads/app-version.json`：
   ```json
   {
     "versionCode": 3,
     "versionName": "1.0.2",
     "url": "http://101.42.44.195:8787/downloads/health-agent-v1.0.2.apk",
     "notes": "更新说明",
     "sha256": "...",
     "size": 3115364
   }
   ```
6. 下次 App 启动即提示更新。

## 签名（关键）

- 固定签名 keystore 存在本机 `work/health-agent-release.keystore`（不提交仓库）；
- 密码/别名存在 `work/android-signing.json`（不提交仓库）；
- 对应 GitHub Actions secrets：
  - `ANDROID_KEYSTORE_BASE64`
  - `ANDROID_KEYSTORE_PASSWORD`
  - `ANDROID_KEY_ALIAS`
  - `ANDROID_KEY_PASSWORD`
- 证书 SHA-256：
  `7ae22e8fe0053cd26d5f8fcb2daf46db3317b8173824df36b8f46d60c1912518`
- 只有同签名、更高 versionCode 的 APK 才能覆盖安装；
- 旧 debug APK 使用 GitHub Actions 临时 debug 签名，和 release 签名不同，**首次需要卸载旧 debug 包，再装 release 1.0.1**；之后可在线更新。

## 已验证

- 签名 release APK：versionCode 2 / versionName 1.0.1；
- 包名 `com.healthagent.app`；
- APK 可通过公网下载，`Content-Type: application/vnd.android.package-archive`；
- 下载后 SHA-256 与 `app-version.json` 一致；
- 未在真机上实测下载/安装流程（本机无 Android 设备）。
