# hstora-sniper

HStoraの指定商品が補充された瞬間に、価格ガードをかけて wallet 残高分を自動購入し、
納品されたアカウント情報を Discord webhook に「1アカウント1embed・ワンタップコピー形式」で流す常駐スクリプト。

## 動かし方（ローカル）

1. `.env.example` を `.env` にコピーして値を入れる
2. `npm i`
3. `npm start`
4. 最初は `HSTORA_DRY_RUN=1` のまま動作確認 → OKなら `0` に

## Railway デプロイ

1. このリポジトリを Railway に connect
2. Variables に `.env.example` の中身を全部入れる（`.env` 本体は push しない）
3. デプロイで常駐開始

## 設定

| 変数 | 意味 |
|------|------|
| `HSTORA_KEY` | HStora API Key (`hs_pk_...`) |
| `HSTORA_SECRET` | HStora signing secret (`hs_sk_...`) |
| `HSTORA_PRODUCT_IDS` | 監視する product id、カンマ区切り。デフォルト `2808` |
| `HSTORA_POLL_MS` | ポーリング間隔 ms（デフォ 15000） |
| `HSTORA_MAX_PRICE` | この価格以下の時だけ買う（デフォ 3） |
| `HSTORA_MAX_QTY` | 1回の注文で買う上限個数 |
| `HSTORA_RESERVE` | 残高に残しておく額。0 で全ツッパ |
| `HSTORA_DRY_RUN` | `1` で購入せず通知だけ |
| `DISCORD_WEBHOOK` | 通知先 webhook URL |
| `DISCORD_MENTION` | アカウント配信時の冒頭メンション（`<@&ROLE_ID>` など、省略可） |

## 仕組み

- `HSTORA_POLL_MS` ごとに `/products/{id}` を署名付きで叩く
- 在庫が `0 → >0` になったエッジで発火
- `price <= HSTORA_MAX_PRICE` の時だけ購入
- `qty = min(stock, floor((balance - RESERVE) / price), MAX_QTY)`
- 購入成功後、`/orders/{id}` から納品テキストを取得・パース
- Discord webhook に 1アカウント1embed で流す（各フィールド三重バッククォートでモバイル長押しコピー1タップ対応）

## 注意

- `.env` は絶対に push しない（`.gitignore` 済み）
- API Key / Secret を一度でも公の場に出したら即 revoke → 再発行
- 初回は必ず `DRY_RUN=1` で挙動確認
