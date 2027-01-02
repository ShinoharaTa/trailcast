/** 別タブ・別ウィンドウで開く操作 (修飾キー・中クリック) か。true ならブラウザに任せる */
export function isModifiedClick(e: React.MouseEvent): boolean {
  return (
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey
  );
}
