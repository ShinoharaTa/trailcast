// 部品の見た目の class。値は globals.css の @theme のトークンだけで書く（表は docs/ui-tokens.md）

/** 入力欄の高さ以外。高さを rows で決める textarea などはこちらに高さや padding を足す */
export const inputBaseClass =
  "rounded-ctl border border-line bg-fill px-ctl-px text-input text-white placeholder-white/20 outline-none focus:border-line-focus focus:ring-2 focus:ring-line-focus/20 disabled:opacity-50";

/** 1 行の入力欄 (text / number / duration / datetime)。高さ 48px */
export const inputClass = `h-ctl-lg ${inputBaseClass}`;

/** 検索欄の外枠 (label)。中に SearchIcon と枠なしの input を置く。単位つきの数値欄も同じ枠 */
export const searchBoxClass =
  "flex h-ctl-lg items-center gap-2 rounded-ctl border border-line bg-fill px-ctl-px focus-within:border-line-focus focus-within:ring-2 focus-within:ring-line-focus/20";

/** 項目の見出し (登録・編集フォームの項目ラベル、絞り込みシートの項目名)。部品との間隔は mb-ctl-gap */
export const fieldLabelClass = "text-ctl-sm font-bold text-white/80";

/** 見出しより一段弱い小見出し (選択シートの「よく使う順」など) */
export const subLabelClass = "text-ctl-sm font-medium text-white/40";

/** 注記・エラー・ヒント。色は呼び出し側で足す */
export const hintClass = "text-meta";

/** 主ボタン (投稿する・保存)。高さ 48px。幅は呼び出し側で足す */
export const primaryButtonClass =
  "inline-flex h-ctl-lg items-center justify-center gap-2 rounded-ctl bg-gradient-to-r from-indigo-500 to-violet-500 px-ctl-px text-ctl font-bold text-white shadow-lg shadow-indigo-500/25 transition hover:shadow-xl hover:brightness-110 disabled:pointer-events-none disabled:opacity-50";

/** 副ボタン (キャンセル)。高さ 48px */
export const secondaryButtonClass =
  "inline-flex h-ctl-lg items-center justify-center gap-2 rounded-ctl border border-line bg-fill px-ctl-px text-ctl font-medium text-white/80 transition hover:bg-white/10 disabled:opacity-50";

/** 小ボタン (現在時刻・クリア など)。高さ 32px、当たり判定は縦 40px。色は呼び出し側で足す */
export const smallButtonClass =
  "tap-target inline-flex h-ctl-sm shrink-0 items-center gap-1.5 rounded-full px-ctl-px-sm text-ctl-sm font-medium transition disabled:opacity-50";

/** アイコンだけのボタン。40px 四方。色は呼び出し側で足す */
export const iconButtonClass =
  "inline-flex size-ctl-md shrink-0 items-center justify-center rounded-full transition";
