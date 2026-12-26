import { usePlayerStore } from "@/lib/store";
import { coverImage, fallbackCover } from "@/lib/utils";

/**
 * 全局低功耗封面色彩呼吸底幕：
 * 让主工作区随当前播放曲目的专辑色调温和流转，深浅双主题自适应对比度，性能模式自动静态隐藏。
 */
export function AmbientBackdrop() {
  const currentSong = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const cover = currentSong?.album?.picUrl
    ? currentSong.platform === "local"
      ? currentSong.album.picUrl
      : coverImage(currentSong, 160)
    : "";

  return (
    <div
      aria-hidden="true"
      className="fs-ambient-root pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {/* 品牌强调色基础微光 */}
      <div
        className="absolute -top-36 -left-24 size-[460px] rounded-full opacity-30 dark:opacity-22 blur-[120px]"
        style={{ background: "var(--accent-soft)" }}
      />
      {cover && (
        <>
          <img
            src={cover}
            onError={fallbackCover}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className={`fs-mesh-a absolute -top-[18%] -right-[10%] w-[62vw] h-[62vh] object-cover rounded-full blur-[120px] saturate-[1.65] transition-opacity duration-1000 ${
              isPlaying ? "opacity-24 dark:opacity-28" : "opacity-12 dark:opacity-16"
            }`}
          />
          <img
            src={cover}
            onError={fallbackCover}
            alt=""
            decoding="async"
            referrerPolicy="no-referrer"
            className={`fs-mesh-b absolute -bottom-[22%] left-[8%] w-[56vw] h-[54vh] object-cover rounded-full blur-[130px] saturate-[1.5] transition-opacity duration-1000 ${
              isPlaying ? "opacity-18 dark:opacity-22" : "opacity-10 dark:opacity-13"
            }`}
          />
        </>
      )}
    </div>
  );
}
