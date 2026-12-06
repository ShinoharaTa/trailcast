"use client";

import { useEffect, useState } from "react";

export interface VisualViewportBox {
  height: number;
  offsetTop: number;
}

/**
 * visualViewport の高さと上端オフセットを追従する。
 * iOS Safari ではキーボード表示時に fixed 要素が visual viewport に追従しないため、
 * overlay の top / height をこの値に合わせる。SSR や未対応環境では null。
 */
export function useVisualViewport(enabled: boolean): VisualViewportBox | null {
  const [box, setBox] = useState<VisualViewportBox | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // ピンチズーム中は visual viewport に合わせるとずれるのでフォールバック表示に戻す
      if (vv.scale > 1.01) {
        setBox(null);
        return;
      }
      const height = vv.height;
      const offsetTop = vv.offsetTop;
      setBox((prev) =>
        prev && prev.height === height && prev.offsetTop === offsetTop
          ? prev
          : { height, offsetTop },
      );
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      // 閉じたあとに古い値が次回の初回描画に残らないようにする
      setBox(null);
    };
  }, [enabled]);

  return box;
}
