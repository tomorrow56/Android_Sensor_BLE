# Sensor Environment Dashboard

Android Sensor BLEアプリから受信したセンサーデータを、カード形式とOpenStreetMapで表示するReact / Vite製ダッシュボードです。

## 公開デモと統合情報

- [GitHub Pagesでダッシュボードを開く](https://tomorrow56.github.io/Android_Sensor_BLE/WebUI_BLE_Dashboard/)
- [デモ一覧へ戻る](https://tomorrow56.github.io/Android_Sensor_BLE/)
- 統合元: [Android_BLE_Sensor_Dashboard](https://github.com/tomorrow56/Android_BLE_Sensor_Dashboard)
- 取り込み元: `0cbb3880337affc518afda5323552e28a1cb0709`

既存のWebUIサンプルとは独立したアプリです。Node.jsサーバーは公開には不要で、Viteの静的ビルドだけをGitHub Pagesへ配置します。

## 主な機能

- 照度、近接、移動速度の数値表示
- 加速度、ジャイロ、磁気、重力の3軸表示
- GPS位置、高度、精度のOpenStreetMap表示
- BLE接続状態、デバイス名、接続時間の表示
- 分割または連結されて届いたBLE JSON通知の再構成
- Web Bluetooth非対応ブラウザや接続失敗時のエラー表示

## 使用ブラウザ

BLE接続には、HTTPSまたはlocalhost上のPC版Chrome / Edgeが必要です。SafariとFirefoxはWeb Bluetooth APIに対応していません。

## Pages向けビルド

Node.js 22とpnpm 10.4.1を使用します。

```bash
pnpm install --frozen-lockfile
pnpm check
GITHUB_PAGES=true pnpm exec vite build
```

`dist/public/index.html`と`dist/public/assets/`を`/Android_Sensor_BLE/WebUI_BLE_Dashboard/`に配置します。統合リポジトリのPagesワークフローがこのビルドと公開を自動実行します。

ローカル開発では`pnpm dev`を使用できます。GitHub Pages用のベースパスは`GITHUB_PAGES=true`のときだけ有効です。

## 外部サービス

地図タイルはAPIキー不要のOpenStreetMap標準タイルから読み込みます。表示には外部ネットワークが必要ですが、地図タイルを取得できなくても数値ダッシュボードは動作します。書体はGoogle Fontsから読み込みます。

統合元に含まれていたManus用の解析スクリプトは読み込みません。Manus用の開発プラグインも、GitHub Pages向けビルドでは無効化しています。
