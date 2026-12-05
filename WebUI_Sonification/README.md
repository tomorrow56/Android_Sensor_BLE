# Sensor Sonification — Minimalist Data Visualization

Web Bluetooth API + Canvas 2D + Web Audio API を使用して、Android BLE センサーデータを**波形**と**音**でリアルタイムに可視化するWebアプリケーションです。

## 公開デモ（GitHub Pages）

- [波形・音響合成を開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Sonification/)
- [すべてのデモを見る](https://tomorrow56.github.io/Android_Sensor_BLE/)

BLE接続にはPC版ChromeまたはEdgeを使用してください。
実機なしでもデモモードを利用できます。音は画面の操作で有効にしてください。

## 主な機能

- **4チャンネル波形表示**: 加速度・ジャイロ・磁気・重力センサーの X/Y/Z 軸をリアルタイム描画
- **IMU ベクトルレーダー**: 3センサーの合成ベクトルを極座標で可視化
- **スカラーゲージ**: 光センサー・近接センサー・GPS速度・高度をバーで表示
- **音響スペクトラム**: センサー値をスペクトラムバーとして可視化
- **Web Audio 音響合成**: センサー値をリアルタイムに音のパラメータへマッピング
  - 加速度強度 → ドローン音のピッチ・音量
  - ジャイロ強度 → シマー音のピッチ
  - 光センサー → 高音のピッチ
  - ジャイロZ → ローパスフィルターのカットオフ
- **デモモード**: BLEデバイスなしでも動作確認可能

## 必要な環境

- Chrome / Edge (Web Bluetooth API 対応ブラウザ)
- HTTPS 環境または localhost
- Android Sensor BLE アプリ

## 統合元

[WebUI_Sonification](https://github.com/tomorrow56/WebUI_Sonification)の
最新コミット`c51ef5b`（2026-04-01）と、このディレクトリの`app.js`・
`index.html`は完全一致しています。BLEバッファリングとエラー処理の改善を含みます。
重複したデモは追加せず、Android Sensor BLEのWebUIサンプルとしてまとめています。
公開先はGitHub Pagesで、Vercelでのデプロイは不要です。

## ローカル実行

```bash
cd WebUI_Sonification
python -m http.server 8000
# → http://localhost:8000 にアクセス
```
