<p align="center">
  <img src="build/icon.png" alt="GBF Accelerator Browser" width="96" height="96" />
</p>

<h1 align="center">GBF Accelerator Browser</h1>

<p align="center">
  <a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | <b>日本語</b>
</p>

**Electron 45.5.0（Chromium 156）+ Vue 3.5** で構築された『グランブルーファンタジー（Granblue Fantasy）』向け専用デスクトップブラウザシェルです。Go 製の高速静的キャッシュ＆透過プロキシエンジン **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** を統合し、展開済み Tarou 拡張機能を非破壊 MV3 ホストとしてネイティブにマウントします。

[![Release](https://img.shields.io/github/v/release/Sagisawa/GBF-Accelerator-Browser?color=blue&logo=github)](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases)
[![Electron](https://img.shields.io/badge/Electron-45.5.0%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)
[![Sponsor](https://img.shields.io/badge/Sponsor-☕-ea4aaa.svg)](#スポンサーサポート)

対象範囲：**`main` ブランチは「ブラウザシェル + Go 加速エンジン連携 + Tarou MV3 ホスト + ネイティブビュー切り抜き・補助ツール」のみ**を担当します。ゲームロジックの改変、ゲーム画面へのスクリプト／スタイル注入、および自動操作機能は一切含みません。

> 📥 **ビルド済みパッケージのダウンロード**：[GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) から入手できます：
> - **Windows (`x64`)**：**NSIS インストーラー（`Setup.exe`）** および **ポータブル版（`.zip`）** を提供（Go 加速コア同梱）。
> - **macOS (`Universal 2`)**：**`.dmg`** および **`.zip`** を提供（Apple Silicon / Intel Mac 両対応のネイティブバイナリ）。

---

## 画面プレビュー

| ピュアゲーム画面表示 | 同一アカウント 2窓（コンパニオン窓＆吸着） |
| :---: | :---: |
| <img src="docs/images/shared/gameplay.png" alt="ピュアゲーム画面表示" height="520" /> | <img src="docs/images/shared/companion.png" alt="同一アカウント 2窓" height="520" /> |

| 初回起動ウィザード | 内蔵 Go 加速エンジン＆テレメトリ |
| :---: | :---: |
| ![初回起動ウィザード](docs/images/ja/onboarding.png) | ![内蔵 Go 加速エンジン＆テレメトリ](docs/images/ja/accelerator.png) |

| フローティングブックマーク | リキッドガラス・浮遊ボール |
| :---: | :---: |
| ![フローティングブックマーク](docs/images/ja/bookmarks.png) | ![リキッドガラス・浮遊ボール](docs/images/ja/floating_ball.png) |

| マウスジェスチャー | マルチアカウント・プロファイル管理 |
| :---: | :---: |
| ![マウスジェスチャー](docs/images/ja/gestures.png) | ![マルチアカウント・プロファイル管理](docs/images/ja/accounts.png) |

| 設定画面（ライトテーマ） | 設定画面（ダークテーマ） |
| :---: | :---: |
| ![設定画面ライトテーマ](docs/images/ja/settings.png) | ![設定画面ダークテーマ](docs/images/shared/dark_mode.png) |

---

## アーキテクチャとセキュリティ境界

本プロジェクトは、**ホストシェル（Main / Vue UI）とゲームサンドボックス（`WebContentsView`）を厳格に物理分離**したマルチプロセス構成を採用しており、プロキシ連携・拡張機能ブリッジ・補助オーバーレイをすべてホスト側または別ウィンドウ層で完結させることで、ゲーム画面のメインワールドへの非介入を徹底しています。

### コアデータフロー図

```mermaid
flowchart TD
    User["ユーザーの物理入力 (マウス / キーボード)"]
    Shell["Vue 3.5 シェル UI (shellPreload · sandbox)"]
    Main["Electron メインプロセス<br/>(EngineManager / WindowManager / ProfileManager)"]
    GameView["ゲーム WebContentsView<br/>(persist:gbf-game* · gamePreload · sandbox)"]
    TarouPanel["Tarou SidePanel / WindowPanel<br/>(独立拡張ビュー)"]
    Overlays["透過クリックスルーオーバーレイ<br/>(ブックマーク / 浮遊ボール / ジェスチャー / 通知)"]

    subgraph Bridge ["認証付きローカルブリッジ (127.0.0.1:0 · 24B ランダムトークン)"]
        ExtHost["TarouExtensionHost + ExtensionHostBridge<br/>(Junction / Symlink で assets/ を読み取り専用マウント)"]
    end

    subgraph GoSidecar ["Go 加速サイドカー (GBF-Accelerator)"]
        DataPlane["データプレーン (デフォルト :8124)<br/>RAM SLRU + SSD キャッシュ + HTTP/2 多重化 + 透過転送"]
        CtrlPlane["制御プレーン (デフォルト :8125)<br/>REST API / SSE リアルタイムログ / /api/cert/status"]
    end

    User -->|"直接の物理操作"| GameView
    Shell <-->|"IPC (ゲーム DOM へ一切触れない)"| Main
    Main -->|"読み取り専用 CDP 1.3 Network.enable (上限付き)"| GameView
    Main <-->|"境界同期 / マウスイベント転送"| Overlays
    GameView -->|"HTTP/HTTPS + ローカル CA ピニング (MITM ドメイン)<br/>ws.game.* はシステム信頼ストアへ委譲 (-3)"| DataPlane
    Main -->|"attached 再利用 / spawned (-nogui -watch-stdin)"| CtrlPlane
    Main <-->|"認証済み WS"| ExtHost
    ExtHost <-->|"chrome.* API 互換シム"| TarouPanel
```

<details>
<summary>ASCII アーキテクチャ図を表示（Mermaid 非対応環境向け）</summary>

```text
======================================================================
1. ホストシェル＆コンポジタ層 (Host Shell & Compositor)
   ├─ Windows: BrowserWindow (titleBarOverlay) + 親 View (gameClipView) オフセット切り抜き
   ├─ macOS:   BaseWindow (hidden + trafficLightPosition) + 透過穴あき shellView
   │           + native/mac_clip.mm (AppKit/QuartzCore レイヤーマスク＆hitTest 透過)
   └─ 透過オーバーレイ: BookmarkOverlay / FloatingBallOverlay / GestureOverlay / TarouNotificationOverlay
                (フォーカス非奪取・透過 BrowserWindow; Win forward: true / macOS NSTrackingArea)
======================================================================
2. ゲームサンドボックス層 (WebContentsView - 完全非介入)
   ├─ contextIsolation: true, nodeIntegration: false, sandbox: true
   ├─ gamePreload.ts: 単一ファイル構成（chunk 分割禁止）；contextBridge によるグローバル公開ゼロ
   ├─ 起動時のみ #mobage-game-container と #submenu を監視（検出またはタイムアウトで即 disconnect）
   ├─ <style>/<script> 注入・style/class 改変・gameView への sendInputEvent は一切禁止
   └─ 実験用「展開アニメーション無効化」をユーザーが明示的に ON にした場合のみ insertCSS(user) を適用
======================================================================
3. セッション＆証明書検証層 (GameSessionController & certVerifier)
   ├─ 分離 Partition: persist:gbf-game（およびアカウント別 persist:gbf-game-<id>）
   ├─ プロキシ直結: fixed_servers -> 127.0.0.1:<proxyPort>, bypass: 127.0.0.1;localhost;<local>
   ├─ CA ピニング: :8125/api/cert/status と :8124/ca.crt の SHA-256 指紋を照合
   │                isGBFMitmDomain のみローカル CA で検証（その他・ws.game.* は -3 でシステム検証）
   ├─ User-Agent: Electron/... 表記のみ除去し、実際の Chromium バージョンを維持
   └─ Mobage 認証: https://*.mobage.jp/* に限り USE_CHIPS / ; Partitioned を除去
======================================================================
4. Go サイドカー＆Tarou MV3 ホスト層
   ├─ EngineManager: :8125 稼働中なら attached 再利用；無ければ -nogui -watch-stdin で起動
   │                 clean_zombies=false, auto_system_proxy=false, auto_start=false を強制
   └─ TarouHost: 127.0.0.1:0 + 24B ランダムトークン保護；assets/ は junction/symlink 参照
                 クリーンアップ時は cleanStagedDirectorySafely() で事前解除し元フォルダを保護
======================================================================
```
</details>

### セキュリティと非介入の原則

| 領域 | 実装ポリシー |
| :--- | :--- |
| **メインワールド非改変** | ゲームページへの `<style>` / `<script>` 挿入、DOM/属性の書き換え、グローバル変数公開は一切行いません。`/ob/r` ハートビート、`/rest/error/js`、Datadog RUM は 100% 透過転送されます。設定内「展開アニメーション無効化（実験）」をユーザーが手動で ON にした場合のみ、Chromium 標準の `insertCSS(..., { cssOrigin: 'user' })` を適用します。 |
| **自動化・合成入力ゼロ** | `gameView` に対して `sendInputEvent`、CDP `Input.dispatch*`、`.click()` マクロを呼び出すことは一切ありません。ゲーム内操作はすべて物理入力に限定されます。 |
| **ビューポート幅の不変性** | Mobage 左バー（`64px`）、GBF `#submenu`、黒帯の非表示化はホスト側の合成器切り抜きのみで行います。サイドパネルの開閉や幅調整時に `gameView.width` を変えないため、GBF の `onresize` によるリロードが発生しません。 |
| **ローカル CA ピニング** | `ignore-certificate-errors` は使用しません。GBF / Mobage の MITM 対象ドメインのみ `X509Certificate` 検証を通じたローカル Go CA を信頼し、それ以外と WebSocket はシステム信頼ストア（`-3`）、不正証明書は拒否（`-2`）とします。 |
| **Preload 単一ファイル鉄則** | すべての `src/preload/*.ts` は `chunks/` を生成しない単一バンドルとして出力され、`sandbox: true` の要件を厳守します。 |
| **過度な偽装の抑止** | `navigator.webdriver`、`plugins`、Canvas/WebGL/Audio 指紋フックや TLS/Header 順改変、人為的遅延の挿入を行わず、クリーンなネイティブ Chromium の挙動を維持します。 |

---

## 主な機能マトリクス

### ⚡ Go 加速エンジンとのデュアルモード連携
- **シームレスなアタッチ／自動起動**：起動時に `127.0.0.1:8125` をプローブし、単体版 `GBF-Accelerator` がすでに稼働していれば `attached` モードでそのまま共有（ブラウザ終了時も単体版を誤終了させません）。未起動の場合は同梱のサイドカーを `spawned` モード（`-watch-stdin`）で起動し、終了やアップデート時に安全にロックを解放します。
- **上流プロキシ自動同期（`ManagedProxyManager`）**：システムプロキシ設定を解析し（自ポートへのループ参照を除外）、Go サイドカーの上流プロキシ設定と自動同期します。
- **リアルタイム計測＆キャッシュ管理**：RAM / ディスクヒット率、API P50 レイテンシ、接続再利用率、有界 SSE ログ（`<= 150` 行）をリアルタイム表示。ACGPower 履歴キャッシュの自動検出、RAM クリア、破損チェック修復、旧バージョンキャッシュの安全スリム化に対応します。

### 🧩 非破壊 MV3 Tarou 拡張機能ホスト
- **元ディレクトリ完全保護**：展開済みの `Chrome-Extension-Tarou` を自動検出（または手動選択 / `TAROU_EXTENSION_DIR` 指定）し、`manifest_version: 3` と `background.js` を検証した上でステージング領域を構築します。`assets/` は Windows ジャンクションまたは macOS シンボリックリンクで参照し、削除前に `cleanStagedDirectorySafely()` で必ずリンク解除します。
- **認証付きローカル MV3 ブリッジ**：`127.0.0.1:0` と 24 バイトのランダムトークンで保護された WebSocket 経由で、`chrome.sidePanel`、`chrome.windows`、`chrome.tabs`、`chrome.contextMenus`、`chrome.scripting`、および読み取り専用 `chrome.debugger`（上限付き `Network.enable`: `16MB/4MB/64KB`）を提供します。
- **柔軟な表示形態**：右サイドパネル埋め込み（別ウィンドウ利用時の競合を防ぐ遅延マウント）、ドッキング可能な独立戦闘ウィンドウ（`WindowPanel`）、Tarou 効果音ミュート切替、デスクトップ通知オーバーレイ（`TarouNotificationOverlay`）に対応。

### 🖥️ Windows & macOS ネイティブ合成とマルチウィンドウ
- **macOS ネイティブ最適化**：
  - **ハードウェア合成器クリッピング（`native/mac_clip.mm`）**：macOS の Electron `View` が幅広の子ビューを切り抜かない制約に対し、`BaseWindow` + 透過穴あき `shellView` + ユニバーサル Objective-C++ アドオン `mac_clip.node`（`arm64` + `x86_64`）を用いて `CALayer` マスクと `hitTest` 透過を実現しています。
  - **非フォーカス透過ウィンドウのカーソル転送**：AppKit `NSTrackingArea (NSTrackingActiveAlways)` とローカルイベント監視により、透過オーバーレイのホバー／離脱判定を正確に維持します。
  - **3言語ネイティブメニューと操作感**：日/中/英のアプリメニュー（`Cmd+C/V/X/A/Z/Q/W`）、信号機ボタンの余白自動調整（全画面時は自動解除）、Squircle Dock アイコン、ボスキーの `Option` 表記に対応。
- **マルチアカウント＆コンパニオンウィンドウ（2窓）**：
  - アカウント別の独立 Session（`persist:gbf-game-*`）で複数アカウントを管理し、個別に入口（Web版 / Steam版）を上書き設定可能。
  - **コンパニオンウィンドウ**：同一アカウントのログイン状態を共有したままサブウィンドウを開き、メインウィンドウ左右へのスマートスナップ／ドッキング（`WindowDockManager`）に対応します。

### 🔖 デスクトップ補助機能
- **フローティングブックマーク（`BookmarkOverlay`）**：日/中/英に対応した 15 個の初期ブックマーク（未編集プリセットは言語切替時に自動翻訳）、ゲーム領域上端ホバーバー、キーボードショートカット（入力欄フォーカス時は自動回避）、JSON インポート／エクスポートに対応。
- **リキッドガラス・浮遊ボール（`FloatingBallOverlay`）**：ゲーム画面上にドラッグ配置できる透過ショートカットボタンを複数配置可能（短押しで移動、0.55 秒長押しで現在ページを登録）。
- **マウスジェスチャー（`GestureOverlay`）**：右ドラッグでコマンド実行・URL 遷移。macOS では `deferContextMenuIfTracking` により右クリック押下時のメニュー表示をボタン離脱まで遅延させ、ジェスチャーと両立しています。
- **ボスキー・ズーム・データ管理**：グローバルショートカットで全窓非表示＆ミュート（macOS 全画面時は `app.hide()` / `app.show()`）、`50%–200%` ズーム、最前面固定、設定全体のバックアップ／復元、プロファイル別セッション消去、初期化に対応。

### 🔄 節度あるアップデートとポータブルデータ分離
- **ユーザー主導の更新**：`autoDownload` と `autoInstallOnAppQuit` を無効化し、新バージョン検出時は必ずユーザー確認の上で実行（「今はしない」「このバージョンをスキップ」に対応）。インストール前には Go サイドカーのファイルロックを安全に解放します。
- **Windows ポータブルモード**：パッケージ済み Windows 版で同一ディレクトリに `Uninstall*.exe` が無く `<exeDir>\data` が書き込み可能な場合、`userData` と `sessionData` を `<exeDir>\data` へ自動リダイレクトします。

---

## クイックスタート

### 方法 1：ビルド済みパッケージを使用（推奨）

#### Windows (`x64`)
1. [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) からダウンロード：
   - **インストーラー版**：`GBF Accelerator Browser Setup x.y.z.exe`（アプリ内確認による自動更新に対応）。
   - **ポータブル版**：`GBF Accelerator Browser-x.y.z-win.zip`（解凍して即起動。設定やキャッシュは同階層の `data/` に保存されます）。
2. 初回起動時のガイドに従い、**ゲーム入口**・**キャッシュディレクトリ**・**上流プロキシ**・**Tarou 展開フォルダ**を設定します。

#### macOS (`Universal 2`: Apple Silicon & Intel)
1. [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) から `.dmg` または `.zip` をダウンロードします。
2. `GBF Accelerator Browser.app` を「アプリケーション」フォルダへドラッグします。
3. **未公証ビルドに関する注意**：Apple Developer による公証を行っていないため、初回起動時に Gatekeeper でブロックされた場合は「システム設定 -> プライバシーとセキュリティ」から許可するか、以下を実行してください：
   ```bash
   xattr -cr "/Applications/GBF Accelerator Browser.app"
   ```

---

### 方法 2：ソースコードから実行・ビルド

#### 動作要件
- **Node.js** `22+` および **pnpm**
- **macOS**：Xcode Command Line Tools（`native/mac_clip.mm` のビルドに `clang++` が必要）

#### クローン・エンジン同期・起動
```bash
# 1. リポジトリ取得と依存パッケージ導入
git clone https://github.com/Sagisawa/GBF-Accelerator-Browser.git
cd GBF-Accelerator-Browser
pnpm install --frozen-lockfile

# 2. Go 加速エンジンバイナリを resources/engine/ へ同期
#    ../go-Accelerator/bin を優先し、無い場合は Sagisawa/GBF-Accelerator Release から取得
pnpm engine:sync
# GitHub Release から強制取得する場合：
pnpm engine:sync:release

# 3. 開発モード起動（macOS では mac_clip.node を自動コンパイル）
pnpm dev
```

#### 主な環境変数
- `GBF_ACCELERATOR_BIN`：ローカルの `GBF_Accelerator` / `Chrome` バイナリを明示指定。
- `TAROU_EXTENSION_DIR`：展開済み Tarou 拡張フォルダを明示指定。
- `GBF_UPDATE_FEED_URL`：ローカル更新テスト用の静的フィード URL。

---

## よくある質問とトラブルシューティング (FAQ)

### Q1: Tarou 拡張を読み込めない／`.zip` や `.crx` をそのまま指定できますか？
- **原因**：MV3 拡張ホストは展開済みの `manifest.json`（`manifest_version: 3`）や `background.js` を直接参照する仕様のため、圧縮アーカイブは読み込めません。
- **対処**：Tarou を通常のフォルダに展開し、その直下に `manifest.json` と `background.js` がある状態でガイドまたは「太郎 -> ディレクトリ管理」から指定してください。Windows は各ドライブ直下の `Chrome-Extension-Tarou`、macOS は `~/Chrome-Extension-Tarou`、`~/Downloads/Chrome-Extension-Tarou`、`~/Documents/Chrome-Extension-Tarou` を自動探索します。

### Q2: 単体版 `GBF-Accelerator` をすでに起動している場合、競合しませんか？
- **競合しません**。起動時に `127.0.0.1:8125` を確認し、稼働中のインスタンスを検知した場合は **`attached` モード** でそのまま相乗り接続します。本ブラウザを閉じても単体版側を強制終了することはありません。

### Q3: ACGPower や旧バージョン加速器のキャッシュを再利用するには？
- 初回ガイドまたは「加速」タブの **【自動検出】** / **【フォルダ選択】** から既存のキャッシュルート（例：`D:\acgpower\cache\gbf\https` や `~/Library/Application Support/ACGPower/cache/gbf`）を指定してください。単体版 Go エンジンへアタッチ済みの場合は、その設定を自動で引き継ぎます。

### Q4: Windows のインストーラー版とポータブル版でデータ保存先はどう違いますか？
- **NSIS インストーラー版**（`Uninstall*.exe` が存在する場合）：`%APPDATA%\gbf-accelerator-browser`。
- **ポータブル版**（`Uninstall*.exe` が無く `<exeDir>\data` が書き込み可能な場合）：`<exeDir>\data`。
- **設定移行**：「設定 -> データ管理」から設定一式を JSON エクスポート／インポートできます。

### Q5: macOS でアプリ内自動インストールではなく Release ページが開くのはなぜですか？
- macOS の Squirrel.Mac による上書き自動更新には、Apple Developer 証明書による署名と公証（Notarization）が必須であるためです。未署名ビルドでは安全のため確認後に GitHub Releases ページを案内します。

### Q6: Web 版（Mobage/DMM）と Steam 版の切り替えや Mobage ログイン不調の対処は？
- 「設定 -> ウィンドウ -> 既定のゲーム入口」で全体切替できるほか、「アカウント」タブで**アカウントごとに個別上書き**できます。
- セッションは `https://*.mobage.jp/*` の `USE_CHIPS` / `; Partitioned` 除去を標準適用しています。古い Cookie が残ってログインできない場合は、「アカウント」タブから対象プロファイルのセッション消去を実行してください。

### Q7: macOS でマウスジェスチャーや透過オーバーレイの挙動がおかしい場合は？
- `GestureManager` は `mousedown` 時のコンテキストメニューをボタン離脱まで遅延（`deferContextMenuIfTracking`）し、`native/mac_clip.mm` の `NSTrackingArea` でオーバーレイのカーソル移動／離脱判定を補助しています。

### Q8: 実験機能の「展開アニメーション無効化」は非介入ルールに反しませんか？
- デフォルトでは **OFF** です。ユーザーが明示的に有効化した場合にのみ、Electron 標準の `insertCSS(..., { cssOrigin: 'user' })` によって CSS のみを適用しており、DOM への `<style>` 挿入や JS 注入は行いません。

---

## 開発・テストと検証境界

### ビルド＆パッケージコマンド

**Windows PowerShell 5.1**：
```powershell
pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

pnpm dist:dir
pnpm dist:win
```

**macOS**：
```bash
pnpm typecheck && pnpm test && pnpm build

# Universal 2 (.dmg + .zip)
pnpm dist:mac

# Apple Silicon ローカル高速ビルド
pnpm exec electron-builder --mac --arm64 --dir
```

### 自動テストマトリクス (Test Matrix)

リポジトリには **25 個の Vitest テストファイル（計 157 テスト）** とビルド検証が組み込まれています：

| テスト項目 | 検証内容 | 状態 |
| :--- | :--- | :---: |
| `pnpm typecheck` | Main / Preload (`tsconfig.node.json`) と Vue レンダラー (`tsconfig.web.json`) の厳格型チェック | **PASS** |
| `certPinning.test.ts` (14) | GBF / Mobage MITM ドメイン判定、X.509 ローカル CA 検証、有効期限、および `ws.game.*` 委譲 (`-3`) | **PASS** |
| `gamePreload.test.ts` (2) | 起動期オブザーバーの自動切断とグローバル変数非公開境界 | **PASS** |
| `gameViewport.test.ts` (14) | ビューポート切り抜き計算、`gameView` 幅不変性、モーダル／外部ドメイン緩和 | **PASS** |
| `extensionHostBridge.test.ts` (4) | 無効 IPC チャネル破棄、`ENGINE_CONTROL_REQUEST` 検証、認証付きブリッジ | **PASS** |
| `tarouExtensionHost.test.ts` (14) | 展開済み Manifest 検証、Win/Mac 自動探索、`cleanStagedDirectorySafely` リンク安全解除 | **PASS** |
| `engineManager.test.ts` / `cacheDiscovery.test.ts` (14) | `attached` / `spawned` 起動引数、`-watch-stdin` フォールバック、OS 別キャッシュ探索 | **PASS** |
| `managedProxyManager.test.ts` (7) | Chromium プロキシ設定文字列解析と自己ループ除外 | **PASS** |
| `gestureManager.test.ts` / `gestures.test.ts` (11) | ジェスチャー方向判定と macOS 右クリック遅延メニュー制御 | **PASS** |
| `transparentOverlayWindow.test.ts` / `windowDockManager.test.ts` (12) | 透過オーバーレイのクリックスルー制御とマルチウィンドウ端吸着計算 | **PASS** |
| `bookmarks.test.ts` / `floatingBall.test.ts` (15) | 3 言語デフォルトブックマーク同期／保持と浮遊ボール状態サニタイズ | **PASS** |
| `appSettings.test.ts` / `profileManager.test.ts` / `dataManagement.test.ts` (20) | ボスキー、プロファイル分離、設定エクスポート／インポート／初期化、アトミック書き込み (`atomicFile.test.ts`) | **PASS** |
| `portableUserData.test.ts` / `updaterManager.test.ts` / `appMenu.test.ts` / `platform.test.ts` / `i18n.test.ts` (18) | Windows ポータブル分岐、節度ある更新管理、macOS 3 言語メニュー、起動時同期プラットフォーム判定 | **PASS** |
| `raidNoAnimCss.test.ts` / `tarouPanelStyle.test.ts` (8) | ユーザー CSS ルールおよび Tarou サイドパネルスタイル正規化 | **PASS** |
| Sandboxed Preload & ヘッドレス検証 | `out/preload/` に 6 つの単一バンドルのみ出力（`chunks/` 無し）；Windows `spawnSync` ヘッドレス探針終了コード `0` | **PASS** |

### 検証境界 (Verification Boundaries)

- **検証済み (Verified)**：
  - **Windows x64**：`typecheck`、`vitest`（25 ファイル / 157 ケース）、`electron-vite build`、`electron-builder --dir`、ヘッドレス Electron `sandbox: true` Preload 探針、および Windows 実機起動・ゲーム動作確認を完了。
  - **macOS (`feat/macos-compatibility` を `main` へ統合)**：Apple Silicon 実機にて `BaseWindow` + `mac_clip.mm` コンポジタクリッピング、透過オーバーレイのカーソル追従、Option ボスキー、3 言語ネイティブメニュー、右クリック遅延メニューを実装・検証。
- **環境依存の再確認項目 (Environment-Dependent)**：
  - 初回フレームの同期プラットフォーム判定（`7167378`）は Windows で全ビルド／単テスト／探針を通過済みです。macOS 実機側では `main` を pull 後にコールドスタート時の見た目をご確認いただくことを推奨します。
  - 未署名 macOS `.dmg` / `.zip` はご利用環境の Gatekeeper ポリシーに応じて隔離属性解除が必要です。

---

## ディレクトリ構成

```text
.
├── .github/workflows/   # Windows / macOS デュアルプラットフォーム Release ワークフロー
├── build/               # アプリアイコン (icon.ico / icon.icns / icon-mac.png / icon.png)
├── docs/images/         # 日/中/英スクリーンショット ＆ スポンサー QR 画像
├── native/              # macOS ネイティブクリッピング＆カーソル監視アドオン (mac_clip.mm)
├── resources/           # 同梱リソース (engine/ Go サイドカー, native/ .node アドオン)
├── scripts/             # sync-engine.mjs / build-mac-clip.mjs ビルド補助スクリプト
├── src/
│   ├── main/            # Electron メインプロセス（エンジン・CA 検証・ビュー管理・Tarou ホスト・更新）
│   ├── preload/         # サンドボックス化単一ファイル Preload スクリプト
│   ├── renderer/        # Vue 3.5 + Pinia + Tailwind CSS 4 シェル UI ＆ オーバーレイ画面
│   └── shared/          # 共通型定義、プラットフォーム判定、3 言語 i18n、ブックマーク＆ジェスチャー
└── tests/unit/          # Vitest ユニットテストスイート（25 ファイル / 157 ケース）
```

---

## クレジット＆免責事項

- コア加速エンジン：[Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- 本ツールはローカル静的キャッシュ、標準的なデスクトップブラウザシェル、および拡張機能ホスト互換レイヤーのみを提供するものであり、ゲームデータやスクリプト・メモリの改変および自動操作機能は含みません。Cygames 利用規約を遵守の上、外部拡張機能のご利用はご自身の責任にてご判断ください。

---

## スポンサー＆サポート

**GBF Accelerator Browser** が快適な騎空士ライフに役立ちましたら、WeChat Pay にて開発者へコーヒーをご馳走いただけると励みになります ☕：

<details>
  <summary>☕ <b>クリックして WeChat Pay QR コードを表示</b></summary>
  <br/>
  <div align="center">
    <img src="docs/images/wechat_sponsor.jpg" alt="WeChat Sponsor" width="240" />
    <p><i>いつもご支援ありがとうございます ~</i></p>
  </div>
</details>
