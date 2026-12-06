"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { NavigationProps } from "@/lib/use-navigation";
import type {
  FieldDef,
  ThreadSortOrder,
  ThreadWithMeta,
  PostWithMeta,
} from "@/lib/types";
import { parseAtUri, buildAtUri, NSID_THREAD,
  effectiveSortOrder,
  stripRecordMeta,
} from "@/lib/types";
import {
  getThread,
  deleteThread,
  listPostsForThread,
  updateThread,
} from "@/lib/pds/threads";
import { deletePost, refreshFromSource } from "@/lib/pds/posts";
import {
  createBookmark,
  deleteBookmark,
  findBookmarkBySubject,
} from "@/lib/pds/bookmarks";
import { resolveIdentifier } from "@/lib/pds/identity";
import { useAuthStore } from "@/lib/stores/auth-store";
import {
  PinIcon,
  EditIcon,
  TrashIcon,
  RefreshIcon,
  LinkIcon,
  ShareIcon,
  PlusIcon,
  StarIcon,
} from "@/components/ui/icons";
import {
  countFreeTags,
  fieldFilterGroups,
  initialFreeTagsForEdit,
  rangeFilterRows,
  selectOptionTagKeys,
  pruneFieldSelection,
  pruneRangeSelection,
  toggleFieldOption,
  type FieldSelection,
} from "@/lib/fields";
import { parseLocation } from "@/lib/location";
import { availablePeriods, filterByPeriod } from "@/lib/period";
import { countOptionUsage } from "@/lib/option-picker";
import {
  AVAILABLE_THREAD_VIEWS,
  EMPTY_RECORD_FILTER,
  THREAD_VIEW_LABELS,
  applyRecordFilter,
  countUnrecorded,
  defaultViewForRecord,
  effectiveDefaultView,
  isRecordFilterActive,
  type RecordFilter,
  type ThreadView,
} from "@/lib/record";
import {
  clearConditions,
  filterConditions,
  relaxSuggestions,
  removeCondition,
  type FilterCondition,
} from "@/lib/record-conditions";
import { EmptyPostsState, fieldsEditLabel } from "@/components/ui/fields-entry";
import { FilterEmptyState } from "@/components/ui/filter-empty-state";
import { FilterSheet } from "@/components/ui/filter-sheet";
import { FilterSummaryRow } from "@/components/ui/filter-summary-row";
import { PostFieldValues, PostTags } from "@/components/ui/post-field-values";
import { ViewSwitch } from "@/components/record/view-switch";
import { RecordPanel } from "@/components/record/record-panel";
import { FieldMigratePanel } from "@/components/record/field-migrate-panel";
import { planFieldMigrations } from "@/lib/fields-migrate";
import { HomeLink } from "@/components/ui/home-link";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Modal } from "@/components/ui/modal";
import { iconButtonClass } from "@/components/ui/ui-classes";
import { Lightbox } from "@/components/ui/lightbox";
import { useBlobUrl, usePdsUrl } from "@/components/ui/blob-image";
import {
  extractBlobCid,
  buildBlobUrl,
  buildCdnImageUrl,
  toThumbnailUrl,
} from "@/lib/pds/blob-url";
import { getProfile, type ProfileView } from "@/lib/pds/identity";
import { getUserProfileHref } from "@/lib/app-routes";
import { ShareScreen } from "@/components/screens/share-screen";
import { CheckpointPostScreen } from "@/components/screens/checkpoint-post-screen";
import { CheckpointEditScreen } from "@/components/screens/checkpoint-edit-screen";
import { BlueskyImportScreen } from "@/components/screens/bsky-import-screen";
import { ThreadTagChips } from "@/components/ui/thread-tag-chips";
import { ThreadEditScreen } from "@/components/screens/thread-edit-screen";
import { LoginModal } from "@/components/auth/login-modal";
import { useModalHistory } from "@/lib/use-modal-history";

type ModalKind =
  | "share"
  | "checkpoint-post"
  | "checkpoint-edit"
  | "bsky-import"
  | "thread-edit"
  | "thread-edit-fields"
  | "fields-migrate"
  | "filter";

/** thread.fields が無いときの defs。毎 render で新しい配列を作らず参照を固定する */
const NO_FIELDS: FieldDef[] = [];

/**
 * el が固定ヘッダーより上へ流れているときだけ、el を固定ヘッダーの直下 (el の scroll-margin-top)
 * まで戻す。el より上にいるときは動かさない。アニメーションはしない
 */
function scrollAboveToTop(el: Element | null) {
  if (!el) return;
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  if (el.getBoundingClientRect().top < margin - 0.5) {
    el.scrollIntoView({ block: "start" });
  }
}

function modalMaxWidth(kind: ModalKind): "md" | "lg" | "2xl" | "3xl" {
  switch (kind) {
    case "fields-migrate":
      return "md";
    default:
      return "lg";
  }
}

function PostImages({
  post,
  pdsUrl,
  onOpenLightbox,
}: {
  post: PostWithMeta;
  pdsUrl: string | null;
  /** 画像クリック時に同じ post の全画像を Lightbox へ渡す */
  onOpenLightbox: (urls: string[], initialIndex: number) => void;
}) {
  // 一覧 (タイル) は軽いサムネイル、Lightbox は原寸、と URL を分ける (#34)。
  //   - 取り込み投稿: feed_fullsize (最大 2000px) → feed_thumbnail
  //   - 自前 blob   : PDS getBlob (原寸) → CDN feed_thumbnail (同寸だが再エンコードで軽い)
  // サムネイルが読めなかったら原寸に落とす (CDN が 404 を返すことがある)。
  const urls: string[] = [];
  const tileUrls: string[] = [];
  if (post.imageUrls && post.imageUrls.length > 0) {
    for (const u of post.imageUrls) {
      urls.push(u);
      tileUrls.push(toThumbnailUrl(u));
    }
  } else if (post.images && post.images.length > 0 && pdsUrl) {
    const did = parseAtUri(post.uri).repo;
    for (const img of post.images) {
      const cid = extractBlobCid(img);
      if (!cid) continue;
      urls.push(buildBlobUrl(pdsUrl, did, cid));
      tileUrls.push(buildCdnImageUrl(did, cid, "feed_thumbnail"));
    }
  }
  if (urls.length === 0) return null;

  /** サムネイルが落ちたら原寸へ差し替える (1 回だけ) */
  const fallbackToFull = (e: React.SyntheticEvent<HTMLImageElement>, i: number) => {
    const el = e.currentTarget;
    if (el.src !== urls[i]) el.src = urls[i];
  };

  const Tile = ({
    i,
    className = "",
  }: {
    i: number;
    className?: string;
  }) => (
    <button
      type="button"
      onClick={() => onOpenLightbox(urls, i)}
      className={`relative block overflow-hidden ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={tileUrls[i]}
        onError={(e) => fallbackToFull(e, i)}
        alt=""
        className="absolute inset-0 h-full w-full cursor-zoom-in object-cover transition hover:opacity-95"
        loading="lazy"
        decoding="async"
      />
    </button>
  );

  // Bluesky / Twitter 風の枚数別レイアウト。
  //   1 枚: 単独 (16:9)
  //   2 枚: 横 2 分割 (16:9)
  //   3 枚: 左に大 + 右に 2 段スタック (16:9)
  //   4 枚: 2x2 (1:1)
  if (urls.length === 1) {
    return (
      <div className="overflow-hidden rounded-2xl">
        <button
          type="button"
          onClick={() => onOpenLightbox(urls, 0)}
          className="block w-full"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={tileUrls[0]}
            onError={(e) => fallbackToFull(e, 0)}
            alt=""
            className="aspect-[16/9] w-full cursor-zoom-in object-cover transition hover:opacity-95"
            loading="lazy"
            decoding="async"
          />
        </button>
      </div>
    );
  }
  if (urls.length === 2) {
    return (
      <div className="grid aspect-[16/9] grid-cols-2 gap-1 overflow-hidden rounded-2xl">
        <Tile i={0} />
        <Tile i={1} />
      </div>
    );
  }
  if (urls.length === 3) {
    return (
      <div className="grid aspect-[16/9] grid-cols-2 grid-rows-2 gap-1 overflow-hidden rounded-2xl">
        <Tile i={0} className="row-span-2" />
        <Tile i={1} />
        <Tile i={2} />
      </div>
    );
  }
  return (
    <div className="grid aspect-square grid-cols-2 grid-rows-2 gap-1 overflow-hidden rounded-2xl">
      {urls.slice(0, 4).map((_, i) => (
        <Tile key={i} i={i} />
      ))}
    </div>
  );
}

function isModifiedClick(e: React.MouseEvent): boolean {
  return (
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey
  );
}

function shortenDid(did: string): string {
  if (!did.startsWith("did:")) return did;
  return did.length > 24 ? `${did.slice(0, 12)}…${did.slice(-8)}` : did;
}

/**
 * 投稿カードに出す小さな投稿者表示。Public スレッドで複数人の投稿が混ざるときだけ
 * 使う (単独スレッドでは全部同じ人なので出さない)。getProfile はキャッシュされる
 * ので、同じ DID の投稿が何十件あっても問い合わせは 1 回。
 */
function PostAuthorChip({
  did,
  navigate,
}: {
  did: string;
  navigate: NavigationProps["navigate"];
}) {
  const [profile, setProfile] = useState<ProfileView | null>(null);

  useEffect(() => {
    let cancelled = false;
    getProfile(did)
      .then((p) => {
        if (!cancelled) setProfile(p);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [did]);

  const identifier = profile?.handle ?? did;
  const name =
    profile?.displayName?.trim() || profile?.handle || shortenDid(did);

  return (
    <a
      href={getUserProfileHref(identifier)}
      onClick={(e) => {
        if (isModifiedClick(e)) return;
        e.preventDefault();
        navigate("user-profile", { userIdentifier: identifier });
      }}
      title={profile?.handle ? `@${profile.handle}` : did}
      className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-full bg-white/5 py-0.5 pl-0.5 pr-2 text-white/70 transition hover:bg-white/10 hover:text-white"
    >
      <span className="size-4 shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-indigo-500/30 to-violet-500/30">
        {profile?.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={profile.avatar} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <span className="flex h-full items-center justify-center text-[9px] font-bold text-white/80">
            {name.charAt(0).toUpperCase()}
          </span>
        )}
      </span>
      <span className="truncate text-[11px] font-medium">{name}</span>
    </a>
  );
}

/**
 * スレッド著者 (DID) のアバター/表示名/handle を表示し、プロフィール画面へ遷移する行。
 * 公開 AppView (getProfile) から取得するため未ログインでも表示される。
 */
function AuthorRow({
  did,
  navigate,
  floating = false,
}: {
  did: string;
  navigate: NavigationProps["navigate"];
  /** true の場合は画像の上に重ねる用のスタイル (背景/シャドウを少し強める) */
  floating?: boolean;
}) {
  const [profile, setProfile] = useState<ProfileView | null>(null);

  useEffect(() => {
    let cancelled = false;
    getProfile(did)
      .then((p) => {
        if (!cancelled) setProfile(p);
      })
      .catch(() => {
        // 未登録 DID 等は静かにフォールバック
      });
    return () => {
      cancelled = true;
    };
  }, [did]);

  const identifier = profile?.handle ?? did;
  const displayName =
    profile?.displayName?.trim() || profile?.handle || shortenDid(did);
  const handleLabel = profile?.handle ?? shortenDid(did);

  const containerClass = floating
    ? "inline-flex max-w-full items-center gap-3.5 rounded-full py-1 pr-1 text-white transition hover:opacity-90 [text-shadow:0_1px_4px_rgba(0,0,0,0.8)]"
    : "mt-6 inline-flex max-w-full items-center gap-3 rounded-full bg-white/5 p-1.5 pr-4 transition hover:bg-white/10";

  const avatarSizeClass = floating ? "size-[52px]" : "size-10";
  const avatarInitialClass = floating ? "text-base" : "text-sm";
  const nameClass = floating ? "text-lg" : "text-sm";
  const handleClass = floating ? "text-sm" : "text-xs";

  return (
    <a
      href={getUserProfileHref(identifier)}
      onClick={(e) => {
        if (isModifiedClick(e)) return;
        e.preventDefault();
        navigate("user-profile", { userIdentifier: identifier });
      }}
      className={`group ${containerClass}`}
    >
      <div
        className={`${avatarSizeClass} shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-indigo-500/30 to-violet-500/30 ${
          floating
            ? "ring-2 ring-surface-950/70 shadow-lg shadow-black/40"
            : "ring-1 ring-white/10"
        }`}
      >
        {profile?.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.avatar}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <div
            className={`flex h-full items-center justify-center font-bold text-white/80 ${avatarInitialClass}`}
          >
            {displayName.charAt(0).toUpperCase()}
          </div>
        )}
      </div>
      <div className="min-w-0 leading-tight">
        <div
          className={`truncate font-semibold ${nameClass} ${
            floating ? "text-white" : "text-white group-hover:text-white"
          }`}
        >
          {displayName}
        </div>
        <div
          className={`truncate ${handleClass} ${
            floating ? "text-white/75" : "text-white/40"
          }`}
        >
          @{handleLabel}
        </div>
      </div>
    </a>
  );
}

function formatTimeOnly(dt: string): string {
  try {
    const d = new Date(dt);
    return d.toLocaleTimeString("ja-JP", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dt;
  }
}

/**
 * ISO 文字列から年だけを取り出す。パース失敗時は null。
 */
function getYearOf(iso: string): number | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.getFullYear();
}

/**
 * 連続する同日 post をグループ化する。同じ日の先頭 post だけ DateBadge を出す
 * ための前処理。posts の並び順はそのまま維持する (並び替えはしない)。
 */
function groupPostsByDay<T extends { checkpointAt: string }>(
  posts: T[],
): Array<{ key: string; posts: T[] }> {
  const groups: Array<{ key: string; posts: T[] }> = [];
  for (const post of posts) {
    const d = new Date(post.checkpointAt);
    const key = Number.isNaN(d.getTime())
      ? `invalid-${groups.length}`
      : d.toDateString();
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.posts.push(post);
    } else {
      groups.push({ key, posts: [post] });
    }
  }
  return groups;
}

/** Thread 情報部の作成日時用 (チェックポイント行とは別、日付も含めて表示) */
function formatDateTime(dt: string): string {
  try {
    const d = new Date(dt);
    return d.toLocaleString("ja-JP", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dt;
  }
}

/**
 * 日付を塗りつぶしの「長丸 (pill)」に入れて表示するバッジ。
 * 中央を斜めの線 (/) で分割し、左に月、右に日を配置する。
 * pill 形状にしたことで○の時より数字を大きく表示できる (text-sm bold)。
 */
function DateBadge({ date }: { date: string }) {
  const d = new Date(date);
  const valid = !Number.isNaN(d.getTime());
  const month = valid ? String(d.getMonth() + 1) : "";
  const day = valid ? String(d.getDate()) : "";

  return (
    <div
      role="img"
      aria-label={valid ? `${month}月${day}日` : ""}
      className="relative h-5 w-10 shrink-0 rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 shadow-lg shadow-indigo-900/40 ring-1 ring-white/15 sm:h-7 sm:w-14"
    >
      {/* 数字 (左: 月, 右: 日) 。pill の 1/4 / 3/4 の位置で中央合わせ。
          tabular-nums で 1 桁と 2 桁が混ざっても揃える。 */}
      <span className="absolute left-1/4 top-1/2 -translate-x-1/2 -translate-y-1/2 font-mono text-[10px] font-bold leading-none tabular-nums text-white sm:text-sm">
        {month}
      </span>
      <span className="absolute left-3/4 top-1/2 -translate-x-1/2 -translate-y-1/2 font-mono text-[10px] font-bold leading-none tabular-nums text-white sm:text-sm">
        {day}
      </span>
      {/* 斜め分割線 (/ 方向)。数字に被らないよう中央 (x=23〜33) にコンパクトに配置。 */}
      <svg
        viewBox="0 0 56 28"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden
      >
        <line
          x1="23"
          y1="24"
          x2="33"
          y2="4"
          strokeWidth="1.5"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          className="stroke-white/75"
        />
      </svg>
    </div>
  );
}

/**
 * 年が変わる boundary に挟む divider。
 * 横の細線を 2 本、その中央に丸ピル形 (border-radius 50%) で年を表示する。
 * day group と day group の間に挟む想定。
 */
function YearDivider({ year }: { year: number }) {
  return (
    <div
      role="separator"
      aria-label={`${year}年`}
      className="my-6 flex items-center gap-3"
    >
      <div className="h-px flex-1 bg-white/15" />
      <span className="rounded-full border border-white/15 bg-surface-900 px-3 py-1 font-mono text-xs font-bold tabular-nums text-white/70 shadow-sm">
        {year}
      </span>
      <div className="h-px flex-1 bg-white/15" />
    </div>
  );
}

export function ThreadDetailScreen({ navigate, params }: NavigationProps) {
  const { did: myDid, isAuthenticated } = useAuthStore();
  const [thread, setThread] = useState<ThreadWithMeta | null>(null);
  // 内部状態は常に「昇順 (古い順)」で保持し、表示時に thread.sortOrder で反転する。
  // 省略時の既定は desc (新しい順)。asc を明示したときだけ古い順のまま出す。
  const [posts, setPosts] = useState<PostWithMeta[]>([]);
  const orderedPosts = useMemo(() => {
    if (!thread) return posts;
    return effectiveSortOrder(thread) === "asc" ? posts : [...posts].reverse();
  }, [posts, thread]);

  const defs = thread?.fields ?? NO_FIELDS;
  // 投稿・編集の選択シートの並び (よく使う順) に使う
  const optionUsage = useMemo(() => countOptionUsage(posts, defs), [posts, defs]);

  // 絞り込み。select 項目 (項目内 OR / 項目間 AND) と自由タグ (AND) を AND で重ねる。
  // タグは比較用の tagKey で保持する。期間・検索語・未記録は記録 (分析・一覧) だけで効く
  // (タイムラインは見ない)
  const [filter, setFilter] = useState<RecordFilter>(EMPTY_RECORD_FILTER);
  // 期間の基準時刻。開いている間に「直近」の範囲がずれないよう、マウント時に固定する
  const [now] = useState(() => new Date());

  // 表示 (タイムライン / 記録の一覧 / 記録の分析)。初期値はスレッドの defaultView。
  // refresh() で thread が入れ替わっても上書きしないよう、初期化したスレッドの uri を持つ。
  // 描画前に決めて、既定が記録のスレッドでタイムラインが一瞬見えないようにする。
  // スレッドが変わったら絞り込みも初期化する (前のスレッドの検索語・未記録を持ち越さない)
  // 一覧の並び順も絞り込みと同じくここで持ち、タイムラインとの行き来で失わない (#122)
  const [view, setView] = useState<ThreadView>("timeline");
  const [logSortOrder, setLogSortOrder] = useState<ThreadSortOrder>("desc");
  const viewInitUriRef = useRef<string | null>(null);
  // 前回見たスレッドの既定の並び順。既定が変わったときだけ一覧の並び順を合わせる
  const sortDefaultRef = useRef<ThreadSortOrder | null>(null);
  useLayoutEffect(() => {
    if (!thread || viewInitUriRef.current === thread.uri) return;
    viewInitUriRef.current = thread.uri;
    setView(effectiveDefaultView(thread, AVAILABLE_THREAD_VIEWS));
    setFilter(EMPTY_RECORD_FILTER);
    sortDefaultRef.current = effectiveSortOrder(thread);
    setLogSortOrder(sortDefaultRef.current);
  }, [thread]);
  // 同じスレッドで既定が変わったとき (sortOrder の変更・終了) は既定に合わせ直す。
  // refresh() で thread が入れ替わっても既定が同じなら、利用者が選んだ並び順を残す
  useLayoutEffect(() => {
    if (!thread) return;
    const next = effectiveSortOrder(thread);
    if (sortDefaultRef.current === next) return;
    sortDefaultRef.current = next;
    setLogSortOrder(next);
  }, [thread]);

  // タグから記録項目へ書き換えられる自分の投稿 (#62)。所有者の判定は early return の
  // 後なので myDid 基準で計算する (参加者・未ログインでは一覧に入口を出さない)
  const migratePlans = useMemo(
    () => planFieldMigrations(posts, defs, myDid),
    [posts, defs, myDid],
  );
  // 絞り込みバーの自由タグ (freeTagChips) と同じ集合。選択の掃除に使う
  const freeTagCounts = useMemo(
    () => countFreeTags(posts, defs),
    [posts, defs],
  );
  // 記録項目の選択肢名。タグ候補・タグ辞書から除く (#99)
  const classificationKeys = useMemo(() => selectOptionTagKeys(defs), [defs]);
  const visiblePosts = useMemo(
    () => applyRecordFilter(orderedPosts, defs, filter, { timeline: true }),
    [orderedPosts, defs, filter],
  );
  const filtering = isRecordFilterActive(filter, { timeline: true });
  const toggleTagKey = useCallback((key: string) => {
    setFilter((prev) => ({
      ...prev,
      tags: prev.tags.includes(key)
        ? prev.tags.filter((k) => k !== key)
        : [...prev.tags, key],
    }));
  }, []);
  const toggleFieldSelection = useCallback(
    (fieldId: string, optionId: string) => {
      setFilter((prev) => ({
        ...prev,
        fields: toggleFieldOption(prev.fields, fieldId, optionId),
      }));
    },
    [],
  );
  // タイムラインから解除するのは、タイムラインで効いている項目・タグ・範囲だけ
  const clearFilter = useCallback(() => {
    setFilter((prev) => clearConditions(prev, { timeline: true }));
  }, []);
  const removeFilterCondition = useCallback(
    (c: FilterCondition) => setFilter((prev) => removeCondition(prev, c)),
    [],
  );
  // 条件チップのタグ名 (tagKey → 表示名)
  const tagNames = useMemo(
    () => new Map(freeTagCounts.map((t) => [t.key, t.tag])),
    [freeTagCounts],
  );
  const timelineConditions = useMemo(
    () => filterConditions(filter, defs, tagNames, { timeline: true }),
    [filter, defs, tagNames],
  );
  // タイムラインが 0 件のとき、外すと件数が戻る条件
  const timelineSuggestions = useMemo(
    () =>
      orderedPosts.length > 0 && visiblePosts.length === 0
        ? relaxSuggestions(orderedPosts, defs, filter, tagNames, { timeline: true })
        : [],
    [orderedPosts, visiblePosts.length, defs, filter, tagNames],
  );
  // タイムラインで絞れるものがあるか (項目・タグ・範囲のどれかが 1 件以上)
  const canFilterTimeline = useMemo(
    () =>
      freeTagCounts.length > 0 ||
      fieldFilterGroups(posts, defs, filter.fields, filter.tags, filter.ranges)
        .length > 0 ||
      rangeFilterRows(posts, defs, filter.fields, filter.tags, filter.ranges)
        .length > 0,
    [posts, defs, filter.fields, filter.tags, filter.ranges, freeTagCounts],
  );
  // 記録の件数 (絞り込みシートの「N 件を表示」)。RecordPanel と同じく検索語の反映は遅らせる
  const deferredQuery = useDeferredValue(filter.query);
  const logMatchedCount = useMemo(
    () =>
      applyRecordFilter(
        posts,
        defs,
        {
          fields: filter.fields,
          tags: filter.tags,
          ranges: filter.ranges,
          period: filter.period,
          unrecorded: filter.unrecorded,
          query: deferredQuery,
        },
        { now },
      ).length,
    [
      posts,
      defs,
      filter.fields,
      filter.tags,
      filter.ranges,
      filter.period,
      filter.unrecorded,
      deferredQuery,
      now,
    ],
  );
  // 絞り込みシートの「未記録」の件数。ほかのチップと同じく期間を当てて数える
  const unrecordedCount = useMemo(
    () => countUnrecorded(filterByPeriod(posts, filter.period, now), defs),
    [posts, defs, filter.period, now],
  );

  // 一覧の行から、タイムラインのその投稿へ移る。
  // 期間・検索語・未記録はタイムラインに効かないので残す。項目・タグ・範囲の条件でその投稿が
  // 隠れるときだけ、項目・タグ・範囲の絞り込みを外す
  const scrollToPost = useCallback(
    (uri: string) => {
      setView("timeline");
      const post = posts.find((p) => p.uri === uri);
      setFilter((prev) =>
        post &&
        applyRecordFilter([post], defs, prev, { timeline: true }).length === 0
          ? { ...prev, fields: {}, tags: [], ranges: {} }
          : prev,
      );
      // タイムラインの描画を待ってからスクロールする
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document
            .querySelector(`[data-post-uri="${CSS.escape(uri)}"]`)
            ?.scrollIntoView({ block: "center" });
        });
      });
    },
    [posts, defs],
  );

  // 記録の先頭 ([data-record-top]) が固定ヘッダーより上に流れているときだけ、そこへ戻す。
  // 先頭より上にいるときは動かさない。描画後に測る
  const scrollRecordTop = useCallback(() => {
    requestAnimationFrame(() => {
      scrollAboveToTop(document.querySelector("[data-record-top]"));
    });
  }, []);
  // 「分析 / 一覧」の切り替え。スクロール位置は覚えず、記録の先頭から見せる
  const changeRecordView = useCallback(
    (next: "log" | "review") => {
      setView(next);
      scrollRecordTop();
    },
    [scrollRecordTop],
  );
  // 「タイムライン / 記録」の切り替え。記録へ移るときは、表示切り替えより下にいれば
  // 表示切り替えを固定ヘッダーの直下まで戻す。タイムラインへ戻るときは動かさない
  const changeView = useCallback((next: ThreadView) => {
    setView(next);
    if (next === "timeline") return;
    requestAnimationFrame(() => {
      scrollAboveToTop(document.querySelector("[data-view-switch]"));
    });
  }, []);

  // 分析の分布から、その選択肢だけで絞った一覧へ移る。
  // 絞り込みは置き換える (期間・検索語・未記録も外す)
  const jumpToLog = useCallback(
    (next: { fields: FieldSelection }) => {
      setFilter({ ...EMPTY_RECORD_FILTER, fields: next.fields });
      setView("log");
      scrollRecordTop();
    },
    [scrollRecordTop],
  );

  // スレッドの切り替えや投稿の削除・編集で消えたタグ (選択肢扱いになったタグを含む)
  // が選択に残り続けると「絞り込んでいるのに 0 件」の状態から抜けられなくなるため、
  // 絞り込みバーに出ない自由タグは都度落とす。
  useEffect(() => {
    const available = new Set(freeTagCounts.map((t) => t.key));
    setFilter((prev) => {
      const next = prev.tags.filter((k) => available.has(k));
      return next.length === prev.tags.length ? prev : { ...prev, tags: next };
    });
  }, [freeTagCounts]);
  // 項目の選択も同じ理由で、定義・投稿から消えた選択肢を落とす。
  // 範囲は非表示・削除した項目の入力を落とす。
  // 項目が無くなったら未記録 (項目に値が無い投稿) の絞り込みも意味を失うので外す。
  // 期間は選んでいた年の投稿が無くなったら全期間に戻す
  useEffect(() => {
    const periods = availablePeriods(posts, now);
    setFilter((prev) => {
      const next = pruneFieldSelection(prev.fields, defs, posts);
      const ranges = pruneRangeSelection(prev.ranges, defs);
      const unrecorded = defs.length === 0 ? false : prev.unrecorded;
      const period = periods.some((p) => p.key === prev.period)
        ? prev.period
        : "all";
      return next === prev.fields &&
        ranges === prev.ranges &&
        unrecorded === prev.unrecorded &&
        period === prev.period
        ? prev
        : { ...prev, fields: next, ranges, unrecorded, period };
    });
  }, [posts, defs, now]);

  const [loading, setLoading] = useState(true);
  const [, setDeleting] = useState(false);
  const [refreshingUri, setRefreshingUri] = useState<string | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<
    | { type: "thread" }
    | { type: "post"; post: PostWithMeta }
    | null
  >(null);

  // モーダル状態（URL には現れないローカル state）
  const [modal, setModal] = useState<ModalKind | null>(null);
  // 書き換えパネルの閉じる操作。実行中は閉じずに停止にするため、パネルが握る。
  // 閉じたら true、停止にとどめたら false を返す
  const migrateCloseRef = useRef<(() => boolean) | null>(null);
  // スレッド編集の閉じる操作。未保存の変更があれば閉じずに破棄確認を出すため、フォームが握る
  const threadEditCloseRef = useRef<(() => boolean) | null>(null);
  const [editingPost, setEditingPost] = useState<PostWithMeta | null>(null);
  const [fabOpen, setFabOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);

  // ブックマーク状態 (他人のスレッドのみ使用)。rkey を保持して 1 クリックで削除できるようにする。
  // undefined = まだ取得していない, null = 未ブックマーク, string = その rkey でブックマーク済み
  const [bookmarkRkey, setBookmarkRkey] = useState<string | null | undefined>(
    undefined,
  );
  const [bookmarkBusy, setBookmarkBusy] = useState(false);

  // Lightbox: クリックされた post の画像群と開始 index を保持
  const [lightbox, setLightbox] = useState<
    { urls: string[]; index: number } | null
  >(null);
  const openLightbox = useCallback((urls: string[], index: number) => {
    setLightbox({ urls, index });
  }, []);

  // ヘッダーのスクロール連動（0 = ヒーロー全表示、1 = コンパクトヘッダー）
  const HEADER_HEIGHT = 80;
  const heroRef = useRef<HTMLDivElement | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const compute = () => {
      const h = heroRef.current?.offsetHeight ?? 0;
      // 3:1 のカバー画像はモバイルで ~125px と低くなるため、
      // スティッキーヘッダーが瞬時に切り替わらないよう遷移距離の下限を確保する。
      const end = Math.max(140, h - HEADER_HEIGHT);
      const start = end * 0.3;
      const y = window.scrollY;
      const p = Math.max(0, Math.min(1, (y - start) / (end - start)));
      setProgress(p);
    };
    compute();
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        compute();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", compute);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", compute);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [thread]);

  const rawThreadUri = params.threadUri ?? "";

  // URL から渡される threadUri は `/{did|handle}/{rkey}` 由来のため、
  // repo 部分が handle の場合がある。post レコードの `thread` フィールドは
  // 作成者の DID で保存されているため、文字列比較でマッチさせるには
  // handle を DID に解決して正規化した URI を使う必要がある。
  // 画像の blob URL 解決 (useBlobUrl/usePdsUrl) も DID 前提のため同様。
  const [canonicalUri, setCanonicalUri] = useState<string | null>(() => {
    if (!rawThreadUri) return null;
    const { repo } = parseAtUri(rawThreadUri);
    return repo.startsWith("did:") ? rawThreadUri : null;
  });

  useEffect(() => {
    if (!rawThreadUri) {
      setCanonicalUri(null);
      return;
    }
    const { repo, rkey } = parseAtUri(rawThreadUri);
    if (repo.startsWith("did:")) {
      setCanonicalUri(rawThreadUri);
      return;
    }
    let cancelled = false;
    resolveIdentifier(repo)
      .then((did) => {
        if (!cancelled) setCanonicalUri(buildAtUri(did, NSID_THREAD, rkey));
      })
      .catch((e) => {
        console.error("Failed to resolve handle:", e);
        if (!cancelled) {
          setCanonicalUri(null);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rawThreadUri]);

  const load = useCallback(async () => {
    if (!canonicalUri) return;
    setLoading(true);
    try {
      const { repo, rkey } = parseAtUri(canonicalUri);
      const [t, p] = await Promise.all([
        getThread(repo, rkey),
        listPostsForThread(canonicalUri),
      ]);
      setThread(t);
      setPosts(p);
    } catch (e) {
      console.error("Failed to load thread:", e);
    } finally {
      setLoading(false);
    }
  }, [canonicalUri]);

  // スピナーを出さずにバックグラウンドで再取得
  const refresh = useCallback(async () => {
    if (!canonicalUri) return;
    try {
      const { repo, rkey } = parseAtUri(canonicalUri);
      const [t, p] = await Promise.all([
        getThread(repo, rkey),
        listPostsForThread(canonicalUri),
      ]);
      setThread(t);
      setPosts(p);
    } catch (e) {
      console.error("Failed to refresh thread:", e);
    }
  }, [canonicalUri]);

  useEffect(() => {
    load();
  }, [load]);

  // ブックマーク状態の取得 (自分のスレッドは対象外)
  useEffect(() => {
    if (!isAuthenticated || !thread) {
      setBookmarkRkey(undefined);
      return;
    }
    const threadDid = parseAtUri(thread.uri).repo;
    if (threadDid === myDid) {
      // 自分のスレッドはブックマーク対象外なので未ロード扱いにしておく
      setBookmarkRkey(undefined);
      return;
    }
    let cancelled = false;
    findBookmarkBySubject(thread.uri)
      .then((bm) => {
        if (!cancelled) setBookmarkRkey(bm?.rkey ?? null);
      })
      .catch((e) => {
        console.error("Failed to fetch bookmark status:", e);
        if (!cancelled) setBookmarkRkey(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, thread, myDid]);

  const toggleBookmark = useCallback(async () => {
    if (!thread || bookmarkBusy) return;
    if (bookmarkRkey === undefined) return;
    setBookmarkBusy(true);
    try {
      if (bookmarkRkey) {
        await deleteBookmark(bookmarkRkey);
        setBookmarkRkey(null);
      } else {
        const bm = await createBookmark(thread.uri);
        setBookmarkRkey(bm.rkey);
      }
    } catch (e) {
      console.error("Failed to toggle bookmark:", e);
      const msg = e instanceof Error ? e.message : String(e);
      alert(`ブックマークの更新に失敗しました\n\n${msg}`);
    } finally {
      setBookmarkBusy(false);
    }
  }, [thread, bookmarkRkey, bookmarkBusy]);

  // 画像表示用の PDS / blob URL (hooks はトップレベルで呼び出す必要があるため
  // thread が未ロードの間は null 引数で保持だけして、ロード後に自動で URL が入る)
  const threadDidForBlobs = thread ? parseAtUri(thread.uri).repo : null;
  const coverUrl = useBlobUrl(threadDidForBlobs, thread?.coverImage);
  const pdsUrl = usePdsUrl(threadDidForBlobs);

  // 詳細から「いまの表示を既定にする」(所有者のみ)。保存中 / 直後 2 秒の完了表示 / 失敗
  const [defaultViewSave, setDefaultViewSave] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const defaultViewSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  useEffect(
    () => () => {
      if (defaultViewSavedTimerRef.current) {
        clearTimeout(defaultViewSavedTimerRef.current);
      }
    },
    [],
  );
  // 表示やスレッドが変わったら、前の表示の完了・失敗を持ち越さない。
  // 保存中は戻さない (戻すとボタンが押せるようになり二重に書き込める)
  const threadUri = thread?.uri;
  const currentThreadUriRef = useRef(threadUri);
  useEffect(() => {
    currentThreadUriRef.current = threadUri;
    if (defaultViewSavedTimerRef.current) {
      clearTimeout(defaultViewSavedTimerRef.current);
      defaultViewSavedTimerRef.current = null;
    }
    setDefaultViewSave((s) => (s === "saving" ? s : "idle"));
  }, [view, threadUri]);

  const saveDefaultView = async () => {
    if (!thread || defaultViewSave === "saving") return;
    setDefaultViewSave("saving");
    const startedUri = thread.uri;
    try {
      // 触っていないフィールドを古い値で上書きしないよう、取り直した record を土台にする
      const { repo, rkey } = parseAtUri(startedUri);
      const fresh = await getThread(repo, rkey);
      const updated = await updateThread(
        rkey,
        {
          ...stripRecordMeta(fresh),
          defaultView: defaultViewForRecord(view),
          // 表示の設定は活動ではないので一覧の並びを動かさない (OG backfill と同じ)。
          // 未設定なら createdAt を入れて updateThread の自動スタンプ (now) を避ける
          updatedAt: fresh.updatedAt ?? fresh.createdAt,
        },
        { skipOgImage: true },
      );
      // 保存中に別のスレッドへ移っていたら、今のスレッドを上書きしない
      if (currentThreadUriRef.current !== startedUri) {
        setDefaultViewSave("idle");
        return;
      }
      setThread(updated);
      setDefaultViewSave("saved");
      if (defaultViewSavedTimerRef.current) {
        clearTimeout(defaultViewSavedTimerRef.current);
      }
      defaultViewSavedTimerRef.current = setTimeout(() => {
        defaultViewSavedTimerRef.current = null;
        setDefaultViewSave("idle");
      }, 2000);
    } catch (e) {
      console.error("Failed to save default view:", e);
      setDefaultViewSave(
        currentThreadUriRef.current === startedUri ? "error" : "idle",
      );
    }
  };

  const executeDeleteThread = async () => {
    if (!thread) return;
    setConfirmTarget(null);
    setDeleting(true);
    try {
      await deleteThread(thread.rkey);
      // 削除済みの URL に戻れないように replace
      navigate("home", {}, { replace: true });
    } catch (e) {
      console.error("Failed to delete thread:", e);
      setDeleting(false);
    }
  };

  const executeDeletePost = async (post: PostWithMeta) => {
    setConfirmTarget(null);
    try {
      await deletePost(post.rkey, post.thread);
      setPosts((prev) => prev.filter((p) => p.uri !== post.uri));
    } catch (e) {
      console.error("Failed to delete post:", e);
    }
  };

  const handleEditThread = () => {
    setModal("thread-edit");
  };

  const handleRefreshFromSource = async (post: PostWithMeta) => {
    if (!post.sourceRef) return;
    setRefreshingUri(post.uri);
    try {
      const updated = await refreshFromSource(post);
      // checkpointAt が変わった場合に時系列順が崩れないよう再ソート。
      setPosts((prev) =>
        prev
          .map((p) => (p.uri === post.uri ? updated : p))
          .sort(
            (a, b) =>
              new Date(a.checkpointAt).getTime() -
              new Date(b.checkpointAt).getTime(),
          ),
      );
    } catch (e) {
      console.error("Failed to refresh from source:", e);
      const msg = e instanceof Error ? e.message : String(e);
      alert(`元投稿からの再読み込みに失敗しました\n\n${msg}`);
    } finally {
      setRefreshingUri(null);
    }
  };

  const resetModal = useCallback(() => {
    setModal(null);
    setEditingPost(null);
  }, []);

  // 端末の「戻る」はモーダルだけを閉じる。書き換えパネルは実行中なら閉じずに停止する。
  // スレッド編集は未保存の変更があれば閉じずに破棄確認を出す
  const dismissModal = useModalHistory(modal, () => {
    if (modal === "fields-migrate" && migrateCloseRef.current) {
      return migrateCloseRef.current();
    }
    if (
      (modal === "thread-edit" || modal === "thread-edit-fields") &&
      threadEditCloseRef.current
    ) {
      return threadEditCloseRef.current();
    }
    resetModal();
  });

  const closeModal = useCallback(() => {
    dismissModal(resetModal);
  }, [dismissModal, resetModal]);

  // 絞り込みシートを「N 件を表示」で閉じたら、タイムラインは閉じた行 (結果の先頭) を表示切り替えの
  // 直下まで送り、記録は記録の先頭へ戻す。
  // 背景・ESC・戻るで閉じたときは動かさない。スクロールはシートが外れて body のスクロールが戻ってから
  const scrollToResultsRef = useRef(false);
  const showFilterResults = useCallback(() => {
    scrollToResultsRef.current = true;
    closeModal();
  }, [closeModal]);
  useEffect(() => {
    if (modal !== null || !scrollToResultsRef.current) return;
    scrollToResultsRef.current = false;
    const id = requestAnimationFrame(() => {
      if (view !== "timeline") {
        scrollAboveToTop(document.querySelector("[data-record-top]"));
        return;
      }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document
        .querySelector("[data-filter-summary]")
        ?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [modal, view]);

  const onModalSubmitted = useCallback(() => {
    dismissModal(() => {
      resetModal();
      void refresh();
    });
  }, [dismissModal, resetModal, refresh]);

  const openCheckpointEdit = (post: PostWithMeta) => {
    setEditingPost(post);
    setModal("checkpoint-edit");
  };

  const openFromFab = (kind: ModalKind) => {
    setFabOpen(false);
    setModal(kind);
  };

  // FAB 展開中の ESC 閉じ
  useEffect(() => {
    if (!fabOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFabOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fabOpen]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="size-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
      </div>
    );
  }

  if (!thread) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-white/40">スレッドが見つかりません</p>
        <button
          onClick={() => navigate("home")}
          className="text-sm text-indigo-400 hover:underline"
        >
          ホームに戻る
        </button>
      </div>
    );
  }

  const threadDid = parseAtUri(thread.uri).repo;
  const isOwner = myDid === threadDid;
  // Public スレッドはログインしていれば誰でも投稿できる (README の仕様)。
  // 終了したスレッドは参加者の投稿を受け付けない (所有者は追記できる)。
  const canPost =
    isOwner ||
    (isAuthenticated && thread?.visibility === "public" && !thread?.endedAt);
  // 投稿の編集・削除・再取得は「その投稿が自分の repo にあるか」で決める。
  // updatePost / deletePost は自分の repo にしか書けないので、スレッド所有者で
  // あっても他人の投稿は操作できないし、参加者は自分の投稿を操作できる。
  const canManagePost = (post: PostWithMeta): boolean =>
    myDid !== null && parseAtUri(post.uri).repo === myDid;
  // 複数人の投稿が混ざっているときだけ、各投稿に投稿者を出す。
  // ここは early return (loading / !thread) より後なので hook は使えない。
  // posts は多くて数百件なので毎 render 数えても問題ない。
  const multiAuthor =
    new Set(posts.map((p) => parseAtUri(p.uri).repo)).size > 1;
  // 記録項目の編集への導線。終了したスレッドは項目を変えられないので出さない
  const showEditFields = isOwner && !thread.endedAt;
  const fieldsEditText = fieldsEditLabel(
    defs.length,
    (thread.tagGroups?.length ?? 0) > 0,
  );

  return (
    <div>
      {/* Confirm dialog */}
      <ConfirmDialog
        open={confirmTarget?.type === "thread"}
        title="スレッドを削除"
        message="このスレッドを削除しますか？紐づくチェックポイントもすべて削除されます。"
        confirmLabel="削除する"
        destructive
        onConfirm={executeDeleteThread}
        onCancel={() => setConfirmTarget(null)}
      />
      <ConfirmDialog
        open={confirmTarget?.type === "post"}
        title="チェックポイントを削除"
        message="このチェックポイントを削除しますか？"
        confirmLabel="削除する"
        destructive
        onConfirm={() => {
          if (confirmTarget?.type === "post") executeDeletePost(confirmTarget.post);
        }}
        onCancel={() => setConfirmTarget(null)}
      />

      {/* ===== Hero カバー画像 =====
          カバー画像は 3:1 でアップロードされるため、アスペクト比はそのまま維持しつつ
          max-h で上限を設ける。Author (アバター+名前+handle) は画像下端のグラデーションに
          重ねて配置し、タイトル/説明はその下の情報ブロックに置く。 */}
      <div
        ref={heroRef}
        className="relative aspect-[3/1] max-h-[380px] w-full overflow-hidden"
      >
        {coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={coverUrl}
            alt={thread.title}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center bg-gradient-to-br from-indigo-600/30 to-violet-600/30">
            <span className="text-7xl font-bold text-white/10">
              {thread.title.charAt(0)}
            </span>
          </div>
        )}

        {/* 下端のグラデーション: Author を読みやすくするためやや濃いめにする */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-surface-950 via-surface-950/60 via-30% to-transparent" />

        {/* Author: 画像とグラデーションに重なる位置 */}
        <div className="absolute inset-x-0 bottom-0">
          <div className="mx-auto max-w-3xl px-4 pb-3 sm:px-5">
            <AuthorRow did={threadDid} navigate={navigate} floating />
          </div>
        </div>
      </div>

      {/* ===== 情報ブロック (タイトル / 説明) ===== */}
      <div className="mx-auto max-w-3xl px-4 pt-5 pb-8 sm:px-5">
        <div className="mb-3 flex items-center gap-2">
          <span
            className={`rounded-full px-3 py-0.5 text-[11px] font-bold ${
              thread.visibility === "public"
                ? "bg-emerald-500/20 text-emerald-400"
                : "bg-white/10 text-white/60"
            }`}
          >
            {thread.visibility === "public" ? "Public" : "Private"}
          </span>
          {thread.endedAt && (
            <span
              className="rounded-full bg-amber-500/15 px-3 py-0.5 text-[11px] font-bold text-amber-300"
              title={`${formatDateTime(thread.endedAt)} に終了`}
            >
              終了
            </span>
          )}
          <span className="text-xs text-white/40">
            {formatDateTime(thread.createdAt)}
          </span>
        </div>

        <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
          {thread.title}
        </h1>

        {thread.description && (
          <p className="mt-3 max-w-2xl whitespace-pre-wrap text-base leading-relaxed text-white/60">
            {thread.description}
          </p>
        )}
        <ThreadTagChips tags={thread.tags} max={20} className="mt-3" />

        {!isAuthenticated && (
          <div className="mt-6">
            <button
              onClick={() => setLoginOpen(true)}
              className="rounded-lg bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/25"
            >
              {/* Private は投稿できないので、ログインの目的をぼかす */}
              {thread.visibility === "public" && !thread.endedAt
                ? "ログインして投稿する"
                : "ログイン"}
            </button>
          </div>
        )}

        {isAuthenticated &&
          !isOwner &&
          thread.visibility === "public" &&
          !thread.endedAt && (
          <p className="mt-5 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-200/80">
            Public スレッドです。右下の「＋」からあなたもチェックポイントを投稿できます。
            投稿はあなたの PDS に保存され、このスレッドに紐づけて表示されます。
          </p>
        )}
      </div>

      {/* ===== 上部に固定表示するヘッダー =====
          - 戻る / 共有 / 編集 は常に同じ位置に表示
          - タイトルはスクロール量に応じてフェードイン
          - 背景グラデーションも同様にフェードインし、ヒーローに自然に馴染む */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-40">
        {/* 背景層 (フェードのみ。位置移動なし) */}
        <div
          className="absolute inset-x-0 top-0 bg-gradient-to-b from-surface-950 from-0% via-surface-950/85 via-55% to-transparent backdrop-blur-md [mask-image:linear-gradient(to_bottom,black_65%,transparent_100%)]"
          style={{ height: HEADER_HEIGHT, opacity: progress }}
          aria-hidden
        />

        {/* コンテンツ行 */}
        <div className="pointer-events-auto relative mx-auto flex h-14 max-w-3xl items-center gap-2 px-3">
          <HomeLink
            navigate={navigate}
            style={{
              backgroundColor: `rgba(0,0,0,${0.35 * (1 - progress)})`,
              backdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
              WebkitBackdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
            }}
          />

          {/* 固定タイトル (スクロールで浮き出る) */}
          <h2
            className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold text-white"
            style={{ opacity: Math.max(0, progress * 1.4 - 0.4) }}
            aria-hidden={progress < 0.3}
          >
            {thread.title}
          </h2>

          {isAuthenticated && !isOwner && (
            <button
              onClick={toggleBookmark}
              disabled={bookmarkRkey === undefined || bookmarkBusy}
              aria-label={bookmarkRkey ? "ブックマークを外す" : "ブックマークに追加"}
              aria-pressed={Boolean(bookmarkRkey)}
              className={`flex size-10 shrink-0 items-center justify-center rounded-full transition hover:bg-white/10 disabled:opacity-50 ${
                bookmarkRkey ? "text-amber-300" : "text-white"
              }`}
              style={{
                backgroundColor: `rgba(0,0,0,${0.35 * (1 - progress)})`,
                backdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
                WebkitBackdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
              }}
            >
              <StarIcon filled={Boolean(bookmarkRkey)} className="size-5" />
            </button>
          )}
          <button
            onClick={() => setModal("share")}
            aria-label="共有"
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/10"
            style={{
              backgroundColor: `rgba(0,0,0,${0.35 * (1 - progress)})`,
              backdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
              WebkitBackdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
            }}
          >
            <ShareIcon className="size-5" />
          </button>
          {!isAuthenticated && (
            <button
              onClick={() => setLoginOpen(true)}
              className="shrink-0 rounded-full bg-gradient-to-r from-indigo-500 to-violet-500 px-3.5 py-2 text-xs font-bold text-white shadow-md shadow-indigo-500/20 transition hover:brightness-110"
            >
              ログイン
            </button>
          )}
          {isOwner && (
            <button
              onClick={handleEditThread}
              aria-label="編集"
              className="flex size-10 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/10"
              style={{
                backgroundColor: `rgba(0,0,0,${0.35 * (1 - progress)})`,
                backdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
                WebkitBackdropFilter: progress < 0.95 ? "blur(6px)" : undefined,
              }}
            >
              <EditIcon className="size-5" />
            </button>
          )}
        </div>
      </div>

      {/* Timeline / 記録 */}
      <div className="mx-auto max-w-3xl px-4 pt-10 pb-28 sm:px-5">
        <ViewSwitch view={view} onChange={changeView} />

        {/* 終了したスレッドでも変えられる (編集画面と同じ扱い) */}
        {defaultViewSave === "saved" ? (
          <div
            role="status"
            className="-mt-4 mb-4 text-right text-[11px] text-white/40"
          >
            既定の表示にしました
          </div>
        ) : (
          isOwner &&
          view !== effectiveDefaultView(thread, AVAILABLE_THREAD_VIEWS) && (
            <div className="-mt-4 mb-4 text-right">
              <button
                type="button"
                onClick={saveDefaultView}
                disabled={defaultViewSave === "saving"}
                className="-my-3 inline-flex min-h-ctl-md items-center pl-3 text-[11px] text-indigo-300 transition hover:text-indigo-200 disabled:opacity-50"
              >
                「{THREAD_VIEW_LABELS[view]}」を既定の表示にする
              </button>
              {defaultViewSave === "error" && (
                <div role="alert" className="text-[11px] text-red-400">
                  既定の表示を保存できませんでした
                </div>
              )}
            </div>
          )
        )}

        {view !== "timeline" && (
          <RecordPanel
            posts={posts}
            thread={thread}
            view={view}
            onViewChange={changeRecordView}
            filter={filter}
            onFilterChange={setFilter}
            now={now}
            onOpenFilter={() => setModal("filter")}
            tagNames={tagNames}
            onOpenPost={scrollToPost}
            sortOrder={logSortOrder}
            onSortOrderChange={setLogSortOrder}
            canManagePost={canManagePost}
            onEditPost={openCheckpointEdit}
            canEdit={isOwner}
            onEditFields={() => setModal("thread-edit-fields")}
            migrateCount={migratePlans.length}
            onOpenMigrate={() => setModal("fields-migrate")}
            onJumpToLog={jumpToLog}
          />
        )}

        {view === "timeline" && (
        <>
        {posts.length === 0 && (
          <EmptyPostsState
            defsCount={defs.length}
            hasLegacyTagGroups={(thread.tagGroups?.length ?? 0) > 0}
            canEdit={isOwner}
            ended={Boolean(thread.endedAt)}
            onEditFields={() => setModal("thread-edit-fields")}
          />
        )}

        {canFilterTimeline ? (
          <FilterSummaryRow
            conditions={timelineConditions}
            matchedCount={visiblePosts.length}
            totalCount={posts.length}
            onOpen={() => setModal("filter")}
            onRemove={removeFilterCondition}
            onClear={clearFilter}
            className="mb-8"
          />
        ) : (
          // 絞るものが無くても、所有者には記録項目の編集への入口を残す (#129)。
          // 投稿 0 件のときは空状態の側が入口を出すので重ねない
          showEditFields &&
          posts.length > 0 && (
            <div className="mb-8 text-right">
              <button
                type="button"
                onClick={() => setModal("thread-edit-fields")}
                className="-mr-2 inline-flex min-h-ctl-md items-center px-2 text-ctl-sm font-medium text-indigo-300 transition hover:text-indigo-200"
              >
                {fieldsEditText}
              </button>
            </div>
          )
        )}

        {posts.length > 0 && visiblePosts.length === 0 && (
          <FilterEmptyState
            message="条件に合うチェックポイントはありません"
            totalCount={posts.length}
            suggestions={timelineSuggestions}
            onRelax={removeFilterCondition}
            onClear={clearFilter}
          />
        )}

        {groupPostsByDay(visiblePosts).flatMap((group, idx, all) => {
          // 年が切り替わる箇所に divider を挟む。
          // 最初の group の前にも挟むことで「初年度」が必ず表示される。
          const prevYear =
            idx > 0 ? getYearOf(all[idx - 1].posts[0].checkpointAt) : null;
          const groupYear = getYearOf(group.posts[0].checkpointAt);
          const showDivider =
            groupYear !== null && groupYear !== prevYear;
          const nodes: React.ReactNode[] = [];
          if (showDivider && groupYear !== null) {
            nodes.push(
              <YearDivider key={`yd-${idx}-${groupYear}`} year={groupYear} />,
            );
          }
          nodes.push(
          <div key={group.key} className="relative">
            {/* 縦線: その日のブロック全体を貫く。pill の中央 (x=28) を通る。 */}
            <div className="absolute bottom-0 left-6 top-0 w-px -translate-x-1/2 bg-gradient-to-b from-indigo-500/40 to-violet-500/40 sm:left-7" />
            {/* 日付バッジ: その日のブロック内で sticky。先頭 post の日付を表示し、
                同日の後続 post をスクロール中もヘッダー直下 (80px + 16px) に残る。
                h-0 ラッパー + absolute 子で後続レイアウトに影響を出さない。 */}
            <div className="sticky top-24 z-10 h-0">
              <div className="absolute left-6 top-0 -translate-x-1/2 sm:left-7">
                <DateBadge date={group.posts[0].checkpointAt} />
              </div>
            </div>

            {group.posts.map((cp, i) => {
              // record 上は number (旧) か decimal string。読めなければ出さない
              const loc = parseLocation(cp.location);
              return (
              <div key={cp.uri} data-post-uri={cp.uri} className="group relative">
                {/* 2 件目以降は従来どおり小さな○。先頭 post の位置は DateBadge に
                    重なるので ○ は描画しない。 */}
                {i > 0 && (
                  <div className="absolute left-6 top-1 size-3 -translate-x-1/2 rounded-full border-2 border-indigo-400 bg-surface-950 sm:left-7" />
                )}
                <div className="pb-10 pl-14 sm:pl-16">
              <div className="mb-3 flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-mono font-bold text-indigo-400">{formatTimeOnly(cp.checkpointAt)}</span>
                {multiAuthor && (
                  <PostAuthorChip did={parseAtUri(cp.uri).repo} navigate={navigate} />
                )}
                {loc && (
                  <span className="flex items-center gap-1 text-white/40">
                    <PinIcon className="size-3" />
                    {loc.latitude.toFixed(4)}, {loc.longitude.toFixed(4)}
                  </span>
                )}
                {cp.sourceRef && (
                  <span className="flex items-center gap-1.5">
                    <a
                      href={`https://bsky.app/profile/${parseAtUri(cp.sourceRef).repo}/post/${parseAtUri(cp.sourceRef).rkey}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 rounded-full bg-[#0085ff]/10 px-2 py-0.5 text-[10px] text-[#0085ff] transition hover:bg-[#0085ff]/20"
                    >
                      <LinkIcon className="size-2.5" />
                      元投稿
                    </a>
                    {canManagePost(cp) && (
                      <button
                        onClick={() => handleRefreshFromSource(cp)}
                        disabled={refreshingUri === cp.uri}
                        className="flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-white/40 transition hover:bg-white/10 hover:text-white/70 disabled:opacity-50"
                        title="元投稿から再読み込み"
                      >
                        <RefreshIcon className={`size-2.5 ${refreshingUri === cp.uri ? "animate-spin" : ""}`} />
                        再取得
                      </button>
                    )}
                  </span>
                )}
                {canManagePost(cp) && (
                  // モバイル / タブレット (md 未満) では常時表示。
                  // md 以上はホバーでのみ表示する従来挙動。
                  <div className="-my-3 ml-auto flex gap-1 transition md:opacity-0 md:group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => openCheckpointEdit(cp)}
                      aria-label="編集"
                      className={`${iconButtonClass} text-white/40 hover:bg-white/5 hover:text-white/80 md:text-white/20 md:hover:text-white/60`}
                    >
                      <EditIcon className="size-icon-sm" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmTarget({ type: "post", post: cp })}
                      aria-label="削除"
                      className={`${iconButtonClass} text-white/40 hover:bg-red-500/10 hover:text-red-400 md:text-white/20`}
                    >
                      <TrashIcon className="size-icon-sm" />
                    </button>
                  </div>
                )}
              </div>

              {(cp.imageUrls && cp.imageUrls.length > 0) ||
              (cp.images && cp.images.length > 0) ? (
                <>
                  <PostImages post={cp} pdsUrl={pdsUrl} onOpenLightbox={openLightbox} />
                  {cp.text && (
                    <p className="mt-4 whitespace-pre-wrap text-xs leading-relaxed text-white/70">
                      {cp.text}
                    </p>
                  )}
                </>
              ) : cp.text ? (
                <div className="rounded-2xl border border-white/5 bg-gradient-to-br from-white/[0.04] to-white/[0.01] p-5">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-white/80">
                    {cp.text}
                  </p>
                </div>
              ) : null}

              <PostFieldValues
                post={cp}
                defs={defs}
                selection={filter.fields}
                onToggleOption={toggleFieldSelection}
              />

              <PostTags
                // 項目のチップに出したタグ由来の選択肢は、タグ側では出さない
                tags={initialFreeTagsForEdit(cp, defs)}
                selectedKeys={filter.tags}
                onToggle={toggleTagKey}
              />
                </div>
              </div>
              );
            })}
          </div>,
          );
          return nodes;
        })}

        {visiblePosts.length > 0 && (
          <div className="flex items-center gap-3 pl-14 sm:pl-16">
            <div className="h-px flex-1 bg-gradient-to-r from-indigo-500/30 to-transparent" />
            <span className="text-xs text-white/30">
              {filtering
                ? `${visiblePosts.length} / ${posts.length} チェックポイント`
                : `${posts.length} チェックポイント`}
            </span>
          </div>
        )}
        </>
        )}
      </div>

      {/* Floating Action Button (bottom-right)。Public なら参加者にも出す */}
      {canPost && (
        <>
          {/* Backdrop when expanded */}
          <div
            onClick={() => setFabOpen(false)}
            aria-hidden
            className={`fixed inset-0 z-30 bg-black/40 backdrop-blur-sm transition-opacity duration-200 ${
              fabOpen ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          />
          <div
            className="fixed bottom-fab-inset right-fab-inset z-40 flex flex-col items-end gap-3"
            style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
          >
            {/* Speed dial items */}
            <button
              type="button"
              onClick={() => openFromFab("bsky-import")}
              aria-hidden={!fabOpen}
              tabIndex={fabOpen ? 0 : -1}
              className={`flex items-center gap-3 rounded-full bg-surface-800/95 py-2 pl-4 pr-2 text-left shadow-xl ring-1 ring-white/10 backdrop-blur transition-all duration-200 hover:bg-surface-700 ${
                fabOpen
                  ? "translate-y-0 scale-100 opacity-100"
                  : "pointer-events-none translate-y-3 scale-95 opacity-0"
              }`}
            >
              <span className="text-sm font-medium text-white/90">
                Bluesky からインポート
              </span>
              <span className="flex size-10 items-center justify-center rounded-full bg-[#0085ff]/20 text-[#0085ff]">
                <LinkIcon className="size-5" />
              </span>
            </button>
            <button
              type="button"
              onClick={() => openFromFab("checkpoint-post")}
              aria-hidden={!fabOpen}
              tabIndex={fabOpen ? 0 : -1}
              className={`flex items-center gap-3 rounded-full bg-surface-800/95 py-2 pl-4 pr-2 text-left shadow-xl ring-1 ring-white/10 backdrop-blur transition-all duration-200 hover:bg-surface-700 ${
                fabOpen
                  ? "translate-y-0 scale-100 opacity-100"
                  : "pointer-events-none translate-y-3 scale-95 opacity-0"
              }`}
              style={{ transitionDelay: fabOpen ? "40ms" : "0ms" }}
            >
              <span className="text-sm font-medium text-white/90">
                チェックポイントを追加
              </span>
              <span className="flex size-10 items-center justify-center rounded-full bg-indigo-500/25 text-indigo-300">
                <PinIcon className="size-5" />
              </span>
            </button>

            {/* Main FAB */}
            <button
              type="button"
              onClick={() => setFabOpen((v) => !v)}
              aria-label={fabOpen ? "閉じる" : "追加メニューを開く"}
              aria-expanded={fabOpen}
              className="flex size-fab items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-xl shadow-indigo-900/40 ring-1 ring-white/15 transition hover:brightness-110 active:scale-95"
            >
              <PlusIcon
                className={`size-6 transition-transform duration-200 ${
                  fabOpen ? "rotate-45" : ""
                }`}
              />
            </button>
          </div>
        </>
      )}

      {/* Lightbox (画像クリック時の拡大表示) */}
      {lightbox && (
        <Lightbox
          images={lightbox.urls}
          initialIndex={lightbox.index}
          onClose={() => setLightbox(null)}
        />
      )}

      {/* Modals */}
      {modal &&
        modal !== "bsky-import" &&
        modal !== "thread-edit" &&
        modal !== "thread-edit-fields" &&
        modal !== "checkpoint-post" &&
        modal !== "checkpoint-edit" &&
        modal !== "filter" && (
        <Modal
          open
          onClose={
            modal === "fields-migrate"
              ? () => migrateCloseRef.current?.()
              : closeModal
          }
          maxWidth={modalMaxWidth(modal)}
        >
          {modal === "share" && <ShareScreen threadUri={thread.uri} />}
          {modal === "fields-migrate" && (
            <FieldMigratePanel
              plans={migratePlans}
              requestCloseRef={migrateCloseRef}
              onClose={(r) => {
                closeModal();
                if (r && r.succeeded > 0) void refresh();
              }}
            />
          )}
        </Modal>
      )}

      {/* 投稿・編集は送信ボタンを footer に固定するため、Modal を画面側で持つ */}
      {modal === "checkpoint-post" && (
        <CheckpointPostScreen
          threadUri={thread.uri}
          threadTitle={thread.title}
          threadTags={freeTagCounts}
          excludeTagKeys={classificationKeys}
          tagGroups={thread.tagGroups}
          defaultTags={thread.defaultTags}
          fields={thread.fields}
          // 終了したスレッドでは選択肢を足さない
          canAddOptions={isOwner && !thread.endedAt}
          // 投稿前に選択肢を書き込んだら、投稿に失敗しても定義は反映しておく
          onThreadUpdated={setThread}
          optionUsage={optionUsage}
          onSubmitted={onModalSubmitted}
          onClose={closeModal}
        />
      )}
      {modal === "checkpoint-edit" && editingPost && (
        <CheckpointEditScreen
          post={editingPost}
          threadTags={freeTagCounts}
          excludeTagKeys={classificationKeys}
          tagGroups={thread.tagGroups}
          fields={thread.fields}
          // 終了したスレッドでは選択肢を足さない
          canAddOptions={isOwner && !thread.endedAt}
          // 保存前に選択肢を書き込んだら、保存に失敗しても定義は反映しておく
          onThreadUpdated={setThread}
          optionUsage={optionUsage}
          onSubmitted={onModalSubmitted}
          onCancel={closeModal}
        />
      )}

      {/* スレッド編集も保存ボタンを footer に固定するため、Modal を自前で持つ */}
      {(modal === "thread-edit" || modal === "thread-edit-fields") && (
        <ThreadEditScreen
          thread={thread}
          threadTags={freeTagCounts}
          excludeTagKeys={classificationKeys}
          initialSection={modal === "thread-edit-fields" ? "fields" : undefined}
          requestCloseRef={threadEditCloseRef}
          onSubmitted={onModalSubmitted}
          onCancel={closeModal}
          onConflict={() => void refresh()}
          onRequestDelete={() => {
            dismissModal(() => {
              setModal(null);
              setConfirmTarget({ type: "thread" });
            });
          }}
        />
      )}

      {/* 絞り込みシート (タイムライン・記録で共通)。履歴は modal が持つ */}
      <FilterSheet
        open={modal === "filter"}
        onClose={closeModal}
        onShowResults={showFilterResults}
        mode={view === "timeline" ? "timeline" : "log"}
        posts={posts}
        defs={defs}
        filter={filter}
        now={now}
        onFilterChange={setFilter}
        matchedCount={view === "timeline" ? visiblePosts.length : logMatchedCount}
        tagGroups={thread.tagGroups}
        unrecordedCount={unrecordedCount}
        editLabel={fieldsEditText}
        onEditFields={
          showEditFields ? () => setModal("thread-edit-fields") : undefined
        }
      />

      {/* Bluesky インポートは header / footer 固定の Scrollable Modal を
          自前で持つため、共通 Modal ラッパーの外側で描画する。 */}
      <BlueskyImportScreen
        open={modal === "bsky-import"}
        onClose={closeModal}
        threadUri={thread.uri}
        defaultTags={thread.defaultTags}
        fields={thread.fields}
        excludeTagKeys={classificationKeys}
        onSubmitted={onModalSubmitted}
      />

      {/* ログインダイアログ (未認証時の共通導線) */}
      <LoginModal open={loginOpen} onClose={() => setLoginOpen(false)} />
    </div>
  );
}
