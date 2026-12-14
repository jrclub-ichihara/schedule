# スクール予約：LINEログインの入れ方

しくみ：リッチメニュー → LIFF（`school.html`）→ LINEのIDトークンをGASへ送る → GASがLINEの検証APIで確かめる →「会員」タブのL列「LINE ID」にいれば予約ページへ（端末を「端末」列に足す、今までと同じ仕組み）。

- 初回だけ「選手の名前＋会員コード」→ その子のL列にLINE IDが入る
- きょうだいは1人ずつ（2人目は同じ入口で入れるか、予約ページの「＋ きょうだい」→「会員コードでログイン」）
- LINEから開いて「新しく登録する」→ 登録した子にもLINE IDが入る（承認されるまでは予約不可）
- 承認待ち・停止の子はLINEからログインできない
- 会員コードだけのログインは今まで通り
- チャネルシークレットは使わない（検証APIは client_id＝チャネルID だけ）

## 1. GAS に新しいファイルを足す

スプレッドシート「J.C.Iスクール管理」→「拡張機能」→「Apps Script」→ ファイルの **＋** →「スクリプト」→ 名前 `LINEログイン` → `gas/line-login.gs` の中身を全部貼って保存。

※ほかのファイルに `function doPost(` がすでにあったら教えてください（ぶつかります）。

## 2. 今のコード（コード.gs）を5か所だけ直す

### ① doGet の最後（予約ページを出すところ）
```diff
-  const t = HtmlService.createHtmlOutput(BOOK_PAGE_HTML.replace('__LOGO__', LOGO_B64))
+  const lt = String((e && e.parameter && e.parameter.lt) || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 80);
+  const t = HtmlService.createHtmlOutput(BOOK_PAGE_HTML.replace('__LOGO__', LOGO_B64).replace('__LT__', lt))
```

### ② BOOK_PAGE_HTML の `<script>` の1行目
```diff
-var D=null,DEV='',CUR='',TAB=0,MODE='';
+var D=null,DEV='',CUR='',TAB=0,MODE='',LT='__LT__';
```

### ③ BOOK_PAGE_HTML のいちばん最後（`</script></body></html>` の直前の `load();`）
```diff
-load();
+if(LT){google.script.run.withSuccessHandler(function(r){var c=(r&&r.codes)||[];if(c.length&&c.indexOf(CUR)<0){CUR=c[0];try{localStorage.setItem('jci_cur',CUR)}catch(x){}}load()}).withFailureHandler(function(){load()}).lineLogin(LT,DEV)}else load();
```

### ④ registerMember（行を足した直後、lock の中）
```diff
     sh.getRange(sh.getLastRow() + 1, 1, 1, MEM_HEAD.length).setValues([[new Date(), name, kana, grade, team, line, cls, '承認待ち', code, device]]);
+    lineLinkRowByDevice_(device, sh.getLastRow());
   } finally {
```

### ⑤ loginMember（family.forEach の直後）
```diff
     family.forEach(x => {
       if (x.devices.indexOf(device) < 0) sh.getRange(x.row, 10).setValue(x.devices.concat([device]).slice(-8).join(','));
     });
+    lineLinkRowByDevice_(device, m.row);
   } finally {
```

（おまけ・任意）memSheet_ のメモの列：`sh.getRange(1, 12)` → `sh.getRange(1, 13)`。新しくシートを作るときだけ使われます。

## 3. 外部へのアクセスを許可して、デプロイを更新

1. エディタで関数 `lineVerify_` を選んで「実行」→ 許可の画面で「外部サービスへの接続」を許可（エラーは出てOK）
2. 「デプロイ」→「デプロイを管理」→ 今のデプロイの ✏️ →「バージョン：新バージョン」→「デプロイ」
   ※「新しいデプロイ」にするとURLが変わるので、必ず今のデプロイを編集する

L列「LINE ID」は、最初にLINEから開いた人がいたときに自動でできます（L1のメモはM1へ移ります）。

## 4. LINE Developers

1. LIFF（2013180813-LPVVjYLj）のエンドポイントURL → `https://jrclub-ichihara.github.io/schedule/school.html`
2. 自分のLINEで `https://liff.line.me/2013180813-LPVVjYLj` を開いて動作確認
3. LINEログインチャネルを「開発中」→「公開」
4. Lステップのリッチメニュー「SCHOOL予約」のリンクを `https://liff.line.me/2013180813-LPVVjYLj` に差し替え（けい）

Messaging APIチャネル・Webhookはさわりません。

## 注意

- 予約の「取り消す」ボタンは、今まで通り「予約した端末」でだけ出ます。SafariやChromeで予約した分は、LINEから開くと取り消しボタンが出ないことがあります（LINEで連絡してもらう）。
