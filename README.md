# Android Sensor BLE

Androidスマートフォンの内部センサーの値を **Bluetooth Low Energy (BLE)** でPCへ出力するアプリケーションです。

## 概要

このアプリケーションは、Androidデバイスに搭載されている以下のセンサーデータを収集し、 **BLEのNotification** 機能を使用してJSON形式でPCへリアルタイムに送信します。

- **加速度センサー** (m/s²) - X, Y, Z軸
- **ジャイロスコープ** (rad/s) - X, Y, Z軸
- **光センサー** (lux)
- **GPS** (位置情報)
- **磁気センサー** (μT) - X, Y, Z軸
- **近接センサー** (cm)
- **重力センサー** (m/s²) - X, Y, Z軸

データはBLE経由でリアルタイムにPCへ送信され、付属のPythonスクリプトを使用してCSVファイルに保存することができます。

## 主な機能

- **リアルタイムデータ表示**: アプリ画面上でセンサーの現在値を確認できます
- **柔軟なサンプリングレート**: 1Hz〜100Hzの範囲で7段階のサンプリングレートを選択可能
- **バックグラウンド動作**: フォアグラウンドサービスとして動作し、安定したデータ収集が可能
- **BLEペリフェラル**: GATTサービスを公開し、PC（セントラル）へのデータ送信を可能にします
- **JSON形式出力**: 標準的なJSON形式でデータを出力するため、様々な用途に活用可能

## 技術仕様

- **通信方式**: Bluetooth Low Energy (BLE)
- **GATTサービスUUID**: `0000180A-0000-1000-8000-00805F9B34FB` (Device Information Service - 例として使用)
- **キャラクタリスティックUUID**: `00002A57-0000-1000-8000-00805F9B34FB` (Sensor Location Characteristic - 例として使用)
- **開発言語**: Kotlin
- **最小SDKバージョン**: Android 8.0 (API Level 26)
- **ターゲットSDKバージョン**: Android 14 (API Level 34)

## インストール方法

### 必要な環境

- Android 8.0 (API Level 26) 以上
- Bluetooth Low Energy (BLE)に対応したPC (macOSを推奨)
- Android Debug Bridge (ADB)がインストールされたPC (APKインストール用)
- USBデバッグが有効になったAndroidデバイス

### インストール手順

1.  このプロジェクトをAndroid Studioでビルドし、APKファイルを生成します。
2.  Androidデバイスで「開発者向けオプション」と「USBデバッグ」を有効にします。
3.  デバイスをPCにUSBケーブルで接続します。
4.  以下のコマンドでAPKをインストールします:

    ```bash
    adb install -r app-release.apk # ビルドしたAPKファイル名に置き換えてください
    ```

## 使用方法

### アプリの操作

1.  アプリを起動し、位置情報およびBluetooth関連の権限を許可します。
2.  サンプリングレート（1Hz〜100Hz）を選択します。
3.  「開始」ボタンをタップしてデータ収集とBLEアドバタイズを開始します。
4.  画面上でセンサーの現在値がリアルタイムで更新されます。
5.  「停止」ボタンでデータ収集とBLEアドバタイズを停止します。

### PC側でのデータ受信 (macOS推奨)

付属の`receive_ble_sensor_data.py`スクリプトを使用して、PC側でデータを受信・保存できます。

1.  Python環境に`bleak`ライブラリをインストールします。

    ```bash
    pip install bleak
    ```

2.  スクリプトを実行します。

    ```bash
    # 通常版（appフォルダのAndroidアプリ用）
    python3 receive_ble_sensor_data.py

    # M5Stack対応版（app_for_m5のAndroidアプリ用）
    python3 receive_ble_sensor_data_m5.py
    ```

スクリプトは以下の処理を行います:
- BLEデバイスのスキャンと接続
- センサーデータ (JSON) のリアルタイム受信
- コンソールへのリアルタイム表示
- CSVファイルへの自動保存

**注意**: `receive_ble_sensor_data_m5.py`は分割送信されたデータの再構築に対応しています。

## データフォーマット

出力されるJSONデータの形式はUSB版と同じです。

```json
{
  "timestamp": 1678886400000,
  "accelerometer": {
    "x": 0.1,
    "y": 0.2,
    "z": 9.8
  },
  "gyroscope": {
    "x": 0.01,
    "y": -0.02,
    "z": 0.0
  },
  "light": {
    "lux": 150.0
  },
  "gps": {
    "latitude": 35.6895,
    "longitude": 139.6917,
    "altitude": 50.0,
    "accuracy": 10.0,
    "speed": 0.5
  },
  "magnetometer": {
    "x": 12.34,
    "y": -23.45,
    "z": 45.67
  },
  "proximity": {
    "distance": 5.0
  },
  "gravity": {
    "x": 0.12,
    "y": 0.34,
    "z": 9.78
  }
}
```

### センサー詳細

| センサー | 測定内容 | 単位 | 出力形式 |
|---------|---------|------|----------|
| 加速度センサー | 加速度 | m/s² | X, Y, Z軸 |
| ジャイロスコープ | 角速度 | rad/s | X, Y, Z軸 |
| 光センサー | 照度 | lux | 単一値 |
| GPS | 位置情報 | 度/m/m/s | 緯度、経度、高度、精度、速度 |
| 磁気センサー | 磁場強度 | μT | X, Y, Z軸 |
| 近接センサー | 距離 | cm | 単一値 |
| 重力センサー | 重力加速度 | m/s² | X, Y, Z軸 |

## Web可視化デモ

このプロジェクトには、7種類のWebUIサンプルが含まれています。

**[公開デモ一覧を開く](https://tomorrow56.github.io/Android_Sensor_BLE/)**

| サンプル | 用途 | 公開デモ（GitHub Pages） |
|---|---|---|
| WebUI | データ表示・CSVエクスポート | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI/) |
| WebUI_Cube | 3Dキューブによる姿勢表示 | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Cube/) |
| WebUI_Sonification | 波形表示・音響合成 | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Sonification/) |
| WebUI_KineticArt | センサー連動のジェネラティブアート | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_KineticArt/) |
| WebUI_DigitalTwin | 3Dスマートフォン・環境ダッシュボード | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_DigitalTwin/) |
| WebUI_Globe | BLE連動3D地球儀・国情報・天気 | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Globe/) |
| WebUI_BLE_Dashboard | カード形式の数値・GPS地図ダッシュボード | [開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_BLE_Dashboard/) |

PCへのインストールは不要です。BLE接続にはAndroid側のアプリが必要です。
ローカル実行の手順は下記を参照してください。

### WebUI - データ表示とCSVエクスポート

センサーデータをリアルタイムで表示し、CSVファイルとしてエクスポートできるシンプルなWebアプリケーションです。

- **場所**: `WebUI/`
- **機能**: データ表示、CSVエクスポート、接続統計
- **詳細**: [WebUI/README.md](WebUI/README.md)

### WebUI_Cube - 3D可視化デモ

IMUセンサーデータを3Dキューブで可視化するインタラクティブなWebアプリケーションです。

- **公開デモ**: https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Cube/
- **場所**: `WebUI_Cube/`
- **機能**: 3Dキューブのリアルタイム姿勢表示、インタラクティブな視点操作
- **技術**: Three.js、Web Bluetooth API
- **詳細**: [WebUI_Cube/README.md](WebUI_Cube/README.md)

### WebUI_Sonification - 波形表示と音響合成

センサーデータをCanvas 2Dの波形とWeb Audio APIの音で表現します。

- **場所**: `WebUI_Sonification/`
- **機能**: 4チャンネル波形、ベクトルレーダー、音響合成、デモモード
- **詳細**: [WebUI_Sonification/README.md](WebUI_Sonification/README.md)

### WebUI_KineticArt - ジェネラティブアート

加速度・ジャイロ・磁気・照度の値をWebGLシェーダーに反映します。

- **場所**: `WebUI_KineticArt/`
- **機能**: Flow Field、Reaction Diffusion、Lissajous Web、Magnetic Field
- **補助機能**: BLEデバイスなしのデモモード、`test.html`によるWebGL確認
- **詳細**: [WebUI_KineticArt/README.md](WebUI_KineticArt/README.md)

### WebUI_DigitalTwin - 3Dデジタルツイン

スマートフォンの姿勢と周囲の環境を3Dモデルに反映します。

- **場所**: `WebUI_DigitalTwin/`
- **機能**: 姿勢同期、照度連動の環境変化、磁場パーティクル、GPS表示
- **補助機能**: BLEデバイスなしのデモモード、同梱Three.jsによる描画
- **詳細**: [WebUI_DigitalTwin/README.md](WebUI_DigitalTwin/README.md)

### WebUI_Globe - インタラクティブ3D地球儀

スマートフォンの傾きやマウス・タッチ操作で地球儀を回転できます。
照準付近の国情報・首都の天気・Androidから受信したGPS位置を表示します。

- **場所**: `WebUI_Globe/`
- **統合元**: [interactive-3d-globe](https://github.com/tomorrow56/interactive-3d-globe)
- **取り込み元コミット**: `15ddf11`
- **技術**: React・TypeScript・Three.js・Vite
- **実機なし**: 自動回転とマウス・タッチで操作可能
- **詳細・ビルド方法**: [WebUI_Globe/README.md](WebUI_Globe/README.md)

### WebUI_BLE_Dashboard - センサー環境ダッシュボード

照度・近接・移動速度と4種類の3軸センサーをカード形式で表示し、GPS位置をOpenStreetMapに表示します。
分割または連結されて届いたBLE JSON通知を再構成して表示します。

- **場所**: `WebUI_BLE_Dashboard/`
- **統合元**: [Android_BLE_Sensor_Dashboard](https://github.com/tomorrow56/Android_BLE_Sensor_Dashboard)
- **取り込み元コミット**: `0cbb388`
- **技術**: React・TypeScript・Leaflet・Vite
- **詳細・ビルド方法**: [WebUI_BLE_Dashboard/README.md](WebUI_BLE_Dashboard/README.md)

### 共通の実行方法

各サンプルはWeb Bluetooth APIでAndroidデバイスに直接接続します。
PCのChromeまたはEdgeを使用してください。SafariとFirefoxは対象外です。
BLE接続にはHTTPSまたはlocalhost、およびBluetoothの利用許可が必要です。

リポジトリのルートでサーバーを起動します。

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

ブラウザで `http://localhost:8000/WebUI_KineticArt/` または
`http://localhost:8000/WebUI_DigitalTwin/` を開きます。
Androidアプリの「開始」、WebUIの「デバイスに接続」、
「受信開始」の順に操作してください。実機なしの場合はデモモードを使用できます。

公開デモのデプロイ先はGitHub Pagesです。
`vercel.json`の`git.deploymentEnabled: false`で、全ブランチの
Vercel自動デプロイを停止しています。既存のデプロイは削除しません。

### GitHub Pages

7種類ともGitHub Pagesで実行できます。GlobeとBLE DashboardはViteで静的ファイルへビルドします。
[デモ一覧](https://tomorrow56.github.io/Android_Sensor_BLE/)から選択できます。
一覧ページのソースはルートの`index.html`です。
GitHub Actionsで一覧ページ・既存5デモ・GlobeとBLE Dashboardのビルド成果物を公開用にまとめ、
`.nojekyll`でJekyll処理を無効にして配信します。
Androidのビルド成果物やシンボリックリンクは公開対象に含めません。

- [データ表示・CSV](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI/)
- [3Dキューブ](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Cube/)
- [波形・音響合成](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Sonification/)
- [KineticArt](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_KineticArt/)
- [DigitalTwin](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_DigitalTwin/)
- [3D地球儀](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Globe/)
- [BLE Dashboard](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_BLE_Dashboard/)

Globeのローカル開発は`WebUI_Globe/`、BLE Dashboardのローカル開発は
`WebUI_BLE_Dashboard/`で`pnpm install --frozen-lockfile`、`pnpm dev`を実行してください。
国情報・天気・地図タイルは外部サービスの利用可否に依存します。

`vercel.json`の短縮URLはGitHub Pagesでは適用されません。
上記のディレクトリURLを使用してください。CubeのThree.jsはCDNから読み込むため、
外部ネットワークへの接続が必要です。BLEのブラウザ要件は共通です。

### 統合元と重複の扱い

- [WebUI_Sonification](https://github.com/tomorrow56/WebUI_Sonification):
  最新コミット`c51ef5b`（2026-04-01）と比較し、既存の`app.js`と
  `index.html`が完全一致することを確認しています。重複コピーは作成せず、
  BLEバッファリング・エラー処理を含む既存実装とGitHub Pagesの公開URLを維持しています。
- [WebUI_KineticArt](https://github.com/tomorrow56/WebUI_KineticArt):
  `f3c7c77`（2026-04-10）を取り込み。
  既存の`WebUI_KineticArt/app.js`と完全一致しているため、そのまま維持しています。
  既存実装のJSON受信修正（`lastIndexOf('}')`）も保持しています。
- [WebUI_DigitalTwin](https://github.com/tomorrow56/WebUI_DigitalTwin):
  `de8ba40`（2026-04-05）を取り込み。描画に必要な`three.min.js`も同梱しています。
- [Android_BLE_Sensor_Dashboard](https://github.com/tomorrow56/Android_BLE_Sensor_Dashboard):
  `0cbb388`を`WebUI_BLE_Dashboard/`として取り込み。GitHub Pages用のベースパス、
  BLE JSON通知の再構成、接続エラー表示を追加しています。

既存のWebUI、Cube、Sonificationは別の用途のサンプルとして残しています。
統合元リポジトリの内容は変更していません。

## M5Stack対応

このプロジェクトには、M5Stackでセンサーデータを受信するためのサンプルスケッチと専用Androidアプリが含まれています。

### app_for_m5 - M5Stack対応 Androidアプリ

M5Stackとの通信に最適化されたAndroidセンサーデータ送信アプリです。

- **場所**: `app_for_m5/`
- **APK**: `app_for_m5/app_for_m5-debug.apk`
- **特徴**: MTU対応のデータ分割送信、終端マーカー対応
- **詳細**: [app_for_m5/README.md](app_for_m5/README.md)

### M5_BLE_Rcv_Test_Complete - テキスト表示版

センサーデータをテキストで表示するM5Stack用スケッチです。

- **場所**: `examples/M5_BLE_Rcv_Test_Complete/`
- **機能**: BLEデバイススキャン、デバイス選択、JSONデータ受信・表示
- **必要ライブラリ**: M5Unified, NimBLE-Arduino, ArduinoJson

### M5_BLE_Cube_Visualizer - 3Dキューブ可視化版

センサーデータを3Dワイヤーフレームキューブで可視化するM5Stack用スケッチです。

- **場所**: `examples/M5_BLE_Cube_Visualizer/`
- **機能**: 3Dキューブのリアルタイム姿勢表示、スムーズなアニメーション
- **必要ライブラリ**: M5Unified, NimBLE-Arduino, ArduinoJson
- **詳細**: [examples/M5_BLE_Cube_Visualizer/README.md](examples/M5_BLE_Cube_Visualizer/README.md)

## プロジェクト構造

```
Android_Sensor_BLE/
├── app/                                        # 通常版Androidアプリ
│   ├── src/
│   │   └── main/
│   │       ├── java/com/example/sensorbluetoothserial/
│   │       │   ├── MainActivity.kt           # メインアクティビティ
│   │       │   ├── BlePeripheralService.kt   # BLEペリフェラルサービス
│   │       │   ├── SensorDataManager.kt      # センサー管理
│   │       │   └── SensorData.kt             # データモデル
│   │       ├── res/
│   │       └── AndroidManifest.xml
│   └── build.gradle
├── app_for_m5/                                 # M5Stack対応版Androidアプリ
│   ├── src/
│   ├── app_for_m5-debug.apk
│   └── README.md
├── examples/                                   # M5Stack用サンプルスケッチ
│   ├── M5_BLE_Rcv_Test_Complete/               # テキスト表示版
│   │   └── M5_BLE_Rcv_Test_Complete.ino
│   └── M5_BLE_Cube_Visualizer/                 # 3Dキューブ可視化版
│       ├── M5_BLE_Cube_Visualizer.ino
│       └── README.md
├── WebUI/                                      # Webデータ表示デモ
│   ├── index.html
│   ├── app.js
│   └── README.md
├── WebUI_Cube/                                 # Web 3D可視化デモ
│   ├── index.html
│   ├── app.js
│   └── README.md
├── WebUI_Sonification/                         # 波形・音響合成デモ
│   ├── index.html
│   ├── app.js
│   └── README.md
├── WebUI_KineticArt/                           # ジェネラティブアート
│   ├── index.html
│   ├── app.js
│   ├── test.html
│   └── README.md
├── WebUI_DigitalTwin/                          # 3Dデジタルツイン
│   ├── index.html
│   ├── app.js
│   ├── three.min.js
│   └── README.md
├── WebUI_Globe/                                # React/Vite製3D地球儀
│   ├── client/
│   ├── patches/
│   └── README.md
├── WebUI_BLE_Dashboard/                        # React/Vite製センサーダッシュボード
│   ├── client/
│   ├── patches/
│   └── README.md
├── index.html                                  # GitHub Pagesのデモ一覧
├── vercel.json                                 # 既存Vercel用ルーティング
├── receive_ble_sensor_data.py                  # PC側BLEデータ受信スクリプト
├── receive_ble_sensor_data_m5.py               # PC側BLEデータ受信スクリプト (M5対応版)
└── README.md
```

## ライセンス

このプロジェクトはMITライセンスの下で公開されています。

## 作者

Manus AI (Based on tomorrow56/Android_Sensor_USB_Serial)
