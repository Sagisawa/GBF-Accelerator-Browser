# <img src="build/icon.png" alt="GBF Accelerator Browser" width="48" height="48" align="absmiddle" /> GBF Accelerator Browser

<p align="center">
  <a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | <b>日本語</b>
</p>

**Electron 45.8.2（Chromium 156）+ Vue 3.5** で構築された『グランブルーファンタジー（Granblue Fantasy）』向け専用デスクトップブラウザシェルです。Go 製の高速静的キャッシュ＆透過プロキシエンジン **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** を統合し、展開済み Tarou 拡張機能を非破壊 MV3 ホストとしてネイティブにマウントします（既定オフの実験機能として、カスタム展開済み MV3 拡張機能およびローカル `.user.js` ユーザースクリプトホストにも対応）。

[![Release](https://img.shields.io/github/v/release/Sagisawa/GBF-Accelerator-Browser?color=blue&logo=github)](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases)
[![Electron](https://img.shields.io/badge/Electron-45.8.2%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-☕-ea4aaa.svg)](#スポンサーサポート)

対象範囲：**`main` ブランチは「ブラウザシェル + Go 加速エンジン連携 + MV3 拡張ホスト + ネイティブビュー切り抜き・補助ツール」のみ**を担当します。ゲームクライアントのロジック改変は行わず、既定でゲーム画面メインワールドへのスクリプト／スタイル注入を行わず、自動操作機能も一切提供しません。

> 📥 **ビルド済みパッケージのダウンロード**：[GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) から入手できます：
> - **Windows (`x64`)**：**NSIS インストーラー（`Setup.exe`）** および **ポータブル版（`.zip`）** を提供（Go 加速コア同梱、いずれもユーザー確認型のアプリ内アップデートに対応）。
> - **macOS (`Universal 2`)**：**`.dmg`** を提供（Apple Silicon / Intel Mac 両対応のネイティブバイナリ、アプリ内ストリーミングダウンロード＆SHA-256 検証に対応）。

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

本プロジェクトは、**ホストシェル（Main / Vue UI）とゲームサンドボックス（`WebContentsView`）を厳格に物理分離**したマルチプロセス構成を採用しており、プロキシ連携・拡張機能ブリッジ・デュアルモード機能パネル・補助オーバーレイをすべてホスト側または別ウィンドウ層で完結させることで、既定でゲーム画面メインワールドへの非介入を徹底しています。

### コアデータフロー図

```mermaid
flowchart TD
    User["ユーザーの物理入力 (マウス / キーボード)"]
    Shell["Vue 3.5 シェル UI (shellPreload · sandbox)<br/>メイン窓 + 独立/内蔵デュアル機能パネル"]
    Main["Electron メインプロセス<br/>(EngineManager / WindowManager / ProfileManager)"]
    GameView["ゲーム WebContentsView<br/>(persist:gbf-game* · gamePreload · sandbox)"]
    ExtPanel["Tarou / カスタム拡張ビュー<br/>(SidePanel / WindowPanel / Popup)"]
    Overlays["透過オーバーレイ＆補助ウィンドウ群<br/>(ブックマーク / 浮遊ボール / ジェスチャー / 通知 / トースト / 更新 / 診断)"]

    subgraph Bridge ["ローカル認証ブリッジ (127.0.0.1:0 · 24B ランダムトークン)"]
        ExtHost["ExtensionRegistry + ExtensionHostBridge<br/>TarouHost · CustomExtensionHost(任意) · UserscriptHost(任意)"]
    end

    subgraph GoSidecar ["Go 加速サイドカー (GBF-Accelerator)"]
        DataPlane["データプレーン (既定 :8124)<br/>RAM SLRU + SSD キャッシュ + HTTP/2 多重化 + 透過転送"]
        CtrlPlane["コントロールプレーン (既定 :8125)<br/>REST API / SSE リアルタイムログ / /api/cert/status"]
    end

    User -->|"物理ハードウェア入力"| GameView
    Shell <-->|"IPC (ゲーム DOM へ一切非接触)"| Main
    Main -->|"読み取り専用 CDP 1.3 Network.enable (上限付き)"| GameView
    Main <-->|"境界同期 / マウス透過転送"| Overlays
    GameView -->|"HTTP/HTTPS + ローカル CA ピニング (MITM ドメイン)<br/>ws.game.* はシステム信頼チェーン (-3)"| DataPlane
    Main -->|"attached 再利用 / spawned (-nogui -watch-stdin)"| CtrlPlane
    Main <-->|"認証済み WS"| ExtHost
    ExtHost <-->|"chrome.* API 互換シム＆権限ゲート"| ExtPanel
```

<details>
<summary>ASCII 構成図を表示（グラフ描画が利用できない環境向け）</summary>

```text
======================================================================
1. ホストシェル＆コンポジター層 (Host Shell & Compositor)
   ├─ Windows: BrowserWindow (titleBarStyle: hidden + 自前ツールバー窓ボタン、没入モードで完全に非表示)
   │           + 親コンテナ View (gameClipView) によるオフセット切り抜き
   ├─ macOS:   BaseWindow (hidden + trafficLightPosition、没入モードで信号機ボタンを自動非表示)
   │           + 透過くり抜き shellView + native/mac_clip.mm (CALayer マスク＆hitTest 透過)
   ├─ デュアル機能パネル: detached (独立ドッキング可能 ToolPanelWindow) / inline (右側内蔵ペイン)
   │                    ToolPanelWorkspace.vue / extensionSidePanelView.ts を共有、ゲーム幅ドリフトゼロ
   └─ オーバーレイ＆補助窓: BookmarkOverlay / FloatingBallOverlay / GestureOverlay / TopToastOverlay
                          ExtensionNotificationOverlay / TabOverflowMenuWindow / UpdateDialog / Diagnostics
======================================================================
2. ゲームサンドボックス層 (Game WebContentsView - 非介入ライン)
   ├─ contextIsolation: true, nodeIntegration: false, sandbox: true
   ├─ gamePreload.ts: 単一ファイル出力（chunks 禁止）、contextBridge によるグローバル公開を厳禁
   ├─ 起動時のみ #mobage-game-container と #submenu を監視（検出またはタイムアウトで即 disconnect）
   ├─ 既定で <style>/<script> 注入や style/class 改変、sendInputEvent 送信を一切禁止
   └─ 明示許可された境界:
      • 展開アニメーション無効化 (既定オフ) / GREE SP ルートスクロールバー非表示: insertCSS({ cssOrigin: 'user' }) のみ
      • 救援ID入力欄クリック自動貼り付け (既定オン・切替可): #quest/assist_entry_id での物理クリック後に標準 paste() 実行
      • ローカルユーザースクリプト (.user.js) ＆ カスタム展開済み拡張: 既定オフ、リスク確認とホスト権限ゲートが必須
======================================================================
3. セッション＆証明書検証層 (GameSessionController & certVerifier)
   ├─ 独立 Partition: persist:gbf-game（マルチアカウント時は persist:gbf-game-<id>）
   ├─ プロキシ直結: fixed_servers -> 127.0.0.1:<proxyPort>、bypass: 127.0.0.1;localhost;<local>
   ├─ CA ピニング: 起動時に :8125/api/cert/status と :8124/ca.crt の SHA-256 指紋を照合
   │              isGBFMitmDomain のみローカル CA を検証（非 MITM と ws.game.* は -3 でシステム検証へ）
   ├─ UA 規範: デスクトップモードは Electron/... のみ除去し実 Chromium バージョンを保持；
   │          GREE モバイル指定パーティションのみ実 Chromium バージョン保持の標準 Android Mobile UA を適用
   └─ 認証互換: https://*.mobage.jp/* のみ USE_CHIPS / ; Partitioned を除去（エンジン未接続時も動作）＆ FedCM 無効化
======================================================================
4. Go サイドカー＆MV3 拡張ホスト層
   ├─ EngineManager: シェルを即時表示し非同期で :8125 を検出；稼働中なら attached、未起動なら -nogui -watch-stdin で起動
   │                 clean_zombies=false, auto_system_proxy=false, auto_start=false を強制
   └─ ExtensionHost: 127.0.0.1:0 + 24B ランダムトークン認証；ExtensionRegistry で Tarou とカスタム拡張を分離管理
                     クリーンアップ前に cleanStagedDirectorySafely() でリンク解除し元フォルダを保護
======================================================================
```
</details>

### セキュリティと非介入の保証

| 項目 | 実装境界 |
| :--- | :--- |
| **メインワールド既定非改変** | 既定ではゲームページへの `<style>` / `<script>` 注入、DOM/属性の書き換え、グローバル変数の追加を一切行いません。`/ob/r`・`/rest/error/js`・Datadog RUM は 100% 透過します。「展開アニメーション無効化」や `GREE` モバイル SP 入口を有効化した場合のみ、Chromium 標準の `insertCSS(..., { cssOrigin: 'user' })` で純 CSS を適用します（DOM `<style>` ノードは挿入しません）。 |
| **自動化・合成入力の完全禁止** | `gameView` に対して `sendInputEvent`、CDP `Input.dispatch*`、スクリプトによる `.click()` 連打は一切行いません。内蔵の「救援IDクリック自動貼り付け」（既定オン、設定でオフ可）は `#quest/assist_entry_id` の空入力欄への物理クリック時のみ 8 桁 ID を検証し、Chromium 標準の `webContents.paste()` を実行します（「参戦」ボタンの自動クリックは厳禁）。 |
| **ビュー幅不変の原則** | Mobage 左バー（`64px`）・GBF `#submenu`・左右黒帯の非表示はすべてホストコンポジター切り抜きで実現します。サイドバー切替、`detached`/`inline` パネル切替、没入モード切替、境界ドラッグでも `gameView` の幅を変更せず（`GREE` モバイルモードは `320 * webZoomFactor` に固定）、GBF の `onresize` ページリロードを防ぎます。 |
| **実験機能の明示許可とゲート** | 「ローカルユーザースクリプト（`.user.js`）」と「カスタム展開済み拡張機能」はいずれも**既定オフ**で、メインプロセスがリスク確認時刻（`riskAcknowledgedAt`）を記録して初めて有効化されます（欠落時は fail closed）。ユーザースクリプトは GBF ゲームドメイン限定（認証・決済ドメイン除外）、カスタム拡張の `chrome.scripting` はホスト権限ゲート（`host_permissions` / `activeTab`）とパストラバーサル検証を通過した場合のみ実行されます。 |
| **ローカル CA ピニング** | `ignore-certificate-errors` は使用しません。GBF / Mobage の MITM 対象ドメインのみ `X509Certificate` による署名チェーン検証を行い、その他ドメインおよび WebSocket はシステム信頼チェーン（`-3`）へ委譲、不正証明書は即時拒否（`-2`）します。 |
| **Preload 単一ファイル制約** | 全 **11 本**の `src/preload/*.ts` はビルド時に `assertSingleFilePreloadsPlugin` により共有 `chunks/` および相対 `require` がゼロであることを強制検証し、Electron `sandbox: true` に準拠します。 |
| **設定の原子保存と破損隔離** | すべてのユーザー JSON 設定は `atomicFile.ts`（`writeJsonAtomicSync` / `readJsonFileWithQuarantine`）経由で読み書きされます。破損ファイルは `.corrupt-<タイムスタンプ>` へ退避した上で既定値へフォールバックし、退避に失敗した場合はセッション中の書き込みを凍結してデータ消失を防ぎます。 |
| **過剰な検知回避の自制** | `navigator.webdriver` や `plugins`、Canvas/WebGL/Audio フィンガープリントのフック、TLS/ヘッダー順序の改変や人工的な操作遅延は行わず、ネイティブ Chromium の自然な状態を維持します。 |

---

## 主な機能マトリクス

### ⚡ Go 加速エンジン デュアルモード連携＆プロキシ最適化
- **シームレス接続・高速初期表示・自動起動**：シェル UI を先に描画しつつエンジン探索と CA 事前検証を並列実行。スタンドアロン版 `GBF-Accelerator`（`:8125`）が稼働中なら `attached` モードでそのまま再利用し、終了時に誤停止しません。未起動時は同梱サイドカーを `-nogui -watch-stdin` で起動し、終了・更新前にプロセスロックを解放します。
- **システムプロキシ連動＆ローカルプロキシ速度比較**：`ManagedProxyManager` がシステムプロキシを自動解析（自己ループポート除外）して Go サイドカーの上流プロキシと同期。ローカルプロキシ候補カードからワンクリック切替や 3 サンプル並列レイテンシ計測（初回接続／再利用接続の内訳表示＆最速バッジ）を行えます。
- **リアルタイム統計＆キャッシュ管理**：RAM / ディスクヒット率、API P50 レイテンシ、接続再利用率、表示中パネル限定の有界 SSE ログ（`<= 150` 件）を表示。ACGPower キャッシュ自動検出（パス正規化・書き込み権限の多言語エラー案内）、macOS キャッシュ移行、RAM クリア、進捗表示付きキャッシュ修復・旧版スリム化に対応。

### 🧩 非破壊 MV3 拡張ホスト・カスタム拡張・ユーザースクリプト
- **Tarou MV3 拡張ホスト**：展開済み `Chrome-Extension-Tarou` を自動検出または手動選択（`TAROU_EXTENSION_DIR` 指定も可）。`manifest_version: 3` と `background.js` を検証して隔離ステージングを作成し、`assets/` は Windows Junction / macOS Symlink でマウント（失敗時はコピーへ自動フォールバック）。削除時は `cleanStagedDirectorySafely()` でリンク解除してから片付けるため元フォルダを一切変更しません。内蔵 SidePanel、独立ドッキング可能 `WindowPanel`、ツールバーショートカット、通知音独立ミュート、通知オーバーレイ（`ExtensionNotificationOverlay`）、Tarou からの GBF リンクをコンパニオン窓で開く機能を備えます。
- **実験的カスタム展開済み拡張機能（既定オフ）**：Tarou と分離された `ExtensionRegistry` / `ExtensionHostBridge` 上で、アカウントパーティションごとにローカル MV3 拡張を読み取り専用ステージングしてマウント。`chrome.sidePanel`、`chrome.windows`、`chrome.tabs`、`chrome.contextMenus`、`chrome.webNavigation`、`chrome.offscreen`、`chrome.runtime.onInstalled`、内容サイズ適応ポップアップ、アイコン付きツールバーメニュー、およびホスト権限ゲート付き `chrome.scripting`（`executeScript` / `insertCSS` / `removeCSS` / 動的スクリプト検証）に対応。
- **実験的ローカルユーザースクリプト（`.user.js`・既定オフ）**：ユーザー指定のローカル `.user.js` または確認済み HTTPS URL から読み取り専用 MV3 拡張を動的生成（サードパーティ製スクリプト本体は同梱せず、任意のコミュニティ例リンク入力のみ提供）。対象は GBF ゲームドメイン限定（認証・決済ページ除外）。キャッシュ済み `@require`、`GM_registerMenuCommand`（ツールバーメニュー統合）、`GM_addElement`、`FormData` 送信、既定オフのゲームドメイン向けクリップボード許可サブスイッチ、ツールバークイック切替に対応。

### 🖥️ Windows & macOS ネイティブ合成・デュアル機能パネル・マルチアカウント
- **デュアルモード機能パネル（`detached` / `inline`）**：既定では自由に移動・吸着できる独立 `ToolPanelWindow` として動作し、設定からワンクリックでメイン窓右側の内蔵ペイン（ドラッグ境界バー付き）へ切替可能。どちらも `ToolPanelWorkspace` を共有し、ゲーム幅を変動させません。
- **没入モード＆テーマ表現**：`Cmd/Ctrl+Shift+F` で没入モードを切替・永続化（画面上端ホバーでツールバー表示）。Windows は `titleBarOverlay` の代わりにツールバー自前ウィンドウボタンを採用し没入モード時のゲーム右上メニュー被りを解消、macOS は信号機ボタンを自動非表示にします。ライト／ダークの放射状トランジションやダーク時アプリアイコン／Dock／タスクバー同期も搭載。
- **Web / Steam / GREE の 3 入口＆マルチアカウント分離**：グローバルまたはアカウント個別に **Web（Mobage/DMM）**・**Steam**・**GREE モバイル SP** を選択可能（`GREE` は独立パーティションでモバイル UA と `320px` SP ビューポートを分離維持）。`persist:gbf-game-*` による完全なアカウント分離、**サブアカウント休止**（ログイン状態を保持したまま窓とビューを解放）、および**同一アカウント 2 窓（コンパニオンウィンドウ）**のエッジ吸着ドッキング＆テーマ同期に対応。
- **macOS ネイティブ最適化**：`BaseWindow` + 透過くり抜き `shellView` + ユニバーサルバイナリ `native/mac_clip.mm`（`arm64` + `x86_64`）による `CALayer` 切り抜き＆`hitTest` 透過、`NSTrackingArea` による非フォーカス浮遊窓のホバー転送、日/中/英ネイティブメニュー、`Option` ボスキー、トラックパッドの誤スワイプ戻る防止、バックグラウンド動作維持（App Nap 回避オプション）を実装。

### 🔖 デスクトップ補助ツール・ダウンロード管理・診断
- **フローティングブックマーク（`BookmarkOverlay`）**：日/中/英 15 件の既定ブックマーク（未編集の既定名は言語切替時に自動翻訳）、ゲーム上端ホバー展開、表示倍率連動＆タグサイズスライダー、キーボード＆マウスサイドボタンショートカット、同一ページ再クリック時の既定リロード、非フォーカス時維持オプション、JSON インポート／エクスポート。
- **リキッドガラス浮遊ボール（`FloatingBallOverlay`）**：ゲーム画面内に複数配置できる半透明ショートカット。クリックで移動、0.55 秒長押しで現在ページを保存、同一 URL クリック時リロード設定、色調・透明度調整に対応。
- **救援IDクリック自動貼り付け（既定オン・切替可）**：`#quest/assist_entry_id` の空入力欄を物理クリックすると、クリップボード内の単一 8 桁 ID を検証し Chromium 標準 `paste()` で入力します（DOM 非改変・自動参戦なし）。
- **マウスジェスチャー（`GestureOverlay`）**：右ドラッグ方向認識による操作・URL ジャンプ。macOS では `deferContextMenuIfTracking` により右クリックメニューとの競合を回避。
- **ダウンロード進捗・ショートカット・データ管理**：トップツールバーと独立パネルの双方にダウンロード進捗ピルを表示（狭い幅では「その他」メニューへ収束し、OS タスクバー進捗とも同期）。起動ページ設定（Top / マイページ / 任意 GBF URL）、Windows 標準 `F5` リロード、バックグラウンド実行維持オプション、ボスキーによる一括非表示＆ミュート、`50%–200%` ズーム、最前面固定、設定一括バックアップ／復元に対応。
- **内蔵診断ウィンドウ（Debug モード・既定オフ）**：オンにすると匿名化済みの起動タイミング、エンジン／セッションイベント、プロセス別 CPU・メモリ・アイドルウェイクアップ統計を記録し、単一 JSON として出力できます。

### 🔄 控えめな全プラットフォームアプリ内更新＆ポータブル分離
- **ユーザー主導のアップデート**：`autoDownload` と `autoInstallOnAppQuit` を厳格に無効化し、ライト／ダーク対応の専用更新ダイアログ（「今すぐ更新」「後で」「このバージョンをスキップ」および直リンク折りたたみ付き）から更新できます：
  - **Windows インストーラー版（NSIS）**：アプリ内でダウンロード後、Go サイドカーのロックを解放してインストーラーを起動。
  - **Windows ポータブル版（`.zip`）**：アプリ内ストリーミングダウンロード＆SHA-256 検証後、独立した PowerShell スワッパーで `<exeDir>\data` を保持したまま上書き更新。
  - **macOS（`.dmg`）**：アプリ内ストリーミングダウンロード＆SHA-256 検証後、`.dmg` を自動で開き「アプリケーション」へのドラッグ上書きを案内。
- **Windows ポータブル自動分離**：Windows パッケージ実行時に同階層の `Uninstall*.exe` が無く `<exeDir>\data` が書き込み可能な場合のみ、`userData` / `sessionData` を `<exeDir>\data` へ自動リダイレクトします。

---

## クイックスタート

### 方法 1：ビルド済みリリースを使う（推奨）

#### Windows (`x64`)
1. [Releases ページ](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) からダウンロード：
   - **インストーラー版**：`GBF-Accelerator-Browser-Setup-<version>.exe`（ユーザー確認型アプリ内更新に対応）。
   - **ポータブル版**：`GBF-Accelerator-Browser-<version>-win.zip`（展開して即起動、設定とキャッシュは同階層の `data/` に保存され、`data/` を維持したアプリ内更新にも対応）。
2. 初回起動ウィザードで **ゲーム入口**、**静的キャッシュフォルダ**、**上流プロキシ（ローカルプロキシ自動検出付き）**、**展開済み Tarou フォルダ** を設定します。

#### macOS (`Universal 2`: Apple Silicon & Intel)
1. [Releases ページ](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) から `GBF-Accelerator-Browser-<version>-universal.dmg` をダウンロード。
2. `.dmg` を開き、`GBF Accelerator Browser.app` を「アプリケーション」フォルダへドラッグ。
3. **未公証ビルドの注意**：Apple Developer による公証を行っていないため、初回起動時に Gatekeeper でブロックされた場合は「システム設定 -> プライバシーとセキュリティ」で許可するか、ターミナルで次を実行してください：
   ```bash
   xattr -cr "/Applications/GBF Accelerator Browser.app"
   ```

---

### 方法 2：ソースコードから起動・ビルド

#### 必要環境
- **Node.js** `22+` および **pnpm** `10+`
- **macOS の追加要件**：Xcode Command Line Tools（`native/mac_clip.mm` の自動ビルドに必要な `clang++`）

#### クローン・エンジン同期・起動
```bash
# 1. リポジトリ取得と依存パッケージのインストール
git clone https://github.com/Sagisawa/GBF-Accelerator-Browser.git
cd GBF-Accelerator-Browser
pnpm install --frozen-lockfile

# 2. Go 加速エンジンバイナリを resources/engine/ に同期
#    ローカル隣接の ../go-Accelerator/bin を優先探索し、無ければ engine-ref.txt / GitHub Release から取得
pnpm engine:sync
# GitHub Release から強制取得する場合：
pnpm engine:sync:release

# 3. 開発モードで起動（macOS では resources/native/mac_clip.node を自動ビルド）
pnpm dev
```

#### 主な環境変数
- `GBF_ACCELERATOR_BIN`：ローカルの `GBF_Accelerator`（または `Chrome`）実行ファイルパスを明示指定。
- `TAROU_EXTENSION_DIR`：展開済み Tarou 拡張フォルダのパスを明示指定。
- `GBF_UPDATE_FEED_URL`：ローカルの静的更新フィードを使ったアップデート検証用 URL。

---

## よくある質問とトラブルシューティング (FAQ)

### Q1: Tarou 拡張が読み込めない／`.zip` や `.crx` を選ぶと失敗します
- **原因**：MV3 拡張ホストは展開済みの `manifest.json`（`manifest_version: 3` 必須）と `background.js` を直接参照します。
- **対処**：Tarou 拡張を通常フォルダに展開し、直下に `manifest.json` と `background.js` がある状態でウィザードまたは「太郎 -> フォルダ管理」から選択してください。Windows は各ドライブ直下の `Chrome-Extension-Tarou`、macOS は `~/Chrome-Extension-Tarou`・`~/Downloads/Chrome-Extension-Tarou`・`~/Documents/Chrome-Extension-Tarou` を自動探索します。

### Q2: 単体版 `GBF-Accelerator` をすでに起動していますが、ポート競合しませんか？
- **競合しません**。起動時に `EngineManager` が `127.0.0.1:8125` を検知すると自動的に **`attached` モード**へ切り替わり、稼働中のプロキシ／コントロールポートをそのまま再利用します。本ブラウザ終了時に単体版エンジンを停止することもありません。

### Q3: ACGPower や旧バージョンで蓄積した数十 GB のキャッシュを引き継げますか？
- 初回ウィザードまたは「加速」タブの **【自動検出】**／**【フォルダ選択】** から既存キャッシュ（Windows: `D:\acgpower\cache\gbf\https` や `Program Files` 配下、macOS: `~/Library/Application Support/ACGPower/cache/gbf` 等）を指定してください。パスの正規化と書き込み権限確認を自動で行います。単体版エンジンへアタッチしている場合はその設定をそのまま継承します。

### Q4: Windows インストーラー版とポータブル版で設定データの保存先はどこですか？
- **インストーラー版**（同階層に `Uninstall*.exe` が存在）：`%APPDATA%\gbf-accelerator-browser`
- **ポータブル版**（Windows パッケージ実行・`Uninstall*.exe` 無し・`<exeDir>\data` 書込可）：`<exeDir>\data`
- **移行方法**：「設定 -> データ管理」から設定一式（ブックマーク・浮遊ボール・ジェスチャー・アカウント情報・パネルレイアウト・一般設定）を JSON でエクスポート／インポートできます。

### Q5: Windows ポータブル版や macOS でもアプリ内アップデートに対応していますか？
- **はい、いずれもユーザー確認型のアプリ内ストリーミングダウンロード＆SHA-256 検証に対応しています**：
  - **Windows ポータブル版**：検証後、独立した PowerShell スクリプトにより `data/` を保持したまま実行ファイルを上書き更新します。
  - **macOS**：未署名オープンソースビルドのため Squirrel.Mac によるサイレント置換は行いませんが、アプリ内で `.dmg` を検証付きダウンロードした後に自動で開き、ドラッグ上書きできます（ダイアログ内に GitHub Releases の直リンクも併設）。

### Q6: Web 版（Mobage / DMM）・Steam 版・GREE モバイル版の切替やログイン不具合の対処は？
- 「設定」で全体の既定入口を切り替えられるほか、「アカウント」タブで**アカウントごとに個別指定**できます（`GREE` は独立パーティションでモバイル UA と `320px` 画面幅を分離維持するため他アカウントへ影響しません）。
- `https://*.mobage.jp/*` の `USE_CHIPS` / `; Partitioned` 除去（Go エンジン未接続時も有効）および FedCM 無効化を内蔵しています。古い Cookie が原因で認証が通らない場合は「アカウント」タブから対象プロファイルのセッションをクリアして再ログインしてください。開発者向け回帰チェックは [docs/login-regression.md](docs/login-regression.md) を参照してください。

### Q7: macOS でマウスジェスチャー時に右クリックメニューが出る／浮遊窓のホバーが解除されない場合は？
- `GestureManager` の `deferContextMenuIfTracking` により右ボタン押下中はメニュー表示を保留し、ドラッグでジェスチャーが成立した場合はメニューを抑止します。また `native/mac_clip.mm` の `NSTrackingArea` が非フォーカス浮遊窓へマウス出入りイベントを転送します。

### Q8: 実験スイッチ（アニメーション無効化・ローカルユーザースクリプト・カスタム拡張）や救援ID貼り付けは非介入原則に反しませんか？
- **展開アニメーション無効化**（既定オフ）：有効時のみ Chromium 標準 `webContents.insertCSS(..., { cssOrigin: 'user' })` で純 CSS を適用し、DOM `<style>` ノード挿入や JS 注入は行いません。
- **ローカルユーザースクリプト（`.user.js`）＆カスタム展開済み拡張**（いずれも既定オフ）：リスク確認後にのみ有効化され、ホストのスコープ／権限ゲート管理下で標準 MV3 拡張としてアカウント別に読み取り専用マウントされます（`gamePreload.ts` は変更せず、オフで即時アンロード）。
- **救援IDクリック自動貼り付け**（既定オン・設定でオフ可）：`#quest/assist_entry_id` の空入力欄を物理クリックしたときのみ 8 桁 ID を検証して標準 `webContents.paste()` を実行します（DOM 非改変・合成入力ゼロ・自動参戦なし）。

### Q9: 拡張はマウントできたのに、ドロップ集計やリザルト通知が動きません
- **原因**：これらの機能は `chrome.webRequest`（ネットワークリクエスト監視）に依存しています。Electron ホストはこの API を提供しないため、拡張はエラーを出さずに読み込まれ、依存機能だけが実行時に静かに停止します。
- **見分け方**：「Tarou → ディレクトリ管理」または設定画面のカスタム拡張一覧に「一部の機能は利用できません」と表示されていれば、そのバージョンが本ホスト非対応の API に依存しています。
- **対処**：この API に依存しないバージョンへ更新してください（Tarou は 4.0.x が必要。3.x のドロップ集計とリザルト通知は `chrome.webRequest` 前提で動作しません）。判定は manifest の権限宣言のみを見るため、Tarou 以外の拡張にも同じ基準が適用されます。

### Q10: Mobage で Google アカウントログイン時に「このブラウザまたはアプリは安全でない可能性があります」やセキュリティキー要求が出てログインできません
- **原因**：Google 側で Electron などの組み込みブラウザからの直接ログインが制限されているほか、Windows 環境では WebAuthn（パスキー／セキュリティキー）の互換問題により、メールアドレス入力画面でセキュリティキー確認が強制表示されたりログインがブロックされたりする場合があります。
- **対処**：Mobage アカウントにメールアドレスと専用のログインパスワードを設定し、メール＋パスワードでログインしてください（Google のパスワードには影響しません）：
  1. 通常の Chrome（表示が崩れる場合は `F12` でモバイル表示に切替）またはスマートフォンのブラウザから Google アカウントで Mobage にログインし、`https://connect.mobage.jp/account_setting` を開きます。
  2. メールアドレスを登録し、Mobage 専用のログインパスワードを設定します（すでにメールアドレスが登録済みの場合は、パスワードの設定／再設定のみで構いません）。
  3. 本ブラウザに戻り、Mobage ログイン画面で設定したメールアドレスとパスワードを使ってログインしてください。

---

## 開発・テスト・検証境界

### 検証およびビルドコマンド

**Windows PowerShell 5.1**：
```powershell
pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 永続化関連の変更時はカバレッジ閾値 (>= 70%) も確認
pnpm test:coverage

pnpm dist:dir
pnpm dist:win
```

**macOS**：
```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build

# Universal 2 (.dmg) パッケージ作成
pnpm dist:mac

# Apple Silicon 向けローカル高速ビルド
pnpm exec electron-builder --mac --arm64 --dir
```

### 自動テストマトリクス

本リポジトリには **Vitest フルスタック・ユニットテストスイート（`src/shared`・`src/main`・Vue レンダラーコンポーネント＆Store を網羅）**、ESLint / `tsc` / `vue-tsc` 静的検査、`70%` カバレッジ基準、ビルド時 Preload 単一ファイルガード、およびヘッドレス Electron E2E スモークスイート（ネイティブアドオン ABI 検証含む）が含まれます：

| 検証領域 | カバー範囲 | 状態 |
| :--- | :--- | :---: |
| 静的検査 (`pnpm lint` & `pnpm typecheck`) | ESLint + メイン/Preload (`tsconfig.node.json`) + Vue レンダラー (`tsconfig.web.json`) | **PASS** |
| セッション・証明書・認証セキュリティ | ローカル CA ピニング (`certPinning`)、Mobage CHIPS 洗浄＆ベースライン (`gameSession*`)、GREE 認証準備、IPC 認可 (`ipcAuth`)、サンドボックス `gamePreload` | **PASS** |
| ビューポート・コンポジター・マルチウィンドウ | 切り抜き境界＆幅不変 (`gameViewport`)、デュアルパネル＆レイアウト (`windowManagerLayout` / `toolPanelWindow`)、コンパニオン入口切替、吸着 (`windowDockManager`)、`mac_clip`、モバイルスクロールバー CSS | **PASS** |
| Go エンジン・キャッシュ・プロキシ連動 | `attached`/`spawned` 制御 (`engineManager`)、ACGPower キャッシュ検出＆検証 (`cacheDiscovery`)、システムプロキシ＆ループ除外 (`managedProxyManager`)、有界 SSE ログ | **PASS** |
| MV3 拡張ホスト＆ユーザースクリプト | `ExtensionRegistry` / `ExtensionHostBridge` 分離、Tarou ホスト、カスタム拡張ホスト＆ゲート付き `chrome.scripting`、ローカルユーザースクリプト (`userscriptHost`) | **PASS** |
| 補助ツール・ダウンロード・テーマアイコン | ブックマーク、浮遊ボール、マウスジェスチャー、透過オーバーレイ、トップトースト、救援IDクリック貼り付け、ダウンロード管理、ダークアイコン＆テーマ遷移 | **PASS** |
| アップデータ・原子保存・診断 | NSIS / Windows ポータブル / macOS 更新 (`updaterManager` / `portableUpdater`)、ポータブル分離、原子書き込み＆破損隔離 (`atomicFile` / `storageQuarantine`)、データバックアップ、診断 | **PASS** |
| レンダラーコンポーネント＆Store (`tests/unit/renderer/`) | `TopToolbar`、`TopAddressBar`、`TopBookmarkBar`、`CompanionTitlebarApp`、`ToolPanelWorkspace`、`AppInlinePanel`、`BookmarksTab`、`AccountsTab`、`AcceleratorTab`、`ProxyStrategyCard`、`EngineLogsCard`、`UserscriptsCard`、`CustomExtensionsCard`、`ExtensionNotificationsCard`、`UpdateCard`、`WindowBehaviorCard`、`SettingsCenterTab`、`OnboardingOverlay`、`TarouHostPanel`、`shellStore`、`engineActions` 等を網羅 | **PASS** |
| Sandboxed Preload ガード | `electron.vite.config.mts` がビルド時に `out/preload/` 全 **11 本**の共有 `chunks/` ゼロを強制検証 | **PASS** |
| ヘッドレス Electron E2E スモーク (`pnpm test:e2e`) | 実 Chromium でのビューポート不変 (`resizeCount === 0`)、狭幅ツールバー非重複、共有オーバーレイ、カスタム拡張 fail-closed、およびネイティブ `.node` ABI スモーク | **PASS** |

### 検証境界

- **自動検証済み (`Automated Verified`)**：
  - CI およびリリースワークフローにて `pnpm lint`・`pnpm typecheck`・`pnpm test:coverage`（`70%` 下限）・`pnpm build`・`out/preload/` 11 本の単一ファイル生成・`pnpm test:e2e` を自動実行します。
- **環境依存・手動確認が必要 (`Environment-Dependent / Manual`)**：
  - **実機ログイン回帰**：単体テストでは実 Chromium と Mobage / GREE 認証挙動を代替できないため、Electron 更新や認証・Cookie・プロキシ・GREE 変更時は [docs/login-regression.md](docs/login-regression.md) に従い手動確認を実施してください。
  - **未署名 macOS `.dmg`**：初回起動時の挙動は各 macOS 環境の Gatekeeper 設定に依存します。

---

## ディレクトリ構成

```text
.
├── .github/workflows/       # Windows / macOS デュアルプラットフォーム CI & Release ワークフロー
├── build/                   # アプリアイコン (icon.ico / icon.icns / icon-mac*.png / icon.png)
├── docs/
│   ├── images/              # 日/中/英 画面スクリーンショットおよびスポンサー画像
│   └── login-regression.md  # Mobage / GREE 手動ログイン回帰チェックリスト
├── engine-ref.txt           # ピン留めされた上流 Go 加速エンジン参照バージョン
├── native/                  # ネイティブアドオン（macOS mac_clip.mm 切り抜き/吸着/ジェスチャー & Windows win_snap.cc スナップ/ドラッグ）
├── resources/               # 同梱リソース (engine/ Go サイドカー, native/ .node アドオン, ライト/ダークアイコン)
├── scripts/                 # sync-engine / build-mac-clip・win-snap / e2e-smoke / perf-baseline / e2e-soak スクリプト
├── src/
│   ├── main/                # Electron メインプロセス（エンジン、CA ピニング、ビュー、3 入口、MV3/スクリプトホスト、吸着、更新、診断、原子保存）
│   ├── preload/             # 11 本のサンドボックス Preload（ビルド時 chunks/ ゼロ保証）
│   ├── renderer/            # Vue 3.5 + Pinia + Tailwind CSS 4 シェル UI、デュアルパネル＆オーバーレイ
│   └── shared/              # 共通型、プラットフォーム判定、日/中/英 i18n、ブックマーク・ジェスチャー・拡張＆バックアップ定義
└── tests/unit/              # Vitest ユニットテスト（メイン・共有・renderer/ コンポーネント＆Store）
```

---

## クレジット・免責事項

- コア加速エンジン：[Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- Windows 版内蔵中国語フォント：Huawei [HarmonyOS Sans](https://developer.huawei.com/consumer/cn/design/resource/)（商用利用無料）、欧文・等幅フォント：Inter、JetBrains Mono
- 本ソフトウェアはローカル静的リソースキャッシュ、クリーンなブラウザコンテナ、および非破壊の拡張機能ホスト互換層のみを提供します。ゲームデータ・スクリプト・メモリの改変や自動操作機能は含みません。Cygames の利用規約を遵守し、サードパーティ製拡張機能・ユーザースクリプト・補助ツールの利用はご自身の責任で判断してください。

---

## ライセンス

- 本ライセンス更新以降（今後のリリースを含む）の **GBF Accelerator Browser** 本体は **GNU Affero General Public License v3.0 (AGPL-3.0)** のもとで公開されています（詳細は [LICENSE](LICENSE) を参照してください）。`v1.5.0` 以前の既リリース版には引き続き `MIT` ライセンスが適用され、同梱フォントの権利表記は [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) に従います。

---

## スポンサー・サポート

**GBF Accelerator Browser** が空の旅のお役に立てましたら、WeChat Pay で作者にコーヒーをご馳走いただけると励みになります ☕：

<details>
  <summary>☕ <b>WeChat Pay QR コードを表示</b></summary>
  <br/>
  <div align="center">
    <img src="docs/images/wechat_sponsor.jpg" alt="WeChat Sponsor" width="240" />
    <p><i>応援ありがとうございます ~</i></p>
  </div>
</details>
