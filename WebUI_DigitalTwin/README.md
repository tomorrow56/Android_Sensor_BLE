# WebUI_DigitalTwin — 3D Digital Twin & Environment Dashboard

Android Sensor BLE アプリのセンサーデータを、Three.js で構築した 3D デジタルツインとしてリアルタイム可視化するデモです。

## 公開デモ（GitHub Pages）

- [DigitalTwinを開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_DigitalTwin/)
- [すべてのデモを見る](https://tomorrow56.github.io/Android_Sensor_BLE/)

BLE接続にはPC版ChromeまたはEdge、描画にはWebGLが必要です。
実機なしでもデモモードで3Dモデルと環境変化を確認できます。

## 機能

- **プロシージャル 3D スマートフォンモデル** — Three.js で構築した高品質なスマホ 3D モデル（外部ファイル不要）
- **姿勢同期** — 加速度センサー + ジャイロスコープによるピッチ・ロール・ヨーの追従
- **環境変化** — 光センサー（lux）の値に応じてシーンの空・ライティングが変化（暗闇 → 室内 → 屋外）
- **磁力線パーティクル** — 磁気センサーの値に基づいてパーティクルが磁場の方向に流れる
- **スクリーンテクスチャ** — スマホ画面にリアルタイムのセンサー値を Canvas で描画
- **スキャンリング** — 磁場強度に連動して回転速度が変わる HUD リング
- **デモモード** — BLE デバイスなしで仮想センサーデータを使って全機能を確認可能

## 使い方

1. Android Sensor BLE アプリを起動し **Start** を押してBLE配信を開始
2. 「デバイスに接続」でBLE接続
3. 「受信開始」でリアルタイムストリーム開始

## 技術スタック

- **Three.js r162** — 3D レンダリング（WebGL）
- **Web Bluetooth API** — BLE センサーデータ受信
- **Canvas 2D API** — スクリーンテクスチャ動的生成
- **GLSL Shader** — 空のグラデーション背景
