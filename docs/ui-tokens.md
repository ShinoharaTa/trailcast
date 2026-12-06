# UI トークン

高さ・角丸・余白・文字・アイコン・線は、`src/app/globals.css` の `@theme` に置いたトークンで書く。値を直書きしない。
よく使う組み合わせ（入力欄・ボタンなど）は `src/components/ui/ui-classes.ts`、チップは `src/components/ui/chip.tsx`。

## トークン

| 種類 | トークン | 値 | class | 用途 |
|---|---|---|---|---|
| 高さ | --spacing-ctl-xs | 1.5rem (24) | h-ctl-xs | 表示用の値チップ（記録帳の行・投稿カード・スレッドのタグ）。操作部品の段には数えない |
| 高さ | --spacing-ctl-sm | 2rem (32) | h-ctl-sm | × 付きチップ、「+N」、小ボタン（現在時刻・クリア・写真の時刻・現在地）。必ず tap-target を併用 |
| 高さ | --spacing-ctl-md | 2.5rem (40) | h-ctl-md / size-ctl-md | 選ぶチップ（絞り込み・入力・タグ候補）、「絞り込む」ボタン、アイコンボタン、× の当たり判定、表示切り替え |
| 高さ | --spacing-ctl-lg | 3rem (48) | h-ctl-lg | 入力欄（text / number / duration / datetime）、検索欄、選択行（フォームの 1 行）、選択シートの候補行、主ボタン・副ボタン |
| 横余白 | --spacing-ctl-px | 0.875rem (14) | px-ctl-px | md チップ・入力欄・検索欄・選択行・textarea の左右 |
| 横余白 | --spacing-ctl-px-sm | 0.625rem (10) | px-ctl-px-sm | xs / sm チップの左右 |
| 間隔 | --spacing-ctl-gap | 0.5rem (8) | gap-ctl-gap | チップ同士・部品同士の間隔 |
| 寸法 | --spacing-fab / --spacing-fab-inset | 3.5rem (56) / 1.5rem (24) | size-fab / bottom-fab-inset right-fab-inset | 右下の新規投稿ボタン (FAB) の大きさと画面端からの距離。FAB と重ねたくない部品の余白の計算にも使う |
| 寸法 | --spacing-fab-clear | fab ＋ fab-inset (80) | pr-fab-clear | FAB の列。右に空けて文字・数字を FAB と重ねない（0 件の提案、分析の各節） |
| 余白 | --spacing-gutter | 1.5rem (24) | px-gutter | Modal とシートの本文の左右。sm:px-8 はそのまま |
| 角丸 | --radius-ctl | 0.75rem (12) | rounded-ctl | 入力欄・検索欄・選択行・ボタン・textarea・表示切り替え |
| 角丸 | --radius-panel | 1rem (16) | rounded-panel | Modal、シート（上 2 角）。チップとアイコンボタンは rounded-full |
| 文字 | --text-input | 1rem / 行 1.5rem | text-input | input・textarea・検索の入力文字（iOS の拡大を防ぐため 16 固定） |
| 文字 | --text-ctl | 0.875rem / 行 1.25rem | text-ctl | md チップ、ボタン、選択行の値、候補行の名前、記録帳の行タイトル |
| 文字 | --text-ctl-sm | 0.75rem / 行 1rem | text-ctl-sm | sm チップ、フォームの項目ラベル、件数、シートの小見出し |
| 文字 | --text-meta | 0.6875rem / 行 1rem | text-meta | 値チップ、注記・エラー・ヒント、日付の年 |
| アイコン | --spacing-icon-sm | 0.875rem (14) | size-icon-sm | チップ内・検索欄・×・✓・矢印・編集・ピン |
| アイコン | --spacing-icon-md | 1.25rem (20) | size-icon-md | アイコンボタン（閉じる など） |
| 線の太さ | --icon-stroke | 2 | （class なし） | 線アイコンの太さ。@theme static に置く |
| 枠線 | --color-line | rgb(255 255 255 / 0.1) | border-line | 入力欄・検索欄・選択行・表示切り替え・シート上辺・閉じた絞り込み行の下線 |
| 枠線 | --color-line-subtle | rgb(255 255 255 / 0.05) | border-line-subtle | 行の区切り、シート内のグループ区切り、Modal の header / footer |
| 枠線 | --color-line-strong | rgb(255 255 255 / 0.2) | border-line-strong | 破線のチップ（未設定・追加・ほか N 件・+N） |
| 枠線 | --color-line-on | rgb(129 140 248 / 0.55) | border-line-on | 選択中のチップ |
| 枠線 | --color-line-focus | #818cf8 | focus:border-line-focus / focus:ring-line-focus/20 | フォーカス（ring は 2px） |
| 面 | --color-fill | rgb(255 255 255 / 0.05) | bg-fill | 入力欄・検索欄・選択行・未選択チップ |
| 面 | --color-fill-on | rgb(99 102 241 / 0.22) | bg-fill-on | 選択中のチップ（文字は text-indigo-100） |
| 面 | --color-panel | surface-800 (#1e293b) | bg-panel | Modal とシートの面（重ねたときも同じ面に見せる）。シート内の sticky な検索欄の背景も |

## 決まり

- 高さは 32 / 40 / 48 の 3 段（表示用の値チップ 24 は別枠）。画面幅で大きさを変えない（md: で縮めない）
- `tap-target`（`@utility`）: 32px の押せる部品に付け、当たり判定を縦 40px 以上にする。行が詰まっていて上下の部品と重なるときは、部品に `--tap-target-h` で重ならない高さを渡す（例: 記録帳の値チップは「100% ＋ 行間」）
- 左端の揃え: md / lg の部品はすべて「枠 1px ＋ px-ctl-px」。枠の無いチップも透明の枠を持ち、文字の開始位置を入力欄と揃える
- 線アイコン（Plus / Hash / Pin / Edit / Check / Close / Search）の太さは `--icon-stroke`
