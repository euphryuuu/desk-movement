# 机・椅子 移動計画ツール

[GitHub Pages](https://euphryuuu.github.io/desk-movement/) の「教室管理」で、旧教室・新教室の名前、校舎、階数、東からの順番を一覧で編集し、まとめて保存できます。「配置メモ」では階段の位置を設定できます。AI移動計画は登録済みの順番と階段の位置を参照します。

## 端末間での共有

アプリは学校の Firebase プロジェクト `desk-movement` を参照します。管理者が Firebase コンソールから次の初期設定を行います。

1. Authentication で「メール/パスワード」を有効にし、共有を許可する職員のアカウントを作成します。承認済みドメインに `euphryuuu.github.io` を登録します。
2. Realtime Database で既存のルールを確認し、`database.rules.json` の `plannerData` ルールを反映します。他のパスのルールがある場合は残し、上位パスに広いアクセス許可がないことを確認します。
3. Realtime Database で `plannerMembers/<職員のUID>` をブール値の `true` に設定します。職員は各端末の入室画面で、PINと職員ID・共有パスワードを入力してサインインします。入室後は画面上部の「共有ログイン」からもサインインできます。

未ログインでの設定はそのブラウザーに自動保存されます。「自動保存・同期中」と表示された状態での編集は共有データに自動保存されます。

「共有データのアクセス権がありません」が表示される場合は、Authentication の「ユーザー」でログインした職員の UID を確認してください。Realtime Database の「データ」タブで、ルート直下にある `plannerMembers` の子としてその UID を追加し、値を真偽値の `true` にします。「ルール」タブで `plannerData` の共有用ルールが公開済みであることを確認し、アプリで共有ログアウトしてからログインし直してください。

## 一括入力

入室後の「作業選択」で「机・椅子の数を入力」または「取りまとめ担当者用」を開きます。双方と「② 在庫入力」は同じ在庫を編集します。上部の保存ボタンで、表の変更をまとめて反映します。空欄は未確認、明示的な 0 は確認済みです。旧バージョンでは未入力も 0 として保存していたため、旧形式の 0 は未確認として扱います。

## 職員ID認証の公開

1. Firebase の Authentication でメール／パスワード認証を有効にし、Realtime Database に `staffLoginIds/<職員ID>`（既存アカウントの UID を文字列で登録）と `plannerMembers/<UID>`（真偽値の true）を設定します。対応表と `staffLoginRate` のクライアント読み書きは既存ルールの暗黙拒否のままにします。
2. 学校の管理者が従量課金の Blaze プランと Cloud Functions の使用を確認します。実行サービスアカウントには Firebase Authentication のユーザー参照、Realtime Database の管理アクセス、カスタムトークン署名（通常は実行サービスアカウント自体に対する Service Account Token Creator）が必要です。組織が公開 Cloud Functions を禁止している場合は、管理者と公開ポリシーを確認してください。
3. Node.js と Firebase CLI がある端末で、このリポジトリのルートから `npm ci --prefix functions`、`firebase login`、`firebase deploy --only functions:staffLogin --project desk-movement` を実行します。デプロイ時の `STAFF_LOGIN_WEB_API_KEY` には学校の Firebase ウェブアプリ設定の `apiKey`（`firebase.js` と同じ値）を指定します。既存のデータベースルールを上書きするコマンドは不要です。
4. 公開前に、職員IDと既存パスワードで「自動保存・同期中」になること、未登録 ID や誤ったパスワードで共有データが開けないことを確認します。既存のメールアドレスでの共有ログインも利用できます。

API キーのウェブサイト制限がサーバーからの Authentication API 呼び出しを拒否する場合は、管理者がサーバー用 API キーを作成し、Identity Toolkit API に制限した値を `STAFF_LOGIN_WEB_API_KEY` に設定します。
