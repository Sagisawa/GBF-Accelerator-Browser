# GBF Accelerator Browser

<p align="center">
  <a href="README.md">简体中文</a> | <a href="README.en.md">English</a> | <b>日本語</b>
</p>

**Electron 45.5.0（Chromium 156）+ Vue 3.5** で構築された『グランブルーファンタジー（Granblue Fantasy）』向け専用デスクトップブラウザシェルです。Go 製の高速静的キャッシュ＆透過プロキシエンジン **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** を統合し、展開済み Tarou 拡張機能を非破壊 MV3 ホストとしてネイティブにマウントします。

[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Electron](https://img.shields.io/badge/Electron-45.5.0%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)

---

## 主な機能

- **Go 加速エンジンとのシームレスな連携（`attached` / `spawned` デュアルモード）**
  - 起動時に既存の `GBF-Accelerator`（デフォルト制御ポート `:8125`）が稼働しているか自動検出し、そのままアタッチして再利用します。未起動の場合は同梱のサイドカーを `-nogui -watch-stdin` で自動起動します（`auto_system_proxy` / `auto_start` / `clean_zombies` は無効化し、OS 全体への副作用を防ぎます）。
  - ゲーム用セッション（`persist:gbf-game*`）はローカル Go データプレーンへ直結し、上流プロキシ設定の自動追従やリアルタイム SSE ログ／テレメトリ表示（上限 `150` 件）を備えます。
- **ゲーム画面への完全非介入とセキュリティ境界**
  - **メインワールドへの注入ゼロ**：ゲームページへの `<style>` / `<script>` 注入、DOM やスタイルの書き換え、グローバル変数の公開は一切行いません。`gamePreload.ts` は `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` で動作します。
  - **自動化・合成入力ゼロ**：自動クリックや連打マクロ、合成入力イベントの送信は行わず、すべての操作はユーザー自身の物理入力によって行われます。
  - **ローカル CA ピニングと標準セッション**：`certVerifier.ts` は `127.0.0.1` から取得したローカル Go CA を用い、GBF / Mobage の MITM 対象ドメインのみ証明書検証を行います（非 MITM や `ws.game.*` WebSocket はシステム信頼ストアに委譲）。User-Agent は `Electron/...` 部分のみを取り除き、実際の Chromium バージョンをそのまま維持します。
- **ホストコンポジタによるビューポート切り抜き（Windows & macOS ネイティブ対応）**
  - Mobage 左バー（`64px`）や GBF 右側 `#submenu`、左右の余白をホスト側のビュークリッピングのみで非表示にします。ゲーム列幅を不変に保つことで `onresize` によるページ再読み込みを防ぎ、大きなモーダルや外部ログイン画面が開いた場合は自動的にクリッピングを緩和します。
  - **macOS ネイティブ補助アドオン（`native/mac_clip.mm`）**：`BaseWindow` + 透過穴あき `shellView` + AppKit / QuartzCore ユニバーサルバイナリ（`mac_clip.node`、Apple Silicon / Intel 両対応）に加え、`NSTrackingArea` によるカーソル追従転送で、透過オーバーレイやサイドバーを正確に描画・透過させます。
- **非破壊 MV3 Tarou 拡張機能ホスト**
  - 展開済みの Tarou ディレクトリを自動検出（または手動選択 / `TAROU_EXTENSION_DIR` 指定）し、Windows のジャンクションまたは macOS のシンボリックリンクで `assets/` を参照することで、元の拡張フォルダを一切変更せずにマウントします。
  - `127.0.0.1:0` ＋ 24 バイトのランダムトークンで保護されたローカル WebSocket 経由で、右サイドパネル、独立戦闘ウィンドウ（`WindowPanel`）、効果音ミュート、コンテキストメニュー、デスクトップ通知オーバーレイに対応します。
- **快適なプレイを支援するデスクトップ機能**
  - **フローティングブックマーク**：日中英 3 言語に対応した 15 個の初期ブックマーク（言語切替時に未編集プリセットを自動翻訳）、ゲーム画面上部のホバーバー、ショートカットキー、JSON インポート／エクスポートに対応。
  - **リキッドガラス・フローティングボール**：ゲーム画面上に複数のクイックナビゲーションボタンを自由配置可能。
  - **マウスジェスチャー**：右ドラッグによるジェスチャー操作に対応（macOS では右クリック押下時のメニューを離すまで遅延し、ジェスチャーと競合しません）。
  - **マルチアカウント＆コンパニオンウィンドウ（2窓）**：アカウント別の独立セッションと、メインウィンドウ左右への自動スナップ／ドッキングに対応。
  - **ボスキー・ズーム・データ管理**：ワンキーでの画面非表示＆ミュート（macOS 全画面時は `app.hide()` / `app.show()`）、`50%–200%` ズーム、最前面固定、設定の一括バックアップ／復元、初期化に対応。

---

## アーキテクチャ概要

```mermaid
flowchart LR
    subgraph Shell ["Electron メインプロセス & シェル UI"]
        Main["メインプロセス (EngineManager / WindowManager / TarouHost)"]
        ShellUI["Vue 3 シェル UI (shellPreload)"]
        GameView["ゲーム WebContentsView (gamePreload · sandbox)"]
        Overlays["透過オーバーレイ (ブックマーク / ボール / ジェスチャー / 通知)"]
    end

    subgraph Engine ["Go 加速サイドカー (GBF-Accelerator)"]
        DataPlane["データプレーン (デフォルト :8124 · RAM/Disk キャッシュ + 透過転送)"]
        CtrlPlane["制御プレーン (デフォルト :8125 · 状態 / SSE ログ / CA)"]
    end

    GameView -->|"HTTP/HTTPS + ローカル CA ピニング"| DataPlane
    Main -->|"起動管理 / 状態 / 設定"| CtrlPlane
    ShellUI <-->|"IPC"| Main
    Main <-->|"127.0.0.1:0 + 24B Token"| Tarou["展開済み Tarou MV3 拡張機能"]
```

---

## ダウンロードと使い方

[GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) からビルド済みパッケージを入手できます：

- **Windows（`x64`）**
  - **インストーラー版（`Setup.exe`）**：標準の NSIS インストーラー。アプリ内通知からユーザー確認後に自動更新を実行できます。
  - **ポータブル版（`.zip`）**：解凍してすぐ起動できます。実行ファイルと同じフォルダに `Uninstall*.exe` がなく `<exeDir>\data` が書き込み可能な場合、設定やキャッシュを自動的に `<exeDir>\data` に保存します。
- **macOS（`Universal 2`：Apple Silicon `arm64` / Intel `x86_64` 両対応）**
  - `.dmg` および `.zip` を配布しています。
  - **未公証ビルドに関する注意**：現在 Apple Developer による公証（Notarization）は行っていません。初回起動時に Gatekeeper でブロックされた場合は、「システム設定 -> プライバシーとセキュリティ」から許可するか、ターミナルで以下を実行してください：
    ```bash
    xattr -cr "/Applications/GBF Accelerator Browser.app"
    ```

> 💡 初回起動時のオンボーディングウィザードで、**ゲーム入口（Web版 / Steam版）**、**キャッシュフォルダ**、**上流プロキシ設定**、**Tarou 拡張機能ディレクトリ**を順番に設定できます。

---

## 開発とビルド

### 動作要件

- **Node.js** `22+` および **pnpm**
- **macOS**：Xcode Command Line Tools（`native/mac_clip.mm` のコンパイルに `clang++` が必要です）

### コマンド一覧

```bash
# 1. 依存関係のインストール
pnpm install --frozen-lockfile

# 2. Go 加速エンジンバイナリを resources/engine/ へ同期
#    ../go-Accelerator/bin を優先し、無い場合は Sagisawa/GBF-Accelerator Release から自動取得
pnpm engine:sync
# GitHub Release から強制取得する場合：
pnpm engine:sync:release

# 3. 開発モード起動（macOS では mac_clip.node を自動で差分ビルドします）
pnpm dev

# 4. 型チェック・ユニットテスト・本番ビルド
pnpm typecheck
pnpm test
pnpm build

# 5. パッケージ生成
pnpm dist:dir   # 展開済みディレクトリ出力（ローカル検証用）
pnpm dist:win   # Windows x64 (NSIS + zip)
pnpm dist:mac   # macOS Universal 2 (dmg + zip)
```

> Apple Silicon Mac でローカル検証用に素早く `.app` をビルドしたい場合は、`pnpm exec electron-builder --mac --arm64 --dir` を使用できます。

---

## ディレクトリ構成

```text
.
├── .github/workflows/   # Windows / macOS デュアルプラットフォーム Release ワークフロー
├── build/               # アプリアイコン (icon.ico / icon.icns / icon-mac.png / icon.png)
├── native/              # macOS ネイティブクリッピング＆カーソル監視アドオン (mac_clip.mm)
├── resources/           # 同梱リソース (engine/ Go バイナリ, native/ .node アドオン)
├── scripts/             # sync-engine.mjs / build-mac-clip.mjs ビルド補助スクリプト
├── src/
│   ├── main/            # Electron メインプロセス（エンジン管理、セッション保護、ビュー管理、Tarou ホスト、更新管理）
│   ├── preload/         # サンドボックス化 Preload スクリプト（単一ファイル構成）
│   ├── renderer/        # Vue 3.5 + Pinia + Tailwind CSS 4 シェル UI ＆ オーバーレイ画面
│   └── shared/          # 共通型定義、日/中/英 i18n 辞書、ブックマーク・ジェスチャーロジック
└── tests/unit/          # Vitest ユニットテスト
```

---

## クレジット＆免責事項

- コア加速エンジン：[Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- 本ツールはローカル静的キャッシュ、標準的なブラウザビューポートシェル、および拡張機能ホスト互換レイヤーのみを提供するものであり、ゲームの挙動改変や自動操作機能は含みません。外部拡張機能の利用にあたっては、ご自身の責任においてご判断ください。
