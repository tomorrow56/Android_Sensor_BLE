# Android Sensor BLE - M5Stack対応版

このアプリはM5Stackとの通信に最適化されたAndroidセンサーデータ送信アプリです。

## 変更点（通常版との違い）

### MTU対応のデータ分割送信
- BLE接続時にMTUサイズを追跡
- JSONデータがMTUを超える場合、自動的に分割して送信
- 最後のチャンクに終端マーカー（`\n`）を追加

### 対応する受信側の処理
M5Stack側では以下の処理が必要です：

1. 受信データをバッファに蓄積
2. 終端マーカー（`\n`）を検出したら完全なJSONとしてパース
3. ArduinoJsonでデシリアライズ

## 使用方法

1. このフォルダをAndroid Studioで開く
2. ビルドしてAndroidデバイスにインストール
3. M5Stackで`examples/M5_BLE_Rcv_Test`スケッチを実行
4. アプリを起動してデータ送信を開始

## 技術仕様

- **終端マーカー**: `\n`（改行文字）
- **チャンク間待機時間**: 20ms
- **デフォルトMTU**: 23バイト
- **ATTヘッダーサイズ**: 3バイト

## 注意事項

- M5StackがMTU 517をリクエストした場合、`onMtuChanged`コールバックで更新されます
- 送信間隔が短すぎると、チャンク送信が間に合わない場合があります

## Binary IMU transmission

Select **Binary IMU (32B)** under **送信形式** and start collection. Selecting
binary mode sets the sampling rate to **100 Hz (10 ms)**, which is recommended
for the pendulum example. Gyro events drive transmission, and the selected
interval sets the minimum spacing in sensor time. Use a receiver that requests
**MTU 517** so each packet fits in one notification. With a smaller MTU the app
splits packets at `MTU − 3` bytes (minimum 20) and submits the chunks back-to-back.

Protocol v1 is a fixed 32-byte little-endian frame. Bytes 0–1 are magic
`A5` and version `01`. Bytes 2–3 hold a wrapping sequence number and bytes
4–7 hold the low 32 bits of the gyro sensor timestamp in milliseconds. Bytes
8–25 contain signed 16-bit XYZ vectors for acceleration, gyro and gravity,
scaled by 256, 512 and 256 respectively. Byte 26 contains validity bits 0–2
and the previous notification failure bit 3. Byte 27 is zero. Bytes 28–29
hold acceleration and gravity ages saturated to 255 ms. Bytes 30–31 are
CRC-16/CCITT (polynomial `0x1021`, initial value `0xFFFF`) over bytes 0–29.

The app's **Sent** count measures packets whose chunks were all accepted by
Android's notification API, once per device. **Dropped** counts the first failed
notification per device and packet. The failure bit is set in the next packet
after any such failure. The [M5 pendulum receiver example](../examples/M5_BLE_Pendulum_Receiver/)
contains the full field table, calibration steps and latency check.
