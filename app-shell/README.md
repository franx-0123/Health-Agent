# Health Agent App 壳工程

## 结论

- 已生成：`android/`（Capacitor 7）、`ios/`（Capacitor 7）、`harmony/`（ArkTS Web 壳骨架）。
- 未构建：本机 **没有 Android SDK**、**没有 Xcode/CocoaPods**、**没有 DevEco Studio/HarmonyOS SDK**；三个平台的工程文件已生成，但都未在本机编译出安装包。
- 前端唯一源码仍是 `../public/`；`android/app/src/main/assets/public`、`ios/App/App/public` 是 `npx cap copy/sync` 生成的构建产物，不是第二份维护副本。
- `appId = com.healthagent.app`，`appName = Health Agent` 已写入 Android/iOS/Harmony 工程。

## 本机环境实测

| 工具 | 状态 |
| --- | --- |
| Node / npm | Node v24.15.0 / npm 11.17.0（可用） |
| Java | OpenJDK 21.0.12（可用） |
| Capacitor CLI/deps | 已安装到 `app-shell/node_modules` |
| Android SDK / adb / gradle | 本次临时下载了 commandline-tools 和 `C:\AndroidBuildTools\sdk`（platform-tools / android-35 / build-tools 35.0.0），但 **Gradle 发行包下载被重置/超时**，构建仍失败 |
| Xcode / CocoaPods | **缺失**（Windows） |
| DevEco Studio / HarmonyOS SDK | **缺失** |
| Android 构建实测 | `gradlew assembleDebug` 失败：Gradle 8.11.1 下载 10s 超时；SDK 已具备，但 Gradle 仍未装成 |

## macOS 的 Windows 替代方案（GitHub）

结论：**没有能在 Windows 本机跑 Xcode 的替代品**。可替代的是把 iOS 构建/签名放到 **GitHub Actions 的 macOS 托管 runner**：你在 Windows 上 push/点按钮，GitHub 的 macOS 虚拟机跑 `xcodebuild`，用 Secrets 里的证书和描述文件签名，最后下载 IPA。这不是“在 Windows 上编译”，而是“借用 GitHub 的 Mac”。

已加 [`.github/workflows/ios.yml`](../.github/workflows/ios.yml)，需要：

- 仓库推到 GitHub；
- 在 Actions Secrets 配 `IOS_CERT_P12_BASE64`、`IOS_CERT_PASSWORD`、`IOS_PROVISIONING_PROFILE`、`IOS_TEAM_ID`、`IOS_BUNDLE_ID`；
- 用 `workflow_dispatch` 手动触发，产物在 Actions artifact `HealthAgent-iOS`。

没有 Apple 证书时可用 [`.github/workflows/ios-unsigned.yml`](../.github/workflows/ios-unsigned.yml)：只产出**模拟器 .app**，不能安装到真机、不能上架；真机/商店仍需 Apple 证书和 Provisioning Profile。

同类方案还有 Codemagic、Bitrise、MacinCloud（付费 macOS 云机）；`osxcross` / Darling 只能交叉编译/模拟，不能完成 iOS 签名和上架，不能替代 Xcode。若你记得的是另一个名字，发我截图我再核对。

**本机缺什么：** Android SDK、Xcode/CocoaPods、DevEco Studio；三端都没有安装包。Android 构建实测 `gradlew assembleDebug` 因 Gradle 发行包下载 10s 超时失败。

## 三平台构建环境与命令

### Android

需要：Android Studio（含 SDK、Platform Tools、Build-Tools）、`ANDROID_HOME`、JDK 17/21、可访问 Google/Gradle 镜像。

```powershell
# 安装 Android Studio 后，在 SDK Manager 安装 Android 15 (API 35) / Build-Tools
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
cd D:\script\ai\answer-agent\app-shell
npm install
npx cap sync android
cd android
.\gradlew.bat assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

Release 签名：

```powershell
keytool -genkeypair -v -keystore healthagent-release.jks `
  -alias healthagent -keyalg RSA -keysize 2048 -validity 10000
```

在 `android/app/build.gradle` 增加 `signingConfigs.release` 并引用 `keystore.properties`（密码不要提交仓库），然后：

```powershell
.\gradlew.bat assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

证书要点：Android 用自持 keystore；发布到应用市场需企业开发者账号和软著/隐私合规材料；keystore 丢了无法覆盖升级。

### iOS

需要：macOS + Xcode 15+、CocoaPods、Apple Developer 账号（$99/年）、真机或模拟器。

```bash
cd app-shell
npm install
npx cap sync ios
cd ios/App
pod install
open App.xcworkspace
```

Xcode 里：Signing & Capabilities 选 Team，Bundle Identifier 保持 `com.healthagent.app`；真机运行。

命令行归档：

```bash
xcodebuild -workspace App.xcworkspace -scheme App -configuration Release \
  -archivePath build/HealthAgent.xcarchive archive
xcodebuild -exportArchive -archivePath build/HealthAgent.xcarchive \
  -exportOptionsPlist ExportOptions.plist -exportPath build/ipa
```

证书要点：Apple Distribution 证书 + App Store Provisioning Profile；必须 macOS/Xcode 签名；当前 Windows 无法完成。

### HarmonyOS

需要：DevEco Studio 5.0+、HarmonyOS SDK/API 12、`hvigorw`、AppGallery Connect 企业开发者账号和签名证书。

```powershell
# 用 DevEco Studio 打开 app-shell/harmony
# 首次 Sync 后，在 File > Project Structure > Signing Configs 配置签名
# 命令行（DevEco 自带 hvigorw 在 PATH 后）：
cd D:\script\ai\answer-agent\app-shell\harmony
hvigorw assembleHap --mode module -p product=default
# 产物：entry/build/default/outputs/default/entry-default-signed.hap
```

证书要点：AppGallery Connect 生成 `.p12`、`.cer`、`.p7b`，配置 `build-profile.json5` 的 `signingConfigs`；未签名只能本地调试，不能上架。Harmony 不是 Capacitor 官方平台，当前是 `Web` 组件壳，需真机验证 Cookie/登录和 HTTP 明文策略。

## 当前卡点

- **Android**：SDK commandline-tools 已在本机 `C:\AndroidBuildTools\sdk`，但 Gradle 发行包下载失败（连接重置/超时）；装好 Gradle 或 Android Studio 后，上面命令可继续。当前没有 APK。
- **iOS**：Windows 无法运行 Xcode/CocoaPods；必须在 Mac 上 `pod install` 后构建。已加 GitHub Actions macOS workflow，但需要 GitHub 仓库和签名 Secrets，当前没有 IPA。
- **Harmony**：缺 DevEco Studio/SDK；`harmony/` 是手写骨架，未经过 hvigor 编译验证。当前没有 HAP。
- 三端都还缺：应用图标已生成、启动图/隐私弹窗/推送/Deep Link/商店签名未做；正式环境把 `server.url` 改成 HTTPS 域名并关闭明文。

## 目录

```
app-shell/
  capacitor.config.json
  android/          # Capacitor 生成
  ios/              # Capacitor 生成（未 pod install）
  harmony/          # ArkTS Web 壳骨架
  package.json
```
