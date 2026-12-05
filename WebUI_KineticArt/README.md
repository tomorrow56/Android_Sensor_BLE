# WebUI_KineticArt — Kinetic Typography & Generative Art

Android Sensor BLE のセンサーデータを WebGL (GLSL) シェーダーでリアルタイムに可視化するジェネラティブアートエンジン。

## 公開デモ（GitHub Pages）

- [KineticArtを開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_KineticArt/)
- [すべてのデモを見る](https://tomorrow56.github.io/Android_Sensor_BLE/)

BLE接続にはPC版ChromeまたはEdge、描画にはWebGLが必要です。
実機なしの場合は「デモモードで起動」を選択してください。

## アートモード

| モード | 内容 | 主要センサー |
|---|---|---|
| **Flow Field** | Simplex Noise ベースのベクトル場にパーティクルが流れる | 加速度・ジャイロ・傾き |
| **Reaction Diffusion** | Gray-Scott モデルによる生命的なパターン生成 | ジャイロ（feed/kill パラメータ）|
| **Lissajous Web** | 12本のリサジュー曲線が重なる虹色の網 | ジャイロ・磁気（周波数比）|
| **Magnetic Field** | 双極子磁場の可視化、磁力線が流れる | 磁気センサー3軸 |

## 使い方

1. Android Sensor BLE アプリを起動し「Start」を押す
2. ブラウザで「デバイスに接続」をクリック
3. 「受信開始」でリアルタイム描画開始
4. 左下のモードボタンでアートモードを切替

## 技術スタック

- **WebGL** (GLSL フラグメントシェーダー)
- **Web Bluetooth API**
- Simplex Noise、Gray-Scott 反応拡散、双極子磁場計算
- ローパスフィルタによるセンサーノイズ除去
