# Area Dashboard 3.0 ── 富山市中心市街地 3エリアのスポット分析

タウンページのスポット（富山県周辺 55,583 件）を、富山駅周辺・官庁・松川・商店街の3エリアに分け、
ChatGPT で付けたジャンルごとに比較するアプリです。

| 画面 | 内容 |
|---|---|
| 01 エリアの調整 | 暫定の3エリアを地図上で調整する（頂点の移動・追加・削除、エリアごとの移動）。結果はブラウザ（localStorage）に自動保存。GeoJSON の書き出し・読み込みも可能 |
| 02 ジャンル分類 | ジャンル名だけを入力すると、GAS 経由で ChatGPT（OpenAI API）がカテゴリのマスターから各ジャンルに当てはまるカテゴリを集め、適合度（2〜5）を付ける。採用の基準（網羅重視／バランス／精度重視／厳密）を画面で切り替えられ、API を呼び直す必要はない。表で個別に採用・不採用を修正できる |
| 03 エリア比較 | 注目するジャンルを地図と表で紫に強調し、3エリアの件数・構成比・特化係数を棒グラフと表で比較。CSV 書き出し可能 |

デザインはリポジトリの `デザイン方針.md`（白黒基調・紫のアクセント・①②③の3色・角なし・Zen Kaku Gothic New／Outfit・ライト／ダーク対応）に従う。

## ファイル構成

```
index.html            画面（HTML 1ファイル。GAS の Web アプリでも、外部のホスティングでも動く）
gas/Code.gs           GAS 本体（データ配信 API・ChatGPT 分類 API・画面配信）
gas/appsscript.json   GAS のマニフェスト（権限: Drive 読み取り、外部 URL 呼び出し）
```

データ（`toyama_spots_app.json`）はこのリポジトリに置きません。
共有ドライブ `01_Data Analytics/202612_富山エリアデータ/5_2_Datamart/` にあり、GAS が読み込みます。

## データの読み込み方式

JSON 1ファイル（約 2.1MB）を GAS が Drive から一括で読み、そのまま画面に渡します。
スプレッドシート（55,583 行 × 11 列 ≒ 61 万セル）を `getValues()` で読むより速く、行数の上限も気にしなくて済みます。
GAS 側で6時間キャッシュするので、2回目以降はさらに速くなります。

形式（列名を省いた配列で軽量化）:

```json
{
  "categories": [["T0104000", "ＩＳＯ関連サービス", "12", "1290", "専門サービス（コンサルタント等）"], ...],
  "spots":      [[1327293, 36.694817, 137.225464, 0], ...]   // [spot_id, 緯度, 経度, categories の番号]
}
```

## 現在のデプロイ

| 項目 | 内容 |
|---|---|
| GAS プロジェクト | AREA_Dashboard3.0_富山3エリア（https://script.google.com/home/projects/1cdeQwSh0kq3zKrcoXkwTwsuzC1P_vb1e4_U6hlaEC6pbr3K4nrLVECkt/edit） |
| Web アプリの URL | https://script.google.com/a/macros/obayashi-corp.com/s/AKfycbyYqpfxoyXPY56LU4ZmXnKEm4g__Gv5M22Ok6ruPs5IpICzdF8S-kTHdgZpqwGUEA9TwQ/exec |
| 公開範囲 | obayashi-corp.com 内のユーザー（自分のアカウントとして実行） |
| 画面の HTML | 共有ドライブ `01_Data Analytics/202612_富山エリアデータ/6_Deployment/index.html`。GAS はこのフォルダの最新の index.html を表示する |

**画面を直すとき**：このリポジトリの `index.html` を直し、6_Deployment の `index.html` を差し替える（古い方は削除）。再デプロイは不要。
**GAS のコードを直すとき**：エディタで `Code.gs` を直して保存し、[デプロイ] → [デプロイを管理] → 編集 →「新バージョン」でデプロイする（URL は変わらない）。

> GAS の Web アプリは HTML を `document.write` で書き込み、その際にスクリプト内の `//` 以降を行コメントとして削る。
> そのため `index.html` のスクリプトでは、文字列中の URL を `https:\/\/...` と書いている。新しく URL を書くときも同じようにする。

## セットアップ

1. **GAS プロジェクトを作る**（script.google.com で新規作成）
   - `Code.gs` に `gas/Code.gs` の内容を貼る
   - [プロジェクトの設定] →「appsscript.json マニフェスト ファイルをエディタで表示する」をオンにし、`gas/appsscript.json` の内容を貼る
   - 画面の `index.html` は 6_Deployment に置く（GAS がそこから読み込む）
2. **スクリプトプロパティを設定する**（[プロジェクトの設定] → [スクリプト プロパティ]）

   | キー | 値 | 必須 |
   |---|---|---|
   | `AZURE_API_KEY_LUNA` | Azure OpenAI（gpt-6-luna）の API キー | ○ |
   | `DAILY_LIMIT` | 1日（日本時間）あたりの Azure OpenAI 呼び出し回数の上限。未設定なら上限なし。約820カテゴリの分類1回で約17回呼ぶ | |
   | `REASONING_EFFORT` | 推論の深さ（`none`／`low`／`medium` など）。未設定なら `none`（最速）。`default` と書くと送らない | |
   | `DATA_FILE_ID` | `toyama_spots_app.json` のファイルID。未設定なら `1c88AayTFsCW_UFts9arM3eK9DxIdTZZk` | |
   | `HTML_FOLDER_ID` | 画面の index.html を置くフォルダ。未設定なら 6_Deployment | |
   | `API_TOKEN` | 外部の HTML から呼ぶ場合の合言葉 | |

3. **権限を承認する**：エディタで `testSetup` を実行し、ログに「データ読込OK」と分類結果が出ることを確認する
4. **Web アプリとしてデプロイする**：[デプロイ] → [新しいデプロイ] → 種類「ウェブアプリ」
   - 次のユーザーとして実行：自分
   - アクセスできるユーザー：組織内のユーザー（推奨）

## 使い方は2通り

### A. GAS の Web アプリとして開く（推奨）

デプロイした URL（`https://script.google.com/a/macros/.../exec`）を開くだけです。
`google.script.run` で GAS を呼ぶので、接続設定は要りません。アクセスを組織内に限定できます。

### B. 外部の HTML（GitHub Pages など）から GAS の API を呼ぶ

1. デプロイ時の「アクセスできるユーザー」を **全員** にする（組織限定だとブラウザからの fetch が認証で止まるため）
2. `API_TOKEN` を設定する
3. `index.html` を開き、左下の歯車から GAS の URL と API_TOKEN を入力する（`index.html` 冒頭の `DEFAULT_GAS_URL` に URL を書いておくこともできる）

API の仕様：

| 用途 | リクエスト |
|---|---|
| データ取得 | `GET {URL}?action=data&token={API_TOKEN}` |
| 分類 | `POST {URL}`、本文 `{"action":"classify","token":"...","genres":[{"name":"飲食"}],"categories":[{"code":"T0105000","name":"アイスクリーム","middle":"..."}]}`（Content-Type は text/plain のまま）。応答は `{"matches":[{"code":"T0105000","genre":"飲食","score":4}], ...}` |

> **注意（データの扱い）**：スポットデータは NTT タウンページ「iタウンページピンポイント統計情報」の使用許諾契約に基づくもので、第三者への提供はできません。
> B の方法では、URL と API_TOKEN を知っている人は誰でもデータを取得できます。公開リポジトリの GitHub Pages に API_TOKEN を書き込まないでください。
> 基本は A（組織内に限定した GAS の Web アプリ）で使ってください。

## 保存される内容（ブラウザの localStorage）

| キー | 内容 |
|---|---|
| `ad3_toyama_polygons_v1` | 01 で調整した3エリアの形 |
| `ad3_toyama_genres_v2` | 02 で入力したジャンル名 |
| `ad3_toyama_classify_v2` | 02 の分類結果（カテゴリごとのジャンル別の適合度と、手で修正した採用・不採用） |
| `ad3_toyama_threshold_v1` | 02 で選んだ採用の基準（2〜5） |

ブラウザやアカウントごとに別々に保存されます。ほかの人と共有するときは、GeoJSON（エリア）と CSV（分類結果）を書き出して渡してください。

## 分類 API の動き

- ChatGPT に送るのは **カテゴリのマスター（コード・カテゴリ名・タウンページ中分類）だけ**で、スポットの明細（5.5万件）は送らない。3エリア内なら約 820 種、全カテゴリでも 1,504 種
- モデルは Azure OpenAI の gpt-6-luna（`gas/Code.gs` 冒頭の `AZURE_MODEL`）
- 速さのため、画面は 100 カテゴリずつ最大 8 本同時に GAS を呼び、GAS は 50 カテゴリずつ並列に Azure OpenAI を呼ぶ（約820カテゴリで約17回、1分前後）
- 出力を短くするため、ChatGPT にはカテゴリとジャンルを番号で返させ（`{"m":[[カテゴリ番号,ジャンル番号,適合度]]}`）、GAS でコードとジャンル名に戻す。推論は `none`（`REASONING_EFFORT` で変更可）。モデルが受け付けない場合は付けずに送り直す
- 呼び出し回数は `DAILY_LIMIT` で1日ごとに制限する（429／5xx の再試行も数える）
- ChatGPT は、各ジャンルに当てはまるカテゴリだけを、適合度（5：典型、4：該当、3：おおむね該当、2：周辺的）付きで返す。1つのカテゴリが複数のジャンルに入ってもよく、どれにも当てはまらないカテゴリは返さない
- 採用の基準（Recall ⇄ Precision）は画面で切り替える：網羅重視＝2 以上、バランス＝3 以上（初期値）、精度重視＝4 以上、厳密＝5 のみ
- 比較の構成比は「ジャンルの件数 ÷ エリアの全スポット件数」。ジャンルが重なるため、合計は 100% にならない
