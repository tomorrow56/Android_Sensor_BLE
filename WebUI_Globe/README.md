# インタラクティブ3D地球儀

スマートフォンの傾きや向いている方角と完全に連動する、Web上のインタラクティブな3D地球儀です。

## 公開デモと統合情報

- [GitHub Pagesで地球儀を開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_Globe/)
- [デモ一覧へ戻る](https://tomorrow56.github.io/Android_Sensor_BLE/)
- 統合元: [interactive-3d-globe](https://github.com/tomorrow56/interactive-3d-globe)
- 取り込み元: `15ddf11`（2026-02-10）

既存5デモとは独立したReact / Viteアプリです。
BLE未接続でも自動回転・マウスドラッグ・タッチ操作を利用できます。
BLE接続はHTTPSまたはlocalhost上のPC版Chrome / Edgeを推奨します。

### Pages向けビルド

```bash
pnpm install --frozen-lockfile
pnpm check
GITHUB_PAGES=true pnpm exec vite build
```

`dist/public/`を`/Android_Sensor_BLE/WebUI_Globe/`に配置します。
統合リポジトリのPagesワークフローがこのビルドと公開を自動実行します。
Node.js 22、pnpm 10.4.1を使用します。Node.jsサーバーは公開には不要です。

### 外部サービスと画像

国の判定はOpenStreetMap Nominatim、天気はwttr.inを使用します。
緯度・経度はNominatimへ、首都名はwttr.inへ送信されます。APIキーは不要です。
外部サービスの障害時は画面にメッセージを表示します。国情報の取得は再試行できます。
各通信は10秒でタイムアウトし、天気の取得失敗で国情報の表示を止めません。

廃止されたREST Countries v3.1 APIへのアクセスは行いません。
国名・首都・人口・言語・通貨は`client/public/data/countries-v2.json`を同梱します。
これはREST Countriesの2021-10-02収録スナップショットであり、
人口などは最新値ではなく参考データです。画面にも収録日を表示します。
海上などで国が特定できない場合も、その旨を表示します。
国旗はFlagCDNから読み込み、画像が取得できなくても国情報は表示します。

統合元の期限付き画像URLは403で取得できないため、Viteの
`local-globe-images`変換で同梱画像に置き換えます。開発・本番の両方に適用します。
地球はSolar System Scope、背景・照準・接続アイコンは同梱SVGです。
画像の配置は`client/public/images/`です。
PagesビルドではManus用の実行時プラグインを使用せず、解析用スクリプトも読み込みません。

## 概要

このアプリケーションは、Androidスマートフォンをコントローラとして使用し、BLE（Bluetooth Low Energy）経由でセンサーデータを受信して、3D地球儀をリアルタイムで操作できます。特定の国にスマートフォンを向けると、その国の基本情報や現在の天気が表示されます。

## 主な機能

- **3D地球儀の表示**: Three.jsを使用したリアルな地球の3D表示
- **宇宙空間背景**: 3000個の星々によるスターフィールド
- **BLE接続**: Web Bluetooth APIによるAndroidアプリとの連携
- **センサー制御**: ジャイロスコープと加速度センサーによる地球儀の回転制御
- **国情報表示**: 特定の国に約0.8秒間向けると自動的に情報を表示
- **天気情報**: 各国の首都の現在の天気を表示
- **GPS位置情報**: ユーザーの現在地を表示
- **ホログラフィックUI**: 宇宙探査をテーマにした半透明のガラスモーフィズムUI

## 技術スタック

### フロントエンド

- **React 19**: UIフレームワーク
- **TypeScript**: 型安全な開発
- **Three.js**: 3Dグラフィックスレンダリング
- **Tailwind CSS 4**: スタイリング
- **shadcn/ui**: UIコンポーネント
- **Vite**: ビルドツール

### API連携

- **Web Bluetooth API**: BLE通信
- **REST Countries公開データ（同梱）**: 国名・首都・人口・言語・通貨
- **wttr.in**: 天気情報の取得
- **OpenStreetMap Nominatim**: 逆ジオコーディング

### デザインテーマ

- **Cosmic Exploration**: 宇宙探査と天文学の美学
- **フォント**: Orbitron（見出し）+ Inter（本文）
- **カラー**: 深宇宙の黒背景 + 電気青のアクセント

## 使用方法

### 1. Androidアプリの準備

このプロジェクトは以下のAndroidアプリと連携します:

- [Android_Sensor_BLE](https://github.com/tomorrow56/Android_Sensor_BLE)

Androidアプリをインストールし、BLEサービスを起動してください。

### 2. Webアプリの起動

```bash
# 依存関係のインストール
pnpm install

# 開発サーバーの起動
pnpm dev
```

### 3. BLE接続

1. Webアプリを開く（Chrome、Edge、またはOperaブラウザを使用）
2. 「コントローラに接続」ボタンをクリック
3. Bluetooth デバイス選択ダイアログでAndroidデバイスを選択
4. 接続が完了すると、センサーデータがリアルタイムで表示されます

### 4. 地球儀の操作

- **BLE接続時**: スマートフォンを傾けて地球儀を回転
- **BLE未接続時**: マウスまたはタッチでドラッグして回転
- **国情報表示**: 特定の国に約0.8秒間向けると自動的に情報パネルが表示されます
- **初回GPS受信**: 接続後、最初の有効なGPS座標を地球儀の中央に表示します
- **現在地に移動**: 受信済みのGPS座標へ戻り、その時の端末の傾きを操作の基準にします

### GPS現在地と照準位置

右下の「GPS現在地（Android受信値）」は、Androidから受信した緯度・経度です。
左下の「照準位置（地球儀）」は画面中央の照準が指す座標です。
「現在地に移動」の完了後、端末を静止していれば両者は表示精度内で一致します。
その後に端末を傾けて探索すると、照準位置だけが変わります。
GPS現在地は照準位置で上書きしません。

札幌付近の例は**緯度43.065・経度141.3068**です。
緯度は-90〜90、経度は-180〜180の有限数のみ受け付け、入れ替え補正は行いません。
GPS未受信時には現在地への移動はできません。ブラウザ側の位置情報取得は使用しません。

## ブラウザ要件

Web Bluetooth APIをサポートするブラウザが必要です:

- Google Chrome 56+
- Microsoft Edge 79+
- Opera 43+

**注意**: Safari、Firefoxは現在Web Bluetooth APIをサポートしていません。

## プロジェクト構造

```
client/
├── src/
│   ├── components/
│   │   ├── Globe3D.tsx          # 3D地球儀コンポーネント
│   │   ├── CountryInfoPanel.tsx # 国情報表示パネル
│   │   └── LoadingIndicator.tsx # ローディング表示
│   ├── hooks/
│   │   ├── useBLEController.ts  # BLE接続フック
│   │   └── useCountryInfo.ts    # 国情報取得フック
│   ├── pages/
│   │   └── Home.tsx              # メインページ
│   ├── types/
│   │   └── web-bluetooth.d.ts   # Web Bluetooth型定義
│   └── index.css                 # グローバルスタイル
└── public/                       # 静的アセット
```

## センサーデータフォーマット

Androidアプリから送信されるJSON形式:

```json
{
  "timestamp": 1234567890,
  "accelerometer": { "x": 0.0, "y": 0.0, "z": 9.8 },
  "gyroscope": { "x": 0.0, "y": 0.0, "z": 0.0 },
  "magnetometer": { "x": 0.0, "y": 0.0, "z": 0.0 },
  "gravity": { "x": 0.0, "y": 0.0, "z": 9.8 },
  "gps": {
    "latitude": 35.6762,
    "longitude": 139.6503,
    "altitude": 40.0,
    "accuracy": 10.0,
    "speed": 0.0
  }
}
```

## 今後の改善案

- Raycasterを使用した正確な座標計算
- 地球上のマーカー表示（ユーザー位置、訪問済み国など）
- 国境線の表示
- 夜間/昼間の地球表示切り替え
- 雲のアニメーション
- 音声ガイド機能
- 複数ユーザーでの同時体験

## ライセンス

アプリ本体はMITです。同梱のREST Countries公開データはMPL-2.0です。
原本を変更せず収録し、ライセンス全文を`client/public/data/LICENSE.txt`に同梱しています。

## クレジット

- 統合元の地球テクスチャ: AI生成（この版では配信元403のため差し替え）
- 同梱地球テクスチャ: [Solar System Scope](https://www.solarsystemscope.com/textures/),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
  （`2k_earth_daymap.jpg`を`earth.jpg`に改名。画像自体の変更なし、NASAデータを基に作成）
- 同梱SVG: この統合版で追加
- 国情報: [REST Countries公開データ](https://github.com/apilayer/restcountries/tree/bd615177b61c3f2d6644afa0f1a7644dc7d28daa/src/main/resources)
  （コミット`bd615177b61c3f2d6644afa0f1a7644dc7d28daa`、MPL-2.0）
- 国の判定: [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- 国旗: [FlagCDN](https://flagcdn.com/)
- 天気情報: [wttr.in](https://wttr.in/)
- 3Dレンダリング: [Three.js](https://threejs.org/)
